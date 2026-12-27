//! Inkmark 后端入口：应用启动装配、菜单与系统事件分发（specs/002-tauri-migration/plan.md）。

mod bundled;
mod commands;
#[cfg(all(feature = "e2e", target_os = "macos"))]
mod e2e;
mod fileops;
mod history;
mod menu;
mod path_scope;
mod pdf;
mod recovery;
mod registry;
mod settings;
mod state;
mod sys;
mod watcher;
#[cfg(windows)]
mod webview;
mod workspace;

use serde_json::json;
use state::{
    AppState, EARLY_FILES, WindowSaveQueue, default_image_dir, files_from_args, help_dir, history_dir, image_dir,
    now_ms, open_files, recovery_dir, refresh_menu, show_main_window, theme_of,
};
use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_opener::OpenerExt;

fn on_menu(app: &AppHandle, id: &str) {
    if let Some(kind) = id.strip_prefix("link:") {
        if let Some(url) = commands::app::link_url(kind) {
            let _ = app.opener().open_url(url, None::<&str>);
        }
        return;
    }
    let (cmd, arg) = id.split_once(':').map_or((id, None), |(c, a)| (c, Some(a)));
    // 窗口已关闭、程序留在程序坞时（FR-1508）：先显示窗口再执行；没有窗口可关，关闭类命令不处理
    #[cfg(target_os = "macos")]
    if sys::main_closed() && cmd != "quit" {
        if cmd.starts_with("close-") {
            return;
        }
        show_main_window(app);
    }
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
            commands::app::app_ready,
            commands::doc::read_file,
            commands::doc::save_file,
            commands::doc::watch_files,
            commands::workspace::pick_folder,
            commands::workspace::pick_open_file,
            commands::workspace::pick_save_file,
            commands::workspace::pick_export_file,
            commands::workspace::pick_save_image,
            commands::workspace::pick_image_folder,
            commands::workspace::workspace_open,
            commands::workspace::workspace_files,
            commands::workspace::workspace_search,
            commands::workspace::workspace_search_cancel,
            commands::workspace::watch_dirs,
            commands::workspace::fs_create,
            commands::workspace::fs_rename,
            commands::workspace::fs_move,
            commands::workspace::fs_trash,
            commands::doc::recovery_write,
            commands::doc::recovery_remove,
            commands::doc::recovery_clear,
            commands::doc::recovery_list,
            commands::doc::history_add,
            commands::doc::history_list,
            commands::doc::history_read,
            commands::doc::history_clear,
            commands::workspace::path_info,
            commands::app::set_favorite_menu,
            commands::app::set_tab_menu,
            commands::doc::open_bundled,
            commands::workspace::reveal_path,
            commands::app::app_info,
            commands::app::open_link,
            commands::app::default_editor_status,
            commands::app::setup_default_editor,
            commands::app::open_default_apps_settings,
            commands::workspace::list_dir,
            commands::image::save_image,
            commands::image::save_image_from_path,
            commands::image::save_clip_image,
            commands::image::allow_image,
            commands::image::resolve_image,
            commands::image::image_folder,
            commands::image::set_image_folder,
            commands::image::open_image_folder,
            commands::image::copy_share_images,
            commands::image::import_images,
            commands::image::read_image,
            commands::image::copy_image_file,
            commands::image::clipboard_write_rich,
            commands::image::save_image_as,
            commands::image::open_image,
            commands::app::get_settings,
            commands::app::set_settings,
            commands::doc::export_html,
            commands::doc::export_pdf,
            commands::app::hide_main_window,
            commands::app::quit_app,
            commands::app::paste_native,
        ])
        .on_menu_event(|app, e| on_menu(app, e.id().as_ref()))
        .setup(|app| {
            // 测试构建的设置随应用标识独立，不读写本人的设置（specs/033 FR-3303）
            let settings_dir = if cfg!(feature = "e2e") {
                app.path().app_config_dir()?
            } else {
                app.path().config_dir()?.join("Inkmark")
            };
            let settings = settings::Settings::load(settings_dir.join("settings.json"));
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
            #[cfg(all(feature = "e2e", target_os = "macos"))]
            e2e::start(app.handle());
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
        assert_eq!(
            commands::app::link_url("releases"),
            Some(format!("{}/releases", state::REPO_URL))
        );
        assert_eq!(commands::app::link_url("https://example.com"), None);
    }

    #[test]
    fn save_records_history_before_returning_in_save_order() {
        let dir = std::env::temp_dir().join(format!("inkmark-save-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let root = dir.join("history");
        let doc = dir.join("a.md");
        let path = doc.to_string_lossy().into_owned();
        commands::doc::write_and_record(&doc, b"first", Some(&root)).unwrap();
        assert_eq!(history::list(&root, &path).unwrap().len(), 1, "返回时已记入");

        let handles: Vec<_> = (0..8)
            .map(|i| {
                let (doc, root) = (doc.clone(), root.clone());
                std::thread::spawn(move || {
                    commands::doc::write_and_record(&doc, format!("v{i}").as_bytes(), Some(&root)).unwrap()
                })
            })
            .collect();
        handles.into_iter().for_each(|h| h.join().unwrap());
        let newest = &history::list(&root, &path).unwrap()[0];
        assert_eq!(
            history::read(&root, &path, &newest.id).unwrap(),
            std::fs::read_to_string(&doc).unwrap(),
            "最新版本即磁盘上的内容"
        );
        commands::doc::write_and_record(&doc, b"no history", None).unwrap();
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
