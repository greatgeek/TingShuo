var L16Pod = (() => {
  'use strict';

  const byId = id => document.getElementById('l16p-' + id);
  const entry = document.getElementById('nb-l16-pod');
  const sheet = byId('sheet');
  const audio = byId('audio');
  const list = byId('episode-list');
  const seek = byId('seek');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const STORE_KEY = 'ts_l16_pod_v1';
  const SPEED_OPTIONS = [1, 1.25, 1.5, 2, 0.75, 0.5];
  const DEFAULT_TOTAL = 6;
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const clamp = (value, max) => Math.min(max, Math.max(0, value));
  const episodeLabel = ep => '第' + ep.number + '集';
  const speaker = role => liveEpisode()?.hosts?.[role] || (role === 'a' ? '灵心' : '南川');

  const progress = readProgress();
  let episodes = null;
  let indexPromise;
  let current = null;
  let pendingSeek = null;
  let rate = 1;
  let sleeping = false;
  let continuous = false;
  let detached = false;
  let closeTimer = null;
  let toastTimer;
  let renderedCue = -2;
  let instantScroll = false;
  let lastSave = 0;
  let playerSession = 0;
  let requestingPip = false;

  function readProgress() {
    const saved = Object.create(null);
    try {
      const rows = JSON.parse(localStorage.getItem(STORE_KEY))?.episodes;
      for (const [number, row] of Object.entries(rows ?? {})) {
        if (!/^\d{2}$/.test(number) || !row || typeof row !== 'object') continue;
        const complete = row.complete === true;
        saved[number] = {
          position: !complete && Number.isFinite(row.position) ? Math.max(0, row.position) : 0,
          complete,
          updatedAt: Number.isFinite(row.updatedAt) ? Math.max(0, row.updatedAt) : 0
        };
      }
    } catch { /* Storage may be unavailable. */ }
    return saved;
  }

  function saveProgress() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ episodes: progress })); }
    catch { /* Keep progress in memory when storage is unavailable. */ }
  }

  function liveEpisode() { return episodes?.[current]; }
  function sheetVisible() { return sheet.open && closeTimer === null; }
  function isSheetOpen() { return sheet.open; }
  function isActive() { return sheet.open || detached || current !== null; }

  function timeLabel(seconds) {
    const whole = Math.floor(seconds);
    return String(Math.floor(whole / 60)).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
  }

  function completedCount() {
    const rows = episodes ?? Array.from({ length: DEFAULT_TOTAL }, (_, index) =>
      progress[String(index + 1).padStart(2, '0')]);
    return rows.filter(ep => ep?.complete).length;
  }

  function syncEntry() {
    const complete = completedCount();
    const total = episodes?.length ?? DEFAULT_TOTAL;
    document.getElementById('nb-l16-pod-label').textContent = '单词播客 · 已听 ' + complete + '/' + total;
    entry.setAttribute('aria-label', '打开第16课单词播客，已听完 ' + complete + ' 集，共 ' + total + ' 集');
  }

  function moveToast() {
    const source = byId(sheet.open ? 'page-toast' : 'toast');
    if (!source.textContent) return;
    byId(sheet.open ? 'toast' : 'page-toast').textContent = source.textContent;
    source.textContent = '';
  }

  function toast(message) {
    clearTimeout(toastTimer);
    byId(sheet.open ? 'toast' : 'page-toast').textContent = message;
    toastTimer = setTimeout(() => {
      byId('toast').textContent = '';
      byId('page-toast').textContent = '';
    }, 2800);
  }

  async function fetchJson(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }

  function setListState(message, failed = false) {
    byId('list-state').hidden = !message;
    byId('list-message').textContent = message;
    byId('retry').hidden = !failed;
  }

  function ensureEpisodes() {
    if (episodes) return Promise.resolve(true);
    if (indexPromise) return indexPromise;
    setListState('正在加载节目单…');
    list.replaceChildren();
    const indexUrl = new URL('l16-pod/index.json', document.baseURI);
    indexPromise = fetchJson(indexUrl).then(data => {
      episodes = data.episodes.map(row => {
        const number = String(row.number).padStart(2, '0');
        const duration = Number.isFinite(row.duration_ms) ? Math.max(0, row.duration_ms / 1000) : 0;
        const saved = progress[number];
        return {
          number, duration, wordCount: Number(row.word_count) || 0,
          title: String(row.title).replace(/^第16课\s*[·・]\s*/, ''),
          position: clamp(saved?.position ?? 0, duration),
          complete: saved?.complete ?? false,
          updatedAt: saved?.updatedAt ?? 0,
          src: row.src ? new URL(row.src, indexUrl).href : '',
          metaUrl: row.meta ? new URL(row.meta, indexUrl).href : '',
          hosts: row.hosts,
          words: row.words, meta: null, metaPromise: null
        };
      });
      setListState('');
      updateSeries();
      return true;
    }).catch(() => {
      setListState('音频清单加载失败', true);
      return false;
    }).finally(() => { indexPromise = null; });
    return indexPromise;
  }

  function resumeWord(ep) {
    const words = ep.meta?.words;
    if (!words?.length) return 0;
    const next = words.findIndex(word => word.start_ms > ep.position * 1000);
    return next < 0 ? words.length : next + 1;
  }

  function updateSeries() {
    syncEntry();
    const total = episodes?.length ?? DEFAULT_TOTAL;
    const words = episodes?.reduce((sum, ep) => sum + ep.wordCount, 0);
    byId('series-progress').textContent = (episodes ? words + ' 个单词 · ' : '') +
      total + ' 集 · 已听完 ' + completedCount() + ' 集';
    let resumeIndex = -1;
    const segments = Array.from({ length: total }, (_, index) => {
      const ep = episodes?.[index];
      const saved = ep ?? progress[String(index + 1).padStart(2, '0')];
      const segment = document.createElement('i');
      if (saved?.complete) segment.className = 'l16p-filled';
      else if (ep?.duration && ep.position > 0) {
        segment.className = 'l16p-partial';
        segment.style.setProperty('--l16p-fill', clamp(ep.position / ep.duration * 100, 100) + '%');
        if (ep.position > 0.5 && (resumeIndex < 0 || ep.updatedAt > episodes[resumeIndex].updatedAt)) {
          resumeIndex = index;
        }
      }
      return segment;
    });
    byId('series-bar').replaceChildren(...segments);
    const resume = byId('resume');
    resume.hidden = resumeIndex < 0;
    if (resumeIndex < 0) return;
    const ep = episodes[resumeIndex];
    const word = resumeWord(ep);
    resume.dataset.index = resumeIndex;
    byId('resume-title').textContent = '继续收听 · ' + episodeLabel(ep) + ' ' + ep.title;
    byId('resume-meta').textContent = timeLabel(ep.position) + ' / ' + timeLabel(ep.duration) +
      (word ? ' · 第' + word + '词起' : '');
    byId('resume-fill').style.width = clamp(ep.position / ep.duration * 100, 100) + '%';
  }

  function available(ep) { return Boolean(ep?.duration && ep.src); }

  function episodeRow(ep, index) {
    const ready = available(ep);
    const started = ep.position > 0 && !ep.complete;
    const status = ep.complete ? '已听完' : started ? '收听中' : ready ? '已生成' : '未生成';
    const stateClass = started ? ' l16p-status-active' : ep.complete || ready ? ' l16p-status-done' : '';
    const duration = (started ? timeLabel(ep.position) + '/' : '') + timeLabel(ep.duration);
    const name = '<span class="l16p-index">' + escapeHtml(ep.number) +
      '</span><span><strong>' + escapeHtml(ep.title) + '</strong><small class="l16p-muted">' +
      ep.wordCount + ' 词 · ' + duration + '</small></span>';
    const title = ready ? '<button type="button" class="l16p-episode-name" data-action="play">' + name + '</button>'
      : '<div class="l16p-episode-name">' + name + '</div>';
    return '<li class="l16p-episode" data-index="' + index + '">' + title +
      '<span class="l16p-status' + stateClass + '">' + status + '</span></li>';
  }

  function renderSchedule() {
    updateSeries();
    list.innerHTML = episodes?.map(episodeRow).join('') ?? '';
  }

  function focusSchedule(index) {
    const row = index === undefined ? list : list.children[index];
    (row?.querySelector('[data-action="play"]') ?? byId('title')).focus({ preventScroll: true });
  }

  function showSchedule(index) {
    ++playerSession;
    pauseAndSave();
    byId('schedule').hidden = false;
    byId('player-view').hidden = true;
    byId('back').hidden = true;
    byId('pip').hidden = true;
    byId('title').textContent = '节目单';
    byId('scroll').scrollTop = 0;
    renderSchedule();
    focusSchedule(index);
  }

  async function loadSchedule() {
    const session = playerSession;
    const ok = await ensureEpisodes();
    if (!ok || session !== playerSession || !sheetVisible() || byId('schedule').hidden) return;
    renderSchedule();
    focusSchedule();
  }

  function showDialog() {
    clearTimeout(closeTimer);
    closeTimer = null;
    sheet.classList.remove('l16p-closing');
    if (!sheet.open) sheet.showModal();
    moveToast();
  }

  function finishClose(restoreFocus) {
    clearTimeout(closeTimer);
    closeTimer = null;
    if (sheet.open) sheet.close();
    sheet.classList.remove('l16p-closing');
    moveToast();
    if (restoreFocus && !entry.hidden && entry.getClientRects().length) {
      entry.focus({ preventScroll: true });
    }
  }

  function animateClose() {
    sheet.classList.add('l16p-closing');
    if (motion.matches) finishClose(true);
    else closeTimer = setTimeout(() => finishClose(true), 180);
  }

  function closeSheet() {
    if (!sheetVisible()) return;
    ++playerSession;
    if (!detached) pauseAndSave();
    updateSeries();
    animateClose();
  }

  async function open() {
    if (sheetVisible()) return;
    if (detached) {
      window.pipClose?.(false, 'l16pod');
      reopenFromPip();
      return;
    }
    window.stopPlay?.();
    window.nbPlayStop?.();
    window.closePodcast?.();
    window.lpodClose?.();
    window.clipStopAll?.();
    window.pipClose?.(false);
    showDialog();
    showSchedule();
    await loadSchedule();
  }

  function playbackDuration() {
    return Number.isFinite(audio.duration) ? audio.duration : (liveEpisode()?.duration ?? 0);
  }

  function playbackPosition() { return pendingSeek ?? audio.currentTime; }

  function rememberPosition(force = false) {
    const ep = liveEpisode();
    if (!ep) return;
    // A failed or still-loading source must retain the last known position.
    if (!audio.ended && (audio.error || audio.readyState < 1 || pendingSeek !== null)) return;
    const position = audio.ended || ep.complete ? 0 : clamp(audio.currentTime, ep.duration);
    if (!Number.isFinite(position)) return;
    if (!force && ep.position === position && (!audio.ended || ep.complete)) return;
    ep.position = position;
    ep.complete ||= audio.ended;
    ep.updatedAt = Date.now();
    progress[ep.number] = { position, complete: ep.complete, updatedAt: ep.updatedAt };
    saveProgress();
    syncEntry();
  }

  function pauseAndSave() {
    if (current === null) return;
    audio.pause();
    rememberPosition();
    current = null;
    pendingSeek = null;
  }

  function unloadAudio() {
    if (!audio.hasAttribute('src')) return;
    audio.removeAttribute('src');
    try { audio.load(); } catch { /* Media element may be unavailable. */ }
  }

  function playAudio() {
    const session = playerSession;
    audio.play().catch(error => {
      if (session === playerSession && current !== null && error.name !== 'AbortError') {
        toast('音频播放失败');
      }
    });
  }

  function showPlayerChrome(ep) {
    byId('schedule').hidden = true;
    byId('player-view').hidden = false;
    byId('back').hidden = false;
    byId('pip').hidden = !('documentPictureInPicture' in window);
    byId('title').textContent = '播放';
    byId('playing-episode').textContent = episodeLabel(ep) + ' · ' + ep.wordCount + '词';
    byId('playing-title').textContent = ep.title;
    const hosts = byId('playing-hosts');
    if (hosts) hosts.textContent = speaker('a') + ' × ' + speaker('b');
    byId('words-fold').open = false;
    byId('transcript-fold').open = false;
    for (const id of ['dialogue', 'quiz', 'words', 'transcript']) byId(id).replaceChildren();
    byId('dialogue').scrollTop = 0;
    instantScroll = true;
    byId('scroll').scrollTop = 0;
    renderedCue = -2;
    byId('title').focus({ preventScroll: true });
  }

  function openPlayer(index, restart = false) {
    const ep = episodes?.[index];
    if (!available(ep) || (!detached && !sheetVisible())) return;
    pauseAndSave();
    ++playerSession;
    current = index;
    audio.src = ep.src;
    applyRate();
    pendingSeek = restart || ep.complete ? 0 : ep.position;
    try { audio.currentTime = pendingSeek; } catch { /* Apply once metadata is available. */ }
    lastSave = Date.now();
    playAudio();
    if (sheetVisible()) showPlayerChrome(ep);
    updateControls();
    updatePlayback();
    void loadMeta(ep);
  }

  function cueMarkup(segment, attributes = '', active = false) {
    return '<p class="l16p-cue' + (active ? ' l16p-current' : '') + '"' + attributes +
      '><strong>' + escapeHtml(speaker(segment.role)) + '</strong><span>' + escapeHtml(segment.text) + '</span></p>';
  }

  async function loadMeta(ep) {
    if (!ep.meta && !ep.metaPromise) {
      ep.metaPromise = fetchJson(ep.metaUrl).then(meta => {
        if (!Array.isArray(meta.words) || !Array.isArray(meta.segments)) throw new Error('Invalid episode metadata');
        ep.meta = meta;
      }).catch(() => {
        if (liveEpisode() === ep && sheetVisible()) toast('音频详情加载失败');
      }).finally(() => { ep.metaPromise = null; });
    }
    if (ep.metaPromise) await ep.metaPromise;
    if (!ep.meta) return;
    updateSeries();
    if (liveEpisode() !== ep || !sheetVisible()) return;
    byId('words').innerHTML = ep.meta.words.map((word, index) =>
      '<li><button type="button" class="l16p-word-row" data-word="' + index +
      '"><span class="l16p-muted">' + (index + 1) + '</span><strong lang="ja">' +
      escapeHtml(word.surface) + '</strong><span lang="ja">' +
      (word.reading !== word.surface ? escapeHtml(word.reading) : '') +
      '</span><span>' + escapeHtml(word.meaning) + '</span></button></li>'
    ).join('');
    byId('transcript').innerHTML = ep.meta.segments.map(segment =>
      '<li><strong>' + escapeHtml(speaker(segment.role)) + '</strong><span>' + escapeHtml(segment.text) + '</span></li>'
    ).join('');
    byId('dialogue').innerHTML = ep.meta.segments.map((segment, index) =>
      ['intro', 'word', 'outro'].includes(segment.kind) ? cueMarkup(segment, ' data-index="' + index + '"') : ''
    ).join('');
    renderedCue = -2;
    instantScroll = true;
    updatePlayback();
  }

  function segmentAt(ep, seconds) {
    const time = seconds * 1000;
    const segments = ep.meta?.segments;
    if (!Array.isArray(segments)) return -1;
    let index = -1;
    for (let i = 0; i < segments.length && segments[i].start_ms <= time; i++) index = i;
    return index;
  }

  function updatePlayback() {
    const ep = liveEpisode();
    if (!ep || !sheetVisible()) return;
    const duration = playbackDuration();
    const position = playbackPosition();
    const elapsed = timeLabel(position);
    seek.max = duration;
    seek.value = position;
    seek.style.setProperty('--fill', duration > 0 ? clamp(position / duration * 100, 100) + '%' : '0%');
    seek.setAttribute('aria-valuetext', elapsed + ' / ' + timeLabel(duration));
    byId('elapsed').textContent = elapsed;
    byId('duration').textContent = timeLabel(duration);

    const lineIndex = segmentAt(ep, position);
    if (lineIndex === renderedCue) return;
    renderedCue = lineIndex;
    const segments = ep.meta?.segments ?? [];
    const segment = segments[lineIndex];
    const word = segment?.kind === 'word' ? ep.meta.words[segment.word] : null;
    const inQuiz = segment?.kind === 'quiz';
    byId('word-position').textContent = word ? '当前第' + (segment.word + 1) + '/' + ep.meta.words.length + '词'
      : inQuiz ? '片尾小测验' : '第16课·' + episodeLabel(ep);
    byId('current-word').textContent = word?.surface ?? '';
    const dialogue = byId('dialogue');
    const returningFromQuiz = dialogue.hidden && !inQuiz;
    dialogue.hidden = inQuiz;
    byId('quiz').hidden = !inQuiz;
    if (inQuiz) {
      const previous = segments[lineIndex - 1];
      byId('quiz').innerHTML = (previous?.kind === 'quiz' ? cueMarkup(previous) : '') + cueMarkup(segment, '', true);
    } else {
      dialogue.querySelector('.l16p-current')?.classList.remove('l16p-current');
      const cue = dialogue.querySelector('[data-index="' + lineIndex + '"]');
      if (cue) {
        cue.classList.add('l16p-current');
        const top = cue.getBoundingClientRect().top - dialogue.getBoundingClientRect().top +
          dialogue.scrollTop - dialogue.clientHeight / 3;
        dialogue.scrollTo({ top, behavior: instantScroll || returningFromQuiz || motion.matches ? 'auto' : 'smooth' });
        instantScroll = false;
      }
    }
  }

  function updateControls() {
    const playing = !audio.paused && !audio.ended;
    const toggle = byId('play-toggle');
    toggle.classList.toggle('l16p-playing', playing);
    toggle.setAttribute('aria-label', playing ? '暂停' : '播放');
    byId('speed').querySelector('span').textContent = (sleeping ? 0.9 : rate) + '× 倍速';
    byId('speed').disabled = sleeping;
    byId('sleep').querySelector('span').textContent = sleeping ? '取消睡前' : '睡前';
    byId('sleep').setAttribute('aria-pressed', sleeping);
    byId('sleep-note').hidden = !sleeping;
    byId('continuous').querySelector('span').textContent = '连续播放 · ' + (continuous ? '开' : '关');
    byId('continuous').setAttribute('aria-pressed', continuous);
  }

  function applyRate() {
    audio.playbackRate = sleeping ? 0.9 : rate;
  }

  function jumpTo(seconds) {
    if (current === null || !Number.isFinite(seconds)) return;
    pendingSeek = null;
    instantScroll = true;
    try {
      audio.currentTime = clamp(seconds, playbackDuration());
    } catch {
      instantScroll = false;
      return;
    }
    try {
      updatePlayback();
    } finally {
      instantScroll = false;
    }
  }

  function pipToggle() {
    if (current === null) return;
    if (audio.paused || audio.ended) {
      if (audio.ended || playbackPosition() >= playbackDuration()) jumpTo(0);
      playAudio();
    } else {
      audio.pause();
      rememberPosition();
    }
    updateControls();
  }

  function pipNudge(seconds) { jumpTo(playbackPosition() + seconds); }

  function pipSetRate(value) {
    if (current === null || !SPEED_OPTIONS.includes(value)) return;
    sleeping = false;
    rate = value;
    applyRate();
    updateControls();
  }

  function pipState() {
    const ep = liveEpisode();
    if (!ep || (!sheetVisible() && !detached)) return null;
    const position = playbackPosition();
    const duration = playbackDuration();
    const segments = ep.meta?.segments;
    const active = Array.isArray(segments) ? segmentAt(ep, position) : -1;
    const segment = segments?.[active];
    const word = segment?.kind === 'word' ? ep.meta.words[segment.word] : null;
    const kind = segment?.kind;
    const label = kind === 'quiz' ? '片尾小测验' : kind === 'intro' ? '开场' : kind === 'outro' ? '收尾' : '';
    return {
      src: 'l16pod', mode: 'audio', title: '第16课 · ' + ep.number + ' ' + ep.title,
      jp: word ? '<span class="gp-reading" lang="ja">' +
        (word.reading !== word.surface ? escapeHtml(word.reading) : '') +
        '</span><span class="gp-surface" lang="ja">' + escapeHtml(word.surface) +
        '</span><span class="gp-meaning">' + escapeHtml(word.meaning) + '</span>'
        : escapeHtml(label || ep.title),
      cn: escapeHtml(segment?.text),
      type: word ? '单词 ' + (segment.word + 1) + '/' + ep.meta.words.length
        : kind === 'quiz' ? '小测验' : label || episodeLabel(ep),
      pos: timeLabel(position) + ' / ' + timeLabel(duration),
      pct: duration ? clamp(position / duration * 100, 100) : 0,
      playing: !audio.paused && !audio.ended, rate: audio.playbackRate || rate, loop: 1,
      canPrev: position > 0.5, canNext: duration ? position < duration - 0.5 : true,
      ...(Array.isArray(segments) ? {
        lyrics: {
          key: ep.number,
          active,
          lines: segments.map(segment => ({
            speaker: speaker(segment.role),
            text: segment.text,
            kind: segment.kind
          }))
        }
      } : {})
    };
  }

  function pipPause() {
    if (current === null) return;
    if (sheetVisible()) {
      audio.pause();
      rememberPosition();
      updateControls();
    } else {
      pauseAndSave();
      detached = false;
      unloadAudio();
    }
    updateSeries();
  }

  function reopenFromPip() {
    detached = false;
    showDialog();
    const ep = liveEpisode();
    if (ep) {
      showPlayerChrome(ep);
      updateControls();
      updatePlayback();
      void loadMeta(ep);
    } else {
      showSchedule();
      void loadSchedule();
    }
  }

  function leave() {
    if (!isActive()) return;
    ++playerSession;
    window.pipClose?.(true, 'l16pod');
    pauseAndSave();
    detached = false;
    finishClose(false);
    unloadAudio();
    updateSeries();
  }

  entry.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    void open();
  });
  byId('retry').addEventListener('click', loadSchedule);
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-action="play"]');
    if (button) openPlayer(Number(button.closest('[data-index]').dataset.index));
  });
  byId('resume').addEventListener('click', () => openPlayer(Number(byId('resume').dataset.index)));
  byId('back').addEventListener('click', () => { if (sheetVisible()) showSchedule(current); });
  byId('close').addEventListener('click', closeSheet);
  sheet.addEventListener('cancel', event => {
    event.preventDefault();
    closeSheet();
  });
  let backdropPress = false;
  sheet.addEventListener('pointerdown', event => { backdropPress = event.target === sheet; });
  sheet.addEventListener('pointercancel', () => { backdropPress = false; });
  sheet.addEventListener('click', event => {
    if (backdropPress && event.target === sheet) closeSheet();
    backdropPress = false;
  });

  byId('pip').addEventListener('click', async () => {
    if (!window.pipOpen || requestingPip || !sheetVisible() || current === null) return;
    const session = playerSession;
    requestingPip = true;
    try {
      const ok = await window.pipOpen('l16pod');
      if (session !== playerSession || !sheetVisible()) {
        if (ok) window.pipClose?.(false, 'l16pod');
        return;
      }
      if (ok) {
        detached = true;
        rememberPosition();
        animateClose();
      } else toast('画中画打开失败');
    } finally {
      requestingPip = false;
    }
  });

  seek.addEventListener('input', () => jumpTo(Number(seek.value)));
  byId('rewind').addEventListener('click', () => pipNudge(-10));
  byId('forward').addEventListener('click', () => pipNudge(10));
  byId('play-toggle').addEventListener('click', pipToggle);
  sheet.addEventListener('keydown', event => {
    if (!sheetVisible() || current === null || event.defaultPrevented || event.isComposing) return;
    if (event.key !== ' ' && event.code !== 'Space') return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target.isContentEditable || target.closest(
      'input, textarea, select, option, button, a, summary, audio, video, [role="button"], [role="link"], [role="slider"], [role="textbox"]'
    )) return;
    event.preventDefault();
    if (!event.repeat) pipToggle();
  });
  byId('speed').addEventListener('click', () => {
    pipSetRate(SPEED_OPTIONS[(SPEED_OPTIONS.indexOf(rate) + 1) % SPEED_OPTIONS.length]);
  });
  byId('sleep').addEventListener('click', () => {
    sleeping = !sleeping;
    applyRate();
    updateControls();
  });
  byId('continuous').addEventListener('click', () => {
    continuous = !continuous;
    updateControls();
    toast(continuous ? '已开启连续播放' : '已关闭连续播放');
  });
  byId('words').addEventListener('click', event => {
    const button = event.target.closest('[data-word]');
    if (!button) return;
    const index = Number(button.dataset.word);
    const word = liveEpisode()?.meta?.words[index];
    if (!word) return;
    jumpTo(word.start_ms / 1000);
    toast('已跳到 第' + (index + 1) + '词');
  });

  audio.addEventListener('loadedmetadata', () => {
    if (pendingSeek !== null && current !== null) {
      const start = pendingSeek;
      pendingSeek = null;
      if (Math.abs(audio.currentTime - start) > 0.6) jumpTo(start);
    }
    updatePlayback();
  });
  audio.addEventListener('timeupdate', () => {
    updatePlayback();
    if (!audio.paused && Date.now() - lastSave >= 1500) {
      lastSave = Date.now();
      rememberPosition();
    }
  });
  audio.addEventListener('play', updateControls);
  audio.addEventListener('pause', updateControls);
  audio.addEventListener('ended', () => {
    if (current === null || !audio.ended) return;
    rememberPosition(true);
    updateSeries();
    updatePlayback();
    updateControls();
    if (continuous && !sleeping && available(episodes[current + 1])) openPlayer(current + 1, true);
  });

  function pauseForOtherAudio() {
    if (audio.paused) return;
    if (detached) {
      window.pipClose?.(false, 'l16pod');
      pipPause();
    } else {
      audio.pause();
      rememberPosition();
      updateControls();
    }
  }
  if (typeof audioCoordinator !== 'undefined') {
    audioCoordinator.subscribe((target, type) => {
      if (type === 'play' && target !== audio) pauseForOtherAudio();
    });
  }
  document.addEventListener('play', event => {
    if (event.target !== audio) pauseForOtherAudio();
  }, true);
  window.addEventListener('pagehide', () => rememberPosition());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) rememberPosition();
  });

  return { open, syncEntry, isSheetOpen, isActive, leave, pipState, pipToggle, pipNudge, pipSetRate, pipPause, reopenFromPip };
})();
