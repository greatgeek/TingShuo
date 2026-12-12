package main

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5"
)

func TestMigrationBody(t *testing.T) {
	for _, sql := range []string{"SELECT 1;", "-- legacy\r\nBEGIN;\r\nSELECT 1;\r\nCOMMIT;"} {
		if got, err := migrationBody(sql); err != nil || got != "SELECT 1;" {
			t.Fatal(got, err)
		}
	}
	for _, sql := range []string{"BEGIN; SELECT 1;", "SELECT 1; COMMIT;", "SELECT 1; /*oops*/ COMMIT AND CHAIN;", "BEGIN; COMMIT; BEGIN; COMMIT;"} {
		if _, err := migrationBody(sql); err == nil {
			t.Fatal(sql)
		}
	}
}

func TestDuplicateVersion(t *testing.T) {
	t.Chdir(t.TempDir())
	if err := os.Mkdir(migrationsDir, 0700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"01_a", "1_b"} {
		if err := os.WriteFile(migrationsDir+"/"+name+".up.sql", nil, 0600); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := migrationFiles(); err == nil {
		t.Fatal("duplicate accepted")
	}
}

func TestAtomicRegistration(t *testing.T) {
	dsn := os.Getenv("TINGSHUO_TEST_DB")
	if dsn == "" {
		t.Skip("local PostgreSQL only")
	}
	ctx := context.Background()
	cfg, err := pgx.ParseConfig(dsn)
	if err != nil || cfg.Host != "127.0.0.1" || cfg.Database != "audit_test" {
		t.Fatal("expected local audit_test")
	}
	conn, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, "CREATE TEMP TABLE schema_migrations(version bigint primary key); INSERT INTO schema_migrations VALUES (1)"); err != nil {
		t.Fatal(err)
	}
	sql := "BEGIN; CREATE TEMP TABLE ddl_probe(i int); COMMIT;"
	if err := apply(ctx, conn, 1, sql); err == nil {
		t.Fatal("expected registration failure")
	}
	if err := apply(ctx, conn, 2, sql); err != nil {
		t.Fatal(err)
	}
}
