'use strict';

// 浏览器前进/后退时，history.state 已指向目标条目。用条目 ID 补存刚离开的视图。
// 只保留实体 ID、视图参数和坐标，数据由各屏按需重新读取。
const screens = (() => {
  const hooks = new Map();
  const visits = new Map();
  let active = null, sequence = 0;
  function register(name, hook) {
    hooks.set(name, hook);
  }
  function capture(name) {
    return { params: hooks.get(name)?.snapshot?.() || {}, y: Math.max(0, window.scrollY) };
  }
  function entry(name) {
    active = ++sequence;
    return { entry: active, ...capture(name) };
  }
  function save(name, popping = false) {
    if (!active || (!popping && history.state?.tsScreen !== name)) return;
    const view = capture(name);
    visits.set(active, view);
    if (!popping && history.state?.entry === active) {
      history.replaceState({ ...history.state, ...view }, '');
    }
  }
  function select(st) {
    active = st.entry;
    const view = visits.get(active) || st;
    history.replaceState({ ...st, ...view }, '');
    return view;
  }
  function leave(name, next) {
    requests.cancelAll();
    hooks.get(name)?.leave?.(next);
    hooks.get('*')?.leave?.();
  }
  async function enter(name, view) {
    const hook = hooks.get(name);
    hook?.enter?.();
    if (view && hook?.restore) await hook.restore(view.params || {});
    else await hook?.load?.();
  }
  return { register, entry, select, save, leave, enter };
})();
