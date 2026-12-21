//! 本地版本历史（specs/022 FR-2205、FR-2207、FR-2208）：`history/<key>/index.json` + `<versionId>.md`。
//! 先写正文、后以 `write_atomic` 替换索引；中途断电最多留下孤立正文，由清扫删除。

use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// 每个文件最多保留的版本数
pub const MAX_VERSIONS: usize = 50;
/// 版本最长保留时间
pub const MAX_AGE_MS: u64 = 90 * 24 * 60 * 60 * 1000;
/// 超过此大小的文件不记版本历史
pub const MAX_SIZE: u64 = 10 * 1024 * 1024;
pub const SOURCES: [&str; 4] = ["save", "external", "discarded", "before-restore"];

/// 保存时在后台线程记入，与前端的记入可能并发：同一时刻只有一个写入者改索引
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Version {
    pub id: String,
    pub time: u64,
    pub source: String,
    pub size: u64,
    #[serde(skip_serializing_if = "String::is_empty", default)]
    pub hash: String,
}

#[derive(Serialize, Deserialize, Debug, Default)]
struct Index {
    v: u32,
    path: String,
    /// 旧的在前
    versions: Vec<Version>,
}

#[derive(Debug, PartialEq)]
pub enum Outcome {
    Added,
    Duplicate,
    TooLarge,
}

/// 与前端 `TabUtils.pathKey` 相同的规范化：Windows 统一为反斜杠，并转小写
pub fn normalized(path: &str) -> String {
    let p = if cfg!(windows) {
        path.replace('/', "\\")
    } else {
        path.to_string()
    };
    p.to_lowercase()
}

/// 历史目录名：规范化路径 SHA-256 的前 16 字节
fn key(path: &str) -> io::Result<String> {
    Ok(crate::fileops::hex(
        &crate::sys::sha256(normalized(path).as_bytes())?[..16],
    ))
}

fn dir_of(root: &Path, path: &str) -> io::Result<PathBuf> {
    Ok(root.join(key(path)?))
}

/// 索引不存在时为 None；存在但读不了或解析失败时报错，绝不当作空索引，
/// 以免覆盖或删除已有版本（如 Windows 上被杀毒软件、索引器暂时占用）
fn load(dir: &Path) -> io::Result<Option<Index>> {
    match fs::read(dir.join("index.json")) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn save(dir: &Path, index: &Index) -> io::Result<()> {
    crate::fileops::write_atomic(&dir.join("index.json"), &serde_json::to_vec(index)?)
}

fn valid_version_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 32 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn random_hex4() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos()),
    );
    format!("{:04x}", h.finish() & 0xffff)
}

/// 按保留规则清理：删除早于 90 天的版本，只保留最新 50 个；返回被删除的版本
fn prune(index: &mut Index, now_ms: u64) -> Vec<Version> {
    let cutoff = now_ms.saturating_sub(MAX_AGE_MS);
    let (keep, mut removed): (Vec<_>, Vec<_>) = index.versions.drain(..).partition(|v| v.time >= cutoff);
    index.versions = keep;
    if index.versions.len() > MAX_VERSIONS {
        let extra = index.versions.len() - MAX_VERSIONS;
        removed.extend(index.versions.drain(..extra));
    }
    removed
}

/// 记入一个版本（FR-2205）：超过 10MB 跳过；与最新版本内容相同跳过（FR-2208）；写入后按保留规则清理（FR-2207）
pub fn record(root: &Path, path: &str, bytes: &[u8], source: &str, now_ms: u64) -> io::Result<Outcome> {
    if !SOURCES.contains(&source) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "未知的版本来源"));
    }
    if bytes.len() as u64 > MAX_SIZE {
        return Ok(Outcome::TooLarge);
    }
    let hash = crate::fileops::hex(&crate::sys::sha256(bytes)?);
    let dir = dir_of(root, path)?;
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut index = load(&dir)?.unwrap_or_default();
    // 恢复版本前（before-restore）与该文件任一已有历史版本内容相同时跳过，避免交叉恢复重复刷屏（FR-2208）
    let dup = if source == "before-restore" {
        index.versions.iter().any(|v| v.hash == hash)
    } else {
        index.versions.last().is_some_and(|v| v.hash == hash)
    };
    if dup {
        return Ok(Outcome::Duplicate);
    }
    let id = format!("{now_ms}-{}", random_hex4());
    crate::fileops::write_atomic(&dir.join(format!("{id}.md")), bytes)?;
    index.v = 1;
    index.path = path.to_string();
    index.versions.push(Version {
        id,
        time: now_ms,
        source: source.to_string(),
        size: bytes.len() as u64,
        hash,
    });
    let removed = prune(&mut index, now_ms);
    save(&dir, &index)?;
    for v in removed {
        let _ = fs::remove_file(dir.join(format!("{}.md", v.id)));
    }
    Ok(Outcome::Added)
}

/// 最新的在前；不含内容哈希
pub fn list(root: &Path, path: &str) -> io::Result<Vec<Version>> {
    let index = load(&dir_of(root, path)?)?.unwrap_or_default();
    Ok(index
        .versions
        .into_iter()
        .rev()
        .map(|v| Version {
            hash: String::new(),
            ..v
        })
        .collect())
}

/// 版本原始内容（UTF-8 lossy）；id 必须属于该路径的索引
pub fn read(root: &Path, path: &str, id: &str) -> io::Result<String> {
    let dir = dir_of(root, path)?;
    let known = valid_version_id(id) && load(&dir)?.is_some_and(|i| i.versions.iter().any(|v| v.id == id));
    if !known {
        return Err(io::Error::new(io::ErrorKind::NotFound, "找不到该版本"));
    }
    crate::fileops::read_text(&dir.join(format!("{id}.md")))
}

/// 清除此文件的历史：删除整个目录，不影响其他文件
pub fn clear(root: &Path, path: &str) -> io::Result<()> {
    let dir = dir_of(root, path)?;
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    match fs::remove_dir_all(dir) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// 文件改名或移动后迁移版本历史（specs/024 FR-2405）：键相同（只改大小写）只更新索引中的路径；
/// 新键下已有历史时合并两边的版本并按保留规则清理。没有历史时什么也不做
pub fn rename(root: &Path, old: &str, new: &str, now_ms: u64) -> io::Result<()> {
    let from = dir_of(root, old)?;
    let to = dir_of(root, new)?;
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let Some(mut index) = load(&from)? else {
        return Ok(());
    };
    index.path = new.to_string();
    if from == to {
        return save(&from, &index);
    }
    if !to.exists() {
        fs::rename(&from, &to)?;
        return save(&to, &index);
    }
    let mut target = load(&to)?.unwrap_or_default();
    for v in index.versions {
        let body = format!("{}.md", v.id);
        if target.versions.iter().any(|t| t.id == v.id) || fs::rename(from.join(&body), to.join(&body)).is_err() {
            continue;
        }
        target.versions.push(v);
    }
    target.versions.sort_by_key(|v| v.time);
    target.v = 1;
    target.path = new.to_string();
    let removed = prune(&mut target, now_ms);
    save(&to, &target)?;
    for v in removed {
        let _ = fs::remove_file(to.join(format!("{}.md", v.id)));
    }
    let _ = fs::remove_dir_all(&from);
    Ok(())
}

/// 启动后台清扫：删除早于 90 天的版本、不在索引中的孤立正文与空目录
pub fn sweep(root: &Path, now_ms: u64) {
    let Ok(entries) = fs::read_dir(root) else {
        return;
    };
    for dir in entries.filter_map(Result::ok).map(|e| e.path()).filter(|p| p.is_dir()) {
        let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
        // 索引读取失败时跳过该目录，不删除任何文件
        let Ok(index) = load(&dir) else {
            continue;
        };
        let mut index = index.unwrap_or_default();
        let before = index.versions.len();
        prune(&mut index, now_ms);
        if index.versions.is_empty() {
            let _ = fs::remove_dir_all(&dir);
            continue;
        }
        if index.versions.len() != before && save(&dir, &index).is_err() {
            continue;
        }
        let Ok(files) = fs::read_dir(&dir) else {
            continue;
        };
        for f in files.filter_map(Result::ok).map(|e| e.path()) {
            let name = f.file_name().and_then(|n| n.to_str()).unwrap_or_default();
            let known = name
                .strip_suffix(".md")
                .is_some_and(|id| index.versions.iter().any(|v| v.id == id));
            if name != "index.json" && !known {
                let _ = fs::remove_file(&f);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: u64 = 24 * 60 * 60 * 1000;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("inkmark-history-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn records_lists_and_reads_newest_first() {
        let root = tmpdir("basic");
        assert_eq!(record(&root, "/n/a.md", b"one", "save", 1000).unwrap(), Outcome::Added);
        assert_eq!(
            record(&root, "/n/a.md", "\u{feff}two\r\n".as_bytes(), "external", 2000).unwrap(),
            Outcome::Added
        );
        let list = list(&root, "/n/a.md").unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(
            (list[0].time, list[0].source.as_str(), list[0].size),
            (2000, "external", 8)
        );
        assert!(list[0].hash.is_empty());
        assert_eq!(read(&root, "/n/a.md", &list[1].id).unwrap(), "one");
        assert_eq!(
            read(&root, "/n/a.md", &list[0].id).unwrap(),
            "\u{feff}two\r\n",
            "保留 BOM 与换行符"
        );
        assert!(record(&root, "/n/a.md", b"x", "bogus", 1).is_err());
    }

    #[test]
    fn skips_duplicates_and_large_files() {
        let root = tmpdir("dup");
        record(&root, "/n/a.md", b"same", "save", 1).unwrap();
        assert_eq!(
            record(&root, "/n/a.md", b"same", "external", 2).unwrap(),
            Outcome::Duplicate
        );
        record(&root, "/n/a.md", b"other", "save", 3).unwrap();
        assert_eq!(
            record(&root, "/n/a.md", b"same", "save", 4).unwrap(),
            Outcome::Added,
            "只与最新版本比较"
        );
        let big = vec![b'a'; MAX_SIZE as usize + 1];
        assert_eq!(record(&root, "/n/a.md", &big, "save", 5).unwrap(), Outcome::TooLarge);
        assert_eq!(list(&root, "/n/a.md").unwrap().len(), 3);
    }

    #[test]
    fn keeps_at_most_fifty_versions() {
        let root = tmpdir("limit");
        for i in 0..51u64 {
            record(&root, "/n/a.md", format!("v{i}").as_bytes(), "save", 1000 + i).unwrap();
        }
        let list = list(&root, "/n/a.md").unwrap();
        assert_eq!(list.len(), MAX_VERSIONS);
        assert_eq!(list.last().unwrap().time, 1001, "最早的版本被清理");
        let dir = root.join(key("/n/a.md").unwrap());
        assert_eq!(
            fs::read_dir(&dir).unwrap().count(),
            MAX_VERSIONS + 1,
            "正文文件同步删除"
        );
    }

    #[test]
    fn drops_versions_older_than_ninety_days() {
        let root = tmpdir("age");
        record(&root, "/n/a.md", b"old", "save", DAY).unwrap();
        record(&root, "/n/a.md", b"new", "save", 50 * DAY).unwrap();
        record(&root, "/n/b.md", b"old only", "save", DAY).unwrap();
        record(&root, "/n/a.md", b"newest", "save", 92 * DAY).unwrap();
        assert_eq!(list(&root, "/n/a.md").unwrap().len(), 2, "记入时清理");

        sweep(&root, 200 * DAY);
        assert!(list(&root, "/n/a.md").unwrap().is_empty());
        assert!(!root.join(key("/n/b.md").unwrap()).exists(), "空目录被删除");
    }

    #[test]
    fn sweep_removes_orphan_bodies() {
        let root = tmpdir("orphan");
        record(&root, "/n/a.md", b"kept", "save", 10 * DAY).unwrap();
        let dir = root.join(key("/n/a.md").unwrap());
        fs::write(dir.join("123-abcd.md"), "written before index").unwrap();
        let orphan_dir = root.join("0123456789abcdef0123456789abcdef");
        fs::create_dir_all(&orphan_dir).unwrap();
        fs::write(orphan_dir.join("1-aaaa.md"), "no index").unwrap();

        sweep(&root, 11 * DAY);
        assert!(!dir.join("123-abcd.md").exists());
        assert_eq!(list(&root, "/n/a.md").unwrap().len(), 1);
        assert!(!orphan_dir.exists());
    }

    #[test]
    fn unreadable_index_never_discards_versions() {
        let root = tmpdir("corrupt-index");
        record(&root, "/n/a.md", b"v1", "save", 10 * DAY).unwrap();
        let dir = root.join(key("/n/a.md").unwrap());
        let body = list(&root, "/n/a.md").unwrap()[0].id.clone() + ".md";
        let good = fs::read(dir.join("index.json")).unwrap();
        fs::write(dir.join("index.json"), b"{ truncated").unwrap();

        assert!(
            record(&root, "/n/a.md", b"v2", "save", 11 * DAY).is_err(),
            "不覆盖读不了的索引"
        );
        assert!(list(&root, "/n/a.md").is_err());
        sweep(&root, 11 * DAY);
        assert!(dir.join(&body).is_file(), "清扫跳过索引读取失败的目录");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2, "没有写入新的正文");

        fs::write(dir.join("index.json"), good).unwrap();
        assert_eq!(list(&root, "/n/a.md").unwrap().len(), 1, "索引恢复后历史完好");
    }

    #[test]
    fn path_case_and_separators_share_a_key() {
        assert_eq!(key("/Notes/A.md").unwrap(), key("/notes/a.md").unwrap());
        if cfg!(windows) {
            assert_eq!(key("C:/Notes/A.md").unwrap(), key("c:\\notes\\a.md").unwrap());
        }
        assert_ne!(key("/notes/a.md").unwrap(), key("/notes/b.md").unwrap());
    }

    #[test]
    fn rename_moves_merges_and_keeps_case_only_key() {
        let root = tmpdir("rename");
        let now = 100 * DAY;
        record(&root, "/w/a.md", b"a1", "save", now).unwrap();
        record(&root, "/w/a.md", b"a2", "save", now + 1).unwrap();
        rename(&root, "/w/a.md", "/w/b.md", now).unwrap();
        assert!(list(&root, "/w/a.md").unwrap().is_empty());
        let moved = list(&root, "/w/b.md").unwrap();
        assert_eq!(moved.len(), 2);
        assert_eq!(read(&root, "/w/b.md", &moved[0].id).unwrap(), "a2");

        rename(&root, "/w/b.md", "/w/B.md", now).unwrap();
        assert_eq!(list(&root, "/w/B.md").unwrap().len(), 2, "只改大小写，键不变");
        let dir = dir_of(&root, "/w/B.md").unwrap();
        assert_eq!(load(&dir).unwrap().unwrap().path, "/w/B.md");

        record(&root, "/w/c.md", b"c1", "save", now - 5).unwrap();
        rename(&root, "/w/B.md", "/w/c.md", now).unwrap();
        let merged = list(&root, "/w/c.md").unwrap();
        assert_eq!(merged.len(), 3, "合并已有历史");
        assert_eq!(read(&root, "/w/c.md", &merged[2].id).unwrap(), "c1", "按时间排序");
        assert!(!dir.exists());

        rename(&root, "/w/none.md", "/w/x.md", now).unwrap();
        assert!(list(&root, "/w/x.md").unwrap().is_empty(), "没有历史时什么也不做");
    }

    #[test]
    fn read_rejects_unknown_ids_and_clear_is_per_file() {
        let root = tmpdir("clear");
        record(&root, "/n/a.md", b"a", "save", 1).unwrap();
        record(&root, "/n/b.md", b"b", "save", 1).unwrap();
        assert!(read(&root, "/n/a.md", "../index").is_err());
        let b_id = list(&root, "/n/b.md").unwrap()[0].id.clone();
        assert!(read(&root, "/n/a.md", &b_id).is_err(), "id 必须属于该路径");
        clear(&root, "/n/a.md").unwrap();
        clear(&root, "/n/a.md").unwrap();
        assert!(list(&root, "/n/a.md").unwrap().is_empty());
        assert_eq!(list(&root, "/n/b.md").unwrap().len(), 1);
    }

    #[test]
    fn before_restore_deduplicates_against_any_existing_version() {
        let root = tmpdir("before-restore-dedup");
        let now = 1_700_000_000_000u64;
        assert_eq!(record(&root, "/d/a.md", b"v1", "save", now).unwrap(), Outcome::Added);
        assert_eq!(
            record(&root, "/d/a.md", b"v2", "save", now + 1000).unwrap(),
            Outcome::Added
        );
        // 交叉恢复已有版本 v1 / v2，不重复新增 before-restore
        assert_eq!(
            record(&root, "/d/a.md", b"v1", "before-restore", now + 2000).unwrap(),
            Outcome::Duplicate
        );
        assert_eq!(
            record(&root, "/d/a.md", b"v2", "before-restore", now + 3000).unwrap(),
            Outcome::Duplicate
        );
        // 恢复前若有历史中从未存过的新编辑，正常记入
        assert_eq!(
            record(&root, "/d/a.md", b"unsaved-v3", "before-restore", now + 4000).unwrap(),
            Outcome::Added
        );
        assert_eq!(list(&root, "/d/a.md").unwrap().len(), 3);
    }
}
