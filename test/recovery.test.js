const test = require('node:test');
const assert = require('node:assert/strict');
const { createScheduler, snapshotAction, mergeTabs } = require('../src/recovery');
const { pathKey } = require('../src/tab-utils');

/** 假时钟：advance(ms) 依次触发到期的计时器 */
function fakeClock() {
  let t = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimer: (fn, ms) => (timers.set(++seq, { at: t + ms, fn }), seq),
    clearTimer: (id) => timers.delete(id),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const next = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
      }
      t = end;
    },
  };
}

test('停止输入 2 秒后写入', () => {
  const clock = fakeClock();
  const flushed = [];
  const s = createScheduler({ ...clock, flush: (tab) => flushed.push([tab, clock.now()]) });
  s.schedule('a');
  clock.advance(1500);
  s.schedule('a');
  clock.advance(1999);
  assert.deepEqual(flushed, []);
  clock.advance(1);
  assert.deepEqual(flushed, [['a', 3500]]);
  assert.equal(s.has('a'), false);
});

test('持续输入时最长 5 秒写入一次（SC-001）', () => {
  const clock = fakeClock();
  const flushed = [];
  const s = createScheduler({ ...clock, flush: () => flushed.push(clock.now()) });
  for (let i = 0; i < 40; i++) {
    s.schedule('a');
    clock.advance(300);
  }
  assert.deepEqual(flushed, [5000, 10100], '写入后下一次修改重新开始计算上限');
});

test('每个标签独立计时，cancel 取消', () => {
  const clock = fakeClock();
  const flushed = [];
  const s = createScheduler({ ...clock, flush: (tab) => flushed.push(tab) });
  s.schedule('a');
  s.schedule('b');
  s.cancel('a');
  clock.advance(3000);
  assert.deepEqual(flushed, ['b']);
  s.schedule('c');
  s.cancelAll();
  clock.advance(6000);
  assert.deepEqual(flushed, ['b']);
});

test('到期时：写入、删除或跳过', () => {
  const base = { eligible: true, dirty: true, hasSnapshot: false, revision: 'r2', lastRevision: 'r1' };
  assert.equal(snapshotAction(base), 'write');
  assert.equal(snapshotAction({ ...base, lastRevision: 'r2' }), 'skip', '内容未变不重复写');
  assert.equal(snapshotAction({ ...base, dirty: false, hasSnapshot: true }), 'remove', '撤销回原样时删除');
  assert.equal(snapshotAction({ ...base, dirty: false }), 'skip');
  assert.equal(snapshotAction({ ...base, eligible: false }), 'skip', '内置文档不写快照');
});

const rec = (path, order, extra = {}) => ({ path, order, active: false, ...extra });
const paths = (r) => r.tabs.map((t) => `${t.path ?? 'untitled'}${t.recovered ? '*' : ''}`);

test('会话与恢复项重叠时改用恢复内容，未命名按顺序插入', () => {
  const r = mergeTabs({ paths: ['C:\\a.md', 'C:\\b.md', 'C:\\c.md'], active: 2 }, [rec(null, 1), rec('c:/B.md', 3)], (p) =>
    pathKey(p, 'windows'),
  );
  assert.deepEqual(paths(r), ['C:\\a.md', 'untitled*', 'C:\\b.md*', 'C:\\c.md']);
  assert.equal(r.active, 3, '沿用会话的活动标签');
});

test('未开启恢复上次的标签时只恢复快照（FR-2203）', () => {
  const r = mergeTabs({ paths: [], active: 0 }, [rec('/x/b.md', 2), rec(null, 0), rec('/x/a.md', 1, { active: true })], (p) =>
    pathKey(p, 'macos'),
  );
  assert.deepEqual(paths(r), ['untitled*', '/x/a.md*', '/x/b.md*']);
  assert.equal(r.active, 1, '激活上次的活动标签');
});

test('会话的活动标签优先于快照中过时的 active（真机验收：激活了最左边的旧快照）', () => {
  // a 先编辑（当时活动）后切到 c 编辑；a 的快照没有再写，仍标为活动
  const r = mergeTabs(
    { paths: ['/x/a.md', '/x/b.md', '/x/c.md'], active: 2 },
    [rec('/x/a.md', 0, { active: true, savedAt: 100 }), rec('/x/c.md', 2, { active: true, savedAt: 200 })],
    (p) => pathKey(p, 'macos'),
  );
  assert.equal(r.active, 2);
});

test('会话中没有活动标签时取写入最晚的活动快照', () => {
  const recs = [
    rec('/x/a.md', 0, { active: true, savedAt: 100 }),
    rec(null, 1, { active: true, savedAt: 300 }),
    rec('/x/c.md', 2, { active: true, savedAt: 200 }),
  ];
  // 未开启恢复上次的标签
  assert.equal(mergeTabs({ paths: [], active: 0 }, recs, (p) => pathKey(p, 'macos')).active, 1);
  // 上次活动的是未命名文档：会话中 active 为 -1
  const r = mergeTabs({ paths: ['/x/a.md', '/x/c.md'], active: -1 }, recs, (p) => pathKey(p, 'macos'));
  assert.deepEqual(paths(r), ['/x/a.md*', 'untitled*', '/x/c.md*']);
  assert.equal(r.active, 1);
});

test('会话与快照都没有活动标签时激活第一个', () => {
  assert.equal(mergeTabs({ paths: ['/x/a.md'], active: -1 }, [rec('/x/a.md', 0)], (p) => pathKey(p, 'macos')).active, 0);
});

test('没有会话也没有快照', () => {
  assert.deepEqual(mergeTabs({ paths: [], active: 0 }, [], pathKey), { tabs: [], active: 0 });
});
