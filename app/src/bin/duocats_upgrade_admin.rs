use duo_cats_lib::upgrade::codec::{now_epoch_ms, random_hex_16};
use duo_cats_lib::upgrade::{
    compute_file_sha256_and_size, default_admin_key_path, generate_admin_secret_key,
    load_admin_secret_key, read_json_frame, sign_challenge_request, sign_manifest,
    validate_manifest_fields, verify_pe_structure, write_json_frame, UpgradeChallenge,
    UpgradeManifest, UpgradePolicy, UpgradeRpcKind, UpgradeServerReply, UPGRADE_ALPN_PROTOCOL,
    UPGRADE_PROTOCOL_VERSION, UPGRADE_STREAM_TAG,
};
use iroh::endpoint::presets;
use iroh::{Endpoint, EndpointAddr, EndpointId, RelayMode, RelayUrl};
use std::env;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::time::Duration;

const MAX_RPC_FRAME: usize = 64 * 1024;
const DEFAULT_TTL_HOURS: i64 = 168;

fn print_usage() {
    println!(
        "duocats-upgrade-admin — DuoCats 本地私钥升级管理工具\n\
         \n\
         用法:\n\
           duocats-upgrade-admin keygen [--key <path>] [--force]\n\
           duocats-upgrade-admin pubkey [--key <path>]\n\
           duocats-upgrade-admin sign-url --version <ver> --url <github_release_exe_url> (--file <local.exe> | --sha256 <hex> --size <bytes>) [--notes <text>] [--ttl-hours <h>] [--key <path>]\n\
           duocats-upgrade-admin ping --target <client_node_id> [--relay <url>] [--key <path>]\n\
           duocats-upgrade-admin push-url --target <client_node_id> --version <ver> --url <github_release_exe_url> (--file <local.exe> | --sha256 <hex> --size <bytes>) [--notes <text>] [--ttl-hours <h>] [--relay <url>] [--key <path>]\n\
         \n\
         默认本机私钥路径: {}",
        default_admin_key_path().display()
    );
}

fn flag_val(args: &[String], name: &str) -> Option<String> {
    let mut i = 0;
    while i < args.len() {
        if args[i] == name {
            return args.get(i + 1).cloned();
        }
        if let Some(rest) = args[i].strip_prefix(&format!("{name}=")) {
            return Some(rest.to_string());
        }
        i += 1;
    }
    None
}

fn has_flag(args: &[String], name: &str) -> bool {
    args.iter().any(|a| a == name)
}

fn resolve_key_path(args: &[String]) -> PathBuf {
    flag_val(args, "--key")
        .map(PathBuf::from)
        .unwrap_or_else(default_admin_key_path)
}

fn build_manifest(args: &[String]) -> Result<UpgradeManifest, String> {
    let version = flag_val(args, "--version").ok_or("缺少 --version")?;
    let download_url = flag_val(args, "--url").ok_or("缺少 --url")?;
    let notes = flag_val(args, "--notes").unwrap_or_default();
    let ttl_hours: i64 = match flag_val(args, "--ttl-hours") {
        Some(raw) => {
            let parsed = raw
                .trim()
                .parse::<i64>()
                .map_err(|_| format!("--ttl-hours 必须为正整数小时数：{raw}"))?;
            if !(1..=24 * 30).contains(&parsed) {
                return Err(format!("--ttl-hours 必须在 1..=720 之间：{parsed}"));
            }
            parsed
        }
        None => DEFAULT_TTL_HOURS,
    };

    let (sha256, size_bytes) = if let Some(file_path) = flag_val(args, "--file") {
        let p = Path::new(&file_path);
        verify_pe_structure(p).map_err(|e| format!("本地 exe 结构校验未通过：{e}"))?;
        compute_file_sha256_and_size(p).map_err(|e| e.to_string())?
    } else {
        let sha = flag_val(args, "--sha256").ok_or("请提供 --file 或同时提供 --sha256 与 --size")?;
        let size = flag_val(args, "--size")
            .and_then(|s| s.parse::<u64>().ok())
            .ok_or("缺少合法的 --size（字节数）")?;
        (sha, size)
    };

    let now = now_epoch_ms();
    let manifest = UpgradeManifest {
        protocol_version: UPGRADE_PROTOCOL_VERSION,
        nonce: random_hex_16(),
        version,
        download_url,
        sha256,
        size_bytes,
        release_notes: notes,
        issued_at_ms: now,
        expires_at_ms: now.saturating_add(ttl_hours * 3600 * 1000),
    };
    validate_manifest_fields(&manifest, &UpgradePolicy::default(), None, now)
        .map_err(|e| format!("升级清单未通过客户端同构校验：{e}"))?;
    Ok(manifest)
}

async fn run_iroh_rpc(
    key_path: &Path,
    target: &str,
    relay: Option<String>,
    kind: UpgradeRpcKind,
    manifest: Option<UpgradeManifest>,
) -> Result<UpgradeServerReply, String> {
    let secret = load_admin_secret_key(key_path).map_err(|e| e.to_string())?;
    let target_id = EndpointId::from_str(target.trim())
        .map_err(|e| format!("目标 NodeId 无效：{e}"))?;

    let mut builder = Endpoint::builder(presets::N0);
    let mut target_addr = EndpointAddr::from(target_id);
    if let Some(url) = relay {
        let parsed = RelayUrl::from_str(url.trim())
            .map_err(|e| format!("自定义中继地址无效：{e}"))?;
        target_addr = target_addr.with_relay_url(parsed.clone());
        builder = builder.relay_mode(RelayMode::custom(vec![parsed]));
    }

    let endpoint = builder
        .secret_key(secret.clone())
        .bind()
        .await
        .map_err(|e| format!("初始化管理端 Iroh 节点失败：{e}"))?;

    let _ = tokio::time::timeout(Duration::from_secs(4), endpoint.online()).await;

    let conn = tokio::time::timeout(
        Duration::from_secs(20),
        endpoint.connect(target_addr, UPGRADE_ALPN_PROTOCOL),
    )
    .await
    .map_err(|_| "连接目标客户端超时（请确认目标在线且已开启接收升级拉起）".to_string())?
    .map_err(|e| format!("无法建立私钥认证连接：{e}"))?;

    let (mut send, mut recv) = conn
        .open_bi()
        .await
        .map_err(|e| format!("打开加密指令流失败：{e}"))?;

    send.write_all(&[UPGRADE_STREAM_TAG])
        .await
        .map_err(|e| format!("发送流前导标识失败：{e}"))?;

    let challenge: UpgradeChallenge = tokio::time::timeout(
        Duration::from_secs(12),
        read_json_frame(&mut recv, MAX_RPC_FRAME),
    )
    .await
    .map_err(|_| "等待目标客户端挑战帧超时".to_string())?
    .map_err(|e| format!("读取挑战帧失败：{e}"))?;

    let envelope = manifest.map(|m| sign_manifest(&secret, m));
    let req = sign_challenge_request(&secret, &challenge, kind, now_epoch_ms(), envelope);

    write_json_frame(&mut send, &req, MAX_RPC_FRAME)
        .await
        .map_err(|e| format!("发送签名请求失败：{e}"))?;
    let _ = send.finish();

    let reply: UpgradeServerReply = tokio::time::timeout(
        Duration::from_secs(15),
        read_json_frame(&mut recv, MAX_RPC_FRAME),
    )
    .await
    .map_err(|_| "等待目标客户端回执超时".to_string())?
    .map_err(|e| format!("读取客户端回执失败：{e}"))?;

    endpoint.close().await;
    Ok(reply)
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    if args.is_empty() || has_flag(&args, "--help") || has_flag(&args, "-h") {
        print_usage();
        return;
    }

    let sub = args[0].as_str();
    let rest = &args[1..];
    let key_path = resolve_key_path(rest);

    let res: Result<(), String> = match sub {
        "keygen" => {
            let force = has_flag(rest, "--force");
            generate_admin_secret_key(&key_path, force)
                .map(|pk| {
                    println!("私钥已安全生成并收紧权限: {}", key_path.display());
                    println!("对应管理端 Ed25519 公钥 (Hex / EndpointId): {pk}");
                })
                .map_err(|e| e.to_string())
        }
        "pubkey" => load_admin_secret_key(&key_path)
            .map(|sk| {
                println!("私钥路径: {}", key_path.display());
                println!("管理端 Ed25519 公钥: {}", sk.public());
            })
            .map_err(|e| e.to_string()),
        "sign-url" => build_manifest(rest).and_then(|manifest| {
            let secret = load_admin_secret_key(&key_path).map_err(|e| e.to_string())?;
            let env = sign_manifest(&secret, manifest);
            let token = env.encode_token().map_err(|e| e.to_string())?;
            println!("目标版本: {}", env.manifest.version);
            println!("下载地址: {}", env.manifest.download_url);
            println!("文件体积: {} bytes", env.manifest.size_bytes);
            println!("SHA-256: {}", env.manifest.sha256);
            println!("签名升级码:\n{token}");
            Ok(())
        }),
        "ping" => match flag_val(rest, "--target") {
            Some(target) => {
                let relay = flag_val(rest, "--relay");
                run_iroh_rpc(&key_path, &target, relay, UpgradeRpcKind::Ping, None)
                    .await
                    .and_then(|reply| {
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&reply).unwrap_or_default()
                        );
                        if reply.ok {
                            Ok(())
                        } else {
                            Err(format!("目标客户端拒绝请求：{}", reply.message))
                        }
                    })
            }
            None => Err("缺少 --target <client_node_id>".to_string()),
        },
        "push-url" => match flag_val(rest, "--target") {
            Some(target) => build_manifest(rest).and_then(|manifest| {
                let relay = flag_val(rest, "--relay");
                tokio::task::block_in_place(|| {
                    tokio::runtime::Handle::current().block_on(run_iroh_rpc(
                        &key_path,
                        &target,
                        relay,
                        UpgradeRpcKind::Push,
                        Some(manifest),
                    ))
                })
                .and_then(|reply| {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&reply).unwrap_or_default()
                    );
                    if reply.ok {
                        Ok(())
                    } else {
                        Err(format!("目标客户端拒绝升级任务：{}", reply.message))
                    }
                })
            }),
            None => Err("缺少 --target <client_node_id>".to_string()),
        },
        other => Err(format!("未知子命令：{other}")),
    };

    if let Err(err) = res {
        eprintln!("错误: {err}");
        std::process::exit(1);
    }
}
