//! 平台相关函数（specs/015 plan、specs/019 plan）：两个平台提供同名、同签名的函数，其余代码不区分平台。
//!
//! - `sha256(bytes) -> io::Result<[u8; 32]>`
//! - `os_version() -> Option<String>`：如“Windows 11 (内部版本 22631)”“macOS 15.8.2”
//! - `put_files(window, paths) -> Result<(), String>`：把文件放入剪贴板
//! - `put_rich(window, html, text) -> Result<(), String>`：同时放入 HTML 与纯文本（specs/026 复制为富文本）
//! - `is_default_markdown_editor() -> bool`
//! - `setup_default_markdown_editor() -> Result<DefaultEditorResult, String>`
//! - `open_default_apps_settings() -> Result<(), String>`
//! - `trash(path) -> io::Result<()>`：移到回收站 / 废纸篓，不永久删除（specs/024 NFR-2402）
//! - `rename_new(from, to) -> io::Result<()>`：改名或同卷移动，目标已存在时返回 AlreadyExists，不覆盖（specs/024）
//!
//! 仅 macOS：`install_terminate_hook(app)`，程序坞“退出”先交给前端确认（FR-1508）；
//! `set_main_closed(bool)` / `main_closed()`，主窗口是否已由“关闭”隐藏；`paste()`，右键菜单“粘贴”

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

/// 换行统一为 CRLF（Windows 剪贴板纯文本，specs/026 审查 L4）
#[cfg_attr(not(windows), allow(dead_code))]
pub fn crlf(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n").replace('\n', "\r\n")
}

/// Windows 剪贴板的“HTML Format”（CF_HTML，specs/026）：头部以固定 10 位数字记录各部分的 UTF-8 字节偏移
#[cfg_attr(not(windows), allow(dead_code))]
pub fn cf_html(fragment: &str) -> Vec<u8> {
    const PREFIX: &str = "<html><head><meta charset=\"utf-8\"></head><body>\r\n<!--StartFragment-->";
    const SUFFIX: &str = "<!--EndFragment-->\r\n</body>\r\n</html>";
    let header = |a: usize, b: usize, c: usize, d: usize| {
        format!(
            "Version:0.9\r\nStartHTML:{a:010}\r\nEndHTML:{b:010}\r\nStartFragment:{c:010}\r\nEndFragment:{d:010}\r\n"
        )
    };
    let start_html = header(0, 0, 0, 0).len();
    let start_fragment = start_html + PREFIX.len();
    let end_fragment = start_fragment + fragment.len();
    let end_html = end_fragment + SUFFIX.len();
    let mut out = header(start_html, end_html, start_fragment, end_fragment).into_bytes();
    out.extend_from_slice(PREFIX.as_bytes());
    out.extend_from_slice(fragment.as_bytes());
    out.extend_from_slice(SUFFIX.as_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn offset(doc: &str, key: &str) -> usize {
        let at = doc.find(key).unwrap() + key.len();
        doc[at..at + 10].parse().unwrap()
    }

    #[test]
    fn crlf_normalizes_line_endings() {
        assert_eq!(crlf("a\nb\r\nc\rd"), "a\r\nb\r\nc\r\nd");
        assert_eq!(crlf("无换行"), "无换行");
    }

    #[test]
    fn cf_html_offsets_point_at_parts() {
        let frag = "<h1>标题</h1><p>a &amp; b</p>";
        let bytes = cf_html(frag);
        let doc = String::from_utf8(bytes.clone()).unwrap();
        let (sh, eh) = (offset(&doc, "StartHTML:"), offset(&doc, "EndHTML:"));
        let (sf, ef) = (offset(&doc, "StartFragment:"), offset(&doc, "EndFragment:"));
        assert_eq!(&bytes[sf..ef], frag.as_bytes());
        assert!(doc[sh..].starts_with("<html>"));
        assert_eq!(eh, bytes.len());
        assert!(doc[..sf].ends_with("<!--StartFragment-->"));
        assert!(doc[ef..].starts_with("<!--EndFragment-->"));
    }

    #[test]
    fn cf_html_empty_fragment() {
        let bytes = cf_html("");
        let doc = String::from_utf8(bytes).unwrap();
        assert_eq!(offset(&doc, "StartFragment:"), offset(&doc, "EndFragment:"));
    }
}
