//! 中文应用菜单（FR-012、FR-015、FR-017）。
//!
//! 菜单项的文字、逻辑快捷键（`Mod` 为 Windows 的 Ctrl / macOS 的 ⌘）与 macOS 例外只在命令登记表
//! `src/commands.json` 中登记（specs/027），本文件只编排菜单结构并按 id 引用。按键统一由前端按登记表处理：
//! - Windows：WebView2 拥有焦点时注册的菜单快捷键不会触发（research.md R2），只以 `文字\t快捷键` 显示。
//! - macOS：设为真实快捷键，系统菜单栏才显示 ⌘ 符号；网页 preventDefault 的按键不会再触发菜单
//!   （specs/015 research.md R8），网页未处理的按键落到菜单，与点击菜单效果相同。
//!
//! 菜单 id 形如 `命令` 或 `命令:参数`，由 lib.rs 转为前端的 `command` 事件。
//!
//! 菜单栏只在启动时创建一次：替换菜单栏会让 Windows 先移除再加回菜单，窗口内容区随之跳动，
//! 之后的变化都由 `sync` 原地更新。

use crate::registry::{self, Command};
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

/// macOS 菜单快捷键：有例外按键时用例外，再把 Mod 写成 Cmd（muda 的写法）
fn mac_accelerator(shortcut: &str, exception: Option<&str>) -> String {
    canonical(exception.unwrap_or(shortcut))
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

/// 登记表中的命令；menu.rs 只引用已登记的 id（test/registry.test.js 检查）
fn command<'a>(commands: &'a [Command], os: Os, id: &str) -> &'a Command {
    registry::find(commands, id, os == Os::Macos).unwrap_or_else(|| panic!("menu.rs 引用了未登记的命令 {id}"))
}

/// 当前平台的菜单文字
fn label_of(id: &str) -> &'static str {
    &command(registry::commands(), OS, id).label
}

/// 菜单项：文字与快捷键取自登记表（FR-2702）。Windows 为 `文字\t快捷键`；macOS 设为真实快捷键（见文件头）
fn item(commands: &[Command], os: Os, id: &str) -> Node {
    let c = command(commands, os, id);
    let label = &c.label;
    let (text, accel) = match c.keys.first() {
        None => (label.clone(), None),
        Some(shortcut) if os == Os::Macos => {
            let exception = c.mac.first().and_then(Option::as_deref);
            (label.clone(), Some(mac_accelerator(shortcut, exception)))
        }
        Some(shortcut) => (format!("{label}\t{}", shortcut.replace("Mod", "Ctrl")), None),
    };
    Node::Item {
        id: id.to_string(),
        text,
        accel,
    }
}

fn check(commands: &[Command], os: Os, id: &str) -> Node {
    Node::Check {
        id: id.to_string(),
        text: command(commands, os, id).label.clone(),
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
    menu.append(&MenuItemBuilder::with_id("clear-recent", label_of("clear-recent")).build(app)?)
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
                    // “取消收藏”为动态文字，不在登记表中（specs/027 plan 设计要点 3）
                    let label = if favorited {
                        "取消收藏当前文件"
                    } else {
                        label_of("toggle-favorite-current")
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
fn spec(commands: &[Command], os: Os) -> Vec<Node> {
    let mac = os == Os::Macos;
    let i = |id: &str| item(commands, os, id);
    let check = |id: &str| check(commands, os, id);

    let mut file = vec![
        i("new"),
        i("open"),
        i("open-folder"),
        i("quick-open"),
        Node::Recent,
        i("toggle-favorite-current"),
        Node::Sep,
        i("image-folder"),
        i("import-images"),
        Node::Sep,
        i("save"),
        i("save-as"),
        i("save-all"),
        i("version-history"),
        Node::Sep,
        i("close-tab"),
        i("close-others"),
        i("close-all"),
        i("reopen-tab"),
        check("toggle-restore-tabs"),
        Node::Sep,
        menu(
            Some("menu-export"),
            "导出",
            vec![i("export-html"), i("export-pdf"), i("export-share")],
        ),
    ];
    // macOS 的“设为默认 Markdown 编辑器”与“退出”在应用菜单中（FR-1505、FR-1901）
    if !mac {
        file.extend([Node::Sep, i("default-editor"), Node::Sep, i("quit")]);
    }

    let mut edit = Vec::new();
    // macOS 菜单栏的撤销、重做：自定义项走前端命令，与编辑器撤销历史一致（plan 设计要点 2）
    if mac {
        edit.extend([i("undo"), i("redo"), Node::Sep]);
    }
    edit.extend([
        Node::System(System::Cut, "剪切"),
        Node::System(System::Copy, "复制"),
        i("copy-rich"),
        Node::System(System::Paste, "粘贴"),
        i("paste-plain"),
        Node::System(System::SelectAll, "全选"),
        Node::Sep,
        i("find"),
        i("replace"),
        i("replace-all"),
        i("search-in-folder"),
    ]);

    let mut paragraph: Vec<Node> = (1..=6).map(|n| i(&format!("heading:{n}"))).collect();
    paragraph.extend([
        i("paragraph"),
        Node::Sep,
        i("table"),
        i("code-block"),
        i("math-block"),
        Node::Sep,
        i("quote"),
        i("ordered-list"),
        i("list"),
        i("check"),
        Node::Sep,
        i("line"),
    ]);

    let format = vec![
        i("bold"),
        i("italic"),
        i("underline"),
        i("strike"),
        i("inline-code"),
        i("link"),
    ];

    let mut tabs = vec![
        i("next-tab"),
        i("prev-tab"),
        i("move-tab:1"),
        i("move-tab:-1"),
        Node::Sep,
    ];
    tabs.extend((1..=8).map(|n| i(&format!("goto-tab:{n}"))));
    tabs.push(i("goto-tab:9"));

    let view = vec![
        i("command-palette"),
        Node::Sep,
        i("source-mode"),
        Node::Sep,
        i("toggle-sidebar"),
        i("sidebar-files"),
        i("sidebar-favorites"),
        i("sidebar-outline"),
        Node::Sep,
        i("focus-mode"),
        i("typewriter-mode"),
        i("fullscreen"),
        Node::Sep,
        menu(Some("menu-tabs"), "标签", tabs),
        Node::Sep,
        i("zoom-in"),
        i("zoom-out"),
        i("zoom-reset"),
    ];

    let themes = ["system", "light", "dark"]
        .into_iter()
        .map(|value| check(&format!("theme:{value}")))
        .collect();

    let mut help = vec![
        i("open-bundled:guide"),
        i("open-bundled:demo"),
        i("shortcuts"),
        Node::Sep,
        i("link:changelog"),
        i("link:issues"),
        i("link:releases"),
        i("link:home"),
        Node::Sep,
        i("third-party"),
    ];
    // macOS 的“关于”在应用菜单中（FR-1505）
    if !mac {
        help.push(i("about"));
    }

    let mut bar = Vec::new();
    if mac {
        bar.push(menu(
            None,
            "Inkmark",
            vec![
                i("about"),
                Node::Sep,
                i("default-editor"),
                Node::Sep,
                Node::System(System::Hide, "隐藏 Inkmark"),
                Node::System(System::HideOthers, "隐藏其他"),
                Node::System(System::ShowAll, "全部显示"),
                Node::Sep,
                // 不用系统预置的“退出”：它直接结束进程，跳过未保存确认（宪章 IV）
                i("quit"),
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
    for node in spec(registry::commands(), OS) {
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
            render(&spec(registry::commands(), os), 0, &mut text);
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

    /// 前端已处理全部快捷键；Windows 菜单若再注册，一次按键会执行两次（specs/033）
    #[test]
    fn windows_menu_registers_no_accelerators() {
        let mut text = String::new();
        render(&spec(registry::commands(), Os::Windows), 0, &mut text);
        assert!(!text.contains(" accel="), "{text}");
    }

    #[test]
    fn mac_accelerator_maps_mod_and_exceptions() {
        assert_eq!(canonical("Mod+Shift+K"), "Shift+Mod+K");
        assert_eq!(mac_accelerator("Mod+Shift+K", None), "Shift+Cmd+K");
        assert_eq!(mac_accelerator("Mod+H", Some("Alt+Mod+F")), "Alt+Cmd+F");
        assert_eq!(mac_accelerator("Alt+9", Some("Ctrl+9")), "Ctrl+9");
        assert_eq!(mac_accelerator("Ctrl+Tab", None), "Ctrl+Tab");
        assert_eq!(mac_accelerator("F8", None), "F8");
        assert_eq!(mac_accelerator("Mod+Alt+Enter", None), "Alt+Cmd+Enter");
        assert_eq!(mac_accelerator("Mod+Q", None), "Cmd+Q");
    }

    /// 按平台比较菜单中的命令 id 与登记表中适用于该平台、有 `menu` 的记录，返回差异
    fn menu_id_mismatches(commands: &[Command], os: Os) -> Vec<String> {
        fn collect(nodes: &[Node], out: &mut std::collections::BTreeSet<String>) {
            for node in nodes {
                match node {
                    Node::Menu { items, .. } => collect(items, out),
                    // “清除最近打开”在动态子菜单中，由 fill_recent 按 id 引用
                    Node::Recent => {
                        out.insert("clear-recent".to_string());
                    }
                    Node::Item { id, .. } | Node::Check { id, .. } => {
                        out.insert(id.clone());
                    }
                    Node::System(..) | Node::Sep => {}
                }
            }
        }
        let mut in_menu = std::collections::BTreeSet::new();
        collect(&spec(commands, os), &mut in_menu);
        let os_name = if os == Os::Macos { "macos" } else { "windows" };
        let registered: std::collections::BTreeSet<String> = commands
            .iter()
            .filter(|c| c.menu.is_some() && c.os.as_deref().is_none_or(|o| o == os_name))
            .map(|c| c.id.clone())
            .collect();
        let mut out: Vec<String> = registered
            .difference(&in_menu)
            .map(|id| format!("{os_name}：{id} 登记了 menu 但该平台菜单中没有"))
            .collect();
        out.extend(
            in_menu
                .difference(&registered)
                .map(|id| format!("{os_name}：菜单中的 {id} 未在该平台登记")),
        );
        out
    }

    /// FR-2705：两个平台的菜单项都来自登记表，登记表中该平台有 menu 的记录都在菜单中
    #[test]
    fn menu_ids_match_registry_per_platform() {
        for os in [Os::Windows, Os::Macos] {
            assert_eq!(menu_id_mismatches(registry::commands(), os), Vec::<String>::new());
        }
        // 只在 macOS 菜单中的“撤销”去掉 os 后，Windows 上缺少该项
        let json = include_str!("../../src/commands.json").replacen(
            r#""keys": ["Mod+Z"], "scope": "editor", "os": "macos""#,
            r#""keys": ["Mod+Z"], "scope": "editor""#,
            1,
        );
        let commands = registry::parse(&json).unwrap();
        assert_eq!(
            menu_id_mismatches(&commands, Os::Windows),
            ["windows：undo 登记了 menu 但该平台菜单中没有"]
        );
        assert!(menu_id_mismatches(&commands, Os::Macos).is_empty());
    }

    /// SC-001：登记表新增一条带快捷键与 macOS 例外的命令，menu.rs 只需按 id 引用，两平台文字与快捷键正确
    #[test]
    fn new_command_needs_only_registry_entry() {
        let json = include_str!("../../src/commands.json").replacen(
            "\"commands\": [",
            r#""commands": [{ "id": "demo", "label": "演示", "menu": "视图", "keys": ["Mod+Shift+J"], "mac": ["Ctrl+Mod+J"] },"#,
            1,
        );
        let commands = registry::parse(&json).unwrap();
        let text = |os| {
            let mut out = String::new();
            render(&[item(&commands, os, "demo")], 0, &mut out);
            out
        };
        assert_eq!(text(Os::Windows), "item demo \"演示\\tCtrl+Shift+J\"\n");
        assert_eq!(text(Os::Macos), "item demo \"演示\" accel=Ctrl+Cmd+J\n");
    }
}
