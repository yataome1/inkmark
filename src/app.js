/* global Icons, RichCopy, Registry, FileTreeOps, Palette, WorkspaceSearch, PlatformKeys, FindUtils, Editor, Render, TextUtils, DocFormat, Finder, ExportHtml, TableUi, Resizer, Favorites, ContextMenu, TabUtils, Tabs, StartPage, About, ImageFolder, DefaultEditor, ImageMenu, EditMenu, StatusMessage, ExternalChange, Recovery, HistoryDialog, BlockEditor */
'use strict';

const api = window.inkmark;
const $ = (sel) => document.querySelector(sel);
const editorEl = $('#editor');

// 当前文档的 path（未命名为 null）、format（打开时的 BOM 与换行符，保存时还原，FR-602）、dirty 属于当前标签
const state = {
  get path() {
    return tabs.current.path;
  },
  get format() {
    return tabs.current.format;
  },
  get dirty() {
    return tabs.current.dirty;
  },
  settings: null,
  focus: false,
  typewriter: false,
};
let editor;
/** 'windows' | 'macos'：快捷键与路径写法（specs/015） */
const OS = PlatformKeys.currentOs();
/** 快捷键显示文字（specs/015）：逻辑快捷键按平台转为 Ctrl+… 或 ⌘ 符号 */
/** “在资源管理器中显示”按平台显示（specs/015 T1515） */
const REVEAL_LABEL = OS === 'macos' ? '在访达中显示' : '在资源管理器中显示';
const keyLabel = (combo) => PlatformKeys.label(combo, OS);
const isTextInput = (el) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;

// ---------------------------------------------------------------- 工具函数

const basename = (p) => TextUtils.basename(p, OS);
const dirname = (p) => TextUtils.dirname(p, OS);
const joinPath = (dir, name) => TextUtils.joinPath(dir, name, OS);
const tabTitle = (tab) => (tab.kind === 'start' ? '开始' : tab.path ? basename(tab.path) : `未命名-${tab.untitledNo}`);
const docName = () => tabTitle(tabs.current);
const isMarkdownPath = (p) => /\.(md|markdown|mdown|txt)$/i.test(p);

const resolvePath = (base, rel) => TextUtils.resolvePath(base, rel, OS);

function debounce(fn, ms) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

const modeElement = () => editor.dom;
const isStart = () => tabs.current?.kind === 'start';

// ---------------------------------------------------------------- 文档状态（FR-005/006）

function updateTitle() {
  api.setTitle(isStart() ? 'Inkmark' : `${state.dirty ? '• ' : ''}${docName()} - Inkmark`);
}

function syncDirty(tab) {
  const dirty = editor.isDocDirty(tab.doc);
  if (dirty === tab.dirty) return;
  tab.dirty = dirty;
  snapshots.schedule(tab); // specs/022：变脏时写快照，变干净时删除
  tabs.update(tab);
  if (tab === tabs.current) updateTitle();
  updateTabMenu();
}

const refreshDirty = () => syncDirty(tabs.current);

// 字数与大纲在 Worker 中计算（specs/025 FR-2503）；Worker 不可用时退回主线程。长文档的刷新间隔更长
const LARGE_DOC_CHARS = 200 * 1024;
function startWorker() {
  try {
    return new Worker('worker.js');
  } catch {
    return null;
  }
}
let panelsWorker = startWorker();
let panelsSeq = 0;
if (panelsWorker) {
  panelsWorker.onmessage = (e) => {
    if (e.data.id === panelsSeq) showPanels(e.data);
  };
  panelsWorker.onerror = () => {
    panelsWorker = null;
    updatePanels();
  };
}
let panelsTimer = null;
function refreshPanels() {
  clearTimeout(panelsTimer);
  const slow = !panelsWorker || editor.view.state.doc.length >= LARGE_DOC_CHARS;
  panelsTimer = setTimeout(updatePanels, slow ? 800 : 250);
}

function onChange() {
  refreshDirty();
  snapshots.schedule(tabs.current); // specs/022 FR-2201
  refreshPanels();
  refreshFindSoon();
}

// 图片只在显示时转换为 asset 地址，不改动 Markdown 文本（FR-011）
async function imageUrl(src) {
  const r = Render.resolveImage(src, state.path ? dirname(state.path) : null);
  if (!r) return null;
  if (r.url) return r.url;
  // 原路径不存在时由后端在图片文件夹中按哈希名查找（FR-1104）
  return api.toAssetUrl(await api.allowImage(r.path));
}

function updatePanels() {
  clearTimeout(panelsTimer);
  const md = editor.getValue();
  const id = ++panelsSeq;
  if (panelsWorker) {
    panelsWorker.postMessage({ id, type: 'panels', text: md });
    return;
  }
  const { words, chars } = TextUtils.countWords(md);
  showPanels({ words, chars, headings: TextUtils.parseHeadings(md) });
}

function showPanels({ words, chars, headings: list }) {
  $('#status-count').textContent = isStart() ? '' : `${words} 词 · ${chars} 字符`;
  renderOutline(list);
}

// ---------------------------------------------------------------- 标签（specs/008）

const tabs = Tabs.create({
  bar: $('#tabbar'),
  onSelect: (tab) => busy || showTab(tab),
  onClose: (tab) => tab.kind === 'start' || closeTabs([tab]),
  onNew: newTab,
  onMenu: showTabMenu,
  onChange: () => saveSessionSoon(),
  title: tabTitle,
});
const closedTabs = []; // 本次运行关闭的文件标签，后关闭的在末尾（US3-5）
const MAX_CLOSED = 20;
let busy = false; // 关闭或全部保存的询问进行中

const startPage = StartPage.create({
  root: $('#start-page'),
  actions: () => [
    { icon: 'plus', label: '新建空白 Markdown', shortcut: keyLabel('Mod+N'), run: newTab },
    { icon: 'fileOpen', label: '打开文件…', shortcut: keyLabel('Mod+O'), run: () => run('open') },
    { icon: 'folderOpen', label: '打开文件夹…', shortcut: keyLabel('Mod+Shift+O'), run: () => run('open-folder') },
    ...(closedTabs.length
      ? [{ icon: 'rotateCcw', label: '恢复关闭的标签', shortcut: keyLabel('Mod+Shift+T'), run: () => run('reopen-tab') }]
      : []),
    { icon: 'bookOpen', label: '使用指南', run: () => openBundled('guide') },
    { icon: 'fileText', label: '查看示例文档', run: () => openBundled('demo') },
  ],
  recent: () => state.settings.recent,
  favorites: () => state.settings.favorites,
  pathInfo: api.pathInfo,
  openFile: (p) => openPath(p),
  openFolder: (p) => openFolderInSidebar(p),
  setRecent: async (recent) => {
    state.settings = await api.setSettings({ recent });
  },
});

let lastTabMenu = '';
function updateTabMenu() {
  const start = isStart();
  const menu = {
    hasDoc: !start,
    anyDirty: tabs.list.some((t) => t.dirty),
    canCloseOthers: !start && tabs.list.length > 1,
    canReopen: closedTabs.length > 0,
    canHistory: !start && !!tabs.current.path && !tabs.current.bundled, // specs/022 FR-2206
  };
  const key = JSON.stringify(menu);
  if (key !== lastTabMenu) {
    lastTabMenu = key;
    api.setTabMenu(menu);
  }
}

let wantedTab = null; // 最后一次要求显示的标签，懒加载完成时只显示它

/** 恢复的标签首次切换时才读取文件（NFR-805） */
async function loadTab(tab) {
  if (tab.loading) return;
  tab.loading = true;
  let doc;
  try {
    doc = await api.readFile(tab.path);
  } catch {
    alert(`无法打开文件：\n${tab.path}`);
    if (tabs.list.includes(tab)) removeTabs([tab]);
    return;
  } finally {
    tab.loading = false;
  }
  if (!tabs.list.includes(tab)) return;
  Object.assign(tab, docFields(doc));
  syncWatchFiles();
  if (wantedTab === tab) showTab(tab);
}

function showTab(tab) {
  wantedTab = tab;
  if (!tab.doc) {
    loadTab(tab);
    return;
  }
  const start = tab.kind === 'start';
  editorEl.hidden = start;
  $('#start-page').hidden = !start;
  if (start) {
    findbar.hidden = true;
    $('#find-count').textContent = '';
  }
  // 先切换当前标签与提示条，再换入文档：提示条先占位且图片按新文档目录解析
  tabs.select(tab);
  externalBar.show(bannerState(tab));
  editor.activate(tab.doc);
  updateTitle();
  updatePanels();
  highlightTreeCurrent();
  updateStatus();
  if (!findbar.hidden) refreshFind();
  else if (Finder.ranges(editor.view.state).length) Finder.clear(editor.view);
  updateTabMenu();
  if (start) {
    startPage.render();
  } else {
    editor.view.requestMeasure();
    editor.focus();
  }
}

const startFields = () => ({
  kind: 'start',
  path: null,
  untitledNo: 0,
  format: { bom: false, eol: '\n' },
  doc: editor.createDoc(''),
  dirty: false,
  externalState: null,
});

// 超过 5MB 的文件以源代码模式打开并提示（specs/025 FR-2502）；阈值固定，不提供设置项
const LARGE_FILE_BYTES = 5 * 1024 * 1024;
const isLargeText = (text) => FindUtils.exceedsBytes(text, LARGE_FILE_BYTES);
/** 提示条显示的状态：外部修改与恢复提示优先，大文件提示最后 */
const bannerState = (tab) => tab.externalState || (tab.largeNotice ? 'large-file' : null);

/** bundled 为内置的使用指南（'guide'，只读）或示例文档（'demo'）（specs/013） */
function docFields(doc, bundled = null) {
  const { body, bom, eol } = DocFormat.split(doc ? doc.content : '');
  const readOnly = bundled === 'guide' || !!doc?.readOnly;
  const large = !!doc && isLargeText(body);
  return {
    kind: 'doc',
    path: doc ? TabUtils.normalizePath(doc.path) : null,
    untitledNo: doc ? 0 : TabUtils.nextUntitled(tabs.list.map((t) => t.untitledNo)),
    format: { bom, eol },
    doc: editor.createDoc(body, readOnly, large),
    dirty: false,
    bundled,
    readOnly,
    externalState: null,
    largeNotice: large,
    recoveryId: null,
    hasSnapshot: false,
    snapshotRev: null,
  };
}

/** 新建未命名标签，放在当前标签右侧（US1-4） */
function newTab() {
  if (isStart()) {
    Object.assign(tabs.current, docFields(null));
    tabs.render();
    showTab(tabs.current);
    return;
  }
  const tab = docFields(null);
  tabs.insert(tab, tabs.list.indexOf(tabs.current) + 1);
  showTab(tab);
}

/** 在新标签中显示已读取的文档；已打开时切换到已有标签；唯一的空白标签被复用（FR-802） */
function showDoc(doc, index, bundled = null) {
  const existing = tabs.find(TabUtils.pathKey(doc.path));
  if (existing) {
    showTab(existing);
    tabs.flash(existing);
    return;
  }
  const only = tabs.list.length === 1 && tabs.list[0];
  if (only && (only.kind === 'start' || (!only.path && !editor.isDocDirty(only.doc)))) {
    removeSnapshot(only);
    Object.assign(only, docFields(doc, bundled));
    tabs.render();
    showTab(only);
    syncWatchFiles();
    return;
  }
  const tab = docFields(doc, bundled);
  tabs.insert(tab, index);
  showTab(tab);
  syncWatchFiles();
}

/** 让用户选择另存为路径；目标已在其他标签打开时不写入（FR-802、边界情况） */
async function askSavePath(tab) {
  for (;;) {
    // 内置文档默认只给文件名，不把用户带到程序数据目录
    const p = await api.askSavePath(tab.path && !tab.bundled ? tab.path : tab.path ? basename(tab.path) : `${tabTitle(tab)}.md`);
    if (!p) return null;
    const other = tabs.find(TabUtils.pathKey(p));
    if (!other || other === tab) return p;
    const choice = await api.confirmSaveConflict(basename(p));
    if (choice === 'switch') {
      showTab(other);
      tabs.flash(other);
    }
    if (choice !== 'retry') return null;
  }
}

/** 保存的唯一入口；未命名或另存为时先切换到该标签再询问路径。成功返回 true */
async function saveTab(tab, as = false) {
  let path = tab.path;
  if (as || !path) {
    if (tab !== tabs.current) showTab(tab);
    path = await askSavePath(tab);
    if (!path) return false;
  }
  const savedRev = editor.docRevision(tab.doc);
  try {
    await api.saveFile(path, DocFormat.join(savedRev.toString(), tab.format));
  } catch (e) {
    alert(`无法保存文件：\n${path}\n${e}`);
    return false;
  }
  if (path !== tab.path) {
    tab.path = TabUtils.normalizePath(path);
    if (tab.readOnly) {
      // 另存出的副本可以编辑（规格边界情况、specs/032 FR-3204）
      const copy = editor.createDoc(savedRev.toString(), false, tab.doc.source);
      if (tab === tabs.current) copy.scroll = editor.view.scrollSnapshot();
      tab.doc = copy;
      tab.readOnly = false;
      if (tab === tabs.current) {
        editor.activate(copy);
        updateStatus();
      }
    }
    tab.bundled = null;
    tabs.render();
    if (tab === tabs.current) highlightTreeCurrent();
  }
  editor.markSaved(tab.doc, savedRev);
  syncDirty(tab);
  if (!tab.dirty) removeSnapshot(tab); // specs/022 US2-2：写盘期间若有新编辑则保留快照与脏状态
  tab.externalState = null;
  if (tab === tabs.current) {
    externalBar.show(bannerState(tab));
    updateTitle();
  }
  syncWatchFiles();
  return true;
}

/** 全部保存（US6）：写入失败时继续其余文件；取消另存为时跳过其余未命名标签 */
async function saveAll() {
  if (busy) return;
  const dirty = tabs.list.filter((t) => editor.isDocDirty(t.doc));
  if (!dirty.length) return;
  const origin = tabs.current;
  let saved = 0;
  let finished = true;
  busy = true;
  try {
    for (const tab of dirty.filter((t) => t.path)) if (await saveTab(tab)) saved++;
    for (const tab of dirty.filter((t) => !t.path)) {
      finished = await saveTab(tab);
      if (!finished) break;
      saved++;
    }
  } finally {
    busy = false;
  }
  if (finished && tabs.current !== origin) showTab(origin);
  showStatus(`已保存 ${saved} 个文件`);
}

/** 处理 targets 中未保存的修改，返回 true 表示可以关闭（宪章 IV、FR-806、FR-819） */
async function settleDirty(targets) {
  const dirty = targets.filter((t) => editor.isDocDirty(t.doc));
  if (!dirty.length) return true;
  if (dirty.length === 1) {
    showTab(dirty[0]);
    return confirmLeave();
  }
  const choice = await api.confirmDiscardAll(dirty.map(tabTitle));
  if (choice !== 'save') return choice === 'discard';
  for (const tab of [...dirty.filter((t) => t.path), ...dirty.filter((t) => !t.path)]) {
    if (!(await saveTab(tab))) return false;
  }
  return true;
}

function removeTabs(targets) {
  targets.forEach(removeSnapshot); // 未保存内容已在 settleDirty 中保存或放弃（specs/022）
  for (const tab of targets) {
    if (tab.path) closedTabs.push({ path: tab.path, index: tabs.list.indexOf(tab), bundled: tab.bundled });
  }
  closedTabs.splice(0, closedTabs.length - MAX_CLOSED);
  let next = TabUtils.nextAfterClose(tabs.list, tabs.current, targets);
  if (!next) {
    next = startFields();
    tabs.insert(next);
  }
  if (next !== tabs.current) showTab(next);
  tabs.remove(targets);
  syncWatchFiles();
  updateTabMenu();
  if (!isStart()) editor.focus();
}

async function closeTabs(targets) {
  if (busy || !targets.length) return;
  busy = true;
  try {
    if (await settleDirty(targets)) removeTabs(targets);
  } finally {
    busy = false;
  }
}

const documentTabs = () => tabs.list.filter((t) => t.kind !== 'start');

// ---------------------------------------------------------------- 标签会话（FR-811）

let sessionReady = false; // 恢复完成前不记录，避免启动时覆盖上次的会话

async function writeSession() {
  if (!sessionReady) return;
  const saved = tabs.list.filter((t) => t.path && !t.bundled); // 内置文档不恢复（FR-1305）
  state.settings = await api.setSettings({
    // 当前是未命名文档等不记录的标签时为 -1，启动时改由快照决定活动标签（specs/022）
    tabs: { paths: saved.map((t) => t.path), active: saved.indexOf(tabs.current) },
  });
}

const saveSessionSoon = debounce(writeSession, 300);

/**
 * 恢复上次的标签与异常退出时残留的快照（FR-811、specs/022 FR-2202、FR-2203），只读取当前标签；有标签显示时返回 true
 */
async function restoreSession() {
  const recovered = await api.recoveryList().catch(() => []);
  let session = { paths: [], active: 0 };
  let skipped = 0;
  if (state.settings.restoreTabs && state.settings.tabs.paths.length) {
    const { paths, active } = state.settings.tabs;
    const info = await api.pathInfo(paths);
    const kept = paths.filter((_, i) => info[i].exists && !info[i].dir);
    skipped = paths.length - kept.length;
    session = { paths: kept, active: active >= 0 ? kept.indexOf(paths[active]) : -1 };
  }
  const merged = Recovery.mergeTabs(session, recovered, TabUtils.pathKey);
  const restored = merged.tabs.map(({ path, recovered: rec }) =>
    rec ? recoveredTab(rec) : { kind: 'doc', path, untitledNo: 0, format: { bom: false, eol: '\n' }, doc: null, dirty: false },
  );
  restored.forEach((tab) => tabs.insert(tab));
  const notes = [];
  if (recovered.length) notes.push(`已恢复 ${recovered.length} 个文档中未保存的修改`);
  if (skipped) notes.push(`已跳过 ${skipped} 个不存在的文件`);
  const first = restored[merged.active];
  for (const tab of first ? [first, ...restored.filter((t) => t !== first)] : []) {
    if (!tab.doc) {
      try {
        Object.assign(tab, docFields(await api.readFile(tab.path)));
      } catch {
        tabs.remove([tab]);
        continue;
      }
    }
    showTab(tab);
    syncWatchFiles();
    if (notes.length) showStatus(notes.join('，'));
    return true;
  }
  return false;
}

/** 由快照建立恢复的标签：已保存基准为磁盘当前内容，标签显示为未保存（plan 设计要点 4） */
function recoveredTab(rec) {
  const path = rec.path ? TabUtils.normalizePath(rec.path) : null;
  const large = isLargeText(rec.content);
  const tab = {
    kind: 'doc',
    path,
    untitledNo: path ? 0 : rec.untitledNo || 1,
    format: { bom: rec.bom, eol: rec.eol },
    doc: editor.createDoc(rec.content, false, large, rec.cursor), // 光标回到快照时的位置（specs/022）
    largeNotice: large,
    dirty: true,
    bundled: null,
    readOnly: false,
    externalState: null,
    recoveryId: rec.id,
    hasSnapshot: true,
    snapshotRev: null,
  };
  if (!path || rec.diskMissing) {
    editor.setSavedText(tab.doc, null);
    if (path) tab.externalState = 'recovered-deleted';
    return tab;
  }
  editor.setSavedText(tab.doc, DocFormat.split(rec.disk ?? '').body);
  tab.dirty = editor.isDocDirty(tab.doc);
  if (tab.dirty) tab.externalState = rec.diskChanged ? 'recovered-changed' : 'recovered';
  else removeSnapshot(tab); // 快照与磁盘内容相同，无需恢复
  return tab;
}

function cycleTab(step) {
  if (busy) return;
  const n = tabs.list.length;
  showTab(tabs.list[(tabs.list.indexOf(tabs.current) + step + n) % n]);
}

/** n 为 1..8 时跳到第 n 个，9 时跳到最后一个（US3-3） */
function gotoTab(n) {
  const tab = n === 9 ? tabs.list[tabs.list.length - 1] : tabs.list[n - 1];
  if (tab && !busy) showTab(tab);
}

function reopenTab() {
  const item = closedTabs.pop();
  updateTabMenu();
  if (item) item.bundled ? openBundled(item.bundled, item.index) : openPath(item.path, item.index);
}

function showTabMenu(tab, x, y) {
  const isDoc = tab.kind !== 'start';
  const i = tabs.list.indexOf(tab);
  const favorited = !!tab.path && favorites.has(tab.path);
  ContextMenu.show(x, y, [
    { label: '关闭', shortcut: 'Mod+W', disabled: !isDoc, action: () => closeTabs([tab]) },
    { label: '关闭其他标签', disabled: tabs.list.length < 2, action: () => closeTabs(tabs.list.filter((t) => t !== tab)) },
    { label: '关闭右侧标签', disabled: i === tabs.list.length - 1, action: () => closeTabs(tabs.list.slice(i + 1)) },
    '-',
    { label: '重新打开关闭的标签', shortcut: 'Mod+Shift+T', disabled: !closedTabs.length, action: reopenTab },
    '-',
    { label: '复制文件路径', disabled: !tab.path, action: () => navigator.clipboard.writeText(tab.path) },
    { label: REVEAL_LABEL, disabled: !tab.path, action: () => api.revealPath(tab.path) },
    { label: favorited ? '从收藏中移除' : '添加到收藏', disabled: !tab.path, action: () => favorites.toggle(tab.path, false) },
  ]);
}

/** 返回 true 表示可以继续丢弃当前文档（宪章 IV） */
async function confirmLeave() {
  refreshDirty();
  if (!state.dirty) return true;
  const choice = await api.confirmDiscard(docName());
  if (choice === 'save') return saveTab(tabs.current);
  return choice === 'discard';
}

async function readAndShow(p, index) {
  const existing = tabs.find(TabUtils.pathKey(p));
  if (existing) return showDoc(existing);
  let doc;
  try {
    doc = await api.readFile(p);
  } catch {
    alert(`无法打开文件：\n${p}`);
    const recent = state.settings.recent.filter((r) => r !== p);
    state.settings = await api.setSettings({ recent });
    return;
  }
  showDoc(doc, index);
}

/** 使用指南与示例文档（specs/013）：每次打开都恢复为当前版本内容；指南已打开时只切换 */
async function openBundled(name, index) {
  const existing = tabs.list.find((t) => t.bundled === name);
  if (existing && name === 'guide') return showTab(existing);
  if (existing && !(await settleDirty([existing]))) return;
  let doc;
  try {
    doc = await api.openBundled(name);
  } catch (e) {
    alert(`无法打开${name === 'guide' ? '使用指南' : '示例文档'}：
${e}`);
    return;
  }
  if (!existing) return showDoc(doc, index, name);
  Object.assign(existing, docFields(doc, name));
  tabs.render();
  showTab(existing);
}

// 打开请求排队，连续打开多个文件时顺序不交错
let openQueue = Promise.resolve();
function openPath(p, index) {
  openQueue = openQueue.catch(() => {}).then(() => readAndShow(p, index));
  return openQueue;
}

// ---------------------------------------------------------------- 排版命令（FR-012）

const FORMAT = Object.fromEntries(
  [
    'bold',
    'italic',
    'strike',
    'underline',
    'inline-code',
    'link',
    'heading',
    'paragraph',
    'quote',
    'list',
    'ordered-list',
    'check',
    'code-block',
    'math-block',
    'line',
  ].map((name) => [name, (arg) => editor.format[name](arg)]),
);

// ---------------------------------------------------------------- 视图命令

function applySidebar() {
  const { tab } = state.settings.sidebar;
  resizer.apply();
  document.querySelectorAll('.sidebar-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $('#pane-files').classList.toggle('active', tab === 'files');
  $('#pane-favorites').classList.toggle('active', tab === 'favorites');
  $('#pane-outline').classList.toggle('active', tab === 'outline');
  $('#pane-search').classList.toggle('active', tab === 'search');
  if (tab === 'search') workspaceSearch.sync();
  if (tab === 'favorites') favorites.render(); // 重新检查路径是否存在
}

const resizer = Resizer.init({
  getSidebar: () => state.settings.sidebar,
  save: (patch) => setSidebar(patch),
});

async function setSidebar(patch) {
  state.settings = await api.setSettings({ sidebar: { ...state.settings.sidebar, ...patch } });
  applySidebar();
}

// 一次性提示与持续状态分开显示，约 4 秒后消失（specs/016 FR-1601–FR-1604）
const statusMessage = StatusMessage.create($('#status-message'));
if (typeof TableUi !== 'undefined' && TableUi.setStatus) TableUi.setStatus((text) => statusMessage.show(text));
function showStatus(text) {
  statusMessage.show(text);
}

// ---------------------------------------------------------------- 外部文件修改监测（specs/018）

let lastWatched = '';
function syncWatchFiles() {
  const paths = tabs.list.filter((t) => t.doc && t.path && !t.bundled).map((t) => t.path);
  const key = JSON.stringify(paths);
  if (key === lastWatched) return;
  lastWatched = key;
  api.watchFiles(paths);
}

function applyExternalReload(tab, content, statusText, readOnly) {
  const { body, bom, eol } = DocFormat.split(content);
  tab.format = { bom, eol };
  tab.externalState = null;
  if (!tab.doc.source && isLargeText(body)) {
    tab.doc.source = true; // 重载后超过 5MB：同样改用源代码模式（FR-2502）
    tab.largeNotice = true;
  }
  const nextReadOnly = typeof readOnly === 'boolean' ? tab.bundled === 'guide' || readOnly : tab.readOnly;
  if (nextReadOnly !== tab.readOnly) {
    // 磁盘只读属性发生变化时重建 EditorState 以同步只读保护（specs/032 FR-3205）
    const nextDoc = editor.createDoc(body, nextReadOnly, tab.doc.source);
    if (tab === tabs.current) nextDoc.scroll = editor.view.scrollSnapshot();
    tab.doc = nextDoc;
    tab.readOnly = nextReadOnly;
    if (tab === tabs.current) editor.activate(nextDoc);
    tabs.render();
  } else {
    editor.reloadDoc(tab.doc, body);
  }
  syncDirty(tab);
  if (tab === tabs.current) {
    externalBar.show(bannerState(tab));
    updateStatus();
    updateTitle();
    updatePanels();
    if (!findbar.hidden) refreshFind();
    if (statusText) showStatus(statusText);
  }
}

async function reloadCurrentFromDisk() {
  const tab = tabs.current;
  if (!tab?.path || !tab.doc) return;
  try {
    const doc = await api.readFile(tab.path);
    recordHistory(tab, 'discarded'); // 被放弃的编辑记入版本历史（specs/022 US3-5）
    applyExternalReload(tab, doc.content, '已重新加载最新内容', doc.readOnly);
  } catch (e) {
    alert(`无法重新加载文件：\n${tab.path}\n${e}`);
  }
}

function dismissExternalBar() {
  const tab = tabs.current;
  if (!tab) return;
  if (tab.externalState) tab.externalState = null;
  else tab.largeNotice = false;
  externalBar.show(bannerState(tab));
  if (!isStart()) editor.focus();
}

/** 大文件提示条“仍切换到即时渲染”（US2-2） */
function largeFileToLive() {
  if (editor.isSource()) toggleSourceMode();
  else dismissExternalBar();
}

const externalBar = ExternalChange.createBanner({
  bar: $('#external-bar'),
  onReload: reloadCurrentFromDisk,
  onKeep: dismissExternalBar,
  onDismiss: dismissExternalBar,
  onDiff: diffRecovered,
  onDiscard: discardRecovered,
  onLive: largeFileToLive,
  saveShortcut: () => keyLabel('Mod+S'), // 显示时再取（specs/027）
});

function handleFileChanged({ path, kind, content, readOnly }) {
  if (kind === 'dir-changed') return refreshDir(path); // specs/024 FR-2406
  if (!editor) return;
  const tab = tabs.find(TabUtils.pathKey(path));
  if (!tab || !tab.doc || tab.bundled) return;
  const decision = ExternalChange.decide({
    kind,
    dirty: editor.isDocDirty(tab.doc),
    active: tab === tabs.current,
  });
  if (decision.action === 'reload' && typeof content === 'string') {
    recordHistory(tab, 'external'); // 干净标签的文本即重载前的磁盘内容（specs/022 US3-4）
    applyExternalReload(tab, content, decision.status, readOnly);
  } else if (decision.action === 'prompt') {
    tab.externalState = decision.externalState;
    if (tab === tabs.current) externalBar.show(bannerState(tab));
  } else if (decision.action === 'deleted') {
    editor.markUnsaved(tab.doc);
    syncDirty(tab);
    tab.externalState = decision.externalState;
    if (tab === tabs.current) externalBar.show(bannerState(tab));
  }
}

// ---------------------------------------------------------------- 恢复快照与版本历史（specs/022）

let recoveryQueue = Promise.resolve();
/** 快照的写入、删除依次执行，删除不会先于之前的写入完成 */
function recoveryOp(fn) {
  recoveryQueue = recoveryQueue.then(fn).catch(() => {});
  return recoveryQueue;
}

const recoveryErrors = new Set();
/** 写入失败不影响编辑，同一原因本次运行只提示一次（US2-3、FR-2204） */
function recoveryFailed(e) {
  const reason = String(e);
  if (recoveryErrors.has(reason)) return;
  recoveryErrors.add(reason);
  showStatus('无法写入恢复快照');
}

/** 内置文档（使用指南、示例文档）不写快照 */
const snapshotEligible = (tab) => tab.kind === 'doc' && !!tab.doc && !tab.bundled && !tab.readOnly && tabs.list.includes(tab);

function flushSnapshot(tab) {
  const action = Recovery.snapshotAction({
    eligible: snapshotEligible(tab),
    dirty: editor.isDocDirty(tab.doc),
    hasSnapshot: !!tab.hasSnapshot,
    revision: tab.doc && editor.docRevision(tab.doc),
    lastRevision: tab.snapshotRev,
  });
  if (action === 'remove') return removeSnapshot(tab);
  if (action !== 'write') return;
  tab.recoveryId ||= crypto.randomUUID();
  tab.snapshotRev = editor.docRevision(tab.doc);
  tab.hasSnapshot = true;
  const snap = {
    path: tab.path,
    untitledNo: tab.untitledNo,
    order: tabs.list.indexOf(tab),
    active: tab === tabs.current,
    cursor: editor.docCursor(tab.doc),
    bom: tab.format.bom,
    eol: tab.format.eol,
    content: editor.docText(tab.doc),
  };
  recoveryOp(() =>
    api.recoveryWrite(tab.recoveryId, snap).catch((e) => {
      tab.snapshotRev = null;
      recoveryFailed(e);
    }),
  );
}

// 停止输入 2 秒、最长 5 秒写一次快照（FR-2201、SC-001）
const snapshots = Recovery.createScheduler({ flush: flushSnapshot });

function removeSnapshot(tab) {
  snapshots.cancel(tab);
  if (!tab.recoveryId || !tab.hasSnapshot) return;
  tab.hasSnapshot = false;
  tab.snapshotRev = null;
  const id = tab.recoveryId;
  recoveryOp(() => api.recoveryRemove(id));
}

/** 正常退出：未保存的修改已在 settleDirty 中保存或放弃，删除全部快照（US1-5、SC-003） */
async function clearSnapshots() {
  snapshots.cancelAll();
  for (const tab of tabs.list) tab.hasSnapshot = false;
  await recoveryOp(() => api.recoveryClear());
}

/** 把标签当前内容（按原有 BOM 与换行符）记入版本历史；内容在调用时取得 */
function recordHistory(tab, source) {
  if (!tab?.path || tab.bundled || !tab.doc) return;
  api.historyAdd(tab.path, DocFormat.join(editor.docText(tab.doc), tab.format), source).catch((e) => console.warn('无法记入版本历史', e));
}

/** 恢复提示条“查看差异”：与磁盘最新内容比较（US1-1、US1-3） */
async function diffRecovered() {
  const tab = tabs.current;
  if (!tab?.path) return;
  let disk;
  try {
    disk = await api.readFile(tab.path);
  } catch (e) {
    alert(`无法读取文件：\n${tab.path}\n${e}`);
    return;
  }
  historyDialog.compare({ name: basename(tab.path), before: DocFormat.split(disk.content).body, after: editor.docText(tab.doc) });
}

/** 恢复提示条“丢弃恢复内容”：被丢弃的内容记入版本历史，载入磁盘内容（US1-4） */
async function discardRecovered() {
  const tab = tabs.current;
  if (!tab?.path) return;
  const raw = DocFormat.join(editor.docText(tab.doc), tab.format);
  const tooLarge = FindUtils.utf8Length(raw) > 10 * 1024 * 1024;
  if (!(await api.confirmDiscardRecovered(basename(tab.path), tooLarge))) return;
  let doc;
  try {
    doc = await api.readFile(tab.path);
  } catch (e) {
    alert(`无法读取文件：\n${tab.path}\n${e}`);
    return;
  }
  recordHistory(tab, 'discarded');
  applyExternalReload(tab, doc.content, '已丢弃恢复内容');
  removeSnapshot(tab);
}

/**
 * 恢复此版本：一步可撤销的整篇替换，不写盘（US3-3）。只替换正文，标签的 BOM 与换行符保持不变，
 * 保存时沿用文件当前的格式；Ctrl+Z 可完整撤回，撤回后标签重新变为干净
 */
function restoreVersion(raw) {
  const tab = tabs.current;
  historyDialog.close();
  recordHistory(tab, 'before-restore');
  editor.replaceDoc(DocFormat.split(raw).body);
  editor.focus();
  showStatus('已恢复所选版本，保存后才会写入文件');
}

const historyDialog = HistoryDialog.create({
  dialog: $('#history'),
  api,
  onStatus: (text) => showStatus(text),
  currentText: () => editor.getValue(),
  onRestore: restoreVersion,
  confirmClear: api.confirmClearHistory,
});

function openVersionHistory() {
  const tab = tabs.current;
  if (tab.path && !tab.bundled) historyDialog.open({ path: tab.path, name: basename(tab.path) });
}

/** 持续状态：只读、专注、打字机（FR-1603） */
function updateStatus() {
  $('#status-mode').textContent = isStart() ? '' : editor.isSource() ? '源代码模式' : '即时渲染';
  $('#status-flags').textContent = [tabs.current?.readOnly && '只读', state.focus && '专注', state.typewriter && '打字机']
    .filter(Boolean)
    .join(' · ');
  editorEl.classList.toggle('focus-mode', state.focus);
  editorEl.classList.toggle('typewriter-mode', state.typewriter);
}

function toggleSourceMode() {
  const tab = tabs.current;
  if (tab?.largeNotice) {
    tab.largeNotice = false; // 切换过模式即不再提示（US2-2）
    externalBar.show(bannerState(tab));
  }
  editor.toggleSource();
  refreshFind();
  updateStatus();
  editor.focus();
}

// ---------------------------------------------------------------- 大纲（FR-007）

let headings = [];
let outlineKey = null;
/** 大纲只在标题的级别或文字变化时重建（specs/025）；行号随时更新，点击时读取 */
function renderOutline(list) {
  headings = list;
  const key = JSON.stringify(list.map((h) => [h.level, h.text]));
  if (key === outlineKey) return;
  outlineKey = key;
  const ul = $('#outline');
  if (!headings.length) {
    ul.innerHTML = '<li class="empty">（无标题）</li>';
    return;
  }
  const min = Math.min(...headings.map((h) => h.level));
  ul.replaceChildren(
    ...headings.map((h, i) => {
      const li = document.createElement('li');
      li.textContent = h.text || '（空标题）';
      li.title = h.text;
      li.style.paddingLeft = `${14 + (h.level - min) * 16}px`;
      li.addEventListener('click', () => scrollToHeading(i));
      li.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        ContextMenu.show(e.clientX, e.clientY, [{ label: '复制标题链接', action: () => copyHeadingLink(headings[i]) }]);
      });
      return li;
    }),
  );
}

/**
 * 大纲“复制标题链接”（specs/023 FR-2307）：按行号对应导出规则的标题；行号对不上时，同文字的标题在两边数目相同才按序号对应，
 * 否则提示失败，不复制可能错误的链接。剪贴板须在点击时同步写入。
 */
function copyHeadingLink(h) {
  const hit = TextUtils.matchHeading(headings, Render.headings(editor.getValue()), h);
  if (!hit) return showStatus('无法确定标题链接');
  navigator.clipboard.writeText(`#${hit.slug}`).then(
    () => showStatus('已复制标题链接'),
    (e) => showStatus(`操作失败：${e.message || e}`),
  );
}

function scrollToHeading(i) {
  editor.scrollToLine(headings[i].line);
}

// ---------------------------------------------------------------- 文件树（FR-007、specs/024 FR-2404–FR-2406）

/** 当前工作区根目录（用户打开时的写法）；Rust 端校验通过后才有值，文件操作只在其中执行 */
let treeRoot = null;
const BIN = OS === 'macos' ? '废纸篓' : '回收站';

async function showFolder(folder) {
  const header = $('#folder-name');
  header.hidden = false;
  header.title = folder;
  header.dataset.path = folder;
  header.querySelector('.name').textContent = basename(folder);
  setStar(header.querySelector('.star'), folder);
  treeRoot = await api.workspaceOpen(folder).catch(() => null);
  workspaceFiles = [];
  workspaceSearch.reset();
  const tree = $('#tree');
  tree.replaceChildren();
  await fillDir(tree, folder);
  highlightTreeCurrent();
  syncWatchDirs();
}

async function fillDir(ul, dir) {
  let entries;
  try {
    entries = await api.listDir(dir);
  } catch {
    entries = [];
  }
  if (!entries.length) {
    ul.innerHTML = '<li class="row empty">（空）</li>';
    return;
  }
  const depth = Number(ul.dataset.depth || 0);
  ul.replaceChildren(
    ...entries.map((e) => {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.className = 'row';
      row.dataset.path = e.path;
      row.dataset.dir = e.dir ? '1' : '';
      row.style.paddingLeft = `${14 + depth * 14}px`;
      row.title = e.path;
      const icon = document.createElement('span');
      icon.className = 'icon';
      icon.innerHTML = e.dir ? Icons.svg('chevronRight') : '';
      const typeIcon = document.createElement('span');
      typeIcon.className = 'type-icon';
      typeIcon.innerHTML = Icons.svg(e.dir ? 'folder' : 'fileText');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = e.name;
      row.append(icon, typeIcon, name, starButton(e.path, e.dir));
      treeOps.attachRow(row);
      li.append(row);
      if (e.dir) {
        const sub = document.createElement('ul');
        sub.dataset.depth = depth + 1;
        sub.hidden = true;
        li.append(sub);
      }
      return li;
    }),
  );
}

const treeRow = (p) =>
  [...document.querySelectorAll('#tree .row[data-path]')].find((r) => TabUtils.pathKey(r.dataset.path) === TabUtils.pathKey(p));

/** 展开或收起文件夹；展开时才读取子项 */
async function toggleDir(row, open = !row.classList.contains('open'), sync = true) {
  const sub = row.nextElementSibling;
  sub.hidden = !open;
  row.classList.toggle('open', open);
  row.querySelector('.icon').innerHTML = Icons.svg(open ? 'chevronDown' : 'chevronRight');
  const typeIcon = row.querySelector('.type-icon');
  if (typeIcon) typeIcon.innerHTML = Icons.svg(open ? 'folderOpen' : 'folder');
  if (open && !sub.childElementCount) {
    await fillDir(sub, row.dataset.path);
    highlightTreeCurrent();
  }
  if (sync) syncWatchDirs();
}

/** 文件夹的子列表：根目录为 #tree，其他为该行之后的 ul；不在树中时为 null */
function dirList(dir) {
  if (treeRoot && TabUtils.pathKey(dir) === TabUtils.pathKey(treeRoot)) return $('#tree');
  return treeRow(dir)?.nextElementSibling || null;
}

let lastWatchedDirs = '';
/** 监测工作区根目录与已展开的文件夹（FR-2406） */
function syncWatchDirs() {
  const dirs = treeRoot ? [treeRoot, ...[...document.querySelectorAll('#tree .row.open')].map((r) => r.dataset.path)] : [];
  const key = JSON.stringify(dirs);
  if (key === lastWatchedDirs) return;
  lastWatchedDirs = key;
  api.watchDirs(dirs);
}

const pendingDirs = new Set();
/**
 * 重新填充一个文件夹的子列表，保持其下已展开的文件夹与选中行（FR-2406）；pairs 为刚发生的改名、移动，
 * 用于把展开状态带到新路径。命名框在其中时推迟到命名结束，正在改名的项已不存在时取消改名（边界情况）
 */
async function refreshDir(dir, pairs = []) {
  const ul = dirList(dir);
  if (!ul) return;
  const input = document.querySelector('#tree .tree-input');
  if (input && ul.contains(input)) {
    const renaming = treeOps.editingRowPath();
    if (renaming && !(await api.pathInfo([renaming]))[0].exists) {
      treeOps.cancelEdit();
    } else {
      pendingDirs.add(dir);
      return;
    }
  }
  if (ul !== $('#tree') && ul.hidden) {
    ul.replaceChildren(); // 收起的文件夹下次展开时重新读取
    return;
  }
  const moved = (p) => pairs.map(([from, to]) => FileTreeOps.mapPath(p, from, to, OS)).find(Boolean) || p;
  const open = [...ul.querySelectorAll('.row.open')].map((r) => moved(r.dataset.path));
  const selected = treeOps.selectedPath();
  await fillDir(ul, dir);
  for (const p of open) {
    const row = treeRow(p);
    if (row && !row.classList.contains('open')) await toggleDir(row, true, false);
  }
  if (selected) treeOps.selectPath(moved(selected));
  highlightTreeCurrent();
  syncWatchDirs();
}

/** 改名、移动后（FR-2405）：标签、恢复快照、收藏、最近文件与关闭标签记录随之指向新路径，未保存内容保留 */
async function applyMoves(pairs) {
  if (!pairs.length) return;
  const map = (p) => (p ? pairs.map(([from, to]) => FileTreeOps.mapPath(p, from, to, OS)).find(Boolean) || null : null);
  for (const tab of tabs.list) {
    const next = map(tab.path);
    if (!next) continue;
    tab.path = TabUtils.normalizePath(next);
    // 快照记录新路径：清除版本号，否则内容未变时不会重写（specs/022）
    if (tab.hasSnapshot) {
      tab.snapshotRev = null;
      flushSnapshot(tab);
    }
  }
  for (const c of closedTabs) c.path = map(c.path) || c.path;
  tabs.render();
  updateTitle();
  syncWatchFiles();
  saveSessionSoon();
  state.settings = await api.setSettings({
    favorites: state.settings.favorites.map((f) => ({ ...f, path: map(f.path) || f.path })),
    recent: state.settings.recent.map((p) => map(p) || p),
  });
  favorites.render();
  refreshStars();
  highlightTreeCurrent();
}

/** 删除到回收站后（FR-2405）：已打开的对应标签按 specs/018 的“文件已被删除”处理，内容不丢失 */
function applyRemoved(paths) {
  for (const tab of tabs.list) {
    if (tab.path && paths.some((p) => FileTreeOps.under(tab.path, p, OS))) handleFileChanged({ path: tab.path, kind: 'deleted' });
  }
}

const errorText = (e) => String(e?.message || e);

const treeOps = FileTreeOps.create({
  tree: $('#tree'),
  pane: $('#pane-files'),
  header: $('#folder-name'),
  os: OS,
  root: () => treeRoot,
  revealLabel: REVEAL_LABEL,
  activate: (row) => (row.dataset.dir === '1' ? toggleDir(row) : openPath(row.dataset.path)),
  expand: async (dir) => {
    const ul = dirList(dir);
    if (ul && ul !== $('#tree')) await toggleDir(ul.previousElementSibling, true);
    return ul;
  },
  ops: {
    create: async (dir, name, kind) => {
      let path;
      try {
        path = await api.fsCreate(dir, name, kind);
      } catch (e) {
        return errorText(e);
      }
      // 命名框关闭之后再刷新
      setTimeout(async () => {
        await refreshDir(dir);
        treeOps.selectPath(path);
        if (kind === 'file') await openPath(path);
      });
      return null;
    },
    rename: async (path, name) => {
      let moved;
      try {
        ({ moved } = await api.fsRename(path, name));
      } catch (e) {
        return errorText(e);
      }
      setTimeout(async () => {
        await applyMoves(moved);
        await refreshDir(dirname(path), moved);
      });
      return null;
    },
    move: async (path, target) => {
      let moved;
      try {
        ({ moved } = await api.fsMove(path, target));
      } catch (e) {
        showStatus(`无法移动：${errorText(e)}`);
        return;
      }
      await applyMoves(moved);
      await refreshDir(dirname(path), moved);
      await refreshDir(target, moved);
      if (moved.length) treeOps.selectPath(moved[0][1]);
    },
    trash: async (path, dir) => {
      if (!(await api.confirmTrash(basename(path), dir, BIN))) return;
      try {
        const { removed } = await api.fsTrash(path);
        applyRemoved(removed);
      } catch (e) {
        alert(`无法删除：\n${path}\n${errorText(e)}`);
        return;
      }
      await refreshDir(dirname(path));
    },
  },
  favoriteItem: (path, dir) => ({ label: favorites.has(path) ? '从收藏中移除' : '添加到收藏', action: () => favorites.toggle(path, dir) }),
  reveal: (path) => api.revealPath(path).catch((e) => showStatus(`操作失败：${errorText(e)}`)),
  copy: (text) =>
    navigator.clipboard.writeText(text).then(
      () => showStatus('已复制'),
      (e) => showStatus(`操作失败：${errorText(e)}`),
    ),
  onEditEnd: () => {
    const dirs = [...pendingDirs];
    pendingDirs.clear();
    dirs.forEach((d) => refreshDir(d));
  },
});

// ---------------------------------------------------------------- 收藏夹（FR-210..214）

const favorites = Favorites.create({
  list: $('#favorites'),
  getList: () => state.settings.favorites,
  saveList: async (list) => {
    state.settings = await api.setSettings({ favorites: list });
  },
  pathInfo: api.pathInfo,
  openFile: (p) => openPath(p),
  openFolder: openFolderInSidebar,
  currentPath: () => state.path,
  onChange: refreshStars,
});

async function openFolderInSidebar(p) {
  await showFolder(p);
  state.settings = await api.setSettings({ folder: p });
  await setSidebar({ visible: true, tab: 'files' });
}

function setStar(button, path) {
  const on = favorites.has(path);
  button.innerHTML = Icons.svg(on ? 'starFilled' : 'star');
  button.classList.toggle('on', on);
  button.title = on ? '从收藏中移除' : '添加到收藏';
  button.setAttribute('aria-label', button.title);
}

function starButton(path, dir) {
  const button = document.createElement('button');
  button.className = 'star';
  button.dataset.path = path;
  button.tabIndex = -1;
  setStar(button, path);
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    favorites.toggle(path, dir);
  });
  return button;
}

function refreshStars() {
  document.querySelectorAll('#tree .star').forEach((b) => setStar(b, b.dataset.path));
  const header = $('#folder-name');
  if (header.dataset.path) setStar(header.querySelector('.star'), header.dataset.path);
  updateFavoriteMenu();
}

function updateFavoriteMenu() {
  api.setFavoriteMenu(!!state.path && favorites.has(state.path), !!state.path);
}

$('#folder-name .star').addEventListener('click', () => favorites.toggle($('#folder-name').dataset.path, true));

let treeRevealToken = 0;

/** 切换标签时同步左侧文件树高亮：工作区内自动展开父目录并滚入视口，文件树失焦时不残留无关的灰底选中态 */
function highlightTreeCurrent() {
  favorites.markCurrent();
  updateFavoriteMenu();
  const key = state.path ? TabUtils.pathKey(state.path) : null;
  const treeFocused = $('#tree')?.contains(document.activeElement);
  let matched = null;
  document.querySelectorAll('#tree .row[data-path]').forEach((r) => {
    const isCurrent = !!key && TabUtils.pathKey(r.dataset.path) === key;
    r.classList.toggle('current', isCurrent);
    if (isCurrent) matched = r;
    else if (!treeFocused) r.classList.remove('selected');
  });
  if (matched) {
    // 此前展开过又被手动折叠的子目录：子节点仍在 DOM 中但父 ul 处于 hidden，先逐层展开再滚入视口
    let expanded = false;
    for (let ul = matched.closest('ul'); ul && ul.id !== 'tree'; ul = ul.parentElement?.closest('ul')) {
      if (ul.hidden && ul.previousElementSibling?.classList.contains('row')) {
        ul.hidden = false;
        const dirRow = ul.previousElementSibling;
        dirRow.classList.add('open');
        const icon = dirRow.querySelector('.icon');
        if (icon) icon.innerHTML = Icons.svg('chevronDown');
        const typeIcon = dirRow.querySelector('.type-icon');
        if (typeIcon) typeIcon.innerHTML = Icons.svg('folderOpen');
        expanded = true;
      }
    }
    if (expanded) syncWatchDirs();
    matched.scrollIntoView({ block: 'nearest' });
    return;
  }
  // 文件在当前工作区内但父文件夹尚未展开：逐层展开后高亮并滚入视口
  if (
    state.path &&
    treeRoot &&
    FileTreeOps.under(state.path, treeRoot, OS) &&
    TabUtils.pathKey(state.path) !== TabUtils.pathKey(treeRoot)
  ) {
    const rel = FileTreeOps.relative(state.path, treeRoot, OS);
    const parts = rel.split('/').filter(Boolean);
    if (parts.length <= 1) return;
    const mine = ++treeRevealToken;
    const sep = OS === 'windows' ? '\\' : '/';
    const base = treeRoot.replace(/[\\/]+$/, '');
    (async () => {
      let cur = base;
      for (let i = 0; i < parts.length - 1; i++) {
        cur += sep + parts[i];
        const dirRow = treeRow(cur);
        if (!dirRow || mine !== treeRevealToken) return;
        if (!dirRow.classList.contains('open')) await toggleDir(dirRow, true, false);
      }
      if (mine !== treeRevealToken) return;
      syncWatchDirs();
      const target = treeRow(state.path);
      if (target) {
        target.classList.add('current');
        target.scrollIntoView({ block: 'nearest' });
      }
    })();
  }
}

// ---------------------------------------------------------------- 查找替换（FR-013、specs/025）

const findbar = $('#findbar');
const findInput = $('#find-input');
const replaceInput = $('#replace-input');
const findCount = $('#find-count');

let keepFindNotice = false;
const findRendered = () => !editor.isSource();

// 三个选项（FR-2504）：状态保存在 settings.json 的 find 字段，关闭查找栏或重启后保持
// 名称与快捷键取自命令登记表（specs/027）
const FIND_TOGGLES = {
  'find-case': { option: 'caseSensitive' },
  'find-word': { option: 'wholeWord' },
  'find-regex': { option: 'regex' },
};
let findOptions = { caseSensitive: false, wholeWord: false, regex: false };
const findQuery = () => ({ text: findInput.value, ...findOptions });

function showFindOptions() {
  for (const [id, { option }] of Object.entries(FIND_TOGGLES)) {
    const btn = $(`#${id}`);
    btn.setAttribute('aria-pressed', String(findOptions[option]));
    btn.title = `${Registry.get(id).label} (${keyLabel(Registry.keysOf(id)[0])})`;
  }
}

function toggleFindOption(id) {
  if (findbar.hidden) return;
  const { option } = FIND_TOGGLES[id];
  findOptions = { ...findOptions, [option]: !findOptions[option] };
  showFindOptions();
  api.setSettings({ find: findOptions }).then((s) => (state.settings = s));
  runFind();
}

// 匹配位置是否对应当前文档由 Finder 保证：跳转、替换前文档已修改时先重新查找（specs/025）
function refreshFind() {
  if (keepFindNotice) {
    keepFindNotice = false; // 全部替换后保留“已替换”提示
    return;
  }
  if (!findbar.hidden) Finder.refresh(editor.view, findQuery(), findRendered()).then(showFindResult);
}
// 长文档中查找刷新的间隔更长（specs/025）
let refreshFindTimer = null;
function refreshFindSoon() {
  clearTimeout(refreshFindTimer);
  refreshFindTimer = setTimeout(refreshFind, editor.view.state.doc.length >= LARGE_DOC_CHARS ? 600 : 150);
}

/** r 为 null 表示该次查找已过期（被更新的查找取代） */
function showFindResult(r) {
  if (!r) return;
  const bad = !!(r.error || r.timeout);
  findInput.classList.toggle('error', bad);
  findCount.classList.toggle('error', bad);
  let text;
  if (!findInput.value) text = '';
  else if (bad) text = r.error || r.timeout;
  else if (r.total) text = `${r.active}/${r.overflow ? `${Finder.LIMIT}+` : r.total}`;
  else text = r.notice || '无结果';
  findCount.textContent = text;
}

function runFindNow() {
  clearTimeout(runFindTimer);
  return Finder.search(editor.view, findQuery(), findRendered()).then(showFindResult);
}
// 正则在 Worker 中执行，输入时稍等再查；普通查找立即执行
let runFindTimer = null;
function runFind() {
  clearTimeout(runFindTimer);
  if (findOptions.regex) runFindTimer = setTimeout(runFindNow, 150);
  else runFindNow();
}

function showFindbar(withReplace) {
  findbar.hidden = false;
  findbar.classList.toggle('with-replace', withReplace);
  const selected = editor.getSelectionText();
  if (selected && !selected.includes('\n')) findInput.value = selected;
  findInput.focus();
  findInput.select();
  runFindNow();
}

function hideFindbar() {
  findbar.hidden = true;
  clearTimeout(runFindTimer);
  Finder.clear(editor.view);
  findCount.textContent = '';
  findInput.classList.remove('error');
  findCount.classList.remove('error');
  editor.focus();
}

async function findStep(forward) {
  showFindResult(await Finder.step(editor.view, forward, findQuery(), findRendered()));
}

const replaceOpen = () => !findbar.hidden && findbar.classList.contains('with-replace');

/** 替换当前一处并跳到下一处（FR-2505）；只读文档不可用（READ_ONLY_BLOCKED） */
async function replaceOne() {
  if (!findInput.value || tabs.current?.readOnly) return;
  const r = await Finder.replaceOne(editor.view, findQuery(), replaceInput.value, findRendered());
  if (!r) return;
  if (Finder.isCurrent(editor.view)) clearTimeout(refreshFindTimer); // 替换后已重新查找，其后没有新的修改
  showFindResult(r);
  if (r.skipped) findCount.textContent = `已跳过跨格式匹配 · ${findCount.textContent}`;
}

async function replaceAll() {
  if (!findInput.value || tabs.current?.readOnly) return;
  const r = await Finder.replaceAll(editor.view, findQuery(), replaceInput.value, findRendered());
  if (!r) return;
  if (r.error || r.timeout) return showFindResult(r);
  keepFindNotice = r.replaced > 0;
  findCount.textContent = `已替换 ${r.replaced} 处${r.skipped ? `，跳过 ${r.skipped} 处跨格式匹配` : ''}`;
}

findInput.addEventListener('input', runFind);
findInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') findStep(!e.shiftKey);
});
replaceInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing) {
    e.preventDefault();
    replaceOne();
  }
});
for (const id of Object.keys(FIND_TOGGLES)) {
  const btn = $(`#${id}`);
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // 不夺走输入框焦点
  btn.addEventListener('click', () => toggleFindOption(id));
}
$('#find-next').addEventListener('click', () => findStep(true));
$('#find-prev').addEventListener('click', () => findStep(false));
$('#find-close').addEventListener('click', hideFindbar);
$('#replace-one').addEventListener('click', replaceOne);
$('#replace-all').addEventListener('click', replaceAll);
findbar.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') hideFindbar();
});

// ---------------------------------------------------------------- 导出（FR-014）

const fileUrl = (p) => TextUtils.fileUrl(p, OS);

/** 文档中的本地图片引用：[{ from, to, path }]；网络地址与无法解析的相对路径跳过 */
function localImageRefs() {
  const dir = state.path ? dirname(state.path) : null;
  return editor.imageRefs().flatMap((ref) => {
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
    alert('不能覆盖原文档，请选择其他位置或文件名。');
    return;
  }
  const refs = localImageRefs();
  const folder = `${basename(target).replace(/\.[^.]+$/, '')}.assets`;
  if (refs.length && (await api.pathInfo([joinPath(dirname(target), folder)]))[0].exists && !(await api.confirmOverwrite(folder))) return;
  try {
    const results = await api.copyShareImages(
      target,
      refs.map((r) => r.path),
    );
    const edits = refs.flatMap((r, i) => (results[i] ? [{ from: r.from, to: r.to, insert: results[i] }] : []));
    await api.writeExport(target, DocFormat.join(TextUtils.applyEdits(editor.getValue(), edits), state.format));
    const missing = refs.length - edits.length;
    showStatus(`已导出可分享副本，复制 ${edits.length} 张图片${missing ? `，${missing} 张找不到` : ''}`);
  } catch (e) {
    alert(`导出失败：\n${e}`);
  }
}

/** 收入图片文件夹（FR-1110）：一步可撤销的地址替换，不自动保存 */
async function importImages() {
  const refs = localImageRefs();
  let results;
  try {
    results = await api.importImages(refs.map((r) => r.path));
  } catch (e) {
    alert(`无法收入图片：\n${e}`);
    return;
  }
  const count = (status) => results.filter((r) => r.status === status).length;
  const edits = refs.flatMap((r, i) => (results[i].url ? [{ from: r.from, to: r.to, insert: results[i].url }] : []));
  if (!edits.length) {
    showStatus(count('missing') ? `没有可收入的图片，${count('missing')} 张找不到` : '没有需要收入的图片');
    return;
  }
  editor.replaceRanges(edits);
  const parts = [`收入 ${count('imported')} 张图片`];
  if (count('exists')) parts.push(`${count('exists')} 张已存在`);
  if (count('missing')) parts.push(`${count('missing')} 张找不到`);
  showStatus(parts.join('，'));
}

async function exportAs(kind) {
  const name = state.path ? basename(state.path).replace(/\.\w+$/, '') : '未命名';
  const defaultPath = state.path ? joinPath(dirname(state.path), `${name}.${kind}`) : `${name}.${kind}`;
  const md = editor.getValue();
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
}

// ---------------------------------------------------------------- 命令表

function insertTable() {
  editor.focus();
  const { view } = editor;
  const at = view.coordsAtPos(view.state.selection.main.head, -1) || { left: 200, bottom: 200 };
  TableUi.openPicker(at.left, at.bottom + 4, { rows: 3, cols: 3 }, (rows, cols) => {
    editor.format.table({ rows, cols });
    if (!editor.isSource()) TableUi.focusTableAt(view, view.state.selection.main.from);
  });
}

/** 复制为富文本（specs/026 FR-2606、FR-2607）：只读文档也可用；期间界面不冻结（NFR-2601） */
async function copyRich() {
  const md = editor.copySource();
  if (!md.trim()) return showStatus('没有可复制的内容');
  showStatus('正在复制…');
  try {
    const { html, oversized } = await RichCopy.build(md, {
      docDir: state.path ? dirname(state.path) : null,
      readImage: (path, max) => api.readImage(path, max),
      os: OS,
    });
    await api.clipboardWriteRich(html, md);
    showStatus(oversized ? `已复制为富文本，部分图片过大，未嵌入（${oversized} 张）` : '已复制为富文本');
  } catch (e) {
    showStatus(`操作失败：${e.message || e}`);
  }
}

const COMMANDS = {
  table: insertTable,
  'copy-rich': copyRich,
  'table-insert-row': () => TableUi.command('table-insert-row'),
  'table-delete-row': () => TableUi.command('table-delete-row'),
  'paste-plain': async () => {
    editor.focus();
    if (OS === 'macos') {
      editor.preparePlainPaste();
      await api.pasteNative().catch((e) => showStatus(`操作失败：${e.message || e}`));
    } else {
      await navigator.clipboard
        .readText()
        .then((text) => editor.pasteText(text))
        .catch((e) => showStatus(`操作失败：${e.message || e}`));
    }
  },
  new: newTab,
  open: async () => {
    const doc = await api.openDialog();
    if (doc) showDoc(doc);
  },
  'open-path': openPath,
  'open-bundled': (name) => openBundled(name),
  'quick-open': () => openPalette(''),
  'search-in-folder': openSearch,
  'command-palette': () => openPalette('>'),
  'open-folder': async () => {
    const folder = await api.openFolderDialog();
    if (!folder) return;
    await showFolder(folder);
    await setSidebar({ visible: true, tab: 'files' });
  },
  about: () => about.about(),
  'third-party': () => about.thirdParty(),
  shortcuts: () => about.shortcuts(),
  'image-folder': () => imageFolder.show(),
  'default-editor': () => defaultEditor.run(),
  'export-share': exportShareCopy,
  'import-images': importImages,
  'clear-recent': async () => (state.settings = await api.setSettings({ recent: [] })),
  save: () => saveTab(tabs.current),
  'save-as': () => saveTab(tabs.current, true),
  'save-all': saveAll,
  'version-history': openVersionHistory,
  // macOS：没有文档时 ⌘W 关闭窗口（FR-1508）
  'close-tab': () => (isStart() ? OS === 'macos' && !documentTabs().length && api.close() : closeTabs([tabs.current])),
  'close-others': () => closeTabs(tabs.list.filter((t) => t !== tabs.current)),
  'close-all': () => closeTabs(documentTabs()),
  'reopen-tab': reopenTab,
  'toggle-restore-tabs': async () => (state.settings = await api.setSettings({ restoreTabs: !state.settings.restoreTabs })),
  'next-tab': () => cycleTab(1),
  'prev-tab': () => cycleTab(-1),
  'goto-tab': (n) => gotoTab(Number(n)),
  'move-tab': (step) => tabs.move(tabs.current, tabs.list.indexOf(tabs.current) + Number(step)),
  'export-html': () => exportAs('html'),
  'export-pdf': () => exportAs('pdf'),
  // macOS“编辑”菜单的撤销、重做（specs/015 plan 设计要点 2）：焦点在输入框时撤销输入框自身
  undo: () => (isTextInput(document.activeElement) ? document.execCommand('undo') : editor.undo()),
  redo: () => (isTextInput(document.activeElement) ? document.execCommand('redo') : editor.redo()),
  find: () => showFindbar(false),
  replace: () => showFindbar(true),
  // “编辑 → 全部替换”（specs/025 FR-2507）：替换栏未打开时先打开
  'replace-all': () => (replaceOpen() && findInput.value ? replaceAll() : showFindbar(true)),
  'find-case': () => toggleFindOption('find-case'),
  'find-word': () => toggleFindOption('find-word'),
  'find-regex': () => toggleFindOption('find-regex'),
  'source-mode': toggleSourceMode,
  'toggle-sidebar': () => setSidebar({ visible: !state.settings.sidebar.visible }),
  'sidebar-outline': () => setSidebar({ visible: true, tab: 'outline' }),
  'sidebar-files': () => setSidebar({ visible: true, tab: 'files' }),
  'sidebar-favorites': () => setSidebar({ visible: true, tab: 'favorites' }),
  'toggle-favorite-current': () => state.path && favorites.toggle(state.path, false),
  'focus-mode': () => {
    state.focus = !state.focus;
    editor.setFocusMode(state.focus);
    updateStatus();
  },
  'typewriter-mode': () => {
    state.typewriter = !state.typewriter;
    editor.setTypewriterMode(state.typewriter);
    updateStatus();
  },
  fullscreen: () => api.toggleFullscreen(),
  'zoom-in': () => setZoom(TextUtils.stepZoom(zoom, 1)),
  'zoom-out': () => setZoom(TextUtils.stepZoom(zoom, -1)),
  'zoom-reset': () => setZoom(1),
  theme: async (theme) => (state.settings = await api.setSettings({ theme })),
  // Windows 关闭窗口即退出；macOS 关闭窗口只隐藏，退出单独处理（程序坞“退出”也发此命令）
  quit: OS === 'macos' ? quitApp : () => api.close(),
};

let zoom = 1;
const saveZoomSoon = debounce(async () => (state.settings = await api.setSettings({ zoom })), 300);
function setZoom(z) {
  zoom = TextUtils.normalizeZoom(z);
  api.setZoom(zoom);
  saveZoomSoon(); // FR-1108
}

// Ctrl+滚轮缩放（FR-1107）：按设备像素累计，约一档普通滚轮（100）缩放 10%。
// macOS：⌘+滚轮，触控板双指捏合在 WebKit 中也表现为带 ctrlKey 的 wheel 事件（specs/015）
let wheelZoom = 0;
window.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey && !(e.metaKey && OS === 'macos')) return;
    e.preventDefault();
    // 页面缩放后浏览器按 CSS 像素报告，乘回缩放比例；取整避免 100/1.1*1.1 这类浮点误差
    const px = Math.round(e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1) * zoom);
    if (Math.sign(px) !== Math.sign(wheelZoom)) wheelZoom = 0;
    wheelZoom += px;
    while (Math.abs(wheelZoom) >= 100) {
      setZoom(TextUtils.stepZoom(zoom, wheelZoom < 0 ? 1 : -1));
      wheelZoom -= Math.sign(wheelZoom) * 100;
    }
  },
  { capture: true, passive: false },
);

// 起始页不是文档，这些命令不可用（FR-815）
const DOCUMENT_COMMANDS = new Set([
  'export-share',
  'import-images',
  'save',
  'save-as',
  'version-history',
  'export-html',
  'export-pdf',
  'find',
  'replace',
  'replace-all',
  'find-case',
  'find-word',
  'find-regex',
  'paste-plain',
  'copy-rich',
  'source-mode',
  'table',
  'table-insert-row',
  'table-delete-row',
  'toggle-favorite-current',
]);

// 只读的使用指南上会修改文档或写入图片的命令（specs/013 FR-1304）
const READ_ONLY_BLOCKED = new Set([
  'import-images',
  'save',
  'replace',
  'replace-all',
  'paste-plain',
  'table',
  'table-insert-row',
  'table-delete-row',
]);

function readOnlyHint() {
  showStatus(tabs.current?.bundled === 'guide' ? '使用指南为只读，可用“另存为”保存副本' : '当前文件为只读，可用“另存为”保存副本');
}

const about = About.create({ dialog: $('#about'), appInfo: api.appInfo, openLink: api.openLink });
const imageFolder = ImageFolder.create({ dialog: $('#image-folder'), api, onStatus: showStatus });
const defaultEditor = DefaultEditor.create({ dialog: $('#default-editor'), api, onStatus: showStatus });
const blockEditor = BlockEditor.create({
  dialog: $('#block-editor'),
  onApply: (payload) => editor.applyBlockEdit(payload),
});
const dialogOpen = () => !!document.querySelector('dialog[open]');
ImageMenu.attach({
  host: editorEl,
  api,
  docDir: () => (state.path ? dirname(state.path) : null),
  onStatus: showStatus,
});

// 表格单元格内可用的行内格式命令（specs/021 FR-2103）
const CELL_INLINE_FORMATS = new Set(['bold', 'italic', 'underline', 'strike', 'inline-code', 'link']);

/** 命令在当前标签上为何不可用：'start'（起始页不是文档）、'read-only'（只读文档），可用时为 null */
function commandBlock(cmd) {
  if (isStart() && (FORMAT[cmd] || DOCUMENT_COMMANDS.has(cmd))) return 'start';
  if (tabs.current.readOnly && (FORMAT[cmd] || READ_ONLY_BLOCKED.has(cmd))) return 'read-only';
  return null;
}

function run(cmd, arg) {
  if (!editor || dialogOpen()) return;
  const block = commandBlock(cmd);
  if (block === 'start') return;
  if (block === 'read-only') return readOnlyHint();
  if (CELL_INLINE_FORMATS.has(cmd) && TableUi.isActive()) {
    TableUi.format(cmd);
  } else if (FORMAT[cmd]) {
    if (!modeElement().contains(getSelection().anchorNode)) editor.focus();
    FORMAT[cmd](arg);
  } else if (COMMANDS[cmd]) {
    COMMANDS[cmd](arg);
  }
}

// 全局快捷键：平台按键 → { command: [命令, 参数?], scope }，启动时由命令登记表生成（specs/027 FR-2703）。
// WebView2 有焦点时菜单快捷键不会触发，因此全部在这里处理（research.md R2）；
// macOS 上网页 preventDefault 的按键不再触发菜单（specs/015 research.md R8）。
let KEYMAP = {};

window.addEventListener(
  'keydown',
  (e) => {
    const hit = KEYMAP[PlatformKeys.eventCombo(e, OS)];
    if (!hit || !editor || dialogOpen()) return;
    const [cmd] = hit.command;
    if (cmd === 'paste-plain' && (isTextInput(e.target) || e.target.closest?.('.im-table'))) return;
    if (hit.scope === 'cell' && !TableUi.isActive()) return; // 只在表格单元格内生效
    if (hit.scope === 'findbar' && findbar.hidden) return; // 查找栏关闭时交给系统与输入法
    if (FORMAT[cmd] && (!modeElement().contains(e.target) || (e.target.closest('.im-table') && !CELL_INLINE_FORMATS.has(cmd)))) return;
    e.preventDefault();
    e.stopPropagation();
    run(...hit.command);
  },
  true,
);

// ---------------------------------------------------------------- 快速打开与命令面板（specs/024 FR-2401、FR-2403）

let workspaceFiles = []; // 上次遍历的工作区文件清单 [{ path, rel, mtime }]
let workspaceScan = null;

/** 后台重新遍历工作区，完成后刷新面板（stale-while-revalidate，plan 设计要点 2） */
function rescanWorkspace() {
  if (!treeRoot) {
    workspaceFiles = [];
    return;
  }
  if (workspaceScan) return;
  const root = treeRoot;
  workspaceScan = api
    .workspaceFiles()
    .then(({ files }) => {
      if (root === treeRoot) workspaceFiles = files;
      palette.refresh();
    })
    .catch(() => {})
    .finally(() => (workspaceScan = null));
}

const displayRel = (p) => (treeRoot && FileTreeOps.under(p, treeRoot, OS) ? FileTreeOps.relative(p, treeRoot, OS) : p);

/** 候选文件：工作区文件、已打开的标签、最近文件、收藏的文件；内置文档不列入（边界情况） */
function fileCandidates() {
  const seen = new Set();
  const out = [];
  const add = (path, rel = displayRel(path)) => {
    const key = TabUtils.pathKey(path);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ path, name: basename(path), rel });
  };
  workspaceFiles.forEach((f) => add(f.path, f.rel));
  tabs.list.forEach((t) => t.path && !t.bundled && add(t.path));
  state.settings.recent.forEach((p) => add(p));
  state.settings.favorites.forEach((f) => !f.dir && add(f.path));
  return out;
}

/** 命令面板中的可用状态与菜单一致（menu.rs 的 sync） */
function paletteEnabled(id) {
  const [cmd] = id.split(':');
  if (commandBlock(cmd)) return false;
  const start = isStart();
  switch (cmd) {
    case 'save-all':
      return tabs.list.some((t) => t.dirty);
    case 'close-others':
    case 'next-tab':
    case 'prev-tab':
    case 'move-tab':
    case 'goto-tab':
      return !start && tabs.list.length > 1;
    case 'reopen-tab':
      return closedTabs.length > 0;
    case 'version-history':
      return !start && !!tabs.current.path && !tabs.current.bundled;
    case 'toggle-favorite-current':
      return !!state.path;
    case 'close-tab':
    case 'close-all':
      return !start;
    default:
      return true;
  }
}

function runFromPalette(id) {
  state.settings.paletteRecent = Palette.pushRecent(state.settings.paletteRecent || [], id);
  api.setSettings({ paletteRecent: state.settings.paletteRecent }).then((s) => (state.settings = s));
  if (!isStart()) editor.focus();
  if (id.startsWith('link:')) return api.openLink(id.slice(5));
  const i = id.indexOf(':');
  i === -1 ? run(id) : run(id.slice(0, i), id.slice(i + 1));
}

function paletteItems({ mode, text }) {
  if (mode === 'headings') {
    if (isStart()) return [];
    return Palette.rankHeadings(text, TextUtils.parseHeadings(editor.getValue())).map(({ item: h, nameRanges }) => ({
      title: h.text || '（空标题）',
      titleRanges: h.text ? nameRanges : [],
      hint: `H${h.level}`,
      run: () => {
        editor.jumpToLine(h.line);
        editor.focus();
      },
    }));
  }
  if (mode === 'commands') {
    const favorited = !!state.path && favorites.has(state.path);
    const list = Registry.paletteCommands(OS).map((c) => ({
      ...c,
      label: c.id === 'toggle-favorite-current' && favorited ? '取消收藏当前文件' : c.label,
      enabled: paletteEnabled(c.id),
    }));
    return Palette.rankCommands(text, list, state.settings.paletteRecent || []).map(({ item: c, nameRanges }) => ({
      title: c.label,
      titleRanges: nameRanges,
      hint: c.menu,
      keys: c.keys ? keyLabel(c.keys) : '',
      disabled: !c.enabled,
      run: () => runFromPalette(c.id),
    }));
  }
  const open = new Set(tabs.list.filter((t) => t.path).map((t) => TabUtils.pathKey(t.path)));
  return Palette.rankFiles(text, fileCandidates(), { key: TabUtils.pathKey, open, recent: state.settings.recent }).map(
    ({ item: f, nameRanges, relRanges }) => ({
      title: f.name,
      titleRanges: nameRanges,
      detail: f.rel,
      detailRanges: relRanges,
      hint: open.has(TabUtils.pathKey(f.path)) ? '已打开' : '',
      run: () => openPath(f.path),
    }),
  );
}

let paletteFocus = null; // 打开面板前的焦点，不执行而关闭时恢复（US1-4）
const palette = Palette.create({
  el: $('#palette'),
  items: paletteItems,
  empty: ({ mode, text }) =>
    mode === 'commands'
      ? '没有匹配的命令'
      : mode === 'headings'
        ? '没有匹配的标题'
        : text
          ? '没有匹配的文件'
          : treeRoot
            ? '输入文件名查找工作区中的文件'
            : '没有最近打开的文件',
  restoreFocus: () => {
    if (paletteFocus && editor.dom.contains(paletteFocus)) editor.focus();
    else paletteFocus?.focus?.();
  },
});

function openPalette(prefix) {
  if (!palette.isOpen()) paletteFocus = document.activeElement;
  palette.open(prefix);
  if (!prefix) rescanWorkspace();
}

// ---------------------------------------------------------------- 在文件夹中搜索（specs/024 FR-2402）

/** 打开的文件可能尚未成为当前文档：最多等 5 秒，成为当前文档后执行 fn */
async function whenCurrent(path, fn) {
  for (let i = 0; i < 100; i++) {
    if (!tabs.find(TabUtils.pathKey(path))) return;
    const tab = tabs.current;
    if (tab?.doc && tab.path && TabUtils.pathKey(tab.path) === TabUtils.pathKey(path)) return fn();
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const workspaceSearch = WorkspaceSearch.create({
  pane: $('#pane-search'),
  api,
  root: () => treeRoot,
  // 已打开且有未保存修改的文件按编辑区当前内容搜索（US2-5）
  unsaved: () =>
    tabs.list
      .filter((t) => t.path && !t.bundled && t.doc && editor.isDocDirty(t.doc) && treeRoot && FileTreeOps.under(t.path, treeRoot, OS))
      .map((t) => ({ path: t.path, content: editor.docText(t.doc) })),
  key: TabUtils.pathKey,
  basename,
  relative: displayRel,
  reveal: (path, line, from, to) => openPath(path).then(() => whenCurrent(path, () => editor.revealRange(line, from, to))),
  openFolder: () => run('open-folder'),
  copy: (text) => navigator.clipboard.writeText(text).then(() => showStatus('已复制')),
});

async function openSearch() {
  const selected = isStart() ? '' : editor.getSelectionText();
  await setSidebar({ visible: true, tab: 'search' });
  workspaceSearch.show(selected && !selected.includes('\n') ? selected : '');
}

// ---------------------------------------------------------------- 链接、拖放（FR-001/016）

function decodeAnchor(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw; // 锚点中的 % 不是转义序列：按原样查找
  }
}

/** 当前文档中跳到锚点对应的标题，规则与导出相同（specs/023 FR-2306）；找不到时一次性提示 */
function jumpToAnchor(raw) {
  const anchor = decodeAnchor(raw);
  const list = Render.headings(editor.getValue());
  const lower = anchor.toLowerCase();
  const hit = list.find((h) => h.slug === anchor) || list.find((h) => h.slug.toLowerCase() === lower);
  if (hit && hit.line >= 0) editor.jumpToLine(hit.line);
  else showStatus(`找不到标题：#${anchor}`);
}

/** 打开的文件可能是尚未载入的标签：最多等 5 秒让它成为当前文档再跳转，超时也给出一次性提示 */
async function jumpInFile(path, anchor) {
  for (let i = 0; i < 100; i++) {
    if (!tabs.find(TabUtils.pathKey(path))) return; // 打不开时已弹出提示
    const tab = tabs.current;
    if (tab?.doc && tab.path && TabUtils.pathKey(tab.path) === TabUtils.pathKey(path)) return jumpToAnchor(anchor);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  showStatus(`找不到标题：#${decodeAnchor(anchor)}`);
}

/** Ctrl+单击（macOS 为 ⌘+单击，specs/015）与右键“打开链接”（specs/014）共用 */
function openLink(url) {
  if (/^https?:/i.test(url)) return api.openExternal(url);
  if (url.startsWith('#')) return jumpToAnchor(url.slice(1)); // specs/023 US3-1、US3-2
  const hash = url.indexOf('#');
  const file = hash === -1 ? url : url.slice(0, hash);
  if (state.path && isMarkdownPath(file)) {
    const path = resolvePath(dirname(state.path), decodeURI(file));
    openPath(path).then(() => hash !== -1 && url.length > hash + 1 && jumpInFile(path, url.slice(hash + 1))); // US3-5
  }
}

editorEl.addEventListener(
  'click',
  (e) => {
    if (!(OS === 'macos' ? e.metaKey : e.ctrlKey)) return;
    const url = e.target.closest('[data-href]')?.dataset.href;
    if (!url) return;
    e.preventDefault();
    openLink(url);
  },
  true,
);

// 拖入 Markdown 文件则打开；拖入图片则保存到图片文件夹并插入（FR-001、FR-1101）
api.onDragDrop(async ({ type, paths }) => {
  if (type !== 'drop' || !paths?.length || !editor || dialogOpen()) return;
  const docs = paths.filter(isMarkdownPath);
  if (docs.length) return Promise.all(docs.map((p) => openPath(p)));
  if (isStart()) return;
  if (tabs.current.readOnly) return readOnlyHint();
  for (const p of paths.filter((x) => /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(x))) {
    if (!(await insertImage(() => api.saveImageFromPath(p), basename(p)))) break;
  }
});

// ---------------------------------------------------------------- 图片（FR-011）

/** 保存图片并插入；图片文件夹不可用等失败时提示，不插入链接。成功返回 true */
async function insertImage(save, name) {
  try {
    editor.insert(`![${name.replace(/\.\w+$/, '')}](${await save()})\n`);
    return true;
  } catch (e) {
    alert(`无法保存图片：\n${e}`);
    return false;
  }
}

/** 富文本粘贴中的图片（specs/026 FR-2603）：内嵌数据与临时文件夹中的本机图片保存到图片文件夹，返回插入的地址 */
async function savePastedImage(img) {
  if (img.kind === 'data') {
    const m = /^data:image\/([\w+]+);base64,(.*)$/s.exec(img.src);
    if (!m) throw new Error('无法读取');
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return api.saveImage(`image.${m[1].replace('jpeg', 'jpg')}`, bytes);
  }
  const local = img.kind === 'file' ? Render.resolveImage(img.src, null, OS) : null;
  if (!local?.path) throw new Error('无法读取');
  return api.saveClipImage(local.path);
}

async function uploadImages(files) {
  if (tabs.current.readOnly) return readOnlyHint();
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!(await insertImage(() => api.saveImage(file.name, bytes), file.name))) break;
  }
}

// ---------------------------------------------------------------- 启动

document.querySelectorAll('.sidebar-tabs button').forEach((b) => b.addEventListener('click', () => setSidebar({ tab: b.dataset.tab })));
$('#open-folder').addEventListener('click', () => run('open-folder'));
api.onCommand(({ cmd, arg }) => run(cmd, arg));
api.onOpenFile((paths) => paths.forEach((p) => run('open-path', p)));
api.onFileChanged(handleFileChanged);
api.onCloseRequested(async (e) => {
  if (OS === 'macos') return closeWindowMac(e);
  if (busy) return e.preventDefault();
  busy = true;
  try {
    if (!(await settleDirty(tabs.list))) return e.preventDefault();
    await clearSnapshots();
    await writeSession();
  } finally {
    busy = false;
  }
});

/** macOS 关闭窗口（FR-1508）：与关闭全部标签相同，之后隐藏窗口，程序留在程序坞；再次显示时为起始页 */
async function closeWindowMac(e) {
  e.preventDefault();
  if (busy) return;
  const docs = documentTabs();
  busy = true;
  try {
    if (!(await settleDirty(docs))) return;
    removeTabs(docs);
  } finally {
    busy = false;
  }
  await writeSession();
  await api.hideWindow();
}

/** macOS 退出（⌘Q、程序坞“退出”）：确认未保存的修改后退出，保留标签会话（FR-811、FR-1508） */
async function quitApp() {
  if (busy) return;
  busy = true;
  try {
    if (!(await settleDirty(tabs.list))) return;
  } finally {
    busy = false;
  }
  await clearSnapshots();
  await writeSession();
  await api.quitApp();
}

(async () => {
  // 命令登记表随包分发，从应用自身读取（specs/027 FR-2704）；先于一切按键与界面文字
  const [settings, commandTable] = await Promise.all([api.getSettings(), fetch('commands.json').then((r) => r.json())]);
  Registry.load(commandTable);
  KEYMAP = Registry.keymap(OS);
  state.settings = settings;
  findOptions = { ...findOptions, ...state.settings.find };
  showFindOptions();
  zoom = TextUtils.normalizeZoom(state.settings.zoom);
  if (zoom !== 1) api.setZoom(zoom);
  editor = Editor.create(editorEl, {
    onChange,
    onPasteImages: uploadImages,
    savePastedImage,
    imageUrl,
    onStatus: showStatus,
    onReadOnly: readOnlyHint,
    onEditBlock: (info) => blockEditor.open(info),
    onCopyBlock: (source, kind) =>
      navigator.clipboard
        .writeText(source)
        .then(() => showStatus(kind === 'mermaid' ? '已复制图表源码' : '已复制公式源码'))
        .catch((e) => showStatus(`操作失败：${errorText(e)}`)),
    onCopyBlockImage: (el) =>
      new Promise((resolve) => resolve(EditMenu.copyBlockImage(el, editorEl))).then(
        () => showStatus('已复制图片'),
        (e) => showStatus(`操作失败：${errorText(e)}`),
      ),
  });
  EditMenu.attach({
    host: editorEl,
    editor: () => editor,
    readOnly: () => !!tabs.current?.readOnly,
    openLink,
    onInsertTable: insertTable,
    onStatus: showStatus,
    onCopyRich: copyRich,
    onEditBlock: (info) => blockEditor.open(info),
    onDeleteBlock: (info) => editor.applyBlockEdit({ ...info, source: '', isNew: false }),
    nativePaste: OS === 'macos' ? api.pasteNative : undefined,
  });
  // 先应用侧边栏宽度与显隐，再恢复会话，避免恢复定位后编辑区宽度变化导致滚动偏移
  applySidebar();
  if (!(await restoreSession())) {
    const first = startFields();
    tabs.insert(first);
    showTab(first);
  }
  sessionReady = true;
  saveSessionSoon();
  if (state.settings.folder) showFolder(state.settings.folder);
  refreshStars();
  (await api.appReady()).forEach((p) => openPath(p));
})();
