pub mod codec;
pub mod executor;
pub mod keys;
pub mod manager;
pub mod protocol;

pub use codec::{read_json_frame, write_json_frame};
pub use executor::{
    check_target_dir_writable, compute_file_sha256_and_size, download_verified_exe,
    run_complete_upgrade_helper, spawn_cleanup_staged_task, spawn_self_replace_helper,
    verify_pe_structure, verify_staged_pe_exe, write_upgrade_ready_signal, MAX_UPGRADE_EXE_BYTES,
    MIN_UPGRADE_EXE_BYTES,
};
pub use keys::{
    default_admin_key_path, embedded_admin_public_key, embedded_allowed_release_prefix,
    generate_admin_secret_key, load_admin_secret_key, parse_admin_public_key,
    DEFAULT_ALLOWED_GITHUB_RELEASE_PREFIX, DEFAULT_UPGRADE_ADMIN_PUBLIC_KEY_HEX,
    UPGRADE_ALPN_PROTOCOL, UPGRADE_TOKEN_PREFIX,
};
pub use manager::{
    UpgradeEventCallback, UpgradeExitCallback, UpgradeManager, UpgradePrefs, UpgradePromptCallback,
    UpgradeStage, UpgradeStatusSnapshot, UpgradeTriggerSource, UPGRADE_STREAM_TAG,
};
pub use protocol::{
    canonical_manifest_bytes, challenge_signing_bytes, parse_semver_tuple, sign_challenge_request,
    sign_manifest, validate_download_url, validate_manifest_fields, SignedUpgradeEnvelope,
    UpgradeChallenge, UpgradeClientRequest, UpgradeManifest, UpgradePolicy, UpgradeRpcKind,
    UpgradeServerReply, UpgradeVerifier, UPGRADE_PROTOCOL_VERSION,
};

use std::fmt;

#[derive(Debug)]
pub enum UpgradeError {
    InvalidKey(String),
    Unauthorized(String),
    InvalidSignature(String),
    InvalidManifest(String),
    Expired,
    ReplayedNonce,
    Network(String),
    Integrity(String),
    Io(String),
    InvalidState(String),
}

impl fmt::Display for UpgradeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidKey(s) => write!(f, "管理员密钥非法：{s}"),
            Self::Unauthorized(s) => write!(f, "未授权的升级管理端：{s}"),
            Self::InvalidSignature(s) => write!(f, "升级签名校验失败：{s}"),
            Self::InvalidManifest(s) => write!(f, "升级指令无效：{s}"),
            Self::Expired => write!(f, "升级指令已过期"),
            Self::ReplayedNonce => write!(f, "检测到重放升级指令"),
            Self::Network(s) => write!(f, "网络传输失败：{s}"),
            Self::Integrity(s) => write!(f, "安装包完整性校验失败：{s}"),
            Self::Io(s) => write!(f, "文件系统操作失败：{s}"),
            Self::InvalidState(s) => write!(f, "升级状态冲突：{s}"),
        }
    }
}

impl std::error::Error for UpgradeError {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::upgrade::codec::{hex_encode, now_epoch_ms, random_hex_16};
    use iroh::endpoint::presets;
    use iroh::{Endpoint, EndpointAddr, SecretKey};
    use sha2::{Digest, Sha256};
    use std::fs;
    use std::net::SocketAddr;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn build_minimal_valid_pe_exe() -> Vec<u8> {
        let mut buf = vec![0u8; 1024];
        buf[0] = 0x4D;
        buf[1] = 0x5A;
        let pe_off: u32 = 0x80;
        buf[0x3C..0x40].copy_from_slice(&pe_off.to_le_bytes());
        let o = pe_off as usize;
        buf[o..o + 4].copy_from_slice(b"PE\0\0");
        #[cfg(target_arch = "x86_64")]
        let (machine, magic): (u16, u16) = (0x8664, 0x020B);
        #[cfg(target_arch = "aarch64")]
        let (machine, magic): (u16, u16) = (0xAA64, 0x020B);
        #[cfg(target_arch = "x86")]
        let (machine, magic): (u16, u16) = (0x014C, 0x010B);
        buf[o + 4..o + 6].copy_from_slice(&machine.to_le_bytes());
        let num_sections: u16 = 1;
        buf[o + 6..o + 8].copy_from_slice(&num_sections.to_le_bytes());
        let opt_size: u16 = 0xF0;
        buf[o + 20..o + 22].copy_from_slice(&opt_size.to_le_bytes());
        let characteristics: u16 = 0x0002 | 0x0020;
        buf[o + 22..o + 24].copy_from_slice(&characteristics.to_le_bytes());
        let opt = o + 24;
        buf[opt..opt + 2].copy_from_slice(&magic.to_le_bytes());
        let entry_point: u32 = 0x1000;
        buf[opt + 16..opt + 20].copy_from_slice(&entry_point.to_le_bytes());
        let size_of_image: u32 = 0x2000;
        buf[opt + 56..opt + 60].copy_from_slice(&size_of_image.to_le_bytes());
        let size_of_headers: u32 = 0x200;
        buf[opt + 60..opt + 64].copy_from_slice(&size_of_headers.to_le_bytes());
        let sec = opt + opt_size as usize;
        buf[sec..sec + 5].copy_from_slice(b".text");
        let virt_size: u32 = 0x200;
        buf[sec + 8..sec + 12].copy_from_slice(&virt_size.to_le_bytes());
        let virt_addr: u32 = 0x1000;
        buf[sec + 12..sec + 16].copy_from_slice(&virt_addr.to_le_bytes());
        let raw_size: u32 = 0x200;
        buf[sec + 16..sec + 20].copy_from_slice(&raw_size.to_le_bytes());
        let raw_ptr: u32 = 0x200;
        buf[sec + 20..sec + 24].copy_from_slice(&raw_ptr.to_le_bytes());
        let sec_chars: u32 = 0x6000_0020;
        buf[sec + 36..sec + 40].copy_from_slice(&sec_chars.to_le_bytes());
        buf
    }

    fn sample_manifest(url: &str, sha256: &str, size_bytes: u64, now_ms: i64) -> UpgradeManifest {
        UpgradeManifest {
            protocol_version: UPGRADE_PROTOCOL_VERSION,
            nonce: random_hex_16(),
            version: "0.2.1".to_string(),
            download_url: url.to_string(),
            sha256: sha256.to_string(),
            size_bytes,
            release_notes: "优化单文件稳定性和安全校验".to_string(),
            issued_at_ms: now_ms - 1000,
            expires_at_ms: now_ms + 3_600_000,
        }
    }

    #[test]
    fn embedded_admin_key_and_repo_prefix_are_locked() {
        let pk = embedded_admin_public_key().expect("embedded admin pubkey");
        assert_eq!(pk.to_string(), DEFAULT_UPGRADE_ADMIN_PUBLIC_KEY_HEX);
        assert_eq!(
            embedded_allowed_release_prefix(),
            "https://github.com/Atong18/DuoCats/releases/download/"
        );
    }

    #[test]
    fn verifier_enforces_ed25519_duocats_allowlist_semver_and_anti_replay() {
        let admin_sk = SecretKey::generate();
        let attacker_sk = SecretKey::generate();
        let now = now_epoch_ms();
        let sha = hex_encode(&Sha256::digest(build_minimal_valid_pe_exe()));
        let good_url = format!("{DEFAULT_ALLOWED_GITHUB_RELEASE_PREFIX}v0.2.1/DuoCats-Windows-x64.exe");

        let mut verifier = UpgradeVerifier::new(admin_sk.public(), UpgradePolicy::default(), None);

        let valid_env = sign_manifest(&admin_sk, sample_manifest(&good_url, &sha, 1024, now));
        assert!(verifier.verify_envelope(&valid_env, Some("0.2.0"), now).is_ok());

        let token = valid_env.encode_token().expect("encode token");
        assert!(token.starts_with(UPGRADE_TOKEN_PREFIX));
        let decoded = SignedUpgradeEnvelope::decode_token(&token).expect("decode token");
        assert_eq!(decoded, valid_env);

        assert!(matches!(
            verifier.verify_envelope(&valid_env, Some("0.2.1"), now),
            Err(UpgradeError::InvalidManifest(_))
        ));
        assert!(matches!(
            verifier.verify_envelope(&valid_env, Some("0.3.0"), now),
            Err(UpgradeError::InvalidManifest(_))
        ));

        verifier.record_consumed_nonce(&valid_env.manifest.nonce).unwrap();
        assert!(matches!(
            verifier.verify_envelope(&valid_env, Some("0.2.0"), now),
            Err(UpgradeError::ReplayedNonce)
        ));

        let forged = sign_manifest(&attacker_sk, sample_manifest(&good_url, &sha, 1024, now));
        assert!(matches!(
            verifier.verify_envelope(&forged, Some("0.2.0"), now),
            Err(UpgradeError::InvalidSignature(_))
        ));

        let foreign = sign_manifest(
            &admin_sk,
            sample_manifest(
                "https://github.com/other/DuoCats/releases/download/v0.2.1/DuoCats.exe",
                &sha,
                1024,
                now,
            ),
        );
        assert!(matches!(
            verifier.verify_envelope(&foreign, Some("0.2.0"), now),
            Err(UpgradeError::InvalidManifest(_))
        ));

        let mut pre = sample_manifest(&good_url, &sha, 1024, now);
        pre.version = "0.2.1-rc1".to_string();
        assert!(matches!(
            verifier.verify_envelope(&sign_manifest(&admin_sk, pre), Some("0.2.0"), now),
            Err(UpgradeError::InvalidManifest(_))
        ));
    }

    #[tokio::test]
    async fn download_and_pe_structure_checks_reject_malformed_executables() {
        let dir = std::env::temp_dir().join(format!("duocats_upg_dl_{}", random_hex_16()));
        fs::create_dir_all(&dir).unwrap();

        let mut non_exec_pe = build_minimal_valid_pe_exe();
        let sec_chars_off = 0x80 + 24 + 0xF0 + 36;
        non_exec_pe[sec_chars_off..sec_chars_off + 4].copy_from_slice(&0x4000_0040u32.to_le_bytes());
        let non_exec_path = dir.join("non_exec.exe");
        fs::write(&non_exec_path, &non_exec_pe).unwrap();
        let non_exec_sha = hex_encode(&Sha256::digest(&non_exec_pe));
        assert!(matches!(
            verify_staged_pe_exe(&non_exec_path, &non_exec_sha, non_exec_pe.len() as u64),
            Err(UpgradeError::Integrity(_))
        ));

        let payload = build_minimal_valid_pe_exe();
        let sha = hex_encode(&Sha256::digest(&payload));
        let size = payload.len() as u64;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_body = Arc::new(payload);
        let server_body_c = Arc::clone(&server_body);
        let server = tokio::spawn(async move {
            if let Ok((mut sock, _)) = listener.accept().await {
                let mut req_buf = [0u8; 1024];
                let _ = sock.read(&mut req_buf).await;
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    server_body_c.len()
                );
                let _ = sock.write_all(head.as_bytes()).await;
                let _ = sock.write_all(&server_body_c).await;
            }
        });

        let http = executor::build_upgrade_http_client(10, true).unwrap();
        let dest = dir.join("ok.exe");
        download_verified_exe(
            &http,
            &format!("http://{addr}/DuoCats.exe"),
            &dest,
            &sha,
            size,
            |_, _| {},
        )
        .await
        .expect("download valid pe");
        assert!(verify_staged_pe_exe(&dest, &sha, size).is_ok());

        server.abort();
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn pending_envelope_reloads_and_rejects_tampering_and_iroh_enforces_admin_key() {
        let dir = std::env::temp_dir().join(format!("duocats_upg_iroh_{}", random_hex_16()));
        fs::create_dir_all(&dir).unwrap();

        let admin_sk = SecretKey::generate();
        let rogue_sk = SecretKey::generate();
        let mgr = Arc::new(UpgradeManager::new_with_options(
            dir.clone(),
            "0.2.0",
            admin_sk.public(),
            UpgradePrefs::default(),
            UpgradePolicy::default(),
            true,
        ));
        let prompted = Arc::new(AtomicBool::new(false));
        let prompted_c = Arc::clone(&prompted);
        mgr.set_callbacks(
            Arc::new(|_| {}),
            Arc::new(move |_| {
                prompted_c.store(true, Ordering::Release);
                Ok(())
            }),
            Arc::new(|| {}),
        );

        let target_ep = Endpoint::builder(presets::Minimal)
            .clear_ip_transports()
            .bind_addr(SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, 0)))
            .unwrap()
            .alpns(vec![UPGRADE_ALPN_PROTOCOL.to_vec()])
            .bind()
            .await
            .unwrap();
        let target_addr: EndpointAddr = target_ep.addr();
        let target_id = target_ep.id().to_string();

        let accept_ep = target_ep.clone();
        let accept_mgr = Arc::clone(&mgr);
        let accept_task = tokio::spawn(async move {
            while let Some(inc) = accept_ep.accept().await {
                let m = Arc::clone(&accept_mgr);
                let tid = target_id.clone();
                tokio::spawn(async move {
                    if let Ok(conn) = inc.await {
                        m.handle_incoming_iroh_connection(conn, tid).await;
                    }
                });
            }
        });

        let rogue_ep = Endpoint::builder(presets::Minimal)
            .clear_ip_transports()
            .bind_addr(SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, 0)))
            .unwrap()
            .secret_key(rogue_sk)
            .bind()
            .await
            .unwrap();
        let rogue_conn = rogue_ep
            .connect(target_addr.clone(), UPGRADE_ALPN_PROTOCOL)
            .await
            .unwrap();
        let rogue_res = tokio::time::timeout(Duration::from_secs(3), async {
            let (mut s, mut r) = rogue_conn.open_bi().await.ok()?;
            let _ = s.write_all(&[UPGRADE_STREAM_TAG]).await;
            read_json_frame::<_, UpgradeChallenge>(&mut r, 64 * 1024).await.ok()
        })
        .await;
        assert!(rogue_res.is_err() || rogue_res.unwrap().is_none());
        rogue_ep.close().await;

        let admin_ep = Endpoint::builder(presets::Minimal)
            .clear_ip_transports()
            .bind_addr(SocketAddr::from((std::net::Ipv4Addr::LOCALHOST, 0)))
            .unwrap()
            .secret_key(admin_sk.clone())
            .bind()
            .await
            .unwrap();
        let conn = admin_ep
            .connect(target_addr, UPGRADE_ALPN_PROTOCOL)
            .await
            .unwrap();
        let (mut send, mut recv) = conn.open_bi().await.unwrap();
        send.write_all(&[UPGRADE_STREAM_TAG]).await.unwrap();
        let challenge: UpgradeChallenge = read_json_frame(&mut recv, 64 * 1024).await.unwrap();
        assert_eq!(challenge.current_version, "0.2.0");

        let now = now_epoch_ms();
        let sha = hex_encode(&Sha256::digest(build_minimal_valid_pe_exe()));
        let url = format!("{DEFAULT_ALLOWED_GITHUB_RELEASE_PREFIX}v0.2.1/DuoCats-Windows-x64.exe");
        let env = sign_manifest(&admin_sk, sample_manifest(&url, &sha, 1024, now));
        let req = sign_challenge_request(&admin_sk, &challenge, UpgradeRpcKind::Push, now, Some(env));
        write_json_frame(&mut send, &req, 64 * 1024).await.unwrap();
        let _ = send.finish();

        let reply: UpgradeServerReply = read_json_frame(&mut recv, 64 * 1024).await.unwrap();
        assert!(reply.ok);
        assert_eq!(reply.mode, "prompting");
        assert!(prompted.load(Ordering::Acquire));

        let restored = UpgradeManager::new_with_options(
            dir.clone(),
            "0.2.0",
            admin_sk.public(),
            UpgradePrefs::default(),
            UpgradePolicy::default(),
            true,
        );
        assert_eq!(restored.snapshot().stage, UpgradeStage::Prompting);

        let pending_file = dir.join("upgrade_pending.json");
        let tampered = fs::read_to_string(&pending_file).unwrap().replace("0.2.1", "9.9.9");
        fs::write(&pending_file, tampered).unwrap();
        let rejected = UpgradeManager::new_with_options(
            dir.clone(),
            "0.2.0",
            admin_sk.public(),
            UpgradePrefs::default(),
            UpgradePolicy::default(),
            true,
        );
        assert_eq!(rejected.snapshot().stage, UpgradeStage::Idle);

        accept_task.abort();
        admin_ep.close().await;
        target_ep.close().await;
        let _ = fs::remove_dir_all(&dir);
    }
}
