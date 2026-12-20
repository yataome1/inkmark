//! 中文应用菜单（FR-012、FR-015、FR-017）。
//!
//! 快捷键按“逻辑快捷键”书写（`Mod` 为 Windows 的 Ctrl / macOS 的 ⌘，见 `src/platform-keys.js`），
//! 按键统一由前端 `app.js` 的 KEYMAP 处理：
//! - Windows：WebView2 拥有焦点时注册的菜单快捷键不会触发（research.md R2），只以 `文字\t快捷键` 显示。
//! - macOS：设为真实快捷键，系统菜单栏才显示 ⌘ 符号；网页 preventDefault 的按键不会再触发菜单
//!   （specs/015 research.md R8），网页未处理的按键落到菜单，与点击菜单效果相同。
//!
//! 菜单 id 形如 `命令` 或 `命令:参数`，由 lib.rs 转为前端的 `command` 事件。
//!
//! 菜单栏只在启动时创建一次：替换菜单栏会让 Windows 先移除再加回菜单，窗口内容区随之跳动，
//! 之后的变化都由 `sync` 原地更新。

use serde::Deserialize;
use tauri::menu::{
    CheckMenuItemBuilder, Menu, MenuItemBuilder, MenuItemKind, PredefinedMenuItem, Submenu, SubmenuBuilder,
};
use tauri::{AppHandle, Runtime};

/// 随标签状态变化的菜单启用状态（specs/008 FR-823）。
#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TabMenu {
    has_doc: bool,
    any_dirty: bool,
    can_close_others: bool,
    can_reopen: bool,
    /// 当前标签是已保存的本地文件（非内置文档），可查看版本历史（specs/022 FR-2206）
    can_history: bool,
}

/// macOS 例外表，与 `src/platform-keys.js` 的 MAC 相同（test/shortcuts.test.js 检查）；键为规范写法
const MAC_KEYS: &[(&str, &str)] = &[
    ("Mod+H", "Alt+Mod+F"),
    ("Mod+Y", "Shift+Mod+Z"),
    ("Shift+Mod+1", "Ctrl+Mod+1"),
    ("Shift+Mod+2", "Ctrl+Mod+2"),
    ("Shift+Mod+3", "Ctrl+Mod+3"),
    ("Shift+Mod+Q", "Alt+Mod+Q"),
    ("Shift+Mod+`", "Ctrl+`"),
    ("Alt+Shift+5", "Ctrl+Shift+`"),
    ("F1", "Shift+Mod+/"),
    ("F11", "Ctrl+Mod+F"),
    ("F2", "Enter"),
    ("Delete", "Mod+Backspace"),
    ("Alt+1", "Ctrl+1"),
    ("Alt+2", "Ctrl+2"),
    ("Alt+3", "Ctrl+3"),
    ("Alt+4", "Ctrl+4"),
    ("Alt+5", "Ctrl+5"),
    ("Alt+6", "Ctrl+6"),
    ("Alt+7", "Ctrl+7"),
    ("Alt+8", "Ctrl+8"),
    ("Alt+9", "Ctrl+9"),
    ("Alt+C", "Alt+Mod+C"),
    ("Alt+W", "Alt+Mod+W"),
    ("Alt+R", "Alt+Mod+R"),
];

/// 修饰键按 Ctrl、Alt、Shift、Mod 排序
fn canonical(combo: &str) -> String {
    let mut parts: Vec<&str> = combo.split('+').collect();
    let key = parts.pop().unwrap_or_default();
    let mut out: Vec<&str> = ["Ctrl", "Alt", "Shift", "Mod"]
        .into_iter()
        .filter(|m| parts.contains(m))
        .collect();
    out.push(key);
    out.join("+")
}

/// macOS 菜单快捷键：先按例外表替换，再把 Mod 写成 Cmd（muda 的写法）
fn mac_accelerator(shortcut: &str) -> String {
    let c = canonical(shortcut);
    let mapped = MAC_KEYS.iter().find(|(k, _)| *k == c).map_or(c.as_str(), |(_, v)| v);
    mapped
        .split('+')
        .map(|p| if p == "Mod" { "Cmd" } else { p })
        .collect::<Vec<_>>()
        .join("+")
}

/// 平台：菜单结构、快捷键写法与访问键按平台不同。`spec` 以它为参数，两个平台的菜单都可在测试中生成。
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Os {
    Windows,
    Macos,
}

/// 编译平台
const OS: Os = if cfg!(target_os = "macos") {
    Os::Macos
} else {
    Os::Windows
};

/// 系统预置菜单项
#[derive(Clone, Copy, Debug)]
enum System {
    Cut,
    Copy,
    Paste,
    SelectAll,
    Hide,
    HideOthers,
    ShowAll,
    Minimize,
    Maximize,
}

/// 菜单结构（纯数据），由 `realize` 建成 tauri 菜单；文字与快捷键已按平台写好
enum Node {
    Menu {
        id: Option<&'static str>,
        title: String,
        items: Vec<Node>,
    },
    /// “最近打开”子菜单（动态，由 `sync` 填入）
    Recent,
    Item {
        id: String,
        text: String,
        /// macOS 的真实快捷键（muda 写法）；Windows 的快捷键只写在 `text` 中
        accel: Option<String>,
    },
    Check {
        id: String,
        text: String,
    },
    System(System, &'static str),
    Sep,
}

/// 菜单项：Windows 为 `文字\t快捷键`；macOS 设为真实快捷键（见文件头）
fn item(os: Os, id: &str, label: &str, shortcut: &str) -> Node {
    let (text, accel) = if shortcut.is_empty() {
        (label.to_string(), None)
    } else if os == Os::Macos {
        (label.to_string(), Some(mac_accelerator(shortcut)))
    } else {
        (format!("{label}\t{}", shortcut.replace("Mod", "Ctrl")), None)
    };
    Node::Item {
        id: id.to_string(),
        text,
        accel,
    }
}

fn check(id: &str, label: &str) -> Node {
    Node::Check {
        id: id.to_string(),
        text: label.to_string(),
    }
}

fn menu(id: Option<&'static str>, title: impl Into<String>, items: Vec<Node>) -> Node {
    Node::Menu {
        id,
        title: title.into(),
        items,
    }
}

/// 菜单标题：访问键 `(&F)` 只在 Windows 上加
fn title(os: Os, text: &str, key: char) -> String {
    if os == Os::Windows {
        format!("{text}(&{key})")
    } else {
        text.to_string()
    }
}

fn fill_recent<R: Runtime>(app: &AppHandle<R>, menu: &Submenu<R>, recent: &[String]) -> tauri::Result<()> {
    if recent.is_empty() {
        return menu.append(&MenuItemBuilder::new("（无）").enabled(false).build(app)?);
    }
    for p in recent {
        menu.append(&MenuItemBuilder::with_id(format!("open-path:{p}"), p).build(app)?)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItemBuilder::with_id("clear-recent", "清除最近打开").build(app)?)
}

/// 最近文件没有变化时不动子菜单。
fn sync_recent<R: Runtime>(app: &AppHandle<R>, menu: &Submenu<R>, recent: &[String]) -> tauri::Result<()> {
    let current: Vec<String> = menu
        .items()?
        .iter()
        .filter_map(|k| k.id().as_ref().strip_prefix("open-path:").map(String::from))
        .collect();
    if current == recent {
        return Ok(());
    }
    while !menu.items()?.is_empty() {
        menu.remove_at(0)?;
    }
    fill_recent(app, menu, recent)
}

fn flatten<R: Runtime>(items: Vec<MenuItemKind<R>>, out: &mut Vec<MenuItemKind<R>>) -> tauri::Result<()> {
    for kind in items {
        if let MenuItemKind::Submenu(s) = &kind {
            flatten(s.items()?, out)?;
        }
        out.push(kind);
    }
    Ok(())
}

/// 原地更新最近文件、收藏文字，以及各项的启用和勾选状态；状态未变的项不动。
pub fn sync<R: Runtime>(
    app: &AppHandle<R>,
    recent: &[String],
    theme: &str,
    (favorited, can_favorite): (bool, bool),
    tab: TabMenu,
    restore_tabs: bool,
) -> tauri::Result<()> {
    let Some(menu) = app.menu() else {
        return Ok(());
    };
    let enabled = |id: &str| match id {
        "save" | "save-as" | "import-images" | "close-tab" | "close-all" | "find" | "replace" | "replace-all"
        | "paste-plain" | "copy-rich" | "source-mode" | "menu-export" | "menu-paragraph" | "menu-format" => {
            Some(tab.has_doc)
        }
        "save-all" => Some(tab.any_dirty),
        "close-others" | "menu-tabs" => Some(tab.can_close_others),
        "reopen-tab" => Some(tab.can_reopen),
        "version-history" => Some(tab.can_history),
        "toggle-favorite-current" => Some(can_favorite),
        _ => None,
    };
    let mut all = Vec::new();
    flatten(menu.items()?, &mut all)?;
    for kind in &all {
        let id: &str = kind.id().as_ref();
        match kind {
            MenuItemKind::MenuItem(m) => {
                if let Some(on) = enabled(id).filter(|on| m.is_enabled().is_ok_and(|now| now != *on)) {
                    m.set_enabled(on)?;
                }
                if id == "toggle-favorite-current" {
                    let label = if favorited {
                        "取消收藏当前文件"
                    } else {
                        "收藏当前文件"
                    };
                    if m.text()? != label {
                        m.set_text(label)?;
                    }
                }
            }
            MenuItemKind::Submenu(m) => {
                if let Some(on) = enabled(id).filter(|on| m.is_enabled().is_ok_and(|now| now != *on)) {
                    m.set_enabled(on)?;
                }
                if id == "menu-recent" {
                    sync_recent(app, m, recent)?;
                }
            }
            MenuItemKind::Check(m) => {
                let checked = if id == "toggle-restore-tabs" {
                    restore_tabs
                } else {
                    id.strip_prefix("theme:") == Some(theme)
                };
                if m.is_checked()? != checked {
                    m.set_checked(checked)?;
                }
            }
            _ => {}
        }
    }
    Ok(())
}

/// 菜单结构（FR-2706）：顺序、分组、分隔线、子菜单与系统预置项
fn spec(os: Os) -> Vec<Node> {
    let mac = os == Os::Macos;
    let i = |id: &str, label: &str, shortcut: &str| item(os, id, label, shortcut);

    let mut file = vec![
        i("new", "新建", "Mod+N"),
        i("open", "打开…", "Mod+O"),
        i("open-folder", "打开文件夹…", "Mod+Shift+O"),
        i("quick-open", "快速打开…", "Mod+P"),
        Node::Recent,
        i("toggle-favorite-current", "收藏当前文件", ""),
        Node::Sep,
        i("image-folder", "图片文件夹…", ""),
        i("import-images", "收入图片文件夹", ""),
        Node::Sep,
        i("save", "保存", "Mod+S"),
        i("save-as", "另存为…", "Mod+Shift+S"),
        i("save-all", "全部保存", "Mod+Alt+S"),
        i("version-history", "版本历史…", ""),
        Node::Sep,
        i("close-tab", "关闭标签", "Mod+W"),
        i("close-others", "关闭其他标签", ""),
        i("close-all", "关闭全部标签", ""),
        i("reopen-tab", "重新打开关闭的标签", "Mod+Shift+T"),
        check("toggle-restore-tabs", "启动时恢复上次的标签"),
        Node::Sep,
        menu(
            Some("menu-export"),
            "导出",
            vec![
                i("export-html", "HTML…", ""),
                i("export-pdf", "PDF…", ""),
                i("export-share", "可分享副本…", ""),
            ],
        ),
    ];
    // macOS 的“设为默认 Markdown 编辑器”与“退出”在应用菜单中（FR-1505、FR-1901）
    if !mac {
        file.extend([
            Node::Sep,
            i("default-editor", "设为默认 Markdown 编辑器…", ""),
            Node::Sep,
            i("quit", "退出", ""),
        ]);
    }

    let mut edit = Vec::new();
    // macOS 菜单栏的撤销、重做：自定义项走前端命令，与编辑器撤销历史一致（plan 设计要点 2）
    if mac {
        edit.extend([i("undo", "撤销", "Mod+Z"), i("redo", "重做", "Mod+Y"), Node::Sep]);
    }
    edit.extend([
        Node::System(System::Cut, "剪切"),
        Node::System(System::Copy, "复制"),
        i("copy-rich", "复制为富文本", "Mod+Shift+C"),
        Node::System(System::Paste, "粘贴"),
        i("paste-plain", "粘贴为纯文本", "Mod+Shift+V"),
        Node::System(System::SelectAll, "全选"),
        Node::Sep,
        i("find", "查找", "Mod+F"),
        i("replace", "替换", "Mod+H"),
        i("replace-all", "全部替换", "Mod+Alt+Enter"),
        i("search-in-folder", "在文件夹中搜索", "Mod+Shift+F"),
    ]);

    let mut paragraph: Vec<Node> = (1..=6)
        .map(|n| i(&format!("heading:{n}"), &format!("{n} 级标题"), &format!("Mod+{n}")))
        .collect();
    paragraph.extend([
        i("paragraph", "段落", "Mod+0"),
        Node::Sep,
        i("table", "表格", "Mod+T"),
        i("code-block", "代码块", "Mod+Shift+K"),
        i("math-block", "公式块", "Mod+Shift+M"),
        Node::Sep,
        i("quote", "引用", "Mod+Shift+Q"),
        i("ordered-list", "有序列表", "Mod+Shift+["),
        i("list", "无序列表", "Mod+Shift+]"),
        i("check", "任务列表", "Mod+Shift+X"),
        Node::Sep,
        i("line", "水平分割线", "Mod+Shift+-"),
    ]);

    let format = vec![
        i("bold", "加粗", "Mod+B"),
        i("italic", "斜体", "Mod+I"),
        i("underline", "下划线", "Mod+U"),
        i("strike", "删除线", "Alt+Shift+5"),
        i("inline-code", "行内代码", "Mod+Shift+`"),
        i("link", "超链接", "Mod+K"),
    ];

    let mut tabs = vec![
        i("next-tab", "下一个标签", "Ctrl+Tab"),
        i("prev-tab", "上一个标签", "Ctrl+Shift+Tab"),
        i("move-tab:1", "向右移动标签", "Ctrl+Shift+PageDown"),
        i("move-tab:-1", "向左移动标签", "Ctrl+Shift+PageUp"),
        Node::Sep,
    ];
    tabs.extend((1..=8).map(|n| i(&format!("goto-tab:{n}"), &format!("第 {n} 个标签"), &format!("Alt+{n}"))));
    tabs.push(i("goto-tab:9", "最后一个标签", "Alt+9"));

    let view = vec![
        i("command-palette", "命令面板…", "Mod+Shift+P"),
        Node::Sep,
        i("source-mode", "源代码模式", "Mod+/"),
        Node::Sep,
        i("toggle-sidebar", "显示/隐藏侧边栏", "Mod+Shift+L"),
        i("sidebar-outline", "大纲", "Mod+Shift+1"),
        i("sidebar-favorites", "收藏", "Mod+Shift+2"),
        i("sidebar-files", "文件树", "Mod+Shift+3"),
        Node::Sep,
        i("focus-mode", "专注模式", "F8"),
        i("typewriter-mode", "打字机模式", "F9"),
        i("fullscreen", "全屏", "F11"),
        Node::Sep,
        menu(Some("menu-tabs"), "标签", tabs),
        Node::Sep,
        i("zoom-in", "放大", "Mod+="),
        i("zoom-out", "缩小", "Mod+-"),
        i("zoom-reset", "实际大小", "Mod+Shift+9"),
    ];

    let themes = [("system", "跟随系统"), ("light", "浅色"), ("dark", "深色")]
        .into_iter()
        .map(|(value, label)| check(&format!("theme:{value}"), label))
        .collect();

    let mut help = vec![
        i("open-bundled:guide", "使用指南", ""),
        i("open-bundled:demo", "Markdown 示例文档", ""),
        i("shortcuts", "键盘快捷键", "F1"),
        Node::Sep,
        i("link:changelog", "更新日志", ""),
        i("link:issues", "报告问题", ""),
        i("link:releases", "获取新版", ""),
        i("link:home", "项目主页", ""),
        Node::Sep,
        i("third-party", "第三方声明", ""),
    ];
    // macOS 的“关于”在应用菜单中（FR-1505）
    if !mac {
        help.push(i("about", "关于 Inkmark", ""));
    }

    let mut bar = Vec::new();
    if mac {
        bar.push(menu(
            None,
            "Inkmark",
            vec![
                i("about", "关于 Inkmark", ""),
                Node::Sep,
                i("default-editor", "设为默认 Markdown 编辑器…", ""),
                Node::Sep,
                Node::System(System::Hide, "隐藏 Inkmark"),
                Node::System(System::HideOthers, "隐藏其他"),
                Node::System(System::ShowAll, "全部显示"),
                Node::Sep,
                // 不用系统预置的“退出”：它直接结束进程，跳过未保存确认（宪章 IV）
                i("quit", "退出 Inkmark", "Mod+Q"),
            ],
        ));
    }
    bar.extend([
        menu(None, title(os, "文件", 'F'), file),
        menu(None, title(os, "编辑", 'E'), edit),
        menu(Some("menu-paragraph"), title(os, "段落", 'P'), paragraph),
        menu(Some("menu-format"), title(os, "格式", 'O'), format),
        menu(None, title(os, "视图", 'V'), view),
        menu(None, title(os, "主题", 'T'), themes),
    ]);
    if mac {
        bar.push(menu(
            None,
            "窗口",
            vec![
                Node::System(System::Minimize, "最小化"),
                Node::System(System::Maximize, "缩放"),
            ],
        ));
    }
    bar.push(menu(None, title(os, "帮助", 'H'), help));
    bar
}

/// 把 `Node` 建成 tauri 菜单项
fn realize<R: Runtime>(app: &AppHandle<R>, node: &Node) -> tauri::Result<MenuItemKind<R>> {
    Ok(match node {
        Node::Menu { id, title, items } => {
            let sub = match id {
                Some(id) => SubmenuBuilder::with_id(app, *id, title),
                None => SubmenuBuilder::new(app, title),
            }
            .build()?;
            for child in items {
                sub.append(&realize(app, child)?)?;
            }
            MenuItemKind::Submenu(sub)
        }
        Node::Recent => {
            let sub = SubmenuBuilder::with_id(app, "menu-recent", "最近打开").build()?;
            fill_recent(app, &sub, &[])?;
            MenuItemKind::Submenu(sub)
        }
        Node::Item { id, text, accel } => {
            let builder = MenuItemBuilder::with_id(id.as_str(), text);
            let builder = match accel {
                Some(a) => builder.accelerator(a),
                None => builder,
            };
            MenuItemKind::MenuItem(builder.build(app)?)
        }
        Node::Check { id, text } => MenuItemKind::Check(CheckMenuItemBuilder::with_id(id.as_str(), text).build(app)?),
        Node::System(kind, text) => {
            let text = Some(*text);
            MenuItemKind::Predefined(match kind {
                System::Cut => PredefinedMenuItem::cut(app, text)?,
                System::Copy => PredefinedMenuItem::copy(app, text)?,
                System::Paste => PredefinedMenuItem::paste(app, text)?,
                System::SelectAll => PredefinedMenuItem::select_all(app, text)?,
                System::Hide => PredefinedMenuItem::hide(app, text)?,
                System::HideOthers => PredefinedMenuItem::hide_others(app, text)?,
                System::ShowAll => PredefinedMenuItem::show_all(app, text)?,
                System::Minimize => PredefinedMenuItem::minimize(app, text)?,
                System::Maximize => PredefinedMenuItem::maximize(app, text)?,
            })
        }
        Node::Sep => MenuItemKind::Predefined(PredefinedMenuItem::separator(app)?),
    })
}

/// 启动时创建一次；状态由随后的 `sync` 填入。
pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let menu = Menu::new(app)?;
    for node in spec(OS) {
        menu.append(&realize(app, &node)?)?;
    }
    Ok(menu)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fmt::Write;

    /// 菜单快照：一行一项，子菜单缩进两格（specs/027 NFR-2701）
    fn render(nodes: &[Node], depth: usize, out: &mut String) {
        let pad = "  ".repeat(depth);
        for node in nodes {
            match node {
                Node::Menu { id, title, items } => {
                    let _ = writeln!(out, "{pad}menu {} {title:?}", id.unwrap_or("-"));
                    render(items, depth + 1, out);
                }
                Node::Recent => {
                    let _ = writeln!(out, "{pad}recent menu-recent \"最近打开\"");
                }
                Node::Item { id, text, accel } => {
                    let _ = write!(out, "{pad}item {id} {text:?}");
                    if let Some(a) = accel {
                        let _ = write!(out, " accel={a}");
                    }
                    out.push('\n');
                }
                Node::Check { id, text } => {
                    let _ = writeln!(out, "{pad}check {id} {text:?}");
                }
                Node::System(kind, text) => {
                    let _ = writeln!(out, "{pad}system {kind:?} {text:?}");
                }
                Node::Sep => {
                    let _ = writeln!(out, "{pad}---");
                }
            }
        }
    }

    /// 两个平台的菜单都与重构前生成的快照逐字相同；快照缺失时输出完整内容并失败。
    /// 设置环境变量 `INKMARK_UPDATE_SNAPSHOTS=1` 时改写快照（只在有意修改菜单时使用）。
    #[test]
    fn menu_matches_snapshots() {
        for (os, name) in [(Os::Windows, "windows"), (Os::Macos, "macos")] {
            let mut text = String::new();
            render(&spec(os), 0, &mut text);
            let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("src/snapshots/menu-{name}.txt"));
            if std::env::var_os("INKMARK_UPDATE_SNAPSHOTS").is_some() {
                std::fs::write(&path, &text).unwrap();
            }
            let Ok(saved) = std::fs::read_to_string(&path) else {
                panic!("缺少快照 {}，当前菜单：\n{text}", path.display());
            };
            assert_eq!(
                saved.replace("\r\n", "\n"),
                text,
                "{name} 菜单与快照 {} 不同",
                path.display()
            );
        }
    }

    #[test]
    fn mac_accelerator_maps_mod_and_exceptions() {
        assert_eq!(canonical("Mod+Shift+K"), "Shift+Mod+K");
        assert_eq!(mac_accelerator("Mod+Shift+K"), "Shift+Cmd+K");
        assert_eq!(mac_accelerator("Mod+H"), "Alt+Cmd+F");
        assert_eq!(mac_accelerator("Mod+Shift+1"), "Ctrl+Cmd+1");
        assert_eq!(mac_accelerator("Alt+9"), "Ctrl+9");
        assert_eq!(mac_accelerator("Ctrl+Tab"), "Ctrl+Tab");
        assert_eq!(mac_accelerator("F8"), "F8");
        assert_eq!(mac_accelerator("Mod+Alt+Enter"), "Alt+Cmd+Enter");
        assert_eq!(mac_accelerator("Alt+C"), "Alt+Cmd+C");
    }
}
