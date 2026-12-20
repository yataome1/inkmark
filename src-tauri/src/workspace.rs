//! 工作区（specs/024）：根目录与越界校验、遍历、全文搜索读取、新建 / 改名 / 移动 / 删除到回收站。
//!
//! 所有文件操作只在工作区根目录内执行（NFR-2402）。路径保留用户打开文件夹时的写法（与文件树、标签一致，
//! 避免同一文件因写法不同在两个标签中打开），越界判断用规范化后的路径（解析符号链接）。

use serde::Serialize;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

/// 快速打开与搜索最多收集的文件数（plan 设计要点 2）
pub const MAX_FILES: usize = 50_000;
/// 全文搜索跳过超过此大小的文件
pub const MAX_SEARCH_SIZE: u64 = 10 * 1024 * 1024;

#[derive(Clone, Debug)]
pub struct Root {
    /// 用户打开时的写法，用于拼接返回给前端的路径
    pub path: PathBuf,
    /// 规范化后的根目录，只用于越界判断
    canon: PathBuf,
}

type Res<T> = Result<T, String>;

fn msg(e: io::Error) -> String {
    match e.kind() {
        io::ErrorKind::NotFound => "文件或文件夹不存在".into(),
        io::ErrorKind::PermissionDenied => "没有权限".into(),
        io::ErrorKind::CrossesDevices => "无法移动到其他磁盘".into(),
        _ => e.to_string(),
    }
}

/// 只列出 Markdown 文件与文件夹，跳过隐藏项与 node_modules（与 `fileops::list_dir` 相同）
pub fn visible(name: &str, is_dir: bool) -> bool {
    !name.starts_with('.') && name != "node_modules" && (is_dir || crate::fileops::is_markdown(Path::new(name)))
}

impl Root {
    /// 校验并记住工作区根目录（`workspace_open`）
    pub fn open(path: &str) -> Res<Self> {
        let path = PathBuf::from(path);
        let canon = fs::canonicalize(&path).map_err(msg)?;
        if !canon.is_dir() {
            return Err("不是文件夹".into());
        }
        Ok(Self { path, canon })
    }

    fn contains_canon(&self, canon: &Path) -> bool {
        canon.starts_with(&self.canon)
    }

    /// 已存在的、工作区内的项（不能是根目录本身）：改名、移动、删除的对象
    pub fn item(&self, path: &str) -> Res<PathBuf> {
        let p = PathBuf::from(path);
        if p.components().any(|c| c == Component::ParentDir) {
            return Err("路径不在工作区内".into());
        }
        let canon = fs::canonicalize(&p).map_err(msg)?;
        if !self.contains_canon(&canon) || canon == self.canon {
            return Err("路径不在工作区内".into());
        }
        // 符号链接本身在工作区内但指向外部时，canonicalize 已解析到外部而被拒绝
        Ok(p)
    }

    /// 已存在的、工作区内的文件夹（可以是根目录）：新建与移动的目标
    pub fn dir(&self, path: &str) -> Res<PathBuf> {
        let p = PathBuf::from(path);
        if p.components().any(|c| c == Component::ParentDir) {
            return Err("路径不在工作区内".into());
        }
        let canon = fs::canonicalize(&p).map_err(msg)?;
        if !self.contains_canon(&canon) {
            return Err("路径不在工作区内".into());
        }
        if !canon.is_dir() {
            return Err("不是文件夹".into());
        }
        Ok(p)
    }

    /// 路径（不必存在）是否在工作区内：用于监测目录的过滤
    pub fn covers(&self, path: &str) -> bool {
        fs::canonicalize(path).is_ok_and(|c| self.contains_canon(&c))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    File,
    Dir,
}

const RESERVED: [&str; 4] = ["CON", "PRN", "AUX", "NUL"];

/// 名称校验（US4-5）：返回最终名称（新建或改名的文件没有扩展名时补 `.md`）；错误文案直接显示在名称框下
pub fn validate_name(name: &str, kind: Kind) -> Res<String> {
    let name = name.trim_start();
    if name.trim().is_empty() {
        return Err("名称不能为空".into());
    }
    if let Some(c) = name
        .chars()
        .find(|c| matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control())
    {
        return Err(format!("名称不能包含 {c}"));
    }
    if name.ends_with(' ') || name.ends_with('.') {
        return Err("名称不能以空格或 . 结尾".into());
    }
    if name.starts_with('.') {
        return Err("以 . 开头的文件不会显示在文件树中".into());
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let numbered = |p: &str| {
        stem.strip_prefix(p)
            .is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit() && n != "0")
    };
    if RESERVED.contains(&stem.as_str()) || numbered("COM") || numbered("LPT") {
        return Err(format!("“{stem}”是系统保留名称"));
    }
    if kind == Kind::Dir {
        return Ok(name.to_string());
    }
    match Path::new(name).extension() {
        None => Ok(format!("{name}.md")),
        Some(_) if crate::fileops::is_markdown(Path::new(name)) => Ok(name.to_string()),
        Some(_) => Err("文件树只显示 Markdown 文件，扩展名须为 .md、.markdown、.mdown 或 .txt".into()),
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct FileItem {
    pub path: String,
    pub rel: String,
    pub mtime: u64,
}

fn mtime_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64)
}

/// 工作区中的 Markdown 文件（深度优先，按名称排序）；`stop` 为真时提前结束。返回是否因上限截断
pub fn walk(root: &Path, limit: usize, stop: &dyn Fn() -> bool, mut each: impl FnMut(&Path, &fs::Metadata)) -> bool {
    let mut stack = vec![root.to_path_buf()];
    let mut count = 0;
    while let Some(dir) = stack.pop() {
        if stop() {
            return false;
        }
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        let mut entries: Vec<_> = rd.filter_map(Result::ok).collect();
        entries.sort_by_key(|e| e.file_name());
        let mut dirs = Vec::new();
        for e in entries {
            let name = e.file_name().to_string_lossy().into_owned();
            let Ok(ft) = e.file_type() else { continue };
            // 不跟随符号链接，避免循环与越出工作区（边界情况）
            if ft.is_symlink() || !visible(&name, ft.is_dir()) {
                continue;
            }
            if ft.is_dir() {
                dirs.push(e.path());
            } else if let Ok(meta) = e.metadata() {
                if count >= limit {
                    return true;
                }
                count += 1;
                each(&e.path(), &meta);
            }
        }
        // 先列出本层文件，再按名称顺序进入子文件夹
        stack.extend(dirs.into_iter().rev());
    }
    false
}

pub fn files(root: &Path) -> (Vec<FileItem>, bool) {
    let mut out = Vec::new();
    let truncated = walk(root, MAX_FILES, &|| false, |p, meta| {
        out.push(FileItem {
            path: p.to_string_lossy().into_owned(),
            rel: p.strip_prefix(root).unwrap_or(p).to_string_lossy().into_owned(),
            mtime: mtime_ms(meta),
        });
    });
    (out, truncated)
}

/// 一项及其中的全部 Markdown 文件（迁移版本历史用）：相对于该项的路径
fn markdown_under(path: &Path) -> Vec<PathBuf> {
    if path.is_dir() {
        let mut out = Vec::new();
        walk(path, MAX_FILES, &|| false, |p, _| {
            out.push(p.strip_prefix(path).unwrap_or(p).to_path_buf())
        });
        out
    } else if crate::fileops::is_markdown(path) {
        vec![PathBuf::new()]
    } else {
        Vec::new()
    }
}

/// 两条路径是否指向同一个文件（只改大小写的改名，plan 风险“只改大小写”）
fn same_file(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        match (fs::symlink_metadata(a), fs::symlink_metadata(b)) {
            (Ok(x), Ok(y)) => x.dev() == y.dev() && x.ino() == y.ino(),
            _ => false,
        }
    }
    #[cfg(not(unix))]
    {
        // Windows 文件系统默认不区分大小写；文件索引号的 API 尚未稳定，按路径忽略大小写比较
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    }
}

pub fn create(root: &Root, dir: &str, name: &str, kind: Kind) -> Res<PathBuf> {
    let dir = root.dir(dir)?;
    let target = dir.join(validate_name(name, kind)?);
    let made = match kind {
        Kind::File => fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map(drop),
        Kind::Dir => fs::create_dir(&target),
    };
    made.map_err(|e| match e.kind() {
        io::ErrorKind::AlreadyExists => "已有同名的文件或文件夹".into(),
        _ => msg(e),
    })?;
    Ok(target)
}

/// 移动或改名的结果：旧路径、新路径，以及其中 Markdown 文件的相对路径（迁移版本历史）
#[derive(Debug)]
pub struct Moved {
    pub from: PathBuf,
    pub to: PathBuf,
    pub files: Vec<PathBuf>,
}

fn do_rename(from: &Path, to: &Path) -> Res<()> {
    if to.exists() && !same_file(from, to) {
        return Err("已有同名的文件或文件夹".into());
    }
    if let Err(e) = fs::rename(from, to) {
        if !to.exists() || !same_file(from, to) {
            return Err(msg(e));
        }
        // 只改大小写而系统拒绝时，先改成临时名再改为目标名
        let mut tmp = from.as_os_str().to_owned();
        tmp.push(format!(".inkmark-rename-{}", std::process::id()));
        fs::rename(from, &tmp).map_err(msg)?;
        fs::rename(&tmp, to).map_err(|e| {
            let _ = fs::rename(&tmp, from);
            msg(e)
        })?;
    }
    Ok(())
}

pub fn rename(root: &Root, path: &str, name: &str) -> Res<Moved> {
    let from = root.item(path)?;
    let kind = if from.is_dir() { Kind::Dir } else { Kind::File };
    let to = from.with_file_name(validate_name(name, kind)?);
    if to == from {
        return Ok(Moved {
            from,
            to,
            files: Vec::new(),
        });
    }
    let files = markdown_under(&from);
    do_rename(&from, &to)?;
    Ok(Moved { from, to, files })
}

pub fn move_to(root: &Root, path: &str, target_dir: &str) -> Res<Moved> {
    let from = root.item(path)?;
    let dir = root.dir(target_dir)?;
    let (Ok(src), Ok(dst)) = (fs::canonicalize(&from), fs::canonicalize(&dir)) else {
        return Err("文件或文件夹不存在".into());
    };
    if dst.starts_with(&src) {
        return Err("不能移动到自身或其中的文件夹".into());
    }
    let name = from.file_name().ok_or("无效的路径")?;
    let to = dir.join(name);
    if src.parent() == Some(dst.as_path()) {
        return Ok(Moved {
            from: from.clone(),
            to: from,
            files: Vec::new(),
        });
    }
    if to.exists() {
        return Err("目标文件夹中已有同名的文件或文件夹".into());
    }
    let files = markdown_under(&from);
    fs::rename(&from, &to).map_err(msg)?;
    Ok(Moved { from, to, files })
}

pub fn trash(root: &Root, path: &str) -> Res<PathBuf> {
    let p = root.item(path)?;
    crate::sys::trash(&p).map_err(|e| format!("无法移到回收站：{e}"))?;
    Ok(p)
}

// ---------------------------------------------------------------- 全文搜索读取（FR-2402）

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum SearchEvent {
    File { path: String, content: String },
    Progress { scanned: usize },
    Done { scanned: usize, truncated: bool },
}

pub struct Query {
    pub text: String,
    pub case_sensitive: bool,
    pub regex: bool,
}

/// 非正则模式的子串预筛：宁可放过、不会漏掉，最终判定在前端（plan 设计要点 4）
pub fn prefilter(query: &Query, content: &str) -> bool {
    if query.regex || query.text.is_empty() {
        return true;
    }
    if query.case_sensitive {
        content.contains(&query.text)
    } else {
        content.to_lowercase().contains(&query.text.to_lowercase())
    }
}

/// 遍历工作区并推送候选文件；`skip` 中的文件（已打开且未保存）不从磁盘读
pub fn search(
    root: &Path,
    query: &Query,
    skip: &[String],
    cancel: &Arc<AtomicBool>,
    send: &mut dyn FnMut(SearchEvent),
) {
    let skip: std::collections::HashSet<String> = skip.iter().map(|p| crate::history::normalized(p)).collect();
    let mut scanned = 0;
    let stop = || cancel.load(Ordering::Relaxed);
    let truncated = walk(root, MAX_FILES, &stop, |p, meta| {
        if stop() {
            return;
        }
        scanned += 1;
        if scanned % 200 == 0 {
            send(SearchEvent::Progress { scanned });
        }
        let path = p.to_string_lossy().into_owned();
        if meta.len() > MAX_SEARCH_SIZE || skip.contains(&crate::history::normalized(&path)) {
            return;
        }
        let Ok(content) = crate::fileops::read_text(p) else {
            return;
        };
        if prefilter(query, &content) {
            send(SearchEvent::File { path, content });
        }
    });
    if !stop() {
        send(SearchEvent::Done { scanned, truncated });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("inkmark-ws-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn s(p: &Path) -> String {
        p.to_string_lossy().into_owned()
    }

    #[test]
    fn validates_names() {
        assert_eq!(validate_name("笔记", Kind::File).unwrap(), "笔记.md");
        assert_eq!(validate_name("a.markdown", Kind::File).unwrap(), "a.markdown");
        assert_eq!(validate_name("资料", Kind::Dir).unwrap(), "资料");
        assert_eq!(validate_name("v1.2", Kind::Dir).unwrap(), "v1.2");
        assert!(validate_name("a.png", Kind::File).is_err());
        assert!(validate_name("   ", Kind::File).is_err());
        for bad in [
            "a/b", "a\\b", "a:b", "a*b", "a?", "\"a\"", "a<b", "a>b", "a|b", "a\u{1}b", "a.", "a ", ".hidden",
        ] {
            assert!(validate_name(bad, Kind::Dir).is_err(), "{bad}");
        }
        for reserved in ["CON", "con.md", "nul", "COM1", "lpt9.md", "Aux"] {
            assert!(validate_name(reserved, Kind::File).is_err(), "{reserved}");
        }
        assert!(validate_name("COM0", Kind::File).is_ok());
        assert!(validate_name("CONSOLE", Kind::File).is_ok());
        assert_eq!(
            validate_name(".x", Kind::File).unwrap_err(),
            "以 . 开头的文件不会显示在文件树中"
        );
    }

    #[test]
    fn rejects_paths_outside_and_the_root_itself() {
        let d = tmpdir("inside");
        let ws = d.join("ws");
        fs::create_dir_all(ws.join("sub")).unwrap();
        fs::write(ws.join("a.md"), "").unwrap();
        fs::write(d.join("outside.md"), "").unwrap();
        let root = Root::open(&s(&ws)).unwrap();
        assert!(root.item(&s(&ws.join("a.md"))).is_ok());
        assert!(root.item(&s(&ws)).is_err(), "根目录本身");
        assert!(root.item(&s(&d.join("outside.md"))).is_err());
        assert!(root.item(&s(&ws.join("sub").join("..").join("a.md"))).is_err(), "..");
        assert!(root.dir(&s(&ws)).is_ok());
        assert!(root.dir(&s(&d)).is_err());
        assert!(root.dir(&s(&ws.join("a.md"))).is_err(), "不是文件夹");
        assert!(Root::open(&s(&ws.join("a.md"))).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&d, ws.join("link")).unwrap();
            assert!(root.dir(&s(&ws.join("link"))).is_err(), "指向外部的符号链接");
            assert!(create(&root, &s(&ws.join("link")), "x", Kind::File).is_err());
        }
    }

    #[test]
    fn walks_markdown_skipping_hidden_modules_and_links() {
        let d = tmpdir("walk");
        fs::create_dir_all(d.join("b/c")).unwrap();
        fs::create_dir_all(d.join(".git")).unwrap();
        fs::create_dir_all(d.join("node_modules")).unwrap();
        for f in [
            "a.md",
            "b/x.markdown",
            "b/c/y.md",
            "b/img.png",
            ".git/z.md",
            "node_modules/r.md",
            ".h.md",
        ] {
            fs::write(d.join(f), "x").unwrap();
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&d, d.join("loop")).unwrap();
        let (list, truncated) = files(&d);
        let mut rels: Vec<_> = list.iter().map(|f| f.rel.replace('\\', "/")).collect();
        rels.sort();
        assert_eq!(rels, ["a.md", "b/c/y.md", "b/x.markdown"]);
        assert!(!truncated);
        assert!(list.iter().all(|f| f.mtime > 0 && Path::new(&f.path).starts_with(&d)));
        let mut n = 0;
        assert!(walk(&d, 2, &|| false, |_, _| n += 1), "超过上限时截断");
        assert_eq!(n, 2);
    }

    #[test]
    fn create_never_overwrites() {
        let d = tmpdir("create");
        let root = Root::open(&s(&d)).unwrap();
        let p = create(&root, &s(&d), "新笔记", Kind::File).unwrap();
        assert_eq!(p, d.join("新笔记.md"));
        fs::write(&p, "keep").unwrap();
        assert_eq!(
            create(&root, &s(&d), "新笔记.md", Kind::File).unwrap_err(),
            "已有同名的文件或文件夹"
        );
        assert_eq!(fs::read_to_string(&p).unwrap(), "keep");
        assert!(create(&root, &s(&d), "资料", Kind::Dir).unwrap().is_dir());
        assert!(create(&root, &s(&d), "资料", Kind::Dir).is_err());
        assert!(create(&root, &s(&d), "a/b", Kind::File).is_err());
    }

    #[test]
    fn renames_including_case_only() {
        let d = tmpdir("rename");
        let root = Root::open(&s(&d)).unwrap();
        fs::create_dir_all(d.join("dir/sub")).unwrap();
        fs::write(d.join("dir/sub/n.md"), "n").unwrap();
        fs::write(d.join("a.md"), "a").unwrap();
        fs::write(d.join("b.md"), "b").unwrap();
        assert_eq!(
            rename(&root, &s(&d.join("a.md")), "b").unwrap_err(),
            "已有同名的文件或文件夹"
        );
        let m = rename(&root, &s(&d.join("a.md")), "A.md").unwrap();
        assert_eq!(m.to, d.join("A.md"));
        assert_eq!(m.files, [PathBuf::new()]);
        let names: Vec<_> = fs::read_dir(&d).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert!(names.iter().any(|n| n == "A.md"), "{names:?}");
        assert!(!names.iter().any(|n| n == "a.md"), "{names:?}");
        let m = rename(&root, &s(&d.join("dir")), "目录").unwrap();
        assert_eq!(m.files, [Path::new("sub").join("n.md")]);
        assert_eq!(fs::read_to_string(d.join("目录/sub/n.md")).unwrap(), "n");
        assert!(rename(&root, &s(&d), "x").is_err(), "根目录不能改名");
    }

    #[test]
    fn moves_but_not_into_itself_or_onto_existing() {
        let d = tmpdir("move");
        let root = Root::open(&s(&d)).unwrap();
        fs::create_dir_all(d.join("a/inner")).unwrap();
        fs::create_dir_all(d.join("b")).unwrap();
        fs::write(d.join("a/n.md"), "n").unwrap();
        fs::write(d.join("b/n.md"), "other").unwrap();
        assert_eq!(
            move_to(&root, &s(&d.join("a")), &s(&d.join("a/inner"))).unwrap_err(),
            "不能移动到自身或其中的文件夹"
        );
        assert!(move_to(&root, &s(&d.join("a")), &s(&d.join("a"))).is_err());
        assert!(
            move_to(&root, &s(&d.join("a/n.md")), &s(&d.join("b"))).is_err(),
            "目标已存在"
        );
        assert_eq!(fs::read_to_string(d.join("b/n.md")).unwrap(), "other");
        let same = move_to(&root, &s(&d.join("a/n.md")), &s(&d.join("a"))).unwrap();
        assert_eq!(same.from, same.to, "已在该文件夹中");
        let m = move_to(&root, &s(&d.join("a")), &s(&d.join("b"))).unwrap();
        assert_eq!(m.to, d.join("b/a"));
        assert_eq!(m.files, [PathBuf::from("n.md")]);
        assert!(d.join("b/a/n.md").is_file());
    }

    #[test]
    fn search_prefilters_skips_and_cancels() {
        let d = tmpdir("search");
        fs::write(d.join("a.md"), "Hello World").unwrap();
        fs::write(d.join("b.md"), "nothing").unwrap();
        fs::write(d.join("c.md"), "hello again").unwrap();
        let run = |q: Query, skip: &[String], cancel: bool| {
            let flag = Arc::new(AtomicBool::new(cancel));
            let mut out = Vec::new();
            search(&d, &q, skip, &flag, &mut |e| out.push(e));
            out
        };
        let names = |evs: &[SearchEvent]| {
            evs.iter()
                .filter_map(|e| match e {
                    SearchEvent::File { path, .. } => {
                        Some(Path::new(path).file_name().unwrap().to_string_lossy().into_owned())
                    }
                    _ => None,
                })
                .collect::<Vec<_>>()
        };
        let q = |text: &str, case_sensitive, regex| Query {
            text: text.into(),
            case_sensitive,
            regex,
        };
        let evs = run(q("hello", false, false), &[], false);
        assert_eq!(names(&evs), ["a.md", "c.md"]);
        assert_eq!(
            evs.last(),
            Some(&SearchEvent::Done {
                scanned: 3,
                truncated: false
            })
        );
        assert_eq!(names(&run(q("hello", true, false), &[], false)), ["c.md"]);
        assert_eq!(names(&run(q("h.llo", false, true), &[], false)).len(), 3, "正则不预筛");
        assert_eq!(
            names(&run(q("hello", false, false), &[s(&d.join("a.md"))], false)),
            ["c.md"]
        );
        assert!(run(q("hello", false, false), &[], true).is_empty(), "取消后不推送");
    }
}
