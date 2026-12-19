'use strict';

class ApiError extends Error {
  constructor(status, body, message, headers) {
    super(message || body?.error?.message || 'HTTP ' + status);
    this.name = 'ApiError';
    this.status = status;
    this.code = body?.error?.code;
    this.body = body;
    this.retryAfter = Number(headers?.get('Retry-After') || body?.error?.retry_after || 0);
  }
}

// 同一批 401 共用一次刷新。晚到的 401 直接使用新 token，不重复续期。
let refreshing = null;
async function refreshAccess() {
  if (!REFRESH) return false;
  if (refreshing) return refreshing;
  const refresh = REFRESH;
  refreshing = (async () => {
    const r = await fetch('/api/v1/auth/refresh', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refresh }),
    });
    if (r.status === 401 || r.status === 403) return false;
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.access_token) throw new ApiError(r.status, body, null, r.headers);
    if (refresh !== REFRESH || refresh !== localStorage.getItem(refreshKey)) return false;
    TOKEN = body.access_token;
    localStorage.setItem(tokenKey, TOKEN);
    return true;
  })();
  try { return await refreshing; }
  finally { refreshing = null; }
}

async function fetchAuth(url, opts = {}) {
  const call = () => {
    const headers = new Headers(opts.headers);
    if (TOKEN) headers.set('Authorization', 'Bearer ' + TOKEN);
    return fetch(url, { ...opts, headers });
  };
  const token = TOKEN;
  let r = await call();
  if (r.status !== 401 || !token || opts.signal?.aborted) return r;
  if (TOKEN && (token !== TOKEN || await refreshAccess())) {
    opts.signal?.throwIfAborted();
    r = await call();
  }
  if (r.status === 401) {
    const body = await r.json().catch(() => ({}));
    if (TOKEN && REFRESH === localStorage.getItem(refreshKey)) {
      clearSession();
      location.reload();
    }
    throw new ApiError(401, body, '登录已过期，请重新登录');
  }
  return r;
}

async function api(path, opts = {}) {
  const headers = new Headers(opts.headers);
  headers.set('Content-Type', 'application/json');
  const request = ['/auth/login', '/auth/register', '/auth/email/send-code',
    '/auth/password/reset', '/auth/capabilities'].includes(path) ? fetch : fetchAuth;
  const r = await request('/api/v1' + path, { ...opts, headers });
  const body = r.status === 204 ? {} : await r.json().catch(e => {
    if (r.ok) throw e;
    return {};
  });
  opts.signal?.throwIfAborted();
  if (!r.ok) throw new ApiError(r.status, body, null, r.headers);
  return body;
}

// 同一张卡的失败重试复用键，改答案或下一轮答题生成新键。写请求不随切屏取消。
const resultKeys = new WeakMap();
async function postResult(action, path, result) {
  const body = JSON.stringify(result);
  let saved = resultKeys.get(action);
  if (!saved || saved.body !== body) {
    const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    saved = { body, key };
    resultKeys.set(action, saved);
  }
  const response = await api(path, { method: 'POST', body, headers: { 'Idempotency-Key': saved.key } });
  if (resultKeys.get(action) === saved) resultKeys.delete(action);
  return response;
}

// 每个用途只有最新的一次读取可以提交结果。signal 之外仍需保护已完成的异步回调。
const requests = (() => {
  const active = new Map();
  function cancel(key) {
    active.get(key)?.abort();
    active.delete(key);
  }
  function begin(key) {
    cancel(key);
    const controller = new AbortController();
    active.set(key, controller);
    const signal = controller.signal;
    return { signal, current: () => !signal.aborted };
  }
  function cancelAll() {
    for (const key of active.keys()) cancel(key);
  }
  return { begin, cancel, cancelAll };
})();

// 新旧前后端混用时，仅在统计路由不存在时回退到旧列表。
async function homeCount(path, legacyPath) {
  let r;
  try { r = await api(path); }
  catch (e) {
    if (e.status !== 404 && e.status !== 405) throw e;
    r = await api(legacyPath);
  }
  return r.count ?? r.items?.length ?? 0;
}

function lessonPage({ cursor, archived = false, signal } = {}) {
  const q = new URLSearchParams({ limit: 100, archived });
  if (cursor) q.set('cursor', cursor);
  return api('/lessons?' + q, { signal });
}

function restoreLesson(id) {
  return api('/lessons/' + encodeURIComponent(id) + '/restore', { method: 'POST' });
}

// 网络或临时服务错误有限重试。任务本身的失败、非法响应以及其余 4xx 立即交给界面。
async function pollRead(path, signal, delay) {
  for (let retries = 0; ; retries++) {
    signal.throwIfAborted();
    try { return await api(path, { signal }); }
    catch (e) {
      const transient = e instanceof TypeError || [408, 502, 503, 504, 500].includes(e.status)
        || (e.status === 429 && e.code !== 'QUOTA');
      if (!transient || retries >= 3) throw e;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}
