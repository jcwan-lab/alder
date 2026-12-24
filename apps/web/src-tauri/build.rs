fn main() {
    println!(
        "cargo:rustc-env=ALDER_TARGET={}",
        std::env::var("TARGET").unwrap()
    );
    tauri_build::build()
}
