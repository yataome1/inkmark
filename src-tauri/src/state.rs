//! 后端共享状态、目录路径与通用辅助函数。

use crate::{bundled, fileops, menu, path_scope, settings, watcher, workspace};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, Theme};

pub const REPO_URL: &str = "https://github.com/yataome1/inkmark";

pub type WindowSaveQueue = std::sync::Arc<(
    Mutex<Option<(std::time::Instant, settings::WindowState)>>,
    std::sync::Condvar,
)>;

pub struct AppState {
    pub settings: Mutex<settings::Settings>,
    /// 前端就绪前收到的待打开文件；`app_ready` 取走后为 None，之后的文件直接发给前端
    pub initial_files: Mutex<Option<Vec<String>>>,
    /// 当前文件是否已收藏、当前文件能否收藏（已保存），决定“文件”菜单的文字与可用状态
    pub favorite_menu: Mutex<(bool, bool)>,
    pub tab_menu: Mutex<menu::TabMenu>,
    pub watcher: watcher::Watcher,
    /// 当前工作区根目录（specs/024 NFR-2402）：文件操作只在其中执行
    pub workspace: Mutex<Option<workspace::Root>>,
    /// 可以作为工作区根目录的文件夹（规范化后）：启动时设置中的工作区与收藏的文件夹，加上本次在对话框中选择的
    pub allowed_roots: Mutex<Vec<PathBuf>>,
    /// 统一 IPC 路径白名单授权注册表（宪章 V）
    pub path_scope: Mutex<path_scope::PathScope>,
    /// 进行中的全文搜索：id → 取消标志
    pub searches: Mutex<std::collections::HashMap<u32, std::sync::Arc<std::sync::atomic::AtomicBool>>>,
    /// 最近一次非最小化/非全屏的主窗口状态与常驻防抖落盘队列（specs/030）
    pub window_state: Mutex<settings::WindowState>,
    pub window_save: WindowSaveQueue,
}

#[derive(Serialize)]
pub struct Doc {
    pub path: String,
    pub content: String,
    #[serde(rename = "readOnly")]
    pub read_only: bool,
}

pub type CmdResult<T> = Result<T, String>;

pub fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// 命令行参数中所有存在的 Markdown 文件（FR-001、FR-812）。
pub fn files_from_args(args: &[String], cwd: &Path) -> Vec<String> {
    args.iter()
        .skip(1)
        .filter(|a| !a.starts_with('-'))
        .map(|a| cwd.join(a))
        .filter(|p| fileops::is_markdown(p) && p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// 程序数据目录：内置文档、恢复快照与版本历史都在这里，随卸载时“删除应用程序数据”一并清除
pub fn data_dir(app: &AppHandle) -> PathBuf {
    app.path().app_local_data_dir().unwrap_or_else(|_| std::env::temp_dir())
}

/// 内置文档的释放位置（specs/013 FR-1302）
pub fn help_dir(app: &AppHandle) -> PathBuf {
    data_dir(app).join("help")
}

pub fn recovery_dir(app: &AppHandle) -> PathBuf {
    data_dir(app).join("recovery")
}

pub fn history_dir(app: &AppHandle) -> PathBuf {
    data_dir(app).join("history")
}

/// 只记 Markdown 文件，内置文档没有版本历史（边界情况）
pub fn history_allowed(app: &AppHandle, p: &Path) -> bool {
    fileops::is_markdown(p) && !bundled::contains(&help_dir(app), p)
}

pub fn default_image_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .local_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("inkmark-images")
}

/// 当前图片文件夹与是否为默认位置
pub fn image_dir(app: &AppHandle) -> (PathBuf, bool) {
    let custom = app.state::<AppState>().settings.lock().unwrap().image_folder();
    match custom {
        Some(p) => (PathBuf::from(p), false),
        None => (default_image_dir(app), true),
    }
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

pub fn sha_hex(bytes: &[u8]) -> Option<String> {
    fileops::sha256_hex(bytes).ok()
}

pub fn refresh_menu(app: &AppHandle) {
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
pub fn allow_doc_dir(app: &AppHandle, doc: &Path) {
    if let Some(dir) = doc.parent() {
        let _ = app.asset_protocol_scope().allow_directory(dir, true);
    }
}

/// 内置文档不进入“最近打开”（FR-1305）
pub fn remember(app: &AppHandle, state: &State<AppState>, p: &Path) {
    if !bundled::contains(&help_dir(app), p) {
        let _ = state.settings.lock().unwrap().add_recent(&p.to_string_lossy());
    }
    allow_doc_dir(app, p);
    refresh_menu(app);
}

pub fn theme_of(name: &str) -> Option<Theme> {
    match name {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    }
}

/// 冷启动时 macOS 在 setup 之前就送来要打开的文件（访达双击、“打开方式”），此时还没有 AppState；
/// 先放这里，setup 时并入 `initial_files`
pub static EARLY_FILES: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// 打开文件：前端未就绪时暂存，由 `app_ready` 返回；已就绪时显示窗口并发给前端（FR-002、FR-1503）
pub fn open_files(app: &AppHandle, files: Vec<String>) {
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

pub fn show_main_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    crate::sys::set_main_closed(false);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}
