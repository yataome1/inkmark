//! macOS 平台实现（specs/015 plan）：调用系统库，不引入依赖。

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, ProtocolObject, Sel};
use objc2::{MainThreadMarker, sel};
use objc2_app_kit::{NSApplication, NSPasteboard, NSPasteboardWriting};
use objc2_foundation::{NSArray, NSFileManager, NSString, NSURL};
use serde_json::json;
use std::ffi::{CStr, c_char, c_void};
use std::io;
use std::path::Path;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};

unsafe extern "C" {
    // libSystem 中的 CommonCrypto
    fn CC_SHA256(data: *const c_void, len: u32, md: *mut u8) -> *mut u8;
    fn sysctlbyname(
        name: *const c_char,
        old: *mut c_void,
        old_len: *mut usize,
        new: *mut c_void,
        new_len: usize,
    ) -> i32;
}

pub fn sha256(bytes: &[u8]) -> io::Result<[u8; 32]> {
    let len = u32::try_from(bytes.len()).map_err(|_| io::Error::other("图片过大"))?;
    let mut out = [0u8; 32];
    // SAFETY: 输入指针与长度一致，输出缓冲区为 SHA-256 的 32 字节
    unsafe { CC_SHA256(bytes.as_ptr().cast(), len, out.as_mut_ptr()) };
    Ok(out)
}

pub fn os_version() -> Option<String> {
    let mut buf = [0u8; 64];
    let mut len = buf.len();
    // SAFETY: 名称以 \0 结尾；缓冲区与长度一致，系统写入以 \0 结尾的字符串
    let rc = unsafe {
        sysctlbyname(
            c"kern.osproductversion".as_ptr(),
            buf.as_mut_ptr().cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    if rc != 0 {
        return None;
    }
    let version = CStr::from_bytes_until_nul(&buf).ok()?.to_str().ok()?;
    Some(format!("macOS {version}"))
}

/// 复制图片文件：把文件 URL 写入系统剪贴板，可在访达中粘贴（FR-1201，specs/015 US3 场景 4）
pub fn put_files<R: tauri::Runtime>(_window: &tauri::WebviewWindow<R>, paths: &[&Path]) -> Result<(), String> {
    write_files(&NSPasteboard::generalPasteboard(), paths)
}

fn write_files(board: &NSPasteboard, paths: &[&Path]) -> Result<(), String> {
    let urls: Vec<Retained<ProtocolObject<dyn NSPasteboardWriting>>> = paths
        .iter()
        .map(|p| ProtocolObject::from_retained(NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy()))))
        .collect();
    board.clearContents();
    if board.writeObjects(&NSArray::from_retained_slice(&urls)) {
        Ok(())
    } else {
        Err("写入剪贴板失败".into())
    }
}

/// 复制为富文本（specs/026 FR-2606）：清空剪贴板后同时写入 HTML 与纯文本（Markdown 源码）
pub fn put_rich<R: tauri::Runtime>(_window: &tauri::WebviewWindow<R>, html: &str, text: &str) -> Result<(), String> {
    write_rich(&NSPasteboard::generalPasteboard(), html, text)
}

fn write_rich(board: &NSPasteboard, html: &str, text: &str) -> Result<(), String> {
    board.clearContents();
    let html_ok = board.setString_forType(&NSString::from_str(html), &NSString::from_str("public.html"));
    let text_ok = board.setString_forType(&NSString::from_str(text), &NSString::from_str("public.utf8-plain-text"));
    if html_ok && text_ok {
        Ok(())
    } else {
        Err("写入剪贴板失败".into())
    }
}

/// 右键菜单“粘贴”：向当前焦点发送系统的 `paste:` 动作，与 ⌘V 相同。
/// 网页用 navigator.clipboard 读取其他应用复制的内容时，WebKit 会先弹出“粘贴”确认按钮（specs/015 T1521）
pub fn paste() -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("须在主线程调用")?;
    // SAFETY: paste: 是 NSResponder 的标准动作，target 为 nil 时沿响应链发送给当前焦点
    let ok = unsafe { NSApplication::sharedApplication(mtm).sendAction_to_from(sel!(paste:), None, None) };
    if ok { Ok(()) } else { Err("无法粘贴".into()) }
}

// ---------------------------------------------------------------- 程序坞“退出”（FR-1508，research.md R8 T1504）

static APP: OnceLock<AppHandle> = OnceLock::new();
/// 主窗口已由“关闭”隐藏（标签都已关闭、无未保存修改）。不能用窗口是否可见判断：
/// ⌘H 隐藏程序、⌘M 最小化后窗口同样不可见，但文档仍开着。
static MAIN_CLOSED: AtomicBool = AtomicBool::new(false);

pub fn set_main_closed(closed: bool) {
    MAIN_CLOSED.store(closed, Ordering::Relaxed);
}

pub fn main_closed() -> bool {
    MAIN_CLOSED.load(Ordering::Relaxed)
}

/// NSTerminateCancel = 0，NSTerminateNow = 1
extern "C-unwind" fn should_terminate(_this: &AnyObject, _sel: Sel, _sender: *mut AnyObject) -> usize {
    let Some(win) = APP.get().and_then(|app| app.get_webview_window("main")) else {
        return 1;
    };
    if main_closed() {
        return 1;
    }
    // 文档仍开着，可能有未保存的修改：取消本次退出，显示窗口，交给前端走与 ⌘Q 相同的确认流程
    let _ = win.show();
    let _ = win.unminimize();
    let _ = win.set_focus();
    let _ = win.emit_to("main", "command", json!({ "cmd": "quit", "arg": null }));
    0
}

/// tao 的应用代理没有实现 `applicationShouldTerminate:`，程序坞“退出”、注销会直接结束进程。
/// 启动时为其补上该方法；已存在时 `class_addMethod` 不覆盖（tao 将来自己实现时以其为准）。
pub fn install_terminate_hook(app: &AppHandle) {
    let _ = APP.set(app.clone());
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let Some(delegate) = NSApplication::sharedApplication(mtm).delegate() else {
        return;
    };
    let obj: &AnyObject = delegate.as_ref();
    let cls: &AnyClass = obj.class();
    type Handler = extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> usize;
    // SAFETY: 函数签名与类型编码 `Q@:@`（返回 NSUInteger，参数 self、_cmd、sender）一致
    unsafe {
        objc2::ffi::class_addMethod(
            std::ptr::from_ref(cls).cast_mut(),
            sel!(applicationShouldTerminate:),
            std::mem::transmute::<Handler, objc2::runtime::Imp>(should_terminate),
            c"Q@:@".as_ptr(),
        );
    }
}

// ---------------------------------------------------------------- 默认 Markdown 编辑器（specs/019）

const BUNDLE_ID: &str = "io.github.yataome1.inkmark";
const MD_UTIS: [&str; 2] = ["net.daringfireball.markdown", "public.markdown"];
const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
const K_LS_ROLES_EDITOR_AND_VIEWER: u32 = 0x0000_0006;

/// 移到废纸篓（specs/024 FR-2404）：与访达“移到废纸篓”相同，可在废纸篓中“放回原处”
pub fn trash(path: &Path) -> io::Result<()> {
    trash_item(path).map(drop)
}

/// 返回在废纸篓中的新位置
fn trash_item(path: &Path) -> io::Result<Option<std::path::PathBuf>> {
    let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
    let mut out = None;
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, Some(&mut out))
        .map_err(|e| io::Error::other(e.localizedDescription().to_string()))?;
    Ok(out
        .and_then(|u| u.path())
        .map(|p| std::path::PathBuf::from(p.to_string())))
}

unsafe extern "C" {
    fn renamex_np(from: *const c_char, to: *const c_char, flags: u32) -> i32;
}

const RENAME_EXCL: u32 = 0x0000_0004;
const ENOTSUP: i32 = 45;

/// 改名或在同一卷内移动；目标已存在时失败（AlreadyExists），不覆盖（specs/024 FR-2404）。
/// 文件系统不支持 RENAME_EXCL 时（部分网络卷）退回为先检查再改名
pub fn rename_new(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    let c = |p: &Path| std::ffi::CString::new(p.as_os_str().as_bytes()).map_err(io::Error::other);
    let (a, b) = (c(from)?, c(to)?);
    // SAFETY: a、b 为 NUL 结尾的路径，调用期间有效
    if unsafe { renamex_np(a.as_ptr(), b.as_ptr(), RENAME_EXCL) } == 0 {
        return Ok(());
    }
    let e = io::Error::last_os_error();
    if e.raw_os_error() != Some(ENOTSUP) {
        return Err(e);
    }
    if std::fs::symlink_metadata(to).is_ok() {
        return Err(io::Error::from(io::ErrorKind::AlreadyExists));
    }
    std::fs::rename(from, to)
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFStringCreateWithCString(alloc: *const c_void, c_str: *const c_char, encoding: u32) -> *const c_void;
    fn CFStringGetCString(the_string: *const c_void, buf: *mut c_char, buf_size: isize, encoding: u32) -> u8;
    fn CFRelease(cf: *const c_void);
}

#[link(name = "CoreServices", kind = "framework")]
unsafe extern "C" {
    fn LSCopyDefaultRoleHandlerForContentType(content_type: *const c_void, role: u32) -> *const c_void;
    fn LSSetDefaultRoleHandlerForContentType(content_type: *const c_void, role: u32, handler: *const c_void) -> i32;
}

fn cf_str(s: &str) -> Option<*const c_void> {
    let c = std::ffi::CString::new(s).ok()?;
    // SAFETY: c 为有效 NUL 结尾 UTF-8 字符串
    let ptr = unsafe { CFStringCreateWithCString(std::ptr::null(), c.as_ptr(), K_CF_STRING_ENCODING_UTF8) };
    (!ptr.is_null()).then_some(ptr)
}

pub fn is_default_markdown_editor() -> bool {
    let Some(uti) = cf_str(MD_UTIS[0]) else {
        return false;
    };
    // SAFETY: uti 为有效 CFStringRef，使用后释放
    let handler = unsafe { LSCopyDefaultRoleHandlerForContentType(uti, K_LS_ROLES_EDITOR_AND_VIEWER) };
    unsafe { CFRelease(uti) };
    if handler.is_null() {
        return false;
    }
    let mut buf = [0u8; 256];
    // SAFETY: handler 为有效 CFStringRef，buf 长度匹配
    let ok = unsafe {
        CFStringGetCString(
            handler,
            buf.as_mut_ptr().cast(),
            buf.len() as isize,
            K_CF_STRING_ENCODING_UTF8,
        )
    };
    unsafe { CFRelease(handler) };
    if ok == 0 {
        return false;
    }
    CStr::from_bytes_until_nul(&buf)
        .ok()
        .and_then(|s| s.to_str().ok())
        .is_some_and(|id| id.eq_ignore_ascii_case(BUNDLE_ID))
}

pub fn setup_default_markdown_editor() -> Result<super::DefaultEditorResult, String> {
    if is_default_markdown_editor() {
        return Ok(super::DefaultEditorResult {
            is_default: true,
            needs_manual: false,
            platform: "macos",
        });
    }
    if let Some(bundle) = cf_str(BUNDLE_ID) {
        for uti_name in MD_UTIS {
            if let Some(uti) = cf_str(uti_name) {
                // SAFETY: uti 与 bundle 均为有效 CFStringRef
                unsafe {
                    let _ = LSSetDefaultRoleHandlerForContentType(uti, K_LS_ROLES_EDITOR_AND_VIEWER, bundle);
                    CFRelease(uti);
                }
            }
        }
        unsafe { CFRelease(bundle) };
    }
    let is_default = is_default_markdown_editor();
    Ok(super::DefaultEditorResult {
        is_default,
        needs_manual: !is_default,
        platform: "macos",
    })
}

pub fn open_default_apps_settings() -> Result<(), String> {
    Ok(())
}

pub fn show_window_with_placement<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, maximized: bool) {
    let _ = window.show();
    if maximized {
        let _ = window.maximize();
    }
}

pub fn window_placement_flags<R: tauri::Runtime>(_window: &tauri::WebviewWindow<R>) -> Option<(bool, bool)> {
    None
}

pub fn apply_menu_theme<R: tauri::Runtime>(_window: &tauri::WebviewWindow<R>, _theme: &str) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rename_new_never_overwrites() {
        let dir = std::env::temp_dir().join(format!("inkmark-renamex-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let (a, b) = (dir.join("a.md"), dir.join("b.md"));
        std::fs::write(&a, "a").unwrap();
        std::fs::write(&b, "b").unwrap();
        let e = rename_new(&a, &b).unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::AlreadyExists, "{e}");
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "b", "目标未被覆盖");
        assert_eq!(
            rename_new(&a, &dir.join("sub")).unwrap_err().kind(),
            io::ErrorKind::AlreadyExists
        );
        rename_new(&a, &dir.join("c.md")).unwrap();
        assert!(!a.exists() && dir.join("c.md").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_files_puts_file_urls() {
        let board = NSPasteboard::pasteboardWithUniqueName();
        let a = Path::new("/tmp/inkmark a.png");
        let b = Path::new("/tmp/图片.jpg");
        write_files(&board, &[a, b]).unwrap();
        let items = board.pasteboardItems().unwrap();
        assert_eq!(items.len(), 2);
        let ty = NSString::from_str("public.file-url");
        let first = items.objectAtIndex(0).stringForType(&ty).unwrap().to_string();
        assert_eq!(first, "file:///tmp/inkmark%20a.png");
    }

    #[test]
    fn write_rich_puts_html_and_text() {
        let board = NSPasteboard::pasteboardWithUniqueName();
        write_rich(&board, "<p><b>粗</b></p>", "**粗**").unwrap();
        let html = board
            .stringForType(&NSString::from_str("public.html"))
            .unwrap()
            .to_string();
        let text = board
            .stringForType(&NSString::from_str("public.utf8-plain-text"))
            .unwrap()
            .to_string();
        assert_eq!(html, "<p><b>粗</b></p>");
        assert_eq!(text, "**粗**");
    }

    #[test]
    fn os_version_is_macos() {
        assert!(os_version().is_some_and(|v| v.starts_with("macOS 1") || v.starts_with("macOS 2")));
    }

    #[test]
    fn trash_moves_file_out_of_place() {
        let dir = std::env::temp_dir().join(format!("inkmark-trash-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("删除我.md");
        std::fs::write(&f, "x").unwrap();
        let moved = trash_item(&f).unwrap().expect("废纸篓中的位置");
        assert!(!f.exists());
        assert!(moved.is_file());
        let _ = std::fs::remove_file(moved); // 不在用户的废纸篓中留下测试文件
        assert!(trash(&dir.join("missing.md")).is_err());
    }
}
