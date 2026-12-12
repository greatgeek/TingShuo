// ===== 训练场：听辨 / 拼写 / 拼句 / 原声 =====
// 题库全部由后端从现有生词目录与语法例句生成；这里只负责交互、计时与结算。
const GAME = {
  dir: localStorage.getItem('ts_game_dir') || '',
  stage: null,
  dirs: null,
  diff: {},
  timed: localStorage.getItem('ts_game_timed') !== '0',
  sound: localStorage.getItem('ts_game_sound') !== '0',
  round: null,
  audio: null,
};

const GDIFFS = ['easy', 'normal', 'hard'];
const GDIFF_LABEL = { easy: '入门', normal: '标准', hard: '挑战' };
const GMEDAL_LABEL = { gold: '金牌', silver: '银牌', bronze: '铜牌', '': '暂无奖牌' };
const GAME_META = {
  listen: { title: '听音辨假名', desc: '听发音，从相近假名里选出正确读音；练促音、长音、清浊、拗音。' },
  spell: { title: '假名拼写', desc: '听音或看词义，用假名键盘逐字拼出读音；真输出。' },
  sentence: { title: '语法拼句', desc: '把打乱的词块排成一句话；错一次给提示，错两次看原句。' },
  clip: { title: '原声听力', desc: '播放影视/词原声，选出句子里出现的词；练真实语速。' },
  recite: { title: '课文背诵', desc: '听本课原声，整句背出来；背诵关不限时，可自评或用麦克风评分。' },
  revenge: { title: '复仇局', desc: '只考本局错题，20 秒。' },
};

['listen', 'spell', 'sentence', 'clip'].forEach(g => {
  const v = localStorage.getItem('ts_game_diff_' + g);
  GAME.diff[g] = (v === 'easy' || v === 'hard') ? v : 'normal';
});
try { NAV_PARENT.game = 'home'; } catch (e) {}

function gameEl(tag, cls, html) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (html != null) el.innerHTML = html;
  return el;
}

function gameDiffOf(g) { return GAME.diff[g] || 'normal'; }

function gamePrevBest(game, diff) {
  const list = (GAME.stage && GAME.stage.best) || [];
  return list.find(x => x.game === game && x.difficulty === diff) || null;
}

async function gameGo(dirId) {
  GAME.dir = dirId || GAME.dir || localStorage.getItem('ts_nb_dir') || '';
  return go('game');
}

screens.register('game', {
  snapshot: () => ({ dir: GAME.dir }),
  load: gameEnter,
  restore(view) {
    GAME.dir = view.dir || GAME.dir;
    return gameEnter();
  },
  leave() {
    gameClose();
    $('game-dir-mask').style.display = 'none';
    audioCoordinator.release(GAME.recAudioURL);
    GAME.recAudioURL = GAME.recAudioLesson = '';
  },
});

async function gameEnter() {
  if (!GAME.dir) {
    await gameOpenDirs(true);
    if (!GAME.dir || CUR_SCREEN !== 'game') return;
  }
  await gameLoadStage();
}

const gameState = $('game-state');
const gameMask = $('game-dir-mask');
const gameSearch = $('game-dir-q');
function gameResetStage(title) {
  GAME.stage = null;
  $('game-stat').textContent = '—';
  $('game-stage-name').textContent = title;
  $('game-stage-meta').textContent = '点击选择目录';
  $('game-today').textContent = '';
  $('game-cards').replaceChildren();
  $('game-weak-card').hidden = $('game-week-card').hidden = true;
}
async function gameOpenDirs(auto) {
  const request = requests.begin('game-dir');
  const box = auto ? gameState : $('game-dir-list');
  if (auto) gameResetStage('选择生词目录');
  else {
    if (!GAME.dir) listState(gameState, '请选择训练目录', '选择目录', () => gameOpenDirs(false));
    gameMask.style.display = 'flex';
    gameSearch.value = '';
    gameSearch.disabled = true;
  }
  listState(box, '正在加载训练目录…');
  let result;
  try { result = await api('/game/dirs', request); }
  catch {
    if (!request.current()) return;
    if (!auto && GAME.dirs?.length) {
      gameSearch.disabled = false;
      gameRenderDirs('');
      toast('目录刷新失败，仍显示上次结果');
      return;
    }
    listState(box, '训练目录加载失败', '重试', () => auto ? gameGo() : gameOpenDirs(false));
    return;
  }
  if (!request.current()) return;
  GAME.dirs = result.items || [];
  if (!GAME.dirs.length) {
    listState(box, '还没有可选的关卡，请先在生词本中准备有词的目录。', '去生词本', () => {
      gameMask.style.display = 'none';
      goNotebook();
    });
    return;
  }
  if (auto) {
    // gameGo 选好默认目录后会加载一次关卡。
    GAME.dir = (GAME.dirs.find(d => d.word_count >= 10) || GAME.dirs[0]).dir_id;
  } else {
    gameSearch.disabled = false;
    gameRenderDirs('');
  }
}
async function gameLoadStage() {
  const request = requests.begin('game-stage');
  requests.cancel('game-start');
  if (GAME.round && $('game-mask').hidden) gameClose();
  const dir = GAME.dir;
  if (GAME.stage?.dir_id !== dir) gameResetStage('训练关卡');
  listState(gameState, '正在加载训练关卡…');
  let stage;
  try { stage = await api('/game/stage?dir_id=' + encodeURIComponent(dir), request); }
  catch {
    if (request.current()) listState(gameState, '训练关卡加载失败，可重试或点上方「换关」。', '重试', gameLoadStage);
    return;
  }
  if (!request.current() || dir !== GAME.dir) return;
  GAME.stage = stage;
  screens.save('game');
  localStorage.setItem('ts_game_dir', dir);
  listState(gameState);
  gameRenderStage();
  if (!stage.word_count) {
    // 关联课次即使没有生词，也可能有语法拼句或课文背诵。
    if (!stage.recitation && !stage.bonus && !(stage.book && stage.lesson_no)) {
      $('game-cards').replaceChildren();
      $('game-today').textContent = '';
    }
    listState(gameState, '本关暂无生词，换个目录练习听辨和拼写。', '选择目录', () => gameOpenDirs(false));
  }
}

function gameHomeDesc(s) {
  const el = $('game-desc');
  if (!el || !s) return;
  const weak = (s.weak || []).filter(x => x.hp > 0).length;
  if (s.today_rounds > 0) {
    el.textContent = `今日已完成 ${s.today_rounds} 局 · ${weak ? weak + ' 个弱点待打' : '弱点已压制'}`;
  } else {
    el.textContent = `今天还没练 · 3 分钟开一局（${s.dir_name}）`;
  }
}

async function gameRefreshHome() {
  if (!TOKEN) return;
  const dir = GAME.dir || localStorage.getItem('ts_nb_dir');
  if (!dir) return;
  try {
    const s = await api('/game/stage?dir_id=' + encodeURIComponent(dir));
    if (!GAME.dir || GAME.dir === dir) gameHomeDesc(s);
  } catch (e) {}
}

function gameRenderStage() {
  const s = GAME.stage;
  if (!s) return;
  gameHomeDesc(s);
  $('game-stat').textContent = s.word_count + ' 词';
  const lesson = s.lesson_no ? '第 ' + s.lesson_no + ' 课 · ' : '';
  $('game-stage-name').textContent = (s.book ? s.book + ' · ' : '') + lesson + s.dir_name;
  $('game-stage-meta').textContent = s.word_count + ' 词' + (s.stamp ? ' · 已通关盖章' : '');
  $('game-today').textContent = s.today_rounds > 0 ? '今日委托：已完成 ' + s.today_rounds + ' 局' : '今日委托：开一局就完成';
  $('game-timed').checked = !!GAME.timed;
  $('game-sound').checked = !!GAME.sound;

  const games = ['listen', 'spell', 'sentence'];
  if (s.recitation) games.push('recite');
  if (s.bonus) games.push('clip');
  $('game-cards').innerHTML = games.map(gameCardHTML).join('');
  $('game-cards').querySelectorAll('.game-diff button').forEach(b => {
    b.onclick = () => {
      const g = b.dataset.g, d = b.dataset.d;
      GAME.diff[g] = d;
      localStorage.setItem('ts_game_diff_' + g, d);
      gameRenderStage();
    };
  });
  $('game-cards').querySelectorAll('.game-start').forEach(b => {
    b.onclick = () => gameStart(b.dataset.g);
  });
  gameRenderWeak();
}

function gameCardHTML(g) {
  const meta = GAME_META[g];
  const diff = gameDiffOf(g);
  const best = gamePrevBest(g, diff);
  const medal = (best && best.medal) || '';
  const bestLine = best ? `最佳 ${best.correct}/${best.total} · 连击 ${best.combo} · 影子 ${(best.avg_ms / 1000).toFixed(1)}s` : '还没有成绩';
  return `<div class="game-card" data-g="${g}">
    <div class="game-card-top">
      <span class="game-card-ic">${gameIcon(g)}</span>
      <div class="game-card-main">
        <h3>${esc(meta.title)}</h3>
        <p>${esc(meta.desc)}</p>
      </div>
      <span class="game-medal ${medal ? '' : 'none'}">${GMEDAL_LABEL[medal] || medal}</span>
    </div>
    <div class="game-card-bottom">
      <div class="game-diff">${GDIFFS.map(d => `<button type="button" data-g="${g}" data-d="${d}" class="${d === diff ? 'on' : ''}">${GDIFF_LABEL[d]}</button>`).join('')}</div>
      <button class="btn accent game-start" type="button" data-g="${g}">开始</button>
    </div>
    <p class="game-foot-hint">${esc(bestLine)}</p>
  </div>`;
}

function gameIcon(g) {
  const base = 'viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';
  if (g === 'listen') return `<svg ${base}><path d="M11 5 6.5 9H3v6h3.5L11 19V5Z"/><path d="M15 9a4 4 0 0 1 0 6"/><path d="M17.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>`;
  if (g === 'spell') return `<svg ${base}><rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h.01M9 10h.01M12 10h.01M15 10h.01M18 10h.01M8 14h8"/></svg>`;
  if (g === 'sentence') return `<svg ${base}><path d="M4 6h7M4 12h10M4 18h6"/><path d="M15 14l2 2 4-4"/></svg>`;
  if (g === 'recite') return `<svg ${base}><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/><path d="M12 7v4"/><path d="M9.5 11a2.5 2.5 0 0 0 5 0"/></svg>`;
  return `<svg ${base}><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m10 9 5 3-5 3V9Z"/></svg>`;
}

function gameRenderWeak() {
  const s = GAME.stage;
  const weak = (s && s.weak) || [];
  const card = $('game-weak-card');
  if (!weak.length) { card.hidden = true; return; }
  card.hidden = false;
  card.innerHTML = '<h3>弱点小怪</h3>' + weak.map(w => {
    const hp = Math.max(0, w.hp);
    return `<div class="game-barline"><span class="lbl">${esc(w.tag)}</span><span class="track"><i style="width:${Math.min(100, hp * 12)}%"></i></span><span class="num">${hp > 0 ? '差 ' + hp : '已压制'}</span></div>`;
  }).join('') + '<p class="game-foot-hint">答错对应类型的题会让小怪长血，答对同类题会削血。</p>';
  const week = (s && s.weekly) || [];
  const wcard = $('game-week-card');
  if (!week.length) { wcard.hidden = true; return; }
  wcard.hidden = false;
  const max = Math.max(...week.map(x => x.n), 1);
  wcard.innerHTML = '<h3>本周错误类型</h3>' + week.map(x =>
    `<div class="game-barline"><span class="lbl">${esc(x.tag)}</span><span class="track"><i style="width:${Math.round(x.n / max * 100)}%"></i></span><span class="num">${x.n}</span></div>`).join('');
}

function gameRenderDirs(q) {
  const list = $('game-dir-list');
  const key = String(q || '').toLowerCase();
  const items = (GAME.dirs || []).filter(x => !key || [x.title, x.name, x.path, x.notebook, x.book].join(' ').toLowerCase().includes(key));
  if (!items.length) { list.innerHTML = '<p class="hint">没有匹配的目录。</p>'; return; }
  list.innerHTML = items.map(x => {
    const cur = x.dir_id === GAME.dir;
    const sub = (x.sub || (x.notebook + ' · ' + x.word_count + ' 词')) + (cur ? ' · 当前' : '');
    return `<button class="gamedir-item ${cur ? 'on' : ''}" type="button" data-id="${escAttr(x.dir_id)}"><b>${esc(x.title || x.name)}</b><span>${esc(sub)}</span></button>`;
  }).join('');
  list.querySelectorAll('.gamedir-item').forEach(el => {
    el.onclick = async () => {
      GAME.dir = el.dataset.id;
      $('game-dir-mask').style.display = 'none';
      await gameLoadStage();
    };
  });
  if (!key) {
    const cur = list.querySelector('.gamedir-item.on');
    if (cur) setTimeout(() => { try { cur.scrollIntoView({ block: 'center' }); } catch (e) {} }, 30);
  }
}

// ---------- 局内 ----------
function gameOpenMask() {
  $('game-mask').hidden = false;
  document.body.classList.add('game-on');
  $('game-pause').hidden = true;
  $('game-confirm').hidden = true;
  $('game-nextbar').hidden = true;
  $('game-feedback').textContent = '';
  $('game-feedback').className = 'game-feedback';
}

function gameClose() {
  requests.cancel('game-start');
  const r = GAME.round;
  gameStopReciteAudio();
  gameRecRelease();
  if (r) {
    clearTimeout(r.qTimer);
    clearTimeout(r.nextTimer);
    clearInterval(r.roundTimer);
  }
  if (GAME.audio) { try { GAME.audio.pause(); } catch (e) {} GAME.audio = null; }
  GAME.round = null;
  $('game-mask').hidden = true;
  document.body.classList.remove('game-on');
  $('game-pause').hidden = true;
  $('game-confirm').hidden = true;
  $('game-nextbar').hidden = true;
  $('game-stagearea').innerHTML = '';
  $('game-feedback').textContent = '';
  $('game-feedback').className = 'game-feedback';
}

async function gameStart(game, opts = {}) {
  if (GAME.round) return;
  try { wsStopAudio(); } catch (e) {}
  if (!GAME.dir) { await gameOpenDirs(true); return; }
  const diff = gameDiffOf(game);
  const load = requests.begin('game-start');
  let qs = [];
  let recLessonID = opts.lessonID || '';
  if (opts.revenge) {
    qs = (opts.questions || []).slice(0, 3);
  } else {
    try {
      const r = await api('/game/questions', {
        signal: load.signal,
        method: 'POST',
        body: JSON.stringify({ dir_id: GAME.dir, game, difficulty: diff }),
      });
      qs = r.items || [];
      if (r.difficulty) GAME.diff[game] = r.difficulty;
      if (r.lesson_id) recLessonID = r.lesson_id;
    } catch (e) {
      if (load.current()) toast(e.message || '出题失败');
      return;
    }
  }
  if (!qs.length) { toast('本关这个玩法素材不足，换一关试试'); return; }
  const perLimit = 0;
  const replayMax = game === 'listen'
    ? (diff === 'easy' ? 99 : diff === 'normal' ? 2 : 1)
    : game === 'spell'
      ? (diff === 'easy' ? 99 : diff === 'normal' ? 1 : 0)
      : game === 'clip' ? 1 : 0;
  GAME.round = {
    game, diff, timed: game === 'recite' ? false : (opts.revenge ? true : GAME.timed), revenge: !!opts.revenge,
    questions: qs, i: 0, results: [], correct: 0, combo: 0, maxCombo: 0,
    answered: false, paused: false, finishing: false,
    timeLeft: opts.revenge ? 20 : (game === 'sentence' || game === 'recite' ? 90 : 60),
    perLimit, qTimer: 0, nextTimer: 0, roundTimer: 0, qStart: 0,
    replayLeft: replayMax, replayMax, lessonID: recLessonID, selfUsed: false,
    prevBest: opts.revenge ? null : gamePrevBest(game, diff),
  };
  if (game === 'recite' && recLessonID) {
    try {
      await gameReciteAudioFetch(recLessonID, load.signal);
    } catch (e) {
      if (!load.current()) return;
      GAME.recAudioURL = '';
      GAME.recAudioLesson = '';
    }
  }
  if (!load.current()) return;
  gameOpenMask();
  gameRenderQuestion();
  gameStartTimer();
}

function gameStartTimer() {
  const r = GAME.round;
  if (!r || !r.timed) {
    $('game-timer').textContent = r && r.game === 'recite' ? '不限时' : '练习';
    $('game-timer').classList.remove('low');
    return;
  }
  gameUpdateTimer();
  r.roundTimer = setInterval(() => {
    if (!GAME.round || GAME.round.paused || GAME.round.finishing) return;
    r.timeLeft -= 0.2;
    gameUpdateTimer();
    if (r.timeLeft <= 0) {
      clearInterval(r.roundTimer);
      gameFinish(true);
    }
  }, 200);
}

function gameUpdateTimer() {
  const r = GAME.round;
  if (!r) return;
  if (!r.timed) { $('game-timer').textContent = r.game === 'recite' ? '不限时' : '练习'; return; }
  const sec = Math.max(0, Math.ceil(r.timeLeft));
  $('game-timer').textContent = sec + 's';
  $('game-timer').classList.toggle('low', sec <= 10);
}

function gameUpdateStats() {
  const r = GAME.round;
  if (!r) return;
  const meta = GAME_META[r.game] || GAME_META.listen;
  $('game-qstat').textContent = meta.title + ' · ' + Math.min(r.i + 1, r.questions.length) + '/' + r.questions.length;
  const pct = Math.round(r.i / r.questions.length * 100);
  $('game-bar-fill').style.width = pct + '%';
  gameUpdateTimer();
  $('game-combo').textContent = 'x' + r.combo;
}

function gameUpdateCombo() {
  const r = GAME.round;
  if (!r) return;
  $('game-combo').textContent = 'x' + r.combo;
  const el = $('game-combo');
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');
}

function gameFeedback(text, ok) {
  const el = $('game-feedback');
  el.textContent = text || '';
  el.className = 'game-feedback' + (ok === true ? ' ok' : ok === false ? ' bad' : '');
}

function gameRecord(correct, ms, q, self) {
  const r = GAME.round;
  if (!r || r.answered) return;
  r.answered = true;
  if (self) r.selfUsed = true;
  clearTimeout(r.qTimer);
  r.results.push({ correct, tag: q.tag || '其他', ms: Math.max(0, Math.min(ms || 0, 120000)), word_id: q.word_id || '', self: !!self, q });
  if (correct) {
    r.correct++;
    r.combo += 1;
    r.maxCombo = Math.max(r.maxCombo, r.combo);
    if (q.gold && r.timed) { r.timeLeft += 2; gameUpdateTimer(); }
    gameTone(520 + Math.min(r.combo, 20) * 18, 0.12);
    gameVibrate(10);
  } else {
    r.combo = 0;
    gameTone(170, 0.18, 'sine');
    gameVibrate([18, 40, 18]);
  }
  gameUpdateCombo();
}

function gameNextOrFinish() {
  const r = GAME.round;
  if (!r) return;
  $('game-nextbar').hidden = true;
  if (r.timed && r.timeLeft <= 0) { gameFinish(true); return; }
  if (r.i + 1 >= r.questions.length) { gameFinish(false); return; }
  r.i++;
  gameRenderQuestion();
}

function gameShowNext() {
  const r = GAME.round;
  if (!r || r.finishing) return;
  $('game-next-main').textContent = r.i + 1 >= r.questions.length ? '看结算' : '下一题';
  $('game-next-main').onclick = gameNextOrFinish;
  $('game-nextbar').hidden = false;
}

function gameRenderQuestion() {
  const r = GAME.round;
  if (!r) return;
  if (r.i >= r.questions.length) { gameFinish(false); return; }
  gameStopReciteAudio();
  r.answered = false;
  r.paused = false;
  gameRecRelease();
  clearTimeout(r.qTimer);
  clearTimeout(r.nextTimer);
  $('game-nextbar').hidden = true;
  gameFeedback('');
  gameUpdateStats();
  const q = r.questions[r.i];
  if (r.game === 'listen') gameRenderListen(q);
  else if (r.game === 'spell') gameRenderSpell(q);
  else if (r.game === 'sentence') gameRenderSentence(q);
  else if (r.game === 'recite') gameRenderRecite(q);
  else gameRenderClip(q);
}

function gameGoldHTML(q) {
  return q.gold ? '<div class="game-gold">金题 ×2</div>' : '';
}

function gameMeaning(s) {
  try { return zhSpeechText(s) || s || ''; } catch (e) { return s || ''; }
}

function gameReplayLabel() {
  const r = GAME.round;
  if (!r) return '';
  if (r.replayLeft >= 99) return '重听';
  if (r.replayLeft <= 0) return '不能重听';
  return '重听（剩 ' + r.replayLeft + ' 次）';
}

function gameBindSpeaker(q, isClip) {
  const r = GAME.round;
  const spk = $('g-speaker');
  const rep = $('g-replay');
  const play = async () => {
    if (r !== GAME.round || r.paused || r.finishing || r.questions[r.i] !== q) return;
    gameStopReciteAudio();
    const signal = audioCoordinator.begin();
    spk.classList.add('playing');
    try {
      await audioCoordinator.play(signal, () => isClip ? q.audio_url : wordAudioBlobURL(q.word_id, q.reading, false, signal),
        { start: playUnlock, ready: a => { GAME.audio = a; } });
    } catch {} finally { if (!signal.aborted) spk.classList.remove('playing'); }
  };
  spk.onclick = play;
  if (rep) {
    rep.textContent = gameReplayLabel();
    rep.onclick = () => {
      if (!r) return;
      if (r.replayLeft <= 0) { toast('本档不能再重听'); return; }
      if (r.replayLeft < 99) r.replayLeft--;
      rep.textContent = gameReplayLabel();
      play();
    };
  }
  play();
  return play;
}

// 听音辨假名
function gameRenderListen(q) {
  const r = GAME.round;
  const area = $('game-stagearea');
  area.innerHTML = `${gameGoldHTML(q)}
    <div class="game-prompt"><div class="sub">听发音，选出正确假名</div></div>
    <button class="game-speaker" id="g-speaker" type="button" aria-label="播放发音">${SVG_SPEAK}</button>
    <button class="game-replay" id="g-replay" type="button"></button>
    <div class="game-opts" id="g-opts">${q.options.map((o, i) => `<button class="game-opt" type="button" data-i="${i}">${esc(o)}</button>`).join('')}</div>
    <div class="game-listen-answer" id="g-answer-card" hidden></div>`;
  gameBindSpeaker(q, false);
  area.querySelectorAll('#g-opts .game-opt').forEach(b => {
    b.onclick = () => gameListenAnswer(parseInt(b.dataset.i, 10));
  });
  r.qStart = Date.now();
}

function gameListenAnswer(idx) {
  const r = GAME.round;
  if (!r || r.answered) return;
  const q = r.questions[r.i];
  const ms = Date.now() - r.qStart;
  const correct = idx >= 0 && q.options[idx] === q.answer;
  r.questions[r.i].__picked = idx;
  document.querySelectorAll('#g-opts .game-opt').forEach((b, i) => {
    b.disabled = true;
    if (q.options[i] === q.answer) b.classList.add('correct');
    if (i === idx && !correct) b.classList.add('wrong');
  });
  gameRecord(correct, ms, q);
  const card = $('g-answer-card');
  if (card) {
    const mean = gameMeaning(q.meaning) || q.meaning || '—';
    card.hidden = false;
    card.classList.toggle('bad', !correct);
    card.innerHTML = `<div class="w">${esc(q.surface || '')}${q.reading && q.reading !== q.surface ? ` <span class="r">${esc(q.reading)}</span>` : ''}</div><div class="m">${esc(mean)}</div>`;
  }
  if (correct) {
    gameFeedback('听对了', true);
  } else {
    gameFeedback(q.tag ? q.tag + '没听出来' : '没听出来', false);
    r.qTimer = setTimeout(() => {
      if (GAME.round === r && !r.paused && r.questions[r.i] === q) gameBindSpeaker(q, false);
    }, 300);
  }
  gameShowNext();
}

// 假名键盘
const GK_SEION = [
  ['あ', 'い', 'う', 'え', 'お'], ['か', 'き', 'く', 'け', 'こ'], ['さ', 'し', 'す', 'せ', 'そ'],
  ['た', 'ち', 'つ', 'て', 'と'], ['な', 'に', 'ぬ', 'ね', 'の'], ['は', 'ひ', 'ふ', 'へ', 'ほ'],
  ['ま', 'み', 'む', 'め', 'も'], ['や', '', 'ゆ', '', 'よ'], ['ら', 'り', 'る', 'れ', 'ろ'],
  ['わ', '', 'を', '', 'ん'],
];
const GK_DAKU = [
  ['が', 'ぎ', 'ぐ', 'げ', 'ご'], ['ざ', 'じ', 'ず', 'ぜ', 'ぞ'], ['だ', 'ぢ', 'づ', 'で', 'ど'],
  ['ば', 'び', 'ぶ', 'べ', 'ぼ'], ['ぱ', 'ぴ', 'ぷ', 'ぺ', 'ぽ'], ['ゔ', '', '', '', ''],
];
const GK_SMALL = [
  ['ゃ', 'ゅ', 'ょ', 'っ', 'ー'], ['ぁ', 'ぃ', 'ぅ', 'ぇ', 'ぉ'],
];
const GK_FLAT = GK_SEION.flat().filter(Boolean);

function gameRenderSpell(q) {
  const r = GAME.round;
  r.spellEntered = '';
  r.spellErr = 0;
  r.spellLayer = 'seion';
  const diff = r.diff;
  let prompt = '';
  if (diff === 'easy') prompt = `<div class="main">${esc(q.surface || '')}</div><div class="sub">${esc(gameMeaning(q.meaning))}</div>`;
  else if (diff === 'normal') prompt = `<div class="sub">${esc(gameMeaning(q.meaning))}</div>`;
  else prompt = '<div class="sub">听发音，拼出这个词的读音</div>';
  const area = $('game-stagearea');
  area.innerHTML = `${gameGoldHTML(q)}
    <div class="game-prompt">${prompt}</div>
    <button class="game-speaker" id="g-speaker" type="button" aria-label="播放发音">${SVG_SPEAK}</button>
    <button class="game-replay" id="g-replay" type="button"></button>
    <div class="game-slots" id="g-slots"></div>
    <div id="g-kbd"></div>`;
  gameBindSpeaker(q, false);
  gameRenderSpellSlots();
  gameRenderKeyboard(diff);
  r.qStart = Date.now();
}

function gameRenderSpellSlots() {
  const r = GAME.round;
  const q = r.questions[r.i];
  const rs = Array.from(q.reading);
  const entered = Array.from(r.spellEntered || '');
  $('g-slots').innerHTML = rs.map((ch, i) =>
    `<span class="game-slot ${i < entered.length ? 'filled good' : ''}">${i < entered.length ? esc(entered[i]) : '·'}</span>`).join('');
}

function gameRenderKeyboard(diff) {
  const box = $('g-kbd');
  const r = GAME.round;
  if (!box || !r) return;
  const q = r.questions[r.i];
  if (diff === 'easy') {
    const need = Array.from(new Set(Array.from(q.reading)));
    const extras = GK_FLAT.filter(k => !need.includes(k)).sort(() => Math.random() - 0.5).slice(0, 2);
    const keys = need.concat(extras).sort(() => Math.random() - 0.5);
    const rows = [];
    for (let i = 0; i < keys.length; i += 5) rows.push(keys.slice(i, i + 5));
    box.innerHTML = rows.map(row => `<div class="game-kbd-row">${row.map(k => `<button class="game-key" type="button">${esc(k)}</button>`).join('')}</div>`).join('') +
      `<div class="game-key-actions"><button type="button" id="g-back">退格</button></div>`;
  } else {
    const layers = [
      { id: 'seion', label: '清音', rows: GK_SEION },
      { id: 'daku', label: '浊音', rows: GK_DAKU },
      { id: 'small', label: '小字', rows: GK_SMALL },
    ];
    const cur = layers.find(x => x.id === r.spellLayer) || layers[0];
    box.innerHTML = `<div class="game-kbd-tabs">${layers.map(l => `<button type="button" data-layer="${l.id}" class="${l.id === cur.id ? 'on' : ''}">${l.label}</button>`).join('')}</div>` +
      cur.rows.map(row => `<div class="game-kbd-row">${row.map(k => k ? `<button class="game-key" type="button">${esc(k)}</button>` : '<button class="game-key blank" type="button"></button>').join('')}</div>`).join('') +
      `<div class="game-key-actions"><button type="button" id="g-back">退格</button></div>`;
    box.querySelectorAll('[data-layer]').forEach(b => {
      b.onclick = () => { r.spellLayer = b.dataset.layer; gameRenderKeyboard(diff); };
    });
  }
  box.querySelectorAll('.game-key').forEach(b => {
    if (!b.textContent) return;
    b.onclick = () => gameSpellKey(b);
  });
  const back = $('g-back');
  if (back) back.onclick = () => { r.spellEntered = (r.spellEntered || '').slice(0, -1); gameRenderSpellSlots(); };
}

function gameSpellKey(btn) {
  const r = GAME.round;
  if (!r || r.answered) return;
  const q = r.questions[r.i];
  const rs = Array.from(q.reading);
  const pos = Array.from(r.spellEntered || '').length;
  if (pos >= rs.length) return;
  const k = btn.textContent;
  if (k === rs[pos]) {
    r.spellEntered += k;
    gameRenderSpellSlots();
    gameTone(640, 0.05);
    if (r.spellEntered.length === rs.length) gameSpellDone();
  } else {
    r.spellErr++;
    r.combo = 0;
    gameUpdateCombo();
    gameTone(150, 0.12);
    btn.classList.remove('shake');
    void btn.offsetWidth;
    btn.classList.add('shake');
    gameVibrate(15);
  }
}

function gameSpellDone() {
  const r = GAME.round;
  const q = r.questions[r.i];
  const ms = Date.now() - r.qStart;
  const correct = r.spellErr === 0;
  gameRecord(correct, ms, q);
  if (correct) gameFeedback('拼对了 · ' + q.surface + '（' + q.reading + '）· ' + (q.meaning || ''), true);
  else gameFeedback('拼写有失误 · ' + q.surface + '（' + q.reading + '）', false);
  gameShowNext();
}

// 语法拼句
function gameRenderSentence(q) {
  const r = GAME.round;
  r.sentAttempts = 0;
  r.sentOrder = [];
  r.sentPool = q.chunks.map((c, i) => ({ c, i })).sort(() => Math.random() - 0.5);
  const area = $('game-stagearea');
  area.innerHTML = `${gameGoldHTML(q)}
    <div class="game-prompt"><div class="sub">按正确语序排列词块</div></div>
    <div class="game-sent-zh">${esc(q.translation || '')}</div>
    <div class="game-slots" id="g-slots"></div>
    <div class="game-chunks" id="g-chunks"></div>
    <div class="game-check-row">
      <button class="btn accent game-check" id="g-check" type="button">检查</button>
      <button class="btn ghost game-check-sm" id="g-answer" type="button">看答案</button>
    </div>`;
  gameRenderSentenceSlots();
  $('g-check').onclick = gameCheckSentence;
  $('g-answer').onclick = () => {
    if (!GAME.round || GAME.round.answered) return;
    const rr = GAME.round;
    const qq = rr.questions[rr.i];
    const ms = Date.now() - rr.qStart;
    gameRecord(false, ms, qq);
    gameShowSentenceAnswer(qq, false);
    gameShowNext();
  };
  r.qStart = Date.now();
}

function gameRenderSentenceSlots() {
  const r = GAME.round;
  const q = r.questions[r.i];
  const slots = $('g-slots');
  const chunks = $('g-chunks');
  slots.innerHTML = q.chunks.map((_, i) => {
    const it = r.sentOrder[i];
    return `<button class="game-slot ${it ? 'filled' : ''}" type="button" data-slot="${i}">${it ? esc(it.c) : '·'}</button>`;
  }).join('');
  chunks.innerHTML = r.sentPool.map(p => {
    const used = r.sentOrder.some(x => x && x.i === p.i);
    return `<button class="game-chunk ${used ? 'used' : ''}" type="button" data-ci="${p.i}">${esc(p.c)}</button>`;
  }).join('');
  slots.querySelectorAll('[data-slot]').forEach(b => {
    b.onclick = () => {
      const i = parseInt(b.dataset.slot, 10);
      if (!r.sentOrder[i]) return;
      r.sentOrder.splice(i, 1);
      gameRenderSentenceSlots();
    };
  });
  chunks.querySelectorAll('[data-ci]').forEach(b => {
    b.onclick = () => {
      if (r.sentOrder.length >= q.chunks.length) return;
      const p = r.sentPool.find(x => String(x.i) === b.dataset.ci);
      if (!p || r.sentOrder.some(x => x && x.i === p.i)) return;
      r.sentOrder.push(p);
      gameRenderSentenceSlots();
    };
  });
}

function gameCheckSentence() {
  const r = GAME.round;
  if (!r || r.answered) return;
  const q = r.questions[r.i];
  if (r.sentOrder.length < q.chunks.length) { toast('先把词块都排进去'); return; }
  const ok = r.sentOrder.every((x, i) => x.i === i);
  if (ok) {
    clearTimeout(r.qTimer);
    const ms = Date.now() - r.qStart;
    gameRecord(true, ms, q);
    gameShowSentenceAnswer(q, true);
    gameShowNext();
    return;
  }
  r.sentAttempts++;
  r.combo = 0;
  gameUpdateCombo();
  gameTone(160, 0.16);
  gameVibrate(20);
  let firstBad = -1;
  for (let i = 0; i < q.chunks.length; i++) {
    if (!r.sentOrder[i] || r.sentOrder[i].i !== i) { firstBad = i; break; }
  }
  const slots = document.querySelectorAll('#g-slots .game-slot');
  if (slots[firstBad]) { slots[firstBad].classList.add('bad'); setTimeout(() => slots[firstBad] && slots[firstBad].classList.remove('bad'), 700); }
  if (r.sentAttempts >= 2) {
    const ms = Date.now() - r.qStart;
    gameRecord(false, ms, q);
    gameShowSentenceAnswer(q, false);
    gameShowNext();
  } else {
    gameFeedback('顺序不对：第 ' + (firstBad + 1) + ' 块应该换个位置' + (q.pattern ? ' · ' + q.pattern : ''), false);
  }
}

function gameShowSentenceAnswer(q, correct) {
  const area = $('game-stagearea');
  area.innerHTML = `<div class="game-answer">${rubyHTML(q.ruby) || esc(q.text)}<div class="zh">${esc(q.translation || '')}</div></div>`;
  gameFeedback(correct ? '排对了' : '看一遍原句：' + (q.pattern || ''), correct);
  gameStopReciteAudio();
  audioCoordinator.play(audioCoordinator.begin(), signal => sayBlobURL(q.text, undefined, q.ruby, signal),
    { start: playUnlock, ready: a => { GAME.audio = a; } }).catch(() => {});
}

// 原声听力
function gameRenderClip(q) {
  const r = GAME.round;
  const area = $('game-stagearea');
  area.innerHTML = `${gameGoldHTML(q)}
    <div class="game-prompt"><div class="sub">听原声，选出句子里出现的词</div></div>
    <button class="game-speaker" id="g-speaker" type="button" aria-label="播放原声">${SVG_SPEAK}</button>
    <button class="game-replay" id="g-replay" type="button"></button>
    <div class="game-opts" id="g-opts">${q.word_options.map(o => `<button class="game-opt word" type="button" data-wid="${escAttr(o.word_id)}">${esc(o.surface)}</button>`).join('')}</div>`;
  gameBindSpeaker(q, true);
  area.querySelectorAll('#g-opts .game-opt').forEach(b => {
    b.onclick = () => gameClipAnswer(b);
  });
  r.qStart = Date.now();
}

function gameClipAnswer(btn) {
  const r = GAME.round;
  if (!r || r.answered) return;
  const q = r.questions[r.i];
  const ms = Date.now() - r.qStart;
  const correct = btn.dataset.wid === q.answer_id;
  document.querySelectorAll('#g-opts .game-opt').forEach(b => {
    b.disabled = true;
    if (b.dataset.wid === q.answer_id) b.classList.add('correct');
    if (b === btn && !correct) b.classList.add('wrong');
  });
  gameRecord(correct, ms, q);
  const line = `${q.surface}${q.reading && q.reading !== q.surface ? '（' + q.reading + '）' : ''} · ${q.meaning || ''}`;
  const clip = q.clip_text ? ' 原句：' + q.clip_text : '';
  gameFeedback((correct ? '选对了 · ' : '听到的是 · ') + line + clip, correct);
  gameShowNext();
}

// 课文背诵
const GREC = { stream: null, rec: null, chunks: [], timer: 0, tick: 0, t0: 0 };

function gameRecRelease() {
  requests.cancel('game-mic');
  clearTimeout(GREC.timer); GREC.timer = 0;
  clearInterval(GREC.tick); GREC.tick = 0;
  const rec = GREC.rec;
  GREC.rec = null;
  if (rec) {
    rec.onstop = null;
    try { rec.stop(); } catch (e) {}
  }
  if (GREC.stream) {
    GREC.stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
    GREC.stream = null;
  }
  const mic = $('g-mic');
  if (mic) { mic.classList.remove('on'); mic.disabled = false; }
}

async function gameReciteAudioFetch(lessonID, signal) {
  if (GAME.recAudioLesson === lessonID && GAME.recAudioURL) return GAME.recAudioURL;
  const r = await fetchAuth('/api/v1/recitation/lessons/' + lessonID + '/audio', { signal });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const blob = await r.blob();
  signal.throwIfAborted();
  if (GAME.recAudioURL) URL.revokeObjectURL(GAME.recAudioURL);
  GAME.recAudioURL = URL.createObjectURL(blob);
  GAME.recAudioLesson = lessonID;
  return GAME.recAudioURL;
}

let RECITE_RAF = 0;

function gameStopReciteAudio() {
  audioCoordinator.stop();
  $('g-speaker')?.classList.remove('playing');
  if (RECITE_RAF) { cancelAnimationFrame(RECITE_RAF); RECITE_RAF = 0; }
  if (GAME.audio) { GAME.audio.pause(); GAME.audio = null; }
}

async function gamePlayRecite(q) {
  const r = GAME.round;
  const spk = $('g-speaker');
  if (!r) return;
  gameStopReciteAudio();
  if (!GAME.recAudioURL || GAME.recAudioLesson !== r.lessonID) {
    // 原声拿不到时用同句注音合成音兜底，保证背诵关可玩
    try {
      const signal = audioCoordinator.begin();
      await audioCoordinator.play(signal, () => sayBlobURL(q.text, undefined, q.ruby, signal), {
        start: playUnlock,
        ready(a) { GAME.audio = a; if (spk) spk.classList.add('playing'); },
      });
      if (spk) spk.classList.remove('playing');
      if (signal.aborted) return;
      if (!GAME.reciteTtsNotice) { GAME.reciteTtsNotice = true; toast('课文原声暂时不可用，先用合成音'); }
    } catch (e) {
      if (spk) spk.classList.remove('playing');
    }
    return;
  }
  try {
    if (GAME.audio) { try { GAME.audio.pause(); } catch (e) {} }
    const a = audioCoordinator.create(GAME.recAudioURL);
    GAME.audio = a;
    const start = Math.max(0, (q.start_ms || 0) / 1000);
    const end = Math.max(start + 0.3, (q.end_ms || 0) / 1000);
    a.addEventListener('loadedmetadata', async () => {
      if (GAME.audio !== a) return;
      try { a.currentTime = Math.min(start, Math.max(0, (a.duration || start + 1) - 0.05)); } catch (e) {}
      if (spk) spk.classList.add('playing');
      try {
        await playUnlock(a);
        // timeupdate 只有约 4Hz，会跨进下一句；用逐帧检查精确停在句尾
        const tick = () => {
          if (GAME.audio !== a) { RECITE_RAF = 0; return; }
          if (!a.paused && a.currentTime >= end - 0.02) {
            a.pause();
            RECITE_RAF = 0;
            if (spk) spk.classList.remove('playing');
            return;
          }
          RECITE_RAF = requestAnimationFrame(tick);
        };
        cancelAnimationFrame(RECITE_RAF);
        RECITE_RAF = requestAnimationFrame(tick);
      } catch (e) {
        if (spk) spk.classList.remove('playing');
      }
    }, { once: true });
    a.onended = () => {
      if (RECITE_RAF) { cancelAnimationFrame(RECITE_RAF); RECITE_RAF = 0; }
      if (spk) spk.classList.remove('playing');
    };
    a.load();
  } catch (e) {
    if (spk) spk.classList.remove('playing');
  }
}

function gameRecHintHTML(q, diff) {
  const chars = Array.from(q.text || '');
  const punct = /[\s、。，．！？!?「」『』（）()…]/;
  const show = diff === 'easy' ? 2 : diff === 'normal' ? 1 : 0;
  let n = 0;
  return chars.map(c => {
    if (punct.test(c)) return esc(c);
    const out = n < show ? esc(c) : '○';
    n++;
    return out;
  }).join('');
}

function gameRenderRecite(q) {
  const r = GAME.round;
  gameRecRelease();
  if (GAME.audio) { try { GAME.audio.pause(); } catch (e) {} }
  const area = $('game-stagearea');
  area.innerHTML = `<div class="game-prompt"><div class="sub">听原声，背出这句日语</div></div>
    <button class="game-speaker" id="g-speaker" type="button" aria-label="播放本句原声">${SVG_SPEAK}</button>
    <div class="game-recite-zh">${esc(q.translation || '')}</div>
    <div class="game-recite-hint" id="g-rec-hint">${gameRecHintHTML(q, r.diff)}</div>
    <button class="game-mic" id="g-mic" type="button" aria-label="开始背诵录音">${SVG_MIC}</button>
    <div class="game-recite-state" id="g-rec-state">点麦克风开始背诵（最多 15 秒）</div>
    <div class="game-recite-actions">
      <button class="btn ghost" id="g-rec-show" type="button">看答案</button>
      ${!r.timed ? '<button class="btn ghost" id="g-rec-self" type="button">会背了（自评）</button>' : ''}
    </div>`;
  $('g-speaker').onclick = () => gamePlayRecite(q);
  $('g-mic').onclick = () => {
    if (GREC.rec && GREC.rec.state === 'recording') gameRecStop();
    else gameRecStart(q);
  };
  $('g-rec-show').onclick = () => gameReciteReveal(q);
  const self = $('g-rec-self');
  if (self) self.onclick = () => gameReciteSelf(q);
  r.qStart = Date.now();
  gamePlayRecite(q);
}

async function gameRecStart(q) {
  const micRequest = requests.begin('game-mic');
  const st = $('g-rec-state');
  const mic = $('g-mic');
  gameStopReciteAudio();
  const spk = $('g-speaker');
  if (spk) spk.classList.remove('playing');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    if (st) st.textContent = '当前浏览器不支持录音，可以点「会背了」自评。';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    if (!micRequest.current()) { stream.getTracks().forEach(t => t.stop()); return; }
    GREC.stream = stream;
    const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    const mime = types.find(m => window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
    const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    GREC.rec = rec;
    GREC.chunks = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) GREC.chunks.push(e.data); };
    rec.onstop = () => { if (micRequest.current()) gameRecFinish(q); };
    rec.start(250);
    GREC.t0 = Date.now();
    if (mic) mic.classList.add('on');
    if (st) { st.classList.add('on'); st.textContent = '正在听… 0.0s / 15s'; }
    GREC.tick = setInterval(() => {
      if (!st) return;
      const s = Math.min(15, (Date.now() - GREC.t0) / 1000);
      st.textContent = `正在听… ${s.toFixed(1)}s / 15s`;
    }, 200);
    GREC.timer = setTimeout(() => gameRecStop(), 15000);
  } catch (e) {
    if (!micRequest.current()) return;
    if (st) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      st.textContent = denied ? '麦克风权限被拒绝：允许后重试，或点「会背了」自评。' : '录音启动失败：' + ((e && e.message) || '请稍后再试');
    }
    gameRecRelease();
  }
}

function gameRecStop() {
  clearTimeout(GREC.timer); GREC.timer = 0;
  clearInterval(GREC.tick); GREC.tick = 0;
  const rec = GREC.rec;
  if (!rec || rec.state === 'inactive') return;
  const st = $('g-rec-state');
  if (st) st.textContent = '识别中…';
  const mic = $('g-mic');
  if (mic) mic.disabled = true;
  const q = GAME.round ? GAME.round.questions[GAME.round.i] : null;
  try { rec.stop(); } catch (e) { gameRecFinish(q); }
}

async function gameRecFinish(q) {
  const request = requests.begin('game-mic');
  const rec = GREC.rec;
  GREC.rec = null;
  if (GREC.stream) {
    GREC.stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
    GREC.stream = null;
  }
  const chunks = GREC.chunks;
  GREC.chunks = [];
  const st = $('g-rec-state');
  const mic = $('g-mic');
  if (mic) { mic.disabled = false; mic.classList.remove('on'); }
  if (!chunks.length) {
    if (st) st.textContent = '没录到声音，再试一次。';
    return;
  }
  try {
    const wav = await oralWav(new Blob(chunks, { type: (rec && rec.mimeType) || 'audio/webm' }));
    const r = await fetchAuth('/api/v1/speech/recognize', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wav, signal: request.signal });
    const b = await r.json().catch(() => ({}));
    if (!request.current()) return;
    if (!r.ok) throw new Error((b && b.error && b.error.message) || ('HTTP ' + r.status));
    const text = String(b.text || '').trim();
    if (!text) {
      if (st) st.textContent = /Silence|Timeout/i.test(b.status || '') ? '没听到声音，再试一次。' : '没听清，再说一次。';
      return;
    }
    if (st) st.textContent = '识别完成';
    gameReciteJudge(q, text);
  } catch (e) {
    if (request.current() && st) st.textContent = '识别失败：' + ((e && e.message) || '请稍后再试');
  }
}

function gameNormText(s) {
  return String(s || '').replace(/[\s、。，．！？!?「」『』（）()…・,\.]/g, '').toLowerCase();
}

function gameReciteKeys(q) {
  const toks = Array.isArray(q.ruby) ? q.ruby : [];
  const skip = new Set(['は', 'が', 'を', 'に', 'で', 'と', 'も', 'の', 'へ', 'や', 'か', 'ね', 'よ', 'な', 'だ', 'です', 'ます', 'ました', 'ません', 'て', 'た', 'って']);
  const keys = [];
  const seen = new Set();
  for (const t of toks) {
    const s = t && t[0];
    const rd = t && t[1];
    if (!s || skip.has(s) || seen.has(s)) continue;
    if (!rd && !/[一-龯々]/.test(s) && s.length < 2) continue;
    seen.add(s);
    keys.push([s, rd || '']);
  }
  return keys;
}

function gameLCS(a, b) {
  const n = a.length, m = b.length;
  if (!n || !m) return 0;
  let prev = new Array(m + 1).fill(0);
  let cur = new Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    const t = prev; prev = cur; cur = t;
    cur.fill(0);
  }
  return prev[m];
}

function gameReciteScore(q, text) {
  const keys = gameReciteKeys(q);
  const nt = gameNormText(text);
  const hits = keys.map(k => nt.includes(gameNormText(k[0])) || (k[1] && nt.includes(gameNormText(k[1]))));
  const hit = hits.filter(Boolean).length;
  const coverage = keys.length ? hit / keys.length : 0;
  const target = gameNormText(q.text);
  const rec = gameNormText(text);
  const sim = target ? gameLCS(target, rec) / target.length : 0;
  return { keys, hit, coverage, sim, missing: keys.filter((k, i) => !hits[i]).map(k => k[0]) };
}

function gameReciteJudge(q, text) {
  const r = GAME.round;
  if (!r || r.answered) return;
  const s = gameReciteScore(q, text);
  const correct = s.keys.length ? (s.coverage >= 0.8 && s.sim >= 0.35) : s.sim >= 0.7;
  const ms = Date.now() - r.qStart;
  gameRecord(correct, ms, q);
  if (correct) gameReciteMark(q);
  gameReciteShow(q, text, s, correct);
  gameShowNext();
}

function gameReciteShow(q, text, s, correct) {
  const area = $('game-stagearea');
  const stat = s ? `关键词 ${s.hit}/${s.keys.length} · 整句相似 ${Math.round(s.sim * 100)}%` : '';
  area.innerHTML = `<div class="game-recite-result">
    <div class="game-recite-zh">${esc(q.translation || '')}</div>
    <div class="game-answer">${rubyHTML(q.ruby) || esc(q.text)}</div>
    ${stat ? `<div class="game-recite-stats">${stat}</div>` : ''}
    ${text ? `<div class="game-recite-heard">识别：${esc(text)}</div>` : ''}
    ${s && s.missing.length ? `<div class="game-recite-miss">没听到：${esc(s.missing.join('、'))}</div>` : ''}
  </div>`;
  gameFeedback(correct ? '背得不错' : '再听一遍原声，注意漏掉的词', correct);
  gamePlayRecite(q);
}

function gameReciteMark(q) {
  const r = GAME.round;
  if (!r || !r.lessonID) return;
  api('/recitation/lessons/' + r.lessonID + '/progress', {
    method: 'POST',
    body: JSON.stringify({ line_no: q.line_no, kind: 'recite', result: '' }),
  }).catch(() => {});
}

function gameReciteReveal(q) {
  const r = GAME.round;
  if (!r || r.answered) return;
  gameRecRelease();
  if (r.timed) {
    gameRecord(false, 0, q);
    gameReciteShow(q, '', null, false);
    gameShowNext();
    return;
  }
  const area = $('game-stagearea');
  area.innerHTML = `<div class="game-recite-result">
    <div class="game-recite-zh">${esc(q.translation || '')}</div>
    <div class="game-answer">${rubyHTML(q.ruby) || esc(q.text)}</div>
  </div>`;
  const actions = document.createElement('div');
  actions.className = 'game-recite-actions';
  actions.innerHTML = '<button class="btn ghost" id="g-rec-skip" type="button">跳过</button><button class="btn accent" id="g-rec-self2" type="button">会背了（自评）</button>';
  area.appendChild(actions);
  $('g-rec-self2').onclick = () => gameReciteSelf(q);
  $('g-rec-skip').onclick = () => {
    if (!GAME.round || GAME.round.answered) return;
    gameRecord(false, 0, q);
    gameFeedback('本题跳过', false);
    gameShowNext();
  };
}

function gameReciteSelf(q) {
  const r = GAME.round;
  if (!r || r.answered) return;
  gameRecRelease();
  gameRecord(true, 0, q, true);
  gameReciteMark(q);
  gameReciteShow(q, '', null, true);
  gameShowNext();
}

// 结算
async function gameFinish(byTime) {
  const r = GAME.round;
  if (!r || r.finishing) return;
  r.finishing = true;
  gameStopReciteAudio();
  gameRecRelease();
  clearTimeout(r.qTimer);
  clearTimeout(r.nextTimer);
  clearInterval(r.roundTimer);
  $('game-nextbar').hidden = true;
  if (GAME.audio) { try { GAME.audio.pause(); } catch (e) {} }
  const total = r.results.length;
  const correct = r.correct;
  const avg = total ? Math.round(r.results.reduce((s, x) => s + (x.ms || 0), 0) / total) : 0;
  let server = null;
  if (total > 0) {
    try {
      server = await postResult(r, '/game/result', {
        dir_id: GAME.dir, game: r.revenge ? 'revenge' : r.game,
        difficulty: r.diff, timed: r.timed, timed_out: !!byTime && total < r.questions.length, max_combo: r.maxCombo,
        details: r.results.map(x => ({ correct: x.correct, tag: x.tag, ms: x.ms, word_id: x.word_id, self: !!x.self })),
      });
    } catch (e) {
      if (GAME.round === r) toast('成绩保存失败：' + (e.message || ''));
    }
  }
  if (GAME.round === r) gameRenderResult({ total, correct, avg, server, byTime });
}

function gameRenderResult({ total, correct, avg, server, byTime }) {
  const r = GAME.round;
  if (!r) return;
  const acc = total ? Math.round(correct / total * 100) : 0;
  const wrong = r.results.filter(x => !x.correct);
  const medal = (server && server.medal) || '';
  const weak = (server && server.weak) || [];
  const prev = r.prevBest;
  const shadow = prev && prev.avg_ms ? `影子 ${(prev.avg_ms / 1000).toFixed(1)}s` : '';
  const head = r.revenge ? '复仇局结束' : byTime && total < r.questions.length ? '时间到' : '本局结束';
  const unfinished = byTime && total < r.questions.length;
  const medalLine = medal ? GMEDAL_LABEL[medal] : (unfinished ? '时间到 · 未完成' : total ? '本局完成' : '还没答题');
  const bestLine = server && server.is_best ? '新纪录' : '';
  const wrongLines = wrong.map(x => {
    const q = x.q;
    if (q.kind === 'sentence') return `<div><b>${esc(q.pattern || '拼句')}</b> · ${esc(q.text)}<span class="zh"> ${esc(q.translation || '')}</span></div>`;
    if (q.kind === 'recite') return `<div><b>背诵</b> · ${esc(q.line_no ? '第 ' + q.line_no + ' 句 · ' : '')}${esc(q.text)}<span class="zh"> ${esc(q.translation || '')}</span></div>`;
    const rd = q.reading && q.reading !== q.surface ? '（' + q.reading + '）' : '';
    return `<div><b>${esc(q.surface || '')}</b>${esc(rd)} · ${esc(q.meaning || '')}</div>`;
  }).join('') || '<div>没有错题。</div>';
  const weakLine = weak.length
    ? '<div class="game-result-weak">' + weak.slice(0, 5).map(w => `<span>${esc(w.tag)} ${w.hp > 0 ? '差 ' + w.hp : '已压制'}</span>`).join('') + '</div>'
    : '';
  const reviewLine = server && server.review_tomorrow ? `明天会先复习这 ${server.review_tomorrow} 个错词` : '';
  const stampLine = !r.revenge && server && server.stamp ? '本关三项训练已通关盖章' : '';
  const area = $('game-stagearea');
  area.innerHTML = `<div class="game-result">
    <div class="game-result-medal ${medal}">${medalLine}${bestLine ? ' · ' + bestLine : ''}</div>
    <div class="game-result-nums">
      <div><b>${correct}/${total || r.questions.length}</b><span>正确</span></div>
      <div><b>${acc}%</b><span>准确率</span></div>
      <div><b>${(avg / 1000).toFixed(1)}s</b><span>平均反应</span></div>
    </div>
    <div class="game-result-line">最高连击 x${r.maxCombo}${shadow ? ' · ' + shadow + (avg && prev.avg_ms && avg < prev.avg_ms ? ' · 快过影子' : '') : ''}</div>
    ${r.selfUsed ? '<div class="game-result-line">含自评句 · 本局不计奖牌</div>' : ''}
    ${weakLine}
    ${reviewLine ? `<div class="game-result-line">${reviewLine}</div>` : ''}
    ${stampLine ? `<div class="game-result-line">${stampLine}</div>` : ''}
    <div class="game-wronglist" id="g-wronglist" hidden>${wrongLines}</div>
    <div class="game-result-btns">
      ${wrong.length && !r.revenge ? `<button class="btn accent" id="g-revenge" type="button">20 秒复仇局</button>` : ''}
      <button class="btn ${wrong.length && !r.revenge ? 'ghost' : 'accent'}" id="g-again" type="button">再来一局</button>
      <button class="btn ghost" id="g-wrongs" type="button">看错题</button>
      <button class="btn ghost" id="g-back" type="button">返回训练场</button>
    </div>
  </div>`;
  gameFeedback('');
  const rv = $('g-revenge');
  if (rv) rv.onclick = () => {
    const qs = wrong.map(x => x.q);
    if (!qs.length) return;
    GAME.round = null;
    gameStart(r.game, { revenge: true, questions: qs, lessonID: r.lessonID });
  };
  $('g-again').onclick = () => {
    const g = r.game;
    GAME.round = null;
    gameStart(g);
  };
  $('g-wrongs').onclick = () => {
    const w = $('g-wronglist');
    w.hidden = !w.hidden;
  };
  $('g-back').onclick = () => {
    gameClose();
    gameLoadStage();
  };
}

// 音效
let GAME_AC = null;
function gameVibrate(pattern) {
  try {
    if (!navigator.vibrate) return;
    if (navigator.userActivation && !navigator.userActivation.isActive) return;
    navigator.vibrate(pattern);
  } catch (e) {}
}

function gameTone(freq, dur, type) {
  if (!GAME.sound) return;
  try {
    GAME_AC = GAME_AC || new (window.AudioContext || window.webkitAudioContext)();
    if (GAME_AC.state === 'suspended') GAME_AC.resume();
    const o = GAME_AC.createOscillator();
    const g = GAME_AC.createGain();
    o.type = type || 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, GAME_AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.08, GAME_AC.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, GAME_AC.currentTime + (dur || 0.1));
    o.connect(g); g.connect(GAME_AC.destination);
    o.start(); o.stop(GAME_AC.currentTime + (dur || 0.1) + 0.02);
  } catch (e) {}
}

// 退出 / 暂停
function gameConfirmExit() {
  const r = GAME.round;
  if (!r || r.finishing) { gameClose(); gameLoadStage(); return; }
  if (!r.paused) {
    r.paused = true;
    clearTimeout(r.qTimer);
    clearTimeout(r.nextTimer);
    if (GAME.audio) { try { GAME.audio.pause(); } catch (e) {} }
  }
  gameStopReciteAudio();
  gameRecRelease();
  $('game-pause').hidden = true;
  $('game-confirm').hidden = false;
}

function gameConfirmCancel() {
  $('game-confirm').hidden = true;
  if (GAME.round) gameResume();
}

function gameConfirmOK() {
  $('game-confirm').hidden = true;
  gameClose();
  gameLoadStage();
}

function gameOnHidden() {
  const r = GAME.round;
  if (!r || r.finishing || r.paused) return;
  r.paused = true;
  gameStopReciteAudio();
  gameRecRelease();
  clearTimeout(r.qTimer);
  clearTimeout(r.nextTimer);
  $('game-pause').hidden = false;
}

function gameResume() {
  const r = GAME.round;
  if (!r) return;
  r.paused = false;
  $('game-pause').hidden = true;
  if (r.answered) return;
  r.qStart = Date.now();
}

// 绑定
setTimeout(() => { gameRefreshHome(); }, 1200);
$('home-game-btn').onclick = () => gameGo();
if ($('nb-train-btn')) $('nb-train-btn').onclick = () => gameGo(NB_CURDIR || '');
$('game-stage-btn').onclick = () => gameOpenDirs(false);
$('game-stage-change').onclick = () => gameOpenDirs(false);
$('game-dir-cancel').onclick = () => { $('game-dir-mask').style.display = 'none'; };
$('game-dir-q').oninput = e => gameRenderDirs(e.target.value.trim());
$('game-timed').onchange = e => {
  GAME.timed = e.target.checked;
  localStorage.setItem('ts_game_timed', GAME.timed ? '1' : '0');
};
$('game-sound').onchange = e => {
  GAME.sound = e.target.checked;
  localStorage.setItem('ts_game_sound', GAME.sound ? '1' : '0');
};
$('game-exit').onclick = gameConfirmExit;
$('game-resume').onclick = gameResume;
$('game-confirm-ok').onclick = gameConfirmOK;
$('game-confirm-cancel').onclick = gameConfirmCancel;
$('game-confirm').onclick = e => { if (e.target === $('game-confirm')) gameConfirmCancel(); };
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('game-confirm') && !$('game-confirm').hidden) {
    e.preventDefault();
    gameConfirmCancel();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) gameOnHidden();
});
