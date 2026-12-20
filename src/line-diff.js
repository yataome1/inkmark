// 纯函数：行级差异（specs/022 FR-2206、NFR-2204）。Myers O(ND) 算法，中间蛇分治，线性空间。
// 浏览器中挂到 window.LineDiff，Node 中供测试 require。
(function (root) {
  const MAX_EDITS = 5000;

  /** 最短编辑距离；超过 max 时返回 -1 */
  function distance(A, B, max) {
    const N = A.length;
    const M = B.length;
    const off = max + 1;
    const V = new Int32Array(2 * off + 1);
    for (let d = 0; d <= max; d++) {
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && V[off + k - 1] < V[off + k + 1]) ? V[off + k + 1] : V[off + k - 1] + 1;
        let y = x - k;
        while (x < N && y < M && A[x] === B[y]) {
          x++;
          y++;
        }
        V[off + k] = x;
        if (x >= N && y >= M) return d;
      }
    }
    return -1;
  }

  /**
   * 逐行比较 a、b（字符串数组），返回 [{ op: '=' | '-' | '+', text }]；
   * 编辑距离超过 maxEdits 时返回 { tooLarge: true }
   */
  function diff(a, b, maxEdits = MAX_EDITS) {
    const ids = new Map();
    const id = (s) => {
      let v = ids.get(s);
      if (v === undefined) ids.set(s, (v = ids.size));
      return v;
    };
    const A = Int32Array.from(a, id);
    const B = Int32Array.from(b, id);
    const max = Math.min(maxEdits, A.length + B.length);
    if (distance(A, B, max) < 0) return { tooLarge: true };

    const off = max + 2;
    const Vf = new Int32Array(2 * off + 1);
    const Vb = new Int32Array(2 * off + 1);
    const out = [];
    const emit = (op, i) => out.push({ op, text: op === '+' ? b[i] : a[i] });

    /** 中间蛇：返回 [x, y, u, v]，A[x..u) 与 B[y..v) 相同，且两侧子问题都更小 */
    function midSnake(aLo, aHi, bLo, bHi) {
      const N = aHi - aLo;
      const M = bHi - bLo;
      const delta = N - M;
      const odd = (delta & 1) !== 0;
      Vf[off + 1] = 0;
      Vb[off + 1] = 0;
      for (let d = 0; d <= Math.ceil((N + M) / 2); d++) {
        for (let k = -d; k <= d; k += 2) {
          let x = k === -d || (k !== d && Vf[off + k - 1] < Vf[off + k + 1]) ? Vf[off + k + 1] : Vf[off + k - 1] + 1;
          let y = x - k;
          const x0 = x;
          const y0 = y;
          while (x < N && y < M && A[aLo + x] === B[bLo + y]) {
            x++;
            y++;
          }
          Vf[off + k] = x;
          if (odd && k >= delta - (d - 1) && k <= delta + (d - 1) && x + Vb[off + delta - k] >= N) {
            return [aLo + x0, bLo + y0, aLo + x, bLo + y];
          }
        }
        for (let k = -d; k <= d; k += 2) {
          let x = k === -d || (k !== d && Vb[off + k - 1] < Vb[off + k + 1]) ? Vb[off + k + 1] : Vb[off + k - 1] + 1;
          let y = x - k;
          const x0 = x;
          const y0 = y;
          while (x < N && y < M && A[aHi - 1 - x] === B[bHi - 1 - y]) {
            x++;
            y++;
          }
          Vb[off + k] = x;
          if (!odd && delta - k >= -d && delta - k <= d && x + Vf[off + delta - k] >= N) {
            return [aHi - x, bHi - y, aHi - x0, bHi - y0];
          }
        }
      }
      throw new Error('unreachable');
    }

    function walk(aLo, aHi, bLo, bHi) {
      while (aLo < aHi && bLo < bHi && A[aLo] === B[bLo]) {
        emit('=', aLo);
        aLo++;
        bLo++;
      }
      let suffix = 0;
      while (aHi - suffix > aLo && bHi - suffix > bLo && A[aHi - 1 - suffix] === B[bHi - 1 - suffix]) suffix++;
      const aEnd = aHi - suffix;
      const bEnd = bHi - suffix;
      if (aLo === aEnd) {
        for (let j = bLo; j < bEnd; j++) emit('+', j);
      } else if (bLo === bEnd) {
        for (let i = aLo; i < aEnd; i++) emit('-', i);
      } else {
        const [x, y, u, v] = midSnake(aLo, aEnd, bLo, bEnd);
        walk(aLo, x, bLo, y);
        for (let i = x; i < u; i++) emit('=', i);
        walk(u, aEnd, v, bEnd);
      }
      for (let i = aEnd; i < aHi; i++) emit('=', i);
    }

    walk(0, A.length, 0, B.length);
    // 每段连续修改中删除行在前、新增行在后，便于阅读
    for (let i = 0; i < out.length;) {
      if (out[i].op === '=') {
        i++;
        continue;
      }
      let j = i;
      while (j < out.length && out[j].op !== '=') j++;
      const run = out.slice(i, j);
      out.splice(i, j - i, ...run.filter((o) => o.op === '-'), ...run.filter((o) => o.op === '+'));
      i = j;
    }
    return out;
  }

  /** 连续相同的长片段只保留前后 context 行，中间折叠为 { op: '…', count } */
  function fold(ops, context = 3) {
    const out = [];
    let i = 0;
    while (i < ops.length) {
      if (ops[i].op !== '=') {
        out.push(ops[i++]);
        continue;
      }
      let j = i;
      while (j < ops.length && ops[j].op === '=') j++;
      const head = i === 0 ? 0 : context;
      const tail = j === ops.length ? 0 : context;
      if (j - i > head + tail + 1) {
        out.push(...ops.slice(i, i + head), { op: '…', count: j - i - head - tail }, ...ops.slice(j - tail, j));
      } else {
        out.push(...ops.slice(i, j));
      }
      i = j;
    }
    return out;
  }

  const api = { diff, fold, MAX_EDITS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.LineDiff = api;
})(this);
