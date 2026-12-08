use std::fs;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex as StdMutex;
use std::time::{Duration, Instant};

use chrono::Utc;
use tokio::process::{Child, Command as TokioCommand};
use tokio::sync::Mutex;
use tokio::time::sleep;

use crate::agent_client::AgentClient;
use crate::arch::{
    AgentTransport, CoreError, CoreResult, FwCfgPayload, GUEST_NOVNC_WS_PORT, GUEST_SSH_PORT,
    GUEST_XRDP_PORT, HealthSnapshot, ImageTier, PortForwardRule, Protocol, ResetMode,
    RuntimeState, VmConfig, VmLifecycle, VmState, async_trait,
};
use crate::config::{
    atomic_write_json, load_config, remove_port_forward as remove_config_pf,
    resolve_paths_with_config, save_config, upsert_port_forward, validate_bind_addr,
    validate_config,
};
use crate::doctor::run_doctor;
use crate::downloader::{
    ImageManifest, ImageStatusSnapshot, download_image, find_images_manifest_for_paths,
    find_local_tier_image, get_image_status, import_local_image, is_real_sha256,
};
use crate::events::{append_event, export_diagnostic_bundle};
use crate::job_object::{JobObject, guard_tokio_child};
use crate::lock::InstanceLock;
use crate::paths::AppPaths;
use crate::qemu::{
    QemuLaunchSpec, build_qemu_args, check_disk_image, create_home_disk, create_system_overlay,
    rebase_system_overlay_relative, reset_disks, write_fw_cfg,
};
use crate::qmp::{
    DEFAULT_QMP_COMMAND_TIMEOUT, QmpClient, QmpSessionState, allocate_ephemeral_port,
    check_host_port_available,
};
use crate::secrets::{ensure_ssh_keypair, generate_agent_token, write_ssh_config};

const GRACEFUL_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(25);
const AGENT_BOOT_READY_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Default)]
struct LiveSession {
    child: Option<Child>,
    job: Option<JobObject>,
    qmp: Option<QmpClient>,
    last_net_sample: Option<(Instant, u64, u64)>,
}

/// High-level VM lifecycle and port-forwarding orchestrator shared by `ntscvm-cli` and Tauri v2.
pub struct VmManager {
    base_paths: AppPaths,
    lifecycle_lock: Mutex<()>,
    held_instance_lock: StdMutex<Option<InstanceLock>>,
    session: Mutex<LiveSession>,
}

impl VmManager {
    pub fn discover() -> CoreResult<Self> {
        let base_paths = AppPaths::discover(None)?;
        Ok(Self::new(base_paths))
    }

    pub fn new(base_paths: AppPaths) -> Self {
        Self {
            base_paths,
            lifecycle_lock: Mutex::new(()),
            held_instance_lock: StdMutex::new(None),
            session: Mutex::new(LiveSession::default()),
        }
    }

    /// Acquire and retain the per-`data_dir` `InstanceLock` for the lifetime of this `VmManager`
    /// (intended for long-lived hosts such as Tauri GUI startup).
    pub fn acquire_instance_lock(&self) -> CoreResult<()> {
        let mut guard = self
            .held_instance_lock
            .lock()
            .map_err(|_| CoreError::Other("instance lock mutex poisoned".into()))?;
        if guard.is_some() {
            return Ok(());
        }
        let lock = InstanceLock::acquire(&self.base_paths)?;
        *guard = Some(lock);
        Ok(())
    }

    /// Acquire a transient `InstanceLock` for one-shot mutating CLI operations unless this
    /// `VmManager` already owns the process-wide `InstanceLock`.
    fn acquire_transient_lock(&self) -> CoreResult<Option<InstanceLock>> {
        let guard = self
            .held_instance_lock
            .lock()
            .map_err(|_| CoreError::Other("instance lock mutex poisoned".into()))?;
        if guard.is_some() {
            return Ok(None);
        }
        drop(guard);
        let lock = InstanceLock::acquire(&self.base_paths)?;
        Ok(Some(lock))
    }

    pub fn load_config(&self) -> CoreResult<VmConfig> {
        load_config(&self.base_paths)
    }

    pub fn save_config(&self, config: &VmConfig) -> CoreResult<VmConfig> {
        validate_config(config)?;
        save_config(&self.base_paths, config)?;
        Ok(config.clone())
    }

    /// Resolve effective `AppPaths` taking `config.storage_dir` into account.
    pub fn effective_paths(&self) -> CoreResult<AppPaths> {
        let cfg = self.load_config()?;
        Ok(resolve_paths_with_config(&self.base_paths, &cfg))
    }

    pub fn doctor(&self) -> CoreResult<crate::arch::DoctorReport> {
        let paths = self.effective_paths()?;
        Ok(run_doctor(&paths))
    }

    pub fn image_status(&self) -> CoreResult<ImageStatusSnapshot> {
        let cfg = self.load_config()?;
        let paths = resolve_paths_with_config(&self.base_paths, &cfg);
        Ok(get_image_status(&paths, cfg.tier))
    }

    pub fn read_runtime_state(&self) -> CoreResult<RuntimeState> {
        let paths = self.effective_paths()?;
        let file = paths.runtime_state_file();
        if !file.is_file() {
            let cfg = self.load_config()?;
            let status = get_image_status(&paths, cfg.tier);
            let initial_state = if status.base_ready {
                VmState::Stopped
            } else {
                VmState::Uninitialized
            };
            return Ok(RuntimeState {
                state: initial_state,
                tier: cfg.tier,
                accel: cfg.accel,
                ..Default::default()
            });
        }
        let raw = fs::read_to_string(&file)?;
        let rt: RuntimeState = serde_json::from_str(&raw)?;
        Ok(rt)
    }

    fn persist_runtime_state(&self, paths: &AppPaths, state: &RuntimeState) -> CoreResult<()> {
        atomic_write_json(&paths.runtime_state_file(), state)
    }

    /// Create an authenticated `AgentClient` for the currently active VM.
    pub fn agent_client(&self) -> CoreResult<AgentClient> {
        let rt = self.read_runtime_state()?;
        if !matches!(rt.state, VmState::Running | VmState::Starting) {
            return Err(CoreError::AgentError {
                status: None,
                message: format!("VM is not running (state: {})", rt.state),
            });
        }
        let port = rt.agent_port.ok_or_else(|| CoreError::AgentError {
            status: None,
            message: "VM is not running (no agent_port in runtime.json)".into(),
        })?;
        let token = rt.agent_token.ok_or_else(|| CoreError::AgentError {
            status: None,
            message: "VM is not running (no agent_token in runtime.json)".into(),
        })?;
        AgentClient::new(port, token)
    }

    /// Fetch live `HealthSnapshot` from Guest Agent, computing RX/TX bytes-per-second deltas.
    pub async fn guest_health(&self) -> CoreResult<HealthSnapshot> {
        let client = self.agent_client()?;
        let wire = client.healthz().await?;
        let now = Instant::now();

        let mut session = self.session.lock().await;
        let (rx_bps, tx_bps) = match session.last_net_sample {
            Some((prev_time, prev_rx, prev_tx)) => {
                let dt = now.duration_since(prev_time).as_secs_f64().max(0.1);
                let drx = wire.network.rx_bytes.saturating_sub(prev_rx);
                let dtx = wire.network.tx_bytes.saturating_sub(prev_tx);
                ((drx as f64 / dt) as u64, (dtx as f64 / dt) as u64)
            }
            None => (0, 0),
        };
        session.last_net_sample = Some((now, wire.network.rx_bytes, wire.network.tx_bytes));

        Ok(HealthSnapshot::from_agent_wire(&wire, rx_bps, tx_bps))
    }

    /// Migrate heavy storage (`images/`, `vm/`, `downloads/`) to a new directory while VM is stopped,
    /// and rebase `system.qcow2` to a relative `../images/<backing_filename>` reference.
    pub async fn migrate_storage_dir(&self, new_dir: &Path) -> CoreResult<VmConfig> {
        let _life_guard = self.lifecycle_lock.lock().await;
        let _inst_guard = self.acquire_transient_lock()?;

        let rt = self.status().await?;
        if rt.state.is_active() {
            return Err(CoreError::InvalidStateTransition {
                from: rt.state,
                to: VmState::Resetting,
                action: "migrate_storage_dir requires VM to be stopped".into(),
            });
        }

        let mut cfg = self.load_config()?;
        let old_paths = resolve_paths_with_config(&self.base_paths, &cfg);
        let new_dir_owned = new_dir.to_path_buf();
        let migrated = tokio::task::spawn_blocking(move || old_paths.migrate_storage_dir(&new_dir_owned))
            .await
            .map_err(|e| CoreError::Other(format!("migration task failed: {e}")))??;

        // Rebase any pre-existing system.qcow2 onto relative ../images/<backing> so absolute paths never break.
        if migrated.system_disk().is_file() {
            if let (Some(qemu_img), Some(backing)) = (
                migrated.qemu_img_binary(),
                find_local_tier_image(&migrated, cfg.tier),
            ) {
                if let Some(fname) = backing.file_name().and_then(|n| n.to_str()) {
                    let sys_disk = migrated.system_disk();
                    let fname_owned = fname.to_string();
                    tokio::task::spawn_blocking(move || {
                        rebase_system_overlay_relative(&qemu_img, &sys_disk, &fname_owned)
                    })
                    .await
                    .map_err(|e| CoreError::DiskImageError(format!("rebase task failed: {e}")))??;
                }
            }
        }

        cfg.storage_dir = migrated
            .custom_storage_dir()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();
        self.save_config(&cfg)?;
        let _ = append_event(
            &self.base_paths,
            "info",
            "storage",
            "migrated storage directory",
            serde_json::json!({ "new_dir": new_dir.display().to_string() }),
        );
        Ok(cfg)
    }

    /// Download an image tier from `images-manifest.json` with progress callback.
    ///
    /// Automatically downloads and SHA-256-verifies any required backing layer (`debian13-base`)
    /// first before downloading an incremental `desktop` layer.
    pub async fn fetch_image<F>(
        &self,
        tier: ImageTier,
        manifest_path: Option<&Path>,
        mut on_progress: F,
    ) -> CoreResult<ImageStatusSnapshot>
    where
        F: FnMut(crate::arch::DownloadProgress) + Send,
    {
        let cfg = self.load_config()?;
        let paths = resolve_paths_with_config(&self.base_paths, &cfg);
        let manifest_file = manifest_path
            .map(PathBuf::from)
            .or_else(|| find_images_manifest_for_paths(&paths))
            .ok_or_else(|| {
                CoreError::DownloadError("images-manifest.json not found".to_string())
            })?;
        let manifest = ImageManifest::load_from_file(&manifest_file)?;
        let entry = manifest.find_tier(tier).ok_or_else(|| {
            CoreError::DownloadError(format!("tier `{tier}` not found in manifest"))
        })?;

        // Ensure required backing image (e.g. debian13-base for desktop tier) is fetched & verified first.
        if let Some(ref backing_filename) = entry.backing_file {
            let backing_entry = manifest
                .images
                .iter()
                .find(|img| &img.filename == backing_filename)
                .or_else(|| manifest.find_tier(ImageTier::Base))
                .ok_or_else(|| {
                    CoreError::DownloadError(format!(
                        "backing image `{backing_filename}` not found in manifest"
                    ))
                })?;
            download_image(&paths, backing_entry, &mut on_progress).await?;
        } else if tier == ImageTier::Desktop {
            if let Some(base_entry) = manifest.find_tier(ImageTier::Base) {
                download_image(&paths, base_entry, &mut on_progress).await?;
            }
        }

        download_image(&paths, entry, &mut on_progress).await?;
        Ok(get_image_status(&paths, cfg.tier))
    }

    /// Import a local `.qcow2` file offline with mandatory SHA-256 verification against either
    /// `expected_sha256` or `images-manifest.json`, returning `(ImageStatusSnapshot, sha256_hex)`.
    pub fn import_image_verified(
        &self,
        tier: ImageTier,
        source_file: &Path,
        expected_sha256: Option<&str>,
    ) -> CoreResult<(ImageStatusSnapshot, String)> {
        let cfg = self.load_config()?;
        let paths = resolve_paths_with_config(&self.base_paths, &cfg);

        let manifest_entry = find_images_manifest_for_paths(&paths)
            .and_then(|p| ImageManifest::load_from_file(&p).ok())
            .and_then(|m| m.find_tier(tier).cloned());

        let target_name = manifest_entry
            .as_ref()
            .map(|e| e.filename.clone())
            .unwrap_or_else(|| format!("{}-0.1.0.qcow2", tier.artifact_id()));

        let resolved_sha = expected_sha256
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .or_else(|| manifest_entry.as_ref().map(|e| e.sha256.clone()));

        let expected = match resolved_sha {
            Some(ref sha) if is_real_sha256(sha) => sha.as_str(),
            Some(other) => {
                return Err(CoreError::DownloadError(format!(
                    "cannot verify offline import for `{tier}`: invalid SHA-256 digest `{other}`"
                )));
            }
            None => {
                return Err(CoreError::DownloadError(format!(
                    "cannot verify offline import for `{tier}`: no SHA-256 provided and images-manifest.json not found"
                )));
            }
        };

        let (_dst, actual_sha) =
            import_local_image(&paths, source_file, &target_name, Some(expected))?;
        Ok((get_image_status(&paths, cfg.tier), actual_sha))
    }

    /// Backwards-compatible offline image import returning `ImageStatusSnapshot`.
    pub fn import_image(
        &self,
        tier: ImageTier,
        source_file: &Path,
        expected_sha256: Option<&str>,
    ) -> CoreResult<ImageStatusSnapshot> {
        let (snap, _) = self.import_image_verified(tier, source_file, expected_sha256)?;
        Ok(snap)
    }

    /// List configured port forwarding rules.
    pub fn list_port_forwards(&self) -> CoreResult<Vec<PortForwardRule>> {
        Ok(self.load_config()?.port_forwards)
    }

    /// Add or replace a dynamic port forwarding rule: validates IP & LAN safety, applies live via QMP
    /// if running, and persists to `config.json` and `runtime.json`.
    pub async fn add_port_forward(
        &self,
        mut rule: PortForwardRule,
        confirm_lan_exposure: bool,
    ) -> CoreResult<Vec<PortForwardRule>> {
        let ip = validate_bind_addr(&rule.bind_addr)?;
        rule.bind_addr = ip.to_string();

        if (!ip.is_loopback() || rule.is_lan_exposed()) && !confirm_lan_exposure {
            return Err(CoreError::LanExposureUnconfirmed {
                port: rule.host_port,
            });
        }

        let mut cfg = self.load_config()?;
        let rt = self.read_runtime_state()?;

        // If replacing an existing active rule on the same ID/host_port while running, remove old QMP rule first.
        let existing_match = cfg.port_forwards.iter().find(|r| {
            r.id == rule.id
                || (r.protocol == rule.protocol
                    && r.bind_addr == rule.bind_addr
                    && r.host_port == rule.host_port)
        }).cloned();

        if rt.state == VmState::Running {
            if let Some(ref prev) = existing_match {
                if prev.enabled {
                    let _ = self.apply_qmp_hostfwd_remove(&rt, prev).await;
                }
            }
            if rule.enabled {
                check_host_port_available(rule.protocol, &rule.bind_addr, rule.host_port)?;
                self.apply_qmp_hostfwd_add(&rt, &rule).await?;
            }
        } else if rule.enabled {
            check_host_port_available(rule.protocol, &rule.bind_addr, rule.host_port)?;
        }

        upsert_port_forward(&mut cfg, rule, confirm_lan_exposure)?;
        self.save_config(&cfg)?;

        if rt.state == VmState::Running {
            let paths = resolve_paths_with_config(&self.base_paths, &cfg);
            let mut updated_rt = rt;
            updated_rt.active_forwards = cfg
                .port_forwards
                .iter()
                .filter(|r| r.enabled)
                .cloned()
                .collect();
            let _ = self.persist_runtime_state(&paths, &updated_rt);
        }

        Ok(cfg.port_forwards)
    }

    /// Remove a port forwarding rule by ID: removes live via QMP if running, and updates `config.json`.
    pub async fn remove_port_forward(&self, id: &str) -> CoreResult<Vec<PortForwardRule>> {
        let mut cfg = self.load_config()?;
        let Some(rule) = cfg.port_forwards.iter().find(|r| r.id == id).cloned() else {
            return Ok(cfg.port_forwards);
        };

        let rt = self.read_runtime_state()?;
        if rt.state == VmState::Running && rule.enabled {
            self.apply_qmp_hostfwd_remove(&rt, &rule).await?;
        }

        remove_config_pf(&mut cfg, id);
        self.save_config(&cfg)?;

        if rt.state == VmState::Running {
            let paths = resolve_paths_with_config(&self.base_paths, &cfg);
            let mut updated_rt = rt;
            updated_rt.active_forwards = cfg
                .port_forwards
                .iter()
                .filter(|r| r.enabled)
                .cloned()
                .collect();
            let _ = self.persist_runtime_state(&paths, &updated_rt);
        }

        Ok(cfg.port_forwards)
    }

    /// Toggle a port forwarding rule's enabled flag live via QMP when running.
    pub async fn toggle_port_forward(
        &self,
        id: &str,
        enabled: bool,
    ) -> CoreResult<Vec<PortForwardRule>> {
        let mut cfg = self.load_config()?;
        let idx = cfg
            .port_forwards
            .iter()
            .position(|r| r.id == id)
            .ok_or_else(|| CoreError::ConfigError(format!("port forward `{id}` not found")))?;

        if cfg.port_forwards[idx].enabled == enabled {
            return Ok(cfg.port_forwards);
        }

        let rule_clone = cfg.port_forwards[idx].clone();
        let rt = self.read_runtime_state()?;
        if rt.state == VmState::Running {
            if enabled {
                self.apply_qmp_hostfwd_add(&rt, &rule_clone).await?;
            } else {
                self.apply_qmp_hostfwd_remove(&rt, &rule_clone).await?;
            }
        }
        cfg.port_forwards[idx].enabled = enabled;
        self.save_config(&cfg)?;

        if rt.state == VmState::Running {
            let paths = resolve_paths_with_config(&self.base_paths, &cfg);
            let mut updated_rt = rt;
            updated_rt.active_forwards = cfg
                .port_forwards
                .iter()
                .filter(|r| r.enabled)
                .cloned()
                .collect();
            let _ = self.persist_runtime_state(&paths, &updated_rt);
        }

        Ok(cfg.port_forwards)
    }

    /// Export a sanitized diagnostic zip archive.
    pub fn export_diagnostics(&self, dest_zip: &Path) -> CoreResult<String> {
        let paths = self.effective_paths()?;
        let doctor = run_doctor(&paths);
        export_diagnostic_bundle(&paths, dest_zip, Some(&doctor))
    }

    /// Start the VM detached without binding to a process-scoped JobObject.
    ///
    /// Used by one-shot CLI `ntscvm vm start` so QEMU remains running after the CLI exits
    /// and can later be controlled by `ntscvm exec`, `ntscvm port add`, and `ntscvm vm stop`.
    /// Long-lived hosts (Tauri GUI, `ntscvm vm start --foreground`) use `VmLifecycle::start()`
    /// which binds QEMU to a Windows `JobObject` (`JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`).
    pub async fn start_detached(&self) -> CoreResult<RuntimeState> {
        self.start_internal(false).await
    }

    async fn start_internal(&self, bind_job_object: bool) -> CoreResult<RuntimeState> {
        let _life_guard = self.lifecycle_lock.lock().await;
        let _inst_guard = self.acquire_transient_lock()?;

        let cfg = self.load_config()?;
        validate_config(&cfg)?;
        let paths = resolve_paths_with_config(&self.base_paths, &cfg);
        paths.ensure_dirs()?;

        let current = self.status().await?;
        if current.state == VmState::Running {
            return Ok(current);
        }

        let doctor = run_doctor(&paths);
        if !doctor.passed {
            let blockers: Vec<String> = doctor
                .checks
                .iter()
                .filter(|c| c.blocking && c.status == crate::arch::CheckStatus::Fail)
                .map(|c| format!("{}: {}", c.id, c.message))
                .collect();
            return Err(CoreError::DoctorBlocked(blockers.join("; ")));
        }

        let qemu_bin = paths.qemu_system_binary().ok_or_else(|| {
            CoreError::QemuProcessError("qemu-system-x86_64 binary not found".into())
        })?;
        let qemu_img = paths
            .qemu_img_binary()
            .ok_or_else(|| CoreError::DiskImageError("qemu-img binary not found".into()))?;

        let backing_image = find_local_tier_image(&paths, cfg.tier).ok_or_else(|| {
            CoreError::DiskImageError(format!(
                "no local `{}` qcow2 image found in {}; run `ntscvm image fetch` or `import` first",
                cfg.tier,
                paths.images_dir().display()
            ))
        })?;

        if !paths.system_disk().is_file() {
            create_system_overlay(&qemu_img, &backing_image, &paths.system_disk(), cfg.system_disk_gb)?;
        }
        if !paths.home_disk().is_file() {
            create_home_disk(&qemu_img, &paths.home_disk(), cfg.home_disk_gb, false)?;
        }
        if paths.qemu_pid_file().is_file() {
            let _ = check_disk_image(&qemu_img, &paths.system_disk());
            let _ = check_disk_image(&qemu_img, &paths.home_disk());
            let _ = fs::remove_file(paths.qemu_pid_file());
        }

        let qmp_port = allocate_ephemeral_port(Protocol::Tcp, "127.0.0.1")?;
        let agent_port = allocate_ephemeral_port(Protocol::Tcp, "127.0.0.1")?;
        let ssh_port = allocate_ephemeral_port(Protocol::Tcp, "127.0.0.1")?;
        let novnc_port = if cfg.tier == ImageTier::Desktop {
            Some(allocate_ephemeral_port(Protocol::Tcp, "127.0.0.1")?)
        } else {
            None
        };
        let rdp_port = if cfg.tier == ImageTier::Desktop {
            Some(allocate_ephemeral_port(Protocol::Tcp, "127.0.0.1")?)
        } else {
            None
        };

        let agent_token = generate_agent_token();
        let ssh_pub = ensure_ssh_keypair(&paths)?;
        write_ssh_config(&paths, ssh_port)?;

        let fw_cfg = FwCfgPayload {
            schema_version: 1,
            agent_token: agent_token.clone(),
            ssh_public_keys: vec![ssh_pub],
            hostname: "ntscvm".into(),
            desktop_mode: cfg.default_desktop_mode,
            host_proxy_port: cfg.host_proxy_port,
            auto_apt_mirror: cfg.apt_mirror == "auto",
        };
        let fw_cfg_path = write_fw_cfg(&paths, &fw_cfg)?;

        let mut initial_forwards = vec![PortForwardRule {
            id: "sys-ssh".into(),
            name: "SSH".into(),
            protocol: Protocol::Tcp,
            bind_addr: "127.0.0.1".into(),
            host_port: ssh_port,
            guest_port: GUEST_SSH_PORT,
            auto_detected: false,
            enabled: true,
        }];
        if let Some(p) = novnc_port {
            initial_forwards.push(PortForwardRule {
                id: "sys-novnc".into(),
                name: "noVNC".into(),
                protocol: Protocol::Tcp,
                bind_addr: "127.0.0.1".into(),
                host_port: p,
                guest_port: GUEST_NOVNC_WS_PORT,
                auto_detected: false,
                enabled: true,
            });
        }
        if let Some(p) = rdp_port {
            initial_forwards.push(PortForwardRule {
                id: "sys-rdp".into(),
                name: "xrdp".into(),
                protocol: Protocol::Tcp,
                bind_addr: "127.0.0.1".into(),
                host_port: p,
                guest_port: GUEST_XRDP_PORT,
                auto_detected: false,
                enabled: true,
            });
        }

        let mut applied_user_forwards = Vec::new();
        for rule in &cfg.port_forwards {
            if rule.enabled
                && validate_bind_addr(&rule.bind_addr).is_ok()
                && check_host_port_available(rule.protocol, &rule.bind_addr, rule.host_port).is_ok()
            {
                initial_forwards.push(rule.clone());
                applied_user_forwards.push(rule.clone());
            }
        }

        let active_accel = cfg.accel.resolve(doctor.whpx_available);
        let spec = QemuLaunchSpec {
            accel: active_accel,
            vcpus: cfg.vcpus,
            memory_mb: cfg.memory_mb,
            system_disk: paths.system_disk(),
            home_disk: paths.home_disk(),
            fw_cfg_path,
            serial_log: paths.serial_log_file(),
            pid_file: paths.qemu_pid_file(),
            qmp_port,
            agent_port,
            initial_forwards,
            mac_address: QemuLaunchSpec::DEFAULT_MAC.to_string(),
        };
        let args = build_qemu_args(&spec);

        let mut starting_state = RuntimeState {
            state: VmState::Starting,
            tier: cfg.tier,
            accel: active_accel,
            qemu_pid: None,
            agent_port: Some(agent_port),
            agent_token: Some(agent_token.clone()),
            novnc_port,
            rdp_port,
            ssh_port: Some(ssh_port),
            qmp_port: Some(qmp_port),
            started_at: Some(Utc::now().to_rfc3339()),
            error_message: None,
            active_forwards: applied_user_forwards,
        };
        self.persist_runtime_state(&paths, &starting_state)?;

        let mut cmd = TokioCommand::new(&qemu_bin);
        cmd.args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| CoreError::QemuProcessError(format!("failed to spawn QEMU: {e}")))?;

        let job = if bind_job_object {
            match guard_tokio_child(&child) {
                Ok(j) => Some(j),
                Err(err) => {
                    let _ = child.kill().await;
                    self.record_boot_failure(&paths, &mut starting_state, err.to_string());
                    return Err(err);
                }
            }
        } else {
            None
        };

        let pid = child.id();
        starting_state.qemu_pid = pid;
        self.persist_runtime_state(&paths, &starting_state)?;

        let _ = append_event(
            &self.base_paths,
            "info",
            "vm",
            if bind_job_object {
                "QEMU process spawned and bound to JobObject"
            } else {
                "QEMU process spawned (detached CLI mode)"
            },
            serde_json::json!({ "pid": pid, "qmp_port": qmp_port, "agent_port": agent_port, "accel": active_accel }),
        );

        let qmp_addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), qmp_port);
        let qmp = match QmpClient::connect_with_retry(
            qmp_addr,
            Duration::from_secs(10),
            DEFAULT_QMP_COMMAND_TIMEOUT,
        )
        .await
        {
            Ok(client) => client,
            Err(err) => {
                if let Some(ref j) = job {
                    let _ = j.terminate(1);
                }
                let _ = child.kill().await;
                self.record_boot_failure(&paths, &mut starting_state, err.to_string());
                return Err(err);
            }
        };

        // Poll guest Agent /v1/healthz until ready, failing fast if QEMU exits prematurely.
        let agent = AgentClient::new(agent_port, &agent_token)?;
        let deadline = Instant::now() + AGENT_BOOT_READY_TIMEOUT;
        while Instant::now() < deadline {
            if let Ok(Some(exit_status)) = child.try_wait() {
                let msg = format!("QEMU exited prematurely during boot with status {exit_status}");
                self.record_boot_failure(&paths, &mut starting_state, msg.clone());
                return Err(CoreError::QemuProcessError(msg));
            }
            if let Ok(hz) = agent.healthz().await {
                if hz.ready {
                    {
                        let mut session = self.session.lock().await;
                        session.child = Some(child);
                        session.job = job;
                        session.qmp = Some(qmp);
                    }
                    starting_state.state = VmState::Running;
                    self.persist_runtime_state(&paths, &starting_state)?;
                    let _ = append_event(
                        &self.base_paths,
                        "info",
                        "vm",
                        "Guest ntscvm-agent ready",
                        serde_json::json!({ "uptime_sec": hz.uptime_sec }),
                    );
                    return Ok(starting_state);
                }
            }
            sleep(Duration::from_millis(500)).await;
        }

        // Timed out waiting for guest agent: terminate QEMU cleanly so no zombie holds disk locks!
        let _ = qmp.quit().await;
        if let Some(ref j) = job {
            let _ = j.terminate(1);
        }
        let _ = child.kill().await;
        let _ = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;

        let msg = "VM booted but ntscvm-agent did not become ready within 60s".to_string();
        self.record_boot_failure(&paths, &mut starting_state, msg.clone());
        Err(CoreError::QemuProcessError(msg))
    }

    fn record_boot_failure(&self, paths: &AppPaths, rt: &mut RuntimeState, msg: String) {
        let _ = fs::remove_file(paths.fw_cfg_file());
        let _ = fs::remove_file(paths.qemu_pid_file());
        rt.state = VmState::Error;
        rt.qemu_pid = None;
        rt.agent_token = None;
        rt.qmp_port = None;
        rt.agent_port = None;
        rt.ssh_port = None;
        rt.novnc_port = None;
        rt.rdp_port = None;
        rt.error_message = Some(msg);
        let _ = self.persist_runtime_state(paths, rt);
    }

    async fn get_ready_qmp(&self, rt: &RuntimeState) -> CoreResult<()> {
        let mut session = self.session.lock().await;
        if let Some(ref qmp) = session.qmp {
            if qmp.state().await == QmpSessionState::Ready {
                return Ok(());
            }
            session.qmp = None;
        }
        let qmp_port = rt.qmp_port.ok_or_else(|| {
            CoreError::QmpError("no active QMP port found for running VM".into())
        })?;
        let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), qmp_port);
        let qmp = QmpClient::connect(addr, DEFAULT_QMP_COMMAND_TIMEOUT).await?;
        session.qmp = Some(qmp);
        Ok(())
    }

    async fn apply_qmp_hostfwd_add(
        &self,
        rt: &RuntimeState,
        rule: &PortForwardRule,
    ) -> CoreResult<()> {
        self.get_ready_qmp(rt).await?;
        let session = self.session.lock().await;
        let qmp = session
            .qmp
            .as_ref()
            .ok_or_else(|| CoreError::QmpError("QMP client unavailable".into()))?;
        qmp.hostfwd_add(rule).await
    }

    async fn apply_qmp_hostfwd_remove(
        &self,
        rt: &RuntimeState,
        rule: &PortForwardRule,
    ) -> CoreResult<()> {
        self.get_ready_qmp(rt).await?;
        let session = self.session.lock().await;
        let qmp = session
            .qmp
            .as_ref()
            .ok_or_else(|| CoreError::QmpError("QMP client unavailable".into()))?;
        qmp.hostfwd_remove(rule).await
    }
}

#[async_trait]
impl VmLifecycle for VmManager {
    async fn status(&self) -> CoreResult<RuntimeState> {
        let mut rt = self.read_runtime_state()?;
        let mut session = self.session.lock().await;

        let mut died = false;
        if let Some(ref mut child) = session.child {
            if let Ok(Some(_exit_status)) = child.try_wait() {
                session.child = None;
                session.job = None;
                session.qmp = None;
                died = true;
            }
        } else if rt.state.is_active() {
            // Detached CLI VM or post-crash stale state: verify PID liveness via OS API.
            match rt.qemu_pid {
                Some(pid) if is_pid_alive(pid) => {}
                _ => {
                    died = true;
                }
            }
        }

        if died {
            rt.state = VmState::Stopped;
            rt.qemu_pid = None;
            rt.agent_token = None;
            rt.qmp_port = None;
            rt.agent_port = None;
            rt.ssh_port = None;
            rt.novnc_port = None;
            rt.rdp_port = None;
            if let Ok(paths) = self.effective_paths() {
                let _ = fs::remove_file(paths.fw_cfg_file());
                let _ = fs::remove_file(paths.qemu_pid_file());
                let _ = self.persist_runtime_state(&paths, &rt);
            }
        }

        Ok(rt)
    }

    async fn start(&self) -> CoreResult<RuntimeState> {
        self.start_internal(true).await
    }

    async fn stop(&self) -> CoreResult<RuntimeState> {
        let _life_guard = self.lifecycle_lock.lock().await;
        let _inst_guard = self.acquire_transient_lock()?;

        let paths = self.effective_paths()?;
        let mut rt = self.read_runtime_state()?;

        if rt.state == VmState::Stopped || rt.state == VmState::Uninitialized {
            return Ok(rt);
        }

        let detached_pid = rt.qemu_pid;
        rt.state = VmState::Stopping;
        self.persist_runtime_state(&paths, &rt)?;

        // 1. Send QMP system_powerdown for graceful Linux ACPI shutdown
        let mut session = self.session.lock().await;
        if let Some(ref qmp) = session.qmp {
            if qmp.state().await != QmpSessionState::Ready {
                session.qmp = None;
            }
        }
        if session.qmp.is_none() {
            if let Some(qmp_port) = rt.qmp_port {
                let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), qmp_port);
                if let Ok(client) = QmpClient::connect(addr, DEFAULT_QMP_COMMAND_TIMEOUT).await {
                    session.qmp = Some(client);
                }
            }
        }

        if let Some(ref qmp) = session.qmp {
            let _ = qmp.system_powerdown().await;
        }

        // 2. Wait up to 25 seconds for QEMU process exit
        if let Some(mut child) = session.child.take() {
            let exited = tokio::time::timeout(GRACEFUL_SHUTDOWN_TIMEOUT, child.wait()).await;
            if exited.is_err() {
                // 3. Fallback to QMP quit + JobObject terminate
                if let Some(ref qmp) = session.qmp {
                    let _ = qmp.quit().await;
                }
                let _ = tokio::time::timeout(Duration::from_secs(3), child.wait()).await;
                if let Some(ref job) = session.job {
                    let _ = job.terminate(1);
                }
                let _ = child.kill().await;
            }
        } else {
            // Detached CLI stop: poll real PID liveness up to 25s, then QMP quit, then OS terminate.
            let deadline = Instant::now() + GRACEFUL_SHUTDOWN_TIMEOUT;
            let mut exited = detached_pid.is_none_or(|pid| !is_pid_alive(pid));
            while !exited && Instant::now() < deadline {
                sleep(Duration::from_millis(500)).await;
                if let Some(pid) = detached_pid {
                    if !is_pid_alive(pid) {
                        exited = true;
                        break;
                    }
                }
            }
            if !exited {
                if let Some(ref qmp) = session.qmp {
                    let _ = qmp.quit().await;
                }
                let quit_deadline = Instant::now() + Duration::from_secs(3);
                while Instant::now() < quit_deadline {
                    if detached_pid.is_none_or(|pid| !is_pid_alive(pid)) {
                        exited = true;
                        break;
                    }
                    sleep(Duration::from_millis(250)).await;
                }
                if !exited {
                    if let Some(pid) = detached_pid {
                        terminate_pid(pid);
                    }
                }
            }
        }

        session.child = None;
        session.job = None;
        session.qmp = None;
        session.last_net_sample = None;

        // Clean up ephemeral secrets and runtime ports
        let _ = fs::remove_file(paths.fw_cfg_file());
        let _ = fs::remove_file(paths.qemu_pid_file());
        rt.state = VmState::Stopped;
        rt.qemu_pid = None;
        rt.agent_token = None;
        rt.qmp_port = None;
        rt.agent_port = None;
        rt.ssh_port = None;
        rt.novnc_port = None;
        rt.rdp_port = None;
        rt.error_message = None;
        self.persist_runtime_state(&paths, &rt)?;

        let _ = append_event(
            &self.base_paths,
            "info",
            "vm",
            "VM stopped cleanly",
            serde_json::Value::Null,
        );

        Ok(rt)
    }

    async fn restart(&self) -> CoreResult<RuntimeState> {
        self.stop().await?;
        self.start().await
    }

    async fn reset(&self, mode: ResetMode) -> CoreResult<RuntimeState> {
        // Stop running VM before UpgradeDesktop (stop acquires its own lifecycle_lock).
        if mode == ResetMode::UpgradeDesktop {
            let pre_rt = self.status().await?;
            if pre_rt.state.is_active() {
                self.stop().await?;
            }
        }

        let _life_guard = self.lifecycle_lock.lock().await;
        let _inst_guard = self.acquire_transient_lock()?;

        let mut cfg = self.load_config()?;
        let paths = resolve_paths_with_config(&self.base_paths, &cfg);
        let mut rt = self.status().await?;

        if rt.state.is_active() {
            return Err(CoreError::InvalidStateTransition {
                from: rt.state,
                to: VmState::Resetting,
                action: "VM must be stopped before resetting disks".into(),
            });
        }

        let target_tier = match mode {
            ResetMode::UpgradeDesktop => ImageTier::Desktop,
            ResetMode::SystemOnly | ResetMode::Factory => cfg.tier,
        };

        let backing_image = find_local_tier_image(&paths, target_tier).ok_or_else(|| {
            CoreError::DiskImageError(format!(
                "backing image for tier `{target_tier}` not found in {}",
                paths.images_dir().display()
            ))
        })?;
        let qemu_img = paths
            .qemu_img_binary()
            .ok_or_else(|| CoreError::DiskImageError("qemu-img binary not found".into()))?;

        rt.state = VmState::Resetting;
        self.persist_runtime_state(&paths, &rt)?;

        reset_disks(
            &paths,
            &qemu_img,
            &backing_image,
            cfg.system_disk_gb,
            cfg.home_disk_gb,
            mode,
        )?;

        if mode == ResetMode::UpgradeDesktop {
            cfg.tier = ImageTier::Desktop;
            if cfg.vcpus < ImageTier::Desktop.default_vcpus() {
                cfg.vcpus = ImageTier::Desktop.default_vcpus();
            }
            if cfg.memory_mb < ImageTier::Desktop.default_memory_mb() {
                cfg.memory_mb = ImageTier::Desktop.default_memory_mb();
            }
            self.save_config(&cfg)?;
            rt.tier = ImageTier::Desktop;
        }

        rt.state = VmState::Stopped;
        rt.error_message = None;
        self.persist_runtime_state(&paths, &rt)?;

        let _ = append_event(
            &self.base_paths,
            "info",
            "vm",
            "VM disks reset",
            serde_json::json!({ "mode": mode }),
        );

        Ok(rt)
    }
}

// ---------------------------------------------------------------------------
// OS Process Liveness & Termination Helpers (for detached CLI lifecycle)
// ---------------------------------------------------------------------------

#[cfg(windows)]
fn is_pid_alive(pid: u32) -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, STILL_ACTIVE};
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle == 0 {
        return false;
    }
    let mut exit_code: u32 = 0;
    let ok = unsafe { GetExitCodeProcess(handle, &mut exit_code) };
    unsafe {
        CloseHandle(handle);
    }
    ok != 0 && exit_code == STILL_ACTIVE as u32
}

#[cfg(not(windows))]
fn is_pid_alive(_pid: u32) -> bool {
    false
}

#[cfg(windows)]
fn terminate_pid(pid: u32) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_TERMINATE, TerminateProcess};

    let handle = unsafe { OpenProcess(PROCESS_TERMINATE, 0, pid) };
    if handle != 0 {
        unsafe {
            TerminateProcess(handle, 1);
            CloseHandle(handle);
        }
    }
}

#[cfg(not(windows))]
fn terminate_pid(_pid: u32) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn status_reconciles_dead_detached_pid_to_stopped() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::with_data_dir(dir.path(), None);
        paths.ensure_dirs().unwrap();

        let stale_rt = RuntimeState {
            state: VmState::Running,
            qemu_pid: Some(999_999),
            agent_token: Some("stale-secret-token".into()),
            agent_port: Some(54321),
            ..Default::default()
        };
        atomic_write_json(&paths.runtime_state_file(), &stale_rt).unwrap();

        let mgr = VmManager::new(paths.clone());
        let reconciled = mgr.status().await.unwrap();
        assert_eq!(reconciled.state, VmState::Stopped);
        assert_eq!(reconciled.qemu_pid, None);
        assert_eq!(reconciled.agent_token, None);

        // agent_client must refuse to connect when VM is stopped
        assert!(mgr.agent_client().is_err());
    }
}
