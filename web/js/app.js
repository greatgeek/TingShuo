'use strict';
// 听说 TingShuo 桌面前端（开发版）
// 架构说明：生产 BYOK 形态下，LLM/Azure 由浏览器直连（FR-3.12）；
// 开发期经 /api/v1/dev/* 本地代理转发（生产 DEV_PROXY=false 关闭）。

// ============ 基础 ============
const $ = id => document.getElementById(id);
// 本地日期（toISOString 是 UTC，零点后到早上八点前会算成前一天）
function localDay() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
// 统一细线图标：彩色 emoji 在不同平台观感不一，图标类入口一律用内联 SVG
const SVG_SPEAK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3v6h3.5L11 19V5Z"/><path d="M15 9a4 4 0 0 1 0 6"/><path d="M17.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
const SVG_HEADPHONES = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="13.5" width="4.5" height="7" rx="2"/><rect x="16.5" y="13.5" width="4.5" height="7" rx="2"/></svg>';
const SVG_BULB = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z"/></svg>';
const SVG_BUSY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3h10M7 21h10"/><path d="M8 3v3.5c0 1.6 1.5 3.1 4 5.5-2.5 2.4-4 3.9-4 5.5V21"/><path d="M16 3v3.5c0 1.6-1.5 3.1-4 5.5 2.5 2.4 4 3.9 4 5.5V21"/></svg>';
const SVG_MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/></svg>';
const SVG_CHEV = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const SVG_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
const SVG_BOOKS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 18.5V5.5A1.5 1.5 0 0 1 5.5 4H11v16H5.5A1.5 1.5 0 0 1 4 18.5Z"/><path d="M11 4h7.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H11"/></svg>';
// 播放/合成按钮：忙碌时临时换成沙漏，结束后恢复按钮原本的图标（不写死 ▶ 或 🔊）
function markBtnBusy(btn) {
  if (!btn) return;
  if (!btn.dataset.idleHtml) btn.dataset.idleHtml = btn.innerHTML;
  btn.innerHTML = SVG_BUSY;
}
function restoreBtnIcon(btn) {
  if (btn && btn.dataset.idleHtml) btn.innerHTML = btn.dataset.idleHtml;
}
const tokenKey = 'ts_token', refreshKey = 'ts_refresh', emailKey = 'ts_email';
let TOKEN = localStorage.getItem(tokenKey) || '';
let REFRESH = localStorage.getItem(refreshKey) || '';
let EMAIL = localStorage.getItem(emailKey) || ''; // 刷新后登录框为空，账号名从这里恢复
let LESSON = null;   // 当前课程全量
let CUR_MAT = 0;     // 当前材料 tab
let CUR_MODE = 'normal'; // 跟读/盲听/译文（重渲染后需恢复）
let VIEW = 'material';   // material=当前材料 / fav=收藏视图
let FAVS = new Set();    // 已收藏句子 ID
let FAV_ITEMS = [];      // 收藏句列表（含内容）
let FAVM = new Set();    // 已收藏材料 ID
let RV_POOL = new Set(); // 已在复习池的句子 ID（含已掌握）

// ============ 页面导航与「返回上一级」============
// 返回按访问顺序：每次屏间跳转 pushState（同 URL，state 记屏名/深度/本页会话 sid），
// 浏览器后退与左上角「返回」都走 history.back；popstate 时恢复对应屏。
// 页面树仅作兜底：历史里没有可退的屏（如刷新后直接落在某屏）时按层级返回。
// home 为根；create/learn/review/library/wordstudy/notebook 为一级；
// gen 是中转页（生成中），其上一级 = 进入它时的来源页（create 或 learn）。
const NAV_PARENT = {
  'vocab-anim': 'home', 'va-player': 'vocab-anim',
  home: null, login: null,
  create: 'home', learn: 'home', review: 'home',
  library: 'home', wordstudy: 'home', notebook: 'home', nbres: 'home',
  recite: 'home', 'recite-play': 'recite', 'listen-play': 'recite', train: 'recite',
  grammar: 'home', quiz: 'grammar',
  study: 'home',
  picturebook: 'home', 'pb-reader': 'picturebook',
  aiask: 'notebook',
  dict: 'home',
  knowledge: 'home',
};
let CUR_SCREEN = 'login';
let GEN_FROM = 'create';

const HIST_SID = Date.now().toString(36) + Math.random().toString(36).slice(2);
let HIST_BASE = false; // 本页会话的首条历史已登记
let HIST_DEPTH = 0;    // 当前屏在会话历史里的深度（0 = 起点）

function histState(name) {
  return { ...screens.entry(name), tsSid: HIST_SID, tsScreen: name, tsDepth: HIST_DEPTH, tsGenFrom: GEN_FROM };
}
function histOwn() {
  const s = history.state;
  return !!(s && s.tsSid === HIST_SID);
}
function registerScreen(name, replace = false) {
  if (replace) history.replaceState(histState(name), '', location.href);
  else history.pushState(histState(name), '', location.href);
  // 仅接管有滚动记忆的条目，防止浏览器先在旧内容上复位。
  if ('scrollRestoration' in history) history.scrollRestoration = SCROLL_SCREENS.has(name) ? 'manual' : 'auto';
}
// 列表等页面只在回退时复位。语法同屏切换和课文播放器仍使用各自的定位逻辑。
const reloadView = performance.getEntriesByType('navigation')[0]?.type === 'reload' ? history.state : null;
addEventListener('pagehide', () => { if (histOwn()) screens.save(CUR_SCREEN); });
const SCROLL_SCREENS = new Set(['vocab-anim', 'va-player', 'home', 'library', 'learn', 'notebook', 'nbres', 'recite',
  'recite-play', 'grammar', 'picturebook', 'study', 'game', 'dict', 'knowledge']);
let scrollRequest = 0;
for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
  addEventListener(event, () => { scrollRequest++; }, { passive: true, capture: true });
}
function restoreScreenScroll(name, request, y) {
  if (y == null) return;
  let frames = 60;
  function restore() {
    if (request !== scrollRequest || CUR_SCREEN !== name) return;
    const max = document.documentElement.scrollHeight - innerHeight;
    if (max < y && --frames > 0) { requestAnimationFrame(restore); return; }
    window.scrollTo(0, y);
    if (name === 'notebook') nbHeadReset();
  }
  requestAnimationFrame(restore);
}

function reducedMotion() {
  return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}
function scrollBehavior() {
  return reducedMotion() ? 'auto' : 'smooth';
}

// 捕获阶段也要能识别动态创建的输入框，候选键留给输入法。
const composingInputs = new WeakSet();
document.addEventListener('compositionstart', e => composingInputs.add(e.target), true);
document.addEventListener('compositionend', e => composingInputs.delete(e.target), true);
document.addEventListener('focusout', e => composingInputs.delete(e.target), true);
function composingKey(e) {
  return e.isComposing || e.keyCode === 229 || composingInputs.has(e.target);
}
function skipShortcut(e) {
  if ((e.key === ' ' || e.code === 'Space') && window.L16Pod?.isSheetOpen()) return true;
  const t = e.target;
  return e.defaultPrevented || composingKey(e) || t.isContentEditable ||
    /^(INPUT|TEXTAREA|SELECT|OPTION|SUMMARY)$/.test(t.tagName);
}
function onInputKeys(input, submit, cancel) {
  input.addEventListener('keydown', e => {
    if (composingKey(e) || e.defaultPrevented) return;
    const action = e.key === 'Enter' ? submit : e.key === 'Escape' ? cancel : null;
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    action();
  });
}

// 仅保护已有延迟聚焦。切屏、另点一处或焦点移走再回来，都让旧回调失效。
let focusVersion = 0;
function invalidateFocus() { focusVersion++; }
document.addEventListener('focusin', invalidateFocus, true);
document.addEventListener('pointerdown', invalidateFocus, true);
addEventListener('blur', invalidateFocus);
function pendingFocus(screen, input) {
  const version = focusVersion;
  const active = document.activeElement;
  return () => {
    if (version !== focusVersion || CUR_SCREEN !== screen || !input?.isConnected || document.hidden) return;
    if (active !== input && document.activeElement !== input) input.focus();
  };
}

function applyScreen(name, view) {
  invalidateFocus();
  if (CUR_SCREEN === 'home') document.querySelector('#sc-home .home-grid')?.removeAttribute('data-enter');
  const request = ++scrollRequest;
  if (CUR_SCREEN !== name) {
    stHarvestPlayed(Date.now());
    screens.leave(CUR_SCREEN, name);
  } else requests.cancel('open');
  assocClose(); // 联想悬浮卡片不属于任何屏，切屏时收起
  CUR_SCREEN = name;
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('on'));
  $('sc-' + name).classList.add('on');
  stOnScreen(name);
  updateBackBtn();
  return screens.enter(name, view).then(() => {
    if (view && CUR_SCREEN === name && request === scrollRequest) screens.save(name);
    if (view && SCROLL_SCREENS.has(name)) restoreScreenScroll(name, request, view.y);
  }).catch(e => {
    if (CUR_SCREEN === name && e.name !== 'AbortError') toast(e.message);
  });
}

// go 切屏并登记历史：登录转换、离开 gen 中转页、同屏重入都替换当前条目
// （不占历史）；其余屏间跳转压入新条目，浏览器后退键据此回上一屏。
function go(name, opts = {}) {
  if (name === 'gen' && CUR_SCREEN !== 'gen') GEN_FROM = CUR_SCREEN; // 记录中转页来源（重入 gen 不覆盖）
  const prev = CUR_SCREEN;
  if (histOwn() && prev !== name) screens.save(prev);
  // 离屏钩子会停止媒体，须在切屏前判断。恢复（含 y=0）不参与入场。
  const enterHome = name === 'home' && prev !== name && prev !== 'login' && prev !== 'gen' &&
    HIST_BASE && histOwn() && !opts.replace && !opts.view && !document.hidden &&
    !ST_MEDIA.size && !(PL && !PL.paused) && !reducedMotion() && !$('sc-home').contains(document.activeElement);
  if (enterHome) document.querySelector('#sc-home .home-grid')?.setAttribute('data-enter', '');
  const ready = applyScreen(name, opts.view);
  if (!HIST_BASE || !histOwn()) { // 首个屏或历史已漂到别处：重新登记会话起点
    HIST_BASE = true;
    HIST_DEPTH = 0;
    registerScreen(name, true);
    return ready;
  }
  if (name === prev && !opts.replace) { screens.save(name); return ready; }
  if (opts.replace || name === 'login' || prev === 'login' || prev === 'gen') {
    registerScreen(name, true);
    return ready;
  }
  HIST_DEPTH += 1;
  registerScreen(name);
  return ready;
}

// goBack 左上角返回：优先按访问顺序后退；没有站内历史时按页面树兜底
function goBack() {
  if (CUR_SCREEN === 'home' || CUR_SCREEN === 'login') return;
  if (HIST_BASE && histOwn() && (history.state.tsDepth || 0) > 0) {
    history.back();
    return;
  }
  const target = CUR_SCREEN === 'gen' ? GEN_FROM : (NAV_PARENT[CUR_SCREEN] || 'home');
  go(target, { replace: true, view: { params: {} } });
}

// popstate：弹层先收；其余按历史条目恢复屏（旧页面会话的条目不恢复——
// 课程/列表数据已随上次加载丢失，浏览器继续后退即离开本站）
addEventListener('popstate', e => {
  const masks = ['picker-mask', 'nb-cfg-mask', 'nb-new-mask'];
  if (masks.some(id => $(id) && getComputedStyle($(id)).display !== 'none')) {
    masks.forEach(id => { $(id).style.display = 'none'; });
    if (HIST_BASE) registerScreen(CUR_SCREEN); // 把退掉的这步压回，保持当前屏
    return;
  }
  const st = e.state;
  if (!HIST_BASE || !st || st.tsSid !== HIST_SID) return;
  const name = st.tsScreen;
  if (!name || !$('sc-' + name)) return;
  HIST_DEPTH = st.tsDepth || 0;
  if (st.tsGenFrom) GEN_FROM = st.tsGenFrom;
  screens.save(CUR_SCREEN, true);
  applyScreen(name, screens.select(st));
});

function updateBackBtn() {
  const b = $('nav-back');
  if (!b) return;
  const on = !['home', 'english', 'login'].includes(CUR_SCREEN);
  b.classList.toggle('on', on);
  b.setAttribute('aria-hidden', on ? 'false' : 'true');
  b.tabIndex = on ? 0 : -1;
}
function showErr(id, msg) { const e = $(id); e.textContent = msg; e.style.display = 'block'; }
function hideErr(id) { $(id).style.display = 'none'; }
function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function escAttr(s) { return esc(s).replace(/"/g, '&quot;'); }

// toast 底部提示：播放/请求失败可见，不再静默
function toast(msg) {
  let t = $('ts-toast');
  if (!t) { t = document.createElement('div'); t.id = 'ts-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('on'), 4000);
}

// fetchAuth：401 自动刷新 token 重试一次（音频等裸 fetch 与 api() 同待遇）
// 音频接口失败时优先显示服务端给的中文原因（如每日合成额度用完），而不是裸 HTTP 状态
async function audioErrMsg(r) {
  let msg = 'HTTP ' + r.status;
  try {
    const j = await r.json();
    if (j && j.error && j.error.message) msg = j.error.message;
  } catch (e) {}
  return msg;
}

// playUnlock：移动端浏览器可能拒绝手势外的 play()——先静音解锁播放再恢复音量
async function playUnlock(a, signal) {
  signal?.throwIfAborted();
  // 安卓 Chrome 上 'playing' 可能在监听挂载前就触发，导致静音卡死：挂载提前 + 播成后立即解除
  const unmute = () => { a.muted = false; };
  a.addEventListener('playing', unmute, { once: true });
  a.addEventListener('timeupdate', unmute, { once: true });
  try {
    await a.play();
  } catch (e) {
    if (e && e.name === 'NotAllowedError') {
      signal?.throwIfAborted();
      a.muted = true;
      await a.play();
      a.muted = false; // 播起来就够了，立刻解除，不等事件（事件可能早已错过）
      setTimeout(unmute, 250);
    } else {
      throw e;
    }
  }
}

// wsAudioDbg 播放状态行：只在异常时显示（静音/报错/不走字），正常播放不打扰界面
function wsAudioDbg(a, tag) {
  const el = document.getElementById('ws-dbg');
  if (!el) return;
  const bad = a && (a.muted || a.error || (!a.paused && a.currentTime < 0.05) || (a.paused && a.currentTime > 0 && !a.ended));
  el.textContent = bad
    ? `${tag} 播放 ${a.currentTime.toFixed(1)}s · 静音 ${a.muted ? '是' : '否'} · 暂停 ${a.paused ? '是' : '否'} · 错误 ${a.error ? a.error.code : '无'}`
    : '';
}

function clearSession() {
  requests.cancelAll();
  localStorage.removeItem('ts_task');
  localStorage.removeItem('ts_nb_dir');
  history.replaceState(null, '', location.href);
  localStorage.removeItem(tokenKey); localStorage.removeItem(refreshKey);
  localStorage.removeItem(emailKey);
  TOKEN = ''; REFRESH = ''; EMAIL = '';
}

// doLogout 登出：清会话并整页重载，落回登录屏
function doLogout() {
  stopPlay();
  clearSession();
  location.reload();
}

// ============ LLM 生成小助手（服务端持 Key 代生成，任务落 generation_job）============
let generationStart = 0;
async function startGen(lessonID, prompt, mode = 'full') {
  const sequence = ++generationStart;
  const r = await api('/generate/start', {
    method: 'POST',
    body: JSON.stringify({ lesson_id: lessonID, mode, messages: [{ role: 'user', content: prompt }] }),
  });
  if (sequence === generationStart) {
    saveActiveTask(r.task_id, lessonID, mode);
    if (CUR_SCREEN === 'home') checkActiveTask();
  }
  return r.task_id;
}
async function pollGen(id, signal) {
  const path = '/generate/poll?id=' + encodeURIComponent(id);
  const st = signal ? await pollRead(path, signal, 1000) : await api(path);
  if (typeof st.done !== 'boolean') throw new Error('生成失败');
  return st;
}

// 新包已经以 ID 为键。旧包仅在词面唯一时映射，避免同形异读互相覆盖。
function normalizeGenerated(out, words) {
  const ids = new Set(words.map(w => w.id));
  const bySurface = new Map();
  for (const w of words) bySurface.set(w.surface, bySurface.has(w.surface) ? null : w.id);
  const resolve = k => ids.has(k) ? k : bySurface.get(k);
  const occ = Object.create(null);
  for (const [key, value] of Object.entries(out.word_occurrence || {})) {
    const id = resolve(key);
    if (!id || id in occ) throw new Error('材料校验未通过：' + key);
    occ[id] = value;
  }
  out.word_occurrence = occ;
  for (const item of out.substitution_items || []) {
    const id = resolve(item.word_id);
    if (!id) throw new Error('材料校验未通过：' + item.word_id);
    item.word_id = id;
  }
  return bySurface;
}

function materialExists(e, mode) {
  return e.status === 409 && e.code === (mode === 'phrases' ? 'PHRASES_EXISTS' : 'MATERIALS_EXISTS');
}

// ============ 登录 ============
const authForm = $('auth-form'), verifyForm = $('verify-form');
let authMode = 'login', authConfirm = false, authBusy = false, verifyBusy = false;
let authTimer, verifyTimer, capabilities;
const cooldowns = new Map();
const authEmail = () => $('login-email').value.trim().toLowerCase();
const authPost = (path, payload) => api(path, { method: 'POST', body: JSON.stringify(payload) });

function authError(err, sending = false) {
  const messages = {
    EMAIL_INVALID: '请检查邮箱地址。',
    EMAIL_CODE_REQUIRED: '请输入邮件中的 6 位验证码。',
    CODE_INVALID_OR_EXPIRED: '验证码无效或已过期，请检查最新邮件或重新发送。',
    PASSWORD_POLICY: '请使用至少 15 个字符、最多 72 字节的密码，避免常用密码和邮箱地址。',
    REAUTH_FAILED: '当前密码不正确，请重新输入。',
    UNAUTHORIZED: '邮箱或密码不正确，请重试，或选择注册 / 找回密码。',
    MAIL_UNAVAILABLE: '邮件服务暂不可用，已有账号仍可登录。',
    SERVICE_UNAVAILABLE: '服务暂不可用，请稍后再试。',
    RATE_LIMITED: '请求过于频繁，请' + (err.retryAfter ? err.retryAfter + ' 秒后' : '稍后') + '再试。',
  };
  return messages[err.code] || (err.status ? '操作失败，请稍后再试。'
    : '网络异常，请稍后再试。' + (sending ? '重发前请先检查邮箱。' : ''));
}
function fieldError(id, message, own = false) {
  showErr(own ? 'verify-err' : 'login-err', message);
  if (id) {
    $(id).setAttribute('aria-invalid', 'true');
    $(id).focus();
    if (id.endsWith('code')) $(id).select();
  }
}
function resetFeedback(own) {
  hideErr(own ? 'verify-err' : 'login-err');
  (own ? verifyForm : authForm).querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
}
function revealPassword(show) {
  $('login-pass').type = $('auth-confirm-pass').type = show ? 'text' : 'password';
  $('auth-show').textContent = show ? '隐藏密码' : '显示密码';
  $('auth-show').setAttribute('aria-pressed', String(show));
}
function startResendTimer(own = false) {
  clearTimeout(own ? verifyTimer : authTimer);
  if (own ? verifyForm.hidden : authMode === 'login' || TOKEN) return;
  const btn = $(own ? 'verify-send' : 'auth-send');
  const deadline = cooldowns.get(own ? EMAIL : authEmail());
  const left = Math.max(0, Math.ceil(((deadline || 0) - Date.now()) / 1000));
  if (capabilities?.send === false) {
    btn.disabled = true;
    btn.textContent = '邮件服务暂不可用';
    return;
  }
  btn.disabled = left > 0 || (own ? verifyBusy : authBusy);
  btn.textContent = left ? left + ' 秒后重发' : deadline || (!own && authConfirm) ? '重新发送' : '发送验证码';
  if (!left) return;
  if (document.hidden || (own && CUR_SCREEN !== 'home')) return;
  const timer = setTimeout(() => startResendTimer(own), 1000);
  if (own) verifyTimer = timer;
  else authTimer = timer;
}
function renderAuthStep() {
  const login = authMode === 'login', reset = authMode === 'reset', first = !login && !authConfirm;
  $('auth-title').textContent = login ? '登录' : reset ? (first ? '找回密码' : '设置新密码') : first ? '注册' : '完成注册';
  $('auth-address').hidden = authConfirm;
  $('auth-edit').hidden = $('auth-otp').hidden = !authConfirm;
  $('auth-secret').hidden = $('login-btn').hidden = first;
  $('auth-policy').hidden = !authConfirm;
  $('auth-repeat').hidden = !reset || first;
  $('auth-register').hidden = !login;
  $('auth-back').hidden = login;
  $('auth-forgot').hidden = reset;
  $('auth-send').hidden = login;
  $('auth-have-code').hidden = !first;
  $('auth-send').type = first ? 'submit' : 'button';
  $('auth-send').className = first ? 'btn accent' : 'auth-link';
  $('auth-pass-label').textContent = login ? '密码' : '新密码';
  $('login-pass').autocomplete = login ? 'current-password' : 'new-password';
  $('login-btn').textContent = login ? '登录' : reset ? '重置密码' : '验证并注册';
  for (const el of authForm.elements) el.disabled = authBusy || !!el.closest('[hidden]');
  if (capabilities) {
    $('auth-register').disabled ||= !capabilities.register;
    $('auth-forgot').disabled ||= !capabilities.reset;
  }
  startResendTimer();
}
function setAuthMode(mode, confirm = false) {
  authMode = mode;
  authConfirm = confirm;
  resetFeedback(false);
  revealPassword(false);
  $('login-pass').value = $('auth-confirm-pass').value = $('auth-code').value = '';
  $('auth-bytes').textContent = '';
  const masked = authEmail().replace(/^(.).*@/, '$1***@');
  const hint = mode === 'reset' ? '如果这个邮箱已验证，请查收邮件。未验证的老账号请先登录补验或联系支持。'
    : '如可注册，请查收邮件。已有账号可直接登录。';
  $('auth-status').textContent = confirm ? masked + ' · ' + hint + '6 位验证码 10 分钟内有效，请查看最新邮件和垃圾箱。'
    : mode === 'reset' ? '仅适用于已验证的邮箱。' : '';
  renderAuthStep();
  $(confirm ? 'auth-code' : 'login-email').focus();
}
async function sendEmailCode(own = false) {
  if (own ? verifyBusy : authBusy) return;
  if (capabilities?.send === false) return fieldError(null, authError({code: 'MAIL_UNAVAILABLE'}), own);
  const email = own ? EMAIL : authEmail();
  if (!own && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || email.split('@')[0].length > 64))
    return fieldError('login-email', '请填写有效的邮箱地址。');
  if (cooldowns.get(email) > Date.now()) return;
  resetFeedback(own);
  if (own) verifyBusy = true;
  else { authBusy = true; renderAuthStep(); }
  const btn = $(own ? 'verify-send' : 'auth-send');
  btn.disabled = true;
  btn.textContent = '发送中…';
  try {
    const data = await (own ? authPost('/me/email/send-code', {}) : authPost('/auth/email/send-code', { email, purpose: authMode }));
    cooldowns.set(email, Date.now() + data.retry_after * 1000);
    if (own) {
      $('verify-status').textContent = '请查看 ' + EMAIL + ' 的最新邮件，验证码 10 分钟内有效。';
      $('verify-code').value = '';
      $('verify-code').focus();
    } else if (!authConfirm) setAuthMode(authMode, true);
    else { $('auth-code').value = ''; $('auth-code').focus(); }
  } catch (e) {
    if (e.retryAfter) cooldowns.set(email, Date.now() + e.retryAfter * 1000);
    fieldError(null, authError(e, true), own);
  } finally {
    if (own) { verifyBusy = false; startResendTimer(true); }
    else { authBusy = false; renderAuthStep(); if (authConfirm) $('auth-code').focus(); }
  }
}
async function acceptAuthSession(data, email) {
  TOKEN = data.access_token; REFRESH = data.refresh_token; EMAIL = email;
  localStorage.setItem(emailKey, EMAIL);
  localStorage.setItem(refreshKey, REFRESH);
  localStorage.setItem(tokenKey, TOKEN);
  setAuthMode('login');
  await afterLogin();
}
async function doLogin(email, password) {
  return acceptAuthSession(await authPost('/auth/login', { email, password }), email);
}
async function submitRegistration(email, password, code) {
  return acceptAuthSession(await authPost('/auth/register', { email, password, code }), email);
}
async function submitPasswordReset(email, password, code) {
  await authPost('/auth/password/reset', { email, code, new_password: password });
  if ((localStorage.getItem(emailKey) || '').toLowerCase() === email || !localStorage.getItem(refreshKey)) {
    clearSession();
  }
  setAuthMode('login');
  $('auth-status').textContent = '密码已更新，所有设备都需要重新登录。';
}
async function submitAuth(e) {
  e.preventDefault();
  if (authBusy || composingInputs.has(document.activeElement)) return;
  resetFeedback(false);
  if (authMode !== 'login' && !authConfirm) return sendEmailCode();
  const email = authEmail(), password = $('login-pass').value, code = $('auth-code').value;
  if (!email) return fieldError('login-email', '请输入邮箱。');
  if (authConfirm && !/^\d{6}$/.test(code)) return fieldError('auth-code', '请输入 6 位数字验证码。');
  if (!password) return fieldError('login-pass', '请输入密码。');
  if (authConfirm && ([...password].length < 15 || new TextEncoder().encode(password).length > 72))
    return fieldError('login-pass', authError({ code: 'PASSWORD_POLICY' }));
  if (authMode === 'reset' && password !== $('auth-confirm-pass').value)
    return fieldError('auth-confirm-pass', '两次输入的密码不一致。');
  authBusy = true;
  renderAuthStep();
  let error;
  try {
    await ({ login: doLogin, register: submitRegistration, reset: submitPasswordReset })[authMode](email, password, code);
  } catch (e) { error = e; }
  finally { authBusy = false; renderAuthStep(); }
  if (error) fieldError(({ CODE_INVALID_OR_EXPIRED: 'auth-code', PASSWORD_POLICY: 'login-pass',
    UNAUTHORIZED: 'login-pass' })[error.code], authError(error));
  else if (!TOKEN) $('login-pass').focus();
}
async function renderEmailReminder() {
  const box = $('email-reminder');
  try {
    const me = await api('/me');
    EMAIL = me.email;
    localStorage.setItem(emailKey, EMAIL);
    $('userchip').textContent = EMAIL;
    box.hidden = me.email_verified === true;
    $('verify-status').textContent = '邮箱尚未验证。确认 ' + EMAIL + ' 后，忘记密码时就能用它找回账号。';
    $('verify-open').disabled = capabilities?.verify_existing === false;
    $('verify-open').textContent = $('verify-open').disabled ? '补验暂未开放' : '验证邮箱';
    $('verify-open').onclick = () => {
      verifyForm.hidden = false;
      $('verify-open').hidden = true;
      startResendTimer(true);
      $('verify-send').focus();
    };
    return me;
  } catch {
    box.hidden = false;
    $('verify-status').textContent = '暂时无法获取邮箱验证状态。';
    $('verify-open').disabled = false;
    $('verify-open').textContent = '重试';
    $('verify-open').onclick = renderEmailReminder;
  }
}
function dismissVerification() {
  if (verifyBusy) return;
  verifyForm.reset();
  verifyForm.hidden = $('email-reminder').hidden = true;
  clearTimeout(verifyTimer);
}
async function verifyExistingEmail(e) {
  e.preventDefault();
  if (verifyBusy || composingInputs.has(document.activeElement)) return;
  resetFeedback(true);
  const code = $('verify-code').value, current_password = $('verify-pass').value;
  if (!/^\d{6}$/.test(code)) return fieldError('verify-code', '请输入 6 位数字验证码。', true);
  if (!current_password) return fieldError('verify-pass', '请输入当前密码。', true);
  verifyBusy = true;
  $('verify-submit').disabled = true;
  try {
    await authPost('/me/email/verify', { current_password, code });
    verifyBusy = false;
    dismissVerification();
    toast('邮箱已验证');
  } catch (err) {
    fieldError(err.code === 'REAUTH_FAILED' ? 'verify-pass' : 'verify-code', authError(err), true);
  } finally { verifyBusy = false; $('verify-submit').disabled = false; startResendTimer(true); }
}
function bindAuth() {
  authForm.onsubmit = submitAuth;
  verifyForm.onsubmit = verifyExistingEmail;
  $('auth-register').onclick = () => setAuthMode('register');
  $('auth-forgot').onclick = () => setAuthMode('reset');
  $('auth-back').onclick = () => setAuthMode('login');
  $('auth-edit').onclick = () => setAuthMode(authMode);
  $('auth-have-code').onclick = () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authEmail()))
      return fieldError('login-email', '请填写收取验证码的邮箱。');
    setAuthMode(authMode, true);
  };
  $('auth-show').onclick = () => revealPassword($('login-pass').type === 'password');
  $('auth-send').onclick = () => { if (authConfirm) sendEmailCode(); };
  $('login-email').oninput = () => startResendTimer();
  $('login-pass').oninput = () => {
    if (authConfirm) $('auth-bytes').textContent = '剩余 ' + (72 - new TextEncoder().encode($('login-pass').value).length) + ' 字节';
  };
  $('verify-send').onclick = () => sendEmailCode(true);
  $('verify-later').onclick = dismissVerification;
  const blockIME = e => { e.preventDefault(); e.stopImmediatePropagation(); };
  for (const form of [authForm, verifyForm]) form.addEventListener('keydown', e => {
    if (composingKey(e)) {
      if (e.key === 'Enter') form.addEventListener('submit', blockIME, { capture: true, once: true });
      setTimeout(() => form.removeEventListener('submit', blockIME, true), 0);
      return;
    }
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (form === verifyForm) dismissVerification();
      else if (!authBusy && authMode !== 'login') setAuthMode(authConfirm ? authMode : 'login');
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearTimeout(authTimer); clearTimeout(verifyTimer); }
    else { startResendTimer(); startResendTimer(true); }
  });
  window.addEventListener('storage', e => {
    if (e.key === refreshKey && REFRESH && e.oldValue === REFRESH && e.newValue !== REFRESH) {
      requests.cancelAll();
      history.replaceState(null, '', location.href);
      TOKEN = REFRESH = EMAIL = '';
      location.reload();
    }
  });
  renderAuthStep();
  api('/auth/capabilities').then(c => {
    capabilities = c;
    if (!authBusy) renderAuthStep();
    if (!c.verify_existing) {
      $('verify-open').disabled = true;
      $('verify-open').textContent = '补验暂未开放';
    }
  }).catch(() => {});
}
async function afterLogin() {
  const profile = await renderEmailReminder();
  $('userchip').textContent = EMAIL;
  $('logout-btn').style.display = 'inline-flex';
  if (profile?.target_language === 'en') {
    go('english', { replace: true });
    await English.start();
    return;
  }
  hideErr('home-err');
  await Promise.allSettled([loadFavs(), loadReviewPool(), loadWordOrigins(), loadHome()]);
  try { trainRefreshHome(); } catch (e) {}
  if (CUR_SCREEN === 'home' && reloadView?.params &&
      ['learn', 'notebook', 'grammar', 'game', 'recite', 'recite-play', 'listen-play', 'picturebook', 'pb-reader'].includes(reloadView.tsScreen)) {
    go(reloadView.tsScreen, { replace: true, view: reloadView });
  }
}

// 片假名外来语原形：登录后拉一次全量缓存，生词本/影视本/背词/查词共用。
let WORD_ORIGIN = {};
async function loadWordOrigins() {
  try {
    const r = await api('/words/origins');
    const m = {};
    for (const o of (r.items || [])) {
      if (!o || !o.surface || !o.origin) continue;
      m[o.surface + '\x1f' + (o.reading || '')] = o;
      if (!m[o.surface + '\x1f']) m[o.surface + '\x1f'] = o;
    }
    WORD_ORIGIN = m;
  } catch (e) { /* 原形是增强信息，失败不影响主流程 */ }
}

function wordOriginOf(surface, reading) {
  if (!surface) return null;
  return WORD_ORIGIN[surface + '\x1f' + (reading || '')] || WORD_ORIGIN[surface + '\x1f'] || null;
}

function wordOriginLabel(o) {
  if (!o || !o.origin) return '';
  if (o.kind === 'wasei') return '和製英語 ' + o.origin;
  const lang = o.lang_label || '';
  if (o.kind === 'abbr') return (lang ? lang + '缩写 ' : '缩写 ') + o.origin;
  return (lang ? lang + ' ' : '') + o.origin;
}

function wordOriginHTML(surface, reading) {
  const o = wordOriginOf(surface, reading);
  if (!o) return '';
  return `<span class="word-origin" title="${escAttr(o.note || '外来语原形')}">${esc(wordOriginLabel(o))}</span>`;
}

// loadFavs 拉取收藏句/材料（学习屏星标与收藏视图的数据源）
async function loadFavs() {
  try {
    const fs = await api('/favorites/sentences');
    FAV_ITEMS = fs.items || [];
    FAVS = new Set(FAV_ITEMS.map(x => x.sentence_id));
  } catch {}
  try {
    const fm = await api('/favorites/materials');
    FAVM = new Set(fm.material_ids || []);
  } catch {}
}

// loadReviewPool 拉取复习池句子 ID（学习屏"加入复习"按钮状态用）
async function loadReviewPool() {
  try {
    const r = await api('/reviews/pool');
    RV_POOL = new Set([...(r.active || []), ...(r.mastered || [])]);
  } catch {}
}

// goHome 回首页并刷新今日课程状态（学习屏的返回入口）
async function goHome() {
  stopPlay();
  await Promise.allSettled([loadFavs(), loadReviewPool(), loadHome()]);
}

// switchView 学习屏内切换：当前材料 / 生词短语 / 生词 / 收藏列表
async function switchView(v) {
  if (VIEW === v) return;
  VIEW = v; CUR_MAT = 0;
  const request = requests.begin('learn-view');
  stopPlay();
  if (v === 'fav') await loadFavs();
  if (!request.current()) return;
  renderLessonView();
}

function renderLessonView() {
  const v = VIEW;
  screens.save('learn');
  $('md-blind').classList.toggle('on', CUR_MODE === 'blind');
  $('md-zh').classList.toggle('on', CUR_MODE === 'zh');
  $('md-fav').classList.toggle('on', v === 'fav');
  // 内容切换栏高亮（收藏视图时第二栏全灭）
  $('vw-words').classList.toggle('on', v === 'words');
  $('vw-phrases').classList.toggle('on', v === 'phrases');
  $('vw-full').classList.toggle('on', v === 'material');
  $('md-normal').classList.toggle('on', v === 'material' && CUR_MODE === 'normal');
  if (v === 'fav') renderFavView();
  else if (v === 'phrases') renderPhrasesView();
  else if (v === 'words') renderWordsView();
  else renderLearn();
}

// phrasesMaterial 取当前课程的生词短语材料（type='phrases'）
function phrasesMaterial() {
  return (LESSON.materials || []).find(m => m.type === 'phrases') || null;
}

// renderWordsView 生词视图：本课词列表 → 点词展开用法索引（短语 + 按场景的句子，可点播）
function renderWordsView() {
  $('mat-tabs').style.display = 'none';
  $('tts-btn').style.display = 'none';
  const box = $('sents'); box.innerHTML = '';
  const words = LESSON.words || [];
  if (!words.length) {
    $('learn-hint').textContent = '本课无生词';
    return;
  }
  words.forEach((w, idx) => {
    const div = document.createElement('div');
    div.className = 'sent wordrow'; div.dataset.idx = idx;
    div.innerHTML = `
      <span class="spk">${w.is_key ? '★' : ''}</span>
      <div class="wrap">
        <div class="txt">${rubyWordHTML(w.surface, w.reading)}</div>
        <div class="zh">${esc(w.meaning || '')} ${esc(w.pos || '')} ${wordOriginHTML(w.surface, w.reading)}</div>
      </div>
      <button class="play" title="展开用法">▾</button>`;
    div.onclick = () => toggleWordUsage(w, div);
    box.appendChild(div);
  });
  applyMode();
  $('learn-hint').textContent = `生词 · 共 ${words.length} 个 · 点词展开它的短语与句子（可点播）`;
}

// toggleWordUsage 词的用法索引：GET /words/{id}/usage → 短语 + 按场景句子
async function toggleWordUsage(w, div) {
  const existing = div.querySelector('.usage');
  if (existing) { clipStopAll(); existing.remove(); return; } // 再次点击收起
  clipStopAll();
  document.querySelectorAll('.usage').forEach(u => u.remove()); // 同时只展开一个
  const box = document.createElement('div');
  box.className = 'usage';
  box.innerHTML = '<p class="hint">加载用法…</p>';
  div.appendChild(box);
  try {
    const [u, nb] = await Promise.all([
      api('/words/' + w.id + '/usage'),
      api('/word-study/' + w.id + '/sentences').catch(() => ({ items: [] })),
    ]);
    const phrases = (u.items || []).filter(x => x.type === 'phrases');
    const sents = (u.items || []).filter(x => x.type !== 'phrases');
    const nbItems = nb.items || [];
    let html = '';
    if (phrases.length) {
      html += '<div class="usage-head">生词短语</div>';
      phrases.forEach(x => (html += usageRow(x)));
    }
    if (sents.length) {
      html += '<div class="usage-head">句子（按场景）</div>';
      sents.forEach(x => {
        html += `<div class="usage-scene">${esc(x.title || x.scene || '—')} · ${esc(x.lesson_date)}</div>`;
        html += usageRow(x);
      });
    }
    if (nbItems.length) {
      html += '<div class="usage-head">生词本例句</div>';
      nbItems.forEach(x => {
        const tag = (x.src || '').startsWith('llm') ? '补' : '本';
        html += `<div class="sent usage-sent nb-usage-sent">
          <span class="spk">${tag}</span>
          <div class="wrap"><div class="txt">${rubyHTML(x.ruby_tokens) || esc(x.text)}</div>
          <div class="zh">${esc(x.translation || '')}</div></div>
          <button class="play" title="点播">▶</button>
        </div>`;
      });
    }
    if (!html) html = '<p class="hint">该词暂无关联例句。</p>';
    box.innerHTML = html;
    // 点播只走右侧 ▶；行本身只拦冒泡（防收起词卡），词上点击走查词浮层
    box.querySelectorAll('.usage-sent[data-sid]').forEach((row, i) => {
      const sid = row.dataset.sid;
      const it = (u.items || []).find(x2 => x2.sentence_id === sid);
      const btn = row.querySelector('.play');
      btn.onclick = (e) => {
        e.stopPropagation();
        const s = {
          id: it.sentence_id, text: it.text, ruby_tokens: it.ruby_tokens,
          translation: it.translation,
          audios: it.audio_id ? [{ id: it.audio_id }] : [],
        };
        playOne(s, i, row);
      };
      row.onclick = (e) => e.stopPropagation();
    });
    box.querySelectorAll('.nb-usage-sent').forEach((row, i) => {
      const x = nbItems[i];
      const btn = row.querySelector('.play');
      btn.onclick = (e) => {
        e.stopPropagation();
        sayAudio(x.text, btn, false, x.ruby_tokens);
      };
      row.onclick = (e) => e.stopPropagation();
    });
  } catch (e) {
    box.innerHTML = '<p class="hint">加载失败：' + esc(e.message) + '</p>';
  }
  // 原声台词：异步加载，不阻塞用法面板
  const clips = document.createElement('div');
  clips.className = 'wclip-box';
  box.appendChild(clips);
  loadWordClips(w, clips);
}

// usageRow 用法条目行（点播）
function usageRow(x) {
  const has = !!x.audio_id;
  return `
    <div class="sent usage-sent" data-sid="${esc(x.sentence_id)}">
      <span class="spk">${x.type === 'phrases' ? '短' : '句'}</span>
      <div class="wrap"><div class="txt">${rubyHTML(x.ruby_tokens) || esc(x.text)}</div>
      <div class="zh">${esc(x.translation || '')}</div></div>
      <button class="play ${has ? 'has' : ''}">${has ? '▶' : '…'}</button>
    </div>`;
}

// ============ 生词原声例句（剧照 + 原声）============
// Nadeshiko 的「视频」实际是静帧+音频，这里按剧照呈现：点图播原声。
// 后端按词缓存最多 18 条；生词库/背词的竖排卡片一次铺全在手全部，
// 生词本横条先铺 6 条、滑到条尾自动铺下一批；「获取更多」/滑到底补抓
// 只在后端还可补抓时请求 ?more=1。
const CLIP_MEM = new Map();
const CLIP_META = new Map();
const NB_CLIP_MEM = new Map();
const NB_CLIP_META = new Map();
// 语法点影视原声：内容全局、只读，按 point id 缓存
const GRA_CLIP_MEM = new Map();

// 原声面板注册给键盘路由的控制器 {alive, step, toggle}；面板销毁或重绘时置空
let NB_CLIPS_CTL = null;
function nbClipsClear() { NB_CLIPS_CTL = null; }

// 原声面板开着时空格的归属：'clips' 原声模式（切原声条）/ 'play' 全播模式（暂停继续全播）。
// 不能用"全播是否暂停"推断：在全播模式里用空格暂停后，空格仍应继续管全播。
let NB_CLIPS_MODE = 'play';
function setNbMode(m) { NB_CLIPS_MODE = m; }

function clipStopAll() {
  document.querySelectorAll('.wclip-audio').forEach(x => { try { x.pause(); } catch {} });
  document.querySelectorAll('.wclip-mini.on, .wclip-poster.on').forEach(b => b.classList.remove('on'));
  document.querySelectorAll('.wclip-play').forEach(b => { b.textContent = '▶'; });
}

function clipPauseOthers(el) {
  if (PL && !PL.paused) nbPlayPause(); // 只暂停全播，保留播放条，用户可手动继续
  stopPlay();
  if (WS_AUDIO) { WS_AUDIO.pause(); WS_AUDIO = null; }
  document.querySelectorAll('.wclip-audio').forEach(x => {
    if (x !== el && !x.paused) x.pause();
  });
}

function clipTextHTML(c) {
  const t = (c.text_ja || '').replace(/\u3000/g, ' ');
  const chars = Array.from(t);
  const a = Math.max(0, Math.min(Number(c.match_start) || 0, chars.length));
  const b = Math.max(a, Math.min(Number(c.match_end) || 0, chars.length));
  return esc(chars.slice(0, a).join('')) +
    (b > a ? `<mark class="wclip-hit">${esc(chars.slice(a, b).join(''))}</mark>` : '') +
    esc(chars.slice(b).join(''));
}

// loadWordClips 拉取该词原声；生成中的词轮询几次，面板收起即停。
async function loadWordClips(w, box, opts = {}) {
  if (!box) return;
  if (!box._stopBubble) {
    box._stopBubble = true;
    box.addEventListener('click', e => e.stopPropagation());
  }
  const cached = CLIP_MEM.get(w.id);
  if (cached && cached.length) { wclipRender(box, cached, w, opts, { meta: CLIP_META.get(w.id) || {} }); return; }

  const title = opts.title || '原声台词';
  box.innerHTML = `<div class="wclip-head"><span class="usage-head">${title}</span></div><p class="hint">加载原声…</p>`;
  let tries = 0;
  const tick = async () => {
    if (!box.isConnected) return;
    try {
      const r = await api('/words/' + w.id + '/clips');
      if (!box.isConnected) return;
      const items = r.items || [];
      // 已缓存的片段即使搜索服务未配置也照常展示
      if (!r.enabled && !items.length) { box.innerHTML = ''; return; }
      if (items.length) {
        const meta = clipMeta(r);
        CLIP_MEM.set(w.id, items);
        CLIP_META.set(w.id, meta);
        wclipRender(box, items, w, opts, { meta });
        return;
      }
      if (r.pending && tries < 20) {
        tries++;
        box.innerHTML = `<div class="wclip-head"><span class="usage-head">${title}</span></div>
          <p class="hint">原声例句生成中…（第一次遇到这个词，约需十几秒）</p>`;
        setTimeout(tick, 3000);
        return;
      }
      box.innerHTML = '';
    } catch {
      box.innerHTML = '';
    }
  };
  tick();
}

function wclipRender(box, clips, w, opts, state) {
  clipStopAll();
  const title = opts.title || '原声台词';
  const total = clips.length;
  const meta = (state && state.meta) || {};
  // 竖排卡片一次铺全（列表随页面滚动），不再分批；「获取更多」专管后端补抓
  const shown = clips;

  let html = `<div class="wclip-head">
      <span class="usage-head">${title}</span>
      ${meta.can_expand ? '<button class="wclip-swap" data-act="more">＋ 获取更多</button>' : ''}
    </div>`;
  shown.forEach(c => {
    const src = [c.media_name || '原声',
      c.episode_title || (c.episode ? '第' + c.episode + '集' : '')].filter(Boolean).join(' · ');
    const zh = c.text_zh || c.text_en || '';
    const lang = c.zh_source === 'en' ? '<span class="wclip-lang">EN</span>' : '';
    html += `<div class="wclip-card">
      <div class="wclip-poster" role="button" tabindex="0" aria-label="播放原声">
        ${c.image_url ? `<img src="${esc(c.image_url)}" alt="" loading="lazy">` : ''}
        <span class="wclip-play">▶</span>
      </div>
      <div class="wclip-body">
        <div class="wclip-line">
          <div class="wclip-text">${clipTextHTML(c)}</div>
          <button class="ai-ask wclip-ask" title="就这句问 AI">问AI</button>
        </div>
        ${zh ? `<div class="wclip-zh">${lang}${esc(zh)}</div>` : ''}
        <div class="wclip-meta">
          <span class="wclip-src">${esc(src)}</span>
          <button class="wclip-mini" data-act="audio" title="只听音频">${SVG_HEADPHONES}</button>
        </div>
      </div>
      ${c.audio_url ? `<audio class="wclip-audio" src="${esc(c.audio_url)}" preload="none"></audio>` : ''}
    </div>`;
  });
  box.innerHTML = html;

  box.querySelectorAll('.wclip-card').forEach((card, i) => {
    const c = shown[i];
    const ask = card.querySelector('.wclip-ask');
    if (ask) ask.onclick = (e) => {
      e.stopPropagation();
      if (opts.ask) { opts.ask(c); return; }
      openAiAsk({ text: c.text_ja, translation: c.text_zh || c.text_en || '' }, w);
    };
    const a = card.querySelector('.wclip-audio');
    const btn = card.querySelector('.wclip-mini');
    const poster = card.querySelector('.wclip-poster');
    const icon = poster && poster.querySelector('.wclip-play');
    if (!a) return;
    const toggle = () => {
      if (a.paused) {
        clipPauseOthers(a);
        a.play().catch(() => toast('音频播放失败'));
      } else a.pause();
    };
    if (btn) btn.onclick = (e) => { e.stopPropagation(); toggle(); };
    if (poster) {
      poster.onclick = (e) => { e.stopPropagation(); toggle(); };
      poster.onkeydown = (e) => {
        if (skipShortcut(e)) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggle(); }
      };
    }
    const setOn = (on) => {
      if (btn) btn.classList.toggle('on', on);
      if (poster) {
        poster.classList.toggle('on', on);
        poster.setAttribute('aria-label', on ? '暂停原声' : '播放原声');
      }
      if (icon) icon.textContent = on ? '⏸' : '▶';
    };
    a.addEventListener('play', () => setOn(true));
    a.addEventListener('pause', () => setOn(false));
    a.addEventListener('ended', () => setOn(false));
  });
  const moreBtn = box.querySelector('.wclip-swap');
  if (moreBtn) {
    moreBtn.onclick = (e) => {
      e.stopPropagation();
      wclipExpand(box, clips, w, opts, meta);
    };
  }
}

function clipMeta(r) {
  return { expanded: !!r.expanded, can_expand: !!r.can_expand, max: r.max || 18 };
}

// wclipExpand 生词库/背词面板的后端补抓：?more=1 追加新片段，补完一次铺全。
async function wclipExpand(box, clips, w, opts, meta) {
  const btn = box.querySelector('.wclip-swap');
  if (btn) { btn.disabled = true; btn.textContent = '正在获取更多…'; }
  const renderWith = (r) => {
    const items = r.items || [];
    const m = clipMeta(r);
    CLIP_MEM.set(w.id, items);
    CLIP_META.set(w.id, m);
    wclipRender(box, items, w, opts, { meta: m });
    return items.length;
  };
  try {
    const p = await api('/words/' + w.id + '/clips?more=1', { method: 'POST' });
    if (!box.isConnected) return;
    if (!p.pending) {
      const r = await api('/words/' + w.id + '/clips');
      if (!box.isConnected) return;
      const count = renderWith(r);
      toast(count > clips.length ? `新增 ${count - clips.length} 条原声` : '没有更多原声片段了');
      return;
    }
    let tries = 0;
    const poll = async () => {
      if (!box.isConnected) return;
      try {
        const r = await api('/words/' + w.id + '/clips');
        if (!box.isConnected) return;
        if (r.pending) {
          if (tries < 48) {
            tries++;
            setTimeout(poll, 2500);
            return;
          }
          // 超时不写缓存：保留原数据和「获取更多」，后台完成后再点一次即可拿到
          wclipRender(box, clips, w, opts, { meta });
          toast('仍在生成，稍后再试');
          return;
        }
        const count = renderWith(r);
        if (count > clips.length) toast(`新增 ${count - clips.length} 条原声`);
        else toast('没有更多原声片段了');
      } catch (err) {
        if (box.isConnected) {
          toast('获取更多失败：' + err.message);
          wclipRender(box, clips, w, opts, { meta });
        }
      }
    };
    setTimeout(poll, 1500);
  } catch (e) {
    toast('获取更多失败：' + e.message);
    if (box.isConnected) wclipRender(box, clips, w, opts, { meta });
  }
}

// loadGraClips 拉取语法点的影视原声（离线预生成，只读；面板内本地分批展示）。
async function loadGraClips(p, box) {
  if (!box) return;
  if (!box._stopBubble) {
    box._stopBubble = true;
    box.addEventListener('click', e => e.stopPropagation());
  }
  const cached = GRA_CLIP_MEM.get(p.id);
  if (cached && cached.length) { graClipRender(box, cached, p); return; }
  box.innerHTML = '<p class="hint">加载原声…</p>';
  try {
    const r = await api('/grammar/points/' + p.id + '/clips');
    if (!box.isConnected) return;
    const items = r.items || [];
    if (!items.length) { box.innerHTML = '<p class="hint">这个语法点还没有合适的原声片段</p>'; return; }
    GRA_CLIP_MEM.set(p.id, items);
    graClipRender(box, items, p);
  } catch (e) {
    if (box.isConnected) box.innerHTML = `<p class="hint">加载失败：${esc(e.message)}</p>`;
  }
}

// graClipRender 语法点横滑剧照条：先铺 3 条，点「获取更多」或滑到尾部再铺下一批。
// 片段是离线预生成好的，纯本地分批展示，无后端补抓。
function graClipRender(box, clips, p) {
  clipStopAll();
  const total = clips.length;
  let n = Math.min(3, total);
  let sel = 0;
  box.innerHTML = `<div class="nb-clips-head"><span class="usage-head">影视原声</span>
    <span class="nb-clips-count"></span></div>
    <div class="wclip-strip"></div><div class="wclip-detail"></div>
    <audio class="wclip-audio" preload="none"></audio>`;

  const countEl = box.querySelector('.nb-clips-count');
  const strip = box.querySelector('.wclip-strip');
  const detail = box.querySelector('.wclip-detail');
  const audio = box.querySelector('audio');
  const thumbs = [];
  const countText = () => n < total ? `${n} / ${total} 条` : `共 ${total} 条 · 点剧照听原声`;
  const moreBtnHTML = () => n < total
    ? '<button class="wclip-swap gra-clips-more" data-act="more">＋ 获取更多</button>' : '';
  const fillDetail = (i) => {
    const c = clips[i];
    const src = [c.media_name || '原声',
      c.episode_title || (c.episode ? '第' + c.episode + '集' : '')].filter(Boolean).join(' · ');
    const zh = c.text_zh || c.text_en || '';
    const lang = c.zh_source === 'en' ? '<span class="wclip-lang">EN</span>' : '';
    detail.innerHTML = `<div class="wclip-line">
      <div class="wclip-text">${clipTextHTML(c)}</div>
      <button class="ai-ask wclip-ask" title="就这句问 AI">问AI</button>
    </div>
      ${zh ? `<div class="wclip-zh">${lang}${esc(zh)}</div>` : ''}
      <div class="wclip-foot"><span class="wclip-src">${esc(src)}</span>${moreBtnHTML()}</div>`;
    detail.querySelector('.wclip-ask').onclick = (e) => {
      e.stopPropagation();
      openAiAskGrammarClip(p, c);
    };
  };
  const setOn = (on) => {
    thumbs.forEach((t, i) => {
      const icon = t.querySelector('.wclip-play');
      const active = on && i === sel;
      t.classList.toggle('on', active);
      if (icon) icon.textContent = active ? '⏸' : '▶';
    });
  };
  const playAt = (i) => {
    const c = clips[i];
    if (!c.audio_url) { toast('这条没有音频'); return; }
    if (sel === i && audio.src) {
      if (!audio.paused) { audio.pause(); return; }
      if (!audio.ended) { audio.play().catch(() => toast('音频播放失败')); return; }
    }
    sel = i;
    thumbs.forEach((t, j) => t.classList.toggle('sel', j === i));
    fillDetail(i);
    clipPauseOthers(audio);
    audio.src = c.audio_url;
    audio.play().catch(() => toast('音频播放失败'));
  };
  const makeThumb = (c, i) => {
    const t = document.createElement('button');
    t.className = 'wclip-thumb' + (i === 0 ? ' sel' : '');
    t.title = `播放第 ${i + 1} 条原声`;
    t.innerHTML = `${c.image_url ? `<img src="${esc(c.image_url)}" alt="" decoding="async" loading="lazy">` : '<span class="wclip-thumb-ph"></span>'}
      <span class="wclip-play">▶</span>`;
    t.onclick = (e) => { e.stopPropagation(); playAt(i); };
    return t;
  };
  // expandLocal 只追加剧照与计数，不重绘面板，不打断滚动与正在播的音频
  const expandLocal = () => {
    if (n >= total) return false;
    const from = n;
    n = Math.min(n + 3, total);
    for (let i = from; i < n; i++) {
      const t = makeThumb(clips[i], i);
      thumbs.push(t);
      strip.appendChild(t);
    }
    countEl.textContent = countText();
    if (n >= total) {
      const btn = detail.querySelector('.gra-clips-more');
      if (btn) btn.remove();
    }
    return true;
  };
  // 宽屏铺得下就继续铺，避免横条不可滚导致「滑到尾」永不触发
  const fillIfFits = () => {
    while (n < total && strip.scrollWidth <= strip.clientWidth + 4) expandLocal();
  };
  const autoExpand = () => {
    if (strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 48) {
      if (expandLocal()) fillIfFits();
    }
  };

  clips.slice(0, n).forEach((c, i) => { const t = makeThumb(c, i); thumbs.push(t); strip.appendChild(t); });
  countEl.textContent = countText();
  fillDetail(0);
  fillIfFits();
  strip.addEventListener('scroll', autoExpand, { passive: true });
  detail.addEventListener('click', (e) => {
    if (!e.target.closest('.gra-clips-more')) return;
    e.stopPropagation();
    expandLocal();
    fillIfFits();
  });
  audio.addEventListener('play', () => setOn(true));
  audio.addEventListener('pause', () => setOn(false));
  audio.addEventListener('ended', () => setOn(false));
}

// renderPhrasesView 生词短语视图：每词一短语，点句即听（配音管线不变）
function renderPhrasesView() {
  $('mat-tabs').style.display = 'none';
  const pm = phrasesMaterial();
  const box = $('sents'); box.innerHTML = '';
  if (!pm) {
    $('tts-btn').style.display = 'none';
    box.innerHTML = `
      <div class="card" style="text-align:center">
        <h2>生词短语</h2>
        <p class="hint">为本课每个生词生成一个自然搭配短语（4—14 字符、省略主语的最小表达单位）——
        背搭配比背单词更接近「说」的最小单位（FR-2.15 搭配卡）。<br>
        生成后：点短语即听、可收藏、可连播。</p>
        <button class="btn accent" data-act="gen-phrases">为 ${LESSON.words.length} 个生词生成短语</button>
      </div>`;
    $('learn-hint').textContent = '尚未生成生词短语';
    return;
  }
  pm.sentences.forEach((s, idx) => {
    const has = (s.audios || []).length > 0;
    const fav = FAVS.has(s.id);
    const inRv = RV_POOL.has(s.id);
    const div = document.createElement('div');
    div.className = 'sent'; div.dataset.idx = idx;
    div.innerHTML = `
      <span class="spk">${esc(s.speaker || '')}</span>
      <div class="wrap"><div class="txt">${rubyHTML(s.ruby_tokens) || esc(s.text)}</div>
      <div class="zh">${esc(s.translation || '')}</div></div>
      <button class="rv-btn ${inRv ? 'on' : ''}" title="${inRv ? '已在复习池' : '加入复习'}">复</button>
      <button class="fav ${fav ? 'on' : ''}" title="${fav ? '取消收藏' : '收藏句子'}">${fav ? '★' : '☆'}</button>
      <button class="play ${has ? 'has' : ''}" title="${has ? '播放' : '未配音'}">${has ? '▶' : '…'}</button>`;
    div.querySelector('.rv-btn').onclick = (e) => { e.stopPropagation(); toggleReviewSentence(s, div); };
    div.querySelector('.fav').onclick = (e) => { e.stopPropagation(); toggleFavSentence(s, div); };
    div.onclick = () => playSentence(s, idx, div);
    box.appendChild(div);
  });
  applyMode();
  const withAudio = pm.sentences.filter(s => (s.audios || []).length).length;
  $('learn-hint').textContent = `生词短语 · 共 ${pm.sentences.length} 句 / 已配音 ${withAudio} 句 · 点短语即听 · 「▶ 整段连播」连播全部`;
  $('tts-btn').style.display = 'none';
}

// genPhrases 学习屏入口：为本课生词补生成短语包
async function genPhrases() {
  await genPhrasesCore(LESSON.lesson.id, LESSON.words || []);
}

// genPhrasesCore 短语包生成核心（LLM → 校验 → mode=phrases 上传），返回成败。
// 统一从服务端拉课程词表（含 word_id，供 word_occurrence 重映射与校验）；
// 幂等前置：短语包已存在则直接使用（省一次 LLM 调用）；
// isRetry=true 表示已在自动重试（最多一次，避免无限消耗 token）。
async function genPhrasesCore(lessonID, words, isRetry) {
  const t0 = Date.now();
  go('gen');
  const run = requests.begin('generation');
  $('gen-retry').onclick = () => genPhrasesCore(lessonID, words);
  $('gen-retry').style.display = 'none'; $('gen-back').style.display = 'none';
  $('gen-log').style.display = 'none'; $('gen-log').textContent = '';
  $('gen-title').textContent = '生词短语生成中';
  $('gen-note').innerHTML = '为每个生词写一个自然短语，通常 1—2 分钟。';
  try {
    const full = await api('/lessons/' + lessonID, { signal: run.signal });
    if (!run.current()) return false;
    const open = async cached => {
      LESSON = cached || await api('/lessons/' + lessonID, run);
      CUR_MAT = 0;
      VIEW = 'phrases';
      go('learn'); renderLessonView();
    };
    const svWords = full.words || [];
    if (!svWords.length) { genLog('本课无生词'); return await open(full); }
    if ((full.materials || []).some(m => m.type === 'phrases')) {
      genLog('短语包已存在，直接使用');
      return await open(full);
    }

    if (full.lesson.archived) throw new Error('课程不存在或不属于当前用户');
    const prompt = buildPhrasesPrompt(svWords);
    genLog('调用大模型生成短语…');
    const started = { task_id: await startGen(lessonID, prompt, 'phrases') };
    if (!run.current()) return false;
    let llmText = '';
    while (true) {
      await new Promise(res2 => setTimeout(res2, 1000));
      const st = await pollGen(started.task_id, run.signal);
      llmText = st.text || '';
      const sec = Math.floor(st.elapsed_ms / 1000);
      $('gen-step').textContent = `已等待 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒 · 已输出 ${st.chars || 0} 字符`;
      if (st.err) throw new Error('生成失败：' + st.err);
      if (st.done) break;
    }
    genLog(`生成完毕（${Math.floor((Date.now() - t0) / 1000)} 秒）`);
    const out = JSON.parse(largestJSON(llmText));

    // surface → word_id 重映射（与完整包同规则）
    const bySurface = normalizeGenerated(out, svWords);

    // 短语包自修复：LLM 偶发漏写部分词的 word_occurrence——短语包每句的
    // speaker 就是词面，可直接从句子重建缺失的复现记录（无需重试 LLM）
    const pm = (out.materials || [])[0];
    if (pm && pm.sentences) {
      const bySpeaker = new Map();
      pm.sentences.forEach(s => { if (s.speaker) bySpeaker.set(s.speaker, bySpeaker.has(s.speaker) ? null : s.id); });
      let rebuilt = 0;
      for (const w of svWords) {
        const o = out.word_occurrence[w.id];
        const empty = !o || (Array.isArray(o) && o.length === 0);
        if (empty && bySurface.get(w.surface) && bySpeaker.get(w.surface)) {
          out.word_occurrence[w.id] = [bySpeaker.get(w.surface)];
          rebuilt++;
        }
      }
      if (rebuilt > 0) genLog('自动重建了 ' + rebuilt + ' 个词的复现记录（模型漏写，已从短语修复）');
    }

    const problems = validateLocally(out, svWords, false);
    if (problems.length) {
      if (!isRetry) {
        genLog('首次输出未达标（' + problems.length + ' 项问题），自动重试一次…');
        return genPhrasesCore(lessonID, words, true);
      }
      throw new Error('短语校验未通过（已自动重试一次）：' + problems.join('；'));
    }

    try {
      await api(`/lessons/${lessonID}/materials`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'phrases', ...sanitizeOutput(out) }),
      });
    } catch (e2) {
      if (!materialExists(e2, 'phrases')) throw e2; // 409 已存在 = 幂等成功
      genLog('短语包此前已生成，直接使用');
    }
    if (!run.current()) return false;
    clearActiveTask(started.task_id);
    return await open();
  } catch (e) {
    if (!run.current()) return;
    showErr('gen-err', e.message);
    $('gen-retry').style.display = 'block';
    $('gen-retry').textContent = '↻ 重新生成';
    $('gen-back').style.display = 'block';
    $('gen-back').textContent = '返回'; // 来源可能是学习屏或创建屏，按实际历史回退
    $('gen-back').onclick = goBack;
    $('gen-title').textContent = '短语生成失败';
    return false;
  }
}

// genFull 为短语模式课补生成句子模式材料（对话/短文）——学习屏「跟读」空态入口
async function genFull() {
  const words = LESSON.words || [];
  if (!words.length) return;
  if (LESSON.lesson.archived) { toast('课程不存在或不属于当前用户'); return; }
  const level = (LESSON.lesson && LESSON.lesson.level) || 'N4';
  const t0 = Date.now();
  go('gen');
  const run = requests.begin('generation');
  $('gen-retry').style.display = 'none'; $('gen-back').style.display = 'none';
  $('gen-log').style.display = 'none'; $('gen-log').textContent = '';
  $('gen-retry').onclick = genFull;
  $('gen-title').textContent = '句子模式材料生成中';
  $('gen-note').innerHTML = '生成对话与短文（约 3—5 分钟），完成后这节课两种模式齐备。';
  try {
    const prompt = buildPrompt(words, level);
    genLog('调用大模型生成对话/短文…');
    const lessonID = LESSON.lesson.id;
    const started = { task_id: await startGen(lessonID, prompt) };
    if (!run.current()) return false;
    let llmText = '';
    while (true) {
      await new Promise(res2 => setTimeout(res2, 1000));
      const st = await pollGen(started.task_id, run.signal);
      llmText = st.text || '';
      const sec = Math.floor(st.elapsed_ms / 1000);
      $('gen-step').textContent = `已等待 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒 · 已输出 ${st.chars || 0} 字符`;
      if (st.err) throw new Error('生成失败：' + st.err);
      if (st.done) break;
    }
    genLog(`生成完毕（${Math.floor((Date.now() - t0) / 1000)} 秒）`);
    const out = JSON.parse(largestJSON(llmText));
    normalizeGenerated(out, words);
    const problems = validateLocally(out, words, true);
    if (problems.length) throw new Error('材料校验未通过：' + problems.join('；'));
    try {
      await api(`/lessons/${lessonID}/materials`, {
        method: 'POST',
        body: JSON.stringify(sanitizeOutput(out)),
      });
    } catch (e2) {
      if (!materialExists(e2, 'full')) throw e2; // 409 已存在 = 幂等成功
      genLog('对话/短文此前已生成，直接使用');
    }
    if (!run.current()) return false;
    clearActiveTask(started.task_id);
    genLog('落库成功');
    LESSON = await api('/lessons/' + lessonID, { signal: run.signal });
    VIEW = 'material'; CUR_MAT = 0;
    go('learn'); renderLessonView();
  } catch (e) {
    if (!run.current()) return;
    showErr('gen-err', e.message);
    $('gen-retry').style.display = 'block';
    $('gen-retry').textContent = '↻ 重新生成';
    $('gen-back').style.display = 'block';
    $('gen-back').textContent = '返回学习';
    $('gen-back').onclick = goBack;
    $('gen-title').textContent = '生成失败';
  }
}

// buildPhrasesPrompt 生词短语包的生成提示（FR-2.15 搭配卡形态）
function buildPhrasesPrompt(words) {
  const lines = words.map((w, i) => `p${i + 1}｜${w.surface}｜${w.reading || '—'}｜${w.meaning}`);
  return `你是日语教学专家。请为下面的每个词生成**恰好一个搭配短语**（フレーズ），不是完整句子。

短语 = 该词最典型的最小使用单位：省略主语、省略时间/场景铺垫，只保留自然的词语搭配，4—14 个日文字符。
  好的例子：切符を買う ／ 切符を二枚ください ／ 電子切符にする ／ 部屋を掃除する
  坏的例子：京都行きの切符を昨日買いました。（完整叙述句：加了时间背景，太长，不要这样写）

要求：
- 每个短语必须包含该词本身；名词短语或です・ます体短语皆可
- 严格控制长度：超过 14 个字符说明写成句子了，请缩短重写
- 句子 id 用 p1、p2…（与词汇表顺序对应），sort_order 从 1 开始
- 每句包含 text（日语短语）、kana（整句假名读音）、translation（中文翻译）、speaker（填该词的 surface）
- word_occurrence：key 是词的 surface，value 是该词所在短语的 id 数组（如 ["p1"]）

词汇表（id｜surface｜读音｜中文）：
${lines.join('\n')}

严格按如下 JSON 结构输出（不要 markdown 围栏、不要解释）：
{"materials":[{"id":"ph1","type":"phrases","scene":"生词短语","title":"生词短语","role_a":null,"role_b":null,"sort_order":99,"sentences":[{"id":"p1","sort_order":1,"speaker":"精算","text":"...","kana":"...","translation":"...","para_no":0}]}],"qa_items":[],"substitution_items":[],"word_occurrence":{"精算":["p1"]}}`;
}
// ============ 生成任务状态（跨页面可见：离开生成屏后首页可查、可恢复） ============
function saveActiveTask(taskID, lessonID, mode) {
  HOME_DIRTY = true;
  localStorage.setItem('ts_task', JSON.stringify({
    task_id: taskID, lesson_id: lessonID, mode, started: Date.now(),
  }));
}
function getActiveTask() {
  try { return JSON.parse(localStorage.getItem('ts_task')); } catch { return null; }
}
function clearActiveTask(taskID) {
  HOME_DIRTY = true;
  if (getActiveTask()?.task_id === taskID) localStorage.removeItem('ts_task');
}

// checkActiveTask 首页状态卡：进行中显示进度（点击回生成屏），完成显示结果入口
async function checkActiveTask() {
  const request = requests.begin('task-card');
  const t = getActiveTask();
  const card = $('gen-status-card');
  if (!t) { card.style.display = 'none'; return; }
  let st;
  try {
    st = await pollGen(t.task_id);
    if (!request.current() || t.task_id !== getActiveTask()?.task_id) return;
  } catch (e) {
    if (!request.current()) return;
    if ([403, 404, 410].includes(e.status)) clearActiveTask(t.task_id);
    card.style.display = 'none'; return; // 任务不可查（服务重启等）——静默隐藏
  }
  card.style.display = 'block';
  const label = t.mode === 'phrases' ? '生词短语' : '对话/短文';
  const btn = $('gen-status-btn');
  if (st.done && !st.err) {
    $('gen-status-text').innerHTML = `「${label}」✅ 生成完成（${st.chars} 字符）`;
    btn.textContent = '查看结果';
    btn.onclick = () => resumeActiveGen();
  } else if (st.err) {
    $('gen-status-text').textContent = `「${label}」生成失败：${st.err}`;
    btn.textContent = '返回重试';
    btn.onclick = () => { clearActiveTask(t.task_id); go('create'); };
  } else {
    const sec = Math.floor(st.elapsed_ms / 1000);
    $('gen-status-text').innerHTML =
      `「${label}」生成中 · 已等待 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒 · 已输出 ${st.chars} 字符`;
    btn.textContent = '查看进度';
    btn.onclick = () => resumeActiveGen();
  }
}

// resumeActiveGen 从首页回到生成屏，恢复轮询直到完成并跳转对应视图
async function resumeActiveGen() {
  const t = getActiveTask();
  if (!t) return;
  if (CUR_SCREEN !== 'gen') go('gen');
  const run = requests.begin('generation');
  $('gen-retry').style.display = 'none'; $('gen-back').style.display = 'none';
  $('gen-title').textContent = '材料生成中（已恢复进度）';
  $('gen-preview').style.display = 'block';
  try {
    let llmText = '';
    while (true) {
      await new Promise(r => setTimeout(r, 1000));
      const st = await pollGen(t.task_id, run.signal);
      llmText = st.text || '';
      const sec = Math.floor(st.elapsed_ms / 1000);
      if (st.chars > 0) $('gen-preview').textContent = '…' + llmText.slice(-150).replace(/\s+/g, ' ');
      $('gen-step').textContent = `已等待 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒 · 已输出 ${st.chars} 字符`;
      if (st.err) throw new Error(st.err);
      if (st.done) break;
    }
    $('gen-preview').textContent = '';
    const out = JSON.parse(largestJSON(llmText));
    const full = await api('/lessons/' + t.lesson_id, { signal: run.signal });
    normalizeGenerated(out, full.words);
    const problems = validateLocally(out, full.words, t.mode !== 'phrases');
    if (problems.length) throw new Error('材料校验未通过：' + problems.join('；'));
    try {
      await api(`/lessons/${t.lesson_id}/materials`, {
        method: 'POST',
        body: JSON.stringify(t.mode === 'phrases' ? { mode: 'phrases', ...sanitizeOutput(out) } : sanitizeOutput(out)),
      });
    } catch (e2) { if (!materialExists(e2, t.mode)) throw e2; }
    if (!run.current()) return false;
    clearActiveTask(t.task_id);
    LESSON = await api('/lessons/' + t.lesson_id, { signal: run.signal });
    VIEW = t.mode === 'phrases' ? 'phrases' : 'material';
    CUR_MAT = 0;
    go('learn'); renderLessonView();
  } catch (e) {
    if (!run.current()) return;
    showErr('gen-err', e.message);
    $('gen-title').textContent = '生成失败';
    $('gen-back').style.display = 'block';
    $('gen-back').textContent = '返回首页';
    $('gen-back').onclick = goBack;
  }
}

function renderHomeContinue() {
  const box = $('home-continue');
  if (!box) return;
  let last = null;
  try { last = JSON.parse(localStorage.getItem('ts_last_rec') || 'null'); } catch {}
  if (!last || !last.id) { box.hidden = true; return; }
  box.hidden = false;
  $('home-continue-title').textContent = last.title || '上次课文本';
  $('home-continue-sub').textContent = `继续第 ${last.lineNo || 1} 句`;
  $('home-continue-btn').onclick = () => openRec(last.id, { lineNo: last.lineNo || 1 });
}

// loadHome 回到首页枢纽：今日状态 + 历史课程入口（学习屏的返回落点）
let HOME_DIRTY = false;
async function loadHome() {
  if (!TOKEN) { go('login'); return; } // 未登录防御：绝不停留在需鉴权的屏
  const today = localDay();
  const heroDate = (d) => d.slice(5).replace('-', '.');
  const opening = requests.begin('open');
  let lessons = [], next;
  try {
    const list = await lessonPage({ signal: opening.signal });
    next = list.next_cursor;
    lessons = list.lessons || [];
  } catch (e) {
    if (!opening.current()) return;
    showErr('home-err', e.message); go('home'); return;
  }
  if (CUR_SCREEN !== 'home') go('home');
  hideErr('home-err');
  checkActiveTask(); // 首页显示进行中/已完成的生成任务（可点入）
  window.VocabAnim?.loadHomeCard?.();
  loadReviewCount(); // 首页显示到期复习数量（不阻塞主流程）
  loadWordStudyStatus(); // 首页背词卡片状态（不阻塞主流程）
  loadLibCount();    // 首页显示生词库数量（不阻塞主流程）
  loadNbCount();     // 首页显示生词本概览（不阻塞主流程）
  loadNbresCount();  // 首页显示生词本资源数量（不阻塞主流程）
  loadRecCount();    // 首页显示课文本数量（不阻塞主流程）
  loadGraCount();    // 首页显示语法本概览（不阻塞主流程）
  updateCacheStats(); // 首页本地音频缓存占用（不阻塞主流程）

  const chip = $('lesson-chip'), btn = $('home-main-btn');
  const todayIt = lessons.find(x => x.date === today);
  const openLesson = id => () => openLessonView(id);

  if (todayIt && todayIt.status === 'ready') {
    chip.textContent = '可学习'; chip.classList.add('ready');
    $('lesson-date').textContent = heroDate(todayIt.date);
    $('lesson-date').title = todayIt.date;
    $('lesson-desc').textContent = `今日课程已就绪（${todayIt.word_count} 词）`;
    btn.textContent = '▶ 继续学习';
    btn.onclick = openLesson(todayIt.lesson_id);
    // 今日已生成时保留「新建词单」入口（重做今日：确认后原子换词）
    $('home-new-btn').style.display = 'block';
  } else if (todayIt) {
    chip.textContent = '准备中'; chip.classList.remove('ready');
    $('lesson-date').textContent = heroDate(todayIt.date);
    $('lesson-date').title = todayIt.date;
    $('lesson-desc').textContent = '今日课程草稿就绪，可继续提交词单生成。';
    btn.textContent = '继续提交词单';
    btn.onclick = () => go('create');
    $('home-new-btn').style.display = 'none';
  } else {
    chip.textContent = '未创建'; chip.classList.remove('ready');
    $('lesson-date').textContent = heroDate(today);
    $('lesson-date').title = today;
    $('lesson-desc').textContent = '还没有今天的课程。1 个词也可以生成一课。';
    btn.textContent = '创建今日课程';
    btn.onclick = () => go('create');
    $('home-new-btn').style.display = 'none';
  }

  // 历史课程（ready 可进学习屏：重听/收藏）；默认只露最近 3 条，避免挤走教材入口
  const readyOnes = lessons.filter(x => x.status === 'ready').sort((a, b) => b.date.localeCompare(a.date));
  const hl = $('history-list');
  let expanded = false;
  const drawHistory = (showAll) => {
    expanded = showAll;
    hl.innerHTML = '';
    if (!readyOnes.length) {
      hl.innerHTML = '<p class="hint">暂无已完成的历史课程。</p>';
      return;
    }
    const rows = expanded ? readyOnes : readyOnes.slice(0, 3);
    rows.forEach(x => {
      const b = document.createElement('button');
      b.className = 'btn ghost';
      b.style.marginTop = '6px';
      b.textContent = `${x.date} · ${x.word_count} 词 · 打开学习`;
      b.onclick = openLesson(x.lesson_id);
      hl.appendChild(b);
    });
    if (readyOnes.length > 3) {
      const more = document.createElement('button');
      more.className = 'btn ghost';
      more.style.marginTop = '6px';
      more.textContent = expanded ? '收起历史课程' : `全部历史课程（${readyOnes.length}）`;
      more.onclick = () => drawHistory(!expanded);
      hl.appendChild(more);
    }
  };
  drawHistory(false);
  renderHomeContinue();
  HOME_DIRTY = false;

  // 先展示首屏。后台补齐其余页，保留用户已展开的状态以及准确的历史总数。
  const historyRead = requests.begin('history');
  const seen = new Set();
  while (next && !seen.has(next)) {
    HOME_DIRTY = true;
    seen.add(next);
    try {
      const page = await lessonPage({ cursor: next, signal: historyRead.signal });
      readyOnes.push(...(page.lessons || []).filter(x => x.status === 'ready'));
      next = page.next_cursor;
      HOME_DIRTY = !!next;
      drawHistory(expanded);
    } catch (e) {
      if (historyRead.current()) showErr('home-err', e.message);
      break;
    }
  }
}

// ============ 词单 ============
// IME 安全处理（中日输入法关键）：composition（组词）期间不触发解析——
// 组合中的假名/候选文字不是最终输入，边组词边解析会与 IME 内部状态互相干扰导致卡顿；
// compositionend（用户按回车/空格确认候选）后才解析。另有 150ms 节流。
let composing = false, countTimer = null;
function countWords() {
  const n = parseWords($('words-input').value).length;
  let tip = '';
  if (n === 0) tip = '（还没输入）';
  else if (n === 1) tip = '（一个词也可以生成）';
  else if (n < 5) tip = '（词少也可以生成）';
  else if (n > 40) tip = '（词较多，生成与学习时间会变长）';
  $('words-count').textContent = n + ' 词' + tip;
}
function scheduleCount() {
  if (composing) return;
  if (countTimer) clearTimeout(countTimer);
  countTimer = setTimeout(countWords, 150);
}
{
  const wi = $('words-input');
  wi.addEventListener('compositionstart', () => (composing = true));
  wi.addEventListener('compositionend', () => { composing = false; scheduleCount(); });
  wi.addEventListener('input', scheduleCount);
}

function parseWords(text) {
  const out = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (!s) continue;
    const isKey = s.includes('★');
    const parts = s.replace('★', '').split(/[｜|\t]/).map(x => x.trim());
    if (!parts[0]) continue;
    out.push({
      surface: parts[0], reading: parts[1] || '', pos: parts[2] || '',
      meaning: parts[3] || '', is_key: isKey,
    });
  }
  return out;
}
function fillSample() {
  $('words-input').value =
`精算｜せいさん｜名詞｜一起结账 ★
預ける｜あずける｜動詞｜寄存；存放 ★
満員｜まんいん｜名詞｜满座
駅｜えき｜名詞｜车站
切符｜きっぷ｜名詞｜票
掃除｜そうじ｜名詞｜清扫
洗濯｜せんたく｜名詞｜洗衣服
予約｜よやく｜名詞｜预约
用意｜ようい｜名詞｜准备
届く｜とどく｜動詞｜送达
選ぶ｜えらぶ｜動詞｜选择
疲れる｜つかれる｜動詞｜疲惫
寄る｜よる｜動詞｜顺路去
揃う｜そろう｜動詞｜齐全
貯金｜ちょきん｜名詞｜存钱
趣味｜しゅみ｜名詞｜爱好
頑張る｜がんばる｜動詞｜坚持、加油
家賃｜やちん｜名詞｜房租
説明｜せつめい｜名詞｜说明
替わる｜かわる｜動詞｜更换`;
  countWords();
}

// ============ 生成模式选择 ============
let GEN_MODE = 'full'; // full=句子模式（对话+短文） / phrases=短语模式（每词一短语）
function pickGenMode(m) {
  GEN_MODE = m;
  $('mode-full').classList.toggle('on', m === 'full');
  $('mode-phrases').classList.toggle('on', m === 'phrases');
  $('mode-desc').textContent = m === 'full'
    ? '对话 + 短文：每个词自然出现在有场景的完整句子里（约 3—5 分钟）'
    : '每个生词一个搭配短语（3—10 词短句，约 1—2 分钟）——背搭配比背单词更接近「说」';
}

// ============ 提交 + 生成 ============
function genLog(msg) {
  const el = $('gen-log'); el.style.display = 'block';
  el.textContent = '[' + new Date().toLocaleTimeString() + '] ' + msg + '\n' + el.textContent;
}
async function submitWords() {
  hideErr('create-err'); hideErr('gen-err');
  const words = parseWords($('words-input').value);
  if (words.length === 0) return showErr('create-err', '请至少输入 1 个词');
  if (words.length > 200) return showErr('create-err', '词数过多（上限 200，防误粘贴超大文本）');
  if (GEN_MODE === 'phrases' && words.length > 40) return showErr('create-err', '短语包最多 40 词，请拆分词单后生成');
  $('gen-retry').style.display = 'none'; $('gen-back').style.display = 'none';
  $('gen-log').style.display = 'none'; $('gen-log').textContent = '';
  $('gen-retry').onclick = submitWords;
  $('gen-title').textContent = '材料生成中';
  $('gen-note').innerHTML = '正在用大模型围绕你的词单写对话和短文，通常需要 2—5 分钟。<br>请不要关闭本页。';
  go('gen');
  const run = requests.begin('generation');
  try {
    // 1. 建课/复用（同日词单一致 → 直接复用；仅换了词单才确认归档重建）
    const today = localDay();
    const buildBody = replace_lesson_id => JSON.stringify({
      replace_lesson_id,
      lesson_date: today, words,
      params: { scenes: ['便利店', '车站', '家'], level: $('sel-level').value },
    });
    let lessonID;
    try {
      const r = await api('/lessons', { method: 'POST', body: buildBody() });
      lessonID = r.lesson_id;
      genLog('课程就绪 ' + lessonID);
    } catch (e) {
      if (!run.current()) return;
      if (e.status !== 409 || e.code !== 'LESSON_EXISTS' || !e.body.lesson_id) throw e;
      const existing = e.body;
      // 兼容尚未返回 same_words 的旧响应，不能仅比较词面。
      let same = existing.same_words;
      if (typeof same !== 'boolean') {
        const full = await api('/lessons/' + existing.lesson_id, run);
        const keys = list => new Set(list.map(w => JSON.stringify([w.surface, w.reading || ''])));
        const before = keys(full.words), after = keys(words);
        same = before.size === after.size && [...after].every(key => before.has(key));
      }
      if (!same) {
        if (!confirm('今日课程的词单与本次提交不同。\n\n重新提交将删除今日课程并按新词单重新生成。\n（已生成的句子配音不受影响：重建后相同句子直接命中缓存，零重复计费）\n\n确定重做？')) {
          throw new Error('已取消');
        }
        genLog('词单已变更，删除今日课程（按新词单重建）…');
        const r2 = await api('/lessons', { method: 'POST', body: buildBody(existing.lesson_id) });
        lessonID = r2.lesson_id;
        const previous = getActiveTask();
        if (previous?.lesson_id === existing.lesson_id) clearActiveTask(previous.task_id);
      } else {
        lessonID = existing.lesson_id; // 词单一致：复用现有课程
        genLog('词单与今日课程一致，复用现有课程');
      }
    }

    HOME_DIRTY = true;
    if (!run.current()) return;
    // 按所选模式分流：短语模式走短语包（快速），句子模式走完整包（现有）
    if (GEN_MODE === 'phrases') {
      return genPhrasesCore(lessonID, words);
    }

    // 2. LLM 生成材料（校验未通过自动重试一次；后台任务 + 轮询不丢进度）
    let out = null, lastProblems = [];
    let taskID;
    for (let attempt = 1; attempt <= 2 && !out; attempt++) {
      if (attempt === 2) {
        genLog('首次输出未达标（' + lastProblems.length + ' 项问题），自动重试一次…');
        $('gen-title').textContent = '材料生成中（自动重试）';
      }
      const prompt = buildPrompt(words, $('sel-level').value);
      genLog(attempt === 1 ? '调用大模型生成材料…' : '重试：调用大模型生成材料…');
      let llmText = '', fullLen = 0, llmErr = '';
      const t0 = Date.now();
      $('gen-preview').style.display = 'block';
      taskID = await startGen(lessonID, prompt);
      if (!run.current()) return;
      genLog('生成任务已启动（服务端后台执行，刷新页面也不会中断）');
      // 轮询循环
      while (true) {
        await new Promise(r => setTimeout(r, 1000));
        const st = await pollGen(taskID, run.signal);
        llmText = st.text || ''; fullLen = st.chars || 0;
        const sec = Math.floor(st.elapsed_ms / 1000);
        if (fullLen > 0) {
          $('gen-preview').textContent = '…' + llmText.slice(-150).replace(/\s+/g, ' ');
        }
        $('gen-step').textContent =
          `已等待 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒 · 模型已输出 ${fullLen} 字符`;
        if (st.err) { llmErr = st.err; break; }
        if (st.done) break;
      }
      if (llmErr) throw new Error('LLM 生成失败：' + llmErr);
      if (!llmText.trim()) throw new Error('LLM 返回为空，请重试');
      const genSec = Math.floor((Date.now() - t0) / 1000);
      genLog(`生成完毕（${fullLen} 字符，耗时 ${genSec} 秒）`);
      $('gen-step').textContent = `生成完成（${fullLen} 字符 / ${genSec} 秒），正在校验…`;
      const cand = JSON.parse(largestJSON(llmText));
      genLog('材料解析成功（' + (cand.materials || []).length + ' 段）');

      // 3. 校验 + surface → word_id 重映射
      const full = await api('/lessons/' + lessonID, { signal: run.signal });
      normalizeGenerated(cand, full.words);
      const problems = validateLocally(cand, full.words, true);
      if (!problems.length) { out = cand; } else { lastProblems = problems; }
    }
    if (!out) throw new Error('材料校验未通过（已自动重试一次）：' + lastProblems.join('；'));
    $('gen-preview').textContent = '';
    genLog('校验通过，上传落库…');

    // 4. 上传（白名单净化后的干净结构；同材料已生成 = 幂等成功直接使用）
    try {
      const up = await api(`/lessons/${lessonID}/materials`, { method: 'POST', body: JSON.stringify(sanitizeOutput(out)) });
      genLog('落库成功 status=' + up.status + (up.warnings?.length ? '（注音警告 ' + up.warnings.length + ' 句）' : ''));
    } catch (e2) {
      if (!materialExists(e2, 'full')) throw e2;
      genLog('对话/短文此前已生成，直接使用');
    }
    if (!run.current()) return false;
    clearActiveTask(taskID);

    if (CUR_SCREEN === 'gen') {
      LESSON = await api('/lessons/' + lessonID, { signal: run.signal });
      VIEW = 'material'; CUR_MAT = 0;
      go('learn'); renderLessonView();
    }
  } catch (e) {
    if (!run.current()) return;
    showErr('gen-err', e.message);
    $('gen-retry').style.display = 'block';
    $('gen-back').style.display = 'block';
    $('gen-title').textContent = '生成失败';
  }
}

// 白名单净化：只保留 schema 字段上传（LLM 会附加 "topic" 等多余字段，
// 且杜绝对未知字段的敏感——防御深度）
function sanitizeOutput(out) {
  return {
    materials: (out.materials || []).map(m => ({
      id: m.id, type: m.type, scene: m.scene || '', title: m.title || '',
      role_a: m.role_a ?? null, role_b: m.role_b ?? null,
      sort_order: m.sort_order || 0,
      sentences: (m.sentences || []).map(s => ({
        id: s.id, sort_order: s.sort_order || 0, speaker: s.speaker || null,
        text: s.text || '', kana: s.kana || '', translation: s.translation || '',
        para_no: s.para_no || 0,
      })),
    })),
    qa_items: (out.qa_items || []).map(q => ({
      prompt: q.prompt || '', answer: q.answer || '', prompt_translation: q.prompt_translation || '',
    })),
    substitution_items: (out.substitution_items || []).map(s => ({
      word_id: s.word_id || '', prompt_zh: s.prompt_zh || '', answer: s.answer || '',
    })),
    word_occurrence: out.word_occurrence || {},
  };
}

// levelHint 水平的具体化描述（抽象指令 → 可执行标准，降低模型自由发挥）
function levelHint(level) {
  switch (level) {
    case 'N5': return '只用最基础的语法（です/ます/あります/基本动词て形），词汇尽量控制在 N5 表内';
    case 'N4': return '可用 N4 语法（て形连接、被动、可能形等简单句式），避免长难句';
    case 'N3': return '可用 N3 语法与相对丰富的表达，仍以口语常用句为主';
    default: return '只用最基础的语法与词汇';
  }
}

function validateLocally(out, words, strict) {
  const problems = [];
  const sids = new Set();
  for (const m of out.materials || []) {
    for (const s of m.sentences || []) sids.add(s.id);
    const n = (m.sentences || []).length;
    if (m.type === 'phrases') {
      if (n < 1 || n > 40) problems.push(`短语材料 ${m.id} 句数 ${n} 异常`);
      // 短语超长 = 模型写成了完整句子（prompt 已给正反例，仍需硬校验兜底）
      for (const s of m.sentences || []) {
        const len = (s.text || '').replace(/[、。！？\s「」]/g, '').length;
        if (len > 14) problems.push(`短语「${s.text}」${len} 字符过长，疑似完整句子`);
      }
    } else if (strict && (n < 8 || n > 12)) {
      problems.push(`材料 ${m.id} 句数 ${n} 超出 8—12`);
    }
  }
  for (const w of words) {
    const occ = (out.word_occurrence || {})[w.id];
    if (!occ) { problems.push(`词 ${w.surface} 未在复现表交代`); continue; }
    const list = Array.isArray(occ) ? occ : (occ.sentences || []);
    const skipped = typeof occ === 'string' && occ.startsWith('skipped');
    if (!skipped && list.length === 0) problems.push(`词 ${w.surface} 复现列表为空`);
    if (strict && !skipped && w.is_key && list.length < 2) {
      problems.push(`重点词 ${w.surface} 仅出现 1 次（需 2 次）`);
    }
  }
  return problems;
}

function buildPrompt(words, level) {
  const lines = words.map(w => `${w.surface}｜${w.reading || '—'}｜${w.meaning}${w.is_key ? '｜★重点：出现 2 次' : ''}`);
  return `你是日语听说学习材料的编写专家。请为下面的词汇表生成一份完整的 JSON 材料包。

要求：
- 难度严格贴合 JLPT ${level || 'N5'} 水平：${levelHint(level)}；全部句子用です・ます体，自然、贴近日常生活
- 每个词都必须自然地出现在至少一个句子里；确实不适合场景时才允许标 "skipped: 原因"
- 生成恰好 2 段材料：
  1. id=m1，type=dialogue，场景「コンビニ」，8—10 句，speaker 用 A/B 交替，role_a=店員，role_b=客
  2. id=m2，type=passage，主题「休日の家事」，8—10 句独白，speaker=独白
- 句子 id 用 s1、s2、s3…（跨材料顺序编号）；sort_order 从 1 开始
- 每句包含 text（日语）、kana（整句假名读音）、translation（中文翻译）
- qa_items 恰好 5 个（prompt、answer、prompt_translation）
- substitution_items 恰好 5 个（word_id 用词的 surface、prompt_zh、answer）
- word_occurrence：key 是词的 surface，value 是句子 id 数组（如 ["s1","s3"]）或 "skipped: 原因"

词汇表（surface｜读音｜中文｜标记）：
${lines.join('\n')}

严格按如下 JSON 结构输出（不要 markdown 围栏、不要解释）：
{"materials":[{"id":"m1","type":"dialogue","scene":"...","title":"...","role_a":"店員","role_b":"客","sort_order":1,"sentences":[{"id":"s1","sort_order":1,"speaker":"A","text":"...","kana":"...","translation":"...","para_no":0}]}],"qa_items":[{"prompt":"...","answer":"...","prompt_translation":"..."}],"substitution_items":[{"word_id":"精算","prompt_zh":"...","answer":"..."}],"word_occurrence":{"精算":["s1","s3"]}}`;
}

// 最大平衡 JSON 块提取（推理模型可能混入思考文本，见开发问题记录 P-023）
function largestJSON(s) {
  let best = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '{') continue;
    let depth = 0, inStr = false, esc = false;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (esc) { esc = false; continue; }
      if (inStr) { if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) {
          const cand = s.slice(i, j + 1);
          if (cand.length > best.length) { try { JSON.parse(cand); best = cand; } catch {} }
          break;
        }
      }
    }
  }
  if (best) return best;
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  return s.slice(a, b + 1);
}

// ============ 学习屏 ============
// 数字（半角/全角/汉字）与量词在视觉上连成一个整体，但不并成一个 ruby 词块，
// 保证振り仮名只盖在汉字量词上（3年生 → 3 と 年生）。
const NUM_CH = /[0-9０-９〇零一二三四五六七八九十百千万億兆]/;
function isNumTok(w) {
  return !!w && Array.from(w).every(c => NUM_CH.test(c));
}
const COUNTER_HEAD = [
  'ヶ月', 'ヵ月', 'か月', 'カ月', '種類', '年生', '週間', '時間', '分間', '日間', '年間',
  'ヶ所', '箇所', 'ページ', '文字',
  'キロメートル', 'センチメートル', 'ミリメートル', 'キログラム', 'ミリリットル',
  'メートル', 'センチ', 'ミリ', 'グラム', 'キロ', 'リットル', 'ヘクタール', 'パーセント',
  '年', '月', '日', '時', '分', '秒', '階', '歳', '才', '人', '名', '枚', '個', '本',
  '杯', '匹', '台', '冊', '円', '回', '度', '番', '号', '件', '曲', '話', '軒', '泊',
  '着', '足', '頭', '羽', '組', 'つ', '点', '倍', '割', 'ドル', 'ユーロ', '元',
];
// 日期/时刻的下一段允许继续连（3月20日、10時30分）
const DATE_JOIN = new Set(['月', '日', '年', '時', '分', '秒']);
function isCounterTok(w) {
  return !!w && COUNTER_HEAD.some(h => w.startsWith(h));
}
function keepsNumRun(w) {
  return isNumTok(w) || (isCounterTok(w) && DATE_JOIN.has(Array.from(w)[0]));
}
// rubyCore 词内假名前缀/后缀与读音同形时，只给汉字核心标音：
// キャプテン翼/キャプテンつばさ → キャプテン + 翼(つばさ)，好きな/すきな → 好き(すき) + な。
// 避免振假名横跨片假名、窄屏换行时读音被拆到两行。
function rubyCore(w, r) {
  const sr = Array.from(w), rr = Array.from(r || '');
  const isKana = c => /[\u3041-\u3096\u30A1-\u30FA]/.test(c);
  let p = 0;
  while (p < sr.length && p < rr.length && sr[p] === rr[p] && isKana(sr[p])) p++;
  let s = 0;
  while (s < sr.length - p && s < rr.length - p
    && sr[sr.length - 1 - s] === rr[rr.length - 1 - s] && isKana(sr[sr.length - 1 - s])) s++;
  const coreS = sr.slice(p, sr.length - s).join('');
  const coreR = rr.slice(p, rr.length - s).join('');
  if (!coreS || !coreR || !/[一-龯]/.test(coreS)) return null;
  return { pre: sr.slice(0, p).join(''), suf: sr.slice(sr.length - s).join(''), coreS, coreR };
}
// 按字读音表（tools/liangshuang/gen_ruby_splits.js 生成）：苦手/にがて → 苦(にが)+手(て)。
// 表缺失、词不在表内或数据对不齐时返回 null，回落整词注音（宁整勿错）。
function rubySplitParts(coreS, coreR) {
  const m = window.RUBY_SPLITS;
  const p = m && m[coreS + '|' + coreR];
  if (!Array.isArray(p)) return null;
  let s = '', r = '';
  for (const [t, rt] of p) { s += t; if (rt) r += rt; }
  return s === coreS && r === coreR ? p : null;
}
// 核心内夹假名（引き出し/ひきだし → 引き出/ひきだ）：按假名锚点分段，
// 引(ひ)き出(だ)し，避免浏览器把读音均摊后 き 上再叠一层 き。
// 读音里找不到同形假名段时返回 null，回落整段注音（宁整勿错）。
function rubyKanaAnchorParts(coreS, coreR) {
  const isKanji = c => /[一-龯]/.test(c);
  const isKana = c => /[\u3041-\u3096\u30A1-\u30FA\u30FC]/.test(c);
  // 片假名与平假名同音视为同段（フランス料理/ふらんすりょうり），ヵ/ヶ按 か 读
  const norm = s => s
    .replace(/[\u30A1-\u30F6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\u3095\u3096]/g, 'か');
  const cs = Array.from(coreS), cr = Array.from(coreR);
  // 々〆〇 与汉字同理，不能当符号跳过（年々/ねんねん、〇〇）
  const kindOf = c => /[一-龯々〆〇]/.test(c) ? 2 : isKana(c) ? 1 : 0;
  const runs = [];
  for (let i = 0; i < cs.length;) {
    const k = kindOf(cs[i]);
    let j = i;
    while (j < cs.length && kindOf(cs[j]) === k) j++;
    runs.push({ k, s: cs.slice(i, j).join('') });
    i = j;
  }
  const parts = [];
  let pos = 0;
  for (let idx = 0; idx < runs.length; idx++) {
    const r = runs[idx];
    if (r.k !== 2) {
      const lit = cr.slice(pos, pos + r.s.length).join('');
      if (lit === r.s || (lit.length === r.s.length && norm(lit) === norm(r.s))) {
        parts.push([r.s, '']);
        pos += r.s.length;
      } else if (r.k === 0) {
        // 拉丁词读法无法从词面验证，宁整勿错；符号/数字不占读音（〜、２）
        if (/[A-Za-zＡ-Ｚａ-ｚ]/.test(r.s)) return null;
        parts.push([r.s, '']);
      } else {
        return null;
      }
      continue;
    }
    let end = cr.length;
    const nextKana = runs.slice(idx + 1).find(x => x.k === 1);
    if (nextKana) {
      const anchor = norm(nextKana.s);
      end = -1;
      for (let t = pos + 1; t + anchor.length <= cr.length; t++) {
        if (norm(cr.slice(t, t + anchor.length).join('')) === anchor) { end = t; break; }
      }
      if (end <= pos) return null;
      // 读音末尾的符号留给后面的符号段（私〜です/わたし〜です）
      while (end - 1 > pos && kindOf(cr[end - 1]) === 0) end--;
    }
    if (end <= pos) return null;
    parts.push([r.s, cr.slice(pos, end).join('')]);
    pos = end;
  }
  return pos === cr.length ? parts : null;
}
function rubyCoreHTML(rc) {
  // 核心夹假名时锚点拆分更可靠（读音表由分词器读音生成，可能把送假名并进汉字读音）。
  // 纯汉字核心仍以读音表为准（苦手/にがて → 苦(にが)+手(て)）。
  const hasKana = /[\u3041-\u3096\u30A1-\u30FA\u30FC]/.test(rc.coreS);
  const parts = (hasKana && rubyKanaAnchorParts(rc.coreS, rc.coreR))
    || rubySplitParts(rc.coreS, rc.coreR)
    || rubyKanaAnchorParts(rc.coreS, rc.coreR);
  if (!parts) return `<ruby>${esc(rc.coreS)}<rt>${esc(rc.coreR)}</rt></ruby>`;
  return parts.map(([t, rt]) => rt
    ? `<ruby>${esc(t)}<rt>${esc(rt)}</rt></ruby>`
    : esc(t)).join('');
}
// 单词语注音：生词库/背词/生词本等处共用，拆字规则与 rubyHTML 一致
function rubyWordHTML(surface, reading) {
  if (!reading || !/[一-龯]/.test(surface)) return esc(surface);
  const rc = rubyCore(surface, reading);
  if (!rc) return `<ruby>${esc(surface)}<rt>${esc(reading)}</rt></ruby>`;
  return esc(rc.pre) + rubyCoreHTML(rc) + esc(rc.suf);
}
// force=true 时单个词也分词（消失术等逐词渲染）；'plain' 用于词条本身不分词
function rubyHTML(tokens, force) {
  if (!Array.isArray(tokens) || !tokens.length) return '';
  const seg = force === 'plain' ? false
    : (force || tokens.filter(([w]) => w && !recIsPunct(w)).length >= 2);
  let first = true;
  let numRun = false;
  return tokens
    .map(([w, r, key]) => {
      let inner;
      if (r && /[一-龯]/.test(w)) {
        const rc = rubyCore(w, r);
        inner = rc
          ? `${esc(rc.pre)}${rubyCoreHTML(rc)}${esc(rc.suf)}`
          : `<ruby>${esc(w)}<rt>${esc(r)}</rt></ruby>`;
      } else {
        inner = esc(w);
      }
      if (!seg || !w || recIsPunct(w)) { numRun = false; return key ? `<span class="qz-key">${inner}</span>` : inner; }
      const join = !first && numRun && (isNumTok(w) || isCounterTok(w));
      const cls = first ? 'wseg wseg-first' : (join ? 'wseg wseg-join' : 'wseg');
      first = false;
      numRun = keepsNumRun(w);
      // data-s/data-q 供点词查询；第三元素在题库里是 qz-key 标记（数字），仅字符串视为辞书形
      const dict = typeof key === 'string' ? key : '';
      const attrs = ' data-s="' + escAttr(w) + '"' +
        (dict && dict !== w ? ' data-q="' + escAttr(dict) + '"' : '');
      return `<span class="${cls}${key ? ' qz-key' : ''}"${attrs}>${inner}</span>`;
    })
    .join('');
}

function renderLearn() {
  if (VIEW === 'fav') return renderFavView();
  if (VIEW === 'phrases') return renderPhrasesView();
  // 生词短语在独立视图展示，不混入对话/短文 tabs
  const mats = (LESSON.materials || []).filter(m => m.type !== 'phrases');
  const tabs = $('mat-tabs'); tabs.innerHTML = '';
  tabs.style.display = 'flex';
  if (!mats.length) {
    // 短语模式课：句子模式材料未生成——提供按需补生成入口
    $('sents').innerHTML = `
      <div class="card" style="text-align:center">
        <h2>句子模式材料</h2>
        <p class="hint">这门课是「短语模式」生成的，还没有对话/短文。<br>
        每个词自然出现在有场景的完整句子里——可按需补生成（约 3—5 分钟）。</p>
        <button class="btn accent" data-act="gen-full">生成对话与短文</button>
      </div>`;
    applyMode();
    $('learn-hint').textContent = '句子模式材料未生成';
    $('tts-btn').style.display = 'none';
    return;
  }
  mats.forEach((m, i) => {
    const fav = FAVM.has(m.id);
    const b = document.createElement('button');
    b.className = i === CUR_MAT ? 'on' : '';
    b.innerHTML = (fav ? '★ ' : '') + esc(m.title || m.scene || ('材料 ' + (i + 1)));
    b.onclick = () => { stopPlay(); VIEW = 'material'; CUR_MAT = i; renderLessonView(); };
    const star = document.createElement('span');
    star.className = 'tab-star' + (fav ? ' on' : '');
    star.textContent = fav ? '★' : '☆';
    star.title = fav ? '取消收藏材料' : '收藏本材料';
    star.onclick = (e) => { e.stopPropagation(); toggleFavMaterial(m.id); };
    b.appendChild(star);
    tabs.appendChild(b);
  });
  const m = mats[CUR_MAT] || { sentences: [] };
  const box = $('sents'); box.innerHTML = '';
  m.sentences.forEach((s, idx) => {
    const has = (s.audios || []).length > 0;
    const fav = FAVS.has(s.id);
    const inRv = RV_POOL.has(s.id);
    const div = document.createElement('div');
    div.className = 'sent'; div.dataset.idx = idx;
    div.innerHTML = `
      <span class="spk">${esc(s.speaker || '')}</span>
      <div class="wrap"><div class="txt">${rubyHTML(s.ruby_tokens) || esc(s.text)}</div>
      <div class="zh">${esc(s.translation || '')}</div></div>
      <button class="rv-btn ${inRv ? 'on' : ''}" title="${inRv ? '已在复习池' : '加入复习'}">${inRv ? '复' : '复'}</button>
      <button class="fav ${fav ? 'on' : ''}" title="${fav ? '取消收藏' : '收藏句子'}">${fav ? '★' : '☆'}</button>
      <button class="play ${has ? 'has' : ''}" title="${has ? '播放' : '未配音'}">${has ? '▶' : '…'}</button>`;
    div.querySelector('.rv-btn').onclick = (e) => { e.stopPropagation(); toggleReviewSentence(s, div); };
    div.querySelector('.fav').onclick = (e) => { e.stopPropagation(); toggleFavSentence(s, div); };
    div.onclick = () => playSentence(s, idx, div);
    box.appendChild(div);
  });
  applyMode();
  updateLearnHint();
}

// renderFavView 收藏视图：全部收藏句（可点播/连播，未配音的自动现场配音）
function renderFavView() {
  $('mat-tabs').style.display = 'none';
  $('tts-btn').style.display = 'none';
  const box = $('sents'); box.innerHTML = '';
  const items = FAV_ITEMS || [];
  if (!items.length) {
    box.innerHTML = '<p class="hint" style="text-align:center;margin-top:30px">还没有收藏句子。<br>回到「跟读」视图，点句子旁的 ☆ 即可收藏。</p>';
    $('learn-hint').textContent = `★ 收藏 · 共 0 句`;
    return;
  }
  items.forEach((it, idx) => {
    const s = {
      id: it.sentence_id, text: it.text, ruby_tokens: it.ruby_tokens,
      translation: it.translation,
      audios: it.audio_id ? [{ id: it.audio_id }] : [],
      _fav: true,
    };
    const inRv = RV_POOL.has(s.id);
    const div = document.createElement('div');
    div.className = 'sent'; div.dataset.idx = idx;
    div.innerHTML = `
      <span class="spk">${esc(it.lesson_date || '')}</span>
      <div class="wrap"><div class="txt">${rubyHTML(it.ruby_tokens) || esc(it.text)}</div>
      <div class="zh">${esc(it.translation || '')}</div></div>
      <button class="rv-btn ${inRv ? 'on' : ''}" title="${inRv ? '已在复习池' : '加入复习'}">复</button>
      <button class="fav on" title="取消收藏">★</button>
      <button class="play ${it.audio_id ? 'has' : ''}">${it.audio_id ? '▶' : '…'}</button>`;
    div.querySelector('.rv-btn').onclick = (e) => { e.stopPropagation(); toggleReviewSentence(s, div); };
    div.querySelector('.fav').onclick = (e) => { e.stopPropagation(); toggleFavSentence(s, div); };
    div.onclick = () => playSentence(s, idx, div);
    box.appendChild(div);
  });
  applyMode();
  $('learn-hint').textContent = `★ 收藏 · 共 ${items.length} 句 · 点句子即听 · 「▶ 整段连播」连播全部收藏`;
}

// toggleFavSentence 收藏/取消收藏句子（星标局部更新，不重建列表）
async function toggleFavSentence(s, div) {
  try {
    if (FAVS.has(s.id)) {
      await api('/favorites/sentences/' + s.id, { method: 'DELETE' });
      FAVS.delete(s.id);
      FAV_ITEMS = FAV_ITEMS.filter(x => x.sentence_id !== s.id);
    } else {
      await api('/favorites', { method: 'POST', body: JSON.stringify({ sentence_id: s.id }) });
      FAVS.add(s.id);
      FAV_ITEMS.unshift({
        sentence_id: s.id, text: s.text, ruby_tokens: s.ruby_tokens,
        translation: s.translation, audio_id: (s.audios || [])[0]?.id || null,
        lesson_date: (LESSON && LESSON.lesson && LESSON.lesson.date) || '',
      });
    }
    if (div) {
      const btn = div.querySelector('.fav');
      const on = FAVS.has(s.id);
      btn.textContent = on ? '★' : '☆';
      btn.classList.toggle('on', on);
    }
  } catch (e) { alert(e.message); }
}

// toggleFavMaterial 收藏/取消收藏材料（tab 星标刷新）
async function toggleFavMaterial(mid) {
  try {
    const r = await api('/favorites/materials', { method: 'POST', body: JSON.stringify({ material_id: mid }) });
    (r.favorited ? FAVM.add(mid) : FAVM.delete(mid));
    renderLearn();
  } catch (e) { alert(e.message); }
}

// toggleReviewSentence 加入/移出复习池（局部更新按钮状态）
async function toggleReviewSentence(s, div) {
  try {
    if (RV_POOL.has(s.id)) {
      // 已在池中 → 标记已掌握（移出活跃池）
      // 需要找到 review_item id，这里简化处理：直接调用 master 需要 id
      // 先用 due 列表找 id（仅活跃项），若已掌握则跳过
      const due = await api('/reviews/due');
      const it = (due.items || []).find(x => x.sentence_id === s.id);
      if (it) {
        await api('/reviews/' + it.id + '/master', { method: 'POST' });
      }
      RV_POOL.delete(s.id);
    } else {
      await api('/reviews', {
        method: 'POST',
        body: JSON.stringify({ sentence_id: s.id, source: 'manual' }),
      });
      RV_POOL.add(s.id);
    }
    if (div) {
      const btn = div.querySelector('.rv-btn');
      const on = RV_POOL.has(s.id);
      btn.classList.toggle('on', on);
      btn.title = on ? '已在复习池' : '加入复习';
    }
  } catch (e) { alert(e.message); }
}

// updateLearnHint 只刷新底部统计与配音按钮显隐（不碰句子 DOM，模式状态安全）
function updateLearnHint() {
  const mats = LESSON.materials || [];
  const total = mats.reduce((n, x) => n + x.sentences.length, 0);
  const withAudio = mats.reduce((n, x) => n + x.sentences.filter(s => (s.audios || []).length).length, 0);
  $('learn-hint').textContent = `共 ${total} 句 / 已配音 ${withAudio} 句 · 点句子即听（首次自动配音） · 顶部切换模式`;
  const btn = $('tts-btn');
  btn.style.display = withAudio < total ? 'block' : 'none';
  if (btn.style.display === 'block') btn.textContent = '为全部句子配音';
}

// refreshSentenceButtons 局部同步播放按钮三态（不重建列表，模式/译文/高亮不丢）
function refreshSentenceButtons() {
  const sents = (LESSON.materials[CUR_MAT] || {}).sentences || [];
  sents.forEach((s, i) => {
    const div = document.querySelector(`.sent[data-idx="${i}"]`);
    if (!div) return;
    const btn = div.querySelector('.play');
    const has = (s.audios || []).length > 0;
    btn.textContent = has ? '▶' : '…';
    btn.classList.toggle('has', has);
    btn.classList.remove('busy');
  });
  updateLearnHint();
}

// applyMode 把当前模式（盲听模糊/译文展开）幂等地应用到 DOM（重渲染后恢复用）
function applyMode() {
  const blind = CUR_MODE === 'blind', zh = CUR_MODE === 'zh';
  document.querySelectorAll('#sents .txt').forEach(el => (el.style.filter = blind ? 'blur(6px)' : 'none'));
  document.querySelectorAll('#sents .sent').forEach(el => el.classList.toggle('showzh', zh));
}

function setMode(mode) {
  CUR_MODE = mode;
  screens.save('learn');
  applyMode();
  $('md-normal').classList.toggle('on', mode === 'normal');
  $('md-blind').classList.toggle('on', mode === 'blind');
  $('md-zh').classList.toggle('on', mode === 'zh');
}
function toggleRT() {
  const off = document.body.classList.toggle('no-rt');
  $('md-rt').classList.toggle('on', !off);
}

// audioURL 取句子音频并返回同源 blob URL（服务端流式代理返回 MP3，
// 302/跨域/预签名全部绕开；Audio 元素无法带 Bearer，故先 fetch 成 blob）
// ============ 本地音频缓存（IndexedDB，FR-4.6 离线/省流量）============
// 命中零网络；未命中拉取后落缓存。重复听/连播/复习再听都不再下载。
const AUDIO_DB = 'tingshuo-audio', AUDIO_STORE = 'audio';
const AUDIO_MAX_BYTES = 150 * 1024 * 1024; // 上限 150MB，超出按最久未用淘汰
const AUDIO_META = 'audioMeta', AUDIO_STATS = 'audioStats';
let _adb = null;
function idbOpen() {
  if (_adb) return _adb;
  _adb = new Promise((resolve, reject) => {
    const rq = indexedDB.open(AUDIO_DB, 2);
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains(AUDIO_STORE)) {
        db.createObjectStore(AUDIO_STORE, { keyPath: 'id' });
      }
      const meta = db.createObjectStore(AUDIO_META, { keyPath: 'id' });
      meta.createIndex('lastUsed', 'lastUsed');
      const stats = db.createObjectStore(AUDIO_STATS);
      const total = { count: 0, bytes: 0 };
      // v1 仅升级时逐条提取元数据，不复制或重写 Blob。失败时整个升级自动回滚。
      const scan = rq.transaction.objectStore(AUDIO_STORE).openCursor();
      scan.onsuccess = () => {
        const cur = scan.result;
        if (!cur) { stats.put(total, 'total'); return; }
        const { id, blob, size, lastUsed } = cur.value;
        const bytes = size || blob?.size || 0;
        meta.put({ id, size: bytes, lastUsed: lastUsed || 0 });
        total.count++;
        total.bytes += bytes;
        cur.continue();
      };
    };
    function opened(db) {
      db.onversionchange = () => { db.close(); _adb = null; };
      db.onclose = () => { _adb = null; };
      _adb = Promise.resolve(db);
      resolve(db);
    }
    rq.onsuccess = () => opened(rq.result);
    // 旧标签页占用 v1 时不能让播放一直等待升级。
    rq.onblocked = () => reject(new Error('音频缓存升级等待旧页面关闭'));
    rq.onerror = () => {
      // 空间不足等原因导致升级回滚时，仍允许读取 v1 离线音频。
      const legacy = indexedDB.open(AUDIO_DB);
      legacy.onsuccess = () => opened(legacy.result);
      legacy.onerror = () => { _adb = null; reject(legacy.error); };
    };
  });
  return _adb;
}
async function idbGet(id) {
  try {
    const db = await idbOpen();
    return await new Promise(res => {
      const rq = db.transaction(AUDIO_STORE).objectStore(AUDIO_STORE).get(id);
      rq.onsuccess = () => res(rq.result || null); rq.onerror = () => res(null);
    });
  } catch { return null; }
}
// 同一事务内替换、删除和淘汰，多个标签页并发写入也按实际旧值计算。
async function idbChange(id, blob) {
  try {
    const db = await idbOpen();
    await new Promise(resolve => {
      if (db.version < 2) {
        if (blob) { resolve(); return; }
        const tx = db.transaction(AUDIO_STORE, 'readwrite');
        tx.oncomplete = tx.onabort = resolve;
        tx.objectStore(AUDIO_STORE).delete(id);
        return;
      }
      const tx = db.transaction([AUDIO_STORE, AUDIO_META, AUDIO_STATS], 'readwrite');
      tx.oncomplete = tx.onabort = resolve;
      const audio = tx.objectStore(AUDIO_STORE), meta = tx.objectStore(AUDIO_META);
      const stats = tx.objectStore(AUDIO_STATS);
      const prev = meta.get(id);
      const read = stats.get('total');
      read.onsuccess = () => {
        const total = read.result;
        if (prev.result) { total.count--; total.bytes -= prev.result.size; }
        if (blob) {
          const info = { id, size: blob.size, lastUsed: Date.now() };
          audio.put({ ...info, blob });
          meta.put(info);
          total.count++;
          total.bytes += blob.size;
        } else {
          audio.delete(id);
          meta.delete(id);
        }
        if (total.bytes <= AUDIO_MAX_BYTES) { stats.put(total, 'total'); return; }
        const scan = meta.index('lastUsed').openCursor();
        scan.onsuccess = () => {
          const cur = scan.result;
          if (!cur || total.bytes <= AUDIO_MAX_BYTES) { stats.put(total, 'total'); return; }
          audio.delete(cur.primaryKey);
          cur.delete();
          total.count--;
          total.bytes -= cur.value.size;
          cur.continue();
        };
      };
    });
  } catch {}
}
function idbDel(id) { return idbChange(id, null); }
function idbPut(id, blob) { return idbChange(id, blob); }

// 报障诊断仅枚举元数据。
window.__tsDbg = async () => {
  const db = await idbOpen();
  return new Promise(resolve => {
    const rq = db.transaction(AUDIO_META).objectStore(AUDIO_META).getAll();
    rq.onsuccess = () => resolve(rq.result.map(x => ({ k: String(x.id).slice(0, 30), size: x.size })));
    rq.onerror = () => resolve([]);
  });
};
// 命中只更新 lastUsed，不重写音频 Blob，也不做全量扫描；批量合并短时间内的触达。
let _idbTouchTimer = 0;
const _idbTouchIds = new Set();
function idbTouch(id) {
  _idbTouchIds.add(id);
  if (_idbTouchTimer) return;
  _idbTouchTimer = setTimeout(async () => {
    _idbTouchTimer = 0;
    const ids = [..._idbTouchIds];
    _idbTouchIds.clear();
    if (!ids.length) return;
    try {
      const db = await idbOpen();
      const tx = db.transaction(AUDIO_META, 'readwrite');
      const st = tx.objectStore(AUDIO_META);
      for (const key of ids) {
        const rq = st.get(key);
        rq.onsuccess = () => {
          const rec = rq.result;
          if (!rec) return;
          rec.lastUsed = Date.now();
          st.put(rec);
        };
      }
    } catch {}
  }, 4000);
}
async function idbClear() {
  try {
    const db = await idbOpen();
    await new Promise(res => {
      const tx = db.transaction(db.version < 2 ? AUDIO_STORE : [AUDIO_STORE, AUDIO_META, AUDIO_STATS], 'readwrite');
      tx.oncomplete = tx.onabort = res;
      tx.objectStore(AUDIO_STORE).clear();
      if (db.version >= 2) {
        tx.objectStore(AUDIO_META).clear();
        tx.objectStore(AUDIO_STATS).put({ count: 0, bytes: 0 }, 'total');
      }
    });
  } catch {}
}
async function idbStats() {
  try {
    const db = await idbOpen();
    return await new Promise((resolve, reject) => {
      const rq = db.transaction(AUDIO_STATS).objectStore(AUDIO_STATS).get('total');
      rq.onsuccess = () => resolve(rq.result);
      rq.onerror = () => reject(rq.error);
    });
  } catch { return { count: 0, bytes: 0 }; }
}
// 缓存优先取句子音频 blob URL
async function audioBlobURL(audioId, signal) {
  const hit = await idbGet(audioId);
  if (hit && hit.blob && hit.blob.size >= 1024) { idbTouch(audioId); return URL.createObjectURL(hit.blob); }
  const r = await fetchAuth('/api/v1/audio/' + audioId + '/file', { signal });
  if (!r.ok) throw new Error('音频获取失败 HTTP ' + r.status);
  const blob = await r.blob();
  idbPut(audioId, blob);
  return URL.createObjectURL(blob);
}
// 词音缓存键带读音：读音修正后自动换键重拉。前缀同时从 w3 升到 w4，
// 清掉历史坏词音（2026-11-23 部屋 报障：服务端已是 へや，浏览器仍播旧音频）。
function wordAudioKey(wordId, reading) { return 'w4:' + wordId + ':' + String(reading || '').trim(); }
// 缓存优先取单词发音 blob URL
async function wordAudioBlobURL(wordId, reading, cacheOnly, signal) {
  const key = wordAudioKey(wordId, reading);
  const hit = await idbGet(key);
  if (hit && hit.blob && hit.blob.size >= 1024) {
    idbTouch(key);
    return cacheOnly ? null : URL.createObjectURL(hit.blob);
  }
  const r = await fetchAuth('/api/v1/word-study/' + wordId + '/audio', { signal });
  if (!r.ok) throw new Error(await audioErrMsg(r));
  const blob = await r.blob();
  idbPut(key, blob);
  return cacheOnly ? null : URL.createObjectURL(blob);
}

async function audioURL(s, signal) {
  const a = (s.audios || [])[0];
  if (!a) return null;
  return audioBlobURL(a.id, signal);
}

// 首页缓存卡片：显示占用 + 清理入口（FR-10.5 缓存管理）
async function updateCacheStats() {
  const el = $('cache-desc');
  if (!el) return;
  const st = await idbStats();
  const size = st.bytes >= 1024 * 1024
    ? (st.bytes / 1024 / 1024).toFixed(1) + ' MB'
    : Math.round(st.bytes / 1024) + ' KB';
  el.textContent = st.count
    ? `已缓存 ${st.count} 条音频 · ${size}（重复听不再下载）`
    : '尚未缓存音频，播放过的句子会自动存到本地。';
}
async function clearAudioCache() {
  if (!confirm('清理本地音频缓存？清理后下次播放会重新下载。')) return;
  await idbClear();
  updateCacheStats();
}

// playOne 播放单句并返回 Promise（连播顺序 await 用）。
// 未配音的句子点击时自动现场配音（单句 TTS 约 1—2 秒，即点即听）。
async function playOne(s, idx, div, signal = audioCoordinator.begin()) {
  const btn = div?.querySelector('.play');
  document.querySelectorAll('.sent.now').forEach(x => x.classList.remove('now'));
  if (div) { div._play = signal; div.classList.add('now'); }
  try {
    await audioCoordinator.play(signal, async () => {
      if (!s.audios?.length) {
        if (btn) { btn.textContent = '⏳'; btn.classList.add('busy'); }
        await ensureAudio([s], null, signal);
        if (signal.aborted || !s.audios?.length) return;
        if (btn) { btn.textContent = '▶'; btn.classList.add('has'); btn.classList.remove('busy'); }
        updateLearnHint();
      }
      return audioURL(s, signal);
    });
  } catch (e) {
    window._lastPlayErr = e.name + ': ' + e.message;
    if (e.name === 'NotAllowedError') {
      $('learn-hint').textContent = '⚠ 浏览器拦截了自动播放——请再点击一次句子即可播放';
    }
  } finally {
    if (div?._play === signal) {
      div.classList.remove('now');
      if (btn?.classList.contains('busy')) { btn.textContent = '…'; btn.classList.remove('busy'); }
    }
  }
}
function stopPlay() {
  audioCoordinator.stop();
  requests.cancel('rec-play');
}

async function playSentence(s, idx, div) { await playOne(s, idx, div); }

async function playAll() {
  const signal = audioCoordinator.begin();
  const btn = document.querySelector('#sc-learn .row2 .btn.ghost');
  let sents;
  if (VIEW === 'fav') {
    sents = (FAV_ITEMS || []).map(it => ({
      id: it.sentence_id, text: it.text,
      audios: it.audio_id ? [{ id: it.audio_id }] : [],
    }));
  } else if (VIEW === 'phrases') {
    sents = (phrasesMaterial() || {}).sentences || [];
  } else {
    sents = (LESSON.materials.filter(m => m.type !== 'phrases')[CUR_MAT] || {}).sentences || [];
  }
  const need = sents.filter(s => !(s.audios || []).length).length;
  // 连播前自动补齐配音（不再无声跳过）
  if (need > 0) {
    const old = btn.textContent;
    btn.disabled = true;
    await ensureAudio(sents, (d, n) => (btn.textContent = `配音中 ${d}/${n}…`), signal);
    btn.disabled = false; btn.textContent = old;
    if (!signal.aborted && VIEW !== 'fav') refreshSentenceButtons();
  }
  for (let i = 0; !signal.aborted && i < sents.length; i++) {
    const div = document.querySelector(`.sent[data-idx="${i}"]`);
    await playOne(sents[i], i, div, signal);
  }
}

// ============ 批量配音 ============
// ensureAudio 为传入句子中未配音者生成音频。
// 2026-10-27 架构决策（用户）：配音由服务端一步完成（synthesize），
// 前端仅缓存 audio_id 并经 302 播放；原 check→TTS→presign→PUT→register 链路废弃。
async function ensureAudio(sents, onProgress, signal) {
  const voice = $('sel-voice').value;
  let done = 0, ok = 0, fail = 0;
  const total = sents.length;
  for (const s of sents) {
    if (signal?.aborted) break;
    if ((s.audios || []).length) { done++; ok++; continue; }
    try {
      const r = await api('/audio/synthesize', {
        signal,
        method: 'POST',
        body: JSON.stringify({ sentence_id: s.id, voice, rate: 1.0 }),
      });
      s.audios = [{ id: r.audio_id }];
      ok++;
    } catch (e) {
      if (signal?.aborted) break;
      fail++;
      console.error(e);
      if (fail === 1) alert('有句子配音失败：' + e.message + '\n（后续失败仅在控制台记录，可重新点击重试）');
    }
    done++;
    if (onProgress) onProgress(done, total);
  }
  return { ok, fail };
}

async function genAllAudio() {
  const btn = $('tts-btn'); btn.disabled = true;
  const all = (LESSON.materials || []).flatMap(m => m.sentences);
  const r = await ensureAudio(all, (d, n) => (btn.textContent = `配音中 ${d}/${n}…`));
  btn.disabled = false;
  refreshSentenceButtons(); // 局部同步按钮与统计（不重置模式状态）
  alert(`配音完成：成功 ${r.ok} / 失败 ${r.fail}（失败句可重新点击补齐）`);
}

// ============ 复习 ============
let RV_ITEMS = [];   // 到期复习项
let RV_IDX = 0;      // 当前索引
let RV_PASS = 0;     // 本轮认识计数
let RV_FAIL = 0;     // 本轮不认识计数
let RV_GRADING = false; // 判分请求进行中，防重复提交跳题

let reviewCountSeq = 0;
async function loadReviewCount() {
  const card = $('review-card');
  const request = ++reviewCountSeq;
  try {
    const n = await homeCount('/reviews/count', '/reviews/due');
    if (request !== reviewCountSeq) return;
    if (n > 0) {
      card.style.display = 'block';
      $('review-desc').textContent = `有 ${n} 个句子需要复习`;
    } else {
      card.style.display = 'none';
    }
  } catch {
    if (request !== reviewCountSeq) return;
    card.style.display = 'none';
  }
}

async function goReview() {
  if (RV_GRADING) return;
  ++reviewCountSeq;
  const opening = requests.begin('open');
  try {
    const r = await api('/reviews/due', opening);
    if (!opening.current()) return;
    RV_ITEMS = r.items || [];
    if (!RV_ITEMS.length) { $('review-card').style.display = 'none'; return; }
  } catch (e) { if (opening.current()) alert(e.message); return; }
  RV_IDX = 0; RV_PASS = 0; RV_FAIL = 0;
  go('review');
  renderReviewItem();
}

function renderReviewItem() {
  stopPlay();
  const box = $('review-content');
  if (RV_IDX >= RV_ITEMS.length) { renderReviewDone(); return; }
  const it = RV_ITEMS[RV_IDX];
  const s = it.sentence;
  const hasAudio = !!it.audio_id;
  const srcLabel = { marked: '难点', blind_low: '盲听', retell_stuck: '复述', manual: '手动' };
  box.innerHTML = `
    <div class="card">
      <div class="rv-progress">
        <div class="bar"><i style="width:${RV_ITEMS.length ? ((RV_IDX) / RV_ITEMS.length * 100) : 0}%"></i></div>
        <span>${RV_IDX + 1} / ${RV_ITEMS.length}</span>
      </div>
      <button class="rv-play" id="rv-play-btn" data-act="rv-play"${hasAudio ? '' : ' data-noaudio="1"'}>${hasAudio ? '▶' : '…'}</button>
      <div id="rv-detail" style="display:none">
        <div class="rv-text">${rubyHTML(s.ruby_tokens) || esc(s.text)}</div>
        <div class="rv-zh">${esc(s.translation || '')}</div>
        <div class="rv-meta">${srcLabel[it.source] || it.source} · 间隔 ${it.interval_days} 天 · 错 ${it.error_count} 次</div>
      </div>
      <div class="rv-actions" id="rv-reveal-row" style="display:none">
        <button class="btn ghost" data-act="rv-reveal">显示原文</button>
      </div>
      <div class="rv-actions" id="rv-result-row" style="display:none">
        <button class="btn" data-act="rv-fail">不认识</button>
        <button class="btn accent" data-act="rv-pass">认识</button>
      </div>
      <div style="text-align:center;margin-top:12px">
        <button class="hint" style="background:none;border:none;cursor:pointer;color:var(--ink2);font-size:12px"
          data-act="rv-master">已掌握，移出复习</button>
      </div>
    </div>
    <button class="btn ghost" data-act="home" style="margin-top:8px">返回首页</button>`;
  if (hasAudio) reviewPlayAudio();
  else $('rv-reveal-row').style.display = 'flex';
}

async function reviewPlayAudio() {
  const it = RV_ITEMS[RV_IDX];
  if (!it || !it.audio_id) return;
  const btn = $('rv-play-btn');
  const signal = audioCoordinator.begin();
  try {
    const ended = await audioCoordinator.play(signal, () => audioBlobURL(it.audio_id, signal), {
      ready() {
        if (btn) { btn.classList.add('playing'); btn.textContent = '⏳'; }
      },
    });
    if (ended) $('rv-reveal-row').style.display = 'flex';
  } catch (e) {
    if (!signal.aborted && RV_ITEMS[RV_IDX] === it) $('rv-reveal-row').style.display = 'flex';
  } finally {
    if (btn) { btn.classList.remove('playing'); btn.textContent = '▶'; }
  }
}

function reviewReveal() {
  $('rv-detail').style.display = 'block';
  $('rv-reveal-row').style.display = 'none';
  $('rv-result-row').style.display = 'flex';
}

async function reviewResult(result) {
  if (RV_GRADING) return;
  RV_GRADING = true;
  const it = RV_ITEMS[RV_IDX];
  try {
    await postResult(it, '/reviews/' + it.id + '/result', { result });
    if (it !== RV_ITEMS[RV_IDX] || CUR_SCREEN !== 'review') return;
    if (result === 'pass') RV_PASS++; else RV_FAIL++;
    RV_IDX++;
    renderReviewItem();
  } catch (e) {
    alert(e.message); // 失败留在当前句，可重试
  } finally {
    RV_GRADING = false;
  }
}

async function reviewMaster() {
  const it = RV_ITEMS[RV_IDX];
  if (!confirm('确定将此句标记为已掌握？它不会再出现在复习列表中。')) return;
  try {
    await api('/reviews/' + it.id + '/master', { method: 'POST' });
    if (it !== RV_ITEMS[RV_IDX] || CUR_SCREEN !== 'review') return;
    RV_ITEMS.splice(RV_IDX, 1);
    if (RV_IDX >= RV_ITEMS.length && RV_ITEMS.length === 0) {
      renderReviewDone();
    } else {
      renderReviewItem();
    }
  } catch (e) {
    alert(e.message);
  }
}

function renderReviewDone() {
  const total = RV_PASS + RV_FAIL;
  $('review-content').innerHTML = `
    <div class="card rv-done-card">
      <h2>复习完成</h2>
      <div class="rv-stats">
        <div class="rv-stat pass"><div class="n">${RV_PASS}</div><div class="l">认识</div></div>
        <div class="rv-stat fail"><div class="n">${RV_FAIL}</div><div class="l">不认识</div></div>
        <div class="rv-stat"><div class="n">${total}</div><div class="l">总计</div></div>
      </div>
      <button class="btn accent" data-act="home">返回首页</button>
    </div>`;
}

// ============ 生词库 ============
// 跨课程累积的全部生词（word 表按用户持久）；点词复用用法索引，创建页可从这里选词。
let LIB_WORDS = [];
let LIB_STALE = true;
let LIB_Q = '';
let PICKED = new Set();
let PICK_Q = '';

async function loadLibWords(request) {
  const r = await api('/words/library', request);
  if (!request.current()) return;
  LIB_WORDS = r.items || [];
  LIB_STALE = false;
}

let libCountSeq = 0;
// loadLibCount 首页卡片：生词库数量
async function loadLibCount() {
  const request = ++libCountSeq;
  LIB_STALE = true;
  try {
    const n = await homeCount('/words/library/stats', '/words/library');
    if (request !== libCountSeq) return;
    const d = $('lib-desc');
    if (!n) d.textContent = '还没有生词。提交词单创建课程后，词语会自动累积到这里。';
    else d.textContent = `共 ${n} 词 · 点词可看它的短语与句子，也可选词造新句。`;
  } catch {}
}

async function goLibrary() {
  stopPlay();
  const opening = requests.begin('open');
  try {
    if (LIB_STALE) await loadLibWords(opening);
    if (!opening.current()) return;
  } catch (e) { if (opening.current()) alert(e.message); return; }
  LIB_Q = ''; $('lib-search').value = '';
  renderLibrary();
  go('library');
}

function libSearch(v) { LIB_Q = v.trim(); renderLibrary(); }

function libFilter(list, q) {
  if (!q) return list;
  const s = q.toLowerCase();
  return list.filter(w =>
    (w.surface || '').toLowerCase().includes(s)
    || (w.reading || '').toLowerCase().includes(s)
    || (w.meaning || '').toLowerCase().includes(s));
}

function renderLibrary() {
  const box = $('lib-list'); box.innerHTML = '';
  const words = libFilter(LIB_WORDS, LIB_Q);
  if (!words.length) {
    box.innerHTML = LIB_WORDS.length
      ? `<div class="empty-state">
           <span class="es-ic">${SVG_SEARCH}</span>
           <b>没有匹配「${esc(LIB_Q)}」的词</b>
           <p>换个词面、读音或中文含义再试试。</p>
         </div>`
      : `<div class="empty-state">
           <span class="es-ic">${SVG_BOOKS}</span>
           <b>生词库还是空的</b>
           <p>提交词单创建课程后，词语会自动累积到这里。</p>
         </div>`;
    $('lib-hint').textContent = '';
    return;
  }
  words.forEach(w => {
    const div = document.createElement('div');
    div.className = 'sent wordrow';
    div.innerHTML = `
      <span class="spk">${w.is_key ? '★' : ''}</span>
      <div class="wrap">
        <div class="txt">${rubyWordHTML(w.surface, w.reading)}</div>
        <div class="zh">${esc(w.meaning || '')} ${esc(w.pos || '')} ${wordOriginHTML(w.surface, w.reading)} <span class="lib-meta">· ${w.lesson_count} 课${w.first_seen ? ' · 首见 ' + w.first_seen : ''}</span></div>
      </div>
      <button class="word-speak" title="听单词发音">${SVG_SPEAK}</button>
      <button class="play" title="展开用法">${SVG_CHEV}</button>`;
    div.querySelector('.word-speak').onclick = (e) => { e.stopPropagation(); wsSpeakWord(w.id, e.currentTarget, false, w.reading); };
    div.onclick = () => toggleWordUsage(w, div);
    box.appendChild(div);
  });
  $('lib-hint').textContent = `生词库 · 共 ${LIB_WORDS.length} 词${LIB_Q ? ` · 匹配 ${words.length}` : ''} · 点喇叭听词音 · 点词展开短语与句子`;
}

// openWordPicker 创建页「从生词库选词」：底部弹出选词层，确认后追加到词单输入框
async function openWordPicker() {
  const opening = requests.begin('open');
  try {
    if (LIB_STALE) await loadLibWords(opening);
    if (!opening.current()) return;
  } catch (e) { if (opening.current()) alert(e.message); return; }
  if (!LIB_WORDS.length) {
    alert('生词库是空的。先手动提交一次词单，之后的词都会自动累积进来。');
    return;
  }
  PICKED = new Set(); PICK_Q = '';
  $('picker-search').value = '';
  renderPickerList();
  $('picker-mask').style.display = 'flex';
}
function closePicker() { $('picker-mask').style.display = 'none'; }
function pickerSearch(v) { PICK_Q = v.trim(); renderPickerList(); }

function renderPickerList() {
  const box = $('picker-list'); box.innerHTML = '';
  const words = libFilter(LIB_WORDS, PICK_Q);
  if (!words.length) {
    box.innerHTML = '<p class="hint" style="text-align:center;margin-top:20px">没有匹配的词。</p>';
  }
  words.forEach(w => {
    const div = document.createElement('div');
    div.className = 'pick-row';
    div.innerHTML = `
      <input type="checkbox" ${PICKED.has(w.id) ? 'checked' : ''}>
      <div class="wrap">
        <div class="txt">${esc(w.surface)}${w.reading ? '（' + esc(w.reading) + '）' : ''}</div>
        <div class="zh">${esc(w.meaning || '')} ${esc(w.pos || '')} ${wordOriginHTML(w.surface, w.reading)}</div>
      </div>`;
    div.onclick = () => {
      if (PICKED.has(w.id)) PICKED.delete(w.id); else PICKED.add(w.id);
      div.querySelector('input').checked = PICKED.has(w.id);
      updatePickerOk();
    };
    box.appendChild(div);
  });
  updatePickerOk();
}

function updatePickerOk() {
  $('picker-ok').textContent = PICKED.size ? `加入词单（已选 ${PICKED.size} 词）` : '加入词单';
}

function pickerConfirm() {
  if (PICKED.size) {
    const lines = LIB_WORDS.filter(w => PICKED.has(w.id)).map(w =>
      [w.surface, w.reading || '', w.pos || '', w.meaning || ''].join('｜') + (w.is_key ? ' ★' : ''));
    const ta = $('words-input');
    const cur = ta.value.trim();
    ta.value = (cur ? cur + '\n' : '') + lines.join('\n');
    countWords();
  }
  closePicker();
}

// ============ 背词（词级 SRS）============
// 新学 = 无卡的最旧 20 词；复习 = 有卡未掌握且到期。翻卡：正面词面 →
// 翻面读音/词性/中文 + 例句（可点播）；点词面发单词音（/dev/tts 现场合成）。
let WS_MODE = 'new', WS_ITEMS = [], WS_IDX = 0, WS_PASS = 0, WS_FAIL = 0;
let WS_AUDIO = null; // 背词屏专用音频对象（与句子播放互不干扰）
const WS_VOICE = 'Nanami';

// loadWordStudyStatus 首页背词卡片：新学候选数 + 今日到期数
async function loadWordStudyStatus() {
  try {
    const st = await api('/word-study/status');
    const d = $('wordstudy-desc');
    const nb = $('ws-new-btn'), db = $('ws-due-btn');
    d.textContent = `新学 ${st.fresh} 词待学 · 今日 ${st.due} 词到期`;
    nb.disabled = !st.fresh;
    db.disabled = !st.due;
    db.textContent = st.due ? `复习（${st.due}）` : '复习 · 今日无到期';
    nb.textContent = st.fresh ? `新学（${Math.min(st.fresh, 20)}）` : '新学 · 已全部学过';
  } catch {}
}

// ---- 背词一级模式开关：标准/听力 两档（口语位预留、首版不显示），记住上次选择 ----
let WS_QUIZ_MODE = localStorage.getItem('ts_ws_mode') === 'listening' ? 'listening' : 'standard';
let WS_HINT_USED = false; // 本卡是否点开了语境提示（弱通过计分用）
let WS_GRADING = false;   // 作答提交中：挡住连点/回车+按钮双触发

function wsSetMode(m) {
  if (m === WS_QUIZ_MODE) return;
  WS_QUIZ_MODE = m;
  localStorage.setItem('ts_ws_mode', m);
  wsRestart(true); // 换通道=换题型池，进度与对错保留
}

// WS_SRC 会话来源：new/due 走记忆卡池，dir 走生词本目录整版
let WS_SRC = { kind: 'new' };
let WS_DONE = new Set(); // 本会话已计分的词 id：切模式不重复答
let WS_WRONG = new Map(); // 本轮答错的词 id→词条：结束页「再测错词」用
let WS_PRACTICE = false;  // 当前这一轮是错题重测：只练不落库

async function wsLoadItems(request) {
  const path = WS_SRC.kind === 'dir'
    ? '/word-study/dir/' + WS_SRC.id + '/quiz?mode=' + WS_QUIZ_MODE
    : '/word-study/' + WS_SRC.kind + '?mode=' + WS_QUIZ_MODE;
  const r = await api(path, request);
  return r.words || [];
}

async function wsRestart(keepProgress) {
  const from = keepProgress ? WS_IDX : 0;
  const pass = keepProgress ? WS_PASS : 0;
  const fail = keepProgress ? WS_FAIL : 0;
  if (!keepProgress) {
    WS_DONE = new Set();
    WS_WRONG = new Map();
    WS_PRACTICE = false;
  }
  const request = requests.begin('open');
  try {
    WS_ITEMS = await wsLoadItems(request);
  } catch (e) { if (request.current()) alert(e.message); return; }
  if (!WS_ITEMS.length) {
    alert(WS_SRC.kind === 'new' ? '没有待学的新词了。'
      : WS_SRC.kind === 'due' ? '今日没有到期的复习词。' : '这个目录没有可测的词。');
    return;
  }
  // 切模式只换题型不换进度：位置/对错保留，已答过的词跳过不重复计分
  WS_PASS = pass; WS_FAIL = fail;
  WS_IDX = wsNextUndone(Math.min(from, WS_ITEMS.length - 1));
  go('wordstudy');
  renderWordStudyItem();
  // 入场即播一次题面音频，行为与「下一词」一致（入口点击仍在手势窗口内）
  wsAutoPlayFront();
}

// wsNextUndone 从 i 起找第一个本会话没答过的词；全答完返回 items.length
function wsNextUndone(i) {
  while (i < WS_ITEMS.length && WS_DONE.has(WS_ITEMS[i].id)) i++;
  return i;
}

// nbStartTest 生词本目录横条「测」：本目录全部词一次过完，成绩照进记忆卡排期。
// 用户要的就是"句子挖空测"，入口直接落到听力档（seg 仍可切回标准）。
async function nbStartTest() {
  if (!NB_CURDIR) { toast('先选择目录'); return; }
  WS_QUIZ_MODE = 'listening';
  localStorage.setItem('ts_ws_mode', WS_QUIZ_MODE);
  WS_MODE = 'dir';
  WS_SRC = { kind: 'dir', id: NB_CURDIR };
  await wsRestart(false);
}

function wsSegBar() {
  const b = (m, label) => `<button class="${WS_QUIZ_MODE === m ? 'on' : ''}" data-act="ws-seg" data-arg="${m}">${label}</button>`;
  return `<div class="ws-seg">${b('standard', '标准')}${b('listening', '听力')}</div>`;
}

async function goWordStudy(mode) {
  WS_MODE = mode;
  WS_SRC = { kind: mode };
  await wsRestart(false);
}

function wsStopAudio() {
  stopPlay();
  if (WS_AUDIO) { WS_AUDIO.pause(); WS_AUDIO = null; }
  clipStopAll();
}

async function playWordAudio(btn, load, { prefix, cacheKey, retry, tag, alt, audible } = {}) {
  wsStopAudio();
  const signal = audioCoordinator.begin();
  markBtnBusy(btn);
  if (btn) btn._play = signal;
  try {
    return await audioCoordinator.play(signal, load, {
      start: playUnlock, alt,
      ready(a) {
        WS_AUDIO = a;
        if (audible) a.addEventListener('timeupdate', () => {
          if (!signal.aborted && !a.muted && a.currentTime > 0) audible();
        });
        if (retry) setTimeout(() => {
          if (!signal.aborted && WS_AUDIO === a && !a.paused && a.currentTime < 0.05) {
            wsStopAudio();
            idbDel(cacheKey);
            retry();
          }
        }, 800);
        if (tag) setTimeout(() => { if (!signal.aborted) wsAudioDbg(a, tag); }, 900);
      },
    });
  } catch (e) {
    if (!signal.aborted && prefix) {
      if (alt) toast('原声播放失败');
      else toast((e.message === '音频解码错误' ? '播放失败：' : prefix) + e.message);
    }
  } finally {
    if (!signal.aborted) WS_AUDIO = null;
    if (btn?._play === signal) restoreBtnIcon(btn);
  }
}

function wsSpeakWord(wordId, btn, retry, reading) {
  return playWordAudio(btn, signal => wordAudioBlobURL(wordId, reading, false, signal), {
    prefix: '词音失败：', tag: '词', cacheKey: wordAudioKey(wordId, reading),
    retry: !retry && (() => wsSpeakWord(wordId, btn, true, reading)),
  });
}

function wsPlaySentence(it, btn) {
  return playWordAudio(btn, async signal => {
    let audioId = it.audio_id;
    if (!audioId) {
      const r = await api('/audio/synthesize', {
        signal, method: 'POST',
        body: JSON.stringify({ sentence_id: it.sentence_id, voice: WS_VOICE, rate: 1.0 }),
      });
      audioId = r.audio_id;
    }
    return audioBlobURL(audioId, signal);
  });
}

// wsTokensHTML 挖空句逐 token 渲染：空白 token 不带振假名（注音即答案）；
// withInput 时空白直接是输入框（用户要求输入框长在空格位置上）
function wsTokensHTML(q, withInput) {
  return (q.tokens || []).map(t => t.blank
    ? (withInput
      ? '<input class="ws-inline-in" id="ws-type-in" maxlength="24" autocomplete="off" aria-label="输入空格里的词">'
      : '<span class="ws-blank">＿＿＿</span>')
    : rubyWordHTML(t.text, t.reading)).join('');
}

// 揭晓面把空白填回并高亮目标词
function wsTokensFullHTML(q, w) {
  const fill = q.blank_text || w.surface;
  return (q.tokens || []).map(t => t.blank
    ? `<span class="ws-answord">${esc(fill)}</span>`
    : rubyWordHTML(t.text, t.reading)).join('');
}

function wsOptsHTML(q) {
  return `<div class="ws-opts">${(q.options || []).map((o, i) =>
    `<button class="btn ghost ws-opt" data-i="${i}">${esc(o)}</button>`).join('')}</div>`;
}

// wsPlayQuizSent 挖空卡句子音：课程句走 audio_asset，生词本句走 /audio/say 文本缓存
async function wsPlayQuizSent(btn) {
  const w = WS_ITEMS[WS_IDX];
  const q = w && w.quiz;
  if (!q || !q.audio) return;
  if (q.audio.kind === 'say') return sayAudio(q.audio.text, btn, false, q.audio.ruby);
  return playWordAudio(btn, signal => q.audio.kind === 'url' ? q.audio.url : audioBlobURL(q.audio.id, signal),
    { prefix: '句子播放失败：', alt: q.audio.alt });
}

function wsPrefetchWord(wordId, reading) { wordAudioBlobURL(wordId, reading, true).catch(() => {}); }

// wsPrefetchSent 渲染时只预热音频缓存不播放：无手势的自动播在安卓上易被静音卡死，
// 预热后用户点 🎧 走本地缓存，play() 落在点击手势内，声音才出得来
async function wsPrefetchSent() {
  const q = WS_ITEMS[WS_IDX] && WS_ITEMS[WS_IDX].quiz;
  if (!q || !q.audio) return;
  try {
    if (q.audio.kind === 'say') {
      // 与 🎧 的 sayAudio 同键同注音预热，预热命中才有意义
      URL.revokeObjectURL(await sayBlobURL(q.audio.text, undefined, q.audio.ruby));
    } else if (q.audio.kind === 'asset') {
      audioCoordinator.release(await audioBlobURL(q.audio.id));
    }
  } catch (e) { /* 预热失败不碍事，点 🎧 时再取并会报错 */ }
}

function wsFrontQuiz(w) {
  const q = w.quiz;
  const play = `<button class="ws-mini ws-playbtn" data-act="ws-sent" title="播放句子">${SVG_HEADPHONES}</button>` +
    (q.audio && q.audio.kind === 'url' ? '<span class="ws-origin">原声</span>' : '');
  const hint = q.hint != null
    ? `<details class="ws-hint"><summary>显示中文语境提示</summary><p>${esc(q.hint)}</p></details>`
    : '';
  if (q.type === 'pick_mean') {
    return `<div class="ws-word-line"><span class="ws-word-txt">${esc(w.surface)}</span>` +
      `<button class="ws-mini" data-act="ws-speak" data-arg="${w.id}" data-ver="${escAttr(w.reading || '')}" title="听单词发音">${SVG_SPEAK}</button></div>
      <p class="hint">看词选义：它的中文意思是？</p>${wsOptsHTML(q)}`;
  }
  if (q.type === 'hear_mean') {
    return `<div class="ws-word-line"><button class="ws-mini" data-act="ws-speak" data-arg="${w.id}" data-ver="${escAttr(w.reading || '')}" title="听单词发音">${SVG_SPEAK}</button></div>
      <p class="hint">听词选义：听音选中文意思</p>${wsOptsHTML(q)}`;
  }
  if (q.type === 'cloze_pick') {
    return `<div class="ws-word-line">${play}</div>
      <div class="ws-cloze">${wsTokensHTML(q)}</div>${hint}
      <p class="hint">听句选词：空格里是哪个词？</p>${wsOptsHTML(q)}`;
  }
  return `<div class="ws-word-line">${play}</div>
    <div class="ws-cloze">${wsTokensHTML(q, true)}</div>${hint}
    <p class="hint">听句写词：在空格里直接输入（假名或汉字均可），回车或点确认</p>
    <div class="ws-type-confirm"><button class="btn ghost" data-act="ws-type">确认</button></div>`;
}

function wsFrontFlip(w) {
  return `<div class="ws-word-line">
      <span class="ws-word-txt">${esc(w.surface)}</span>
      <button class="ws-mini" data-act="ws-speak" data-arg="${w.id}" data-ver="${escAttr(w.reading || '')}" title="听单词发音">${SVG_SPEAK}</button>
    </div>
    <p class="hint">回想它的读音和意思，然后翻面</p>
    <button class="btn accent ws-flip-btn" data-act="ws-flip">翻面</button>`;
}

function wsBackFlipHTML(w) {
  return `<div class="ws-word-line">
      ${rubyWordHTML(w.surface, w.reading)}
      <button class="ws-mini" data-act="ws-speak" data-arg="${w.id}" data-ver="${escAttr(w.reading || '')}" title="听单词发音">${SVG_SPEAK}</button>
    </div>
    <div class="ws-meaning">${esc(w.meaning || '')} <span class="lib-meta">${esc(w.pos || '')}${w.is_key ? ' · ★重点' : ''}</span> ${wordOriginHTML(w.surface, w.reading)}</div>
    ${w.interval_days ? `<div class="rv-meta">间隔 ${w.interval_days} 天 · 错 ${w.error_count} 次</div>` : '<div class="rv-meta">首次学习</div>'}
    <div id="ws-hook"></div>
    <div id="ws-clips"></div>
    <div id="ws-usage"><p class="hint">加载例句…</p></div>
    <div id="ws-nb"></div>
    <div class="ws-oral-row"><button class="btn ghost" data-act="ws-oral">${SVG_MIC} 用它说一句</button></div>
    <div class="rv-actions">
      <button class="btn" data-act="ws-fail">不认识</button>
      <button class="btn accent" data-act="ws-pass">认识</button>
    </div>`;
}

// 揭晓面两层：词释义第一层、句子翻译第二层；提示使用留痕
function wsBackQuizHTML(w, ok, chosen) {
  const q = w.quiz;
  let mark = '';
  if (q.type === 'pick_mean' || q.type === 'cloze_pick') {
    mark = `<div class="ws-opts">${q.options.map((o, i) => {
      let cls = 'btn ghost ws-opt';
      if (i === q.answer) cls += ' right'; else if (i === chosen) cls += ' wrong';
      return `<button class="${cls}" disabled>${esc(o)}</button>`; }).join('')}</div>`;
  } else if (q.type === 'cloze_type') {
    mark = `<p class="ws-ans ${ok ? 'ok' : 'no'}">你的输入：${esc(chosen || '（空）')}　正解：${esc(q.blank_text || w.surface)}</p>`;
  }
  return `<div class="ws-mark ${ok ? 'ok' : 'no'}">${ok ? '答对了' : '答错了'}</div>
    <div class="ws-word-line">
      ${rubyWordHTML(w.surface, w.reading)}
      <button class="ws-mini" data-act="ws-speak" data-arg="${w.id}" data-ver="${escAttr(w.reading || '')}" title="听单词发音">${SVG_SPEAK}</button>
      ${q.audio ? `<button class="ws-mini" data-act="ws-sent" title="听整句">${SVG_HEADPHONES}</button>` : ''}
    </div>
    <div class="ws-meaning">${esc(w.meaning || '')} <span class="lib-meta">${esc(w.pos || '')}${w.is_key ? ' · ★重点' : ''}</span> ${wordOriginHTML(w.surface, w.reading)}</div>
    ${q.tokens ? `<div class="ws-sent-row">
      <div class="ws-cloze ws-cloze-full">${wsTokensFullHTML(q, w)}</div>
      <button class="ai-ask ws-ask" title="就这句问 AI">问AI</button>
    </div>` : ''}
    ${q.trans ? `<div class="ws-trans">句子翻译：${esc(q.trans)}</div>` : ''}
    ${q.audio && q.audio.kind === 'url' ? '<div class="ws-src-tag">原声例句</div>' : ''}
    <div id="ws-hook"></div>
    <div id="ws-clips"></div>
    ${WS_HINT_USED ? '<div class="rv-meta">本次使用了语境提示（弱通过：间隔不增长）</div>' : ''}
    ${w.interval_days ? `<div class="rv-meta">间隔 ${w.interval_days} 天 · 错 ${w.error_count} 次</div>` : '<div class="rv-meta">首次学习</div>'}
    ${mark}
    <div class="ws-oral-row"><button class="btn ghost" data-act="ws-oral">${SVG_MIC} 用它说一句</button></div>
    <div class="rv-actions"><button class="btn accent" data-act="ws-next">下一词</button></div>`;
}

// wsQuizSentence 揭晓面整句还原成问AI上下文：空白 token 填回正解并带目标词读音，
// 供「就这句问 AI」复用例句对话链路（历史按句子文本归并）。
function wsQuizSentence(w) {
  const q = w.quiz || {};
  const fill = q.blank_text || w.surface;
  const ruby = (q.tokens || []).map(t =>
    t.blank ? [fill, w.reading || null] : [t.text, t.reading || null]);
  return {
    text: ruby.map(p => p[0]).join(''),
    ruby_tokens: ruby,
    translation: q.trans || '',
  };
}

function renderWordStudyItem() {
  WS_GRADING = false;
  wsStopAudio();
  const box = $('wordstudy-content');
  if (WS_IDX >= WS_ITEMS.length) { renderWordStudyDone(); return; }
  WS_HINT_USED = false;
  const w = WS_ITEMS[WS_IDX];
  const total = WS_ITEMS.length;
  const q = w.quiz;
  const isQuiz = q && q.type !== 'flip';
  box.innerHTML = `
    ${wsSegBar()}
    <div class="card">
      <div class="rv-progress">
        <div class="bar"><i style="width:${(WS_IDX / total * 100)}%"></i></div>
        <span>${WS_IDX + 1} / ${total}</span>
      </div>
      <div class="ws-front" id="ws-front">${isQuiz ? wsFrontQuiz(w) : wsFrontFlip(w)}</div>
      <div class="ws-back" id="ws-back" style="display:none"></div>
      <div id="ws-dbg" class="hint" style="margin-top:6px"></div>
    </div>
    <button class="ws-quit" data-act="ws-quit">← 返回首页</button>`;
  if (!isQuiz) return;
  box.querySelectorAll('.ws-opt').forEach(b => { b.onclick = () => wsPick(+b.dataset.i); });
  const inp = $('ws-type-in');
  if (inp) onInputKeys(inp, wsTypeConfirm);
  // 渲染时预热题面音频缓存；入场与「下一词」由 wsAutoPlayFront 播一次，
  // 自动播失败（无手势被拦）时用户点 🎧 走已预热缓存
  if (q.type === 'hear_mean') wsPrefetchWord(w.id, w.reading);
  if (q.type === 'cloze_pick' || q.type === 'cloze_type') wsPrefetchSent();
}

// wsFlip 翻面（原翻面卡）：显示读音释义 + 拉取该词的例句/短语
async function wsFlip() {
  $('ws-front').style.display = 'none';
  const back = $('ws-back');
  back.style.display = 'block';
  back.innerHTML = wsBackFlipHTML(WS_ITEMS[WS_IDX]);
  const w = WS_ITEMS[WS_IDX];
  wsHookInit(w);
  loadWordClips(w, $('ws-clips'), { title: '原声助记' });
  const box = $('ws-usage');
  try {
    const u = await api('/words/' + w.id + '/usage');
    const items = u.items || [];
    if (!items.length) { box.innerHTML = '<p class="hint">该词暂无课程关联句子。</p>'; }
    else {
      box.innerHTML = '<div class="usage-head">它的短语与句子（点播）</div>';
      items.slice(0, 4).forEach(x => {
        const row = document.createElement('div');
        row.className = 'sent usage-sent';
        row.innerHTML = `
          <span class="spk">${x.type === 'phrases' ? '短' : '句'}</span>
          <div class="wrap"><div class="txt">${rubyHTML(x.ruby_tokens) || esc(x.text)}</div>
          <div class="zh">${esc(x.translation || '')}</div></div>
          <button class="play ${x.audio_id ? 'has' : ''}">${x.audio_id ? '▶' : '…'}</button>`;
        row.querySelector('.play').onclick = (e) => { e.stopPropagation(); wsPlaySentence(x, e.target); };
        box.appendChild(row);
      });
    }
  } catch (e) {
    box.innerHTML = '<p class="hint">例句加载失败：' + esc(e.message) + '</p>';
  }
  // 生词本绑定例句（梁爽讲义等导入源）
  if (w !== WS_ITEMS[WS_IDX]) return;
  const nb = $('ws-nb');
  try {
    const r = await api('/word-study/' + w.id + '/sentences');
    const its = r.items || [];
    if (its.length) {
      nb.innerHTML = '<div class="usage-head">生词本例句</div>';
      its.slice(0, 4).forEach(x => {
        const row = document.createElement('div');
        row.className = 'sent usage-sent';
        row.innerHTML = `
          <span class="spk">${x.src === 'llm' ? '补' : '本'}</span>
          <div class="wrap"><div class="txt">${rubyHTML(x.ruby_tokens) || esc(x.text)}</div>
          <div class="zh">${esc(x.translation || '')}</div></div>`;
        nb.appendChild(row);
      });
    } else nb.innerHTML = '';
  } catch { nb.innerHTML = ''; }
}

// wsGrade 只提交不翻页；hint_used 让服务端走弱通过。
// 错题重测轮只练不落库：不动复习排期，也不记错次。
async function wsGrade(result) {
  const w = WS_ITEMS[WS_IDX];
  if (!WS_PRACTICE) {
    await postResult(w, '/word-study/' + w.id + '/result', {
      result, hint_used: WS_HINT_USED,
      sent_key: (w.quiz && w.quiz.sent_key) || '',
    });
  }
  if (w !== WS_ITEMS[WS_IDX]) return;
  WS_DONE.add(w.id);
  if (result === 'pass') {
    WS_PASS++;
    WS_WRONG.delete(w.id);
  } else {
    WS_FAIL++;
    WS_WRONG.set(w.id, w);
  }
}

function wsShowReview(w, ok, chosen) {
  $('ws-front').style.display = 'none';
  const back = $('ws-back');
  back.style.display = 'block';
  back.innerHTML = wsBackQuizHTML(w, ok, chosen);
  const ask = back.querySelector('.ws-ask');
  if (ask) ask.onclick = (e) => { e.stopPropagation(); openAiAsk(wsQuizSentence(w), w); };
  wsHookInit(w);
  loadWordClips(w, $('ws-clips'), { title: '原声助记' });
}

// ===== 记忆钩子：错满 2 次的词自动生成，其余按需点开；服务端按词缓存 =====
const WS_HOOK_CACHE = new Map();
const WS_HOOK_FAILED = new Set();
const WS_HOOK_LOADING = new Set();

function wsHookInit(w) {
  const box = document.getElementById('ws-hook');
  if (!box || !w) return;
  const got = WS_HOOK_CACHE.get(w.id);
  if (got) { wsHookRender(box, got); return; }
  if (WS_HOOK_LOADING.has(w.id)) { box.innerHTML = '<div class="ws-hook-load">正在生成记忆钩子…</div>'; return; }
  if ((w.error_count || 0) >= 2 && !WS_HOOK_FAILED.has(w.id)) { wsLoadHook(w, false); return; }
  wsHookLink(box, WS_HOOK_FAILED.has(w.id) ? '钩子暂时生成不了' : '');
}

function wsHookLink(box, extra) {
  box.innerHTML = `<div class="ws-hook-idle">${extra ? esc(extra) + ' · ' : ''}<button class="ws-hook-link" data-act="ws-hook">记不住？生成记忆钩子</button></div>`;
}

async function wsLoadHook(w, manual) {
  if (!w || WS_HOOK_LOADING.has(w.id)) return;
  const box = document.getElementById('ws-hook');
  if (!box) return;
  WS_HOOK_FAILED.delete(w.id);
  WS_HOOK_LOADING.add(w.id);
  box.innerHTML = '<div class="ws-hook-load">正在生成记忆钩子…</div>';
  try {
    const r = await api('/words/' + w.id + '/hook' + (manual ? '' : '?auto=1'));
    if (!r || r.available === false) { wsHookLink(box, ''); return; }
    WS_HOOK_CACHE.set(w.id, r);
    wsHookRender(box, r);
  } catch (e) {
    WS_HOOK_FAILED.add(w.id);
    wsHookLink(box, '钩子暂时生成不了，点此重试');
  } finally {
    WS_HOOK_LOADING.delete(w.id);
  }
}

function wsHookRender(box, r) {
  const kanji = (r.kanji || []).slice(0, 4).map(k =>
    `<span class="ws-hook-k"><b>${esc(k.char)}</b><i>${esc(k.reading)}</i><em>${esc(k.hint)}</em></span>`).join('');
  box.innerHTML = `<div class="ws-hook">
    <div class="ws-hook-head"><span>记忆钩子</span><span class="ws-hook-tag">${esc(r.notice || '')}</span></div>
    <div class="ws-hook-mn">${esc(r.mnemonic || '')}</div>
    ${r.structure ? `<div class="ws-hook-st">${esc(r.structure)}</div>` : ''}
    ${kanji ? `<div class="ws-hook-kanji">${kanji}</div>` : ''}
  </div>`;
}

// ===== 口头造句：录音 → 16k 单声道 WAV → 服务端 STT → 关键词命中 =====
const ORAL = { cfg: null, stream: null, rec: null, chunks: [], timer: 0, tick: 0, t0: 0 };

function oralOpen(cfg) {
  oralClose();
  ORAL.cfg = cfg || {};
  wsStopAudio();
  if (REC_AUDIO) { try { REC_AUDIO.pause(); } catch (e) {} }
  const mask = document.createElement('div');
  mask.id = 'oral-mask';
  mask.className = 'oral-mask';
  mask.innerHTML = `<div class="oral-card" role="dialog" aria-modal="true" aria-label="口头造句">
    <div class="oral-head"><b>${esc(ORAL.cfg.title || '口头造句')}</b><button class="oral-x" id="oral-x" title="关闭" aria-label="关闭">×</button></div>
    <div class="oral-prompt">${esc(ORAL.cfg.prompt || '')}</div>
    ${ORAL.cfg.hint ? `<div class="oral-hint">${esc(ORAL.cfg.hint)}</div>` : ''}
    <div class="oral-state" id="oral-state">点麦克风开始，最多录 15 秒</div>
    <div class="oral-actions"><button class="oral-mic" id="oral-mic" title="开始录音" aria-label="开始录音">${SVG_MIC}</button></div>
    <div class="oral-text" id="oral-text" style="display:none"></div>
    <div class="oral-hits" id="oral-hits" style="display:none"></div>
    ${ORAL.cfg.refHTML ? `<div class="oral-ref" id="oral-ref" style="display:none"><div class="oral-ref-label">参考说法</div>${ORAL.cfg.refHTML}</div>` : ''}
    <div class="oral-priv">录音只用于本次语音识别，服务器不保存。</div>
  </div>`;
  document.body.appendChild(mask);
  mask.addEventListener('click', e => { if (e.target === mask) oralClose(); });
  $('oral-x').onclick = oralClose;
  $('oral-mic').onclick = () => {
    if (ORAL.rec && ORAL.rec.state === 'recording') oralStop();
    else oralStart();
  };
}

function oralClose() {
  clearTimeout(ORAL.timer); ORAL.timer = 0;
  clearInterval(ORAL.tick); ORAL.tick = 0;
  const rec = ORAL.rec;
  ORAL.rec = null;
  if (rec && rec.state !== 'inactive') {
    rec.onstop = null;
    try { rec.stop(); } catch (e) {}
  }
  oralRelease();
  ORAL.cfg = null;
  const m = document.getElementById('oral-mask');
  if (m) m.remove();
}

function oralRelease() {
  if (!ORAL.stream) return;
  ORAL.stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
  ORAL.stream = null;
}

function oralMicSet(mode) {
  const mic = $('oral-mic');
  if (!mic) return;
  const label = mode === 'rec' ? '停止并判定' : mode === 'busy' ? '识别中' : '开始录音';
  mic.classList.toggle('on', mode === 'rec');
  mic.disabled = mode === 'busy';
  mic.title = label;
  mic.setAttribute('aria-label', label);
}

function oralStart() {
  const st = $('oral-state');
  const config = ORAL.cfg;
  if (!ORAL.cfg || !st) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    st.textContent = '当前浏览器不支持录音，请用 Chrome / Edge 打开。';
    return;
  }
  oralMicSet('busy');
  st.classList.remove('on');
  st.textContent = '正在打开麦克风…';
  navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
    .then(stream => {
      if (ORAL.cfg !== config) { stream.getTracks().forEach(t => t.stop()); return; }
      ORAL.stream = stream;
      const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const mime = types.find(m => window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      ORAL.rec = rec;
      ORAL.chunks = [];
      rec.ondataavailable = e => { if (e.data && e.data.size) ORAL.chunks.push(e.data); };
      rec.onstop = () => { if (ORAL.rec === rec) oralFinish(); };
      rec.start(250);
      ORAL.t0 = Date.now();
      oralMicSet('rec');
      st.classList.add('on');
      st.textContent = '正在听… 0.0s / 15s';
      ORAL.tick = setInterval(() => {
        if (!st) return;
        const s = Math.min(15, (Date.now() - ORAL.t0) / 1000);
        st.textContent = `正在听… ${s.toFixed(1)}s / 15s`;
      }, 200);
      ORAL.timer = setTimeout(oralStop, 15000);
    })
    .catch(err => {
      oralMicSet('idle');
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      st.textContent = denied
        ? '麦克风权限被拒绝：点地址栏的麦克风图标允许后重试。'
        : '录音启动失败：' + ((err && err.message) || '未知错误');
    });
}

function oralStop() {
  clearTimeout(ORAL.timer); ORAL.timer = 0;
  clearInterval(ORAL.tick); ORAL.tick = 0;
  const rec = ORAL.rec;
  if (!rec || rec.state === 'inactive') return;
  const st = $('oral-state');
  if (st) { st.classList.remove('on'); st.textContent = '识别中…'; }
  oralMicSet('busy');
  try { rec.stop(); } catch (e) { oralFinish(); }
}

async function oralFinish() {
  const rec = ORAL.rec;
  ORAL.rec = null;
  oralRelease();
  const st = $('oral-state');
  if (!st) return;
  const chunks = ORAL.chunks;
  ORAL.chunks = [];
  if (!chunks.length) {
    st.textContent = '没录到声音，点麦克风再试一次。';
    oralMicSet('idle');
    oralRevealRef();
    return;
  }
  try {
    const wav = await oralWav(new Blob(chunks, { type: (rec && rec.mimeType) || 'audio/webm' }));
    const r = await fetchAuth('/api/v1/speech/recognize', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wav,
    });
    const b = await r.json().catch(() => ({}));
    if (!st.isConnected) return;
    if (!r.ok) throw new Error((b && b.error && b.error.message) || ('HTTP ' + r.status));
    const text = String(b.text || '').trim();
    if (!text) {
      st.textContent = /Silence|Timeout/i.test(b.status || '')
        ? '没听到声音，点麦克风再试一次。'
        : '没听清，再说一次（离麦克风近一点、背景音小一点）。';
      oralMicSet('idle');
      oralRevealRef();
      return;
    }
    st.textContent = '识别完成';
    oralMicSet('idle');
    oralShowResult(text);
  } catch (e) {
    st.classList.remove('on');
    st.textContent = '识别失败：' + ((e && e.message) || '请稍后再试');
    oralMicSet('idle');
    oralRevealRef();
  }
}

// oralWav 浏览器录音转 16kHz 单声道 16bit WAV（Azure STT 只吃这个格式）
async function oralWav(blob) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error('浏览器不支持音频处理');
  const ac = new AC();
  try {
    const buf = await ac.decodeAudioData(await blob.arrayBuffer());
    const rate = 16000;
    const frames = Math.min(Math.ceil(buf.duration * rate), rate * 15);
    const pcm = new Int16Array(frames);
    const chs = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
    const ratio = buf.sampleRate / rate;
    for (let i = 0; i < frames; i++) {
      const pos = i * ratio;
      const i0 = Math.min(Math.floor(pos), buf.length - 1);
      const i1 = Math.min(i0 + 1, buf.length - 1);
      const fr = pos - i0;
      let v = 0;
      for (let c = 0; c < chs.length; c++) v += chs[c][i0] + (chs[c][i1] - chs[c][i0]) * fr;
      v /= chs.length || 1;
      pcm[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)));
    }
    return oralWavBytes(pcm, rate);
  } finally {
    ac.close().catch(() => {});
  }
}

function oralWavBytes(pcm, rate) {
  const ab = new ArrayBuffer(44 + pcm.length * 2);
  const dv = new DataView(ab);
  const wr = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
  wr(0, 'RIFF'); dv.setUint32(4, 36 + pcm.length * 2, true); wr(8, 'WAVE');
  wr(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true); dv.setUint32(24, rate, true);
  dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  wr(36, 'data'); dv.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) dv.setInt16(44 + i * 2, pcm[i], true);
  return ab;
}

function oralRevealRef() {
  const ref = $('oral-ref');
  if (ref) ref.style.display = '';
}

function oralShowResult(text) {
  const cfg = ORAL.cfg || {};
  const t = $('oral-text');
  if (t) { t.style.display = ''; t.textContent = text; }
  const groups = cfg.groups || [];
  const norm = recNorm(text);
  const hits = groups.map(g => g.some(k => k && norm.includes(recNorm(k))));
  const n = hits.filter(Boolean).length;
  const h = $('oral-hits');
  if (h && groups.length) {
    h.style.display = '';
    if (groups.length === 1) {
      h.className = 'oral-hits ' + (n ? 'ok' : 'no');
      h.textContent = n ? `用上了「${groups[0][0]}」` : `没听到「${groups[0][0]}」，再试一次`;
    } else {
      h.className = 'oral-hits ' + (n === groups.length ? 'ok' : n ? 'mid' : 'no');
      h.textContent = `关键词命中 ${n} / ${groups.length}`;
    }
  }
  oralRevealRef();
}

// oralKanaCore 从语法形态里取可判定的假名核心（Vてしまう → てしまう）
function oralKanaCore(pat) {
  const s = String(pat || '').replace(/[A-Za-zＡ-Ｚａ-ｚ0-9０-９]+/g, '');
  const runs = s.match(/[\u3041-\u30ff\u4e00-\u9fff々]+/g) || [];
  runs.sort((a, b) => b.length - a.length);
  return runs[0] || '';
}

function wsOral() {
  const w = WS_ITEMS[WS_IDX];
  if (!w) return;
  const q = w.quiz || {};
  let ref = '';
  if (q.tokens && q.tokens.length) {
    ref = `<div class="oral-ref-jp">${wsTokensFullHTML(q, w)}</div>` +
      (q.trans ? `<div class="oral-ref-zh">${esc(q.trans)}</div>` : '');
  }
  const keys = [w.surface, w.reading || ''].filter(Boolean);
  oralOpen({
    title: '用它说一句',
    prompt: `用「${w.surface}」说一句日语`,
    hint: w.meaning ? `词义：${w.meaning}` : '',
    groups: keys.length ? [keys] : [],
    refHTML: ref,
  });
}

// wsAutoPlayFront 题面出现后主动播一次音频：听力题播句子，其余播单词。
// 入场（新学/复习/目录测/切模式）与「下一词」都调用；无手势时 playUnlock 兜底。
function wsAutoPlayFront() {
  if (WS_IDX >= WS_ITEMS.length) return;
  const it = WS_ITEMS[WS_IDX];
  const q = it.quiz;
  const front = $('ws-front');
  if (q && (q.type === 'cloze_pick' || q.type === 'cloze_type')) {
    if (q.audio) wsPlayQuizSent(front.querySelector('.ws-playbtn'));
    return;
  }
  wsSpeakWord(it.id, front.querySelector('[data-act="ws-speak"]'), false, it.reading);
}

function wsNext() { WS_IDX = wsNextUndone(WS_IDX + 1); renderWordStudyItem(); wsAutoPlayFront(); }

// 揭晓面回车进入下一词；输入框回车已由 ws-type-in 自行提交，这里跳过输入框和
// 可见的按钮/链接（留给原生激活），避免焦点在控件上时一次回车既激活又跳词。
// 选项按钮随题面隐藏后仍可能保留焦点（Chrome 不因 display:none 立即 blur），
// 这种已不可见的控件不算数，否则选答题揭晓后回车没反应。
document.addEventListener('keydown', e => {
  if (CUR_SCREEN !== 'wordstudy') return;
  if (e.key !== 'Enter' || e.repeat || skipShortcut(e)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t && /^(BUTTON|A)$/.test(t.tagName || '') && t.getClientRects().length) return;
  if (!document.querySelector('#ws-back [data-act="ws-next"]')) return;
  e.preventDefault();
  wsNext();
});

// 选择题键盘：A—D 选答案（听写输入框里不拦截，保证能正常输入）
document.addEventListener('keydown', e => {
  if (CUR_SCREEN !== 'wordstudy') return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (skipShortcut(e)) return;
  const opts = document.querySelectorAll('#ws-front .ws-opt:not(:disabled)');
  if (!opts.length) return;
  const k = 'abcd'.indexOf(String(e.key).toLowerCase());
  if (k < 0 || k >= opts.length) return;
  e.preventDefault();
  wsPick(k);
});

async function wsPick(i) {
  if (WS_GRADING) return; // 连点防护：一次作答只提交一次
  WS_GRADING = true;
  const w = WS_ITEMS[WS_IDX];
  const ok = i === w.quiz.answer;
  document.querySelectorAll('#ws-front .ws-opt').forEach(b => { b.disabled = true; });
  try { await wsGrade(ok ? 'pass' : 'fail'); } catch (e) {
    document.querySelectorAll('#ws-front .ws-opt').forEach(b => { b.disabled = false; });
    WS_GRADING = false;
    alert(e.message);
    return;
  }
  if (w !== WS_ITEMS[WS_IDX]) return;
  wsShowReview(w, ok, i);
  WS_GRADING = false;
}

function wsNorm(s) { return (s || '').replace(/\s+/g, ''); }

async function wsTypeConfirm() {
  if (WS_GRADING) return;
  const inp = $('ws-type-in');
  if (!inp) return;
  WS_GRADING = true;
  const v = inp.value;
  const w = WS_ITEMS[WS_IDX];
  const acc = (w.quiz && w.quiz.accept && w.quiz.accept.length) ? w.quiz.accept : [w.surface, w.reading || ''];
  const ok = acc.some(x => wsNorm(v) === wsNorm(x));
  inp.disabled = true;
  try { await wsGrade(ok ? 'pass' : 'fail'); } catch (e) { inp.disabled = false; WS_GRADING = false; alert(e.message); return; }
  if (w !== WS_ITEMS[WS_IDX]) return;
  wsShowReview(w, ok, v);
  WS_GRADING = false;
}

async function wsResult(result) {
  if (WS_GRADING) return;
  WS_GRADING = true;
  const w = WS_ITEMS[WS_IDX];
  try { await wsGrade(result); } catch (e) { WS_GRADING = false; alert(e.message); return; }
  if (w !== WS_ITEMS[WS_IDX]) return;
  WS_IDX++;
  renderWordStudyItem();
  WS_GRADING = false;
}

function wsQuit() {
  wsStopAudio();
  loadHome(); // 首页加载时已包含 loadWordStudyStatus
}

function renderWordStudyDone() {
  const total = WS_PASS + WS_FAIL;
  const label = WS_PRACTICE ? '错题重测完成'
    : WS_MODE === 'new' ? '新学完成' : WS_MODE === 'dir' ? '目录测试完成' : '复习完成';
  const note = WS_PRACTICE
    ? '本轮是练习，成绩不计入复习排期。'
    : '认识的词明天到期，间隔会逐次翻倍；不认识的明天就会再出现。';
  $('wordstudy-content').innerHTML = `
    <div class="card rv-done-card">
      <h2>${label}</h2>
      <div class="rv-stats">
        <div class="rv-stat pass"><div class="n">${WS_PASS}</div><div class="l">认识</div></div>
        <div class="rv-stat fail"><div class="n">${WS_FAIL}</div><div class="l">不认识</div></div>
        <div class="rv-stat"><div class="n">${total}</div><div class="l">总计</div></div>
      </div>
      <p class="hint" style="text-align:center;margin-top:6px">${note}</p>
      ${WS_WRONG.size ? `<button class="btn accent" data-act="ws-retry-wrong">再测错词（${WS_WRONG.size}）</button>` : ''}
      <button class="btn ${WS_WRONG.size ? 'ghost' : 'accent'}" data-act="ws-quit">返回首页</button>
    </div>`;
  loadWordStudyStatus();
}

// wsRetryWrong 结束页「再测错词」：只把本轮答错的词再测一轮，成绩不落库。
// 选项位置重新洗牌，避免沿用上一轮记住的答案位置。
function wsRetryWrong() {
  const items = Array.from(WS_WRONG.values());
  if (!items.length) return;
  items.forEach(shuffleQuizOptions);
  WS_ITEMS = items;
  WS_IDX = 0;
  WS_PASS = 0;
  WS_FAIL = 0;
  WS_DONE = new Set();
  WS_WRONG = new Map();
  WS_PRACTICE = true;
  go('wordstudy');
  renderWordStudyItem();
  wsAutoPlayFront();
}

function shuffleQuizOptions(w) {
  const q = w && w.quiz;
  if (!q || !Array.isArray(q.options) || q.options.length < 2) return;
  const right = q.options[q.answer];
  for (let i = q.options.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [q.options[i], q.options[j]] = [q.options[j], q.options[i]];
  }
  q.answer = q.options.indexOf(right);
}

// ============ 生词本浏览 ============
let NB_LIST = [], NB_CUR = null, NB_DIRS = [], NB_WORDS = {}, NB_CURDIR = null, NB_SEL_WORD = null;
let NB_SHARE = null;       // 非空 = 正在只读浏览共享本 {id, name, owner, intro}
let NB_PICK_MODE = 'mine'; // 目录面板当前列表：mine | fav
let NB_FAVS = [], NB_FAV_COUNT = 0;

async function loadNbCount() {
  try {
    const r = await api('/notebooks');
    const items = r.items || [];
    const total = items.reduce((s, x) => s + x.word_count, 0);
    $('nb-desc').textContent = items.length
      ? `共 ${items.length} 本 · ${total} 词 · 按目录浏览导入的生词与例句。`
      : '还没有生词本，点进去创建一个。';
  } catch {}
}

async function loadNbresCount() {
  try {
    const r = await api('/shared/notebooks');
    const n = (r.items || []).length;
    $('nbres-desc').textContent = n
      ? `共 ${n} 个共享生词本 · 只读收藏或复制收藏。`
      : '还没有人共享，可以把自己的生词本共享出来。';
  } catch {}
}

// 顶部卡片区：我的生词本 / 收藏生词本 / 建新本
function renderNbTabs() {
  $('nb-tab-mine-sub').textContent = NB_LIST.length ? `共 ${NB_LIST.length} 本` : '去创建';
  $('nb-tab-fav-sub').textContent = NB_FAV_COUNT ? `共 ${NB_FAV_COUNT} 本` : '去逛逛';
  $('nb-tab-mine').classList.toggle('on', !NB_SHARE && NB_PICK_MODE !== 'fav');
  $('nb-tab-fav').classList.toggle('on', !!NB_SHARE || NB_PICK_MODE === 'fav');
}

// 顶部操作区吸顶：下滑收起让出屏幕，向上滑动自动浮出（不用滚回顶部点全播等按钮）
// 触发参考 Headroom.js 与移动端浏览器工具栏：留方向死区 + 累计位移，轻微抖动不让栏体闪现
const NB_HEAD_TOP = 96;   // 顶部安全区：距顶 96px 内始终展示
const NB_HEAD_SHOW = 36;  // 累计上滑 36px 才浮出
const NB_HEAD_HIDE = 48;  // 累计下滑 48px 才收起
const NB_HEAD_LOCK = 180; // 切换后短暂锁定，避免滚动惯性造成连闪
let nbHeadLastY = 0;
let nbHeadAcc = 0;
let nbHeadDir = 0;
let nbHeadLastToggle = 0;
function nbHeadMeasure() {
  const hdr = document.querySelector('header');
  if (hdr) document.documentElement.style.setProperty('--hdr-h', hdr.offsetHeight + 'px');
}
function nbHeadReset() {
  nbHeadLastY = Math.max(0, window.scrollY);
  nbHeadAcc = 0;
  nbHeadDir = 0;
  nbHeadLastToggle = 0;
  const head = $('nb-headpin');
  if (!head) return;
  head.classList.remove('hide');
  head.classList.toggle('floating', nbHeadLastY > NB_HEAD_TOP);
}
function nbHeadOnScroll() {
  if (CUR_SCREEN !== 'notebook') return;
  const head = $('nb-headpin');
  if (!head) return;
  const y = Math.max(0, window.scrollY);
  const dy = y - nbHeadLastY;
  if (!dy) return;
  nbHeadLastY = y;
  const now = performance.now();
  if (now - nbHeadLastToggle < NB_HEAD_LOCK) { nbHeadAcc = 0; return; }
  const dir = dy > 0 ? 1 : -1; // 1=下滑（收起），-1=上滑（浮出）
  if (dir !== nbHeadDir) { nbHeadDir = dir; nbHeadAcc = 0; }
  nbHeadAcc += Math.abs(dy);
  if (y <= NB_HEAD_TOP) {
    nbHeadAcc = 0;
    head.classList.remove('hide', 'floating');
    return;
  }
  if (!head.classList.contains('hide')) {
    if (dir > 0 && nbHeadAcc >= NB_HEAD_HIDE) {
      head.classList.add('hide');
      head.classList.remove('floating');
      nbHeadAcc = 0;
      nbHeadLastToggle = now;
    }
  } else if (dir < 0 && nbHeadAcc >= NB_HEAD_SHOW) {
    head.classList.remove('hide');
    head.classList.add('floating');
    nbHeadAcc = 0;
    nbHeadLastToggle = now;
  }
}
addEventListener('scroll', nbHeadOnScroll, { passive: true });
addEventListener('resize', nbHeadMeasure, { passive: true });
nbHeadMeasure();

// 状态提示独立于列表，刷新失败时仍可使用已经加载的内容。
function listState(box, message, label, action) {
  box.hidden = !message;
  box.replaceChildren();
  if (!message) return;
  const card = document.createElement('div');
  card.className = 'card list-state';
  card.innerHTML = '<p class="hint">' + esc(message) + '</p>';
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn ghost';
    btn.textContent = label;
    btn.onclick = e => { e.stopPropagation(); action(); };
    card.appendChild(btn);
  }
  box.appendChild(card);
}

function nbState(message, label, action) {
  $('nb-hint').textContent = '';
  const count = $('nb-strip-text').querySelector('.nb-strip-ct');
  if (count) count.hidden = !!message;
  listState($('nb-state'), message, label, action);
}
function nbChooseDir() {
  if (!NB_DIRS.length) {
    if (NB_SHARE) nbState('这个共享本还没有目录', '查看生词本资源', nbLeaveShare);
    else nbState('这个生词本还没有目录', '新建目录', () => nbNewStart('dir'));
    return;
  }
  const mode = NB_SHARE ? 'share' : 'mine';
  nbState('请选择要学习的目录', '选择目录', () => openNbPicker(mode));
  if (CUR_SCREEN === 'notebook') openNbPicker(mode);
}

async function goNotebook(view) {
  const restoring = view && !(view instanceof Event);
  nbPlayStop();
  stopPlay();
  if (NB_SHARE) {
    NB_DIRS = []; NB_CURDIR = null; NB_WORDS = {};
  }
  if (!NB_CURDIR) $('nb-words').replaceChildren();
  NB_SHARE = null;
  NB_PICK_MODE = 'mine';
  closeNbPicker();
  $('nb-sharepanel').hidden = true;
  if (!restoring) go('notebook');
  const request = requests.begin('notebook');
  renderNbStrip();
  nbState('正在加载生词本…');
  let result;
  try { result = await api('/notebooks', request); }
  catch {
    if (request.current()) nbState('生词本加载失败', '重试', goNotebook);
    return;
  }
  if (!request.current()) return;
  NB_LIST = result.items || [];
  renderNbTabs();
  loadNbFavCount(); // 顶部卡片计数（不阻塞）
  if (!NB_LIST.length) {
    // 首次进入直接展开新建表单，取消后仍有明确入口。
    NB_CUR = null; NB_CURDIR = null; NB_DIRS = []; NB_WORDS = {};
    renderNbStrip();
    $('nb-words').innerHTML = '';
    nbState('还没有生词本', '新建生词本', () => nbNewStart('nb'));
    if (CUR_SCREEN === 'notebook') nbNewStart('nb');
    return;
  }
  if (restoring && view.id && view.id !== NB_CUR) {
    NB_CUR = view.id; NB_CURDIR = null; NB_DIRS = []; NB_WORDS = {};
  }
  const savedNb = localStorage.getItem('ts_nb_cur');
  if (!NB_LIST.some(x => x.id === NB_CUR)) {
    NB_CUR = NB_LIST.some(x => x.id === savedNb) ? savedNb : NB_LIST[0].id;
    NB_DIRS = []; NB_CURDIR = null; NB_WORDS = {};
    $('nb-words').replaceChildren();
  }
  await nbLoadTree(view?.dir || localStorage.getItem('ts_nb_dir'));
}

async function loadNbFavCount() {
  try {
    NB_FAVS = (await api('/notebooks/favorites')).items || [];
    NB_FAV_COUNT = NB_FAVS.length;
  } catch { return; }
  renderNbTabs();
}

async function nbSwitchTo(id) {
  if (typeof L16Pod !== 'undefined') L16Pod.leave();
  nbPlayStop(); wsStopAudio(); closePodcast();
  NB_CUR = id; NB_WORDS = {}; NB_CURDIR = null; NB_DIRS = [];
  $('nb-words').replaceChildren();
  $('nb-sharepanel').hidden = true;
  localStorage.setItem('ts_nb_cur', id);
  localStorage.removeItem('ts_nb_dir');
  await nbLoadTree();
}

async function nbLoadTree(target) {
  const request = requests.begin('notebook');
  requests.cancel('open');
  closeNbPicker();
  renderNbStrip();
  nbState('正在加载目录…');
  let result;
  try { result = await api('/notebooks/' + NB_CUR + '/tree', request); }
  catch {
    if (request.current()) nbState('目录加载失败', '重试', () => nbLoadTree(target));
    return;
  }
  if (!request.current()) return;
  NB_DIRS = result.dirs || [];
  if (target && NB_DIRS.some(d => d.id === target)) return nbOpenDir(target);
  NB_CURDIR = null;
  $('nb-words').replaceChildren();
  renderNbStrip();
  nbChooseDir();
}

function nbChildren(pid) {
  return NB_DIRS.filter(d => (d.parent_id || '') === (pid || '')).sort((a, b) => a.sort_order - b.sort_order);
}

// 横条：展示关键信息（本名 · 目录路径 · 词数）
function nbDirPath(id) {
  const parts = [];
  let d = NB_DIRS.find(x => x.id === id);
  while (d) { parts.unshift(d.name); d = NB_DIRS.find(x => x.id === (d.parent_id || '')); }
  return parts.join('/');
}
function renderNbStrip() {
  const l16 = nbGrammarLessonNo() === 16;
  $('nb-l16-pod').hidden = !l16;
  if (typeof L16Pod !== 'undefined') {
    if (l16) L16Pod.syncEntry();
    else L16Pod.leave();
  }
  const shared = !!NB_SHARE;
  const nb = NB_LIST.find(x => x.id === NB_CUR);
  const dir = NB_DIRS.find(x => x.id === NB_CURDIR);
  const name = shared ? NB_SHARE.name : (nb ? nb.name : '生词本');
  const badge = shared
    ? `<span class="nb-share-badge">只读 · ${esc(NB_SHARE.owner)} 共享</span>`
    : (nb && nb.shared ? '<span class="nb-share-badge">已共享</span>' : '');
  // 本名直接做成下拉框（选择即切换生词本）；只读共享 / 一本都没有时退回纯文字
  const sel = $('nbp-nb');
  const showSel = !shared && NB_LIST.length > 0;
  sel.hidden = !showSel;
  if (showSel) {
    sel.innerHTML = '';
    NB_LIST.forEach(n => {
      const o = document.createElement('option');
      o.value = n.id; o.textContent = n.word_count ? `${n.name}（${n.word_count} 词）` : n.name;
      sel.appendChild(o);
    });
    sel.value = NB_CUR || '';
  }
  $('nb-strip-name').hidden = showSel;
  $('nb-strip-name').textContent = name;
  $('nb-strip-badge').innerHTML = badge;
  // 目录路径做成按钮形状，点它即开目录面板（原「更换」按钮已去重删除）
  $('nb-strip-text').innerHTML =
    `<span class="nb-dirpick">` +
      (dir
        ? `<span class="nb-strip-path">${esc(nbDirPath(dir.id))}</span><span class="nb-strip-ct">${dir.word_count || 0} 词</span>`
        : `<span class="nb-strip-path">${shared ? '点我选择目录' : '未选目录 · 点我选择'}</span>`) +
    `</span>`;
  // 共享只读浏览：没有编辑工具，只留目录选择与返回
  $('nb-share-back').hidden = !shared;
  $('nb-share-btn').hidden = shared || !nb;
  $('nb-share-state').textContent = nb && nb.shared ? '已共享' : '';
  $('nb-share-btn').classList.toggle('on', !!(nb && nb.shared));
  $('nb-pod-btn').hidden = shared;
  $('nb-copy-btn').hidden = shared || !dir;
  $('nb-export-btn').hidden = shared || !dir;
  $('nb-feed-btn').hidden = shared || !dir;
  $('nb-test-btn').hidden = shared || !dir;
  $('nb-gra-btn').hidden = shared || !nbGrammarLessonNo();
  $('nb-play-cfg').hidden = shared;
  $('nb-play-all').hidden = shared;
  $('nb-kbd-btn').hidden = shared;
  const nbSep = $('nb-tool-sep');
  if (nbSep) nbSep.hidden = shared;
  $('nb-more-btn').hidden = shared;
  $('nb-more-menu').hidden = true;
  $('nb-play-group').hidden = shared;
  // 本课播客：当前目录能向上找到「第N课」且该课有音频时才出现
  const lpodNo = nbGrammarLessonNo();
  $('nb-lpod-btn').hidden = !lpodNo;
  if (lpodNo) lpodAvailable('word', lpodNo).then(url => {
    if (CUR_SCREEN === 'notebook' && nbGrammarLessonNo() === lpodNo) $('nb-lpod-btn').hidden = !url;
  });
}

// 目录选择面板：横条正下方就地展开/收起（不再底部弹窗）
let NBP_OPEN = new Set();
let NBP_NEW = null; // 面板内联新建表单：{kind:'nb'} 或 {kind:'dir', parentId}
function nbpEnsureOpen(id) {
  let d = NB_DIRS.find(x => x.id === id);
  while (d) { NBP_OPEN.add(d.id); d = NB_DIRS.find(x => x.id === (d.parent_id || '')); }
}
async function openNbPicker(mode) {
  if (NB_SHARE) mode = 'share';
  NB_PICK_MODE = mode || (NB_PICK_MODE === 'fav' ? 'fav' : 'mine');
  $('nb-sharepanel').hidden = true;
  const shared = !!NB_SHARE;
  const favMode = !shared && NB_PICK_MODE === 'fav';
  if (favMode) await loadNbFavs();
  $('nbp-new-dir').hidden = shared || favMode;
  $('nbp-new-dir').disabled = !NB_CUR;
  $('nbp-statrow').hidden = favMode;
  if (!favMode) {
    const nb = NB_LIST.find(x => x.id === NB_CUR);
    const words = shared
      ? NB_DIRS.reduce((s, d) => s + (d.word_count || 0), 0)
      : (nb ? nb.word_count || 0 : 0);
    $('nbp-stat').textContent = NB_DIRS.length
      ? `目录 · 共 ${NB_DIRS.length} 个` + (words ? ` · ${words} 词` : '')
      : '目录 · 暂无';
  }
  NBP_OPEN = new Set(nbChildren('').map(d => d.id));
  if (NB_CURDIR) nbpEnsureOpen(NB_CURDIR);
  renderNbPickerList();
  renderNbTabs();
  $('nbp-panel').hidden = false;
  $('nbp-panel').scrollIntoView({ block: 'nearest' }); // 小屏上确保弹出来的面板在视口里
}
function closeNbPicker() { NBP_NEW = null; $('nbp-panel').hidden = true; }
async function loadNbFavs() {
  try { NB_FAVS = (await api('/notebooks/favorites')).items || []; }
  catch { toast('收藏加载失败，请重新打开收藏生词本'); return; }
  NB_FAV_COUNT = NB_FAVS.length;
}
// 点面板与横条之外收起
document.addEventListener('click', e => {
  const p = $('nbp-panel');
  if (!p || p.hidden) return;
  if ($('nb-new-mask').contains(e.target)) return; // 浮窗开着时别把面板收掉（会清掉 NBP_NEW）
  if (p.contains(e.target) || $('nb-strip').contains(e.target)) return;
  closeNbPicker();
});

// 新建生词本/目录走居中浮窗（面板里内联弹输入框观感突兀，2026-11-19 报障）
function nbNewStart(kind, parentId) {
  if (kind === 'dir' && !NB_CUR) { toast('请先创建生词本'); return; }
  NBP_NEW = { kind, parentId: parentId || null };
  const parent = parentId ? NB_DIRS.find(d => d.id === parentId) : null;
  const nb = NB_LIST.find(x => x.id === NB_CUR);
  $('nb-new-title').textContent = kind === 'nb' ? '新建生词本' : (parentId ? '新建子目录' : '新建目录');
  $('nb-new-sub').textContent = kind === 'nb'
    ? '创建后会切换到这个本'
    : `建在「${parent ? parent.name : (nb ? nb.name : '')}」${parentId ? '下' : '里'}`;
  const body = $('nb-new-body');
  body.innerHTML = '';
  body.appendChild(nbNewFormEl(kind));
  $('nb-new-mask').style.display = 'flex';
  const inp = body.querySelector('input');
  if (inp) inp.focus();
}
function nbNewCancel() {
  NBP_NEW = null;
  $('nb-new-mask').style.display = 'none';
}
function nbNewFormEl(kind) {
  const form = document.createElement('div');
  form.className = 'nb-newform';
  form.innerHTML = `<input maxlength="40" placeholder="${kind === 'nb' ? '生词本名称' : '目录名称'}" />` +
    `<button class="nb-new-ok" type="button">确定</button>` +
    `<button class="nb-new-cancel" type="button">取消</button>` +
    `<div class="nb-new-err"></div>`;
  const inp = form.querySelector('input');
  onInputKeys(inp, nbNewSubmit, nbNewCancel);
  form.querySelector('.nb-new-ok').onclick = () => nbNewSubmit();
  form.querySelector('.nb-new-cancel').onclick = () => nbNewCancel();
  return form;
}
async function nbNewSubmit() {
  const form = $('nb-new-body').querySelector('.nb-newform');
  if (!form || !NBP_NEW) return;
  const inp = form.querySelector('input');
  const errEl = form.querySelector('.nb-new-err');
  const name = inp.value.trim();
  if (!name) { errEl.textContent = '请输入名称'; inp.focus(); return; }
  const okBtn = form.querySelector('.nb-new-ok');
  okBtn.disabled = true; errEl.textContent = '';
  try {
    if (NBP_NEW.kind === 'nb') {
      const r = await api('/notebooks', { method: 'POST', body: JSON.stringify({ name }) });
      NB_LIST = (await api('/notebooks')).items || [];
      nbNewCancel();
      await nbSwitchTo(r.id);
      toast(`已创建生词本：${r.name}`);
    } else {
      const r = await api('/notebooks/' + NB_CUR + '/dirs', {
        method: 'POST', body: JSON.stringify({ name, parent_id: NBP_NEW.parentId || '' }),
      });
      nbNewCancel();
      await nbLoadTree(r.id);
      toast(`已创建目录：${r.name}`);
    }
  } catch (e) {
    okBtn.disabled = false;
    errEl.textContent = e.message || '创建失败';
    inp.focus();
  }
}
function renderNbPickerList() {
  const box = $('nbp-list');
  box.innerHTML = '';
  if (!NB_SHARE && NB_PICK_MODE === 'fav') { renderNbFavs(box); return; }
  const shared = !!NB_SHARE;
  const walk = (pid, depth) => {
    nbChildren(pid).forEach(d => {
      const kids = nbChildren(d.id);
      const row = document.createElement('div');
      row.className = 'nb-dir' + (NB_CURDIR === d.id ? ' on' : '');
      row.style.paddingLeft = (12 + depth * 18) + 'px';
      row.innerHTML = `<span class="tw">${kids.length ? (NBP_OPEN.has(d.id) ? '▾' : '▸') : '·'}</span>` +
        `<span class="nm">${esc(d.name)}</span>` +
        (shared
          ? '<span class="ct">' + (d.word_count || '') + '</span>'
          : `<button class="nb-dir-add" title="在此新建子目录">＋</button>` +
            `<button class="nb-dir-copy" title="${kids.length ? '复制整课的词和例句' : '复制本单元的词和例句'}">⧉</button>` +
            `<span class="ct">${d.word_count || ''}</span>`);
      // 行内按钮不能冒泡到行（否则变成展开/打开目录）
      if (!shared) {
        row.querySelector('.nb-dir-add').onclick = (e) => {
          e.stopPropagation();
          nbNewStart('dir', d.id);
        };
        row.querySelector('.nb-dir-copy').onclick = (e) => {
          e.stopPropagation();
          nbCopyDir(d.id, kids.length ? 'subtree' : 'self');
        };
      }
      row.onclick = (e) => {
        e.stopPropagation(); // 重渲染后 target 脱离 DOM，否则会被外部点击收起逻辑误关
        if (kids.length) {
          NBP_OPEN.has(d.id) ? NBP_OPEN.delete(d.id) : NBP_OPEN.add(d.id);
          renderNbPickerList();
        } else {
          closeNbPicker();
          nbOpenDir(d.id);
        }
      };
      box.appendChild(row);
      if (kids.length && NBP_OPEN.has(d.id)) walk(d.id, depth + 1);
    });
  };
  walk('', 0);
  if (!NB_DIRS.length) {
    const empty = document.createElement('div');
    empty.className = 'nb-pickempty';
    empty.textContent = shared
      ? '这个共享本还没有目录'
      : (NB_CUR ? '还没有目录 · 点上方「＋目录」新建' : '还没有生词本 · 点上方「＋」新建');
    box.appendChild(empty);
  }
}

// 收藏列表：只读收藏点开只读浏览；复制收藏直接打开自己的副本
function renderNbFavs(box) {
  if (!NB_FAVS.length) {
    box.innerHTML = '<div class="nb-pickempty">还没有收藏 · <a href="#" id="nbp-goto-res" class="text-link">去生词本资源逛逛 →</a></div>';
    box.querySelector('#nbp-goto-res').onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      closeNbPicker();
      goNbres();
    };
    return;
  }
  NB_FAVS.forEach(f => {
    const row = document.createElement('div');
    row.className = 'nb-dir nb-favrow';
    row.innerHTML = `<span class="tw">·</span>` +
      `<span class="nm">${esc(f.name)}</span>` +
      `<span class="nb-fav-owner">${esc(f.owner)}</span>` +
      `<span class="nb-fav-mode ${f.mode}">${f.mode === 'copy' ? '复制' : '只读'}</span>` +
      `<span class="ct">${f.word_count || ''}</span>`;
    row.onclick = (e) => {
      e.stopPropagation();
      closeNbPicker();
      if (f.mode === 'copy' && f.copied_notebook_id) nbOpenOwnedCopy(f.copied_notebook_id);
      else nbOpenShare(f.id);
    };
    box.appendChild(row);
  });
}

async function nbOpenDir(dirId) {
  const request = requests.begin('notebook');
  requests.cancel('open');
  assocClose();
  nbPlayStop();
  clipStopAll();
  // 本课播客绑「第N课」：同一课里换子目录（会话/语法解释/习题…）继续放，换课才关
  if (LPOD && LPOD.key !== 'word-' + nbDirLessonNo(dirId)) lpodClose();
  if (NB_CURDIR !== dirId) {
    $('nb-words').replaceChildren();
    wsStopAudio();
    closePodcast();
  }
  NB_CURDIR = dirId;
  screens.save('notebook');
  $('nb-sharepanel').hidden = true;
  if (!NB_SHARE) localStorage.setItem('ts_nb_dir', dirId);
  renderNbStrip();
  nbState('正在加载目录中的生词…');
  let r;
  try {
    r = NB_SHARE
      ? await api('/shared/notebooks/' + NB_SHARE.id + '/dir/' + dirId + '/words', request)
      : await api('/notebooks/dir/' + dirId + '/words', request);
  } catch {
    if (request.current()) nbState('目录中的生词加载失败', '重试', () => nbOpenDir(dirId));
    return;
  }
  if (!request.current()) return;
  NB_WORDS[dirId] = r.items || [];
  renderNbWords();
  // 句式条目（〜さん之类）后台补具体例句：fire-and-forget，补完后听力题才有意义可听
  if (!NB_SHARE) api('/word-study/dir/' + dirId + '/enrich', { method: 'POST' }).catch(() => {});
  return true;
}

function nbSelectWord(w, div) {
  NB_SEL_WORD = w.word_id;
  document.querySelectorAll('#nb-words .wordrow.sel').forEach(x => x.classList.remove('sel'));
  if (div && div.isConnected) div.classList.add('sel');
}

function renderNbWords() {
  const items = NB_WORDS[NB_CURDIR] || [];
  if (NB_SEL_WORD && !items.some(w => w.word_id === NB_SEL_WORD)) NB_SEL_WORD = null;
  const box = $('nb-words'); box.innerHTML = '';
  if (!items.length) {
    nbState('这个目录还没有生词', '选择其他目录', () => openNbPicker('mine'));
    return;
  }
  nbState();
  const count = $('nb-strip-text').querySelector('.nb-strip-ct');
  if (count) count.textContent = items.length + ' 词';
  const shared = !!NB_SHARE;
  items.forEach((w, i) => {
    const div = document.createElement('div');
    div.className = 'sent wordrow' + (w.word_id === NB_SEL_WORD ? ' sel' : '');
    div.dataset.wid = w.word_id;
    div.innerHTML = `
      <span class="spk">${i + 1}</span>
      <div class="wrap"><div class="txt">${w.ruby_tokens && w.ruby_tokens.length ? rubyHTML(w.ruby_tokens, 'plain') : rubyWordHTML(w.surface, w.reading)}</div>
      <div class="zh">${esc(w.meaning || '')} ${esc(w.pos || '')} ${wordOriginHTML(w.surface, w.reading)}</div></div>` +
      (shared ? '' :
      `<button class="word-assoc-btn" title="联想近义词、反义词、关联词"><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5 1 1.2 1 2V16h5.2v-.2c0-.8.4-1.5 1-2A6 6 0 0 0 12 3Z"/></svg></span><span class="tx">联想</span></button>
      <button class="word-clip-btn" title="影视原声例句"><span class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/></svg></span><span class="tx">影视原声</span></button>`) +
      `<button class="word-speak" title="听单词发音"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6.5 9H3v6h3.5L11 19V5Z"/><path d="M15 9a4 4 0 0 1 0 6"/><path d="M17.5 6.5a7.5 7.5 0 0 1 0 11"/></svg></button>
      <button class="play" title="展开例句"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>`;
    if (!shared) {
      div.querySelector('.word-assoc-btn').onclick = (e) => { e.stopPropagation(); nbToggleAssoc(w, div, e.currentTarget); };
      div.querySelector('.word-clip-btn').onclick = (e) => { e.stopPropagation(); nbSelectWord(w, div); nbToggleClips(w, div); };
    }
    div.querySelector('.word-speak').onclick = (e) => {
      e.stopPropagation(); nbSelectWord(w, div);
      // 共享本里的词属于作者，词音走通用 TTS（带注音）
      if (shared) sayAudio(w.surface, e.currentTarget, false, w.ruby_tokens);
      else wsSpeakWord(w.word_id, e.currentTarget, false, w.reading);
    };
    div.onclick = () => { nbSelectWord(w, div); if (PL && nbPlayJumpTo(w)) return; nbToggleWord(w, div); };
    box.appendChild(div);
  });
  $('nb-hint').textContent = shared
    ? `共 ${items.length} 词 · 只读浏览 · 听词音 · 点词展开例句（▶ 点播）`
    : `共 ${items.length} 词 · 听词音 · 联想 · 影视原声 · 点词展开例句（▶ 点播）`;
}

// ---- 共享生词本：只读浏览 / 共享开关 ----
async function nbOpenShare(sharedId, view) {
  const request = requests.begin(CUR_SCREEN === 'notebook' ? 'notebook' : 'open');
  stopPlay();
  nbPlayStop();
  assocClose();
  clipStopAll();
  let d;
  try { d = await api('/shared/notebooks/' + sharedId, request); } catch (e) { if (request.current()) toast(e.message); return; }
  NB_SHARE = { id: d.id, name: d.name, owner: d.owner, intro: d.intro || '' };
  NB_DIRS = d.dirs || [];
  NB_CURDIR = null;
  NB_WORDS = {};
  NB_SEL_WORD = null;
  NB_PICK_MODE = 'mine';
  $('nb-sharepanel').hidden = true;
  // 从资源版块直接进来时本列表可能还没拉过，补一次让顶部卡片计数正确
  if (!NB_LIST.length) { try { NB_LIST = (await api('/notebooks', request)).items || []; } catch {} }
  if (!request.current()) return;
  loadNbFavCount();
  if (!view) go('notebook');
  renderNbStrip();
  renderNbTabs();
  $('nb-words').innerHTML = '';
  if (view?.dir) return nbOpenDir(view.dir);
  nbChooseDir();
}

async function nbOpenOwnedCopy(nbId) {
  const request = requests.begin('open');
  if (!NB_LIST.find(x => x.id === nbId)) {
    try { NB_LIST = (await api('/notebooks', request)).items || []; } catch (e) { if (request.current()) toast(e.message); return; }
  }
  if (!NB_LIST.find(x => x.id === nbId)) { toast('副本已不存在'); return; }
  NB_SHARE = null;
  go('notebook');
  await nbSwitchTo(nbId);
  renderNbTabs();
}

function nbLeaveShare() {
  requests.cancel('notebook');
  NB_SHARE = null;
  NB_DIRS = []; NB_CURDIR = null; NB_WORDS = {}; NB_SEL_WORD = null;
  $('nbp-panel').hidden = true;
  $('nb-sharepanel').hidden = true;
  goNbres();
}

async function nbShareOpen() {
  if (NB_SHARE || !NB_CUR) { if (!NB_CUR) toast('先选择生词本'); return; }
  const p = $('nb-sharepanel');
  if (!p.hidden) { p.hidden = true; return; }
  const box = $('nb-share-body');
  box.innerHTML = '<p class="hint">加载…</p>';
  p.hidden = false;
  let info = null;
  try {
    const r = await api('/shared/notebooks');
    info = (r.items || []).find(x => x.id === NB_CUR) || null;
  } catch (e) { p.hidden = true; box.innerHTML = ''; toast(e.message); return; }
  renderNbSharePanel(info);
}
function renderNbSharePanel(info) {
  const box = $('nb-share-body');
  const nb = NB_LIST.find(x => x.id === NB_CUR);
  if (!info) { renderNbShareForm(''); return; }
  box.innerHTML = `
    <div class="nb-share-head"><b>已共享</b><span class="nb-share-badge">${info.fav_count} 人收藏</span></div>
    <p class="hint nb-share-intro">${esc(info.intro || '还没有简介')}</p>
    <div class="nb-share-actions">
      <button class="btn ghost" id="nb-share-edit" type="button">改简介</button>
      <button class="btn ghost nb-share-off" id="nb-share-off" type="button">取消共享</button>
    </div>`;
  $('nb-share-edit').onclick = () => renderNbShareForm(info.intro || '');
  $('nb-share-off').onclick = async () => {
    if (!confirm(`取消共享「${nb ? nb.name : ''}」？收藏过的人会失去入口，已复制的副本不受影响。`)) return;
    try {
      await api('/notebooks/' + NB_CUR + '/share', { method: 'POST', body: JSON.stringify({ on: false }) });
    } catch (e) { toast(e.message); return; }
    if (nb) nb.shared = false;
    renderNbStrip();
    $('nb-sharepanel').hidden = true;
    toast('已取消共享');
  };
}
function renderNbShareForm(intro) {
  const box = $('nb-share-body');
  box.innerHTML = `
    <div class="field-label">共享简介（可选，最多 200 字）</div>
    <textarea id="nb-share-intro" maxlength="200" placeholder="例如：N3 核心词汇，含例句与注音，欢迎一起背">${esc(intro || '')}</textarea>
    <div class="nb-share-actions">
      <button class="btn accent" id="nb-share-on-btn" type="button">${intro ? '保存修改' : '上架共享'}</button>
      <button class="btn ghost" id="nb-share-cancel" type="button">取消</button>
    </div>
    <div class="err" id="nb-share-err"></div>`;
  $('nb-share-cancel').onclick = () => { $('nb-sharepanel').hidden = true; };
  $('nb-share-on-btn').onclick = async () => {
    const btn = $('nb-share-on-btn');
    btn.disabled = true;
    const text = $('nb-share-intro').value.trim();
    try {
      await api('/notebooks/' + NB_CUR + '/share', { method: 'POST', body: JSON.stringify({ on: true, intro: text }) });
    } catch (e) {
      btn.disabled = false;
      $('nb-share-err').textContent = e.message;
      return;
    }
    const nb = NB_LIST.find(x => x.id === NB_CUR);
    if (nb) nb.shared = true;
    renderNbStrip();
    $('nb-sharepanel').hidden = true;
    toast(intro ? '简介已更新' : '已共享，可在首页「生词本资源」看到');
  };
}

// ---- 生词本资源版块（共享列表） ----
let NBRES_ITEMS = [];
async function goNbres() {
  stopPlay();
  go('nbres');
  $('nbres-list').innerHTML = '<p class="hint">加载…</p>';
  $('nbres-hint').textContent = '';
  await loadNbres();
}
async function loadNbres() {
  try { NBRES_ITEMS = (await api('/shared/notebooks')).items || []; }
  catch (e) { $('nbres-list').innerHTML = ''; $('nbres-hint').textContent = e.message; return; }
  renderNbres();
}
function renderNbres() {
  const box = $('nbres-list'); box.innerHTML = '';
  if (!NBRES_ITEMS.length) {
    $('nbres-hint').textContent = '还没有人共享生词本。你可以在生词本屏点「共享」发布自己的生词本。';
    return;
  }
  NBRES_ITEMS.forEach(it => {
    const card = document.createElement('div');
    card.className = 'card nbres-card';
    const badge = it.is_mine ? '<span class="nbres-badge mine">我的共享</span>'
      : it.my_mode === 'live' ? '<span class="nbres-badge live">已只读收藏</span>'
      : it.my_mode === 'copy' ? '<span class="nbres-badge copy">已复制收藏</span>' : '';
    card.innerHTML = `
      <div class="nbres-top"><b class="nbres-name">${esc(it.name)}</b>${badge}</div>
      <div class="nbres-meta">${esc(it.owner)} 共享 · ${it.dir_count} 个目录 · ${it.word_count} 词 · ${it.fav_count} 人收藏</div>
      <p class="nbres-intro">${esc(it.intro || '（没有简介）')}</p>
      <div class="nbres-actions"></div>`;
    const acts = card.querySelector('.nbres-actions');
    const addBtn = (label, cls, fn) => {
      const b = document.createElement('button');
      b.className = 'btn ' + cls;
      b.type = 'button';
      b.textContent = label;
      b.onclick = fn;
      acts.appendChild(b);
    };
    addBtn('查看', 'ghost', () => nbOpenShare(it.id));
    if (it.is_mine) {
      addBtn('取消共享', 'ghost', () => nbresUnshare(it));
    } else if (!it.my_mode) {
      addBtn('只读收藏', 'ghost', () => nbresFavorite(it, 'live'));
      addBtn('复制收藏', 'accent', () => nbresFavorite(it, 'copy'));
    } else {
      if (it.my_mode === 'copy' && it.copied_notebook_id) {
        addBtn('打开副本', 'ghost', () => nbOpenOwnedCopy(it.copied_notebook_id));
      }
      addBtn('取消收藏', 'ghost', () => nbresUnfavorite(it));
    }
    box.appendChild(card);
  });
  $('nbres-hint').textContent = `共 ${NBRES_ITEMS.length} 个共享生词本 · 只读收藏跟随原作者更新，复制收藏得到独立副本`;
}
async function nbresFavorite(it, mode) {
  try { await api('/shared/notebooks/' + it.id + '/favorite', { method: 'POST', body: JSON.stringify({ mode }) }); }
  catch (e) { toast(e.message); return; }
  toast(mode === 'live' ? '已只读收藏，原作者更新会同步' : '已复制收藏，可在生词本里打开');
  await loadNbres();
  loadNbFavCount();
}
async function nbresUnfavorite(it) {
  try { await api('/shared/notebooks/' + it.id + '/favorite', { method: 'DELETE' }); }
  catch (e) { toast(e.message); return; }
  toast('已取消收藏');
  await loadNbres();
  loadNbFavCount();
}
async function nbresUnshare(it) {
  if (!confirm(`取消共享「${it.name}」？收藏过的人会失去入口，已复制的副本不受影响。`)) return;
  try { await api('/notebooks/' + it.id + '/share', { method: 'POST', body: JSON.stringify({ on: false }) }); }
  catch (e) { toast(e.message); return; }
  toast('已取消共享');
  await loadNbres();
}

// ---- 本单元导出/复制：数据已在 NB_WORDS 里（DirWords 接口返回词+例句），纯前端拼装 ----
// nbFormatWords 词+例句纯文本：多目录时按目录分组加小标题（整课复制用）
function nbFormatWords(title, items) {
  const L = [`${title}　共 ${items.length} 词`, ''];
  const dirs = [...new Set(items.map(w => w.dir).filter(Boolean))];
  const multi = dirs.length > 1;
  let cur = null;
  let n = 0;
  items.forEach((w) => {
    if (multi && w.dir !== cur) {
      cur = w.dir;
      L.push(`【${cur}】`, '');
    }
    n++;
    L.push(`${n}. ${w.surface}${w.reading ? '（' + w.reading + '）' : ''}${w.pos ? ' ' + w.pos : ''}${w.meaning ? ' ' + w.meaning : ''}`);
    (w.sentences || []).forEach(s => {
      L.push(`   ${s.text}`);
      if (s.translation) L.push(`   ${s.translation}`);
    });
    L.push('');
  });
  return L.join('\n');
}
function nbExportText() {
  const items = NB_WORDS[NB_CURDIR] || [];
  const dir = NB_DIRS.find(x => x.id === NB_CURDIR);
  return nbFormatWords(dir ? nbDirPath(dir.id) : '生词本', items);
}
// nbCopyText 写剪贴板：clipboard API 被拒时退 textarea+execCommand
async function nbCopyText(txt, n) {
  try {
    await navigator.clipboard.writeText(txt);
    toast(`已复制 ${n} 个词和全部例句`);
    return true;
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    toast(ok ? `已复制 ${n} 个词和全部例句` : '复制失败，请改用导出');
    return ok;
  }
}
// nbCopyDir 目录选择面板的复制按钮：课=整课子树，单元=仅本单元
async function nbCopyDir(dirId, scope) {
  try {
    const r = await api('/notebooks/dir/' + dirId + '/copy?scope=' + scope);
    await nbCopyText(nbFormatWords(r.title, r.items || []), (r.items || []).length);
  } catch (e) {
    toast('复制失败：' + e.message);
  }
}
function nbExportCsv() {
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const rows = [['单词', '假名', '词性', '释义', '例句', '例句翻译'].map(q).join(',')];
  (NB_WORDS[NB_CURDIR] || []).forEach(w => {
    const ss = w.sentences || [];
    rows.push([
      w.surface, w.reading || '', w.pos || '', w.meaning || '',
      ss.map(s => s.text).join(' / '), ss.map(s => s.translation || '').join(' / '),
    ].map(q).join(','));
  });
  return '\uFEFF' + rows.join('\r\n'); // BOM：Excel 打开中文不乱码
}
function nbFileBase() {
  const dir = NB_DIRS.find(x => x.id === NB_CURDIR);
  const name = (dir ? nbDirPath(dir.id) : '生词本').replace(/[\\/:*?"<>|\s]+/g, '-');
  return `${name}-${new Date().toISOString().slice(0, 10)}`;
}
function nbDownload(filename, mime, content) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type: mime }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
async function nbCopyAll() {
  if (!NB_CURDIR) { toast('先选择目录'); return; }
  await nbCopyText(nbExportText(), (NB_WORDS[NB_CURDIR] || []).length);
}
function nbExportAll() {
  if (!NB_CURDIR) { toast('先选择目录'); return; }
  const base = nbFileBase();
  nbDownload(base + '.txt', 'text/plain;charset=utf-8', nbExportText());
  nbDownload(base + '.csv', 'text/csv;charset=utf-8', nbExportCsv());
  toast('已导出 txt + csv 两个文件');
}

// 常用词组：展开词卡时显示在例句上方；点词组里的词查词，点右侧喇叭听发音。
// 注音必须带给 TTS：Azure 把「大分」读成 おおいた（地名读法），要靠 ruby 纠回 だいぶ。
function nbPhraseBlock(w) {
  const items = w.phrases || [];
  if (!items.length) return null;
  const box = document.createElement('div');
  box.className = 'nb-phrases';
  const title = document.createElement('div');
  title.className = 'nb-sec-title';
  title.textContent = '常用词组';
  box.appendChild(title);
  items.forEach(p => {
    const row = document.createElement('div');
    row.className = 'nb-phrase';
    row.innerHTML = `<div class="wrap"><div class="txt">${rubyHTML(p.ruby_tokens) || esc(p.text)}</div><div class="zh">${esc(p.translation || '')}</div></div>`;
    row.onclick = (e) => {
      if (!PL || e.target.closest('button, .wseg')) return;
      e.stopPropagation();
      nbSelectWord(w, row.closest('.wordrow'));
      nbPlayJumpToPhrase(w, p);
    };
    const ask = document.createElement('button');
    ask.className = 'ai-ask';
    ask.textContent = '问AI';
    ask.title = '就这个词组问 AI';
    ask.onclick = (e) => {
      e.stopPropagation();
      openAiAsk(p, w, {
        histKey: 'p:' + p.text,
        hint: '可以问这个词组的任何问题：用法、搭配、语感、近义表达辨析…',
        placeholder: '关于这个词组想问什么？',
      });
    };
    row.appendChild(ask);
    const spk = document.createElement('button');
    spk.type = 'button';
    spk.className = 'ph-play';
    spk.title = '播放词组发音';
    spk.setAttribute('aria-label', '播放词组发音');
    spk.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3v6h3.5L11 19V5Z"/><path d="M15 9a4 4 0 0 1 0 6"/><path d="M17.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
    row.appendChild(spk);
    spk.onclick = (e) => {
      e.stopPropagation();
      nbSelectWord(w, row.closest('.wordrow'));
      sayAudio(p.text, spk, false, phraseSpeechRuby(w, p));
    };
    box.appendChild(row);
  });
  box.onclick = (e) => e.stopPropagation();
  return box;
}

// 词组点读的注音：词典会把词条并进更长的词块（大分→大分時間），读音校验失败后整块
// 丢掉读音，TTS 又会按地名/熟字读错；这种块把词条本身切出来，强制用词库读音。
function phraseSpeechRuby(w, p) {
  const toks = Array.isArray(p.ruby_tokens) ? p.ruby_tokens : [];
  const surf = (w.surface || '').trim();
  const reading = w.reading || '';
  if (!toks.length) return p.reading ? [[p.text, p.reading]] : null;
  const out = [];
  let changed = false;
  for (const t of toks) {
    const s = (t && t[0]) || '';
    const r = t && t[1];
    if (!r && reading && surf && /[\u4e00-\u9fff]/.test(s)) {
      if (s === surf) {
        out.push([s, reading]);
        changed = true;
        continue;
      }
      if (s.startsWith(surf) && s.length > surf.length) {
        out.push([surf, reading], [s.slice(surf.length), null]);
        changed = true;
        continue;
      }
    }
    out.push([s, r || null]);
  }
  return changed ? out : toks;
}

// 未预生成的新词：展开时按需生成，成功后原位替换「生成中」提示。
// topup=true 时用于已有但不足 5 条的词，静默补齐，失败保持原样。
const NB_PHRASE_WANT = 5;
function nbLoadPhrases(w, topup) {
  if (w._phrasing) return;
  if (topup ? w._toppedUp : w._phrased) return;
  w._phrasing = true;
  if (topup) w._toppedUp = true; else w._phrased = true;
  const clearHint = () => {
    const row = document.querySelector(`#nb-words .wordrow[data-wid="${w.word_id}"]`);
    const hint = row && row.querySelector('.nb-phrases-loading');
    if (hint) hint.remove();
  };
  api('/words/' + w.word_id + '/phrases').then(d => {
    w._phrasing = false;
    const have = (w.phrases || []).length;
    if (!d.items || d.items.length <= have) { clearHint(); return; }
    w.phrases = d.items;
    const row = document.querySelector(`#nb-words .wordrow[data-wid="${w.word_id}"]`);
    const old = row && row.querySelector('.nb-sents');
    if (old) old.replaceWith(nbBuildSents(w));
  }).catch(() => { w._phrasing = false; clearHint(); });
}

function nbBuildSents(w) {
  const wrap = document.createElement('div');
  wrap.className = 'nb-sents';
  const ph = nbPhraseBlock(w);
  if (ph) {
    wrap.appendChild(ph);
    if (!NB_SHARE && w.phrases.length < NB_PHRASE_WANT) nbLoadPhrases(w, true);
  } else if (!NB_SHARE) {
    const hint = document.createElement('p');
    hint.className = 'hint nb-phrases-loading';
    hint.textContent = '常用词组生成中…';
    wrap.appendChild(hint);
    nbLoadPhrases(w);
  }
  if (!w.sentences.length) wrap.insertAdjacentHTML('beforeend', '<p class="hint" style="margin-left:26px">暂无例句</p>');
  w.sentences.forEach((s, si) => {
    const row = document.createElement('div');
    row.className = 'nb-sent';
    row.innerHTML = `<div class="wrap"><div class="txt">${rubyHTML(s.ruby_tokens) || esc(s.text)}</div><div class="zh">${esc(s.translation || '')}</div></div>`;
    row.onclick = (e) => {
      e.stopPropagation();
      nbSelectWord(w, row.closest('.wordrow'));
      if (PL) nbPlayJumpToSent(w, si);
    };
    const ask = document.createElement('button');
    ask.className = 'ai-ask'; ask.textContent = '问AI'; ask.title = '就这句问 AI';
    ask.onclick = (e) => { e.stopPropagation(); openAiAsk(s, w); };
    row.appendChild(ask);
    const btn = document.createElement('button');
    btn.className = 'play'; btn.textContent = '▶'; btn.title = '点播';
    btn.onclick = (e) => { e.stopPropagation(); nbSelectWord(w, row.closest('.wordrow')); sayAudio(s.text, btn, false, s.ruby_tokens); };
    row.appendChild(btn);
    wrap.appendChild(row);
  });
  return wrap;
}

// 展开前会折叠其它词卡：被折叠的在点击行上方时页面缩短、该行会被顶上去，用滚动补偿把行钉在原位
function nbKeepRowStable(div, mutate) {
  const before = div.getBoundingClientRect().top;
  mutate();
  const drift = div.getBoundingClientRect().top - before;
  if (Math.abs(drift) >= 1) window.scrollBy(0, drift);
  // 展开/折叠改变页高，浏览器滚动锚定和补偿滚动都不是用户上滑：
  // 同步基准并清空方向累计，避免顶部吸顶操作区被误唤出
  nbHeadLastY = Math.max(0, window.scrollY);
  nbHeadAcc = 0;
  nbHeadDir = 0;
  const head = $('nb-headpin');
  if (head && nbHeadLastY <= NB_HEAD_TOP) {
    // 已回到顶部就自然归位，避免吸顶区留下空白；瞬时切换，不播放滑出动画
    head.style.transition = 'none';
    head.classList.remove('hide', 'floating');
    void head.offsetHeight;
    head.style.transition = '';
  }
}

function nbToggleWord(w, div) {
  const ex = div.querySelector('.nb-sents');
  if (ex) { ex.remove(); return; }
  nbKeepRowStable(div, () => {
    document.querySelectorAll('.nb-clips').forEach(x => x.remove());
    nbClipsClear();
    clipStopAll();
    document.querySelectorAll('.nb-sents').forEach(x => x.remove());
    div.appendChild(nbBuildSents(w));
  });
}

// ---- 生词本 / 影视原声：横滑剧照条，点图听原声 ----
function nbToggleClips(w, div) {
  const panel = div.querySelector('.nb-clips');
  if (panel) { panel.remove(); clipStopAll(); nbClipsClear(); setNbMode('play'); return; }
  nbKeepRowStable(div, () => {
    if (PL && !PL.paused) nbPlayPause(); // 只暂停全播：播放条保留，用户在条上按「继续」接着播
    setNbMode('clips');
    document.querySelectorAll('.nb-sents').forEach(x => x.remove());
    document.querySelectorAll('.nb-clips').forEach(x => x.remove());
    nbClipsClear();
    clipStopAll();
    const box = document.createElement('div');
    box.className = 'nb-clips';
    div.appendChild(box);
    nbLoadClips(w, box);
  });
}

// ---- 生词本 / 联想：💡 悬浮卡片（近义词 / 反义词 / 联想词），点词加入当前目录 ----
const ASSOC_CACHE = new Map();
let ASSOC_POP = null, ASSOC_WORD = null, ASSOC_ADDED = [];

function assocClose() {
  if (!ASSOC_POP) return;
  ASSOC_POP.remove();
  ASSOC_POP = null; ASSOC_WORD = null;
  document.removeEventListener('click', assocOutside, true);
  document.removeEventListener('keydown', assocEsc, true);
  window.removeEventListener('scroll', assocScroll, true);
  window.removeEventListener('resize', assocClose);
  if (ASSOC_ADDED.length) {
    const items = NB_WORDS[NB_CURDIR] || [];
    ASSOC_ADDED.forEach(it => { if (!items.some(x => x.word_id === it.word_id)) items.push(it); });
    NB_WORDS[NB_CURDIR] = items;
    ASSOC_ADDED = [];
    renderNbWords();
    toast('联想词已加入生词本');
  }
}
function assocOutside(e) {
  if (!ASSOC_POP) return;
  if (ASSOC_POP.contains(e.target) || (e.target.closest && e.target.closest('.word-assoc-btn, .vbsa-assoc'))) return;
  assocClose();
}
function assocEsc(e) {
  if (skipShortcut(e) || e.key !== 'Escape') return;
  e.preventDefault();
  assocClose();
}
function assocScroll(e) {
  if (ASSOC_POP && (e.target === ASSOC_POP || ASSOC_POP.contains(e.target))) return;
  assocClose();
}

function assocPlace(btn) {
  if (!ASSOC_POP || !btn || !btn.isConnected) return;
  const r = btn.getBoundingClientRect();
  const pw = ASSOC_POP.offsetWidth, ph = ASSOC_POP.offsetHeight;
  const left = Math.min(Math.max(8, r.right - pw), Math.max(8, innerWidth - pw - 8));
  let top = r.bottom + 8;
  if (top + ph > innerHeight - 8) top = Math.max(8, r.top - ph - 8);
  ASSOC_POP.style.left = left + 'px';
  ASSOC_POP.style.top = top + 'px';
}

function nbToggleAssoc(w, div, btn) {
  if (ASSOC_POP && ASSOC_WORD === w.word_id) { assocClose(); return; }
  assocClose();
  nbSelectWord(w, div);
  ASSOC_WORD = w.word_id;
  ASSOC_ADDED = [];
  const pop = document.createElement('div');
  pop.className = 'assoc-pop';
  pop._btn = btn;
  pop.innerHTML = `
    <div class="assoc-head">
      <span class="assoc-title"><span class="ic">${SVG_BULB}</span>联想</span>
      <button class="assoc-x" title="关闭">✕</button>
    </div>
    <div class="assoc-sub">${esc(w.surface)}${w.reading ? '（' + esc(w.reading) + '）' : ''}${w.meaning ? ' · ' + esc(w.meaning) : ''}</div>
    <div class="assoc-body"></div>`;
  document.body.appendChild(pop);
  ASSOC_POP = pop;
  pop.querySelector('.assoc-x').onclick = (e) => { e.stopPropagation(); assocClose(); };
  assocPlace(btn);
  document.addEventListener('click', assocOutside, true);
  document.addEventListener('keydown', assocEsc, true);
  window.addEventListener('scroll', assocScroll, true);
  window.addEventListener('resize', assocClose);
  assocLoad(w, pop);
}

async function assocLoad(w, pop) {
  const body = pop.querySelector('.assoc-body');
  const cached = ASSOC_CACHE.get(w.word_id);
  if (cached) { assocRender(pop, w, cached); return; }
  body.innerHTML = '<p class="assoc-hint">正在联想…（首次生成约需十几秒，之后直接读缓存）</p>';
  try {
    const r = await api('/words/' + w.word_id + '/association');
    ASSOC_CACHE.set(w.word_id, r.groups);
    if (ASSOC_POP === pop) assocRender(pop, w, r.groups);
  } catch (e) {
    if (ASSOC_POP !== pop) return;
    body.innerHTML = `<p class="assoc-hint">${esc(e.message || '联想失败，请重试')}</p>
      <button class="wclip-swap assoc-retry">重试 ↻</button>`;
    body.querySelector('.assoc-retry').onclick = (ev) => { ev.stopPropagation(); assocLoad(w, pop); };
    assocPlace(pop._btn);
  }
}

const ASSOC_GROUPS = [['synonyms', '近义词'], ['antonyms', '反义词'], ['related', '联想词']];
// assocInDir 当前目录是否已有这个词（打开卡片就标出已加入，点 ✓ 可直接取消）
function assocInDir(it) {
  const items = NB_WORDS[NB_CURDIR] || [];
  return items.find(x => x.surface === it.surface && (x.reading || '') === (it.reading || '')) || null;
}
function assocRender(pop, w, groups) {
  const body = pop.querySelector('.assoc-body');
  let html = '';
  for (const [key, label] of ASSOC_GROUPS) {
    const list = (groups && groups[key]) || [];
    if (!list.length) continue;
    html += `<div class="assoc-group"><div class="assoc-glabel">${label}</div><div class="assoc-chips">`;
    list.forEach((it, i) => {
      const mem = NB_CURDIR ? assocInDir(it) : null;
      html += `<div class="assoc-cell">
        <button class="assoc-chip${mem ? ' added' : ''}" data-g="${key}" data-i="${i}"${mem ? ` data-wid="${esc(mem.word_id)}"` : ''} title="${mem ? '已在生词本，点击取消加入' : '加入生词本'}">
          <span class="aw">${rubyWordHTML(it.surface, it.reading)}</span>
          <span class="am">${esc(it.meaning || '')}</span>
          <span class="ap">${mem ? '✓' : '＋'}</span>
        </button>
        <button class="assoc-say" data-g="${key}" data-i="${i}" title="听发音" aria-label="听发音">${SVG_SPEAK}</button>
      </div>`;
    });
    html += '</div></div>';
  }
  body.innerHTML = html || '<p class="assoc-hint">没有找到相关词</p>';
  body.querySelectorAll('.assoc-chip').forEach(btn => {
    const it = groups[btn.dataset.g][Number(btn.dataset.i)];
    btn.onclick = (e) => { e.stopPropagation(); assocToggle(w, it, btn); };
  });
  // 每词单独发音：只想听读音时不必先加入生词本
  body.querySelectorAll('.assoc-say').forEach(btn => {
    const it = groups[btn.dataset.g][Number(btn.dataset.i)];
    btn.onclick = (e) => {
      e.stopPropagation();
      sayAudio(it.surface, btn, false, it.reading ? [[it.surface, it.reading]] : null);
    };
  });
  assocPlace(pop._btn);
}

function assocToggle(w, it, btn) {
  if (btn.classList.contains('added')) assocRemove(it, btn);
  else assocAdd(w, it, btn);
}

async function assocAdd(w, it, btn) {
  const dir = NB_CURDIR;
  if (btn.disabled) return;
  if (!NB_CURDIR) { toast('先选择目录'); return; }
  btn.disabled = true;
  btn.classList.add('on');
  const ap = btn.querySelector('.ap');
  if (ap) ap.textContent = '…';
  try {
    const r = await api('/notebooks/dir/' + NB_CURDIR + '/words', {
      method: 'POST',
      body: JSON.stringify({ surface: it.surface, reading: it.reading, meaning: it.meaning }),
    });
    if (dir !== NB_CURDIR) return;
    if (ap) ap.textContent = '✓';
    btn.classList.add('added');
    btn.classList.remove('on');
    btn.disabled = false;
    if (r.word_id) btn.dataset.wid = r.word_id;
    btn.title = '已在生词本，点击取消加入';
    if (r.added) {
      ASSOC_ADDED.push({
        link_id: r.link_id, word_id: r.word_id, surface: r.surface,
        reading: r.reading, pos: r.pos, meaning: r.meaning, sentences: [],
      });
    }
    toast(r.added ? `已加入生词本：${it.surface}` : `已在生词本：${it.surface}`);
  } catch (e) {
    btn.disabled = false;
    btn.classList.remove('on');
    if (ap) ap.textContent = '＋';
    toast('加入失败：' + e.message);
  }
}

// assocRemove 取消加入：移除当前目录关联；词若无人使用且没有学习记录，后端会连词一起删掉
async function assocRemove(it, btn) {
  const dir = NB_CURDIR;
  if (btn.disabled) return;
  if (!NB_CURDIR) { toast('先选择目录'); return; }
  let wordId = btn.dataset.wid;
  if (!wordId) { const mem = assocInDir(it); if (mem) wordId = mem.word_id; }
  if (!wordId) { toast('这个词不在当前生词本里'); return; }
  btn.disabled = true;
  const ap = btn.querySelector('.ap');
  if (ap) ap.textContent = '…';
  try {
    const r = await api('/notebooks/dir/' + NB_CURDIR + '/words/' + wordId, { method: 'DELETE' });
    if (dir !== NB_CURDIR) return;
    const ai = ASSOC_ADDED.findIndex(x => x.word_id === wordId);
    if (ai >= 0) ASSOC_ADDED.splice(ai, 1);
    const items = NB_WORDS[NB_CURDIR] || [];
    const wi = items.findIndex(x => x.word_id === wordId);
    if (wi >= 0) { items.splice(wi, 1); NB_WORDS[NB_CURDIR] = items; renderNbWords(); }
    btn.disabled = false;
    btn.classList.remove('added');
    delete btn.dataset.wid;
    btn.title = '加入生词本';
    if (ap) ap.textContent = '＋';
    toast(r.removed ? `已从生词本移除：${it.surface}` : `这个词已不在生词本：${it.surface}`);
  } catch (e) {
    btn.disabled = false;
    btn.title = '已在生词本，点击取消加入';
    if (ap) ap.textContent = '✓';
    toast('取消失败：' + e.message);
  }
}

async function nbLoadClips(w, box) {
  const head = '<div class="nb-clips-head"><span class="usage-head">影视原声</span></div>';
  const cached = NB_CLIP_MEM.get(w.word_id);
  if (cached && cached.length) {
    nbClipsRender(box, cached, w, 6, NB_CLIP_META.get(w.word_id));
    return;
  }
  box.innerHTML = head + '<p class="hint">加载原声…</p>';
  let tries = 0;
  let autoTried = false;
  const showRetry = (msg) => {
    box.innerHTML = `${head}<p class="hint">${msg}</p>
      <button class="wclip-swap" data-act="retry">重新查找 ↻</button>`;
    const btn = box.querySelector('[data-act="retry"]');
    btn.onclick = async (e) => {
      e.stopPropagation();
      btn.disabled = true; btn.textContent = '重新排队…';
      try {
        await api('/words/' + w.word_id + '/clips', { method: 'POST' });
        tries = 0;
        setTimeout(tick, 1200);
      } catch (err) {
        toast('重新查找失败：' + err.message);
        showRetry(msg);
      }
    };
  };
  const tick = async () => {
    if (!box.isConnected) return;
    try {
      const r = await api('/words/' + w.word_id + '/clips');
      if (!box.isConnected) return;
      const items = r.items || [];
      if (items.length) {
        const meta = { expanded: !!r.expanded, can_expand: !!r.can_expand, max: r.max || 18 };
        NB_CLIP_MEM.set(w.word_id, items);
        NB_CLIP_META.set(w.word_id, meta);
        nbClipsRender(box, items, w, 6, meta);
        return;
      }
      if (!r.enabled) { box.innerHTML = head + '<p class="hint">原声例句服务暂不可用</p>'; return; }
      if (r.pending) {
        tries++;
        if (tries > 20) {
          box.innerHTML = head + '<p class="hint">原声仍在生成，稍后再展开查看</p>';
          return;
        }
        box.innerHTML = `${head}<p class="hint">原声例句生成中…（第一次遇到这个词，约需十几秒）</p>
          <div class="nb-clips-skel">${'<span></span>'.repeat(4)}</div>`;
        setTimeout(tick, 3000);
        return;
      }
      if (!r.status && !autoTried) {
        // 从未查过：进面板即按需入队，省一次手动点重试
        autoTried = true;
        box.innerHTML = head + '<p class="hint">第一次查找这个词的原声例句…</p>';
        try { await api('/words/' + w.word_id + '/clips', { method: 'POST' }); } catch {}
        if (!box.isConnected) return;
        setTimeout(tick, 1200);
        return;
      }
      showRetry(r.status === 'skipped' || r.status === 'failed'
        ? '暂未找到合适的原声例句' : '这个词还没有原声例句');
    } catch (e) {
      if (box.isConnected) showRetry('加载失败：' + esc(e.message));
    }
  };
  tick();
}

// nbClipsRender 生词本横条：先铺 6 条，滑到条尾自动铺下一批（往 DOM 追加、不整块重绘，
// 不打断滚动位置和正在播的原声）；铺完且后端还能补抓时，滑到底自动触发补抓。
function nbClipsRender(box, clips, w, shown, meta) {
  clipStopAll();
  meta = meta || {};
  const total = clips.length;
  let n = Math.max(1, Math.min(shown || 6, total));
  const view = clips.slice(0, n);
  let html = `<div class="nb-clips-head"><span class="usage-head">影视原声</span>
    <span class="nb-clips-count"></span></div>
    <div class="wclip-strip"></div><div class="wclip-detail"></div>
    <audio class="wclip-audio" preload="none"></audio>`;
  box.innerHTML = html;

  const countEl = box.querySelector('.nb-clips-count');
  const strip = box.querySelector('.wclip-strip');
  const audio = box.querySelector('audio');
  const detail = box.querySelector('.wclip-detail');
  const thumbs = [];
  let sel = 0;
  let fetching = false;
  const countText = () => n < total ? `${n} / ${total} 条` : `共 ${total} 条 · 点剧照听原声`;
  const moreBtnHTML = () => (n < total || meta.can_expand)
    ? '<button class="wclip-swap nb-clips-more" data-act="more">＋ 获取更多</button>' : '';
  const fillDetail = (i) => {
    const c = view[i];
    const src = [c.media_name || '原声',
      c.episode_title || (c.episode ? '第' + c.episode + '集' : '')].filter(Boolean).join(' · ');
    const zh = c.text_zh || c.text_en || '';
    const lang = c.zh_source === 'en' ? '<span class="wclip-lang">EN</span>' : '';
    detail.innerHTML = `<div class="wclip-line">
      <div class="wclip-text">${clipTextHTML(c)}</div>
      <button class="ai-ask wclip-ask" title="就这句问 AI">问AI</button>
    </div>
      ${zh ? `<div class="wclip-zh">${lang}${esc(zh)}</div>` : ''}
      <div class="wclip-foot"><span class="wclip-src">${esc(src)}</span>${moreBtnHTML()}</div>`;
    detail.querySelector('.wclip-ask').onclick = (e) => {
      e.stopPropagation();
      openAiAsk({ text: c.text_ja, translation: c.text_zh || c.text_en || '' }, w);
    };
  };
  const syncMoreBtn = () => {
    const btn = detail.querySelector('.nb-clips-more');
    if (!btn && (n < total || meta.can_expand)) fillDetail(sel);
    else if (btn && n >= total && !meta.can_expand) btn.remove();
  };
  const setOn = (on) => {
    thumbs.forEach((t, i) => {
      const icon = t.querySelector('.wclip-play');
      const active = on && i === sel;
      t.classList.toggle('on', active);
      if (icon) icon.textContent = active ? '⏸' : '▶';
    });
  };
  const playAt = (i) => {
    const c = view[i];
    if (!c.audio_url) { toast('这条没有音频'); return; }
    setNbMode('clips');
    if (sel === i && audio.src) {
      if (!audio.paused) { audio.pause(); return; }
      if (!audio.ended) { audio.play().catch(() => toast('音频播放失败')); return; }
    }
    sel = i;
    thumbs.forEach((t, j) => t.classList.toggle('sel', j === i));
    fillDetail(i);
    clipPauseOthers(audio);
    audio.src = c.audio_url;
    audio.play().catch(() => toast('音频播放失败'));
  };
  const makeThumb = (c, i) => {
    const t = document.createElement('button');
    t.className = 'wclip-thumb' + (i === 0 ? ' sel' : '');
    t.title = `播放第 ${i + 1} 条原声`;
    t.innerHTML = `${c.image_url ? `<img src="${esc(c.image_url)}" alt="" decoding="async" loading="lazy">` : '<span class="wclip-thumb-ph"></span>'}
      <span class="wclip-play">▶</span>`;
    t.onclick = (e) => { e.stopPropagation(); playAt(i); };
    return t;
  };
  // expandLocal 从在手片段里铺下一批：只追加剧照和改计数，不重绘面板
  const expandLocal = () => {
    if (n >= total) return false;
    const from = n;
    n = Math.min(n + 6, total);
    for (let i = from; i < n; i++) {
      view.push(clips[i]);
      const t = makeThumb(clips[i], i);
      thumbs.push(t);
      strip.appendChild(t);
    }
    countEl.textContent = countText();
    syncMoreBtn();
    return true;
  };
  // fillIfFits 宽屏横条可能不可滚、滑到底永不触发：铺得下就直接铺完
  const fillIfFits = () => {
    while (n < total && strip.scrollWidth <= strip.clientWidth + 4) expandLocal();
  };
  const atEnd = () => strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 48;
  const autoExpand = () => {
    if (!atEnd()) return;
    if (n < total) { expandLocal(); fillIfFits(); return; }
    if (meta.can_expand && !fetching) {
      fetching = true;
      nbExpandClips(w, box, clips, meta, n);
    }
  };

  view.forEach((c, i) => { const t = makeThumb(c, i); thumbs.push(t); strip.appendChild(t); });
  countEl.textContent = countText();
  fillDetail(0);
  fillIfFits();
  strip.addEventListener('scroll', autoExpand, { passive: true });

  const revealThumb = (i) => {
    const t = thumbs[i];
    if (!strip || !t) return;
    const sr = strip.getBoundingClientRect();
    const tr = t.getBoundingClientRect();
    const delta = (tr.left - sr.left) - (strip.clientWidth - tr.width) / 2;
    // smooth 滚动会被容器上的 scroll-snap 取消（Chrome），只能用瞬时滚动
    if (Math.abs(delta) > 2) strip.scrollLeft += delta;
  };
  audio.addEventListener('play', () => setOn(true));
  audio.addEventListener('pause', () => setOn(false));
  audio.addEventListener('ended', () => setOn(false));

  NB_CLIPS_CTL = {
    alive: () => box.isConnected,
    step: (d) => {
      playAt((sel + d + view.length) % view.length);
      revealThumb(sel);
    },
    toggle: () => playAt(sel),
  };
  detail.addEventListener('click', (e) => {
    if (!e.target.closest('.nb-clips-more')) return;
    e.stopPropagation();
    if (n < total) { expandLocal(); fillIfFits(); return; }
    if (meta.can_expand && !fetching) {
      fetching = true;
      nbExpandClips(w, box, clips, meta, n);
    }
  });
}

// nbExpandClips 老词补抓：每词只补一次，worker 追加新片段，前端轮询到新结果后展开下一批。
async function nbExpandClips(w, box, clips, meta, shown) {
  const btn = box.querySelector('.nb-clips-more');
  if (btn) { btn.disabled = true; btn.textContent = '正在获取更多…'; }
  const renderWith = async (r) => {
    const items = r.items || [];
    const m = { expanded: !!r.expanded, can_expand: !!r.can_expand, max: r.max || 18 };
    NB_CLIP_MEM.set(w.word_id, items);
    NB_CLIP_META.set(w.word_id, m);
    nbClipsRender(box, items, w, items.length > clips.length ? Math.min(shown + 6, items.length) : shown, m);
    return items.length;
  };
  try {
    const p = await api('/words/' + w.word_id + '/clips?more=1', { method: 'POST' });
    if (!box.isConnected) return;
    if (!p.pending) {
      const r = await api('/words/' + w.word_id + '/clips');
      if (!box.isConnected) return;
      const count = await renderWith(r);
      toast(count > clips.length ? `新增 ${count - clips.length} 条原声` : '没有更多原声片段了');
      return;
    }
    let tries = 0;
    const poll = async () => {
      if (!box.isConnected) return;
      try {
        const r = await api('/words/' + w.word_id + '/clips');
        if (!box.isConnected) return;
        if (r.pending) {
          if (tries < 48) {
            tries++;
            setTimeout(poll, 2500);
            return;
          }
          // 超时不写缓存：保留原数据和「获取更多」，后台完成后再点一次即可拿到
          nbClipsRender(box, clips, w, shown, meta);
          toast('仍在生成，稍后再试');
          return;
        }
        const count = await renderWith(r);
        if (count > clips.length) toast(`新增 ${count - clips.length} 条原声`);
        else toast('没有更多原声片段了');
      } catch (err) {
        if (box.isConnected) {
          toast('获取更多失败：' + err.message);
          nbClipsRender(box, clips, w, shown, meta);
        }
      }
    };
    setTimeout(poll, 1500);
  } catch (e) {
    toast('获取更多失败：' + e.message);
    if (box.isConnected) nbClipsRender(box, clips, w, shown, meta);
  }
}

// rubySpoken 把 ruby_tokens 展开成读音串；与原文相同或无注音时返回 ''（退回纯文本合成）
function rubySpoken(text, ruby) {
  const spoken = Array.isArray(ruby) && ruby.length
    ? ruby.map(([w, r]) => r || w || '').join('') : '';
  return spoken && spoken !== text ? spoken : '';
}

// sayAudio 任意文本发音：/audio/say（服务端 text_audio 缓存）+ 本地 IndexedDB 二级缓存
// ruby 传入时按注音合成，纠 Azure 多音字误读（如 町→ちょう）；缓存键带读音避免命中旧误读音频
function sayAudio(text, btn, retry, ruby, audible) {
  const spoken = rubySpoken(text, ruby);
  return playWordAudio(btn, signal => sayBlobURL(text, undefined, ruby, signal), {
    prefix: '点播失败：', tag: '句', audible, cacheKey: 'say:' + text + (spoken ? '|rb2:' + spoken : ''),
    retry: !retry && (() => sayAudio(text, btn, true, ruby, audible)),
  });
}

// ============ 问AI（句子/语法点上下文对话，MiniMax M3 最高思考）============
let AI_CTX = null;  // 句子：{text, ruby_tokens, translation, word}；语法点：{kind:'grammar', point_id}
let AI_ABORT = null;
function aiSetBusy(on) {
  const b = $('ai-send');
  if (!b) return;
  b.classList.toggle('stop', !!on);
  b.textContent = on ? '■' : '↑';
  b.title = on ? '停止生成' : '发送';
  b.setAttribute('aria-label', on ? '停止生成' : '发送');
  b.disabled = false;
}

async function openAiAsk(s, w, opts = {}) {
  AI_CTX = {
    text: s.text, ruby_tokens: s.ruby_tokens || [], translation: s.translation || '',
    word: { surface: w.surface, reading: w.reading || '', meaning: w.meaning || '' },
  };
  aiOpen(opts.histKey || AI_CTX.text, {
    hint: opts.hint || '可以问这句的任何问题：语法、助词、活用、使用场景、近义词辨析…',
    placeholder: opts.placeholder || '关于这句想问什么？',
    ctxHTML: `
      <div class="txt" style="font-size:15px">${rubyHTML(AI_CTX.ruby_tokens) || esc(AI_CTX.text)}</div>
      <div class="zh">${esc(AI_CTX.translation)}</div>
      <div class="zh lib-meta">生词：${esc(AI_CTX.word.surface)}${AI_CTX.word.reading ? '（' + esc(AI_CTX.word.reading) + '）' : ''} ${esc(AI_CTX.word.meaning)}</div>`,
  });
}

function openAiAskExample(p, e) {
  if (!p || !e) return;
  AI_CTX = { text: e.text, ruby_tokens: e.ruby_tokens || [], translation: e.translation || '' };
  aiOpen(e.text, {
    hint: '可以问这句例句的任何问题：语法、助词、活用、使用场景、近义词辨析…',
    placeholder: '关于这句例句想问什么？',
    ctxHTML: `
      <div class="txt" style="font-size:15px">${rubyHTML(AI_CTX.ruby_tokens) || esc(AI_CTX.text)}</div>
      <div class="zh">${esc(AI_CTX.translation)}</div>
      <div class="zh lib-meta">${esc(GRAM ? GRAM.title : '')} · ${esc(p.pattern)}</div>`,
  });
}

function openAiAskRecLine(l, idx) {
  if (!l) return;
  AI_CTX = { text: l.text, ruby_tokens: recTokens(l), translation: l.translation || '' };
  const meta = [
    REC ? recTitle(REC.lesson) : '',
    idx == null ? '' : `第 ${idx + 1} 句`,
  ].filter(Boolean).join(' · ');
  aiOpen(l.text, {
    hint: '可以问这句课文的任何问题：语法、助词、活用、使用场景、近义表达…',
    placeholder: '关于这句课文想问什么？',
    ctxHTML: `
      <div class="txt" style="font-size:15px">${rubyHTML(AI_CTX.ruby_tokens) || esc(AI_CTX.text)}</div>
      <div class="zh">${esc(AI_CTX.translation)}</div>
      <div class="zh lib-meta">${esc(meta)}</div>`,
  });
}

function openAiAskGrammar(p) {
  if (!p || !GRAM) return;
  AI_CTX = { kind: 'grammar', point_id: p.id };
  const sec = p.section === 'expression' ? '表达扩展' : '语法解释';
  aiOpen('g:' + p.id, {
    hint: '可以问这个语法点的任何问题：接续、意义、例句、易错点、近义表达辨析…',
    placeholder: '关于这个语法点想问什么？',
    ctxHTML: `
      <div class="txt" style="font-size:15px">${esc(p.pattern)}</div>
      ${p.formation ? `<div class="zh">接续：${esc(p.formation)}</div>` : ''}
      <div class="zh lib-meta">${esc(GRAM.title)} · ${sec}</div>`,
  });
}

function openAiAskGrammarClip(p, c) {
  if (!p || !c) return;
  const zh = c.text_zh || c.text_en || '';
  AI_CTX = { text: c.text_ja, ruby_tokens: [], translation: zh };
  aiOpen(c.text_ja, {
    hint: '可以问这句影视原声：语法、语气、使用场景、人物关系…',
    placeholder: '关于这句原声想问什么？',
    ctxHTML: `
      <div class="txt" style="font-size:15px">${esc(c.text_ja)}</div>
      ${zh ? `<div class="zh">${esc(zh)}</div>` : ''}
      <div class="zh lib-meta">${esc(GRAM ? GRAM.title : '')} · ${esc(p.pattern)}</div>`,
  });
}

// 刷视频字幕：以整句原声为上下文问 AI；历史按句子文本归并，与其它入口共用
function openAiAskWsf(c) {
  if (!c) return;
  AI_CTX = {
    text: c.text_ja,
    ruby_tokens: (c.ruby || []).map(t => [t[0], t[1] || '']),
    translation: c.text_zh || '',
    word: { surface: c.surface || '', reading: c.reading || '', meaning: c.meaning || '' },
  };
  const zh = c.text_zh || '';
  aiOpen(c.text_ja, {
    hint: '可以问这句影视原声的任何问题：语法、语气、使用场景、人物关系…',
    placeholder: '关于这句原声想问什么？',
    ctxHTML: `
      <div class="txt" style="font-size:15px">${rubyHTML(AI_CTX.ruby_tokens) || esc(c.text_ja)}</div>
      ${zh ? `<div class="zh">${esc(zh)}</div>` : ''}
      <div class="zh lib-meta">生词：${esc(c.surface)}${c.reading ? '（' + esc(c.reading) + '）' : ''} ${esc(c.meaning || '')}</div>`,
  });
}

async function aiOpen(histKey, { hint, placeholder, ctxHTML }) {
  if (AI_ABORT) { AI_ABORT.abort(); AI_ABORT = null; aiSetBusy(false); }
  $('ai-ctx').innerHTML = `
    <button class="ai-clear" id="ai-clear" title="清空聊天记录">清空记录</button>
    ${ctxHTML}`;
  $('ai-msgs').innerHTML = '<p class="hint">载入聊天记录…</p>';
  $('ai-q').value = '';
  $('ai-q').placeholder = placeholder;
  go('aiask');
  const request = requests.begin('chat');
  const focusQuestion = pendingFocus('aiask', $('ai-q'));
  const clearBtn = $('ai-clear');
  clearBtn.onclick = async () => {
    if (!clearBtn.dataset.arm) {
      clearBtn.dataset.arm = '1';
      clearBtn.textContent = '再点一次清空';
      clearTimeout(clearBtn._armTimer);
      clearBtn._armTimer = setTimeout(() => {
        delete clearBtn.dataset.arm;
        clearBtn.textContent = '清空记录';
      }, 3000);
      return;
    }
    clearTimeout(clearBtn._armTimer);
    delete clearBtn.dataset.arm;
    clearBtn.disabled = true;
    clearBtn.textContent = '清空中…';
    try {
      await api('/ai/chat?text=' + encodeURIComponent(histKey), { method: 'DELETE' });
    } catch (e) {
      clearBtn.disabled = false;
      clearBtn.textContent = '清空记录';
      toast('清空失败：' + e.message);
      return;
    }
    clearBtn.disabled = false;
    clearBtn.textContent = '清空记录';
    $('ai-msgs').innerHTML = `<p class="hint">${esc(hint)}</p>`;
    toast('已清空聊天记录');
  };
  const HINT = `<p class="hint">${esc(hint)}</p>`;
  try {
    const r = await api('/ai/chat?text=' + encodeURIComponent(histKey), request);
    const items = r.items || [];
    $('ai-msgs').innerHTML = items.length ? '' : HINT;
    for (const m of items) {
      if (m.role === 'user') aiBubble('user', esc(m.content));
      else aiBubble('ai', '<div class="ai-reply">' + mdRender(m.content) + '</div>');
    }
  } catch {
    if (request.current()) $('ai-msgs').innerHTML = HINT;
  }
  setTimeout(() => { if (request.current()) focusQuestion(); }, 50);
}

function aiBubble(role, html) {
  const d = document.createElement('div');
  d.className = 'ai-bub ' + role;
  d.innerHTML = html;
  $('ai-msgs').appendChild(d);
  d.scrollIntoView({ block: 'end' });
  return d;
}

// mdRender 轻量 Markdown 渲染：先整体转义（防 XSS）再套标签；
// 支持 围栏代码/行内代码/表格/标题/分割线/引用/有序无序列表/加粗/斜体/链接/段落换行。
function mdRender(src) {
  const codes = [];
  let s = String(src).replace(/```([\s\S]*?)```/g, (m, c) => {
    codes.push(esc(c));
    return '\u0000' + (codes.length - 1) + '\u0000';
  });
  s = esc(s);
  // 表格：连续的 | 行
  s = s.replace(/(^|\n)((?:\|[^\n]*\|(?:\n|$))+)/g, (m, pre, block) => {
    const rows = block.trim().split('\n');
    const isSep = r => /^[\s|:-]+$/.test(r) && r.includes('-');
    const cells = r => r.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
    let html = '<table>', head = true;
    for (const r of rows) {
      if (isSep(r)) continue;
      const tag = head ? 'th' : 'td';
      head = false;
      html += '<tr>' + cells(r).map(c => '<' + tag + '>' + c + '</' + tag + '>').join('') + '</tr>';
    }
    return pre + html + '</table>';
  });
  // 标题 / 分割线 / 引用 / 列表
  s = s.replace(/^#### (.+)$/gm, '<h6>$1</h6>')
    .replace(/^### (.+)$/gm, '<h5>$1</h5>')
    .replace(/^## (.+)$/gm, '<h4>$1</h4>')
    .replace(/^# (.+)$/gm, '<h3>$1</h3>')
    .replace(/^---+$/gm, '<hr>')
    .replace(/(^|\n)((?:&gt; ?.*(?:\n|$))+)/g, (m, pre, block) =>
      pre + '<blockquote>' + block.trim().split('\n').map(l => l.replace(/^&gt; ?/, '').trimEnd()).join('<br>') + '</blockquote>')
    .replace(/(^|\n)((?:[ \t]*[-*][ \t].+(?:\n|$))+)/g, (m, pre, block) =>
      pre + '<ul>' + block.trim().split('\n').map(l => '<li>' + l.replace(/^[ \t]*[-*][ \t]/, '') + '</li>').join('') + '</ul>')
    .replace(/(^|\n)((?:[ \t]*\d+\.[ \t].+(?:\n|$))+)/g, (m, pre, block) =>
      pre + '<ol>' + block.trim().split('\n').map(l => '<li>' + l.replace(/^[ \t]*\d+\.[ \t]/, '') + '</li>').join('') + '</ol>');
  // 行内：代码 / 加粗 / 斜体 / 链接
  s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*<])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, label, url) => `<a href="${escAttr(url)}" target="_blank" rel="noopener">${label}</a>`);
  // 段落：空行分段，段内换行 <br>；块级与代码占位不包 <p>
  s = s.split(/\n{2,}/).map(blk => {
    blk = blk.trim();
    if (!blk || /^\u0000\d+\u0000$/.test(blk)) return blk;
    if (/^<(h\d|ul|ol|table|blockquote|hr|pre)/.test(blk)) return blk;
    return '<p>' + blk.replace(/\n/g, '<br>') + '</p>';
  }).join('');
  // 还原围栏代码（内容已转义）
  s = s.replace(/\u0000(\d+)\u0000/g, (m, i) => '<pre><code>' + codes[+i].trim() + '</code></pre>');
  return s;
}

async function aiSend() {
  if (AI_ABORT) { AI_ABORT.abort(); return; }
  const q = $('ai-q').value.trim();
  if (!q || !AI_CTX) return;
  $('ai-q').value = '';
  aiBubble('user', esc(q));
  aiRun(q, aiBubble('ai', ''));
}

// aiRun：在指定气泡内跑一次提问请求（思考/回复流式渲染）。
// 失败时显示原因 + 「重试」按钮：重试复用该气泡重发同一问题，不重复追加提问气泡。
async function aiRun(q, bub) {
  bub.innerHTML =
    '<div class="ai-thinking">思考中<span class="dots"></span></div>' +
    '<pre class="ai-thinklive" hidden></pre>' +
    '<div class="ai-reply"></div>';
  bub.scrollIntoView({ block: 'end' });
  const thk = bub.querySelector('.ai-thinking');
  const live = bub.querySelector('.ai-thinklive');
  const rep = bub.querySelector('.ai-reply');
  requests.cancel('chat');
  const ctl = new AbortController();
  AI_ABORT = ctl;
  const focusQuestion = pendingFocus('aiask', $('ai-q'));
  aiSetBusy(true);
  let reply = '', reasoning = '', completed = false;
  let replyFrame = null;
  try {
    const r = await fetchAuth('/api/v1/ai/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...AI_CTX, question: q }),
      signal: ctl.signal,
    });
    if (!r.ok) {
      const j = await r.json().catch(() => null);
      throw new Error(j && j.error ? j.error.message : 'HTTP ' + r.status);
    }
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        let ev = '', data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) ev = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!data) continue;
        if (ev === 'think') {
          reasoning += JSON.parse(data);
          live.hidden = false;
          live.textContent = reasoning.length > 20000 ? '…' + reasoning.slice(-20000) : reasoning;
          live.scrollTop = live.scrollHeight;
        } else if (ev === 'text') {
          reply += JSON.parse(data);
          if (!rep.dataset.on) { rep.dataset.on = '1'; thk.style.display = 'none'; live.hidden = true; }
          if (replyFrame === null) {
            replyFrame = requestAnimationFrame(() => {
              replyFrame = null;
              rep.innerHTML = mdRender(reply); // 不跟随滚动：内容增长时不把视图拉到末尾
            });
          }
        } else if (ev === 'done') {
          completed = true;
          const j = JSON.parse(data);
          reply = j.reply || reply;
          reasoning = j.reasoning || reasoning;
        } else if (ev === 'error') {
          throw new Error(JSON.parse(data).message || 'AI 异常');
        }
      }
    }
    if (!completed || !reply) throw new Error('AI 返回空回复');
    thk.style.display = 'none';
    live.remove();
    if (reasoning) {
      const det = document.createElement('details');
      det.className = 'ai-reason';
      det.innerHTML = '<summary>思考过程</summary>';
      const pre = document.createElement('pre');
      pre.textContent = reasoning;
      det.appendChild(pre);
      bub.insertBefore(det, rep);
    }
    rep.innerHTML = mdRender(reply);
  } catch (e) {
    thk.style.display = 'none';
    live.remove();
    if (e && e.name === 'AbortError') {
      if (AI_ABORT !== ctl || CUR_SCREEN !== 'aiask') return;
      if (reply) {
        rep.innerHTML = mdRender(reply) + '<div class="ai-stopped">已停止生成</div>';
      } else {
        rep.innerHTML = '<span class="hint">已停止生成。</span>';
      }
      if (!$('ai-q').value.trim()) $('ai-q').value = q;
      focusQuestion();
      return;
    }
    rep.innerHTML = '<span class="ai-err">请求失败：' + esc(e.message) + '</span>';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ai-retry';
    btn.textContent = '重试';
    btn.onclick = () => aiRun(q, bub);
    rep.appendChild(btn);
  } finally {
    if (replyFrame !== null) cancelAnimationFrame(replyFrame);
    if (AI_ABORT === ctl) {
      AI_ABORT = null;
      aiSetBusy(false);
    }
  }
}

// ============ 列表连播（▶ 全播）============
// 顺序：每词读 word 次 → 其例句逐句各读 sent 次；整表循环 loop 次。仅日语音频。
let PL_CFG = (() => {
  const def = { word: 2, phrase: 1, sent: 1, loop: 1, wgap: 1, pgap: 1, sgap: 1, wrate: 1, prate: 1, srate: 1, wmean: true, pmean: true, smean: true };
  try { return Object.assign(def, JSON.parse(localStorage.getItem('ts_nb_play_cfg') || '{}')); }
  catch { return def; }
})();
let PL = null;

const ZH_VOICE = 'zh-CN-XiaoxiaoNeural'; // 中文含义/翻译专用音色

// zhSpeechText 全播朗读中文含义前的清洗：词义里混着音调（⓪①②）、词性（[名、他Ⅲ]）、
// 日语读法/词源夹注，中文 TTS 不该念出来。显示仍用原文，只清洗送合成的文本。
function zhSpeechText(s) {
  let t = String(s || '');
  t = t.replace(/[\u24EA\u2460-\u2473]/g, ' ');                       // 音调 ⓪①②…
  t = t.replace(/\[[^\]]*\]|［[^］]*］/g, ' ');                        // 词性等方括号标记
  t = t.replace(/[（(][^）)]*[）)]/g,
    m => /[\u3041-\u3096\u30A1-\u30FA\u30FC A-Za-z]/.test(m) ? ' ' : m); // 含假名/拉丁的夹注
  t = t.replace(/〔[^〕]*〕/g, ' ');                                   // 语源括注
  t = t.replace(/[\u3041-\u3096\u30A1-\u30FA\u30FC]+/g, ' ');         // 残留假名
  t = t.replace(/[A-Za-z][A-Za-z .'’-]*/g, ' ');                      // 英文/罗马字
  t = t.replace(/[·・｜|]/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/\s+([，。；：、！？,;:.!?])/g, '$1');
  return t.replace(/^[,，、;；:：.。\-—]+|[,，、;；:：.。\-—]+$/g, '').trim();
}

async function sayBlobURL(text, voice, ruby, signal) {
  // 日语（无 voice）与 sayAudio 共用缓存键，带注音时按读音合成，避免全播把 良い 读成 いい
  const spoken = voice ? '' : rubySpoken(text, ruby);
  const key = voice ? 'say:' + voice + ':' + text
    : 'say:' + text + (spoken ? '|rb2:' + spoken : '');
  const hit = await idbGet(key);
  if (hit && hit.blob && hit.blob.size >= 1024) { idbTouch(key); return URL.createObjectURL(hit.blob); }
  const r = await fetchAuth('/api/v1/audio/say', {
    signal, method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(spoken ? { text, ruby } : voice ? { text, voice } : { text }),
  });
  if (!r.ok) throw new Error(await audioErrMsg(r));
  const blob = await r.blob();
  idbPut(key, blob);
  return URL.createObjectURL(blob);
}

function nbPlayItems() {
  const items = [];
  (NB_WORDS[NB_CURDIR] || []).forEach(w => {
    for (let k = 0; k < PL_CFG.word; k++) {
      items.push({ kind: 'word', w });
      const say = zhSpeechText(w.meaning);
      if (PL_CFG.wmean && say) items.push({ kind: 'wmean', w, say });
    }
    const phrases = w.phrases || [];
    if (PL_CFG.phrase > 0 && phrases.length) {
      phrases.forEach((p, pi) => {
        for (let k = 0; k < PL_CFG.phrase; k++) {
          items.push({ kind: 'phrase', w, p, pi });
          if (PL_CFG.pmean && p.translation) items.push({ kind: 'pmean', w, p, pi });
        }
      });
    }
    (w.sentences || []).forEach((s, si) => {
      for (let k = 0; k < PL_CFG.sent; k++) {
        items.push({ kind: 'sent', w, s, si });
        if (PL_CFG.smean && s.translation) items.push({ kind: 'smean', w, s, si });
      }
    });
  });
  return items;
}

async function nbPlayStart() {
  nbPlayStop();
  if (REC_AUDIO) {
    try { REC_AUDIO.pause(); } catch (e) {}
    REC_STOP_AT = null;
    syncRecPlayBtn();
  }
  clipStopAll();
  closeNbPicker();
  const items = nbPlayItems();
  if (!items.length) { toast('本目录没有可播放内容'); return; }
  let start = 0;
  if (NB_SEL_WORD) {
    const k = items.findIndex(it => it.w.word_id === NB_SEL_WORD);
    if (k > 0) start = k;
  }
  PL = { items, i: start, loop: 0, audio: audioCoordinator.create(), follow: true, autoScrolling: false, paused: false };
  const player = PL;
  PL.audio.addEventListener('ended', () => { if (PL === player) nbPlayNext(); });
  PL.audio.addEventListener('error', () => { if (PL !== player) return; toast('音频播放出错，跳下一条'); nbPlayNext(); });
  // 部分移动端浏览器要等元数据就绪才认 playbackRate：加载后补设一次
  PL.audio.addEventListener('loadedmetadata', () => {
    if (!PL) return;
    const rate = rateFor(PL.items[PL.i]);
    PL.audio.defaultPlaybackRate = rate;
    PL.audio.playbackRate = rate;
  });
  $('nb-now-pause').textContent = '⏸ 暂停';
  $('nb-now-pip').hidden = !PIP_OK;
  $('nb-nowbar').hidden = false;
  document.body.classList.add('nb-playing');
  if (PIP_WIN) { PIP_SRC = 'nb'; PIP_SIG = ''; pipRender(true); }
  await nbPlayStep();
}

function nbPlayStop() {
  requests.cancel('playlist');
  if (PL) {
    clearTimeout(PL.gapTimer);
    PL.audio.pause();
    audioCoordinator.release(PL.audio.src);
    PL = null;
  }
  document.querySelectorAll('#nb-words .playing').forEach(x => x.classList.remove('playing'));
  const bar = $('nb-nowbar');
  if (bar) bar.hidden = true;
  document.body.classList.remove('nb-playing');
}

async function nbPlayNext() {
  if (!PL) return;
  const gap = gapFor(PL.items[PL.i]);
  PL.i++;
  if (PL.i >= PL.items.length) {
    PL.loop++;
    if (PL.loop >= PL_CFG.loop) { nbPlayStop(); toast('播放完成'); return; }
    PL.i = 0;
  }
  // 停顿用定时器实现；暂停时挂起，继续时立刻补上推进
  clearTimeout(PL.gapTimer);
  if (gap > 0) {
    PL.gapTimer = setTimeout(() => {
      if (!PL) return;
      if (PL.paused) { PL.gapPending = true; return; }
      nbPlayStep();
    }, gap * 1000);
  } else {
    await nbPlayStep();
  }
}

// 程序滚动窗口按"静默期"续期而非定时长：smooth 滚动实测可达 ~1s，
// 固定窗口会把动画尾部的 scroll 事件误判成用户滚动，导致跟随一次就永久失效。
let autoScrollTimer = 0, autoScrollDeadline = 0;
function beginAutoScroll() {
  PL.autoScrolling = true;
  autoScrollDeadline = Date.now() + 2500;
  armAutoScrollEnd();
}
function armAutoScrollEnd() {
  clearTimeout(autoScrollTimer);
  autoScrollTimer = setTimeout(() => { if (PL) PL.autoScrolling = false; }, 200);
}
// 用户明确手势：立刻结束程序滚动窗口并停止跟随
function userScrolled() {
  if (!PL) return;
  clearTimeout(autoScrollTimer);
  PL.autoScrolling = false;
  PL.follow = false;
}
// 跟随时把正在播放的词/句平滑滚到屏幕中央。
// 手动滚动接管后（follow=false）只要播放项还在视口里就不打扰；
// 一旦播放项跑出视口（接管所致或列表推进），立即拉回中央并恢复跟随——
// 手机上轻微划动就会触发接管，旧逻辑会让后半程彻底失去居中（2026-11-06 报障）。
function nbScrollToPlaying(el) {
  if (!PL) return;
  const r = el.getBoundingClientRect();
  const inView = r.top >= 0 && r.bottom <= innerHeight;
  if (!PL.follow && inView) return;
  beginAutoScroll();
  el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  PL.follow = true;
}

// 播放中点词跳转：从该词第一条音频开始继续往后播
function nbPlayJumpTo(w) {
  if (!PL) return false;
  const idx = PL.items.findIndex(it => it.w === w);
  if (idx < 0) return false;
  nbPlayJumpToIndex(idx);
  return true;
}

// 播放中点句跳转：从该句音频开始继续往后播
function nbPlayJumpToSent(w, si) {
  if (!PL) return false;
  const idx = PL.items.findIndex(it => it.kind === 'sent' && it.w === w && it.si === si);
  if (idx < 0) return false;
  nbPlayJumpToIndex(idx);
  return true;
}

// 播放中点词组跳转：从该词组音频开始继续往后播
function nbPlayJumpToPhrase(w, p) {
  if (!PL) return false;
  const idx = PL.items.findIndex(it => it.kind === 'phrase' && it.w === w && it.p === p);
  if (idx < 0) return false;
  nbPlayJumpToIndex(idx);
  return true;
}

function nbPlayJumpToIndex(idx) {
  setNbMode('play'); // 跳词句即回到全播模式
  PL.i = idx;
  PL.follow = true;
  PL.paused = false;
  PL.gapPending = false;
  clearTimeout(PL.gapTimer);
  $('nb-now-pause').textContent = '⏸ 暂停';
  try { PL.audio.pause(); } catch (e) {}
  clipStopAll(); // 跳词时停掉原声面板音频，避免和全播两路重叠
  nbPlayStep();
}

// 方向键跳转：只在「单词读音 / 词组 / 例句原声」之间走，跳过中文含义/翻译与同一项的重复遍数
function nbPlayUnits() {
  const units = [];
  PL.items.forEach((it, i) => {
    if (it.kind !== 'word' && it.kind !== 'sent' && it.kind !== 'phrase') return;
    const p = units[units.length - 1];
    if (p && p.kind === it.kind && p.w === it.w && p.si === it.si && p.pi === it.pi) return;
    units.push({ kind: it.kind, w: it.w, si: it.si, pi: it.pi, i });
  });
  return units;
}

function nbPlaySkip(step) {
  if (!PL) return false;
  const units = nbPlayUnits();
  let u = -1;
  for (let k = 0; k < units.length; k++) if (units[k].i <= PL.i) u = k;
  const t = units[u + step];
  if (!t) return false;
  nbPlayJumpToIndex(t.i);
  return true;
}

// 暂停/继续：同一 Audio 元素 pause/play，续播即从暂停处继续
function nbPlayPause() {
  if (!PL) return;
  if (PL.paused) {
    PL.paused = false;
    setNbMode('play'); // 从播放条继续全播：空格回到全播模式
    $('nb-now-pause').textContent = '⏸ 暂停';
    clipStopAll(); // 继续全播时停掉原声面板里的音频，避免两路声音重叠
    if (PL.gapPending) { PL.gapPending = false; nbPlayStep(); return; } // 停顿中暂停：继续时直接推进
    if (PL.loading) return;
    const player = PL;
    playUnlock(PL.audio).catch(() => { if (PL === player && !PL.paused) nbPlayNext(); });
  } else {
    PL.paused = true;
    $('nb-now-pause').textContent = '▶ 继续';
    try { PL.audio.pause(); } catch (e) {}
  }
}

function nbPlayHighlight(it) {
  document.querySelectorAll('#nb-words .playing').forEach(x => x.classList.remove('playing'));
  const words = NB_WORDS[NB_CURDIR] || [];
  const row = document.querySelectorAll('#nb-words .wordrow')[words.indexOf(it.w)];
  if (!row) return;
  row.classList.add('playing');
  // 播放期只展开不折叠：向下增长不拉动视口，折叠上方内容才会造成跳动
  if (!row.querySelector('.nb-sents')) row.appendChild(nbBuildSents(it.w));
  const eff = it.kind === 'wmean' ? 'word' : it.kind === 'smean' ? 'sent' : it.kind === 'pmean' ? 'phrase' : it.kind;
  if (eff === 'sent') {
    const sr = row.querySelectorAll('.nb-sent')[it.si];
    if (sr) { sr.classList.add('playing'); nbScrollToPlaying(sr); }
  } else if (eff === 'phrase') {
    const pr = row.querySelectorAll('.nb-phrase')[it.pi];
    if (pr) { pr.classList.add('playing'); nbScrollToPlaying(pr); }
  } else {
    nbScrollToPlaying(row);
  }
  const wi = words.indexOf(it.w) + 1;
  const zh = it.kind === 'wmean' ? ` · 中文：${(it.say || '').slice(0, 14)}`
    : it.kind === 'smean' ? ` · 中文：${(it.s.translation || '').slice(0, 14)}`
    : it.kind === 'pmean' ? ` · 中文：${(it.p.translation || '').slice(0, 14)}` : '';
  const sent = eff === 'sent' ? ` · 句 ${it.si + 1}/${(it.w.sentences || []).length}：${it.s.text.slice(0, 18)}`
    : eff === 'phrase' ? ` · 词组 ${it.pi + 1}/${(it.w.phrases || []).length}：${it.p.text.slice(0, 18)}` : ' · 单词';
  $('nb-now-text').textContent = `遍 ${PL.loop + 1}/${PL_CFG.loop} · 词 ${wi}/${words.length} ${it.w.surface}${sent}${zh}`;
}

async function nbPlayStep() {
  if (!PL) return;
  const it = PL.items[PL.i];
  nbPlayHighlight(it);
  const request = requests.begin('playlist');
  PL.loading = true;
  const pl = PL, idx = PL.i; // 连续跳转时丢弃过期请求，避免旧音频盖掉新选的项
  try {
    let url;
    if (it.kind === 'word') url = await wordAudioBlobURL(it.w.word_id, it.w.reading, false, request.signal);
    else if (it.kind === 'wmean') url = await sayBlobURL(it.say, ZH_VOICE, undefined, request.signal);
    else if (it.kind === 'pmean') url = await sayBlobURL(it.p.translation, ZH_VOICE, undefined, request.signal);
    else if (it.kind === 'phrase') url = await sayBlobURL(it.p.text, undefined, phraseSpeechRuby(it.w, it.p), request.signal);
    else if (it.kind === 'smean') url = await sayBlobURL(it.s.translation, ZH_VOICE, undefined, request.signal);
    else url = await sayBlobURL(it.s.text, undefined, it.s.ruby_tokens, request.signal);
    if (!request.current() || PL !== pl || PL.i !== idx) { audioCoordinator.release(url); return; }
    audioCoordinator.release(PL.audio.src);
    PL.loading = false;
    PL.audio.src = url;
    const rate = rateFor(it);
    PL.audio.defaultPlaybackRate = rate;
    PL.audio.playbackRate = rate;
    if (!PL.paused) await playUnlock(PL.audio, request.signal);
  } catch (e) {
    if (!request.current() || PL !== pl || PL.i !== idx) return;
    PL.loading = false;
    if (PL.paused) { PL.gapPending = true; return; }
    toast('获取音频失败，跳过：' + e.message);
    nbPlayNext();
  }
}

// gapFor 每条音频播完后的停顿秒数：词系/词组系/句系分开配
function gapFor(it) {
  if (!it) return 0;
  if (it.kind === 'word' || it.kind === 'wmean') return PL_CFG.wgap || 0;
  if (it.kind === 'phrase' || it.kind === 'pmean') return PL_CFG.pgap || 0;
  return PL_CFG.sgap || 0;
}

// rateFor 每组音频的倍速：单词与其中文含义同速，词组与译文同速，例句与句译同速
function rateFor(it) {
  if (!it) return 1;
  if (it.kind === 'word' || it.kind === 'wmean') return PL_CFG.wrate || 1;
  if (it.kind === 'phrase' || it.kind === 'pmean') return PL_CFG.prate || 1;
  return PL_CFG.srate || 1;
}

// 预设里没有的旧倍速值（手工改过 localStorage 等）补一个选项，避免下拉显示空白
function setRateSel(id, v) {
  const sel = $(id);
  sel.value = String(v);
  if (sel.value) return;
  const opt = document.createElement('option');
  opt.value = String(v);
  opt.textContent = v + '×';
  sel.appendChild(opt);
  sel.value = String(v);
}

function openNbCfg() {
  $('cfg-word').value = PL_CFG.word;
  $('cfg-phrase').value = PL_CFG.phrase == null ? 1 : PL_CFG.phrase;
  $('cfg-sent').value = PL_CFG.sent;
  $('cfg-loop').value = PL_CFG.loop;
  $('cfg-wgap').value = PL_CFG.wgap == null ? 1 : PL_CFG.wgap;
  $('cfg-pgap').value = PL_CFG.pgap == null ? 1 : PL_CFG.pgap;
  $('cfg-sgap').value = PL_CFG.sgap == null ? 1 : PL_CFG.sgap;
  setRateSel('cfg-wrate', PL_CFG.wrate || 1);
  setRateSel('cfg-prate', PL_CFG.prate || 1);
  setRateSel('cfg-srate', PL_CFG.srate || 1);
  $('cfg-wmean').checked = !!PL_CFG.wmean;
  $('cfg-pmean').checked = !!PL_CFG.pmean;
  $('cfg-smean').checked = !!PL_CFG.smean;
  $('nb-cfg-mask').style.display = 'flex';
}
function saveNbCfg() {
  const c = v => Math.min(99, Math.max(1, parseInt(v, 10) || 1));
  const c0 = v => Math.min(99, Math.max(0, parseInt(v, 10) || 0));
  const g = v => Math.min(10, Math.max(0, parseInt(v, 10) || 0));
  const rt = v => Math.min(2, Math.max(0.5, parseFloat(v) || 1));
  const prev = PL_CFG;
  PL_CFG = {
    word: c($('cfg-word').value), phrase: c0($('cfg-phrase').value), sent: c($('cfg-sent').value), loop: c($('cfg-loop').value),
    wgap: g($('cfg-wgap').value), pgap: g($('cfg-pgap').value), sgap: g($('cfg-sgap').value),
    wrate: rt($('cfg-wrate').value), prate: rt($('cfg-prate').value), srate: rt($('cfg-srate').value),
    wmean: $('cfg-wmean').checked, pmean: $('cfg-pmean').checked, smean: $('cfg-smean').checked,
  };
  localStorage.setItem('ts_nb_play_cfg', JSON.stringify(PL_CFG));
  $('nb-cfg-mask').style.display = 'none';
  toast(`已保存：词 ×${PL_CFG.word} · 词组 ×${PL_CFG.phrase} · 句 ×${PL_CFG.sent} · 循环 ×${PL_CFG.loop}`);
  if (PL) { // 倍速即时生效：当前这条音频不用重播就能变速
    PL.audio.defaultPlaybackRate = rateFor(PL.items[PL.i]);
    PL.audio.playbackRate = rateFor(PL.items[PL.i]);
  }
  const changed = prev.word !== PL_CFG.word || prev.phrase !== PL_CFG.phrase || prev.sent !== PL_CFG.sent ||
    !!prev.wmean !== !!PL_CFG.wmean || !!prev.pmean !== !!PL_CFG.pmean || !!prev.smean !== !!PL_CFG.smean;
  if (changed) nbPlayApplyCfg();
  else if (PL) nbPlayHighlight(PL.items[PL.i]); // 只改进度类设置时刷新「遍 x/y」显示
}

// 全播中改播放设置：按新配置重建序列，从当前所在的词/句块重新开始（间隔与循环次数本就实时生效）
function nbPlayApplyCfg() {
  if (!PL) return;
  const cur = PL.items[PL.i];
  const items = nbPlayItems();
  if (!items.length) { nbPlayStop(); return; }
  PL.items = items;
  let idx = -1;
  if (cur) {
    if (cur.kind === 'word' || cur.kind === 'wmean')
      idx = items.findIndex(x => x.kind === 'word' && x.w === cur.w);
    else if (cur.kind === 'phrase' || cur.kind === 'pmean')
      idx = items.findIndex(x => x.kind === 'phrase' && x.w === cur.w && x.pi === cur.pi);
    else
      idx = items.findIndex(x => x.kind === 'sent' && x.w === cur.w && x.si === cur.si);
  }
  if (idx < 0) idx = Math.min(PL.i, items.length - 1);
  clearTimeout(PL.gapTimer);
  PL.gapPending = false;
  PL.i = idx;
  PL.follow = true;
  try { PL.audio.pause(); } catch (e) {}
  nbPlayStep();
}

// ============ 语法本（语法解释 + 表达扩展，例句联动课文本/生词本）============
let GRAM_BOOK = localStorage.getItem('gram-book') || '初级上';
let GRAM_LESSONS = null, GRAM = null;
let GRAM_LIST_Y = 0;

function gramBookOfLesson(no) {
  if (no >= 40) return '高级';
  if (no >= 33) return '中级下';
  if (no >= 26) return '中级上';
  if (no >= 17) return '初级下';
  return '初级上';
}

function renderGraBooks() {
  document.querySelectorAll('#gra-books .gra-book').forEach(b => {
    b.classList.toggle('on', b.dataset.book === GRAM_BOOK);
    b.setAttribute('aria-selected', String(b.dataset.book === GRAM_BOOK));
  });
}

async function setGrammarBook(book) {
  if (book === GRAM_BOOK) return;
  GRAM_LIST_Y = 0;
  GRAM_BOOK = book;
  localStorage.setItem('gram-book', book);
  GRAM_LESSONS = null;
  GRAM = null;
  renderGraBooks();
  showGraList();
  $('gra-list').innerHTML = '<p class="hint">加载中…</p>';
  try { await loadGrammarLessons(true); }
  catch (e) { if (e.name === 'AbortError') return; $('gra-list').innerHTML = `<p class="hint">加载失败：${esc(e.message)}</p>`; return; }
  renderGraList();
  loadGraCount();
}

async function loadGrammarLessons(force) {
  if (GRAM_LESSONS && !force) return GRAM_LESSONS;
  const book = GRAM_BOOK;
  const request = requests.begin('grammar-list');
  const r = await api('/grammar/lessons?book=' + encodeURIComponent(book), request);
  if (book !== GRAM_BOOK) throw new DOMException('', 'AbortError');
  GRAM_LESSONS = r.lessons || [];
  return GRAM_LESSONS;
}

async function loadGraCount() {
  try {
    const list = await loadGrammarLessons();
    const pts = list.reduce((s, x) => s + (x.points || 0), 0);
    $('gra-desc').textContent = list.length
      ? `${GRAM_BOOK} · ${list.length} 课 · ${pts} 个知识点 · 例句与词表可发音`
      : '还没有语法内容。';
  } catch {}
}

async function goGrammar(restoring) {
  stopPlay();
  if (restoring !== true) go('grammar');
  showGraList();
  if (!GRAM_LESSONS) {
    $('gra-list').innerHTML = '<p class="hint">加载中…</p>';
    try { await loadGrammarLessons(); }
    catch (e) { if (e.name === 'AbortError') return; $('gra-list').innerHTML = `<p class="hint">加载失败：${esc(e.message)}</p>`; return; }
  }
  renderGraList();
}

function showGraList() {
  GrammarCards.clear();
  wsStopAudio();
  requests.cancel('grammar');
  GRAM = null;
  screens.save('grammar');
  if (LPOD) lpodClose();
  $('gra-list-card').hidden = false;
  $('gra-lesson').hidden = true;
  window.scrollTo(0, GRAM_LIST_Y || 0);
}

function renderGraList() {
  const box = $('gra-list');
  if (!GRAM_LESSONS || !GRAM_LESSONS.length) {
    box.innerHTML = '<p class="hint">还没有语法内容。</p>';
    return;
  }
  box.innerHTML = GRAM_LESSONS.map(it => {
    const tags = (it.recitation_lesson_id ? '<span class="gra-tag">有课文本</span>' : '') +
      (it.has_notebook ? '<span class="gra-tag nb">生词本已有本课</span>' : '');
    return `<div class="gra-item" data-no="${it.lesson_no}" role="button" tabindex="0">
      <div class="gra-item-top">
        <span class="gra-item-title-row">
          <span class="gra-item-title">${esc(it.title)}</span>
          <button class="gra-copy" data-no="${it.lesson_no}" title="复制本课全部语法内容" aria-label="复制本课全部语法内容">⧉</button>
          <button class="gra-test" data-no="${it.lesson_no}" title="测验本课语法" aria-label="测验本课语法">测</button>
        </span>
      </div>
      <div class="gra-item-sub">
        <span>${it.examples} 条例句 ${tags}</span>
        <span class="gra-item-meta">语法 ${it.grammar_points} · 表达 ${it.expression_points}</span>
      </div>
    </div>`;
  }).join('');
  GrammarCards.list(GRAM_BOOK);
}

// graExampleText / graPointText / graLessonText 把一课语法拼成纯文本：
// 与页面同序（正文块内嵌例句按原位置，未引用的例句补在点末尾），表格转 Markdown 行。
function graExampleText(e) {
  const lead = (e.speaker ? e.speaker + '：' : '') + (e.mark ? e.mark + ' ' : '');
  const out = [`- ${lead}${e.text}`];
  if (e.translation) out.push(`  ${e.translation}`);
  if (e.note) out.push(`  （${e.note}）`);
  return out;
}

function graPointText(p) {
  const out = [`${p.seq}. ${p.pattern}`];
  if (p.formation) out.push(`接续：${p.formation}`);
  const bySeq = new Map((p.examples || []).map(e => [e.seq, e]));
  const used = new Set();
  for (const b of p.body || []) {
    if (b.type === 'ex') {
      const e = bySeq.get(b.seq);
      if (e) { out.push(...graExampleText(e)); used.add(b.seq); }
      continue;
    }
    if (b.type === 'p') { out.push(b.text); continue; }
    if (b.type === 'item') { out.push(`・${b.term}：${b.text}`); continue; }
    if (b.type === 'table') {
      if (b.title) out.push(`〔${b.title}〕`);
      const cell = c => String((c && typeof c === 'object' ? c.t : c) ?? '').replace(/\s*\n\s*/g, ' ');
      if ((b.head || []).length) {
        out.push('| ' + b.head.map(cell).join(' | ') + ' |');
        out.push('| ' + b.head.map(() => '---').join(' | ') + ' |');
      }
      (b.rows || []).forEach(r => out.push('| ' + r.map(cell).join(' | ') + ' |'));
    }
  }
  (p.examples || []).filter(e => !used.has(e.seq)).forEach(e => out.push(...graExampleText(e)));
  return out;
}

function graLessonText(lesson) {
  const L = [`${lesson.title}（${lesson.book || GRAM_BOOK}）`, ''];
  for (const [key, label] of [['grammar', '语法解释'], ['expression', '表达扩展']]) {
    const list = (lesson.points || []).filter(p => (p.section || 'grammar') === key);
    if (!list.length) continue;
    L.push(`【${label}】`, '');
    list.forEach(p => L.push(...graPointText(p), ''));
  }
  return L.join('\n').trim() + '\n';
}

async function copyGraLesson(no, btn) {
  if (!TOKEN) { go('login'); return; }
  const icon = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳';
  try {
    const lesson = await api(`/grammar/lessons/${no}?book=${encodeURIComponent(GRAM_BOOK)}`);
    const txt = graLessonText(lesson);
    let ok = true;
    try { await navigator.clipboard.writeText(txt); }
    catch (e) {
      const ta = document.createElement('textarea');
      ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    }
    const n = (lesson.points || []).length;
    toast(ok ? `已复制「${lesson.title}」全部语法（${n} 个知识点）` : '复制失败，请重试');
  } catch (e) {
    toast('复制失败：' + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = icon;
  }
}

async function openGrammarLesson(no, restoring = false) {
  if (!TOKEN) { go('login'); return; }
  GrammarCards.clear();
  if (!restoring && $('gra-list-card') && !$('gra-list-card').hidden) GRAM_LIST_Y = window.scrollY;
  stopPlay();
  if (LPOD) lpodClose();
  if (!restoring) go('grammar');
  const request = requests.begin('grammar');
  wsStopAudio();
  GRAM = null;
  $('gra-list-card').hidden = true;
  $('gra-lesson').hidden = false;
  $('gra-detail').innerHTML = '<div class="card"><p class="hint">加载中…</p></div>';
  window.scrollTo(0, 0);
  const book = gramBookOfLesson(no);
  if (book !== GRAM_BOOK) {
    GRAM_BOOK = book;
    localStorage.setItem('gram-book', book);
    GRAM_LESSONS = null;
    renderGraBooks();
  }
  try { GRAM = await api(`/grammar/lessons/${no}?book=${encodeURIComponent(GRAM_BOOK)}`, request); }
  catch (e) { if (!request.current()) return; $('gra-detail').innerHTML = `<div class="card"><p class="hint">${esc(e.message)}</p></div>`; return; }
  renderGraDetail();
  screens.save('grammar');
  if (!restoring) await GrammarCards.mount(GRAM);
}

function graRenderBody(blocks, p) {
  const bySeq = new Map(((p && p.examples) || []).map(e => [e.seq, e]));
  const used = new Set();
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length) { out.push(`<div class="gra-exs">${run.join('')}</div>`); run = []; }
  };
  for (const b of blocks || []) {
    if (b.type === 'ex') {
      const e = bySeq.get(b.seq);
      if (e) { run.push(graExampleHTML(p, e)); used.add(b.seq); }
      continue;
    }
    flush();
    if (b.type === 'p') { out.push(`<p class="gra-p">${esc(b.text)}</p>`); continue; }
    if (b.type === 'item') { out.push(`<div class="gra-itemline"><b>${esc(b.term)}</b><span>${esc(b.text)}</span></div>`); continue; }
    if (b.type === 'table') {
      const cell = c => {
        if (c && typeof c === 'object') {
          const say = c.say ? `<button class="gra-cell-say" data-say="${esc(c.say)}" title="朗读" aria-label="朗读 ${esc(c.t)}">${SVG_SPEAK}</button>` : '';
          return `<span class="gra-cell-t">${esc(c.t)}</span>${say}`;
        }
        return esc(c);
      };
      const head = (b.head || []).map(h => `<th>${esc(h)}</th>`).join('');
      const rows = (b.rows || []).map(r => `<tr>${r.map(c => `<td>${cell(c)}</td>`).join('')}</tr>`).join('');
      out.push(`<div class="gra-tablewrap">${b.title ? `<div class="gra-tabletitle">${esc(b.title)}</div>` : ''}` +
        `<table class="gra-table">${head ? `<thead><tr>${head}</tr></thead>` : ''}<tbody>${rows}</tbody></table></div>`);
    }
  }
  flush();
  const rest = ((p && p.examples) || []).filter(e => !used.has(e.seq));
  if (rest.length) out.push(`<div class="gra-exs">${rest.map(e => graExampleHTML(p, e)).join('')}</div>`);
  return out.join('');
}

function graExampleHTML(p, e) {
  const spk = e.speaker ? `<span class="gra-spk">${esc(e.speaker)}</span>` : '';
  const markCls = e.mark === '○' ? 'ok' : (e.mark === '×' ? 'bad' : 'warn');
  const mark = e.mark ? `<span class="gra-mark ${markCls}">${esc(e.mark)}</span>` : '';
  const badges = (e.rec ? '<button class="gra-badge rec" data-link="rec">原声</button>' : '') +
    (e.notebook ? '<button class="gra-badge nb" data-link="nb">生词本</button>' : '');
  return `<div class="gra-ex" data-pid="${esc(p.id)}" data-seq="${e.seq}">
    <div class="gra-ex-main">
      <div class="gra-ex-line">${spk}${mark}<span class="gra-ex-text">${rubyHTML(e.ruby_tokens) || esc(e.text)}</span></div>
      <div class="gra-zh">${esc(e.translation)}</div>
      ${e.note ? `<div class="gra-note">${esc(e.note)}</div>` : ''}
      ${badges ? `<div class="gra-badges">${badges}</div>` : ''}
    </div>
    <div class="gra-ex-actions">
      <button class="ai-ask gra-ex-ask" title="就这句例句问 AI">问AI</button>
      <button class="gra-say" title="朗读例句">${SVG_SPEAK}</button>
    </div>
  </div>`;
}

// 语法点内的专属套题入口（按 point id 绑题库 tag）
const GRA_DRILLS = {
  'gp-cjs-L09-01': {
    note: '只考现在・将来时的肯定与否定',
    sets: [
      { set: 'adj-i', label: 'Ⅰ类形容词', count: 100 },
      { set: 'adj-na', label: 'Ⅱ类形容词', count: 100 },
    ],
  },
  'gp-cjs-L10-01': {
    note: '现在・将来与过去的肯定与否定',
    sets: [
      { set: 'adj-past-i', label: 'Ⅰ类形容词', count: 100 },
      { set: 'adj-past-na', label: 'Ⅱ类形容词', count: 100 },
    ],
  },
  'gp-cjs-L14-02': {
    note: '敬体形式与ます形词干',
    sets: [
      { set: 'verb-masu-i', label: 'Ⅰ类动词', count: 100 },
      { set: 'verb-masu-ii', label: 'Ⅱ类动词', count: 100 },
      { set: 'verb-masu-iii', label: 'Ⅲ类动词', count: 100 },
    ],
  },
};

function graPatternHTML(pattern) {
  return esc(pattern || '').replace(/(＜[^＜＞]*＞)/g, '<span class="gra-nowrap">$1</span>');
}

function graPointHTML(p, open) {
  const ask = (p.section || 'grammar') === 'grammar'
    ? '<button class="ai-ask gra-ask" title="就这个语法点问 AI">问AI</button>' : '';
  const clipBtn = p.clip_count > 0
    ? '<button class="ai-ask gra-clip-btn" title="这个语法点的影视原声">原声</button>' : '';
  const drills = GRA_DRILLS[p.id];
  const drillHTML = drills ? `<div class="gra-drills">
      <div class="gra-drills-head">
        <span class="gra-drills-title">专属测试</span>
        <span class="gra-drills-sub">${esc(drills.note)}</span>
      </div>
      <div class="gra-drills-btns">${drills.sets.map(d =>
        `<button class="gra-drill" data-set="${esc(d.set)}">${esc(d.label)}<b>${d.count} 题</b></button>`).join('')}</div>
    </div>` : '';
  return `<div class="card gra-point${open ? ' open' : ''}" data-pid="${esc(p.id)}">
    <div class="gra-point-head">
      <button class="gra-head-toggle" aria-expanded="${open}">
        <span class="gra-seq">${p.seq}</span>
        <span class="gra-pattern">${graPatternHTML(p.pattern)}</span>
        <span class="gra-chev">▾</span>
      </button>${clipBtn}${ask}
    </div>
    <div class="gra-point-body"${open ? '' : ' hidden'}>
      ${p.formation ? `<p class="gra-formation"><b>接续</b>${esc(p.formation)}</p>` : ''}
      ${graRenderBody(p.body, p)}
      ${drillHTML}
      <div class="gra-clips wclip-box" data-pid="${esc(p.id)}" hidden></div>
    </div>
  </div>`;
}

function setGraExpanded(el, open) {
  el.querySelector('.gra-point-body').hidden = !open;
  el.classList.toggle('open', open);
  el.querySelector('.gra-head-toggle').setAttribute('aria-expanded', String(open));
  if (!open) el.querySelectorAll('.gra-clips audio').forEach(a => a.pause());
}

function renderGraDetail() {
  const points = GRAM.points || [];
  const secs = [['grammar', '语法解释'], ['expression', '表达扩展']];
  let html = `<div class="card gra-head">
    <div class="rec-head-top">
      <h2>${esc(GRAM.title)}</h2>
      <div class="gra-acts">
        <button class="gra-act" id="gra-lpod-btn" type="button" title="本课播客（可后退 / 前进 10 秒）" aria-label="本课播客" hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="2.5" y="14.5" width="4" height="7" rx="1.8"/><rect x="17.5" y="14.5" width="4" height="7" rx="1.8"/></svg>播客</button>
        <button class="gra-act gra-act-test" id="gra-test-lesson" type="button">测本课</button>
      </div>
    </div>
    <p class="hint">点知识点展开 · 点喇叭朗读例句与词表 · 「原声」「生词本」可直接跳到对应位置</p>
  </div>`;
  for (const [key, label] of secs) {
    const list = points.filter(p => (p.section || 'grammar') === key);
    if (!list.length) continue;
    html += `<div class="gra-sec">
      <div class="gra-sec-head"><span>${label}</span><span class="gra-sec-ct">${list.length} 个知识点</span></div>
      ${list.map((p, i) => graPointHTML(p, i === 0)).join('')}
    </div>`;
  }
  const box = $('gra-detail');
  box.innerHTML = html;
  const testBtn = $('gra-test-lesson');
  if (testBtn) testBtn.onclick = () => startGraQuiz({ lesson: GRAM.lesson_no });

  const lpodBtn = $('gra-lpod-btn');
  if (lpodBtn) {
    const no = GRAM.lesson_no;
    lpodBtn.onclick = () => lpodOpen('grammar', no, null, box.querySelector('.gra-head'));
    lpodAvailable('grammar', no).then(url => {
      if (CUR_SCREEN === 'grammar' && GRAM && GRAM.lesson_no === no) lpodBtn.hidden = !url;
    });
  }

  box.querySelectorAll('.gra-point').forEach(cardEl => {
    const head = cardEl.querySelector('.gra-head-toggle');
    const body = cardEl.querySelector('.gra-point-body');
    head.onclick = () => setGraExpanded(cardEl, body.hidden);
    const ask = cardEl.querySelector('.gra-ask');
    if (ask) ask.onclick = (ev) => {
      ev.stopPropagation();
      openAiAskGrammar(points.find(x => x.id === cardEl.dataset.pid));
    };
    const clipBtn = cardEl.querySelector('.gra-clip-btn');
    const clipBox = cardEl.querySelector('.gra-clips');
    if (clipBtn && clipBox) clipBtn.onclick = (ev) => {
      ev.stopPropagation();
      const p = points.find(x => x.id === cardEl.dataset.pid);
      if (!p) return;
      const show = clipBox.hidden;
      if (show && body.hidden) setGraExpanded(cardEl, true);
      clipBox.hidden = !show;
      clipBtn.classList.toggle('on', show);
      if (show) loadGraClips(p, clipBox);
      else clipBox.querySelectorAll('audio').forEach(a => a.pause());
    };
  });

  box.querySelectorAll('.gra-drill').forEach(btn => {
    btn.onclick = () => startGraQuiz({ set: btn.dataset.set });
  });

  box.querySelectorAll('.gra-cell-say').forEach(btn => {
    btn.onclick = (ev) => { ev.stopPropagation(); sayAudio(btn.dataset.say, btn); };
  });

  box.querySelectorAll('.gra-ex').forEach(el => {
    const p = points.find(x => x.id === el.dataset.pid);
    const e = p && p.examples.find(x => String(x.seq) === el.dataset.seq);
    if (!e) return;
    el.querySelector('.gra-say').onclick = ev => {
      ev.stopPropagation();
      if (!GrammarCards.localAudio(e, ev.currentTarget)) sayAudio(e.text, ev.currentTarget, false, e.ruby_tokens);
    };
    const ask = el.querySelector('.gra-ex-ask');
    if (ask) ask.onclick = (ev) => { ev.stopPropagation(); openAiAskExample(p, e); };
    const recBtn = el.querySelector('[data-link="rec"]');
    if (recBtn) recBtn.onclick = (ev) => { ev.stopPropagation(); openRec(e.rec.lesson_id, { lineNo: e.rec.line_no }); };
    const nbBtn = el.querySelector('[data-link="nb"]');
    if (nbBtn) nbBtn.onclick = (ev) => { ev.stopPropagation(); openNotebookAt(e.notebook); };
  });
}

// 目录树向上找到「第N课」，找不到返回 0
function nbDirLessonNo(dirId) {
  let d = NB_DIRS.find(x => x.id === dirId);
  while (d) {
    const m = /^第(\d+)课$/.exec(d.name || '');
    if (m) return parseInt(m[1], 10);
    d = NB_DIRS.find(x => x.id === (d.parent_id || ''));
  }
  return 0;
}
// 生词本反向入口：当前目录向上找到「第N课」
function nbGrammarLessonNo() {
  return nbDirLessonNo(NB_CURDIR);
}

async function openNotebookAt(ref) {
  if (!ref || !ref.notebook_id) return;
  stopPlay();
  const opening = requests.begin('open');
  try { NB_LIST = (await api('/notebooks', opening)).items || []; }
  catch (e) { if (opening.current()) alert(e.message); return; }
  if (!NB_LIST.find(x => x.id === ref.notebook_id)) { toast('找不到对应的生词本'); return; }
  NB_SHARE = null;
  NB_CUR = ref.notebook_id;
  NB_DIRS = [];
  $('nb-words').replaceChildren();
  NB_CURDIR = null;
  NB_WORDS = {};
  localStorage.setItem('ts_nb_cur', NB_CUR);
  go('notebook');
  if (!await nbLoadTree(ref.dir_id) || CUR_SCREEN !== 'notebook') return;
  const items = NB_WORDS[ref.dir_id] || [];
  const idx = items.findIndex(w => w.word_id === ref.word_id);
  if (idx < 0) { toast('这个词已不在该目录'); return; }
  const row = $('nb-words').querySelectorAll('.wordrow')[idx];
  if (!row) return;
  nbToggleWord(items[idx], row);
  row.classList.add('gra-hit');
  row.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  setTimeout(() => row.classList.remove('gra-hit'), 2600);
}

// ============ 语法测验（题目预生成入库，点选即判，答完给结果）============
let QZ = null;      // {title, book, lesson, questions, i, answers:[{chosen,ok}]}

const QZ_KIND = { cloze: '完形', form: '接续', discriminate: '辨析', expression: '情景', conjugate: '变形' };

async function startGraQuiz(opts = {}) {
  if (!TOKEN) { go('login'); return; }
  stopPlay();
  if (WS_AUDIO) { WS_AUDIO.pause(); WS_AUDIO = null; }
  QZ = null;
  go('quiz');
  const req = requests.begin('quiz');
  $('quiz-save').hidden = true;
  $('quiz-title').textContent = opts.set ? '语法专项' : opts.lesson ? `第${opts.lesson}课 · 语法测验` : '语法测验';
  $('quiz-count').textContent = '';
  $('quiz-bar-fill').style.width = '0%';
  $('quiz-body').innerHTML = '<div class="card"><p class="hint">正在准备题目…</p></div>';
  const params = new URLSearchParams({ book: GRAM_BOOK });
  if (opts.set) params.set('set', opts.set);
  else if (opts.lesson) params.set('lesson', String(opts.lesson));
  else params.set('n', '20');
  let r;
  try { r = await api('/grammar/quiz?' + params.toString(), req); }
  catch (e) {
    if (!req.current()) return;
    $('quiz-body').innerHTML = `<div class="card"><p class="hint">加载失败：${esc(e.message)}</p></div>`;
    return;
  }
  if (!req.current() || CUR_SCREEN !== 'quiz') return;
  const qs = r.questions || [];
  QZ = {
    title: r.title || '', book: r.book || GRAM_BOOK, lesson: r.lesson_no || 0, set: opts.set || '',
    questions: qs, i: 0, answers: [], unconfirmed: 0,
  };
  $('quiz-title').textContent = QZ.set
    ? `${r.title || '语法专项'} · ${qs.length} 题`
    : QZ.lesson ? `${r.title || '第' + QZ.lesson + '课'} · 语法测验` : `综合测验 · 随机 ${qs.length} 题`;
  if (!qs.length) {
    $('quiz-body').innerHTML = `<div class="card"><p class="hint">${QZ.set ? '这套题还没有内容，题库生成后再来。' : QZ.lesson ? '这一课还没有题目，题库生成后再来。' : '题库还没有题目，稍后再试。'}</p>
      <button class="btn ghost" data-act="quiz-back">回语法本</button></div>`;
    return;
  }
  qzRender();
}

// qzStemHTML 渲染题干；「現在・将来」这类时态限定标色加粗，防止扫题漏看限定
function qzStemHTML(q) {
  const marked = qzMarkStemKeys(q.stem_ruby);
  if (!marked) return esc(q.stem).replace(/[_＿]{2,}/g, '<span class="quiz-blank">＿＿＿</span>');
  return marked.map(t => {
    const w = t[0] || '';
    if (/^[_＿]{2,}$/.test(w)) return '<span class="quiz-blank">＿＿＿</span>';
    return rubyHTML([t], true);
  }).join('');
}

function qzMarkStemKeys(tokens) {
  if (!Array.isArray(tokens) || !tokens.length) return null;
  const out = tokens.map(t => [t[0] || '', t[1] || null]);
  const isSep = w => w === '・' || w === '、' || w === '·';
  for (let i = 0; i + 2 < out.length; i++) {
    if (out[i][0] !== '現在' && out[i][0] !== '现在') continue;
    if (!isSep(out[i + 1][0]) || out[i + 2][0] !== '将来') continue;
    out[i][2] = out[i + 1][2] = out[i + 2][2] = 1;
  }
  return out;
}

// qzSayPlan 题干发音：仅纯日语题干（带逐字注音）可合成；
// 空格处读成短停顿、不念答案，避免听音直接听出正确选项
function qzSayPlan(q) {
  const toks = Array.isArray(q.stem_ruby) ? q.stem_ruby : [];
  if (!toks.length || toks.map(t => t[0] || '').join('') !== q.stem) return null;
  const isBlank = w => /^[_＿]+$/.test(w);
  const isPunct = ch => /[、。！？，,.!?：:\s「」『』（）【】〈〉《》]/.test(ch);
  const out = [];
  let blankDone = false;
  for (let i = 0; i < toks.length; i++) {
    const w = toks[i][0] || '';
    if (isBlank(w)) {
      if (blankDone) continue;
      blankDone = true;
      const prev = out.length ? out[out.length - 1][0].slice(-1) : '';
      let next = '';
      for (let j = i + 1; j < toks.length; j++) {
        const nw = toks[j][0] || '';
        if (nw && !isBlank(nw)) { next = nw[0]; break; }
      }
      // 空格在句首/句尾或紧贴标点时不留停顿，避免「、、」「、。」
      if (!prev || !next || isPunct(prev) || isPunct(next)) continue;
      out.push(['、', null]);
      continue;
    }
    out.push([w, toks[i][1] || null]);
  }
  // 题干本身可能带「、＿＿＿、」列举结构，去掉空格后合并相邻顿号
  const merged = [];
  for (const t of out) {
    if (t[0] === '、' && merged.length && merged[merged.length - 1][0].slice(-1) === '、') continue;
    merged.push(t);
  }
  const text = merged.map(t => t[0]).join('');
  if (!/[\u3041-\u30F6]/.test(text)) return null;
  return { text, ruby: merged };
}

// qzSayFullPlan 作答后题干发音：把正确选项填进空格，读完整句子（答案已揭晓，不再避讳）
function qzSayFullPlan(q) {
  const toks = Array.isArray(q.stem_ruby) ? q.stem_ruby : [];
  const opt = q.options && q.options[q.answer];
  if (!toks.length || !opt || !opt.text || toks.map(t => t[0] || '').join('') !== q.stem) return null;
  const isBlank = w => /^[_＿]+$/.test(w);
  const optToks = Array.isArray(opt.ruby) && opt.ruby.length
    && opt.ruby.map(t => t[0] || '').join('') === opt.text ? opt.ruby : [[opt.text, null]];
  const out = [];
  let filled = false;
  for (const t of toks) {
    const w = t[0] || '';
    if (isBlank(w)) {
      if (!filled) {
        for (const o of optToks) out.push([o[0] || '', o[1] || null]);
        filled = true;
      }
      continue;
    }
    out.push([w, t[1] || null]);
  }
  if (!filled) return null;
  const text = out.map(t => t[0]).join('');
  if (!/[\u3041-\u30F6]/.test(text)) return null;
  return { text, ruby: out };
}

function qzRender() {
  const q = QZ.questions[QZ.i];
  const n = QZ.questions.length;
  const stemSay = qzSayPlan(q);
  $('quiz-count').textContent = `${QZ.i + 1} / ${n}`;
  $('quiz-bar-fill').style.width = (QZ.i / n * 100) + '%';
  const opts = q.options.map((o, i) => `<button class="quiz-opt" data-i="${i}">
      <span class="quiz-opt-key">${'ABCD'[i]}</span>
      <span class="quiz-opt-text">${rubyHTML(o.ruby) || esc(o.text)}</span>
    </button>`).join('');
  $('quiz-body').innerHTML = `<div class="card quiz-card">
    <div class="quiz-meta"><span class="quiz-kind k-${esc(q.kind)}">${QZ_KIND[q.kind] || esc(q.kind)}</span></div>
    <div class="quiz-stem${stemSay ? ' has-say' : ''}">${qzStemHTML(q)}${stemSay ? `<button class="gra-say quiz-stem-say" title="朗读句子" aria-label="朗读句子">${SVG_SPEAK}</button>` : ''}</div>
    <div class="quiz-opts">${opts}</div>
    <div id="quiz-feedback"></div>
  </div>`;
  $('quiz-body').querySelectorAll('.quiz-opt').forEach(btn => {
    btn.onclick = () => qzPick(parseInt(btn.dataset.i, 10));
  });
  const sayBtn = $('quiz-body').querySelector('.quiz-stem-say');
  if (sayBtn) sayBtn.onclick = () => sayAudio(stemSay.text, sayBtn, false, stemSay.ruby);
  window.scrollTo(0, 0);
}

function qzPick(i) {
  if (!QZ || !QZ.questions[QZ.i] || QZ.answers[QZ.i]) return;
  const q = QZ.questions[QZ.i];
  const chosen = q.options[i];
  if (!chosen) return;
  const ok = i === q.answer;
  QZ.answers[QZ.i] = { chosen: i, ok };
  // 每次 POST 都会新增记录。响应丢失时无法确认是否已写入，不自动重发。
  const quiz = QZ;
  api('/grammar/quiz/attempt', {
    method: 'POST',
    body: JSON.stringify({ question_id: q.id, chosen_text: chosen.text }),
  }).catch(() => {
    if (QZ === quiz) {
      $('quiz-save').textContent = `${++quiz.unconfirmed} 题未确认保存，本轮按本地作答计分。`;
      $('quiz-save').hidden = false;
    }
    toast('语法作答未确认保存，本地判分不受影响');
  });

  $('quiz-body').querySelectorAll('.quiz-opt').forEach((btn, idx) => {
    btn.disabled = true;
    if (idx === q.answer) btn.classList.add('ok');
    else if (idx === i) btn.classList.add('bad');
    else btn.classList.add('dim');
  });
  $('quiz-bar-fill').style.width = ((QZ.i + 1) / QZ.questions.length * 100) + '%';

  const whys = q.options.map((o, idx) => `<div class="quiz-why${idx === q.answer ? ' ok' : ''}${idx === i && !ok ? ' bad' : ''}">
      <b>${'ABCD'[idx]}</b><span>${esc(o.text)}</span>${o.why ? `<em>${esc(o.why)}</em>` : ''}
    </div>`).join('');
  const src = q.source ? `<div class="quiz-src">
      <div class="quiz-src-label">原句</div>
      <div class="quiz-src-line">${rubyHTML(q.source.ruby_tokens) || esc(q.source.text)}</div>
      ${q.source.translation ? `<div class="quiz-src-zh">${esc(q.source.translation)}</div>` : ''}
      <button class="gra-say quiz-src-say" title="朗读原句" aria-label="朗读原句">${SVG_SPEAK}</button>
    </div>` : '';
  const last = QZ.i + 1 >= QZ.questions.length;
  $('quiz-feedback').innerHTML = `<div class="quiz-verdict ${ok ? 'ok' : 'bad'}">${ok ? '✓ 答对了' : '✗ 答错了，正确答案是 ' + 'ABCD'[q.answer]}</div>
    ${src}
    ${q.explain ? `<div class="quiz-explain"><b>解析</b>${esc(q.explain)}</div>` : ''}
    <div class="quiz-whys">${whys}</div>
    <div class="quiz-after">
      <span class="quiz-pat-now">考点：${esc(q.point_pattern || '')}</span>
      <span class="quiz-after-links">
        <button class="quiz-link quiz-oral">${SVG_MIC} 用它说一句</button>
        <button class="quiz-link" data-act="quiz-gra" data-arg="${q.lesson_no}">回看本课语法</button>
      </span>
    </div>
    <button class="btn accent quiz-next">${last ? '查看结果 →' : '下一题 →'}</button>`;
  $('quiz-feedback').querySelector('.quiz-next').onclick = qzNext;
  const oralBtn = $('quiz-feedback').querySelector('.quiz-oral');
  if (oralBtn) oralBtn.onclick = () => qzOral(q);
  const sayBtn = $('quiz-feedback').querySelector('.quiz-src-say');
  if (sayBtn) sayBtn.onclick = () => sayAudio(q.source.text, sayBtn, false, q.source.ruby_tokens);
  // 作答后题干发音补全：空格换成正确选项，读完整句子
  const stemSayBtn = $('quiz-body').querySelector('.quiz-stem-say');
  const fullSay = stemSayBtn ? qzSayFullPlan(q) : null;
  if (fullSay) {
    stemSayBtn.title = '朗读完整句子';
    stemSayBtn.setAttribute('aria-label', '朗读完整句子');
    stemSayBtn.onclick = () => sayAudio(fullSay.text, stemSayBtn, false, fullSay.ruby);
  }
  $('quiz-feedback').scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
}

// qzOral 用当前语法点口头造句：只判形态里的假名核心，参考原句在录音后揭晓
function qzOral(q) {
  if (!q) return;
  const pat = q.point_pattern || q.formation || '';
  const core = oralKanaCore(pat) || oralKanaCore(q.formation || '');
  const src = q.source
    ? `<div class="oral-ref-jp">${rubyHTML(q.source.ruby_tokens) || esc(q.source.text)}</div>` +
      (q.source.translation ? `<div class="oral-ref-zh">${esc(q.source.translation)}</div>` : '')
    : '';
  oralOpen({
    title: '用这个句型说一句',
    prompt: `用「${pat}」说一句日语`,
    groups: core ? [[core]] : [],
    refHTML: src,
  });
}

function qzNext() {
  if (!QZ || QZ.done || !QZ.answers[QZ.i]) return;
  if (QZ.i + 1 < QZ.questions.length) {
    QZ.i += 1;
    qzRender();
    return;
  }
  qzFinish();
}

function qzFinish() {
  const n = QZ.questions.length;
  const right = QZ.answers.filter(a => a && a.ok).length;
  QZ.done = true;
  const pct = Math.round(right / n * 100);
  const msg = pct >= 90 ? '掌握得很好，继续保持。' : pct >= 70 ? '基本掌握，错题看一眼解析。' : '回语法本把错题的知识点再过一遍。';
  const rows = QZ.questions.map((q, idx) => {
    const a = QZ.answers[idx] || {};
    const your = a.chosen != null && q.options[a.chosen] ? q.options[a.chosen].text : '—';
    const stem = q.stem.replace(/[_＿]{2,}/g, q.options[q.answer].text);
    return `<div class="quiz-rrow ${a.ok ? 'ok' : 'bad'}">
      <span class="quiz-rmark">${a.ok ? '✓' : '✗'}</span>
      <span class="quiz-rmain">
        <span class="quiz-rstem">${esc(stem)}</span>
        <span class="quiz-rans">${a.ok ? '答对' : `你选：${esc(your)} ｜ 正确答案：${esc(q.options[q.answer].text)}`}</span>
      </span>
      <button class="quiz-link" data-act="quiz-gra" data-arg="${q.lesson_no}">回看</button>
    </div>`;
  }).join('');
  $('quiz-count').textContent = `${n} / ${n}`;
  $('quiz-bar-fill').style.width = '100%';
  $('quiz-body').innerHTML = `<div class="card quiz-summary">
    <div class="quiz-score"><span class="quiz-score-num">${right}</span><span class="quiz-score-den">/ ${n}</span></div>
    <div class="quiz-score-line">正确率 ${pct}% · ${msg}</div>
    <div class="quiz-rlist">${rows}</div>
    <button class="btn accent" id="quiz-again">再来一轮</button>
    <button class="btn ghost" data-act="quiz-back">返回语法本</button>
  </div>`;
  $('quiz-again').onclick = () => startGraQuiz(QZ.set ? { set: QZ.set } : { lesson: QZ.lesson });
  window.scrollTo(0, 0);
}

// 测验键盘：1—4 或 A—D 选项，答完回车下一题（输入框/可点按钮上的回车让给原生行为）
document.addEventListener('keydown', e => {
  if (CUR_SCREEN !== 'quiz' || !QZ || e.ctrlKey || e.metaKey || e.altKey) return;
  if (skipShortcut(e)) return;
  const t = e.target;
  if (QZ.answers[QZ.i]) {
    if (e.key === 'Enter') {
      if (t && /^(BUTTON|A)$/.test(t.tagName || '') && !t.disabled && t.getClientRects().length) return;
      e.preventDefault();
      qzNext();
    }
    return;
  }
  let k = '1234'.indexOf(e.key);
  if (k < 0) k = 'abcd'.indexOf(e.key.toLowerCase());
  if (k >= 0) { e.preventDefault(); qzPick(k); }
});

// ============ 课文本（练口语课文：听读/背诵/听写/连听）============
// 参照 DashPlayer：整课一条原声音频 + SRT 行时间轴。当前句只由时间轴决定，
// 点句 seek、句末自动停（听读），连续播放自动高亮（连听）。
let REC_LIST = [];
let REC = null;            // {lesson, lines[]}
let REC_IDX = 0;
let REC_MODE = 'read';
let REC_REVEAL = false;
let REC_RATE = parseFloat(localStorage.getItem('ts_rec_rate') || '1') || 1;
let REC_LOOP = (() => {
  const v = parseInt(localStorage.getItem('ts_rec_loop') || '1', 10);
  return Math.min(99, Math.max(1, v || 1));
})();
let REC_LOOP_N = 0; // 连听循环：本轮已播完的遍数
let REC_AUDIO = null, REC_AUDIO_LESSON = null, REC_AUDIO_URL = '';
let REC_AUDIO_P = null, REC_AUDIO_P_ID = null;
let REC_STOP_AT = null;    // 秒；null = 连续播放
let REC_FOLLOW = true;
let REC_RAF = 0;
let REC_DICT_TRIES = 0;
let REC_DICT_LOCK = false;
let REC_DICT_CHECKING = false;
let REC_DICT_TIMER = 0;
let REC_ROLE = '';          // 当前扮演的角色（按课文记住）
let REC_ROLE_ACTIVE = false;
let REC_ROLE_FINISHED = false;
let REC_ROLE_PICKING = false;
let REC_ROLE_TIMER = 0;
let REC_ROLE_REVEAL = false;
let REC_ROLE_DONE = 0;
let REC_ROLE_TOTAL = 0;
let REC_ROLE_HINTS = 0;
let REC_ROLE_HINTED = new Set();
// 消失术
let REC_CLOZE_STEP = 0;
let REC_CLOZE_HIDDEN = new Set();
let REC_CLOZE_PEEK = new Set();
let REC_CLOZE_WORDS = [];
let REC_CLOZE_STARS = 3;
let REC_CLOZE_TOTAL = 0;
let REC_CLOZE_PERFECT = 0;
// 中译日
let REC_ZH_LVL = 0;
let REC_ZH_USED_THIS = false;
let REC_ZH_CLEAN = 0;
let REC_ZH_USED = 0;
// 通关赛
let REC_RUN_COMBO = 0;
let REC_RUN_BEST = 0;
let REC_RUN_PREV_BEST = 0;
let REC_RUN_CLEAN = 0;
let REC_RUN_USED = 0;
let REC_RUN_FLAGGED = [];
let REC_RUN_OT = [];
let REC_RUN_OT_POS = 0;
let REC_RUN_OT_HINTS = 0;
let REC_RUN_PHASE = 'main';   // main | overtime | done
let REC_RUN_REVEAL = false;   // 当前句正在展示答案
let REC_RUN_SEEN = false;     // 当前句看过答案（收起来也算）

const REC_DESC = {
  read: '点任意一句从头播放，句末自动停；空格播放/暂停当前句，↓ 下一句。',
  recite: '先听一句，再凭首字提示回忆整句。想不起来可看答案，背完点「会背了」。',
  dict: '听整句，输入日语原文后按回车检查。汉字写对或假名读音写对都算通过。',
  listen: '整段连续播放，当前句自动高亮；播放条左侧可设置本课循环次数。手动滚动页面会暂停跟随，点播放恢复。',
  role: '选一个角色：对方台词自动播放；轮到你时只给首字提示，说完点「接上了」。双方合说的句子自动播放。',
  cloze: '先看全文背一遍；每背对一次就多遮住一些词，最后只剩首字假名。点遮住的词可以偷看，但会掉一颗星。',
  zh2jp: '只看中文，先出声说出日语；卡住时按提示逐级加码：首字 → 每词首字 → 关键词 → 全句。',
  run: '一课一局：不看答案背完一句就加一次连击；看过答案的句子会在结尾自动进入最多 3 句加时赛。',
};

function recFmt(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function recUpdateLoopBtn() {
  const n = $('rec-loop-num');
  if (n) n.textContent = String(REC_LOOP);
  const b = $('rec-loop-btn');
  if (b) {
    b.classList.toggle('on', REC_LOOP > 1);
    b.title = '播放设置：本课循环 ' + REC_LOOP + ' 遍';
  }
}
function openRecLoop() {
  $('rec-loop-input').value = REC_LOOP;
  $('rec-loop-mask').style.display = 'flex';
}
function saveRecLoop() {
  const v = Math.min(99, Math.max(1, parseInt($('rec-loop-input').value, 10) || 1));
  REC_LOOP = v;
  REC_LOOP_N = 0;
  localStorage.setItem('ts_rec_loop', String(v));
  $('rec-loop-mask').style.display = 'none';
  recUpdateLoopBtn();
  toast('已保存：本课循环 ' + v + ' 遍');
}
// 连听循环：课末回到第一句续播；本遍未到设定次数返回 true，否则归零返回 false。
function recTryLoop(a) {
  const more = REC_MODE === 'listen' && REC_LOOP > 1 && REC_LOOP_N + 1 < REC_LOOP;
  if (!more) {
    if (REC_MODE === 'listen') { REC_LOOP_N = 0; recUpdateLoopBtn(); }
    return false;
  }
  REC_LOOP_N++;
  syncRecPlayBtn();
  setTimeout(() => {
    if (!REC || REC_AUDIO !== a || CUR_SCREEN !== 'recite-play' || REC_MODE !== 'listen') return;
    REC_IDX = 0;
    recSavePos();
    recHighlight(0, true);
    a.currentTime = REC.lines[0].start_ms / 1000;
    playUnlock(a).catch(() => toast('播放失败，请点播放继续'));
  }, 0);
  return true;
}
function recTitle(x) {
  const t = x.title || '';
  return /^第\s*\d+\s*[课課]/.test(t) ? t : `第${x.lesson_no}課 · ${t}`;
}
function recLine() { return REC && REC.lines[REC_IDX]; }
function recTokens(l) {
  return Array.isArray(l.ruby_tokens)
    ? l.ruby_tokens.filter(t => Array.isArray(t) && t.length >= 2)
    : [];
}
function recIsPunct(s) {
  return /^[\s\u3000、。，．！？!?「」『』（）()【】〈〉《》…‥:：;；~〜\-—–・]+$/.test(s);
}
// 可挖空/可提示的“词”：取 ruby_tokens 里非标点的项，返回 token 下标。
function recWords(l) {
  const out = [];
  recTokens(l).forEach((t, i) => { if (t[0] && !recIsPunct(t[0])) out.push(i); });
  return out;
}
function recFirstKana(t) {
  const read = t[1] || '';
  const src = /[ぁ-ゖァ-ヺ]/.test(read) ? read : t[0];
  return Array.from(src || '')[0] || '';
}
function recFirstChar(t) {
  return Array.from((t && t[0]) || '')[0] || '';
}
function recJP(l) {
  const t = recTokens(l);
  return t.length ? rubyHTML(t) : esc(l.text);
}
function recMark(l) {
  if (l.dict_ok) return '听写 ✓';
  if (l.dict_reading) return '读音 ✓';
  return '';
}
function recSavePos() {
  if (!REC) return;
  const line = REC.lines[REC_IDX];
  if (!line) return;
  screens.save('recite-play');
  localStorage.setItem('ts_rec_pos_' + REC.lesson.id, String(line.line_no));
  try {
    localStorage.setItem('ts_last_rec', JSON.stringify({
      id: REC.lesson.id,
      title: recTitle(REC.lesson),
      lineNo: line.line_no,
      at: Date.now(),
    }));
  } catch {}
}

// recNorm 听写比对用：去空白/标点、片假名转平假名、全角转半角；
// 保留长音ー、促音っ与浊音，避免把「びょういん」和「びよういん」判成一样。
function recNorm(s) {
  return String(s || '')
    .normalize('NFKC')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[、。，．！？!?,.・「」『』（）()\[\]【】〈〉《》…‥:：;；~〜\-—–]/g, '')
    .replace(/[\u30A1-\u30F6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .toLowerCase();
}
function recRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// 课文用假名书写、但常用汉字写法也应判对的词（读音相同）。
const REC_ALT_WORDS = [
  ['かに座', '蟹座'],
  ['いろいろ', '色々'],
];
// recAltTexts 返回原文及等价写法，供判对与差异对照使用。
function recAltTexts(text) {
  let out = [text];
  for (const [base, alt] of REC_ALT_WORDS) {
    if (!out.some(t => t.includes(base))) continue;
    out = [...new Set(out.flatMap(t => t.includes(base) ? [t, t.split(base).join(alt)] : [t]))];
  }
  return out;
}
// 等价写法的对照词表：被替换的整段并成一个 token，保留原有读音变体。
function recAltTokens(l, altText) {
  const toks = recTokens(l).map(t => [t[0], t[1]]);
  let text = l.text;
  for (const [base, alt] of REC_ALT_WORDS) {
    const at = text.indexOf(base);
    if (at < 0 || !altText.includes(alt)) continue;
    let pos = 0, i0 = -1, i1 = -1;
    for (let i = 0; i < toks.length; i++) {
      const n = String(toks[i][0] || '').length;
      if (pos + n > at && pos < at + base.length) {
        if (i0 < 0) i0 = i;
        i1 = i;
      }
      pos += n;
    }
    if (i0 < 0) continue;
    let head = 0, span = 0;
    for (let i = 0; i < i0; i++) head += String(toks[i][0] || '').length;
    for (let i = i0; i <= i1; i++) span += String(toks[i][0] || '').length;
    if (head !== at || head + span !== at + base.length) continue;
    const rd = toks.slice(i0, i1 + 1).map(t => t[1] || t[0]).join('');
    toks.splice(i0, i1 - i0 + 1, [alt, rd === alt ? null : rd]);
    text = text.slice(0, at) + alt + text.slice(at + base.length);
  }
  return text === altText ? toks : [];
}
// 词库汉字词按读音折叠：用户写「蟹座」而课文写「かに座」时按读音判对。
let REC_FOLD = { words: null, pairs: [] };
function recFoldMap() {
  if (REC_FOLD.words === LIB_WORDS) return REC_FOLD.pairs;
  const pairs = [];
  for (const w of LIB_WORDS) {
    if (!w || !w.surface || !w.reading) continue;
    if (!/[\u4e00-\u9fff々]/.test(w.surface)) continue;
    // 只收词条，避免把词库里的整句和带占位符的短语折出错误读音
    if (Array.from(w.surface).length > 4 || /[\s、。〜]/.test(w.surface)) continue;
    const s = recNorm(w.surface), r = recNorm(w.reading);
    if (!s || !r || s === r) continue;
    if (/[^\u3041-\u3096\u30fc]/.test(r)) continue;
    pairs.push([s, r]);
  }
  // 课文假名 ↔ 常用汉字写法也按读音折叠，供汉字/假名混写时整句比对
  for (const [base, alt] of REC_ALT_WORDS) {
    const s = recNorm(alt), r = recNorm(base);
    if (s && r && s !== r) pairs.push([s, r]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  REC_FOLD = { words: LIB_WORDS, pairs };
  return pairs;
}
function recFoldReading(s) {
  let out = s;
  for (const [sur, rd] of recFoldMap()) {
    if (out.includes(sur)) out = out.split(sur).join(rd);
  }
  return out;
}

// recGrade 通过条件：整句原文/等价写法，或整句读音，或逐词「汉字|读音」混写。
function recGrade(l, input) {
  const got = recNorm(input);
  if (!got) return { pass: false };
  if (recAltTexts(l.text).some(t => got === recNorm(t))) return { pass: true, kind: 'ok' };
  const toks = recTokens(l);
  if (toks.length) {
    const reading = recNorm(toks.map(t => t[1] || t[0]).join(''));
    if (reading && got === reading) return { pass: true, kind: 'reading' };
    if (reading && recFoldReading(got) === reading) return { pass: true, kind: 'reading' };
    const pat = toks.map(t => {
      const alts = [...new Set([recNorm(t[0]), recNorm(t[1] || t[0])].filter(Boolean))];
      if (!alts.length) return '';
      return alts.length === 1 ? recRe(alts[0]) : '(?:' + alts.map(recRe).join('|') + ')';
    }).join('');
    if (pat) {
      try {
        if (new RegExp('^' + pat + '$').test(got)) return { pass: true, kind: 'reading' };
      } catch {}
    }
  }
  return { pass: false };
}
// 服务端兜底：kagome 把用户写的汉字折回读音（如「色々」→いろいろ），
// 与课文读音一致即判对；离线或超时则按普通错处理。
async function recReadingMatch(l, input) {
  const toks = recTokens(l);
  if (!toks.length) return false;
  const want = recNorm(toks.map(t => t[1] || t[0]).join(''));
  if (!want) return false;
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), 4000) : 0;
  try {
    const body = await api('/recitation/reading', {
      method: 'POST',
      body: JSON.stringify({ text: input }),
      signal: ctl ? ctl.signal : undefined,
    });
    const got = recNorm(body && body.reading);
    return !!got && got === want;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
function recEdits(a, b) {
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 0; i <= n; i++) dp[i][0] = i;
  for (let j = 0; j <= m; j++) dp[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
  }
  const ops = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) {
      ops.push({ t: a[i - 1] === b[j - 1] ? 'match' : 'sub', ai: i - 1, bi: j - 1 });
      i--; j--;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      ops.push({ t: 'del', ai: i - 1 });
      i--;
    } else {
      ops.push({ t: 'ins', bi: j - 1 });
      j--;
    }
  }
  ops.reverse();
  return { dist: dp[n][m], ops };
}
// 听写对照按词对齐：每个词接受汉字面或读音两种写法，只有真正缺/错/多的部分标色。
function recDiffHTML(input, l) {
  const raw = Array.from(String(input).replace(/[\s\u3000]+/g, ''))
    .map(c => ({ c, n: recNorm(c) }))
    .filter(x => x.n);
  const N = raw.length;
  // 输入更接近某个等价写法时按它对照，避免把写对的「蟹座」标成错。
  let target = l.text, baseToks = recTokens(l);
  const gn = recNorm(input);
  let best = recEdits(Array.from(recNorm(l.text)), Array.from(gn)).dist;
  for (const alt of recAltTexts(l.text)) {
    if (alt === l.text) continue;
    const d = recEdits(Array.from(recNorm(alt)), Array.from(gn)).dist;
    if (d < best) { best = d; target = alt; baseToks = recAltTokens(l, alt); }
  }
  const mkTok = (surface, reading) => {
    const mk = str => {
      const cs = [], orig = [];
      for (const ch of Array.from(str)) {
        const n = recNorm(ch);
        if (!n) continue;
        for (const nc of Array.from(n)) { cs.push(nc); orig.push(ch); }
      }
      return { chars: cs, orig };
    };
    const variants = [];
    const sv = mk(surface);
    if (sv.chars.length) variants.push({ chars: sv.chars, orig: sv.orig });
    const rv = mk(reading);
    if (rv.chars.length && rv.chars.join('') !== sv.chars.join('')) {
      variants.push({ chars: rv.chars, orig: rv.orig });
    }
    if (!variants.length) return null;
    return { surface, variants, minLen: Math.min(...variants.map(v => v.chars.length)) };
  };
  let toks = baseToks.map(t => mkTok(t[0] || '', t[1] || '')).filter(Boolean);
  if (!toks.length) toks = Array.from(target).map(c => mkTok(c, '')).filter(Boolean);
  const T = toks.length;
  const INF = 1e9;
  const dp = Array.from({ length: T + 1 }, () => new Array(N + 1).fill(INF));
  const prev = Array.from({ length: T + 1 }, () => new Array(N + 1).fill(null));
  dp[0][0] = 0;
  const relax = (i, j, ni, nj, cost, how) => {
    const v = dp[i][j] + cost;
    if (v < dp[ni][nj]) { dp[ni][nj] = v; prev[ni][nj] = Object.assign({ i, j }, how); }
  };
  for (let i = 0; i <= T; i++) {
    for (let j = 0; j <= N; j++) {
      if (dp[i][j] >= INF) continue;
      if (i < T) relax(i, j, i + 1, j, toks[i].minLen * 10 + 1, { type: 'skipTok', ti: i });
      if (j < N) relax(i, j, i, j + 1, 6, { type: 'skipChar', bi: j });
      if (i < T) {
        const t = toks[i];
        const maxL = Math.min(N - j, Math.max(...t.variants.map(v => v.chars.length)) + 2);
        for (let L = 1; L <= maxL; L++) {
          const seg = raw.slice(j, j + L).map(x => x.n);
          t.variants.forEach((v, vi) => {
            const ed = recEdits(v.chars, seg);
            relax(i, j, i + 1, j + L, ed.dist * 10 + 1, { type: 'match', ti: i, L, vi, ed });
          });
        }
      }
    }
  }
  const actions = [];
  let i = T, j = N;
  while (i > 0 || j > 0) {
    const p = prev[i][j];
    if (!p) break;
    actions.push(p);
    i = p.i; j = p.j;
  }
  actions.reverse();
  const state = new Array(N).fill('miss');
  const missingWhole = [], missingChars = [], wrongChars = [], extraChars = [];
  for (const a of actions) {
    if (a.type === 'skipTok') {
      missingWhole.push(toks[a.ti].surface);
    } else if (a.type === 'skipChar') {
      extraChars.push(raw[a.bi].c);
    } else {
      const t = toks[a.ti];
      const v = t.variants[a.vi];
      if (a.ed.dist === 0) {
        for (let k = 0; k < a.L; k++) state[a.j + k] = 'hit';
        continue;
      }
      for (let k = 0; k < a.L; k++) state[a.j + k] = 'near';
      for (const op of a.ed.ops) {
        if (op.t === 'ins') {
          state[a.j + op.bi] = 'miss';
          extraChars.push(raw[a.j + op.bi].c);
        } else if (op.t === 'sub') {
          state[a.j + op.bi] = 'miss';
          wrongChars.push({ got: raw[a.j + op.bi].c, want: v.orig[op.ai] || v.chars[op.ai] });
        } else if (op.t === 'del') {
          missingChars.push({ ch: v.orig[op.ai] || v.chars[op.ai], token: t.surface });
        }
      }
    }
  }
  const tips = [];
  if (missingChars.length) {
    const uniq = [...new Set(missingChars.map(x => x.ch))].slice(0, 8).join('');
    const tok = [...new Set(missingChars.map(x => x.token))].slice(0, 2).join('、');
    tips.push(`少了「${esc(uniq)}」${tok ? `（${esc(tok)}）` : ''}`);
  }
  if (wrongChars.length) {
    tips.push(wrongChars.slice(0, 4).map(x => `「${esc(x.got)}」应为「${esc(x.want)}」`).join(''));
  }
  if (missingWhole.length) tips.push(`少了「${esc(missingWhole.slice(0, 4).join('、'))}」`);
  if (extraChars.length) tips.push(`多了「${esc(extraChars.slice(0, 8).join(''))}」`);
  const shown = N ? raw.map((x, k) => `<span class="${state[k]}">${esc(x.c)}</span>`).join('') : '（空）';
  return `<div class="rec-diff">你的输入：${shown}${tips.length ? `<div class="rec-diff-tip">${tips.slice(0, 2).join('；')}</div>` : ''}</div>`;
}
function recAnswerHTML(l, withNext) {
  const next = withNext
    ? '<button class="btn accent" id="rec-f-next" style="width:auto;margin-top:12px">下一句 →</button>'
    : '';
  return `<div class="rec-answer">${recJP(l)}<span class="zh">${esc(l.translation)}</span></div>${next}`;
}
async function recPost(lineNo, kind, result) {
  try {
    await api('/recitation/lessons/' + REC.lesson.id + '/progress', {
      method: 'POST',
      body: JSON.stringify({ line_no: lineNo, kind, result }),
    });
  } catch (e) { toast('进度保存失败：' + e.message); }
}

// ---- 整课音频：fetch 带 Bearer 取回 blob，缓存到 IndexedDB（离线可听） ----
function recStopLoop() {
  if (REC_RAF) cancelAnimationFrame(REC_RAF);
  REC_RAF = 0;
}
function recDropAudio() {
  requests.cancel('rec-load');
  recStopLoop();
  if (REC_AUDIO) {
    const a = REC_AUDIO;
    REC_AUDIO = null;
    try { a.pause(); } catch {}
    a.removeAttribute('src');
    try { a.load(); } catch {}
  }
  if (REC_AUDIO_URL) URL.revokeObjectURL(REC_AUDIO_URL);
  REC_AUDIO = null; REC_AUDIO_LESSON = null; REC_AUDIO_URL = '';
  REC_AUDIO_P = null; REC_AUDIO_P_ID = null;
  REC_STOP_AT = null;
}
async function recAudio() {
  const id = REC.lesson.id;
  if (REC_AUDIO && REC_AUDIO_LESSON === id) return REC_AUDIO;
  if (REC_AUDIO_P && REC_AUDIO_P_ID === id) return REC_AUDIO_P;
  const load = requests.begin('rec-load');
  const p = (async () => {
    let blob;
    const hit = await idbGet('lec:' + id);
    if (hit && hit.blob && hit.blob.size > 1024) {
      blob = hit.blob;
      idbTouch('lec:' + id);
    } else {
      const r = await fetchAuth('/api/v1/recitation/lessons/' + id + '/audio', load);
      if (!r.ok) throw new Error('音频获取失败 HTTP ' + r.status);
      blob = await r.blob();
      idbPut('lec:' + id, blob);
    }
    load.signal.throwIfAborted();
    if (!REC || REC.lesson.id !== id) throw new Error('已切换课文');
    const url = URL.createObjectURL(blob);
    const a = audioCoordinator.create();
    a.preload = 'auto';
    a.src = url;
    a.playbackRate = REC_RATE;
    a.addEventListener('play', () => {
      if (REC_AUDIO !== a) return;
      syncRecPlayBtn();
      recStartLoop();
    });
    a.addEventListener('pause', () => {
      if (REC_AUDIO !== a) return;
      syncRecPlayBtn();
      recStopLoop();
    });
    a.addEventListener('timeupdate', () => { if (REC_AUDIO === a) recTick(); });
    a.addEventListener('ended', () => {
      if (REC_AUDIO !== a) return;
      REC_STOP_AT = null;
      if (recTryLoop(a)) return;
      syncRecPlayBtn();
      recStopLoop();
      if (REC_MODE === 'role') recRoleAfterLine();
    });
    REC_AUDIO = a; REC_AUDIO_LESSON = id; REC_AUDIO_URL = url;
    return a;
  })();
  REC_AUDIO_P = p; REC_AUDIO_P_ID = id;
  try {
    return await p;
  } finally {
    if (REC_AUDIO_P === p) { REC_AUDIO_P = null; REC_AUDIO_P_ID = null; }
  }
}
function recStartLoop() {
  recStopLoop();
  const step = () => {
    if (!REC_AUDIO || REC_AUDIO.paused) { REC_RAF = 0; return; }
    recTick();
    REC_RAF = requestAnimationFrame(step);
  };
  REC_RAF = requestAnimationFrame(step);
}
function recIdxAt(t) {
  let lo = 0, hi = REC.lines.length - 1, ans = 0;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (REC.lines[m].start_ms / 1000 <= t + 0.08) { ans = m; lo = m + 1; }
    else hi = m - 1;
  }
  return ans;
}
function recTick() {
  if (!REC || !REC_AUDIO) return;
  const a = REC_AUDIO;
  const dur = a.duration || 0;
  $('rec-bar-fill').style.width = dur ? Math.min(100, a.currentTime / dur * 100) + '%' : '0%';
  if (REC_STOP_AT != null && a.currentTime >= REC_STOP_AT) {
    REC_STOP_AT = null;
    a.pause();
    if (REC_MODE === 'role') recRoleAfterLine();
    return;
  }
  if (REC_MODE === 'listen' && !a.paused) {
    const idx = recIdxAt(a.currentTime);
    if (idx !== REC_IDX) {
      REC_IDX = idx;
      recSavePos();
      recHighlight(idx, true);
    }
  }
}
function syncRecPlayBtn() {
  const b = $('rec-play');
  if (b) b.textContent = REC_AUDIO && !REC_AUDIO.paused ? '⏸' : '▶';
  const rb = $('rec-role-audio');
  if (rb) rb.textContent = REC_AUDIO && !REC_AUDIO.paused ? '⏸ 暂停' : '▶ 听原声';
}
function recHighlight(idx, scroll) {
  const box = $('rec-lines');
  const els = box.querySelectorAll('.rec-line');
  els.forEach((el, i) => el.classList.toggle('on', i === idx));
  if (scroll && REC_FOLLOW && els[idx]) {
    els[idx].scrollIntoView({ block: 'center', behavior: scrollBehavior() });
  }
}

// ---- 播放控制 ----
function recLineStop(idx, a) {
  const l = REC.lines[idx];
  let stop = (l.end_ms + 80) / 1000;
  const nl = REC.lines[idx + 1];
  if (nl && nl.start_ms / 1000 < stop) {
    stop = Math.max(l.start_ms / 1000 + 0.15, nl.start_ms / 1000 - 0.02);
  }
  return Math.min(stop, (a && a.duration) || Infinity);
}
async function recPlayAt(idx, continuous, silent) {
  if (!REC || CUR_SCREEN !== 'recite-play') return;
  const play = requests.begin('rec-play');
  if (PL) nbPlayStop();
  if (PIP_WIN && REC_MODE === 'listen') { PIP_SRC = 'rec'; PIP_SIG = ''; }
  idx = Math.max(0, Math.min(REC.lines.length - 1, idx));
  REC_IDX = idx;
  REC_LOOP_N = 0;
  REC_FOLLOW = true;
  recSavePos();
  if (REC_MODE === 'read' || REC_MODE === 'listen') recHighlight(idx, true);
  let a;
  try {
    a = await recAudio();
  } catch (e) {
    if (play.current() && !silent && e.name !== 'AbortError') toast(e.message);
    return;
  }
  if (!play.current() || !REC || REC.lines[idx] !== recLine()) return; // 等待期间用户已切到别的句子
  const l = REC.lines[idx];
  REC_STOP_AT = continuous ? null : recLineStop(idx, a);
  // 倍速播放提前 20ms 入点：避开 Chromium 在 1.25× 精确 seek 到某些 MP3 帧时卡住，并保留首辅音
  a.currentTime = Math.max(0, l.start_ms / 1000 - (REC_RATE > 1 ? 0.02 : 0));
  a.playbackRate = REC_RATE;
  try {
    await playUnlock(a, play.signal);
    syncRecPlayBtn();
  } catch (e) {
    if (play.current() && !silent) toast('播放失败：' + e.message);
  }
}
async function recResumeLine() {
  const l = recLine();
  if (!l) return;
  let a;
  const play = requests.begin('rec-play');
  try { a = await recAudio(); } catch (e) { if (play.current()) toast(e.message); return; }
  if (!play.current() || l !== recLine()) return;
  const t = a.currentTime * 1000;
  if (t >= l.start_ms - 100 && t < l.end_ms) {
    REC_STOP_AT = recLineStop(REC_IDX, a);
    try { await playUnlock(a); syncRecPlayBtn(); } catch (e) { toast('播放失败：' + e.message); }
    return;
  }
  recPlayAt(REC_IDX, false);
}
async function recToggle() {
  if (!REC) return;
  if (REC_AUDIO && !REC_AUDIO.paused) { REC_AUDIO.pause(); return; }
  if (REC_MODE === 'listen') {
    if (REC_AUDIO && REC_AUDIO.ended) { REC_LOOP_N = 0; recPlayAt(0, true); return; }
    if (REC_AUDIO && REC_AUDIO.currentTime > 0 && !REC_AUDIO.ended) {
      REC_STOP_AT = null;
      REC_FOLLOW = true;
      try { await playUnlock(REC_AUDIO); syncRecPlayBtn(); } catch (e) { toast('播放失败：' + e.message); }
      return;
    }
    recPlayAt(REC_IDX, true);
    return;
  }
  recResumeLine();
}
function recPrev() {
  if (REC) recPlayAt(Math.max(0, REC_IDX - 1), REC_MODE === 'listen');
}
function recNext() {
  if (REC) recPlayAt(Math.min(REC.lines.length - 1, REC_IDX + 1), REC_MODE === 'listen');
}

// ============ 浏览器画中画浮窗（生词本全播 / 课文本连听）============
const PIP_OK = 'documentPictureInPicture' in window;
const PIP_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
let PIP_WIN = null, PIP_SRC = '', PIP_TIMER = 0, PIP_SIG = '', PIP_CLOSING = null;

const PIP_CSS = `
*{box-sizing:border-box}
html,body{margin:0;width:100%;height:100%;background:#221D18;color:#2B2520;overflow:hidden;
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
button{font-family:inherit}
:focus-visible{outline:2px solid #155884;outline-offset:1px}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}
}
.gp{position:relative;height:calc(100% - 8px);margin:4px;border-radius:12px;overflow:hidden;background:#FBF7F0;
  display:flex;flex-direction:column;padding:9px 12px 8px;gap:5px}
.gp-head{display:flex;align-items:center;gap:6px;min-height:22px;font-size:11px;color:#8A7A6B}
.gp-src{flex:1;min-width:0;font-weight:600;color:#5E5147;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.gp-pos{white-space:nowrap;font-variant-numeric:tabular-nums}
.gp-ic{width:22px;height:22px;padding:0;border:0;border-radius:7px;background:transparent;color:#8A7A6B;
  font-size:15px;line-height:1;cursor:pointer}
.gp-ic:hover{background:#F0E8DC;color:#5E5147}
.gp-body{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center;gap:2px;position:relative}
.gp-type{position:absolute;right:0;top:-2px;padding:1px 7px;border-radius:99px;background:rgba(184,64,44,.1);
  color:#B8402C;font-size:10px;line-height:1.5}
.gp-jp{font-family:"Noto Serif JP","Hiragino Mincho ProN","Yu Mincho",serif;font-size:18px;line-height:1.72;
  max-height:3.44em;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;padding-right:46px}
.gp-jp rt{font-size:9px;color:#9B8B7C}
.gp-cn{font-size:12px;line-height:1.5;color:#6B5E52;max-height:3em;overflow:hidden;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.gp-cn.hl{background:rgba(184,64,44,.07);border-radius:6px;padding:2px 5px;margin-left:-5px}
.gp-body.lyr{gap:2px}
.gp-body.lyr .gp-cn{display:none}
.gp-body.lyr .gp-jp{font-size:15px;line-height:1.4;max-height:1.4em;-webkit-line-clamp:1;font-weight:600;color:#2B2520;flex:none;padding-right:54px}
.gp-body.lyr .gp-jp:empty{display:none}
.gp-body.lyr .gp-jp:has(>.gp-reading){display:grid;grid-template-columns:fit-content(60%) 1fr;
  grid-template-rows:14px 21px;column-gap:10px;max-height:none;padding-right:68px}
.gp-jp .gp-reading,.gp-jp .gp-surface,.gp-jp .gp-meaning{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.gp-jp .gp-reading{font-size:11px;line-height:14px;font-weight:400;color:#6B5E52}
.gp-jp .gp-surface{grid-row:2}
.gp-jp .gp-meaning{grid-row:2;font:500 13px/21px "PingFang SC","Microsoft YaHei",sans-serif;color:#6B5E52}
.gp-lyr{position:relative;flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-width:none;-ms-overflow-style:none;padding:1px 0}
.gp-lyr::-webkit-scrollbar{display:none}
.gp-line{margin:0 0 3px;padding:2px 5px;border-radius:6px;font-size:12.5px;line-height:1.55;color:#7A6C5F;overflow-wrap:anywhere}
.gp-line strong{margin-right:4px;font-size:11px;font-weight:700;color:#A09283}
.gp-line.on{color:#2B2520;background:rgba(184,64,44,.08);font-weight:600}
.gp-line.on strong{color:#B8402C}
.gp-prog{height:3px;border-radius:99px;background:#E9DFD2;overflow:hidden;flex:none}
.gp-prog i{display:block;height:100%;width:0;background:#B8402C;border-radius:99px}
.gp-ctrl{display:flex;align-items:center;gap:6px;flex:none}
.gp-btn{flex:1;height:30px;padding:0;border:1px solid #E4D9CB;border-radius:9px;background:#FFFDF8;
  color:#5E5147;font-size:14px;line-height:1;cursor:pointer}
.gp-btn:hover{background:#F5EDE2}
.gp-btn.main{flex:1.5;background:#B8402C;border-color:#B8402C;color:#FFF9F2;font-size:15px;font-weight:700}
.gp-btn.main:hover{background:#C64B35}
.gp-btn:disabled{opacity:.35;cursor:default}
.gp-rate{flex:none;min-width:47px;height:30px;padding:0 7px;border:1px solid #E4D9CB;border-radius:9px;
  background:#FFFDF8;color:#5E5147;font-size:11px;font-variant-numeric:tabular-nums;cursor:pointer}
#gp-actions:not(.gp-audio){display:contents}
#gp-actions:not(.gp-audio) + .gp-ic{display:grid;place-items:center;flex:none;width:40px;height:30px;
  border:1px solid #E4D9CB;border-radius:9px;background:#FFFDF8;color:#5E5147}
#gp-actions:not(.gp-audio) + .gp-ic:hover{background:#F5EDE2}
#gp-actions:not(.gp-audio) + .gp-ic svg{width:20px;height:20px}
.gp-audio{flex:1;display:grid;grid-template-columns:repeat(4,1fr);border-radius:99px;background:#F1EDE7}
.gp-audio button{display:grid;place-items:center;height:36px;padding:0;border:0;border-radius:99px;
  background:transparent;color:#292827;cursor:pointer}
.gp-audio + .gp-ic{display:grid;place-items:center;flex:none;width:36px;height:36px;
  border-radius:50%;background:#F1EDE7;color:#292827}
.gp-audio + .gp-ic:hover{background:#E6DFD6}
.gp-audio + .gp-ic svg{display:block;width:22px;height:22px}
.gp-audio button:hover:enabled{background:rgba(43,37,32,.06)}
.gp-audio button:disabled{opacity:.35;cursor:default}
.gp-audio #gp-rate-btn{color:#736F6A;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums}
.gp-audio svg{width:24px;height:24px;fill:currentColor}
.gp-audio text{font:700 10px Arial,sans-serif;text-anchor:middle}
.gp-audio #gp-play.playing .play,.gp-audio #gp-play:not(.playing) .pause{display:none}
.gp-set{position:absolute;left:10px;right:10px;bottom:48px;z-index:3;display:none;padding:9px 10px;
  background:#FFFDF8;border:1px solid #E4D9CB;border-radius:12px;box-shadow:0 10px 28px -12px rgba(36,31,25,.35)}
.gp-set.on{display:block}
.gp-set-title{font-size:11px;font-weight:700;color:#5E5147;margin-bottom:7px}
.gp-set-row{display:flex;align-items:center;gap:8px;margin:5px 0;font-size:11px;color:#8A7A6B}
.gp-chips{display:flex;gap:3px;flex-wrap:wrap}
.gp-chip{padding:2px 6px;border:1px solid #E4D9CB;border-radius:6px;background:#FFFDF8;color:#6B5E52;
  font-size:10px;line-height:1.5;cursor:pointer;font-variant-numeric:tabular-nums}
.gp-chip.on{background:#B8402C;border-color:#B8402C;color:#FFF9F2}
.gp-step{display:inline-flex;align-items:center;gap:5px}
.gp-step button{width:22px;height:22px;padding:0;border:1px solid #E4D9CB;border-radius:6px;
  background:#FFFDF8;color:#5E5147;font-size:13px;line-height:1;cursor:pointer}
.gp-step b{min-width:20px;text-align:center;font-size:12px;color:#2B2520;font-variant-numeric:tabular-nums}
.gp-step em{font-style:normal;font-size:10px;color:#9B8B7C}
.gp-set-note{margin-top:7px;padding-top:6px;border-top:1px dashed #EADFD2;font-size:10px;color:#A09283}
`;

const PIP_ITEM_ACTIONS = `
    <button class="gp-btn" data-a="prev" title="上一项">⏮</button>
    <button class="gp-btn main" data-a="play" id="gp-play" title="播放">▶</button>
    <button class="gp-btn" data-a="next" title="下一项">⏭</button>
    <button class="gp-btn" data-a="repeat" title="重播当前">↻</button>
    <button class="gp-rate" data-a="gear" id="gp-rate-btn" title="播放设置">1×</button>`;

function pipSkipButton(action, seconds) {
  const back = seconds < 0;
  const label = (back ? '后退 ' : '前进 ') + Math.abs(seconds) + ' 秒';
  return `<button data-a="${action}" title="${label}" aria-label="${label}">
    <svg viewBox="0 0 28 28" aria-hidden="true">
      <g transform="${back ? 'translate(28 0) scale(-1 1)' : ''}">
        <path d="M19.7 7A10 10 0 1 1 14 5" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/>
        <path d="M13 1.2L18 5l-5 3.8z"/>
      </g>
      <text x="14" y="19">${Math.abs(seconds)}</text>
    </svg>
  </button>`;
}

const PIP_SKIP = { prev: -15, next: 30 };
const PIP_AUDIO_ACTIONS = `
  <button data-a="gear" id="gp-rate-btn" title="播放设置"></button>
  ${pipSkipButton('prev', PIP_SKIP.prev)}
  <button data-a="play" id="gp-play">
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path class="play" d="M5 3.5Q5 1.2 7 2.3L22 10.8Q24 12 22 13.2L7 21.7Q5 22.8 5 20.5Z"/>
      <g class="pause"><rect x="5" y="3" width="5" height="18" rx="1"/><rect x="14" y="3" width="5" height="18" rx="1"/></g>
    </svg>
  </button>
  ${pipSkipButton('next', PIP_SKIP.next)}`;

const PIP_HTML = `
<div class="gp" id="gp">
  <div class="gp-head">
    <span class="gp-src" id="gp-src"></span>
    <span class="gp-pos" id="gp-pos"></span>
    <button class="gp-ic" data-a="expand" title="返回原页面">↗</button>
    <button class="gp-ic" data-a="close" title="关闭浮窗">×</button>
  </div>
  <div class="gp-body" id="gp-body">
    <span class="gp-type" id="gp-type"></span>
    <div class="gp-jp" id="gp-jp"></div>
    <div class="gp-cn" id="gp-cn"></div>
    <div class="gp-lyr" id="gp-lyr" hidden></div>
  </div>
  <div class="gp-prog"><i id="gp-bar"></i></div>
  <div class="gp-ctrl">
    <div id="gp-actions"></div>
    <button class="gp-ic" data-a="gear" title="播放设置" aria-label="播放设置">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">
        <path d="M10 2h4l.6 2.6 2 .9 2.3-1.3 2.8 4.8-2.1 1.6v2.8l2.1 1.6-2.8 4.8-2.3-1.3-2 .9L14 22h-4l-.6-2.6-2-.9-2.3 1.3L2.3 15l2.1-1.6v-2.8L2.3 9l2.8-4.8 2.3 1.3 2-.9Z"/>
        <circle cx="12" cy="12" r="3.2"/>
      </svg>
    </button>
  </div>
  <div class="gp-set" id="gp-set">
    <div class="gp-set-title">播放设置</div>
    <div class="gp-set-row"><span>倍速</span><span class="gp-chips">${PIP_RATES.map(v => `<button class="gp-chip" data-a="rate" data-v="${v}">${v}×</button>`).join('')}</span></div>
    <div class="gp-set-row"><span>循环</span><span class="gp-step"><button data-a="loop-">−</button><b id="gp-loop">1</b><button data-a="loop+">+</button><em>遍</em></span></div>
    <div class="gp-set-note">更多设置回源页面调整</div>
  </div>
</div>`;

function pipDirLabel() {
  const path = NB_CURDIR ? nbDirPath(NB_CURDIR) : '';
  const parts = path.split('/').filter(Boolean);
  return parts.slice(-2).join('/') || '全播';
}

function pipNbState() {
  if (!PL) return null;
  const it = PL.items[PL.i];
  if (!it) return null;
  const w = it.w;
  const base = it.kind === 'wmean' ? 'word' : it.kind === 'pmean' ? 'phrase' : it.kind === 'smean' ? 'sent' : it.kind;
  const words = NB_WORDS[NB_CURDIR] || [];
  const wi = words.indexOf(w) + 1;
  let jp = '', cn = '', type = '', pos = '';
  if (base === 'word') {
    jp = (w.ruby_tokens && w.ruby_tokens.length) ? rubyHTML(w.ruby_tokens, 'plain') : rubyWordHTML(w.surface, w.reading);
    const rawCn = w.meaning || '';
    cn = zhSpeechText(rawCn) || rawCn;
    type = it.kind === 'wmean' ? '中文释义' : '单词';
    pos = `遍 ${PL.loop + 1}/${PL_CFG.loop} · 词 ${wi}/${words.length}`;
  } else if (base === 'phrase') {
    const p = it.p;
    jp = rubyHTML(p.ruby_tokens) || esc(p.text);
    cn = p.translation || '';
    type = it.kind === 'pmean' ? '中文释义' : '词组';
    pos = `遍 ${PL.loop + 1}/${PL_CFG.loop} · 词 ${wi}/${words.length} · 词组 ${it.pi + 1}/${(w.phrases || []).length}`;
  } else {
    const s = it.s;
    jp = rubyHTML(s.ruby_tokens) || esc(s.text);
    cn = s.translation || '';
    type = it.kind === 'smean' ? '中文释义' : '例句';
    pos = `遍 ${PL.loop + 1}/${PL_CFG.loop} · 词 ${wi}/${words.length} · 句 ${it.si + 1}/${(w.sentences || []).length}`;
  }
  const units = nbPlayUnits();
  let ui = -1;
  for (let k = 0; k < units.length; k++) if (units[k].i <= PL.i) ui = k;
  return {
    src: 'nb', title: '生词本 · ' + pipDirLabel(), jp, cn: esc(cn), type, pos,
    pct: units.length ? (ui + 1) / units.length * 100 : (PL.i + 1) / Math.max(1, PL.items.length) * 100,
    playing: !PL.paused, rate: rateFor(it), loop: PL_CFG.loop,
    canPrev: ui > 0, canNext: ui >= 0 && ui < units.length - 1,
  };
}

function pipRecState() {
  if (!REC || REC_MODE !== 'listen') return null;
  const l = REC.lines[REC_IDX];
  if (!l) return null;
  const total = REC.lines.length;
  return {
    src: 'rec', title: '课文本 · ' + recTitle(REC.lesson),
    jp: rubyHTML(l.ruby_tokens) || esc(l.text), cn: esc(l.translation || ''),
    type: '连听', pos: `第 ${REC_IDX + 1}/${total} 句 · 遍 ${Math.min(REC_LOOP, REC_LOOP_N + 1)}/${REC_LOOP}`,
    pct: (REC_IDX + 1) / total * 100,
    playing: !!(REC_AUDIO && !REC_AUDIO.paused), rate: REC_RATE, loop: REC_LOOP,
    canPrev: REC_IDX > 0, canNext: REC_IDX < total - 1,
  };
}

function pipLpodState() {
  if (!LPOD) return null;
  const a = LPOD.audio;
  const d = isFinite(a.duration) ? a.duration : 0;
  const c = isFinite(a.currentTime) ? a.currentTime : 0;
  return {
    src: 'lpod', mode: 'audio', title: LPOD.title,
    jp: esc(LPOD.subject || ('第' + LPOD.lesson + '课')), cn: esc(LPOD.kind === 'word' ? '生词播客' : '语法播客'),
    type: '播客', pos: lpodFmt(c) + ' / ' + lpodFmt(d),
    pct: d ? c / d * 100 : 0,
    playing: !a.paused, rate: a.playbackRate || LPOD_RATE, loop: 1,
    canPrev: c > 0.5, canNext: d ? c < d - 0.5 : true,
  };
}

function pipState() {
  if (PIP_SRC === 'nb') return pipNbState();
  if (PIP_SRC === 'rec') return pipRecState();
  if (PIP_SRC === 'lpod') return pipLpodState();
  if (PIP_SRC === 'l16pod') return window.L16Pod?.pipState();
  return null;
}

function pipPauseSource(src) {
  if (src === 'nb' && PL && !PL.paused) nbPlayPause();
  else if (src === 'rec' && REC_AUDIO && !REC_AUDIO.paused) {
    REC_AUDIO.pause();
    syncRecPlayBtn();
  } else if (src === 'lpod' && LPOD && !LPOD.audio.paused) {
    LPOD.audio.pause();
  } else if (src === 'l16pod') window.L16Pod?.pipPause();
}

function pipOnPageHide() {
  if (!PIP_WIN) return;
  const src = PIP_SRC, pause = PIP_CLOSING !== 'keep';
  clearInterval(PIP_TIMER); PIP_TIMER = 0;
  PIP_WIN = null; PIP_SRC = ''; PIP_SIG = ''; PIP_CLOSING = null;
  if (pause) pipPauseSource(src);
}

function pipClose(pause = false, source) {
  if (source && PIP_SRC !== source) return;
  const w = PIP_WIN;
  if (!w) { PIP_SRC = ''; return; }
  PIP_CLOSING = pause ? 'pause' : 'keep';
  try { w.close(); } catch (e) {}
  setTimeout(() => { if (PIP_WIN === w) pipOnPageHide(); }, 400);
}

function pipFmtRate(v) { return Math.round(v * 100) / 100 + '×'; }

function pipRender(force) {
  if (!PIP_WIN || PIP_WIN.closed) return;
  const s = pipState();
  if (!s) { pipClose(false); return; }
  const d = PIP_WIN.document;
  const g = id => d.getElementById(id);
  const sig = [s.src, s.mode, s.title, s.pos, s.jp, s.cn, s.type, s.rate, s.loop].join('|');
  if (force || sig !== PIP_SIG) {
    const actions = g('gp-actions');
    const isAudio = s.mode === 'audio';
    if (!actions.firstElementChild || actions.classList.contains('gp-audio') !== isAudio) {
      actions.classList.toggle('gp-audio', isAudio);
      actions.innerHTML = isAudio ? PIP_AUDIO_ACTIONS : PIP_ITEM_ACTIONS;
      g('gp-loop').closest('.gp-set-row').style.display = isAudio ? 'none' : '';
    }
    g('gp-src').textContent = s.title;
    g('gp-pos').textContent = s.pos;
    g('gp-type').textContent = s.type;
    g('gp-type').style.display = s.type ? '' : 'none';
    g('gp-jp').innerHTML = s.jp;
    g('gp-cn').innerHTML = s.cn || '';
    g('gp-cn').classList.toggle('hl', s.type === '中文释义');
    const rate = g('gp-rate-btn');
    rate.textContent = pipFmtRate(s.rate);
    if (isAudio) rate.setAttribute('aria-label', '播放设置，当前倍速 ' + rate.textContent);
    g('gp-loop').textContent = s.loop;
    d.querySelectorAll('[data-a="rate"]').forEach(b => b.classList.toggle('on', Math.abs(+b.dataset.v - s.rate) < 0.001));
    PIP_WIN.document.title = '听说 · ' + s.title;
    PIP_SIG = sig;
  }
  const lyr = g('gp-lyr');
  const lyrics = s.lyrics;
  const hasLyrics = Boolean(Array.isArray(lyrics?.lines) && lyrics.lines.length);
  const wasHidden = lyr.hidden;
  g('gp-body').classList.toggle('lyr', hasLyrics);
  lyr.hidden = !hasLyrics;
  if (hasLyrics) {
    const key = String(lyrics.key ?? s.title);
    const rebuild = lyr.dataset.key !== key;
    if (rebuild) {
      lyr.innerHTML = lyrics.lines.map((line, i) =>
        `<p class="gp-line" data-i="${i}"><strong>${esc(line.speaker)}</strong>${esc(line.text)}</p>`
      ).join('');
      lyr.dataset.key = key;
      delete lyr.dataset.active;
    }
    const active = String(lyrics.active);
    if (wasHidden || lyr.dataset.active !== active) {
      lyr.querySelector('.gp-line.on')?.classList.remove('on');
      const line = lyr.querySelector(`.gp-line[data-i="${active}"]`);
      lyr.dataset.active = active;
      if (line) {
        line.classList.add('on');
        const top = Math.max(0, Math.min(lyr.scrollHeight - lyr.clientHeight,
          line.offsetTop - (lyr.clientHeight - line.offsetHeight) / 2));
        const instant = rebuild || wasHidden || PIP_WIN.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (typeof lyr.scrollTo === 'function') lyr.scrollTo({ top, behavior: instant ? 'auto' : 'smooth' });
        else lyr.scrollTop = top;
      } else {
        lyr.scrollTop = 0;
      }
    }
  }
  const play = g('gp-play');
  if (s.mode === 'audio') play.classList.toggle('playing', s.playing);
  else play.textContent = s.playing ? '⏸' : '▶';
  play.title = s.playing ? '暂停' : '播放';
  play.setAttribute('aria-label', play.title);
  g('gp-bar').style.width = Math.max(0, Math.min(100, s.pct)) + '%';
  const prev = d.querySelector('[data-a="prev"]'), next = d.querySelector('[data-a="next"]');
  prev.disabled = !s.canPrev;
  next.disabled = !s.canNext;
}

async function pipOpen(src) {
  if (!PIP_OK) { toast('当前浏览器不支持画中画，请用电脑 Chrome / Edge'); return false; }
  const srcState = src === 'l16pod' ? window.L16Pod?.pipState()
    : src === 'nb' ? pipNbState() : src === 'rec' ? pipRecState() : src === 'lpod' ? pipLpodState() : null;
  if (!srcState) {
    toast(src === 'nb' ? '先开始全播再打开浮窗' : src === 'rec' ? '请先进入连听播放' : '先打开播客再开浮窗');
    return false;
  }
  if (PIP_WIN && (PIP_WIN.closed || PIP_CLOSING)) pipOnPageHide();
  if (PIP_WIN) {
    if (PIP_SRC !== src) {
      if (PIP_SRC === 'l16pod') pipPauseSource(PIP_SRC);
      PIP_SRC = src; PIP_SIG = ''; pipRender(true);
    }
    try { PIP_WIN.focus(); } catch (e) {}
    return true;
  }
  let win;
  try {
    win = await documentPictureInPicture.requestWindow({ width: 380, height: 238 });
    if (src === 'l16pod' && !window.L16Pod?.pipState()) {
      win.close();
      return false;
    }
    win.document.head.innerHTML = '<meta charset="utf-8"><style>' + PIP_CSS + '</style>';
    win.document.body.innerHTML = PIP_HTML;
    win.document.getElementById('gp').addEventListener('click', e => {
      const b = e.target.closest('[data-a]');
      if (!b) return;
      const a = b.dataset.a;
      if (a === 'rate') { pipSetRate(+b.dataset.v); return; }
      if (a === 'loop-' || a === 'loop+') { pipLoop(a === 'loop-' ? -1 : 1); return; }
      if (a === 'gear') {
        const p = win.document.getElementById('gp-set');
        p.classList.toggle('on');
        return;
      }
      if (a === 'close') { pipClose(true); return; }
      if (a === 'expand') { pipExpand(); return; }
      if (a === 'play') {
        if (PIP_SRC === 'nb') { if (PL) nbPlayPause(); }
        else if (PIP_SRC === 'rec') recToggle();
        else if (PIP_SRC === 'lpod') lpodPlayToggle();
        else if (PIP_SRC === 'l16pod') window.L16Pod?.pipToggle();
      } else if (a === 'prev') {
        if (PIP_SRC === 'nb') nbPlaySkip(-1);
        else if (PIP_SRC === 'rec') recPrev();
        else if (PIP_SRC === 'lpod') lpodNudge(PIP_SKIP.prev);
        else if (PIP_SRC === 'l16pod') window.L16Pod?.pipNudge(PIP_SKIP.prev);
      } else if (a === 'next') {
        if (PIP_SRC === 'nb') nbPlaySkip(1);
        else if (PIP_SRC === 'rec') recNext();
        else if (PIP_SRC === 'lpod') lpodNudge(PIP_SKIP.next);
        else if (PIP_SRC === 'l16pod') window.L16Pod?.pipNudge(PIP_SKIP.next);
      } else if (a === 'repeat') {
        if (PIP_SRC === 'nb' && PL) {
          const units = nbPlayUnits();
          let ui = -1;
          for (let k = 0; k < units.length; k++) if (units[k].i <= PL.i) ui = k;
          if (ui >= 0) nbPlayJumpToIndex(units[ui].i);
        } else if (PIP_SRC === 'rec' && REC) {
          recPlayAt(REC_IDX, true);
        }
      }
      pipRender(true);
    });
    win.addEventListener('resize', () => {
      win.document.querySelector('.gp-body.lyr:has(.gp-reading) .gp-line.on')?.scrollIntoView({ block: 'center' });
    });
    win.addEventListener('pagehide', () => { if (PIP_WIN === win) pipOnPageHide(); });
    PIP_SRC = src; PIP_CLOSING = null; PIP_SIG = '';
    PIP_WIN = win;
    PIP_TIMER = setInterval(() => pipRender(false), 500);
    pipRender(true);
    return true;
  } catch (e) {
    if (win && PIP_WIN === win) pipClose(false);
    else if (win) { try { win.close(); } catch {} }
    if (src !== 'l16pod') toast('画中画打开失败：' + (e.message || e));
    return false;
  }
}

function pipSetRate(v) {
  if (PIP_SRC === 'nb' && PL) {
    const it = PL.items[PL.i];
    if (it) {
      if (it.kind === 'word' || it.kind === 'wmean') PL_CFG.wrate = v;
      else if (it.kind === 'phrase' || it.kind === 'pmean') PL_CFG.prate = v;
      else PL_CFG.srate = v;
      localStorage.setItem('ts_nb_play_cfg', JSON.stringify(PL_CFG));
      try {
        PL.audio.defaultPlaybackRate = rateFor(it);
        PL.audio.playbackRate = rateFor(it);
      } catch (e) {}
    }
  } else if (PIP_SRC === 'rec') {
    REC_RATE = v;
    localStorage.setItem('ts_rec_rate', String(v));
    const sel = $('rec-rate');
    if (sel) sel.value = String(v);
    if (REC_AUDIO) REC_AUDIO.playbackRate = v;
  } else if (PIP_SRC === 'lpod' && LPOD) {
    LPOD_RATE = v;
    localStorage.setItem('ts_lpod_rate', String(v));
    lpodRateSync();
    lpodApplyRate(LPOD.audio);
  } else if (PIP_SRC === 'l16pod') window.L16Pod?.pipSetRate(v);
  pipRender(true);
}

function pipLoop(delta) {
  if (PIP_SRC === 'nb') {
    PL_CFG.loop = Math.min(99, Math.max(1, (PL_CFG.loop || 1) + delta));
    localStorage.setItem('ts_nb_play_cfg', JSON.stringify(PL_CFG));
    if (PL) nbPlayHighlight(PL.items[PL.i]);
  } else if (PIP_SRC === 'rec') {
    REC_LOOP = Math.min(99, Math.max(1, REC_LOOP + delta));
    REC_LOOP_N = 0;
    localStorage.setItem('ts_rec_loop', String(REC_LOOP));
    recUpdateLoopBtn();
  }
  pipRender(true);
}

function pipExpand() {
  const src = PIP_SRC;
  pipClose(false);
  try { window.focus(); } catch (e) {}
  if (src === 'l16pod') { window.L16Pod?.reopenFromPip(); return; }
  setTimeout(() => {
    if (src === 'nb') {
      const el = document.querySelector('#nb-words .wordrow.playing') || document.querySelector('#nb-words .wordrow.sel');
      if (el) el.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
    } else if (src === 'rec' && REC) {
      recHighlight(REC_IDX, true);
    } else if (src === 'lpod') {
      const p = $('lpod');
      if (p && !p.hidden) p.scrollIntoView({ block: 'center', behavior: scrollBehavior() });
    }
  }, 80);
}


// ---- 列表与页面 ----
function recRenderList() {
  const box = $('rec-list');
  if (!REC_LIST.length) {
    box.innerHTML = '<p class="hint">还没有课文内容。</p>';
    $('rec-list-hint').textContent = '';
    return;
  }
  box.innerHTML = REC_LIST.map(it => {
    const pctR = it.line_count ? Math.round(it.recited_count / it.line_count * 100) : 0;
    const pctD = it.line_count ? Math.round(it.dict_count / it.line_count * 100) : 0;
    return `<button class="rec-item" data-id="${esc(it.id)}" data-lesson-no="${escAttr(it.lesson_no)}">
      <div class="rec-item-top">
        <span class="rec-item-title">${esc(recTitle(it))}</span>
        <span class="rec-item-meta">${recFmt(it.duration_ms)} · ${it.line_count} 句</span>
      </div>
      <div class="rec-stat"><span>背诵</span><div class="track"><i class="recited" style="width:${pctR}%"></i></div><span>${it.recited_count}/${it.line_count}</span></div>
      <div class="rec-stat"><span>听写</span><div class="track"><i class="dict" style="width:${pctD}%"></i></div><span>${it.dict_count}/${it.line_count}</span></div>
      <div class="lib-meta" style="margin-top:6px">训练：听懂 ${it.listen_mastered || 0}/${it.line_count} · 背出 ${it.recite_mastered || 0}/${it.line_count}</div>
    </button>`;
  }).join('');
  const rows = box.querySelectorAll('.rec-item');
  window.VocabAnim?.ensureLessonCounts().then(() => {
    for (const row of rows) {
      const count = window.VocabAnim.lessonCount(row.dataset.lessonNo);
      if (count > 0) row.insertAdjacentHTML('afterend',
        `<button class="va-lesson" type="button">本课小剧场 · ${count}集 ›</button>`);
    }
  });
  $('rec-list-hint').textContent = '进度按行记在账号里，换设备登录也会同步。';
}
async function loadRecCount() {
  try {
    const list = (await api('/recitation/lessons')).items || [];
    const n = list.reduce((s, x) => s + x.line_count, 0);
    $('rec-desc').textContent = list.length
      ? `共 ${list.length} 课 · ${n} 句 · 听读、背诵、听写、对戏，还能用消失术、中译日、通关赛挑战记忆。`
      : '还没有课文内容。';
  } catch {}
}
async function goRecite(restoring) {
  stopPlay();
  if (restoring !== true) go('recite');
  const request = requests.begin('recite');
  if (!REC_LIST.length) $('rec-list').innerHTML = '<p class="hint">载入中…</p>';
  if (!LIS_LIST.length) $('lis-list').innerHTML = '<p class="hint">载入中…</p>';
  setRecTab(REC_TAB);

  function showLoadError(listId, error, hasCache, renderList) {
    if (!request.current()) return;
    const box = $(listId);
    const message = `<p class="hint">载入失败：${esc(error.message)}</p>`;
    if (hasCache) {
      renderList();
      box.insertAdjacentHTML('afterbegin', message);
    } else {
      box.innerHTML = message;
    }
  }

  await Promise.allSettled([
    api('/recitation/lessons', request).then(r => {
      REC_LIST = r.items || [];
      recRenderList();
    }, e => showLoadError('rec-list', e, REC_LIST.length, recRenderList)),
    api('/listening/lessons', request).then(r => {
      LIS_LIST = r.items || [];
      lisRenderList();
    }, e => showLoadError('lis-list', e, LIS_LIST.length, lisRenderList)),
  ]);
}
async function openRec(id, opts = {}) {
  stopPlay();
  const request = requests.begin('open');
  let d;
  try { d = await api('/recitation/lessons/' + id, request); }
  catch (e) {
    if (!request.current()) return;
    if (opts.restoring) go('recite', { replace: true, view: { params: {} } });
    toast(e.message); return;
  }
  if (REC && REC.lesson.id !== id) recDropAudio();
  REC = d;
  const saved = parseInt(localStorage.getItem('ts_rec_pos_' + id) || '0', 10);
  const idx = REC.lines.findIndex(l => l.line_no === (opts.lineNo || saved));
  REC_IDX = idx >= 0 ? idx : 0;
  REC_LOOP_N = 0;
  recUpdateLoopBtn();
  REC_REVEAL = false;
  REC_DICT_TRIES = 0;
  REC_DICT_LOCK = false;
  REC_ROLE = localStorage.getItem('ts_rec_role_' + id) || '';
  REC_ROLE_ACTIVE = false;
  REC_ROLE_FINISHED = false;
  REC_ROLE_PICKING = false;
  REC_ROLE_REVEAL = false;
  REC_ROLE_DONE = 0;
  REC_ROLE_HINTS = 0;
  REC_ROLE_HINTED = new Set();
  clearTimeout(REC_ROLE_TIMER);
  $('rec-title').textContent = recTitle(d.lesson);
  recSavePos();
  if (!opts.restoring) go('recite-play');
  setRecMode(opts.mode || 'read');
  window.scrollTo(0, 0);
  recAudio().catch(() => {});
  syncRecGrammarBtn();
  if (!opts.restoring && opts.lineNo) recPlayAt(REC_IDX, false, true);
}

async function syncRecGrammarBtn() {
  const btn = $('rec-gra-btn');
  if (!REC || !REC.lesson || !REC.lesson.lesson_no) { btn.hidden = true; return; }
  const lesson = REC;
  const book = gramBookOfLesson(REC.lesson.lesson_no);
  try {
    const r = await api('/grammar/lessons?book=' + encodeURIComponent(book));
    if (REC !== lesson) return;
    const it = (r.lessons || []).find(x => x.lesson_no === REC.lesson.lesson_no);
    btn.hidden = !it;
    btn.onclick = it ? () => openGrammarLesson(it.lesson_no) : null;
  } catch { if (REC === lesson) btn.hidden = true; }
}
function recLeave() {
  REC_AUDIO_P = null; REC_AUDIO_P_ID = null;
  clearTimeout(REC_DICT_TIMER);
  clearTimeout(REC_ROLE_TIMER);
  REC_STOP_AT = null;
  recStopLoop();
  if (REC_AUDIO) { try { REC_AUDIO.pause(); } catch {} }
  document.body.classList.remove('rec-playing');
  const p = $('rec-player');
  if (p) p.hidden = true;
  if (PIP_SRC === 'rec') pipClose(false);
  if (REC) {
    const it = REC_LIST.find(x => x.id === REC.lesson.id);
    if (it) {
      it.recited_count = REC.lines.filter(l => l.recited).length;
      it.dict_count = REC.lines.filter(l => l.dict_ok || l.dict_reading).length;
      recRenderList();
    }
  }
}

// ---- 听力训练 ----
let LIS_LIST = [];
let LIS = null;
let LIS_AUDIO = null;
let LIS_SEC = null;      // 正在播放的大题 no
let LIS_STOP_MS = 0;     // 播到此处自动停（大题结束/单句结束）
let LIS_MODE = {};       // section_no → {answers, submitted, submitting, results, showZh}
let REC_TAB = localStorage.getItem('ts_rec_tab') || 'text';

function setRecTab(tab) {
  REC_TAB = tab === 'listen' || tab === 'train' ? tab : 'text';
  screens.save('recite');
  localStorage.setItem('ts_rec_tab', REC_TAB);
  document.querySelectorAll('#rec-tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === REC_TAB));
  $('rec-list').hidden = REC_TAB !== 'text';
  $('lis-list').hidden = REC_TAB !== 'listen';
  const trainBox = $('train-list');
  if (trainBox) trainBox.hidden = REC_TAB !== 'train';
  if (REC_TAB === 'train') trainRenderTab();
  $('rec-list-hint').textContent = REC_TAB === 'listen'
    ? '听力素材按大题切段播放，作答记录按账号同步。'
    : REC_TAB === 'train'
      ? '每天 5 句新句 + 到期复习；听懂与背出分开记，自评不计入掌握。'
      : '进度按行记在账号里，换设备登录也会同步。';
}
function lisRenderList() {
  const box = $('lis-list');
  if (!LIS_LIST.length) {
    box.innerHTML = '<p class="hint">还没有听力内容。</p>';
    return;
  }
  box.innerHTML = LIS_LIST.map(it => {
    const donePct = it.section_count ? Math.round(it.done_count / it.section_count * 100) : 0;
    const scorePct = it.total ? Math.round(it.score / it.total * 100) : 0;
    return `<button class="rec-item" data-id="${esc(it.id)}">
      <div class="rec-item-top">
        <span class="rec-item-title">${esc(it.title)}</span>
        <span class="rec-item-meta">${recFmt(it.duration_ms)} · ${it.section_count} 大题</span>
      </div>
      <div class="rec-stat"><span>已答</span><div class="track"><i class="recited" style="width:${donePct}%"></i></div><span>${it.done_count}/${it.section_count}</span></div>
      <div class="rec-stat"><span>得分</span><div class="track"><i class="dict" style="width:${scorePct}%"></i></div><span>${it.score}/${it.total}</span></div>
    </button>`;
  }).join('');
}
function lisSec(no) {
  return LIS && LIS.sections.find(s => s.section_no === +no);
}
async function openListen(id, restoring = false) {
  stopPlay();
  const request = requests.begin('open');
  let d;
  try { d = await api('/listening/lessons/' + id, request); }
  catch (e) {
    if (!request.current()) return;
    if (restoring) go('recite', { replace: true, view: { params: { tab: 'listen' } } });
    toast(e.message); return;
  }
  lisStop();
  LIS = d;
  LIS_MODE = {};
  d.sections.forEach(s => {
    LIS_MODE[s.section_no] = {
      answers: s.progress ? Object.assign({}, s.progress.answers) : {},
      submitted: !!s.progress,
      submitting: false,
      results: null,
      showZh: false,
    };
  });
  $('lis-title').textContent = d.lesson.title;
  $('lis-meta').textContent = `${d.sections.length} 大题 · ${recFmt(d.lesson.duration_ms)}`;
  if (!restoring) go('listen-play');
  window.scrollTo(0, 0);
  lisRender();
}
function lisLeave() {
  lisStop();
  LIS_SEC = null;
}
function lisStop() {
  if (LIS_AUDIO) { try { LIS_AUDIO.pause(); } catch {} }
  LIS_AUDIO = null;
  syncLisPlayBtns();
}
function lisAudio() {
  if (!LIS_AUDIO) {
    LIS_AUDIO = audioCoordinator.create(LIS.audio_url);
    LIS_AUDIO.preload = 'auto';
    LIS_AUDIO.addEventListener('timeupdate', lisTick);
    LIS_AUDIO.addEventListener('ended', () => { LIS_SEC = null; syncLisPlayBtns(); });
  }
  return LIS_AUDIO;
}
function lisTick() {
  const a = LIS_AUDIO;
  if (!a || LIS_SEC == null) return;
  const ms = a.currentTime * 1000;
  if (LIS_STOP_MS && ms >= LIS_STOP_MS) {
    a.pause();
    lisSyncBar(LIS_SEC, LIS_STOP_MS);
    LIS_SEC = null;
    syncLisPlayBtns();
    return;
  }
  lisSyncBar(LIS_SEC, ms);
}
function lisSyncBar(no, ms) {
  const s = lisSec(no);
  const wrap = document.getElementById('lis-sec-' + no);
  if (!s || !wrap) return;
  const span = Math.max(1, s.audio_end_ms - s.audio_start_ms);
  const pct = Math.max(0, Math.min(100, (ms - s.audio_start_ms) / span * 100));
  const fill = wrap.querySelector('.lis-fill');
  if (fill) fill.style.width = pct + '%';
  const label = wrap.querySelector('.lis-time');
  if (label) label.textContent = `${recFmt(Math.max(0, ms))} / ${recFmt(s.audio_end_ms)}`;
}
function syncLisPlayBtns() {
  document.querySelectorAll('#lis-sections [data-lis-play]').forEach(b => {
    const on = LIS_AUDIO && !LIS_AUDIO.paused && +b.dataset.lisPlay === LIS_SEC;
    b.textContent = on ? '⏸' : '▶';
  });
}
function lisToggleSection(no) {
  const s = lisSec(no);
  if (!s) return;
  const a = lisAudio();
  if (LIS_SEC === +no && !a.paused) { a.pause(); LIS_SEC = null; syncLisPlayBtns(); return; }
  const start = s.audio_start_ms / 1000, end = s.audio_end_ms / 1000;
  if (LIS_SEC !== +no || a.currentTime < start || a.currentTime >= end) a.currentTime = start;
  LIS_SEC = +no;
  LIS_STOP_MS = s.audio_end_ms;
  lisSyncBar(no, s.audio_start_ms);
  a.play().catch(e => toast('播放失败：' + e.message));
  syncLisPlayBtns();
}
function lisPlayLine(no, startMs, endMs) {
  const a = lisAudio();
  LIS_SEC = +no;
  LIS_STOP_MS = endMs;
  a.currentTime = startMs / 1000;
  lisSyncBar(no, startMs);
  a.play().catch(e => toast('播放失败：' + e.message));
  syncLisPlayBtns();
}
function lisSeek(no, ev) {
  const s = lisSec(no);
  if (!s) return;
  const r = ev.currentTarget.getBoundingClientRect();
  const pct = Math.max(0, Math.min(1, (ev.clientX - r.left) / Math.max(1, r.width)));
  const ms = Math.round(s.audio_start_ms + pct * (s.audio_end_ms - s.audio_start_ms));
  const a = lisAudio();
  a.currentTime = ms / 1000;
  lisSyncBar(no, ms);
}
// 听力练习：←/→ 后退/前进 5 秒（输入框内留给光标移动）。
document.addEventListener('keydown', e => {
  if (CUR_SCREEN !== 'listen-play' || !LIS) return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (skipShortcut(e)) return;
  e.preventDefault();
  lisNudge(e.key === 'ArrowRight' ? 5000 : -5000);
});
function lisSectionNearView() {
  let best = null, bestD = Infinity;
  document.querySelectorAll('#lis-sections .lis-sec').forEach(el => {
    const r = el.getBoundingClientRect();
    const d = Math.abs((r.top + r.bottom) / 2 - innerHeight / 2);
    if (d < bestD) { bestD = d; best = +el.id.replace('lis-sec-', ''); }
  });
  return best ? lisSec(best) : null;
}
function lisNudge(deltaMs) {
  const s = LIS_SEC != null ? lisSec(LIS_SEC) : lisSectionNearView();
  if (!s) return;
  const a = lisAudio();
  const start = s.audio_start_ms / 1000, end = s.audio_end_ms / 1000;
  // 记住播放头：刚播完停在段落末尾时，← 仍从末尾往回退。
  const cur = a.currentTime >= start - 0.1 && a.currentTime <= end + 0.1 ? a.currentTime : start;
  const target = Math.max(start, Math.min(end, cur + deltaMs / 1000));
  LIS_SEC = s.section_no;
  LIS_STOP_MS = s.audio_end_ms;
  a.currentTime = target;
  lisSyncBar(s.section_no, target * 1000);
  syncLisPlayBtns();
}
function lisAnsText(a) {
  return String(a || '').split('|')[0];
}
function lisOptions(s, q, st) {
  const opts = s.kind === 'tf'
    ? [{ key: '○', text: '○' }, { key: '×', text: '×' }]
    : (q.options || []);
  return opts.map(o => {
    const your = st.answers[String(q.question_no)] || '';
    let cls = 'lis-opt';
    if (your === o.key) cls += ' on';
    if (st.submitted && q.answer) {
      if (o.key === q.answer) cls += ' correct';
      else if (your === o.key) cls += ' wrong';
    }
    const label = o.key === o.text ? esc(o.text) : `<b>${esc(o.key)}</b><span>${esc(o.text)}</span>`;
    return `<button class="${cls}" data-lis-ans data-sec="${s.section_no}" data-q="${q.question_no}" data-key="${esc(o.key)}"${st.submitted || st.submitting ? ' disabled' : ''}>${label}</button>`;
  }).join('');
}
function lisRender() {
  if (!LIS) return;
  $('lis-sections').innerHTML = LIS.sections.map(s => {
    const st = LIS_MODE[s.section_no];
    const answered = s.questions.filter(q => st.answers[String(q.question_no)]).length;
    const scoreText = st.submitted
      ? `<span class="lis-score">${s.progress ? s.progress.score : 0} / ${s.questions.length} 正确</span>`
      : `<span class="lis-score muted">已答 ${answered}/${s.questions.length}</span>`;
    const questions = s.questions.map(q => {
      const your = st.answers[String(q.question_no)] || '';
      const res = st.results && st.results[q.question_no];
      const body = s.kind === 'text'
        ? `<div class="lis-text-row"><input class="lis-text" data-lis-text data-sec="${s.section_no}" data-q="${q.question_no}" value="${esc(your)}" placeholder="输入答案"${st.submitted || st.submitting ? ' disabled' : ''}>${st.submitted ? `<span class="lis-text-ans${res && !res.correct ? ' bad' : ''}">正确答案：${esc(lisAnsText(q.answer))}${res && !res.correct ? ` · 你的：${esc(res.your)}` : ''}</span>` : ''}</div>`
        : `<div class="lis-options">${lisOptions(s, q, st)}</div>`;
      return `<div class="lis-q">
        <div class="lis-q-prompt"><span class="lis-q-no">${q.question_no}</span>${esc(q.prompt)}</div>
        ${body}
      </div>`;
    }).join('');
    const example = s.example
      ? `<div class="lis-example">例：${s.example.answer ? `（${esc(s.example.answer)}）` : ''}${esc(s.example.prompt)}</div>`
      : '';
    const submit = st.submitted
      ? '<div class="lis-submit"><span class="hint">已提交，答案已记入账号。</span></div>'
      : `<div class="lis-submit"><button class="btn accent" data-lis-submit="${s.section_no}"${st.submitting ? ' disabled' : ''}>${st.submitting ? '提交中…' : '提交答案'}</button><span class="hint">提交后判分并揭晓原文</span></div>`;
    const transcript = st.submitted ? `<div class="lis-transcript">
        <div class="lis-trans-head">
          <span>原文 · 点句子重听</span>
          <button class="btn ghost lis-zh-btn" data-lis-zh="${s.section_no}">${st.showZh ? '隐藏中文' : '显示中文'}</button>
        </div>
        ${s.lines.map(ln => `<div class="rec-line lis-t-line${st.showZh ? ' showzh' : ''}" data-sec="${s.section_no}" data-start="${ln.start_ms}" data-end="${ln.end_ms}">
          <div class="n">${ln.line_no}</div>
          <div class="jp"><span class="lis-spk">${esc(ln.speaker)}</span>${recJP(ln)}<div class="zh">${esc(ln.translation)}</div></div>
        </div>`).join('')}
      </div>` : '';
    return `<div class="card lis-sec" id="lis-sec-${s.section_no}">
      <div class="lis-sec-head">
        <span class="lis-sec-badge">${['一', '二', '三', '四'][s.section_no - 1] || s.section_no}</span>
        <div class="lis-sec-title">${esc(s.instruction)}</div>
        ${scoreText}
      </div>
      <div class="lis-player">
        <button class="lis-play" data-lis-play="${s.section_no}" data-lis-toggle="${s.section_no}" aria-label="播放本大题">▶</button>
        <div class="lis-bar" data-lis-seek="${s.section_no}" title="←/→ 后退/前进 5 秒"><div class="lis-fill"></div></div>
        <span class="lis-time">${recFmt(s.audio_start_ms)} / ${recFmt(s.audio_end_ms)}</span>
      </div>
      ${example}
      ${questions}
      ${submit}
      ${transcript}
    </div>`;
  }).join('');
  syncLisPlayBtns();
}
function lisSyncSubmitControls(no, submitting) {
  const section = document.getElementById('lis-sec-' + no);
  if (!section) return;
  section.querySelectorAll('[data-lis-text], [data-lis-ans], [data-lis-submit]').forEach(el => {
    el.disabled = submitting;
  });
  const button = section.querySelector('[data-lis-submit]');
  if (button) button.textContent = submitting ? '提交中…' : '提交答案';
}
async function lisSubmit(no) {
  const s = lisSec(no);
  const st = s && LIS_MODE[s.section_no];
  if (!st || st.submitted || st.submitting) return;
  const missing = s.questions.filter(q => !st.answers[String(q.question_no)]);
  if (missing.length) { toast(`还有 ${missing.length} 题未作答`); return; }
  st.submitting = true;
  const answers = { ...st.answers };
  lisSyncSubmitControls(s.section_no, true);
  let r;
  try {
    r = await api(`/listening/lessons/${LIS.lesson.id}/sections/${s.section_no}/submit`, {
      method: 'POST',
      body: JSON.stringify({ answers }),
    });
  } catch (e) {
    st.submitting = false;
    if (LIS_MODE[s.section_no] === st) lisSyncSubmitControls(s.section_no, false);
    toast(e.message);
    return;
  }
  const byNo = {};
  (r.results || []).forEach(x => { byNo[x.question_no] = x; });
  s.questions.forEach(q => { if (byNo[q.question_no]) q.answer = byNo[q.question_no].answer; });
  st.results = byNo;
  st.submitted = true;
  st.submitting = false;
  s.progress = { answers, score: r.score, total: r.total };
  if (LIS_MODE[s.section_no] !== st) return;
  const it = LIS_LIST.find(x => x.id === LIS.lesson.id);
  if (it) {
    it.done_count = LIS.sections.filter(x => LIS_MODE[x.section_no].submitted).length;
    it.score = LIS.sections.reduce((n, x) => n + (LIS_MODE[x.section_no].submitted && x.progress ? x.progress.score : 0), 0);
    it.total = LIS.sections.reduce((n, x) => n + (LIS_MODE[x.section_no].submitted && x.progress ? x.progress.total : 0), 0);
  }
  lisRender();
  const el = document.getElementById('lis-sec-' + s.section_no);
  if (el) el.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
}
$('lis-sections') && $('lis-sections').addEventListener('input', e => {
  const t = e.target.closest('[data-lis-text]');
  if (!t || t.disabled) return;
  const st = LIS_MODE[+t.dataset.sec];
  if (!st || st.submitted || st.submitting) return;
  const k = String(t.dataset.q);
  if (t.value.trim()) st.answers[k] = t.value.trim(); else delete st.answers[k];
  const s = lisSec(t.dataset.sec);
  const label = s && document.querySelector(`#lis-sec-${s.section_no} .lis-score`);
  if (s && label) label.textContent = `已答 ${s.questions.filter(q => st.answers[String(q.question_no)]).length}/${s.questions.length}`;
});
$('lis-sections') && $('lis-sections').addEventListener('click', e => {
  const t = e.target;
  const ans = t.closest('[data-lis-ans]');
  if (ans) {
    const st = LIS_MODE[+ans.dataset.sec];
    if (st && !st.submitted && !st.submitting) {
      st.answers[String(ans.dataset.q)] = ans.dataset.key;
      lisRender();
    }
    return;
  }
  const play = t.closest('[data-lis-toggle]');
  if (play) { lisToggleSection(+play.dataset.lisToggle); return; }
  const seek = t.closest('[data-lis-seek]');
  if (seek) { lisSeek(+seek.dataset.lisSeek, e); return; }
  const sub = t.closest('[data-lis-submit]');
  if (sub) { lisSubmit(+sub.dataset.lisSubmit); return; }
  const zh = t.closest('[data-lis-zh]');
  if (zh) {
    const st = LIS_MODE[+zh.dataset.lisZh];
    if (st) { st.showZh = !st.showZh; lisRender(); }
    return;
  }
  const line = t.closest('.lis-t-line');
  if (line) lisPlayLine(+line.dataset.sec, +line.dataset.start, +line.dataset.end);
});

// ===== 听力+背诵 今日训练 =====
const TRAIN = {
  items: [], i: 0, line: null, qIndex: 0, qRes: [], answered: false,
  startedAt: 0, hint: 0, attempt: 0, audio: null, raf: 0, audioCache: new Map(),
  rec: null, stream: null, chunks: [], timer: 0, tick: 0, t0: 0,
  stats: { listenOk: 0, reciteOk: 0, pending: 0 },
  saveQueue: Promise.resolve(), savePending: 0, saveFailed: 0,
};

function trainLessonHint() {
  try {
    if (typeof REC !== 'undefined' && REC && REC.lesson && REC.lesson.lesson_no) return REC.lesson.lesson_no;
  } catch (e) {}
  let dir = '';
  try { dir = (typeof NB_CURDIR !== 'undefined' && NB_CURDIR) || ''; } catch (e) {}
  dir = dir || localStorage.getItem('ts_nb_dir') || '';
  let m = String(dir).match(/-L(\d+)(?:-|$)/);
  if (m) return parseInt(m[1], 10);
  dir = localStorage.getItem('ts_game_dir') || '';
  m = String(dir).match(/-L(\d+)(?:-|$)/);
  return m ? parseInt(m[1], 10) : 0;
}
function trainAPI(path) {
  const n = trainLessonHint();
  return path + (n > 0 ? (path.indexOf('?') >= 0 ? '&' : '?') + 'lesson_no=' + n : '');
}

function trainStopAudio() {
  requests.cancel('train-audio');
  if (TRAIN.raf) { cancelAnimationFrame(TRAIN.raf); TRAIN.raf = 0; }
  if (TRAIN.audio) { const a = TRAIN.audio; TRAIN.audio = null; try { a.pause(); } catch (e) {} }
}
function trainLeave() {
  trainStopAudio();
  for (const url of TRAIN.audioCache.values()) audioCoordinator.release(url);
  TRAIN.audioCache.clear();
  trainRecRelease();
}

async function trainRefreshHome() {
  if (!TOKEN) return;
  let s = null;
  try { s = await api(trainAPI('/training/summary')); } catch (e) { return; }
  const due = Math.min(4, s.due_count || 0), nw = s.new_count || 0;
  const desc = $('train-home-desc');
  if (desc) {
    desc.textContent = due + nw
      ? `今日训练：复习 ${due} 句 · 新 ${nw} 句（约 15 分钟）`
      : '今天的训练已完成，明天再来';
  }
  const tab = $('train-list');
  if (tab && !tab.hidden) trainRenderTab(s);
}

function trainRenderTab(s) {
  const box = $('train-list');
  if (!box) return;
  if (!s) {
    api(trainAPI('/training/summary')).then(x => trainRenderTab(x)).catch(e => {
      box.innerHTML = '<p class="hint">加载失败：' + esc(e.message) + '</p>';
    });
    return;
  }
  const due = Math.min(4, s.due_count || 0), nw = s.new_count || 0;
  const total = due + nw;
  box.innerHTML = `<div class="card train-card">
    <div class="train-kicker">今日训练</div>
    <div class="train-stats">
      <div><b>${due}</b>到期复习</div>
      <div><b>${nw}</b>新句</div>
    </div>
    <p class="hint">${s.lesson_title ? esc(s.lesson_title) : '课文'} · 盲听 → 关键词 → 核对 → 跟读 → 遮文背</p>
    ${total
      ? '<button class="btn accent" id="train-start-btn" type="button" style="margin-top:12px">开始今日训练</button>'
      : '<p class="hint">今天没有待练内容，明天再来。</p>'}
    <p class="hint">自评不计入「背出」；识别有误可以标待复核，次日再测。</p>
  </div>`;
  const b = $('train-start-btn');
  if (b) b.onclick = goTraining;
}

async function goTraining() {
  try { stopPlay(); } catch (e) {}
  try { clipStopAll(); } catch (e) {}
  try { nbPlayStop(); } catch (e) {}
  trainStopAudio();
  go('train');
  const request = requests.begin('train');
  $('train-step').textContent = '—';
  $('train-sub').textContent = '正在准备今日训练…';
  $('train-bar-fill').style.width = '0%';
  $('train-body').innerHTML = '<div class="card"><p class="hint">正在准备今日训练…</p></div>';
  try {
    const d = await api(trainAPI('/training/today'), request);
    TRAIN.items = d.items || [];
    TRAIN.i = 0;
    TRAIN.startedAt = Date.now();
    TRAIN.stats = { listenOk: 0, reciteOk: 0, pending: 0 };
    TRAIN.saveFailed = 0;
    TRAIN.savePending = 0;
    if (!TRAIN.items.length) {
      $('train-title').textContent = '今日训练';
      $('train-sub').textContent = '';
      $('train-step').textContent = '完成';
      $('train-body').innerHTML = '<div class="card train-empty"><p class="hint">今天的训练已经完成，明天再来。</p><button class="btn ghost" id="train-empty-back" type="button">回首页</button></div>';
      $('train-empty-back').onclick = () => go('home');
      return;
    }
    trainStartItem();
  } catch (e) {
    if (!request.current()) return;
    $('train-sub').textContent = '';
    $('train-body').innerHTML = `<div class="card"><p class="err" style="display:block">加载失败：${esc(e.message)}</p></div>`;
  }
}

function trainStartItem() {
  const it = TRAIN.items[TRAIN.i];
  if (!it) { trainDone(false); return; }
  if (TRAIN.i > 0 && Date.now() - TRAIN.startedAt > 15 * 60 * 1000) { trainDone(true); return; }
  TRAIN.line = it;
  TRAIN.qIndex = 0;
  TRAIN.qRes = [];
  TRAIN.answered = false;
  TRAIN.hint = 0;
  TRAIN.attempt = 0;
  $('train-title').textContent = '今日训练';
  $('train-step').textContent = `第 ${TRAIN.i + 1}/${TRAIN.items.length} 句`;
  $('train-sub').textContent = `${it.lesson_title || ''} · 第 ${it.line_no} 句 · ${it.kind === 'due' ? '复习' : '新句'}`;
  $('train-bar-fill').style.width = Math.round(TRAIN.i / TRAIN.items.length * 100) + '%';
  trainRenderListen();
}

function trainRenderListen() {
  const it = TRAIN.line;
  const qs = it.questions || [];
  if (!qs.length) { trainListenDone(); return; }
  const q = qs[TRAIN.qIndex];
  TRAIN.answered = false;
  $('train-body').innerHTML = `<div class="card train-card">
    <div class="train-kicker">盲听 · 第 ${TRAIN.qIndex + 1}/${qs.length} 题 · 先别看原文</div>
    <div class="train-q">${esc(q.prompt)}</div>
    <div class="train-opts" id="train-opts">${q.options.map((o, i) => `<button class="train-opt" type="button" data-i="${i}">${esc(o)}</button>`).join('')}</div>
    <div class="train-actions"><button class="btn ghost" id="train-replay" type="button">重听这句</button></div>
    <div class="train-feedback" id="train-fb"></div>
  </div>`;
  $('train-replay').onclick = () => trainPlayLineOnce(it);
  document.querySelectorAll('#train-opts .train-opt').forEach(b => {
    b.onclick = () => trainAnswer(parseInt(b.dataset.i, 10));
  });
  trainPlayLineOnce(it);
}

function trainAnswer(idx) {
  if (TRAIN.answered) return;
  const it = TRAIN.line, qs = it.questions, q = qs[TRAIN.qIndex];
  if (!q) return;
  TRAIN.answered = true;
  const ok = idx === q.answer;
  TRAIN.qRes.push({ kind: q.kind, ok, critical: !!q.critical });
  document.querySelectorAll('#train-opts .train-opt').forEach((b, i) => {
    b.disabled = true;
    if (i === q.answer) b.classList.add('correct');
    if (i === idx && !ok) b.classList.add('wrong');
  });
  const fb = $('train-fb');
  if (fb) {
    fb.textContent = ok ? '对' : '答案是：' + q.options[q.answer];
    fb.className = 'train-feedback ' + (ok ? 'ok' : 'bad');
  }
  const advance = requests.begin('train-advance');
  setTimeout(() => {
    if (!advance.current()) return;
    TRAIN.qIndex++;
    if (TRAIN.qIndex >= qs.length) trainListenDone();
    else trainRenderListen();
  }, ok ? 650 : 1200);
}

function trainListenDone() {
  const qs = TRAIN.line.questions || [];
  if (!qs.length) { trainReveal(false, 0, false); return; }
  const meaning = TRAIN.qRes.find(x => x.kind === 'meaning');
  const kws = TRAIN.qRes.filter(x => x.kind === 'keyword');
  const kwWrong = kws.filter(x => !x.ok).length;
  const critWrong = kws.some(x => x.critical && !x.ok);
  const passed = (!meaning || meaning.ok) && kwWrong <= 1 && !critWrong;
  if (passed) TRAIN.stats.listenOk++;
  trainPost('listen', passed);
  trainReveal(passed, kwWrong, critWrong);
}

function trainReveal(passed, kwWrong, critWrong) {
  const it = TRAIN.line;
  const jp = rubyHTML(it.ruby) || esc(it.text);
  $('train-body').innerHTML = `<div class="card train-card">
    <div class="train-kicker">核对原文</div>
    <div class="train-jp">${jp}</div>
    <div class="train-zh">${esc(it.translation || '')}</div>
    <div class="train-feedback ${passed ? 'ok' : 'bad'}">${passed ? '这一段听懂了' :
      critWrong ? '关键信息（数字/否定/句尾）没抓住' :
      kwWrong > 1 ? '关键词漏了 ' + kwWrong + ' 个' : '大意没对上'}</div>
    <div class="train-actions">
      <button class="btn ghost" id="train-read" type="button">跟读 2 遍</button>
      <button class="btn accent" id="train-rec" type="button">遮文背</button>
      <button class="btn ghost" id="train-skip" type="button">先跳过（不计）</button>
    </div>
    <div class="train-recstate" id="train-read-state"></div>
  </div>`;
  $('train-read').onclick = async () => {
    const b = $('train-read'); b.disabled = true;
    const st = $('train-read-state'); if (st) st.textContent = '跟读中…';
    const repeat = requests.begin('train-repeat');
    await trainPlayLineOnce(it);
    await new Promise(r => setTimeout(r, 320));
    if (!repeat.current() || !b.isConnected) return;
    await trainPlayLineOnce(it);
    if (st) st.textContent = '跟读完成，可以开始背了';
    b.disabled = false;
  };
  $('train-rec').onclick = trainReciteStart;
  $('train-skip').onclick = () => {
    TRAIN.stats.pending++;
    trainPost('recite', false, { self: true });
    trainReciteDone(true);
  };
}

function trainReciteStart() {
  const it = TRAIN.line;
  TRAIN.hint = 0;
  TRAIN.attempt = 0;
  $('train-body').innerHTML = `<div class="card train-card">
    <div class="train-kicker">遮文背 · 只看中文，把整句说出来</div>
    <div class="train-zh" style="font-size:15px">${esc(it.translation || '')}</div>
    <div class="train-recstate">${it.speakers && it.speakers.length ? '说话人：' + esc(it.speakers.join('、')) : '把整句完整说出来'}</div>
    <button class="train-mic" id="train-mic" type="button" aria-label="开始背诵录音">${SVG_MIC}</button>
    <div class="train-recstate" id="train-recstate">点麦克风开始背（最多 15 秒）</div>
    <div class="train-hint" id="train-hint" hidden></div>
    <div class="train-feedback" id="train-fb"></div>
    <div class="train-actions">
      <button class="btn ghost" id="train-hint-btn" type="button">提示</button>
      <button class="btn ghost" id="train-replay2" type="button">重听原声</button>
      <button class="btn ghost" id="train-noself" type="button">不计，先过</button>
    </div>
  </div>`;
  $('train-mic').onclick = () => {
    if (TRAIN.rec && TRAIN.rec.state === 'recording') trainRecStop();
    else trainRecStart();
  };
  $('train-hint-btn').onclick = trainHint;
  $('train-replay2').onclick = () => trainPlayLineOnce(it);
  $('train-noself').onclick = () => {
    TRAIN.stats.pending++;
    trainPost('recite', false, { self: true });
    trainReciteDone(true);
  };
}

function trainHasKanji(s) {
  for (const ch of String(s || '')) {
    if (/[\u4e00-\u9fff々]/.test(ch)) return true;
  }
  return false;
}

function trainHint() {
  const it = TRAIN.line;
  const el = $('train-hint');
  if (!el) return;
  TRAIN.hint++;
  el.hidden = false;
  const toks = Array.isArray(it.ruby) ? it.ruby : [];
  const stop = new Set(['は', 'が', 'を', 'に', 'で', 'と', 'も', 'の', 'へ', 'や', 'か', 'ね', 'よ', 'な', 'だ', 'です', 'ます', 'ました', 'ません', 'て', 'た', 'って']);
  if (TRAIN.hint === 1) {
    el.textContent = '首字提示：' + toks.map(t => {
      const s = (t && t[0]) || '';
      return /[、。！？!?「」『』（）()…\s]/.test(s) ? s : s.slice(0, 1) + '…';
    }).join('');
  } else if (TRAIN.hint === 2) {
    el.textContent = '关键词骨架：' + toks.map(t => {
      const s = (t && t[0]) || '';
      if (!s) return '';
      if (stop.has(s) || /[、。！？!?「」『』（）()…\s]/.test(s)) return s;
      return trainHasKanji(s) || s.length >= 2 ? s : '○';
    }).join('');
  } else {
    el.innerHTML = (rubyHTML(it.ruby) || esc(it.text)) + '<div class="train-recstate">已显示全文；这次通过只算提示通过，不计掌握。</div>';
  }
}

async function trainPlayLineOnce(line) {
  if (CUR_SCREEN !== 'train' || TRAIN.line !== line) return;
  trainStopAudio();
  const request = requests.begin('train-audio');
  return new Promise(async resolve => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    request.signal.addEventListener('abort', finish, { once: true });
    try {
      let url = TRAIN.audioCache.get(line.lesson_id);
      if (!url) {
        const r = await fetchAuth('/api/v1/recitation/lessons/' + line.lesson_id + '/audio', request);
        if (!r.ok) throw new Error(await audioErrMsg(r));
        const blob = await r.blob();
        if (!request.current()) return;
        url = URL.createObjectURL(blob);
        TRAIN.audioCache.set(line.lesson_id, url);
      }
      if (!request.current()) return;
      const a = audioCoordinator.create(url);
      TRAIN.audio = a;
      const end = Math.max(line.start_ms / 1000 + 0.3, line.end_ms / 1000);
      a.addEventListener('loadedmetadata', async () => {
        if (TRAIN.audio !== a) { finish(); return; }
        try { a.currentTime = line.start_ms / 1000; } catch (e) {}
        try { await playUnlock(a); } catch (e) { finish(); return; }
        const tick = () => {
          if (TRAIN.audio !== a) { finish(); return; }
          if (!a.paused && a.currentTime >= end - 0.02) { a.pause(); finish(); return; }
          if (a.ended) { finish(); return; }
          TRAIN.raf = requestAnimationFrame(tick);
        };
        TRAIN.raf = requestAnimationFrame(tick);
      }, { once: true });
      a.onended = finish;
      a.onerror = finish;
      a.load();
    } catch (e) {
      try {
        if (!request.current()) return;
        await audioCoordinator.play(request.signal, signal => sayBlobURL(line.text, undefined, line.ruby, signal), {
          start: playUnlock, ready: a => { TRAIN.audio = a; },
        });
        finish();
      } catch (e2) {
        toast('播放失败：' + e2.message);
        finish();
      }
    }
  });
}

function trainRecRelease() {
  requests.cancel('train-mic');
  clearTimeout(TRAIN.timer); TRAIN.timer = 0;
  clearInterval(TRAIN.tick); TRAIN.tick = 0;
  const rec = TRAIN.rec;
  TRAIN.rec = null;
  if (rec && rec.state !== 'inactive') {
    rec.onstop = null;
    try { rec.stop(); } catch (e) {}
  }
  if (TRAIN.stream) {
    TRAIN.stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
    TRAIN.stream = null;
  }
  const mic = $('train-mic');
  if (mic) { mic.classList.remove('on'); mic.disabled = false; }
}

async function trainRecStart() {
  const micRequest = requests.begin('train-mic');
  const st = $('train-recstate');
  const mic = $('train-mic');
  trainStopAudio();
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    if (st) st.textContent = '当前浏览器不支持录音，可以点「不计，先过」继续。';
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    if (!micRequest.current()) { stream.getTracks().forEach(t => t.stop()); return; }
    TRAIN.stream = stream;
    const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    const mime = types.find(m => window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
    const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    TRAIN.rec = rec;
    TRAIN.chunks = [];
    rec.ondataavailable = e => { if (e.data && e.data.size) TRAIN.chunks.push(e.data); };
    rec.onstop = () => { if (micRequest.current()) trainRecFinish(); };
    rec.start(250);
    TRAIN.t0 = Date.now();
    if (mic) mic.classList.add('on');
    if (st) st.textContent = '正在听… 0.0s / 15s';
    TRAIN.tick = setInterval(() => {
      if (st) st.textContent = `正在听… ${Math.min(15, (Date.now() - TRAIN.t0) / 1000).toFixed(1)}s / 15s`;
    }, 200);
    TRAIN.timer = setTimeout(trainRecStop, 15000);
  } catch (e) {
    if (!micRequest.current()) return;
    if (st) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      st.textContent = denied ? '麦克风权限被拒绝：允许后重试，或点「不计，先过」。' : '录音启动失败：' + ((e && e.message) || '请稍后再试');
    }
    trainRecRelease();
  }
}

function trainRecStop() {
  clearTimeout(TRAIN.timer); TRAIN.timer = 0;
  clearInterval(TRAIN.tick); TRAIN.tick = 0;
  const rec = TRAIN.rec;
  if (!rec || rec.state === 'inactive') return;
  const st = $('train-recstate');
  if (st) st.textContent = '识别中…';
  const mic = $('train-mic');
  if (mic) mic.disabled = true;
  try { rec.stop(); } catch (e) { trainRecFinish(); }
}

async function trainRecFinish() {
  const request = requests.begin('train-mic');
  const rec = TRAIN.rec;
  TRAIN.rec = null;
  if (TRAIN.stream) {
    TRAIN.stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
    TRAIN.stream = null;
  }
  const chunks = TRAIN.chunks;
  TRAIN.chunks = [];
  const mic = $('train-mic');
  if (mic) { mic.classList.remove('on'); mic.disabled = false; }
  const st = $('train-recstate');
  if (!chunks.length) { if (st) st.textContent = '没录到声音，再试一次。'; return; }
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
    trainReciteJudge(text);
  } catch (e) {
    if (st) st.textContent = '识别失败：' + ((e && e.message) || '请稍后再试');
  }
}

function trainReciteJudge(text) {
  const line = TRAIN.line;
  const q = { text: line.text, ruby: line.ruby };
  let score;
  if (typeof gameReciteScore === 'function') {
    score = gameReciteScore(q, text);
  } else {
    const norm = s => String(s || '').replace(/[\s、。，．！？!?「」『』（）()…・,\.]/g, '').toLowerCase();
    const a = norm(line.text), b = norm(text);
    let hit = 0;
    for (const ch of a) if (b.includes(ch)) hit++;
    score = { sim: a ? hit / a.length : 0, coverage: 1, keys: [], missing: [], hit: 0 };
  }
  const base = score.keys && score.keys.length
    ? (score.coverage >= 0.8 && score.sim >= 0.35)
    : (score.sim >= 0.7);
  const missing = (score.missing || []).join('');
  const crit = /[0-9０-９]|何|ない|ません|ました|ます|か$/.test(missing);
  const correct = base && !crit;
  if (correct) {
    TRAIN.stats.reciteOk++;
    const hinted = TRAIN.hint > 0;
    trainPost('recite', true, { hinted });
    trainReciteDone(false, score, text, hinted);
    return;
  }
  TRAIN.attempt++;
  if (TRAIN.attempt >= 2) {
    TRAIN.stats.pending++;
    trainPost('recite', false);
    trainReciteDone(true, score, text);
    return;
  }
  const fb = $('train-fb');
  if (fb) {
    fb.className = 'train-feedback bad';
    fb.textContent = '漏了：' + ((score.missing || []).slice(0, 4).join('、') || '一些词') + ' · 再听一遍，遮文重试';
  }
  const st = $('train-recstate');
  if (st) st.textContent = '识别：' + text;
  const replay = requests.begin('train-replay');
  setTimeout(() => { if (replay.current()) trainPlayLineOnce(line); }, 260);
}

function trainReciteDone(pending, score, text, hinted) {
  const line = TRAIN.line;
  const jp = rubyHTML(line.ruby) || esc(line.text);
  const stat = score && score.keys
    ? `关键词 ${score.hit}/${score.keys.length} · 相似 ${Math.round((score.sim || 0) * 100)}%`
    : '';
  $('train-body').innerHTML = `<div class="card train-card">
    <div class="train-kicker">${pending ? '待复习' : '背出'}</div>
    <div class="train-jp">${jp}</div>
    <div class="train-zh">${esc(line.translation || '')}</div>
    ${stat ? `<div class="train-feedback">${stat}</div>` : ''}
    ${text ? `<div class="train-recstate">识别：${esc(text)}</div>` : ''}
    <div class="train-feedback ${pending ? 'bad' : 'ok'}">${pending ? '明天会再复习这一句' : '这句过了' + (hinted ? '（用了提示，不计掌握）' : '')}</div>
    <div class="train-actions"><button class="btn accent" id="train-next" type="button">下一句</button></div>
  </div>`;
  $('train-next').onclick = () => {
    TRAIN.i++;
    trainStartItem();
  };
}

function trainSyncRender() {
  const el = $('train-sync-status');
  if (!el) return;
  if (TRAIN.savePending) {
    el.className = 'train-sync';
    el.textContent = '正在同步学习记录…';
  } else if (TRAIN.saveFailed) {
    el.className = 'train-sync bad';
    el.textContent = `有 ${TRAIN.saveFailed} 条记录未同步，请检查网络后重试`;
  } else {
    el.className = 'train-sync ok';
    el.textContent = '学习记录已同步';
  }
}

function trainPost(kind, passed, extra) {
  const line = TRAIN.line;
  const body = JSON.stringify(Object.assign({
    lesson_id: line.lesson_id, line_no: line.line_no, kind, passed,
  }, extra || {}));
  TRAIN.savePending++;
  const req = TRAIN.saveQueue.then(() => api('/training/result', { method: 'POST', body }));
  TRAIN.saveQueue = req.then(
    () => { TRAIN.savePending--; trainSyncRender(); },
    () => {
      TRAIN.savePending--;
      TRAIN.saveFailed++;
      trainSyncRender();
      toast('训练结果保存失败');
    }
  );
}

function trainDone(byTime) {
  trainStopAudio();
  trainRecRelease();
  $('train-step').textContent = '完成';
  $('train-bar-fill').style.width = '100%';
  $('train-sub').textContent = byTime ? '15 分钟到，剩余顺延到明天' : '今天的训练完成';
  const s = TRAIN.stats;
  $('train-body').innerHTML = `<div class="card train-card train-empty">
    <div class="train-stats">
      <div><b>${s.listenOk}</b>听懂</div>
      <div><b>${s.reciteOk}</b>背出</div>
      <div><b>${s.pending}</b>待复习</div>
    </div>
    <p class="hint">${byTime ? '时间到，未完成的部分明天继续。' : '本地结果已保留；同步状态见下。'}</p>
    <div class="train-sync" id="train-sync-status"></div>
    <div class="train-actions">
      <button class="btn ghost" id="train-back-home" type="button">回首页</button>
      <button class="btn ghost" id="train-back-rec" type="button">回课文本</button>
    </div>
  </div>`;
  $('train-back-home').onclick = () => go('home');
  $('train-back-rec').onclick = () => goRecite();
  trainSyncRender();
  trainRefreshHome();
}

// ---- 听读 / 连听 ----
function renderRecLines() {
  if (!REC) return;
  $('rec-lines').innerHTML = REC.lines.map((l, i) => {
    const marks = (l.recited ? '<span class="done">背✓</span>' : '') +
      ((l.dict_ok || l.dict_reading) ? '<span class="done dict">听✓</span>' : '');
    const tr = (l.listen_level || l.recite_level || l.pending)
      ? `<span class="tr-dot">${l.listen_level ? '听' + l.listen_level : ''}${l.recite_level ? (l.listen_level ? ' · ' : '') + '背' + l.recite_level : ''}${l.pending ? ((l.listen_level || l.recite_level) ? ' · ' : '') + '待复核' : ''}</span>`
      : '';
    return `<div class="rec-line" data-idx="${i}">
      <div class="n">${i + 1}</div>
      <div class="jp">${recJP(l)}${marks}${tr}<div class="zh">${esc(l.translation)}</div></div>
      <button class="rec-line-play" data-idx="${i}" type="button" title="播放本句" aria-label="播放本句">▶</button>
      <button class="ai-ask rec-ai" data-idx="${i}" type="button" title="就这句问 AI" aria-label="就这句问 AI">问AI</button>
    </div>`;
  }).join('');
}
function setRecMode(mode) {
  if (!REC) return;
  // 听写允许用生词库的汉字写法匹配假名。离线时继续使用已有读音。
  if (mode === 'dict' && LIB_STALE) loadLibWords(requests.begin('dict-words')).catch(() => {});
  requests.cancel('rec-play');
  REC_MODE = mode;
  screens.save('recite-play');
  REC_LOOP_N = 0;
  REC_REVEAL = false;
  REC_DICT_TRIES = 0;
  REC_DICT_LOCK = false;
  REC_DICT_CHECKING = false;
  REC_ROLE_REVEAL = false;
  clearTimeout(REC_DICT_TIMER);
  clearTimeout(REC_ROLE_TIMER);
  document.querySelectorAll('#rec-modes button').forEach(b => b.classList.toggle('on', b.dataset.mode === mode));
  $('rec-mode-desc').textContent = REC_DESC[mode] || '';
  const listMode = mode === 'read' || mode === 'listen';
  $('rec-lines').hidden = !listMode;
  $('rec-focus').hidden = listMode;
  $('rec-player').hidden = !listMode;
  const pipBtn = $('rec-pip');
  if (pipBtn) pipBtn.hidden = !PIP_OK || mode !== 'listen';
  if (mode !== 'listen' && PIP_SRC === 'rec') pipClose(false);
  document.body.classList.toggle('rec-playing', listMode);
  if (REC_AUDIO) { try { REC_AUDIO.pause(); } catch {} }
  REC_STOP_AT = null;
  if (listMode) {
    renderRecLines();
    $('rec-lines').querySelectorAll('.rec-line').forEach(el => el.classList.toggle('showzh', mode === 'read'));
    recHighlight(REC_IDX, false);
    syncRecPlayBtn();
  } else if (mode === 'role') {
    if (REC_ROLE_FINISHED) {
      renderRecRoleDone();
    } else if (REC_ROLE_PICKING) {
      renderRoleSelect();
    } else if (recRoleValid()) {
      if (REC_ROLE_ACTIVE) { renderRoleLine(); recRoleAutoPlay(); }
      else recRoleBegin();
    } else {
      renderRoleSelect();
    }
  } else if (mode === 'recite') {
    renderRecite();
    recPlayAt(REC_IDX, false, true);
  } else if (mode === 'cloze') {
    recClozeBegin();
  } else if (mode === 'zh2jp') {
    recZhBegin();
  } else if (mode === 'run') {
    recRunBegin();
  } else {
    renderDict();
    recPlayAt(REC_IDX, false, true);
  }
}

// ---- 背诵 ----
function recHidden(l) {
  const chars = Array.from(l.text || '');
  if (!chars.length) return '';
  const hint = chars.find(c => !/[\s、。，．！？!?「」『』（）()…]/.test(c)) || chars[0];
  const rest = Math.max(0, chars.length - 1);
  const marks = '○'.repeat(Math.min(rest, 18)) + (rest > 18 ? '…' : '');
  return esc(hint) + (marks ? `<span class="blank-hint">${marks}</span>` : '');
}
function renderRecite() {
  const l = recLine();
  if (!l) return;
  REC_REVEAL = false;
  $('rec-focus').innerHTML = `
    <div class="rec-focus">
      <div class="rec-focus-top"><span>第 ${REC_IDX + 1} / ${REC.lines.length} 句 · 背诵</span><span>${l.recited ? '已背 ✓' : ''}</span></div>
      <div class="rec-focus-jp" id="rec-focus-jp">${recHidden(l)}</div>
      <div class="rec-focus-zh hide" id="rec-focus-zh">${esc(l.translation)}</div>
      <div class="rec-focus-actions">
        <button class="btn ghost" id="rec-f-play">▶ 播放本句</button>
        <button class="btn ghost" id="rec-f-show">看答案</button>
        <button class="btn accent wide" id="rec-f-done">会背了</button>
      </div>
    </div>`;
  $('rec-f-play').onclick = () => recPlayAt(REC_IDX, false);
  $('rec-f-show').onclick = recToggleAnswer;
  $('rec-f-done').onclick = recReciteDone;
}
function recToggleAnswer() {
  const l = recLine();
  if (!l) return;
  REC_REVEAL = !REC_REVEAL;
  $('rec-focus-jp').innerHTML = REC_REVEAL ? recJP(l) : recHidden(l);
  $('rec-focus-zh').classList.toggle('hide', !REC_REVEAL);
  $('rec-f-show').textContent = REC_REVEAL ? '隐藏答案' : '看答案';
}
function recReciteDone() {
  const l = recLine();
  if (!l) return;
  if (!l.recited) {
    l.recited = true;
    recPost(l.line_no, 'recite', '');
  }
  recFocusAdvance();
}

// ---- 听写 ----
function renderDict() {
  const l = recLine();
  if (!l) return;
  REC_DICT_TRIES = 0;
  REC_DICT_LOCK = false;
  REC_DICT_CHECKING = false;
  $('rec-focus').innerHTML = `
    <div class="rec-focus">
      <div class="rec-focus-top">
        <span>第 ${REC_IDX + 1} / ${REC.lines.length} 句 · 听写</span>
        <span class="rec-dict-zh" id="rec-dict-zh" role="button" tabindex="0" aria-label="点一下显示中文译文"><span class="rec-dict-zh-label">中文</span><span class="rec-dict-zh-text">${esc(l.translation)}</span></span>
        <span class="rec-dict-tools">
          <span id="rec-dict-mark">${recMark(l)}</span>
          <button class="btn ghost rec-top-btn" id="rec-f-play">▶ 播放本句</button>
        </span>
      </div>
      <div class="rec-dict">
        <textarea id="rec-input" rows="1" lang="ja" placeholder="听音频，输入这句日语…" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea>
        <button class="btn accent" id="rec-check">检查</button>
      </div>
      <div class="rec-feedback" id="rec-feedback"></div>
      <div id="rec-diff"></div>
      <div id="rec-answer"></div>
    </div>`;
  $('rec-f-play').onclick = () => recPlayAt(REC_IDX, false);
  $('rec-check').onclick = recCheckDict;
  const zh = $('rec-dict-zh');
  const toggleZh = () => {
    zh.classList.toggle('show');
    zh.closest('.rec-focus-top').classList.toggle('zh-open', zh.classList.contains('show'));
  };
  zh.onclick = toggleZh;
  zh.onkeydown = e => {
    if (skipShortcut(e)) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleZh(); }
  };
  onInputKeys($('rec-input'), recCheckDict);
  $('rec-input').addEventListener('input', recDictAutosize);
  recDictAutosize();
}
function recDictAutosize() {
  const inp = $('rec-input');
  if (!inp) return;
  inp.style.height = 'auto';
  inp.style.height = Math.min(inp.scrollHeight + 2, 168) + 'px';
}
async function recCheckDict() {
  if (!REC || REC_MODE !== 'dict' || REC_DICT_LOCK || REC_DICT_CHECKING) return;
  const inp = $('rec-input');
  if (!inp) return;
  const val = inp.value.trim();
  if (!val) { toast('先输入听到的句子'); inp.focus(); return; }
  const l = recLine();
  if (!l) return;
  let g = recGrade(l, val);
  // 本地不认识的汉字写法，交给服务端折读音再比一次（课文写假名的情况）
  if (!g.pass && /[\u4e00-\u9fff々]/.test(val)) {
    REC_DICT_CHECKING = true;
    const btn = $('rec-check');
    if (btn) { btn.disabled = true; btn.textContent = '检查中…'; }
    try {
      if (recLine() === l && REC_MODE === 'dict' && await recReadingMatch(l, val)) {
        g = { pass: true, kind: 'reading' };
      }
    } finally {
      REC_DICT_CHECKING = false;
      const b = $('rec-check');
      if (b) { b.disabled = false; b.textContent = '检查'; }
    }
    if (!REC || REC_MODE !== 'dict' || recLine() !== l || REC_DICT_LOCK) return;
  }
  if (g.pass) recDictPass(l, g.kind, inp);
  else recDictFail(l, val, inp);
}
function recDictPass(l, kind, inp) {
  REC_DICT_LOCK = true;
  if (!l.dict_ok && !l.dict_reading) {
    if (kind === 'ok') l.dict_ok = true; else l.dict_reading = true;
    recPost(l.line_no, 'dict', kind);
  }
  inp.disabled = true;
  const fb = $('rec-feedback');
  fb.className = 'rec-feedback ok';
  fb.textContent = kind === 'ok' ? '正确！' : '正确（读音一致）';
  $('rec-diff').innerHTML = '';
  $('rec-answer').innerHTML = recAnswerHTML(l, true);
  $('rec-dict-zh')?.remove();
  $('rec-dict-mark').textContent = recMark(l);
  $('rec-f-next').onclick = () => { clearTimeout(REC_DICT_TIMER); recFocusAdvance(); };
  REC_DICT_TIMER = setTimeout(recFocusAdvance, 2400);
}
function recDictFail(l, val, inp) {
  REC_DICT_TRIES++;
  const fb = $('rec-feedback');
  fb.className = 'rec-feedback bad';
  fb.textContent = REC_DICT_TRIES >= 2
    ? '还不完全对。答案已给出，可以照着打一遍。'
    : '还不完全对，再听一遍试试。';
  $('rec-diff').innerHTML = recDiffHTML(val, l);
  if (REC_DICT_TRIES >= 2 && !$('rec-answer').innerHTML) {
    $('rec-answer').innerHTML = recAnswerHTML(l, true);
    $('rec-dict-zh')?.remove();
    $('rec-f-next').onclick = () => recFocusAdvance();
  }
  inp.select();
  recPlayAt(REC_IDX, false, true);
}
function recFocusAdvance() {
  clearTimeout(REC_DICT_TIMER);
  if (!REC) return;
  if (REC_IDX >= REC.lines.length - 1) { renderRecDone(); return; }
  REC_IDX++;
  recSavePos();
  REC_REVEAL = false;
  REC_DICT_TRIES = 0;
  REC_DICT_LOCK = false;
  REC_DICT_CHECKING = false;
  if (REC_MODE === 'recite') {
    renderRecite();
  } else {
    renderDict();
  }
  recPlayAt(REC_IDX, false, true);
}
function renderRecDone() {
  if (!REC) return;
  const total = REC.lines.length;
  const recd = REC.lines.filter(l => l.recited).length;
  const dict = REC.lines.filter(l => l.dict_ok || l.dict_reading).length;
  $('rec-focus').innerHTML = `
    <div class="rec-focus">
      <div class="rec-focus-top"><span>第 ${total} / ${total} 句</span><span>完成</span></div>
      <div class="rec-focus-jp">本课练习完成。</div>
      <div class="rec-focus-zh">已背 ${recd} / ${total} 句 · 听写通过 ${dict} / ${total} 句。</div>
      <div class="rec-focus-actions">
        <button class="btn ghost" id="rec-done-again">从头再练</button>
        <button class="btn accent wide" id="rec-done-list">返回列表</button>
      </div>
    </div>`;
  $('rec-done-again').onclick = () => {
    REC_IDX = 0;
    recSavePos();
    if (REC_MODE === 'recite') renderRecite(); else { REC_DICT_TRIES = 0; renderDict(); }
    recPlayAt(0, false, true);
  };
  $('rec-done-list').onclick = () => goBack();
}

// ---- 对戏 ----
// 角色取自教材会话标注：单人行给你演；对方行自动播下一句；双人合说行整句自动播。
function recRoleKind(l) {
  const sp = Array.isArray(l.speakers) ? l.speakers : [];
  if (!sp.length) return 'narrator';
  if (sp.length > 1) return sp.includes(REC_ROLE) ? 'both' : 'other';
  return sp[0] === REC_ROLE ? 'mine' : 'other';
}
function recRoleValid() {
  return !!(REC && REC_ROLE &&
    REC.lines.some(l => Array.isArray(l.speakers) && l.speakers.includes(REC_ROLE)));
}
function recRoleBegin() {
  if (!REC) return;
  REC_ROLE_ACTIVE = true;
  REC_ROLE_FINISHED = false;
  REC_ROLE_PICKING = false;
  REC_ROLE_DONE = 0;
  REC_ROLE_HINTS = 0;
  REC_ROLE_HINTED = new Set();
  REC_ROLE_REVEAL = false;
  REC_ROLE_TOTAL = REC.lines.filter(l => recRoleKind(l) === 'mine').length;
  REC_IDX = 0;
  recSavePos();
  renderRoleLine();
  recRoleAutoPlay();
}
function recRolePick(who) {
  if (!REC) return;
  REC_ROLE = who;
  localStorage.setItem('ts_rec_role_' + REC.lesson.id, who);
  recRoleBegin();
}
function recRoleStopAudio() {
  clearTimeout(REC_ROLE_TIMER);
  REC_STOP_AT = null;
  if (REC_AUDIO) { try { REC_AUDIO.pause(); } catch {} }
}
function recRoleSelectUI() {
  recRoleStopAudio();
  REC_ROLE_ACTIVE = false;
  REC_ROLE_FINISHED = false;
  REC_ROLE_PICKING = true;
  renderRoleSelect();
}
function renderRoleSelect() {
  if (!REC) return;
  REC_ROLE_REVEAL = false;
  const counts = new Map();
  REC.lines.forEach(l => {
    const sp = Array.isArray(l.speakers) ? l.speakers : [];
    sp.forEach(who => {
      if (!counts.has(who)) counts.set(who, { own: 0, both: 0 });
      const c = counts.get(who);
      if (sp.length === 1) c.own++; else c.both++;
    });
  });
  const roles = [...counts.entries()]
    .filter(([who]) => who !== '皆')
    .sort((a, b) => b[1].own - a[1].own || a[0].localeCompare(b[0]));
  if (!roles.length) {
    $('rec-focus').innerHTML = `
      <div class="rec-focus">
        <div class="rec-focus-top"><span>对戏</span></div>
        <div class="rec-role-title">这一课还没有角色标注</div>
        <div class="rec-role-intro">先用听读或背诵模式练习吧。</div>
      </div>`;
    return;
  }
  const scenes = [...new Set(REC.lines.map(l => l.scene).filter(Boolean))];
  $('rec-focus').innerHTML = `
    <div class="rec-focus">
      <div class="rec-focus-top"><span>对戏 · 选角色</span><span>${REC.lines.length} 句</span></div>
      <div class="rec-role-title">你想演谁？</div>
      <div class="rec-role-intro">对方台词自动播放；轮到你时只给首字提示，说完点「接上了」。双方合说的句子自动播放，不计入你的台词数。</div>
      <div class="rec-role-list">
        ${roles.map(([who, c]) => `<button class="rec-role-pick" data-who="${esc(who)}">
          <span class="rec-role-name">${esc(who)}</span>
          <span class="rec-role-count">${c.own} 句台词${c.both ? ` · ${c.both} 句合说` : ''}</span>
        </button>`).join('')}
      </div>
      ${scenes.length ? `<div class="rec-role-scenes">场景：${scenes.map(esc).join(' · ')}</div>` : ''}
    </div>`;
  $('rec-focus').querySelectorAll('.rec-role-pick').forEach(b => {
    b.onclick = () => recRolePick(b.dataset.who);
  });
}
function renderRoleLine() {
  const l = recLine();
  if (!l) return;
  const kind = recRoleKind(l);
  const sp = Array.isArray(l.speakers) ? l.speakers : [];
  const showScene = l.scene && (REC_IDX === 0 || REC.lines[REC_IDX - 1].scene !== l.scene);
  let who = '旁白';
  if (kind === 'mine') who = '你 · ' + REC_ROLE;
  else if (kind === 'both') who = '双方 · ' + sp.join(' / ');
  else if (sp.length) who = '对方 · ' + sp.join(' / ');
  const mine = kind === 'mine';
  const full = !mine || REC_ROLE_REVEAL;
  const actions = mine
    ? `<button class="btn ghost" id="rec-role-audio">▶ 听原声</button>
       <button class="btn ghost" id="rec-role-show">${REC_ROLE_REVEAL ? '收起答案' : '看答案'}</button>
       <button class="btn accent wide" id="rec-role-done">接上了 →</button>`
    : `<button class="btn ghost" id="rec-role-audio">▶ 听原声</button>
       <button class="btn accent wide" id="rec-role-next">下一句 →</button>`;
  $('rec-focus').innerHTML = `
    <div class="rec-focus rec-role">
      <div class="rec-focus-top">
        <span>第 ${REC_IDX + 1} / ${REC.lines.length} 句 · 对戏</span>
        <button class="rec-role-switch" id="rec-role-switch">你演 ${esc(REC_ROLE)} · 换角色</button>
      </div>
      ${showScene ? `<div class="rec-role-scene">${esc(l.scene)}</div>` : ''}
      <div class="rec-role-who ${kind}">${esc(who)}${l.recited ? '<span class="rec-role-mark">已背 ✓</span>' : ''}</div>
      <div class="rec-focus-jp" id="rec-role-jp">${full ? recJP(l) : recHidden(l)}</div>
      <div class="rec-focus-zh${full ? '' : ' hide'}" id="rec-role-zh">${esc(l.translation)}</div>
      <div class="rec-focus-actions">${actions}</div>
      <div class="rec-role-progress">本场台词 ${REC_ROLE_DONE} / ${REC_ROLE_TOTAL}${REC_ROLE_HINTS ? ` · 看答案 ${REC_ROLE_HINTS} 次` : ''}</div>
    </div>`;
  $('rec-role-switch').onclick = recRoleSelectUI;
  $('rec-role-audio').onclick = recRoleAudioToggle;
  if (mine) {
    $('rec-role-show').onclick = recRoleToggleAnswer;
    $('rec-role-done').onclick = recRoleDone;
  } else {
    $('rec-role-next').onclick = () => recRoleNext();
  }
  syncRecPlayBtn();
}
function recRoleAutoPlay() {
  if (!REC || REC_MODE !== 'role') return;
  const l = recLine();
  if (!l || recRoleKind(l) === 'mine') { syncRecPlayBtn(); return; }
  recPlayAt(REC_IDX, false, true);
}
function recRoleAfterLine() {
  if (!REC || REC_MODE !== 'role') return;
  const l = recLine();
  if (!l || recRoleKind(l) === 'mine') return;
  clearTimeout(REC_ROLE_TIMER);
  REC_ROLE_TIMER = setTimeout(() => {
    if (!REC || REC_MODE !== 'role' || recRoleKind(recLine()) === 'mine') return;
    recRoleNext();
  }, 700);
}
function recRoleNext() {
  clearTimeout(REC_ROLE_TIMER);
  if (!REC || REC_MODE !== 'role') return;
  if (REC_IDX >= REC.lines.length - 1) { renderRecRoleDone(); return; }
  if (REC_AUDIO && !REC_AUDIO.paused) { try { REC_AUDIO.pause(); } catch {} }
  REC_STOP_AT = null;
  REC_IDX++;
  recSavePos();
  REC_ROLE_REVEAL = false;
  renderRoleLine();
  recRoleAutoPlay();
}
function recRoleAudioToggle() {
  if (!REC || REC_MODE !== 'role') return;
  if (REC_AUDIO && !REC_AUDIO.paused) { REC_AUDIO.pause(); return; }
  recResumeLine();
}
function recRoleToggleAnswer() {
  const l = recLine();
  if (!l || REC_MODE !== 'role' || recRoleKind(l) !== 'mine') return;
  REC_ROLE_REVEAL = !REC_ROLE_REVEAL;
  $('rec-role-jp').innerHTML = REC_ROLE_REVEAL ? recJP(l) : recHidden(l);
  $('rec-role-zh').classList.toggle('hide', !REC_ROLE_REVEAL);
  $('rec-role-show').textContent = REC_ROLE_REVEAL ? '收起答案' : '看答案';
  if (REC_ROLE_REVEAL && !REC_ROLE_HINTED.has(l.line_no)) {
    REC_ROLE_HINTED.add(l.line_no);
    REC_ROLE_HINTS++;
    const pg = $('rec-focus').querySelector('.rec-role-progress');
    if (pg) pg.textContent = `本场台词 ${REC_ROLE_DONE} / ${REC_ROLE_TOTAL} · 看答案 ${REC_ROLE_HINTS} 次`;
  }
}
function recRoleDone() {
  const l = recLine();
  if (!l || REC_MODE !== 'role' || recRoleKind(l) !== 'mine') return;
  REC_ROLE_DONE++;
  if (!l.recited) {
    l.recited = true;
    recPost(l.line_no, 'recite', '');
  }
  recRoleNext();
}
function renderRecRoleDone() {
  if (!REC) return;
  recRoleStopAudio();
  REC_ROLE_FINISHED = true;
  REC_ROLE_ACTIVE = false;
  const total = REC_ROLE_TOTAL;
  const done = REC_ROLE_DONE;
  const hints = REC_ROLE_HINTS;
  const mixed = REC.lines.filter(l => recRoleKind(l) === 'both').length;
  const perfect = total > 0 && done >= total && hints === 0;
  $('rec-focus').innerHTML = `
    <div class="rec-focus rec-role-done">
      <div class="rec-focus-top"><span>对戏 · ${esc(REC_ROLE)}</span><span>完成</span></div>
      <div class="rec-role-curtain">本场杀青</div>
      <div class="rec-role-stats">
        <span>你的台词 <b>${done} / ${total}</b> 句</span>
        <span>看答案 <b>${hints}</b> 次</span>
        <span>双方合说 <b>${mixed}</b> 句</span>
      </div>
      ${perfect ? '<div class="rec-role-perfect">零提示通关，台词全接上了。</div>' : ''}
      <div class="rec-focus-actions">
        <button class="btn ghost" id="rec-role-again">再对一场</button>
        <button class="btn ghost" id="rec-role-change">换角色</button>
        <button class="btn accent wide" id="rec-role-back">返回列表</button>
      </div>
    </div>`;
  $('rec-role-again').onclick = recRoleBegin;
  $('rec-role-change').onclick = recRoleSelectUI;
  $('rec-role-back').onclick = () => goBack();
}

// ---- 消失术 ----
// 每句从全文开始，每点一次「背对了」多遮住 1/3 的词，遮到只剩首字假名后过关。
// 点遮住的词可偷看整词，但本句星星 -1（3 星起）。
function recClozeResetLine() {
  REC_CLOZE_STEP = 0;
  REC_CLOZE_HIDDEN = new Set();
  REC_CLOZE_PEEK = new Set();
  REC_CLOZE_STARS = 3;
  REC_CLOZE_WORDS = REC ? recWords(recLine()) : [];
}
function recClozeBegin() {
  REC_CLOZE_TOTAL = 0;
  REC_CLOZE_PERFECT = 0;
  recClozeResetLine();
  renderCloze();
  recPlayAt(REC_IDX, false, true);
}
function recClozeWordHTML(t, hidden) {
  if (hidden) {
    return `<span class="rec-cloze-word" data-tok="${t.i}" title="点一下偷看">${esc(recFirstKana(t.t))}<span class="rec-cloze-dots">…</span></span>`;
  }
  const cls = REC_CLOZE_PEEK.has(t.i) ? 'rec-cloze-word rec-cloze-peek' : 'rec-cloze-word';
  return `<span class="${cls}">${rubyHTML([t.t], true)}</span>`;
}
function recClozeHTML(l) {
  const toks = recTokens(l);
  if (!toks.length) return esc(l.text);
  const words = new Set(REC_CLOZE_WORDS);
  return toks.map((t, i) => {
    if (!t[0] || recIsPunct(t[0])) return esc(t[0]);
    const hidden = words.has(i) && REC_CLOZE_HIDDEN.has(i) && !REC_CLOZE_PEEK.has(i);
    return recClozeWordHTML({ t, i }, hidden);
  }).join('');
}
function recClozeStarsHTML() {
  return `<span class="rec-cloze-stars">${[0, 1, 2].map(i => `<i class="${i < REC_CLOZE_STARS ? 'on' : ''}">★</i>`).join('')}</span>`;
}
function renderCloze() {
  const l = recLine();
  if (!l) return;
  const stepTxt = REC_CLOZE_STEP === 0 ? '全文' : (REC_CLOZE_STEP >= 3 ? '只剩首字' : `已遮 ${REC_CLOZE_STEP} / 3`);
  $('rec-focus').innerHTML = `
    <div class="rec-focus rec-cloze">
      <div class="rec-focus-top"><span>第 ${REC_IDX + 1} / ${REC.lines.length} 句 · 消失术</span>${recClozeStarsHTML()}</div>
      <div class="rec-focus-jp" id="rec-cloze-jp">${recClozeHTML(l)}</div>
      <div class="rec-focus-zh">${esc(l.translation)}</div>
      <div class="rec-focus-actions">
        <button class="btn ghost" id="rec-cloze-play">▶ 播放本句</button>
        <button class="btn accent wide" id="rec-cloze-done">${REC_CLOZE_STEP >= 3 ? '背对了，下一句 →' : '背对了 →'}</button>
      </div>
      <div class="rec-drill-progress"><span>本句 ${stepTxt}</span><span>本课已得 ★ ${REC_CLOZE_TOTAL}</span></div>
    </div>`;
  $('rec-cloze-play').onclick = () => recPlayAt(REC_IDX, false);
  $('rec-cloze-done').onclick = recClozeStep;
  $('rec-cloze-jp').querySelectorAll('.rec-cloze-word').forEach(el => {
    el.onclick = () => recClozePeek(+el.dataset.tok);
  });
}
function recClozePeek(tokIdx) {
  if (!REC || REC_MODE !== 'cloze') return;
  if (!REC_CLOZE_HIDDEN.has(tokIdx) || REC_CLOZE_PEEK.has(tokIdx)) return;
  REC_CLOZE_PEEK.add(tokIdx);
  if (REC_CLOZE_STARS > 0) REC_CLOZE_STARS--;
  renderCloze();
}
function recClozeStep() {
  if (!REC || REC_MODE !== 'cloze') return;
  const l = recLine();
  if (!l) return;
  if (REC_CLOZE_STEP < 3 && REC_CLOZE_WORDS.length) {
    REC_CLOZE_STEP++;
    const target = Math.ceil(REC_CLOZE_WORDS.length * REC_CLOZE_STEP / 3);
    const rest = REC_CLOZE_WORDS.filter(i => !REC_CLOZE_HIDDEN.has(i));
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    for (const i of rest) {
      if (REC_CLOZE_HIDDEN.size >= target) break;
      REC_CLOZE_HIDDEN.add(i);
    }
    renderCloze();
    return;
  }
  REC_CLOZE_TOTAL += REC_CLOZE_STARS;
  if (REC_CLOZE_STARS === 3) REC_CLOZE_PERFECT++;
  if (!l.recited) {
    l.recited = true;
    recPost(l.line_no, 'recite', '');
  }
  if (REC_IDX >= REC.lines.length - 1) { renderClozeDone(); return; }
  REC_IDX++;
  recSavePos();
  recClozeResetLine();
  renderCloze();
  recPlayAt(REC_IDX, false, true);
}
function renderClozeDone() {
  if (!REC) return;
  const max = REC.lines.length * 3;
  $('rec-focus').innerHTML = `
    <div class="rec-focus rec-role-done">
      <div class="rec-focus-top"><span>消失术</span><span>完成</span></div>
      <div class="rec-role-curtain">课文消失完毕</div>
      <div class="rec-role-stats">
        <span>获得星星 <b>${REC_CLOZE_TOTAL} / ${max}</b></span>
        <span>满星句子 <b>${REC_CLOZE_PERFECT}</b> 句</span>
      </div>
      ${REC_CLOZE_PERFECT === REC.lines.length ? '<div class="rec-role-perfect">每句都拿满星，记忆很稳。</div>' : ''}
      <div class="rec-focus-actions">
        <button class="btn ghost" id="rec-cloze-again">再来一遍</button>
        <button class="btn accent wide" id="rec-cloze-back">返回列表</button>
      </div>
    </div>`;
  $('rec-cloze-again').onclick = () => {
    REC_IDX = 0;
    recSavePos();
    recClozeBegin();
  };
  $('rec-cloze-back').onclick = () => goBack();
}

// ---- 中译日 ----
// 只给中文；提示四级：首字 → 每词首字 → 关键词 → 全句。不自动播放音频，避免一上来听到答案。
const REC_ZH_STOP = new Set(['は', 'が', 'を', 'に', 'で', 'と', 'も', 'の', 'か', 'ね', 'よ', 'な', 'です', 'ます', 'ました', 'ません', 'でした', 'では', 'じゃ', 'て', 'た', 'だ', 'から', 'まで', 'より', 'へ', 'や', 'ば', 'ので', 'のに', 'けど', 'でも', 'そして', 'それ', 'これ', 'あれ', 'どれ', 'ここ', 'そこ', 'あそこ', 'ええ', 'はい', 'いいえ']);
function recZhKeywords(l) {
  const toks = recTokens(l).filter(t => t[0] && !recIsPunct(t[0]));
  if (!toks.length) return [];
  const picks = toks.filter(t => /[\u4e00-\u9fff]/.test(t[0]) ||
    (Array.from(t[0]).length >= 2 && !REC_ZH_STOP.has(t[0]))).map(t => t[0]);
  const uniq = [...new Set(picks)].slice(0, 4);
  return uniq.length ? uniq : [toks[0][0]];
}
function recZhHintHTML(l) {
  if (REC_ZH_LVL === 0) return '<div class="rec-zh-hint-empty">先出声说一遍；卡住再点「提示」，一级一级来。</div>';
  const toks = recTokens(l);
  if (REC_ZH_LVL === 1) {
    const t = toks.find(x => x[0] && !recIsPunct(x[0]));
    return `<div class="rec-zh-hint-label">首字</div><div class="rec-zh-hint-lvl">${esc(recFirstChar(t))}…</div>`;
  }
  if (REC_ZH_LVL === 2) {
    const chars = recWords(l).map(i => recFirstChar(toks[i]));
    return `<div class="rec-zh-hint-label">每词首字</div><div class="rec-zh-hint-lvl">${chars.map(esc).join(' ')}</div>`;
  }
  if (REC_ZH_LVL === 3) {
    const kw = recZhKeywords(l);
    return `<div class="rec-zh-hint-label">关键词</div><div class="rec-zh-kw">${kw.map(k => `<span>${esc(k)}</span>`).join('')}</div>`;
  }
  return `<div class="rec-zh-hint-label">全句</div><div class="rec-focus-jp rec-zh-answer">${recJP(l)}</div>`;
}
function recZhBegin() {
  REC_ZH_LVL = 0;
  REC_ZH_USED_THIS = false;
  REC_ZH_CLEAN = 0;
  REC_ZH_USED = 0;
  renderZh2Jp();
}
function renderZh2Jp() {
  const l = recLine();
  if (!l) return;
  const lvl = REC_ZH_LVL;
  $('rec-focus').innerHTML = `
    <div class="rec-focus rec-zh">
      <div class="rec-focus-top"><span>第 ${REC_IDX + 1} / ${REC.lines.length} 句 · 中译日</span><span>${REC_ZH_USED_THIS ? '本句已用提示' : '本句零提示'}</span></div>
      <div class="rec-zh-prompt-row">
        <div class="rec-zh-prompt">${esc(l.translation)}</div>
        <button class="rec-zh-mic" id="rec-zh-oral" title="录音说日语" aria-label="录音说日语">${SVG_MIC}</button>
      </div>
      <div class="rec-zh-sub">把这句话用日语说出来。</div>
      <div class="rec-zh-hintbox">${recZhHintHTML(l)}</div>
      <div class="rec-focus-actions">
        <button class="btn ghost" id="rec-zh-hint" ${lvl >= 4 ? 'disabled' : ''}>${lvl >= 4 ? '提示已用完' : `提示 ${lvl + 1}/4`}</button>
        <button class="btn ghost" id="rec-zh-show">${lvl >= 4 ? '▶ 听原声' : '看答案'}</button>
        <button class="btn accent wide" id="rec-zh-next">下一句 →</button>
      </div>
      <div class="rec-drill-progress"><span>零提示 ${REC_ZH_CLEAN} 句</span><span>用过提示 ${REC_ZH_USED} 句</span></div>
    </div>`;
  $('rec-zh-hint').onclick = recZhHint;
  $('rec-zh-show').onclick = recZhShow;
  $('rec-zh-oral').onclick = recZhOral;
  $('rec-zh-next').onclick = recZhNext;
}
// recZhOral 口头产出：关键词只显示命中数，参考说法在录音后揭晓
function recZhOral() {
  if (!REC || REC_MODE !== 'zh2jp') return;
  const l = recLine();
  if (!l) return;
  const toks = recTokens(l);
  const groups = recZhKeywords(l).map(kw => {
    const t = toks.find(x => x[0] === kw);
    return [kw, (t && t[1]) || ''].filter(Boolean);
  });
  oralOpen({
    title: '中译日 · 说出来',
    prompt: l.translation || '',
    groups,
    refHTML: `<div class="oral-ref-jp">${recJP(l)}</div>`,
  });
}
function recZhHint() {
  if (!REC || REC_MODE !== 'zh2jp' || REC_ZH_LVL >= 4) return;
  REC_ZH_LVL++;
  REC_ZH_USED_THIS = true;
  renderZh2Jp();
}
function recZhShow() {
  if (!REC || REC_MODE !== 'zh2jp') return;
  if (REC_ZH_LVL < 4) {
    REC_ZH_LVL = 4;
    REC_ZH_USED_THIS = true;
    renderZh2Jp();
    return;
  }
  recPlayAt(REC_IDX, false);
}
function recZhNext() {
  if (!REC || REC_MODE !== 'zh2jp') return;
  const l = recLine();
  if (!l) return;
  if (REC_ZH_USED_THIS) REC_ZH_USED++; else REC_ZH_CLEAN++;
  if (!l.recited) {
    l.recited = true;
    recPost(l.line_no, 'recite', '');
  }
  if (REC_IDX >= REC.lines.length - 1) { renderZh2JpDone(); return; }
  REC_IDX++;
  recSavePos();
  REC_ZH_LVL = 0;
  REC_ZH_USED_THIS = false;
  renderZh2Jp();
}
function renderZh2JpDone() {
  if (!REC) return;
  const total = REC.lines.length;
  $('rec-focus').innerHTML = `
    <div class="rec-focus rec-role-done">
      <div class="rec-focus-top"><span>中译日</span><span>完成</span></div>
      <div class="rec-role-curtain">说完了</div>
      <div class="rec-role-stats">
        <span>完成 <b>${total}</b> 句</span>
        <span>零提示 <b>${REC_ZH_CLEAN}</b> 句</span>
        <span>用过提示 <b>${REC_ZH_USED}</b> 句</span>
      </div>
      ${REC_ZH_USED === 0 ? '<div class="rec-role-perfect">全程零提示，从中文直接说出日语。</div>' : ''}
      <div class="rec-focus-actions">
        <button class="btn ghost" id="rec-zh-again">再来一遍</button>
        <button class="btn accent wide" id="rec-zh-back">返回列表</button>
      </div>
    </div>`;
  $('rec-zh-again').onclick = () => {
    REC_IDX = 0;
    recSavePos();
    recZhBegin();
  };
  $('rec-zh-back').onclick = () => goBack();
}

// ---- 通关赛 ----
// 一课一局：零提示背完加连击；看过答案的句子结尾进最多 3 句加时赛。
function recRunSavedBest() {
  return REC ? (parseInt(localStorage.getItem('ts_rec_run_best_' + REC.lesson.id) || '0', 10) || 0) : 0;
}
function recRunBegin() {
  REC_RUN_PREV_BEST = recRunSavedBest();
  REC_RUN_COMBO = 0;
  REC_RUN_BEST = 0;
  REC_RUN_CLEAN = 0;
  REC_RUN_USED = 0;
  REC_RUN_FLAGGED = [];
  REC_RUN_OT = [];
  REC_RUN_OT_POS = 0;
  REC_RUN_OT_HINTS = 0;
  REC_RUN_PHASE = 'main';
  REC_RUN_REVEAL = false;
  REC_RUN_SEEN = false;
  REC_IDX = 0;
  recSavePos();
  renderRunLine();
  recPlayAt(REC_IDX, false, true);
}
function recRunBumpCombo() {
  REC_RUN_COMBO++;
  if (REC_RUN_COMBO > REC_RUN_BEST) REC_RUN_BEST = REC_RUN_COMBO;
  const key = 'ts_rec_run_best_' + REC.lesson.id;
  if (REC_RUN_BEST > (parseInt(localStorage.getItem(key) || '0', 10) || 0)) {
    localStorage.setItem(key, String(REC_RUN_BEST));
  }
}
function renderRunLine() {
  const l = recLine();
  if (!l) return;
  const ot = REC_RUN_PHASE === 'overtime';
  const pos = ot ? REC_RUN_OT_POS : REC_IDX;
  const total = ot ? REC_RUN_OT.length : REC.lines.length;
  const jp = REC_RUN_REVEAL ? recJP(l) : recHidden(l);
  $('rec-focus').innerHTML = `
    <div class="rec-focus rec-run">
      <div class="rec-focus-top">
        <span>第 ${pos + 1} / ${total} 句 · ${ot ? '加时赛' : '通关赛'}</span>
        <span class="rec-run-combo${REC_RUN_COMBO ? ' on' : ''}">${ot ? '回炉重背' : '连击 ×' + REC_RUN_COMBO}</span>
      </div>
      ${ot ? '<div class="rec-role-scene">这一句刚才看过答案，再来一次。</div>' : ''}
      <div class="rec-focus-jp" id="rec-run-jp">${jp}</div>
      <div class="rec-focus-zh${REC_RUN_REVEAL ? '' : ' hide'}" id="rec-run-zh">${esc(l.translation)}</div>
      <div class="rec-focus-actions">
        <button class="btn ghost" id="rec-run-play">▶ 播放本句</button>
        <button class="btn ghost" id="rec-run-show">${REC_RUN_REVEAL ? '收起答案' : '看答案'}</button>
        <button class="btn accent wide" id="rec-run-done">${ot ? '过关 →' : '会背了'}</button>
      </div>
      <div class="rec-drill-progress">
        ${ot
          ? `<span>加时赛 ${REC_RUN_OT_POS + 1} / ${REC_RUN_OT.length} 句</span><span>又看答案 ${REC_RUN_OT_HINTS} 句</span>`
          : `<span>零提示 ${REC_RUN_CLEAN} 句 · 看答案 ${REC_RUN_USED} 句</span><span>最高连击 ${REC_RUN_BEST}</span>`}
      </div>
    </div>`;
  $('rec-run-play').onclick = () => recPlayAt(REC_IDX, false);
  $('rec-run-show').onclick = recRunToggleAnswer;
  $('rec-run-done').onclick = ot ? recRunOtDone : recRunPass;
}
function recRunToggleAnswer() {
  if (!REC || REC_MODE !== 'run') return;
  if (REC_RUN_REVEAL) {
    REC_RUN_REVEAL = false;
  } else {
    REC_RUN_REVEAL = true;
    REC_RUN_SEEN = true;
    if (REC_RUN_PHASE === 'main' && REC_RUN_COMBO) REC_RUN_COMBO = 0;
  }
  renderRunLine();
}
function recRunPass() {
  if (!REC || REC_MODE !== 'run' || REC_RUN_PHASE !== 'main') return;
  const l = recLine();
  if (!l) return;
  if (REC_RUN_SEEN) {
    REC_RUN_USED++;
    if (!REC_RUN_FLAGGED.includes(REC_IDX)) REC_RUN_FLAGGED.push(REC_IDX);
  } else {
    REC_RUN_CLEAN++;
    recRunBumpCombo();
  }
  if (!l.recited) {
    l.recited = true;
    recPost(l.line_no, 'recite', '');
  }
  if (REC_IDX >= REC.lines.length - 1) { recRunFinishMain(); return; }
  REC_IDX++;
  recSavePos();
  REC_RUN_REVEAL = false;
  REC_RUN_SEEN = false;
  renderRunLine();
  recPlayAt(REC_IDX, false, true);
}
function recRunFinishMain() {
  if (!REC) return;
  if (REC_RUN_FLAGGED.length) {
    REC_RUN_OT = REC_RUN_FLAGGED.slice(0, 3);
    REC_RUN_OT_POS = 0;
    REC_RUN_OT_HINTS = 0;
    REC_RUN_PHASE = 'overtime';
    REC_RUN_REVEAL = false;
    REC_RUN_SEEN = false;
    REC_IDX = REC_RUN_OT[0];
    recSavePos();
    renderRunLine();
    recPlayAt(REC_IDX, false, true);
    return;
  }
  renderRunDone();
}
function recRunOtDone() {
  if (!REC || REC_MODE !== 'run' || REC_RUN_PHASE !== 'overtime') return;
  if (REC_RUN_SEEN) REC_RUN_OT_HINTS++;
  if (REC_RUN_OT_POS >= REC_RUN_OT.length - 1) { renderRunDone(); return; }
  REC_RUN_OT_POS++;
  REC_IDX = REC_RUN_OT[REC_RUN_OT_POS];
  recSavePos();
  REC_RUN_REVEAL = false;
  REC_RUN_SEEN = false;
  renderRunLine();
  recPlayAt(REC_IDX, false, true);
}
function renderRunDone() {
  if (!REC) return;
  REC_RUN_PHASE = 'done';
  const total = REC.lines.length;
  const record = REC_RUN_BEST > REC_RUN_PREV_BEST;
  $('rec-focus').innerHTML = `
    <div class="rec-focus rec-role-done">
      <div class="rec-focus-top"><span>通关赛</span><span>完成</span></div>
      <div class="rec-role-curtain">本课通关</div>
      <div class="rec-role-stats">
        <span>最高连击 <b>${REC_RUN_BEST}</b>${record ? ' · 新纪录' : ''}</span>
        <span>零提示 <b>${REC_RUN_CLEAN} / ${total}</b> 句 · 看答案 <b>${REC_RUN_USED}</b> 句</span>
        ${REC_RUN_OT.length ? `<span>加时赛 <b>${REC_RUN_OT.length}</b> 句${REC_RUN_OT_HINTS ? ` · 又看答案 ${REC_RUN_OT_HINTS} 句` : ''}</span>` : ''}
      </div>
      ${REC_RUN_USED === 0 ? '<div class="rec-role-perfect">零提示通关，一课一次过。</div>' : ''}
      <div class="rec-focus-actions">
        <button class="btn ghost" id="rec-run-again">再来一局</button>
        <button class="btn accent wide" id="rec-run-back">返回列表</button>
      </div>
    </div>`;
  $('rec-run-again').onclick = recRunBegin;
  $('rec-run-back').onclick = () => goBack();
}

// ============ 本课/本单元播客（v13：思思+xudong 单场双语） ============
let POD = null;      // {id, timeline, duration_ms, audio, url, cur}
let POD_SRC = null;  // {kind:'lesson'|'dir', id}
let POD_HOME = null; // 播放器面板的默认父节点（学习页）
function podMount(slot) {
  const p = $('pod-panel');
  if (!POD_HOME) POD_HOME = p.parentNode;
  const target = slot || POD_HOME;
  if (p.parentNode !== target) target.appendChild(p);
}
function podSrcPath() { return POD_SRC.kind === 'dir' ? '/podcast/by-dir/' : '/podcast/by-lesson/'; }
function podFmt(ms) {
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0'); // 长片要能显示到小时
}
const podSleep = (ms) => new Promise(r => setTimeout(r, ms));
let POD_T0 = 0;      // 本次生成的起点（日志时间戳用）
let POD_LOG_CUR = null; // 正在原地刷新的那行日志
function podLogInit() { const l = $('pod-log'); l.hidden = false; l.innerHTML = ''; POD_LOG_CUR = null; }
// podLog：replace=true 时原地刷新当前行（轮次/秒数在跳），否则追加新行（阶段变了）
function podLog(msg, replace) {
  const l = $('pod-log');
  const txt = podFmt(Date.now() - POD_T0) + '  ' + msg;
  if (replace && POD_LOG_CUR) { POD_LOG_CUR.textContent = txt; l.scrollTop = l.scrollHeight; return; }
  if (POD_LOG_CUR) POD_LOG_CUR.classList.remove('cur');
  const d = document.createElement('div');
  d.className = 'cur';
  d.textContent = txt;
  l.appendChild(d);
  POD_LOG_CUR = d;
  l.scrollTop = l.scrollHeight; // 只滚日志框，页面不动
}
async function podOpen(kind, id, slot) {
  if (!id) { return; }
  if (LPOD) lpodClose();
  closePodcast();
  const source = POD_SRC = { kind, id };
  $('pod-gen').disabled = false;
  POD_EST = null;
  podMount(slot);
  $('pod-panel').hidden = false;
  $('pod-log').hidden = true;
  $('pod-title').textContent = (kind === 'dir' ? '本单元播客' : '本课播客') + ' · 思思 & xudong';
  $('pod-state').textContent = '载入中…';
  podEstimate(); // 不 await：只影响按钮文案与提示
  // 服务端可能还有一集在跑（关页面/锁屏不会中断它）→ 直接接着看进度
  const q = kind === 'dir' ? 'dir_id=' + id : 'lesson_id=' + id;
  let job = null;
  try { job = await api('/podcast/jobs/latest?' + q); } catch (e) { /* 没有任务，正常 */ }
  if (POD_SRC !== source) return;
  if (job && ['queued', 'writing', 'synthesizing'].includes(job.status)) {
    podReset();
    $('pod-gen').disabled = true;
    POD_T0 = Date.now();
    podLogInit();
    podLog('接着上次的进度（任务在服务端跑，关页面也不会断）');
    await podWatch(job.id);
    return;
  }
  try {
    const meta = await api(podSrcPath() + id);
    if (source === POD_SRC) await podLoad(meta);
  } catch (e) {
    if (source !== POD_SRC) return;
    podReset();
    if (job?.status === 'error') {
      podLogInit();
      POD_T0 = Date.now();
      podLog('失败：' + (job.error || '未知错误'));
      $('pod-state').textContent = '生成失败';
    }
  }
}
// podEstimate 生成前的时长/成本预估：长片一集十几分钟、按 token 计费，先让你知道要花多少
let POD_EST = null;
async function podEstimate() {
  if (!POD_SRC) return null;
  const source = POD_SRC;
  const q = POD_SRC.kind === 'dir' ? 'dir_id=' + POD_SRC.id : 'lesson_id=' + POD_SRC.id;
  try {
    const e = await api('/podcast/estimate?' + q);
    if (source !== POD_SRC) return null;
    POD_EST = e;
    const btn = $('pod-gen');
    btn.textContent = '生成播客（约 ' + e.est_minutes + ' 分钟）';
    btn.title = `${e.words} 词 · ${e.segs} 段写稿 · 预计 ${e.est_minutes} 分钟音频 · 约 ${e.est_yuan} 元`;
    podShowEstimate();
    return e;
  } catch (e) { return null; /* 估算失败不影响生成 */ }
}
function podReset() {
  podStopAudio();
  $('pod-state').textContent = '还没有播客';
  $('pod-list').innerHTML = '';
  $('pod-sub').textContent = '';
  $('pod-time').textContent = '0:00 / 0:00';
  $('pod-gen').hidden = false;
  podShowEstimate(); // 估算可能比 podReset 先回来，这里补一次
}
// podShowEstimate 只在"还没有播客"的空白态下补预估，不覆盖已生成/生成中的状态
function podShowEstimate() {
  if (!POD_EST || !$('pod-state').textContent.startsWith('还没有播客')) return;
  $('pod-state').textContent = `还没有播客 · ${POD_EST.words} 词 · 约 ${POD_EST.est_minutes} 分钟 · 约 ${POD_EST.est_yuan} 元`;
}
async function podLoad(meta) {
  podStopAudio();
  POD = { id: meta.episode_id, timeline: meta.timeline, duration_ms: meta.duration_ms, cur: -1, follow: true, autoScrolling: false };
  $('pod-gen').hidden = true;
  $('pod-state').textContent = '已生成 · ' + meta.rounds + ' 轮 · ' + podFmt(meta.duration_ms);
  podRenderList(); // 列表与时间轴先出来：长集音频 15—25MB，不能等整包下载（手机上打不开，2026-11-04 实测）
  podTick();
  const player = POD;
  const pj = await api('/podcast/' + meta.episode_id + '/play');
  if (POD !== player) return;
  const a = audioCoordinator.create();
  a.preload = 'metadata';
  a.src = pj.url; // 浏览器原生流式 + Range：秒开、能拖进度、不用把整集读进内存
  POD.audio = a;
  a.playbackRate = parseFloat(localStorage.getItem('ts_pod_rate') || '1');
  $('pod-rate').value = String(a.playbackRate);
  a.addEventListener('timeupdate', podTick);
  a.addEventListener('ended', () => { $('pod-play').textContent = '▶'; });
  a.addEventListener('loadedmetadata', () => {
    if (POD !== player) return;
    const pos = parseFloat(localStorage.getItem('ts_pod_pos_' + POD.id) || '0'); // 记住上次位置（毫秒）
    if (pos > 1000 && pos < meta.duration_ms - 3000) a.currentTime = pos / 1000;
  });
  let retried = false;
  a.addEventListener('error', async () => {
    if (!POD || POD.audio !== a) return;
    if (retried) { $('pod-state').textContent = '音频加载失败，请重试'; return; }
    retried = true; // 票据 30 分钟过期或网络抖一下：换一张票据从原位置续
    const at = a.currentTime;
    try {
      const np = await api('/podcast/' + meta.episode_id + '/play');
      if (POD !== player) return;
      a.src = np.url;
      a.currentTime = at;
    } catch (e) {
      if (POD === player) $('pod-state').textContent = '音频加载失败，请重试';
    }
  });
}
function podRenderList() {
  const box = $('pod-list'); box.innerHTML = '';
  POD.timeline.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'pod-row' + (HasJa(s.text) ? ' ja' : '');
    row.innerHTML = `<span class="who ${s.role}">${s.role === 'a' ? '思' : 'xu'}</span><span class="tx"></span>`;
    row.querySelector('.tx').textContent = s.text;
    row.onclick = () => { POD.follow = true; POD.audio.currentTime = s.start_ms / 1000; podPlay(true); };
    box.appendChild(row);
  });
}
function HasJa(s) { return /[\u3040-\u30FF\uFF66-\uFF9F]/.test(s); }
function podTick() {
  if (!POD || !POD.audio) return;
  const t = POD.audio.currentTime * 1000;
  $('pod-time').textContent = podFmt(t) + ' / ' + podFmt(POD.duration_ms);
  let idx = -1;
  for (let i = 0; i < POD.timeline.length; i++) {
    if (t >= POD.timeline[i].start_ms && t < POD.timeline[i].end_ms) { idx = i; break; }
  }
  if (idx !== POD.cur) {
    POD.cur = idx;
    const rows = $('pod-list').children;
    for (let i = 0; i < rows.length; i++) rows[i].classList.toggle('on', i === idx);
    $('pod-sub').textContent = idx >= 0 ? POD.timeline[idx].text : '';
    if (idx >= 0 && POD.follow) podScrollToRow(rows[idx]);
  }
  if (POD.audio.currentTime > 0.5) localStorage.setItem('ts_pod_pos_' + POD.id, String(Math.floor(t))); // 记住上次位置（加载瞬间的 0 不覆写）
}
// 跟随时把当前行平滑滚到列表中央；用户手动滚过（POD.follow=false）就完全不动，
// 与连播列表同一套静默期逻辑：程序滚动期间的 scroll 事件不误判为用户滚动
let podAutoTimer = 0, podAutoDeadline = 0;
function podBeginAutoScroll() {
  POD.autoScrolling = true;
  podAutoDeadline = Date.now() + 2500;
  clearTimeout(podAutoTimer);
  podAutoTimer = setTimeout(() => { if (POD) POD.autoScrolling = false; }, 200);
}
function podUserScrolled() {
  if (!POD) return;
  clearTimeout(podAutoTimer);
  POD.autoScrolling = false;
  POD.follow = false;
}
function podScrollToRow(row) {
  const list = $('pod-list');
  const rt = row.offsetTop, lh = row.offsetHeight, vt = list.scrollTop, vh = list.clientHeight;
  if (rt < vt + 4 || rt + lh > vt + vh - 4) {
    podBeginAutoScroll();
    list.scrollTo({ top: Math.max(0, rt - vh / 2 + lh / 2), behavior: scrollBehavior() });
  }
}
function podPlay(on) {
  if (!POD || !POD.audio) return;
  if (on) { POD.follow = true; POD.audio.play(); $('pod-play').textContent = '⏸'; }
  else { POD.audio.pause(); $('pod-play').textContent = '▶'; }
}
function closePodcast() {
  requests.cancel('podcast');
  POD_SRC = null;
  podStopAudio();
  $('pod-panel').hidden = true;
}
function podStopAudio() {
  if (POD && POD.audio) { try { POD.audio.pause(); POD.audio.src = ''; } catch (e) {} } // 断开流式下载
  POD = null;
}

// ============ 本课播客（预生成固定音频：每课生词/语法一个文件） ============
// 文件由 tools/podcast/sync_lesson_audio.js 从 J:/DoubaoDownload/jp_learning 同步到
// web/media/podcast/word-N.m4a / grammar-N.m4a；按钮只在清单接口里有该课音频时出现。
let LPOD = null;       // {key, url, audio, seeking}
let LPOD_FILES = null; // Map('word-13' → '/media/podcast/word-13.m4a')
let LPOD_FILES_P = null;
const LPOD_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
let LPOD_RATE = (() => {
  const v = parseFloat(localStorage.getItem('ts_lpod_rate') || '1');
  return LPOD_RATES.includes(v) ? v : 1;
})();
function lpodRateSync() {
  const s = $('lpod-rate');
  if (!s) return;
  s.value = String(LPOD_RATE);
  s.classList.toggle('mod', LPOD_RATE !== 1);
}
function lpodApplyRate(a) {
  if (!a) return;
  a.defaultPlaybackRate = LPOD_RATE;
  a.playbackRate = LPOD_RATE;
}
function lpodFmt(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0');
}
function lpodFiles() {
  if (LPOD_FILES) return Promise.resolve(LPOD_FILES);
  if (LPOD_FILES_P) return LPOD_FILES_P;
  LPOD_FILES_P = api('/podcast/lesson-audio').then(r => {
    const m = new Map((r.items || []).map(it => [it.kind + '-' + it.lesson, it.url]));
    LPOD_FILES = m;
    LPOD_FILES_P = null;
    return m;
  }).catch(() => {
    LPOD_FILES_P = null;
    return new Map();
  });
  return LPOD_FILES_P;
}
async function lpodAvailable(kind, lesson) {
  if (!lesson) return null;
  const m = await lpodFiles();
  return m.get(kind + '-' + lesson) || null;
}
function lpodTick() {
  if (!LPOD) return;
  const a = LPOD.audio;
  const d = isFinite(a.duration) ? a.duration : 0;
  const c = isFinite(a.currentTime) ? a.currentTime : 0;
  const seek = $('lpod-seek');
  if (!LPOD.seeking) seek.value = d ? String(Math.round(c / d * 1000)) : '0';
  seek.style.setProperty('--fill', d ? (c / d * 100) + '%' : '0%');
  $('lpod-time').textContent = lpodFmt(c) + ' / ' + lpodFmt(d);
}
function lpodStop(keepOpen) {
  if (LPOD) {
    try { LPOD.audio.pause(); } catch (e) {}
    if (!keepOpen) { try { LPOD.audio.removeAttribute('src'); LPOD.audio.load(); } catch (e) {} }
  }
  LPOD = null;
  if (!keepOpen) {
    const p = $('lpod');
    // 播放器会被临时挂进语法课详情卡片，而该卡片整块重渲染；
    // 关闭时挪回 body 宿主，免得节点被销毁后再也打不开（2026-11-23 验收发现）
    if (p && p.parentNode !== document.body) document.body.appendChild(p);
    if (p) p.hidden = true;
    $('lpod-play').classList.remove('playing');
    $('lpod-play').title = '播放';
    $('lpod-play').setAttribute('aria-label', '播放');
    $('lpod-time').textContent = '0:00 / 0:00';
    $('lpod-seek').value = '0';
    $('lpod-seek').style.setProperty('--fill', '0%');
  }
}
function lpodClose() { lpodStop(false); }
function lpodPlayToggle() {
  if (!LPOD) return;
  const a = LPOD.audio;
  if (a.paused) a.play().catch(() => {});
  else a.pause();
}
function lpodNudge(sec) {
  if (!LPOD) return;
  const a = LPOD.audio;
  if (!isFinite(a.duration)) return;
  a.currentTime = Math.min(Math.max(0, a.currentTime + sec), a.duration);
  lpodTick();
}
async function lpodOpen(kind, lesson, slot, afterEl) {
  if (!lesson) return;
  const request = requests.begin('lpod');
  const url = await lpodAvailable(kind, lesson);
  if (!request.current()) return;
  if (!url) { toast('本课暂无播客音频'); return; }
  // 等清单期间可能已切走屏幕/课次，别再弹出来
  if (kind === 'word' && nbGrammarLessonNo() !== lesson) return;
  if (kind === 'grammar' && (!GRAM || GRAM.lesson_no !== lesson)) return;
  const key = kind + '-' + lesson;
  if (LPOD && LPOD.key === key) { lpodPlayToggle(); return; }
  if (LPOD) lpodStop(true);
  closePodcast(); // 与 AI 生成播客互斥，避免两路同时响
  stopPlay();
  const p = $('lpod');
  if (!p) { lpodStop(true); return; }
  if (afterEl && afterEl.parentNode) afterEl.insertAdjacentElement('afterend', p);
  else (slot || document.body).appendChild(p);
  const title = `第${lesson}课 · ${kind === 'word' ? '生词' : '语法'}播客`;
  $('lpod-title').textContent = title;
  p.hidden = false;
  const a = $('lpod-audio');
  const subject = kind === 'grammar' && GRAM && GRAM.lesson_no === lesson ? GRAM.title : '';
  LPOD = { key, kind, lesson, title, subject, url, audio: a, seeking: false };
  a.src = url;
  a.currentTime = 0;
  lpodApplyRate(a);
  lpodRateSync();
  $('lpod-play').classList.remove('playing');
  $('lpod-time').textContent = '0:00 / 0:00';
  $('lpod-seek').value = '0';
  $('lpod-seek').style.setProperty('--fill', '0%');
  try { await a.play(); } catch (e) { /* 浏览器拦自动播时保留手动控制 */ }
  if (!LPOD || LPOD.audio !== a) return;
  lpodTick();
}
async function podGenerate() {
  if (!POD_SRC) return;
  const source = POD_SRC;
  const est = POD_EST || await podEstimate();
  if (source !== POD_SRC || $('pod-gen').disabled) return;
  if (est && !confirm(`${est.title}：${est.words} 个词\n预计 ${est.est_minutes} 分钟音频，合成成本约 ${est.est_yuan} 元；生成要跑十几分钟。\n\n生成期间可以关掉页面，回来接着看进度。\n\n确定开始？`)) return;
  $('pod-gen').disabled = true;
  POD_T0 = Date.now();
  podLogInit();
  try {
    const body = POD_SRC.kind === 'dir' ? { dir_id: POD_SRC.id } : { lesson_id: POD_SRC.id };
    const job = await api('/podcast/jobs', { method: 'POST', body: JSON.stringify(body) });
    if (source !== POD_SRC) return;
    podLog(`已排队：${job.words} 词，预计 ${job.est_minutes} 分钟音频。可以关掉页面，回来接着看。`);
    await podWatch(job.id);
  } catch (e) {
    if (source !== POD_SRC) return;
    podLog('失败：' + e.message);
    $('pod-state').textContent = '生成失败：' + e.message;
    $('pod-gen').disabled = false;
  }
}

// podWatch 轮询后台任务：阶段变化时追加一行，同阶段原地刷新数字（不刷屏）。
// 任务在服务端跑，轮询断了也不影响生成——重新打开面板会接着显示进度。
async function podWatch(jobId) {
  const watch = requests.begin('podcast');
  let lastKey = '';
  for (;;) {
    let j;
    try { j = await pollRead('/podcast/jobs/' + jobId, watch.signal, 3000); }
    catch (e) {
      if (!watch.current()) return;
      j = { status: 'error', error: e.message };
    }
    if (!watch.current()) return;
    const key = j.status + '|' + (j.status === 'writing' ? j.seg : '');
    const detail = j.status === 'writing' && j.segs ? ` ${j.seg}/${j.segs} 段`
      : (j.status === 'synthesizing' && j.rounds ? ` ${j.round}/${j.rounds} 轮` : '');
    podLog((j.stage || '处理中…') + detail, key === lastKey);
    lastKey = key;
    $('pod-state').textContent = '生成中 ' + podFmt(Date.now() - POD_T0) + ' · ' + (j.stage || '');
    if (!['queued', 'writing', 'synthesizing', 'done'].includes(j.status)) {
      podLog('失败：' + (j.error || '未知错误'));
      $('pod-state').textContent = '生成失败';
      $('pod-gen').disabled = false;
      return;
    }
    if (j.status === 'done') break;
    await podSleep(2000);
  }
  podLog('完成，开始播放');
  $('pod-state').textContent = '载入音频…';
  try {
    const meta = await api(podSrcPath() + POD_SRC.id);
    await podSleep(400);
    if (!watch.current()) return;
    $('pod-log').hidden = true;
    await podLoad(meta);
    if (watch.current() && !$('pod-panel').hidden) podPlay(true);
  } catch (e) {
    if (!watch.current()) return;
    podLog('音频载入失败：' + e.message);
    $('pod-state').textContent = '生成完成，但音频载入失败：' + e.message;
  }
  if (watch.current()) $('pod-gen').disabled = false;
}

// ============ 学习足迹 ============
// 计时口径：只在前台学习屏（页面可见 + 窗口聚焦），且 2 分钟内有交互或有媒体在播。
// 每 20 秒发一次心跳，服务端按距上次计分的间隔累加（多设备并集去重）。
const ST_FEATURE_LABEL = {
  'va-player': '单词小剧场',
  learn: '课程学习', review: '句子复习', library: '生词库', wordstudy: '背词',
  aiask: '问AI', notebook: '生词本', grammar: '语法本', quiz: '语法测验',
  recite: '课文本', 'recite-play': '课文练习', nbres: '生词本资源', game: '训练场',
  'pb-reader': '点读绘本',
  'listen-play': '听力训练', train: '今日训练', videobook: '影视本',
};
const ST_SCREENS = new Set(Object.keys(ST_FEATURE_LABEL));
const ST_GOALS = [10, 15, 20, 30, 45, 60, 90, 120];
const ST_MILESTONES = [
  { key: 'hours_10', label: '累计 10 小时', kind: 'hours', target: 10 * 3600 },
  { key: 'hours_50', label: '累计 50 小时', kind: 'hours', target: 50 * 3600 },
  { key: 'hours_100', label: '累计 100 小时', kind: 'hours', target: 100 * 3600 },
  { key: 'hours_200', label: '累计 200 小时', kind: 'hours', target: 200 * 3600 },
  { key: 'hours_500', label: '累计 500 小时', kind: 'hours', target: 500 * 3600 },
  { key: 'hours_1000', label: '累计 1000 小时', kind: 'hours', target: 1000 * 3600 },
  { key: 'streak_7', label: '连续 7 天', kind: 'days', target: 7 },
  { key: 'streak_30', label: '连续 30 天', kind: 'days', target: 30 },
  { key: 'streak_100', label: '连续 100 天', kind: 'days', target: 100 },
  { key: 'streak_365', label: '连续 365 天', kind: 'days', target: 365 },
];
const ST = {
  ov: null, year: 0, month: 0, view: 'month', days: {}, selected: '',
  lastAct: 0, lastPing: 0, goalToasted: false,
};

function stPad(n) { return String(n).padStart(2, '0'); }
function stFmt(sec) {
  const m = Math.max(0, Math.round((sec || 0) / 60));
  if (m < 60) return m + ' 分钟';
  const h = Math.floor(m / 60), r = m % 60;
  return r ? h + ' 小时 ' + r + ' 分' : h + ' 小时';
}
function stHours(sec) {
  const h = (sec || 0) / 3600;
  if (h <= 0) return '0';
  return h >= 100 ? String(Math.round(h)) : String(Math.round(h * 10) / 10);
}
function stMileLabel(key) {
  const it = ST_MILESTONES.find(x => x.key === key);
  return it ? it.label : key;
}
function stPct(ratio) { return Math.round(Math.max(0, Math.min(1, ratio || 0)) * 100) + '%'; }
function stRing(root, ratio) {
  if (!root) return;
  const c = root.querySelector('.st-ring-fg');
  if (!c) return;
  const circ = 2 * Math.PI * c.r.baseVal.value;
  c.style.strokeDasharray = String(circ);
  c.style.strokeDashoffset = String(circ * (1 - Math.max(0, Math.min(1, ratio || 0))));
}
function stLevel(sec) {
  const m = (sec || 0) / 60;
  if (m <= 0) return 0;
  if (m < 15) return 1;
  if (m < 30) return 2;
  if (m < 60) return 3;
  if (m < 120) return 4;
  return 5;
}
function stDate(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return (d.getMonth() + 1) + '月' + d.getDate() + '日';
}

function stNoteActivity() { ST.lastAct = Date.now(); }
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev =>
  addEventListener(ev, stNoteActivity, { passive: true, capture: true }));

// 分离播放器和 DOM 媒体共用同一事件流。暂停/结束前收取尾段，跳转不累计播放时长。
const ST_MEDIA = new Set();
const ST_MEDIA_POS = new Map();
const playedByScreen = new Map();
const pinging = new Set();
function pendingSeconds(feature) { return playedByScreen.get(feature) || 0; }
audioCoordinator.subscribe((el, type) => {
  if (type === 'play' || type === 'seeked') {
    if (el.paused || el.ended) return;
    ST_MEDIA.add(el);
    ST_MEDIA_POS.set(el, { t: el.currentTime, at: Date.now(), feature: CUR_SCREEN });
  } else {
    if (type !== 'seeking' && ST_MEDIA.has(el)) stHarvestPlayed(Date.now());
    ST_MEDIA.delete(el);
    ST_MEDIA_POS.delete(el);
  }
});
function stMediaPlaying() {
  let live = false;
  for (const el of ST_MEDIA) {
    if (el.paused || el.ended) { ST_MEDIA.delete(el); ST_MEDIA_POS.delete(el); continue; }
    if (el.readyState > 2) live = true;
  }
  return live;
}
// 按媒体真实进度累计播放秒数：定时器被后台节流/挂起时，回到前台也能按实际播放量补记
function stHarvestPlayed(nowMs) {
  for (const el of ST_MEDIA) {
    const t = el.currentTime || 0;
    const rate = el.playbackRate || 1;
    const rec = ST_MEDIA_POS.get(el);
    if (!rec) continue;
    ST_MEDIA_POS.set(el, { t, at: nowMs, feature: rec.feature });
    const dMedia = t - rec.t;
    const dWall = (nowMs - rec.at) / 1000;
    if (dMedia <= 0) continue; // 回拖/循环重开
    const played = dMedia / rate;
    if (played <= dWall + 3 && ST_SCREENS.has(rec.feature)) {
      playedByScreen.set(rec.feature, pendingSeconds(rec.feature) + played);
    }
  }
}
function stAllowed() {
  if (!TOKEN || !ST_SCREENS.has(CUR_SCREEN)) return false;
  if (stMediaPlaying()) return true; // 音频在播：切后台/锁屏也按听力计
  if (document.visibilityState !== 'visible' || !document.hasFocus()) return false;
  return Date.now() - ST.lastAct < 120000;
}
// 换屏后重新起算 20 秒：短暂停留的页面不记时长
function stOnScreen() { ST.lastPing = Date.now(); }
setInterval(() => {
  const nowMs = Date.now();
  stHarvestPlayed(nowMs);
  if (!stAllowed()) { ST.lastPing = nowMs; return; }
  if (nowMs - ST.lastPing < 20000) return;
  stPing();
}, 5000);

// 切回前台：先把后台播放的补记发出去（此时 lastAct 通常仍是旧的，按听力计）
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  stHarvestPlayed(Date.now());
  if (pendingSeconds(CUR_SCREEN) >= 1 && TOKEN && ST_SCREENS.has(CUR_SCREEN)) {
    ST.lastPing = Date.now();
    stPing();
  }
});

async function stPing() {
  const feature = CUR_SCREEN;
  if (!ST_SCREENS.has(feature) || pinging.has(feature)) return;
  pinging.add(feature);
  const mode = Date.now() - ST.lastAct < 120000 ? 'active' : 'listen';
  const played = Math.max(0, Math.min(3600, Math.round(pendingSeconds(feature))));
  ST.lastPing = Date.now();
  try {
    const j = await api('/study/ping', {
      method: 'POST',
      body: JSON.stringify({ feature: feature, mode: mode, played: played }),
    });
    if (played > 0) playedByScreen.set(feature, Math.max(0, pendingSeconds(feature) - played));
    stPingResult(j);
  } catch (e) { /* 计时失败不打扰学习 */ }
  finally { pinging.delete(feature); }
}

function stPingResult(j) {
  if (!j) return;
  if (ST.ov) {
    ST.ov.today_active = j.active_seconds;
    ST.ov.today_listen = j.listen_seconds;
    ST.ov.today_total = j.total_seconds;
    ST.ov.total_seconds = j.total_all_seconds;
    ST.ov.goal_min = j.goal_min;
    ST.ov.goal_seconds = j.goal_min * 60;
    ST.ov.streak = j.streak;
    ST.ov.today_reached = j.total_seconds >= j.goal_min * 60;
  }
  if (CUR_SCREEN === 'study') stRenderToday();
  if (!ST.goalToasted && j.goal_min && j.total_seconds >= j.goal_min * 60) {
    ST.goalToasted = true;
    toast('今日目标达成');
  }
  if (j.new_milestones && j.new_milestones.length) {
    j.new_milestones.forEach(k => toast('达成里程碑：' + stMileLabel(k)));
    // 学习屏没打开时不用刷新隐藏页；下次进入会整页重载
    if (CUR_SCREEN === 'study') {
      stLoadOverview().then(o => { if (o) { stRenderOverview(o); stLoadCal(); } });
    }
  }
}

async function stLoadOverview() {
  try {
    const o = await api('/study/overview');
    ST.ov = o;
    ST.goalToasted = ST.goalToasted || !!o.today_reached;
    return o;
  } catch (e) {
    return null;
  }
}

function stRenderOverview(o) {
  if (!o) return;
  ST.ov = o;
  stRenderToday();
  stRenderWeek(o);
  stRenderGoals(o);
  stRenderTotal(o);
  stRenderMiles(o);
}

function stRenderToday() {
  const o = ST.ov;
  if (!o) return;
  const total = o.today_total || 0, goal = o.goal_seconds || (o.goal_min || 15) * 60;
  $('st-today-line').textContent = total > 0
    ? '今天学习 ' + stFmt(total) + '（主动 ' + stFmt(o.today_active) + ' · 听力 ' + stFmt(o.today_listen) + '）'
    : '今天还没有开始学习';
  $('st-streak').textContent = o.streak || 0;
  $('st-best').textContent = o.best_streak || 0;
  const chip = $('st-today-chip');
  if (total >= goal) {
    chip.textContent = '今日目标已达成';
    chip.classList.add('ready');
  } else {
    chip.textContent = total > 0 ? '还差 ' + stFmt(goal - total) + '达标' : '今日目标 ' + o.goal_min + ' 分钟';
    chip.classList.remove('ready');
  }
  const ratio = goal ? total / goal : 0;
  stRing($('sc-study').querySelector('.st-ringwrap'), ratio);
  $('st-ring-pct').textContent = stPct(ratio);
  $('st-ring-label').textContent = total >= goal ? '已达标' : '目标 ' + o.goal_min + ' 分钟';
}

function stRenderWeek(o) {
  const week = o.week || [];
  const max = Math.max(o.goal_seconds || 900, ...week.map(d => d.total_seconds || 0), 60);
  $('st-week').innerHTML = week.map(d => {
    const t = d.total_seconds || 0;
    const h = t > 0 ? Math.max(4, Math.round(t / max * 100)) : 2;
    const p = d.day.split('-').map(Number);
    const wd = '日一二三四五六'[new Date(p[0], p[1] - 1, p[2]).getDay()];
    return '<div class="st-bar' + (t > 0 ? ' has' : '') + (d.day === o.today ? ' today' : '') +
      '" title="' + d.day + ' · ' + stFmt(t) + '"><div class="st-bartrack"><i style="height:' + h + '%"></i></div>' +
      '<span>' + wd + '</span></div>';
  }).join('');
  $('st-week-total').textContent = '共 ' + stFmt((o.week_active || 0) + (o.week_listen || 0));
  const days = week.filter(d => (d.total_seconds || 0) >= 300).length;
  $('st-week-note').textContent = days
    ? '本周已学习 ' + days + ' 天（一天满 5 分钟计）' + (o.grace_used ? ' · 连续里含 1 天休息' : '') + '。'
    : '一天满 5 分钟就算一个学习日，从今天开始吧。';
}

function stRenderGoals(o) {
  const goal = o.goal_min || 15;
  $('st-goals').innerHTML = ST_GOALS.map(m =>
    '<button class="st-goal' + (m === goal ? ' on' : '') + '" type="button" data-min="' + m + '">' + m + ' 分钟</button>'
  ).join('');
}

function stRenderTotal(o) {
  const total = o.total_seconds || 0;
  $('st-total-hours').textContent = stHours(total);
  $('st-total-active').textContent = stFmt(o.total_active || 0);
  $('st-total-listen').textContent = stFmt(o.total_listen || 0);
  const next = o.next_hours;
  if (next) {
    const target = next.target_seconds || 1;
    const ratio = 1 - next.remain_seconds / target;
    $('st-milebar-fill').style.width = Math.round(Math.max(0, Math.min(1, ratio)) * 100) + '%';
    $('st-next-mile').textContent = '距离「' + stMileLabel(next.key) + '」还差 ' + stFmt(next.remain_seconds);
    $('st-total-hint').textContent = '累计 ' + stHours(total) + ' 小时';
  } else {
    $('st-milebar-fill').style.width = '100%';
    $('st-next-mile').textContent = '已拿下全部累计时长里程碑。';
    $('st-total-hint').textContent = '';
  }
}

function stRenderMiles(o) {
  const got = new Map((o.milestones || []).map(m => [m.key, m.achieved_at]));
  $('st-miles').innerHTML = ST_MILESTONES.map(m => {
    const at = got.get(m.key);
    let sub;
    if (at) sub = stDate(at) + ' 达成';
    else if (m.kind === 'hours') sub = '还差 ' + stFmt(Math.max(0, m.target - (o.total_seconds || 0)));
    else sub = '还差 ' + Math.max(1, m.target - (o.streak || 0)) + ' 天';
    return '<div class="st-mile' + (at ? ' on' : '') + '"><b>' + m.label + '</b><span>' + sub + '</span></div>';
  }).join('');
}

async function goStudy() {
  if (!TOKEN) { go('login'); return; }
  go('study');
  const state = $('st-state'), msg = $('st-state-msg'), retry = $('st-state-retry');
  if (state && msg && retry) {
    state.hidden = false;
    msg.textContent = '正在加载学习足迹…';
    retry.hidden = true;
    retry.onclick = null;
  }
  const o = await stLoadOverview();
  if (CUR_SCREEN !== 'study') return;
  if (!o) {
    if (state && msg && retry) {
      msg.textContent = '学习数据加载失败，请检查网络后重试。';
      retry.hidden = false;
      retry.onclick = goStudy;
    }
    toast('学习数据暂时读取失败');
    return;
  }
  if (state) state.hidden = true;
  const p = o.today.split('-').map(Number);
  ST.year = p[0]; ST.month = p[1];
  ST.selected = '';
  ST.goalToasted = !!o.today_reached;
  $('st-day-card').hidden = true;
  stRenderOverview(o);
  await stLoadCal();
}

async function stLoadCal() {
  if (!ST.ov) return;
  const [ty, tm] = ST.ov.today.split('-').map(Number);
  let from, to;
  if (ST.view === 'month') {
    const last = new Date(ST.year, ST.month, 0).getDate();
    from = ST.year + '-' + stPad(ST.month) + '-01';
    to = ST.year + '-' + stPad(ST.month) + '-' + stPad(last);
  } else {
    from = ST.year + '-01-01';
    to = ST.year + '-12-31';
  }
  let j;
  try {
    j = await api('/study/calendar?from=' + from + '&to=' + to);
  } catch (e) {
    toast('日历读取失败：' + e.message);
    return;
  }
  ST.days = {};
  (j.days || []).forEach(d => { ST.days[d.day] = d; });
  if (ST.view === 'month') {
    $('st-cal-title').textContent = ST.year + ' 年 ' + ST.month + ' 月';
    $('st-cal-total').textContent = '本月 ' + stFmt(j.total_seconds);
    stRenderMonth();
    $('st-next').disabled = ST.year > ty || (ST.year === ty && ST.month >= tm);
  } else {
    $('st-cal-title').textContent = ST.year + ' 年';
    $('st-cal-total').textContent = '全年 ' + stFmt(j.total_seconds);
    stRenderYear();
    $('st-next').disabled = ST.year >= ty;
  }
  $('st-prev').disabled = false;
}

function stRenderMonth() {
  const y = ST.year, m = ST.month;
  const padN = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const days = new Date(y, m, 0).getDate();
  const today = ST.ov.today;
  let html = '<div class="st-mhead">' + ['一', '二', '三', '四', '五', '六', '日'].map(x => '<span>' + x + '</span>').join('') + '</div><div class="st-mgrid">';
  for (let i = 0; i < padN; i++) html += '<div></div>';
  for (let d = 1; d <= days; d++) {
    const key = y + '-' + stPad(m) + '-' + stPad(d);
    const rec = ST.days[key];
    const total = rec ? rec.total_seconds : 0;
    const lv = stLevel(total);
    const future = key > today;
    const cls = ['st-day', lv ? 'lv' + lv : '', future ? 'future' : '',
      key === today ? 'today' : '', key === ST.selected ? 'sel' : ''].filter(Boolean).join(' ');
    html += '<button class="' + cls + '" type="button" data-day="' + key + '"' + (future ? ' disabled' : '') +
      ' title="' + key + ' · ' + (total ? stFmt(total) : '未学习') + '">' +
      '<span class="n">' + d + '</span>' +
      (total ? '<span class="m">' + Math.max(1, Math.round(total / 60)) + '分</span>' : '') +
      '</button>';
  }
  html += '</div>';
  $('st-cal').innerHTML = html;
}

function stRenderYear() {
  const y = ST.year;
  const isLeap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = isLeap ? 366 : 365;
  const padN = (new Date(y, 0, 1).getDay() + 6) % 7;
  const cols = Math.ceil((padN + days) / 7);
  const today = ST.ov.today;
  let cells = '';
  for (let i = 0; i < padN; i++) cells += '<i class="st-heat-pad"></i>';
  for (let i = 0; i < days; i++) {
    const dt = new Date(y, 0, 1 + i);
    const key = y + '-' + stPad(dt.getMonth() + 1) + '-' + stPad(dt.getDate());
    const rec = ST.days[key];
    const total = rec ? rec.total_seconds : 0;
    const lv = stLevel(total);
    const cls = ['st-heat-cell', lv ? 'lv' + lv : '', key === today ? 'today' : '',
      key === ST.selected ? 'sel' : ''].filter(Boolean).join(' ');
    cells += '<button class="' + cls + '" type="button" data-day="' + key + '" title="' +
      key + ' · ' + (total ? stFmt(total) : '未学习') + '"></button>';
  }
  const labels = [];
  let lastCol = -1;
  for (let m = 0; m < 12; m++) {
    const doy = Math.round((new Date(y, m, 1) - new Date(y, 0, 1)) / 86400000);
    const col = Math.floor((padN + doy) / 7);
    if (col === lastCol) continue;
    lastCol = col;
    labels.push('<span style="grid-column:' + (col + 1) + '">' + (m + 1) + '月</span>');
  }
  $('st-cal').innerHTML = '<div class="st-heat-scroll"><div class="st-heat-inner">' +
    '<div class="st-heat-months" style="--cols:' + cols + '">' + labels.join('') + '</div>' +
    '<div class="st-heat-body"><div class="st-heat-labels">' +
    '<span style="grid-row:1">一</span><span style="grid-row:3">三</span><span style="grid-row:5">五</span>' +
    '</div><div class="st-heat" style="--cols:' + cols + '">' + cells + '</div></div>' +
    '</div></div>';
  const sc = $('st-cal').querySelector('.st-heat-scroll');
  if (sc) sc.scrollLeft = sc.scrollWidth;
}

async function stShowDay(day) {
  let j;
  try {
    j = await api('/study/day/' + day);
  } catch (e) {
    toast('读取失败：' + e.message);
    return;
  }
  ST.selected = day;
  const p = day.split('-').map(Number);
  const wd = '日一二三四五六'[new Date(p[0], p[1] - 1, p[2]).getDay()];
  const total = j.total_seconds || 0;
  const maxF = Math.max(1, ...(j.features || []).map(f => f.seconds || 0));
  let html = '<div class="card-head"><h2>' + p[1] + ' 月 ' + p[2] + ' 日 · 周' + wd +
    '</h2><button class="st-day-close" type="button">收起</button></div>';
  if (!total) {
    html += '<p class="st-day-none">这天没有学习记录。</p>';
  } else {
    html += '<div class="st-day-total">' + stFmt(total) + '<span>' + (j.goal_reached ? '当日目标已达成' : '') + '</span></div>';
    html += '<div class="st-day-split"><span>主动 <b>' + stFmt(j.active_seconds) + '</b></span><span>听力 <b>' +
      stFmt(j.listen_seconds) + '</b></span></div>';
    (j.features || []).forEach(f => {
      const w = Math.max(4, Math.round((f.seconds || 0) / maxF * 100));
      html += '<div class="st-feat"><span>' + esc(ST_FEATURE_LABEL[f.feature] || f.feature) +
        '</span><i><b style="width:' + w + '%"></b></i><em>' + stFmt(f.seconds) + '</em></div>';
    });
  }
  const card = $('st-day-card');
  card.innerHTML = html;
  card.hidden = false;
  if (ST.view === 'month') stRenderMonth(); else stRenderYear();
  card.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
}

async function stSetGoal(min) {
  if (!min) return;
  try {
    const j = await api('/study/settings', {
      method: 'PUT',
      body: JSON.stringify({ daily_goal_min: min }),
    });
    if (ST.ov) {
      ST.ov.goal_min = j.daily_goal_min;
      ST.ov.goal_seconds = j.daily_goal_min * 60;
      ST.ov.today_reached = (ST.ov.today_total || 0) >= ST.ov.goal_seconds;
      ST.goalToasted = !!ST.ov.today_reached;
      stRenderToday();
      stRenderGoals(ST.ov);
    }
    toast('每日目标已设为 ' + j.daily_goal_min + ' 分钟');
  } catch (e) {
    toast('设置失败：' + e.message);
  }
}

async function stSetView(v) {
  if (ST.view === v) return;
  ST.view = v;
  ST.selected = '';
  $('st-day-card').hidden = true;
  $('st-view-month').classList.toggle('on', v === 'month');
  $('st-view-year').classList.toggle('on', v === 'year');
  await stLoadCal();
}

async function stNav(dir) {
  if (!ST.ov) return;
  const [ty, tm] = ST.ov.today.split('-').map(Number);
  if (ST.view === 'month') {
    let y = ST.year, m = ST.month + dir;
    if (dir === 0) { y = ty; m = tm; }
    if (m < 1) { m = 12; y--; }
    if (m > 12) { m = 1; y++; }
    if (y > ty || (y === ty && m > tm)) return;
    ST.year = y; ST.month = m;
  } else {
    let y = ST.year + dir;
    if (dir === 0) y = ty;
    if (y > ty) return;
    ST.year = y;
  }
  ST.selected = '';
  $('st-day-card').hidden = true;
  await stLoadCal();
}

// ============ 查词（JMdict + AI 释义/例句）============
let DICT_ITEMS = [];
let DICT_OPEN_ID = null;   // 当前展开的 entry_id（null=无）
let DICT_DETAIL = {};      // entry_id -> 详情响应（AI 兜底词条用 0）
let DICT_LAST_Q = '';
let DICT_SEQ = 0;

const SVG_DICT_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg>';

// 卡片主词形：优先非常用/生僻标记的汉字表记；只有生僻汉字时退回假名（する 而不是 為る）
const DICT_RARE_TAGS = ['rK', 'sK', 'iK', 'oK'];
function dictHeadForm(forms) {
  const kanji = forms.filter(f => f.kind === 'k');
  const good = kanji.find(f => !(f.tags || []).some(t => DICT_RARE_TAGS.includes(t)));
  if (good) return good;
  const kana = forms.find(f => f.kind === 'r');
  if (kana && kanji.length) return kana;
  return forms[0] || {};
}

function dictWordOf(it) {
  const forms = it.forms || [];
  const k = dictHeadForm(forms);
  const readings = it.readings || [];
  const zh = (it.zh || []).filter(Boolean);
  const en = (it.glosses || []).filter(Boolean).slice(0, 3);
  return {
    surface: k.text || readings[0] || '',
    reading: readings[0] || '',
    meaning: zh.length ? zh.join('；') : en.join('; '),
  };
}

function dictDetailWord(it, d) {
  const forms = (d.forms && d.forms.length ? d.forms : it.forms) || [];
  const readings = (d.readings && d.readings.length ? d.readings : it.readings) || [];
  const k = dictHeadForm(forms);
  const senses = (d.zh && d.zh.senses) || [];
  const meaning = senses.length
    ? senses.map(s => (s.zh || []).join('、')).join('；')
    : (d.glosses || []).slice(0, 4).join('; ');
  return {
    surface: k.text || readings[0] || '',
    reading: readings[0] || '',
    meaning,
    pos: senses.length ? (senses[0].pos || '') : '',
  };
}

function dictSearch() {
  const q = $('dict-q').value.trim();
  if (!q) { $('dict-q').focus(); return; }
  DICT_LAST_Q = q;
  const seq = ++DICT_SEQ;
  const box = $('dict-results');
  $('dict-idle').hidden = true;
  $('dict-go').disabled = true;
  $('dict-mode-chip').style.display = 'none';
  DICT_OPEN_ID = null;
  box.innerHTML = '<div class="card"><div class="dict-loading"><span class="dict-spin"></span>查询中…</div></div>';
  api('/dict/search?q=' + encodeURIComponent(q)).then(r => {
    if (seq !== DICT_SEQ) return;
    DICT_ITEMS = r.items || [];
    dictRenderResults(r);
  }).catch(e => {
    if (seq !== DICT_SEQ) return;
    box.innerHTML = `<div class="card"><p class="err" style="display:block">查询失败：${esc(e.message)}</p></div>`;
  }).finally(() => { $('dict-go').disabled = false; });
}

function dictRenderResults(r) {
  const box = $('dict-results');
  box.innerHTML = '';
  $('dict-mode-chip').style.display = r.mode === 'zh' ? '' : 'none';
  if (!DICT_ITEMS.length) {
    box.innerHTML = `<div class="card dict-empty">
      <p class="hint">词典没有收录「${esc(r.query || DICT_LAST_Q)}」。</p>
      <button class="btn ghost" id="dict-fb-btn">AI 生成这个词条</button>
    </div>`;
    $('dict-fb-btn').onclick = e => dictFallback(DICT_LAST_Q, e.currentTarget);
    return;
  }
  const sum = document.createElement('div');
  sum.className = 'dict-summary';
  sum.innerHTML = `<span>「${esc(r.query || DICT_LAST_Q)}」· ${DICT_ITEMS.length} 条</span><span>点卡片看释义与例句</span>`;
  box.appendChild(sum);
  if (r.note) {
    const nt = document.createElement('p');
    nt.className = 'dict-note';
    nt.textContent = r.note;
    box.appendChild(nt);
  }
  DICT_ITEMS.forEach(it => {
    const w = dictWordOf(it);
    const card = document.createElement('div');
    card.className = 'card dict-card';
    card.dataset.id = it.entry_id;
    card.innerHTML = `
      <div class="dict-card-head">
        <div class="dict-word">
          <span class="dict-surface">${rubyWordHTML(w.surface, w.reading)}</span>
          ${w.reading && w.reading !== w.surface ? `<span class="dict-reading">${esc(w.reading)}</span>` : ''}
          <button class="dict-pron" type="button" title="播放发音" aria-label="播放发音">${SVG_SPEAK}</button>
        </div>
        <div class="dict-tags">
          ${it.common ? '<span class="dict-badge">常用</span>' : ''}
          ${it.match === 'compound' ? '<span class="dict-badge alt">原词</span>' : ''}
          ${it.match === 'base' ? '<span class="dict-badge alt">辞书形</span>' : ''}
          ${it.match === 'prefix' ? '<span class="dict-badge alt">前缀</span>' : ''}
        </div>
      </div>
      ${w.meaning ? `<div class="dict-gloss">${esc(w.meaning)}${wordOriginHTML(w.surface, w.reading)}</div>` : ''}
      <div class="dict-detail" hidden></div>`;
    card.onclick = e => {
      // composedPath：按钮内元素可能在自身 onclick 里被 markBtnBusy 换掉，
      // 事件冒上来时 e.target 已脱离 DOM，closest 会失配误收起卡片
      const path = e.composedPath ? e.composedPath() : [];
      if (path.some(n => n.nodeType === 1 && (n.tagName === 'BUTTON' || n.classList.contains('dict-detail')))) return;
      dictToggle(it, card);
    };
    const pron = card.querySelector('.dict-pron');
    pron.onclick = e => {
      e.stopPropagation();
      dictSpeak(w.surface, w.reading && w.reading !== w.surface ? w.reading : '', pron);
    };
    box.appendChild(card);
  });
}

async function dictToggle(it, card) {
  const box = card.querySelector('.dict-detail');
  if (DICT_OPEN_ID === it.entry_id) {
    DICT_OPEN_ID = null;
    card.classList.remove('open');
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  document.querySelectorAll('#dict-results .dict-card.open').forEach(c => {
    c.classList.remove('open');
    const d = c.querySelector('.dict-detail');
    d.hidden = true;
    d.innerHTML = '';
  });
  DICT_OPEN_ID = it.entry_id;
  card.classList.add('open');
  box.hidden = false;
  if (DICT_DETAIL[it.entry_id]) { dictRenderDetail(it, DICT_DETAIL[it.entry_id], box); return; }
  box.innerHTML = `<div class="dict-loading"><span class="dict-spin"></span>${
    (it.zh && it.zh.length) ? '加载释义、补例句…' : '首次打开由 AI 生成释义与例句，约 2—10 秒'}</div>`;
  try {
    const d = await api('/dict/entries/' + it.entry_id);
    DICT_DETAIL[it.entry_id] = d;
    if (DICT_OPEN_ID === it.entry_id && box.isConnected) dictRenderDetail(it, d, box);
  } catch (e) {
    if (DICT_OPEN_ID === it.entry_id && box.isConnected) {
      box.innerHTML = `<p class="err" style="display:block">加载失败：${esc(e.message)}</p>`;
    }
  }
}

function dictRenderDetail(it, d, box) {
  const word = dictDetailWord(it, d);
  const senses = (d.zh && d.zh.senses) || [];
  const examples = (d.zh && d.zh.examples) || [];
  let html = '';
  const mapO = wordOriginOf(word.surface, word.reading);
  const o = d.origin || mapO;
  if (o && !mapO) html += `<div class="dict-origin">原形 <b>${esc(wordOriginLabel(o))}</b></div>`;
  if (senses.length) {
    html += '<div class="dict-senses">' + senses.map(s =>
      `<div class="dict-sense"><span class="dict-sense-pos">${esc(s.pos || '释义')}</span><span>${esc((s.zh || []).join('、'))}</span></div>`).join('') + '</div>';
  } else {
    html += `<div class="dict-gloss">${esc(word.meaning || '暂无释义')}</div>
      <p class="hint">中文释义暂时生成失败，可稍后再试。</p>`;
  }
  if (examples.length) {
    html += '<div class="dict-examples"><div class="usage-head">例句</div>' + examples.map((ex, i) => `
      <div class="dict-ex" data-i="${i}">
        <button class="dict-ex-play" title="播放例句">${SVG_DICT_PLAY}</button>
        <div class="dict-ex-main">
          <div class="dict-ex-jp">${rubyHTML(ex.ruby) || esc(ex.jp)}</div>
          <div class="dict-ex-zh">${esc(ex.zh || '')}</div>
        </div>
      </div>`).join('') + '</div>';
  } else if (senses.length) {
    const why = d.gen === 'quota' ? '今天的例句生成次数已用完，明天再试。'
      : d.gen === 'unavailable' ? 'AI 例句服务暂不可用。'
      : '例句生成失败。';
    html += `<div class="dict-ex-miss">
      <p class="hint">${why}</p>
      <button class="btn ghost dict-regen-btn" type="button">重新生成例句</button>
    </div>`;
  }
  html += `<div class="dict-actions">
    <button class="btn ghost dict-add-btn">＋ 加入生词本</button>
  </div>
  <div class="dict-dirpop" hidden></div>`;
  box.innerHTML = html;

  box.querySelectorAll('.dict-ex-play').forEach((btn, i) => {
    btn.onclick = e => { e.stopPropagation(); dictSpeak(examples[i].jp, '', e.currentTarget); };
  });
  const regen = box.querySelector('.dict-regen-btn');
  if (regen) regen.onclick = e => { e.stopPropagation(); dictRegenExamples(it, box, regen); };
  const pop = box.querySelector('.dict-dirpop');
  box.querySelector('.dict-add-btn').onclick = e => { e.stopPropagation(); dictPickDir(e.currentTarget, pop, word); };
}

// dictRegenExamples 绕过前端缓存重新请求详情，让后端再补一次例句。
async function dictRegenExamples(it, box, btn) {
  if (btn.disabled) return;
  const old = btn.textContent;
  btn.disabled = true;
  btn.textContent = '生成中…';
  delete DICT_DETAIL[it.entry_id];
  try {
    const d = await api('/dict/entries/' + it.entry_id);
    if (box.isConnected && !box.hidden) {
      DICT_DETAIL[it.entry_id] = d;
      dictRenderDetail(it, d, box);
    }
  } catch (e) {
    if (box.isConnected) {
      btn.disabled = false;
      btn.textContent = old;
      toast('重新生成失败：' + ((e && e.message) || '请稍后再试'));
    }
  }
}

function dictAudioKey(text, reading) { return 'dict:' + text + '|' + String(reading || ''); }

async function dictAudioBlobURL(text, reading, signal) {
  const key = dictAudioKey(text, reading);
  const hit = await idbGet(key);
  if (hit && hit.blob && hit.blob.size >= 1024) { idbTouch(key); return URL.createObjectURL(hit.blob); }
  let url = '/api/v1/dict/audio?text=' + encodeURIComponent(text);
  if (reading) url += '&reading=' + encodeURIComponent(reading);
  const r = await fetchAuth(url, { signal });
  if (!r.ok) throw new Error(await audioErrMsg(r));
  const blob = await r.blob();
  idbPut(key, blob);
  return URL.createObjectURL(blob);
}

function dictSpeak(text, reading, btn, retry) {
  if (!text) return;
  return playWordAudio(btn, signal => dictAudioBlobURL(text, reading, signal), {
    prefix: '发音失败：', cacheKey: dictAudioKey(text, reading),
    retry: !retry && (() => dictSpeak(text, reading, btn, true)),
  });
}

async function dictFallback(q, btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = 'AI 生成中，约 5—15 秒…';
  try {
    const r = await api('/dict/fallback?q=' + encodeURIComponent(q));
    if (!r.valid) {
      toast('AI 判断这不是可解释的日语词');
      btn.disabled = false; btn.textContent = old;
      return;
    }
    const zhSenses = (r.zh && r.zh.senses) || [];
    const item = {
      entry_id: 0, q: r.q,
      forms: [{ text: r.surface || r.q, kind: 'k' }],
      readings: r.reading ? [r.reading] : [],
      common: false, pos: [], glosses: [], match: 'ai',
      zh: zhSenses.flatMap(s => s.zh || []),
    };
    DICT_DETAIL[0] = {
      entry_id: 0, forms: item.forms, readings: item.readings,
      common: false, pos: [], glosses: [], zh: r.zh, origin: r.origin, cached: r.cached,
    };
    DICT_ITEMS = [item];
    dictRenderResults({ query: r.q, mode: 'jp', items: [item] });
    const card = $('dict-results').querySelector('.dict-card');
    if (card) dictToggle(item, card);
  } catch (e) {
    toast('生成失败：' + e.message);
    btn.disabled = false; btn.textContent = old;
  }
}

// dictPickDir 目录选择面板：贴在「加入生词本」下方，记住上次目录
async function dictPickDir(btn, pop, word) {
  if (!pop.hidden) { pop.hidden = true; return; }
  if (!word.reading) { toast('这个词没有读音，暂不能加入生词本'); return; }
  pop.hidden = false;
  pop.innerHTML = '<div class="dict-loading"><span class="dict-spin"></span>读取生词本…</div>';
  try {
    const list = (await api('/notebooks')).items || [];
    const groups = await Promise.all(list.map(async nb => ({
      nb, dirs: ((await api('/notebooks/' + nb.id + '/tree')).dirs || []),
    })));
    dictRenderDirPop(pop, word, groups);
  } catch (e) {
    pop.innerHTML = `<p class="err" style="display:block">读取失败：${esc(e.message)}</p>`;
  }
}

function dictRenderDirPop(pop, word, groups) {
  const last = localStorage.getItem('ts_nb_dir');
  const hasDir = groups.some(g => g.dirs.length);
  if (!hasDir) {
    pop.innerHTML = '<div class="dict-pickempty">还没有生词本目录，先去「生词本」建一个吧</div>';
    return;
  }
  let html = '<div class="dict-dirpop-head">加入生词本</div>';
  groups.forEach(g => {
    if (!g.dirs.length) return;
    const byId = {}, kids = {};
    g.dirs.forEach(d => { byId[d.id] = d; (kids[d.parent_id || ''] = kids[d.parent_id || ''] || []).push(d); });
    html += `<div class="dict-dir-grp">${esc(g.nb.name)}</div>`;
    // 接口是平铺返回，这里按父子关系做先序展开，子目录紧跟父目录
    const ordered = [];
    const walk = (pid, depth) => {
      (kids[pid] || []).forEach(d => { ordered.push({ d, depth }); if (depth < 8) walk(d.id, depth + 1); });
    };
    walk('', 0);
    g.dirs.forEach(d => { if (!byId[d.parent_id] && d.parent_id) ordered.push({ d, depth: 0 }); }); // 孤儿目录兜底
    ordered.forEach(({ d, depth }) => {
      html += `<button class="dict-dir${d.id === last ? ' on' : ''}" data-dir="${escAttr(d.id)}" style="padding-left:${8 + depth * 14}px">
        <span class="nm">${esc(d.name)}</span><span class="ct">${d.word_count || 0}</span></button>`;
    });
  });
  pop.innerHTML = html;
  pop.querySelectorAll('.dict-dir').forEach(b => {
    b.onclick = e => { e.stopPropagation(); dictAddTo(b.dataset.dir, word, pop, b); };
  });
}

async function dictAddTo(dirId, word, pop, btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    const r = await api('/notebooks/dir/' + dirId + '/words', {
      method: 'POST',
      body: JSON.stringify({ surface: word.surface, reading: word.reading, meaning: word.meaning, pos: word.pos || '' }),
    });
    localStorage.setItem('ts_nb_dir', dirId);
    pop.hidden = true;
    const addBtn = pop.parentElement.querySelector('.dict-add-btn');
    if (addBtn) { addBtn.textContent = '✓ 已在生词本'; addBtn.disabled = true; }
    toast(r.added ? `已加入生词本：${word.surface}` : `已在生词本：${word.surface}`);
  } catch (e) {
    btn.disabled = false;
    toast('加入失败：' + e.message);
  }
}

// ============ 启动 ============
// 原内联 onclick/oninput 全部改为绑定（CSP 禁内联脚本）
$('nav-back').onclick = goBack;
$('nav-home').onclick = goHome;
$('logout-btn').onclick = doLogout;
bindAuth();
$('home-main-btn').onclick = () => go('create');
$('home-new-btn').onclick = () => go('create');
$('review-btn').onclick = goReview;
$('ws-due-btn').onclick = () => goWordStudy('due');
$('ws-new-btn').onclick = () => goWordStudy('new');
$('lib-link').onclick = (e) => { e.preventDefault(); goLibrary(); };
for (const [key, open] of Object.entries({ nb: goNotebook, rec: goRecite, gra: goGrammar, pb: () => go('picturebook') })) {
  $('home-' + key + '-btn').onclick = open;
  document.querySelector(`[data-shortcut="${key}"]`).onclick = open;
}
$('home-nbres-btn').onclick = goNbres;
$('nav-study').onclick = goStudy;
$('nav-dict').onclick = () => go('dict');
$('nav-knowledge').onclick = goKnowledge;
$('kn-go').onclick = knSearch;
onInputKeys($('kn-q'), knSearch);
$('kn-chips').addEventListener('click', e => {
  const b = e.target.closest('[data-q]');
  if (b) knChip(b.dataset.q);
});
$('dict-go').onclick = dictSearch;
onInputKeys($('dict-q'), dictSearch);
$('dict-chips').addEventListener('click', e => {
  const b = e.target.closest('[data-q]');
  if (!b) return;
  $('dict-q').value = b.dataset.q;
  dictSearch();
});
$('st-view-month').onclick = () => stSetView('month');
$('st-view-year').onclick = () => stSetView('year');
$('st-prev').onclick = () => stNav(-1);
$('st-next').onclick = () => stNav(1);
$('st-today').onclick = () => stNav(0);
$('st-goals').addEventListener('click', e => {
  const b = e.target.closest('.st-goal');
  if (b) stSetGoal(parseInt(b.dataset.min, 10));
});
$('st-cal').addEventListener('click', e => {
  const b = e.target.closest('[data-day]');
  if (b && !b.disabled) stShowDay(b.dataset.day);
});
$('st-day-card').addEventListener('click', e => {
  if (!e.target.closest('.st-day-close')) return;
  $('st-day-card').hidden = true;
  ST.selected = '';
  if (ST.view === 'month') stRenderMonth(); else stRenderYear();
});
$('cache-clear-btn').onclick = clearAudioCache;
$('mode-full').onclick = () => pickGenMode('full');
$('mode-phrases').onclick = () => pickGenMode('phrases');
$('submit-words-btn').onclick = submitWords;
$('open-picker-btn').onclick = openWordPicker;
$('fill-sample-btn').onclick = fillSample;
$('gen-retry').onclick = submitWords;
$('gen-back').onclick = goBack;
$('md-normal').onclick = () => { switchView('material'); setMode('normal'); };
$('md-blind').onclick = () => setMode('blind');
$('md-zh').onclick = () => setMode('zh');
$('md-rt').onclick = toggleRT;
$('md-fav').onclick = () => switchView('fav');
$('vw-words').onclick = () => switchView('words');
$('vw-phrases').onclick = () => switchView('phrases');
$('vw-full').onclick = () => switchView('material');
$('play-all-btn').onclick = playAll;
$('tts-btn').onclick = genAllAudio;
$('lib-search').oninput = e => libSearch(e.target.value);
$('picker-search').oninput = e => pickerSearch(e.target.value);
$('picker-ok').onclick = pickerConfirm;
$('picker-cancel-btn').onclick = closePicker;
$('ai-send').onclick = aiSend;
$('nb-strip').onclick = () => {
  if (CUR_SCREEN !== 'notebook') return; // 「训」已切到训练场，不再展开目录
  if (!$('nbp-panel').hidden) { closeNbPicker(); return; }
  openNbPicker('mine');
};
$('nbp-new-dir').onclick = (e) => { e.stopPropagation(); nbNewStart('dir', null); };
// 本名下拉框常驻横条：切换即换本，别让它冒泡去开/收目录面板
$('nbp-nb').onclick = (e) => e.stopPropagation();
$('nbp-nb').onchange = () => nbSwitchTo($('nbp-nb').value);
$('nb-tab-mine').onclick = (e) => { e.stopPropagation(); if (NB_SHARE) goNotebook(); else openNbPicker('mine'); };
$('nb-tab-fav').onclick = (e) => { e.stopPropagation(); if (NB_SHARE) openNbPicker('share'); else openNbPicker('fav'); };
$('nb-tab-add').onclick = (e) => { e.stopPropagation(); if (NB_SHARE) { nbLeaveShare(); return; } openNbPicker('mine'); nbNewStart('nb'); };
$('nb-share-btn').onclick = (e) => { e.stopPropagation(); nbShareOpen(); };
// 更多菜单：点按钮开合；点外部或点菜单项后收起（键盘说明项例外，展开行内提示）
$('nb-more-btn').onclick = (e) => { e.stopPropagation(); const m = $('nb-more-menu'); m.hidden = !m.hidden; };
document.addEventListener('click', (e) => {
  if (!e.target.closest || !e.target.closest('.nb-more-wrap')) {
    $('nb-more-menu').hidden = true;
    $('nb-kbd-btn').classList.remove('tip-open');
  }
});
$('nb-more-menu').addEventListener('click', (e) => {
  const it = e.target.closest('.nb-more-item');
  if (!it || it.id === 'nb-kbd-btn') return;
  setTimeout(() => { $('nb-more-menu').hidden = true; }, 0);
}, true);
$('nb-share-back').onclick = (e) => { e.stopPropagation(); nbLeaveShare(); };
$('nb-play-all').onclick = (e) => { e.stopPropagation(); nbPlayStart(); };
$('nb-kbd-btn').onclick = (e) => {
  e.stopPropagation(); // 横条点击会开选择面板，需阻断
  $('nb-kbd-btn').classList.toggle('tip-open');
};
document.addEventListener('click', e => {
  if (!e.target.closest || !e.target.closest('#nb-kbd-btn')) $('nb-kbd-btn').classList.remove('tip-open');
});
$('nb-play-cfg').onclick = (e) => { e.stopPropagation(); openNbCfg(); };
$('nb-copy-btn').onclick = (e) => { e.stopPropagation(); nbCopyAll(); };
$('nb-export-btn').onclick = (e) => { e.stopPropagation(); nbExportAll(); };
$('nb-feed-btn').onclick = (e) => { e.stopPropagation(); wsfeedOpen(); };
$('nb-test-btn').onclick = (e) => { e.stopPropagation(); nbStartTest(); };
$('nb-train-btn').onclick = (e) => {
  e.stopPropagation();
  if (!NB_CURDIR) { toast('先选择一个目录'); return; }
  goTraining();
};
$('nb-gra-btn').onclick = (e) => {
  e.stopPropagation();
  const no = nbGrammarLessonNo();
  if (no) openGrammarLesson(no);
};

// ---- 课文本 ----
$('gra-list').addEventListener('click', e => {
  const cp = e.target.closest('.gra-copy');
  if (cp) { e.stopPropagation(); copyGraLesson(parseInt(cp.dataset.no, 10), cp); return; }
  const tst = e.target.closest('.gra-test');
  if (tst) { e.stopPropagation(); startGraQuiz({ lesson: parseInt(tst.dataset.no, 10) }); return; }
  const el = e.target.closest('.gra-item');
  if (el) openGrammarLesson(parseInt(el.dataset.no, 10));
});
$('gra-list').addEventListener('keydown', e => {
  if (skipShortcut(e)) return;
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest('.gra-item');
  if (!el || e.target.closest('.gra-copy') || e.target.closest('.gra-test')) return;
  e.preventDefault();
  openGrammarLesson(parseInt(el.dataset.no, 10));
});
$('gra-quiz-random').onclick = () => startGraQuiz({});
$('gra-back-list').onclick = goGrammar;
$('gra-books').addEventListener('click', e => {
  const b = e.target.closest('.gra-book');
  if (b) setGrammarBook(b.dataset.book);
});
renderGraBooks();
document.querySelectorAll('#rec-modes button').forEach(b => {
  b.onclick = () => setRecMode(b.dataset.mode);
});
$('rec-play').onclick = recToggle;
$('rec-prev').onclick = recPrev;
$('rec-next').onclick = recNext;
$('rec-repeat').onclick = () => { if (REC) recPlayAt(REC_IDX, REC_MODE === 'listen'); };
$('rec-rate').value = String(REC_RATE);
$('rec-rate').onchange = e => {
  REC_RATE = parseFloat(e.target.value) || 1;
  localStorage.setItem('ts_rec_rate', String(REC_RATE));
  if (REC_AUDIO) REC_AUDIO.playbackRate = REC_RATE;
};
$('rec-loop-btn').onclick = openRecLoop;
$('rec-loop-save').onclick = saveRecLoop;
$('rec-loop-cancel').onclick = () => { $('rec-loop-mask').style.display = 'none'; };
$('rec-loop-mask').onclick = e => { if (e.target.id === 'rec-loop-mask') $('rec-loop-mask').style.display = 'none'; };
recUpdateLoopBtn();
$('rec-pip').onclick = () => pipOpen('rec');
$('rec-list').addEventListener('click', e => {
  const el = e.target.closest('.rec-item');
  if (el) openRec(el.dataset.id);
});
$('rec-tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]');
  if (b) setRecTab(b.dataset.tab);
});
$('home-train-btn') && ($('home-train-btn').onclick = goTraining);
$('lis-list').addEventListener('click', e => {
  const el = e.target.closest('.rec-item');
  if (el) openListen(el.dataset.id);
});
$('rec-lines').addEventListener('click', e => {
  const play = e.target.closest('.rec-line-play');
  if (play && REC) {
    recPlayAt(+play.dataset.idx, false);
    return;
  }
  const ask = e.target.closest('.rec-ai');
  if (ask && REC) {
    openAiAskRecLine(REC.lines[+ask.dataset.idx], +ask.dataset.idx);
    return;
  }
  const el = e.target.closest('.rec-line');
  if (!el || !REC) return;
  recPlayAt(+el.dataset.idx, REC_MODE === 'listen');
});
addEventListener('wheel', () => { if (CUR_SCREEN === 'recite-play') REC_FOLLOW = false; }, { passive: true });
addEventListener('touchmove', () => { if (CUR_SCREEN === 'recite-play') REC_FOLLOW = false; }, { passive: true });
document.addEventListener('keydown', e => {
  if (CUR_SCREEN !== 'recite-play' || !REC || REC_MODE !== 'read') return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (skipShortcut(e)) return;
  const t = e.target;
  if (e.key === ' ' || e.code === 'Space') {
    if (t && t.closest && t.closest('button, a, [role="button"]')) return;
    e.preventDefault();
    recToggle();
    return;
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (REC_IDX < REC.lines.length - 1) recPlayAt(REC_IDX + 1, false);
  }
});

// ---- 线上 nginx 的 CSP 是 script-src 'self'：内联 onclick/ontoggle 一律被拦（2026-11-06 实锤），
// 渲染模板只写 data-act/data-arg，这里统一委托绑定 ----
document.addEventListener('click', (e) => {
  const el = e.target.closest ? e.target.closest('[data-act]') : null;
  if (!el) return;
  const arg = el.dataset.arg || '';
  switch (el.dataset.act) {
    case 'gen-phrases': genPhrases(); break;
    case 'gen-full': genFull(); break;
    case 'quiz-back': go('grammar'); break;
    case 'quiz-gra': if (arg) openGrammarLesson(parseInt(arg, 10)); break;
    case 'rv-play': reviewPlayAudio(); break;
    case 'rv-reveal': reviewReveal(); break;
    case 'rv-fail': reviewResult('fail'); break;
    case 'rv-pass': reviewResult('pass'); break;
    case 'rv-master': reviewMaster(); break;
    case 'home': goHome(); break;
    case 'ws-seg': wsSetMode(arg); break;
    case 'ws-sent': wsPlayQuizSent(el); break;
    case 'ws-speak': wsSpeakWord(arg, el, false, el.dataset.ver); break;
    case 'ws-type': wsTypeConfirm(); break;
    case 'ws-flip': wsFlip(); break;
    case 'ws-fail': wsResult('fail'); break;
    case 'ws-pass': wsResult('pass'); break;
    case 'ws-next': wsNext(); break;
    case 'ws-retry-wrong': wsRetryWrong(); break;
    case 'ws-quit': wsQuit(); break;
    case 'ws-oral': wsOral(); break;
    case 'ws-hook': wsLoadHook(WS_ITEMS[WS_IDX], true); break;
  }
});
// toggle 事件不冒泡：捕获阶段记"用过语境提示"
document.addEventListener('toggle', (e) => {
  const d = e.target;
  if (d && d.classList && d.classList.contains('ws-hint') && d.open) WS_HINT_USED = true;
}, true);
$('nb-now-stop').onclick = () => nbPlayStop();
$('nb-now-pip').onclick = () => pipOpen('nb');
$('nb-now-cfg').onclick = (e) => { e.stopPropagation(); openNbCfg(); };
$('nb-now-pause').onclick = nbPlayPause;
$('lpod-pip').hidden = !PIP_OK;
if (!PIP_OK) { $('nb-now-pip').hidden = true; $('rec-pip').hidden = true; }
// 生词库键盘唯一入口：按"原声面板是否打开 + 当前模式"分派。
// 面板打开时 ←/→ 归原声，空格按模式（clips 切原声 / play 暂停继续全播）；↑/↓ 始终归全播跳词句。
document.addEventListener('keydown', e => {
  if (CUR_SCREEN !== 'notebook') return;
  if (typeof L16Pod !== 'undefined' && L16Pod.isSheetOpen()) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (skipShortcut(e)) return;
  if (['picker-mask', 'nb-cfg-mask', 'nb-new-mask'].some(id => $(id) && getComputedStyle($(id)).display !== 'none')) return;

  if (NB_CLIPS_CTL && !NB_CLIPS_CTL.alive()) nbClipsClear();
  if (NB_CLIPS_CTL) {
    const space = e.key === ' ' || e.key === 'Spacebar';
    const panelKey = space || e.key === 'ArrowRight' || e.key === 'ArrowLeft';
    if (panelKey && e.repeat) return; // 按住不重复切原声；↑/↓ 的连跳不受影响
    if (e.key === 'ArrowRight') { e.preventDefault(); NB_CLIPS_CTL.step(1); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); NB_CLIPS_CTL.step(-1); return; }
    if (space) {
      if (PL && NB_CLIPS_MODE === 'play') { nbPlayToggle(e); return; }
      e.preventDefault();
      NB_CLIPS_CTL.toggle();
      return;
    }
  }
  if (!PL) return;
  const step = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1
    : (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -1 : 0;
  if (step) { if (nbPlaySkip(step)) e.preventDefault(); return; }
  if (e.key === ' ' || e.key === 'Spacebar') nbPlayToggle(e);
});

function nbPlayToggle(e) {
  if (e.repeat) return;
  const t = e.target;
  if (t && t.closest && t.closest('button, a, [role="button"]')) return; // 焦点在按钮上时留给原生空格激活
  nbPlayPause();
  e.preventDefault();
}
$('pod-btn').onclick = () => podOpen('lesson', LESSON && LESSON.lesson && LESSON.lesson.id, null);
$('nb-pod-btn').onclick = (e) => {
  e.stopPropagation(); // 横条点击会开选择面板，需阻断
  if (!NB_CURDIR) { toast('先选择目录'); return; }
  podOpen('dir', NB_CURDIR, $('pod-slot-nb'));
};
// 本课播客（预生成音频）：按钮由 renderNbStrip 按清单显隐
$('nb-lpod-btn').onclick = (e) => {
  e.stopPropagation();
  const no = nbGrammarLessonNo();
  if (!no) return;
  lpodOpen('word', no, $('lpod-slot-nb'));
};
$('lpod-play').onclick = lpodPlayToggle;
$('lpod-back10').onclick = () => lpodNudge(-10);
$('lpod-fwd10').onclick = () => lpodNudge(10);
$('lpod-pip').onclick = () => pipOpen('lpod');
$('lpod-close').onclick = lpodClose;
lpodRateSync();
$('lpod-rate').onchange = (e) => {
  const v = parseFloat(e.target.value);
  LPOD_RATE = LPOD_RATES.includes(v) ? v : 1;
  localStorage.setItem('ts_lpod_rate', String(LPOD_RATE));
  lpodRateSync();
  if (LPOD) lpodApplyRate(LPOD.audio);
};
{
  const a = $('lpod-audio');
  const setLpodPlaying = (on) => {
    const b = $('lpod-play');
    b.classList.toggle('playing', on);
    b.title = on ? '暂停' : '播放';
    b.setAttribute('aria-label', on ? '暂停' : '播放');
  };
  a.addEventListener('play', () => setLpodPlaying(true));
  a.addEventListener('pause', () => setLpodPlaying(false));
  a.addEventListener('ended', () => setLpodPlaying(false));
  a.addEventListener('timeupdate', lpodTick);
  a.addEventListener('loadedmetadata', lpodTick);
  a.addEventListener('error', () => { if (LPOD) $('lpod-time').textContent = '音频加载失败'; });
  const seek = $('lpod-seek');
  seek.addEventListener('pointerdown', () => { if (LPOD) LPOD.seeking = true; });
  const endSeek = () => { if (LPOD && LPOD.seeking) { LPOD.seeking = false; lpodTick(); } };
  addEventListener('pointerup', endSeek);
  addEventListener('pointercancel', endSeek);
  seek.addEventListener('input', (e) => {
    const v = Number(e.target.value);
    e.target.style.setProperty('--fill', (v / 10) + '%');
    if (!LPOD) return;
    const audio = LPOD.audio;
    if (isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = audio.duration * (v / 1000);
    }
  });
}
$('pod-close').onclick = closePodcast;
$('pod-gen').onclick = podGenerate;
$('pod-play').onclick = () => { if (POD) podPlay(POD.audio.paused); };
$('pod-rate').onchange = e => {
  const v = parseFloat(e.target.value);
  localStorage.setItem('ts_pod_rate', String(v));
  if (POD && POD.audio) POD.audio.playbackRate = v;
};
// 用户主动滚动/触摸滑动后停止自动跟随；程序滚动期间（autoScrolling）续期静默窗口，不误判
addEventListener('wheel', () => { userScrolled(); podUserScrolled(); }, { passive: true });
addEventListener('touchmove', () => { userScrolled(); podUserScrolled(); }, { passive: true });
addEventListener('scroll', () => {
  if (!PL) return;
  if (PL.autoScrolling) {
    if (Date.now() < autoScrollDeadline) { armAutoScrollEnd(); return; }
    PL.autoScrolling = false;
  }
  PL.follow = false;
}, { passive: true });
// 播客字幕列表是内层滚动容器（scroll 不冒泡到 window），单独挂
$('pod-list').addEventListener('scroll', () => {
  if (!POD) return;
  if (POD.autoScrolling) {
    if (Date.now() < podAutoDeadline) { podBeginAutoScroll(); return; }
    POD.autoScrolling = false;
  }
  POD.follow = false;
}, { passive: true });
$('cfg-save').onclick = saveNbCfg;
$('cfg-cancel').onclick = () => { $('nb-cfg-mask').style.display = 'none'; };
$('nb-cfg-mask').addEventListener('click', e => {
  if (e.target === $('nb-cfg-mask')) $('nb-cfg-mask').style.display = 'none';
});
$('nb-new-mask').addEventListener('click', e => {
  if (e.target === $('nb-new-mask')) nbNewCancel();
});
addEventListener('keydown', e => {
  if (skipShortcut(e)) return;
  if (e.key === 'Escape' && $('nb-new-mask').style.display !== 'none') {
    e.preventDefault();
    nbNewCancel();
  }
});
onInputKeys($('ai-q'), aiSend);
// ============ 刷视频（影视原声 + 字幕卡片流） ============
// 一滑一条原声片段：滑到就播，日文字幕高亮目标词 + 中文译文；只磨耳朵，不动背词进度。
const WSF = {
  dirId: '', dirName: '', items: [], idx: 0, unlocked: false,
  pending: 0, missing: 0, words: 0, withClips: 0,
  busy: false, pollTimer: 0, scrollRAF: 0, lastSeg: '',
  wordStarts: [], swipeSuppress: 0,
  lastScrollAt: 0, lastTouchAt: 0, playTimer: 0, resumeOnShow: false, vpAnchor: -1, jumpAnim: null,
};

// 每条卡片的稳定身份，重建时按它找回来，避免「按序号」错位
function wsfSegKey(it) { return it ? (it.word_id + '|' + it.segment_id) : ''; }

// 上次看到的位置：{i, seg}；兼容老的纯数字格式
function wsfSavedPos() {
  try {
    const raw = localStorage.getItem(wsfKey()) || '';
    if (raw.charAt(0) === '{') {
      const o = JSON.parse(raw);
      return { i: o.i | 0, seg: o.seg || '' };
    }
    const i = parseInt(raw, 10) || 0;
    return { i: i > 0 ? i : 0, seg: '' };
  } catch (e) { return { i: 0, seg: '' }; }
}

// 卡片在滚动内容里的像素位置（不依赖 clientHeight，视口高度变化后依然正确）
function wsfCardOffset(card, sc) {
  sc = sc || $('wsfeed-scroll');
  return card.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
}

function wsfKey() { return 'ts_wsfeed_' + WSF.dirId; }

// 字幕逐词注音：服务端按选句分词给 ruby（[[词面, 平假名读音|null]]），
// 目标词高亮按 rune 偏移切（避免 UTF-16 代理对切错）；无注音数据时回落纯文本高亮。
function wsfJaHTML(c) {
  const text = c.text_ja || '';
  const start = c.match_start, end = c.match_end;
  const rs = Array.from(text);
  const ok = start >= 0 && end > start && end <= rs.length;
  let rt = Array.isArray(c.ruby) ? c.ruby : null;
  if (rt) {
    let total = 0;
    for (const t of rt) total += Array.from((t && t[0]) || '').length;
    if (total !== rs.length) rt = null;
  }
  if (!rt || !rt.length) {
    if (!ok) return esc(text);
    return esc(rs.slice(0, start).join('')) +
      '<mark>' + esc(rs.slice(start, end).join('')) + '</mark>' +
      esc(rs.slice(end).join(''));
  }
  let off = 0, html = '', first = true, numRun = false;
  for (const t of rt) {
    const w = (t && t[0]) || '', r = (t && t[1]) || '';
    const ws = Array.from(w), n = ws.length;
    const inner = rubyWordHTML(w, r);
    const inB = Math.max(off, start), inE = Math.min(off + n, ok ? end : 0);
    let tok, marked = false;
    if (ok && inB < inE) {
      marked = true;
      if (inB === off && inE === off + n) {
        tok = '<mark>' + inner + '</mark>';
      } else {
        // 注音 token 与高亮边界错位时优先保证高亮精确（数据正常时不会走到）
        tok = esc(ws.slice(0, inB - off).join('')) +
          '<mark>' + esc(ws.slice(inB - off, inE - off).join('')) + '</mark>' +
          esc(ws.slice(inE - off).join(''));
      }
    } else {
      tok = inner;
    }
    // 分词辅助：非标点词包一层，词间空隙 + 淡下划线；数字＋量词连排不加缝
    // data-q 是辞书形（行っ → 行く），点词查词优先用它，缺省回落词面
    if (w && !recIsPunct(w)) {
      const join = !first && numRun && (isNumTok(w) || isCounterTok(w));
      const cls = 'wseg' + (first ? ' wseg-first' : '') +
        (join ? ' wseg-join' : '') + (marked ? ' wseg-mark' : '');
      const base = (t && t[2]) || '';
      const attrs = ' data-s="' + escAttr(w) + '"' +
        (base && base !== w ? ' data-q="' + escAttr(base) + '"' : '');
      html += '<span class="' + cls + '"' + attrs + '>' + tok + '</span>';
      first = false;
      numRun = keepsNumRun(w);
    } else {
      html += tok;
      numRun = false;
    }
    off += n;
  }
  return html;
}

function wsfCardHTML(c, i) {
  return `<section class="wscard" data-i="${i}" data-seg="${escAttr(c.segment_id)}" data-video="${escAttr(c.video_url)}">
    ${c.image_url ? `<div class="wscard-bg" style="background-image:url('${escAttr(c.image_url)}')"></div>` : ''}
    <video playsinline webkit-playsinline x5-playsinline loop preload="none"${c.image_url ? ` poster="${escAttr(c.image_url)}"` : ''}></video>
    <div class="wscard-shade"></div>
    <div class="wscard-word">${esc(c.surface)}${c.reading ? `<span>${esc(c.reading)}</span>` : ''}<em>${c.clip_index}/${c.clip_total}</em></div>
    <div class="wscard-subs">
      <p class="wscard-ja">${wsfJaHTML(c)}</p>
      ${c.text_zh ? `<p class="wscard-zh">${esc(c.text_zh)}</p>` : ''}
      <button class="wscard-ai" type="button" title="就这句原声问 AI">问AI</button>
    </div>
    <div class="wscard-paused">
      <svg class="wscard-i-play" viewBox="0 0 24 24"><path d="M9 5.7v12.6L19.4 12z" fill="currentColor"/></svg>
      <svg class="wscard-i-pause" viewBox="0 0 24 24"><rect x="6" y="4.5" width="4.2" height="15" rx="1.6" fill="currentColor"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.6" fill="currentColor"/></svg>
    </div>
  </section>`;
}

async function wsfeedOpen() {
  if (!NB_CURDIR || NB_SHARE || !$('wsfeed').hidden) return;
  try { stopPlay(); } catch (e) {}
  try { nbPlayStop(); } catch (e) {}
  try { clipStopAll(); } catch (e) {}
  try { lpodStop(true); } catch (e) {}
  try { podStopAudio(); } catch (e) {}
  WSF.dirId = NB_CURDIR;
  WSF.dirName = nbDirPath(NB_CURDIR) || '本课';
  WSF.items = []; WSF.idx = 0; WSF.unlocked = false; WSF.busy = false;
  WSF.pending = 0; WSF.missing = 0; WSF.words = 0; WSF.withClips = 0;
  WSF.lastSeg = '';
  $('wsfeed-gate-title').textContent = WSF.dirName;
  $('wsfeed-gate-sub').textContent = '加载中…';
  $('wsfeed-start').disabled = true;
  $('wsfeed-gate').hidden = false;
  $('wsfeed-empty').hidden = true;
  $('wsfeed-crumb').textContent = '';
  $('wsfeed-more').hidden = true;
  $('wsfeed').hidden = false;
  $('wsfeed-scroll').classList.add('locked');
  $('wsfeed-scroll').scrollTop = 0;
  document.body.classList.add('wsfeed-on');
  await wsfLoad(false);
}

async function wsfLoad(resume) {
  const dirId = WSF.dirId;
  if (!dirId) return;
  // 手势/惯性/换词动画中不重建卡片，落定后再拉，避免脚下换片
  if (resume && (wsfTouch || WSF.jumpAnim || Date.now() - WSF.lastScrollAt < 500)) {
    if (WSF.pollTimer) clearTimeout(WSF.pollTimer);
    WSF.pollTimer = setTimeout(() => wsfLoad(true), 800);
    return;
  }
  const oldItems = WSF.items;
  const anchor = resume ? (WSF.lastSeg || wsfSegKey(oldItems[WSF.idx])) : '';
  WSF.lastSeg = '';
  try {
    const r = await api('/notebooks/dir/' + dirId + '/feed', requests.begin('word-feed'));
    if (WSF.dirId !== dirId || $('wsfeed').hidden) return; // 加载期间切走/关掉了
    const items = r.items || [];
    const same = resume && items.length === oldItems.length &&
      items.every((x, k) => wsfSegKey(x) === wsfSegKey(oldItems[k]));
    WSF.items = items;
    WSF.pending = r.pending || 0;
    WSF.missing = r.missing || 0;
    WSF.words = r.words || 0;
    WSF.withClips = r.with_clips || 0;
    if (same) { wsfUpdateMore(); return; } // 没新片就只更新状态，不动画面
    WSF.lastSeg = anchor;
    wsfRender(resume);
  } catch (e) {
    if (e.name === 'AbortError' || WSF.dirId !== dirId || $('wsfeed').hidden) return;
    $('wsfeed-gate-sub').textContent = '加载失败：' + e.message;
    $('wsfeed-start').disabled = true;
    $('wsfeed-empty').hidden = false;
    $('wsfeed-empty').textContent = '加载失败：' + e.message;
  }
}

// 刷新「补原声中/暂无原声」状态和轮询，不动卡片
function wsfUpdateMore() {
  if (WSF.pollTimer) { clearTimeout(WSF.pollTimer); WSF.pollTimer = 0; }
  const n = WSF.items.length;
  const more = $('wsfeed-more');
  const info = `${WSF.words} 个词 · ${WSF.withClips} 个有原声 · ${n} 张卡片` +
    (WSF.pending > 0 ? ` · 正在补 ${WSF.pending} 个词` : (WSF.missing > 0 ? ` · ${WSF.missing} 个词暂无原声` : ''));
  $('wsfeed-gate-sub').textContent = n ? info : (WSF.pending > 0 ? '正在为这课的词找原声，稍等…' : '这课暂时没有可刷的原声');
  if (n && WSF.pending > 0) {
    more.hidden = false;
    more.textContent = `补原声中 ${WSF.pending} · 刷新`;
  } else {
    more.hidden = true;
  }
  if (!n) {
    const empty = $('wsfeed-empty');
    if (!empty.hidden) {
      empty.textContent = WSF.pending > 0
        ? '正在为这课的词找原声…补到后会自动出现，先别离开。'
        : (WSF.missing > 0 ? '这课的词暂时都没找到合适的原声。' : '这个目录还没有词。');
    }
  }
  if (WSF.pending > 0) WSF.pollTimer = setTimeout(() => wsfLoad(true), 4000);
}

function wsfRender(resume) {
  const sc = $('wsfeed-scroll');
  const gate = $('wsfeed-gate');
  const empty = $('wsfeed-empty');
  const start = $('wsfeed-start');
  const n = WSF.items.length;
  if (WSF.pollTimer) { clearTimeout(WSF.pollTimer); WSF.pollTimer = 0; }
  wsfResetMotion();
  // 重建前记住当前这条播到哪、是不是用户主动暂停的
  const keepEl = sc.querySelector('.wscard.wscard-active');
  const keepV = keepEl ? keepEl.querySelector('video') : null;
  const keepT = keepV ? keepV.currentTime : 0;
  const keepPaused = keepEl ? keepEl.classList.contains('paused') : false;
  sc.querySelectorAll('video').forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); });
  sc.innerHTML = WSF.items.map(wsfCardHTML).join('');
  WSF.wordStarts = [];
  let lastWordId = '';
  WSF.items.forEach((it, i) => {
    if (it.word_id !== lastWordId) { WSF.wordStarts.push(i); lastWordId = it.word_id; }
  });
  $('wsfeed-crumb').textContent = '';
  $('wsfeed-more').hidden = true;

  if (!n) {
    gate.hidden = true;
    empty.hidden = false;
    wsfUpdateMore();
    return;
  }
  empty.hidden = true;
  gate.hidden = WSF.unlocked;
  sc.classList.toggle('locked', !WSF.unlocked);

  let idx = 0;
  if (resume && WSF.lastSeg) {
    const k = WSF.items.findIndex(x => wsfSegKey(x) === WSF.lastSeg);
    idx = k >= 0 ? k : Math.min(Math.max(WSF.idx, 0), n - 1);
  } else {
    const saved = wsfSavedPos();
    const k = saved.seg ? WSF.items.findIndex(x => wsfSegKey(x) === saved.seg) : -1;
    idx = k >= 0 ? k : Math.min(Math.max(saved.i, 0), n - 1);
  }
  WSF.lastSeg = '';
  const cards = sc.querySelectorAll('.wscard');
  WSF.idx = -1;
  if (cards[idx]) sc.scrollTop = wsfCardOffset(cards[idx], sc);
  wsfSetActive(idx);
  if (resume && cards[idx]) {
    const v = cards[idx].querySelector('video');
    if (v && keepT > 0.3) { try { v.currentTime = keepT; } catch (e) {} }
    if (keepPaused) {
      cards[idx].classList.remove('flash');
      cards[idx].classList.add('paused');
      if (v) { try { v.pause(); } catch (e) {} }
    }
  }
  start.disabled = false;
  wsfUpdateMore();
}

function wsfSetActive(i, playNow = false) {
  const sc = $('wsfeed-scroll');
  const cards = sc.querySelectorAll('.wscard');
  if (!cards.length) return;
  i = Math.max(0, Math.min(cards.length - 1, i));
  const prev = WSF.idx;
  if (prev >= 0 && prev !== i && cards[prev]) {
    const pv = cards[prev].querySelector('video');
    if (pv) {
      pv.pause();
      try { pv.currentTime = 0; } catch (e) {}
    }
    cards[prev].classList.remove('wscard-active', 'paused', 'flash');
    clearTimeout(cards[prev]._wsFlash);
  }
  WSF.idx = i;
  const card = cards[i];
  card.classList.add('wscard-active');
  const it = WSF.items[i];
  try { localStorage.setItem(wsfKey(), JSON.stringify({ i, seg: wsfSegKey(it) })); } catch (e) {}
  $('wsfeed-crumb').textContent = `${WSF.dirName} · ${i + 1}/${cards.length}` + (it ? ` · ${it.surface}` : '');
  wsfPrefetch(i);
  // 滚动落定再起播，手指还带着惯性时不抢播
  if (WSF.unlocked && (playNow || Date.now() - WSF.lastScrollAt > 120)) wsfPlay(i);
  else if (WSF.unlocked) wsfSchedulePlay(200);
}

function wsfPrefetch(i) {
  const cards = $('wsfeed-scroll').querySelectorAll('.wscard');
  for (const k of [i, i + 1]) {
    const card = cards[k];
    if (!card) continue;
    const v = card.querySelector('video');
    if (v && !v.getAttribute('src') && card.dataset.video) v.src = card.dataset.video;
  }
}

function wsfPlay(i) {
  const card = $('wsfeed-scroll').querySelector(`.wscard[data-i="${i}"]`);
  if (!card) return;
  wsfPrefetch(i);
  const v = card.querySelector('video');
  if (!v) return;
  card.classList.remove('paused');
  try {
    const p = v.play();
    if (p && typeof p.catch === 'function') p.catch(() => card.classList.add('paused'));
  } catch (e) {
    card.classList.add('paused');
  }
}

// 左右滑按词跳：dir=1 下一个词的第一条，dir=-1 上一个词的第一条；到头不动。
// 换词在松手时提交。抵消滚动位移让旧卡留在跟手位置，淡出结束无需再定位或起播。
function wsfWordJump(dir) {
  if (WSF.jumpAnim || document.hidden || $('wsfeed').hidden) return;
  const target = wsfWordTarget(dir);
  const sc = wsfScrollEl();
  const cards = wsfCards();
  const card = cards[target];
  const old = cards[WSF.idx];
  if (!card) { wsfFollowBack(old); return; }
  const top = wsfCardOffset(card, sc);
  const offset = top - sc.scrollTop;
  if (old && !wsfReducedMotion()) {
    old.style.translate = '0 ' + offset + 'px';
    old.classList.add('wsj-out');
    card.classList.add('wsj-in');
    const finish = () => {
      clearTimeout(timer);
      old.classList.remove('wsj-out');
      old.style.translate = '';
      wsfFollowBack(old);
      card.classList.remove('wsj-in');
      WSF.jumpAnim = null;
    };
    const timer = setTimeout(finish, 200);
    WSF.jumpAnim = finish;
  } else {
    wsfFollowBack(old);
  }
  sc.scrollTop = top;
  wsfSetActive(target, true);
}

// 停手约 200ms 后才起播当前卡；用户主动暂停的卡不自动播
function wsfSchedulePlay(delay) {
  if (WSF.playTimer) clearTimeout(WSF.playTimer);
  WSF.playTimer = setTimeout(() => {
    WSF.playTimer = 0;
    if (document.hidden || $('wsfeed').hidden || !WSF.unlocked) return;
    if (wsfTouch || Date.now() - WSF.lastScrollAt < 150) return;
    const card = $('wsfeed-scroll').querySelector('.wscard.wscard-active');
    if (!card || card.classList.contains('paused')) return;
    const v = card.querySelector('video');
    if (v && v.paused) wsfPlay(WSF.idx);
  }, delay || 200);
}

// 把指定卡片精确对齐到视口顶（默认当前卡），视口高度变化后用它复位
function wsfRealign(keepIdx) {
  const sc = $('wsfeed-scroll');
  if (!sc || $('wsfeed').hidden) return;
  sc.classList.remove('nosnap');
  const card = sc.querySelectorAll('.wscard')[keepIdx === undefined ? WSF.idx : keepIdx];
  if (!card) return;
  sc.scrollTop = wsfCardOffset(card, sc);
  wsfSetActive(keepIdx === undefined ? WSF.idx : keepIdx);
}

function wsfOnScroll() {
  if (document.hidden || $('wsfeed').hidden) return;
  WSF.lastScrollAt = Date.now();
  if (WSF.scrollRAF) return;
  WSF.scrollRAF = requestAnimationFrame(() => {
    WSF.scrollRAF = 0;
    const sc = $('wsfeed-scroll');
    if (!sc || $('wsfeed').hidden) return;
    const h = sc.clientHeight || 1;
    const i = Math.max(0, Math.min(WSF.items.length - 1, Math.round(sc.scrollTop / h)));
    if (i !== WSF.idx) wsfSetActive(i);
    wsfSchedulePlay(200);
  });
}

function wsfStart() {
  if (!WSF.items.length) return;
  WSF.unlocked = true;
  $('wsfeed-gate').hidden = true;
  $('wsfeed-scroll').classList.remove('locked');
  wsfPlay(WSF.idx);
}

function wsfClose() {
  requests.cancel('word-feed');
  if ($('wsfeed').hidden) return;
  if (WSF.pollTimer) { clearTimeout(WSF.pollTimer); WSF.pollTimer = 0; }
  wsfResetMotion();
  WSF.resumeOnShow = false; WSF.lastScrollAt = 0;
  wsdClose(true);
  $('wsfeed').querySelectorAll('video').forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); });
  $('wsfeed').hidden = true;
  document.body.classList.remove('wsfeed-on');
  WSF.dirId = ''; WSF.items = []; WSF.unlocked = false; WSF.busy = false;
  WSF.lastSeg = '';
}

async function wsfMore() {
  if (!WSF.dirId || WSF.busy) return;
  WSF.lastSeg = wsfSegKey(WSF.items[WSF.idx]);
  WSF.lastScrollAt = 0; // 手动刷新优先，不吃「刚滑过」的防抖
  WSF.busy = true;
  await wsfLoad(true);
  WSF.busy = false;
}

// 点卡片：暂停时常驻播放三角，恢复时闪一下暂停条再淡出
function wsfTapCard(card) {
  const v = card.querySelector('video');
  if (!v) return;
  if (v.paused) {
    card.classList.remove('paused');
    try {
      const p = v.play();
      if (p && typeof p.catch === 'function') p.catch(() => card.classList.add('paused'));
    } catch (e) {
      card.classList.add('paused');
      return;
    }
    card.classList.add('flash');
    clearTimeout(card._wsFlash);
    card._wsFlash = setTimeout(() => card.classList.remove('flash'), 700);
  } else {
    v.pause();
    card.classList.remove('flash');
    card.classList.add('paused');
  }
}

function wsfToggleCurrent() {
  const card = $('wsfeed-scroll').querySelector('.wscard.wscard-active');
  if (!card) return;
  wsfTapCard(card);
}

// ===== 点词查词：字幕词 → 暂停并弹底部词卡浮层 =====
let WSD_SEQ = 0;       // 请求序号：关浮层/换词后丢弃过期响应
let WSD_HIDE_TIMER = 0;
let VBSA_HIDE_TIMER = 0;

function wsfPauseCard(card) {
  const v = card && card.querySelector('video');
  if (v && !v.paused) { try { v.pause(); } catch (e) {} }
  card.classList.remove('flash');
  card.classList.add('paused');
}

// 字幕问AI：退出刷视频进问AI页；位置已随翻卡存盘，回来再进会停在这条
function wsfAskWsf(card) {
  const it = WSF.items[card.dataset.i | 0];
  if (!it) return;
  wsfClose();
  openAiAskWsf(it);
}

function wsdLookup(seg, card) {
  const ok = dictLookupWord(seg.dataset.s, seg.dataset.q);
  if (ok) wsfPauseCard(card);
  return ok;
}

// 查词浮层入口：surface 是词面，q 是辞书形（缺省用词面）。
// WSF 字幕、生词本例句、语法本例句、课文本句子共用。
function dictLookupWord(surface, q) {
  surface = (surface || '').trim();
  q = (q || surface).trim();
  if (!q || recIsPunct(q)) return false;
  const seq = ++WSD_SEQ;
  wsdOpen(surface && surface !== q ? surface + ' → ' + q : q);
  const body = $('wsd-body');
  body.innerHTML = '<div class="card dict-card"><div class="dict-loading"><span class="dict-spin"></span>查询中…</div></div>';
  api('/dict/search?q=' + encodeURIComponent(q)).then(r => {
    if (seq !== WSD_SEQ) return;
    wsdRender(r, surface, q);
  }).catch(e => {
    if (seq !== WSD_SEQ) return;
    body.innerHTML = `<div class="card dict-card"><p class="err" style="display:block">查询失败：${esc(e.message)}</p></div>`;
  });
  return true;
}

// hidden 立即提交关闭；只有非交互的退场画面可多保留 200ms。
function wsdFinishExit() {
  clearTimeout(WSD_HIDE_TIMER);
  WSD_HIDE_TIMER = 0;
  const box = $('wsd');
  box.classList.remove('closing');
  box.inert = false;
  $('wsd-body').innerHTML = '';
}

function wsdOpen(sub) {
  const box = $('wsd');
  if (WSD_HIDE_TIMER) wsdFinishExit();
  resetWsdGrab();
  document.documentElement.classList.add('wsd-open');
  $('wsd-sub').textContent = sub || '';
  box.hidden = false;
  box.classList.add('open');
}

function wsdClose(immediate) {
  const box = $('wsd');
  if (box.hidden) {
    if (immediate && WSD_HIDE_TIMER) wsdFinishExit();
    return;
  }
  WSD_SEQ++;
  resetWsdGrab();
  box.classList.remove('open');
  box.hidden = true;
  document.documentElement.classList.remove('wsd-open');
  if (immediate || reducedMotion() || document.hidden) { wsdFinishExit(); return; }
  box.inert = true;
  box.classList.add('closing');
  WSD_HIDE_TIMER = setTimeout(wsdFinishExit, 200);
}

function wsdRender(r, surface, q) {
  const body = $('wsd-body');
  const items = r.items || [];
  const query = r.query || q || surface || '';
  $('wsd-sub').textContent = surface && surface !== query ? surface + ' → ' + query : query;
  body.innerHTML = '';
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'card dict-card dict-empty';
    empty.innerHTML = `<p class="hint">词典没有收录「${esc(query)}」。</p>
      <button class="btn ghost" id="wsd-fb-btn">AI 生成这个词条</button>`;
    body.appendChild(empty);
    empty.querySelector('#wsd-fb-btn').onclick = e => wsdFallback(query, e.currentTarget);
    return;
  }
  const sum = document.createElement('div');
  sum.className = 'dict-summary';
  sum.innerHTML = `<span>${items.length} 条</span><span>点词条看释义与例句</span>`;
  body.appendChild(sum);
  if (r.note) {
    const nt = document.createElement('p');
    nt.className = 'dict-note';
    nt.textContent = r.note;
    body.appendChild(nt);
  }
  items.forEach((it, i) => {
    const card = wsdCardEl(it);
    body.appendChild(card);
    if (i === 0) wsdToggle(it, card);
  });
}

function wsdCardEl(it) {
  const w = dictWordOf(it);
  const card = document.createElement('div');
  card.className = 'card dict-card wsd-card';
  card.dataset.id = it.entry_id;
  card.innerHTML = `
    <div class="dict-card-head">
      <div class="dict-word">
        <span class="dict-surface">${rubyWordHTML(w.surface, w.reading)}</span>
        ${w.reading && w.reading !== w.surface ? `<span class="dict-reading">${esc(w.reading)}</span>` : ''}
        <button class="dict-pron" type="button" title="播放发音" aria-label="播放发音">${SVG_SPEAK}</button>
      </div>
      <div class="dict-tags">
        ${it.common ? '<span class="dict-badge">常用</span>' : ''}
        ${it.match === 'compound' ? '<span class="dict-badge alt">原词</span>' : ''}
        ${it.match === 'base' ? '<span class="dict-badge alt">辞书形</span>' : ''}
        ${it.match === 'prefix' ? '<span class="dict-badge alt">前缀</span>' : ''}
        ${it.match === 'ai' ? '<span class="dict-badge alt">AI</span>' : ''}
      </div>
    </div>
    ${w.meaning ? `<div class="dict-gloss">${esc(w.meaning)}${wordOriginHTML(w.surface, w.reading)}</div>` : ''}
    <div class="dict-detail" hidden></div>`;
  card.onclick = e => {
    const path = e.composedPath ? e.composedPath() : [];
    if (path.some(n => n.nodeType === 1 && (n.tagName === 'BUTTON' || n.classList.contains('dict-detail')))) return;
    wsdToggle(it, card);
  };
  const pron = card.querySelector('.dict-pron');
  pron.onclick = e => {
    e.stopPropagation();
    dictSpeak(w.surface, w.reading && w.reading !== w.surface ? w.reading : '', pron);
  };
  return card;
}

async function wsdToggle(it, card) {
  const box = card.querySelector('.dict-detail');
  if (card.classList.contains('open')) {
    card.classList.remove('open');
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  $('wsd-body').querySelectorAll('.wsd-card.open').forEach(c => {
    c.classList.remove('open');
    const d = c.querySelector('.dict-detail');
    d.hidden = true;
    d.innerHTML = '';
  });
  card.classList.add('open');
  box.hidden = false;
  if (DICT_DETAIL[it.entry_id]) { dictRenderDetail(it, DICT_DETAIL[it.entry_id], box); return; }
  box.innerHTML = `<div class="dict-loading"><span class="dict-spin"></span>${
    (it.zh && it.zh.length) ? '加载释义、补例句…' : '首次打开由 AI 生成释义与例句，约 2—10 秒'}</div>`;
  try {
    const d = await api('/dict/entries/' + it.entry_id);
    DICT_DETAIL[it.entry_id] = d;
    if (card.classList.contains('open') && box.isConnected) dictRenderDetail(it, d, box);
  } catch (e) {
    if (card.classList.contains('open') && box.isConnected) {
      box.innerHTML = `<p class="err" style="display:block">加载失败：${esc(e.message)}</p>`;
    }
  }
}

async function wsdFallback(q, btn) {
  if (btn.disabled) return;
  btn.disabled = true;
  const old = btn.textContent;
  btn.textContent = 'AI 生成中，约 5—15 秒…';
  const seq = WSD_SEQ;
  try {
    const r = await api('/dict/fallback?q=' + encodeURIComponent(q));
    if (seq !== WSD_SEQ) return;
    if (!r.valid) {
      toast('AI 判断这不是可解释的日语词');
      btn.disabled = false; btn.textContent = old;
      return;
    }
    const zhSenses = (r.zh && r.zh.senses) || [];
    const item = {
      entry_id: 0, q: r.q,
      forms: [{ text: r.surface || r.q, kind: 'k' }],
      readings: r.reading ? [r.reading] : [],
      common: false, pos: [], glosses: [], match: 'ai',
      zh: zhSenses.flatMap(s => s.zh || []),
    };
    DICT_DETAIL[0] = {
      entry_id: 0, forms: item.forms, readings: item.readings,
      common: false, pos: [], glosses: [], zh: r.zh, origin: r.origin, cached: r.cached,
    };
    wsdRender({ query: r.q, mode: 'jp', items: [item] }, q, r.q);
  } catch (e) {
    if (seq !== WSD_SEQ) return;
    toast('生成失败：' + e.message);
    btn.disabled = false; btn.textContent = old;
  }
}

$('wsfeed-scroll').addEventListener('scroll', wsfOnScroll, { passive: true });

// 句子点词查询：生词本例句、生词卡常用词组、生词库/背词用法例句、查词浮层例句、
// 语法本例句、课文本句子里的词点开查词浮层。
// 捕获阶段先截住，避免触发行级点播/跳转；刷视频字幕有自己的处理器（同一个浮层）。
document.addEventListener('click', e => {
  const seg = e.target.closest ? e.target.closest('.wseg[data-s]') : null;
  if (!seg || seg.closest('.wscard')) return;
  const host = seg.closest('.nb-sent .txt, .nb-phrase .txt') ? 'nb'
    : seg.closest('.usage-sent .txt') ? 'usage'
      : seg.closest('.dict-ex-jp') ? 'wsd'
        : seg.closest('.vb-jp, .vbsa-sent-jp') ? 'vb'
          : seg.closest('.gra-ex-text') ? 'gra'
            : seg.closest('#rec-lines, #rec-focus') ? 'rec'
              : '';
  if (!host) return;
  if (host === 'vb' && typeof VBOOK !== 'undefined' && Date.now() < VBOOK.swipeSuppress) { e.stopPropagation(); return; }
  const q = (seg.dataset.q || seg.dataset.s || '').trim();
  if (!q || recIsPunct(q)) return;
  e.stopPropagation();
  if (host === 'nb' && PL && !PL.paused) nbPlayPause();
  if (host === 'rec' && REC_AUDIO) { try { REC_AUDIO.pause(); } catch (err) {} }
  if (host === 'usage' || host === 'wsd') { try { wsStopAudio(); } catch (err) {} }
  if (host === 'vb') {
    try { wsStopAudio(); } catch (err) {}
    const card = document.querySelector('#vbfeed-scroll .vbcard[data-i="' + (typeof VBOOK !== 'undefined' ? VBOOK.cur : -1) + '"]');
    const v = card && card.querySelector('video');
    if (v) { if (!v.paused) VBOOK.pausedByWsd = true; try { v.pause(); } catch (err) {} }
    try { vbookHintOff(); } catch (err) {}
  }
  stopPlay();
  dictLookupWord(seg.dataset.s, q);
}, true);

// ===== 触摸手势：跟手拖拽，松手按距离/速度落定 =====
// 竖滑：拖动跟手（一次手势最多跨一卡，再多给阻尼），松手按距离/速度缓动落定到相邻卡，首尾回弹。
// 横滑：当前卡跟着手指横移，松手过阈值换到相邻词的第一条，否则弹回。
let wsfTouch = null;   // 拖动中标记（轮询刷新/起播防抖用）
let wsfDrag = null;    // 当前手势
let wsfFinishTween = null;
let wsfTweenRAF = 0;   // 竖滑落定的缓动帧

function wsfScrollEl() { return $('wsfeed-scroll'); }
function wsfCards() { return wsfScrollEl().querySelectorAll('.wscard'); }
function wsfReducedMotion() {
  return reducedMotion();
}

function wsfResetMotion() {
  const sc = wsfScrollEl();
  wsfStopTween();
  WSF.jumpAnim?.();
  clearTimeout(WSF.playTimer);
  WSF.playTimer = 0;
  clearTimeout(wsfVPTimer);
  wsfVPTimer = 0;
  WSF.vpAnchor = -1;
  cancelAnimationFrame(WSF.scrollRAF);
  WSF.scrollRAF = 0;
  wsfFollowBack(wsfDrag?.card);
  wsfDrag = null;
  wsfTouch = null;
  sc.classList.remove('nosnap');
  wsfEndDragVisual(sc);
}

function wsfStopTween() {
  if (wsfTweenRAF) cancelAnimationFrame(wsfTweenRAF);
  wsfTweenRAF = 0;
  wsfFinishTween = null;
}

// 从当前滚动位置减速落定到 toTop
function wsfTweenScroll(toTop, dur) {
  const sc = wsfScrollEl();
  wsfStopTween();
  if (wsfReducedMotion() || document.hidden || $('wsfeed').hidden) dur = 0;
  sc.classList.add('nosnap');
  const from = sc.scrollTop;
  const delta = toTop - from;
  const done = () => {
    wsfStopTween();
    if (!$('wsfeed').hidden && !document.hidden) sc.scrollTop = toTop;
    if (!wsfTouch && !wsfDrag) sc.classList.remove('nosnap');
  };
  if (Math.abs(delta) < 1 || !dur) { done(); return; }
  wsfFinishTween = done;
  const t0 = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    if (p >= 1 || wsfReducedMotion()) { done(); return; }
    sc.scrollTop = from + delta * (1 - Math.pow(1 - p, 3));
    wsfTweenRAF = requestAnimationFrame(step);
  };
  wsfTweenRAF = requestAnimationFrame(step);
}

// 左右滑的落点：相邻词的起始卡；-1 = 到头
function wsfWordTarget(dir) {
  if (!WSF.items.length || !WSF.wordStarts.length) return -1;
  let wi = 0;
  for (let k = 0; k < WSF.wordStarts.length; k++) {
    if (WSF.wordStarts[k] <= WSF.idx) wi = k; else break;
  }
  const t = WSF.wordStarts[wi + dir];
  return t === undefined ? -1 : t;
}

// 拖动时内联禁用过渡，释放后由 CSS 决定 120ms 回位或瞬时复位。
function wsfFollowBack(card) {
  if (!card) return;
  card.style.transition = '';
  card.style.transform = '';
  card.style.opacity = '';
}

function wsfEndDragVisual(sc) {
  sc.style.transition = '';
  sc.style.transform = '';
}

// 手指速度（最近约 100ms 的样本，px/ms）
function wsfDragVel(d, x, y) {
  const s = (d.samples || []).concat([{ x, y, t: Date.now() }]);
  if (s.length < 2) return { vx: 0, vy: 0 };
  const last = s[s.length - 1];
  let first = s[0];
  for (let i = s.length - 1; i >= 0; i--) {
    first = s[i];
    if (last.t - s[i].t >= 100) break;
  }
  const dt = Math.max(1, last.t - first.t);
  return { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt };
}

// 手势被系统打断（多指/来电等）：卡片和回弹复位
function wsfDragAbort(d) {
  if (!d) return;
  const sc = wsfScrollEl();
  wsfEndDragVisual(sc);
  if (d.axis === 'x') { sc.classList.remove('nosnap'); wsfFollowBack(d.card); }
  else if (d.axis === 'y') {
    const card = wsfCards()[d.idx0];
    if (card) wsfTweenScroll(wsfCardOffset(card, sc), 120);
    else sc.classList.remove('nosnap');
  } else sc.classList.remove('nosnap');
}

$('wsfeed-scroll').addEventListener('touchstart', (e) => {
  WSF.lastTouchAt = Date.now();
  if (!WSF.unlocked || e.touches.length !== 1 || WSF.jumpAnim) {
    const d = wsfDrag;
    wsfTouch = null; wsfDrag = null;
    wsfDragAbort(d);
    return;
  }
  const sc = wsfScrollEl();
  const t = e.touches[0];
  wsfStopTween();
  sc.classList.add('nosnap');
  sc.style.transition = 'none';
  sc.style.transform = '';
  wsfTouch = { t: Date.now() };
  wsfDrag = {
    x0: t.clientX, y0: t.clientY, t0: Date.now(),
    top0: sc.scrollTop, idx0: WSF.idx,
    axis: '', moved: false, samples: [],
    card: null, target: -1, hdir: 0,
  };
}, { passive: true });

$('wsfeed-scroll').addEventListener('touchmove', (e) => {
  const d = wsfDrag;
  if (!d || !wsfTouch) return;
  if (e.touches.length > 1) { // 双指：让位给缩放
    wsfDrag = null; wsfTouch = null;
    wsfDragAbort(d);
    return;
  }
  const t = e.touches[0];
  const dx = t.clientX - d.x0;
  const dy = t.clientY - d.y0;
  if (!d.axis) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
    d.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
    if (d.axis === 'x') {
      d.card = wsfCards()[WSF.idx] || null;
      d.hdir = dx < 0 ? 1 : -1;
      d.target = wsfWordTarget(d.hdir);
    }
  }
  e.preventDefault();
  d.moved = true;
  const now = Date.now();
  if (!d.samples.length || now - d.samples[d.samples.length - 1].t >= 16) {
    d.samples.push({ x: t.clientX, y: t.clientY, t: now });
    if (d.samples.length > 8) d.samples.shift();
  }
  const sc = wsfScrollEl();
  if (d.axis === 'y') {
    const h = sc.clientHeight || 1;
    const maxTop = Math.max(0, sc.scrollHeight - h);
    const lo = Math.max(0, d.top0 - h);
    const hi = Math.min(maxTop, d.top0 + h);
    let want = d.top0 - dy;
    if (want < lo) want = lo - (lo - want) * 0.18;
    if (want > hi) want = hi + (want - hi) * 0.18;
    // 橡皮筋按原始越界量算（want 已被 0.18 衰减，再乘 0.3 会几乎看不出位移）
    let rb = 0;
    if (want < 0) rb = dy - d.top0;
    else if (want > maxTop) rb = -(d.top0 - dy - maxTop);
    sc.scrollTop = Math.min(maxTop, Math.max(0, want));
    sc.style.transform = rb && !wsfReducedMotion() ? `translate3d(0, ${Math.max(-70, Math.min(70, rb * 0.3))}px, 0)` : '';
  } else {
    const hd = dx < 0 ? 1 : -1;
    if (hd !== d.hdir) { d.hdir = hd; d.target = wsfWordTarget(hd); }
    let tx = dx;
    if (d.target < 0) tx *= 0.35; // 到头：阻力更大
    else if (Math.abs(tx) > 130) tx = Math.sign(tx) * (130 + (Math.abs(tx) - 130) * 0.35);
    if (d.card) {
      d.card.style.transition = 'none';
      d.card.style.transform = `translate3d(${tx}px, 0, 0)`;
      d.card.style.opacity = String(Math.max(.6, 1 - Math.abs(tx) / 520));
    }
  }
}, { passive: false });

$('wsfeed-scroll').addEventListener('touchcancel', () => {
  WSF.lastTouchAt = Date.now();
  const d = wsfDrag;
  wsfDrag = null; wsfTouch = null;
  wsfDragAbort(d);
}, { passive: true });

$('wsfeed-scroll').addEventListener('touchend', (e) => {
  WSF.lastTouchAt = Date.now();
  const d = wsfDrag;
  wsfDrag = null;
  wsfTouch = null;
  if (!d) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - d.x0;
  const dy = t.clientY - d.y0;
  const sc = wsfScrollEl();
  if (d.moved) WSF.swipeSuppress = Date.now() + 400;
  if (!d.axis) { sc.classList.remove('nosnap'); wsfEndDragVisual(sc); return; } // 点按：交给 click
  const v = wsfDragVel(d, t.clientX, t.clientY);
  if (d.axis === 'y') {
    const h = sc.clientHeight || 1;
    const dist = Math.abs(dy);
    const dir = dy < 0 ? 1 : -1; // 往上滑 → 下一条
    const commit = dist >= h * 0.16 || (Math.abs(v.vy) >= 0.35 && dist >= 18);
    let target = d.idx0 + (commit ? dir : 0);
    target = Math.max(0, Math.min(WSF.items.length - 1, target));
    // 首尾回弹复位
    wsfEndDragVisual(sc);
    const card = wsfCards()[target];
    if (!card) { sc.classList.remove('nosnap'); return; }
    wsfTweenScroll(wsfCardOffset(card, sc), commit ? 200 : 120);
  } else {
    wsfEndDragVisual(sc);
    sc.classList.remove('nosnap');
    const commit = (Math.abs(dx) >= 56 || (Math.abs(v.vx) >= 0.3 && Math.abs(dx) >= 24)) && d.target >= 0;
    if (commit) wsfWordJump(dx < 0 ? 1 : -1);
    else wsfFollowBack(d.card);
  }
}, { passive: true });
$('wsfeed-scroll').addEventListener('click', (e) => {
  if (!WSF.unlocked || Date.now() < WSF.swipeSuppress) return;
  const card = e.target.closest('.wscard');
  if (!card) return;
  const ask = e.target.closest('.wscard-ai');
  if (ask && card.contains(ask)) { wsfAskWsf(card); return; }
  const seg = e.target.closest('.wseg');
  if (seg && card.contains(seg) && wsdLookup(seg, card)) return;
  wsfTapCard(card);
});
$('wsfeed-scroll').addEventListener('error', (e) => {
  const v = e.target;
  if (v && v.tagName === 'VIDEO') {
    const card = v.closest('.wscard');
    if (card) card.classList.add('verr');
  }
}, true);
$('wsfeed-close').onclick = wsfClose;
$('wsfeed-start').onclick = wsfStart;
// 遮罩点击关闭；拖动（位置偏移）不算点击，避免滑动手势误关浮层
let WSD_MASK_DOWN = null;
$('wsd-mask').addEventListener('pointerdown', e => { WSD_MASK_DOWN = { x: e.clientX, y: e.clientY }; });
$('wsd-mask').addEventListener('click', e => {
  const d = WSD_MASK_DOWN; WSD_MASK_DOWN = null;
  if (d && (Math.abs(e.clientX - d.x) > 8 || Math.abs(e.clientY - d.y) > 8)) return;
  wsdClose();
});
$('wsd-close').onclick = () => wsdClose();
// 浮层内的点击不冒泡到背景页：否则点 ✕ 会触发页面上的"点外部收起"监听，
// 目录面板被收起导致视口上方内容折叠，滚动锚定会把背景列表拽回顶部。
$('wsd').addEventListener('click', e => e.stopPropagation());

// 查词浮层下拉收起：把手和顶栏都能拖（跟手，松手过阈值收起，否则回弹）。
// 顶栏/遮罩关掉 touch-action，手势不再漏到背后页面触发滚动和下拉刷新。
const resetWsdGrab = (function initWsdGrab() {
  const box = $('wsd');
  const sheet = box.querySelector('.wsd-sheet');
  const mask = $('wsd-mask');
  let pid = null, startY = 0, dy = 0, lastY = 0, lastT = 0, vel = 0;
  const reset = () => {
    if (pid !== null) {
      const id = pid;
      pid = null;
      if (sheet.hasPointerCapture(id)) sheet.releasePointerCapture(id);
    }
    sheet.style.transition = '';
    sheet.style.transform = '';
    mask.style.transition = '';
    mask.style.opacity = '';
  };
  sheet.addEventListener('pointerdown', e => {
    if (box.hidden || pid !== null) return;
    if (e.target.closest('.wsd-close')) return;
    if (!e.target.closest('.wsd-grab, .wsd-head')) return;
    pid = e.pointerId;
    startY = lastY = e.clientY;
    lastT = performance.now();
    vel = 0; dy = 0;
    sheet.style.transition = 'none';
    mask.style.transition = 'none';
    try { sheet.setPointerCapture(pid); } catch (err) {}
  });
  sheet.addEventListener('pointermove', e => {
    if (pid !== e.pointerId) return;
    dy = Math.max(0, e.clientY - startY);
    sheet.style.transform = 'translateY(' + dy + 'px)';
    mask.style.opacity = String(Math.max(0, 1 - dy / 420));
    const now = performance.now();
    if (now - lastT > 16) {
      vel = (e.clientY - lastY) / (now - lastT);
      lastY = e.clientY; lastT = now;
    }
  });
  sheet.addEventListener('pointerup', e => {
    if (pid !== e.pointerId) return;
    pid = null;
    reset();
    if (dy > 110 || (dy > 36 && vel > .55)) wsdClose();
  });
  const cancel = e => { if (pid === e.pointerId) reset(); };
  sheet.addEventListener('pointercancel', cancel);
  sheet.addEventListener('lostpointercapture', cancel);
  return reset;
})();

// 本句生词与语法浮层：顶部把手下拉收起（与查词浮层一致）
const resetVbsaGrab = (function initVbsaGrab() {
  const box = $('vbsa');
  if (!box) return;
  const sheet = box.querySelector('.vbsa-sheet');
  const mask = $('vbsa-mask');
  const grab = $('vbsa-grab');
  if (!sheet || !mask || !grab) return;
  let pid = null, startY = 0, dy = 0, lastY = 0, lastT = 0, vel = 0;
  const reset = () => {
    if (pid !== null) {
      const id = pid;
      pid = null;
      if (grab.hasPointerCapture(id)) grab.releasePointerCapture(id);
    }
    sheet.style.transition = '';
    sheet.style.transform = '';
    mask.style.transition = '';
    mask.style.opacity = '';
  };
  grab.addEventListener('pointerdown', e => {
    if (box.hidden || pid !== null) return;
    pid = e.pointerId;
    startY = lastY = e.clientY;
    lastT = performance.now();
    vel = 0; dy = 0;
    sheet.style.transition = 'none';
    mask.style.transition = 'none';
    try { grab.setPointerCapture(pid); } catch (err) {}
  });
  grab.addEventListener('pointermove', e => {
    if (pid !== e.pointerId) return;
    dy = Math.max(0, e.clientY - startY);
    sheet.style.transform = 'translateY(' + dy + 'px)';
    mask.style.opacity = String(Math.max(0, 1 - dy / 420));
    const now = performance.now();
    if (now - lastT > 16) {
      vel = (e.clientY - lastY) / (now - lastT);
      lastY = e.clientY; lastT = now;
    }
  });
  const finish = e => {
    if (pid !== e.pointerId) return;
    pid = null;
    if (dy > 110 || (dy > 36 && vel > .55)) {
      vbookHideSentenceAnalysis(false, true);
    } else {
      reset();
    }
  };
  grab.addEventListener('pointerup', finish);
  const cancel = e => { if (pid === e.pointerId) reset(); };
  grab.addEventListener('pointercancel', cancel);
  grab.addEventListener('lostpointercapture', cancel);
  return reset;
})();
$('wsfeed-more').onclick = wsfMore;
// 手机地址栏收/展等视口高度变化：等落定后把「同一张卡」复位，滑动手势中不打扰
let wsfVPTimer = 0;
function wsfOnViewportChange() {
  if (document.hidden || $('wsfeed').hidden) return;
  if (!wsfVPTimer) WSF.vpAnchor = WSF.idx;
  clearTimeout(wsfVPTimer);
  wsfVPTimer = setTimeout(() => {
    wsfVPTimer = 0;
    const anchor = WSF.vpAnchor;
    WSF.vpAnchor = -1;
    if (wsfTouch || Date.now() - WSF.lastScrollAt < 250) return;
    if (anchor >= 0) wsfRealign(anchor);
  }, 180);
}
addEventListener('resize', wsfOnViewportChange);
if (window.visualViewport) window.visualViewport.addEventListener('resize', wsfOnViewportChange);
addEventListener('pageshow', (e) => { if (e.persisted) wsfOnViewportChange(); });

// 切后台：主动暂停并记住原来在播；切回来：对齐到同一张卡并恢复播放
document.addEventListener('visibilitychange', () => {
  if ($('wsfeed').hidden) return;
  const card = $('wsfeed-scroll').querySelector('.wscard.wscard-active');
  const v = card ? card.querySelector('video') : null;
  if (document.hidden) {
    wsfResetMotion();
    WSF.resumeOnShow = WSF.unlocked && !!card && !card.classList.contains('paused');
    if (v && !v.paused) { try { v.pause(); } catch (e) {} }
    return;
  }
  wsfRealign();
  const wantPlay = WSF.resumeOnShow || WSF.unlocked;
  WSF.resumeOnShow = false;
  if (wantPlay && card && !card.classList.contains('paused')) wsfPlay(WSF.idx);
});
addEventListener('keydown', (e) => {
  if (skipShortcut(e)) return;
  if ($('wsfeed').hidden) return;
  if (e.key === 'Escape') {
    e.preventDefault(); e.stopPropagation();
    wsfClose();
    return;
  }
  if (!WSF.unlocked) return;
  if (e.code === 'Space') {
    e.preventDefault(); e.stopPropagation();
    wsfToggleCurrent();
  } else if (e.key === 'ArrowDown' || e.key === 'PageDown') {
    e.preventDefault(); e.stopPropagation();
    const sc = $('wsfeed-scroll');
    wsfStopTween();
    WSF.jumpAnim?.();
    sc.classList.remove('nosnap');
    sc.scrollTo({ top: (WSF.idx + 1) * sc.clientHeight, behavior: wsfReducedMotion() ? 'auto' : 'smooth' });
  } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
    e.preventDefault(); e.stopPropagation();
    const sc = $('wsfeed-scroll');
    wsfStopTween();
    WSF.jumpAnim?.();
    sc.classList.remove('nosnap');
    sc.scrollTo({ top: (WSF.idx - 1) * sc.clientHeight, behavior: wsfReducedMotion() ? 'auto' : 'smooth' });
  }
}, true);


// ===== 知识关联（骨架：搜索 + 出现于；AI 关系后续接入） =====
let KN_SEQ = 0;
let KN_LAST = '';
let KN_REL_SEQ = 0;
let KN_STACK = [];
let KN_CURRENT = null;

function goKnowledge() {
  stopPlay();
  clipStopAll();
  go('knowledge');
  const seq = KN_SEQ;
  const focusSearch = pendingFocus('knowledge', $('kn-q'));
  setTimeout(() => { if (seq === KN_SEQ) focusSearch(); }, 60);
}

function knChip(q) {
  $('kn-q').value = q;
  knSearch();
}

async function knSearch() {
  const q = $('kn-q').value.trim();
  if (!q) { $('kn-q').focus(); return; }
  KN_LAST = q;
  KN_STACK = [];
  KN_CURRENT = null;
  const seq = ++KN_SEQ;
  const box = $('kn-results');
  $('kn-node').innerHTML = '';
  box.innerHTML = '<div class="card"><p class="hint">搜索中…</p></div>';
  try {
    const r = await api('/knowledge/search?q=' + encodeURIComponent(q));
    if (seq !== KN_SEQ) return;
    knRenderResults(r, q);
  } catch (e) {
    if (seq === KN_SEQ) box.innerHTML = `<div class="card"><p class="err" style="display:block">搜索失败：${esc(e.message)}</p></div>`;
  }
}

function knRenderResults(r, q) {
  const box = $('kn-results');
  const words = r.words || [];
  const grams = r.grammar || [];
  if (!words.length && !grams.length) {
    box.innerHTML = `<div class="card"><div class="empty-state">
      <span class="es-ic">${SVG_SEARCH}</span>
      <b>没有找到「${esc(q)}」</b>
      <p>换个词面、读音或语法说法再试试。</p>
    </div></div>`;
    return;
  }
  let html = '';
  if (words.length) {
    html += `<div class="card kn-rescard"><div class="card-head"><h2>词</h2><span class="status-chip">${words.length}</span></div>` +
      words.map(w => `<div class="kn-hit-row">
        <button class="kn-hit" type="button" data-t="word" data-k="${escAttr(w.key)}">
          <span class="kn-hit-t">${rubyWordHTML(w.title, w.reading) || esc(w.title)}</span>
          <span class="kn-hit-s">${esc(w.sub || '')}</span>
        </button>
        <button class="kn-say" type="button" data-say="${escAttr(w.title)}" data-read="${escAttr(w.reading || '')}" title="听发音" aria-label="听发音">${SVG_SPEAK}</button>
      </div>`).join('') + '</div>';
  }
  if (grams.length) {
    html += `<div class="card kn-rescard"><div class="card-head"><h2>语法</h2><span class="status-chip">${grams.length}</span></div>` +
      grams.map(g => `<button class="kn-hit" type="button" data-t="grammar" data-k="${escAttr(g.key)}">
        <span class="kn-hit-t">${esc(g.title)}</span>
        <span class="kn-hit-s">${esc(g.sub || '')}</span>
      </button>`).join('') + '</div>';
  }
  box.innerHTML = html;
  box.querySelectorAll('.kn-hit').forEach(el => {
    el.onclick = () => knOpenNode(el.dataset.t, el.dataset.k);
  });
  box.querySelectorAll('.kn-say[data-say]').forEach(el => {
    el.onclick = e => { e.stopPropagation(); dictSpeak(el.dataset.say, el.dataset.read || '', el); };
  });
}

function knOpenLesson(id) { return openLessonView(id); }

async function openLessonView(id, view) {
  const req = requests.begin('open');
  try {
    const lesson = LESSON?.lesson.id === id && view && !HOME_DIRTY ? LESSON : await api('/lessons/' + id, req);
    if (!req.current()) return;
    LESSON = lesson;
    CUR_MODE = view?.mode || CUR_MODE;
    VIEW = view?.view || 'material';
    CUR_MAT = view?.mat || 0;
    if (!view) go('learn');
    renderLessonView();
  } catch (e) {
    if (!req.current()) return;
    if (view && LESSON?.lesson.id !== id) go('home', { replace: true });
    toast('课次打开失败：' + e.message);
  }
}

async function knOpenNode(type, key, opts = {}) {
  const request = requests.begin('knowledge');
  const box = $('kn-node');
  box.innerHTML = '<div class="card"><p class="hint">加载知识点…</p></div>';
  try {
    const d = await api('/knowledge/node?type=' + encodeURIComponent(type) + '&key=' + encodeURIComponent(key), request);
    if (opts.push && KN_CURRENT) KN_STACK.push(KN_CURRENT);
    else if (!opts.back) KN_STACK = [];
    KN_CURRENT = { type: d.type, key: d.key };
    knRenderNode(d);
    box.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  } catch (e) {
    if (!request.current()) return;
    box.innerHTML = `<div class="card"><p class="err" style="display:block">加载失败：${esc(e.message)}</p></div>`;
  }
}

function knBackNode() {
  const prev = KN_STACK.pop();
  if (!prev) return;
  knOpenNode(prev.type, prev.key, { back: true });
}

function knVideoRow(v, i) {
  const say = v.clip_url
    ? `<button class="kn-say" type="button" data-vid="${i}" title="播放原声" aria-label="播放原声">${SVG_SPEAK}</button>`
    : '';
  return `<div class="kn-app-row">
    <button class="kn-app" type="button" data-ep="${escAttr(v.episode_id)}" data-seq="${v.seq}">
      <span class="kn-app-k">${esc(v.title || '')} · 第 ${v.seq} 句</span>
      <span class="kn-app-jp">${esc(v.text || '')}</span>
      <span class="kn-app-zh">${esc(v.translation || '')}</span>
    </button>${say}
  </div>`;
}

// 知识页原声切片播放：与句子 TTS 共用 WS_AUDIO，停止/切换时自动还原按钮
let KN_CLIP_AUDIO = null;
let KN_CLIP_BTN = null;
function knStopClip() {
  const a = KN_CLIP_AUDIO;
  KN_CLIP_AUDIO = null;
  if (a) { try { a.pause(); } catch {} }
  if (KN_CLIP_BTN) { restoreBtnIcon(KN_CLIP_BTN); KN_CLIP_BTN = null; }
}
function knPlayClip(url, btn) {
  if (!url) return;
  knStopClip();
  markBtnBusy(btn);
  wsStopAudio();
  const a = audioCoordinator.create(url);
  KN_CLIP_AUDIO = a;
  KN_CLIP_BTN = btn;
  WS_AUDIO = a;
  const done = () => {
    if (KN_CLIP_AUDIO !== a) return;
    KN_CLIP_AUDIO = null;
    if (KN_CLIP_BTN) { restoreBtnIcon(KN_CLIP_BTN); KN_CLIP_BTN = null; }
    if (WS_AUDIO === a) WS_AUDIO = null;
  };
  a.onended = done;
  a.addEventListener('pause', done, { once: true });
  a.onerror = () => { done(); toast('播放失败：音频解码错误'); };
  playUnlock(a).catch(e => { done(); toast('播放失败：' + e.message); });
}

function knRenderNode(d) {
  const isWord = d.type === 'word';
  const origin = d.origin || (isWord ? wordOriginOf(d.title, d.reading) : null);
  const titleHTML = isWord ? (rubyWordHTML(d.title, d.reading) || esc(d.title)) : esc(d.title);
  const titleSay = isWord
    ? `<button class="kn-say" type="button" data-say="${escAttr(d.title)}" data-read="${escAttr(d.reading || '')}" title="听发音" aria-label="听发音">${SVG_SPEAK}</button>`
    : '';
  let html = `<div class="card kn-nodecard">
    <div class="card-head"><div class="kn-title-wrap"><h2>${titleHTML}</h2>${titleSay}</div><span class="status-chip">${isWord ? '词' : '语法'}</span></div>`;
  if (isWord) {
    html += `<div class="kn-mean">${esc(d.meaning || '')} ${origin ? `<span class="word-origin">${esc(wordOriginLabel(origin))}</span>` : ''}</div>`;
    if (d.pos) html += `<div class="kn-pos">${esc(d.pos)}</div>`;
  } else {
    if (d.formation) html += `<div class="kn-mean">${esc(d.formation)}</div>`;
    if (d.body) html += `<p class="kn-body">${esc(d.body)}</p>`;
    if (d.book || d.lesson_no) html += `<div class="kn-pos">${esc(d.book || '')}${d.lesson_no ? ' · 第 ' + d.lesson_no + ' 课' : ''}</div>`;
  }
  html += `<div class="kn-actions">`;
  if (KN_STACK.length) html += `<button class="btn ghost" type="button" id="kn-backnode">← 上一个知识点</button>`;
  html += `<button class="btn ghost" type="button" id="kn-backsearch">回到搜索结果</button></div></div>`;

  html += `<div class="card kn-rel">
    <div class="card-head"><h2>关联知识点</h2><span class="status-chip" id="kn-rel-state">AI</span></div>
    <div id="kn-rel-body"><p class="hint">正在寻找关联…</p></div>
  </div>`;

  const videos = d.videos || [];
  const dirs = d.dirs || [];
  const lessons = d.lessons || [];
  const examples = d.examples || [];
  if (videos.length) {
    html += `<div class="card kn-apps"><div class="card-head"><h2>出现于影视本</h2><span class="status-chip">${videos.length}</span></div>
      <div class="kn-app-list">${videos.map(knVideoRow).join('')}</div></div>`;
  }
  if (dirs.length) {
    html += `<div class="card kn-apps"><div class="card-head"><h2>收录于生词本</h2><span class="status-chip">${dirs.length}</span></div>
      <div class="kn-app-list">${dirs.map(x => `<div class="kn-app static"><span class="kn-app-k">${esc(x.notebook)}</span><span class="kn-app-jp">${esc(x.dir)}</span></div>`).join('')}</div></div>`;
  }
  if (lessons.length) {
    html += `<div class="card kn-apps"><div class="card-head"><h2>出现于课次</h2><span class="status-chip">${lessons.length}</span></div>
      <div class="kn-app-list">${lessons.map(x => `<button class="kn-app" type="button" data-lesson="${escAttr(x.id)}">
        <span class="kn-app-k">${esc(x.date)}</span><span class="kn-app-jp">打开当天课程</span>
      </button>`).join('')}</div></div>`;
  }
  if (examples.length) {
    html += `<div class="card kn-apps"><div class="card-head"><h2>${isWord ? '语法例句' : '例句'}</h2><span class="status-chip">${examples.length}</span></div>
      <div class="kn-app-list">${examples.map((x, i) => `<div class="kn-app-row">
        <button class="kn-app" type="button" data-pattern="${escAttr(x.pattern || '')}">
          <span class="kn-app-k">${esc(x.pattern || '')}${x.book ? ' · ' + esc(x.book) : ''}${x.lesson_no ? ' 第 ' + x.lesson_no + ' 课' : ''}</span>
          <span class="kn-app-jp">${esc(x.text || '')}</span>
          <span class="kn-app-zh">${esc(x.translation || '')}</span>
        </button>
        <button class="kn-say" type="button" data-ex="${i}" title="朗读例句" aria-label="朗读例句">${SVG_SPEAK}</button>
      </div>`).join('')}</div></div>`;
  }
  if (!videos.length && !dirs.length && !lessons.length && !examples.length) {
    html += `<div class="card"><div class="empty-state"><b>暂时没有出现记录</b><p>这个词/语法还没有进入已学课次或影视本。</p></div></div>`;
  }
  const box = $('kn-node');
  box.innerHTML = html;
  box.querySelectorAll('.kn-say[data-say]').forEach(el => {
    el.onclick = e => { e.stopPropagation(); dictSpeak(el.dataset.say, el.dataset.read || '', el); };
  });
  box.querySelectorAll('.kn-say[data-ex]').forEach(el => {
    const x = examples[parseInt(el.dataset.ex, 10)];
    el.onclick = e => { e.stopPropagation(); if (x) sayAudio(x.text, el, false, x.ruby_tokens); };
  });
  box.querySelectorAll('.kn-say[data-vid]').forEach(el => {
    const v = videos[parseInt(el.dataset.vid, 10)];
    el.onclick = e => { e.stopPropagation(); if (v) knPlayClip(v.clip_url, el); };
  });
  $('kn-backsearch').onclick = () => { $('kn-results').scrollIntoView({ behavior: scrollBehavior(), block: 'start' }); };
  const backNode = $('kn-backnode');
  if (backNode) backNode.onclick = knBackNode;
  box.querySelectorAll('.kn-app[data-ep]').forEach(el => {
    el.onclick = () => vbookOpenFeed(el.dataset.ep, parseInt(el.dataset.seq, 10));
  });
  box.querySelectorAll('.kn-app[data-lesson]').forEach(el => {
    el.onclick = () => knOpenLesson(el.dataset.lesson);
  });
  box.querySelectorAll('.kn-app[data-pattern]').forEach(el => {
    const p = el.dataset.pattern;
    if (p) el.onclick = () => knOpenNode('grammar', p, { push: true });
  });
  knLoadRelations(d.type, d.key);
}

// AI 关联：打开知识点时按需生成，缓存后秒开；可隐藏不准确项。
async function knLoadRelations(type, key) {
  const seq = ++KN_REL_SEQ;
  const body = $('kn-rel-body');
  if (!body) return;
  body.innerHTML = '<p class="hint">正在寻找关联…</p>';
  const state = $('kn-rel-state');
  if (state) state.textContent = 'AI 生成中';
  try {
    const r = await api('/knowledge/relations?type=' + encodeURIComponent(type) + '&key=' + encodeURIComponent(key));
    if (seq !== KN_REL_SEQ) return;
    knRenderRelations(r);
  } catch (e) {
    if (seq !== KN_REL_SEQ) return;
    body.innerHTML = `<p class="err" style="display:block">关联生成失败：${esc(e.message)}</p>
      <button class="btn ghost" type="button" id="kn-rel-retry">重试</button>`;
    if (state) state.textContent = 'AI 失败';
    const retry = $('kn-rel-retry');
    if (retry) retry.onclick = () => knLoadRelations(type, key);
  }
}

function knRelTargetHTML(t) {
  if (!t) return '';
  const ext = t.dict_entry_id ? ' <span class="kn-rel-ext">词典</span>' : '';
  if (t.type === 'word') {
    const rd = t.reading && t.reading !== t.title ? `（${esc(t.reading)}）` : '';
    const origin = t.origin ? ` <span class="word-origin">${esc(wordOriginLabel(t.origin))}</span>` : '';
    return `${esc(t.title)}${rd}${origin}${ext}${t.meaning ? `<span class="kn-rel-mean">${esc(t.meaning)}</span>` : ''}`;
  }
  return `${esc(t.title)}${ext}${t.meaning ? `<span class="kn-rel-mean">${esc(t.meaning)}</span>` : ''}`;
}

function knRenderRelations(r) {
  const body = $('kn-rel-body');
  const state = $('kn-rel-state');
  if (!body) return;
  const items = r.items || [];
  if (state) state.textContent = r.cached ? 'AI 缓存' : 'AI 生成';
  if (!items.length) {
    body.innerHTML = '<p class="hint">AI 暂时没有找到可靠的关联知识点。</p>';
    return;
  }
  body.innerHTML = items.map((it, idx) => {
    const ev = it.evidence || null;
    const ex = ev && ev.jp ? `<div class="kn-rel-ex"><span class="kn-ex-k">${ev.source === 'llm' ? 'AI 例句' : '例句'}</span>${esc(ev.jp)}<button class="kn-say kn-say-sm" type="button" data-ev="${idx}" title="朗读例句" aria-label="朗读例句">${SVG_SPEAK}</button>${ev.zh ? `<div class="kn-ex-zh">${esc(ev.zh)}</div>` : ''}</div>` : '';
    return `<div class="kn-relrow" data-id="${escAttr(it.id)}">
      <div class="kn-relhead">
        <span class="kn-rel-tag">${esc(it.label || it.rel)}</span>
        <button class="kn-rel-target" type="button" data-t="${escAttr(it.target.type)}" data-k="${escAttr(it.target.key)}" data-dict="${it.target.dict_entry_id || ''}" data-title="${escAttr(it.target.title || '')}" data-read="${escAttr(it.target.reading || '')}">${knRelTargetHTML(it.target)}</button>
      </div>
      <div class="kn-rel-reason">${esc(it.reason || '')}</div>
      ${ex}
      <button class="kn-rel-hide" type="button" data-id="${escAttr(it.id)}">不准确，隐藏</button>
    </div>`;
  }).join('') + '<p class="hint">点关联目标继续展开；不准确的可隐藏，之后不再出现。</p>';

  body.querySelectorAll('.kn-rel-target').forEach(el => {
    el.onclick = () => {
      if (el.dataset.dict) {
        dictLookupWord(el.dataset.title, el.dataset.read || el.dataset.title);
        return;
      }
      knOpenNode(el.dataset.t, el.dataset.k, { push: true });
    };
  });
  body.querySelectorAll('.kn-say[data-ev]').forEach(el => {
    const it = items[parseInt(el.dataset.ev, 10)];
    el.onclick = e => { e.stopPropagation(); if (it && it.evidence) sayAudio(it.evidence.jp, el); };
  });
  body.querySelectorAll('.kn-rel-hide').forEach(el => {
    el.onclick = async e => {
      e.stopPropagation();
      const id = el.dataset.id;
      el.disabled = true;
      try {
        await api('/knowledge/relations/hide', { method: 'POST', body: JSON.stringify({ id }) });
        const row = el.closest('.kn-relrow');
        if (row) row.remove();
        if (!body.querySelector('.kn-relrow')) body.innerHTML = '<p class="hint">已隐藏这条关联。</p>';
      } catch (err) {
        el.disabled = false;
        toast('隐藏失败：' + err.message);
      }
    };
  });
}

// ===== 影视本 =====
const VBOOK = {
  series: [], episodes: [], ep: null, items: [], cur: -1, muted: false,
  obs: null, anaEp: null, anaTab: 'words', wordsByEp: {}, grammarByEp: {},
  drag: null, dragging: false, animating: false, tweenRAF: 0, finishTween: null, swipeSuppress: 0, wheelLock: 0,
};

function vbookFmt(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}
function vbookHira(rd) {
  return String(rd || '').replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
}
function vbookIsKata(s) {
  return !!s && /^[\u30a1-\u30f6\u30fc]+$/.test(s);
}

async function vbookGo() {
  go('videobook');
  await vbookLoad();
}

async function vbookLoad() {
  const box = $('vb-series');
  box.innerHTML = '<div class="card"><p class="hint">加载中…</p></div>';
  try {
    const d = await api('/videobooks/series');
    VBOOK.series = d.items || [];
    if (!VBOOK.series.length) {
      box.innerHTML = '<div class="card"><p class="hint">暂无影视内容。</p></div>';
      $('vb-stat').textContent = '0 部';
      return;
    }
    let html = '', total = 0;
    for (const s of VBOOK.series) {
      const e = await api('/videobooks/series/' + encodeURIComponent(s.id) + '/episodes');
      const eps = e.items || [];
      total += eps.length;
      html += `<div class="card vb-season">
        <div class="card-head"><h2>${esc(s.title)}</h2><span class="status-chip">${eps.length} 集</span></div>
        <p class="hint">${esc(s.description || '')}</p>
        <div class="vb-episodes">${eps.map(it => `<button class="vb-episode" type="button" data-id="${escAttr(it.id)}"><b>${esc(it.title || ('第' + it.ep_no + '集'))}</b><span class="hint">${it.sentence_count} 句 · ${Math.max(1, Math.round((it.duration_ms || 0) / 60000))} 分钟</span></button>`).join('')}</div>
      </div>`;
    }
    box.innerHTML = html;
    $('vb-stat').textContent = VBOOK.series.length + ' 部 · ' + total + ' 集';
    box.querySelectorAll('.vb-episode').forEach(b => b.onclick = () => vbookOpenFeed(b.dataset.id));
  } catch (e) {
    box.innerHTML = '<div class="card"><p class="hint">加载失败：' + esc(e.message) + '</p></div>';
  }
}

function vbookCardHTML(s, i) {
  return `<section class="vbcard" data-i="${i}" data-seq="${s.seq}">
    <div class="vb-video"><video src="${escAttr(s.clip_url)}" loop playsinline preload="none" muted></video>
      <div class="vb-playicon" hidden>▶</div>
      <div class="vb-meta">${s.flag ? `<span class="vb-flag">${esc(s.flag)}</span>` : ''}<span class="vb-time">${vbookFmt(s.start_ms)} – ${vbookFmt(s.end_ms)}</span></div>
    </div>
    <div class="vb-text">
      <div class="vb-seq">第 ${s.seq} 句</div>
      <div class="vb-jp">${rubyHTML(s.ruby_tokens) || esc(s.text)}</div>
      <div class="vb-zh">${esc(s.translation || '')}</div>
      <div class="vb-hint">点词查词 · 点画面暂停/继续</div>
    </div>
  </section>`;
}

async function vbookOpenFeed(epId, seq) {
  if (!epId) return;
  const request = requests.begin('video-feed');
  try {
    const d = await api('/videobooks/episodes/' + encodeURIComponent(epId) + '/sentences', request);
    vbookResetMotion();
    VBOOK.ep = d.episode;
    VBOOK.items = d.items || [];
    VBOOK.cur = -1;
    VBOOK.muted = false;
    const sc = $('vbfeed-scroll');
    sc.innerHTML = VBOOK.items.map((s, i) => vbookCardHTML(s, i)).join('');
    $('vbfeed-title').textContent = (VBOOK.ep.title || '剧集') + ' · ' + VBOOK.items.length + ' 句';
    $('vbfeed-count').textContent = '1 / ' + VBOOK.items.length;
    $('vbfeed-sound').textContent = '🔊';
    VBOOK.rate = parseFloat(localStorage.getItem('ts_vb_rate') || '1') || 1;
    $('vbfeed-speed').textContent = VBOOK.rate.toFixed(1) + '×';
    const hideZh = localStorage.getItem('ts_vb_hide_zh') === '1';
    document.body.classList.toggle('vb-hide-zh', hideZh);
    $('vbfeed-zh').classList.toggle('off', hideZh);
    document.body.classList.toggle('vb-hint-off', localStorage.getItem('ts_vb_hint_off') === '1');
    $('vbfeed-bar-fill').style.width = '0%';
    $('vbfeed').hidden = false;
    vbookSearchClear(true);
    vbookHideSentenceAnalysis(true);
    document.body.classList.add('vbfeed-on');
    sc.scrollTop = 0;
    sc.onclick = (e) => {
      if (Date.now() < VBOOK.swipeSuppress) return;
      const vid = e.target.closest('.vb-video');
      if (!vid) return;
      const card = vid.closest('.vbcard');
      if (card && parseInt(card.dataset.i, 10) === VBOOK.cur) { vbookHintOff(); vbookTogglePlay(); }
    };
    sc.querySelectorAll('video').forEach(v => {
      v.addEventListener('play', () => { const c = v.closest('.vbcard'); const ic = c && c.querySelector('.vb-playicon'); if (ic) ic.hidden = true; });
      v.addEventListener('pause', () => { const c = v.closest('.vbcard'); const ic = c && c.querySelector('.vb-playicon'); if (ic) ic.hidden = false; });
    });
    if (VBOOK.obs) VBOOK.obs.disconnect();
    VBOOK.obs = new IntersectionObserver((es) => {
      if (document.hidden || $('vbfeed').hidden || VBOOK.dragging || VBOOK.animating) return;
      es.forEach((e) => {
        if (e.target.isConnected && e.isIntersecting && e.intersectionRatio >= 0.6) {
          const i = parseInt(e.target.dataset.i, 10);
          if (i >= 0 && i !== VBOOK.cur) vbookActivate(i);
        }
      });
    }, { root: sc, threshold: [0.6] });
    sc.querySelectorAll('.vbcard').forEach(c => VBOOK.obs.observe(c));
    let target = seq || parseInt(localStorage.getItem('ts_vb_' + epId) || '0', 10) || 1;
    target = Math.min(Math.max(1, target), VBOOK.items.length);
    requestAnimationFrame(() => {
      if (!request.current()) return;
      const card = sc.querySelector('.vbcard[data-seq="' + target + '"]');
      if (card) card.scrollIntoView();
      vbookActivate(target - 1);
    });
  } catch (e) {
    if (request.current()) toast('影视本加载失败：' + e.message);
  }
}

// 影视本搜词：在当前集里按词面/读音/释义/外语原形匹配句子，点结果跳到对应卡。
let VBQ_TIMER = 0;
function vbookSearchMatches(q) {
  const ql = q.toLowerCase();
  const qh = vbookHira(q);
  const out = [];
  VBOOK.items.forEach((s, i) => {
    let score = 99, hit = '';
    for (const w of (s.words || [])) {
      const fields = [w.word, w.surface, w.reading, w.meaning].filter(Boolean);
      const o = wordOriginOf(w.word || w.surface, w.reading);
      if (o && o.origin) fields.push(o.origin);
      for (const f of fields) {
        const fl = String(f).toLowerCase();
        const fh = vbookHira(fl);
        if (fl === ql || (qh && fh === qh)) {
          score = 0; hit = w.word || w.surface || String(f);
        } else if (score > 1 && fl.startsWith(ql)) {
          score = 1; hit = w.word || w.surface || String(f);
        } else if (score > 2 && fl.includes(ql)) {
          score = 2; hit = w.word || w.surface || String(f);
        }
      }
    }
    if (score === 99 && String(s.text || '').toLowerCase().includes(ql)) score = 3;
    if (score < 99) out.push({ i, s, score, hit });
  });
  out.sort((a, b) => a.score - b.score || a.s.seq - b.s.seq);
  return out.slice(0, 20);
}

function vbookSearchRender() {
  const q = $('vbfeed-search-q').value.trim();
  const res = $('vbfeed-search-res');
  $('vbfeed-search-clear').hidden = !q;
  if (!q) { res.hidden = true; res.innerHTML = ''; return; }
  const list = vbookSearchMatches(q);
  if (!list.length) {
    res.innerHTML = `<div class="vbfeed-qempty">本集没有找到「${esc(q)}」</div>`;
    res.hidden = false;
    return;
  }
  res.innerHTML = list.map(x => `<button class="vbfeed-qhit" type="button" data-i="${x.i}">
    <span class="vbfeed-qhit-k">第 ${x.s.seq} 句 · ${vbookFmt(x.s.start_ms)}</span>
    <span class="vbfeed-qhit-jp">${esc(x.s.text || '')}</span>
    <span class="vbfeed-qhit-zh">${esc(x.s.translation || '')}</span>
    ${x.hit ? `<span class="vbfeed-qhit-w">命中：${esc(x.hit)}</span>` : ''}
  </button>`).join('');
  res.hidden = false;
  res.querySelectorAll('.vbfeed-qhit').forEach(el => {
    el.onclick = () => vbookSearchJump(parseInt(el.dataset.i, 10));
  });
}

function vbookSearchJump(i) {
  const sc = $('vbfeed-scroll');
  const card = sc.querySelector('.vbcard[data-i="' + i + '"]');
  if (!card) return;
  $('vbfeed-search-res').hidden = true;
  $('vbfeed-search-q').blur();
  vbookTweenScroll(vbookCardOffset(card, sc), 200, () => vbookActivate(i));
}

function vbookSearchClear(blur) {
  const q = $('vbfeed-search-q');
  if (q) q.value = '';
  const res = $('vbfeed-search-res');
  if (res) { res.hidden = true; res.innerHTML = ''; }
  const c = $('vbfeed-search-clear');
  if (c) c.hidden = true;
  if (blur && q && document.activeElement === q) q.blur();
}

function vbookActivate(i) {
  if (i < 0 || i >= VBOOK.items.length) return;
  VBOOK.cur = i;
  VBOOK.pausedByWsd = false;
  const sc = $('vbfeed-scroll');
  sc.querySelectorAll('.vbcard').forEach((c, j) => {
    const v = c.querySelector('video');
    if (!v) return;
    if (j === i) {
      v.playbackRate = VBOOK.rate || 1;
      v.muted = VBOOK.muted;
      v.currentTime = 0;
      v.play().catch(() => {
        if (!VBOOK.muted) { VBOOK.muted = true; v.muted = true; $('vbfeed-sound').textContent = '🔇'; v.play().catch(() => {}); }
      });
    } else {
      v.pause();
    }
  });
  $('vbfeed-count').textContent = (i + 1) + ' / ' + VBOOK.items.length;
  $('vbfeed-bar-fill').style.width = ((i + 1) / VBOOK.items.length * 100).toFixed(2) + '%';
  if (i > 0) vbookHintOff();
  if (VBOOK.ep) localStorage.setItem('ts_vb_' + VBOOK.ep.id, String(i + 1));
}

function vbookHideFeed() {
  requests.cancel('video-feed');
  VBOOK.pausedByWsd = false;
  vbookResetMotion();
  vbookSearchClear(true);
  vbookHideSentenceAnalysis(true);
  const sc = $('vbfeed-scroll');
  if (sc) {
    sc.querySelectorAll('video').forEach(v => { try { v.pause(); } catch (e) {} });
  }
  $('vbfeed').hidden = true;
  document.body.classList.remove('vbfeed-on');
  if (VBOOK.obs) { VBOOK.obs.disconnect(); VBOOK.obs = null; }
}

// ===== 影视本竖滑：跟手拖拽 + 距离/速度落定，一次手势最多翻一句 =====
function vbookFeedEl() { return $('vbfeed-scroll'); }
function vbookFeedCards() { return vbookFeedEl().querySelectorAll('.vbcard'); }
function vbookCardOffset(card, sc) {
  sc = sc || vbookFeedEl();
  return card.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
}
function vbookReducedMotion() {
  return reducedMotion();
}
function vbookResetMotion() {
  clearTimeout(vbookVPTimer);
  vbookVPTimer = 0;
  VBOOK.drag = null;
  VBOOK.dragging = false;
  vbookStopTween();
  vbookEndDragVisual();
}
function vbookStopTween() {
  if (VBOOK.tweenRAF) cancelAnimationFrame(VBOOK.tweenRAF);
  VBOOK.tweenRAF = 0;
  VBOOK.finishTween = null;
  VBOOK.animating = false;
  if (!VBOOK.dragging) vbookFeedEl().classList.remove('nosnap');
}
function vbookTweenScroll(toTop, dur, onDone) {
  const sc = vbookFeedEl();
  if (VBOOK.animating) vbookStopTween();
  if (vbookReducedMotion() || document.hidden || $('vbfeed').hidden) dur = 0;
  VBOOK.animating = true;
  sc.classList.add('nosnap');
  const from = sc.scrollTop;
  const delta = toTop - from;
  const done = () => {
    if (document.hidden || $('vbfeed').hidden) { vbookStopTween(); return; }
    sc.scrollTop = toTop;
    vbookStopTween();
    if (onDone) onDone();
  };
  if (!dur || Math.abs(delta) < 1) { done(); return; }
  VBOOK.finishTween = done;
  const t0 = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - t0) / dur);
    if (p >= 1 || vbookReducedMotion()) { done(); return; }
    sc.scrollTop = from + delta * (1 - Math.pow(1 - p, 3));
    VBOOK.tweenRAF = requestAnimationFrame(step);
  };
  VBOOK.tweenRAF = requestAnimationFrame(step);
}
function vbookDragVel(d, x, y) {
  const s = (d.samples || []).concat([{ x, y, t: Date.now() }]);
  if (s.length < 2) return 0;
  const last = s[s.length - 1];
  let first = s[0];
  for (let i = s.length - 1; i >= 0; i--) {
    first = s[i];
    if (last.t - s[i].t >= 100) break;
  }
  const dt = Math.max(1, last.t - first.t);
  return (last.y - first.y) / dt;
}
function vbookEndDragVisual() {
  const sc = vbookFeedEl();
  sc.style.transition = '';
  sc.style.transform = '';
}
function vbookAbortDrag(d) {
  if (!d) return;
  VBOOK.dragging = false;
  VBOOK.animating = false;
  const sc = vbookFeedEl();
  vbookEndDragVisual();
  sc.classList.remove('nosnap');
  const card = vbookFeedCards()[Math.max(0, VBOOK.cur)];
  if (card) sc.scrollTop = vbookCardOffset(card, sc);
}
(function initVbookSwipe() {
  const sc = vbookFeedEl();
  if (!sc) return;
  sc.addEventListener('touchstart', (e) => {
    if ($('vbfeed').hidden || !$('vbsa').hidden || e.touches.length !== 1 || VBOOK.items.length < 2) {
      const d = VBOOK.drag;
      VBOOK.drag = null;
      vbookAbortDrag(d);
      return;
    }
    vbookStopTween();
    sc.classList.add('nosnap');
    sc.style.transition = 'none';
    sc.style.transform = '';
    const t = e.touches[0];
    VBOOK.drag = {
      x0: t.clientX, y0: t.clientY, top0: sc.scrollTop, idx0: Math.max(0, VBOOK.cur),
      axis: '', moved: false, samples: [{ x: t.clientX, y: t.clientY, t: Date.now() }],
    };
    VBOOK.dragging = true;
  }, { passive: true });

  sc.addEventListener('touchmove', (e) => {
    const d = VBOOK.drag;
    if (!d || !VBOOK.dragging) return;
    if (e.touches.length > 1) {
      VBOOK.drag = null;
      vbookAbortDrag(d);
      return;
    }
    const t = e.touches[0];
    const dx = t.clientX - d.x0;
    const dy = t.clientY - d.y0;
    if (!d.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      d.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? 'x' : 'y';
      if (d.axis === 'x') { d.moved = true; return; }
    }
    if (d.axis !== 'y') return;
    e.preventDefault();
    d.moved = true;
    const now = Date.now();
    if (!d.samples.length || now - d.samples[d.samples.length - 1].t >= 16) {
      d.samples.push({ x: t.clientX, y: t.clientY, t: now });
      if (d.samples.length > 8) d.samples.shift();
    }
    const h = sc.clientHeight || 1;
    const maxTop = Math.max(0, sc.scrollHeight - h);
    const lo = Math.max(0, d.top0 - h);
    const hi = Math.min(maxTop, d.top0 + h);
    let want = d.top0 - dy;
    if (want < lo) want = lo - (lo - want) * 0.18;
    if (want > hi) want = hi + (want - hi) * 0.18;
    let rb = 0;
    if (want < 0) rb = dy - d.top0;
    else if (want > maxTop) rb = -(d.top0 - dy - maxTop);
    sc.scrollTop = Math.min(maxTop, Math.max(0, want));
    sc.style.transform = rb && !vbookReducedMotion() ? `translate3d(0, ${Math.max(-70, Math.min(70, rb * 0.3))}px, 0)` : '';
  }, { passive: false });

  const finish = (e) => {
    const d = VBOOK.drag;
    VBOOK.drag = null;
    if (!d) return;
    if (d.moved) VBOOK.swipeSuppress = Date.now() + 400;
    const sc2 = vbookFeedEl();
    if (!d.axis || d.axis === 'x') {
      VBOOK.dragging = false;
      sc2.classList.remove('nosnap');
      vbookEndDragVisual();
      const card = vbookFeedCards()[Math.max(0, VBOOK.cur)];
      if (card) {
        const off = vbookCardOffset(card, sc2);
        if (Math.abs(sc2.scrollTop - off) > 1) sc2.scrollTop = off;
      }
      return;
    }
    const t = e.changedTouches && e.changedTouches[0];
    if (!t) { vbookAbortDrag(d); return; }
    const dy = t.clientY - d.y0;
    const h = sc2.clientHeight || 1;
    const dist = Math.abs(dy);
    const v = vbookDragVel(d, t.clientX, t.clientY);
    const commit = dist >= h * 0.16 || (Math.abs(v) >= 0.35 && dist >= 18);
    const dir = dy < 0 ? 1 : -1;
    let target = d.idx0 + (commit ? dir : 0);
    target = Math.max(0, Math.min(VBOOK.items.length - 1, target));
    VBOOK.dragging = false;
    vbookEndDragVisual();
    const card = vbookFeedCards()[target];
    if (!card) { sc2.classList.remove('nosnap'); return; }
    vbookTweenScroll(vbookCardOffset(card, sc2), commit ? 200 : 120, () => {
      if (target !== d.idx0) vbookActivate(target);
    });
  };
  sc.addEventListener('touchend', finish, { passive: true });
  sc.addEventListener('touchcancel', (e) => {
    const d = VBOOK.drag;
    VBOOK.drag = null;
    vbookAbortDrag(d);
  }, { passive: true });

  // 桌面滚轮/触控板：一次滚动手势最多翻一句
  sc.addEventListener('wheel', (e) => {
    if ($('vbfeed').hidden || !$('vbsa').hidden) return;
    if (Math.abs(e.deltaY) < Math.abs(e.deltaX) || Math.abs(e.deltaY) < 6) return;
    e.preventDefault();
    if (VBOOK.dragging || VBOOK.animating || Date.now() < VBOOK.wheelLock) return;
    VBOOK.wheelLock = Date.now() + 650;
    const target = Math.max(0, Math.min(VBOOK.items.length - 1, Math.max(0, VBOOK.cur) + (e.deltaY > 0 ? 1 : -1)));
    if (target === VBOOK.cur) return;
    const card = vbookFeedCards()[target];
    if (!card) return;
    vbookTweenScroll(vbookCardOffset(card, sc), 200, () => vbookActivate(target));
  }, { passive: false });
})();

// 只结算仍在运行的目标。直接拖动继续交给手指，下一次松手重新读取偏好。
function finishDrawerExits() {
  if (WSD_HIDE_TIMER) wsdFinishExit();
  if (VBSA_HIDE_TIMER) vbsaFinishExit();
}
function onPlayerMotionChange(e) {
  if (!e.matches) return;
  finishDrawerExits();
  WSF.jumpAnim?.();
  if (wsfDrag) wsfScrollEl().style.transform = '';
  if (VBOOK.drag) vbookFeedEl().style.transform = '';
  wsfFinishTween?.();
  VBOOK.finishTween?.();
}
const playerMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
if (playerMotionQuery?.addEventListener) playerMotionQuery.addEventListener('change', onPlayerMotionChange);
else playerMotionQuery?.addListener?.(onPlayerMotionChange);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  finishDrawerExits();
  resetWsdGrab();
  resetVbsaGrab?.();
  if (!$('vbfeed').hidden) vbookResetMotion();
});

// 地址栏伸缩/旋转后把当前卡复位，避免停在两张卡中间
let vbookVPTimer = 0;
addEventListener('resize', () => {
  if ($('vbfeed').hidden) return;
  clearTimeout(vbookVPTimer);
  vbookVPTimer = setTimeout(() => {
    vbookVPTimer = 0;
    if (VBOOK.dragging || VBOOK.animating) return;
    const sc = vbookFeedEl();
    const card = vbookFeedCards()[Math.max(0, VBOOK.cur)];
    if (card) sc.scrollTop = vbookCardOffset(card, sc);
  }, 180);
});

function vbookToggleWordPhrases(row) {
  if (!row) return;
  const panel = row.querySelector('.vbsa-wphrases');
  if (!panel) return;
  const open = panel.hidden;
  panel.hidden = !open;
  row.classList.toggle('open', open);
  const btn = row.querySelector('.vbsa-wexpand');
  if (btn) btn.setAttribute('aria-expanded', String(open));
}

function vbookOpenSentenceAnalysis() {
  const s = VBOOK.items[VBOOK.cur];
  if (!s) return;
  if (VBSA_HIDE_TIMER) vbsaFinishExit();
  resetVbsaGrab?.();
  const card = document.querySelector('#vbfeed-scroll .vbcard[data-i="' + VBOOK.cur + '"]');
  const v = card && card.querySelector('video');
  if (v) v.loop = false;
  VBOOK.pausedBySheet = !!(v && !v.paused);
  if (v && !v.paused) { try { v.pause(); } catch (e) {} }
  $('vbsa-title').textContent = '第 ' + s.seq + ' 句 · 本句生词与语法';
  vbookHintOff();
  const words = (s.words || []).slice().sort((a, b) => (a.in_notebook ? 1 : 0) - (b.in_notebook ? 1 : 0));
  const grams = s.grammar || [];
  const ai = s.analysis && Array.isArray(s.analysis.chunks) && s.analysis.chunks.length ? s.analysis : null;
  const jp = rubyHTML(s.ruby_tokens) || esc(s.text);
  let html = `<div class="vbsa-sent"><div class="vbsa-sent-main"><div class="vbsa-sent-jp">${jp}</div><div class="vbsa-sent-zh">${esc(s.translation || '')}</div></div><button class="vbsa-sent-play" type="button" title="播放本句" aria-label="播放本句">${SVG_SPEAK}</button></div>`;
  if (ai) {
    html += '<div class="vbsa-sec" id="vbsa-sec-ai">AI 整句解析</div>';
    html += '<div class="vbsa-ai">';
    html += `<div class="vbsa-ai-chunks">${ai.chunks.map((c, ci) => `<div class="vbsa-ai-chunk"><span class="vbsa-ai-cj">${rubyHTML(c.ruby_tokens, 'plain') || esc(c.jp)}</span><span class="vbsa-ai-cr">${esc(c.role || '')}</span><button class="vbsa-ai-cspk" type="button" data-ci="${ci}" title="播放这个成份" aria-label="播放这个成份">${SVG_SPEAK}</button><div class="vbsa-ai-cz">${esc(c.zh || '')}</div></div>`).join('')}</div>`;
    if (ai.structure) html += `<div class="vbsa-ai-row"><span class="vbsa-ai-k">骨架</span><div>${esc(ai.structure)}</div></div>`;
    if (ai.grammar) html += `<div class="vbsa-ai-row"><span class="vbsa-ai-k">语法</span><div>${esc(ai.grammar)}</div></div>`;
    if (ai.literal) html += `<div class="vbsa-ai-row"><span class="vbsa-ai-k">直译</span><div>${esc(ai.literal)}</div></div>`;
    if (Array.isArray(ai.tips) && ai.tips.length) html += `<div class="vbsa-ai-tips"><span class="vbsa-ai-k">提示</span><ul>${ai.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
    html += '</div>';
  }
  html += `<div class="vbsa-sec" id="vbsa-sec-words">本句生词${words.length ? ' · ' + words.length : ''}</div>`;
  if (words.length) {
    html += words.map((w, wi) => {
      const rd = vbookIsKata(w.word) ? '' : (w.reading || '');
      const varNote = w.surface && w.surface !== w.word ? `<span class="vbsa-var">句中：${esc(w.surface)}</span>` : '';
      const matched = (w.phrases || []).map((p, pi) => ({ p, pi }));
      const forms = w.forms && w.forms.te ? w.forms : null;
      const formHTML = forms ? `<div class="vbsa-wforms"><span><b>辞书</b>${esc(w.word)}</span><span><b>本句</b>${esc(w.surface || w.word)}</span><span><b>て形</b>${esc(forms.te)}</span><span><b>た形</b>${esc(forms.ta)}</span><span><b>ない形</b>${esc(forms.nai)}</span></div>` : '';
      const canExpand = matched.length || !!forms;
      const chev = canExpand ? `<button class="vbsa-wexpand" type="button" title="展开搭配与变形" aria-label="展开搭配与变形" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></button>` : '';
      const phrasesHTML = matched.length ? `<div class="vbsa-wph-title">常用搭配</div>${matched.map(({ p, pi }) => `<div class="vbsa-phrase"><div class="vbsa-ph-main"><div class="vbsa-ph-jp">${rubyHTML(p.ruby_tokens, 'plain') || esc(p.jp)}</div><div class="vbsa-ph-zh">${esc(p.zh || '')}</div></div><button class="vbsa-pspk" type="button" data-wi="${wi}" data-pi="${pi}" title="播放短语" aria-label="播放短语">${SVG_SPEAK}</button></div>`).join('')}` : '';
      const phHTML = canExpand ? `<div class="vbsa-wphrases" hidden>${formHTML}${phrasesHTML}</div>` : '';
      const assocBtn = `<button class="vbsa-assoc" type="button" data-wi="${wi}" title="联想近义词、反义词、关联词" aria-label="联想"><span class="ic">${SVG_BULB}</span><span class="tx">联想</span></button>`;
      return `<div class="vbsa-wrow${w.in_notebook ? ' known' : ''}${canExpand ? ' expandable' : ''}" data-wi="${wi}"><div class="vbsa-whead"><span class="vbsa-w" data-w="${escAttr(w.word)}">${esc(w.word)}</span>${rd ? `<span class="vbsa-rd">${esc(rd)}</span>` : ''}<span class="vbsa-pos">${esc(w.pos || '')}</span>${w.in_notebook ? '<span class="vbsa-known">已收录</span>' : ''}<div class="vbsa-wacts">${assocBtn}${chev}<button class="vbsa-spk" type="button" title="播放发音" aria-label="播放发音">${SVG_SPEAK}</button></div></div><div class="vbsa-wbody"><span class="vbsa-mean">${esc(w.meaning || '')}</span>${wordOriginHTML(w.word, w.reading)}${varNote}</div>${phHTML}</div>`;
    }).join('');
  } else {
    html += '<p class="hint">本句没有需要单独记的生词。</p>';
  }
  html += `<div class="vbsa-sec" id="vbsa-sec-grammar">本句语法${grams.length ? ' · ' + grams.length : ''}</div>`;
  if (grams.length) {
    html += grams.map((g, gi) => {
      const ex = g.example ? `<div class="vbsa-gex"><span class="vbsa-gex-tag">例</span><div class="vbsa-gex-main"><div class="vbsa-gex-jp">${esc(g.example)}</div><div class="vbsa-gex-zh">${esc(g.example_zh || '')}</div></div><button class="vbsa-gex-spk" type="button" data-i="${gi}" title="播放例句" aria-label="播放例句">${SVG_SPEAK}</button></div>` : '';
      return `<div class="vbsa-g"><div class="vbsa-gp">${esc(g.pattern)}${g.level ? `<span class="vbsa-glv">${esc(g.level)}</span>` : ''}</div>${g.connect ? `<div class="vbsa-gc">接续：${esc(g.connect)}</div>` : ''}<div class="vbsa-ge">${esc(g.explanation)}</div>${g.in_sentence ? `<div class="vbsa-guse"><b>本句中</b>${esc(g.in_sentence)}</div>` : ''}${ex}</div>`;
    }).join('');
  } else {
    html += '<p class="hint">本句没有需要标注的语法点，直接跟读语感即可。</p>';
  }
  $('vbsa-body').innerHTML = html;
  $('vbsa-body').querySelectorAll('.vbsa-w').forEach(el => el.onclick = () => dictLookupWord(el.dataset.w, el.dataset.w));
  $('vbsa-body').querySelectorAll('.vbsa-assoc').forEach(el => {
    el.onclick = (e) => {
      e.stopPropagation();
      const w = words[Number(el.dataset.wi)];
      if (w) vbookAssocOpen(w, el);
    };
  });
  const playSentence = () => {
    VBOOK.pausedBySheet = false;
    if (!v) return;
    if (v.paused) {
      try { wsStopAudio(); } catch (e) {}
      v.currentTime = 0;
      v.muted = VBOOK.muted;
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };
  const splay = $('vbsa-body').querySelector('.vbsa-sent-play');
  if (splay) splay.onclick = playSentence;
  $('vbsa-body').querySelectorAll('.vbsa-spk').forEach((el, i) => {
    el.onclick = (e) => {
      e.stopPropagation();
      VBOOK.pausedBySheet = false;
      if (v && !v.paused) { try { v.pause(); } catch (e2) {} }
      const w = words[i];
      if (w) dictSpeak(w.word, vbookIsKata(w.word) ? '' : (w.reading || ''), el);
    };
  });
  $('vbsa-body').querySelectorAll('.vbsa-wrow.expandable').forEach(row => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('.vbsa-w, .vbsa-spk, .vbsa-assoc, .vbsa-wexpand, .vbsa-pspk, .vbsa-wphrases')) return;
      vbookToggleWordPhrases(row);
    });
  });
  $('vbsa-body').querySelectorAll('.vbsa-wexpand').forEach(btn => {
    btn.onclick = (e) => { e.stopPropagation(); vbookToggleWordPhrases(btn.closest('.vbsa-wrow')); };
  });
  $('vbsa-body').querySelectorAll('.vbsa-pspk').forEach(el => {
    el.onclick = (e) => {
      e.stopPropagation();
      VBOOK.pausedBySheet = false;
      if (v && !v.paused) { try { v.pause(); } catch (e2) {} }
      const w = words[Number(el.dataset.wi)];
      const p = w && w.phrases && w.phrases[Number(el.dataset.pi)];
      if (p) dictSpeak(p.jp, '', el);
    };
  });
  $('vbsa-body').querySelectorAll('.vbsa-gex-spk').forEach(el => {
    el.onclick = (e) => {
      e.stopPropagation();
      VBOOK.pausedBySheet = false;
      if (v && !v.paused) { try { v.pause(); } catch (e2) {} }
      const g = grams[Number(el.dataset.i)];
      if (g && g.example) dictSpeak(g.example, '', el);
    };
  });
  $('vbsa-body').querySelectorAll('.vbsa-ai-cspk').forEach(el => {
    el.onclick = (e) => {
      e.stopPropagation();
      VBOOK.pausedBySheet = false;
      if (v && !v.paused) { try { v.pause(); } catch (e2) {} }
      const c = ai && ai.chunks[Number(el.dataset.ci)];
      if (c) dictSpeak(c.jp, '', el);
    };
  });
  const tabsBar = $('vbsa-tabs');
  const vbsaBody = $('vbsa-body');
  vbsaBody.scrollTop = 0;
  if (tabsBar) {
    let activeSet = false;
    tabsBar.querySelectorAll('.vbsa-tab').forEach(btn => {
      const sec = document.getElementById('vbsa-sec-' + btn.dataset.tab);
      btn.hidden = !sec;
      btn.classList.remove('on');
      if (!sec) return;
      if (!activeSet) { btn.classList.add('on'); activeSet = true; }
      btn.onclick = () => {
        const delta = sec.getBoundingClientRect().top - vbsaBody.getBoundingClientRect().top;
        vbsaBody.scrollTo({ top: vbsaBody.scrollTop + delta - 6, behavior: vbookReducedMotion() ? 'auto' : 'smooth' });
        tabsBar.querySelectorAll('.vbsa-tab').forEach(x => x.classList.toggle('on', x === btn));
      };
    });
    tabsBar.hidden = !activeSet;
  }
  $('vbsa').hidden = false;
}

function vbsaFinishExit() {
  clearTimeout(VBSA_HIDE_TIMER);
  VBSA_HIDE_TIMER = 0;
  const box = $('vbsa');
  box.classList.remove('closing');
  box.inert = false;
}

function vbookHideSentenceAnalysis(silent, dragged = false) {
  const box = $('vbsa');
  if (!box || box.hidden) {
    if (VBSA_HIDE_TIMER) vbsaFinishExit();
    return;
  }
  assocClose();
  resetVbsaGrab?.();
  box.hidden = true;
  if (dragged && !vbookReducedMotion() && !document.hidden) {
    box.inert = true;
    box.classList.add('closing');
    VBSA_HIDE_TIMER = setTimeout(vbsaFinishExit, 200);
  }
  const card = document.querySelector('#vbfeed-scroll .vbcard[data-i="' + VBOOK.cur + '"]');
  const v = card && card.querySelector('video');
  if (v) v.loop = true;
  const resume = !silent && VBOOK.pausedBySheet;
  VBOOK.pausedBySheet = false;
  if (!resume || $('vbfeed').hidden) return;
  if (v && v.paused) { v.muted = VBOOK.muted; v.play().catch(() => {}); }
}

function vbookHintOff() {
  if (document.body.classList.contains('vb-hint-off')) return;
  document.body.classList.add('vb-hint-off');
  try { localStorage.setItem('ts_vb_hint_off', '1'); } catch (e) {}
}

// 影视本生词联想：复用生词本浮层样式，按词缓存；点联想词直接查词。
let VB_ASSOC_KEY = null;
function vbookAssocOpen(w, btn) {
  const key = (w.word || '') + '|' + (w.reading || '');
  if (ASSOC_POP && VB_ASSOC_KEY === key) { assocClose(); VB_ASSOC_KEY = null; return; }
  assocClose();
  VB_ASSOC_KEY = key;
  ASSOC_WORD = 'vb:' + key;
  const pop = document.createElement('div');
  pop.className = 'assoc-pop vb-assoc';
  pop._btn = btn;
  pop.innerHTML = `
    <div class="assoc-head">
      <span class="assoc-title"><span class="ic">${SVG_BULB}</span>联想</span>
      <button class="assoc-x" title="关闭">✕</button>
    </div>
    <div class="assoc-sub">${esc(w.surface || w.word)}${w.reading ? '（' + esc(w.reading) + '）' : ''}${w.meaning ? ' · ' + esc(w.meaning) : ''}</div>
    <div class="assoc-body"></div>`;
  document.body.appendChild(pop);
  ASSOC_POP = pop;
  pop.querySelector('.assoc-x').onclick = (e) => { e.stopPropagation(); assocClose(); };
  assocPlace(btn);
  document.addEventListener('click', assocOutside, true);
  document.addEventListener('keydown', assocEsc, true);
  window.addEventListener('scroll', assocScroll, true);
  window.addEventListener('resize', assocClose);
  vbookAssocLoad(pop, w);
}

async function vbookAssocLoad(pop, w) {
  const key = 'vb:' + (w.word || '') + '|' + (w.reading || '');
  const body = pop.querySelector('.assoc-body');
  const cached = ASSOC_CACHE.get(key);
  if (cached) { vbookAssocRender(pop, w, cached); return; }
  body.innerHTML = '<p class="assoc-hint">正在联想…（首次生成约需十几秒，之后直接读缓存）</p>';
  try {
    const qs = new URLSearchParams({
      surface: w.word || '', reading: w.reading || '',
      pos: w.pos || '', meaning: w.meaning || '',
    }).toString();
    const r = await api('/videobooks/words/association?' + qs);
    ASSOC_CACHE.set(key, r.groups);
    if (ASSOC_POP === pop) vbookAssocRender(pop, w, r.groups);
  } catch (e) {
    if (ASSOC_POP !== pop) return;
    body.innerHTML = `<p class="assoc-hint">${esc(e.message || '联想失败，请重试')}</p>
      <button class="wclip-swap assoc-retry">重试 ↻</button>`;
    body.querySelector('.assoc-retry').onclick = (ev) => { ev.stopPropagation(); vbookAssocLoad(pop, w); };
    assocPlace(pop._btn);
  }
}

function vbookAssocRender(pop, w, groups) {
  const body = pop.querySelector('.assoc-body');
  let html = '';
  for (const [key, label] of ASSOC_GROUPS) {
    const list = (groups && groups[key]) || [];
    if (!list.length) continue;
    html += `<div class="assoc-group"><div class="assoc-glabel">${label}</div><div class="assoc-chips">`;
    list.forEach((it, i) => {
      html += `<div class="assoc-cell">
        <button class="assoc-chip vb" data-g="${key}" data-i="${i}" title="查词">
          <span class="aw">${rubyWordHTML(it.surface, it.reading)}</span>
          <span class="am">${esc(it.meaning || '')}</span>
        </button>
        <button class="assoc-say" data-g="${key}" data-i="${i}" title="听发音" aria-label="听发音">${SVG_SPEAK}</button>
      </div>`;
    });
    html += '</div></div>';
  }
  body.innerHTML = html || '<p class="assoc-hint">没有找到相关词</p>';
  body.querySelectorAll('.assoc-chip').forEach(btn => {
    const it = groups[btn.dataset.g][Number(btn.dataset.i)];
    btn.onclick = (e) => {
      e.stopPropagation();
      assocClose();
      dictLookupWord(it.surface, it.surface);
    };
  });
  body.querySelectorAll('.assoc-say').forEach(btn => {
    const it = groups[btn.dataset.g][Number(btn.dataset.i)];
    btn.onclick = (e) => {
      e.stopPropagation();
      sayAudio(it.surface, btn, false, it.reading ? [[it.surface, it.reading]] : null);
    };
  });
  assocPlace(pop._btn);
}
function vbookApplyRate() {
  const r = VBOOK.rate || 1;
  document.querySelectorAll('#vbfeed-scroll video').forEach(v => { v.playbackRate = r; });
}
function vbookCycleSpeed() {
  const rates = [1, 0.8, 0.6];
  const i = rates.indexOf(VBOOK.rate || 1);
  VBOOK.rate = rates[(i + 1) % rates.length];
  try { localStorage.setItem('ts_vb_rate', String(VBOOK.rate)); } catch (e) {}
  $('vbfeed-speed').textContent = VBOOK.rate.toFixed(1) + '×';
  vbookApplyRate();
}
function vbookToggleZh() {
  const off = !document.body.classList.contains('vb-hide-zh');
  document.body.classList.toggle('vb-hide-zh', off);
  $('vbfeed-zh').classList.toggle('off', off);
  try { localStorage.setItem('ts_vb_hide_zh', off ? '1' : '0'); } catch (e) {}
}

function vbookTogglePlay() {
  const card = document.querySelector('#vbfeed-scroll .vbcard[data-i="' + VBOOK.cur + '"]');
  const v = card && card.querySelector('video');
  if (!v) return;
  if (v.paused) {
    v.muted = VBOOK.muted;
    v.play().catch(() => {
      VBOOK.muted = true; v.muted = true; $('vbfeed-sound').textContent = '🔇';
      v.play().catch(() => {});
    });
  } else {
    v.pause();
  }
}

function vbookAsk(s) {
  vbookHideFeed();
  AI_CTX = { text: s.text, ruby_tokens: s.ruby_tokens || [], translation: s.translation || '' };
  aiOpen('vb:' + s.seq, {
    hint: '可以问这句的任何问题：语法、语气、使用场景、近义词辨析…',
    placeholder: '关于这句想问什么？',
    ctxHTML: `
      <div class="txt" style="font-size:15px">${rubyHTML(AI_CTX.ruby_tokens) || esc(AI_CTX.text)}</div>
      <div class="zh">${esc(AI_CTX.translation)}</div>
      <div class="zh lib-meta">${esc((VBOOK.ep && VBOOK.ep.title) || '')} · 第 ${s.seq} 句</div>`,
  });
}

async function vbookOpenAnalysis(tab) {
  if (!VBOOK.ep) return;
  vbookHideFeed();
  VBOOK.anaEp = VBOOK.ep;
  VBOOK.anaTab = tab || 'words';
  $('vb-ana-title').textContent = (VBOOK.ep.title || '剧集') + ' · 学习分析';
  $('vb-ana-sub').textContent = '生词 / 语法';
  go('vbanalysis');
  vbookSwitchTab(VBOOK.anaTab);
  try {
    if (VBOOK.anaTab === 'words') {
      if (!VBOOK.wordsByEp[VBOOK.ep.id]) {
        const d = await api('/videobooks/episodes/' + encodeURIComponent(VBOOK.ep.id) + '/words');
        VBOOK.wordsByEp[VBOOK.ep.id] = d.items || [];
      }
      vbookRenderWords();
    } else {
      if (!VBOOK.grammarByEp[VBOOK.ep.id]) {
        const d = await api('/videobooks/episodes/' + encodeURIComponent(VBOOK.ep.id) + '/grammar');
        VBOOK.grammarByEp[VBOOK.ep.id] = d.items || [];
      }
      vbookRenderGrammar();
    }
  } catch (e) {
    toast('分析加载失败：' + e.message);
  }
}

function vbookSwitchTab(tab) {
  VBOOK.anaTab = tab === 'grammar' ? 'grammar' : 'words';
  document.querySelectorAll('#vb-ana-tabs .vb-tab').forEach(b => b.classList.toggle('on', b.dataset.t === VBOOK.anaTab));
  $('vb-ana-words').hidden = VBOOK.anaTab !== 'words';
  $('vb-ana-grammar').hidden = VBOOK.anaTab !== 'grammar';
  if (VBOOK.anaEp && VBOOK.anaTab === 'words' && !$('vb-ana-words').innerHTML) {
    if (VBOOK.wordsByEp[VBOOK.anaEp.id]) vbookRenderWords();
  }
  if (VBOOK.anaEp && VBOOK.anaTab === 'grammar' && !$('vb-ana-grammar').innerHTML) {
    if (VBOOK.grammarByEp[VBOOK.anaEp.id]) vbookRenderGrammar();
  }
}

function vbookRenderWords() {
  const ep = VBOOK.anaEp;
  const list = (VBOOK.wordsByEp[ep.id] || []);
  const box = $('vb-ana-words');
  if (!list.length) { box.innerHTML = '<div class="card"><p class="hint">暂无生词统计。</p></div>'; return; }
  box.innerHTML = list.map((w, i) => {
    const rd = vbookIsKata(w.word) ? '' : vbookHira(w.reading);
    const ex = VBOOK.items.find(s => s.seq === w.first_seq);
    return `<div class="vb-wrow">
      <span class="vb-wrank">${i + 1}</span>
      <div class="vb-wmain">
        <div class="vb-wtop"><span class="vb-word" data-w="${escAttr(w.word)}">${esc(w.word)}</span>${rd ? `<span class="vb-reading">${esc(rd)}</span>` : ''}<span class="vb-pos">${esc(w.pos)}</span><span class="vb-cnt">×${w.count}</span></div>
        <div class="vb-meaning">${esc(w.meaning)} ${wordOriginHTML(w.word, w.reading)}</div>
        ${ex ? `<a class="vb-ex" data-seq="${w.first_seq}">第 ${w.first_seq} 句 · ${esc(ex.text)}</a>` : ''}
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('.vb-word').forEach(el => el.onclick = () => dictLookupWord(el.dataset.w, el.dataset.w));
  box.querySelectorAll('.vb-ex').forEach(el => el.onclick = () => vbookOpenFeed(ep.id, parseInt(el.dataset.seq, 10)));
}

function vbookRenderGrammar() {
  const ep = VBOOK.anaEp;
  const list = (VBOOK.grammarByEp[ep.id] || []);
  const box = $('vb-ana-grammar');
  if (!list.length) { box.innerHTML = '<div class="card"><p class="hint">暂无语法分析。</p></div>'; return; }
  box.innerHTML = list.map(g => {
    const exs = (g.examples || []).map(e => `<a class="vb-gex" data-seq="${e.seq}"><span class="vb-gjp">${esc(e.jp)}</span><span class="vb-gzh">${esc(e.zh || '')}</span></a>`).join('');
    return `<div class="vb-gcard"><div class="vb-gpat">${esc(g.pattern)}</div><div class="vb-gexp">${esc(g.explanation)}</div>${exs}</div>`;
  }).join('');
  box.querySelectorAll('.vb-gex').forEach(el => el.onclick = () => vbookOpenFeed(ep.id, parseInt(el.dataset.seq, 10)));
}

$('home-vb-btn').onclick = () => vbookGo();
$('home-kn-btn').onclick = goKnowledge;
$('vbfeed-close').onclick = vbookHideFeed;
$('vbfeed-sound').onclick = () => {
  VBOOK.muted = !VBOOK.muted;
  $('vbfeed-sound').textContent = VBOOK.muted ? '🔇' : '🔊';
  const card = $('vbfeed-scroll').querySelector('.vbcard[data-i="' + VBOOK.cur + '"]');
  const v = card && card.querySelector('video');
  if (v) { v.muted = VBOOK.muted; if (!VBOOK.muted) v.play().catch(() => {}); }
};
$('vbfeed-ana').onclick = vbookOpenSentenceAnalysis;
$('vbfeed-search-q').oninput = () => {
  clearTimeout(VBQ_TIMER);
  VBQ_TIMER = setTimeout(vbookSearchRender, 120);
};
onInputKeys($('vbfeed-search-q'), () => {
  vbookSearchRender();
  const first = document.querySelector('#vbfeed-search-res .vbfeed-qhit');
  if (first) first.click();
}, () => vbookSearchClear(false));
$('vbfeed-search-clear').onclick = () => {
  vbookSearchClear(false);
  $('vbfeed-search-q').focus();
};
$('vbfeed-ask').onclick = () => { const s = VBOOK.items[VBOOK.cur]; if (s) vbookAsk(s); };
$('vbfeed-speed').onclick = vbookCycleSpeed;
$('vbfeed-zh').onclick = vbookToggleZh;
$('vbsa-close').onclick = () => vbookHideSentenceAnalysis(false);
$('vbsa-mask').onclick = () => vbookHideSentenceAnalysis(false);
$('vb-ana-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('.vb-tab');
  if (!b) return;
  vbookSwitchTab(b.dataset.t);
  if (!VBOOK.anaEp) return;
  if (VBOOK.anaTab === 'words' && !VBOOK.wordsByEp[VBOOK.anaEp.id]) {
    api('/videobooks/episodes/' + encodeURIComponent(VBOOK.anaEp.id) + '/words')
      .then(d => { VBOOK.wordsByEp[VBOOK.anaEp.id] = d.items || []; vbookRenderWords(); })
      .catch(err => toast('生词加载失败：' + err.message));
  }
  if (VBOOK.anaTab === 'grammar' && !VBOOK.grammarByEp[VBOOK.anaEp.id]) {
    api('/videobooks/episodes/' + encodeURIComponent(VBOOK.anaEp.id) + '/grammar')
      .then(d => { VBOOK.grammarByEp[VBOOK.anaEp.id] = d.items || []; vbookRenderGrammar(); })
      .catch(err => toast('语法加载失败：' + err.message));
  }
});
addEventListener('keydown', (e) => {
  if (skipShortcut(e)) return;
  if ($('vbfeed').hidden) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); vbookHideFeed(); return; }
  if (!$('wsd').hidden || !$('vbsa').hidden) return;
  const sc = $('vbfeed-scroll');
  if (e.key === 'ArrowDown' || e.key === 'PageDown') {
    e.preventDefault(); e.stopPropagation();
    vbookStopTween();
    sc.scrollTo({ top: (VBOOK.cur + 1) * sc.clientHeight, behavior: vbookReducedMotion() ? 'auto' : 'smooth' });
  } else if (e.key === 'ArrowUp' || e.key === 'PageUp') {
    e.preventDefault(); e.stopPropagation();
    vbookStopTween();
    sc.scrollTo({ top: Math.max(0, VBOOK.cur - 1) * sc.clientHeight, behavior: vbookReducedMotion() ? 'auto' : 'smooth' });
  } else if (e.code === 'Space') {
    e.preventDefault(); e.stopPropagation();
    vbookHintOff(); vbookTogglePlay();
  }
}, true);

addEventListener('popstate', () => { if ($('vbfeed') && !$('vbfeed').hidden) vbookHideFeed(); });
new MutationObserver(() => {
  if (!$('wsd').hidden || !VBOOK.pausedByWsd) return;
  VBOOK.pausedByWsd = false;
  if ($('vbfeed').hidden) return;
  const card = document.querySelector('#vbfeed-scroll .vbcard[data-i="' + VBOOK.cur + '"]');
  const v = card && card.querySelector('video');
  if (v && v.paused) { v.muted = VBOOK.muted; v.play().catch(() => {}); }
}).observe($('wsd'), { attributes: true, attributeFilter: ['hidden'] });


// ============ 点读绘本 ============
let PB_BOOKS = [], PB_FILTER = 'all', PB_BOOK = null, PB_PAGES = [];
let PB_PAGEIDX = 0, PB_AUDIO = null, PB_SPEED = 1, PB_ZH = false, PB_HINT = false;
let PB_SAVE_T = null, PB_SWIPE = null, PB_POP_H = null, PB_SAY_T = null;
const PB_SAVING = new Map();
let PB_LIMIT = 60, PB_SEARCH = '';

function pbFmt(sec) {
  sec = Math.max(0, Math.round(sec || 0));
  return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
}

function pbLoadShelf() {
  // 书架请求和离开阅读器时的保存并行，避免旧书架覆盖刚保存的进度。
  const leaving = PB_BOOK;
  const saving = leaving && PB_SAVING.has(leaving.id);
  const request = requests.begin('shelf');
  return api('/picturebooks', request).then(r => {
    PB_BOOKS = r.books || [];
    if (saving && !leaving.saveFailed && !PB_SAVING.has(leaving.id)) pbUpdateShelfProgress(leaving);
    pbRenderShelf();
  }).catch(e => {
    if (!request.current()) return;
    if (PB_BOOKS.length) { toast('书架刷新失败，仍显示上次内容'); return; }
    $('pb-grid').innerHTML = '<div class="pb-empty">加载失败：' + esc(e.message) + '</div>';
  });
}

function pbRenderShelf() {
  const q = PB_SEARCH.trim().toLowerCase();
  const list = PB_BOOKS.filter(b => {
    if (PB_FILTER === 'zh' && !b.has_translation) return false;
    if (PB_FILTER === 'unread' && (b.finished || b.last_page)) return false;
    const gno = String(b.group_no).padStart(3, '0');
    if (q && !(String(b.title || '').toLowerCase().includes(q) || String(b.group_no).includes(q) || gno.includes(q))) return false;
    return true;
  });
  $('pb-count').textContent = list.length === PB_BOOKS.length ? list.length + ' 本' : list.length + ' / ' + PB_BOOKS.length + ' 本';
  const shown = list.slice(0, PB_LIMIT);
  $('pb-more').style.display = list.length > PB_LIMIT ? 'inline-flex' : 'none';
  $('pb-more').textContent = '加载更多（还有 ' + Math.max(0, list.length - PB_LIMIT) + ' 本）';
  if (!list.length) {
    $('pb-grid').innerHTML = '<div class="pb-empty">没有找到绘本</div>';
    return;
  }
  $('pb-grid').innerHTML = shown.map(b => {
    const pct = b.finished ? 100 : (b.last_page ? Math.max(4, Math.round(b.last_page / b.page_count * 100)) : 0);
    const state = b.finished ? '已读完' : (b.last_page ? '读到 ' + b.last_page + '/' + b.page_count : '未读');
    return '<button class="pb-card" data-id="' + escAttr(b.id) + '">' +
      '<div class="pb-cover"><img loading="lazy" src="' + escAttr(b.cover_url) + '" alt="">' +
      '<span class="pb-g-tag">' + String(b.group_no).padStart(3, '0') + '</span>' +
      (b.has_translation ? '<span class="pb-zh-tag">中文</span>' : '') + '</div>' +
      '<div class="pb-card-body"><div class="pb-card-title">' + esc(b.title) + '</div>' +
      '<div class="pb-card-meta"><span>' + b.page_count + ' 页</span><span>' + pbFmt(b.audio_duration) + '</span></div>' +
      '<div class="pb-card-prog"><i style="width:' + pct + '%"></i></div>' +
      '<div class="pb-card-meta"><span>' + state + '</span><span>点读</span></div></div></button>';
  }).join('');
}

function pbOpen(id, view) {
  const request = requests.begin('open');
  return api('/picturebooks/' + encodeURIComponent(id), request).then(d => {
    PB_BOOK = d.book;
    $('pb-retry').hidden = true;
    PB_PAGES = d.pages || [];
    PB_ZH = false;
    PB_HINT = false;
    pbHidePop();
    pbStopStory();
    if (!view) go('pb-reader');
    $('pb-title').textContent = PB_BOOK.title;
    $('pb-sub').textContent = PB_BOOK.page_count + ' 页 · ' + (PB_BOOK.has_translation ? '可切中文页' : '日文原版');
    $('pb-zh').style.display = PB_BOOK.has_translation ? 'inline-flex' : 'none';
    $('pb-zh').classList.remove('on');
    $('pb-zh').textContent = '中';
    $('pb-zh').title = '切换中文页';
    $('pb-hint').classList.remove('on');
    $('pb-hint').setAttribute('aria-pressed', 'false');
    const start = (PB_BOOK.last_page > 0 && !PB_BOOK.finished) ? Math.min(PB_BOOK.last_page, PB_PAGES.length) : 1;
    PB_PAGEIDX = Math.max(0, Math.min(view?.page ?? start - 1, PB_PAGES.length - 1));
    if (view?.zh) pbToggleZh();
    if (view?.hint) pbToggleHint();
    pbRenderPage();
    pbInitAudio();
  }).catch(e => {
    if (!request.current()) return;
    if (view) go('picturebook', { replace: true });
    toast('打开失败：' + e.message);
  });
}

function pbRenderPage() {
  const p = PB_PAGES[PB_PAGEIDX];
  if (!p) return;
  pbHidePop();
  PB_SWIPE = null;
  $('pb-img').src = (PB_ZH && p.zh_image_url) ? p.zh_image_url : p.image_url;
  $('pb-img').alt = PB_BOOK ? PB_BOOK.title + ' 第 ' + p.page_no + ' 页' : '';
  $('pb-hots').innerHTML = (p.hotspots || []).map(h =>
    '<button type="button" class="pb-hot" data-id="' + escAttr(h.id) + '" aria-label="' + escAttr(h.surface) + '" style="left:' +
    (h.x * 100).toFixed(4) + '%;top:' + (h.y * 100).toFixed(4) + '%;width:' + (h.w * 100).toFixed(4) +
    '%;height:' + (h.h * 100).toFixed(4) + '%"></button>').join('');
  $('pb-hots').classList.toggle('show', PB_HINT);
  $('pb-pageno').textContent = (PB_PAGEIDX + 1) + ' / ' + PB_PAGES.length;
  $('pb-prev').disabled = PB_PAGEIDX <= 0;
  $('pb-next').disabled = PB_PAGEIDX >= PB_PAGES.length - 1;
  if (PB_PAGES[PB_PAGEIDX + 1]) { const im = new Image(); im.src = PB_PAGES[PB_PAGEIDX + 1].image_url; }
  screens.save('pb-reader');
  pbScheduleSave();
}

function pbShowPage(i) {
  if (!PB_PAGES.length) return;
  PB_PAGEIDX = Math.max(0, Math.min(PB_PAGES.length - 1, i));
  pbRenderPage();
}

function pbNext() { if (PB_PAGEIDX < PB_PAGES.length - 1) pbShowPage(PB_PAGEIDX + 1); }
function pbPrev() { if (PB_PAGEIDX > 0) pbShowPage(PB_PAGEIDX - 1); }

function pbScheduleSave() {
  clearTimeout(PB_SAVE_T);
  PB_SAVE_T = setTimeout(pbSaveProgress, 650);
}

function pbUpdateShelfProgress(book) {
  const b = PB_BOOKS.find(x => x.id === book.id);
  if (b) { b.last_page = book.last_page; b.finished = book.finished; }
}

function pbSaveProgress(retry = false) {
  if (!PB_BOOK || !PB_PAGES.length) return;
  clearTimeout(PB_SAVE_T);
  PB_SAVE_T = null;
  pbWritePage(PB_BOOK, PB_PAGEIDX + 1, PB_PAGES.length, retry);
}

// 同一本绘本串行写入，翻页只保留最后一次待保存的位置。离开时不重复提交。
async function pbWritePage(book, page, total, retry = false) {
  const pending = PB_SAVING.get(book.id);
  if (pending) {
    pending.next = page === pending.page ? null : { book, page, total };
    return;
  }
  const finished = page >= total;
  if (!book.saveFailed && book.last_page === page && (!finished || book.finished)) return;
  const write = { page, next: null };
  PB_SAVING.set(book.id, write);
  if (PB_BOOK === book) $('pb-retry').hidden = true;
  try {
    await api('/picturebooks/' + encodeURIComponent(book.id) + '/progress', {
      method: 'PUT', body: JSON.stringify({ last_page: page, finished }),
    });
    book.saveFailed = false;
    book.last_page = page;
    book.finished = book.finished || finished;
    pbUpdateShelfProgress(book);
    if (CUR_SCREEN === 'picturebook') pbRenderShelf();
  } catch {
    if (retry || !book.saveFailed || CUR_SCREEN !== 'pb-reader') toast('绘本进度未同步，可继续阅读');
    book.saveFailed = true;
    if (PB_BOOK === book) $('pb-retry').hidden = false;
  } finally {
    PB_SAVING.delete(book.id);
    if (write.next) {
      const next = write.next;
      pbWritePage(next.book, next.page, next.total);
    }
  }
}
$('pb-retry').onclick = () => pbSaveProgress(true);

function pbToggleZh() {
  if (!PB_BOOK || !PB_BOOK.has_translation) return;
  PB_ZH = !PB_ZH;
  $('pb-zh').classList.toggle('on', PB_ZH);
  $('pb-zh').textContent = PB_ZH ? '日' : '中';
  $('pb-zh').title = PB_ZH ? '切换日文页' : '切换中文页';
  pbRenderPage();
}

function pbToggleHint() {
  PB_HINT = !PB_HINT;
  screens.save('pb-reader');
  $('pb-hint').classList.toggle('on', PB_HINT);
  $('pb-hint').setAttribute('aria-pressed', String(PB_HINT));
  $('pb-hots').classList.toggle('show', PB_HINT);
}

function pbShowPop(h, btn) {
  PB_POP_H = h;
  document.querySelectorAll('.pb-hot.on').forEach(x => x.classList.remove('on'));
  if (btn) btn.classList.add('on');
  $('pb-pop-word').textContent = h.surface;
  $('pb-pop-read').textContent = (h.reading && h.reading !== h.surface) ? h.reading : '';
  $('pb-pop-meaning').textContent = h.meaning || '';
  const add = $('pb-pop-add');
  const addable = !!(h.reading || /^[ぁ-ゖァ-ヺー・]+$/.test(h.surface));
  add.disabled = !addable;
  add.textContent = addable ? '＋ 生词本' : '不可收藏';
  $('pb-pop').hidden = false;
  if (PB_AUDIO && !PB_AUDIO.paused) { PB_AUDIO.pause(); pbUpdatePlayBtn(); }
  requestAnimationFrame(() => pbPlacePop(btn));
  pbSay(h);
}

function pbSay(h) {
  if (!h) return;
  const btn = $('pb-pop-say');
  if (!btn) return;
  btn.classList.add('loading');
  btn.setAttribute('aria-busy', 'true');
  if (PB_SAY_T) clearInterval(PB_SAY_T);
  const started = Date.now();
  sayAudio(h.surface, null, false, h.reading ? [[h.surface, h.reading]] : null);
  PB_SAY_T = setInterval(() => {
    const ready = (typeof WS_AUDIO !== 'undefined') && WS_AUDIO && (WS_AUDIO.readyState >= 2 || !WS_AUDIO.paused);
    if (ready || Date.now() - started > 2600) {
      clearInterval(PB_SAY_T);
      PB_SAY_T = null;
      btn.classList.remove('loading');
      btn.removeAttribute('aria-busy');
    }
  }, 120);
}

function pbPlacePop(btn) {
  if (!btn) return;
  const pop = $('pb-pop');
  const r = btn.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  const view = window.visualViewport;
  const x = view?.offsetLeft || 0, y = view?.offsetTop || 0;
  const width = view?.width || window.innerWidth, height = view?.height || window.innerHeight;
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(x + 8, Math.min(x + width - pw - 8, left));
  let top = r.top - ph - 8;
  if (top < y + 8) top = r.bottom + 8;
  top = Math.max(y + 8, Math.min(y + height - ph - 8, top));
  pop.style.left = left + 'px';
  pop.style.top = top + 'px';
}

function pbRepositionPop() {
  if (PB_POP_H) pbPlacePop($('pb-hots').querySelector('.pb-hot.on'));
}
window.addEventListener('resize', pbRepositionPop);
window.visualViewport?.addEventListener('scroll', pbRepositionPop);
window.visualViewport?.addEventListener('resize', pbRepositionPop);

function pbHidePop() {
  $('pb-pop').hidden = true;
  document.querySelectorAll('.pb-hot.on').forEach(x => x.classList.remove('on'));
  PB_POP_H = null;
  if (PB_SAY_T) { clearInterval(PB_SAY_T); PB_SAY_T = null; }
  const say = $('pb-pop-say');
  if (say) { say.classList.remove('loading'); say.removeAttribute('aria-busy'); }
  wsStopAudio();
}

function pbInitAudio() {
  pbStopStory();
  if (!PB_BOOK || !PB_BOOK.audio_url) { pbAudioUI(); return; }
  const a = audioCoordinator.create(PB_BOOK.audio_url);
  a.preload = 'metadata';
  a.playbackRate = PB_SPEED;
  a.addEventListener('timeupdate', pbAudioUI);
  a.addEventListener('loadedmetadata', pbAudioUI);
  a.addEventListener('ended', () => { pbAudioUI(); pbUpdatePlayBtn(); });
  PB_AUDIO = a;
  pbAudioUI();
  pbUpdatePlayBtn();
}

function pbStopStory() {
  if (PB_AUDIO) { PB_AUDIO.pause(); PB_AUDIO = null; }
  pbAudioUI();
  pbUpdatePlayBtn();
}

function pbUpdatePlayBtn() {
  const b = $('pb-play');
  if (!b) return;
  const playing = PB_AUDIO && !PB_AUDIO.paused;
  b.textContent = playing ? '❚❚' : '▶';
  b.setAttribute('aria-label', playing ? '暂停整本朗读' : '播放整本朗读');
}

function pbAudioUI() {
  const a = PB_AUDIO;
  const dur = a && isFinite(a.duration) && a.duration > 0 ? a.duration : (PB_BOOK ? PB_BOOK.audio_duration : 0);
  const cur = a ? (a.currentTime || 0) : 0;
  const fill = $('pb-bar-fill');
  if (fill) fill.style.width = (dur > 0 ? Math.min(100, cur / dur * 100) : 0) + '%';
  const t = $('pb-time');
  if (t) t.textContent = pbFmt(cur);
  pbUpdatePlayBtn();
}

function pbToggleStory() {
  if (!PB_AUDIO) pbInitAudio();
  if (!PB_AUDIO) return;
  const a = PB_AUDIO;
  if (a.paused) {
    playUnlock(a).then(pbUpdatePlayBtn).catch(e => toast('播放失败：' + e.message));
  } else {
    a.pause();
    pbUpdatePlayBtn();
  }
}

function pbLeaveReader() {
  PB_SWIPE = null;
  pbSaveProgress();
  pbHidePop();
  pbStopStory();
}

// ---- 绑定 ----
$('pb-grid').addEventListener('click', e => {
  const c = e.target.closest('.pb-card');
  if (c) pbOpen(c.dataset.id);
});
$('pb-filters').addEventListener('click', e => {
  const b = e.target.closest('.pb-filter');
  if (!b) return;
  PB_FILTER = b.dataset.f;
  PB_LIMIT = 60;
  document.querySelectorAll('.pb-filter').forEach(x => x.classList.toggle('on', x === b));
  pbRenderShelf();
});
$('pb-search').addEventListener('input', e => {
  PB_SEARCH = e.target.value || '';
  PB_LIMIT = 60;
  pbRenderShelf();
});
$('pb-more').onclick = () => { PB_LIMIT += 60; pbRenderShelf(); };
// 用原图的实时边界换算相对坐标。框内距离为 0，框外按 CSS 像素算到最近边的距离。
function pbHitTest(hotspots, rect, clientX, clientY, tolerance) {
  if (!rect.width || !rect.height) return null;
  const x = (clientX - rect.left) / rect.width;
  const y = (clientY - rect.top) / rect.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;

  let best = null, bestDist = tolerance ** 2, bestArea = Infinity, bestCenter = Infinity;
  for (const h of hotspots) {
    const dx = Math.max(h.x - x, 0, x - (h.x + h.w)) * rect.width;
    const dy = Math.max(h.y - y, 0, y - (h.y + h.h)) * rect.height;
    const dist = dx * dx + dy * dy;
    if (dist > bestDist) continue;
    // 真框相交时优先小框。框外等距或框内同面积时比中心，完全相同按固定 ID。
    const area = dist === 0 ? h.w * h.h : 0;
    const center = ((x - h.x - h.w / 2) * rect.width) ** 2 +
      ((y - h.y - h.h / 2) * rect.height) ** 2;
    if (dist === bestDist && best) {
      if (area > bestArea || (area === bestArea && center > bestCenter)) continue;
      if (area === bestArea && center === bestCenter && h.id >= best.id) continue;
    }
    best = h;
    bestDist = dist;
    bestArea = area;
    bestCenter = center;
  }
  return best;
}

// 保留原生按钮的键盘和辅助技术激活。指针只在舞台的 pointerup 处理一次。
$('pb-hots').addEventListener('click', e => {
  const b = e.target.closest('.pb-hot');
  if (!b || e.detail !== 0) return;
  const h = PB_PAGES[PB_PAGEIDX]?.hotspots?.find(x => x.id === b.dataset.id);
  if (h) pbShowPop(h, b);
});
$('pb-img').draggable = false;
$('pb-stage').addEventListener('pointerdown', e => {
  if (!e.isPrimary || e.button !== 0) { PB_SWIPE = null; return; }
  PB_SWIPE = { id: e.pointerId, x: e.clientX, y: e.clientY };
  e.currentTarget.setPointerCapture(e.pointerId);
});
$('pb-stage').addEventListener('pointermove', e => {
  if (PB_SWIPE?.id !== e.pointerId) return;
  if (Math.abs(e.clientX - PB_SWIPE.x) >= 8 || Math.abs(e.clientY - PB_SWIPE.y) >= 8) PB_SWIPE.moved = true;
});
$('pb-stage').addEventListener('pointerup', e => {
  if (PB_SWIPE?.id !== e.pointerId) return;
  const { x, y, moved } = PB_SWIPE;
  const dx = e.clientX - x, dy = e.clientY - y;
  PB_SWIPE = null;
  if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.2) {
    dx < 0 ? pbNext() : pbPrev();
  } else if (!moved && Math.abs(dx) < 8 && Math.abs(dy) < 8) {
    const hotspots = PB_PAGES[PB_PAGEIDX]?.hotspots || [];
    const h = pbHitTest(hotspots, $('pb-img').getBoundingClientRect(),
      e.clientX, e.clientY, e.pointerType === 'mouse' ? 3 : 5);
    if (h) pbShowPop(h, $('pb-hots').querySelector('[data-id="' + CSS.escape(h.id) + '"]'));
    else if (PB_POP_H) pbHidePop();
  }
});
$('pb-stage').addEventListener('pointercancel', () => { PB_SWIPE = null; });
$('pb-pop-say').onclick = () => pbSay(PB_POP_H);
$('pb-pop-add').onclick = async () => {
  if (!PB_POP_H || !PB_BOOK) return;
  const btn = $('pb-pop-add');
  btn.disabled = true;
  btn.textContent = '加入中…';
  try {
    const r = await api('/picturebooks/' + encodeURIComponent(PB_BOOK.id) + '/hotspots/' + encodeURIComponent(PB_POP_H.id) + '/collect', { method: 'POST' });
    toast(r.added ? '已加入 绘本 / 点读' : '已经在 绘本 / 点读 里了');
    btn.textContent = r.added ? '已加入' : '已在';
  } catch (e) {
    toast('加入失败：' + e.message);
    btn.disabled = false;
    btn.textContent = '＋生词本';
  }
};
$('pb-prev').onclick = pbPrev;
$('pb-next').onclick = pbNext;
$('pb-play').onclick = pbToggleStory;
$('pb-speed').onclick = () => {
  const seq = [1, 1.25, 0.8];
  PB_SPEED = seq[(seq.indexOf(PB_SPEED) + 1) % seq.length];
  $('pb-speed').textContent = (PB_SPEED === 1 ? '1.0' : String(PB_SPEED)) + '×';
  if (PB_AUDIO) PB_AUDIO.playbackRate = PB_SPEED;
};
$('pb-bar').onclick = e => {
  if (!PB_AUDIO || !isFinite(PB_AUDIO.duration) || PB_AUDIO.duration <= 0) return;
  const r = $('pb-bar').getBoundingClientRect();
  PB_AUDIO.currentTime = PB_AUDIO.duration * Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
};
$('pb-hint').onclick = pbToggleHint;
$('pb-zh').onclick = pbToggleZh;
document.addEventListener('pointerdown', e => {
  if (CUR_SCREEN !== 'pb-reader' || $('pb-pop').hidden) return;
  if (e.target.closest('#pb-pop, #pb-stage')) return;
  pbHidePop();
}, true);
addEventListener('keydown', e => {
  if (skipShortcut(e)) return;
  if (CUR_SCREEN !== 'pb-reader') return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); pbPrev(); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); pbNext(); }
  else if (e.code === 'Space' && !e.target.closest?.('.pb-hot')) { e.preventDefault(); pbToggleStory(); }
});

// 页面只注册自身拥有的资源和恢复参数。共享浮层与短音频在统一的离开钩子中回收。
screens.register('*', { leave() {
  if (typeof L16Pod !== 'undefined') L16Pod.leave();
  stopPlay();
  clipStopAll();
  audioCoordinator.stop();
  wsStopAudio();
  closePodcast();
  if (LPOD) lpodClose();
  wsdClose(true);
  if (ORAL.cfg) oralClose();
  if (!$('wsfeed').hidden) wsfClose();
  if (!$('vbfeed').hidden) vbookHideFeed();
} });
screens.register('english', { leave() { English.stop(); } });
screens.register('home', { leave() {
  clearTimeout(verifyTimer);
  $('verify-pass').value = $('verify-code').value = '';
}, restore() {
  startResendTimer(true);
  if (HOME_DIRTY) return loadHome();
  checkActiveTask();
} });
screens.register('gen', {
  snapshot: () => ({ task: getActiveTask()?.task_id }),
  restore(p) {
    if (p.task && p.task === getActiveTask()?.task_id) return resumeActiveGen();
  },
});
screens.register('learn', {
  snapshot: () => ({ id: LESSON?.lesson.id, view: VIEW, mat: CUR_MAT, mode: CUR_MODE }),
  restore: p => p.id && openLessonView(p.id, p),
});
screens.register('notebook', {
  enter: () => nbHeadReset(),
  leave(next) {
    closeNbPicker();
    if (PIP_SRC === 'nb') pipClose(false);
    if (PL && (next === 'dict' || next === 'aiask')) {
      if (!PL.paused) nbPlayPause();
      // 切走时正在取源的条目需在继续时重新取，不能重播上一条。
      if (PL.loading) { PL.loading = false; PL.gapPending = true; }
    } else nbPlayStop();
  },
  snapshot: () => ({ id: NB_CUR, dir: NB_CURDIR, shared: NB_SHARE?.id }),
  restore(p) {
    if (p.id === NB_CUR && p.shared === NB_SHARE?.id && p.dir === NB_CURDIR && NB_WORDS[p.dir]) return;
    if (p.shared) return nbOpenShare(p.shared, p);
    return goNotebook(p);
  },
});
screens.register('grammar', {
  leave: GrammarCards.clear,
  snapshot: () => ({ book: GRAM_BOOK, no: GRAM?.lesson_no, listY: GRAM_LIST_Y,
    expanded: GRAM && [...$('gra-detail').querySelectorAll('.gra-point.open')].map(el => el.dataset.pid),
    cards: GrammarCards.snapshot() }),
  async restore(p) {
    if (p.book && p.book !== GRAM_BOOK) {
      GRAM_BOOK = p.book;
      GRAM_LESSONS = null;
      renderGraBooks();
    }
    GRAM_LIST_Y = p.listY || 0;
    if (p.no) {
      if (GRAM?.lesson_no !== p.no) await openGrammarLesson(p.no, true);
      if (CUR_SCREEN !== 'grammar' || GRAM?.lesson_no !== p.no) return;
      if (p.expanded) $('gra-detail').querySelectorAll('.gra-point').forEach(el =>
        setGraExpanded(el, p.expanded.includes(el.dataset.pid)));
      await GrammarCards.restore(GRAM, p.cards);
    } else return goGrammar(true);
  },
});
screens.register('recite', {
  snapshot: () => ({ tab: REC_TAB }),
  restore(p) {
    if (p.tab) setRecTab(p.tab);
    if (!REC_LIST.length || !LIS_LIST.length) return goRecite(true);
  },
});
screens.register('recite-play', {
  leave: recLeave,
  snapshot: () => ({ id: REC?.lesson.id, lineNo: recLine()?.line_no, mode: REC_MODE }),
  restore(p) {
    if (p.id && REC?.lesson.id !== p.id) return openRec(p.id, { ...p, restoring: true });
    if (!REC) return;
    const i = REC.lines.findIndex(l => l.line_no === p.lineNo);
    if (i >= 0) REC_IDX = i;
    setRecMode(p.mode || REC_MODE);
  },
});
screens.register('listen-play', {
  leave: lisLeave,
  snapshot: () => ({ id: LIS?.lesson.id }),
  restore: p => p.id && LIS?.lesson.id !== p.id && openListen(p.id, true),
});
screens.register('train', { leave: trainLeave });
screens.register('picturebook', { load: pbLoadShelf });
screens.register('pb-reader', {
  leave: pbLeaveReader,
  snapshot: () => ({ id: PB_BOOK?.id, page: PB_PAGEIDX, zh: PB_ZH, hint: PB_HINT }),
  restore: p => p.id && pbOpen(p.id, p),
});
screens.register('knowledge', { leave: knStopClip });

if (TOKEN) afterLogin(); else { $('userchip').textContent = '未登录'; go('login'); }
