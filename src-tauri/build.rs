fn main() {
    println!("cargo:rerun-if-changed=icons/doc-md.ico");
    // 将专属 Markdown 文档图标作为资源 ID 2 嵌入 Windows 可执行文件（inkmark.exe,-2，specs/019 FR-1906）
    let windows = tauri_build::WindowsAttributes::new().append_rc_content("2 ICON \"icons/doc-md.ico\"");
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to run tauri-build");
}
