// 纯函数：标签的路径比较与显示名称（specs/008）。浏览器中挂到 window.TabUtils，Node 中供测试 require。
(function (root) {
  /** 浏览器中取当前平台；Node 测试中默认 Windows，可显式传入（specs/015） */
  const osOf = (os) => os || (root.PlatformKeys ? root.PlatformKeys.currentOs() : 'windows');
  const sepOf = (os) => (osOf(os) === 'macos' ? '/' : '\\');

  /** Windows 统一为反斜杠，macOS 为 `/`；解析 . 和 ..，保留原大小写 */
  function normalizePath(p, os) {
    if (osOf(os) === 'macos') {
      const out = [];
      for (const seg of p.split('/')) {
        if (seg === '..') out.pop();
        else if (seg && seg !== '.') out.push(seg);
      }
      return '/' + out.join('/');
    }
    const unc = /^[\\/]{2}/.test(p);
    const out = [];
    for (const seg of p.replace(/\//g, '\\').split('\\')) {
      if (seg === '..') {
        if (out.length > 1) out.pop();
      } else if (seg && seg !== '.') {
        out.push(seg);
      }
    }
    return (unc ? '\\\\' : '') + out.join('\\');
  }

  /** 同一文件的比较键（Windows 与 macOS 默认的 APFS 都不区分大小写） */
  const pathKey = (p, os) => normalizePath(p, os).toLowerCase();

  const segments = (p) => normalizePath(p).split(sepOf()).filter(Boolean);

  /** 同名文件取能区分彼此的最少上级目录，返回与 paths 等长的目录提示；路径为 null 或不重名时为空串 */
  function hints(paths) {
    const groups = new Map();
    paths.forEach((p, i) => {
      if (!p) return;
      const name = segments(p).pop().toLowerCase();
      groups.set(name, [...(groups.get(name) || []), i]);
    });
    const out = paths.map(() => '');
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const dirs = group.map((i) => segments(paths[i]).slice(0, -1));
      const longest = Math.max(...dirs.map((d) => d.length));
      for (let depth = 1; depth <= longest; depth++) {
        const suffix = dirs.map((d) => d.slice(-depth).join(sepOf()));
        if (new Set(suffix.map((s) => s.toLowerCase())).size === group.length || depth === longest) {
          group.forEach((i, k) => (out[i] = suffix[k]));
          break;
        }
      }
    }
    return out;
  }

  /** 未被占用的最小未命名编号 */
  function nextUntitled(used) {
    let n = 1;
    while (used.includes(n)) n++;
    return n;
  }

  /** 关闭 closing 后应显示的标签：当前标签不关闭则不变，否则先右后左取最近的，没有时为 null */
  function nextAfterClose(list, current, closing) {
    if (!closing.includes(current)) return current;
    const i = list.indexOf(current);
    const keep = (t) => !closing.includes(t);
    return list.slice(i + 1).find(keep) ?? list.slice(0, i).reverse().find(keep) ?? null;
  }

  /** 标签栏的滚轮滚动量（像素）：取位移较大的方向，触控板横滑时的纵向抖动不影响方向 */
  function wheelDelta({ deltaX, deltaY, deltaMode }, pageWidth) {
    const delta = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
    return delta * (deltaMode === 1 ? 40 : deltaMode === 2 ? pageWidth : 1);
  }

  const api = { normalizePath, pathKey, hints, nextUntitled, nextAfterClose, wheelDelta };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TabUtils = api;
})(this);
