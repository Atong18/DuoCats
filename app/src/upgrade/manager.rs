use crate::upgrade::codec::{
    atomic_write_json, hex_encode, now_epoch_ms, random_hex_16, read_json_or_default,
    read_json_frame, write_json_frame,
};
use crate::upgrade::executor::{
    build_upgrade_http_client, check_target_dir_writable, download_verified_exe,
    spawn_self_replace_helper, verify_staged_pe_exe,
};
use crate::upgrade::protocol::{
    SignedUpgradeEnvelope, UpgradeChallenge, UpgradeClientRequest, UpgradePolicy, UpgradeRpcKind,
    UpgradeServerReply, UpgradeVerifier, UPGRADE_PROTOCOL_VERSION,
};
use crate::upgrade::UpgradeError;
use iroh::endpoint::{Connection, VarInt};
use iroh::{PublicKey, SecretKey};
use serde::{Deserialize, Serialize};
use std::fs;
use std::future::Future;
use std::io::ErrorKind;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MAX_UPGRADE_RPC_FRAME_BYTES: usize = 64 * 1024;
pub const UPGRADE_STREAM_TAG: u8 = 0x55;
const STREAM_HANDSHAKE_TIMEOUT_SECS: u64 = 15;
const HTTP_DOWNLOAD_TIMEOUT_SECS: u64 = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UpgradeStage {
    Idle,
    Prompting,
    Downloading,
    Verifying,
    Applying,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UpgradeTriggerSource {
    IrohPush,
    ManualToken,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpgradePrefs {
    #[serde(default = "default_true")]
    pub upgrade_push_enabled: bool,
    #[serde(default)]
    pub auto_upgrade_enabled: bool,
}

fn default_true() -> bool {
    true
}

impl Default for UpgradePrefs {
    fn default() -> Self {
        Self {
            upgrade_push_enabled: true,
            auto_upgrade_enabled: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpgradeStatusSnapshot {
    pub revision: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trigger_source: Option<UpgradeTriggerSource>,
    pub current_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node_id: Option<String>,
    pub upgrade_push_enabled: bool,
    pub auto_upgrade_enabled: bool,
    pub stage: UpgradeStage,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release_notes: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub download_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sha256_prefix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    pub downloaded_bytes: u64,
    pub progress_percent: u8,
    pub verified_admin_pubkey_prefix: String,
    pub allowed_release_prefix: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    pub updated_at_ms: i64,
}

pub type UpgradeEventCallback = Arc<dyn Fn(&UpgradeStatusSnapshot) + Send + Sync>;
pub type UpgradePromptCallback =
    Arc<dyn Fn(&UpgradeStatusSnapshot) -> Result<(), String> + Send + Sync>;
pub type UpgradeExitCallback = Arc<dyn Fn() + Send + Sync>;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PendingUpgrade {
    task_id: String,
    source: UpgradeTriggerSource,
    envelope: SignedUpgradeEnvelope,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    staged_path: Option<PathBuf>,
}

struct UpgradeInner {
    verifier: UpgradeVerifier,
    snapshot: UpgradeStatusSnapshot,
    pending: Option<PendingUpgrade>,
    busy: bool,
    callbacks_ready: bool,
    deferred_auto_apply: bool,
}

pub struct UpgradeManager {
    data_dir: PathBuf,
    prefs_path: PathBuf,
    pending_path: PathBuf,
    current_version: String,
    platform_supported: bool,
    prefs_write_lock: Mutex<()>,
    inner: Mutex<UpgradeInner>,
    pending_exit: AtomicBool,
    on_event: Mutex<Option<UpgradeEventCallback>>,
    on_prompt: Mutex<Option<UpgradePromptCallback>>,
    on_exit: Mutex<Option<UpgradeExitCallback>>,
}

impl std::fmt::Debug for UpgradeManager {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UpgradeManager")
            .field("current_version", &self.current_version)
            .finish()
    }
}

fn pubkey_prefix(pk: &PublicKey) -> String {
    pk.to_string().chars().take(16).collect()
}

fn progress_pct(downloaded: u64, total: u64) -> u8 {
    if total == 0 {
        return 0;
    }
    ((downloaded.saturating_mul(100)) / total).min(100) as u8
}

fn spawn_upgrade_task<F>(fut: F)
where
    F: Future<Output = ()> + Send + 'static,
{
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        handle.spawn(fut);
    } else {
        tauri::async_runtime::spawn(fut);
    }
}

fn bump_snapshot(snap: &mut UpgradeStatusSnapshot) {
    snap.revision = snap.revision.saturating_add(1);
    snap.updated_at_ms = now_epoch_ms();
}

fn remove_file_if_exists(path: &std::path::Path) -> Result<(), UpgradeError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == ErrorKind::NotFound => Ok(()),
        Err(err) => Err(UpgradeError::Io(format!(
            "清理持久化升级任务文件失败（{}）：{err}",
            path.display()
        ))),
    }
}

impl UpgradeManager {
    pub fn open(
        data_dir: PathBuf,
        current_version: impl Into<String>,
        admin_public_key: PublicKey,
        policy: UpgradePolicy,
    ) -> Self {
        let prefs_path = data_dir.join("upgrade_prefs.json");
        let prefs: UpgradePrefs = read_json_or_default(&prefs_path).unwrap_or_default();
        Self::new_with_options(
            data_dir,
            current_version,
            admin_public_key,
            prefs,
            policy,
            cfg!(windows),
        )
    }

    pub fn new_with_options(
        data_dir: PathBuf,
        current_version: impl Into<String>,
        admin_public_key: PublicKey,
        prefs: UpgradePrefs,
        policy: UpgradePolicy,
        platform_supported: bool,
    ) -> Self {
        let current_version = current_version.into();
        let allowed_release_prefix = policy.allowed_url_prefix.clone();
        let prefs_path = data_dir.join("upgrade_prefs.json");
        let replay_path = data_dir.join("upgrade_replay.json");
        let pending_path = data_dir.join("upgrade_pending.json");
        let verifier = UpgradeVerifier::new(admin_public_key, policy, Some(replay_path));

        let mut restored_pending: Option<PendingUpgrade> = None;
        if platform_supported {
            if let Ok(Some(saved)) = read_json_or_default::<Option<PendingUpgrade>>(&pending_path) {
                let now = now_epoch_ms();
                let valid = verifier
                    .verify_envelope_with_options(
                        &saved.envelope,
                        Some(&current_version),
                        now,
                        false,
                    )
                    .is_ok();
                if valid && !saved.task_id.trim().is_empty() {
                    restored_pending = Some(saved);
                } else {
                    let _ = fs::remove_file(&pending_path);
                }
            }
        }

        let keep_staged = restored_pending
            .as_ref()
            .and_then(|p| p.staged_path.clone());
        Self::sweep_orphaned_staged_files(&data_dir.join("upgrades"), keep_staged.as_deref());

        let mut snapshot = UpgradeStatusSnapshot {
            revision: 1,
            task_id: None,
            trigger_source: None,
            current_version: current_version.clone(),
            node_id: None,
            upgrade_push_enabled: prefs.upgrade_push_enabled,
            auto_upgrade_enabled: prefs.auto_upgrade_enabled,
            stage: UpgradeStage::Idle,
            target_version: None,
            release_notes: None,
            download_url: None,
            sha256_prefix: None,
            size_bytes: None,
            downloaded_bytes: 0,
            progress_percent: 0,
            verified_admin_pubkey_prefix: pubkey_prefix(&admin_public_key),
            allowed_release_prefix,
            last_error: None,
            updated_at_ms: now_epoch_ms(),
        };

        if let Some(ref pending) = restored_pending {
            let m = &pending.envelope.manifest;
            snapshot.task_id = Some(pending.task_id.clone());
            snapshot.trigger_source = Some(pending.source);
            snapshot.stage = UpgradeStage::Prompting;
            snapshot.target_version = Some(m.version.clone());
            snapshot.release_notes = Some(m.release_notes.clone());
            snapshot.download_url = Some(m.download_url.clone());
            snapshot.sha256_prefix = Some(m.sha256.chars().take(16).collect());
            snapshot.size_bytes = Some(m.size_bytes);
        }

        Self {
            data_dir,
            prefs_path,
            pending_path,
            current_version,
            platform_supported,
            prefs_write_lock: Mutex::new(()),
            inner: Mutex::new(UpgradeInner {
                verifier,
                snapshot,
                pending: restored_pending,
                busy: false,
                callbacks_ready: false,
                deferred_auto_apply: false,
            }),
            pending_exit: AtomicBool::new(false),
            on_event: Mutex::new(None),
            on_prompt: Mutex::new(None),
            on_exit: Mutex::new(None),
        }
    }

    fn sweep_orphaned_staged_files(upgrades_dir: &std::path::Path, keep: Option<&std::path::Path>) {
        let Ok(entries) = fs::read_dir(upgrades_dir) else {
            return;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() && keep.map(|k| k != p.as_path()).unwrap_or(true) {
                let _ = fs::remove_file(p);
            }
        }
    }

    pub fn set_node_id(&self, node_id: Option<String>) {
        let snap = {
            let mut guard = self.inner.lock().expect("upgrade lock");
            if guard.snapshot.node_id == node_id {
                return;
            }
            guard.snapshot.node_id = node_id;
            bump_snapshot(&mut guard.snapshot);
            guard.snapshot.clone()
        };
        self.emit_event(&snap);
    }

    pub fn set_callbacks(
        self: &Arc<Self>,
        on_event: UpgradeEventCallback,
        on_prompt: UpgradePromptCallback,
        on_exit: UpgradeExitCallback,
    ) {
        if let Ok(mut guard) = self.on_event.lock() {
            *guard = Some(on_event);
        }
        if let Ok(mut guard) = self.on_prompt.lock() {
            *guard = Some(on_prompt);
        }
        if let Ok(mut guard) = self.on_exit.lock() {
            *guard = Some(on_exit);
        }

        let (snap, should_start_deferred) = {
            let mut guard = self.inner.lock().expect("upgrade lock");
            guard.callbacks_ready = true;
            let deferred = guard.deferred_auto_apply;
            guard.deferred_auto_apply = false;
            (guard.snapshot.clone(), deferred)
        };

        if self.pending_exit.swap(false, Ordering::AcqRel) {
            self.trigger_exit();
            return;
        }

        self.emit_event(&snap);
        if should_start_deferred {
            self.spawn_apply_pipeline(Duration::from_millis(250));
        } else if snap.stage == UpgradeStage::Prompting {
            let _ = self.emit_prompt(&snap);
        }
    }

    pub fn snapshot(&self) -> UpgradeStatusSnapshot {
        self.inner
            .lock()
            .map(|g| g.snapshot.clone())
            .unwrap_or_else(|_| UpgradeStatusSnapshot {
                revision: 0,
                task_id: None,
                trigger_source: None,
                current_version: self.current_version.clone(),
                node_id: None,
                upgrade_push_enabled: false,
                auto_upgrade_enabled: false,
                stage: UpgradeStage::Idle,
                target_version: None,
                release_notes: None,
                download_url: None,
                sha256_prefix: None,
                size_bytes: None,
                downloaded_bytes: 0,
                progress_percent: 0,
                verified_admin_pubkey_prefix: String::new(),
                allowed_release_prefix: String::new(),
                last_error: Some("upgrade lock poisoned".to_string()),
                updated_at_ms: now_epoch_ms(),
            })
    }

    fn persist_prefs_mutation<F>(&self, mutate: F) -> Result<UpgradeStatusSnapshot, UpgradeError>
    where
        F: FnOnce(&mut UpgradePrefs),
    {
        let _write_guard = self
            .prefs_write_lock
            .lock()
            .map_err(|_| UpgradeError::InvalidState("升级配置写锁异常".to_string()))?;
        let mut candidate = {
            let guard = self
                .inner
                .lock()
                .map_err(|_| UpgradeError::InvalidState("升级状态锁异常".to_string()))?;
            UpgradePrefs {
                upgrade_push_enabled: guard.snapshot.upgrade_push_enabled,
                auto_upgrade_enabled: guard.snapshot.auto_upgrade_enabled,
            }
        };
        mutate(&mut candidate);
        atomic_write_json(&self.prefs_path, &candidate)
            .map_err(|e| UpgradeError::Io(format!("持久化升级设置失败：{e}")))?;
        let snap = {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| UpgradeError::InvalidState("升级状态锁异常".to_string()))?;
            guard.snapshot.upgrade_push_enabled = candidate.upgrade_push_enabled;
            guard.snapshot.auto_upgrade_enabled = candidate.auto_upgrade_enabled;
            bump_snapshot(&mut guard.snapshot);
            guard.snapshot.clone()
        };
        self.emit_event(&snap);
        Ok(snap)
    }

    pub fn set_upgrade_push_enabled(&self, enabled: bool) -> Result<UpgradeStatusSnapshot, UpgradeError> {
        self.persist_prefs_mutation(|p| p.upgrade_push_enabled = enabled)
    }

    pub fn set_auto_upgrade_enabled(&self, enabled: bool) -> Result<UpgradeStatusSnapshot, UpgradeError> {
        self.persist_prefs_mutation(|p| p.auto_upgrade_enabled = enabled)
    }

    fn emit_event(&self, snap: &UpgradeStatusSnapshot) {
        let cb = self.on_event.lock().ok().and_then(|g| g.clone());
        if let Some(cb) = cb {
            cb(snap);
        }
    }

    fn emit_prompt(&self, snap: &UpgradeStatusSnapshot) -> Result<(), String> {
        let cb = self.on_prompt.lock().ok().and_then(|g| g.clone());
        match cb {
            Some(cb) => cb(snap),
            None => Err("升级弹窗回调尚未就绪".to_string()),
        }
    }

    fn trigger_exit(&self) {
        let cb = self.on_exit.lock().ok().and_then(|g| g.clone());
        if let Some(cb) = cb {
            cb();
        } else {
            self.pending_exit.store(true, Ordering::Release);
        }
    }

    fn staged_file_path(&self, version: &str) -> PathBuf {
        let safe_ver: String = version
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '.' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        self.data_dir
            .join("upgrades")
            .join(format!("duocats_{safe_ver}_{}.exe", random_hex_16()))
    }

    fn remove_staged_file(path: Option<PathBuf>) {
        if let Some(p) = path {
            let _ = fs::remove_file(p);
        }
    }

    fn verify_and_accept_envelope(
        self: &Arc<Self>,
        envelope: SignedUpgradeEnvelope,
        source: UpgradeTriggerSource,
        now_ms: i64,
    ) -> Result<(UpgradeStatusSnapshot, bool, bool), UpgradeError> {
        if !self.platform_supported {
            return Err(UpgradeError::InvalidState(
                "当前平台不支持 Windows 单 exe 自升级，请前往 GitHub Releases 获取通用包".to_string(),
            ));
        }
        let (snap, auto_upgrade, start_now) = {
            let mut guard = self.inner.lock().map_err(|_| {
                UpgradeError::InvalidState("升级管理器状态锁异常".to_string())
            })?;
            let callbacks_ready = guard.callbacks_ready;
            if source == UpgradeTriggerSource::IrohPush && !guard.snapshot.upgrade_push_enabled {
                return Err(UpgradeError::Unauthorized(
                    "用户已关闭接收官方签名升级拉起开关".to_string(),
                ));
            }
            if guard.busy {
                return Err(UpgradeError::InvalidState("当前已有升级任务正在执行".to_string()));
            }
            if guard.pending.is_some() && guard.snapshot.stage == UpgradeStage::Prompting {
                return Err(UpgradeError::InvalidState(
                    "当前已有待用户确认的升级任务，请先处理当前升级弹窗".to_string(),
                ));
            }
            guard
                .verifier
                .verify_envelope(&envelope, Some(&self.current_version), now_ms)?;

            let task_id = random_hex_16();
            let pending = PendingUpgrade {
                task_id: task_id.clone(),
                source,
                envelope: envelope.clone(),
                staged_path: None,
            };
            atomic_write_json(&self.pending_path, &Some(&pending))
                .map_err(|e| UpgradeError::Io(format!("持久化待确认升级任务失败：{e}")))?;
            if let Err(err) = guard.verifier.record_consumed_nonce(&envelope.manifest.nonce) {
                let _ = fs::remove_file(&self.pending_path);
                return Err(err);
            }

            let old = guard.pending.replace(pending);
            if let Some(old_pending) = old {
                Self::remove_staged_file(old_pending.staged_path);
            }

            let auto = guard.snapshot.auto_upgrade_enabled;
            let start_now = auto && callbacks_ready;
            guard.snapshot.task_id = Some(task_id);
            guard.snapshot.trigger_source = Some(source);
            guard.snapshot.stage = if auto {
                UpgradeStage::Downloading
            } else {
                UpgradeStage::Prompting
            };
            guard.snapshot.target_version = Some(envelope.manifest.version.clone());
            guard.snapshot.release_notes = Some(envelope.manifest.release_notes.clone());
            guard.snapshot.download_url = Some(envelope.manifest.download_url.clone());
            guard.snapshot.sha256_prefix =
                Some(envelope.manifest.sha256.chars().take(16).collect());
            guard.snapshot.size_bytes = Some(envelope.manifest.size_bytes);
            guard.snapshot.downloaded_bytes = 0;
            guard.snapshot.progress_percent = 0;
            guard.snapshot.last_error = None;
            bump_snapshot(&mut guard.snapshot);
            if auto {
                guard.busy = true;
                guard.deferred_auto_apply = !callbacks_ready;
            }
            (guard.snapshot.clone(), auto, start_now)
        };

        self.emit_event(&snap);
        if auto_upgrade {
            if start_now {
                self.spawn_apply_pipeline(Duration::from_millis(450));
            }
            Ok((snap, true, true))
        } else {
            let prompt_ok = self.emit_prompt(&snap).is_ok();
            Ok((snap, false, prompt_ok))
        }
    }

    pub fn trigger_from_signed_token(
        self: &Arc<Self>,
        raw_token: &str,
        source: UpgradeTriggerSource,
    ) -> Result<UpgradeStatusSnapshot, UpgradeError> {
        let envelope = SignedUpgradeEnvelope::decode_token(raw_token)?;
        let (snap, _, _) = self.verify_and_accept_envelope(envelope, source, now_epoch_ms())?;
        Ok(snap)
    }

    pub fn confirm_pending_upgrade(
        self: &Arc<Self>,
        expected_task_id: Option<&str>,
    ) -> Result<UpgradeStatusSnapshot, UpgradeError> {
        let tid = expected_task_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| UpgradeError::InvalidState("缺少必需的升级任务标识 task_id".to_string()))?;

        let now = now_epoch_ms();
        let snap = {
            let mut guard = self.inner.lock().map_err(|_| {
                UpgradeError::InvalidState("升级管理器状态锁异常".to_string())
            })?;
            if guard.busy {
                return Err(UpgradeError::InvalidState("升级已在执行中".to_string()));
            }
            let Some(pending) = &guard.pending else {
                return Err(UpgradeError::InvalidState("当前没有待确认的升级任务".to_string()));
            };
            if pending.task_id != tid {
                return Err(UpgradeError::InvalidState(
                    "升级任务已变更，请刷新弹窗后重新确认".to_string(),
                ));
            }
            guard.verifier.verify_envelope_with_options(
                &pending.envelope,
                Some(&self.current_version),
                now,
                false,
            )?;
            guard.busy = true;
            guard.snapshot.stage = UpgradeStage::Downloading;
            guard.snapshot.downloaded_bytes = 0;
            guard.snapshot.progress_percent = 0;
            guard.snapshot.last_error = None;
            bump_snapshot(&mut guard.snapshot);
            guard.snapshot.clone()
        };
        self.emit_event(&snap);
        self.spawn_apply_pipeline(Duration::from_millis(120));
        Ok(snap)
    }

    pub fn dismiss_pending_upgrade(
        &self,
        expected_task_id: Option<&str>,
    ) -> Result<UpgradeStatusSnapshot, UpgradeError> {
        let tid = expected_task_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| UpgradeError::InvalidState("缺少必需的升级任务标识 task_id".to_string()))?;

        let (snap, old_staged) = {
            let mut guard = self.inner.lock().map_err(|_| {
                UpgradeError::InvalidState("升级管理器状态锁异常".to_string())
            })?;
            if guard.busy {
                return Err(UpgradeError::InvalidState(
                    "升级已进入下载或应用阶段，当前无法取消".to_string(),
                ));
            }
            let Some(pending) = &guard.pending else {
                return Err(UpgradeError::InvalidState("当前没有可取消的待确认升级任务".to_string()));
            };
            if pending.task_id != tid {
                return Err(UpgradeError::InvalidState(
                    "升级任务标识不匹配，取消操作已忽略".to_string(),
                ));
            }
            remove_file_if_exists(&self.pending_path)?;
            let old = guard.pending.take();
            guard.snapshot.task_id = None;
            guard.snapshot.trigger_source = None;
            guard.snapshot.stage = UpgradeStage::Idle;
            guard.snapshot.target_version = None;
            guard.snapshot.release_notes = None;
            guard.snapshot.download_url = None;
            guard.snapshot.sha256_prefix = None;
            guard.snapshot.size_bytes = None;
            guard.snapshot.downloaded_bytes = 0;
            guard.snapshot.progress_percent = 0;
            guard.snapshot.last_error = None;
            bump_snapshot(&mut guard.snapshot);
            (guard.snapshot.clone(), old.and_then(|p| p.staged_path))
        };
        Self::remove_staged_file(old_staged);
        self.emit_event(&snap);
        Ok(snap)
    }

    fn set_error_state(&self, message: String, invalidate_staged: bool) {
        let (snap, broken_staged) = {
            let mut guard = self.inner.lock().expect("upgrade lock");
            guard.busy = false;
            let broken = if invalidate_staged {
                guard
                    .pending
                    .as_mut()
                    .and_then(|p| p.staged_path.take())
            } else {
                None
            };
            if invalidate_staged {
                guard.snapshot.downloaded_bytes = 0;
                guard.snapshot.progress_percent = 0;
            }
            guard.snapshot.stage = UpgradeStage::Error;
            guard.snapshot.last_error = Some(message);
            bump_snapshot(&mut guard.snapshot);
            (guard.snapshot.clone(), broken)
        };
        Self::remove_staged_file(broken_staged);
        self.emit_event(&snap);
    }

    fn update_download_progress(&self, downloaded: u64, total: u64) {
        let snap = {
            let mut guard = self.inner.lock().expect("upgrade lock");
            let pct = progress_pct(downloaded, total);
            if guard.snapshot.progress_percent == pct && downloaded < total {
                return;
            }
            guard.snapshot.stage = UpgradeStage::Downloading;
            guard.snapshot.downloaded_bytes = downloaded;
            guard.snapshot.progress_percent = pct;
            bump_snapshot(&mut guard.snapshot);
            guard.snapshot.clone()
        };
        self.emit_event(&snap);
    }

    fn spawn_apply_pipeline(self: &Arc<Self>, initial_delay: Duration) {
        let mgr = Arc::clone(self);
        spawn_upgrade_task(async move {
            if !initial_delay.is_zero() {
                tokio::time::sleep(initial_delay).await;
            }
            if let Err(err) = mgr.execute_apply_pipeline().await {
                mgr.set_error_state(err.to_string(), true);
            }
        });
    }

    async fn execute_apply_pipeline(self: &Arc<Self>) -> Result<(), UpgradeError> {
        let target_exe = std::env::current_exe()
            .map_err(|e| UpgradeError::Io(format!("定位当前程序路径失败：{e}")))?;
        check_target_dir_writable(&target_exe)?;

        let now = now_epoch_ms();
        let (envelope, existing_staged, allow_loopback) = {
            let guard = self.inner.lock().map_err(|_| {
                UpgradeError::InvalidState("升级管理器状态锁异常".to_string())
            })?;
            let Some(pending) = &guard.pending else {
                return Err(UpgradeError::InvalidState("待执行升级任务已不存在".to_string()));
            };
            guard.verifier.verify_envelope_with_options(
                &pending.envelope,
                Some(&self.current_version),
                now,
                false,
            )?;
            (
                pending.envelope.clone(),
                pending.staged_path.clone(),
                guard.verifier.policy().allow_insecure_loopback_http,
            )
        };
        let manifest = &envelope.manifest;

        let staged_path = match existing_staged {
            Some(path)
                if path.exists()
                    && verify_staged_pe_exe(&path, &manifest.sha256, manifest.size_bytes).is_ok() =>
            {
                path
            }
            stale => {
                Self::remove_staged_file(stale);
                let dest = self.staged_file_path(&manifest.version);
                let http = build_upgrade_http_client(HTTP_DOWNLOAD_TIMEOUT_SECS, allow_loopback)?;
                let mgr_progress = Arc::clone(self);
                download_verified_exe(
                    &http,
                    &manifest.download_url,
                    &dest,
                    &manifest.sha256,
                    manifest.size_bytes,
                    move |done, total| {
                        mgr_progress.update_download_progress(done, total);
                    },
                )
                .await?;
                if let Ok(mut guard) = self.inner.lock() {
                    if let Some(pending) = guard.pending.as_mut() {
                        pending.staged_path = Some(dest.clone());
                    }
                    guard.snapshot.downloaded_bytes = manifest.size_bytes;
                    guard.snapshot.progress_percent = 100;
                    bump_snapshot(&mut guard.snapshot);
                }
                dest
            }
        };

        {
            let snap = {
                let mut guard = self.inner.lock().map_err(|_| {
                    UpgradeError::InvalidState("升级管理器状态锁异常".to_string())
                })?;
                guard.snapshot.stage = UpgradeStage::Verifying;
                bump_snapshot(&mut guard.snapshot);
                guard.snapshot.clone()
            };
            self.emit_event(&snap);
        }

        verify_staged_pe_exe(&staged_path, &manifest.sha256, manifest.size_bytes)?;

        {
            let snap = {
                let mut guard = self.inner.lock().map_err(|_| {
                    UpgradeError::InvalidState("升级管理器状态锁异常".to_string())
                })?;
                guard.snapshot.stage = UpgradeStage::Applying;
                bump_snapshot(&mut guard.snapshot);
                guard.snapshot.clone()
            };
            self.emit_event(&snap);
        }

        let staged_clone = staged_path.clone();
        let target_clone = target_exe.clone();
        let sha_clone = manifest.sha256.clone();
        tokio::task::spawn_blocking(move || {
            spawn_self_replace_helper(&staged_clone, &target_clone, &sha_clone)
        })
        .await
        .map_err(|e| UpgradeError::Io(format!("等待替换辅助进程接管线程异常：{e}")))??;

        let _ = fs::remove_file(&self.pending_path);
        self.trigger_exit();
        Ok(())
    }

    pub async fn handle_incoming_iroh_connection(
        self: Arc<Self>,
        conn: Connection,
        self_node_id: String,
    ) {
        if !self.platform_supported {
            conn.close(VarInt::from_u32(403), b"upgrade_unsupported_platform");
            return;
        }
        let remote_pk = conn.remote_id();
        let (push_enabled, identity_ok, auto_enabled) = self
            .inner
            .lock()
            .map(|g| {
                (
                    g.snapshot.upgrade_push_enabled,
                    g.verifier.verify_remote_identity(remote_pk).is_ok(),
                    g.snapshot.auto_upgrade_enabled,
                )
            })
            .unwrap_or((false, false, false));

        if !push_enabled {
            conn.close(VarInt::from_u32(403), b"upgrade_push_disabled_by_user");
            return;
        }
        if !identity_ok {
            conn.close(VarInt::from_u32(403), b"unauthorized_upgrade_admin");
            return;
        }

        let stream_res = tokio::time::timeout(
            Duration::from_secs(STREAM_HANDSHAKE_TIMEOUT_SECS),
            conn.accept_bi(),
        )
        .await;
        let Ok(Ok((mut send, mut recv))) = stream_res else {
            conn.close(VarInt::from_u32(408), b"upgrade_stream_timeout");
            return;
        };

        let mut tag = [0u8; 1];
        let tag_res = tokio::time::timeout(
            Duration::from_secs(STREAM_HANDSHAKE_TIMEOUT_SECS),
            recv.read_exact(&mut tag),
        )
        .await;
        if !matches!(tag_res, Ok(Ok(()))) || tag[0] != UPGRADE_STREAM_TAG {
            conn.close(VarInt::from_u32(400), b"invalid_upgrade_stream_tag");
            return;
        }

        let challenge = UpgradeChallenge {
            protocol_version: UPGRADE_PROTOCOL_VERSION,
            target_node_id: self_node_id,
            current_version: self.current_version.clone(),
            auto_upgrade_enabled: auto_enabled,
            challenge_hex: hex_encode(&SecretKey::generate().to_bytes()),
            server_time_ms: now_epoch_ms(),
        };

        if write_json_frame(&mut send, &challenge, MAX_UPGRADE_RPC_FRAME_BYTES)
            .await
            .is_err()
        {
            conn.close(VarInt::from_u32(500), b"challenge_write_failed");
            return;
        }

        let req_res = tokio::time::timeout(
            Duration::from_secs(STREAM_HANDSHAKE_TIMEOUT_SECS),
            read_json_frame::<_, UpgradeClientRequest>(&mut recv, MAX_UPGRADE_RPC_FRAME_BYTES),
        )
        .await;
        let Ok(Ok(req)) = req_res else {
            conn.close(VarInt::from_u32(400), b"invalid_upgrade_request");
            return;
        };

        let verify_now = now_epoch_ms();
        let challenge_check = self
            .inner
            .lock()
            .map_err(|_| UpgradeError::InvalidState("升级状态锁异常".to_string()))
            .and_then(|g| g.verifier.verify_challenge_request(&challenge, &req, verify_now));

        if let Err(err) = challenge_check {
            let reply = UpgradeServerReply {
                ok: false,
                mode: "rejected".to_string(),
                current_version: self.current_version.clone(),
                auto_upgrade_enabled: auto_enabled,
                target_version: None,
                message: err.to_string(),
            };
            let _ = write_json_frame(&mut send, &reply, MAX_UPGRADE_RPC_FRAME_BYTES).await;
            let _ = send.finish();
            conn.close(VarInt::from_u32(403), b"challenge_verify_failed");
            return;
        }

        match req.kind {
            UpgradeRpcKind::Ping => {
                let snap = self.snapshot();
                let reply = UpgradeServerReply {
                    ok: true,
                    mode: "pong".to_string(),
                    current_version: snap.current_version,
                    auto_upgrade_enabled: snap.auto_upgrade_enabled,
                    target_version: snap.target_version,
                    message: "被动升级接口在线，验签通过".to_string(),
                };
                let _ = write_json_frame(&mut send, &reply, MAX_UPGRADE_RPC_FRAME_BYTES).await;
                let _ = send.finish();
                let _ = send.stopped().await;
            }
            UpgradeRpcKind::Push => {
                let Some(envelope) = req.envelope else {
                    let reply = UpgradeServerReply {
                        ok: false,
                        mode: "rejected".to_string(),
                        current_version: self.current_version.clone(),
                        auto_upgrade_enabled: auto_enabled,
                        target_version: None,
                        message: "Push 请求缺少签名升级清单".to_string(),
                    };
                    let _ = write_json_frame(&mut send, &reply, MAX_UPGRADE_RPC_FRAME_BYTES).await;
                    let _ = send.finish();
                    return;
                };

                let target_ver = envelope.manifest.version.clone();
                match self.verify_and_accept_envelope(
                    envelope,
                    UpgradeTriggerSource::IrohPush,
                    verify_now,
                ) {
                    Ok((snap, auto_started, prompt_ok)) => {
                        let reply = UpgradeServerReply {
                            ok: true,
                            mode: if auto_started {
                                "auto_upgrading".to_string()
                            } else if prompt_ok {
                                "prompting".to_string()
                            } else {
                                "accepted_pending_ui".to_string()
                            },
                            current_version: snap.current_version,
                            auto_upgrade_enabled: snap.auto_upgrade_enabled,
                            target_version: Some(target_ver),
                            message: if auto_started {
                                "验签通过，目标端已开启默认自动升级，正在从 GitHub Releases 静默拉取并替换".to_string()
                            } else if prompt_ok {
                                "验签通过，已在目标端弹出透明升级确认窗口".to_string()
                            } else {
                                "验签通过并已暂存待确认任务，目标端稍后可从设置页打开升级弹窗".to_string()
                            },
                        };
                        let _ = write_json_frame(&mut send, &reply, MAX_UPGRADE_RPC_FRAME_BYTES).await;
                        let _ = send.finish();
                        let _ = send.stopped().await;
                    }
                    Err(err) => {
                        let reply = UpgradeServerReply {
                            ok: false,
                            mode: "rejected".to_string(),
                            current_version: self.current_version.clone(),
                            auto_upgrade_enabled: auto_enabled,
                            target_version: Some(target_ver),
                            message: err.to_string(),
                        };
                        let _ = write_json_frame(&mut send, &reply, MAX_UPGRADE_RPC_FRAME_BYTES).await;
                        let _ = send.finish();
                        let _ = send.stopped().await;
                    }
                }
            }
        }
    }
}
