use crate::upgrade::codec::{hex_decode, hex_encode};
use crate::upgrade::UpgradeError;
use iroh::{PublicKey, SecretKey};
use std::fs;
use std::path::{Path, PathBuf};

pub const UPGRADE_ALPN_PROTOCOL: &[u8] = b"duocats/upgrade-v1";
pub const UPGRADE_TOKEN_PREFIX: &str = "duoup1:";
pub const DEFAULT_ALLOWED_GITHUB_RELEASE_PREFIX: &str =
    "https://github.com/Atong18/DuoCats/releases/download/";
pub const DEFAULT_UPGRADE_ADMIN_PUBLIC_KEY_HEX: &str =
    "55306833867247ad6d7e67af800111b29dc450a6723674148f34920b89441ade";

pub fn default_admin_key_path() -> PathBuf {
    #[cfg(windows)]
    if let Ok(profile) = std::env::var("USERPROFILE") {
        let trimmed = profile.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed)
                .join(".duocats-admin")
                .join("upgrade_admin.key");
        }
    }

    if let Ok(home) = std::env::var("HOME") {
        let trimmed = home.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed)
                .join(".duocats-admin")
                .join("upgrade_admin.key");
        }
    }

    PathBuf::from(".duocats-admin").join("upgrade_admin.key")
}

pub fn embedded_allowed_release_prefix() -> String {
    let raw = option_env!("DUOCATS_UPGRADE_REPO_PREFIX")
        .unwrap_or(DEFAULT_ALLOWED_GITHUB_RELEASE_PREFIX)
        .trim();
    if raw.ends_with('/') {
        raw.to_string()
    } else {
        format!("{raw}/")
    }
}

pub fn parse_admin_public_key(hex_str: &str) -> Result<PublicKey, UpgradeError> {
    let decoded = hex_decode(hex_str)
        .map_err(|e| UpgradeError::InvalidKey(format!("公钥十六进制解析失败：{e}")))?;
    let bytes: [u8; 32] = decoded
        .try_into()
        .map_err(|_| UpgradeError::InvalidKey("公钥长度必须为 32 字节".to_string()))?;
    if bytes == [0u8; 32] {
        return Err(UpgradeError::InvalidKey("升级管理端公钥尚未配置".to_string()));
    }
    PublicKey::from_bytes(&bytes)
        .map_err(|e| UpgradeError::InvalidKey(format!("无效 Ed25519 公钥：{e}")))
}

pub fn embedded_admin_public_key() -> Result<PublicKey, UpgradeError> {
    let raw = option_env!("DUOCATS_UPGRADE_ADMIN_PUBKEY")
        .unwrap_or(DEFAULT_UPGRADE_ADMIN_PUBLIC_KEY_HEX);
    parse_admin_public_key(raw)
}

pub fn load_admin_secret_key(path: &Path) -> Result<SecretKey, UpgradeError> {
    let text = fs::read_to_string(path).map_err(|e| {
        UpgradeError::InvalidKey(format!("读取私钥失败（{}）：{e}", path.display()))
    })?;
    let decoded = hex_decode(&text)
        .map_err(|e| UpgradeError::InvalidKey(format!("私钥十六进制解析失败：{e}")))?;
    let bytes: [u8; 32] = decoded
        .try_into()
        .map_err(|_| UpgradeError::InvalidKey("私钥长度必须为 32 字节".to_string()))?;
    Ok(SecretKey::from_bytes(&bytes))
}

pub fn generate_admin_secret_key(path: &Path, force: bool) -> Result<PublicKey, UpgradeError> {
    if path.exists() && !force {
        return Err(UpgradeError::InvalidKey(format!(
            "私钥已存在（{}），为防止误覆盖已中止；如需重置请显式传入 --force",
            path.display()
        )));
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| UpgradeError::Io(format!("创建私钥目录失败（{}）：{e}", parent.display())))?;
    }
    let key = SecretKey::generate();
    let pubkey = key.public();
    let encoded = format!("{}\n", hex_encode(&key.to_bytes()));
    write_restricted_secret_file(path, encoded.as_bytes())?;
    Ok(pubkey)
}

#[cfg(windows)]
fn write_restricted_secret_file(path: &Path, secret_bytes: &[u8]) -> Result<(), UpgradeError> {
    use std::io::Write;
    let tmp = path.with_extension(format!("keytmp.{}", crate::upgrade::codec::random_hex_16()));
    let create_res = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .map_err(|e| UpgradeError::Io(format!("创建临时私钥文件失败：{e}")));
    let _empty = create_res?;
    drop(_empty);

    if let Err(err) = restrict_private_key_permissions(&tmp) {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }

    let write_res = (|| -> Result<(), UpgradeError> {
        let mut f = fs::OpenOptions::new()
            .write(true)
            .truncate(true)
            .open(&tmp)
            .map_err(|e| UpgradeError::Io(format!("打开受限临时私钥文件失败：{e}")))?;
        f.write_all(secret_bytes)
            .map_err(|e| UpgradeError::Io(format!("写入私钥内容失败：{e}")))?;
        f.sync_all()
            .map_err(|e| UpgradeError::Io(format!("刷盘私钥文件失败：{e}")))?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }

    if path.exists() {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Storage::FileSystem::{ReplaceFileW, REPLACE_FILE_FLAGS};
        if let Err(err) = restrict_private_key_permissions(path) {
            let _ = fs::remove_file(&tmp);
            return Err(err);
        }
        let bak = path.with_extension(format!("keybak.{}", crate::upgrade::codec::random_hex_16()));
        let dst_w: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let src_w: Vec<u16> = tmp.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let bak_w: Vec<u16> = bak.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let res = unsafe {
            ReplaceFileW(
                PCWSTR::from_raw(dst_w.as_ptr()),
                PCWSTR::from_raw(src_w.as_ptr()),
                PCWSTR::from_raw(bak_w.as_ptr()),
                REPLACE_FILE_FLAGS(0),
                None,
                None,
            )
        };
        if let Err(err) = res {
            let _ = fs::remove_file(&tmp);
            if !path.exists() && bak.exists() {
                if let Err(rb_err) = fs::rename(&bak, path) {
                    return Err(UpgradeError::Io(format!(
                        "原子替换受限私钥失败（{err}），且从备份恢复旧私钥失败：{rb_err}"
                    )));
                }
            }
            return Err(UpgradeError::Io(format!(
                "原子替换受限私钥文件失败（{}）：{err}",
                path.display()
            )));
        }
        let _ = fs::remove_file(&bak);
    } else if let Err(err) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(UpgradeError::Io(format!(
            "提交受限私钥文件失败（{}）：{err}",
            path.display()
        )));
    }
    Ok(())
}

#[cfg(not(windows))]
fn write_restricted_secret_file(path: &Path, secret_bytes: &[u8]) -> Result<(), UpgradeError> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;

    let tmp = path.with_extension(format!("keytmp.{}", crate::upgrade::codec::random_hex_16()));
    let write_res = (|| -> Result<(), UpgradeError> {
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&tmp)
            .map_err(|e| UpgradeError::Io(format!("以 0600 权限创建临时私钥文件失败：{e}")))?;
        f.write_all(secret_bytes)
            .map_err(|e| UpgradeError::Io(format!("写入私钥内容失败：{e}")))?;
        f.sync_all()
            .map_err(|e| UpgradeError::Io(format!("刷盘私钥文件失败：{e}")))?;
        Ok(())
    })();
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }
    if let Err(err) = restrict_private_key_permissions(&tmp) {
        let _ = fs::remove_file(&tmp);
        return Err(err);
    }
    if let Err(err) = fs::rename(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(UpgradeError::Io(format!(
            "提交受限私钥文件失败（{}）：{err}",
            path.display()
        )));
    }
    Ok(())
}

#[cfg(windows)]
fn restrict_private_key_permissions(path: &Path) -> Result<(), UpgradeError> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let username = std::env::var("USERNAME").unwrap_or_default();
    if username.trim().is_empty() {
        return Err(UpgradeError::Io("无法获取当前用户名，私钥权限收紧失败".to_string()));
    }
    let grant_user = format!("{}:(R,W)", username.trim());
    let output = Command::new("icacls")
        .arg(path)
        .arg("/inheritance:r")
        .arg("/grant:r")
        .arg(&grant_user)
        .arg("SYSTEM:(F)")
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| UpgradeError::Io(format!("调用 icacls 收紧私钥权限失败：{e}")))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(UpgradeError::Io(format!(
            "icacls 收紧私钥权限返回错误（{}）：{}",
            output.status,
            stderr.trim()
        )));
    }
    Ok(())
}

#[cfg(not(windows))]
fn restrict_private_key_permissions(path: &Path) -> Result<(), UpgradeError> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))
        .map_err(|e| UpgradeError::Io(format!("设置私钥权限 0600 失败：{e}")))
}
