//! 命令登记表（specs/027 FR-2702）：编译时嵌入 `src/commands.json`（与前端读取的是同一个文件），
//! 菜单按 id 取文字、快捷键与 macOS 例外。字段说明见 specs/027 plan 设计要点 1；检查在 test/registry.test.js。

use serde::Deserialize;
use std::sync::OnceLock;

const SOURCE: &str = include_str!("../../src/commands.json");

/// 一条命令（`each` 已展开）；只取菜单用到的字段
#[derive(Clone, Debug, Deserialize)]
pub struct Command {
    pub id: String,
    pub label: String,
    /// 逻辑快捷键，第一个用于菜单显示
    #[serde(default)]
    pub keys: Vec<String>,
    /// 与 `keys` 一一对应的 macOS 例外按键
    #[serde(default)]
    pub mac: Vec<Option<String>>,
    /// 所属菜单的显示路径；没有时不在菜单中
    pub menu: Option<String>,
    /// 只在某平台存在：`windows` / `macos`
    pub os: Option<String>,
    each: Option<[u32; 2]>,
}

#[derive(Deserialize)]
struct Table {
    commands: Vec<Command>,
}

/// 解析登记表并展开 `each`（`{n}` 依次替换）
pub fn parse(json: &str) -> serde_json::Result<Vec<Command>> {
    let table: Table = serde_json::from_str(json)?;
    let mut out = Vec::new();
    for c in table.commands {
        match c.each {
            None => out.push(c),
            Some([from, to]) => {
                for n in from..=to {
                    let sub = |s: &str| s.replace("{n}", &n.to_string());
                    out.push(Command {
                        id: sub(&c.id),
                        label: sub(&c.label),
                        keys: c.keys.iter().map(|k| sub(k)).collect(),
                        mac: c.mac.iter().map(|m| m.as_deref().map(sub)).collect(),
                        menu: c.menu.clone(),
                        os: c.os.clone(),
                        each: None,
                    });
                }
            }
        }
    }
    Ok(out)
}

/// 嵌入的登记表；格式错误由 cargo test 与 npm test 拦下
pub fn commands() -> &'static [Command] {
    static TABLE: OnceLock<Vec<Command>> = OnceLock::new();
    TABLE.get_or_init(|| parse(SOURCE).expect("src/commands.json 格式错误"))
}

/// 按 id 与平台查找；`macos` 为 false 表示 Windows
pub fn find<'a>(commands: &'a [Command], id: &str, macos: bool) -> Option<&'a Command> {
    let os = if macos { "macos" } else { "windows" };
    commands
        .iter()
        .find(|c| c.id == id && c.os.as_deref().is_none_or(|o| o == os))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_table_parses_and_expands() {
        let all = commands();
        assert!(all.len() > 80);
        let h3 = find(all, "heading:3", false).unwrap();
        assert_eq!((h3.label.as_str(), h3.keys[0].as_str()), ("3 级标题", "Mod+3"));
        let tab = find(all, "goto-tab:8", true).unwrap();
        assert_eq!(tab.mac[0].as_deref(), Some("Ctrl+8"));
        assert_eq!(find(all, "quit", false).unwrap().label, "退出");
        assert_eq!(find(all, "quit", true).unwrap().label, "退出 Inkmark");
        assert!(find(all, "undo", false).is_none());
        assert!(find(all, "no-such-command", true).is_none());
    }
}
