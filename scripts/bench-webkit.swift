// macOS 自动性能测量（specs/025 NFR-2502）：在系统 WebKit（WKWebView）中加载 src/，与 Tauri 一样经自定义协议提供文件；
// window.__TAURI__ 以内存桩代替（不经过 Rust 后端与 IPC），打开基准文档后执行 scripts/bench-probe.js，结果以 JSON 打印。
// 用法：swift scripts/bench-webkit.swift <基准文档> [--source] [--verify] [--count N] [--out result.json]
// --verify 打开增量渲染对拍（LivePreview.verifyIncremental），结果中的 verify 为比较次数与不一致次数，此时耗时无参考意义。
// 需先执行 npm run vendor 与 node scripts/bench-docs.mjs。不打包进安装包。
import AppKit
import WebKit

let args = CommandLine.arguments
guard args.count >= 2 else {
  FileHandle.standardError.write("用法：swift scripts/bench-webkit.swift <基准文档> [--source] [--count N] [--out result.json]\n".data(using: .utf8)!)
  exit(2)
}
let benchPath = URL(fileURLWithPath: args[1]).standardizedFileURL.path
func option(_ name: String) -> String? {
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}
let count = Int(option("--count") ?? "300") ?? 300
let outPath = option("--out")
let sourceMode = args.contains("--source")
let verifyMode = args.contains("--verify")
let scriptDir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let srcDir = ProcessInfo.processInfo.environment["BENCH_SRC"].map { URL(fileURLWithPath: $0) }
  ?? scriptDir.deletingLastPathComponent().appendingPathComponent("src")

let mime = ["html": "text/html", "js": "text/javascript", "css": "text/css", "svg": "image/svg+xml", "woff2": "font/woff2",
            "md": "text/markdown", "json": "application/json", "png": "image/png"]

/// inkmark://localhost/<文件> 取自 src/；/__file?<绝对路径> 读取被打开的文档（代替 read_file）
final class Scheme: NSObject, WKURLSchemeHandler {
  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    let url = task.request.url!
    let file: URL
    if url.path == "/__file", let q = url.query?.removingPercentEncoding {
      file = URL(fileURLWithPath: q)
    } else {
      file = srcDir.appendingPathComponent(url.path == "/" ? "index.html" : String(url.path.dropFirst()))
    }
    guard let data = try? Data(contentsOf: file) else {
      task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: nil, headerFields: [:])!)
      task.didFinish()
      return
    }
    let type = mime[file.pathExtension] ?? "application/octet-stream"
    task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil,
                                    headerFields: ["Content-Type": "\(type); charset=utf-8", "Content-Length": "\(data.count)"])!)
    task.didReceive(data)
    task.didFinish()
  }
  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

let stub = """
(() => {
  const settings = { theme: 'system', recent: [], sidebar: { visible: true, tab: 'outline', width: 260 }, folder: null, favorites: [],
    tabs: { paths: [], active: 0 }, restoreTabs: false, imageFolder: null, zoom: 1,
    find: { caseSensitive: false, wholeWord: false, regex: false } };
  const handlers = {
    get_settings: () => settings,
    set_settings: ({ patch }) => Object.assign(settings, patch),
    app_ready: () => ({ files: [], os: 'macos' }),
    read_file: async ({ path }) => {
      const r = await fetch('/__file?' + encodeURIComponent(path));
      if (!r.ok) throw new Error('not found');
      return { path, content: await r.text() };
    },
    recovery_list: () => [],
    path_info: ({ paths }) => paths.map(() => ({ exists: true, dir: false })),
    history_list: () => [],
  };
  const invoke = async (cmd, a) => (cmd in handlers ? handlers[cmd](a || {}) : null);
  const any = () => new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? undefined : any()), apply: () => Promise.resolve(null) });
  window.__TAURI__ = {
    core: { invoke, convertFileSrc: (p) => 'inkmark://localhost/__file?' + encodeURIComponent(p) },
    window: { getCurrentWindow: () => any() },
    webview: { getCurrentWebview: () => any() },
    event: { listen: async () => () => {} },
    dialog: any(),
    opener: any(),
  };
  window.__inkmarkBenchAuto = true;
})();
"""

final class Delegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandler {
  var window: NSWindow!
  var web: WKWebView!
  let scheme = Scheme()

  func applicationDidFinishLaunching(_ note: Notification) {
    let config = WKWebViewConfiguration()
    config.setURLSchemeHandler(scheme, forURLScheme: "inkmark")
    config.userContentController.addUserScript(WKUserScript(source: stub, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    config.userContentController.add(self, name: "bench")
    web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 860), configuration: config)
    web.navigationDelegate = self
    window = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
    window.title = "Inkmark bench"
    window.contentView = web
    window.center()
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    web.load(URLRequest(url: URL(string: "inkmark://localhost/index.html")!))
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    let probePath = ProcessInfo.processInfo.environment["BENCH_PROBE"].map { URL(fileURLWithPath: $0) }
      ?? scriptDir.appendingPathComponent("bench-probe.js")
    let probe = try! String(contentsOf: probePath, encoding: .utf8)
    let pathJSON = String(data: try! JSONSerialization.data(withJSONObject: [benchPath]), encoding: .utf8)!
    let run = """
    \(probe)
    ;(async () => {
      try {
        await new Promise((r) => setTimeout(r, 1000));
        const path = \(pathJSON)[0];
        let r;
        if (\(sourceMode)) {
          await openPath(path);
          if (!editor.isSource()) toggleSourceMode();
          r = await InkmarkBench.run({ count: \(count) });
        } else {
          r = await InkmarkBench.run({ path, count: \(count), verify: \(verifyMode) });
        }
        r.worker = typeof Worker === 'function';
        webkit.messageHandlers.bench.postMessage(JSON.stringify(r));
      } catch (e) {
        webkit.messageHandlers.bench.postMessage(JSON.stringify({ error: String(e && e.stack || e) }));
      }
    })();
    undefined;
    """
    webView.evaluateJavaScript(run) { _, err in
      if let err = err { print("evaluate error: \(err)") }
    }
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    let text = message.body as? String ?? "\(message.body)"
    print(text)
    if let out = outPath { try? text.write(toFile: out, atomically: true, encoding: .utf8) }
    exit(0)
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = Delegate()
app.delegate = delegate
app.run()
