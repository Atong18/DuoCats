(function () {
  'use strict';

  const tauri = window.__TAURI__;
  const invoke = tauri?.core?.invoke;
  const listen = tauri?.event?.listen;
  const getCurrentWindow = tauri?.window?.getCurrentWindow;

  const $ = (id) => document.getElementById(id);
  let state = {
    revision: 0,
    task_id: null,
    current_version: '0.2.0',
    upgrade_push_enabled: true,
    auto_upgrade_enabled: false,
    stage: 'idle',
    target_version: null,
    release_notes: null,
    download_url: null,
    sha256_prefix: null,
    size_bytes: null,
    downloaded_bytes: 0,
    progress_percent: 0,
    verified_admin_pubkey_prefix: '55306833867247ad',
    last_error: null,
  };
  let actionBusy = false;
  let actionError = null;

  function fmtSize(bytes) {
    if (!bytes || bytes <= 0) return '未知大小';
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function mergeState(incoming) {
    if (!incoming || typeof incoming !== 'object') return;
    const prevRev = state.revision || 0;
    const nextRev = incoming.revision || 0;
    if (prevRev > 0 && nextRev < prevRev) return;
    state = incoming;
    render();
  }

  function render() {
    const pipelineBusy =
      state.stage === 'downloading' ||
      state.stage === 'verifying' ||
      state.stage === 'applying';
    const busy = pipelineBusy || actionBusy;
    const isError = state.stage === 'error';
    const hasTask = state.stage !== 'idle' && !!state.target_version && !!state.task_id;

    const badge = $('badge');
    if (hasTask) {
      badge.className = 'pill';
      badge.textContent = `Ed25519 私钥验签通过 · 公钥指纹 ${state.verified_admin_pubkey_prefix || '已绑定'}…`;
    } else {
      badge.className = 'pill idle';
      badge.textContent = `当前版本 v${state.current_version} · 被动待命（零轮询）`;
    }

    $('vercard').hidden = !hasTask;
    $('notescard').hidden = !hasTask;
    if (hasTask) {
      $('verold').textContent = `v${state.current_version}`;
      $('vernew').textContent = `v${state.target_version}`;
      $('versize').textContent = fmtSize(state.size_bytes);
      $('shaline').hidden = !state.sha256_prefix;
      if (state.sha256_prefix) $('shacode').textContent = `${state.sha256_prefix}…`;
      $('urlrow').hidden = !state.download_url;
      if (state.download_url) {
        $('urltext').textContent = state.download_url;
        $('urltext').title = state.download_url;
      }
      $('notestext').textContent =
        (state.release_notes && state.release_notes.trim()) ||
        '官方已签发新版单文件可执行程序，下载后将强制校验完整 PE 结构与 SHA-256，启动异常自动回滚旧版。';
    }

    let label = '当前没有待确认的官方签名升级任务。客户端不会主动联网检查更新。';
    if (hasTask) {
      if (state.stage === 'downloading') {
        label = `正在从官方 GitHub Releases 下载单文件 exe（${state.progress_percent || 0}%）…`;
      } else if (state.stage === 'verifying') {
        label = '正在复核 Windows PE 结构与 SHA-256 完整性…';
      } else if (state.stage === 'applying') {
        label = '校验通过，即将原子替换并验证新版启动…';
      } else if (isError) {
        label = state.last_error || '升级过程中发生错误';
      } else {
        label = '已收到经官方私钥签名的单文件版本更新，确认后将替换当前程序并重启。';
      }
    }

    const statusBox = $('statusbox');
    statusBox.className = isError || actionError ? 'status error' : 'status';
    $('statustext').textContent = actionError || label;

    const showBar = pipelineBusy || (hasTask && (state.progress_percent || 0) > 0);
    $('track').hidden = !showBar;
    if (showBar) {
      $('fill').style.width = `${Math.min(100, Math.max(4, state.progress_percent || 0))}%`;
    }

    const autoCheck = $('autocheck');
    autoCheck.checked = !!state.auto_upgrade_enabled;
    autoCheck.disabled = actionBusy;

    $('closebtn').disabled = busy;
    const dismissBtn = $('dismissbtn');
    dismissBtn.disabled = busy;
    dismissBtn.textContent = hasTask ? '暂不升级' : '关闭';

    const confirmBtn = $('confirmbtn');
    confirmBtn.hidden = !hasTask;
    confirmBtn.disabled = busy;
    confirmBtn.textContent = pipelineBusy
      ? '升级处理中…'
      : actionBusy
        ? '提交中…'
        : isError
          ? '重试升级'
          : '立即升级并重启';
  }

  $('draghead').addEventListener('mousedown', (e) => {
    if (e.target && e.target.closest && e.target.closest('button')) return;
    try {
      getCurrentWindow?.()?.startDragging?.();
    } catch {}
  });

  $('closebtn').onclick = async () => {
    if (actionBusy) return;
    try {
      await invoke?.('close_upgrade_modal');
    } catch {}
  };

  $('copyurl').onclick = async () => {
    if (!state.download_url) return;
    try {
      await navigator.clipboard.writeText(state.download_url);
      $('copyurl').textContent = '已复制';
      setTimeout(() => { $('copyurl').textContent = '复制链接'; }, 1600);
    } catch {
      actionError = '复制下载地址失败，请手动选中复制';
      render();
    }
  };

  $('autocheck').onchange = async (e) => {
    const next = !!e.target.checked;
    actionBusy = true;
    actionError = null;
    render();
    try {
      const snap = await invoke?.('set_auto_upgrade_enabled', { enabled: next });
      if (snap) mergeState(snap);
    } catch (err) {
      actionError = `保存默认升级开关失败：${err}`;
    } finally {
      actionBusy = false;
      render();
    }
  };

  $('confirmbtn').onclick = async () => {
    if (actionBusy || !state.task_id) return;
    actionBusy = true;
    actionError = null;
    render();
    try {
      const snap = await invoke?.('confirm_pending_upgrade', { taskId: state.task_id });
      if (snap) mergeState(snap);
    } catch (err) {
      actionError = `拉起升级失败：${err}`;
    } finally {
      actionBusy = false;
      render();
    }
  };

  $('dismissbtn').onclick = async () => {
    if (actionBusy) return;
    const hasTask = state.stage !== 'idle' && !!state.target_version && !!state.task_id;
    actionBusy = true;
    actionError = null;
    render();
    try {
      if (hasTask) {
        const snap = await invoke?.('dismiss_pending_upgrade', { taskId: state.task_id });
        if (snap) mergeState(snap);
      } else {
        await invoke?.('close_upgrade_modal');
      }
    } catch (err) {
      actionError = `取消操作失败：${err}`;
    } finally {
      actionBusy = false;
      render();
    }
  };

  async function init() {
    render();
    try {
      if (listen) {
        await listen('duocats://upgrade-state', (ev) => mergeState(ev.payload));
      }
    } catch (err) {
      actionError = `注册升级事件监听失败：${err}`;
      render();
    }
    try {
      if (invoke) {
        const snap = await invoke('get_upgrade_state');
        if (snap) mergeState(snap);
      }
    } catch (err) {
      actionError = `读取升级状态失败：${err}`;
      render();
    }
  }

  void init();
})();
