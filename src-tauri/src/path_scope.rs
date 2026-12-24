//! IPC 路径白名单统一授权注册表（宪章 V：安全默认）。
//!
//! 所有合法路径入口（启动配置、CLI/系统打开、原生对话框、拖放、内置帮助、图片库）
//! 统一在此登记；自定义文件系统 IPC 命令在执行前通过 `can_*` 校验边界，防止前端被 XSS 利用后
//! 读写或枚举本机任意路径。

use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};

/// 路径规范化：对已存在的路径或最近的已存在祖先做 `canonicalize`（防符号链接逃逸），
/// 再词法清理剩余组件。
fn normalize(p: &Path) -> PathBuf {
    if let Ok(canon) = std::fs::canonicalize(p) {
        return canon;
    }
    let mut tail = Vec::new();
    let mut cur = p;
    while let Some(name) = cur.file_name() {
        tail.push(name.to_os_string());
        let Some(parent) = cur.parent() else {
            break;
        };
        if !parent.as_os_str().is_empty()
            && let Ok(mut base) = std::fs::canonicalize(parent)
        {
            for seg in tail.into_iter().rev() {
                base.push(seg);
            }
            return lexical_clean(&base);
        }
        cur = parent;
    }
    lexical_clean(p)
}

fn lexical_clean(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// 统一比较键：Windows 去除 `\\?\` 前缀、统一反斜杠并转小写；Unix 保留原样。
fn path_key(p: &Path) -> String {
    let norm = normalize(p);
    let s = norm.to_string_lossy();
    if cfg!(windows) {
        let stripped = s.strip_prefix(r"\\?\").unwrap_or(&s);
        let mut key = stripped.replace('/', "\\").to_lowercase();
        while key.len() > 3 && key.ends_with('\\') {
            key.pop();
        }
        key
    } else {
        let mut key = s.into_owned();
        while key.len() > 1 && key.ends_with('/') {
            key.pop();
        }
        key
    }
}

fn is_under(target: &str, dir: &str) -> bool {
    if target == dir {
        return true;
    }
    let sep = if cfg!(windows) { '\\' } else { '/' };
    if dir.ends_with(sep) {
        target.starts_with(dir)
    } else {
        target.starts_with(dir) && target.as_bytes().get(dir.len()) == Some(&(sep as u8))
    }
}

#[derive(Default)]
pub struct PathScope {
    /// 授权的单文件（读写，如对话框选定、CLI、recent、tabs、收藏、拖入）
    files: HashSet<String>,
    /// 授权的目录子树（读/写/列目录，如工作区、收藏文件夹、用户选定目录）
    dirs: HashSet<String>,
    /// 已打开文档的父目录（只读其下相对链接与本地图片）
    doc_dirs: HashSet<String>,
    /// 图片库目录（默认图片库 + 用户选定图片目录）
    image_dirs: HashSet<String>,
    /// 内置帮助目录（只读文档与图片，不可写入）
    help_dir: Option<String>,
    /// 原生保存/导出对话框选中的目标文件路径
    export_targets: HashSet<String>,
    /// 单独授权的图片文件（拖入窗口等）
    image_files: HashSet<String>,
}

impl PathScope {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_help_dir(&mut self, dir: &Path) {
        self.help_dir = Some(path_key(dir));
    }

    /// 授权一个文档文件（读+写），并将其父目录加入 `doc_dirs`（用于相对链接与本地图片读取）
    pub fn allow_file(&mut self, p: &Path) {
        self.files.insert(path_key(p));
        if let Some(parent) = p.parent()
            && !parent.as_os_str().is_empty()
        {
            self.doc_dirs.insert(path_key(parent));
        }
    }

    /// 授权一个目录子树（读/写/列目录）
    pub fn allow_dir(&mut self, dir: &Path) {
        self.dirs.insert(path_key(dir));
    }

    /// 授权图片库目录
    pub fn allow_image_dir(&mut self, dir: &Path) {
        self.image_dirs.insert(path_key(dir));
    }

    /// 授权原生保存/导出对话框选中的目标路径
    pub fn allow_export_target(&mut self, p: &Path) {
        self.export_targets.insert(path_key(p));
    }

    /// 授权单个图片文件（例如拖入窗口的图片）
    pub fn allow_image_file(&mut self, p: &Path) {
        self.image_files.insert(path_key(p));
    }

    /// 批量登记拖入窗口的路径：Markdown 文件按文档授权，图片按图片授权
    pub fn allow_dropped(&mut self, paths: &[PathBuf]) {
        for p in paths {
            if crate::fileops::is_image(p) {
                self.allow_image_file(p);
            } else if crate::fileops::is_markdown(p) {
                self.allow_file(p);
            }
        }
    }

    /// 从持久化设置与启动允许根目录中初始化合法白名单
    pub fn seed_from_settings(&mut self, settings: &serde_json::Value, allowed_roots: &[PathBuf]) {
        for root in allowed_roots {
            self.allow_dir(root);
        }
        if let Some(folder) = settings.get("folder").and_then(|v| v.as_str()) {
            self.allow_dir(Path::new(folder));
        }
        if let Some(recent) = settings.get("recent").and_then(|v| v.as_array()) {
            for p in recent.iter().filter_map(|v| v.as_str()) {
                self.allow_file(Path::new(p));
            }
        }
        if let Some(paths) = settings
            .get("tabs")
            .and_then(|t| t.get("paths"))
            .and_then(|v| v.as_array())
        {
            for p in paths.iter().filter_map(|v| v.as_str()) {
                self.allow_file(Path::new(p));
            }
        }
        if let Some(favs) = settings.get("favorites").and_then(|v| v.as_array()) {
            for item in favs {
                let Some(p) = item.get("path").and_then(|v| v.as_str()) else {
                    continue;
                };
                if item.get("dir").and_then(|v| v.as_bool()).unwrap_or(false) {
                    self.allow_dir(Path::new(p));
                } else {
                    self.allow_file(Path::new(p));
                }
            }
        }
    }

    /// 是否允许读取文档（不含目录）
    pub fn can_read_doc(&self, p: &Path) -> bool {
        let k = path_key(p);
        self.files.contains(&k)
            || self.dirs.iter().any(|d| is_under(&k, d))
            || self.doc_dirs.iter().any(|d| is_under(&k, d))
            || self.help_dir.as_ref().is_some_and(|h| is_under(&k, h))
    }

    /// 是否允许写入文档（不放行只读内置帮助目录）
    pub fn can_write_doc(&self, p: &Path) -> bool {
        let k = path_key(p);
        if self.help_dir.as_ref().is_some_and(|h| is_under(&k, h)) {
            return false;
        }
        self.files.contains(&k) || self.export_targets.contains(&k) || self.dirs.iter().any(|d| is_under(&k, d))
    }

    /// 是否允许写入导出/另存为目标（HTML / PDF / 图片另存为）
    pub fn can_write_export(&self, p: &Path) -> bool {
        let k = path_key(p);
        self.export_targets.contains(&k)
    }

    /// 是否允许枚举目录
    pub fn can_list_dir(&self, dir: &Path) -> bool {
        let k = path_key(dir);
        self.dirs.iter().any(|d| is_under(&k, d))
    }

    /// 是否允许设置为自定义图片文件夹（必须是用户经对话框选过或已授权目录）
    pub fn can_use_image_dir(&self, dir: &Path) -> bool {
        let k = path_key(dir);
        self.image_dirs.contains(&k) || self.dirs.iter().any(|d| is_under(&k, d))
    }

    /// 是否允许读取本地图片（须已由调用方确认扩展名为图片）
    pub fn can_read_image(&self, p: &Path) -> bool {
        let k = path_key(p);
        self.image_files.contains(&k)
            || self.image_dirs.iter().any(|d| is_under(&k, d))
            || self.dirs.iter().any(|d| is_under(&k, d))
            || self.doc_dirs.iter().any(|d| is_under(&k, d))
            || self.help_dir.as_ref().is_some_and(|h| is_under(&k, h))
    }

    /// 是否允许在系统文件管理器中定位显示
    pub fn can_reveal(&self, p: &Path) -> bool {
        self.can_read_doc(p) || self.can_list_dir(p) || self.can_read_image(p)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("inkmark-scope-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn allows_registered_file_and_sibling_read_but_blocks_unrelated_paths() {
        let d = tmpdir("file");
        let work = d.join("work");
        let secret = d.join("secret");
        fs::create_dir_all(&work).unwrap();
        fs::create_dir_all(&secret).unwrap();
        let doc = work.join("a.md");
        let sibling = work.join("b.md");
        let other = secret.join("key.txt");
        fs::write(&doc, "a").unwrap();
        fs::write(&sibling, "b").unwrap();
        fs::write(&other, "secret").unwrap();

        let mut scope = PathScope::new();
        scope.allow_file(&doc);

        assert!(scope.can_read_doc(&doc));
        assert!(scope.can_write_doc(&doc));
        assert!(scope.can_read_doc(&sibling), "同目录相对链接可读");
        assert!(!scope.can_write_doc(&sibling), "未授权的同目录文件不可直接覆写");
        assert!(!scope.can_read_doc(&other), "目录外文件禁止读取");
        assert!(!scope.can_write_doc(&other), "目录外文件禁止写入");
    }

    #[test]
    fn blocks_parent_traversal_outside_authorized_dir() {
        let d = tmpdir("traversal");
        let ws = d.join("ws");
        fs::create_dir_all(&ws).unwrap();
        let outside = d.join("outside.md");
        fs::write(&outside, "x").unwrap();

        let mut scope = PathScope::new();
        scope.allow_dir(&ws);

        assert!(scope.can_list_dir(&ws));
        assert!(scope.can_read_doc(&ws.join("note.md")));
        assert!(!scope.can_read_doc(&ws.join("..").join("outside.md")));
        assert!(!scope.can_write_doc(&ws.join("..").join("outside.md")));
        assert!(!scope.can_list_dir(&d));
    }

    #[test]
    fn help_dir_is_read_only_and_export_targets_are_explicit() {
        let d = tmpdir("help-export");
        let help = d.join("help");
        fs::create_dir_all(&help).unwrap();
        let guide = help.join("guide.md");
        fs::write(&guide, "# guide").unwrap();
        let out_html = d.join("out.html");

        let mut scope = PathScope::new();
        scope.set_help_dir(&help);

        assert!(scope.can_read_doc(&guide));
        assert!(!scope.can_write_doc(&guide), "内置帮助目录禁止写入");
        assert!(!scope.can_write_export(&out_html));

        scope.allow_export_target(&out_html);
        assert!(scope.can_write_export(&out_html));
        assert!(scope.can_write_doc(&out_html));
    }

    #[test]
    fn image_scope_allows_library_doc_dir_and_dropped_images_only() {
        let d = tmpdir("images");
        let lib = d.join("lib");
        let doc_dir = d.join("docs");
        let other = d.join("other");
        fs::create_dir_all(&lib).unwrap();
        fs::create_dir_all(&doc_dir).unwrap();
        fs::create_dir_all(&other).unwrap();
        let lib_img = lib.join("a.png");
        let doc_img = doc_dir.join("b.png");
        let drop_img = other.join("c.png");
        let secret_img = other.join("d.png");
        for f in [&lib_img, &doc_img, &drop_img, &secret_img] {
            fs::write(f, b"png").unwrap();
        }

        let mut scope = PathScope::new();
        scope.allow_image_dir(&lib);
        scope.allow_file(&doc_dir.join("index.md"));
        scope.allow_dropped(std::slice::from_ref(&drop_img));

        assert!(scope.can_read_image(&lib_img));
        assert!(scope.can_read_image(&doc_img));
        assert!(scope.can_read_image(&drop_img));
        assert!(!scope.can_read_image(&secret_img));
    }
}
