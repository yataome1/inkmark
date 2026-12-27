//! 文档读写、恢复快照、版本历史、内置文档与导出命令。

use crate::state::{
    AppState, CmdResult, Doc, err, help_dir, history_allowed, history_dir, now_ms, recovery_dir, remember, sha_hex,
    theme_of,
};
use crate::{bundled, fileops, history, pdf, recovery};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

#[tauri::command]
pub fn read_file(app: AppHandle, state: State<AppState>, path: String) -> CmdResult<Doc> {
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
pub fn write_and_record(p: &Path, bytes: &[u8], history: Option<&Path>) -> std::io::Result<()> {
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
pub async fn save_file(app: AppHandle, path: String, content: String) -> CmdResult<String> {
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
pub fn watch_files(state: State<AppState>, paths: Vec<String>) {
    state.watcher.set_paths(paths);
}

// ---------------------------------------------------------------- 恢复快照（specs/022）

#[tauri::command]
pub async fn recovery_write(app: AppHandle, id: String, snap: recovery::SnapIn) -> CmdResult<()> {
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
pub async fn recovery_remove(app: AppHandle, id: String) -> CmdResult<()> {
    recovery::remove(&recovery_dir(&app), &id).map_err(err)
}

#[tauri::command]
pub async fn recovery_clear(app: AppHandle) -> CmdResult<()> {
    recovery::clear(&recovery_dir(&app)).map_err(err)
}

#[tauri::command]
pub async fn recovery_list(app: AppHandle) -> Vec<recovery::Recovered> {
    // 只在首次调用时处理：此时还没有标签，不会碰到本次运行正在写入的临时文件
    static SETTLE: std::sync::Once = std::sync::Once::new();
    let dir = recovery_dir(&app);
    SETTLE.call_once(|| recovery::settle_temps(&dir));
    recovery::list(&dir, sha_hex)
}

// ---------------------------------------------------------------- 版本历史（specs/022）

fn check_history_path(app: &AppHandle, path: &str) -> CmdResult<()> {
    if history_allowed(app, Path::new(path)) {
        Ok(())
    } else {
        Err("该文件没有版本历史".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryAdded {
    added: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    skipped: Option<&'static str>,
}

#[tauri::command]
pub async fn history_add(app: AppHandle, path: String, content: String, source: String) -> CmdResult<HistoryAdded> {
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
pub struct HistoryList {
    versions: Vec<history::Version>,
    /// 文件超过 10MB，不记版本历史
    too_large: bool,
}

#[tauri::command]
pub async fn history_list(app: AppHandle, path: String) -> CmdResult<HistoryList> {
    check_history_path(&app, &path)?;
    Ok(HistoryList {
        versions: history::list(&history_dir(&app), &path).map_err(err)?,
        too_large: std::fs::metadata(&path).is_ok_and(|m| m.len() > history::MAX_SIZE),
    })
}

#[tauri::command]
pub async fn history_read(app: AppHandle, path: String, id: String) -> CmdResult<String> {
    check_history_path(&app, &path)?;
    history::read(&history_dir(&app), &path, &id).map_err(err)
}

#[tauri::command]
pub async fn history_clear(app: AppHandle, path: String) -> CmdResult<()> {
    check_history_path(&app, &path)?;
    history::clear(&history_dir(&app), &path).map_err(err)
}

// ---------------------------------------------------------------- 内置文档与导出

/// 释放并读取使用指南（guide）或示例文档（demo）；不加入最近打开（specs/013）
#[tauri::command]
pub fn open_bundled(app: AppHandle, name: String) -> CmdResult<Doc> {
    let dir = help_dir(&app);
    let (path, content) = bundled::extract(&dir, &name, &app.package_info().version.to_string()).map_err(err)?;
    let _ = app.asset_protocol_scope().allow_directory(&dir, true);
    Ok(Doc {
        path: path.to_string_lossy().into_owned(),
        content,
        read_only: false,
    })
}

#[tauri::command]
pub fn export_html(app: AppHandle, path: String, html: String) -> CmdResult<()> {
    let p = Path::new(&path);
    if !app.state::<AppState>().path_scope.lock().unwrap().can_write_export(p) {
        return Err("无权写入该导出路径".into());
    }
    fileops::write_atomic(p, html.as_bytes()).map_err(err)
}

#[tauri::command]
pub async fn export_pdf(app: AppHandle, html: String, out: String) -> CmdResult<()> {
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
