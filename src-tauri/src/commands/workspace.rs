//! 工作区、文件系统操作与原生文件/文件夹选择对话框命令。

use crate::state::{AppState, CmdResult, err, history_allowed, history_dir, now_ms};
use crate::{fileops, history, workspace};
use serde::Serialize;
use serde_json::{Map, json};
use std::path::Path;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

fn workspace_root(state: &State<AppState>) -> CmdResult<workspace::Root> {
    state
        .workspace
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| "没有打开文件夹".into())
}

#[tauri::command]
pub fn workspace_open(state: State<AppState>, root: String) -> CmdResult<String> {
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
pub async fn pick_folder(app: AppHandle) -> CmdResult<Option<String>> {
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
pub async fn pick_open_file(app: AppHandle) -> CmdResult<Option<String>> {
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
pub async fn pick_save_file(app: AppHandle, default_path: Option<String>) -> CmdResult<Option<String>> {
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
pub async fn pick_export_file(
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
pub async fn pick_save_image(app: AppHandle, default_path: Option<String>, ext: String) -> CmdResult<Option<String>> {
    pick_export_file(app, default_path, ext, "图片".into()).await
}

#[tauri::command]
pub async fn pick_image_folder(app: AppHandle) -> CmdResult<Option<String>> {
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
pub struct WorkspaceFiles {
    files: Vec<workspace::FileItem>,
    truncated: bool,
}

#[tauri::command]
pub async fn workspace_files(app: AppHandle) -> CmdResult<WorkspaceFiles> {
    let root = workspace_root(&app.state::<AppState>())?;
    let (files, truncated) = workspace::files(&root.path);
    Ok(WorkspaceFiles { files, truncated })
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    text: String,
    #[serde(default)]
    case_sensitive: bool,
    #[serde(default)]
    regex: bool,
}

static SEARCH_ID: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);

/// 全文搜索（FR-2402）：后台线程遍历并推送候选文件，立即返回搜索 id；匹配在前端完成
#[tauri::command]
pub fn workspace_search(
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
pub fn workspace_search_cancel(state: State<AppState>, id: u32) {
    if let Some(flag) = state.searches.lock().unwrap().remove(&id) {
        flag.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

#[tauri::command]
pub fn watch_dirs(state: State<AppState>, dirs: Vec<String>) {
    let root = state.workspace.lock().unwrap().clone();
    let dirs = match root {
        Some(root) => dirs.into_iter().filter(|d| root.covers(d)).collect(),
        None => Vec::new(),
    };
    state.watcher.set_dirs(dirs);
}

#[tauri::command]
pub fn fs_create(state: State<AppState>, dir: String, name: String, kind: String) -> CmdResult<String> {
    let kind = match kind.as_str() {
        "file" => workspace::Kind::File,
        "dir" => workspace::Kind::Dir,
        _ => return Err("未知的类型".into()),
    };
    let p = workspace::create(&workspace_root(&state)?, &dir, &name, kind)?;
    Ok(p.to_string_lossy().into_owned())
}

#[derive(Serialize)]
pub struct Moves {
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
pub fn fs_rename(app: AppHandle, state: State<AppState>, path: String, name: String) -> CmdResult<Moves> {
    let m = workspace::rename(&workspace_root(&state)?, &path, &name)?;
    Ok(after_move(&app, m))
}

#[tauri::command]
pub fn fs_move(app: AppHandle, state: State<AppState>, path: String, target_dir: String) -> CmdResult<Moves> {
    let m = workspace::move_to(&workspace_root(&state)?, &path, &target_dir)?;
    Ok(after_move(&app, m))
}

#[derive(Serialize)]
pub struct Removed {
    removed: Vec<String>,
}

/// 删除到回收站 / 废纸篓（FR-2404）：在主线程执行，Windows 上系统的“将永久删除”提示才能显示
#[tauri::command]
pub fn fs_trash(state: State<AppState>, path: String) -> CmdResult<Removed> {
    let p = workspace::trash(&workspace_root(&state)?, &path)?;
    let p = p.to_string_lossy().into_owned();
    state.watcher.forget_under(&p);
    Ok(Removed { removed: vec![p] })
}

#[tauri::command]
pub fn path_info(paths: Vec<String>) -> Vec<fileops::PathInfo> {
    fileops::path_info(&paths)
}

#[tauri::command]
pub fn list_dir(state: State<AppState>, dir: String) -> CmdResult<Vec<fileops::Entry>> {
    let p = Path::new(&dir);
    if !state.path_scope.lock().unwrap().can_list_dir(p) {
        return Err("无权访问该目录".into());
    }
    fileops::list_dir(p).map_err(err)
}

/// 只允许已授权的 Markdown、图片文件或工作区文件夹，不能借此打开任意路径（宪章 V）。
#[tauri::command]
pub fn reveal_path(app: AppHandle, state: State<AppState>, path: String) -> CmdResult<()> {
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
