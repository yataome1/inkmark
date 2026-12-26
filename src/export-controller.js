// 导出与图片归档/富文本复制控制器（FR-014、specs/011、specs/026）。
/* global Render, TextUtils, TabUtils, DocFormat, ExportHtml, RichCopy */
'use strict';

(function (root) {
  function create({ api, getEditor, state, getOs, docName, basename, dirname, joinPath, showStatus }) {
    const fileUrl = (p) => TextUtils.fileUrl(p, getOs());

    /** 文档中的本地图片引用：[{ from, to, path }]；网络地址与无法解析的相对路径跳过 */
    function localImageRefs() {
      const dir = state.path ? dirname(state.path) : null;
      return getEditor()
        .imageRefs()
        .flatMap((ref) => {
          const r = Render.resolveImage(ref.src, dir);
          return r?.path ? [{ ...ref, path: r.path }] : [];
        });
    }

    /** 导出时，原路径不存在而在图片文件夹中找到的图片改用新地址（FR-1104） */
    async function localizeImages(html) {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const dir = state.path ? dirname(state.path) : null;
      for (const img of doc.querySelectorAll('img[src]')) {
        const r = Render.resolveImage(img.getAttribute('src'), dir);
        if (!r?.path) continue;
        const found = await api.resolveImage(r.path);
        if (found && TabUtils.pathKey(found) !== TabUtils.pathKey(r.path)) img.setAttribute('src', fileUrl(found));
      }
      return doc.body.innerHTML;
    }

    /** 导出可分享副本（FR-1106）：图片复制到 <文件名>.assets，地址改为相对路径，原文档不变 */
    async function exportShareCopy() {
      const name = state.path ? basename(state.path) : `${docName()}.md`;
      const target = await api.askSavePath(state.path ? joinPath(dirname(state.path), name) : name);
      if (!target) return;
      if (state.path && TabUtils.pathKey(target) === TabUtils.pathKey(state.path)) {
        await api.showError('不能覆盖原文档', '请选择其他位置或文件名。');
        return;
      }
      const refs = localImageRefs();
      const folder = `${basename(target).replace(/\.[^.]+$/, '')}.assets`;
      if (refs.length && (await api.pathInfo([joinPath(dirname(target), folder)]))[0].exists && !(await api.confirmOverwrite(folder)))
        return;
      try {
        const results = await api.copyShareImages(
          target,
          refs.map((r) => r.path),
        );
        const edits = refs.flatMap((r, i) => (results[i] ? [{ from: r.from, to: r.to, insert: results[i] }] : []));
        await api.writeExport(target, DocFormat.join(TextUtils.applyEdits(getEditor().getValue(), edits), state.format));
        const missing = refs.length - edits.length;
        showStatus(`已导出可分享副本，复制 ${edits.length} 张图片${missing ? `，${missing} 张找不到` : ''}`);
      } catch (e) {
        await api.showError('导出失败', String(e));
      }
    }

    /** 收入图片文件夹（FR-1110）：一步可撤销的地址替换，不自动保存 */
    async function importImages() {
      const refs = localImageRefs();
      let results;
      try {
        results = await api.importImages(refs.map((r) => r.path));
      } catch (e) {
        await api.showError('无法收入图片', String(e));
        return;
      }
      const count = (status) => results.filter((r) => r.status === status).length;
      const edits = refs.flatMap((r, i) => (results[i].url ? [{ from: r.from, to: r.to, insert: results[i].url }] : []));
      if (!edits.length) {
        showStatus(count('missing') ? `没有可收入的图片，${count('missing')} 张找不到` : '没有需要收入的图片');
        return;
      }
      getEditor().replaceRanges(edits);
      const parts = [`收入 ${count('imported')} 张图片`];
      if (count('exists')) parts.push(`${count('exists')} 张已存在`);
      if (count('missing')) parts.push(`${count('missing')} 张找不到`);
      showStatus(parts.join('，'));
    }

    async function exportAs(kind) {
      const name = state.path ? basename(state.path).replace(/\.\w+$/, '') : '未命名';
      const defaultPath = state.path ? joinPath(dirname(state.path), `${name}.${kind}`) : `${name}.${kind}`;
      try {
        const md = getEditor().getValue();
        const body = await localizeImages(await Render.renderDocument(md));
        const title = TextUtils.frontMatter(md)?.title || name; // specs/023 FR-2302
        let out;
        if (kind === 'pdf') {
          // PDF 由临时 HTML 生成，需用 <base> 让相对图片指向原文档目录
          const baseUrl = state.path ? `${fileUrl(dirname(state.path))}/` : undefined;
          out = await api.exportPdf(await ExportHtml.buildHtml({ title, body, baseUrl }), defaultPath);
        } else {
          out = await api.exportHtml(await ExportHtml.buildHtml({ title, body }), defaultPath);
        }
        if (out) showStatus(`已导出：${out}`);
      } catch (e) {
        await api.showError('导出失败', String(e));
      }
    }

    /** 复制为富文本（specs/026 FR-2606、FR-2607）：只读文档也可用；期间界面不冻结（NFR-2601） */
    async function copyRich() {
      const md = getEditor().copySource();
      if (!md.trim()) return showStatus('没有可复制的内容');
      showStatus('正在复制…');
      try {
        const { html, oversized } = await RichCopy.build(md, {
          docDir: state.path ? dirname(state.path) : null,
          readImage: (path, max) => api.readImage(path, max),
          os: getOs(),
        });
        await api.clipboardWriteRich(html, md);
        showStatus(oversized ? `已复制为富文本，部分图片过大，未嵌入（${oversized} 张）` : '已复制为富文本');
      } catch (e) {
        showStatus(`操作失败：${e.message || e}`);
      }
    }

    return { exportShareCopy, importImages, exportAs, copyRich };
  }

  root.ExportController = { create };
})(this);
