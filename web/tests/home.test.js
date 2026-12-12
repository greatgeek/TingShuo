'use strict';

// node --test web/tests/home.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const app = fs.readFileSync(require.resolve('../js/app.js'), 'utf8');
const core = fs.readFileSync(require.resolve('../js/core/api.js'), 'utf8');

function page(api) {
  const nodes = {};
  const $ = id => nodes[id] ||= { style: {} };
  const ctx = vm.createContext({
    $, AbortController, stopPlay() {}, renderLibrary() {}, renderReviewItem() {},
    go(name) { ctx.screen = name; }, alert: assert.fail,
  });
  vm.runInContext(core + app.slice(app.indexOf('let RV_ITEMS'), app.indexOf('function renderReviewItem'))
    + app.slice(app.indexOf('let LIB_WORDS'), app.indexOf('function libSearch')), ctx);
  ctx.api = api;
  return ctx;
}

test('首页只请求数量，打开页面才读取列表', async () => {
  const paths = [];
  const p = page(async path => {
    paths.push(path);
    return path === '/reviews/due' || path === '/words/library' ? { items: [{}] } : { count: 1 };
  });
  await p.loadReviewCount();
  await p.loadLibCount();
  assert.deepEqual(paths, ['/reviews/count', '/words/library/stats']);
  assert.equal(p.$('review-card').style.display, 'block');
  assert.match(p.$('lib-desc').textContent, /共 1 词/);
  await p.goReview();
  assert.equal(p.screen, 'review');
  await p.goLibrary();
  assert.equal(p.screen, 'library');
  assert.deepEqual(paths.slice(2), ['/reviews/due', '/words/library']);
});

test('旧服务缺少统计路由时兼容 items，其他错误不重拉列表', async () => {
  const paths = [];
  const p = page(async path => {
    paths.push(path);
    if (path === '/reviews/count') throw { status: 404 };
    if (path === '/words/library/stats') throw { status: 500 };
    return { items: [{}] };
  });
  await p.loadReviewCount();
  await p.loadLibCount();
  assert.deepEqual(paths, ['/reviews/count', '/reviews/due', '/words/library/stats']);
  assert.equal(p.$('review-card').style.display, 'block');
});

test('到期队列已清空或切屏后旧请求返回，不进入复习', async () => {
  let finish;
  const p = page(async () => ({ items: [] }));
  await p.goReview();
  assert.equal(p.$('review-card').style.display, 'none');
  p.api = () => new Promise(resolve => { finish = resolve; });
  const opening = p.goReview();
  vm.runInContext('requests.cancelAll()', p);
  finish({ items: [{}] });
  await opening;
  assert.equal(p.screen, undefined);
});

test('首页缓存统计只读取汇总键', async () => {
  const reads = [];
  const db = {
    transaction(name) {
      reads.push(name);
      return { objectStore: () => ({
        get(key) {
          reads.push(key);
          const rq = { result: { count: 2, bytes: 4096 } };
          queueMicrotask(() => rq.onsuccess());
          return rq;
        },
      }) };
    },
  };
  const p = vm.createContext({ window: {} });
  vm.runInContext(app.slice(app.indexOf('const AUDIO_DB'), app.indexOf('async function audioBlobURL')), p);
  p.idbOpen = async () => db;
  const stats = await p.idbStats();
  assert.deepEqual(reads, ['audioStats', 'total']);
  assert.equal(stats.count, 2);
  assert.equal(stats.bytes, 4096);
});
