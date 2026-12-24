//! 本地文档外部修改监测（specs/018-auto-reload）：
//! 纯标准库元数据轮询 + 防抖稳定确认 + SHA-256 内容去重，零新增依赖，Windows 与 macOS 行为一致。

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime};

/// 后台轮询间隔（NFR-1801：外部保存后通常 1 秒内完成检测与重载）
const POLL_INTERVAL: Duration = Duration::from_millis(350);
/// 持续流式写入时最长合并时长，避免一直等待稳定而无法刷新（FR-1809）
const MAX_DEBOUNCE: Duration = Duration::from_millis(1000);
/// 尚未加入监测表的快照缓存上限
const MAX_RECENT_SNAPSHOTS: usize = 64;
/// 监测目录超过此数目时每 3 个周期轮询一次目录（specs/024 plan 风险“轮询目录的开销”）
const MANY_DIRS: usize = 64;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct FileChange {
    pub path: String,
    /// `"modified"` | `"deleted"` | `"dir-changed"`（specs/024 FR-2406）
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(rename = "readOnly", skip_serializing_if = "Option::is_none")]
    pub read_only: Option<bool>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct FileSig {
    len: u64,
    modified: Option<SystemTime>,
}

#[derive(Clone, Copy, Debug)]
struct Snapshot {
    sig: Option<FileSig>,
    hash: [u8; 32],
}

#[derive(Clone, Copy, Debug)]
enum Pending {
    /// 上一轮发现元数据变化，等待下一轮确认写入已稳定（FR-1809）
    Modified { sig: FileSig, since: Instant },
    /// 上一轮发现文件缺失，等待下一轮确认不是原子替换过程中的瞬间空窗期（FR-1808）
    Deleted,
}

#[derive(Debug)]
struct Entry {
    path: String,
    path_buf: PathBuf,
    known_sig: Option<FileSig>,
    known_hash: Option<[u8; 32]>,
    exists: bool,
    pending: Option<Pending>,
}

/// 监测的文件夹（specs/024 FR-2406）：签名只看文件树显示的项的名称与类型
#[derive(Debug)]
struct DirEntry {
    path: String,
    path_buf: PathBuf,
    sig: Option<u64>,
    /// 上一轮看到的新签名，下一轮相同才确认（两轮稳定，约 700ms）
    pending: Option<Option<u64>>,
}

struct Inner {
    entries: HashMap<String, Entry>,
    recent_snapshots: HashMap<String, Snapshot>,
    dirs: HashMap<String, DirEntry>,
    cycle: u64,
    stopped: bool,
}

#[derive(Clone)]
pub struct Watcher {
    shared: Arc<(Mutex<Inner>, Condvar)>,
}

impl Default for Watcher {
    fn default() -> Self {
        Self::new()
    }
}

/// 路径规范化键：Windows 不区分大小写与斜杠方向，macOS 保持原样（与前端 TabUtils.pathKey 对齐）
fn path_key(path: &str) -> String {
    if cfg!(windows) {
        path.replace('/', "\\").to_lowercase()
    } else {
        path.to_string()
    }
}

fn stat_file(path: &Path) -> io::Result<Option<FileSig>> {
    match fs::metadata(path) {
        Ok(meta) => {
            if meta.is_file() {
                Ok(Some(FileSig {
                    len: meta.len(),
                    modified: meta.modified().ok(),
                }))
            } else {
                Ok(None)
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn hash_bytes(bytes: &[u8]) -> Option<[u8; 32]> {
    crate::sys::sha256(bytes).ok()
}

/// 键是否等于 prefix 或位于其下
fn key_under(key: &str, prefix: &str) -> bool {
    let sep = if cfg!(windows) { '\\' } else { '/' };
    key == prefix || (key.starts_with(prefix) && key[prefix.len()..].starts_with(sep))
}

/// 安全替换路径前缀：按字符边界匹配，避免非 ASCII 大小写折叠导致字节索引落在多字节字符中间（panic）
fn replace_path_prefix(entry_path: &str, from: &str, to: &str) -> String {
    let target = path_key(from);
    let mut matched = String::new();
    let mut cut = 0;
    for (idx, ch) in entry_path.char_indices() {
        if matched.len() >= target.len() {
            break;
        }
        let piece = if cfg!(windows) {
            if ch == '/' {
                "\\".to_string()
            } else {
                ch.to_lowercase().to_string()
            }
        } else {
            ch.to_string()
        };
        matched.push_str(&piece);
        cut = idx + ch.len_utf8();
    }
    if matched == target {
        format!("{to}{}", &entry_path[cut..])
    } else {
        entry_path.to_string()
    }
}

/// 文件夹签名：文件树会显示的项（名称、是否目录）排序后的哈希；读不了时为 None
fn dir_sig(path: &Path) -> Option<u64> {
    use std::hash::{Hash, Hasher};
    let mut items: Vec<(String, bool)> = fs::read_dir(path)
        .ok()?
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let is_dir = e.file_type().ok()?.is_dir();
            crate::workspace::visible(&name, is_dir).then_some((name, is_dir))
        })
        .collect();
    items.sort();
    let mut h = std::collections::hash_map::DefaultHasher::new();
    items.hash(&mut h);
    Some(h.finish())
}

impl Watcher {
    pub fn new() -> Self {
        Self {
            shared: Arc::new((
                Mutex::new(Inner {
                    entries: HashMap::new(),
                    recent_snapshots: HashMap::new(),
                    dirs: HashMap::new(),
                    cycle: 0,
                    stopped: false,
                }),
                Condvar::new(),
            )),
        }
    }

    /// 同步需要监测的本地文档列表（FR-1801、FR-1807）：新增条目建立基准，移除不再打开的条目
    pub fn set_paths(&self, paths: Vec<String>) {
        let mut wanted: HashMap<String, String> = HashMap::with_capacity(paths.len());
        for p in paths {
            if p.is_empty() {
                continue;
            }
            wanted.entry(path_key(&p)).or_insert(p);
        }

        // 先确定哪些是新路径，在锁外读取其初始基准，避免持锁期间执行磁盘 I/O
        let to_init: Vec<(String, String)> = {
            let inner = self.shared.0.lock().unwrap();
            wanted
                .iter()
                .filter(|(k, _)| !inner.entries.contains_key(*k))
                .map(|(k, p)| (k.clone(), p.clone()))
                .collect()
        };

        let mut initialized = Vec::with_capacity(to_init.len());
        for (key, path) in to_init {
            let path_buf = PathBuf::from(&path);
            let sig = stat_file(&path_buf).ok().flatten();
            let hash = if sig.is_some() {
                crate::fileops::read_text(&path_buf)
                    .ok()
                    .and_then(|s| hash_bytes(s.as_bytes()))
            } else {
                None
            };
            initialized.push((key, path, path_buf, sig, hash));
        }

        let (lock, cvar) = &*self.shared;
        let mut inner = lock.lock().unwrap();
        let wanted_keys: HashSet<&String> = wanted.keys().collect();
        inner.entries.retain(|k, _| wanted_keys.contains(k));

        for (key, path, path_buf, sig, hash) in initialized {
            if inner.entries.contains_key(&key) {
                continue;
            }
            let recent = inner.recent_snapshots.remove(&key);
            let (known_sig, known_hash, exists) = match recent {
                Some(snap) => (snap.sig.or(sig), Some(snap.hash), true),
                None => (sig, hash, sig.is_some()),
            };
            inner.entries.insert(
                key,
                Entry {
                    path,
                    path_buf,
                    known_sig,
                    known_hash,
                    exists,
                    pending: None,
                },
            );
        }
        cvar.notify_all();
    }

    /// 同步需要监测的文件夹（specs/024 FR-2406）：工作区根目录与已展开的文件夹
    pub fn set_dirs(&self, dirs: Vec<String>) {
        let wanted: HashMap<String, String> = dirs
            .into_iter()
            .filter(|d| !d.is_empty())
            .map(|d| (path_key(&d), d))
            .collect();
        let new: Vec<(String, String)> = {
            let inner = self.shared.0.lock().unwrap();
            wanted
                .iter()
                .filter(|(k, _)| !inner.dirs.contains_key(*k))
                .map(|(k, p)| (k.clone(), p.clone()))
                .collect()
        };
        let initialized: Vec<_> = new
            .into_iter()
            .map(|(k, p)| {
                let path_buf = PathBuf::from(&p);
                let sig = dir_sig(&path_buf);
                (k, p, path_buf, sig)
            })
            .collect();
        let (lock, cvar) = &*self.shared;
        let mut inner = lock.lock().unwrap();
        inner.dirs.retain(|k, _| wanted.contains_key(k));
        for (key, path, path_buf, sig) in initialized {
            inner.dirs.entry(key).or_insert(DirEntry {
                path,
                path_buf,
                sig,
                pending: None,
            });
        }
        cvar.notify_all();
    }

    /// Inkmark 自身改名或移动后（specs/024 FR-2405）：等于旧路径或位于其下的监测项改到新路径，
    /// 保留基准，不把自身操作报成“已删除”
    pub fn rename_paths(&self, from: &str, to: &str) {
        let old = path_key(from);
        let mut inner = self.shared.0.lock().unwrap();
        let moved: Vec<String> = inner.entries.keys().filter(|k| key_under(k, &old)).cloned().collect();
        for key in moved {
            let Some(mut entry) = inner.entries.remove(&key) else {
                continue;
            };
            let new_path = replace_path_prefix(&entry.path, from, to);
            entry.path_buf = PathBuf::from(&new_path);
            entry.path = new_path;
            entry.pending = None;
            inner.entries.insert(path_key(&entry.path), entry);
        }
        inner.recent_snapshots.retain(|k, _| !key_under(k, &old));
        inner.dirs.retain(|k, _| !key_under(k, &old));
    }

    /// Inkmark 自身删除到回收站后（specs/024 FR-2405）：其下的监测项直接记为已删除，不再发事件；
    /// 之后在原路径重新出现的文件仍按外部修改检测
    pub fn forget_under(&self, path: &str) {
        let prefix = path_key(path);
        let mut inner = self.shared.0.lock().unwrap();
        for (_, entry) in inner.entries.iter_mut().filter(|(k, _)| key_under(k, &prefix)) {
            entry.exists = false;
            entry.known_sig = None;
            entry.known_hash = None;
            entry.pending = None;
        }
        inner.recent_snapshots.retain(|k, _| !key_under(k, &prefix));
        inner.dirs.retain(|k, _| !key_under(k, &prefix));
    }

    /// 轮询监测的文件夹，返回签名稳定变化的 `dir-changed` 事件
    fn poll_dirs(&self) -> Vec<FileChange> {
        let dirs: Vec<(String, PathBuf)> = {
            let mut inner = self.shared.0.lock().unwrap();
            inner.cycle = inner.cycle.wrapping_add(1);
            if inner.dirs.len() > MANY_DIRS && !inner.cycle.is_multiple_of(3) {
                return Vec::new();
            }
            inner
                .dirs
                .iter()
                .map(|(k, d)| (k.clone(), d.path_buf.clone()))
                .collect()
        };
        let mut events = Vec::new();
        for (key, path_buf) in dirs {
            let sig = dir_sig(&path_buf);
            let mut inner = self.shared.0.lock().unwrap();
            let Some(dir) = inner.dirs.get_mut(&key) else { continue };
            if sig == dir.sig {
                dir.pending = None;
            } else if dir.pending == Some(sig) {
                dir.sig = sig;
                dir.pending = None;
                events.push(FileChange {
                    path: dir.path.clone(),
                    kind: "dir-changed",
                    content: None,
                    read_only: None,
                });
            } else {
                dir.pending = Some(sig);
            }
        }
        events
    }

    /// 记录 Inkmark 自身读取或保存后的文件快照，防止自身保存误触发外部修改（FR-1804）
    pub fn record_snapshot(&self, path: &str, bytes: &[u8]) {
        let Some(hash) = hash_bytes(bytes) else {
            return;
        };
        let sig = stat_file(Path::new(path)).ok().flatten();
        let key = path_key(path);
        let (lock, _) = &*self.shared;
        let mut inner = lock.lock().unwrap();
        if let Some(entry) = inner.entries.get_mut(&key) {
            entry.known_sig = sig;
            entry.known_hash = Some(hash);
            entry.exists = true;
            entry.pending = None;
        } else {
            if inner.recent_snapshots.len() >= MAX_RECENT_SNAPSHOTS {
                inner.recent_snapshots.clear();
            }
            inner.recent_snapshots.insert(key, Snapshot { sig, hash });
        }
    }

    /// 最近一次读取、保存或外部重载时该路径的磁盘内容哈希；未知时为 None（specs/022 快照的 diskHash）
    pub fn known_hash(&self, path: &str) -> Option<[u8; 32]> {
        let key = path_key(path);
        let inner = self.shared.0.lock().unwrap();
        match inner.entries.get(&key) {
            Some(entry) => entry.known_hash,
            None => inner.recent_snapshots.get(&key).map(|s| s.hash),
        }
    }

    /// 执行一次全量检测并推进防抖状态机；返回本次确认的变化事件
    pub fn poll_once(&self, now: Instant) -> Vec<FileChange> {
        let keys: Vec<(String, PathBuf)> = {
            let inner = self.shared.0.lock().unwrap();
            inner
                .entries
                .iter()
                .map(|(k, e)| (k.clone(), e.path_buf.clone()))
                .collect()
        };

        let mut events = Vec::new();
        for (key, path_buf) in keys {
            let stat = stat_file(&path_buf);
            let mut read_candidate = false;

            {
                let mut inner = self.shared.0.lock().unwrap();
                let Some(entry) = inner.entries.get_mut(&key) else {
                    continue;
                };
                match stat {
                    Ok(Some(sig)) => {
                        if entry.exists && entry.known_sig == Some(sig) {
                            // 与已知状态完全一致，清理可能残留的 pending
                            entry.pending = None;
                            continue;
                        }
                        match entry.pending {
                            Some(Pending::Modified { sig: prev, since })
                                if prev == sig || now.saturating_duration_since(since) >= MAX_DEBOUNCE =>
                            {
                                // 元数据已稳定或达到最长合并窗口，准备读取内容做哈希比对
                                read_candidate = true;
                            }
                            Some(Pending::Modified { since, .. }) => {
                                // 仍在连续写入，更新最新 sig 继续等待稳定
                                entry.pending = Some(Pending::Modified { sig, since });
                            }
                            _ => {
                                entry.pending = Some(Pending::Modified { sig, since: now });
                            }
                        }
                    }
                    Ok(None) => {
                        if !entry.exists {
                            entry.pending = None;
                            continue;
                        }
                        match entry.pending {
                            Some(Pending::Deleted) => {
                                // 连续两轮均不存在，确认已删除（排除原子替换空窗期）
                                entry.exists = false;
                                entry.known_sig = None;
                                entry.known_hash = None;
                                entry.pending = None;
                                events.push(FileChange {
                                    path: entry.path.clone(),
                                    kind: "deleted",
                                    content: None,
                                    read_only: None,
                                });
                            }
                            _ => {
                                entry.pending = Some(Pending::Deleted);
                            }
                        }
                    }
                    Err(_) => {
                        // 权限受限或暂时被独占锁定：保留原状态，不清空不报错（边界情况）
                    }
                }
            }

            if !read_candidate {
                continue;
            }

            // 在锁外读取最新文本与元数据，避免阻塞主线程命令
            let Ok(content) = crate::fileops::read_text(&path_buf) else {
                continue;
            };
            let new_sig = stat_file(&path_buf).ok().flatten();
            let Some(new_hash) = hash_bytes(content.as_bytes()) else {
                continue;
            };

            let mut inner = self.shared.0.lock().unwrap();
            let Some(entry) = inner.entries.get_mut(&key) else {
                continue;
            };
            // 若读取期间发生了自身保存（record_snapshot 已清空 pending），放弃本次事件
            if entry.pending.is_none() {
                continue;
            }
            let same_content = entry.exists && entry.known_hash == Some(new_hash);
            entry.known_sig = new_sig;
            entry.known_hash = Some(new_hash);
            entry.exists = true;
            entry.pending = None;

            if !same_content {
                events.push(FileChange {
                    path: entry.path.clone(),
                    kind: "modified",
                    content: Some(content),
                    read_only: Some(crate::fileops::is_readonly(&path_buf)),
                });
            }
        }
        events.extend(self.poll_dirs());
        events
    }

    /// 启动后台监测线程：无监测文件与文件夹时休眠（0% CPU），有文件时每 POLL_INTERVAL 检查一次
    pub fn spawn<F>(&self, on_change: F)
    where
        F: Fn(FileChange) + Send + 'static,
    {
        let shared = Arc::clone(&self.shared);
        let watcher = self.clone();
        let _ = std::thread::Builder::new()
            .name("inkmark-watcher".into())
            .spawn(move || {
                let (lock, cvar) = &*shared;
                loop {
                    {
                        let mut guard = lock.lock().unwrap();
                        if guard.stopped {
                            break;
                        }
                        if guard.entries.is_empty() && guard.dirs.is_empty() {
                            guard = cvar.wait(guard).unwrap();
                            if guard.stopped {
                                break;
                            }
                            continue;
                        }
                        let (g, _) = cvar.wait_timeout(guard, POLL_INTERVAL).unwrap();
                        if g.stopped {
                            break;
                        }
                    }
                    for change in watcher.poll_once(Instant::now()) {
                        on_change(change);
                    }
                }
            });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fileops;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("inkmark-watch-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn detects_external_modify_after_debounce() {
        let d = tmpdir("modify");
        let f = d.join("note.md");
        fs::write(&f, "hello").unwrap();
        let path = f.to_string_lossy().into_owned();

        let w = Watcher::new();
        w.set_paths(vec![path.clone()]);
        let t0 = Instant::now();
        assert!(w.poll_once(t0).is_empty());

        // 外部写入新内容（改变长度确保元数据变化）
        fs::write(&f, "hello world!").unwrap();
        // 第一轮进入防抖等待
        assert!(w.poll_once(t0 + Duration::from_millis(350)).is_empty());
        // 第二轮元数据稳定，发出修改事件
        let evs = w.poll_once(t0 + Duration::from_millis(700));
        assert_eq!(
            evs,
            vec![FileChange {
                path,
                kind: "modified",
                content: Some("hello world!".into()),
                read_only: Some(false),
            }]
        );
        // 后续无变化不再重复发出
        assert!(w.poll_once(t0 + Duration::from_millis(1050)).is_empty());
    }

    #[test]
    fn detects_readonly_change_on_external_modify() {
        let d = tmpdir("readonly_modify");
        let f = d.join("doc.md");
        fs::write(&f, "v1").unwrap();
        let path = f.to_string_lossy().into_owned();

        let w = Watcher::new();
        w.set_paths(vec![path.clone()]);
        let t0 = Instant::now();

        // 方向 A：外部修改内容并将文件设为只读 → 推送 read_only: Some(true)
        fs::write(&f, "v2 readonly").unwrap();
        let mut perms = fs::metadata(&f).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&f, perms).unwrap();
        assert!(w.poll_once(t0 + Duration::from_millis(350)).is_empty());
        let evs = w.poll_once(t0 + Duration::from_millis(700));
        assert_eq!(
            evs,
            vec![FileChange {
                path: path.clone(),
                kind: "modified",
                content: Some("v2 readonly".into()),
                read_only: Some(true),
            }]
        );

        // 方向 B：外部取消只读并修改内容 → 推送 read_only: Some(false)
        let mut writable = fs::metadata(&f).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        writable.set_readonly(false);
        fs::set_permissions(&f, writable).unwrap();
        fs::write(&f, "v3 writable again").unwrap();
        assert!(w.poll_once(t0 + Duration::from_millis(1050)).is_empty());
        let evs2 = w.poll_once(t0 + Duration::from_millis(1400));
        assert_eq!(
            evs2,
            vec![FileChange {
                path,
                kind: "modified",
                content: Some("v3 writable again".into()),
                read_only: Some(false),
            }]
        );

        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn detects_atomic_replace_without_false_delete() {
        let d = tmpdir("atomic");
        let f = d.join("doc.md");
        fs::write(&f, "v1").unwrap();
        let path = f.to_string_lossy().into_owned();

        let w = Watcher::new();
        w.set_paths(vec![path.clone()]);
        let t0 = Instant::now();

        fileops::write_atomic(&f, b"v2-updated").unwrap();
        assert!(w.poll_once(t0 + Duration::from_millis(350)).is_empty());
        let evs = w.poll_once(t0 + Duration::from_millis(700));
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].kind, "modified");
        assert_eq!(evs[0].content.as_deref(), Some("v2-updated"));
    }

    #[test]
    fn ignores_same_content_rewrite() {
        let d = tmpdir("same");
        let f = d.join("same.md");
        fs::write(&f, "unchanged").unwrap();
        let path = f.to_string_lossy().into_owned();

        let w = Watcher::new();
        w.set_paths(vec![path.clone()]);
        let t0 = Instant::now();

        // 先改长度再改回原内容，或直接重写不同时间戳的相同内容
        std::thread::sleep(Duration::from_millis(20));
        fs::write(&f, "unchanged").unwrap();
        let _ = w.poll_once(t0 + Duration::from_millis(350));
        let evs = w.poll_once(t0 + Duration::from_millis(700));
        assert!(evs.is_empty());
    }

    #[test]
    fn suppresses_self_save_events() {
        let d = tmpdir("selfsave");
        let f = d.join("self.md");
        fs::write(&f, "old").unwrap();
        let path = f.to_string_lossy().into_owned();

        let w = Watcher::new();
        w.set_paths(vec![path.clone()]);
        let t0 = Instant::now();

        fileops::write_atomic(&f, b"saved by inkmark").unwrap();
        w.record_snapshot(&path, b"saved by inkmark");
        assert!(w.poll_once(t0 + Duration::from_millis(350)).is_empty());
        assert!(w.poll_once(t0 + Duration::from_millis(700)).is_empty());
    }

    #[test]
    fn detects_delete_after_confirmation_and_recovers_on_recreate() {
        let d = tmpdir("delete");
        let f = d.join("gone.md");
        fs::write(&f, "keep me").unwrap();
        let path = f.to_string_lossy().into_owned();

        let w = Watcher::new();
        w.set_paths(vec![path.clone()]);
        let t0 = Instant::now();

        fs::remove_file(&f).unwrap();
        // 第一轮进入删除确认等待（过滤原子替换瞬间空窗）
        assert!(w.poll_once(t0 + Duration::from_millis(350)).is_empty());
        // 第二轮确认删除
        let evs = w.poll_once(t0 + Duration::from_millis(700));
        assert_eq!(
            evs,
            vec![FileChange {
                path: path.clone(),
                kind: "deleted",
                content: None,
                read_only: None,
            }]
        );
        // 持续不存在时不重复通知
        assert!(w.poll_once(t0 + Duration::from_millis(1050)).is_empty());

        // 用户或外部重新创建该文件后可恢复监测
        fs::write(&f, "recreated content").unwrap();
        assert!(w.poll_once(t0 + Duration::from_millis(1400)).is_empty());
        let evs = w.poll_once(t0 + Duration::from_millis(1750));
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].kind, "modified");
        assert_eq!(evs[0].content.as_deref(), Some("recreated content"));
    }

    #[test]
    fn known_hash_follows_reads_saves_and_reloads() {
        let d = tmpdir("known");
        let f = d.join("known.md");
        fs::write(&f, "v1").unwrap();
        let path = f.to_string_lossy().into_owned();

        let w = Watcher::new();
        assert_eq!(w.known_hash(&path), None);
        w.record_snapshot(&path, b"v1");
        assert_eq!(w.known_hash(&path), hash_bytes(b"v1"));
        w.set_paths(vec![path.clone()]);
        assert_eq!(w.known_hash(&path), hash_bytes(b"v1"));

        let t0 = Instant::now();
        fs::write(&f, "v2 external").unwrap();
        let _ = w.poll_once(t0 + Duration::from_millis(350));
        assert_eq!(w.poll_once(t0 + Duration::from_millis(700)).len(), 1);
        assert_eq!(w.known_hash(&path), hash_bytes(b"v2 external"));
    }

    #[test]
    fn stops_watching_removed_paths() {
        let d = tmpdir("unwatch");
        let f = d.join("closed.md");
        fs::write(&f, "initial").unwrap();
        let path = f.to_string_lossy().into_owned();

        let w = Watcher::new();
        w.set_paths(vec![path]);
        w.set_paths(vec![]);

        let t0 = Instant::now();
        fs::write(&f, "modified after close").unwrap();
        assert!(w.poll_once(t0 + Duration::from_millis(350)).is_empty());
        assert!(w.poll_once(t0 + Duration::from_millis(700)).is_empty());
    }

    #[test]
    fn reports_dir_changes_after_two_stable_polls() {
        let d = tmpdir("dirs");
        fs::create_dir_all(d.join("sub")).unwrap();
        let w = Watcher::new();
        w.set_dirs(vec![d.to_string_lossy().into_owned()]);
        let t0 = Instant::now();
        assert!(w.poll_once(t0).is_empty());
        fs::write(d.join("new.md"), "").unwrap();
        fs::write(d.join("ignored.png"), "").unwrap();
        assert!(w.poll_once(t0).is_empty(), "第一轮等待确认");
        let evs = w.poll_once(t0);
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].kind, "dir-changed");
        assert!(w.poll_once(t0).is_empty(), "不再重复");
        fs::write(d.join(".hidden.md"), "").unwrap();
        fs::write(d.join("new.md"), "changed content").unwrap();
        fs::write(d.join("x.md.123.tmp"), "").unwrap();
        assert!(
            w.poll_once(t0).is_empty() && w.poll_once(t0).is_empty(),
            "隐藏项、内容变化、临时文件不算"
        );
        fs::rename(d.join("sub"), d.join("renamed")).unwrap();
        w.poll_once(t0);
        assert_eq!(w.poll_once(t0).len(), 1, "改名");
        w.set_dirs(vec![]);
        fs::remove_file(d.join("new.md")).unwrap();
        assert!(w.poll_once(t0).is_empty() && w.poll_once(t0).is_empty(), "不再监测");
    }

    #[test]
    fn rename_paths_keeps_watching_without_false_delete() {
        let d = tmpdir("rename");
        fs::create_dir_all(d.join("dir")).unwrap();
        let f = d.join("dir").join("a.md");
        fs::write(&f, "hello").unwrap();
        let w = Watcher::new();
        w.set_paths(vec![f.to_string_lossy().into_owned()]);
        let t0 = Instant::now();
        fs::rename(d.join("dir"), d.join("moved")).unwrap();
        w.rename_paths(&d.join("dir").to_string_lossy(), &d.join("moved").to_string_lossy());
        let moved = d.join("moved").join("a.md");
        let moved_path = moved.to_string_lossy().into_owned();
        for i in 0..3 {
            assert!(
                w.poll_once(t0 + Duration::from_millis(350 * i)).is_empty(),
                "不报已删除"
            );
        }
        assert!(w.known_hash(&moved_path).is_some(), "基准随之迁移");
        fs::write(&moved, "hello again").unwrap();
        w.poll_once(t0 + Duration::from_millis(1400));
        let evs = w.poll_once(t0 + Duration::from_millis(1750));
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].path, moved_path, "新路径继续监测");
    }

    #[test]
    fn forget_under_suppresses_delete_event_but_detects_recreate() {
        let d = tmpdir("forget");
        let f = d.join("a.md");
        fs::write(&f, "x").unwrap();
        let path = f.to_string_lossy().into_owned();
        let w = Watcher::new();
        w.set_paths(vec![path.clone()]);
        let t0 = Instant::now();
        fs::remove_file(&f).unwrap();
        w.forget_under(&d.to_string_lossy());
        assert!(w.poll_once(t0).is_empty() && w.poll_once(t0 + Duration::from_millis(350)).is_empty());
        fs::write(&f, "back").unwrap();
        w.poll_once(t0 + Duration::from_millis(700));
        let evs = w.poll_once(t0 + Duration::from_millis(1050));
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].kind, "modified");
        assert!(key_under(&path_key(&path), &path_key(&d.to_string_lossy())));
        assert!(!key_under(
            &path_key(&format!("{}x", d.to_string_lossy())),
            &path_key(&d.to_string_lossy())
        ));
    }

    #[test]
    fn replace_path_prefix_handles_non_ascii_and_mixed_separators() {
        if cfg!(windows) {
            // 土耳其大写 İ（2 字节）转小写后为 i + combining dot（3 字节），按字符边界匹配不 panic
            let p = "C:/文档/İ目录/笔记.md";
            assert_eq!(
                replace_path_prefix(p, "c:\\文档\\İ目录", "D:\\新目录"),
                "D:\\新目录/笔记.md"
            );
        } else {
            let p = "/Users/文档/旧目录/笔记.md";
            assert_eq!(
                replace_path_prefix(p, "/Users/文档/旧目录", "/Users/新目录"),
                "/Users/新目录/笔记.md"
            );
        }
    }
}
