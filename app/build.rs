// DuoCats, by AT SCIENCE LAB and contributors. MIT License.
// Collects the page next to the program, so that only the page goes into the exe.
use std::{fs, path::Path};

fn copy(from: &Path, to: &Path) {
    if from.is_dir() {
        fs::create_dir_all(to).unwrap();
        for e in fs::read_dir(from).unwrap() {
            let e = e.unwrap();
            copy(&e.path(), &to.join(e.file_name()));
        }
    } else {
        fs::copy(from, to).unwrap();
    }
}

fn main() {
    println!("cargo:rerun-if-changed=../index.html");
    println!("cargo:rerun-if-changed=../upgrade.html");
    println!("cargo:rerun-if-changed=../src");
    let _ = fs::remove_dir_all("dist");
    fs::create_dir_all("dist").unwrap();
    copy(Path::new("../index.html"), Path::new("dist/index.html"));
    copy(Path::new("../upgrade.html"), Path::new("dist/upgrade.html"));
    copy(Path::new("../src"), Path::new("dist/src"));
    tauri_build::build()
}
