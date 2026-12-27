//! The native half of the in-app updater (src/update.ts decides what to offer and when).
//!
//! The web view cannot ask the developer's server itself, because that server sends no CORS header.
//! A package is only taken from this app's own GitHub releases, and it is only installed when it has
//! the SHA-256 that GitHub gives for it.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use sha2::{Digest, Sha256};

/// The developer's server asks GitHub with its own key, so GitHub's 60 checks an hour do not apply.
const SOURCES: [&str; 2] = ["https://app-counter.hafijbd.workers.dev/v1/github", "https://api.github.com"];
const DOWNLOADS: &str = "https://github.com/Hafij-DEU/Scan/releases/download/";
/// What the name of this system's package ends with. The portable exe does not match: it is never replaced.
const PACKAGE: &str = if cfg!(windows) { "-setup-x64.exe" } else { "-amd64.deb" };

fn agent(seconds: u64) -> ureq::Agent {
    ureq::Agent::config_builder()
        .https_only(true)
        .timeout_global(Some(Duration::from_secs(seconds)))
        .build()
        .into()
}

/// GitHub's description of the newest release, as JSON text.
pub fn latest(source: usize) -> Result<String, String> {
    let from = SOURCES.get(source).ok_or("no such source")?;
    agent(15)
        .get(format!("{from}/repos/Hafij-DEU/Scan/releases/latest"))
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", "reefora-update")
        .call()
        .and_then(|mut r| r.body_mut().read_to_string())
        .map_err(|e| e.to_string())
}

/// Whether Update can install here: this copy came from the .deb or from the Windows setup.
/// The portable exe has no uninstaller next to it.
pub fn installable() -> bool {
    std::env::current_exe().is_ok_and(|exe| {
        if cfg!(windows) {
            exe.with_file_name("uninstall.exe").exists()
        } else {
            exe.starts_with("/usr") && Path::new("/usr/bin/apt-get").exists()
        }
    })
}

/// The file name, when the address is a package of this app for this system.
fn package_name<'a>(url: &'a str, ending: &str) -> Option<&'a str> {
    let (tag, name) = url.strip_prefix(DOWNLOADS)?.split_once('/')?;
    let plain = |s: &str| s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'));
    (plain(tag) && plain(name) && name.starts_with("DocScan-") && name.ends_with(ending)).then_some(name)
}

/// Copies the package and compares its hash. `total` 0: the size is unknown and the percent is -1.
fn copy_checked(from: &mut impl Read, to: &mut impl Write, sha256: &str, total: u64, progress: impl Fn(i32)) -> Result<(), String> {
    let (mut hash, mut part, mut done, mut shown) = (Sha256::new(), vec![0; 64 * 1024], 0u64, None);
    loop {
        let n = from.read(&mut part).map_err(|e| format!("The download failed: {e}"))?;
        if n == 0 {
            break;
        }
        hash.update(&part[..n]);
        to.write_all(&part[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        let percent = (done * 100).checked_div(total).map_or(-1, |p| p.min(100) as i32);
        if shown != Some(percent) {
            shown = Some(percent);
            progress(percent);
        }
    }
    let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if got != sha256.to_ascii_lowercase() {
        return Err("The download does not match its checksum, so it was not installed".into());
    }
    Ok(())
}

/// Downloads the package into its own new folder and returns the checked file.
fn download(url: &str, sha256: &str, progress: impl Fn(i32)) -> Result<(tempfile::TempDir, PathBuf), String> {
    let name = package_name(url, PACKAGE).ok_or("This is not a package of Reefora Scan")?;
    let dir = tempfile::Builder::new().prefix("reefora-update-").tempdir().map_err(|e| e.to_string())?;
    let path = dir.path().join(name);
    let answer = agent(900)
        .get(url)
        .header("User-Agent", "reefora-update")
        .call()
        .map_err(|e| format!("The download failed: {e}"))?;
    let total = answer
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok()?.parse().ok())
        .unwrap_or(0);
    let mut file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    copy_checked(&mut answer.into_body().into_reader(), &mut file, sha256, total, progress)?;
    file.sync_all().map_err(|e| e.to_string())?;
    Ok((dir, path))
}

/// Downloads, checks and installs. Linux: asks for the password and returns when it is installed.
/// Windows: starts the setup and returns; the app has to close now, and the setup opens it again.
pub fn install(url: &str, sha256: &str, progress: impl Fn(i32)) -> Result<(), String> {
    if !installable() {
        return Err("This copy cannot update itself".into());
    }
    let (dir, path) = download(url, sha256, progress)?;
    if cfg!(windows) {
        // The arguments of Tauri's own updater: only a progress bar, start the app again, keep the shortcuts.
        Command::new(&path).args(["/P", "/R", "/UPDATE"]).spawn().map_err(|e| format!("The setup did not start: {e}"))?;
        let _ = dir.keep(); // the setup runs from it
        return Ok(());
    }
    let out = Command::new("pkexec")
        .args(["apt-get", "install", "-y"])
        .arg(&path)
        .output()
        .map_err(|e| format!("Could not ask for the password: {e}"))?;
    match out.status.code() {
        Some(0) => Ok(()),
        Some(126 | 127) => Err("Cancelled".into()),
        _ => Err(String::from_utf8_lossy(&out.stderr)
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("The installation failed")
            .to_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    #[test]
    fn only_the_file_with_the_right_hash_passes() {
        let (mut out, seen) = (Vec::new(), RefCell::new(Vec::new()));
        copy_checked(&mut &b"abc"[..], &mut out, ABC, 3, |p| seen.borrow_mut().push(p)).unwrap();
        assert_eq!((out.as_slice(), seen.into_inner()), (&b"abc"[..], vec![100]));
        assert!(copy_checked(&mut &b"abc"[..], &mut Vec::new(), &ABC.to_uppercase(), 0, |p| assert_eq!(p, -1)).is_ok());
        for other in ["", &ABC.replace('b', "c")] {
            assert!(copy_checked(&mut &b"abc"[..], &mut Vec::new(), other, 3, |_| ()).unwrap_err().contains("checksum"));
        }
    }

    #[test]
    fn only_packages_of_this_app_and_system_are_taken() {
        let own = format!("{DOWNLOADS}v1.10.0/DocScan-1.10.0-amd64.deb");
        assert_eq!(package_name(&own, "-amd64.deb"), Some("DocScan-1.10.0-amd64.deb"));
        assert_eq!(package_name(&own, "-setup-x64.exe"), None);
        assert_eq!(package_name(&format!("{DOWNLOADS}v1.10.0/DocScan-1.10.0-portable-x64.exe"), "-setup-x64.exe"), None);
        for url in [
            "https://example.com/DocScan-1.10.0-amd64.deb",
            "https://github.com/Other/Scan/releases/download/v1.10.0/DocScan-1.10.0-amd64.deb",
            &format!("{DOWNLOADS}v1.10.0/../DocScan-1.10.0-amd64.deb"),
            &format!("{DOWNLOADS}v1.10.0/DocScan-1\\..\\x-amd64.deb"),
            &format!("{DOWNLOADS}v1.10.0/other-amd64.deb"),
        ] {
            assert_eq!(package_name(url, "-amd64.deb"), None, "{url}");
        }
    }

    /// `cargo test -- --ignored`: asks the real servers.
    #[test]
    #[ignore]
    fn live() {
        for source in 0..SOURCES.len() {
            assert!(latest(source).unwrap().contains("\"tag_name\""), "{source}");
        }
        let url = format!("{DOWNLOADS}v0.5.0/DocScan-0.5.0-amd64.deb");
        assert!(download(&url, ABC, |_| ()).unwrap_err().contains("checksum"));
    }
}
