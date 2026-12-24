//! 应用生命周期、设置、菜单状态、默认编辑器与信息类命令。

use crate::state::{AppState, CmdResult, REPO_URL, err, refresh_menu, theme_of};
use crate::{menu, sys};
use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
pub struct Ready {
    files: Vec<String>,
    /// "windows" | "macos"：前端据此决定快捷键与路径写法（specs/015）
    os: &'static str,
}

#[tauri::command]
pub fn app_ready(state: State<AppState>) -> Ready {
    Ready {
        files: state.initial_files.lock().unwrap().take().unwrap_or_default(),
        os: std::env::consts::OS,
    }
}

/// macOS 关闭窗口只隐藏，程序留在程序坞（FR-1508）；前端已完成未保存确认
#[tauri::command]
pub fn hide_main_window(window: tauri::WebviewWindow) -> CmdResult<()> {
    #[cfg(target_os = "macos")]
    sys::set_main_closed(true);
    window.hide().map_err(err)
}

/// macOS：右键菜单“粘贴”交给系统（specs/015），与 ⌘V 相同，图片、富文本、纯文本都有效
#[tauri::command]
pub fn paste_native() -> CmdResult<()> {
    #[cfg(target_os = "macos")]
    return sys::paste();
    #[cfg(not(target_os = "macos"))]
    Ok(())
}

/// 前端完成未保存确认后退出程序（FR-1508，宪章 IV）
#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub fn set_favorite_menu(app: AppHandle, state: State<AppState>, favorited: bool, enabled: bool) {
    let changed = {
        let mut current = state.favorite_menu.lock().unwrap();
        std::mem::replace(&mut *current, (favorited, enabled)) != (favorited, enabled)
    };
    if changed {
        refresh_menu(&app);
    }
}

#[tauri::command]
pub fn set_tab_menu(app: AppHandle, state: State<AppState>, tab_menu: menu::TabMenu) {
    let changed = std::mem::replace(&mut *state.tab_menu.lock().unwrap(), tab_menu) != tab_menu;
    if changed {
        refresh_menu(&app);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    tauri: &'static str,
    /// 网页内核名称与版本：Windows 为 WebView2，macOS 为 WebKit（specs/015）
    webview_name: &'static str,
    webview: Option<String>,
    os: Option<String>,
}

#[tauri::command]
pub fn app_info(app: AppHandle) -> AppInfo {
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
pub fn link_url(kind: &str) -> Option<String> {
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
pub fn open_link(app: AppHandle, kind: String) -> CmdResult<()> {
    let url = link_url(&kind).ok_or("未知链接")?;
    app.opener().open_url(url, None::<&str>).map_err(err)
}

#[tauri::command]
pub fn default_editor_status() -> sys::DefaultEditorResult {
    let is_default = sys::is_default_markdown_editor();
    sys::DefaultEditorResult {
        is_default,
        needs_manual: !is_default,
        platform: std::env::consts::OS,
    }
}

#[tauri::command]
pub fn setup_default_editor() -> CmdResult<sys::DefaultEditorResult> {
    sys::setup_default_markdown_editor()
}

#[tauri::command]
pub fn open_default_apps_settings() -> CmdResult<()> {
    sys::open_default_apps_settings()
}

#[tauri::command]
pub fn get_settings(state: State<AppState>) -> Value {
    state.settings.lock().unwrap().value().clone()
}

#[tauri::command]
pub fn set_settings(app: AppHandle, state: State<AppState>, patch: Map<String, Value>) -> CmdResult<Value> {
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
