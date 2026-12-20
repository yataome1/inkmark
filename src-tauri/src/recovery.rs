//! 恢复快照（specs/022 FR-2201、FR-2202、FR-2204）：每个有未保存修改的标签一个 `recovery/<id>.json`。
//! 只写程序数据目录，不碰用户的原文件；经 `fileops::write_atomic` 写入，断电不留下半截快照。

use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// 前端 `crypto.randomUUID()` 生成的 id：只接受 36 位小写十六进制与连字符，防止路径穿越
pub fn valid_id(id: &str) -> bool {
    id.len() == 36
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b'-')
}

/// 前端传来的快照内容
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SnapIn {
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub untitled_no: u32,
    #[serde(default)]
    pub order: u32,
    #[serde(default)]
    pub active: bool,
    /// 光标位置（UTF-16 偏移，specs/022）；旧快照没有此项
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<u64>,
    #[serde(default)]
    pub bom: bool,
    #[serde(default = "default_eol")]
    pub eol: String,
    pub content: String,
}

fn default_eol() -> String {
    "\n".into()
}

/// 快照文件格式（plan 设计要点 1）
#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct SnapFile {
    v: u32,
    #[serde(flatten)]
    snap: SnapIn,
    saved_at: u64,
    disk_hash: Option<String>,
}

/// `recovery_list` 的一项
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Recovered {
    pub id: String,
    #[serde(flatten)]
    pub snap: SnapIn,
    pub saved_at: u64,
    pub disk_changed: bool,
    pub disk_missing: bool,
    /// 磁盘当前内容（文件存在时），供前端设定已保存基准与比较差异
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disk: Option<String>,
}

fn file_of(dir: &Path, id: &str) -> io::Result<PathBuf> {
    if !valid_id(id) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "无效的快照 id"));
    }
    Ok(dir.join(format!("{id}.json")))
}

pub fn write(dir: &Path, id: &str, snap: SnapIn, disk_hash: Option<String>, now_ms: u64) -> io::Result<()> {
    let file = file_of(dir, id)?;
    let json = serde_json::to_vec(&SnapFile {
        v: 1,
        snap,
        saved_at: now_ms,
        disk_hash,
    })?;
    crate::fileops::write_atomic(&file, &json)
}

/// 不存在时视为成功
pub fn remove(dir: &Path, id: &str) -> io::Result<()> {
    match fs::remove_file(file_of(dir, id)?) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// 正常退出时删除全部快照（损坏快照的隔离目录保留，便于排查）
pub fn clear(dir: &Path) -> io::Result<()> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(());
    };
    for e in entries.filter_map(Result::ok) {
        let p = e.path();
        if p.extension().is_some_and(|x| x == "json") {
            fs::remove_file(&p)?;
        }
    }
    Ok(())
}

/// 启动时列出残留快照，并与磁盘当前内容比对；损坏的快照移到 `corrupt/`
pub fn list(dir: &Path, hash: impl Fn(&[u8]) -> Option<String>) -> Vec<Recovered> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for e in entries.filter_map(Result::ok) {
        let p = e.path();
        let Some(id) = p
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(|n| n.strip_suffix(".json"))
            .filter(|id| valid_id(id))
            .map(String::from)
        else {
            continue;
        };
        let parsed = fs::read(&p)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<SnapFile>(&bytes).ok());
        let Some(file) = parsed else {
            let corrupt = dir.join("corrupt");
            let _ = fs::create_dir_all(&corrupt);
            let _ = fs::rename(&p, corrupt.join(format!("{id}.json")));
            continue;
        };
        let (disk, disk_missing, disk_changed) = match &file.snap.path {
            None => (None, false, false),
            Some(path) => match fs::read(path) {
                Ok(bytes) => {
                    let changed = file.disk_hash.is_some() && hash(&bytes) != file.disk_hash;
                    (Some(String::from_utf8_lossy(&bytes).into_owned()), false, changed)
                }
                Err(_) => (None, true, false),
            },
        };
        out.push(Recovered {
            id,
            snap: file.snap,
            saved_at: file.saved_at,
            disk_changed,
            disk_missing,
            disk,
        });
    }
    out.sort_by_key(|r| r.snap.order);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const ID2: &str = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("inkmark-recovery-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn hex(bytes: &[u8]) -> Option<String> {
        crate::sys::sha256(bytes).ok().map(|h| crate::fileops::hex(&h))
    }

    fn snap(path: Option<&Path>, order: u32, content: &str) -> SnapIn {
        SnapIn {
            path: path.map(|p| p.to_string_lossy().into_owned()),
            untitled_no: if path.is_none() { 2 } else { 0 },
            order,
            active: order == 0,
            cursor: Some(u64::from(order) * 3),
            bom: false,
            eol: "\r\n".into(),
            content: content.into(),
        }
    }

    #[test]
    fn rejects_invalid_ids() {
        assert!(valid_id(ID));
        for bad in [
            "",
            "../x",
            "0F8FAD5B-D9CB-469F-A165-70867728950E",
            &format!("{ID}0"),
            "0f8fad5b/d9cb/469f/a165/70867728950e",
        ] {
            assert!(!valid_id(bad), "{bad}");
        }
        let d = tmpdir("invalid");
        assert!(write(&d, "../../evil", snap(None, 0, "x"), None, 1).is_err());
        assert!(remove(&d, "..").is_err());
    }

    #[test]
    fn write_list_remove_round_trip() {
        let d = tmpdir("roundtrip");
        let doc = d.join("a.md");
        fs::write(&doc, "disk").unwrap();
        write(&d, ID, snap(Some(&doc), 1, "edited"), hex(b"disk"), 100).unwrap();
        write(&d, ID2, snap(None, 0, "untitled"), None, 200).unwrap();

        let list = list(&d, hex);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, ID2, "按标签顺序排列");
        assert_eq!(list[0].snap.untitled_no, 2);
        assert_eq!(list[0].disk, None);
        assert_eq!(list[1].snap.content, "edited");
        assert_eq!(list[1].snap.eol, "\r\n");
        assert_eq!(list[1].saved_at, 100);
        assert_eq!(list[1].snap.cursor, Some(3), "光标位置原样保存（specs/022）");
        assert_eq!(list[1].disk.as_deref(), Some("disk"));
        assert!(!list[1].disk_changed && !list[1].disk_missing);
        assert_eq!(fs::read_to_string(&doc).unwrap(), "disk", "原文件不变（FR-2204）");

        remove(&d, ID).unwrap();
        remove(&d, ID).unwrap(); // 不存在时视为成功
        assert_eq!(super::list(&d, hex).len(), 1);
        clear(&d).unwrap();
        assert!(super::list(&d, hex).is_empty());
    }

    #[test]
    fn detects_disk_changed_and_missing() {
        let d = tmpdir("disk");
        let changed = d.join("changed.md");
        let missing = d.join("missing.md");
        fs::write(&changed, "old").unwrap();
        write(&d, ID, snap(Some(&changed), 0, "mine"), hex(b"old"), 1).unwrap();
        write(&d, ID2, snap(Some(&missing), 1, "mine too"), hex(b"gone"), 1).unwrap();
        fs::write(&changed, "new from elsewhere").unwrap();

        let list = list(&d, hex);
        assert!(list[0].disk_changed && !list[0].disk_missing);
        assert_eq!(list[0].disk.as_deref(), Some("new from elsewhere"));
        assert!(list[1].disk_missing && !list[1].disk_changed);
        assert_eq!(list[1].snap.content, "mine too");
    }

    #[test]
    fn reads_snapshots_without_cursor() {
        let d = tmpdir("nocursor");
        // 加入光标位置之前写入的快照
        let old = r#"{"v":1,"path":null,"untitledNo":1,"order":0,"active":true,"bom":false,"eol":"\n","content":"x","savedAt":5,"diskHash":null}"#;
        fs::write(d.join(format!("{ID}.json")), old).unwrap();
        let list = list(&d, hex);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].snap.cursor, None);
        assert_eq!(list[0].saved_at, 5);
    }

    #[test]
    fn quarantines_corrupt_snapshots() {
        let d = tmpdir("corrupt");
        fs::write(d.join(format!("{ID}.json")), "{ not json").unwrap();
        write(&d, ID2, snap(None, 0, "ok"), None, 1).unwrap();
        let list = list(&d, hex);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, ID2);
        assert!(d.join("corrupt").join(format!("{ID}.json")).is_file());
        assert!(!d.join(format!("{ID}.json")).exists());
    }
}
