'use strict';

window.VocabAnim = (() => {
  const home = $('home-va-card'), list = $('sc-vocab-anim'), root = $('sc-va-player');
  const base = '/vocab-animation/';
  const e = escAttr;
  const url = path => e(new URL('vocab-animation/' + path, document.baseURI).href);
  const btn = (action, label, cls = '', attrs = '') =>
    `<button type="button" class="${cls}" data-va="${e(action)}" ${attrs}>${label}</button>`;
  const icon = `<svg width="22" height="22" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="4"/><path d="M10 8.5v7l5.5-3.5zM6 4v3m12-3v3M6 17v3m12-3v3"/></svg>`;
  const labels = {said:'说出来了', thought:'想了一下', forgot:'忘了', watch_forgot:'没记住'};
  const modes = {story:'追剧', review:'复习', test:'测试'};
  const title = ep => `${e(ep.lesson_title)} · 第${e(ep.episode_no)}集`;
  const role = w => w.role === 'new' ? '新词' : '旧词';
  const cover = ep => `<img class="va-cover" src="${url(ep.cover)}" alt="" loading="lazy" decoding="async">`;
  const info = ep => {
    const n = ep.words.filter(w => w.role === 'new').length;
    return `${n} 个新词 · ${ep.words.length-n} 个旧词 · 约 ${Math.round(ep.duration)} 秒`;
  };
  const open = (name, params) => go(name, {view:{params, y:0}});
  const start = (id, mode = 'story', cross = false) => open('va-player', {id, mode, cross});
  let data, ep, mode, tab, cross, current, run, revision = 0, homeRequest = 0;
  let lessonCounts, countsRequest;
  function lessonCount(no) {
    const count = lessonCounts?.[Number(no)];
    return Number.isSafeInteger(count) && count > 0 ? count : 0;
  }
  function ensureLessonCounts() {
    if (!countsRequest) {
      countsRequest = fetch(new URL('vocab-animation/lessons.json', document.baseURI), {cache:'no-cache'})
        .then(r => {
          if (!r.ok) throw new Error(r.status);
          return r.json();
        })
        .then(counts => {
          if (!counts || typeof counts !== 'object' || Array.isArray(counts)) throw new Error('无效的剧集计数');
          lessonCounts = counts;
        })
        .catch(() => { countsRequest = null; }); // 课文本照常显示，下次渲染再试。
    }
    return countsRequest;
  }
  let pending = Promise.resolve();
  function save(path, body, action) {
    HOME_DIRTY = true;
    const request = action ? postResult(action, base + path, body)
      : api(base + path, {method:'POST', body:JSON.stringify(body)});
    pending = Promise.allSettled([pending, request]).then(() => { HOME_DIRTY = true; });
    return request;
  }
  async function overview() {
    await pending;
    return api(base + 'overview');
  }
  async function loadHomeCard() {
    const seq = ++homeRequest;
    try {
      const m = await overview();
      if (seq !== homeRequest) return;
      const a = m.episodes.find(x => x.id === m.next?.episode_id);
      const n = m.due_words.length;
      const text = a && ({watch:`看第${e(a.episode_no)}集`,continue:'继续观看',test:'看画面，试着说',next:'看下一集',done:'再看一遍'})[m.next.state];
      home.innerHTML = `<div class="va-line"><strong>${icon}单词小剧场</strong>${btn('list','全部剧集 ›','va-link')}</div>
        ${a ? `<div class="va-row">${cover(a)}<div><small>${title(a)}</small><h3>${e(a.title)}</h3><p>${info(a)}</p>
          ${btn('open:'+a.id+':'+(m.next.state==='test'?'test':'story'),text,'va-main')}</div></div>` : ''}
        ${n ? `<div class="va-line va-due">有 ${n} 个单词等你回想${btn('due','去复习 ›','va-link')}</div>` : ''}`;
      home.hidden = false;
    } catch { if (seq === homeRequest) home.hidden = true; }
  }
  const episode = id => data.episodes.find(a => a.id === id);
  const nextEpisode = () => data.episodes[data.episodes.indexOf(ep)+1];
  async function load(el, p = {}) {
    const seq = ++revision;
    if (el === root) { release(); mode = p.mode || 'story'; cross = !!p.cross; ep = null; }
    else tab = p.tab || 'stories';
    el.innerHTML = '<p role="status">正在加载剧集…</p>';
    try {
      const m = await overview();
      if (seq !== revision) return;
      data = m;
      if (el === list) return catalog();
      ep = episode(p.id) || episode(m.due_words[0]?.episode_id) || m.episodes[0];
      begin(mode, cross);
    } catch {
      if (seq !== revision) return;
      el.innerHTML = '<p>暂时无法打开剧集</p>'+btn('retry','重新加载');
      el.firstElementChild.nextElementSibling.onclick = () => load(el,p);
    }
  }
  function catalog() {
    const due = data.due_words;
    let html = `<h2>单词小剧场</h2><p>先看故事，再看画面说日语。</p>
      <div class="va-tabs">${btn('stories','按课看故事','',`aria-pressed="${tab!=='due'}"`)}
      ${btn('queue','待复习 '+due.length,'',`aria-pressed="${tab==='due'}"`)}</div>`;
    if (tab === 'due') {
      html += due.length ? btn('due',`开始回想（${due.length}）`,'va-main') : '<p>今天没有到期的词</p>'+btn('stories','去看看故事');
      for (const w of due) {
        html += `<div class="va-box">${wordLabel(w)}
          <p>${title(episode(w.episode_id))} · 遗忘 ${w.error_count} 次${w.last_recall?' · 上次'+labels[w.last_recall.rating]:''}</p></div>`;
      }
    } else {
      const groups = new Map();
      for (const a of data.episodes) {
        if (!groups.has(a.lesson_title)) groups.set(a.lesson_title, []);
        groups.get(a.lesson_title).push(a);
      }
      for (const [lesson, eps] of groups) {
        html += `<h3>${e(lesson)} · ${eps.length} 集</h3>`;
        for (const a of eps) {
          const state = {watch:'未看',continue:'看到第 '+(a.progress?.watched_seconds||0)+' 秒',test:'已看完，待测试',done:'已完成'}[a.state];
          html += btn('open:'+a.id,`${cover(a)}<span><small>第${e(a.episode_no)}集　·　${state}</small>
            <b>${e(a.title)}</b>${info(a)}<span class="va-desc">${e(a.summary)}</span></span>`,'va-row va-entry');
        }
      }
    }
    list.innerHTML = html;
  }

  let video, lastSave, timer, sheet, focusBefore, cue;
  const defaults = [true,true,true];
  let subs = defaults;
  try {
    const a = JSON.parse(localStorage.getItem('va-subs'));
    if (Array.isArray(a) && a.length === 3) subs = a.map(Boolean);
  } catch {}
  function progress(done = false) {
    if (!video || mode !== 'story' || !ep) return;
    const seconds = Math.floor(video.currentTime);
    if (!seconds && !done) return;
    lastSave = Date.now();
    ep.progress = {...ep.progress, watched_seconds:Math.max(seconds,ep.progress?.watched_seconds || 0)};
    if (done) ep.progress.video_completed_at = true;
    save('progress',{episode_id:ep.id, watched_seconds:seconds, last_clip:current.key,
      video_completed:done,last_mode:'story'}).catch(() => toast('观看进度保存失败'));
  }
  function dispose(v) {
    if (!v) return;
    v.onpause = v.onended = v.ontimeupdate = v.onplay = v.onerror = null;
    v.pause();
    v.removeAttribute('src');
    v.load();
  }
  function closeSheet() {
    if (!sheet) return;
    dispose(sheet.querySelector('video'));
    sheet.remove();
    sheet = null;
    focusBefore?.focus({preventScroll:true});
  }
  function release() {
    clearTimeout(timer);
    closeSheet();
    audioCoordinator.stop();
    if (!video?.ended) progress(); // onended 已提交本集的完成进度
    dispose(video);
    video = run = cue = null;
  }
  function play(v) {
    v.play().catch(err => {
      if (err.name !== 'AbortError' && v.isConnected && v.hasAttribute('src')) {
        v.parentElement.querySelector('.va-play')?.removeAttribute('hidden');
      }
    });
  }
  const movie = (src, poster) => `<div class="va-film"><video playsinline controls preload="metadata" poster="${url(poster)}" src="${url(src)}"></video>
    ${btn('play','点击播放','va-main va-play','hidden')}<div class="va-sub"></div></div>`;
  function attach(container) {
    const v = container.querySelector('video');
    v.onplay = () => { audioCoordinator.stop(); v.nextElementSibling.hidden = true; };
    v.onerror = () => { v.nextElementSibling.hidden = false; v.nextElementSibling.textContent = '加载失败，重试'; };
    return v;
  }
  function panel(name, content, word) {
    video?.pause();
    audioCoordinator.stop();
    closeSheet();
    focusBefore = document.activeElement;
    sheet = document.createElement('div');
    sheet.className = 'va-mask';
    sheet.innerHTML = `<div class="va-sheet" role="dialog" aria-modal="true" aria-label="${e(name)}">
      <div class="va-line">${word ? wordLabel(word) : `<b>${e(name)}</b>`}${btn('close','关闭','va-link')}</div>${content}</div>`;
    root.append(sheet);
    sheet.onclick = ev => { if (ev.target === sheet) closeSheet(); };
    sheet.querySelector('button').focus({preventScroll:true});
  }
  document.addEventListener('keydown', ev => {
    if (sheet && ev.key === 'Escape') closeSheet();
    if (sheet && ev.key === 'Tab') {
      const a = [...sheet.querySelectorAll('button:not([hidden]),video')];
      if (document.activeElement === a.at(-1) && !ev.shiftKey) {ev.preventDefault(); a[0].focus();}
      else if (document.activeElement === a[0] && ev.shiftKey) {ev.preventDefault(); a.at(-1).focus();}
    }
    if (ev.key !== ' ' && ev.key !== 'Spacebar' && ev.code !== 'Space' && ev.code !== 'Spacebar') return;
    if (!root.classList.contains('on') || ev.ctrlKey || ev.metaKey || ev.altKey || skipShortcut(ev)) return;
    const v = sheet ? sheet.querySelector('video') : video;
    if (!v || ev.target === v) return;
    ev.preventDefault();
    if (ev.repeat) return;
    if (v.paused || v.ended) {
      if (v.ended) v.currentTime = 0;
      play(v);
    } else v.pause();
  });
  function clip(words, i = 0) {
    const w = words[i];
    panel(w.surface+' · '+w.meaning, movie(w.story_clip,w.poster)+sentence(w), w);
    const v = attach(sheet);
    v.onended = () => i+1 < words.length ? clip(words,i+1) : closeSheet();
    play(v);
  }
  function tokens(parts, {showRuby = true, clickable = false} = {}) {
    return parts.map(t => {
      const text = showRuby ? rubyToken(t) : e(t.s);
      if (!clickable || /^\p{P}+$/u.test(t.s)) return text;
      return btn('dict',text,'va-token',`data-s="${e(t.s)}" data-q="${e(t.q || t.s)}"`);
    }).join('');
  }
  function subtitles(c) {
    cue = c;
    const layer = root.querySelector('.va-sub');
    if (!c) return layer.replaceChildren();
    const [original, kana, chinese] = subs;
    const ja = original ? tokens(c.tokens, {showRuby:kana, clickable:true}) : kana ? e(c.kana) : '';
    layer.innerHTML = (ja ? `<div lang="ja">${ja}</div>` : '') + (chinese ? `<div>${e(c.zh)}</div>` : '');
  }
  function settings() {
    panel('字幕设置', ['日语原文','假名标注','中文翻译'].map((s,i) =>
      btn('toggle:'+i,s,'va-toggle',`aria-pressed="${subs[i]}"`)).join('')+
      `<div class="va-actions">${btn('hide','全部隐藏')}${btn('reset','恢复默认')}</div>`);
  }
  function rubyToken({s, r}) {
    if (!r || s === r || !/[一-龯]/.test(s)) return e(s);
    // 只拆读音完全匹配的前后假名，含数字或内部假名的词保留整词注音。
    const core = rubyCore(s, r);
    if (!core || !/^[一-龯]+$/.test(core.coreS)) return `<ruby>${e(s)}<rt>${e(r)}</rt></ruby>`;
    return `${e(core.pre)}<ruby>${e(core.coreS)}<rt>${e(core.coreR)}</rt></ruby>${e(core.suf)}`;
  }
  function wordLabel(w) {
    return `<div class="va-word-mean"><b class="va-label" lang="ja">${rubyToken({s:w.surface, r:w.reading})}</b> · ${e(w.meaning)}</div>`;
  }
  function example(parts, zh, clickable = false) {
    return `<div class="va-example">
      <div class="va-example-ja${clickable ? ' va-parse' : ''}" lang="ja">${tokens(parts, {clickable})}</div>
      <div class="va-example-zh">${e(zh)}</div></div>`;
  }
  function sentence(w) {
    const parts = episode(w.episode_id)?.cues?.find(c => c.jp === w.example)?.tokens;
    const aligned = parts?.length && parts.every(t => t.s && t.r)
      && parts.map(t => t.s).join('') === w.example
      && parts.map(t => t.r).join('') === w.example_kana;
    return example(aligned ? parts : [{s:w.example, r:w.example_kana}], w.example_zh);
  }
  function card(w, story) {
    const marked = w.marked || (w.last_recall?.today && w.last_recall.rating==='watch_forgot');
    return `<div class="va-box"><small>${role(w)} · ${e(w.source_lesson)} · ${e(w.pos)}</small>
      <div class="va-word-head">
        <h2 lang="ja">${rubyToken({s:w.surface, r:w.reading})}</h2>
        <span class="va-word-mean">${e(w.meaning)}</span>
      </div>
      ${sentence(w)}<div class="va-actions">${btn('clip',story?'播放这个片段':'播放原片段')}
      ${btn('audio',story?'再听一次':'听发音')}
      ${story ? btn('mark',marked?(w.word_id?'已加入待复习':'已记录'):'没记住','',marked?'disabled':'')+btn('lookup','查词典') : ''}</div></div>`;
  }
  function highlight(w) {
    current = w;
    $('va-words').innerHTML = `<div class="va-line"><b>本集单词 ${ep.words.indexOf(w)+1}/${ep.words.length}</b><small>点词跳转</small></div>
      <div class="va-chips">${ep.words.map((x,i) => btn('jump:'+i,`${i+1} · ${role(x)[0]}　${e(x.surface)}`,'',`aria-current="${x===w}"`)).join('')}</div>`+card(w,true);
  }
  function story() {
    $('va-body').innerHTML = `<div>${movie(ep.video,ep.poster)}
      <div class="va-actions">${btn('repeat','重播本句')}${btn('settings','字幕')}${btn('analysis','解析')}</div></div>
      <div><div id="va-end"></div><div id="va-words"></div></div>`;
    video = attach(root);
    highlight(ep.words[0]);
    const p = ep.progress;
    if (p?.watched_seconds && !p.video_completed_at) video.currentTime = Math.min(p.watched_seconds,ep.duration-1);
    lastSave = Date.now();
    video.ontimeupdate = () => {
      const t = video.currentTime;
      const w = ep.words.findLast(x => t>=x.clip_start) || ep.words[0];
      if (w !== current) highlight(w);
      const c = ep.cues.find(x => x.start<=t && x.end>t);
      if (c !== cue) subtitles(c);
      if (!video.paused && Date.now()-lastSave >= 15000) progress();
    };
    video.onpause = () => {if (!video.ended) progress();};
    video.onended = () => {
      progress(true);
      const next = nextEpisode();
      $('va-end').innerHTML = `<div class="va-box"><b>看完啦 · 试着说出这 ${ep.words.length} 个词</b>
        <div class="va-actions">${next ? btn('next','播放下一集','va-main') : ''}
          ${btn('test','看画面，试着说',next ? '' : 'va-main')}${btn('again','重看一遍')}</div>${btn('list','跳过，返回剧集','va-link')}</div>`;
      $('va-end').scrollIntoView({block:'nearest'});
    };
  }
  function begin(nextMode, all = false, target = ep) {
    release();
    ep = target;
    mode = nextMode;
    cross = all;
    root.innerHTML = `<div class="va-line"><div id="va-heading"></div>${btn('list','剧集 ›','va-link')}</div>
      <div class="va-tabs">${Object.keys(modes).map(k => btn(k,modes[k],'',`aria-pressed="${mode===k}"`)).join('')}</div>
      <div id="va-body"></div>`;
    heading(ep);
    window.scrollTo(0,0);
    if (mode==='story') return story();
    const words = mode==='test' ? [...ep.words] : data.due_words.filter(w =>
      all || ep.words.some(x => x.word_id === w.word_id)).map(w => all ? w : ep.words.find(x => x.word_id===w.word_id));
    if (!words.length) {
      $('va-body').innerHTML = `<div class="va-box">这集今天没有到期的词<div class="va-actions">${btn('test','去测试本集','va-main')}${btn('list','回剧集列表')}</div></div>`;
      return;
    }
    if (mode==='test') for (let i=words.length-1;i>0;i--) {
      const j = Math.floor(Math.random()*(i+1));
      [words[i],words[j]] = [words[j],words[i]];
    }
    run = {index:0, count:words.length, queue:words.map(w => ({w})), missed:[], said:0, thought:0, forgot:0};
    question();
  }
  function heading(a) {
    $('va-heading').innerHTML = `<small>${title(a)}</small><h3>${e(a.title)}</h3>`;
  }
  function question() {
    const q = run.queue[run.index];
    current = q.w;
    // 回想时只保留集号，剧名可能直接提示词义。
    $('va-heading').innerHTML = `<small>${title(episode(current.episode_id))}</small><h3>${mode==='test'?'看画面，试着说':'到期回想'}</h3>`;
    q.hint = 0;
    $('va-body').innerHTML = `<div><div class="va-line"><b>第 ${run.index+1} / ${run.queue.length} 个词</b>
      <small>${q.repeat?'再试一次':cross?'跨集回想':'看画面说日语'}</small></div>
      ${movie(current.test_clip,current.poster)}</div>
      <div id="va-answer"><h3>这个画面怎么说？</h3><div class="va-think"></div>
      <div id="va-hints" aria-live="polite"></div><div class="va-actions">${btn('replay','再看一次')}${btn('hint','看提示')}
      ${btn('reveal','揭晓答案','va-main')}</div></div>`;
    video = attach(root);
    play(video);
    window.scrollTo(0,0);
  }
  function reveal() {
    video.pause();
    heading(episode(current.episode_id));
    $('va-answer').innerHTML = card(current,false)+`<h3>刚才你想起来了吗？</h3>
      <div class="va-actions" id="va-grade">${['said','thought','forgot'].map(k => btn('rate:'+k,labels[k],'va-'+k)).join('')}</div>
      <p role="status" id="va-feedback"></p>`;
    $('va-answer').scrollIntoView({block:'center'});
    $('va-grade').firstElementChild.focus({preventScroll:true});
  }
  async function record(w, rating, hint, action) {
    const loaded = data;
    const result = await save('recall',{episode_id:w.episode_id, word_key:w.key,rating,hint_level:hint},action);
    if (result.review_updated && data === loaded) data.due_words = data.due_words.filter(x => x.word_id!==result.word_id);
    return result;
  }
  async function rate(rating) {
    const session = run;
    const q = run.queue[run.index];
    if (q.saving) return;
    q.saving = true;
    const buttons = $('va-grade').querySelectorAll('button');
    buttons.forEach(b => b.disabled = true);
    try {
      const result = await record(q.w,rating,q.hint,q);
      if (session !== run) return;
      if (!q.repeat) {
        run[result.rating]++;
        if (result.rating==='forgot') {
          run.missed.push(q.w);
          if (run.queue.length-run.index>2) run.queue.splice(run.index+3,0,{w:q.w,repeat:true});
        }
      }
      $('va-feedback').textContent = result.feedback;
      $('va-feedback').scrollIntoView({block:'nearest'});
      timer = setTimeout(() => {
        closeSheet();
        audioCoordinator.stop();
        dispose(video);
        video = null;
        if (++run.index < run.queue.length) question();
        else summary();
      }, result.word_id ? 850 : 1600);
    } catch {
      if (run!==session) return;
      q.saving = false;
      buttons.forEach(b => b.disabled = false);
      $('va-feedback').textContent = '没能保存，请再点一次评分。';
    }
  }
  function summary() {
    const n = run.missed.length;
    const next = nextEpisode();
    const test = mode === 'test';
    heading(ep);
    $('va-body').innerHTML = `<div class="va-box va-summary"><small>首次作答 · 共 ${run.count} 个词</small>
      <h2>${test?'本集学完了':'复习完成'}</h2>
      <div class="va-line">${['said','thought','forgot'].map(k=>`<span>${labels[k]}<b>${run[k]}</b></span>`).join('')}</div>
      ${n?btn('missed',`只重播没记住的 ${n} 个词`,'va-main'):'<p>这轮没有忘记的词</p>'}
      ${run.missed.some(w=>w.word_id)?'<p>已关联背词卡的遗忘词，明天再见。</p>':''}
      <div class="va-actions">${test?btn('test','再测一次'):''}${test&&next?btn('open:'+next.id,'看下一集','va-main'):''}${btn('list','返回剧集')}</div>
      <div id="va-sync"></div></div>`;
    window.scrollTo(0,0);
    if (test) complete();
  }
  async function complete() {
    const node = $('va-sync');
    node.textContent = '正在保存…';
    try {
      await save('progress',{episode_id:ep.id,test_completed:true,last_mode:'test'});
      node.textContent = '进度已保存';
    } catch { node.innerHTML = btn('sync','进度保存失败，点击重试'); }
  }
  async function click(ev) {
    const b = ev.target.closest('[data-va]');
    if (!b || b.disabled) return;
    const [action,arg,extra] = b.dataset.va.split(':');
    const q = run?.queue[run.index];
    switch (action) {
      case 'list': return go('vocab-anim');
      case 'open': return start(arg,extra);
      case 'next': {
        const next = nextEpisode();
        if (!next) return;
        begin('story', false, next);
        return play(video);
      }
      case 'due': return start(null,'review',true);
      case 'queue': case 'stories': tab = action==='queue'?'due':'stories'; return catalog();
      case 'story': case 'review': case 'test':
        if (action!==mode || b.closest('.va-summary')) {
          if (run && run.index < run.queue.length) toast('已保留自评，下次重新出题');
          begin(action);
        }
        return;
      case 'sync': return complete();
      case 'close': return closeSheet();
      case 'play': {
        const v = b.previousElementSibling;
        if (v.error) v.load();
        return play(v);
      }
      case 'settings': return settings();
      case 'toggle': case 'hide': case 'reset':
        subs = subs.slice();
        if (action==='toggle') subs[+arg] = !subs[+arg];
        else subs = defaults.map(() => action==='reset');
        try {localStorage.setItem('va-subs',JSON.stringify(subs));} catch {}
        sheet.querySelectorAll('.va-toggle').forEach((x,i) => x.setAttribute('aria-pressed',subs[i]));
        return subtitles(cue);
      case 'analysis': {
        const c = cue || ep.cues.find(x => x.start>=current.clip_start);
        return panel('本句解析',example(c.tokens, c.zh, true)+`<p>${e(c.analysis || current.analysis)}</p>`);
      }
      case 'dict': case 'lookup':
        video.pause();
        closeSheet();
        return dictLookupWord(b.dataset.s||current.surface,b.dataset.q||current.surface);
      case 'clip': return clip([current]);
      case 'missed': return clip(run.missed);
      case 'audio':
        video.pause();
        return audioCoordinator.play(audioCoordinator.begin(),() => new URL('vocab-animation/'+current.audio,document.baseURI).href)
          .catch(() => toast('发音加载失败'));
      case 'mark': {
        const w = current;
        video.pause();
        b.disabled = true;
        try {
          const result = await record(w,'watch_forgot',0,w);
          w.marked = true;
          if (mode==='story' && current===w && video) highlight(w);
          toast(result.feedback);
        } catch { b.disabled = false; toast('记录失败，请重试'); }
        return;
      }
      case 'jump':
        highlight(ep.words[+arg]);
        video.currentTime = current.clip_start;
        return play(video);
      case 'repeat':
        video.currentTime = (cue || ep.cues.findLast(c => c.start<=video.currentTime) || ep.cues[0]).start;
        return play(video);
      case 'again': case 'replay':
        if (action==='again') $('va-end').replaceChildren();
        video.currentTime = 0;
        return play(video);
      case 'hint':
        q.hint = Math.min(2,q.hint+1);
        $('va-hints').textContent = current.hint1+(q.hint===2?' · '+current.hint2:'');
        b.disabled = q.hint===2;
        return;
      case 'reveal': return reveal();
      case 'rate': return rate(arg);
    }
  }
  for (const el of [root,list,home]) el.addEventListener('click',click);
  $('rec-list').addEventListener('click',ev => { if (ev.target.closest('.va-lesson')) go('vocab-anim'); });
  screens.register('vocab-anim',{load:()=>load(list),restore:p=>load(list,p),snapshot:()=>({tab}),leave(){ revision++; }});
  screens.register('va-player',{
    load:()=>load(root),restore:p=>load(root,p),snapshot:()=>({id:ep?.id,mode,cross}),
    leave(){ revision++; release(); root.replaceChildren(); HOME_DIRTY = true; }
  });
  return {loadHomeCard, lessonCount, ensureLessonCounts};
})();
