//! Windows 平台实现（specs/015 plan）：只声明系统函数，不引入依赖。

use std::ffi::c_void;
use std::io;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::time::Duration;

// ---------------------------------------------------------------- 剪贴板：放入文件（CF_HDROP），与在资源管理器中复制文件相同（specs/012）

const CF_HDROP: u32 = 15;
const CF_UNICODETEXT: u32 = 13;
const GMEM_MOVEABLE: u32 = 0x0002;

#[link(name = "user32")]
unsafe extern "system" {
    fn OpenClipboard(owner: *mut c_void) -> i32;
    fn EmptyClipboard() -> i32;
    fn SetClipboardData(format: u32, memory: *mut c_void) -> *mut c_void;
    fn CloseClipboard() -> i32;
    fn RegisterClipboardFormatW(name: *const u16) -> u32;
    fn GetWindowRect(hwnd: *mut c_void, rect: *mut Rect) -> i32;
    fn GetWindowPlacement(hwnd: *mut c_void, placement: *mut WindowPlacement) -> i32;
    fn SetWindowPlacement(hwnd: *mut c_void, placement: *const WindowPlacement) -> i32;
    fn MonitorFromWindow(hwnd: *mut c_void, flags: u32) -> *mut c_void;
    fn GetMonitorInfoW(monitor: *mut c_void, info: *mut MonitorInfo) -> i32;
    fn DrawMenuBar(hwnd: *mut c_void) -> i32;
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn LoadLibraryW(name: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, proc_name: *const u8) -> *mut c_void;
}

#[repr(C)]
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
struct Point {
    x: i32,
    y: i32,
}

#[repr(C)]
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
struct Rect {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct WindowPlacement {
    length: u32,
    flags: u32,
    show_cmd: u32,
    min_position: Point,
    max_position: Point,
    normal_position: Rect,
}

impl Default for WindowPlacement {
    fn default() -> Self {
        Self {
            length: std::mem::size_of::<Self>() as u32,
            flags: 0,
            show_cmd: 0,
            min_position: Point::default(),
            max_position: Point::default(),
            normal_position: Rect::default(),
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy)]
struct MonitorInfo {
    size: u32,
    monitor: Rect,
    work: Rect,
    flags: u32,
}

impl Default for MonitorInfo {
    fn default() -> Self {
        Self {
            size: std::mem::size_of::<Self>() as u32,
            monitor: Rect::default(),
            work: Rect::default(),
            flags: 0,
        }
    }
}

const WP_SHOW_NORMAL: u32 = 1;
const WP_SHOW_MINIMIZED: u32 = 2;
const WP_SHOW_MAXIMIZED: u32 = 3;
const MONITOR_DEFAULTTONEAREST: u32 = 2;

/// 启动时通过 Win32 SetWindowPlacement 一次性写入非最大化 rcNormalPosition 与显示状态（specs/030 US2-2）：
/// 避免先 show() 再 maximize() 或菜单附着导致 Windows 丢失还原尺寸。
fn apply_window_placement_hwnd(hwnd: *mut c_void, maximized: bool) -> bool {
    let mut rect = Rect::default();
    // SAFETY: hwnd 为有效窗口句柄，rect 有效
    if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 {
        return false;
    }
    let (mut dx, mut dy) = (0i32, 0i32);
    // SAFETY: hwnd 为有效窗口句柄
    let mon = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    if !mon.is_null() {
        let mut info = MonitorInfo::default();
        // SAFETY: mon 为有效显示器句柄，info.size 已初始化
        if unsafe { GetMonitorInfoW(mon, &mut info) } != 0 {
            dx = info.work.left - info.monitor.left;
            dy = info.work.top - info.monitor.top;
        }
    }
    let mut wp = WindowPlacement::default();
    // SAFETY: hwnd 有效，wp.length 已初始化
    let _ = unsafe { GetWindowPlacement(hwnd, &mut wp) };
    wp.length = std::mem::size_of::<WindowPlacement>() as u32;
    wp.show_cmd = if maximized { WP_SHOW_MAXIMIZED } else { WP_SHOW_NORMAL };
    wp.normal_position = Rect {
        left: rect.left - dx,
        top: rect.top - dy,
        right: rect.right - dx,
        bottom: rect.bottom - dy,
    };
    // SAFETY: hwnd 与 wp 均有效
    unsafe { SetWindowPlacement(hwnd, &wp) != 0 }
}

/// 显示主窗口并按需最大化，同时在 Windows 内核中锁定还原尺寸（specs/030 US2-2）
pub fn show_window_with_placement<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, maximized: bool) {
    if let Ok(hwnd) = window.hwnd()
        && apply_window_placement_hwnd(hwnd.0.cast(), maximized)
    {
        return;
    }
    let _ = window.show();
    if maximized {
        let _ = window.maximize();
    }
}

/// 通过 GetWindowPlacement 查询窗口的真实显示态：(is_maximized, is_minimized)
pub fn window_placement_flags<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) -> Option<(bool, bool)> {
    let hwnd: *mut c_void = window.hwnd().ok()?.0.cast();
    let mut wp = WindowPlacement::default();
    // SAFETY: hwnd 有效，wp.length 已初始化
    if unsafe { GetWindowPlacement(hwnd, &mut wp) } == 0 {
        return None;
    }
    Some((wp.show_cmd == WP_SHOW_MAXIMIZED, wp.show_cmd == WP_SHOW_MINIMIZED))
}

/// 同步 Windows 菜单栏下拉菜单（HMENU 弹出菜单）的浅色/深色主题：
/// Win32 弹出菜单读取进程级 uxtheme.dll 的 PreferredAppMode（序号 135）并在 FlushMenuThemes（序号 136）后立即生效。
/// - "light" -> ForceLight (3)
/// - "dark"  -> ForceDark (2)
/// - "system"（或其他）-> AllowDark (1)
fn apply_preferred_app_mode(theme: &str) -> bool {
    const ALLOW_DARK: i32 = 1;
    const FORCE_DARK: i32 = 2;
    const FORCE_LIGHT: i32 = 3;
    let mode = match theme {
        "light" => FORCE_LIGHT,
        "dark" => FORCE_DARK,
        _ => ALLOW_DARK,
    };
    let lib_name = wide_z("uxtheme.dll");
    // SAFETY: lib_name 为 NUL 结尾 UTF-16；uxtheme.dll 常驻进程，无需卸载
    let hmod = unsafe { LoadLibraryW(lib_name.as_ptr()) };
    if hmod.is_null() {
        return false;
    }
    // SAFETY: 序号 135 为 SetPreferredAppMode(i32) -> i32，序号 136 为 FlushMenuThemes()
    let set_mode = unsafe { GetProcAddress(hmod, 135usize as *const u8) };
    let flush = unsafe { GetProcAddress(hmod, 136usize as *const u8) };
    if set_mode.is_null() || flush.is_null() {
        return false;
    }
    // SAFETY: 函数签名与 Windows 10 1903+ / Windows 11 uxtheme.dll ABI 一致
    unsafe {
        let set_fn: unsafe extern "system" fn(i32) -> i32 = std::mem::transmute(set_mode);
        let flush_fn: unsafe extern "system" fn() = std::mem::transmute(flush);
        set_fn(mode);
        flush_fn();
    }
    true
}

/// 同步窗口菜单栏与下拉菜单主题，并重绘菜单栏
pub fn apply_menu_theme<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, theme: &str) {
    apply_preferred_app_mode(theme);
    if let Ok(hwnd) = window.hwnd() {
        // SAFETY: hwnd 为有效窗口句柄
        unsafe { DrawMenuBar(hwnd.0.cast()) };
    }
}

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GlobalAlloc(flags: u32, bytes: usize) -> *mut c_void;
    fn GlobalLock(memory: *mut c_void) -> *mut c_void;
    fn GlobalUnlock(memory: *mut c_void) -> i32;
    fn GlobalFree(memory: *mut c_void) -> *mut c_void;
}

/// DROPFILES 结构（pFiles、pt.x、pt.y、fNC、fWide，共 20 字节）+ 每个 UTF-16 路径以 \0 结尾 + 末尾再一个 \0
pub fn drop_files(paths: &[&Path]) -> Vec<u8> {
    let mut out = Vec::new();
    for field in [20i32, 0, 0, 0, 1] {
        out.extend_from_slice(&field.to_le_bytes());
    }
    for p in paths {
        for unit in p.as_os_str().encode_wide().chain(Some(0)) {
            out.extend_from_slice(&unit.to_le_bytes());
        }
    }
    out.extend_from_slice(&[0, 0]);
    out
}

/// 把文件放入剪贴板
pub fn put_files<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, paths: &[&Path]) -> Result<(), String> {
    put_formats(window, &[(CF_HDROP, &drop_files(paths))])
}

/// 复制为富文本（specs/026 FR-2606）：CF_HTML 与 CF_UNICODETEXT，均以 \0 结尾
pub fn put_rich<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, html: &str, text: &str) -> Result<(), String> {
    let name = wide_z("HTML Format");
    // SAFETY: name 为 NUL 结尾的 UTF-16 字符串
    let format = unsafe { RegisterClipboardFormatW(name.as_ptr()) };
    if format == 0 {
        return Err("无法写入剪贴板".into());
    }
    let mut html_bytes = super::cf_html(html);
    html_bytes.push(0);
    let text_bytes = unicode_text(text);
    put_formats(window, &[(format, &html_bytes), (CF_UNICODETEXT, &text_bytes)])
}

/// CF_UNICODETEXT：换行为 CRLF（记事本等按 Windows 习惯识别，审查 L4），UTF-16LE，NUL 结尾
fn unicode_text(text: &str) -> Vec<u8> {
    super::crlf(text)
        .encode_utf16()
        .chain(Some(0))
        .flat_map(u16::to_le_bytes)
        .collect()
}

/// 打开剪贴板、清空并依次写入各格式。以本程序的窗口为所有者：以空句柄打开时，系统会让 SetClipboardData 失败。
fn put_formats<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>, items: &[(u32, &[u8])]) -> Result<(), String> {
    let owner: *mut c_void = window.hwnd().map_err(|e| e.to_string())?.0.cast();
    // 其他程序正占用剪贴板时短暂重试（plan R1）
    let opened = (0..10).any(|i| {
        if i > 0 {
            std::thread::sleep(Duration::from_millis(30));
        }
        // SAFETY: owner 为调用方提供的窗口句柄
        unsafe { OpenClipboard(owner) != 0 }
    });
    if !opened {
        return Err("剪贴板被占用，请重试".into());
    }
    // SAFETY: 剪贴板已打开
    let result = if unsafe { EmptyClipboard() } == 0 {
        Err("无法清空剪贴板".to_string())
    } else {
        items.iter().try_for_each(|(format, data)| set_data(*format, data))
    };
    // SAFETY: 与上面的 OpenClipboard 成对
    unsafe { CloseClipboard() };
    result
}

/// 写入一种格式：内存块大小与写入长度一致，交给剪贴板后由系统释放，失败时自行释放。调用前剪贴板须已打开
fn set_data(format: u32, data: &[u8]) -> Result<(), String> {
    // SAFETY: 见函数说明
    unsafe {
        let memory = GlobalAlloc(GMEM_MOVEABLE, data.len().max(1));
        let target = if memory.is_null() {
            std::ptr::null_mut()
        } else {
            GlobalLock(memory)
        };
        if target.is_null() {
            if !memory.is_null() {
                GlobalFree(memory);
            }
            return Err("内存不足".to_string());
        }
        std::ptr::copy_nonoverlapping(data.as_ptr(), target.cast::<u8>(), data.len());
        GlobalUnlock(memory);
        if SetClipboardData(format, memory).is_null() {
            GlobalFree(memory);
            return Err("无法写入剪贴板".to_string());
        }
        Ok(())
    }
}

// ---------------------------------------------------------------- SHA-256

// 由 Windows CNG 计算，不引入依赖（specs/011 plan）
#[link(name = "bcrypt")]
unsafe extern "system" {
    fn BCryptHash(
        algorithm: usize,
        secret: *const u8,
        secret_len: u32,
        input: *const u8,
        input_len: u32,
        output: *mut u8,
        output_len: u32,
    ) -> i32;
}
const BCRYPT_SHA256_ALG_HANDLE: usize = 0x41;

pub fn sha256(bytes: &[u8]) -> io::Result<[u8; 32]> {
    let len = u32::try_from(bytes.len()).map_err(|_| io::Error::other("图片过大"))?;
    let mut out = [0u8; 32];
    // SAFETY: 输入、输出指针与长度一致；SHA-256 伪句柄由系统提供，无需打开或释放
    let status = unsafe {
        BCryptHash(
            BCRYPT_SHA256_ALG_HANDLE,
            std::ptr::null(),
            0,
            bytes.as_ptr(),
            len,
            out.as_mut_ptr(),
            32,
        )
    };
    if status != 0 {
        return Err(io::Error::other(format!("计算哈希失败：{status:#x}")));
    }
    Ok(out)
}

// ---------------------------------------------------------------- 系统版本

#[repr(C)]
struct OsVersionInfo {
    size: u32,
    major: u32,
    minor: u32,
    build: u32,
    platform: u32,
    service_pack: [u16; 128],
}

#[link(name = "ntdll")]
unsafe extern "system" {
    fn RtlGetVersion(info: *mut OsVersionInfo) -> i32;
}

pub fn os_version() -> Option<String> {
    let mut info = OsVersionInfo {
        size: std::mem::size_of::<OsVersionInfo>() as u32,
        major: 0,
        minor: 0,
        build: 0,
        platform: 0,
        service_pack: [0; 128],
    };
    // SAFETY: info 是按 OSVERSIONINFOW 布局初始化的有效结构，size 已设置
    if unsafe { RtlGetVersion(&mut info) } != 0 {
        return None;
    }
    let name = if info.build >= 22000 {
        "11".to_string()
    } else {
        info.major.to_string()
    };
    Some(format!("Windows {name} (内部版本 {})", info.build))
}

// ---------------------------------------------------------------- 默认 Markdown 编辑器与专属文件图标（specs/019）

const HKEY_CURRENT_USER: isize = -2147483647; // 0x80000001
const KEY_SET_VALUE: u32 = 0x0002;
const KEY_WRITE: u32 = 0x20006;
const REG_SZ: u32 = 1;
const ASSOCSTR_EXECUTABLE: u32 = 2;
const SHCNE_ASSOCCHANGED: i32 = 0x0800_0000;
const SHCNF_IDLIST: u32 = 0;
const SW_SHOWNORMAL: i32 = 1;

const PROG_ID: &str = "Inkmark.Markdown";
const MD_EXTS: [&str; 3] = [".md", ".markdown", ".mdown"];

#[link(name = "advapi32")]
unsafe extern "system" {
    fn RegCreateKeyExW(
        hkey: isize,
        sub_key: *const u16,
        reserved: u32,
        class: *const u16,
        options: u32,
        sam_desired: u32,
        security_attributes: *const c_void,
        phk_result: *mut isize,
        disposition: *mut u32,
    ) -> i32;
    fn RegSetValueExW(
        hkey: isize,
        value_name: *const u16,
        reserved: u32,
        value_type: u32,
        data: *const u8,
        cb_data: u32,
    ) -> i32;
    fn RegCloseKey(hkey: isize) -> i32;
}

#[link(name = "shlwapi")]
unsafe extern "system" {
    fn AssocQueryStringW(
        flags: u32,
        str_type: u32,
        psz_assoc: *const u16,
        psz_extra: *const u16,
        psz_out: *mut u16,
        pcch_out: *mut u32,
    ) -> i32;
}

#[link(name = "shell32")]
unsafe extern "system" {
    fn SHChangeNotify(event_id: i32, flags: u32, item1: *const c_void, item2: *const c_void);
    fn ShellExecuteW(
        hwnd: *mut c_void,
        operation: *const u16,
        file: *const u16,
        parameters: *const u16,
        directory: *const u16,
        show_cmd: i32,
    ) -> isize;
}

fn wide_z(s: &str) -> Vec<u16> {
    std::ffi::OsStr::new(s).encode_wide().chain(Some(0)).collect()
}

fn reg_set_sz(sub_key: &str, name: Option<&str>, value: &str) -> Result<(), String> {
    let key_w = wide_z(sub_key);
    let mut hkey: isize = 0;
    // SAFETY: key_w 为有效 NUL 结尾 UTF-16 字符串，hkey 为有效输出指针
    let status = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            key_w.as_ptr(),
            0,
            std::ptr::null(),
            0,
            KEY_WRITE | KEY_SET_VALUE,
            std::ptr::null(),
            &mut hkey,
            std::ptr::null_mut(),
        )
    };
    if status != 0 {
        return Err(format!("无法写入注册表键 {sub_key}（错误码 {status}）"));
    }
    let name_w = name.map(wide_z);
    let name_ptr = name_w.as_ref().map_or(std::ptr::null(), |v| v.as_ptr());
    let val_w = wide_z(value);
    let bytes = val_w.len() * std::mem::size_of::<u16>();
    // SAFETY: hkey 已打开，val_w 长度与字节数一致
    let write_rc = unsafe { RegSetValueExW(hkey, name_ptr, 0, REG_SZ, val_w.as_ptr().cast::<u8>(), bytes as u32) };
    // SAFETY: 与 RegCreateKeyExW 成对释放
    unsafe { RegCloseKey(hkey) };
    if write_rc != 0 {
        return Err(format!("无法写入注册表值 {sub_key}（错误码 {write_rc}）"));
    }
    Ok(())
}

fn normalize_exe_path(p: &str) -> String {
    let trimmed = p.trim().trim_matches('"');
    let stripped = trimmed.strip_prefix(r"\\?\").unwrap_or(trimmed);
    stripped.replace('/', "\\").to_ascii_lowercase()
}

fn exe_paths_match(a: &str, b: &str) -> bool {
    let na = normalize_exe_path(a);
    let nb = normalize_exe_path(b);
    !na.is_empty() && na == nb
}

fn query_associated_exe(ext: &str) -> Option<String> {
    let ext_w = wide_z(ext);
    let mut len: u32 = 0;
    // SAFETY: 首次调用传空缓冲获取所需字符数
    let _ = unsafe {
        AssocQueryStringW(
            0,
            ASSOCSTR_EXECUTABLE,
            ext_w.as_ptr(),
            std::ptr::null(),
            std::ptr::null_mut(),
            &mut len,
        )
    };
    if len == 0 {
        return None;
    }
    let mut buf = vec![0u16; len as usize];
    // SAFETY: buf 长度为 len，足以容纳结果
    let hr = unsafe {
        AssocQueryStringW(
            0,
            ASSOCSTR_EXECUTABLE,
            ext_w.as_ptr(),
            std::ptr::null(),
            buf.as_mut_ptr(),
            &mut len,
        )
    };
    if hr != 0 {
        return None;
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Some(String::from_utf16_lossy(&buf[..end]))
}

/// 在 HKCU 注册 Inkmark.Markdown ProgID、Capabilities 及内嵌专属文档图标（inkmark.exe,-32513，无需管理员权限）
fn register_user_associations(exe: &str) -> Result<(), String> {
    let doc_icon = format!("{exe},-32513");
    let app_icon = format!("{exe},0");
    let open_cmd = format!("\"{exe}\" \"%1\"");

    reg_set_sz(&format!(r"Software\Classes\{PROG_ID}"), None, "Markdown 文档")?;
    reg_set_sz(&format!(r"Software\Classes\{PROG_ID}\DefaultIcon"), None, &doc_icon)?;
    reg_set_sz(
        &format!(r"Software\Classes\{PROG_ID}\shell\open\command"),
        None,
        &open_cmd,
    )?;

    // 同步更新 Tauri NSIS 按 fileAssociations[].name 创建的 Markdown ProgID 图标，
    // 仅在它确实指向 Inkmark 时覆写，避免误改其他应用的关联
    if query_associated_exe("Markdown")
        .is_some_and(|p| exe_paths_match(&p, exe) || normalize_exe_path(&p).ends_with(r"\inkmark.exe"))
    {
        let _ = reg_set_sz(r"Software\Classes\Markdown\DefaultIcon", None, &doc_icon);
    }

    for ext in MD_EXTS {
        reg_set_sz(&format!(r"Software\Classes\{ext}\OpenWithProgids"), Some(PROG_ID), "")?;
    }

    reg_set_sz(r"Software\Inkmark\Capabilities", Some("ApplicationName"), "Inkmark")?;
    reg_set_sz(
        r"Software\Inkmark\Capabilities",
        Some("ApplicationDescription"),
        "本地 Markdown 查看与编辑器",
    )?;
    reg_set_sz(r"Software\Inkmark\Capabilities", Some("ApplicationIcon"), &app_icon)?;
    for ext in MD_EXTS {
        reg_set_sz(r"Software\Inkmark\Capabilities\FileAssociations", Some(ext), PROG_ID)?;
    }
    reg_set_sz(
        r"Software\RegisteredApplications",
        Some("Inkmark"),
        r"Software\Inkmark\Capabilities",
    )?;

    // SAFETY: 通知资源管理器刷新文件关联与图标缓存
    unsafe { SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, std::ptr::null(), std::ptr::null()) };
    Ok(())
}

pub fn is_default_markdown_editor() -> bool {
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    let current = exe.to_string_lossy();
    query_associated_exe(".md").is_some_and(|assoc| exe_paths_match(&assoc, &current))
}

pub fn setup_default_markdown_editor() -> Result<super::DefaultEditorResult, String> {
    let exe = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .into_owned();
    register_user_associations(&exe)?;
    let is_default = is_default_markdown_editor();
    Ok(super::DefaultEditorResult {
        is_default,
        needs_manual: !is_default,
        platform: "windows",
    })
}

pub fn open_default_apps_settings() -> Result<(), String> {
    let open = wide_z("open");
    // Windows 11 支持直接定位到 Inkmark 的默认应用页，失败时回退到默认应用总页
    for uri in [
        "ms-settings:defaultapps?registeredAppUser=Inkmark",
        "ms-settings:defaultapps",
    ] {
        let target = wide_z(uri);
        // SAFETY: 传入有效 NUL 结尾 UTF-16 字符串
        let rc = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                open.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if rc > 32 {
            return Ok(());
        }
    }
    Err("无法打开系统默认应用设置，请手动前往“设置 → 应用 → 默认应用”".into())
}

// ---------------------------------------------------------------- 回收站（specs/024 FR-2404、NFR-2402）

/// SHFILEOPSTRUCTW：x64 上按自然对齐（shellapi.h 在 _WIN64 下用 pshpack8）
#[repr(C)]
struct ShFileOpW {
    hwnd: *mut c_void,
    func: u32,
    from: *const u16,
    to: *const u16,
    flags: u16,
    any_aborted: i32,
    name_mappings: *mut c_void,
    progress_title: *const u16,
}

#[cfg(target_pointer_width = "64")]
const _: () = assert!(std::mem::size_of::<ShFileOpW>() == 56);

const FO_DELETE: u32 = 3;
const FOF_SILENT: u16 = 0x0004;
const FOF_NOCONFIRMATION: u16 = 0x0010;
const FOF_ALLOWUNDO: u16 = 0x0040;
/// 无法放入回收站（如回收站被禁用、文件过大）时由系统提示“将永久删除”，用户可取消（plan 风险）
const FOF_WANTNUKEWARNING: u16 = 0x4000;

#[link(name = "shell32")]
unsafe extern "system" {
    fn SHFileOperationW(op: *mut ShFileOpW) -> i32;
}

/// SHFileOperationW 的 pFrom：反斜杠路径，去掉 `\\?\` 前缀，以两个 \0 结尾
fn double_nul_path(path: &Path) -> Vec<u16> {
    let s = path.to_string_lossy().replace('/', "\\");
    let s = s.strip_prefix(r"\\?\UNC\").map_or_else(
        || s.strip_prefix(r"\\?\").unwrap_or(&s).to_string(),
        |rest| format!(r"\\{rest}"),
    );
    std::ffi::OsStr::new(&s).encode_wide().chain([0, 0]).collect()
}

pub fn trash(path: &Path) -> io::Result<()> {
    if !path.is_absolute() {
        return Err(io::Error::other("路径必须是绝对路径"));
    }
    if std::fs::symlink_metadata(path).is_err() {
        return Err(io::Error::new(io::ErrorKind::NotFound, "文件或文件夹不存在"));
    }
    let from = double_nul_path(path);
    let mut op = ShFileOpW {
        hwnd: std::ptr::null_mut(),
        func: FO_DELETE,
        from: from.as_ptr(),
        to: std::ptr::null(),
        flags: FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_SILENT | FOF_WANTNUKEWARNING,
        any_aborted: 0,
        name_mappings: std::ptr::null_mut(),
        progress_title: std::ptr::null(),
    };
    // SAFETY: op 的各指针在调用期间有效；from 以两个 \0 结尾；不使用 pTo 与名称映射
    let rc = unsafe { SHFileOperationW(&mut op) };
    if rc != 0 {
        return Err(io::Error::other(format!("系统返回错误 0x{rc:x}")));
    }
    if op.any_aborted != 0 {
        return Err(io::Error::other("已取消"));
    }
    Ok(())
}

// ---------------------------------------------------------------- 不覆盖的改名（specs/024 FR-2404）

#[link(name = "kernel32")]
unsafe extern "system" {
    fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
}

/// MoveFileExW 用的路径：统一为反斜杠；超过 MAX_PATH 时加 `\\?\` 前缀（该前缀下系统不再规范化路径）
fn move_path(path: &Path) -> Vec<u16> {
    let s = path.to_string_lossy().replace('/', "\\");
    let s = if s.len() < 248 || s.starts_with(r"\\?\") {
        s
    } else if let Some(rest) = s.strip_prefix(r"\\") {
        format!(r"\\?\UNC\{rest}")
    } else {
        format!(r"\\?\{s}")
    };
    std::ffi::OsStr::new(&s).encode_wide().chain(Some(0)).collect()
}

/// 改名或在同一磁盘内移动；目标已存在时失败（AlreadyExists），不覆盖。
/// 不带 MOVEFILE_REPLACE_EXISTING 与 MOVEFILE_COPY_ALLOWED：跨磁盘时返回 ERROR_NOT_SAME_DEVICE
pub fn rename_new(from: &Path, to: &Path) -> io::Result<()> {
    if !from.is_absolute() || !to.is_absolute() {
        return Err(io::Error::other("路径必须是绝对路径"));
    }
    let (a, b) = (move_path(from), move_path(to));
    // SAFETY: a、b 为以 \0 结尾的 UTF-16 字符串，调用期间有效
    if unsafe { MoveFileExW(a.as_ptr(), b.as_ptr(), 0) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn move_paths_and_no_overwrite() {
        let text = |p: &str| String::from_utf16(&move_path(Path::new(p))).unwrap();
        assert_eq!(text("C:/a/b.md"), "C:\\a\\b.md\0");
        let long = format!(r"C:\{}\x.md", "d".repeat(260));
        assert_eq!(text(&long), format!(r"\\?\{long}") + "\0");
        let unc = format!(r"\\srv\share\{}", "d".repeat(260));
        assert_eq!(text(&unc), format!(r"\\?\UNC\srv\share\{}", "d".repeat(260)) + "\0");
        assert!(rename_new(Path::new("a.md"), Path::new("b.md")).is_err(), "相对路径");
        let dir = std::env::temp_dir().join(format!("inkmark-movefile-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let (a, b) = (dir.join("a.md"), dir.join("b.md"));
        std::fs::write(&a, "a").unwrap();
        std::fs::write(&b, "b").unwrap();
        let e = rename_new(&a, &b).unwrap_err();
        assert_eq!(e.kind(), io::ErrorKind::AlreadyExists, "{e}");
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "b", "目标未被覆盖");
        rename_new(&a, &dir.join("c.md")).unwrap();
        assert!(!a.exists() && dir.join("c.md").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn drop_files_layout() {
        let buf = drop_files(&[Path::new(r"C:\a.gif"), Path::new(r"D:\图.png")]);
        assert_eq!(&buf[..4], &20u32.to_le_bytes(), "pFiles 指向结构之后");
        assert_eq!(&buf[16..20], &1u32.to_le_bytes(), "fWide = 1");
        let units: Vec<u16> = buf[20..].chunks(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
        let text = String::from_utf16(&units).unwrap();
        assert_eq!(text, "C:\\a.gif\0D:\\图.png\0\0");
    }

    #[test]
    fn exe_paths_match_ignores_case_quotes_and_verbatim_prefix() {
        assert!(exe_paths_match(
            r#""D:\Program Files\Inkmark\inkmark.exe""#,
            r"\\?\d:\program files\inkmark\Inkmark.exe"
        ));
        assert!(!exe_paths_match(
            r"C:\Windows\notepad.exe",
            r"D:\Program Files\Inkmark\inkmark.exe"
        ));
    }

    #[test]
    fn trash_path_is_double_nul_terminated_without_verbatim_prefix() {
        let w = double_nul_path(Path::new(r"\\?\C:\笔记/a.md"));
        assert_eq!(String::from_utf16(&w).unwrap(), "C:\\笔记\\a.md\0\0");
        let unc = double_nul_path(Path::new(r"\\?\UNC\server\share\a.md"));
        assert_eq!(String::from_utf16(&unc).unwrap(), "\\\\server\\share\\a.md\0\0");
        assert!(trash(Path::new("relative.md")).is_err());
    }

    #[test]
    fn set_window_placement_preserves_normal_rect_after_maximized_start_and_restore() {
        #[link(name = "user32")]
        unsafe extern "system" {
            fn CreateWindowExW(
                ex_style: u32,
                class_name: *const u16,
                window_name: *const u16,
                style: u32,
                x: i32,
                y: i32,
                w: i32,
                h: i32,
                parent: *mut c_void,
                menu: *mut c_void,
                instance: *mut c_void,
                param: *mut c_void,
            ) -> *mut c_void;
            fn DestroyWindow(hwnd: *mut c_void) -> i32;
            fn IsZoomed(hwnd: *mut c_void) -> i32;
            fn ShowWindow(hwnd: *mut c_void, cmd: i32) -> i32;
        }
        const WS_OVERLAPPEDWINDOW: u32 = 0x00CF_0000;
        const SW_RESTORE: i32 = 9;
        let cls = wide_z("STATIC");
        let title = wide_z("inkmark-placement-test");
        // 创建隐藏的非最大化窗口（900×620 @ 180,120），模拟启动时 visible(false)
        let hwnd = unsafe {
            CreateWindowExW(
                0,
                cls.as_ptr(),
                title.as_ptr(),
                WS_OVERLAPPEDWINDOW,
                180,
                120,
                900,
                620,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        assert!(!hwnd.is_null(), "创建测试窗口失败");
        assert!(apply_window_placement_hwnd(hwnd, true));
        assert_ne!(unsafe { IsZoomed(hwnd) }, 0, "启动后应处于最大化状态");

        // 模拟用户点击右上角“还原”按钮
        unsafe { ShowWindow(hwnd, SW_RESTORE) };
        assert_eq!(unsafe { IsZoomed(hwnd) }, 0, "还原后应退出最大化");
        let mut restored = Rect::default();
        assert_ne!(unsafe { GetWindowRect(hwnd, &mut restored) }, 0);
        unsafe { DestroyWindow(hwnd) };
        assert_eq!(
            (
                restored.left,
                restored.top,
                restored.right - restored.left,
                restored.bottom - restored.top
            ),
            (180, 120, 900, 620),
            "还原后必须精确回到最大化前的尺寸与位置"
        );
    }

    #[test]
    fn uxtheme_preferred_app_mode_resolves_and_switches() {
        assert!(apply_preferred_app_mode("dark"));
        assert!(apply_preferred_app_mode("light"));
        assert!(apply_preferred_app_mode("system"));
    }
}
