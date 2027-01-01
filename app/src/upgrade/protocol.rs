use crate::upgrade::codec::{
    atomic_write_json, decode_base64url, encode_base64url, hex_decode, hex_encode,
    read_json_or_default,
};
use crate::upgrade::{
    embedded_allowed_release_prefix, UpgradeError, MAX_UPGRADE_EXE_BYTES, MIN_UPGRADE_EXE_BYTES,
    UPGRADE_TOKEN_PREFIX,
};
use iroh::{PublicKey, SecretKey, Signature};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::path::PathBuf;

pub const UPGRADE_PROTOCOL_VERSION: u32 = 1;
const MANIFEST_DOMAIN: &[u8] = b"duocats-upgrade-manifest-v1\0";
const CHALLENGE_DOMAIN: &[u8] = b"duocats-upgrade-challenge-v1\0";
const MAX_REPLAY_ENTRIES: usize = 256;
const MAX_RELEASE_NOTES_CHARS: usize = 2000;
const MAX_MANIFEST_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_CLOCK_SKEW_MS: i64 = 5 * 60 * 1000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpgradeManifest {
    pub protocol_version: u32,
    pub nonce: String,
    pub version: String,
    pub download_url: String,
    pub sha256: String,
    pub size_bytes: u64,
    #[serde(default)]
    pub release_notes: String,
    pub issued_at_ms: i64,
    pub expires_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SignedUpgradeEnvelope {
    pub manifest: UpgradeManifest,
    pub signature_hex: String,
}

impl SignedUpgradeEnvelope {
    pub fn encode_token(&self) -> Result<String, UpgradeError> {
        let raw = serde_json::to_vec(self)
            .map_err(|e| UpgradeError::InvalidManifest(format!("编码升级指令失败：{e}")))?;
        Ok(format!("{UPGRADE_TOKEN_PREFIX}{}", encode_base64url(&raw)))
    }

    pub fn decode_token(encoded: &str) -> Result<Self, UpgradeError> {
        let payload = encoded
            .trim()
            .strip_prefix(UPGRADE_TOKEN_PREFIX)
            .ok_or_else(|| UpgradeError::InvalidManifest("升级码缺少 duoup1: 前缀".to_string()))?;
        let raw = decode_base64url(payload)
            .map_err(|e| UpgradeError::InvalidManifest(format!("升级码 Base64URL 解析失败：{e}")))?;
        if raw.len() > 32 * 1024 {
            return Err(UpgradeError::InvalidManifest("升级码体积超出安全上限".to_string()));
        }
        serde_json::from_slice(&raw)
            .map_err(|e| UpgradeError::InvalidManifest(format!("升级码 JSON 解析失败：{e}")))
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UpgradeRpcKind {
    Ping,
    Push,
}

impl UpgradeRpcKind {
    fn tag(self) -> &'static str {
        match self {
            Self::Ping => "ping",
            Self::Push => "push",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpgradeChallenge {
    pub protocol_version: u32,
    pub target_node_id: String,
    pub current_version: String,
    pub auto_upgrade_enabled: bool,
    pub challenge_hex: String,
    pub server_time_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpgradeClientRequest {
    pub kind: UpgradeRpcKind,
    pub client_time_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub envelope: Option<SignedUpgradeEnvelope>,
    pub challenge_signature_hex: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpgradeServerReply {
    pub ok: bool,
    pub mode: String,
    pub current_version: String,
    pub auto_upgrade_enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_version: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone)]
pub struct UpgradePolicy {
    pub allowed_url_prefix: String,
    pub allow_insecure_loopback_http: bool,
    pub max_exe_bytes: u64,
    pub challenge_clock_skew_ms: i64,
    pub max_manifest_ttl_ms: i64,
}

impl Default for UpgradePolicy {
    fn default() -> Self {
        Self {
            allowed_url_prefix: embedded_allowed_release_prefix(),
            allow_insecure_loopback_http: false,
            max_exe_bytes: MAX_UPGRADE_EXE_BYTES,
            challenge_clock_skew_ms: DEFAULT_CLOCK_SKEW_MS,
            max_manifest_ttl_ms: MAX_MANIFEST_TTL_MS,
        }
    }
}

pub fn parse_semver_tuple(raw: &str) -> Result<(u64, u64, u64), UpgradeError> {
    let trimmed = raw.trim();
    let cleaned = trimmed.strip_prefix('v').unwrap_or(trimmed);
    if cleaned.contains('-') || cleaned.contains('+') {
        return Err(UpgradeError::InvalidManifest(format!(
            "仅接受正式版三段式版本号 X.Y.Z（禁止预发布或构建后缀）：{raw}"
        )));
    }
    let parts: Vec<&str> = cleaned.split('.').collect();
    if parts.len() != 3 || parts.iter().any(|p| p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit())) {
        return Err(UpgradeError::InvalidManifest(format!(
            "版本号必须严格符合 X.Y.Z 纯数字格式：{raw}"
        )));
    }
    let major = parts[0]
        .parse::<u64>()
        .map_err(|_| UpgradeError::InvalidManifest(format!("无效主版本号：{raw}")))?;
    let minor = parts[1]
        .parse::<u64>()
        .map_err(|_| UpgradeError::InvalidManifest(format!("无效次版本号：{raw}")))?;
    let patch = parts[2]
        .parse::<u64>()
        .map_err(|_| UpgradeError::InvalidManifest(format!("无效修订版本号：{raw}")))?;
    Ok((major, minor, patch))
}

fn push_len_prefixed(buf: &mut Vec<u8>, bytes: &[u8]) {
    buf.extend_from_slice(&(bytes.len() as u32).to_le_bytes());
    buf.extend_from_slice(bytes);
}

pub fn canonical_manifest_bytes(manifest: &UpgradeManifest) -> Vec<u8> {
    let mut buf = Vec::with_capacity(256);
    buf.extend_from_slice(MANIFEST_DOMAIN);
    buf.extend_from_slice(&manifest.protocol_version.to_le_bytes());
    push_len_prefixed(&mut buf, manifest.nonce.as_bytes());
    push_len_prefixed(&mut buf, manifest.version.as_bytes());
    push_len_prefixed(&mut buf, manifest.download_url.as_bytes());
    push_len_prefixed(&mut buf, manifest.sha256.to_ascii_lowercase().as_bytes());
    buf.extend_from_slice(&manifest.size_bytes.to_le_bytes());
    push_len_prefixed(&mut buf, manifest.release_notes.as_bytes());
    buf.extend_from_slice(&manifest.issued_at_ms.to_le_bytes());
    buf.extend_from_slice(&manifest.expires_at_ms.to_le_bytes());
    buf
}

pub fn challenge_signing_bytes(
    challenge_hex: &str,
    target_node_id: &str,
    kind: UpgradeRpcKind,
    client_time_ms: i64,
    manifest_signature_hex: Option<&str>,
) -> Vec<u8> {
    let mut buf = Vec::with_capacity(192);
    buf.extend_from_slice(CHALLENGE_DOMAIN);
    push_len_prefixed(&mut buf, challenge_hex.as_bytes());
    push_len_prefixed(&mut buf, target_node_id.as_bytes());
    push_len_prefixed(&mut buf, kind.tag().as_bytes());
    buf.extend_from_slice(&client_time_ms.to_le_bytes());
    push_len_prefixed(&mut buf, manifest_signature_hex.unwrap_or("").as_bytes());
    buf
}

pub fn sign_manifest(secret: &SecretKey, mut manifest: UpgradeManifest) -> SignedUpgradeEnvelope {
    manifest.sha256 = manifest.sha256.trim().to_ascii_lowercase();
    manifest.download_url = manifest.download_url.trim().to_string();
    let payload = canonical_manifest_bytes(&manifest);
    let sig = secret.sign(&payload);
    SignedUpgradeEnvelope {
        manifest,
        signature_hex: hex_encode(&sig.to_bytes()),
    }
}

pub fn sign_challenge_request(
    secret: &SecretKey,
    challenge: &UpgradeChallenge,
    kind: UpgradeRpcKind,
    client_time_ms: i64,
    envelope: Option<SignedUpgradeEnvelope>,
) -> UpgradeClientRequest {
    let manifest_sig = envelope.as_ref().map(|e| e.signature_hex.as_str());
    let msg = challenge_signing_bytes(
        &challenge.challenge_hex,
        &challenge.target_node_id,
        kind,
        client_time_ms,
        manifest_sig,
    );
    let sig = secret.sign(&msg);
    UpgradeClientRequest {
        kind,
        client_time_ms,
        envelope,
        challenge_signature_hex: hex_encode(&sig.to_bytes()),
    }
}

fn decode_signature(sig_hex: &str) -> Result<Signature, UpgradeError> {
    let bytes = hex_decode(sig_hex)
        .map_err(|e| UpgradeError::InvalidSignature(format!("签名十六进制格式错误：{e}")))?;
    let arr: [u8; 64] = bytes
        .try_into()
        .map_err(|_| UpgradeError::InvalidSignature("Ed25519 签名长度必须为 64 字节".to_string()))?;
    Ok(Signature::from_bytes(&arr))
}

fn validate_sha256_hex(raw: &str) -> Result<(), UpgradeError> {
    if raw.len() != 64 || !raw.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(UpgradeError::InvalidManifest(
            "sha256 必须为 64 位十六进制摘要".to_string(),
        ));
    }
    Ok(())
}

pub fn validate_download_url(url: &str, policy: &UpgradePolicy) -> Result<(), UpgradeError> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err(UpgradeError::InvalidManifest("下载地址为空或超长".to_string()));
    }
    if trimmed.contains('\\') || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(UpgradeError::InvalidManifest("下载地址包含非法字符".to_string()));
    }

    let parsed = Url::parse(trimmed)
        .map_err(|e| UpgradeError::InvalidManifest(format!("下载地址 URL 解析失败：{e}")))?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(UpgradeError::InvalidManifest("下载地址禁止携带认证凭据".to_string()));
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(UpgradeError::InvalidManifest("下载地址禁止携带 query 或 fragment 参数".to_string()));
    }

    let path = parsed.path();
    if path.split('/').any(|seg| seg == ".." || seg == ".")
        || !path.to_ascii_lowercase().ends_with(".exe")
    {
        return Err(UpgradeError::InvalidManifest(
            "升级产物路径非法或不是单文件 .exe".to_string(),
        ));
    }

    let allowed = Url::parse(&policy.allowed_url_prefix)
        .map_err(|e| UpgradeError::InvalidManifest(format!("白名单前缀配置非法：{e}")))?;

    let matches_allowed = parsed.scheme() == "https"
        && parsed.host_str().map(str::to_ascii_lowercase)
            == allowed.host_str().map(str::to_ascii_lowercase)
        && parsed.port_or_known_default() == allowed.port_or_known_default()
        && path.starts_with(allowed.path())
        && path.len() > allowed.path().len();

    if matches_allowed {
        return Ok(());
    }

    if policy.allow_insecure_loopback_http
        && parsed.scheme() == "http"
        && matches!(parsed.host_str(), Some("127.0.0.1") | Some("localhost"))
    {
        return Ok(());
    }

    Err(UpgradeError::InvalidManifest(format!(
        "下载地址未命中官方 GitHub Releases 白名单（仅允许 {} 下的 .exe）",
        policy.allowed_url_prefix
    )))
}

pub fn validate_manifest_fields(
    m: &UpgradeManifest,
    policy: &UpgradePolicy,
    current_version: Option<&str>,
    now_ms: i64,
) -> Result<(), UpgradeError> {
    if m.protocol_version != UPGRADE_PROTOCOL_VERSION {
        return Err(UpgradeError::InvalidManifest(format!(
            "不支持的升级协议版本：{}",
            m.protocol_version
        )));
    }
    if m.nonce.trim().len() < 8 || m.nonce.len() > 128 {
        return Err(UpgradeError::InvalidManifest("nonce 长度不合法".to_string()));
    }
    if m.version.trim().is_empty() || m.version.len() > 64 {
        return Err(UpgradeError::InvalidManifest("目标版本号不合法".to_string()));
    }
    let target_ver = parse_semver_tuple(&m.version)?;
    if let Some(cur_raw) = current_version {
        let cur_ver = parse_semver_tuple(cur_raw)?;
        if target_ver <= cur_ver {
            return Err(UpgradeError::InvalidManifest(format!(
                "目标版本（{}）必须高于当前版本（{}），拒绝同版本或降级覆盖",
                m.version, cur_raw
            )));
        }
    }
    if m.release_notes.chars().count() > MAX_RELEASE_NOTES_CHARS {
        return Err(UpgradeError::InvalidManifest("更新说明超过长度限制".to_string()));
    }
    validate_sha256_hex(&m.sha256)?;
    if m.size_bytes < MIN_UPGRADE_EXE_BYTES || m.size_bytes > policy.max_exe_bytes {
        return Err(UpgradeError::InvalidManifest(format!(
            "安装包体积超出安全范围（{} 字节，须位于 {}..={}）",
            m.size_bytes, MIN_UPGRADE_EXE_BYTES, policy.max_exe_bytes
        )));
    }
    if m.expires_at_ms <= m.issued_at_ms
        || m.expires_at_ms - m.issued_at_ms > policy.max_manifest_ttl_ms
    {
        return Err(UpgradeError::InvalidManifest("升级指令有效期范围异常".to_string()));
    }
    if now_ms > m.expires_at_ms
        || m.issued_at_ms > now_ms.saturating_add(policy.challenge_clock_skew_ms)
    {
        return Err(UpgradeError::Expired);
    }
    validate_download_url(&m.download_url, policy)?;
    Ok(())
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct PersistedReplayState {
    nonces: VecDeque<String>,
}

pub struct UpgradeVerifier {
    admin_public_key: PublicKey,
    policy: UpgradePolicy,
    replay_path: Option<PathBuf>,
    consumed_nonces: VecDeque<String>,
}

impl UpgradeVerifier {
    pub fn new(
        admin_public_key: PublicKey,
        policy: UpgradePolicy,
        replay_path: Option<PathBuf>,
    ) -> Self {
        let consumed_nonces = replay_path
            .as_ref()
            .and_then(|p| read_json_or_default::<PersistedReplayState>(p).ok())
            .map(|s| s.nonces)
            .unwrap_or_default();
        Self {
            admin_public_key,
            policy,
            replay_path,
            consumed_nonces,
        }
    }

    pub fn admin_public_key(&self) -> PublicKey {
        self.admin_public_key
    }

    pub fn policy(&self) -> &UpgradePolicy {
        &self.policy
    }

    pub fn verify_remote_identity(&self, remote: PublicKey) -> Result<(), UpgradeError> {
        if remote != self.admin_public_key {
            return Err(UpgradeError::Unauthorized(format!(
                "远端节点公钥与受信任升级管理端不匹配（{}）",
                remote
            )));
        }
        Ok(())
    }

    pub fn verify_challenge_request(
        &self,
        challenge: &UpgradeChallenge,
        request: &UpgradeClientRequest,
        now_ms: i64,
    ) -> Result<(), UpgradeError> {
        if (now_ms - request.client_time_ms).abs() > self.policy.challenge_clock_skew_ms {
            return Err(UpgradeError::Expired);
        }
        let sig = decode_signature(&request.challenge_signature_hex)?;
        let manifest_sig = request.envelope.as_ref().map(|e| e.signature_hex.as_str());
        let msg = challenge_signing_bytes(
            &challenge.challenge_hex,
            &challenge.target_node_id,
            request.kind,
            request.client_time_ms,
            manifest_sig,
        );
        self.admin_public_key
            .verify(&msg, &sig)
            .map_err(|e| UpgradeError::InvalidSignature(format!("实时挑战验签未通过：{e}")))
    }

    pub fn verify_envelope_with_options(
        &self,
        envelope: &SignedUpgradeEnvelope,
        current_version: Option<&str>,
        now_ms: i64,
        check_replay: bool,
    ) -> Result<(), UpgradeError> {
        let m = &envelope.manifest;
        validate_manifest_fields(m, &self.policy, current_version, now_ms)?;
        if check_replay && self.consumed_nonces.iter().any(|n| n == &m.nonce) {
            return Err(UpgradeError::ReplayedNonce);
        }

        let sig = decode_signature(&envelope.signature_hex)?;
        let payload = canonical_manifest_bytes(m);
        self.admin_public_key
            .verify(&payload, &sig)
            .map_err(|e| UpgradeError::InvalidSignature(format!("升级清单 Ed25519 验签失败：{e}")))
    }

    pub fn verify_envelope(
        &self,
        envelope: &SignedUpgradeEnvelope,
        current_version: Option<&str>,
        now_ms: i64,
    ) -> Result<(), UpgradeError> {
        self.verify_envelope_with_options(envelope, current_version, now_ms, true)
    }

    pub fn record_consumed_nonce(&mut self, nonce: &str) -> Result<(), UpgradeError> {
        if self.consumed_nonces.iter().any(|n| n == nonce) {
            return Ok(());
        }
        let mut next = self.consumed_nonces.clone();
        next.push_back(nonce.to_string());
        while next.len() > MAX_REPLAY_ENTRIES {
            next.pop_front();
        }
        if let Some(path) = &self.replay_path {
            atomic_write_json(path, &PersistedReplayState { nonces: next.clone() })
                .map_err(|e| UpgradeError::Io(format!("持久化防重放记录失败：{e}")))?;
        }
        self.consumed_nonces = next;
        Ok(())
    }
}
