'use strict';

const audioCoordinator = (() => {
  let current;
  const listeners = new Set();
  function notify(e) {
    for (const fn of listeners) fn(e.target, e.type);
  }
  // DOM 原声与视频走事件捕获。分离播放器通过工厂显式注册。
  const events = ['play', 'pause', 'ended', 'error', 'emptied', 'seeking', 'seeked'];
  for (const type of events) document.addEventListener(type, e => {
    if (e.target instanceof HTMLMediaElement) notify(e);
  }, true);
  function create(url) {
    const el = url ? new Audio(url) : new Audio();
    for (const type of events) el.addEventListener(type, notify);
    return el;
  }
  function release(url) {
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
  }
  function stop() {
    current?.abort();
    current = null;
  }
  function begin() {
    stop();
    current = new AbortController();
    return current.signal;
  }

  // 短音频从取源前开始占用播放权。即使缓存读取尚未完成，停止也立即结清等待者。
  function play(signal, load, { start = a => a.play(), ready, alt } = {}) {
    if (signal.aborted) return Promise.resolve(false);
    return new Promise((resolve, reject) => {
      let audio, url, settled = false;
      function finish(error) {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', cancel);
        if (audio) {
          audio.onpause = audio.onended = audio.onerror = null;
          audio.pause();
        }
        release(url);
        if (error) reject(error);
        else resolve(!signal.aborted);
      }
      const cancel = () => finish();
      signal.addEventListener('abort', cancel, { once: true });
      async function run() {
        url = await load(signal);
        if (settled) { release(url); return; }
        if (!url) { finish(); return; }
        audio = create(url);
        audio.onended = audio.onpause = () => finish();
        audio.onerror = () => {
          if (alt) {
            audio.src = alt;
            alt = null;
            audio.play().catch(finish);
          } else finish(new Error('音频解码错误'));
        };
        ready?.(audio);
        await start(audio, signal);
      }
      run().catch(finish);
    });
  }
  return { begin, stop, play, create, release, subscribe: fn => listeners.add(fn) };
})();
