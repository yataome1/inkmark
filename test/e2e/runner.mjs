// 场景的执行、重试与判定（specs/033 FR-3305、FR-3311）。不接触应用，便于单元测试。

/** 错误的说明；不会为空，否则失败会被当成通过 */
export const reason = (e) => e?.message || (e instanceof Error ? e.name : String(e)) || '没有错误信息';

/** 每个场景最多重试一次：首次通过为“通过”，重试通过为“不稳定”，两次失败为“失败” */
async function runOne(id, round, attempt, max) {
  const tries = [];
  while (tries.length < max) {
    let r;
    try {
      r = (await attempt(id, round, tries.length + 1)) ?? {};
    } catch (e) {
      r = { error: reason(e) }; // 场景之外的错误（如应用没有启动）同样算失败
    }
    tries.push(r);
    if (r.error === undefined) break;
  }
  const last = tries.at(-1);
  return {
    ...last,
    result: last.error !== undefined ? '失败' : tries.length > 1 ? '不稳定' : '通过',
    firstError: tries.length > 1 ? tries[0].error : undefined,
  };
}

/**
 * @param {{ scenarios: object, ids: string[], repeat?: number, tries?: number, attempt: Function, log?: Function }} o
 *   attempt(id, round, try) 执行一次场景，返回 { error?, step?, notes?, ms? }
 */
export async function runAll({ scenarios, ids, repeat = 1, tries = 2, attempt, log = () => {} }) {
  const results = [];
  for (let round = 1; round <= repeat; round++) {
    for (const id of ids) {
      const started = Date.now();
      const r = scenarios[id] ? await runOne(id, round, attempt, tries) : { result: '失败', error: `没有场景 ${id}` };
      const row = { id, name: scenarios[id]?.name, round, ...r, time: new Date(started).toISOString(), ms: Date.now() - started };
      results.push(row);
      log(row);
    }
  }
  return results;
}

/** 全部场景都执行且没有失败才算通过；一个都没有执行也是失败（033 US5-4） */
export function verdict(results, ids, repeat = 1) {
  const count = (r) => results.filter((x) => x.result === r).length;
  const missing = ids.filter((id) => results.filter((r) => r.id === id).length < repeat);
  const ok =
    Number.isInteger(repeat) &&
    repeat > 0 &&
    ids.length > 0 &&
    missing.length === 0 &&
    count('通过') + count('不稳定') === ids.length * repeat;
  return { ok, passed: count('通过'), unstable: count('不稳定'), failed: count('失败'), missing };
}

/** 验收记录的表格（运行页摘要）：同一场景多次执行时合并为一行 */
export function summary({ commit, os, build, results }, v) {
  const rows = new Map();
  for (const r of results) {
    const row = rows.get(r.id) ?? { name: r.name, counts: {}, ms: 0, error: '' };
    row.time = r.time;
    row.counts[r.result] = (row.counts[r.result] ?? 0) + 1;
    row.ms = Math.max(row.ms, r.ms);
    if (r.error || r.firstError) row.error = `${r.step ? `${r.step}：` : ''}${r.error || r.firstError}`;
    rows.set(r.id, row);
  }
  const cell = (s) =>
    String(s ?? '')
      .replace(/\|/g, '\\|')
      .replace(/\s*\n\s*/g, '<br>');
  return [
    `### ${v.ok ? '✅ 通过' : '❌ 未通过'}：${os}，${build}`,
    '',
    `提交 ${commit.slice(0, 7)}：通过 ${v.passed}，不稳定 ${v.unstable}，失败 ${v.failed}${v.missing.length ? `，未执行 ${v.missing.join('、')}` : ''}`,
    '',
    '| 场景 | 内容 | 结果 | 时间（UTC） | 最长用时 | 原因 |',
    '|---|---|---|---|---|---|',
    ...[...rows].map(([id, r]) => {
      const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
      const text =
        total === 1
          ? Object.keys(r.counts)[0]
          : Object.entries(r.counts)
              .map(([k, n]) => `${k} ${n}`)
              .join('，');
      return `| ${id} | ${cell(r.name)} | ${text} | ${r.time.slice(0, 19).replace('T', ' ')} | ${(r.ms / 1000).toFixed(1)} 秒 | ${cell(r.error)} |`;
    }),
    '',
  ].join('\n');
}
