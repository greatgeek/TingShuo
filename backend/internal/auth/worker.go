package auth

import (
	"context"
	"log"
	"strings"
	"time"

	"github.com/greatgeek/TingShuo/backend/internal/mail"
	"github.com/greatgeek/TingShuo/backend/pkg/ulid"
	"github.com/jackc/pgx/v5"
)

type delivery struct {
	challenge
	job, lease, code string
	when             time.Time
	attempts         int
}

func (h *Handler) worker(ctx context.Context) {
	for ctx.Err() == nil {
		worked, e := h.deliverOne(ctx)
		if e != nil {
			log.Print("mail worker: storage or generation failure")
		}
		if !worked || e != nil {
			select {
			case <-ctx.Done():
				return
			case <-time.After(500 * time.Millisecond):
			}
		}
	}
}

func (h *Handler) deliverOne(ctx context.Context) (bool, error) {
	d := delivery{lease: ulid.MustNew()}
	e := h.pool.QueryRow(ctx, `UPDATE email_delivery SET state='sending',lease_id=$1,lease_until=clock_timestamp()+interval '60 seconds'
 WHERE id=(SELECT id FROM email_delivery WHERE state='pending' AND next_attempt_at<=clock_timestamp()
 ORDER BY next_attempt_at FOR UPDATE SKIP LOCKED LIMIT 1)
 RETURNING id,kind,coalesce(challenge_id,''),coalesce(user_id,''),coalesce(event_version,0),created_at,attempts`, d.lease).Scan(&d.job, &d.kind, &d.id, &d.uid, &d.ver, &d.when, &d.attempts)
	if e == pgx.ErrNoRows {
		return false, nil
	}
	if e != nil {
		return false, e
	}
	notice := d.kind == "password_changed"
	if !notice {
		ok, e := h.activate(ctx, &d)
		if e != nil {
			return true, e
		}
		if !ok {
			return true, h.finish(ctx, d, "cancelled", "suppressed")
		}
	}
	for d.attempts < 3 {
		ok, e := h.beforeSend(ctx, &d, notice)
		if e != nil {
			return true, e
		}
		if !ok {
			if notice {
				return true, h.finish(ctx, d, "dead", "ineligible_or_quota")
			}
			return true, h.finish(ctx, d, "cancelled", "ineligible")
		}
		d.attempts++
		send, cancel := context.WithTimeout(ctx, h.cfg.Timeout)
		var result mail.Result
		if notice {
			result = h.cfg.Mailer.SendPasswordChanged(send, d.email, d.when)
		} else {
			result = h.cfg.Mailer.SendCode(send, d.email, d.kind, d.code)
		}
		cancel()
		switch result {
		case mail.Sent:
			return true, h.finish(ctx, d, "sent", "")
		case mail.Temporary:
			if d.attempts < 3 {
				delay := []time.Duration{0, 5 * time.Second, 20 * time.Second}[d.attempts]
				select {
				case <-ctx.Done():
					return true, ctx.Err()
				case <-time.After(delay):
				}
				continue
			}
		case mail.Unknown:
			return true, h.finish(ctx, d, "unknown", "unknown")
		case mail.InvalidRecipient:
			if _, e = h.pool.Exec(ctx, `INSERT INTO auth_rate_event(scope,subject_mac) VALUES('bounce',$1)`, mac(h.cfg.Rate, "bounce", d.email)); e != nil {
				return true, e
			}
		}
		return true, h.finish(ctx, d, "dead", string(result))
	}
	return true, h.finish(ctx, d, "dead", "exhausted")
}

func (h *Handler) activate(ctx context.Context, d *delivery) (bool, error) {
	if !h.enabled(d.kind) {
		return false, nil
	}
	t, e := h.pool.Begin(ctx)
	if e != nil {
		return false, e
	}
	defer t.Rollback(ctx)
	var created time.Time
	e = t.QueryRow(ctx, `SELECT email_norm,coalesce(user_id,''),coalesce(version_at_issue,0),created_at FROM email_challenge
 WHERE id=$1 AND state='queued' AND created_at>clock_timestamp()-interval '60 seconds'`, d.id).Scan(&d.email, &d.uid, &d.ver, &created)
	if e == pgx.ErrNoRows {
		return false, nil
	}
	if e != nil {
		return false, e
	}
	if d.kind == "reset" {
		e = t.QueryRow(ctx, `SELECT id,auth_version FROM "user" WHERE email=$1 AND deleted_at IS NULL AND email_verified_at<=$2
   AND (password_changed_at IS NULL OR password_changed_at<=$2)`, d.email, created).Scan(&d.uid, &d.ver)
		if e == pgx.ErrNoRows {
			return false, nil
		}
		if e != nil {
			return false, e
		}
		wait, _, e := h.limits(ctx, t, true, userQuota(d.uid))
		if e != nil || wait > 0 {
			return false, e
		}
	}
	if e = h.mailbox(ctx, t, d.email); e != nil {
		return false, e
	}
	var eligible bool
	switch d.kind {
	case "register":
		e = t.QueryRow(ctx, `SELECT NOT EXISTS(SELECT FROM "user" WHERE email=$1)`, d.email).Scan(&eligible)
	default:
		e = t.QueryRow(ctx, `SELECT EXISTS(SELECT FROM "user" WHERE id=$1 AND email=$2 AND auth_version=$3
  AND deleted_at IS NULL AND (email_verified_at IS NULL)=($4='verify_existing'))`, d.uid, d.email, d.ver, d.kind).Scan(&eligible)
	}
	if e != nil || !eligible {
		return false, e
	}
	d.code, e = generate()
	if e != nil {
		return false, e
	}
	tag, e := t.Exec(ctx, `UPDATE email_challenge SET state='active',user_id=NULLIF($2,''),version_at_issue=CASE WHEN $2<>'' THEN $3::bigint END,
  issued_at=clock_timestamp(),expires_at=clock_timestamp()+interval '10 minutes',key_id=$4,code_mac=$5
 WHERE id=$1 AND state='queued' AND created_at>clock_timestamp()-interval '60 seconds' AND EXISTS(
 SELECT FROM email_delivery WHERE id=$6 AND state='sending' AND lease_id=$7 AND lease_until>clock_timestamp())`,
		d.id, d.uid, d.ver, h.cfg.KeyID, h.digest(d.challenge, d.code), d.job, d.lease)
	if e != nil || tag.RowsAffected() != 1 {
		return false, e
	}
	return true, t.Commit(ctx)
}

func (h *Handler) beforeSend(ctx context.Context, d *delivery, notice bool) (bool, error) {
	t, e := h.pool.Begin(ctx)
	if e != nil {
		return false, e
	}
	defer t.Rollback(ctx)
	if notice {
		e = t.QueryRow(ctx, `SELECT email FROM "user" WHERE id=$1 AND auth_version=$2 AND deleted_at IS NULL AND email_verified_at IS NOT NULL`, d.uid, d.ver).Scan(&d.email)
		if e == pgx.ErrNoRows {
			return false, nil
		}
		if e != nil || !address(d.email) {
			return false, e
		}
	} else if d.uid != "" {
		var current bool
		e = t.QueryRow(ctx, `SELECT EXISTS(SELECT FROM "user" WHERE id=$1 AND email=$2 AND auth_version=$3 AND deleted_at IS NULL AND (email_verified_at IS NULL)=($4='verify_existing'))`, d.uid, d.email, d.ver, d.kind).Scan(&current)
		if e != nil || !current {
			return false, e
		}
	}
	wait, _, e := h.limits(ctx, t, false, quota{"bounce", d.email, []window{{86400, 1}}})
	if e != nil || wait > 0 {
		return false, e
	}
	wait, _, e = h.limits(ctx, t, true, h.budget(notice))
	if e != nil || wait > 0 {
		return false, e
	}
	tag, e := t.Exec(ctx, `UPDATE email_delivery SET attempts=attempts+1 WHERE id=$1 AND state='sending' AND lease_id=$2
 AND lease_until>clock_timestamp() AND (kind='password_changed' OR EXISTS(
 SELECT FROM email_challenge WHERE id=challenge_id AND state='active' AND expires_at>clock_timestamp()))`, d.job, d.lease)
	if e != nil || tag.RowsAffected() != 1 {
		return false, e
	}
	return true, t.Commit(ctx)
}

func (h *Handler) finish(ctx context.Context, d delivery, state, reason string) error {
	t, e := h.pool.Begin(ctx)
	if e != nil {
		return e
	}
	defer t.Rollback(ctx)
	if d.id != "" && (state == "dead" || state == "cancelled") {
		_, e = t.Exec(ctx, `UPDATE email_challenge SET state='closed',closed_at=clock_timestamp(),code_mac=NULL,close_reason=$2
   WHERE id=$1 AND closed_at IS NULL AND EXISTS(SELECT FROM email_delivery WHERE id=$3 AND state='sending' AND lease_id=$4 AND lease_until>clock_timestamp())`, d.id, reason, d.job, d.lease)
		if e != nil {
			return e
		}
	}
	tag, e := t.Exec(ctx, `UPDATE email_delivery SET state=$3,error_class=NULLIF($4,''),finished_at=clock_timestamp(),lease_until=NULL,lease_id=NULL
  WHERE id=$1 AND lease_id=$2 AND state='sending' AND lease_until>clock_timestamp()`, d.job, d.lease, state, reason)
	if e != nil || tag.RowsAffected() != 1 {
		return e
	}
	if state == "dead" || state == "unknown" {
		log.Printf("mail kind=%s state=%s class=%s", d.kind, state, reason)
	}
	return t.Commit(ctx)
}

func (h *Handler) maintenance(ctx context.Context) {
	for ctx.Err() == nil {
		for _, sql := range []string{
			`UPDATE email_challenge SET state='closed',close_reason='expired',closed_at=clock_timestamp(),code_mac=NULL WHERE id IN
    (SELECT id FROM email_challenge WHERE closed_at IS NULL AND (expires_at<=now() OR (state='queued' AND created_at<=now()-interval '60 seconds')) LIMIT 1000 FOR UPDATE SKIP LOCKED)`,
			`UPDATE email_delivery SET state='cancelled',finished_at=now(),error_class='queue_timeout'
    WHERE state='pending' AND kind<>'password_changed' AND created_at<=now()-interval '60 seconds'`,
			`UPDATE email_delivery SET state=CASE WHEN attempts=0 AND (kind='password_changed' OR EXISTS(SELECT FROM email_challenge WHERE id=challenge_id AND state='queued')) THEN 'pending' ELSE 'unknown' END,
    lease_id=NULL,lease_until=NULL,error_class='lease_expired' WHERE state='sending' AND lease_until<=now()`,
			`DELETE FROM auth_rate_event WHERE id IN (SELECT id FROM auth_rate_event WHERE occurred_at<now()-interval '48 hours' LIMIT 5000)`,
			`DELETE FROM email_challenge WHERE id IN (SELECT id FROM email_challenge WHERE closed_at<now()-interval '24 hours' LIMIT 1000)`,
			`DELETE FROM email_delivery WHERE id IN (SELECT id FROM email_delivery WHERE created_at<now()-interval '7 days' LIMIT 1000)`,
		} {
			if tag, e := h.pool.Exec(ctx, sql); e != nil && ctx.Err() == nil {
				log.Print("mail cleanup failed")
			} else if tag.RowsAffected() > 0 && strings.HasPrefix(sql, "UPDATE email_delivery") {
				log.Printf("mail stale deliveries=%d", tag.RowsAffected())
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(5 * time.Minute):
		}
	}
}
