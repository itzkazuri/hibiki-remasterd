use std::env;
use std::fs;
use std::path::PathBuf;

const DEFAULT_DISCORD_CLIENT_ID: &str = "1586177412331343935";

fn main() {
    // Discord application ID for Rich Presence. This is a public ID (no client
    // secret is used for Discord IPC); override it at build time through
    // HIBIKI_DISCORD_CLIENT_ID if needed.
    println!("cargo:rerun-if-env-changed=HIBIKI_DISCORD_CLIENT_ID");
    let discord_client_id = env::var("HIBIKI_DISCORD_CLIENT_ID")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| DEFAULT_DISCORD_CLIENT_ID.to_string());
    println!("cargo:rustc-env=HIBIKI_DISCORD_CLIENT_ID={discord_client_id}");

    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let services_dir = manifest_dir
        .parent()
        .map(|root| root.join("services"))
        .unwrap_or_else(|| manifest_dir.join("services"));

    let sidecar_name = if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        "ytpmusic.exe"
    } else {
        "ytpmusic"
    };
    let sidecar_path = services_dir.join("dist").join(sidecar_name);
    let embed_path = out_dir.join("embedded-sidecar.bin");

    println!("cargo:rerun-if-changed={}", sidecar_path.display());
    println!(
        "cargo:rerun-if-changed={}",
        services_dir.join("dist").display()
    );

    if sidecar_path.is_file() {
        fs::copy(&sidecar_path, &embed_path).expect("failed to copy sidecar for embedding");
    } else {
        // Keep the build valid for development and `cargo check` before the
        // Python sidecar has been compiled; ytmusic.rs falls back to the
        // script/venv runner when the embedded bytes are empty.
        fs::write(&embed_path, []).expect("failed to create empty sidecar placeholder");
    }

    tauri_build::build()
}
