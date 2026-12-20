//! 平台相关函数（specs/015 plan、specs/019 plan）：两个平台提供同名、同签名的函数，其余代码不区分平台。
//!
//! - `sha256(bytes) -> io::Result<[u8; 32]>`
//! - `os_version() -> Option<String>`：如“Windows 11 (内部版本 22631)”“macOS 15.8.2”
//! - `put_files(window, paths) -> Result<(), String>`：把文件放入剪贴板
//! - `is_default_markdown_editor() -> bool`
//! - `setup_default_markdown_editor() -> Result<DefaultEditorResult, String>`
//! - `open_default_apps_settings() -> Result<(), String>`
//! - `trash(path) -> io::Result<()>`：移到回收站 / 废纸篓，不永久删除（specs/024 NFR-2402）
//! - `rename_new(from, to) -> io::Result<()>`：改名或同卷移动，目标已存在时返回 AlreadyExists，不覆盖（specs/024）
//!
//! 仅 macOS：`install_terminate_hook(app)`，程序坞“退出”先交给前端确认（FR-1508）；
//! `set_main_closed(bool)`，主窗口是否已由“关闭”隐藏；`paste()`，右键菜单“粘贴”

use serde::Serialize;

#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DefaultEditorResult {
    pub is_default: bool,
    pub needs_manual: bool,
    pub platform: &'static str,
}

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::*;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub use macos::*;
