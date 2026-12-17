    'use strict';

    const episodes = [
      ['会话用词（上）', 9], ['会话用词（下）', 9],
      ['语法用词（上）', 13], ['语法用词（下）', 13],
      ['习题用词（上）', 12], ['习题用词（下）＋拓展', 12]
    ].map(([title, wordCount], index) => ({
      number: String(index + 1).padStart(2, '0'),
      title, wordCount, duration: 0, position: 0, complete: false, words: []
    }));

    const byId = id => document.getElementById(id);
    const sheet = byId('podcast');
    const list = byId('episode-list');
    const seek = byId('seek');
    const audio = byId('episode-audio');
    const speedOptions = [1, 1.25, 1.5, 2, 0.75];
    let current = null;
    let speedIndex = 0;
    let sleeping = false;
    let continuous = false;
    let renderedCue = -2;
    let toastTimer;

    function escapeText(value) {
      return String(value).replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
    }

    async function fetchJson(url) {
      const response = await fetch(url);
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    }

    async function loadEpisodes() {
      try {
        const indexPath = 'l16-pod/index.json';
        const { episodes: entries } = await fetchJson(indexPath);
        const baseUrl = new URL(indexPath, document.baseURI);
        for (const entry of entries) {
          const number = String(entry.number).padStart(2, '0');
          const episode = episodes.find(item => item.number === number);
          if (!episode) continue;
          Object.assign(episode, {
            title: entry.title.replace(/^第16课·/, ''),
            duration: entry.duration_ms / 1000,
            wordCount: entry.word_count,
            src: new URL(entry.src, baseUrl).href,
            metaUrl: new URL(entry.meta, baseUrl).href,
            hosts: entry.hosts,
            words: entry.words
          });
        }
        renderSchedule();
      } catch {
        toast('音频清单加载失败');
      }
    }


    function timeLabel(seconds) {
      const whole = Math.floor(seconds);
      return String(Math.floor(whole / 60)).padStart(2, '0') + ':' + String(whole % 60).padStart(2, '0');
    }

    function moveToast() {
      const online = sheet.open ? byId('sheet-toast') : byId('page-toast');
      const offline = sheet.open ? byId('page-toast') : byId('sheet-toast');
      if (offline.textContent) {
        online.textContent = offline.textContent;
        offline.textContent = '';
      }
    }

    function toast(message) {
      clearTimeout(toastTimer);
      byId(sheet.open ? 'sheet-toast' : 'page-toast').textContent = message;
      toastTimer = setTimeout(() => {
        byId('sheet-toast').textContent = '';
        byId('page-toast').textContent = '';
      }, 2800);
    }

    const folders = [
      ['会话用单词', 18], ['语法解释用单词', 26], ['习题用单词', 20], ['表达扩展用单词', 4]
    ];
    byId('subfolders').innerHTML = folders.map(([name, count]) =>
      '<div class="tree-row child"><span>' + name + '</span>' +
      '<button type="button" class="icon" data-tree-action="添加单词" aria-label="向' + name + '添加单词">+</button>' +
      '<button type="button" class="icon" data-tree-action="复制目录" aria-label="复制' + name + '目录">⧉</button>' +
      '<span class="muted count">' + count + '词</span></div>'
    ).join('');
    byId('tree-toggle').addEventListener('click', event => {
      const expanded = byId('subfolders').hidden;
      byId('subfolders').hidden = !expanded;
      event.currentTarget.setAttribute('aria-expanded', expanded);
    });
    document.querySelector('.tree').addEventListener('click', event => {
      const button = event.target.closest('[data-tree-action]');
      if (button) toast(button.dataset.treeAction + ' · 界面样板');
    });

    function resumeWord(episode) {
      const words = episode.meta?.words ?? [];
      const next = words.findIndex(word => word.start_ms > episode.position * 1000);
      return next < 0 ? Math.max(1, words.length) : Math.max(1, next);
    }

    function updateSeries() {
      const completed = episodes.filter(episode => episode.complete).length;
      const started = completed > 0 || episodes.some(episode => episode.position > 0);
      byId('entry-progress').textContent = started ? '已听完' + completed + '/6' : '播客';
      byId('open-podcast').setAttribute('aria-label', started ? '打开播客节目单，已听完' + completed + '集，共6集' : '打开播客节目单');
      byId('series-progress').textContent = '68 个单词 · 6 集 · 已听完 ' + completed + ' 集';
      byId('series-bar').innerHTML = episodes.map(episode => {
        const ratio = episode.complete ? 1 : episode.duration ? Math.min(1, episode.position / episode.duration) : 0;
        return '<i class="' + (episode.complete ? 'fill' : ratio > 0 ? 'part' : '') +
          '" style="--fill:' + Math.round(ratio * 100) + '%"></i>';
      }).join('');
      const active = episodes.findIndex(episode => episode.position > 0 && !episode.complete);
      const resume = byId('resume');
      resume.hidden = active < 0;
      if (active >= 0) {
        const episode = episodes[active];
        resume.dataset.index = active;
        byId('resume-title').textContent = '继续收听 · 第' + episode.number + '集 ' + episode.title;
        byId('resume-meta').textContent = timeLabel(episode.position) + ' / ' + timeLabel(episode.duration) +
          ' · 第' + resumeWord(episode) + '词起';
        byId('resume-fill').style.width = Math.min(100, episode.position / episode.duration * 100) + '%';
      }
    }

    function episodeRow(episode, index) {
      const available = Boolean(episode.duration);
      const status = episode.complete ? '已听完' : episode.position ? '收听中' : available ? '已生成' : '未生成';
      const stateClass = episode.complete || (available && !episode.position) ? 'done' : episode.position ? 'active' : '';
      const duration = !available ? '约11分钟' : episode.position && !episode.complete
        ? timeLabel(episode.position) + '/' + timeLabel(episode.duration) : timeLabel(episode.duration);
      const count = !available && episode.number === '06' ? '12 词（8＋4）' : episode.wordCount + ' 词';
      const name = '<span class="index">' + episode.number + '</span><span><strong>' + escapeText(episode.title) +
        '</strong><small class="muted">' + count + ' · ' + duration + '</small></span>';
      const title = available ? '<button type="button" class="episode-name" data-action="play">' + name + '</button>'
        : '<div class="episode-name">' + name + '</div>';
      return '<li class="episode" data-index="' + index + '"><div class="episode-row">' + title +
        '<span class="status ' + stateClass + '">' + status + '</span></div></li>';
    }

    function renderSchedule() {
      updateSeries();
      list.innerHTML = episodes.map(episodeRow).join('');
    }

    list.addEventListener('click', event => {
      const button = event.target.closest('[data-action="play"]');
      if (button) openPlayer(Number(button.closest('[data-index]').dataset.index));
    });

    function pauseAndSave() {
      if (current === null) return;
      audio.pause();
      episodes[current].position = audio.ended ? 0 : audio.currentTime;
      current = null;
    }

    function showSchedule(focusEpisode) {
      pauseAndSave();
      renderSchedule();
      byId('schedule').hidden = false;
      byId('player-view').hidden = true;
      byId('back').hidden = true;
      byId('pip').hidden = true;
      byId('sheet-title').textContent = '节目单';
      byId('sheet-scroll').scrollTop = 0;
      const target = list.children[focusEpisode]?.querySelector('[data-action="play"]') ?? byId('sheet-title');
      target.focus();
    }


    byId('open-podcast').addEventListener('click', () => {
      if (sheet.open) return;
      sheet.showModal();
      showSchedule();
      moveToast();
    });
    byId('resume').addEventListener('click', () => openPlayer(Number(byId('resume').dataset.index)));

    function closeSheet() {
      if (!sheet.open || sheet.classList.contains('closing')) return;
      pauseAndSave();
      sheet.classList.add('closing');
      const delay = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180;
      setTimeout(() => {
        sheet.close();
        sheet.classList.remove('closing');
        updateSeries();
        moveToast();
        byId('open-podcast').focus({ preventScroll: true });
      }, delay);
    }

    byId('close').addEventListener('click', closeSheet);
    sheet.addEventListener('cancel', event => {
      event.preventDefault();
      closeSheet();
    });
    let backdropPress = false;
    sheet.addEventListener('pointerdown', event => { backdropPress = event.target === sheet; });
    sheet.addEventListener('click', event => {
      if (backdropPress && event.target === sheet) closeSheet();
      backdropPress = false;
    });
    byId('back').addEventListener('click', () => showSchedule(current));
    byId('pip').addEventListener('click', () => toast('画中画将在正式版接入'));

    function speaker(role) {
      return episodes[current]?.hosts?.[role] || (role === 'a' ? '灵心' : '南川');
    }

    function playAudio() {
      const index = current;
      audio.play().catch(error => {
        if (current === index && error.name !== 'AbortError') toast('音频播放失败');
      });
    }

    async function loadMeta(episode) {
      if (!episode.meta) {
        try {
          episode.metaRequest ??= fetchJson(episode.metaUrl);
          episode.meta = await episode.metaRequest;
        } catch {
          if (episode.metaRequest) {
            episode.metaRequest = null;
            if (episodes[current] === episode) toast('音频详情加载失败');
          }
          return;
        }
      }

      if (episodes[current] !== episode) {
        updateSeries();
        return;
      }
      byId('words').innerHTML = episode.meta.words.map((word, index) =>
        '<li><button type="button" class="word" data-word="' + index + '"><span class="muted">' + (index + 1) +
        '</span><strong lang="ja">' + escapeText(word.surface) + '</strong><span lang="ja">' +
        (word.reading !== word.surface ? escapeText(word.reading) : '') +
        '</span><span>' + escapeText(word.meaning) + '</span></button></li>'
      ).join('');
      byId('transcript').innerHTML = episode.meta.segments.map(segment =>
        '<li><strong>' + escapeText(speaker(segment.role)) + '</strong><span>' + escapeText(segment.text) + '</span></li>'
      ).join('');
      byId('dialogue').innerHTML = episode.meta.segments.map((segment, index) =>
        ['intro', 'word', 'outro'].includes(segment.kind)
          ? '<p class="cue" data-index="' + index + '"><strong>' + escapeText(speaker(segment.role)) +
            '</strong><span>' + escapeText(segment.text) + '</span></p>' : ''
      ).join('');
      renderedCue = -2;
      updatePlayback();
    }

    function openPlayer(index, restart = false) {
      const episode = episodes[index];
      if (!episode?.duration || sheet.classList.contains('closing')) return;
      current = index;
      audio.src = episode.src;
      audio.playbackRate = sleeping ? 0.9 : speedOptions[speedIndex];
      audio.currentTime = restart ? 0 : episode.position;
      playAudio();

      renderedCue = -2;
      byId('schedule').hidden = true;
      byId('player-view').hidden = false;
      byId('back').hidden = false;
      byId('pip').hidden = false;
      byId('sheet-title').textContent = '播放';
      byId('playing-episode').textContent = '第' + episode.number + '集 · ' + episode.wordCount + '词';
      byId('playing-title').textContent = episode.title;
      const hosts = byId('playing-hosts');
      if (hosts) hosts.textContent = speaker('a') + ' × ' + speaker('b');
      byId('words-fold').open = false;
      byId('transcript-fold').open = false;
      byId('dialogue').replaceChildren();
      byId('dialogue').scrollTop = 0;
      byId('words').replaceChildren();
      byId('transcript').replaceChildren();
      byId('sheet-scroll').scrollTop = 0;
      updateControls();
      updatePlayback();
      byId('sheet-title').focus({ preventScroll: true });
      void loadMeta(episode);
    }

    function updateControls() {
      byId('play-toggle').textContent = audio.paused || audio.ended ? '播放' : '暂停';
      byId('speed').textContent = (sleeping ? '0.9' : speedOptions[speedIndex]) + '× 倍速';
      byId('speed').disabled = sleeping;
      byId('sleep').setAttribute('aria-pressed', sleeping);
      byId('sleep').textContent = sleeping ? '取消睡前' : '睡前';
      byId('sleep-note').hidden = !sleeping;
      byId('continuous').setAttribute('aria-pressed', continuous);
      byId('continuous').textContent = '连续播放 · ' + (continuous ? '开' : '关');
    }

    function playbackDuration() {
      return Number.isFinite(audio.duration) ? audio.duration : episodes[current].duration;
    }

    function updatePlayback() {
      if (current === null) return;
      const episode = episodes[current];
      const duration = playbackDuration();
      const elapsed = timeLabel(audio.currentTime);
      seek.max = duration;
      seek.value = audio.currentTime;
      seek.setAttribute('aria-valuetext', elapsed + ' / ' + timeLabel(duration));
      byId('elapsed').textContent = elapsed;
      byId('duration').textContent = timeLabel(duration);

      const segments = episode.meta?.segments ?? [];
      const time = audio.currentTime * 1000;
      const lineIndex = segments.findIndex(segment => segment.start_ms <= time && time < segment.end_ms);
      if (lineIndex === renderedCue) return;
      renderedCue = lineIndex;

      const segment = segments[lineIndex];
      const word = segment?.kind === 'word' ? episode.meta.words[segment.word] : null;
      const inQuiz = segment?.kind === 'quiz';
      byId('word-position').textContent = word ? '当前第' + (segment.word + 1) + '/' + episode.meta.words.length + '词'
        : inQuiz ? '片尾小测验' : '第16课·第' + episode.number + '集';
      byId('current-word').textContent = word?.surface ?? '';
      const dialogue = byId('dialogue');
      const returningFromQuiz = dialogue.hidden && !inQuiz;
      dialogue.hidden = inQuiz;
      byId('quiz').hidden = !inQuiz;

      if (inQuiz) {
        const shown = segments.slice(Math.max(0, lineIndex - 1), lineIndex + 1);
        byId('quiz').innerHTML = shown.map((line, index) =>
          '<p class="cue' + (index === shown.length - 1 ? ' current' : '') + '"><strong>' + escapeText(speaker(line.role)) +
          '</strong><span>' + escapeText(line.text) + '</span></p>'
        ).join('');
      } else {
        dialogue.querySelector('.cue.current')?.classList.remove('current');
        const cue = dialogue.querySelector('[data-index="' + lineIndex + '"]');
        if (cue) {
          cue.classList.add('current');
          const top = cue.getBoundingClientRect().top - dialogue.getBoundingClientRect().top + dialogue.scrollTop - dialogue.clientHeight / 3;
          const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          dialogue.scrollTo({ top, behavior: returningFromQuiz || reducedMotion ? 'auto' : 'smooth' });
        }
      }
    }

    function jumpTo(seconds) {
      if (current === null) return;
      audio.currentTime = Math.min(playbackDuration(), Math.max(0, seconds));
      updatePlayback();
    }

    seek.addEventListener('input', () => jumpTo(Number(seek.value)));
    byId('rewind').addEventListener('click', () => jumpTo(audio.currentTime - 10));
    byId('forward').addEventListener('click', () => jumpTo(audio.currentTime + 10));
    byId('play-toggle').addEventListener('click', () => {
      if (current === null) return;
      if (audio.paused || audio.ended) {
        if (audio.currentTime >= playbackDuration()) jumpTo(0);
        playAudio();
      } else {
        audio.pause();
      }
    });
    byId('speed').addEventListener('click', () => {
      speedIndex = (speedIndex + 1) % speedOptions.length;
      audio.playbackRate = speedOptions[speedIndex];
      updateControls();
    });
    byId('sleep').addEventListener('click', () => {
      sleeping = !sleeping;
      audio.playbackRate = sleeping ? 0.9 : speedOptions[speedIndex];
      updateControls();
    });
    byId('continuous').addEventListener('click', () => {
      continuous = !continuous;
      updateControls();
      toast(continuous ? '已开启连续播放' : '已关闭连续播放');
    });
    byId('words').addEventListener('click', event => {
      const button = event.target.closest('[data-word]');
      if (!button || current === null) return;
      const index = Number(button.dataset.word);
      jumpTo(episodes[current].meta.words[index].start_ms / 1000);
      toast('已跳到 第' + (index + 1) + '词');
    });

    audio.addEventListener('loadedmetadata', updatePlayback);
    audio.addEventListener('timeupdate', updatePlayback);
    audio.addEventListener('play', updateControls);
    audio.addEventListener('pause', updateControls);
    audio.addEventListener('ended', () => {
      if (current === null || !audio.ended) return;
      const episode = episodes[current];
      episode.complete = true;
      episode.position = 0;
      updateSeries();
      updateControls();
      if (continuous && !sleeping && episodes[current + 1]?.duration) openPlayer(current + 1, true);
    });

    renderSchedule();
    void loadEpisodes();
  
