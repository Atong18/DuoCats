#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
#[path = "desk_macos.rs"]
mod desk;
#[cfg(windows)]
mod desk;
mod habit;
mod net;
mod way;

use std::{
    fs::File,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex as StdMutex,
    },
};

use duo_cats_lib::upgrade::{
    embedded_admin_public_key, run_complete_upgrade_helper, spawn_cleanup_staged_task,
    write_upgrade_ready_signal, UpgradeManager, UpgradePolicy, UpgradeStage, UpgradeStatusSnapshot,
    UpgradeTriggerSource,
};
use net::Net;
use tauri::{
    ipc::Channel, AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tokio::sync::Mutex;

type Shared = Mutex<Option<Net>>;
const EVENT_UPGRADE_STATE: &str = "duocats://upgrade-state";
const UPGRADE_MODAL_WIDTH: f64 = 424.0;
const UPGRADE_MODAL_HEIGHT: f64 = 436.0;

struct UpgradeRuntime {
    manager: Arc<UpgradeManager>,
    modal_ui_lock: StdMutex<()>,
    ready_signal: StdMutex<Option<(PathBuf, String)>>,
    main_window_ready: AtomicBool,
}

fn parse_flag_value(args: &[String], flag: &str) -> Option<String> {
    let mut idx = 1usize;
    while idx < args.len() {
        if args[idx] == flag {
            return args.get(idx + 1).cloned();
        }
        if let Some(rest) = args[idx].strip_prefix(&format!("{flag}=")) {
            return Some(rest.to_string());
        }
        idx += 1;
    }
    None
}

fn is_allowed_origin(to: &tauri::Url) -> bool {
    #[cfg(target_os = "macos")]
    {
        to.scheme() == "tauri" && to.host_str() == Some("localhost")
    }
    #[cfg(windows)]
    {
        matches!(to.scheme(), "http" | "https") && to.host_str() == Some("tauri.localhost")
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = to;
        false
    }
}

#[cfg(windows)]
fn apply_rounded_corners(win: &WebviewWindow) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };
    if let Ok(raw) = win.hwnd() {
        let pref = DWMWCP_ROUND;
        unsafe {
            let _ = DwmSetWindowAttribute(
                HWND(raw.0),
                DWMWA_WINDOW_CORNER_PREFERENCE,
                (&pref as *const _) as *const _,
                std::mem::size_of_val(&pref) as u32,
            );
        }
    }
}

#[cfg(not(windows))]
fn apply_rounded_corners(_win: &WebviewWindow) {}

fn prewarm_upgrade_modal(app: &AppHandle) {
    if app.get_webview_window("upgrade_modal").is_some() {
        return;
    }
    if let Ok(win) = WebviewWindowBuilder::new(
        app,
        "upgrade_modal",
        WebviewUrl::App("upgrade.html".into()),
    )
    .title("DuoCats · 官方签名版本升级")
    .on_navigation(is_allowed_origin)
    .inner_size(UPGRADE_MODAL_WIDTH, UPGRADE_MODAL_HEIGHT)
    .min_inner_size(380.0, 360.0)
    .transparent(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(false)
    .resizable(false)
    .shadow(true)
    .focused(false)
    .visible(false)
    .build()
    {
        apply_rounded_corners(&win);
        let win_close = win.clone();
        win.on_window_event(move |event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = win_close.hide();
            }
        });
    }
}

fn open_upgrade_modal_window(app: &AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window("upgrade_modal") {
        let _ = existing.center();
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(());
    }
    let win = WebviewWindowBuilder::new(
        app,
        "upgrade_modal",
        WebviewUrl::App("upgrade.html".into()),
    )
    .title("DuoCats · 官方签名版本升级")
    .on_navigation(is_allowed_origin)
    .inner_size(UPGRADE_MODAL_WIDTH, UPGRADE_MODAL_HEIGHT)
    .min_inner_size(380.0, 360.0)
    .transparent(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(false)
    .resizable(false)
    .shadow(true)
    .focused(true)
    .visible(false)
    .build()
    .map_err(|e| format!("创建升级确认弹窗失败：{e}"))?;
    apply_rounded_corners(&win);
    let win_close = win.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = win_close.hide();
        }
    });
    let _ = win.center();
    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}

fn sync_upgrade_modal_visibility(app: &AppHandle, rt: &UpgradeRuntime) -> Result<(), String> {
    let _guard = rt
        .modal_ui_lock
        .lock()
        .map_err(|_| "upgrade modal ui lock poisoned".to_string())?;
    let latest = rt.manager.snapshot();
    if latest.stage == UpgradeStage::Idle && latest.task_id.is_none() {
        if let Some(win) = app.get_webview_window("upgrade_modal") {
            let _ = win.hide();
        }
        return Ok(());
    }
    open_upgrade_modal_window(app)
}

#[tauri::command]
async fn go(
    net: State<'_, Shared>,
    upgrade: State<'_, Arc<UpgradeRuntime>>,
    code: String,
    far: Option<String>,
    friend: Option<String>,
    page: Channel<String>,
) -> Result<(), String> {
    let mut slot = net.lock().await;
    if let Some(old) = slot.take() {
        old.stop().await;
    }
    let upgrade_for_net = if cfg!(windows) {
        Some(Arc::clone(&upgrade.manager))
    } else {
        None
    };
    *slot = Some(
        Net::start_with_upgrade(
            &code,
            far.as_deref(),
            friend.as_deref(),
            page,
            upgrade_for_net,
        )
        .await?,
    );
    Ok(())
}

#[tauri::command]
async fn say(net: State<'_, Shared>, text: String, peer_id: String) -> Result<(), ()> {
    if let Some(n) = net.lock().await.as_ref() {
        return n.send(text, &peer_id).await;
    }
    Err(())
}

#[tauri::command]
fn get_upgrade_state(upgrade: State<'_, Arc<UpgradeRuntime>>) -> UpgradeStatusSnapshot {
    upgrade.manager.snapshot()
}

#[tauri::command]
async fn set_upgrade_push_enabled(
    upgrade: State<'_, Arc<UpgradeRuntime>>,
    enabled: bool,
) -> Result<UpgradeStatusSnapshot, String> {
    upgrade
        .manager
        .set_upgrade_push_enabled(enabled)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_auto_upgrade_enabled(
    upgrade: State<'_, Arc<UpgradeRuntime>>,
    enabled: bool,
) -> Result<UpgradeStatusSnapshot, String> {
    upgrade
        .manager
        .set_auto_upgrade_enabled(enabled)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn submit_signed_upgrade_token(
    upgrade: State<'_, Arc<UpgradeRuntime>>,
    token: String,
) -> Result<UpgradeStatusSnapshot, String> {
    upgrade
        .manager
        .trigger_from_signed_token(&token, UpgradeTriggerSource::ManualToken)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn confirm_pending_upgrade(
    upgrade: State<'_, Arc<UpgradeRuntime>>,
    task_id: Option<String>,
) -> Result<UpgradeStatusSnapshot, String> {
    upgrade
        .manager
        .confirm_pending_upgrade(task_id.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn dismiss_pending_upgrade(
    app: AppHandle,
    upgrade: State<'_, Arc<UpgradeRuntime>>,
    task_id: Option<String>,
) -> Result<UpgradeStatusSnapshot, String> {
    let snap = upgrade
        .manager
        .dismiss_pending_upgrade(task_id.as_deref())
        .map_err(|e| e.to_string())?;
    let _ = sync_upgrade_modal_visibility(&app, upgrade.inner());
    Ok(snap)
}

#[tauri::command]
async fn open_upgrade_modal(
    app: AppHandle,
    upgrade: State<'_, Arc<UpgradeRuntime>>,
) -> Result<(), String> {
    let _guard = upgrade
        .modal_ui_lock
        .lock()
        .map_err(|_| "upgrade modal ui lock poisoned".to_string())?;
    open_upgrade_modal_window(&app)
}

#[tauri::command]
async fn close_upgrade_modal(
    app: AppHandle,
    upgrade: State<'_, Arc<UpgradeRuntime>>,
) -> Result<(), String> {
    let _guard = upgrade
        .modal_ui_lock
        .lock()
        .map_err(|_| "upgrade modal ui lock poisoned".to_string())?;
    if let Some(win) = app.get_webview_window("upgrade_modal") {
        let _ = win.hide();
    }
    Ok(())
}

#[tauri::command]
async fn confirm_upgrade_ready(
    app: AppHandle,
    upgrade: State<'_, Arc<UpgradeRuntime>>,
) -> Result<bool, String> {
    if !upgrade.main_window_ready.load(Ordering::Acquire)
        || app.get_webview_window("main").is_none()
    {
        return Ok(false);
    }
    let pending_sig = upgrade
        .ready_signal
        .lock()
        .map_err(|_| "ready signal lock poisoned".to_string())?
        .take();
    if let Some((ready_file, ready_token)) = pending_sig {
        if let Err(err) = write_upgrade_ready_signal(&ready_file, &ready_token) {
            if let Ok(mut guard) = upgrade.ready_signal.lock() {
                *guard = Some((ready_file, ready_token));
            }
            return Err(err);
        }
        return Ok(true);
    }
    Ok(false)
}

fn own_folder(base: PathBuf) -> (PathBuf, Option<File>) {
    for n in 1..=8 {
        let dir = base.join(format!("user{n}"));
        if std::fs::create_dir_all(&dir).is_err() {
            continue;
        }
        if let Ok(f) = File::create(dir.join("in-use")) {
            if f.try_lock().is_ok() {
                return (dir, Some(f));
            }
        }
    }
    (base, None)
}

#[cfg(windows)]
fn missing_webview() {
    use windows::{
        core::w,
        Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONINFORMATION, MB_OK},
    };
    unsafe {
        MessageBoxW(
            None,
            w!("这台电脑缺少 WebView2 组件，DuoCats 双猫无法打开。\n\n请前往微软网站搜索“WebView2 Runtime”，安装后再打开。"),
            w!("DuoCats 双猫"),
            MB_OK | MB_ICONINFORMATION,
        );
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();

    if args.iter().any(|arg| arg == "--complete-upgrade") {
        let wait_pid = parse_flag_value(&args, "--wait-pid")
            .and_then(|v| v.parse::<u32>().ok())
            .unwrap_or(0);
        let allow_no_pid = args.iter().any(|arg| arg == "--allow-no-pid");
        let Some(target) = parse_flag_value(&args, "--target").map(PathBuf::from) else {
            eprintln!("duo-cats --complete-upgrade missing --target");
            std::process::exit(2);
        };
        let Some(sha256) = parse_flag_value(&args, "--sha256") else {
            eprintln!("duo-cats --complete-upgrade missing --sha256");
            std::process::exit(2);
        };
        let launch_after = !args.iter().any(|arg| arg == "--no-launch");
        let takeover_file = parse_flag_value(&args, "--takeover-file").map(PathBuf::from);
        let takeover_token = parse_flag_value(&args, "--takeover-token");
        let takeover_sig = takeover_file.as_deref().zip(takeover_token.as_deref());
        if let Err(err) = run_complete_upgrade_helper(
            wait_pid,
            allow_no_pid,
            &target,
            &sha256,
            launch_after,
            takeover_sig,
        ) {
            eprintln!("duo-cats --complete-upgrade failed: {err}");
            std::process::exit(1);
        }
        return;
    }

    if let Some(staged) = parse_flag_value(&args, "--cleanup-staged") {
        spawn_cleanup_staged_task(PathBuf::from(staged));
    }

    let ready_signal = parse_flag_value(&args, "--upgrade-ready-file")
        .zip(parse_flag_value(&args, "--upgrade-ready-token"))
        .map(|(f, t)| (PathBuf::from(f), t));

    #[cfg(windows)]
    if tauri::webview_version().is_err() {
        return missing_webview();
    }
    let has = |name: &str| args.iter().any(|a| a == name);
    let aside = cfg!(windows) && has("--aside");
    let separate = has("--new");
    if !aside && !separate && desk::already_running() {
        return;
    }

    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(desk::mend);
    builder
        .manage::<Shared>(Mutex::new(None))
        .invoke_handler(tauri::generate_handler![
            go,
            say,
            desk::desk,
            desk::feel,
            desk::mode,
            desk::focus,
            desk::tip,
            desk::roam,
            desk::quit,
            get_upgrade_state,
            set_upgrade_push_enabled,
            set_auto_upgrade_enabled,
            submit_signed_upgrade_token,
            confirm_pending_upgrade,
            dismiss_pending_upgrade,
            open_upgrade_modal,
            close_upgrade_modal,
            confirm_upgrade_ready,
        ])
        .setup(move |app| {
            let _ = std::hint::black_box((
                &habit::HABIT_TIMING_LUT,
                &way::WAY_ROUTE_SALT,
                &net::NET_CALIBRATION_LUT,
            ));

            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let base_data = app.path().app_local_data_dir()?;
            let (_dir, lock) = own_folder(base_data.clone());
            app.manage(lock);

            let admin_pk = embedded_admin_public_key().map_err(std::io::Error::other)?;
            let upgrade_mgr = Arc::new(UpgradeManager::open(
                base_data.join("upgrade"),
                env!("CARGO_PKG_VERSION"),
                admin_pk,
                UpgradePolicy::default(),
            ));
            let upgrade_rt = Arc::new(UpgradeRuntime {
                manager: upgrade_mgr,
                modal_ui_lock: StdMutex::new(()),
                ready_signal: StdMutex::new(ready_signal.clone()),
                main_window_ready: AtomicBool::new(false),
            });
            app.manage(Arc::clone(&upgrade_rt));

            let mut builder = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::App("index.html".into()),
            )
            .title("DuoCats 双猫")
            .initialization_script(if cfg!(target_os = "macos") {
                "window.__DESK__ = true; window.__MAC__ = true;"
            } else {
                "window.__DESK__ = true;"
            })
            .on_navigation(is_allowed_origin)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .always_on_top(!aside)
            .skip_taskbar(true)
            .focused(false)
            .focusable(false)
            .position(-6000.0, 100.0)
            .inner_size(1707.0, 912.0);
            #[cfg(target_os = "macos")]
            {
                builder = builder
                    .accept_first_mouse(true)
                    .visible(false)
                    .incognito(separate);
            }
            #[cfg(windows)]
            {
                builder = builder.data_directory(_dir).additional_browser_args(
                    "--disable-features=msWebOOUI,msPdfOOUI,CalculateNativeWinOcclusion --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --enable-unsafe-swiftshader --autoplay-policy=no-user-gesture-required",
                );
            }
            let w = builder.build()?;
            desk::start(app.handle(), &w, aside)?;
            upgrade_rt.main_window_ready.store(true, Ordering::Release);

            let app_handle = app.handle().clone();
            if cfg!(windows) {
                prewarm_upgrade_modal(&app_handle);
            }

            let app_evt = app_handle.clone();
            let app_prompt = app_handle.clone();
            let app_exit = app_handle.clone();
            let rt_prompt = Arc::clone(&upgrade_rt);
            upgrade_rt.manager.set_callbacks(
                Arc::new(move |snap| {
                    let _ = app_evt.emit(EVENT_UPGRADE_STATE, snap);
                }),
                Arc::new(move |_snap| sync_upgrade_modal_visibility(&app_prompt, &rt_prompt)),
                Arc::new(move || {
                    app_exit.exit(0);
                }),
            );

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the window could not be opened")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                desk::call();
            }
            if let tauri::RunEvent::Exit = event {
                tauri::async_runtime::block_on(async {
                    if let Some(n) = app.state::<Shared>().lock().await.take() {
                        n.stop().await;
                    }
                });
            }
        });
}
