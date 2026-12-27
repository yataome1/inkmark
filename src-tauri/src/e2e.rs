//! 真实应用自动验收的控制接口（specs/033）。只在 `--features e2e` 的测试构建中编译，公开的安装包不含本模块（NFR-3301）。
//!
//! 仅 macOS：WKWebView 没有外部驱动。按键与鼠标以原生 NSEvent 投递，与真实操作走同一条路径（菜单快捷键、
//! 网页拦截、用户手势）；对话框直接读取并点击 NSAlert 的按钮。Windows 由 WebView2 自带的调试协议驱动，不需要本模块。
//!
//! 协议：127.0.0.1 上的 HTTP，`POST /`，JSON 请求 `{ "op": …, … }`，JSON 响应。端口取自 `INKMARK_E2E_PORT`，未设置则不启动。

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{Encoding, RefEncode, class, msg_send, sel};
use objc2_foundation::{NSArray, NSPoint, NSRect, NSString};
use serde_json::{Value, json};
use std::ffi::c_void;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewWindow};

type Obj = *mut AnyObject;
type Res = Result<Value, String>;

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGEventCreateScrollWheelEvent2(
        source: *mut c_void,
        units: u32,
        count: u32,
        w1: i32,
        w2: i32,
        w3: i32,
    ) -> CGEvent;
    fn CGEventSetLocation(event: CGEvent, at: NSPoint);
}
#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFRelease(cf: *const c_void);
}

/// 核心图形事件；类型编码须为 `^{__CGEvent=}`，否则 eventWithCGEvent: 的签名检查不通过
#[repr(C)]
struct CGEventRef([u8; 0]);
unsafe impl RefEncode for CGEventRef {
    const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("__CGEvent", &[]));
}
type CGEvent = *mut CGEventRef;

const TIMEOUT: Duration = Duration::from_secs(10);

thread_local! {
    static SAVED: std::cell::RefCell<Vec<Retained<AnyObject>>> = const { std::cell::RefCell::new(Vec::new()) };
}

pub fn start(app: &AppHandle) {
    let Some(port) = std::env::var("INKMARK_E2E_PORT")
        .ok()
        .and_then(|p| p.parse::<u16>().ok())
    else {
        return;
    };
    let app = app.clone();
    let listener = TcpListener::bind(("127.0.0.1", port)).expect("e2e: 端口被占用");
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let _ = serve(&app, stream);
        }
    });
}

fn serve(app: &AppHandle, mut stream: TcpStream) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let (mut len, mut from_page, mut line) = (0usize, false, String::new());
    loop {
        line.clear();
        if reader.read_line(&mut line)? == 0 || line.trim().is_empty() {
            break;
        }
        let lower = line.to_ascii_lowercase();
        if let Some(v) = lower.strip_prefix("content-length:") {
            len = v.trim().parse().unwrap_or(0);
        }
        // 浏览器页面发出的跨源请求都带 Origin，一律拒绝
        from_page |= lower.starts_with("origin:");
    }
    let mut body = vec![0; len];
    reader.read_exact(&mut body)?;
    let result = if from_page {
        Err("拒绝来自网页的请求".into())
    } else {
        serde_json::from_slice(&body)
            .map_err(|e| e.to_string())
            .and_then(|req| handle(app, &req))
    };
    let out = match result {
        Ok(v) => json!({ "ok": v }),
        Err(e) => json!({ "error": e }),
    }
    .to_string();
    write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{out}",
        out.len()
    )
}

/// 在主线程执行 f（参数为 NSWindow 与 WKWebView）并等待结果
fn on_main(win: &WebviewWindow, f: impl FnOnce(Obj, Obj) -> Res + Send + 'static) -> Res {
    let (tx, rx) = mpsc::channel();
    win.with_webview(move |w| {
        let _ = tx.send(f(w.ns_window().cast(), w.inner().cast()));
    })
    .map_err(|e| e.to_string())?;
    rx.recv_timeout(TIMEOUT).map_err(|_| "主线程无响应".to_string())?
}

fn handle(app: &AppHandle, req: &Value) -> Res {
    let win = app.get_webview_window("main").ok_or("没有主窗口")?;
    let text = |k: &str| req[k].as_str().unwrap_or_default().to_string();
    let num = |k: &str| req[k].as_f64().unwrap_or_default();
    match req["op"].as_str().unwrap_or_default() {
        "eval" => {
            let (tx, rx) = mpsc::channel();
            win.eval_with_callback(text("js"), move |r| {
                let _ = tx.send(r);
            })
            .map_err(|e| e.to_string())?;
            let raw = rx.recv_timeout(TIMEOUT).map_err(|_| "页面无响应".to_string())?;
            serde_json::from_str(&raw).map_err(|e| format!("{e}: {raw}"))
        }
        "activate" => on_main(&win, |w, _| unsafe {
            let app: Obj = msg_send![class!(NSApplication), sharedApplication];
            let _: () = msg_send![app, activateIgnoringOtherApps: true];
            let _: () = msg_send![w, makeKeyAndOrderFront: std::ptr::null::<AnyObject>()];
            Ok(Value::Null)
        }),
        "state" => on_main(&win, |w, view| unsafe {
            let app: Obj = msg_send![class!(NSApplication), sharedApplication];
            let (visible, key): (bool, bool) = (msg_send![w, isVisible], msg_send![w, isKeyWindow]);
            let active: bool = msg_send![app, isActive];
            let title: Retained<NSString> = msg_send![w, title];
            let bounds: NSRect = msg_send![view, bounds];
            Ok(
                json!({ "height": bounds.size.height, "visible": visible, "key": key, "active": active, "title": title.to_string() }),
            )
        }),
        "key" => {
            let (chars, plain) = (text("chars"), text("plain"));
            let (flags, code) = (num("flags") as usize, num("code") as u16);
            on_main(&win, move |w, _| unsafe {
                let app: Obj = msg_send![class!(NSApplication), sharedApplication];
                let n: isize = msg_send![w, windowNumber];
                let (c, p) = (NSString::from_str(&chars), NSString::from_str(&plain));
                for kind in [10usize, 11] {
                    let e: Obj = msg_send![class!(NSEvent), keyEventWithType: kind, location: NSPoint::new(0.0, 0.0),
                        modifierFlags: flags, timestamp: 0.0f64, windowNumber: n, context: std::ptr::null::<AnyObject>(),
                        characters: &*c, charactersIgnoringModifiers: &*p, isARepeat: false, keyCode: code];
                    let _: () = msg_send![app, postEvent: e, atStart: false];
                }
                Ok(Value::Null)
            })
        }
        "mouse" => {
            // kind：1 按下、2 松开、5 移动（NSEventType）
            let (x, y, kind) = (num("x"), num("y"), num("kind") as usize);
            on_main(&win, move |w, view| unsafe {
                let app: Obj = msg_send![class!(NSApplication), sharedApplication];
                let n: isize = msg_send![w, windowNumber];
                let at: NSPoint =
                    msg_send![view, convertPoint: NSPoint::new(x, y), toView: std::ptr::null::<AnyObject>()];
                let clicks = isize::from(kind != 5);
                let e: Obj = msg_send![class!(NSEvent), mouseEventWithType: kind, location: at, modifierFlags: 0usize,
                    timestamp: 0.0f64, windowNumber: n, context: std::ptr::null::<AnyObject>(), eventNumber: 0isize,
                    clickCount: clicks, pressure: if kind == 1 { 1.0f32 } else { 0.0f32 }];
                // 系统只在真实指针位于窗口内时才派发移动事件，因此直接交给网页视图登记的接收者
                if kind == 5 {
                    let areas: Obj = msg_send![view, trackingAreas];
                    let count: usize = msg_send![areas, count];
                    for i in 0..count {
                        let area: Obj = msg_send![areas, objectAtIndex: i];
                        let owner: Obj = msg_send![area, owner];
                        if !owner.is_null() && msg_send![owner, respondsToSelector: sel!(mouseMoved:)] {
                            let _: () = msg_send![owner, mouseMoved: e];
                            return Ok(Value::Null);
                        }
                    }
                    return Err("网页视图没有鼠标接收者".into());
                } else {
                    let _: () = msg_send![app, postEvent: e, atStart: false];
                }
                Ok(Value::Null)
            })
        }
        // 滚轮：由核心图形事件转换，按像素滚动（dy > 0 为向下）
        "wheel" => {
            let (x, y, dy) = (num("x"), num("y"), num("dy") as i32);
            on_main(&win, move |w, view| unsafe {
                let at: NSPoint =
                    msg_send![view, convertPoint: NSPoint::new(x, y), toView: std::ptr::null::<AnyObject>()];
                let frame: NSRect = msg_send![w, frame];
                let screens: Obj = msg_send![class!(NSScreen), screens];
                let first: Obj = msg_send![screens, objectAtIndex: 0usize];
                let screen: NSRect = msg_send![first, frame];
                // 核心图形的坐标以主屏幕左上角为原点
                let point = NSPoint::new(frame.origin.x + at.x, screen.size.height - (frame.origin.y + at.y));
                let cg = CGEventCreateScrollWheelEvent2(std::ptr::null_mut(), 0, 1, -dy, 0, 0);
                CGEventSetLocation(cg, point);
                let e: Obj = msg_send![class!(NSEvent), eventWithCGEvent: cg];
                let _: () = msg_send![view, scrollWheel: e];
                CFRelease(cg.cast());
                Ok(Value::Null)
            })
        }
        // 网页视图的截图：不需要屏幕录制权限；系统对话框不在其中，由 dialog 以文字给出
        "screenshot" => {
            let out = text("path");
            let (tx, rx) = mpsc::channel();
            on_main(&win, move |_, view| unsafe {
                let done = block2::RcBlock::new(move |image: Obj, _error: Obj| {
                    let mut ok = false;
                    if !image.is_null() {
                        let tiff: Obj = msg_send![image, TIFFRepresentation];
                        let rep: Obj = msg_send![class!(NSBitmapImageRep), imageRepWithData: tiff];
                        let none: Obj = msg_send![class!(NSDictionary), dictionary];
                        let png: Obj = msg_send![rep, representationUsingType: 4usize, properties: none];
                        ok = msg_send![png, writeToFile: &*NSString::from_str(&out), atomically: true];
                    }
                    let _ = tx.send(ok);
                });
                let _: () = msg_send![view, takeSnapshotWithConfiguration: std::ptr::null::<AnyObject>(), completionHandler: &*done];
                Ok(Value::Null)
            })?;
            rx.recv_timeout(TIMEOUT).map(Value::from).map_err(|_| "截图超时".into())
        }
        // 文件选择对话框由系统的另一个进程绘制，读不到按钮：经面板自身的接口设置路径并确认
        "panel" => {
            let (dir, name) = (text("dir"), text("name"));
            let confirm = req["confirm"].as_bool().unwrap_or(false);
            on_main(&win, move |w, _| unsafe {
                let panel = dialog(w).ok_or("没有对话框")?;
                let is_panel: bool = msg_send![panel, isKindOfClass: class!(NSSavePanel)];
                if !is_panel {
                    return Err("不是文件选择对话框".into());
                }
                if confirm {
                    // `ok:` 没有实现，只能像用户一样按回车；按键须在面板成为当前窗口后才会转给系统进程
                    let app: Obj = msg_send![class!(NSApplication), sharedApplication];
                    let _: () = msg_send![app, activateIgnoringOtherApps: true];
                    let _: () = msg_send![panel, makeKeyWindow];
                    let n: isize = msg_send![panel, windowNumber];
                    let cr = NSString::from_str("\r");
                    for kind in [10usize, 11] {
                        let e: Obj = msg_send![class!(NSEvent), keyEventWithType: kind, location: NSPoint::new(0.0, 0.0),
                            modifierFlags: 0usize, timestamp: 0.0f64, windowNumber: n, context: std::ptr::null::<AnyObject>(),
                            characters: &*cr, charactersIgnoringModifiers: &*cr, isARepeat: false, keyCode: 36u16];
                        let _: () = msg_send![app, postEvent: e, atStart: false];
                    }
                    let (key, active): (bool, bool) = (msg_send![panel, isKeyWindow], msg_send![app, isActive]);
                    return Ok(json!({ "key": key, "active": active }));
                }
                let url: Obj = msg_send![class!(NSURL), fileURLWithPath: &*NSString::from_str(&dir), isDirectory: true];
                let _: () = msg_send![panel, setDirectoryURL: url];
                if !name.is_empty() {
                    let _: () = msg_send![panel, setNameFieldStringValue: &*NSString::from_str(&name)];
                }
                Ok(Value::Null)
            })
        }
        // 当前是否为文件选择对话框，以及它指向的位置
        "panel-state" => on_main(&win, |w, _| unsafe {
            let Some(panel) = dialog(w) else {
                return Ok(Value::Null);
            };
            let is_panel: bool = msg_send![panel, isKindOfClass: class!(NSSavePanel)];
            if !is_panel {
                return Ok(Value::Null);
            }
            let path = |url: Obj| {
                if url.is_null() {
                    return String::new();
                }
                let p: Retained<NSString> = msg_send![url, path];
                p.to_string()
            };
            Ok(json!({ "dir": path(msg_send![panel, directoryURL]), "url": path(msg_send![panel, URL]) }))
        }),
        // 点标题栏关闭按钮
        "close" => on_main(&win, |w, _| unsafe {
            let _: () = msg_send![w, performClose: std::ptr::null::<AnyObject>()];
            Ok(Value::Null)
        }),
        "dialog" => on_main(&win, |w, _| unsafe {
            Ok(dialog(w).map_or(Value::Null, |d| describe(d)))
        }),
        "press" => {
            let label = text("label");
            on_main(&win, move |w, _| unsafe {
                let sheet = dialog(w).ok_or("没有对话框")?;
                let root: Obj = msg_send![sheet, contentView];
                let (mut texts, mut buttons) = (Vec::new(), Vec::new());
                walk(root, &mut texts, &mut buttons);
                let (_, b) = buttons
                    .iter()
                    .find(|(t, _)| *t == label)
                    .ok_or_else(|| format!("对话框中没有按钮“{label}”"))?;
                let _: () = msg_send![*b, performClick: std::ptr::null::<AnyObject>()];
                Ok(Value::Null)
            })
        }
        "pasteboard" => {
            let out = text("png");
            on_main(&win, move |_, _| unsafe {
                let pb: Obj = msg_send![class!(NSPasteboard), generalPasteboard];
                let count: isize = msg_send![pb, changeCount];
                let data: Obj = msg_send![pb, dataForType: &*NSString::from_str("public.png")];
                let mut size = 0usize;
                if !data.is_null() {
                    size = msg_send![data, length];
                    let _: bool = msg_send![data, writeToFile: &*NSString::from_str(&out), atomically: true];
                }
                Ok(json!({ "count": count, "png": size }))
            })
        }
        // 写入剪贴板：{ "类型": "文字" }，如 public.html 与 public.utf8-plain-text
        "pasteboard-write" => {
            let items: Vec<(String, String)> = req["items"]
                .as_object()
                .ok_or("缺少 items")?
                .iter()
                .map(|(k, v)| (k.clone(), v.as_str().unwrap_or_default().to_string()))
                .collect();
            on_main(&win, move |_, _| unsafe {
                let pb: Obj = msg_send![class!(NSPasteboard), generalPasteboard];
                let _: isize = msg_send![pb, clearContents];
                for (t, v) in &items {
                    let _: bool = msg_send![pb, setString: &*NSString::from_str(v), forType: &*NSString::from_str(t)];
                }
                Ok(Value::Null)
            })
        }
        // 剪贴板是全系统共用的：场景开始前保存全部内容并清空，结束后放回（FR-3303）
        "pasteboard-save" => on_main(&win, |_, _| unsafe {
            let pb: Obj = msg_send![class!(NSPasteboard), generalPasteboard];
            let items: Obj = msg_send![pb, pasteboardItems];
            let n: usize = if items.is_null() { 0 } else { msg_send![items, count] };
            let mut kept = Vec::new();
            for i in 0..n {
                let item: Obj = msg_send![items, objectAtIndex: i];
                let copy: Retained<AnyObject> = msg_send![class!(NSPasteboardItem), new];
                let types: Obj = msg_send![item, types];
                let m: usize = msg_send![types, count];
                for j in 0..m {
                    let t: Obj = msg_send![types, objectAtIndex: j];
                    let data: Obj = msg_send![item, dataForType: t];
                    if !data.is_null() {
                        let _: bool = msg_send![&*copy, setData: data, forType: t];
                    }
                }
                kept.push(copy);
            }
            let _: isize = msg_send![pb, clearContents];
            SAVED.with(|s| *s.borrow_mut() = kept);
            Ok(json!(n))
        }),
        "pasteboard-restore" => on_main(&win, |_, _| unsafe {
            let pb: Obj = msg_send![class!(NSPasteboard), generalPasteboard];
            let _: isize = msg_send![pb, clearContents];
            let kept = SAVED.with(|s| std::mem::take(&mut *s.borrow_mut()));
            if !kept.is_empty() {
                let list = NSArray::from_retained_slice(&kept);
                let _: bool = msg_send![pb, writeObjects: &*list];
            }
            Ok(json!(kept.len()))
        }),
        op => Err(format!("未知操作：{op}")),
    }
}

/// 依附在主窗口上的对话框；没有则取其他可见的提示窗口
unsafe fn dialog(w: Obj) -> Option<Obj> {
    unsafe {
        let sheet: Obj = msg_send![w, attachedSheet];
        if !sheet.is_null() {
            return Some(sheet);
        }
        let app: Obj = msg_send![class!(NSApplication), sharedApplication];
        let modal: Obj = msg_send![app, modalWindow];
        (!modal.is_null()).then_some(modal)
    }
}

unsafe fn describe(sheet: Obj) -> Value {
    unsafe {
        let root: Obj = msg_send![sheet, contentView];
        let (mut texts, mut buttons) = (Vec::new(), Vec::new());
        walk(root, &mut texts, &mut buttons);
        json!({ "texts": texts, "buttons": buttons.iter().map(|(t, _)| t).collect::<Vec<_>>() })
    }
}

/// 收集视图树中的文字与按钮
unsafe fn walk(view: Obj, texts: &mut Vec<String>, buttons: &mut Vec<(String, Obj)>) {
    unsafe {
        let hidden: bool = msg_send![view, isHidden];
        if hidden {
            return;
        }
        let is_button: bool = msg_send![view, isKindOfClass: class!(NSButton)];
        let is_field: bool = msg_send![view, isKindOfClass: class!(NSTextField)];
        if is_button {
            let t: Retained<NSString> = msg_send![view, title];
            buttons.push((t.to_string(), view));
        } else if is_field {
            let t: Retained<NSString> = msg_send![view, stringValue];
            if !t.to_string().is_empty() {
                texts.push(t.to_string());
            }
        }
        let subs: Obj = msg_send![view, subviews];
        let n: usize = msg_send![subs, count];
        for i in 0..n {
            let v: Obj = msg_send![subs, objectAtIndex: i];
            walk(v, texts, buttons);
        }
    }
}
