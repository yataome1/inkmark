fn main() {
    println!("cargo:rerun-if-changed=icons/doc-md.ico");
    // Tauri 默认将主程序图标（icon.ico）嵌入为资源 ID 32512（IDI_APPLICATION）。
    // Windows PE 的 RT_GROUP_ICON 按 ID 升序排列，资源管理器取最小 ID 作为 exe 主图标；
    // 因此专属 Markdown 文档图标必须使用 > 32512 的 ID（32513，即 inkmark.exe,-32513，specs/019 FR-1906）。
    let windows = tauri_build::WindowsAttributes::new().append_rc_content("32513 ICON \"icons/doc-md.ico\"");
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to run tauri-build");
}
