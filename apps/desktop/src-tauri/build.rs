use std::{env, fs, path::PathBuf};

// A generated 1x1 icon keeps the foundation shell buildable until the licensed
// product icon is supplied by the release/asset slice. It is not a product asset.
const FOUNDATION_ICON: &[u8] = &[
    0, 0, 1, 0, 1, 0, 1, 1, 0, 0, 1, 0, 32, 0, 70, 0, 0, 0, 22, 0, 0, 0, 40, 0, 0, 0, 1, 0, 0, 0,
    2, 0, 0, 0, 1, 0, 32, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];
const FOUNDATION_ICON_PNG: &[u8] = &[
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
    0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 96, 96, 96, 96, 0, 0, 0, 5,
    0, 1, 165, 246, 69, 64, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
];

fn main() {
    let source_icons = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("icons");
    fs::create_dir_all(&source_icons).expect("foundation icon directory should be writable");
    fs::write(source_icons.join("icon.png"), FOUNDATION_ICON_PNG)
        .expect("foundation PNG should be writable");

    let icon_path = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR is set")).join("icon.ico");
    fs::write(&icon_path, FOUNDATION_ICON).expect("foundation icon should be writable");

    let windows = tauri_build::WindowsAttributes::new().window_icon_path(icon_path);
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("Tauri build configuration should be valid");
}
