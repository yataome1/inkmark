//! Inkmark 后端：窗口、单实例、菜单、文件与设置命令（specs/002-tauri-migration/plan.md）。

mod bundled;
mod fileops;
mod history;
mod menu;
mod path_scope;
mod pdf;
mod recovery;
mod registry;
mod settings;
mod sys;
mod watcher;
#[cfg(windows)]
mod webview;
mod workspace;

use serde::Serialize;
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, Theme, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

const REPO_URL: &str = "https://github.com/yataome1/inkmark";

type WindowSaveQueue = std::sync::Arc<(
    Mutex<Option<(std::time::Instant, settings::WindowState)>>,
    std::sync::Condvar,
)>;

struct AppState {
    settings: Mutex<settings::Settings>,
    /// 前端就绪前收到的待打开文件；`app_ready` 取走后为 None，之后的文件直接发给前端
    initial_files: Mutex<Option<Vec<String>>>,
    /// 当前文件是否已收藏、当前文件能否收藏（已保存），决定“文件”菜单的文字与可用状态
    favorite_menu: Mutex<(bool, bool)>,
    tab_menu: Mutex<menu::TabMenu>,
    watcher: watcher::Watcher,
    /// 当前工作区根目录（specs/024 NFR-2402）：文件操作只在其中执行
    workspace: Mutex<Option<workspace::Root>>,
    /// 可以作为工作区根目录的文件夹（规范化后）：启动时设置中的工作区与收藏的文件夹，加上本次在对话框中选择的
    allowed_roots: Mutex<Vec<PathBuf>>,
    /// 统一 IPC 路径白名单授权注册表（宪章 V）
    path_scope: Mutex<path_scope::PathScope>,
    /// 进行中的全文搜索：id → 取消标志
    searches: Mutex<std::collections::HashMap<u32, std::sync::Arc<std::sync::atomic::AtomicBool>>>,
    /// 最近一次非最小化/非全屏的主窗口状态与常驻防抖落盘队列（specs/030）
    window_state: Mutex<settings::WindowState>,
    window_save: WindowSaveQueue,
}

#[derive(Serialize)]
struct Doc {
    path: String,
    content: String,
    #[serde(rename = "readOnly")]
    read_only: bool,
}

type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// 命令行参数中所有存在的 Markdown 文件（FR-001、FR-812）。
fn files_from_args(args: &[String], cwd: &Path) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| cwd.join(a))
        .filter(|p| fileops::is_markdown(p) && p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// 程序数据目录：内置文档、恢复快照与版本历史都在这里，随卸载时“删除应用程序数据”一并清除
fn data_dir(app: &AppHandle) -> PathBuf {
    app.path().app_local_data_dir().unwrap_or_else(|_| std::env::temp_dir())
}

/// 内置文档的释放位置（specs/013 FR-1302）
fn help_dir(app: &AppHandle) -> PathBuf {
    data_dir(app).join("help")
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn sha_hex(bytes: &[u8]) -> Option<String> {
    fileops::sha256_hex(bytes).ok()
}

fn refresh_menu(app: &AppHandle) {
    let state = app.state::<AppState>();
    let (recent, theme, restore_tabs) = {
        let s = state.settings.lock().unwrap();
        (s.recent(), s.theme().to_string(), s.restore_tabs())
    };
    let favorite = *state.favorite_menu.lock().unwrap();
    let tab = *state.tab_menu.lock().unwrap();
    let _ = menu::sync(app, &recent, &theme, favorite, tab, restore_tabs);
}

/// 只授权当前文档所在目录给 asset 协议，用于显示相对路径图片（宪章 V）。
fn allow_doc_dir(app: &AppHandle, doc: &Path) {
    if let Some(dir) = doc.parent() {
        let _ = app.asset_protocol_scope().allow_directory(dir, true);
    }
}

/// 内置文档不进入“最近打开”（FR-1305）
fn remember(app: &AppHandle, state: &State<AppState>, p: &Path) {
    if !bundled::contains(&help_dir(app), p) {
        let _ = state.settings.lock().unwrap().add_recent(&p.to_string_lossy());
    }
    allow_doc_dir(app, p);
    refresh_menu(app);
}

fn theme_of(name: &str) -> Option<Theme> {
    match name {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    }
}

// ---------------------------------------------------------------- 命令（IPC 契约见 plan.md）

#[derive(Serialize)]
struct Ready {
    files: Vec<String>,
    /// "windows" | "macos"：前端据此决定快捷键与路径写法（specs/015）
    os: &'static str,
}

#[tauri::command]
fn app_ready(state: State<AppState>) -> Ready {
    Ready {
        files: state.initial_files.lock().unwrap().take().unwrap_or_default(),
        os: std::env::consts::OS,
    }
}

/// 打开文件：前端未就绪时暂存，由 `app_ready` 返回；已就绪时显示窗口并发给前端（FR-002、FR-1503）
/// 冷启动时 macOS 在 setup 之前就送来要打开的文件（访达双击、“打开方式”），此时还没有 AppState；
/// 先放这里，setup 时并入 `initial_files`
static EARLY_FILES: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn open_files(app: &AppHandle, files: Vec<String>) {
    if files.is_empty() {
        return;
    }
    let Some(state) = app.try_state::<AppState>() else {
        EARLY_FILES.lock().unwrap().extend(files);
        return;
    };
    {
        let mut scope = state.path_scope.lock().unwrap();
        for f in &files {
            scope.allow_file(Path::new(f));
        }
    }
    let mut pending = state.initial_files.lock().unwrap();
    if let Some(list) = pending.as_mut() {
        list.extend(files);
        return;
    }
    drop(pending);
    show_main_window(app);
    let _ = app.emit_to("main", "open-file", files);
}

fn show_main_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    sys::set_main_closed(false);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

/// macOS 关闭窗口只隐藏，程序留在程序坞（FR-1508）；前端已完成未保存确认
#[tauri::command]
fn hide_main_window(window: tauri::WebviewWindow) -> CmdResult<()> {
    #[cfg(target_os = "macos")]
    sys::set_main_closed(true);
    window.hide().map_err(err)
}

/// macOS 右键菜单“粘贴”：与 ⌘V 相同，不弹出 WebKit 的确认按钮（specs/015）。同步命令在主线程执行
#[tauri::command]
fn paste_native() -> CmdResult<()> {
    #[cfg(target_os = "macos")]
    return sys::paste();
    #[cfg(not(target_os = "macos"))]
    Err("仅 macOS 使用".into())
}

/// 前端完成未保存确认后退出程序（FR-1508，宪章 IV）
#[tauri::command]
fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
fn read_file(app: AppHandle, state: State<AppState>, path: String) -> CmdResult<Doc> {
    let p = PathBuf::from(&path);
    if !state.path_scope.lock().unwrap().can_read_doc(&p) {
        return Err("无权读取该文件".into());
    }
    let content = fileops::read_text(&p).map_err(err)?;
    let read_only = fileops::is_readonly(&p);
    state.path_scope.lock().unwrap().allow_file(&p);
    state.watcher.record_snapshot(&path, content.as_bytes());
    remember(&app, &state, &p);
    Ok(Doc {
        path,
        content,
        read_only,
    })
}

/// 保存之间串行化：写盘与记入历史成对完成，历史中最新的版本总是磁盘上最新的内容
static SAVE_LOCK: Mutex<()> = Mutex::new(());

/// 原子写入并以 `save` 记入版本历史（specs/022 FR-2205）；history 为 None 时不记。
/// 记入在返回前完成，退出前最后一次保存也不会丢；记入失败只写日志、不影响保存结果
fn write_and_record(p: &Path, bytes: &[u8], history: Option<&Path>) -> std::io::Result<()> {
    let _guard = SAVE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    fileops::write_atomic(p, bytes)?;
    if let Some(root) = history
        && let Err(e) = history::record(root, &p.to_string_lossy(), bytes, "save", now_ms())
    {
        eprintln!("无法记入版本历史：{e}");
    }
    Ok(())
}

/// 异步命令不在主线程执行：落盘同步与记入历史不阻塞界面
#[tauri::command]
async fn save_file(app: AppHandle, path: String, content: String) -> CmdResult<String> {
    let p = PathBuf::from(&path);
    let state = app.state::<AppState>();
    if !state.path_scope.lock().unwrap().can_write_doc(&p) {
        return Err("无权写入该文件".into());
    }
    let history = history_allowed(&app, &p).then(|| history_dir(&app));
    write_and_record(&p, content.as_bytes(), history.as_deref()).map_err(err)?;
    state.watcher.record_snapshot(&path, content.as_bytes());
    remember(&app, &state, &p);
    Ok(path)
}

#[tauri::command]
fn watch_files(state: State<AppState>, paths: Vec<String>) {
    state.watcher.set_paths(paths);
}

// ---------------------------------------------------------------- 恢复快照（specs/022）
// 异步命令不在主线程执行：写入大文档的快照时不阻塞界面（NFR-2201）

fn recovery_dir(app: &AppHandle) -> PathBuf {
    data_dir(app).join("recovery")
}

#[tauri::command]
async fn recovery_write(app: AppHandle, id: String, snap: recovery::SnapIn) -> CmdResult<()> {
    if let Some(p) = snap.path.as_deref()
        && !app
            .state::<AppState>()
            .path_scope
            .lock()
            .unwrap()
            .can_read_doc(Path::new(p))
    {
        return Err("无权为未授权路径写入恢复快照".into());
    }
    let disk_hash = snap.path.as_deref().and_then(|p| {
        let known = app.state::<AppState>().watcher.known_hash(p);
        known
            .map(|h| fileops::hex(&h))
            .or_else(|| std::fs::read(p).ok().and_then(|b| sha_hex(&b)))
    });
    recovery::write(&recovery_dir(&app), &id, snap, disk_hash, now_ms()).map_err(err)
}

#[tauri::command]
async fn recovery_remove(app: AppHandle, id: String) -> CmdResult<()> {
    recovery::remove(&recovery_dir(&app), &id).map_err(err)
}

#[tauri::command]
async fn recovery_clear(app: AppHandle) -> CmdResult<()> {
    recovery::clear(&recovery_dir(&app)).map_err(err)
}

#[tauri::command]
async fn recovery_list(app: AppHandle) -> Vec<recovery::Recovered> {
    recovery::list(&recovery_dir(&app), sha_hex)
}

// ---------------------------------------------------------------- 版本历史（specs/022）

fn history_dir(app: &AppHandle) -> PathBuf {
    data_dir(app).join("history")
}

/// 只记 Markdown 文件，内置文档没有版本历史（边界情况）
fn history_allowed(app: &AppHandle, p: &Path) -> bool {
    fileops::is_markdown(p) && !bundled::contains(&help_dir(app), p)
}

fn check_history_path(app: &AppHandle, path: &str) -> CmdResult<()> {
    if history_allowed(app, Path::new(path)) {
        Ok(())
    } else {
        Err("该文件没有版本历史".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HistoryAdded {
    added: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    skipped: Option<&'static str>,
}

#[tauri::command]
async fn history_add(app: AppHandle, path: String, content: String, source: String) -> CmdResult<HistoryAdded> {
    if source == "save" || !history::SOURCES.contains(&source.as_str()) {
        return Err("未知的版本来源".into());
    }
    if !history_allowed(&app, Path::new(&path)) {
        return Ok(HistoryAdded {
            added: false,
            skipped: Some("bundled"),
        });
    }
    let outcome = history::record(&history_dir(&app), &path, content.as_bytes(), &source, now_ms()).map_err(err)?;
    Ok(match outcome {
        history::Outcome::Added => HistoryAdded {
            added: true,
            skipped: None,
        },
        history::Outcome::Duplicate => HistoryAdded {
            added: false,
            skipped: Some("duplicate"),
        },
        history::Outcome::TooLarge => HistoryAdded {
            added: false,
            skipped: Some("too-large"),
        },
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HistoryList {
    versions: Vec<history::Version>,
    /// 文件超过 10MB，不记版本历史
    too_large: bool,
}

#[tauri::command]
async fn history_list(app: AppHandle, path: String) -> CmdResult<HistoryList> {
    check_history_path(&app, &path)?;
    Ok(HistoryList {
        versions: history::list(&history_dir(&app), &path).map_err(err)?,
        too_large: std::fs::metadata(&path).is_ok_and(|m| m.len() > history::MAX_SIZE),
    })
}

#[tauri::command]
async fn history_read(app: AppHandle, path: String, id: String) -> CmdResult<String> {
    check_history_path(&app, &path)?;
    history::read(&history_dir(&app), &path, &id).map_err(err)
}

#[tauri::command]
async fn history_clear(app: AppHandle, path: String) -> CmdResult<()> {
    check_history_path(&app, &path)?;
    history::clear(&history_dir(&app), &path).map_err(err)
}

// ---------------------------------------------------------------- 工作区（specs/024）

fn workspace_root(state: &State<AppState>) -> CmdResult<workspace::Root> {
    state
        .workspace
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "没有打开文件夹".into())
}

#[tauri::command]
fn workspace_open(state: State<AppState>, root: String) -> CmdResult<String> {
    let opened = workspace::Root::open(&root)?;
    // NFR-2402：只接受用户选择过的文件夹（及其中的文件夹），不接受前端随意传入的路径
    if !opened.permitted(&state.allowed_roots.lock().unwrap()) {
        return Err("只能打开在对话框中选择过的文件夹".into());
    }
    *state.workspace.lock().unwrap() = Some(opened);
    state.watcher.set_dirs(vec![root.clone()]);
    Ok(root)
}

/// “打开文件夹…”（specs/024 NFR-2402）：在 Rust 端显示对话框，记下用户选择的文件夹为允许的工作区根目录，
/// 并写入设置的 `folder`
#[tauri::command]
async fn pick_folder(app: AppHandle) -> CmdResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = app.dialog().file();
    if let Some(win) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&win); // 与前端对话框相同，依附于主窗口
    }
    let Some(picked) = dialog.blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(err)?;
    let state = app.state::<AppState>();
    if let Ok(canon) = std::fs::canonicalize(&path) {
        state.allowed_roots.lock().unwrap().push(canon);
    }
    state.path_scope.lock().unwrap().allow_dir(&path);
    let folder = path.to_string_lossy().into_owned();
    let mut patch = Map::new();
    patch.insert("folder".into(), json!(folder));
    state.settings.lock().unwrap().update(patch).map_err(err)?;
    Ok(Some(folder))
}

fn configure_save_dialog<R: tauri::Runtime>(
    mut dialog: tauri_plugin_dialog::FileDialogBuilder<R>,
    default_path: Option<&str>,
) -> tauri_plugin_dialog::FileDialogBuilder<R> {
    if let Some(raw) = default_path.filter(|s| !s.is_empty()) {
        let p = Path::new(raw);
        if let Some(dir) = p.parent().filter(|d| !d.as_os_str().is_empty() && d.is_dir()) {
            dialog = dialog.set_directory(dir);
        }
        if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
            dialog = dialog.set_file_name(name);
        }
    }
    dialog
}

#[tauri::command]
async fn pick_open_file(app: AppHandle) -> CmdResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = app
        .dialog()
        .file()
        .add_filter("Markdown", &["md", "markdown", "mdown"])
        .add_filter("文本文件", &["txt"])
        .add_filter("所有文件", &["*"]);
    if let Some(win) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&win);
    }
    let Some(picked) = dialog.blocking_pick_file() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(err)?;
    app.state::<AppState>().path_scope.lock().unwrap().allow_file(&path);
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn pick_save_file(app: AppHandle, default_path: Option<String>) -> CmdResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = configure_save_dialog(
        app.dialog()
            .file()
            .add_filter("Markdown", &["md", "markdown", "mdown"])
            .add_filter("文本文件", &["txt"])
            .add_filter("所有文件", &["*"]),
        default_path.as_deref(),
    );
    if let Some(win) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&win);
    }
    let Some(picked) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(err)?;
    let state = app.state::<AppState>();
    let mut scope = state.path_scope.lock().unwrap();
    scope.allow_file(&path);
    scope.allow_export_target(&path);
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn pick_export_file(
    app: AppHandle,
    default_path: Option<String>,
    ext: String,
    label: String,
) -> CmdResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = configure_save_dialog(
        app.dialog().file().add_filter(&label, &[ext.as_str()]),
        default_path.as_deref(),
    );
    if let Some(win) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&win);
    }
    let Some(picked) = dialog.blocking_save_file() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(err)?;
    app.state::<AppState>()
        .path_scope
        .lock()
        .unwrap()
        .allow_export_target(&path);
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn pick_save_image(app: AppHandle, default_path: Option<String>, ext: String) -> CmdResult<Option<String>> {
    pick_export_file(app, default_path, ext, "图片".into()).await
}

#[tauri::command]
async fn pick_image_folder(app: AppHandle) -> CmdResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let mut dialog = app.dialog().file();
    if let Some(win) = app.get_webview_window("main") {
        dialog = dialog.set_parent(&win);
    }
    let Some(picked) = dialog.blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(err)?;
    app.state::<AppState>()
        .path_scope
        .lock()
        .unwrap()
        .allow_image_dir(&path);
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[derive(Serialize)]
struct WorkspaceFiles {
    files: Vec<workspace::FileItem>,
    truncated: bool,
}

#[tauri::command]
async fn workspace_files(app: AppHandle) -> CmdResult<WorkspaceFiles> {
    let root = workspace_root(&app.state::<AppState>())?;
    let (files, truncated) = workspace::files(&root.path);
    Ok(WorkspaceFiles { files, truncated })
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchQuery {
    text: String,
    #[serde(default)]
    case_sensitive: bool,
    #[serde(default)]
    regex: bool,
}

static SEARCH_ID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);

/// 全文搜索（FR-2402）：后台线程遍历并推送候选文件，立即返回搜索 id；匹配在前端完成
#[tauri::command]
fn workspace_search(
    app: AppHandle,
    state: State<AppState>,
    query: SearchQuery,
    skip: Vec<String>,
    on_event: tauri::ipc::Channel<workspace::SearchEvent>,
) -> CmdResult<u32> {
    let root = workspace_root(&state)?;
    let id = SEARCH_ID.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let cancel = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    state.searches.lock().unwrap().insert(id, cancel.clone());
    let query = workspace::Query {
        text: query.text,
        case_sensitive: query.case_sensitive,
        regex: query.regex,
    };
    std::thread::Builder::new()
        .name("inkmark-search".into())
        .spawn(move || {
            workspace::search(&root.path, &query, &skip, &cancel, &mut |e| {
                if on_event.send(e).is_err() {
                    cancel.store(true, std::sync::atomic::Ordering::Relaxed);
                }
            });
            app.state::<AppState>().searches.lock().unwrap().remove(&id);
        })
        .map_err(err)?;
    Ok(id)
}

#[tauri::command]
fn workspace_search_cancel(state: State<AppState>, id: u32) {
    if let Some(flag) = state.searches.lock().unwrap().remove(&id) {
        flag.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

#[tauri::command]
fn watch_dirs(state: State<AppState>, dirs: Vec<String>) {
    let root = state.workspace.lock().unwrap().clone();
    let dirs = match root {
        Some(root) => dirs.into_iter().filter(|d| root.covers(d)).collect(),
        None => Vec::new(),
    };
    state.watcher.set_dirs(dirs);
}

#[tauri::command]
fn fs_create(state: State<AppState>, dir: String, name: String, kind: String) -> CmdResult<String> {
    let kind = match kind.as_str() {
        "file" => workspace::Kind::File,
        "dir" => workspace::Kind::Dir,
        _ => return Err("未知的类型".into()),
    };
    let p = workspace::create(&workspace_root(&state)?, &dir, &name, kind)?;
    Ok(p.to_string_lossy().into_owned())
}

#[derive(Serialize)]
struct Moves {
    moved: Vec<(String, String)>,
}

/// 改名或移动之后：watcher 改到新路径，其中每个 Markdown 文件的版本历史迁移到新路径（FR-2405）
fn after_move(app: &AppHandle, m: workspace::Moved) -> Moves {
    if m.from == m.to {
        return Moves { moved: Vec::new() };
    }
    let (from, to) = (
        m.from.to_string_lossy().into_owned(),
        m.to.to_string_lossy().into_owned(),
    );
    app.state::<AppState>().watcher.rename_paths(&from, &to);
    let root = history_dir(app);
    for rel in m.files {
        let (old, new) = if rel.as_os_str().is_empty() {
            (m.from.clone(), m.to.clone())
        } else {
            (m.from.join(&rel), m.to.join(&rel))
        };
        if history_allowed(app, &old)
            && let Err(e) = history::rename(&root, &old.to_string_lossy(), &new.to_string_lossy(), now_ms())
        {
            eprintln!("无法迁移版本历史：{e}");
        }
    }
    Moves {
        moved: vec![(from, to)],
    }
}

#[tauri::command]
fn fs_rename(app: AppHandle, state: State<AppState>, path: String, name: String) -> CmdResult<Moves> {
    let m = workspace::rename(&workspace_root(&state)?, &path, &name)?;
    Ok(after_move(&app, m))
}

#[tauri::command]
fn fs_move(app: AppHandle, state: State<AppState>, path: String, target_dir: String) -> CmdResult<Moves> {
    let m = workspace::move_to(&workspace_root(&state)?, &path, &target_dir)?;
    Ok(after_move(&app, m))
}

#[derive(Serialize)]
struct Removed {
    removed: Vec<String>,
}

/// 删除到回收站 / 废纸篓（FR-2404）：在主线程执行，Windows 上系统的“将永久删除”提示才能显示
#[tauri::command]
fn fs_trash(state: State<AppState>, path: String) -> CmdResult<Removed> {
    let p = workspace::trash(&workspace_root(&state)?, &path)?;
    let p = p.to_string_lossy().into_owned();
    state.watcher.forget_under(&p);
    Ok(Removed { removed: vec![p] })
}

#[tauri::command]
fn path_info(paths: Vec<String>) -> Vec<fileops::PathInfo> {
    fileops::path_info(&paths)
}

#[tauri::command]
fn set_favorite_menu(app: AppHandle, state: State<AppState>, favorited: bool, enabled: bool) {
    let changed = {
        let mut current = state.favorite_menu.lock().unwrap();
        std::mem::replace(&mut *current, (favorited, enabled)) != (favorited, enabled)
    };
    if changed {
        refresh_menu(&app);
    }
}

#[tauri::command]
fn set_tab_menu(app: AppHandle, state: State<AppState>, tab_menu: menu::TabMenu) {
    let changed = std::mem::replace(&mut *state.tab_menu.lock().unwrap(), tab_menu) != tab_menu;
    if changed {
        refresh_menu(&app);
    }
}

/// 释放并读取使用指南（guide）或示例文档（demo）；不加入最近打开（specs/013）
#[tauri::command]
fn open_bundled(app: AppHandle, name: String) -> CmdResult<Doc> {
    let dir = help_dir(&app);
    let (path, content) = bundled::extract(&dir, &name, &app.package_info().version.to_string()).map_err(err)?;
    let _ = app.asset_protocol_scope().allow_directory(&dir, true);
    Ok(Doc {
        path: path.to_string_lossy().into_owned(),
        content,
        read_only: false,
    })
}

/// 只允许已授权的 Markdown、图片文件或工作区文件夹，不能借此打开任意路径（宪章 V）。
#[tauri::command]
fn reveal_path(app: AppHandle, state: State<AppState>, path: String) -> CmdResult<()> {
    let p = Path::new(&path);
    if !state.path_scope.lock().unwrap().can_reveal(p) {
        return Err("无权定位该路径".into());
    }
    // 文件树中的文件夹也可在资源管理器 / 访达中显示（specs/024 US4-6）
    if !p.is_dir() && (!(fileops::is_markdown(p) || fileops::is_image(p)) || !p.is_file()) {
        return Err("不是 Markdown 或图片文件".into());
    }
    app.opener().reveal_item_in_dir(p).map_err(err)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    version: String,
    tauri: &'static str,
    /// 网页内核名称与版本：Windows 为 WebView2，macOS 为 WebKit（specs/015）
    webview_name: &'static str,
    webview: Option<String>,
    os: Option<String>,
}

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        tauri: tauri::VERSION,
        webview_name: if cfg!(target_os = "macos") {
            "WebKit"
        } else {
            "WebView2"
        },
        webview: tauri::webview_version().ok(),
        os: sys::os_version(),
    }
}

/// 只能打开固定的项目地址（specs/009 FR-906）。
fn link_url(kind: &str) -> Option<String> {
    let path = match kind {
        "home" => "",
        "changelog" => "/blob/main/CHANGELOG.md",
        "issues" => "/issues/new/choose",
        "releases" => "/releases",
        _ => return None,
    };
    Some(format!("{REPO_URL}{path}"))
}

#[tauri::command]
fn open_link(app: AppHandle, kind: String) -> CmdResult<()> {
    let url = link_url(&kind).ok_or("未知链接")?;
    app.opener().open_url(url, None::<&str>).map_err(err)
}

#[tauri::command]
fn default_editor_status() -> sys::DefaultEditorResult {
    let is_default = sys::is_default_markdown_editor();
    sys::DefaultEditorResult {
        is_default,
        needs_manual: !is_default,
        platform: std::env::consts::OS,
    }
}

#[tauri::command]
fn setup_default_editor() -> CmdResult<sys::DefaultEditorResult> {
    sys::setup_default_markdown_editor()
}

#[tauri::command]
fn open_default_apps_settings() -> CmdResult<()> {
    sys::open_default_apps_settings()
}

#[tauri::command]
fn list_dir(state: State<AppState>, dir: String) -> CmdResult<Vec<fileops::Entry>> {
    let p = Path::new(&dir);
    if !state.path_scope.lock().unwrap().can_list_dir(p) {
        return Err("无权访问该目录".into());
    }
    fileops::list_dir(p).map_err(err)
}

// ---------------------------------------------------------------- 图片文件夹（specs/011）

fn default_image_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("inkmark-images")
}

/// 当前图片文件夹与是否为默认位置
fn image_dir(app: &AppHandle) -> (PathBuf, bool) {
    let custom = app.state::<AppState>().settings.lock().unwrap().image_folder();
    match custom {
        Some(p) => (PathBuf::from(p), false),
        None => (default_image_dir(app), true),
    }
}

/// 保存图片前取得可用的文件夹：默认位置自动创建，用户设置的位置必须已存在
fn usable_image_dir(app: &AppHandle) -> CmdResult<PathBuf> {
    let (dir, default) = image_dir(app);
    if default {
        std::fs::create_dir_all(&dir).map_err(err)?;
    } else if !dir.is_dir() {
        return Err(format!("图片文件夹不可用：{}", dir.display()));
    }
    Ok(dir)
}

fn store_image(app: &AppHandle, name: &str, bytes: &[u8]) -> CmdResult<String> {
    let full = fileops::save_image(&usable_image_dir(app)?, name, bytes).map_err(err)?;
    let _ = app.asset_protocol_scope().allow_file(&full);
    Ok(fileops::file_url(&full))
}

#[tauri::command]
fn save_image(app: AppHandle, name: String, bytes: Vec<u8>) -> CmdResult<String> {
    store_image(&app, &name, &bytes)
}

#[tauri::command]
fn save_image_from_path(app: AppHandle, src_path: String) -> CmdResult<String> {
    let src = Path::new(&src_path);
    if !fileops::is_image(src) {
        return Err("不是图片文件".into());
    }
    if !app.state::<AppState>().path_scope.lock().unwrap().can_read_image(src) {
        return Err("无权读取该图片".into());
    }
    let name = src
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    store_image(&app, &name, &std::fs::read(src).map_err(err)?)
}

/// 富文本粘贴中的本机图片（specs/026 FR-2603）：只接受系统临时目录下的图片，见 fileops::clip_image
#[tauri::command]
async fn save_clip_image(app: AppHandle, path: String) -> CmdResult<String> {
    let src = fileops::clip_image(Path::new(&path), &std::env::temp_dir()).map_err(err)?;
    let name = src
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    store_image(&app, &name, &std::fs::read(&src).map_err(err)?)
}

/// 文档中的本地图片：解析（含自动查找）后授权，返回实际路径。只接受已授权范围内的图片。
#[tauri::command]
fn allow_image(app: AppHandle, path: String) -> CmdResult<String> {
    let found = found_image(&app, &path)?;
    app.asset_protocol_scope().allow_file(&found).map_err(err)?;
    Ok(found.to_string_lossy().into_owned())
}

/// 只解析不授权：导出 HTML、PDF 时改写图片地址
#[tauri::command]
fn resolve_image(app: AppHandle, path: String) -> Option<String> {
    found_image(&app, &path).ok().map(|p| p.to_string_lossy().into_owned())
}

// ---------------------------------------------------------------- 图片右键菜单（specs/012）

/// 解析为实际存在且在白名单范围内的图片文件（含 011 的自动查找），否则报错（FR-1203、宪章 V）
fn found_image(app: &AppHandle, path: &str) -> CmdResult<PathBuf> {
    let found = fileops::resolve_image(Path::new(path), &image_dir(app).0).ok_or_else(|| "找不到图片".to_string())?;
    if !app
        .state::<AppState>()
        .path_scope
        .lock()
        .unwrap()
        .can_read_image(&found)
    {
        return Err("无权读取该图片".into());
    }
    Ok(found)
}

/// 读取图片原始字节，前端转为 PNG 写入剪贴板或内嵌到富文本；max 为调用方的上限（复制为富文本为单张 10MB），
/// 超过时报“图片过大”，且始终不超过 READ_IMAGE_MAX（specs/026 审查 M4）
#[tauri::command]
fn read_image(app: AppHandle, path: String, max: Option<u64>) -> CmdResult<tauri::ipc::Response> {
    let limit = max.map_or(fileops::READ_IMAGE_MAX, |m| m.min(fileops::READ_IMAGE_MAX));
    let bytes = fileops::read_limited(&found_image(&app, &path)?, limit).map_err(err)?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// 把图片文件本身放入剪贴板（复制图片文件）
#[tauri::command]
fn copy_image_file(app: AppHandle, window: tauri::WebviewWindow, path: String) -> CmdResult<()> {
    let file = found_image(&app, &path)?;
    sys::put_files(&window, &[&file])
}

/// 复制为富文本的 HTML 上限（内嵌图片合计不超过 30MB，base64 后约 40MB，specs/026）
const RICH_HTML_MAX: usize = 64 * 1024 * 1024;

/// 复制为富文本（specs/026 FR-2606）：同时写入 HTML 与 Markdown 源码。由 Rust 写入，不受网页“用户操作”时限约束
/// async：在后台线程写入，不阻塞主线程（审查 L5）
#[tauri::command]
async fn clipboard_write_rich(window: tauri::WebviewWindow, html: String, text: String) -> CmdResult<()> {
    if html.len() > RICH_HTML_MAX {
        return Err("内容过大".into());
    }
    sys::put_rich(&window, &html, &text)
}

/// 图片另存为：只写入经对话框授权的图片扩展名目标；与原图相同时不操作
#[tauri::command]
fn save_image_as(app: AppHandle, src: String, dest: String) -> CmdResult<()> {
    let from = found_image(&app, &src)?;
    let to = PathBuf::from(dest);
    if !fileops::is_image(&to) {
        return Err("目标不是图片文件".into());
    }
    if !app.state::<AppState>().path_scope.lock().unwrap().can_write_export(&to) {
        return Err("无权写入该目标路径".into());
    }
    if to.exists() && std::fs::canonicalize(&from).ok() == std::fs::canonicalize(&to).ok() {
        return Ok(());
    }
    let bytes = std::fs::read(&from).map_err(err)?;
    fileops::write_atomic(&to, &bytes).map_err(err)
}

#[tauri::command]
fn open_image(app: AppHandle, path: String) -> CmdResult<()> {
    let file = found_image(&app, &path)?;
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(err)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImageFolderInfo {
    path: String,
    is_default: bool,
    exists: bool,
    count: usize,
}

#[tauri::command]
fn image_folder(app: AppHandle) -> ImageFolderInfo {
    let (dir, is_default) = image_dir(&app);
    ImageFolderInfo {
        path: dir.to_string_lossy().into_owned(),
        is_default,
        exists: dir.is_dir(),
        count: fileops::count_images(&dir),
    }
}

/// 更改图片文件夹；path 为 None 时恢复默认。可选复制已有图片，原文件不删（FR-1105）
#[tauri::command]
fn set_image_folder(app: AppHandle, path: Option<String>, copy: bool) -> CmdResult<(usize, usize)> {
    let (old, _) = image_dir(&app);
    let target = match &path {
        Some(p) => {
            let dir = PathBuf::from(p);
            if !app
                .state::<AppState>()
                .path_scope
                .lock()
                .unwrap()
                .can_use_image_dir(&dir)
            {
                return Err("只能选择在对话框中指定的图片文件夹".into());
            }
            dir
        }
        None => default_image_dir(&app),
    };
    std::fs::create_dir_all(&target).map_err(err)?;
    let probe = target.join(format!(".inkmark-write-test-{}", std::process::id()));
    std::fs::write(&probe, b"").map_err(|e| format!("无法写入该文件夹：{e}"))?; // allow-bare-write: 可写性探针，随后立即删除
    let _ = std::fs::remove_file(&probe);
    let counts = if copy && old != target {
        fileops::copy_images(&old, &target).map_err(err)?
    } else {
        (0, 0)
    };
    let mut patch = Map::new();
    patch.insert("imageFolder".into(), json!(path));
    app.state::<AppState>()
        .settings
        .lock()
        .unwrap()
        .update(patch)
        .map_err(err)?;
    let _ = app.asset_protocol_scope().allow_directory(&target, false);
    Ok(counts)
}

#[tauri::command]
fn open_image_folder(app: AppHandle) -> CmdResult<()> {
    let dir = usable_image_dir(&app)?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(err)
}

/// 导出可分享副本：把图片复制到 <文件名>.assets，返回每项的相对地址；找不到的为 None（FR-1106）
#[tauri::command]
fn copy_share_images(app: AppHandle, target: String, paths: Vec<String>) -> CmdResult<Vec<Option<String>>> {
    let target = Path::new(&target);
    if !app.state::<AppState>().path_scope.lock().unwrap().can_write_doc(target) {
        return Err("无权写入该导出路径".into());
    }
    let stem = target
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let folder = format!("{stem}.assets");
    let dir = target.parent().ok_or("无效的路径")?.join(&folder);
    let mut used = std::collections::HashMap::new();
    let mut created = false;
    let mut out = Vec::with_capacity(paths.len());
    for p in paths {
        let Ok(src) = found_image(&app, &p) else {
            out.push(None);
            continue;
        };
        if !created {
            std::fs::create_dir_all(&dir).map_err(err)?;
            created = true;
        }
        let name = fileops::copy_into(&src, &dir, &mut used).map_err(err)?;
        out.push(Some(format!(
            "{}/{}",
            fileops::encode_segment(&folder),
            fileops::encode_segment(&name)
        )));
    }
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportResult {
    /// same：已在图片文件夹；imported：已收入；exists：同内容已存在；missing：找不到
    status: &'static str,
    url: Option<String>,
}

/// 收入图片文件夹：按内容哈希复制，返回新地址（FR-1110）
#[tauri::command]
fn import_images(app: AppHandle, paths: Vec<String>) -> CmdResult<Vec<ImportResult>> {
    let lib = usable_image_dir(&app)?;
    let mut out = Vec::with_capacity(paths.len());
    for p in paths {
        let Ok(src) = found_image(&app, &p) else {
            out.push(ImportResult {
                status: "missing",
                url: None,
            });
            continue;
        };
        if src.parent() == Some(lib.as_path()) {
            out.push(ImportResult {
                status: "same",
                url: None,
            });
            continue;
        }
        let bytes = std::fs::read(&src).map_err(err)?;
        let name = fileops::hash_name(
            &bytes,
            &src.extension().map(|e| e.to_string_lossy()).unwrap_or_default(),
        )
        .map_err(err)?;
        let existed = lib.join(&name).exists();
        let full = fileops::save_image(&lib, &src.to_string_lossy(), &bytes).map_err(err)?;
        let _ = app.asset_protocol_scope().allow_file(&full);
        out.push(ImportResult {
            status: if existed { "exists" } else { "imported" },
            url: Some(fileops::file_url(&full)),
        });
    }
    Ok(out)
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Value {
    state.settings.lock().unwrap().value().clone()
}

#[tauri::command]
fn set_settings(app: AppHandle, state: State<AppState>, patch: Map<String, Value>) -> CmdResult<Value> {
    let theme_changed = patch.contains_key("theme");
    let refresh = ["theme", "recent", "restoreTabs"]
        .iter()
        .any(|k| patch.contains_key(*k));
    let (value, theme_name) = {
        let mut s = state.settings.lock().unwrap();
        s.update(patch).map_err(err)?;
        (s.value().clone(), s.theme().to_string())
    };
    if theme_changed && let Some(win) = app.get_webview_window("main") {
        let _ = win.set_theme(theme_of(&theme_name));
        sys::apply_menu_theme(&win, &theme_name);
    }
    if refresh {
        refresh_menu(&app);
    }
    Ok(value)
}

#[tauri::command]
fn export_html(app: AppHandle, path: String, html: String) -> CmdResult<()> {
    let p = Path::new(&path);
    if !app.state::<AppState>().path_scope.lock().unwrap().can_write_export(p) {
        return Err("无权写入该导出路径".into());
    }
    fileops::write_atomic(p, html.as_bytes()).map_err(err)
}

#[tauri::command]
async fn export_pdf(app: AppHandle, html: String, out: String) -> CmdResult<()> {
    let out_path = Path::new(&out);
    if !app
        .state::<AppState>()
        .path_scope
        .lock()
        .unwrap()
        .can_write_export(out_path)
    {
        return Err("无权写入该导出路径".into());
    }
    static PDF_TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = PDF_TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = std::env::temp_dir().join(format!("inkmark-export-{}-{seq}.html", std::process::id()));
    fileops::write_atomic(&tmp, html.as_bytes()).map_err(err)?;
    let theme = theme_of(app.state::<AppState>().settings.lock().unwrap().theme());
    let result = pdf::print_to_pdf(&app, &tmp, out_path, theme).await;
    let _ = std::fs::remove_file(&tmp);
    result
}

// ---------------------------------------------------------------- 启动

fn on_menu(app: &AppHandle, id: &str) {
    if let Some(kind) = id.strip_prefix("link:") {
        if let Some(url) = link_url(kind) {
            let _ = app.opener().open_url(url, None::<&str>);
        }
        return;
    }
    let (cmd, arg) = id.split_once(':').map_or((id, None), |(c, a)| (c, Some(a)));
    let _ = app.emit_to("main", "command", json!({ "cmd": cmd, "arg": arg }));
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            // FR-002：第二次启动时把文件交给已运行实例
            show_main_window(app);
            open_files(app, files_from_args(&argv, Path::new(&cwd)));
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            app_ready,
            read_file,
            save_file,
            watch_files,
            pick_folder,
            pick_open_file,
            pick_save_file,
            pick_export_file,
            pick_save_image,
            pick_image_folder,
            workspace_open,
            workspace_files,
            workspace_search,
            workspace_search_cancel,
            watch_dirs,
            fs_create,
            fs_rename,
            fs_move,
            fs_trash,
            recovery_write,
            recovery_remove,
            recovery_clear,
            recovery_list,
            history_add,
            history_list,
            history_read,
            history_clear,
            list_dir,
            path_info,
            set_favorite_menu,
            set_tab_menu,
            open_bundled,
            reveal_path,
            app_info,
            open_link,
            default_editor_status,
            setup_default_editor,
            open_default_apps_settings,
            save_image,
            save_image_from_path,
            save_clip_image,
            allow_image,
            resolve_image,
            image_folder,
            set_image_folder,
            open_image_folder,
            copy_share_images,
            import_images,
            read_image,
            copy_image_file,
            clipboard_write_rich,
            save_image_as,
            open_image,
            get_settings,
            set_settings,
            export_html,
            export_pdf,
            hide_main_window,
            quit_app,
            paste_native,
        ])
        .on_menu_event(|app, e| on_menu(app, e.id().as_ref()))
        .setup(|app| {
            let config_dir = app.path().config_dir()?;
            let settings = settings::Settings::load(config_dir.join("Inkmark").join("settings.json"));
            let theme_name = settings.theme().to_string();
            let theme = theme_of(&theme_name);
            let allowed_roots = workspace::startup_roots(settings.value());
            let args: Vec<String> = std::env::args().collect();
            let cwd = std::env::current_dir().unwrap_or_default();
            let watcher = watcher::Watcher::new();
            let watch_handle = app.handle().clone();
            watcher.spawn(move |change| {
                let _ = watch_handle.emit_to("main", "file-changed", change);
            });
            let saved_win = settings.window_state();
            let window_save = std::sync::Arc::new((Mutex::new(None), std::sync::Condvar::new()));
            let saver_shared = window_save.clone();
            let saver_app = app.handle().clone();
            let _ = std::thread::Builder::new()
                .name("inkmark-win-save".into())
                .spawn(move || window_save_loop(saver_app, saver_shared));

            let initial: Vec<String> = files_from_args(&args, &cwd)
                .into_iter()
                .chain(std::mem::take(&mut *EARLY_FILES.lock().unwrap()))
                .collect();
            let mut scope = path_scope::PathScope::new();
            scope.set_help_dir(&help_dir(app.handle()));
            scope.seed_from_settings(settings.value(), &allowed_roots);
            scope.allow_image_dir(&default_image_dir(app.handle()));
            if let Some(custom_img) = settings.image_folder() {
                scope.allow_image_dir(Path::new(&custom_img));
            }
            for f in &initial {
                scope.allow_file(Path::new(f));
            }
            for rec in recovery::list(&recovery_dir(app.handle()), |_| None) {
                if let Some(p) = rec.snap.path {
                    scope.allow_file(Path::new(&p));
                }
            }

            app.manage(AppState {
                settings: Mutex::new(settings),
                initial_files: Mutex::new(Some(initial)),
                favorite_menu: Mutex::new((false, false)),
                tab_menu: Mutex::new(menu::TabMenu::default()),
                watcher,
                workspace: Mutex::new(None),
                allowed_roots: Mutex::new(allowed_roots),
                path_scope: Mutex::new(scope),
                searches: Mutex::new(std::collections::HashMap::new()),
                window_state: Mutex::new(saved_win.clone().unwrap_or_default()),
                window_save,
            });

            let handle = app.handle().clone();
            let init_w = saved_win.as_ref().map_or(settings::DEFAULT_WIN_W, |w| w.width);
            let init_h = saved_win.as_ref().map_or(settings::DEFAULT_WIN_H, |w| w.height);
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("Inkmark")
                .inner_size(init_w, init_h)
                .min_inner_size(settings::MIN_WIN_W, settings::MIN_WIN_H)
                .visible(false)
                .theme(theme)
                // 宪章 V：窗口不可被导航离开应用页面；http(s) 链接交给系统浏览器
                .on_navigation(move |url| {
                    // macOS 上 `tauri dev` 由内置开发服务器提供页面（127.0.0.1:1430），只在调试构建中放行
                    let dev_server = cfg!(debug_assertions)
                        && url.scheme() == "http"
                        && url.host_str() == Some("127.0.0.1")
                        && url.port() == Some(1430);
                    let internal = url.scheme() == "tauri"
                        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost"))
                        || dev_server;
                    if !internal && matches!(url.scheme(), "http" | "https") {
                        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                    }
                    internal
                })
                .build()?;
            #[cfg(windows)]
            webview::configure(&win);
            // 先挂菜单再同步菜单栏下拉菜单主题并就位显示窗口：
            // muda 挂载菜单后会把进程菜单主题重置为 AllowDark，须在其后立即应用 Inkmark 自身主题（浅色/深色/跟随系统）
            app.set_menu(menu::build(app.handle())?)?;
            sys::apply_menu_theme(&win, &theme_name);
            if let Some(ws) = &saved_win {
                let _ = win.set_size(tauri::Size::Logical(tauri::LogicalSize::new(ws.width, ws.height)));
                let scale = win.scale_factor().unwrap_or(1.0);
                let monitors: Vec<(i32, i32, u32, u32)> = win
                    .available_monitors()
                    .unwrap_or_default()
                    .into_iter()
                    .map(|m| (m.position().x, m.position().y, m.size().width, m.size().height))
                    .collect();
                let placed = ws.x.zip(ws.y).is_some_and(|(x, y)| {
                    if settings::is_rect_visible(x, y, (ws.width * scale) as i32, (ws.height * scale) as i32, &monitors)
                    {
                        let _ = win.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(x, y)));
                        true
                    } else {
                        false
                    }
                });
                if !placed {
                    let _ = win.center();
                }
                sys::show_window_with_placement(&win, ws.maximized);
            } else {
                let _ = win.center();
                sys::show_window_with_placement(&win, false);
            }
            // 监听窗口移动与缩放（400ms 防抖保存）以及关闭时立即落盘（specs/030 FR-3002、FR-3004）
            let win_ev = win.clone();
            let app_ev = app.handle().clone();
            win.on_window_event(move |event| match event {
                tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_) => {
                    capture_window_state(&app_ev, &win_ev, false);
                }
                tauri::WindowEvent::CloseRequested { .. } => {
                    capture_window_state(&app_ev, &win_ev, true);
                }
                tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
                    app_ev
                        .state::<AppState>()
                        .path_scope
                        .lock()
                        .unwrap()
                        .allow_dropped(paths);
                    let list: Vec<String> = paths.iter().map(|p| p.to_string_lossy().into_owned()).collect();
                    let _ = app_ev.emit_to("main", "file-drop", list);
                }
                _ => {}
            });
            let (images, _) = image_dir(app.handle());
            if images.is_dir() {
                let _ = app.asset_protocol_scope().allow_directory(&images, false);
            }
            refresh_menu(app.handle());
            // 版本历史后台清扫：删除过期版本与孤立文件（specs/022 FR-2207）
            let history_root = history_dir(app.handle());
            let _ = std::thread::Builder::new()
                .name("inkmark-history-sweep".into())
                .spawn(move || history::sweep(&history_root, now_ms()));
            #[cfg(target_os = "macos")]
            sys::install_terminate_hook(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while running Inkmark")
        .run(on_run_event);
}

/// 采集并持久化主窗口状态（specs/030 FR-3002、FR-3004、US2-2）：
/// 忽略最小化与全屏；最大化时保留先前的非最大化尺寸与位置
fn capture_window_state(app: &AppHandle, win: &tauri::WebviewWindow, immediate: bool) {
    let (wp_max, wp_min) = sys::window_placement_flags(win).unwrap_or((false, false));
    if wp_min || win.is_minimized().unwrap_or(false) || win.is_fullscreen().unwrap_or(false) {
        return;
    }
    let maximized = wp_max || win.is_maximized().unwrap_or(false);
    let state = app.state::<AppState>();
    let snapshot = {
        let mut ws = state.window_state.lock().unwrap();
        ws.maximized = maximized;
        if !maximized {
            let scale = win.scale_factor().unwrap_or(1.0);
            if let Ok(size) = win.inner_size() {
                let logical = size.to_logical::<f64>(scale);
                if logical.width >= settings::MIN_WIN_W && logical.height >= settings::MIN_WIN_H {
                    ws.width = logical.width.round();
                    ws.height = logical.height.round();
                    if let Ok(pos) = win.outer_position() {
                        ws.x = Some(pos.x);
                        ws.y = Some(pos.y);
                    }
                }
            }
        }
        ws.clone()
    };
    let (lock, cvar) = &*state.window_save;
    if immediate {
        *lock.lock().unwrap_or_else(|e| e.into_inner()) = None;
        let _ = state.settings.lock().unwrap().set_window_state(&snapshot);
        return;
    }
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(400);
    *lock.lock().unwrap_or_else(|e| e.into_inner()) = Some((deadline, snapshot));
    cvar.notify_one();
}

/// 单常驻防抖线程：避免窗口连续拖拽缩放时反复 spawn OS 线程
fn window_save_loop(app: AppHandle, shared: WindowSaveQueue) {
    let (lock, cvar) = &*shared;
    let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        let Some((deadline, _)) = *guard else {
            guard = cvar.wait(guard).unwrap_or_else(|e| e.into_inner());
            continue;
        };
        let now = std::time::Instant::now();
        if now < deadline {
            let (next, _) = cvar
                .wait_timeout(guard, deadline - now)
                .unwrap_or_else(|e| e.into_inner());
            guard = next;
            continue;
        }
        let snapshot = guard.take().map(|(_, s)| s);
        drop(guard);
        if let Some(ws) = snapshot {
            let st = app.state::<AppState>();
            let _ = st.settings.lock().unwrap().set_window_state(&ws);
        }
        guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    }
}

/// macOS：访达 / 程序坞打开文件、点击程序坞图标（FR-1503、FR-1508）
#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
fn on_run_event(app: &AppHandle, event: RunEvent) {
    match event {
        #[cfg(target_os = "macos")]
        RunEvent::Opened { urls } => {
            let files = urls
                .iter()
                .filter_map(|u| u.to_file_path().ok())
                .filter(|p| fileops::is_markdown(p) && p.is_file())
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            open_files(app, files);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_main_window(app),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_url_only_accepts_known_kinds() {
        assert_eq!(link_url("releases"), Some(format!("{REPO_URL}/releases")));
        assert_eq!(link_url("https://example.com"), None);
    }

    #[test]
    fn save_records_history_before_returning_in_save_order() {
        let dir = std::env::temp_dir().join(format!("inkmark-save-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let root = dir.join("history");
        let doc = dir.join("a.md");
        let path = doc.to_string_lossy().into_owned();
        write_and_record(&doc, b"first", Some(&root)).unwrap();
        assert_eq!(history::list(&root, &path).unwrap().len(), 1, "返回时已记入");

        let handles: Vec<_> = (0..8)
            .map(|i| {
                let (doc, root) = (doc.clone(), root.clone());
                std::thread::spawn(move || write_and_record(&doc, format!("v{i}").as_bytes(), Some(&root)).unwrap())
            })
            .collect();
        handles.into_iter().for_each(|h| h.join().unwrap());
        let newest = &history::list(&root, &path).unwrap()[0];
        assert_eq!(
            history::read(&root, &path, &newest.id).unwrap(),
            std::fs::read_to_string(&doc).unwrap(),
            "最新版本即磁盘上的内容"
        );
        write_and_record(&doc, b"no history", None).unwrap();
        assert_eq!(std::fs::read_to_string(&doc).unwrap(), "no history");
    }

    #[test]
    fn files_from_args_keeps_existing_markdown() {
        let dir = std::env::temp_dir().join(format!("inkmark-args-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.md"), "").unwrap();
        std::fs::write(dir.join("b.md"), "").unwrap();
        let args: Vec<String> = ["inkmark.exe", "--flag", "missing.md", "a.md", "b.md"]
            .map(String::from)
            .into();
        let expected = ["a.md", "b.md"].map(|f| dir.join(f).to_string_lossy().into_owned());
        assert_eq!(files_from_args(&args, &dir), expected);
        assert!(files_from_args(&args[..3], &dir).is_empty());
    }

    /// 架构守卫（宪章 IV）：生产代码禁止裸调 fs::write，写盘统一走 fileops::write_atomic
    #[test]
    fn no_bare_fs_write_in_production_code() {
        fn scan(dir: &Path, hits: &mut Vec<String>) {
            for entry in std::fs::read_dir(dir).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    scan(&path, hits);
                } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
                    let src = std::fs::read_to_string(&path).unwrap();
                    let prod = src.split("#[cfg(test)]").next().unwrap_or(&src);
                    for (idx, line) in prod.lines().enumerate() {
                        let trimmed = line.trim();
                        if trimmed.starts_with("//") || line.contains("allow-bare-write") {
                            continue;
                        }
                        if line.contains("fs::write(") {
                            hits.push(format!("{}:{}: {}", path.display(), idx + 1, trimmed));
                        }
                    }
                }
            }
        }
        let mut hits = Vec::new();
        scan(Path::new(env!("CARGO_MANIFEST_DIR")).join("src").as_path(), &mut hits);
        assert!(
            hits.is_empty(),
            "生产代码禁止裸调 fs::write（请改用 fileops::write_atomic）：\n{}",
            hits.join("\n")
        );
    }
}
