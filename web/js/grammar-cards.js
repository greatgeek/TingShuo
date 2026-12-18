'use strict';

// Grammar owns navigation, audio and the dictionary. Only the pilot lesson loads a deck.
const GrammarCards = (() => {
  const book = '初级上', no = 15;
  const configPath = 'grammar-cards/l15.json';
  const detail = () => $('gra-detail');
  const point = id => [...detail().querySelectorAll('.gra-point')].find(el => el.dataset.pid === id);
  let deck, lines, cards, session, shade, back, opener, request, timer;
  let account, prefix, temporary, origin;
  const memory = new Map();
  let storageFailed = false;

  // FNV-1a of the original text and complete reading, over UTF-16 code units.
  const reading = e => rubySpoken(e.text, e.ruby_tokens) || e.text;
  function fingerprint(e) {
    const input = e.text + '|' + reading(e);
    let hash = 2166136261;
    for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  async function load(signal) {
    if (!deck) {
      const res = await fetch(configPath, { signal });
      if (!res.ok) throw Error();
      const data = await res.json();
      if (data.book !== book || data.lesson !== no || data.version !== 1 ||
          !data.cards?.length || !data.lines || !data.audio || !/^(?:[a-z0-9-]+\/)+$/.test(data.audioBase)) throw Error();
      deck = data;
    }
    if (!account) {
      const me = await api('/me', { signal }).catch(() => null);
      signal.throwIfAborted();
      account = me?.id;
    }
    prefix = ['grammar-cards', deck.version, account || 'guest', book, no].join(':') + ':';
    temporary = !account || storageFailed;
  }

  function bind(lesson) {
    lines = Object.create(null);
    for (const [id, ref] of Object.entries(deck.lines)) {
      const e = ref.point ? lesson.points.find(p => p.id === ref.point)?.examples?.find(x => x.seq === ref.seq) : ref;
      if (e?.text && e.translation && e.ruby_tokens?.length && fingerprint(e) === ref.fingerprint) {
        lines[id] = { ...e, mask: ref.mask };
      }
    }
    return deck.cards.filter(c => {
      const ids = [c.prompt, c.extra?.line, ...(c.compare || []).map(pair => pair[0])];
      for (const s of c.sentences) {
        ids.push(s.id, s.review.line);
        for (const q of [s.review, s.repeat]) {
          for (const option of q?.options || []) {
            if (Object.hasOwn(deck.lines, option)) ids.push(option);
          }
        }
      }
      if (c.extra) ids.push('carry');
      return point(c.point) && ids.every(id => !id || lines[id]);
    });
  }

  function day(offset = 0, base) {
    const d = base ? new Date(base + 'T12:00:00') : new Date();
    d.setDate(d.getDate() + offset);
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
  }
  const key = (c, s) => prefix + c.id + ':' + s.id;
  function read(c, s) {
    const k = key(c, s);
    if (!temporary) {
      try {
        const r = JSON.parse(localStorage.getItem(k));
        if (r && typeof r === 'object') memory.set(k, r);
        else memory.delete(k);
      } catch { storageFailed = temporary = true; }
    }
    return memory.get(k) || {};
  }
  function write(c, s, r) {
    const k = key(c, s);
    memory.set(k, r);
    if (!temporary) {
      try { localStorage.setItem(k, JSON.stringify(r)); }
      catch { storageFailed = temporary = true; }
    }
  }
  function plan() {
    const today = day();
    const rows = cards.flatMap(c => c.sentences.map(s => ({ c, s, r: read(c, s) })));
    // The two replies are learned in conversation order and reviewed in reverse order.
    const due = cards.flatMap(c => rows.filter(x => x.c === c && x.r.next && x.r.next <= today && x.r.last !== today).reverse());
    const fresh = rows.filter(x => !x.r.first);
    const partial = fresh.find(x => rows.some(y => x.c === y.c && y.r.first));
    const studied = rows.some(x => x.r.first === today);
    const learn = partial || (!studied && fresh[0]);
    const next = rows.map(x => x.r.next).filter(Boolean).sort()[0];
    const canStart = c => !due.length && !partial && !studied && fresh.some(x => x.c === c);
    return { due, learn, partial, next, canStart };
  }
  function refresh() {
    const {due, learn, partial, next} = plan();
    const tag = document.querySelector('#gra-list .gc-tag');
    if (tag) tag.textContent = due.length ? '待复习 ' + due.length + ' 句' : '语法记忆 ' + cards.length + ' 张';
    const bar = detail().querySelector('.gc-today');
    if (!bar) return;
    const future = next === day(1) ? '明天再试' : next ? next.slice(5).replace('-', '/') + ' 复习' : '本轮完成';
    let status = learn ? (partial ? '继续 · ' : '今天学 1 张 · ') + learn.c.title : '今天已练 · ' + future;
    if (due.length) {
      status = '到期 ' + due.length + ' 句';
      if (learn) status += partial ? ' · 继续 1 张' : ' · 新学 1 张';
    }
    bar.querySelector('small').textContent = status;
    bar.querySelector('button').textContent = due.length ? '先复习' : learn ? partial ? '继续' : '开始练习' : '再练';
  }
  function trackDay() {
    clearTimeout(timer);
    const next = new Date();
    next.setHours(24,0,0,50);
    timer = setTimeout(() => { refresh(); trackDay(); }, next - Date.now());
  }
  function startRequest() {
    request?.abort();
    request = new AbortController();
    return request.signal;
  }
  async function list(currentBook) {
    if (CUR_SCREEN !== 'grammar' || GRAM) return;
    const row = $('gra-list').querySelector('.gra-item[data-no="15"]');
    if (currentBook !== book || !row) return;
    const signal = startRequest();
    try {
      await load(signal);
      if (signal.aborted || !row.isConnected || GRAM || CUR_SCREEN !== 'grammar') return;
      cards ||= deck.cards;
      if (!cards.length) return;
      const tag = document.createElement('div');
      tag.className = 'gc-tag';
      row.append(tag);
      refresh();
      trackDay();
    } catch { /* The lesson list works without a deck. */ }
  }
  async function mount(lesson) {
    if (lesson.book !== book || lesson.lesson_no !== no) return;
    const signal = startRequest();
    try {
      await load(signal);
      if (signal.aborted || GRAM !== lesson || CUR_SCREEN !== 'grammar') return;
      cards = bind(lesson);
      if (!cards.length) return;
      const bar = document.createElement('div');
      bar.className = 'gc-today';
      bar.innerHTML = art(-1) + '<div><b>今日语法记忆 · ' + cards.length + ' 张</b><small></small></div><button type="button"></button>';
      bar.querySelector('button').onclick = e => open(e.currentTarget);
      detail().querySelector('.gra-head').after(bar);
      for (const c of cards) {
        const row = document.createElement('div');
        row.className = 'gc-practice';
        row.innerHTML = '<b>' + esc(c.title) + '</b><button type="button" aria-label="' + escAttr(c.title) + '，练一句">练一句</button>';
        row.querySelector('button').onclick = e => open(e.currentTarget, c);
        point(c.point).querySelector('.gra-point-body').prepend(row);
      }
      refresh();
      trackDay();
    } catch { /* An unavailable configuration must not block the textbook. */ }
  }

  function stop() {
    requests.cancel('lpod');
    if (LPOD) lpodClose();
    wsStopAudio();
  }
  function localAudio(e, btn, audible) {
    if (!deck || GRAM?.book !== book || GRAM.lesson_no !== no) return false;
    const index = deck.audio[fingerprint(e)];
    if (!Number.isInteger(index)) return false;
    if (btn._play && !btn._play.aborted && btn.classList.contains('gc-playing')) {
      wsStopAudio();
      return true;
    }
    stop();
    btn.classList.add('gc-playing');
    const play = playWordAudio(btn, () => deck.audioBase + index + '.mp3', { audible });
    const signal = btn._play;
    const label = btn.getAttribute('aria-label');
    if (label) btn.setAttribute('aria-label', '停止朗读');
    play.then(ok => {
      if (btn._play !== signal) return;
      btn.classList.remove('gc-playing');
      if (label) btn.setAttribute('aria-label', label);
      if (!signal.aborted && !ok) sayAudio(e.text, btn, false, e.ruby_tokens, audible);
    });
    return true;
  }

  const current = () => cards.find(c => c.id === session.card);
  const sentence = () => current().sentences.find(s => s.id === session.id);
  const question = () => session.line === session.id && sentence().repeat || sentence().review;
  function begin(c, s, review, practice = false) {
    const r = read(c, s);
    const transfer = review && !r.reviewed && s.review.line;
    session = { card: c.id, id: s.id, line: transfer || s.id, review, practice,
      phase: review ? 'listen' : 'speak', hint: 0, choice: -1, top: 0,
      ...(!practice && r.pending?.day === day() ? r.pending : {}) };
    if (c.prompt && !review) session.prompt = true;
    if (session.heard != null) session.subtitle = true;
  }
  function choose(c) {
    const {due, learn, canStart} = plan();
    const review = due.find(row => !c || row.c === c);
    if (review) begin(review.c, review.s, true);
    else if (c && canStart(c)) begin(c, c.sentences[0], false);
    else if (learn && (!c || learn.c === c) && !due.length) begin(learn.c, learn.s, false);
    else {
      c ||= cards[0];
      begin(c, c.sentences[0], false, true);
    }
  }
  // A hint or wrong first answer survives closing and reopening, but creates no due date.
  function record(grade) {
    const a = session, c = current(), s = sentence(), today = day();
    const r = read(c, s);
    if (a.practice || r.last === today || (r.first && (!r.next || r.next > today))) return;
    const { learn, canStart } = plan();
    if (!r.first && learn?.c !== c && !canStart(c)) { a.practice = true; return; }
    const result = { day: today, heard: a.heard, hints: a.hints, firstChoice: a.firstChoice, missed: a.missed };
    if (grade == null) {
      write(c, s, { ...r, pending: result });
      return;
    }
    const retry = grade !== 0 || a.hints || a.missed || a.heard === false;
    const base = retry || !r.base ? today : r.base;
    const next = [1,3,7].map(n => day(n, base)).find(d => d > today) || null;
    write(c, s, { first: r.first || today, base, last: today, next, reviewed: !!(r.reviewed || a.review),
      result: { ...result, grade, choice: a.choice, line: a.line } });
  }

  // Each layer owns one history entry. All exercise steps reuse that entry.
  function push() {
    HIST_DEPTH++;
    registerScreen('grammar');
  }
  function open(btn, c) {
    if (session?.inspect && (!c || c === current())) return goBack();
    stop();
    refresh();
    opener = btn;
    origin = { y: scrollY, point: c?.point, expanded: [...detail().querySelectorAll('.gra-point.open')].map(el => el.dataset.pid) };
    screens.save('grammar');
    hide();
    choose(c);
    show();
    push();
  }
  function inspect() {
    stop();
    screens.save('grammar');
    hide();
    session.inspect = true;
    const el = point(current().point);
    setGraExpanded(el, true);
    returnButton();
    window.scrollTo(0, Math.max(0, scrollY + el.getBoundingClientRect().top - document.querySelector('.frame header').offsetHeight - 12));
    push();
  }
  function returnButton() {
    back = document.createElement('button');
    back.className = 'gc-back';
    back.textContent = '回到记忆卡';
    back.onclick = goBack;
    document.body.append(back);
    back.focus({preventScroll:true});
  }
  function snapshot() {
    if (shade) session.top = shade.querySelector('.gc-body').scrollTop;
    return session && { ...session, account, origin };
  }
  function hide() {
    if (shade) {
      $('wsd').removeEventListener('keydown', keys);
      shade.remove();
      shade = null;
      document.querySelector('.frame').inert = false;
      document.documentElement.classList.remove('gc-lock');
      wsdClose(true);
    }
    back?.remove();
    back = null;
  }
  function clear() {
    request?.abort();
    clearTimeout(timer);
    if (session) stop();
    hide();
    session = null;
  }
  async function restore(lesson, saved) {
    if (lesson.book !== book || lesson.lesson_no !== no) return;
    clear();
    if (!detail().querySelector('.gc-today')) await mount(lesson);
    if (GRAM !== lesson || CUR_SCREEN !== 'grammar' || !detail().querySelector('.gc-today')) return;
    refresh();
    trackDay();
    if (saved?.origin && saved.account === account && lines[saved.line] && cards.some(c => c.id === saved.card && c.sentences.some(s => s.id === saved.id))) {
      stop();
      origin = saved.origin;
      opener = origin.point ? point(origin.point)?.querySelector('.gc-practice button') : detail().querySelector('.gc-today button');
      // A reload starts a new navigation session. Rebuild the parent entries first.
      if (!HIST_DEPTH) {
        const expanded = [...detail().querySelectorAll('.gra-point.open')];
        const toggle = test => detail().querySelectorAll('.gra-point').forEach(el => setGraExpanded(el, test(el)));
        toggle(el => origin.expanded.includes(el.dataset.pid));
        window.scrollTo(0, origin.y);
        screens.save('grammar');
        session = { ...saved, inspect:false };
        push();
        if (saved.inspect) {
          toggle(el => expanded.includes(el));
          session.inspect = true;
          push();
        }
      }
      session = { ...saved };
      if (session.inspect) returnButton();
      else show();
    } else if (opener?.isConnected) {
      opener.focus({preventScroll:true});
      opener = null;
    }
  }

  const button = (act, text, cls = 'soft', attrs = '') =>
    '<button type="button" class="gc-' + cls + '" data-gc="' + act + '" ' + attrs + '>' + text + '</button>';
  const row = html => '<div class="gc-row">' + html + '</div>';
  const primary = (act, label) => button(act, label, 'primary');
  const voice = (id, label = '朗读例句') => button('play', SVG_SPEAK, 'voice',
    'data-line="' + escAttr(id) + '" aria-label="' + escAttr(label) + '"');
  const japanese = e => rubyHTML(e.ruby_tokens, true) || esc(e.text);
  function blank(e) {
    let text = e.text;
    for (const [i, n] of [...e.mask].reverse()) {
      text = text.slice(0,i) + '＿'.repeat(Math.min(n,3)) + text.slice(i+n);
    }
    return esc(text);
  }
  function example(id, label, masked = false) {
    const e = lines[id];
    return '<div class="gc-example"><div><b>' + esc(label) + '</b><div class="gc-jp gra-ex-text" lang="ja">' +
      (masked ? blank(e) : japanese(e)) + '</div>' +
      (masked ? '' : '<small lang="ja">' + esc(reading(e)) + '</small>') +
      '<div>' + esc(e.translation) + '</div></div>' + voice(id) + '</div>';
  }
  function exercise() {
    const a = session, c = current(), s = sentence(), id = a.line, e = lines[id];
    const q = question();
    if (a.phase === 'done') {
      const {due, learn} = plan();
      const next = read(c,s).next;
      const again = a.practice && c.sentences.indexOf(s) < c.sentences.length-1;
      const more = again || (!a.practice && (due.length || learn));
      const msg = a.practice ? '本次单练不改变复习日期' :
        next === day(1) ? '明天再试' : next ? next.slice(5).replace('-', '/') + ' 再复习' : '这句已完成本轮复习';
      return art(-1) + '<h3>' + msg + '</h3>' + row((more ? primary('next', again || due.length || learn.c === c ? '继续下一句' : '新学 · ' + esc(learn.c.title)) : '') + button('close','回到本课'));
    }
    if (a.extra) {
      const top = row('<b>' + (c.extra ? '换个动作' : '对比听辨 · 两种「で」') + '</b>' + button('extra','回原句'));
      if (c.extra) return top + art(c.extra.art) + '<h3>' + esc(c.extra.scene) + '</h3>' +
        example(c.extra.line,'换动作',!a.alt) + row(primary('alt',a.alt ? '再试一次' : '看答案'));
      return top + c.compare.map(([line, label], i) =>
        row(voice(line, '听第 ' + (i+1) + ' 句') + '<b>第 ' + (i+1) + ' 句</b>' +
          button('cmp'+i, a['cmp'+i] ? '收起' : '听完看答案')) +
        (a['cmp'+i] ? example(line,label) : '')).join('');
    }
    if (a.phase === 'listen') {
      const disabled = a.played && !a.subtitle ? '' : 'disabled';
      return '<h3>先听日语猜意思</h3>' + row(voice(id,'听一句') + '<b>第一遍听懂了吗？</b>') +
        (a.subtitle ? example(id,'核对意思') : '') +
        (a.heard == null ? row(button('yes','听懂了','good',disabled) + button('no','没听懂','soft',disabled)) : '') +
        row(a.subtitle ? a.heard == null ? button('retry','收起再听') : primary('advance','换个情境选说法') :
          button('sub','查看字幕，稍后再听')) + '<small>听到声音后再自评。只看字幕不计入复习。</small>';
    }
    if (a.phase === 'choose') {
      const h = '<small>' + esc(q.source) + '</small><h3>' + esc(q.scene) + '</h3>';
      const options = q.options.map((option,i) => {
        const line = lines[option];
        const text = line ? rubyHTML(line.ruby_tokens,'plain') : esc(option);
        return row(button('pick'+i, 'ABC'[i] + '　' + text, 'option', 'aria-pressed="' + (i===a.choice) + '"') +
          (line ? voice(option,'听选项 ' + 'ABC'[i]) : ''));
      }).join('');
      return h + options + (a.choice < 0 ? '' : '<p>' + (a.choice === q.answer ? '选对了。' : '再想一下。') + esc(q.why) + '</p>') +
        (a.choice === q.answer ? row(primary('advance','只看中文说整句')) : '');
    }
    if (a.phase === 'speak') {
      const intro = a.review ? '<h3>' + esc(e.translation) + '</h3><p>只看中文，先完整说一遍。</p>' :
        '<div class="gc-scene">' + art(c.art) + esc(c.scene) + '</div>' +
        (c.prompt ? row(voice(c.prompt,'听同学的提议') + button('prompt',a.prompt ? '收起问句' : '查看同学的问句')) +
          (a.prompt ? example(c.prompt,'同学的提议') : '') : '') + '<h3>' + esc(s.ask || c.ask) + '</h3>';
      const tip = a.hint ? '<div class="gc-hint" lang="ja">' + blank(e) + '</div>' +
        (a.hint === 2 ? row('<span>' + esc(a.review && q.tip || c.tip) + '</span>' + (id === 'files' ? voice('carry','听动词提示') : '')) : '') : '';
      return intro + tip + row(button('hint',['提示','再提示','收起提示'][a.hint],'','aria-expanded="' + !!a.hint + '"') +
        primary('reveal',a.review ? '我说好了，揭晓' : '揭晓'));
    }
    const extra = !a.review && (c.extra || c.compare) ? button('extra',c.extra ? '换个动作' : '对比听辨') : '';
    return example(id, s.label || (id === 'files' ? q.source : '教材原句'), a.mask) +
      row(button('mask',a.mask ? '显示关键词' : '遮关键词','','aria-pressed="' + !!a.mask + '"') + extra) +
      (a.mask ? '' : '<p>' + esc(a.review ? q.why : c.why) + '</p>') +
      '<h3>刚才说出来了吗？</h3>' + row(button('rate0','说出来了','good') + button('rate1','想了一下') + button('rate2','忘了','bad'));
  }
  function render(focus) {
    const a = session, c = current();
    const body = shade.querySelector('.gc-body');
    const stage = { listen:'听辨', choose:'换个情境', speak:'自己说', answer:'核对', done:'练习完成' };
    shade.querySelector('.gc-step').textContent = (a.practice ? '单练' : a.review ? '复习' : '新学') + ' · ' + stage[a.phase];
    shade.querySelector('h2').textContent = a.phase === 'listen' ? '听一句' : c.title;
    body.innerHTML = (temporary ? '<p class="gc-warn">临时练习 · 身份未确认或浏览器无法保存进度</p>' :
      a.practice ? '<small>自由单练 · 不改变今日进度</small>' : '') + exercise();
    body.scrollTop = a.top;
    const target = focus && body.querySelector('[data-gc="' + focus + '"]');
    (target || body).focus({ preventScroll:true });
    if (target) target.scrollIntoView({block:'nearest'});
  }
  function onClick(ev) {
    const btn = ev.target.closest('[data-gc]');
    if (!btn && ev.target !== shade) return;
    const act = btn?.dataset.gc || 'close';
    const a = session, c = current(), s = sentence();
    if (act === 'close') return goBack();
    if (act === 'inspect') return inspect();
    if (act === 'play') {
      const e = lines[btn.dataset.line];
      const audible = () => {
        if (a !== session || !btn.isConnected || a.phase !== 'listen' || a.subtitle) return;
        a.played = true;
        shade.querySelectorAll('button:disabled').forEach(b => b.disabled = false);
      };
      if (!localAudio(e, btn, audible)) sayAudio(e.text, btn, false, e.ruby_tokens, audible);
      return;
    }
    stop();
    a.top = shade.querySelector('.gc-body').scrollTop;
    if (act === 'next') {
      if (a.practice) begin(c,c.sentences[c.sentences.indexOf(s)+1],false,true);
      else choose();
    } else if (act === 'hint') {
      a.hint = (a.hint + 1) % 3;
      a.hints = Math.max(a.hints || 0, a.hint);
      record();
    } else if (act === 'reveal') {
      a.phase = 'answer';
    } else if (act === 'yes' || act === 'no') {
      a.heard ??= act === 'yes';
      a.subtitle = true;
      record();
    } else if (act === 'sub' || act === 'retry') {
      a.subtitle = act === 'sub';
      a.played = false;
      a.missed = true;
      record();
    } else if (act === 'advance') {
      a.phase = a.phase === 'listen' ? 'choose' : 'speak';
    } else if (act.startsWith('pick')) {
      a.choice = Number(act.slice(-1));
      a.firstChoice ??= a.choice;
      if (a.choice !== question().answer) a.missed = true;
      record();
    } else if (act.startsWith('rate')) {
      record(Number(act.slice(-1)));
      a.phase = 'done';
      refresh();
    } else {
      a[act] = !a[act];
    }
    if (['advance','reveal','extra','next'].includes(act) || a.phase === 'done') session.top = 0;
    render(act);
    screens.save('grammar');
  }
  function keys(ev) {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (!$('wsd').hidden) { wsdClose(); shade.querySelector('.gc-body').focus(); }
      else goBack();
    } else if (ev.key === 'Tab') {
      const root = $('wsd').hidden ? shade : $('wsd');
      const buttons = [...root.querySelectorAll('button:enabled')].filter(b => b.getClientRects().length);
      if (!root.contains(document.activeElement) || document.activeElement === buttons[ev.shiftKey ? 0 : buttons.length-1]) {
        ev.preventDefault();
        buttons[ev.shiftKey ? buttons.length-1 : 0]?.focus();
      }
    }
  }
  function show() {
    shade = document.createElement('div');
    shade.className = 'gc-shade';
    shade.innerHTML = '<section class="gc-sheet" role="dialog" aria-modal="true" aria-labelledby="gc-title">' +
      '<div class="gc-head"><div><small class="gc-step"></small><h2 id="gc-title"></h2></div>' +
      button('inspect','详情') + button('close','×','close','aria-label="关闭记忆卡"') +
      '</div><div class="gc-body" tabindex="-1" aria-live="polite"></div></section>';
    document.body.append(shade);
    document.documentElement.classList.add('gc-lock');
    document.querySelector('.frame').inert = true;
    shade.onclick = onClick;
    shade.onkeydown = keys;
    $('wsd').addEventListener('keydown', keys);
    render();
  }

  function art(which){
   const mini=which===-1;
   const paper='<rect x="-22" y="-26" width="44" height="54" rx="5" fill="#fffdf6"/><path d="M-12-5h24M-12 3H6M-12 11h14" stroke="#91a9a0"/><path d="M-12-15h11" stroke="#cf6243" stroke-width="3"/>';
   const stack=Array.from({length:5},(_,i)=>'<g transform="translate('+(111+[4,0,9,6,2][i])+','+(100-i*12)+')"><rect x="0" y="-7" width="102" height="12" rx="3" fill="#fffdf6"/><path d="M8-1h85" stroke="#dbd0b8"/><path d="M17 -7H-3q-6 7 0 12h20" fill="'+['#e08b64','#88b6a1','#f0ce8c','#fffdf6','#88b6a1'][i]+'"/></g>').join('');
   const common='<ellipse cx="165" cy="110" rx="99" ry="6" fill="#e4daca" stroke="none"/><circle cx="170" cy="68" r="56" fill="#f2dfbd" stroke="none"/><path d="M50 109h217M68 104h13M250 104h8" stroke="#b8ad95"/><path d="M82 47v14m-7-7h14m147-33v12m-6-6h12" stroke="#b78a4c"/><circle cx="98" cy="24" r="2.5" stroke="none" fill="#dc8058"/><path d="M66 90q7-15 15-12-1 10-15 12M66 90q1-14-10-20-4 13 10 20" fill="#76a58e"/>';
   const scenes=[
   stack+'<g transform="translate(178 47) rotate(12)"><path d="M-29-23h58l11 18h-58Z" fill="#fffef9"/><path d="M-15-17h31m-28 6h24" stroke="#8ba99e"/></g><path d="M137 39h17l-3 12h-11z" fill="#24465b"/><path d="M142 39l-2-8q5-10 10 0l-1 8"/><g transform="translate(204 103) rotate(-54)"><path d="M0 0l11-4h56v8H11Z" fill="#f5c377"/><path d="M11-4v8m47-8v8"/><rect x="61" y="-4" width="9" height="8" rx="2" fill="#d66a51"/></g>',
   '<g transform="translate(95 60) rotate(-5)"><rect width="96" height="48" rx="6" fill="#e5ac63"/><path d="M10 3v-13h36l9 10h34v25H10Z" fill="#fffdf8"/><rect y="5" width="96" height="43" rx="6" fill="#efbd77"/><rect x="10" y="17" width="25" height="11" rx="2" fill="#fffdf8"/></g><path d="M131 14h48q14 0 14 13v8q0 12-14 12h-26l-12 10 1-10h-11q-13 0-13-12v-8q0-13 13-13Z" fill="#fffef7"/><path d="M139 30h1m13 0h1m13 0h1" stroke-width="5"/><path d="M187 42h39q15 0 15 14v9q0 13-15 13h-3l3 10-15-10h-24q-14 0-14-13v-9q0-14 14-14Z" fill="#489789"/><path d="M198 60l6 6 13-14" stroke="#fff" stroke-width="3"/>',
   '<g transform="translate(104 15) rotate(7 30 45)"><rect width="59" height="94" rx="9" fill="#345669"/><rect x="4" y="4" width="51" height="85" rx="6" fill="#f2fff6"/><path d="M22 8h14M13 61h32m-32 7h20M22 85h14"/><circle cx="29" cy="35" r="17" fill="#a0d2b6"/><path d="M20 34l7 7 11-12" stroke-width="3"/></g><path d="M200 45q-5-6 0-13m10 12q-4-5 1-13" stroke="#af9b7c"/><path d="M178 60h46q15 0 11 13-3 8-14 7" fill="#fffef8"/><path d="M178 59h45v15q0 15-23 15t-22-15z" fill="#e88d65"/><ellipse cx="200" cy="59" rx="22" ry="5" fill="#fffdf8"/><path d="M186 59h28" stroke="#995233" stroke-width="3"/><rect x="164" y="89" width="79" height="10" rx="4" fill="#fffdf6"/><rect x="160" y="99" width="87" height="10" rx="4" fill="#76a58e"/>',
   '<path d="M152 44V24q0-6 6-6h13q6 0 6 6v20" fill="none" stroke-width="4"/><rect x="136" y="98" width="10" height="11" rx="4" fill="#345669"/><rect x="182" y="98" width="10" height="11" rx="4" fill="#345669"/><rect x="123" y="36" width="82" height="66" rx="11" fill="#79b9a0"/><path d="M136 37v64m55-64v64M124 60h80" stroke="#3c716b"/><rect x="145" y="54" width="12" height="13" rx="3" fill="#ffdc97"/><path d="m183 37 9 18" stroke="#345669"/><g transform="translate(195 62) rotate(-22)"><rect x="-9" y="-10" width="18" height="23" rx="3" fill="#fffdf8"/><path d="M-4 3h8m-8 4h6" stroke="#dc7251"/></g>'
   ];
   // Textbook scenes 4–8: book, mail, laptop, question, writing sequence.
   scenes[4] = '<path d="M96 36h134v67H96z" fill="#69ad99"/><path d="M163 38Q136 21 102 29v65q34-8 61 7 27-15 61-7V29q-34-8-61 9Z" fill="#fffdf6"/><path d="M163 38v63M114 45l35 5m-35 9 35 5m-35 9 21 3m42-26 35-5m-35 19 35-5m-35 19 24-4" stroke="#91a9a0"/><path d="M187 31v29l7-7 7 5V29" fill="#e08762"/>';
   scenes[5] = '<rect x="107" y="44" width="112" height="62" rx="6" fill="#efbd77"/><g transform="translate(163 44)">'+paper+'</g><path d="m108 47 55 37 55-37v54H108Z" fill="#ffdb95"/><path d="m110 103 39-28m67 28-39-28"/><circle cx="212" cy="42" r="19" fill="#489789"/><path d="M202 42h20l-8-8m8 8-8 8" stroke="#fff" stroke-width="3"/>';
   scenes[6] = '<rect x="105" y="24" width="120" height="73" rx="6" fill="#345669"/><rect x="111" y="30" width="108" height="60" rx="2" fill="#dff3e9"/><path d="M112 88l35-34 23 23 14-14 34 25" fill="#79b9a0" stroke="none"/><circle cx="190" cy="47" r="10" fill="#f5c377" stroke="none"/><path d="M92 97h146q-2 10-12 10H104q-10 0-12-10Z" fill="#fffdf6"/><path d="M151 101h28"/>';
   scenes[7] = '<path d="M134 101l10-23m53 23-10-23" stroke-width="5"/><rect x="98" y="28" width="132" height="60" rx="4" fill="#508c7d"/><path d="M113 43h44m-44 12h32m-32 12h38" stroke="#fffdf6"/><rect x="162" y="81" width="22" height="6" fill="#efbd77"/><path d="M191 14h31q15 0 15 14v18q0 14-15 14h-17l-14 11 2-11q-16 0-16-14V28q0-14 14-14Z" fill="#fffdf6"/><path d="M199 31a8 8 0 1 1 12 7q-4 2-4 6m0 6v1" stroke="#cf6243" stroke-width="4"/>';
   scenes[8] = '<g transform="translate(111 67)">'+paper+'</g><path d="M142 67h24l-8-8m8 8-8 8" stroke-width="3"/><g transform="translate(198 67)">'+paper+'</g><g transform="translate(203 81) rotate(-55)"><path d="M0 0l12-5h56V5H12Z" fill="#f5c377"/><path d="M12-5V5"/><rect x="60" y="-5" width="9" height="10" rx="2" fill="#dc8058"/></g>';
   const cover='<g transform="translate(38 36) rotate(-15)"><rect x="-28" y="-27" width="45" height="53" rx="5" fill="#65aa96"/></g><g transform="translate(46 37) rotate(11)">'+paper+'</g><circle cx="63" cy="55" r="12" fill="#14786d" stroke="none"/><path d="m58 55 4 4 6-8" stroke="#fff" stroke-width="2.5"/>';
   return '<svg class="gc-art" aria-hidden="true" viewBox="'+(mini?'0 0 80 74':'0 0 320 126')+'" stroke="#365465" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" fill="none">'+(mini?cover:common+scenes[which])+'</svg>'
  }

  return { list, mount, localAudio, snapshot, restore, clear };
})();
