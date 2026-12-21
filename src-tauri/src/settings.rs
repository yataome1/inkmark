//! 设置：`%APPDATA%\Inkmark\settings.json`，与 0.1.0 同一文件（FR-104）。

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::fs;
use std::io;
use std::path::PathBuf;

const MAX_RECENT: usize = 10;
pub const DEFAULT_WIN_W: f64 = 1200.0;
pub const DEFAULT_WIN_H: f64 = 800.0;
pub const MIN_WIN_W: f64 = 600.0;
pub const MIN_WIN_H: f64 = 400.0;

/// 主窗口持久化状态（specs/030 FR-3001）：宽高为逻辑像素，坐标为物理像素
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WindowState {
    pub width: f64,
    pub height: f64,
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub maximized: bool,
}

impl Default for WindowState {
    fn default() -> Self {
        Self {
            width: DEFAULT_WIN_W,
            height: DEFAULT_WIN_H,
            x: None,
            y: None,
            maximized: false,
        }
    }
}

/// 窗口顶部标题栏区域是否至少有 100×60 像素落在任一显示器可见范围内（支持负坐标副屏，FR-3003）
pub fn is_rect_visible(x: i32, y: i32, width_phys: i32, height_phys: i32, monitors: &[(i32, i32, u32, u32)]) -> bool {
    let w = width_phys.max(100);
    let h = height_phys.max(60);
    monitors.iter().any(|&(mx, my, mw, mh)| {
        let m_right = mx.saturating_add(mw as i32);
        let m_bottom = my.saturating_add(mh as i32);
        let overlap_w = (x.saturating_add(w)).min(m_right) - x.max(mx);
        let overlap_h = (y.saturating_add(h)).min(m_bottom) - y.max(my);
        overlap_w >= 100 && overlap_h >= 60
    })
}

pub struct Settings {
    path: PathBuf,
    value: Value,
}

/// `find`：查找栏的三个选项（specs/025 FR-2504）
fn defaults() -> Value {
    json!({ "theme": "system", "recent": [], "sidebar": { "visible": true, "tab": "outline", "width": 260 }, "folder": null, "favorites": [], "tabs": { "paths": [], "active": 0 }, "restoreTabs": true, "imageFolder": null, "zoom": 1, "paletteRecent": [], "find": { "caseSensitive": false, "wholeWord": false, "regex": false } })
}

impl Settings {
    pub fn load(path: PathBuf) -> Self {
        let mut value = defaults();
        if let Some(Value::Object(saved)) = fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
        {
            merge(&mut value, saved);
        }
        Self { path, value }
    }

    pub fn value(&self) -> &Value {
        &self.value
    }

    /// 顶层字段整体替换后写盘。
    pub fn update(&mut self, patch: Map<String, Value>) -> io::Result<()> {
        merge(&mut self.value, patch);
        if let Some(dir) = self.path.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::write(&self.path, serde_json::to_string_pretty(&self.value)?)
    }

    pub fn recent(&self) -> Vec<String> {
        self.value["recent"]
            .as_array()
            .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default()
    }

    pub fn add_recent(&mut self, p: &str) -> io::Result<()> {
        let mut list = self.recent();
        list.retain(|r| r != p);
        list.insert(0, p.to_string());
        list.truncate(MAX_RECENT);
        let mut patch = Map::new();
        patch.insert("recent".into(), json!(list));
        self.update(patch)
    }

    pub fn restore_tabs(&self) -> bool {
        self.value["restoreTabs"].as_bool().unwrap_or(true)
    }

    /// 用户设置的图片文件夹；None 表示默认位置（specs/011）
    pub fn image_folder(&self) -> Option<String> {
        self.value["imageFolder"].as_str().map(String::from)
    }

    pub fn theme(&self) -> &str {
        self.value["theme"].as_str().unwrap_or("system")
    }

    /// 读取并校验持久化的主窗口状态；缺失或异常值回退到默认尺寸（specs/030 FR-3001）
    pub fn window_state(&self) -> Option<WindowState> {
        let mut ws: WindowState = serde_json::from_value(self.value.get("window")?.clone()).ok()?;
        if !ws.width.is_finite() || !ws.height.is_finite() || ws.width < MIN_WIN_W || ws.height < MIN_WIN_H {
            ws.width = DEFAULT_WIN_W;
            ws.height = DEFAULT_WIN_H;
            ws.x = None;
            ws.y = None;
        }
        Some(ws)
    }

    /// 保存主窗口状态到 settings.json（specs/030 FR-3002）
    pub fn set_window_state(&mut self, ws: &WindowState) -> io::Result<()> {
        let mut patch = Map::new();
        patch.insert("window".into(), serde_json::to_value(ws).unwrap_or(Value::Null));
        self.update(patch)
    }
}

fn merge(target: &mut Value, patch: Map<String, Value>) {
    if let Value::Object(t) = target {
        t.extend(patch);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(tag: &str) -> PathBuf {
        let p = std::env::temp_dir()
            .join(format!("inkmark-settings-{tag}-{}", std::process::id()))
            .join("settings.json");
        let _ = fs::remove_file(&p);
        p
    }

    #[test]
    fn missing_file_gives_defaults() {
        let s = Settings::load(temp_file("missing"));
        assert_eq!(s.theme(), "system");
        assert!(s.recent().is_empty());
    }

    #[test]
    fn defaults_include_favorites_and_sidebar_width() {
        let s = Settings::load(temp_file("defaults"));
        assert_eq!(s.value()["favorites"], json!([]));
        assert_eq!(s.value()["sidebar"]["width"], 260);
        assert_eq!(
            s.value()["find"],
            json!({ "caseSensitive": false, "wholeWord": false, "regex": false })
        );
    }

    #[test]
    fn reads_v010_file_and_keeps_unknown_fields() {
        let p = temp_file("v010");
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, r#"{"theme":"dark","recent":["C:\\a.md"],"extra":1}"#).unwrap();
        let s = Settings::load(p);
        assert_eq!(s.theme(), "dark");
        assert_eq!(s.recent(), ["C:\\a.md"]);
        assert_eq!(s.value()["extra"], 1);
        assert_eq!(s.value()["sidebar"]["tab"], "outline");
    }

    #[test]
    fn add_recent_dedupes_and_caps() {
        let p = temp_file("recent");
        let mut s = Settings::load(p.clone());
        for i in 0..12 {
            s.add_recent(&format!("{i}.md")).unwrap();
        }
        s.add_recent("5.md").unwrap();
        let r = s.recent();
        assert_eq!(r.len(), MAX_RECENT);
        assert_eq!(r[0], "5.md");
        assert_eq!(r.iter().filter(|x| *x == "5.md").count(), 1);
        assert_eq!(Settings::load(p).recent(), r);
    }

    #[test]
    fn window_state_roundtrip_and_invalid_fallback() {
        let p = temp_file("window");
        let mut s = Settings::load(p.clone());
        assert_eq!(s.window_state(), None);
        let ws = WindowState {
            width: 1440.0,
            height: 900.0,
            x: Some(-1200),
            y: Some(80),
            maximized: true,
        };
        s.set_window_state(&ws).unwrap();
        assert_eq!(Settings::load(p.clone()).window_state(), Some(ws));

        // 尺寸过小或损坏时回退默认尺寸并清除坐标
        let bad = WindowState {
            width: 200.0,
            height: 100.0,
            x: Some(10),
            y: Some(10),
            maximized: false,
        };
        s.set_window_state(&bad).unwrap();
        assert_eq!(Settings::load(p).window_state(), Some(WindowState::default()));
    }

    #[test]
    fn is_rect_visible_checks_monitors_including_negative_coords() {
        let monitors = [(0, 0, 1920, 1080), (-1920, 0, 1920, 1080)];
        assert!(is_rect_visible(100, 100, 1200, 800, &monitors));
        assert!(is_rect_visible(-1500, 50, 1200, 800, &monitors), "左侧副屏可见");
        assert!(!is_rect_visible(3000, 100, 1200, 800, &monitors), "拔掉外接屏后越界");
        assert!(!is_rect_visible(1880, 100, 1200, 800, &monitors), "重叠不足 100px");
        assert!(!is_rect_visible(100, 100, 1200, 800, &[]), "无显示器");
    }
}
