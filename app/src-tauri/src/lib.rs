use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use chrono::DateTime;
use ntscvm_core::doctor::inspect_install_drive;
use ntscvm_core::downloader::{ImageManifest, find_images_manifest, probe_entry_mirrors};
use ntscvm_core::manager::CreateInstanceRequest;
use ntscvm_core::paths::{
    sanitize_download_filename, shell_open_folder, shell_open_url, validate_localhost_url,
    windows_system_binary,
};
use ntscvm_core::secrets::{
    discover_host_ssh_public_keys, is_valid_ssh_public_key, load_or_create_secrets,
};
use ntscvm_core::{
    AgentTransport, AppSnapshot, AptMirrorRequest, CaptureStartRequest, DesktopMode, DistroId,
    DoctorReport, ExecRequest, HostMetricsSampler, ImageTier, InstallDriveInfo, MirrorProbe,
    PackageCatalogResponse, PackageInstallRequest, PackageInstallResponse, PortForwardRule,
    Protocol, ProxyConfigRequest, ResetMode, RuntimeState, ToolkitId, VmConfig, VmInstance,
    VmLifecycle, VmManager, VmState,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State};

pub struct AppState {
    pub manager: Arc<VmManager>,
    pub host_sampler: Arc<Mutex<HostMetricsSampler>>,
    pub install_drive_cache: Mutex<Option<(PathBuf, InstallDriveInfo)>>,
}

fn err_str(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn format_unix_mtime(mtime: i64) -> String {
    DateTime::from_timestamp(mtime, 0)
        .map(|dt| dt.format("%Y-%m-%d %H:%M").to_string())
        .unwrap_or_else(|| mtime.to_string())
}

#[derive(Debug, Serialize)]
pub struct Sha256Result {
    pub sha256: String,
}

#[derive(Debug, Deserialize)]
pub struct NewPortForwardRule {
    pub name: String,
    pub protocol: Protocol,
    pub bind_addr: String,
    pub host_port: u16,
    pub guest_port: u16,
    #[serde(default)]
    pub auto_detected: bool,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub confirm_lan: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize)]
pub struct DesktopStartResult {
    pub novnc_port: Option<u16>,
    pub rdp_port: Option<u16>,
}

#[derive(Debug, Serialize)]
pub struct ExecCommandResult {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

#[derive(Debug, Serialize)]
pub struct CaptureFileResult {
    pub file: String,
}

#[derive(Debug, Serialize)]
pub struct UiFileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified: String,
}

#[derive(Debug, Serialize)]
pub struct DownloadFileResult {
    pub host_path: String,
}

#[derive(Debug, Serialize)]
pub struct AptMirrorResult {
    pub mirror: String,
    pub latency_ms: u64,
}

#[derive(Debug, Serialize)]
pub struct ProxyResult {
    pub proxy_url: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DiagnosticsResult {
    pub zip_path: String,
}

#[derive(Debug, Serialize)]
pub struct DesktopCredentials {
    pub username: String,
    pub vnc_password: String,
    pub rdp_password: String,
}

#[derive(Debug, Serialize)]
pub struct SshSettingsResult {
    pub config: VmConfig,
    pub host_keys: Vec<String>,
}

fn normalize_guest_rel_path(path: &str) -> String {
    let trimmed = path.trim();
    if trimmed == "/home/ntsc" || trimmed == "/home/ntsc/" || trimmed.is_empty() {
        return String::new();
    }
    trimmed
        .strip_prefix("/home/ntsc/")
        .unwrap_or(trimmed)
        .trim_start_matches('/')
        .to_string()
}

fn to_guest_abs_path(rel_or_abs: &str) -> String {
    if rel_or_abs.starts_with("/home/ntsc") {
        rel_or_abs.to_string()
    } else if rel_or_abs.is_empty() {
        "/home/ntsc".to_string()
    } else {
        format!("/home/ntsc/{}", rel_or_abs.trim_start_matches('/'))
    }
}

#[tauri::command]
async fn cmd_doctor(state: State<'_, AppState>) -> Result<DoctorReport, String> {
    let mgr = Arc::clone(&state.manager);
    tokio::task::spawn_blocking(move || mgr.doctor())
        .await
        .map_err(err_str)?
        .map_err(err_str)
}

#[tauri::command]
async fn cmd_get_snapshot(state: State<'_, AppState>) -> Result<AppSnapshot, String> {
    let config = state.manager.load_config().map_err(err_str)?;
    let paths = state.manager.effective_paths_for(&config);
    let storage_root = paths.storage_root().to_path_buf();

    let install_drive = {
        let mut cache = state
            .install_drive_cache
            .lock()
            .map_err(|_| "install_drive_cache lock poisoned".to_string())?;
        if let Some((ref cached_root, ref info)) = *cache
            && *cached_root == storage_root
        {
            Some(info.clone())
        } else {
            let info = inspect_install_drive(&paths);
            *cache = Some((storage_root, info.clone()));
            Some(info)
        }
    };

    let runtime = state
        .manager
        .status_with(&config, &paths)
        .await
        .map_err(err_str)?;

    let qemu_pid = runtime.qemu_pid;
    let sampler = Arc::clone(&state.host_sampler);
    let host_fut = tokio::task::spawn_blocking(move || {
        sampler.lock().ok().map(|mut guard| guard.sample(qemu_pid))
    });

    let (health, host_res) = if runtime.state == VmState::Running {
        let (h_res, host_join) =
            tokio::join!(state.manager.guest_health_for_runtime(&runtime), host_fut);
        (h_res.ok(), host_join)
    } else {
        (None, host_fut.await)
    };
    let host = host_res.ok().flatten();

    Ok(AppSnapshot {
        config,
        runtime,
        health,
        host,
        install_drive,
    })
}

#[tauri::command]
async fn cmd_probe_mirrors(
    tier: ImageTier,
    distro: Option<DistroId>,
) -> Result<Vec<MirrorProbe>, String> {
    let manifest_path =
        find_images_manifest().ok_or_else(|| "images-manifest.json not found".to_string())?;
    let manifest = ImageManifest::load_from_file(&manifest_path).map_err(err_str)?;
    let entry = if let Some(d) = distro {
        manifest
            .find_cloud_distro(d)
            .or_else(|| manifest.find_tier(tier))
    } else {
        manifest.find_tier(tier)
    }
    .ok_or_else(|| format!("image entry for `{tier}` not found in images-manifest.json"))?;
    Ok(probe_entry_mirrors(entry, Duration::from_secs(5)).await)
}

#[tauri::command]
async fn cmd_download_image(
    app: AppHandle,
    state: State<'_, AppState>,
    tier: ImageTier,
) -> Result<Sha256Result, String> {
    let mut final_sha = String::new();
    let app_clone = app.clone();
    state
        .manager
        .fetch_image(tier, None, |progress| {
            if let Some(ref sha) = progress.sha256 {
                final_sha = sha.clone();
            }
            let _ = app_clone.emit("ntscvm://download-progress", &progress);
        })
        .await
        .map_err(err_str)?;

    state
        .manager
        .mutate_config(|cfg| {
            cfg.tier = tier;
            cfg.setup_completed = true;
            if let Some(active) = cfg.active_instance_mut()
                && active.legacy_prebuilt
                && active.distro == DistroId::Debian13
            {
                active.tier = tier;
            }
            Ok(())
        })
        .map_err(err_str)?;

    Ok(Sha256Result { sha256: final_sha })
}

#[tauri::command]
async fn cmd_import_image(
    state: State<'_, AppState>,
    tier: ImageTier,
    file_path: String,
) -> Result<Sha256Result, String> {
    let path = PathBuf::from(&file_path);
    let mgr = Arc::clone(&state.manager);
    let (_status, computed_sha256) =
        tokio::task::spawn_blocking(move || mgr.import_image_verified(tier, &path, None))
            .await
            .map_err(err_str)?
            .map_err(err_str)?;

    state
        .manager
        .mutate_config(|cfg| {
            cfg.tier = tier;
            cfg.setup_completed = true;
            if let Some(active) = cfg.active_instance_mut()
                && active.legacy_prebuilt
                && active.distro == DistroId::Debian13
            {
                active.tier = tier;
            }
            Ok(())
        })
        .map_err(err_str)?;

    Ok(Sha256Result {
        sha256: computed_sha256,
    })
}

#[tauri::command]
async fn cmd_vm_start(state: State<'_, AppState>) -> Result<RuntimeState, String> {
    state.manager.start().await.map_err(err_str)
}

#[tauri::command]
async fn cmd_vm_stop(state: State<'_, AppState>) -> Result<RuntimeState, String> {
    state.manager.stop().await.map_err(err_str)
}

#[tauri::command]
async fn cmd_vm_restart(state: State<'_, AppState>) -> Result<RuntimeState, String> {
    state.manager.restart().await.map_err(err_str)
}

#[tauri::command]
async fn cmd_vm_reset_system(state: State<'_, AppState>) -> Result<RuntimeState, String> {
    state
        .manager
        .reset(ResetMode::SystemOnly)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn cmd_vm_factory_reset(state: State<'_, AppState>) -> Result<RuntimeState, String> {
    state
        .manager
        .reset(ResetMode::Factory)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn cmd_upgrade_to_desktop(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<RuntimeState, String> {
    let cfg = state.manager.load_config().map_err(err_str)?;
    let is_cloud = cfg
        .active_instance()
        .is_some_and(|inst| !inst.legacy_prebuilt);

    if is_cloud {
        let rt = state.manager.status().await.map_err(err_str)?;
        if rt.state != VmState::Running {
            return Err(
                "Please start the VM first to install the desktop toolkit into this cloud instance."
                    .to_string(),
            );
        }
        let client = state.manager.agent_client().map_err(err_str)?;
        let res = client
            .install_packages(&PackageInstallRequest {
                toolkits: vec!["desktop".to_string()],
            })
            .await
            .map_err(err_str)?;
        if res.exit_code != 0 {
            return Err(format!("Desktop toolkit installation failed:\n{}", res.log));
        }
        state
            .manager
            .mutate_config(|cfg_mut| {
                cfg_mut.tier = ImageTier::Desktop;
                if let Some(active) = cfg_mut.active_instance_mut() {
                    active.tier = ImageTier::Desktop;
                    if !active.toolkits.contains(&ToolkitId::Desktop) {
                        active.toolkits.push(ToolkitId::Desktop);
                    }
                }
                Ok(())
            })
            .map_err(err_str)?;
        return state.manager.status().await.map_err(err_str);
    }

    let status = state.manager.image_status().map_err(err_str)?;
    if !status.base_ready || !status.desktop_ready {
        let app_clone = app.clone();
        state
            .manager
            .fetch_image(ImageTier::Desktop, None, |progress| {
                let _ = app_clone.emit("ntscvm://download-progress", &progress);
            })
            .await
            .map_err(err_str)?;
    }

    let rt = state.manager.status().await.map_err(err_str)?;
    if rt.state.is_active() {
        state.manager.stop().await.map_err(err_str)?;
    }

    state
        .manager
        .reset(ResetMode::UpgradeDesktop)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn cmd_port_add(
    state: State<'_, AppState>,
    rule: NewPortForwardRule,
) -> Result<PortForwardRule, String> {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let created = PortForwardRule {
        id: format!("pf-{}-{}-{}", rule.protocol, rule.host_port, ts),
        name: rule.name,
        protocol: rule.protocol,
        bind_addr: rule.bind_addr,
        host_port: rule.host_port,
        guest_port: rule.guest_port,
        auto_detected: rule.auto_detected,
        enabled: rule.enabled,
    };
    let created_id = created.id.clone();
    let rules = state
        .manager
        .add_port_forward(created.clone(), rule.confirm_lan)
        .await
        .map_err(err_str)?;
    let stored = rules
        .into_iter()
        .find(|r| r.id == created_id)
        .unwrap_or(created);
    Ok(stored)
}

#[tauri::command]
async fn cmd_port_remove(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state
        .manager
        .remove_port_forward(&id)
        .await
        .map_err(err_str)?;
    Ok(())
}

#[tauri::command]
async fn cmd_port_toggle(
    state: State<'_, AppState>,
    id: String,
    enabled: bool,
) -> Result<Vec<PortForwardRule>, String> {
    state
        .manager
        .toggle_port_forward(&id, enabled)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn cmd_open_external_ssh(state: State<'_, AppState>) -> Result<String, String> {
    let paths = state.manager.effective_paths().map_err(err_str)?;
    let ssh_cfg = paths.ssh_config_file();
    if !ssh_cfg.is_file() {
        return Err(
            "SSH config has not been generated yet. Start the VM once before launching SSH."
                .to_string(),
        );
    }
    let cfg_str = ssh_cfg.to_string_lossy().into_owned();

    if Command::new("wt.exe")
        .args(["ssh", "-F", &cfg_str, "ntscvm"])
        .spawn()
        .is_ok()
    {
        return Ok(format!("wt.exe ssh -F \"{cfg_str}\" ntscvm"));
    }

    // Spawn conhost.exe directly with argv (no cmd.exe shell parsing or metacharacter injection).
    Command::new("conhost.exe")
        .args(["ssh.exe", "-F", &cfg_str, "ntscvm"])
        .spawn()
        .map_err(|e| format!("failed to launch external SSH terminal: {e}"))?;
    Ok(format!("conhost.exe ssh.exe -F \"{cfg_str}\" ntscvm"))
}

#[tauri::command]
async fn cmd_desktop_start(
    state: State<'_, AppState>,
    mode: DesktopMode,
) -> Result<DesktopStartResult, String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    client.desktop_start(mode).await.map_err(err_str)?;
    let rt = state.manager.read_runtime_state().map_err(err_str)?;
    Ok(DesktopStartResult {
        novnc_port: rt.novnc_port,
        rdp_port: rt.rdp_port,
    })
}

#[tauri::command]
async fn cmd_desktop_stop(state: State<'_, AppState>) -> Result<(), String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    client.desktop_stop().await.map_err(err_str)?;
    Ok(())
}

#[tauri::command]
async fn cmd_open_rdp(state: State<'_, AppState>) -> Result<String, String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    client
        .desktop_start(DesktopMode::Rdp)
        .await
        .map_err(err_str)?;
    let rt = state.manager.read_runtime_state().map_err(err_str)?;
    let rdp_port = rt
        .rdp_port
        .ok_or_else(|| "RDP host port not allocated in runtime state".to_string())?;
    let target = format!("/v:127.0.0.1:{rdp_port}");
    Command::new("mstsc.exe")
        .arg(&target)
        .spawn()
        .map_err(|e| format!("failed to launch mstsc.exe: {e}"))?;
    Ok(format!("mstsc.exe {target}"))
}

#[tauri::command]
async fn cmd_guest_exec(
    state: State<'_, AppState>,
    command: String,
) -> Result<ExecCommandResult, String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    let resp = client
        .exec(&ExecRequest {
            command,
            cwd: Some("/home/ntsc".to_string()),
            timeout_sec: Some(30),
        })
        .await
        .map_err(err_str)?;
    Ok(ExecCommandResult {
        exit_code: resp.exit_code,
        stdout: resp.stdout,
        stderr: resp.stderr,
    })
}

#[tauri::command]
async fn cmd_capture_start(
    state: State<'_, AppState>,
    name: Option<String>,
) -> Result<CaptureFileResult, String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    let resp = client
        .capture_start(&CaptureStartRequest {
            name,
            interface: "auto".to_string(),
            bpf_filter: Some("not tcp port 7700".to_string()),
        })
        .await
        .map_err(err_str)?;
    Ok(CaptureFileResult {
        file: resp.file_path,
    })
}

#[tauri::command]
async fn cmd_capture_stop(state: State<'_, AppState>) -> Result<CaptureFileResult, String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    let resp = client.capture_stop().await.map_err(err_str)?;
    Ok(CaptureFileResult {
        file: resp
            .file_path
            .unwrap_or_else(|| "/home/ntsc/captures/edge.pcapng".to_string()),
    })
}

#[tauri::command]
async fn cmd_files_list(
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<UiFileEntry>, String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    let rel = normalize_guest_rel_path(&path);
    let resp = client.list_files(&rel).await.map_err(err_str)?;
    Ok(resp
        .entries
        .into_iter()
        .map(|e| UiFileEntry {
            name: e.name,
            path: to_guest_abs_path(&e.path),
            is_dir: e.is_dir,
            size: e.size,
            modified: format_unix_mtime(e.mtime),
        })
        .collect())
}

#[tauri::command]
async fn cmd_files_upload(
    state: State<'_, AppState>,
    dir_path: String,
    file_name: String,
    content_base64: String,
) -> Result<UiFileEntry, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(content_base64.as_bytes())
        .map_err(|e| format!("invalid base64 payload: {e}"))?;
    let client = state.manager.agent_client().map_err(err_str)?;
    let rel_dir = normalize_guest_rel_path(&dir_path);
    let rel_target = if rel_dir.is_empty() {
        file_name.clone()
    } else {
        format!("{rel_dir}/{file_name}")
    };
    let uploaded = client
        .upload_file(&rel_target, bytes)
        .await
        .map_err(err_str)?;
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    Ok(UiFileEntry {
        name: file_name,
        path: to_guest_abs_path(&uploaded.path),
        is_dir: false,
        size: uploaded.size,
        modified: format_unix_mtime(now_secs),
    })
}

fn write_unique_download_file(
    dir: &Path,
    file_name: &str,
    bytes: &[u8],
) -> Result<PathBuf, String> {
    use std::fs::OpenOptions;
    use std::io::Write;

    let try_create = |p: &Path| -> std::io::Result<Option<PathBuf>> {
        match OpenOptions::new().write(true).create_new(true).open(p) {
            Ok(mut f) => {
                f.write_all(bytes)?;
                Ok(Some(p.to_path_buf()))
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Ok(None),
            Err(e) => Err(e),
        }
    };

    let candidate = dir.join(file_name);
    if let Some(saved) = try_create(&candidate).map_err(err_str)? {
        return Ok(saved);
    }
    let stem = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name);
    let ext = Path::new(file_name).extension().and_then(|s| s.to_str());
    for n in 1..10_000 {
        let next_name = match ext {
            Some(e) if !e.is_empty() => format!("{stem} ({n}).{e}"),
            _ => format!("{stem} ({n})"),
        };
        let p = dir.join(next_name);
        if let Some(saved) = try_create(&p).map_err(err_str)? {
            return Ok(saved);
        }
    }
    Err(format!(
        "too many colliding downloads named `{file_name}` in {}",
        dir.display()
    ))
}

#[tauri::command]
async fn cmd_files_download(
    state: State<'_, AppState>,
    path: String,
    dest_path: Option<String>,
) -> Result<DownloadFileResult, String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    let rel = normalize_guest_rel_path(&path);
    let bytes = client.download_file(&rel).await.map_err(err_str)?;
    const MAX_HOST_DOWNLOAD_BYTES: usize = 256 * 1024 * 1024;
    if bytes.len() > MAX_HOST_DOWNLOAD_BYTES {
        return Err(format!(
            "downloaded file exceeds 256 MiB host safety limit ({} bytes)",
            bytes.len()
        ));
    }
    let paths = state.manager.effective_paths().map_err(err_str)?;
    paths.ensure_dirs().map_err(err_str)?;
    let safe_name = sanitize_download_filename(&path)?;
    tokio::task::spawn_blocking(move || match dest_path {
        Some(custom) if !custom.trim().is_empty() => {
            let p = PathBuf::from(custom.trim());
            std::fs::write(&p, &bytes).map_err(err_str)?;
            Ok(p)
        }
        _ => write_unique_download_file(&paths.captures_dir(), &safe_name, &bytes),
    })
    .await
    .map_err(err_str)?
    .map(|d| DownloadFileResult {
        host_path: d.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
async fn cmd_update_resources(
    state: State<'_, AppState>,
    vcpus: u32,
    memory_mb: u32,
) -> Result<VmConfig, String> {
    state
        .manager
        .mutate_config(|cfg| {
            cfg.vcpus = vcpus;
            cfg.memory_mb = memory_mb;
            if let Some(active) = cfg.active_instance_mut() {
                active.vcpus = vcpus;
                active.memory_mb = memory_mb;
            }
            Ok(())
        })
        .map_err(err_str)
}

#[tauri::command]
async fn cmd_migrate_storage(
    state: State<'_, AppState>,
    new_dir: String,
) -> Result<VmConfig, String> {
    state
        .manager
        .migrate_storage_dir(Path::new(&new_dir))
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn cmd_apt_mirror(state: State<'_, AppState>) -> Result<AptMirrorResult, String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    let resp = client
        .select_apt_mirror(&AptMirrorRequest {
            mirror: "auto".to_string(),
        })
        .await
        .map_err(err_str)?;

    let mirror_url = resp.url.clone();
    let _ = state.manager.mutate_config(|cfg| {
        cfg.apt_mirror = mirror_url;
        Ok(())
    });

    let latency_ms = resp
        .latencies_ms
        .get(&resp.selected)
        .copied()
        .flatten()
        .unwrap_or(0.0)
        .round() as u64;
    Ok(AptMirrorResult {
        mirror: resp.url,
        latency_ms,
    })
}

#[tauri::command]
async fn cmd_network_proxy(
    state: State<'_, AppState>,
    port: Option<u16>,
) -> Result<ProxyResult, String> {
    if port == Some(0) {
        return Err("host proxy port must be 1..=65535 (use null to disable)".to_string());
    }
    state
        .manager
        .mutate_config(|cfg| {
            cfg.host_proxy_port = port;
            Ok(())
        })
        .map_err(err_str)?;

    if let Ok(client) = state.manager.agent_client() {
        let resp = client
            .set_network_proxy(&ProxyConfigRequest {
                enabled: port.is_some(),
                port,
            })
            .await
            .map_err(err_str)?;
        return Ok(ProxyResult {
            proxy_url: resp.proxy_url,
        });
    }

    Ok(ProxyResult {
        proxy_url: port.map(|p| format!("http://10.0.2.2:{p}")),
    })
}

#[tauri::command]
async fn cmd_export_diagnostics(state: State<'_, AppState>) -> Result<DiagnosticsResult, String> {
    let paths = state.manager.effective_paths().map_err(err_str)?;
    paths.ensure_dirs().map_err(err_str)?;
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let dest = paths
        .logs_dir()
        .join(format!("ntscvm-diagnostics-{ts}.zip"));
    let mgr = Arc::clone(&state.manager);
    let zip_path = tokio::task::spawn_blocking(move || mgr.export_diagnostics(&dest))
        .await
        .map_err(err_str)?
        .map_err(err_str)?;
    Ok(DiagnosticsResult { zip_path })
}

#[tauri::command]
async fn cmd_list_instances(state: State<'_, AppState>) -> Result<Vec<VmInstance>, String> {
    state.manager.list_instances().map_err(err_str)
}

#[tauri::command]
async fn cmd_create_instance(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    distro: DistroId,
    toolkits: Vec<ToolkitId>,
    vcpus: u32,
    memory_mb: u32,
) -> Result<VmInstance, String> {
    let app_clone = app.clone();
    state
        .manager
        .create_and_provision_instance(
            CreateInstanceRequest {
                name,
                distro,
                toolkits,
                vcpus,
                memory_mb,
                manifest_path: None,
            },
            |progress| {
                let _ = app_clone.emit("ntscvm://download-progress", &progress);
            },
        )
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn cmd_switch_instance(
    state: State<'_, AppState>,
    id: String,
) -> Result<AppSnapshot, String> {
    state.manager.switch_instance(&id).await.map_err(err_str)?;
    cmd_get_snapshot(state).await
}

#[tauri::command]
async fn cmd_delete_instance(
    state: State<'_, AppState>,
    id: String,
) -> Result<AppSnapshot, String> {
    state.manager.delete_instance(&id).await.map_err(err_str)?;
    cmd_get_snapshot(state).await
}

#[tauri::command]
async fn cmd_get_desktop_credentials(
    state: State<'_, AppState>,
) -> Result<DesktopCredentials, String> {
    let paths = state.manager.effective_paths().map_err(err_str)?;
    let store = load_or_create_secrets(&paths).map_err(err_str)?;
    Ok(DesktopCredentials {
        username: "ntsc".to_string(),
        vnc_password: store.vnc_password,
        rdp_password: store.rdp_password,
    })
}

#[tauri::command]
async fn cmd_list_host_ssh_keys() -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(discover_host_ssh_public_keys)
        .await
        .map_err(err_str)
}

#[tauri::command]
async fn cmd_update_ssh_settings(
    state: State<'_, AppState>,
    import_host_ssh_keys: bool,
    custom_ssh_public_keys: Vec<String>,
) -> Result<SshSettingsResult, String> {
    let cleaned_custom: Vec<String> = custom_ssh_public_keys
        .into_iter()
        .map(|k| k.trim().to_string())
        .filter(|k| !k.is_empty())
        .collect();
    for k in &cleaned_custom {
        if !is_valid_ssh_public_key(k) {
            return Err(format!("Invalid OpenSSH public key: {k}"));
        }
    }
    let saved = state
        .manager
        .mutate_config(|cfg| {
            cfg.import_host_ssh_keys = import_host_ssh_keys;
            cfg.custom_ssh_public_keys = cleaned_custom;
            Ok(())
        })
        .map_err(err_str)?;
    let host_keys = tokio::task::spawn_blocking(discover_host_ssh_public_keys)
        .await
        .map_err(err_str)?;
    Ok(SshSettingsResult {
        config: saved,
        host_keys,
    })
}

#[tauri::command]
async fn cmd_packages_catalog(
    state: State<'_, AppState>,
) -> Result<PackageCatalogResponse, String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    client.package_catalog().await.map_err(err_str)
}

#[tauri::command]
async fn cmd_packages_install(
    state: State<'_, AppState>,
    toolkits: Vec<String>,
) -> Result<PackageInstallResponse, String> {
    let client = state.manager.agent_client().map_err(err_str)?;
    let resp = client
        .install_packages(&PackageInstallRequest {
            toolkits: toolkits.clone(),
        })
        .await
        .map_err(err_str)?;
    if resp.exit_code == 0 {
        let toolkits_owned = toolkits.clone();
        let _ = state.manager.mutate_config(|cfg| {
            let installed_desktop = toolkits_owned.iter().any(|t| t == "desktop");
            if installed_desktop {
                cfg.tier = ImageTier::Desktop;
            }
            if let Some(active) = cfg.active_instance_mut() {
                for t in &toolkits_owned {
                    let parsed = match t.as_str() {
                        "net_core" => Some(ToolkitId::NetCore),
                        "packet_sec" => Some(ToolkitId::PacketSec),
                        "web_lab" => Some(ToolkitId::WebLab),
                        "dev_build" => Some(ToolkitId::DevBuild),
                        "desktop" => Some(ToolkitId::Desktop),
                        _ => None,
                    };
                    if let Some(kit) = parsed
                        && !active.toolkits.contains(&kit)
                    {
                        active.toolkits.push(kit);
                    }
                }
                if installed_desktop {
                    active.tier = ImageTier::Desktop;
                }
            }
            Ok(())
        });
    }
    Ok(resp)
}

#[cfg(windows)]
fn run_powershell_dialog(script: &str, envs: &[(&str, &str)]) -> Result<Option<String>, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let ps = windows_system_binary(r"WindowsPowerShell\v1.0\powershell.exe");
    let mut cmd = Command::new(ps);
    cmd.creation_flags(CREATE_NO_WINDOW);
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let out = cmd
        .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", script])
        .output()
        .map_err(|e| format!("failed to launch file dialog: {e}"))?;
    if !out.status.success() {
        return Ok(None);
    }
    let path = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if path.is_empty() {
        Ok(None)
    } else {
        Ok(Some(path))
    }
}

#[cfg(not(windows))]
fn run_powershell_dialog(_script: &str, _envs: &[(&str, &str)]) -> Result<Option<String>, String> {
    Ok(None)
}

#[tauri::command]
async fn cmd_pick_file(
    title: Option<String>,
    filter: Option<String>,
) -> Result<Option<String>, String> {
    let t = title.unwrap_or_else(|| "Select File".to_string());
    let f =
        filter.unwrap_or_else(|| "QCOW2 Images (*.qcow2)|*.qcow2|All Files (*.*)|*.*".to_string());
    const SCRIPT: &str = "\
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
        Add-Type -AssemblyName System.Windows.Forms; \
        $d = New-Object System.Windows.Forms.OpenFileDialog; \
        $d.Title = $env:NTSCVM_DLG_TITLE; \
        $d.Filter = $env:NTSCVM_DLG_FILTER; \
        if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }";
    tokio::task::spawn_blocking(move || {
        run_powershell_dialog(
            SCRIPT,
            &[("NTSCVM_DLG_TITLE", &t), ("NTSCVM_DLG_FILTER", &f)],
        )
    })
    .await
    .map_err(err_str)?
}

#[tauri::command]
async fn cmd_pick_folder(title: Option<String>) -> Result<Option<String>, String> {
    let t = title.unwrap_or_else(|| "Select Folder".to_string());
    const SCRIPT: &str = "\
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
        Add-Type -AssemblyName System.Windows.Forms; \
        $d = New-Object System.Windows.Forms.FolderBrowserDialog; \
        $d.Description = $env:NTSCVM_DLG_TITLE; \
        if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }";
    tokio::task::spawn_blocking(move || run_powershell_dialog(SCRIPT, &[("NTSCVM_DLG_TITLE", &t)]))
        .await
        .map_err(err_str)?
}

#[tauri::command]
async fn cmd_save_file(default_name: String) -> Result<Option<String>, String> {
    const SCRIPT: &str = "\
        [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
        Add-Type -AssemblyName System.Windows.Forms; \
        $d = New-Object System.Windows.Forms.SaveFileDialog; \
        $d.FileName = $env:NTSCVM_DLG_FILENAME; \
        $d.Filter = 'All Files (*.*)|*.*'; \
        if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.FileName }";
    tokio::task::spawn_blocking(move || {
        run_powershell_dialog(SCRIPT, &[("NTSCVM_DLG_FILENAME", &default_name)])
    })
    .await
    .map_err(err_str)?
}

#[tauri::command]
async fn cmd_open_url(url: String) -> Result<(), String> {
    let validated = validate_localhost_url(&url)?;
    shell_open_url(&validated).map_err(err_str)
}

#[tauri::command]
async fn cmd_open_folder(path: String) -> Result<(), String> {
    shell_open_folder(&path).map_err(err_str)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let manager =
        Arc::new(VmManager::discover().expect("failed to initialize NtscVM-Cage VmManager"));
    manager
        .acquire_instance_lock()
        .expect("another NtscVM-Cage instance is already running for this data directory");

    let app = tauri::Builder::default()
        .manage(AppState {
            manager,
            host_sampler: Arc::new(Mutex::new(HostMetricsSampler::new())),
            install_drive_cache: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            cmd_doctor,
            cmd_get_snapshot,
            cmd_probe_mirrors,
            cmd_download_image,
            cmd_import_image,
            cmd_vm_start,
            cmd_vm_stop,
            cmd_vm_restart,
            cmd_vm_reset_system,
            cmd_vm_factory_reset,
            cmd_upgrade_to_desktop,
            cmd_port_add,
            cmd_port_remove,
            cmd_port_toggle,
            cmd_open_external_ssh,
            cmd_desktop_start,
            cmd_desktop_stop,
            cmd_open_rdp,
            cmd_get_desktop_credentials,
            cmd_guest_exec,
            cmd_capture_start,
            cmd_capture_stop,
            cmd_files_list,
            cmd_files_upload,
            cmd_files_download,
            cmd_update_resources,
            cmd_migrate_storage,
            cmd_apt_mirror,
            cmd_network_proxy,
            cmd_export_diagnostics,
            cmd_list_instances,
            cmd_create_instance,
            cmd_switch_instance,
            cmd_delete_instance,
            cmd_list_host_ssh_keys,
            cmd_update_ssh_settings,
            cmd_packages_catalog,
            cmd_packages_install,
            cmd_pick_file,
            cmd_pick_folder,
            cmd_save_file,
            cmd_open_url,
            cmd_open_folder,
        ])
        .build(tauri::generate_context!())
        .expect("error while building NtscVM-Cage Tauri application");

    let shutdown_started = Arc::new(AtomicBool::new(false));
    let shutdown_complete = Arc::new(AtomicBool::new(false));
    app.run(move |app_handle, event| {
        if let RunEvent::ExitRequested { api, .. } = event {
            if shutdown_complete.load(Ordering::SeqCst) {
                return;
            }
            api.prevent_exit();
            if !shutdown_started.swap(true, Ordering::SeqCst) {
                let state = app_handle.state::<AppState>();
                let mgr = Arc::clone(&state.manager);
                let handle = app_handle.clone();
                let done_flag = Arc::clone(&shutdown_complete);
                tauri::async_runtime::spawn(async move {
                    if let Ok(rt) = mgr.status().await
                        && rt.state.is_active()
                    {
                        let _ = mgr.stop().await;
                    }
                    done_flag.store(true, Ordering::SeqCst);
                    handle.exit(0);
                });
            }
        }
    });
}
