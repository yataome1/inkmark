//! 文件操作：读、原子写（宪章 IV）、目录列表、图片保存与查找（specs/011）。

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

const MD_EXT: [&str; 4] = ["md", "markdown", "mdown", "txt"];
const IMAGE_EXT: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"];

fn has_ext(p: &Path, list: &[&str]) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| list.contains(&e.to_ascii_lowercase().as_str()))
}

pub fn is_markdown(p: &Path) -> bool {
    has_ext(p, &MD_EXT)
}

pub fn is_image(p: &Path) -> bool {
    has_ext(p, &IMAGE_EXT)
}

/// 按 UTF-8 读取；非法字节以替换字符代替，保证任何文件都能打开。
pub fn read_text(p: &Path) -> io::Result<String> {
    Ok(String::from_utf8_lossy(&fs::read(p)?).into_owned())
}

/// 检测文件在当前操作系统下是否为只读属性（specs/032 FR-3201）。
pub fn is_readonly(p: &Path) -> bool {
    let Ok(meta) = fs::metadata(p) else { return false };
    #[cfg(target_os = "macos")]
    if is_locked(&meta) || write_denied(p) {
        return true;
    }
    meta.permissions().readonly()
}

/// 访达“锁定”（uchg）或系统锁定（schg）：不体现在权限位中，但无法写入或替换
#[cfg(target_os = "macos")]
fn is_locked(meta: &fs::Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    const UF_IMMUTABLE: u32 = 0x0000_0002;
    const SF_IMMUTABLE: u32 = 0x0002_0000;
    meta.st_flags() & (UF_IMMUTABLE | SF_IMMUTABLE) != 0
}

/// 当前用户没有写权限，或位于只读卷（如 `.dmg`）。
/// 只认 EACCES、EROFS：EPERM 也可能来自系统的隐私保护，不能据此判为只读
#[cfg(target_os = "macos")]
fn write_denied(p: &Path) -> bool {
    use std::ffi::{CString, c_char, c_int};
    use std::os::unix::ffi::OsStrExt;
    unsafe extern "C" {
        fn access(path: *const c_char, mode: c_int) -> c_int;
    }
    const W_OK: c_int = 2;
    let Ok(path) = CString::new(p.as_os_str().as_bytes()) else {
        return false;
    };
    // SAFETY: path 是以 NUL 结尾的有效字符串，access 只读取它
    if unsafe { access(path.as_ptr(), W_OK) } == 0 {
        return false;
    }
    const EACCES: i32 = 13;
    const EROFS: i32 = 30;
    matches!(io::Error::last_os_error().raw_os_error(), Some(EACCES | EROFS))
}

/// 先写临时文件、落盘后再替换，避免写一半时崩溃或断电导致原文件损坏（specs/022 NFR-2202）。
pub fn write_atomic(p: &Path, content: &[u8]) -> io::Result<()> {
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir)?;
    }
    #[cfg(unix)]
    let prev_perms = fs::metadata(p).ok().map(|m| m.permissions());

    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let mut tmp = p.as_os_str().to_owned();
    tmp.push(format!(".{}.{seq}.tmp", std::process::id()));
    let written = (|| {
        let mut file = fs::File::create(&tmp)?;
        io::Write::write_all(&mut file, content)?;
        file.sync_all()?;
        #[cfg(unix)]
        if let Some(perms) = prev_perms {
            let _ = fs::set_permissions(&tmp, perms);
        }
        Ok(())
    })();
    written
        .and_then(|()| rename_with_retry(Path::new(&tmp), p))
        .inspect_err(|_| {
            let _ = fs::remove_file(&tmp);
        })
}

pub fn rename_with_retry(from: &Path, to: &Path) -> io::Result<()> {
    #[cfg(windows)]
    {
        for attempt in 0..5 {
            match fs::rename(from, to) {
                Ok(()) => return Ok(()),
                Err(e)
                    if attempt < 4
                        && (e.kind() == io::ErrorKind::PermissionDenied
                            || matches!(e.raw_os_error(), Some(5) | Some(32))) =>
                {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
                Err(e) => return Err(e),
            }
        }
    }
    fs::rename(from, to)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub dir: bool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct PathInfo {
    pub exists: bool,
    pub dir: bool,
}

/// 只报告路径是否存在、是否目录，不读取内容（收藏夹 FR-213）。
pub fn path_info(paths: &[String]) -> Vec<PathInfo> {
    paths
        .iter()
        .map(|p| {
            let meta = fs::metadata(p);
            PathInfo {
                exists: meta.is_ok(),
                dir: meta.is_ok_and(|m| m.is_dir()),
            }
        })
        .collect()
}

/// 只列出 Markdown 文件与文件夹，跳过隐藏项与 node_modules（与 `workspace::visible` 共用）
pub fn is_visible(name: &str, is_dir: bool) -> bool {
    !name.starts_with('.') && name != "node_modules" && (is_dir || is_markdown(Path::new(name)))
}

/// 一层目录：文件夹在前，其次 Markdown 文件；忽略隐藏项与 node_modules。
pub fn list_dir(dir: &Path) -> io::Result<Vec<Entry>> {
    let mut out: Vec<Entry> = fs::read_dir(dir)?
        .filter_map(Result::ok)
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            let is_dir = e.file_type().ok()?.is_dir();
            is_visible(&name, is_dir).then(|| Entry {
                path: e.path().to_string_lossy().into_owned(),
                name,
                dir: is_dir,
            })
        })
        .collect();
    out.sort_by(|a, b| {
        b.dir
            .cmp(&a.dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(out)
}

/// 小写十六进制
pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// SHA-256 小写十六进制摘要
pub fn sha256_hex(bytes: &[u8]) -> io::Result<String> {
    crate::sys::sha256(bytes).map(|h| hex(&h))
}

/// 内容哈希名：SHA-256 前 128 位的十六进制 + 小写扩展名（FR-1102）
pub fn hash_name(bytes: &[u8], ext: &str) -> io::Result<String> {
    Ok(format!(
        "{}.{}",
        hex(&crate::sys::sha256(bytes)?[..16]),
        ext.to_ascii_lowercase()
    ))
}

pub fn is_hash_name(name: &str) -> bool {
    name.split_once('.').is_some_and(|(stem, ext)| {
        stem.len() == 32
            && stem.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            && IMAGE_EXT.contains(&ext)
    })
}

fn image_ext(name: &str) -> String {
    Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .filter(|e| IMAGE_EXT.contains(&e.as_str()))
        .unwrap_or_else(|| "png".into())
}

/// 把图片按内容哈希保存到 dir（须已存在）；同内容的文件已存在时不再写入
pub fn save_image(dir: &Path, name: &str, bytes: &[u8]) -> io::Result<PathBuf> {
    let full = dir.join(hash_name(bytes, &image_ext(name))?);
    if !full.exists() {
        write_atomic(&full, bytes)?;
    }
    Ok(full)
}

/// 富文本粘贴中本机图片的大小上限（specs/026）
pub const CLIP_IMAGE_MAX: u64 = 20 * 1024 * 1024;

/// 富文本粘贴中的本机图片（Word、WPS 放在临时文件夹的图片，specs/026 FR-2603）：规范化后须位于 temp 之下、
/// 为图片扩展名的普通文件且不超过上限。网页可在剪贴板 HTML 中放入任意 file:// 地址，不加限制就能把本机任意图片复制进图片文件夹
pub fn clip_image(path: &Path, temp: &Path) -> io::Result<PathBuf> {
    let real = fs::canonicalize(path)?;
    let temp = fs::canonicalize(temp)?;
    if !real.starts_with(&temp) || !is_image(&real) {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "只接受临时文件夹中的图片",
        ));
    }
    let meta = fs::metadata(&real)?;
    if !meta.is_file() {
        return Err(io::Error::other("不是图片文件"));
    }
    if meta.len() > CLIP_IMAGE_MAX {
        return Err(io::Error::other("图片过大"));
    }
    Ok(real)
}

/// 读取图片的大小上限：复制图片与复制为富文本都要把整张图片读入内存（specs/026 审查 M4）
pub const READ_IMAGE_MAX: u64 = 64 * 1024 * 1024;

/// 先确认是普通文件且不超过 max 再读取，读取时也不多于 max 字节（文件在此期间变大时报错）。
/// 设备文件、管道（如指向 /dev/zero 的 x.png）与超大文件直接拒绝，不会耗尽内存或卡住
pub fn read_limited(path: &Path, max: u64) -> io::Result<Vec<u8>> {
    use std::io::Read;
    let meta = fs::metadata(path)?;
    if !meta.is_file() {
        return Err(io::Error::other("不是图片文件"));
    }
    if meta.len() > max {
        return Err(io::Error::other("图片过大"));
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    fs::File::open(path)?.take(max + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > max {
        return Err(io::Error::other("图片过大"));
    }
    Ok(bytes)
}

/// 原路径存在则用原路径；否则内容哈希名的图片到 image_dir 中按文件名查找（FR-1104）
pub fn resolve_image(path: &Path, image_dir: &Path) -> Option<PathBuf> {
    if !is_image(path) {
        return None;
    }
    if path.is_file() {
        return Some(path.to_path_buf());
    }
    let name = path.file_name()?.to_str()?;
    let candidate = image_dir.join(name);
    (is_hash_name(name) && candidate.is_file()).then_some(candidate)
}

/// 复制 from 顶层的图片到 to；同名已存在则跳过。返回 (复制, 跳过)
pub fn copy_images(from: &Path, to: &Path) -> io::Result<(usize, usize)> {
    let (mut copied, mut skipped) = (0, 0);
    if !from.is_dir() {
        return Ok((0, 0));
    }
    for e in fs::read_dir(from)? {
        let p = e?.path();
        if !p.is_file() || !is_image(&p) {
            continue;
        }
        let dest = to.join(p.file_name().unwrap_or_default());
        if dest.exists() {
            skipped += 1;
        } else {
            fs::copy(&p, &dest)?;
            copied += 1;
        }
    }
    Ok((copied, skipped))
}

/// 导出可分享副本：复制到 dir 并返回文件名。dir 中已有的同名文件直接覆盖（用户已确认）；
/// 同一次导出中同名但来源不同的图片加序号，同一来源只复制一次。
pub fn copy_into(src: &Path, dir: &Path, used: &mut HashMap<String, PathBuf>) -> io::Result<String> {
    let mut name = src
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if let Some(prev) = used.get(&name) {
        if prev == src {
            return Ok(name);
        }
        let p = Path::new(&name);
        let stem = p
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let ext = p
            .extension()
            .map(|e| format!(".{}", e.to_string_lossy()))
            .unwrap_or_default();
        name = (1..)
            .map(|i| format!("{stem}-{i}{ext}"))
            .find(|n| !used.contains_key(n))
            .unwrap_or_default();
    }
    fs::copy(src, dir.join(&name))?;
    used.insert(name.clone(), src.to_path_buf());
    Ok(name)
}

pub fn count_images(dir: &Path) -> usize {
    fs::read_dir(dir).map_or(0, |entries| {
        entries
            .filter_map(Result::ok)
            .filter(|e| e.path().is_file() && is_image(&e.path()))
            .count()
    })
}

/// URL 路径段转义（文件名中的空格、中文等）
pub fn encode_segment(seg: &str) -> String {
    seg.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

/// Windows 路径 → `file:///C:/a%20b/c.png`；macOS 路径 → `file:///Users/a%20b/c.png`（specs/015）
pub fn file_url(p: &Path) -> String {
    let raw = p.to_string_lossy();
    if let Some(rest) = raw.strip_prefix('/') {
        let segs: Vec<String> = rest.split('/').map(encode_segment).collect();
        return format!("file:///{}", segs.join("/"));
    }
    let s = raw.replace('\\', "/");
    let mut out = String::from("file:///");
    for (i, seg) in s.split('/').enumerate() {
        if i > 0 {
            out.push('/');
        }
        // 盘符中的冒号保留
        out.push_str(&if i == 0 { seg.to_string() } else { encode_segment(seg) });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmpdir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("inkmark-test-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn clip_image_only_accepts_images_under_temp() {
        let d = tmpdir("clip");
        let temp = std::env::temp_dir();
        let png = d.join("clip_image001.png");
        fs::write(&png, b"png").unwrap();
        assert_eq!(clip_image(&png, &temp).unwrap(), fs::canonicalize(&png).unwrap());
        // 临时文件夹中的非图片
        let txt = d.join("a.txt");
        fs::write(&txt, b"x").unwrap();
        assert!(clip_image(&txt, &temp).is_err());
        // 临时文件夹以外的图片（以 d 为“临时文件夹”，图片在其上一级）
        let outside = temp.join(format!("inkmark-clip-outside-{}.png", std::process::id()));
        fs::write(&outside, b"png").unwrap();
        assert_eq!(
            clip_image(&outside, &d).unwrap_err().kind(),
            io::ErrorKind::PermissionDenied
        );
        // 用 .. 跳出
        let escaped = d.join("..").join(outside.file_name().unwrap());
        assert!(clip_image(&escaped, &d).is_err());
        // 超过上限
        let big = d.join("big.png");
        fs::File::create(&big).unwrap().set_len(CLIP_IMAGE_MAX + 1).unwrap();
        assert!(clip_image(&big, &temp).is_err());
        // 以图片扩展名命名的文件夹
        let dir = d.join("x.png");
        fs::create_dir_all(&dir).unwrap();
        assert!(clip_image(&dir, &temp).is_err());
        let _ = fs::remove_file(&outside);
    }

    #[cfg(unix)]
    #[test]
    fn clip_image_rejects_symlink_out_of_temp() {
        let d = tmpdir("clip-link");
        let target = d.join("real.png");
        fs::write(&target, b"png").unwrap();
        let inner = d.join("inner");
        fs::create_dir_all(&inner).unwrap();
        let link = inner.join("link.png");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(clip_image(&link, &inner).is_err());
    }

    #[test]
    fn read_limited_rejects_large_and_non_regular_files() {
        let d = tmpdir("read-limited");
        let ok = d.join("a.png");
        fs::write(&ok, b"png").unwrap();
        assert_eq!(read_limited(&ok, 3).unwrap(), b"png");
        let err = read_limited(&ok, 2).unwrap_err();
        assert_eq!(err.to_string(), "图片过大");
        assert!(read_limited(&d, 10).is_err());
        #[cfg(unix)]
        {
            let link = d.join("zero.png");
            std::os::unix::fs::symlink("/dev/zero", &link).unwrap();
            assert_eq!(
                read_limited(&link, READ_IMAGE_MAX).unwrap_err().to_string(),
                "不是图片文件"
            );
        }
    }

    #[test]
    fn write_atomic_replaces_and_leaves_no_temp() {
        let d = tmpdir("atomic");
        let f = d.join("sub").join("a.md");
        write_atomic(&f, b"one").unwrap();
        write_atomic(&f, "二".as_bytes()).unwrap();
        assert_eq!(read_text(&f).unwrap(), "二");
        assert_eq!(fs::read_dir(f.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn read_text_tolerates_invalid_utf8() {
        let d = tmpdir("utf8");
        let f = d.join("bad.md");
        fs::write(&f, [b'a', 0xFF, b'b']).unwrap();
        assert_eq!(read_text(&f).unwrap(), "a\u{FFFD}b");
    }

    #[test]
    fn is_readonly_reflects_file_permissions() {
        let d = tmpdir("readonly");
        let f = d.join("ro.md");
        fs::write(&f, "hello").unwrap();
        assert!(!is_readonly(&f));
        let mut perms = fs::metadata(&f).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&f, perms).unwrap();
        assert!(is_readonly(&f));
        // 清理前恢复写权限，避免 Windows 无法删除只读临时文件
        let mut writable = fs::metadata(&f).unwrap().permissions();
        #[allow(clippy::permissions_set_readonly_false)]
        writable.set_readonly(false);
        fs::set_permissions(&f, writable).unwrap();
        assert!(!is_readonly(&f));
        let _ = fs::remove_dir_all(&d);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn is_readonly_detects_finder_lock() {
        let d = tmpdir("locked");
        let f = d.join("locked.md");
        fs::write(&f, "hello").unwrap();
        let chflags = |flag: &str| {
            let ok = std::process::Command::new("/usr/bin/chflags")
                .arg(flag)
                .arg(&f)
                .status()
                .unwrap();
            assert!(ok.success());
        };
        chflags("uchg");
        let locked = is_readonly(&f);
        let save = write_atomic(&f, b"x");
        chflags("nouchg"); // 先解锁再断言，失败时也能清理
        assert!(locked);
        assert!(save.is_err());
        assert!(!is_readonly(&f));
        // 系统文件：权限位含写权限，但当前用户不能写
        assert!(is_readonly(Path::new("/etc/hosts")));
        let _ = fs::remove_dir_all(&d);
    }

    #[test]
    fn path_info_reports_files_dirs_and_missing() {
        let d = tmpdir("info");
        let f = d.join("a.md");
        fs::write(&f, "").unwrap();
        let paths = [f, d.clone(), d.join("none")].map(|p| p.to_string_lossy().into_owned());
        assert_eq!(
            path_info(&paths),
            [
                PathInfo {
                    exists: true,
                    dir: false
                },
                PathInfo {
                    exists: true,
                    dir: true
                },
                PathInfo {
                    exists: false,
                    dir: false
                },
            ]
        );
    }

    #[test]
    fn list_dir_filters_and_sorts() {
        let d = tmpdir("list");
        for f in ["b.md", "A.markdown", "x.png", ".hidden.md", "c.TXT"] {
            fs::write(d.join(f), "").unwrap();
        }
        for sub in ["zdir", "node_modules", ".git"] {
            fs::create_dir(d.join(sub)).unwrap();
        }
        let names: Vec<_> = list_dir(&d).unwrap().into_iter().map(|e| (e.name, e.dir)).collect();
        assert_eq!(
            names,
            [
                ("zdir".into(), true),
                ("A.markdown".into(), false),
                ("b.md".into(), false),
                ("c.TXT".into(), false)
            ]
        );
    }

    #[test]
    fn sha256_matches_known_vector() {
        let hex: String = crate::sys::sha256(b"abc")
            .unwrap()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(hex, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }

    #[test]
    fn save_image_names_by_content_and_dedupes() {
        let d = tmpdir("img");
        let a = save_image(&d, "截图 1.PNG", b"same").unwrap();
        let b = save_image(&d, "other.png", b"same").unwrap();
        let c = save_image(&d, "x", b"different").unwrap();
        assert_eq!(a, b);
        assert_ne!(a, c);
        let name = a.file_name().unwrap().to_str().unwrap();
        assert!(is_hash_name(name) && name.ends_with(".png"), "{name}");
        assert_eq!(fs::read_dir(&d).unwrap().count(), 2);
    }

    #[test]
    fn hash_name_rules() {
        assert!(is_hash_name("0123456789abcdef0123456789abcdef.png"));
        assert!(!is_hash_name("0123456789ABCDEF0123456789abcdef.png"));
        assert!(!is_hash_name("0123456789abcdef.png"));
        assert!(!is_hash_name("0123456789abcdef0123456789abcdef.txt"));
        assert!(!is_hash_name("cat.png"));
    }

    #[test]
    fn resolve_image_falls_back_only_for_hash_names() {
        let d = tmpdir("resolve");
        let lib = d.join("lib");
        fs::create_dir_all(&lib).unwrap();
        let saved = save_image(&lib, "p.png", b"pic").unwrap();
        let name = saved.file_name().unwrap();
        assert_eq!(resolve_image(&saved, &lib), Some(saved.clone()));
        let moved = Path::new(r"C:\Users\someone-else\AppData\Local\inkmark-images").join(name);
        assert_eq!(resolve_image(&moved, &lib), Some(lib.join(name)));
        fs::write(lib.join("cat.png"), b"c").unwrap();
        assert_eq!(resolve_image(Path::new(r"C:\nowhere\cat.png"), &lib), None);
        assert_eq!(resolve_image(&lib.join("a.md"), &lib), None);
    }

    #[test]
    fn copy_helpers() {
        let d = tmpdir("copy");
        let (from, to) = (d.join("from"), d.join("to"));
        fs::create_dir_all(&from).unwrap();
        fs::create_dir_all(&to).unwrap();
        fs::write(from.join("a.png"), b"a").unwrap();
        fs::write(from.join("b.png"), b"b").unwrap();
        fs::write(from.join("note.md"), b"x").unwrap();
        fs::write(to.join("b.png"), b"old").unwrap();
        assert_eq!(copy_images(&from, &to).unwrap(), (1, 1));
        assert_eq!(fs::read(to.join("b.png")).unwrap(), b"old");
        let mut used = HashMap::new();
        assert_eq!(copy_into(&from.join("b.png"), &to, &mut used).unwrap(), "b.png");
        assert_eq!(fs::read(to.join("b.png")).unwrap(), b"b", "已确认覆盖");
        assert_eq!(copy_into(&from.join("b.png"), &to, &mut used).unwrap(), "b.png");
        let other = d.join("other");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("b.png"), b"other").unwrap();
        assert_eq!(copy_into(&other.join("b.png"), &to, &mut used).unwrap(), "b-1.png");
        assert_eq!(count_images(&to), 3);
    }

    #[test]
    fn file_url_encodes() {
        assert_eq!(file_url(Path::new(r"C:\a b\中.png")), "file:///C:/a%20b/%E4%B8%AD.png");
        assert_eq!(
            file_url(Path::new("/Users/a b/中.png")),
            "file:///Users/a%20b/%E4%B8%AD.png"
        );
    }

    #[test]
    fn write_atomic_concurrent_same_target_has_no_temp_collision() {
        let d = tmpdir("atomic-concurrent");
        let target = d.join("shared.md");
        let handles: Vec<_> = (0..8)
            .map(|i| {
                let p = target.clone();
                std::thread::spawn(move || {
                    for j in 0..10 {
                        write_atomic(&p, format!("worker-{i}-iter-{j}").as_bytes()).unwrap();
                    }
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        let body = fs::read_to_string(&target).unwrap();
        assert!(body.starts_with("worker-"));
        let leftovers: Vec<_> = fs::read_dir(&d)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "并发写盘后不应残留临时文件");
    }
}
