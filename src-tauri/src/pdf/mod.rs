//! 导出 PDF（FR-014）：隐藏窗口加载导出 HTML，再由平台模块把页面打印到文件（research.md R3；specs/015 plan）。

#[cfg(target_os = "macos")]
mod macos;
#[cfg(windows)]
mod windows;

#[cfg(target_os = "macos")]
use macos::start;
#[cfg(windows)]
use windows::start;

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::Duration;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, Runtime, Theme, Url, WebviewUrl, WebviewWindowBuilder};

static EXPORTING: AtomicBool = AtomicBool::new(false);

struct ExportGuard;
impl Drop for ExportGuard {
    fn drop(&mut self) {
        EXPORTING.store(false, Ordering::Release);
    }
}

/// `html_file` 为已写入磁盘的导出 HTML；输出到 `out`。`theme` 为当前主题设置（None 为跟随系统）。
///
/// WebView2 的配色偏好记在 profile 上，所有窗口共用：隐藏窗口若按默认（跟随系统）创建，主窗口会随之
/// 变为系统配色（1.0.0 真机验收：浅色主题下导出 PDF 后界面变为深色）。因此隐藏窗口使用相同的主题，
/// 结束后再给主窗口应用一次。导出 HTML 不使用 prefers-color-scheme，PDF 始终为浅色排版。
pub async fn print_to_pdf<R: Runtime>(
    app: &AppHandle<R>,
    html_file: &Path,
    out: &Path,
    theme: Option<Theme>,
) -> Result<(), String> {
    if EXPORTING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("正在导出 PDF，请稍候".to_string());
    }
    let _guard = ExportGuard;
    let url = Url::from_file_path(html_file).map_err(|_| "无效的导出路径".to_string())?;
    let (load_tx, load_rx) = mpsc::channel();
    let win = WebviewWindowBuilder::new(app, "pdf-export", WebviewUrl::External(url))
        .visible(false)
        .theme(theme)
        .on_navigation(|nav_url| nav_url.scheme() == "file")
        .on_page_load(move |_, p| {
            if matches!(p.event(), PageLoadEvent::Finished) {
                let _ = load_tx.send(());
            }
        })
        .build()
        .map_err(|e| e.to_string())?;

    let result = async {
        wait(load_rx, 20).await.map_err(|_| "加载导出页面超时".to_string())?;
        let (done_tx, done_rx) = mpsc::channel();
        start(&win, out, done_tx)?;
        match wait(done_rx, 60).await {
            Ok(true) => Ok(()),
            _ => Err("生成 PDF 失败".to_string()),
        }
    }
    .await;
    let _ = win.destroy();
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_theme(theme);
    }
    result
}

async fn wait<T: Send + 'static>(rx: mpsc::Receiver<T>, secs: u64) -> Result<T, ()> {
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(secs)))
        .await
        .map_err(|_| ())?
        .map_err(|_| ())
}
