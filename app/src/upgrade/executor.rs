use crate::upgrade::codec::{atomic_write_bytes, hex_encode, random_hex_16};
use crate::upgrade::UpgradeError;
use reqwest::redirect::Policy as RedirectPolicy;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

pub const MIN_UPGRADE_EXE_BYTES: u64 = 0x100;
pub const MAX_UPGRADE_EXE_BYTES: u64 = 256 * 1024 * 1024;
const PE_MZ_HEADER: [u8; 2] = [0x4D, 0x5A];
const PE_NT_SIGNATURE: [u8; 4] = [b'P', b'E', 0x00, 0x00];
const IMAGE_FILE_EXECUTABLE_IMAGE: u16 = 0x0002;
const IMAGE_FILE_DLL: u16 = 0x2000;
const IMAGE_SCN_MEM_EXECUTE: u32 = 0x2000_0000;
const SECTION_HEADER_SIZE: u64 = 40;
const ALLOWED_REDIRECT_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "github-releases.githubusercontent.com",
    "codeload.github.com",
];

fn expected_pe_machine_and_magic() -> (u16, u16) {
    #[cfg(target_arch = "x86_64")]
    {
        (0x8664, 0x020B)
    }
    #[cfg(target_arch = "aarch64")]
    {
        (0xAA64, 0x020B)
    }
    #[cfg(target_arch = "x86")]
    {
        (0x014C, 0x010B)
    }
}

pub fn build_upgrade_http_client(
    timeout_secs: u64,
    allow_loopback_http: bool,
) -> Result<reqwest::Client, UpgradeError> {
    let tls_cfg = iroh::tls::CaTlsConfig::default()
        .client_config(iroh::tls::default_provider())
        .map_err(|e| UpgradeError::Network(format!("初始化 HTTPS 客户端失败：{e}")))?;

    let policy = RedirectPolicy::custom(move |attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("重定向次数超过安全上限");
        }
        let (scheme, host) = {
            let url = attempt.url();
            (
                url.scheme().to_string(),
                url.host_str().unwrap_or("").to_ascii_lowercase(),
            )
        };
        let is_allowed_https = scheme == "https"
            && ALLOWED_REDIRECT_HOSTS.iter().any(|allowed| *allowed == host);
        let is_allowed_loopback =
            allow_loopback_http && scheme == "http" && (host == "127.0.0.1" || host == "localhost");
        if is_allowed_https || is_allowed_loopback {
            attempt.follow()
        } else {
            attempt.error(format!("拒绝重定向至未授权域名：{scheme}://{host}"))
        }
    });

    reqwest::Client::builder()
        .tls_backend_preconfigured(tls_cfg)
        .redirect(policy)
        .timeout(Duration::from_secs(timeout_secs))
        .build()
        .map_err(|e| UpgradeError::Network(format!("构建下载客户端失败：{e}")))
}

pub fn compute_file_sha256_and_size(path: &Path) -> Result<(String, u64), UpgradeError> {
    let mut file = File::open(path)
        .map_err(|e| UpgradeError::Io(format!("打开文件失败（{}）：{e}", path.display())))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|e| UpgradeError::Io(format!("读取文件失败（{}）：{e}", path.display())))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total = total.saturating_add(n as u64);
    }
    Ok((hex_encode(&hasher.finalize()), total))
}

pub fn verify_pe_structure(path: &Path) -> Result<u64, UpgradeError> {
    let mut file = File::open(path)
        .map_err(|e| UpgradeError::Integrity(format!("读取待校验可执行文件失败：{e}")))?;
    let file_size = file
        .metadata()
        .map_err(|e| UpgradeError::Integrity(format!("读取文件元信息失败：{e}")))?
        .len();
    if file_size < MIN_UPGRADE_EXE_BYTES || file_size > MAX_UPGRADE_EXE_BYTES {
        return Err(UpgradeError::Integrity(format!(
            "可执行文件体积超出合法 PE 范围（{file_size} 字节）"
        )));
    }

    let mut dos = [0u8; 64];
    file.read_exact(&mut dos)
        .map_err(|_| UpgradeError::Integrity("无法读取完整 DOS 头部".to_string()))?;
    if dos[0..2] != PE_MZ_HEADER {
        return Err(UpgradeError::Integrity(
            "PE 头部校验失败：缺少 MZ 签名".to_string(),
        ));
    }

    let pe_offset = u32::from_le_bytes([dos[0x3C], dos[0x3D], dos[0x3E], dos[0x3F]]) as u64;
    if pe_offset < 0x40 || pe_offset.saturating_add(24) > file_size {
        return Err(UpgradeError::Integrity(
            "PE 头部校验失败：e_lfanew 偏移越界".to_string(),
        ));
    }

    file.seek(SeekFrom::Start(pe_offset))
        .map_err(|e| UpgradeError::Integrity(format!("定位 PE 头部失败：{e}")))?;
    let mut coff = [0u8; 24];
    file.read_exact(&mut coff)
        .map_err(|_| UpgradeError::Integrity("读取 PE/COFF 头部失败".to_string()))?;

    if coff[0..4] != PE_NT_SIGNATURE {
        return Err(UpgradeError::Integrity(
            "PE 头部校验失败：缺少 PE\\0\\0 签名".to_string(),
        ));
    }

    let machine = u16::from_le_bytes([coff[4], coff[5]]);
    let num_sections = u16::from_le_bytes([coff[6], coff[7]]);
    let size_of_opt = u16::from_le_bytes([coff[20], coff[21]]) as u64;
    let characteristics = u16::from_le_bytes([coff[22], coff[23]]);

    let (expected_machine, expected_magic) = expected_pe_machine_and_magic();
    if machine != expected_machine {
        return Err(UpgradeError::Integrity(format!(
            "PE 架构不匹配：期望 0x{expected_machine:04X}，实际 0x{machine:04X}"
        )));
    }
    if num_sections == 0 || num_sections > 96 {
        return Err(UpgradeError::Integrity(format!(
            "PE 节数量非法（{num_sections}）"
        )));
    }
    if (characteristics & IMAGE_FILE_EXECUTABLE_IMAGE) == 0
        || (characteristics & IMAGE_FILE_DLL) != 0
    {
        return Err(UpgradeError::Integrity(
            "PE 映像类型非法（必须为可执行 EXE，禁止 DLL 或非可执行映像）".to_string(),
        ));
    }

    let min_opt_size: u64 = if expected_magic == 0x020B { 112 } else { 96 };
    let opt_end = pe_offset
        .saturating_add(24)
        .saturating_add(size_of_opt);
    let sections_bytes = (num_sections as u64).saturating_mul(SECTION_HEADER_SIZE);
    let sections_end = opt_end.saturating_add(sections_bytes);
    if size_of_opt < min_opt_size || opt_end > file_size || sections_end > file_size {
        return Err(UpgradeError::Integrity(
            "PE OptionalHeader 或节表长度越界".to_string(),
        ));
    }

    let mut opt_buf = vec![0u8; size_of_opt as usize];
    file.read_exact(&mut opt_buf)
        .map_err(|_| UpgradeError::Integrity("读取 PE OptionalHeader 失败".to_string()))?;

    let opt_magic = u16::from_le_bytes([opt_buf[0], opt_buf[1]]);
    if opt_magic != expected_magic {
        return Err(UpgradeError::Integrity(format!(
            "PE OptionalHeader Magic 不匹配：期望 0x{expected_magic:04X}，实际 0x{opt_magic:04X}"
        )));
    }

    let entry_point = u32::from_le_bytes([opt_buf[16], opt_buf[17], opt_buf[18], opt_buf[19]]);
    let size_of_image = u32::from_le_bytes([opt_buf[56], opt_buf[57], opt_buf[58], opt_buf[59]]);
    let size_of_headers = u32::from_le_bytes([opt_buf[60], opt_buf[61], opt_buf[62], opt_buf[63]]);

    if size_of_image == 0 || entry_point == 0 || entry_point >= size_of_image {
        return Err(UpgradeError::Integrity(
            "PE 入口点或映像尺寸（SizeOfImage / AddressOfEntryPoint）异常".to_string(),
        ));
    }
    if (size_of_headers as u64) < sections_end || (size_of_headers as u64) > file_size {
        return Err(UpgradeError::Integrity(
            "PE SizeOfHeaders 与节表边界不一致".to_string(),
        ));
    }

    let mut sec_buf = [0u8; 40];
    let mut entry_in_exec_section = false;
    for _ in 0..num_sections {
        file.read_exact(&mut sec_buf)
            .map_err(|_| UpgradeError::Integrity("读取 PE 节表项失败".to_string()))?;
        let virtual_size = u32::from_le_bytes([sec_buf[8], sec_buf[9], sec_buf[10], sec_buf[11]]) as u64;
        let virtual_addr = u32::from_le_bytes([sec_buf[12], sec_buf[13], sec_buf[14], sec_buf[15]]) as u64;
        let raw_size = u32::from_le_bytes([sec_buf[16], sec_buf[17], sec_buf[18], sec_buf[19]]) as u64;
        let raw_ptr = u32::from_le_bytes([sec_buf[20], sec_buf[21], sec_buf[22], sec_buf[23]]) as u64;
        let sec_chars = u32::from_le_bytes([sec_buf[36], sec_buf[37], sec_buf[38], sec_buf[39]]);
        let virtual_span = virtual_size.max(raw_size);
        if virtual_addr >= size_of_image as u64
            || virtual_addr.saturating_add(virtual_span) > size_of_image as u64
        {
            return Err(UpgradeError::Integrity(
                "PE 节虚拟范围超出 SizeOfImage".to_string(),
            ));
        }
        if raw_size > 0 && raw_ptr.saturating_add(raw_size) > file_size {
            return Err(UpgradeError::Integrity("PE 节文件偏移超出实际文件体积".to_string()));
        }
        let ep = entry_point as u64;
        if (sec_chars & IMAGE_SCN_MEM_EXECUTE) != 0
            && virtual_span > 0
            && ep >= virtual_addr
            && ep < virtual_addr.saturating_add(virtual_span)
        {
            entry_in_exec_section = true;
        }
    }

    if !entry_in_exec_section {
        return Err(UpgradeError::Integrity(
            "PE 入口点未落在具备可执行权限的代码节内".to_string(),
        ));
    }

    Ok(file_size)
}

pub fn verify_staged_pe_exe(
    path: &Path,
    expected_sha256: &str,
    expected_size: u64,
) -> Result<(), UpgradeError> {
    let pe_size = verify_pe_structure(path)?;
    if pe_size != expected_size {
        return Err(UpgradeError::Integrity(format!(
            "文件大小不匹配：期望 {expected_size} 字节，实际 {pe_size} 字节"
        )));
    }
    let (actual_sha256, actual_size) = compute_file_sha256_and_size(path)?;
    if actual_size != expected_size {
        return Err(UpgradeError::Integrity(format!(
            "文件读取大小不匹配：期望 {expected_size} 字节，实际 {actual_size} 字节"
        )));
    }
    if !actual_sha256.eq_ignore_ascii_case(expected_sha256.trim()) {
        return Err(UpgradeError::Integrity(format!(
            "SHA-256 校验不匹配：期望 {}，实际 {}",
            expected_sha256.trim().to_ascii_lowercase(),
            actual_sha256
        )));
    }
    Ok(())
}

pub fn check_target_dir_writable(target_exe: &Path) -> Result<(), UpgradeError> {
    if !target_exe.exists() {
        return Err(UpgradeError::Io(format!(
            "目标程序不存在（{}）",
            target_exe.display()
        )));
    }
    let meta = fs::metadata(target_exe)
        .map_err(|e| UpgradeError::Io(format!("读取目标程序权限失败：{e}")))?;
    if meta.permissions().readonly() {
        return Err(UpgradeError::Io(format!(
            "目标程序处于只读状态（{}），无法执行原地替换",
            target_exe.display()
        )));
    }
    let Some(dir) = target_exe.parent() else {
        return Err(UpgradeError::Io("无法解析当前程序所在目录".to_string()));
    };
    let probe = dir.join(format!(".duocats_upgrade_probe_{}.tmp", random_hex_16()));
    let probe_res = (|| -> Result<(), UpgradeError> {
        let mut file = File::create(&probe).map_err(|e| {
            UpgradeError::Io(format!(
                "当前程序目录不可写（{}），请将单 exe 放在可写目录后重试：{e}",
                dir.display()
            ))
        })?;
        file.write_all(b"ok")
            .map_err(|e| UpgradeError::Io(format!("写入目录探测文件失败：{e}")))?;
        file.sync_all()
            .map_err(|e| UpgradeError::Io(format!("刷盘目录探测文件失败：{e}")))?;
        Ok(())
    })();
    let remove_res = fs::remove_file(&probe);
    probe_res?;
    remove_res.map_err(|e| {
        UpgradeError::Io(format!(
            "当前目录缺少删除文件权限（{}），无法安全替换原程序：{e}",
            dir.display()
        ))
    })?;
    Ok(())
}

pub async fn download_verified_exe<F>(
    http: &reqwest::Client,
    url: &str,
    dest_path: &Path,
    expected_sha256: &str,
    expected_size: u64,
    mut on_progress: F,
) -> Result<(), UpgradeError>
where
    F: FnMut(u64, u64),
{
    if expected_size < MIN_UPGRADE_EXE_BYTES || expected_size > MAX_UPGRADE_EXE_BYTES {
        return Err(UpgradeError::Integrity("目标安装包体积超出安全上限".to_string()));
    }
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| UpgradeError::Io(format!("创建暂存目录失败：{e}")))?;
    }

    let mut resp = http
        .get(url)
        .send()
        .await
        .map_err(|e| UpgradeError::Network(format!("请求下载地址失败：{e}")))?;
    if !resp.status().is_success() {
        return Err(UpgradeError::Network(format!(
            "下载服务器返回异常状态码：{}",
            resp.status()
        )));
    }

    let mut file = File::create(dest_path)
        .map_err(|e| UpgradeError::Io(format!("创建暂存文件失败：{e}")))?;
    let mut hasher = Sha256::new();
    let mut written = 0u64;

    let download_res: Result<(), UpgradeError> = async {
        while let Some(chunk) = resp
            .chunk()
            .await
            .map_err(|e| UpgradeError::Network(format!("读取下载流中断：{e}")))?
        {
            let next_written = written.saturating_add(chunk.len() as u64);
            if next_written > expected_size || next_written > MAX_UPGRADE_EXE_BYTES {
                return Err(UpgradeError::Integrity(
                    "下载字节数超出签名声明大小，已中止".to_string(),
                ));
            }
            file.write_all(&chunk)
                .map_err(|e| UpgradeError::Io(format!("写入暂存文件失败：{e}")))?;
            hasher.update(&chunk);
            written = next_written;
            on_progress(written, expected_size);
        }
        file.sync_all()
            .map_err(|e| UpgradeError::Io(format!("刷盘暂存文件失败：{e}")))?;
        Ok(())
    }
    .await;

    drop(file);

    if let Err(err) = download_res {
        let _ = fs::remove_file(dest_path);
        return Err(err);
    }

    if written != expected_size {
        let _ = fs::remove_file(dest_path);
        return Err(UpgradeError::Integrity(format!(
            "下载文件长度不完整：期望 {expected_size} 字节，实际 {written} 字节"
        )));
    }
    let actual_sha256 = hex_encode(&hasher.finalize());
    if !actual_sha256.eq_ignore_ascii_case(expected_sha256.trim()) {
        let _ = fs::remove_file(dest_path);
        return Err(UpgradeError::Integrity(format!(
            "下载文件 SHA-256 不匹配：期望 {}，实际 {}",
            expected_sha256.trim().to_ascii_lowercase(),
            actual_sha256
        )));
    }
    if let Err(err) = verify_pe_structure(dest_path) {
        let _ = fs::remove_file(dest_path);
        return Err(err);
    }

    Ok(())
}

fn terminate_child_bounded(
    child: &mut std::process::Child,
    timeout: Duration,
) -> Result<(), String> {
    match child.try_wait() {
        Ok(Some(_)) => return Ok(()),
        Ok(None) => {}
        Err(err) => return Err(format!("查询子进程状态失败：{err}")),
    }

    let mut kill_err_note: Option<String> = None;
    if let Err(err) = child.kill() {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return Ok(());
        }
        kill_err_note = Some(err.to_string());
    }

    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(_)) => return Ok(()),
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(err) => return Err(format!("等待子进程退出异常：{err}")),
        }
    }

    match kill_err_note {
        Some(kerr) => Err(format!("终止子进程失败（{kerr}）且有界等待超时")),
        None => Err("已发送终止信号但子进程在超时窗口内未退出".to_string()),
    }
}

pub fn spawn_self_replace_helper(
    staged_exe: &Path,
    target_exe: &Path,
    expected_sha256: &str,
) -> Result<(), UpgradeError> {
    if !cfg!(windows) {
        return Err(UpgradeError::InvalidState(
            "单 exe 原地自替换仅适用于 Windows 平台；macOS 请前往 GitHub Releases 下载最新通用包".to_string(),
        ));
    }
    check_target_dir_writable(target_exe)?;
    let pid = std::process::id();
    let takeover_dir = staged_exe
        .parent()
        .or_else(|| target_exe.parent())
        .ok_or_else(|| UpgradeError::Io("无法确定接管握手文件目录".to_string()))?;
    let takeover_token = random_hex_16();
    let takeover_file = takeover_dir.join(format!(".duocats_takeover_{takeover_token}.ok"));

    let mut cmd = Command::new(staged_exe);
    cmd.arg("--complete-upgrade")
        .arg("--wait-pid")
        .arg(pid.to_string())
        .arg("--target")
        .arg(target_exe)
        .arg("--sha256")
        .arg(expected_sha256.trim().to_ascii_lowercase())
        .arg("--takeover-file")
        .arg(&takeover_file)
        .arg("--takeover-token")
        .arg(&takeover_token)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| UpgradeError::Io(format!("启动单文件替换进程失败：{e}")))?;

    let deadline = Instant::now() + Duration::from_secs(8);
    let mut taken_over = false;
    let mut early_err = None;
    while Instant::now() < deadline {
        if let Ok(Some(status)) = child.try_wait() {
            early_err = Some(format!("替换辅助进程在接管前提前退出（{status}）"));
            break;
        }
        if let Ok(content) = fs::read_to_string(&takeover_file) {
            if content.trim() == takeover_token {
                taken_over = true;
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(80));
    }
    let _ = fs::remove_file(&takeover_file);

    if taken_over {
        return Ok(());
    }
    let term_note = match terminate_child_bounded(&mut child, Duration::from_secs(5)) {
        Ok(()) => String::new(),
        Err(e) => format!("（清理未接管辅助进程失败：{e}）"),
    };
    let base_err = early_err.unwrap_or_else(|| {
        "等待替换辅助进程接管确认超时，已中止退出以保护当前程序".to_string()
    });
    Err(UpgradeError::Io(format!("{base_err}{term_note}")))
}

#[cfg(windows)]
fn wait_for_pid_exit(pid: u32, timeout_ms: u32) -> Result<(), String> {
    use windows::Win32::Foundation::{
        CloseHandle, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0, WAIT_TIMEOUT,
    };
    use windows::Win32::System::Threading::{OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE};

    unsafe {
        match OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            Ok(handle) => {
                let wait = WaitForSingleObject(handle, timeout_ms);
                let _ = CloseHandle(handle);
                if wait == WAIT_OBJECT_0 {
                    Ok(())
                } else if wait == WAIT_TIMEOUT {
                    Err(format!("等待旧进程（PID {pid}）退出超时"))
                } else {
                    Err(format!("等待旧进程（PID {pid}）退出失败（状态 {:?}）", wait))
                }
            }
            Err(err) => {
                if err.code() == ERROR_INVALID_PARAMETER.to_hresult() {
                    Ok(())
                } else {
                    Err(format!("打开旧进程句柄失败（PID {pid}）：{err}"))
                }
            }
        }
    }
}

#[cfg(not(windows))]
fn wait_for_pid_exit(_pid: u32, _timeout_ms: u32) -> Result<(), String> {
    std::thread::sleep(Duration::from_millis(300));
    Ok(())
}

fn backup_path_for(target_exe: &Path) -> PathBuf {
    let mut os = target_exe.as_os_str().to_os_string();
    os.push(".bak");
    PathBuf::from(os)
}

#[cfg(windows)]
fn to_wide_null(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn target_matches_sha(target_exe: &Path, expected_sha: &str) -> bool {
    compute_file_sha256_and_size(target_exe)
        .map(|(actual, _)| actual.eq_ignore_ascii_case(expected_sha))
        .unwrap_or(false)
}

fn recover_missing_target_from_backup(target_exe: &Path, backup_exe: &Path) -> Result<(), String> {
    if target_exe.exists() {
        return Ok(());
    }
    if !backup_exe.exists() {
        return Err(format!(
            "原路径缺失且未找到备份文件（{}）",
            backup_exe.display()
        ));
    }
    let mut last_err = String::new();
    for _ in 0..20 {
        match fs::rename(backup_exe, target_exe) {
            Ok(()) => return Ok(()),
            Err(err) => {
                last_err = err.to_string();
                std::thread::sleep(Duration::from_millis(150));
            }
        }
    }
    Err(format!(
        "部分替换失败后从备份恢复原程序失败（{}）：{last_err}",
        target_exe.display()
    ))
}

#[cfg(windows)]
fn ensure_forward_target_restored(
    target_exe: &Path,
    bak: &Path,
    original_sha: &str,
) -> Result<&'static str, String> {
    if !target_exe.exists() {
        recover_missing_target_from_backup(target_exe, bak)?;
        if !target_matches_sha(target_exe, original_sha) {
            return Err("原路径缺失，从备份还原后摘要复核不匹配".to_string());
        }
        return Ok("原路径缺失，已从备份还原旧版并复核摘要一致");
    }
    if target_matches_sha(target_exe, original_sha) {
        return Ok("原程序摘要一致且完整在位");
    }
    if bak.exists() {
        replace_file_atomic(target_exe, bak, None, None)
            .map_err(|e| format!("原路径文件与旧版不一致且从备份还原失败：{e}"))?;
        if !target_matches_sha(target_exe, original_sha) {
            return Err("从备份还原后原路径摘要仍不一致".to_string());
        }
        return Ok("检测到原路径文件不一致，已从备份还原旧版并复核摘要一致");
    }
    Err("原路径文件已受损且未找到可用备份".to_string())
}

#[cfg(windows)]
fn replace_file_atomic(
    target_exe: &Path,
    replacement_same_vol: &Path,
    backup_exe: Option<&Path>,
    original_target_sha: Option<&str>,
) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{
        ERROR_ACCESS_DENIED, ERROR_LOCK_VIOLATION, ERROR_SHARING_VIOLATION,
        ERROR_UNABLE_TO_MOVE_REPLACEMENT, WIN32_ERROR,
    };
    use windows::Win32::Storage::FileSystem::{ReplaceFileW, REPLACE_FILE_FLAGS};

    const ERROR_UNABLE_TO_MOVE_REPLACEMENT_2: WIN32_ERROR = WIN32_ERROR(1177u32);

    let target_w = to_wide_null(target_exe);
    let repl_w = to_wide_null(replacement_same_vol);
    let bak_w = backup_exe.map(to_wide_null);

    let mut last_err = String::new();
    for _ in 0..35 {
        let bak_ptr = match &bak_w {
            Some(buf) => PCWSTR::from_raw(buf.as_ptr()),
            None => PCWSTR::null(),
        };
        let res = unsafe {
            ReplaceFileW(
                PCWSTR::from_raw(target_w.as_ptr()),
                PCWSTR::from_raw(repl_w.as_ptr()),
                bak_ptr,
                REPLACE_FILE_FLAGS(0),
                None,
                None,
            )
        };
        match res {
            Ok(()) => return Ok(()),
            Err(err) => {
                let code = err.code();
                let is_1177 = code == ERROR_UNABLE_TO_MOVE_REPLACEMENT_2.to_hresult();
                let is_1176 = code == ERROR_UNABLE_TO_MOVE_REPLACEMENT.to_hresult();
                if is_1177 || is_1176 || !target_exe.exists() {
                    let tag = if is_1177 { "1177" } else if is_1176 { "1176" } else { "目标缺失" };
                    if let Some(bak) = backup_exe {
                        let req_sha = original_target_sha.ok_or_else(|| {
                            format!("ReplaceFileW 失败（{tag}：{err}），缺少原程序摘要无法校验恢复完整性")
                        })?;
                        let status = ensure_forward_target_restored(target_exe, bak, req_sha)
                            .map_err(|rb| {
                                format!("ReplaceFileW 失败（{tag}：{err}），且恢复旧版失败：{rb}")
                            })?;
                        return Err(format!("ReplaceFileW 失败（{tag}：{err}），{status}"));
                    }
                    if !target_exe.exists() && replacement_same_vol.exists() {
                        recover_missing_target_from_backup(target_exe, replacement_same_vol)
                            .map_err(|rb| {
                                format!(
                                    "ReplaceFileW 回滚发生 {tag}（{err}），二次重命名恢复失败：{rb}"
                                )
                            })?;
                        return Ok(());
                    }
                    return Err(format!(
                        "ReplaceFileW 无备份替换失败（{tag}：{err}），目标存在={}",
                        target_exe.exists()
                    ));
                }
                let retryable = code == ERROR_SHARING_VIOLATION.to_hresult()
                    || code == ERROR_LOCK_VIOLATION.to_hresult()
                    || code == ERROR_ACCESS_DENIED.to_hresult();
                last_err = err.to_string();
                if !retryable {
                    return Err(format!(
                        "ReplaceFileW 原子替换失败（{}）：{last_err}",
                        target_exe.display()
                    ));
                }
                std::thread::sleep(Duration::from_millis(200));
            }
        }
    }
    Err(format!(
        "ReplaceFileW 原子替换重试超时（{}）：{last_err}",
        target_exe.display()
    ))
}

#[cfg(not(windows))]
fn replace_file_atomic(
    target_exe: &Path,
    replacement_same_vol: &Path,
    backup_exe: Option<&Path>,
    _original_target_sha: Option<&str>,
) -> Result<(), String> {
    if let Some(bak) = backup_exe {
        let _ = fs::remove_file(bak);
        if target_exe.exists() {
            fs::rename(target_exe, bak).map_err(|e| format!("备份原程序失败：{e}"))?;
        }
    }
    fs::rename(replacement_same_vol, target_exe).map_err(|e| format!("替换目标程序失败：{e}"))
}

fn copy_and_sync_file(src: &Path, dst: &Path) -> Result<(), String> {
    let mut reader = File::open(src).map_err(|e| format!("打开源程序失败：{e}"))?;
    let mut writer = File::create(dst).map_err(|e| format!("创建同卷临时文件失败：{e}"))?;
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("读取源程序失败：{e}"))?;
        if n == 0 {
            break;
        }
        writer
            .write_all(&buf[..n])
            .map_err(|e| format!("写入同卷临时文件失败：{e}"))?;
    }
    writer
        .sync_all()
        .map_err(|e| format!("刷盘同卷临时文件失败：{e}"))?;
    Ok(())
}

fn restore_backup_and_relaunch(
    target_exe: &Path,
    backup_exe: &Path,
    original_sha: &str,
    relaunch: bool,
) -> Result<(), String> {
    if !backup_exe.exists() {
        return Err(format!("回滚失败：未找到旧版备份（{}）", backup_exe.display()));
    }
    if target_exe.exists() {
        if let Err(err) = replace_file_atomic(target_exe, backup_exe, None, None) {
            if !target_exe.exists() && backup_exe.exists() {
                recover_missing_target_from_backup(target_exe, backup_exe).map_err(|rb| {
                    format!("从备份原子回滚旧版失败（{err}），二次恢复亦失败：{rb}")
                })?;
            } else {
                return Err(format!("从备份原子回滚旧版失败：{err}"));
            }
        }
    } else {
        recover_missing_target_from_backup(target_exe, backup_exe)
            .map_err(|e| format!("重命名恢复旧版失败：{e}"))?;
    }
    if !target_matches_sha(target_exe, original_sha) {
        return Err(format!(
            "回滚后目标程序摘要与旧版不一致（{}）",
            target_exe.display()
        ));
    }
    if relaunch {
        Command::new(target_exe)
            .spawn()
            .map_err(|e| format!("旧版已恢复，但重新拉起旧版失败：{e}"))?;
    }
    Ok(())
}

pub fn write_upgrade_ready_signal(ready_file: &Path, token: &str) -> Result<(), String> {
    atomic_write_bytes(ready_file, token.as_bytes())
        .map_err(|e| format!("写入新版就绪握手文件失败：{e}"))
}

pub fn run_complete_upgrade_helper(
    wait_pid: u32,
    allow_no_pid: bool,
    target_exe: &Path,
    expected_sha256: &str,
    launch_after_replace: bool,
    takeover_signal: Option<(&Path, &str)>,
) -> Result<(), String> {
    if wait_pid == 0 && !allow_no_pid {
        return Err("缺少合法的 --wait-pid 参数，拒绝执行替换".to_string());
    }

    let self_exe = std::env::current_exe()
        .map_err(|e| format!("无法获取当前升级辅助程序路径：{e}"))?;
    let (_, self_size) = compute_file_sha256_and_size(&self_exe).map_err(|e| e.to_string())?;
    verify_staged_pe_exe(&self_exe, expected_sha256, self_size).map_err(|e| e.to_string())?;

    if let Some((takeover_file, takeover_token)) = takeover_signal {
        atomic_write_bytes(takeover_file, takeover_token.as_bytes())
            .map_err(|e| format!("写入辅助进程接管确认失败：{e}"))?;
    }

    if wait_pid > 0 {
        wait_for_pid_exit(wait_pid, 20_000)?;
    }

    let target_dir = target_exe
        .parent()
        .ok_or_else(|| "无法解析目标程序所在目录".to_string())?;
    let same_vol_new = target_dir.join(format!(".duocats_new_{}.tmp", random_hex_16()));
    let backup_exe = backup_path_for(target_exe);

    let stage_res = (|| -> Result<(), String> {
        copy_and_sync_file(&self_exe, &same_vol_new)?;
        verify_staged_pe_exe(&same_vol_new, expected_sha256, self_size)
            .map_err(|e| format!("同卷暂存文件复核失败：{e}"))?;
        Ok(())
    })();
    if let Err(err) = stage_res {
        let _ = fs::remove_file(&same_vol_new);
        if launch_after_replace && target_exe.exists() {
            let _ = Command::new(target_exe).spawn();
        }
        return Err(err);
    }

    let (original_target_sha, _) = match compute_file_sha256_and_size(target_exe) {
        Ok(pair) => pair,
        Err(err) => {
            let _ = fs::remove_file(&same_vol_new);
            if launch_after_replace && target_exe.exists() {
                let _ = Command::new(target_exe).spawn();
            }
            return Err(format!("替换前计算旧版程序摘要失败，已中止替换：{err}"));
        }
    };

    if let Err(err) = replace_file_atomic(
        target_exe,
        &same_vol_new,
        Some(&backup_exe),
        Some(&original_target_sha),
    ) {
        let _ = fs::remove_file(&same_vol_new);
        if launch_after_replace && target_matches_sha(target_exe, &original_target_sha) {
            let _ = Command::new(target_exe).spawn();
        }
        return Err(err);
    }

    if let Err(err) = verify_staged_pe_exe(target_exe, expected_sha256, self_size) {
        let rollback_err = restore_backup_and_relaunch(
            target_exe,
            &backup_exe,
            &original_target_sha,
            launch_after_replace,
        );
        return match rollback_err {
            Ok(()) => Err(format!("替换后复核失败，已自动回滚旧版：{err}")),
            Err(rb) => Err(format!("替换后复核失败（{err}）且回滚失败：{rb}")),
        };
    }

    if !launch_after_replace {
        return Ok(());
    }

    let ready_token = random_hex_16();
    let ready_file = target_dir.join(format!(".duocats_ready_{ready_token}.ok"));
    let spawn_res = Command::new(target_exe)
        .arg("--upgrade-ready-file")
        .arg(&ready_file)
        .arg("--upgrade-ready-token")
        .arg(&ready_token)
        .arg("--cleanup-staged")
        .arg(&self_exe)
        .spawn();

    let mut child = match spawn_res {
        Ok(child) => child,
        Err(spawn_err) => {
            let _ = fs::remove_file(&ready_file);
            let rb = restore_backup_and_relaunch(
                target_exe,
                &backup_exe,
                &original_target_sha,
                true,
            );
            return match rb {
                Ok(()) => Err(format!("新版启动失败，已自动回滚并拉起旧版：{spawn_err}")),
                Err(rbe) => Err(format!("新版启动失败（{spawn_err}）且回滚失败：{rbe}")),
            };
        }
    };

    let deadline = Instant::now() + Duration::from_secs(25);
    let mut healthy = false;
    let mut exit_reason = String::new();

    while Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(status)) => {
                exit_reason = format!("新版进程在前端就绪前提前退出（{status}）");
                break;
            }
            Ok(None) => {}
            Err(e) => {
                exit_reason = format!("监控新版进程状态失败：{e}");
                break;
            }
        }
        if let Ok(content) = fs::read_to_string(&ready_file) {
            if content.trim() == ready_token {
                std::thread::sleep(Duration::from_millis(350));
                match child.try_wait() {
                    Ok(None) => {
                        healthy = true;
                        break;
                    }
                    Ok(Some(status)) => {
                        exit_reason = format!("新版写入就绪信号后随即崩溃退出（{status}）");
                        break;
                    }
                    Err(e) => {
                        exit_reason = format!("复查新版存活状态失败：{e}");
                        break;
                    }
                }
            }
        }
        std::thread::sleep(Duration::from_millis(150));
    }

    let _ = fs::remove_file(&ready_file);

    if healthy {
        let _ = fs::remove_file(&backup_exe);
        return Ok(());
    }

    if let Err(term_err) = terminate_child_bounded(&mut child, Duration::from_secs(5)) {
        exit_reason = format!("{exit_reason}（{term_err}）");
    }
    let reason = if exit_reason.is_empty() {
        "新版启动超过 25 秒未收到前端主舞台就绪确认".to_string()
    } else {
        exit_reason
    };
    match restore_backup_and_relaunch(target_exe, &backup_exe, &original_target_sha, true) {
        Ok(()) => Err(format!("{reason}，已自动回滚并恢复旧版")),
        Err(rb) => Err(format!("{reason}，且回滚旧版失败：{rb}")),
    }
}

pub fn spawn_cleanup_staged_task(staged_exe: PathBuf) {
    std::thread::spawn(move || {
        for _ in 0..40 {
            if !staged_exe.exists() || fs::remove_file(&staged_exe).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(500));
        }
    });
}
