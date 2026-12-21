// window.inkmark：前端与 Tauri 后端之间的唯一接口（plan.md「IPC 契约」）。
// app.js 只通过这里访问系统能力。
'use strict';

(function () {
  const T = window.__TAURI__;
  const invoke = T.core.invoke;
  const win = T.window.getCurrentWindow();
  const webview = T.webview.getCurrentWebview();
  const MD_FILTERS = [
    { name: 'Markdown', extensions: ['md', 'markdown', 'mdown'] },
    { name: '文本文件', extensions: ['txt'] },
    { name: '所有文件', extensions: ['*'] },
  ];

  /** 三个按钮的对话框，返回 'yes' | 'no' | 'cancel' */
  async function askThree(message, title, yes, no, cancel) {
    const r = await T.dialog.message(message, { title, kind: 'warning', buttons: { yes, no, cancel } });
    if (r === yes || r === 'Yes') return 'yes';
    if (r === no || r === 'No') return 'no';
    return 'cancel';
  }

  async function askExportPath(defaultPath, ext, label) {
    return T.dialog.save({ defaultPath, filters: [{ name: label, extensions: [ext] }] });
  }

  window.inkmark = {
    /** 'windows' | 'macos'，由 appReady 设置（specs/015） */
    os: 'windows',
    async appReady() {
      const { files, os } = await invoke('app_ready');
      window.inkmark.os = os;
      return files;
    },
    readFile: (path) => invoke('read_file', { path }),
    async openDialog() {
      const path = await T.dialog.open({ multiple: false, directory: false, filters: MD_FILTERS });
      return path ? invoke('read_file', { path }) : null;
    },
    // 对话框在 Rust 端显示：选择的文件夹才能作为工作区根目录（specs/024 NFR-2402），同时写入设置的 folder
    openFolderDialog: () => invoke('pick_folder'),
    saveFile: (path, content) => invoke('save_file', { path, content }),
    watchFiles: (paths) => invoke('watch_files', { paths }),
    // 恢复快照（specs/022）
    recoveryWrite: (id, snap) => invoke('recovery_write', { id, snap }),
    recoveryRemove: (id) => invoke('recovery_remove', { id }),
    recoveryClear: () => invoke('recovery_clear'),
    recoveryList: () => invoke('recovery_list'),
    // 版本历史（specs/022）
    historyAdd: (path, content, source) => invoke('history_add', { path, content, source }),
    historyList: (path) => invoke('history_list', { path }),
    historyRead: (path, id) => invoke('history_read', { path, id }),
    historyClear: (path) => invoke('history_clear', { path }),
    // 工作区（specs/024）：文件操作只在 Rust 端、只在工作区根目录内执行
    workspaceOpen: (root) => invoke('workspace_open', { root }),
    workspaceFiles: () => invoke('workspace_files'),
    /** onEvent({ kind: 'file'|'progress'|'done', … })；返回搜索 id */
    workspaceSearch(query, skip, onEvent) {
      const channel = new T.core.Channel();
      channel.onmessage = onEvent;
      return invoke('workspace_search', { query, skip, onEvent: channel });
    },
    workspaceSearchCancel: (id) => invoke('workspace_search_cancel', { id }),
    watchDirs: (dirs) => invoke('watch_dirs', { dirs }),
    fsCreate: (dir, name, kind) => invoke('fs_create', { dir, name, kind }),
    fsRename: (path, name) => invoke('fs_rename', { path, name }),
    fsMove: (path, targetDir) => invoke('fs_move', { path, targetDir }),
    fsTrash: (path) => invoke('fs_trash', { path }),
    /** 文件树“删除”（specs/024 US4-4）：只移到回收站 / 废纸篓 */
    async confirmTrash(name, dir, bin) {
      const r = await T.dialog.message(`${dir ? '文件夹及其中的全部内容' : '该文件'}将移到${bin}，可从${bin}中恢复。`, {
        title: `是否删除“${name}”？`,
        kind: 'warning',
        buttons: { ok: '删除', cancel: '取消' },
      });
      return r === '删除' || r === 'Ok';
    },
    askSavePath: (defaultPath) => T.dialog.save({ defaultPath, filters: MD_FILTERS }),
    listDir: (dir) => invoke('list_dir', { dir }),
    pathInfo: (paths) => invoke('path_info', { paths }),
    setFavoriteMenu: (favorited, enabled) => invoke('set_favorite_menu', { favorited, enabled }),
    saveImage: (name, bytes) => invoke('save_image', { name, bytes: Array.from(bytes) }),
    saveImageFromPath: (srcPath) => invoke('save_image_from_path', { srcPath }),
    /** 富文本粘贴中的本机图片（specs/026）：只接受系统临时目录下的图片 */
    saveClipImage: (path) => invoke('save_clip_image', { path }),
    resolveImage: (path) => invoke('resolve_image', { path }),
    readImage: (path, max) => invoke('read_image', { path, max }),
    copyImageFile: (path) => invoke('copy_image_file', { path }),
    /** 复制为富文本（specs/026）：同时写入 HTML 与 Markdown 源码 */
    clipboardWriteRich: (html, text) => invoke('clipboard_write_rich', { html, text }),
    saveImageAs: (src, dest) => invoke('save_image_as', { src, dest }),
    openImage: (path) => invoke('open_image', { path }),
    askSaveImagePath: (defaultPath, ext) => T.dialog.save({ defaultPath, filters: [{ name: '图片', extensions: [ext] }] }),
    imageFolder: () => invoke('image_folder'),
    setImageFolder: (path, copy) => invoke('set_image_folder', { path, copy }),
    openImageFolder: () => invoke('open_image_folder'),
    copyShareImages: (target, paths) => invoke('copy_share_images', { target, paths }),
    importImages: (paths) => invoke('import_images', { paths }),
    writeExport: (path, content) => invoke('export_html', { path, html: content }),
    pickFolder: () => T.dialog.open({ directory: true }),
    /** @returns {Promise<'copy'|'skip'|'cancel'>} */
    async confirmCopyImages(count) {
      const r = await askThree(
        `原文件夹中的 ${count} 张图片会保留不删。复制后，旧文档中的图片在新位置也能找到。`,
        '是否把已有图片复制到新位置？',
        '复制',
        '不复制',
        '取消',
      );
      return { yes: 'copy', no: 'skip', cancel: 'cancel' }[r];
    },
    async confirmOverwrite(name) {
      const r = await T.dialog.message(`“${name}”已存在，导出会覆盖其中的同名图片。`, {
        title: '是否覆盖？',
        kind: 'warning',
        buttons: { ok: '覆盖', cancel: '取消' },
      });
      return r === '覆盖' || r === 'Ok';
    },
    /** 恢复提示条“丢弃恢复内容”（specs/022 US1-4） */
    async confirmDiscardRecovered(name, tooLarge = false) {
      const msg = tooLarge
        ? `将载入磁盘上的“${name}”。文件超过 10MB，不会保存到版本历史中，丢弃后无法找回。`
        : `将载入磁盘上的“${name}”。被丢弃的内容会保存在该文件的版本历史中。`;
      const r = await T.dialog.message(msg, {
        title: '是否丢弃恢复的内容？',
        kind: 'warning',
        buttons: { ok: '丢弃', cancel: '取消' },
      });
      return r === '丢弃' || r === 'Ok';
    },
    /** 版本历史“清除此文件的历史”（specs/022 US4-2） */
    async confirmClearHistory(name) {
      const r = await T.dialog.message(`“${name}”的全部历史版本将被删除，无法撤销。其他文件的历史不受影响。`, {
        title: '是否清除此文件的版本历史？',
        kind: 'warning',
        buttons: { ok: '清除', cancel: '取消' },
      });
      return r === '清除' || r === 'Ok';
    },
    allowImage: (path) => invoke('allow_image', { path }),
    toAssetUrl: (path) => T.core.convertFileSrc(path),
    /** @returns {Promise<'save'|'discard'|'cancel'>} */
    async confirmDiscard(name) {
      const r = await askThree('如果不保存，你的修改将会丢失。', `是否保存对“${name}”的修改？`, '保存', '不保存', '取消');
      return { yes: 'save', no: 'discard', cancel: 'cancel' }[r];
    },
    /** @returns {Promise<'save'|'discard'|'cancel'>} */
    async confirmDiscardAll(names) {
      const shown = names.slice(0, 10).join('\n');
      const more = names.length > 10 ? `\n等 ${names.length} 个文件` : '';
      const r = await askThree(
        `${shown}${more}\n\n如果不保存，这些修改将会丢失。`,
        `是否保存对 ${names.length} 个文件的修改？`,
        '全部保存',
        '全部不保存',
        '取消',
      );
      return { yes: 'save', no: 'discard', cancel: 'cancel' }[r];
    },
    /** @returns {Promise<'retry'|'switch'|'cancel'>} */
    async confirmSaveConflict(name) {
      const r = await askThree('同一个文件只能在一个标签中打开。', `“${name}”已在其他标签中打开`, '选择其他位置', '切换到该标签', '取消');
      return { yes: 'retry', no: 'switch', cancel: 'cancel' }[r];
    },
    setTabMenu: (tabMenu) => invoke('set_tab_menu', { tabMenu }),
    openBundled: (name) => invoke('open_bundled', { name }),
    revealPath: (path) => invoke('reveal_path', { path }),
    appInfo: () => invoke('app_info'),
    openLink: (kind) => invoke('open_link', { kind }),
    defaultEditorStatus: () => invoke('default_editor_status'),
    setupDefaultEditor: () => invoke('setup_default_editor'),
    openDefaultAppsSettings: () => invoke('open_default_apps_settings'),
    setTitle: (title) => win.setTitle(title),
    getSettings: () => invoke('get_settings'),
    async setSettings(patch) {
      const settings = await invoke('set_settings', { patch });
      if ('theme' in patch) await win.setTheme(patch.theme === 'system' ? null : patch.theme);
      return settings;
    },
    async exportHtml(html, defaultPath) {
      const path = await askExportPath(defaultPath, 'html', 'HTML');
      if (path) await invoke('export_html', { path, html });
      return path;
    },
    async exportPdf(html, defaultPath) {
      const out = await askExportPath(defaultPath, 'pdf', 'PDF');
      if (out) await invoke('export_pdf', { html, out });
      return out;
    },
    openExternal: (url) => T.opener.openUrl(url),
    toggleFullscreen: async () => win.setFullscreen(!(await win.isFullscreen())),
    setZoom: (scale) => webview.setZoom(scale),
    close: () => win.close(),
    /** macOS：关闭窗口只隐藏，程序留在程序坞（FR-1508） */
    hideWindow: () => invoke('hide_main_window'),
    /** 已完成未保存确认后退出程序 */
    quitApp: () => invoke('quit_app'),
    /** macOS：右键菜单“粘贴”交给系统，与 ⌘V 相同 */
    pasteNative: () => invoke('paste_native'),
    onCommand: (cb) => T.event.listen('command', (e) => cb(e.payload)),
    onOpenFile: (cb) => T.event.listen('open-file', (e) => cb(e.payload)),
    onFileChanged: (cb) => T.event.listen('file-changed', (e) => cb(e.payload)),
    /** cb(event)：调用 event.preventDefault() 取消关闭 */
    onCloseRequested: (cb) => win.onCloseRequested(cb),
    /** cb({ type, paths })：Tauri 接管了文件拖放，网页的 drop 事件拿不到文件路径 */
    onDragDrop: (cb) => webview.onDragDropEvent((e) => cb(e.payload)),
  };
})();
