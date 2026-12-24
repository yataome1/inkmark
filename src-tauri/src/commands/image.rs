//! 图片库、图片导入导出、剪贴板富文本与右键图片操作命令（specs/011、012、026）。

use crate::state::{AppState, CmdResult, default_image_dir, err, image_dir};
use crate::{fileops, sys};
use serde::Serialize;
use serde_json::{Map, json};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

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
pub fn save_image(app: AppHandle, name: String, bytes: Vec<u8>) -> CmdResult<String> {
    store_image(&app, &name, &bytes)
}

#[tauri::command]
pub fn save_image_from_path(app: AppHandle, src_path: String) -> CmdResult<String> {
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
pub async fn save_clip_image(app: AppHandle, path: String) -> CmdResult<String> {
    let src = fileops::clip_image(Path::new(&path), &std::env::temp_dir()).map_err(err)?;
    let name = src
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    store_image(&app, &name, &std::fs::read(&src).map_err(err)?)
}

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

/// 文档中的本地图片：解析（含自动查找）后授权，返回实际路径。只接受已授权范围内的图片。
#[tauri::command]
pub fn allow_image(app: AppHandle, path: String) -> CmdResult<String> {
    let found = found_image(&app, &path)?;
    app.asset_protocol_scope().allow_file(&found).map_err(err)?;
    Ok(found.to_string_lossy().into_owned())
}

/// 只解析不授权：导出 HTML、PDF 时改写图片地址
#[tauri::command]
pub fn resolve_image(app: AppHandle, path: String) -> Option<String> {
    found_image(&app, &path).ok().map(|p| p.to_string_lossy().into_owned())
}

/// 读取图片原始字节，前端转为 PNG 写入剪贴板或内嵌到富文本；max 为调用方的上限（复制为富文本为单张 10MB），
/// 超过时报“图片过大”，且始终不超过 READ_IMAGE_MAX（specs/026 审查 M4）
#[tauri::command]
pub fn read_image(app: AppHandle, path: String, max: Option<u64>) -> CmdResult<tauri::ipc::Response> {
    let limit = max.map_or(fileops::READ_IMAGE_MAX, |m| m.min(fileops::READ_IMAGE_MAX));
    let bytes = fileops::read_limited(&found_image(&app, &path)?, limit).map_err(err)?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// 把图片文件本身放入剪贴板（复制图片文件）
#[tauri::command]
pub fn copy_image_file(app: AppHandle, window: tauri::WebviewWindow, path: String) -> CmdResult<()> {
    let file = found_image(&app, &path)?;
    sys::put_files(&window, &[&file])
}

/// 复制为富文本的 HTML 上限（内嵌图片合计不超过 30MB，base64 后约 40MB，specs/026）
const RICH_HTML_MAX: usize = 64 * 1024 * 1024;

/// 复制为富文本（specs/026 FR-2606）：同时写入 HTML 与 Markdown 源码。由 Rust 写入，不受网页“用户操作”时限约束
/// async：在后台线程写入，不阻塞主线程（审查 L5）
#[tauri::command]
pub async fn clipboard_write_rich(window: tauri::WebviewWindow, html: String, text: String) -> CmdResult<()> {
    if html.len() > RICH_HTML_MAX {
        return Err("内容过大".into());
    }
    sys::put_rich(&window, &html, &text)
}

/// 图片另存为：只写入经对话框授权的图片扩展名目标；与原图相同时不操作
#[tauri::command]
pub fn save_image_as(app: AppHandle, src: String, dest: String) -> CmdResult<()> {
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
pub fn open_image(app: AppHandle, path: String) -> CmdResult<()> {
    let file = found_image(&app, &path)?;
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(err)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageFolderInfo {
    path: String,
    is_default: bool,
    exists: bool,
    count: usize,
}

#[tauri::command]
pub fn image_folder(app: AppHandle) -> ImageFolderInfo {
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
pub fn set_image_folder(app: AppHandle, path: Option<String>, copy: bool) -> CmdResult<(usize, usize)> {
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
pub fn open_image_folder(app: AppHandle) -> CmdResult<()> {
    let dir = usable_image_dir(&app)?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(err)
}

/// 导出可分享副本：把图片复制到 <文件名>.assets，返回每项的相对地址；找不到的为 None（FR-1106）
#[tauri::command]
pub fn copy_share_images(app: AppHandle, target: String, paths: Vec<String>) -> CmdResult<Vec<Option<String>>> {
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
pub struct ImportResult {
    /// same：已在图片文件夹；imported：已收入；exists：同内容已存在；missing：找不到
    status: &'static str,
    url: Option<String>,
}

/// 收入图片文件夹：按内容哈希复制，返回新地址（FR-1110）
#[tauri::command]
pub fn import_images(app: AppHandle, paths: Vec<String>) -> CmdResult<Vec<ImportResult>> {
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
