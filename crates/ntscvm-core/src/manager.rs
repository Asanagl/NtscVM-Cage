use std::fs;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::process::Stdio;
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
    resolve_paths_with_config, save_config, upsert_port_forward, validate_config,
};
use crate::doctor::run_doctor;
use crate::downloader::{
    ImageManifest, ImageStatusSnapshot, download_image, find_images_manifest_for_paths,
    find_local_tier_image, get_image_status, import_local_image,
};
use crate::events::{append_event, export_diagnostic_bundle};
use crate::job_object::{JobObject, guard_tokio_child};
use crate::paths::AppPaths;
use crate::qemu::{
    QemuLaunchSpec, build_qemu_args, check_disk_image, create_home_disk, create_system_overlay,
    reset_disks, write_fw_cfg,
};
use crate::qmp::{
    DEFAULT_QMP_COMMAND_TIMEOUT, QmpClient, allocate_ephemeral_port, check_host_port_available,
};
use crate::secrets::{ensure_ssh_keypair, generate_agent_token, write_ssh_config};

const GRACEFUL_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(25);
const AGENT_BOOT_READY_TIMEOUT: Duration = Duration::from_secs(60);

struct LiveSession {
    child: Option<Child>,
    job: Option<JobObject>,
    qmp: Option<QmpClient>,
    last_net_sample: Option<(Instant, u64, u64)>,
}

impl Default for LiveSession {
    fn default() -> Self {
        Self {
            child: None,
            job: None,
            qmp: None,
            last_net_sample: None,
        }
    }
}

/// High-level VM lifecycle and port-forwarding orchestrator shared by `ntscvm-cli` and Tauri v2.
pub struct VmManager {
    base_paths: AppPaths,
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
            session: Mutex::new(LiveSession::default()),
        }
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

    /// Create an authenticated `AgentClient` for the currently running VM.
    pub fn agent_client(&self) -> CoreResult<AgentClient> {
        let rt = self.read_runtime_state()?;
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

    /// Migrate heavy storage (`images/`, `vm/`, `downloads/`) to a new directory while VM is stopped.
    pub async fn migrate_storage_dir(&self, new_dir: &Path) -> CoreResult<VmConfig> {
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
        let migrated = old_paths.migrate_storage_dir(new_dir)?;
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
    pub async fn fetch_image<F>(
        &self,
        tier: ImageTier,
        manifest_path: Option<&Path>,
        on_progress: F,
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

        download_image(&paths, entry, on_progress).await?;
        Ok(get_image_status(&paths, cfg.tier))
    }

    /// Import a local `.qcow2` file offline with optional SHA-256 verification.
    pub fn import_image(
        &self,
        tier: ImageTier,
        source_file: &Path,
        expected_sha256: Option<&str>,
    ) -> CoreResult<ImageStatusSnapshot> {
        let cfg = self.load_config()?;
        let paths = resolve_paths_with_config(&self.base_paths, &cfg);
        let target_name = format!("{}-0.1.0.qcow2", tier.artifact_id());
        import_local_image(&paths, source_file, &target_name, expected_sha256)?;
        Ok(get_image_status(&paths, cfg.tier))
    }

    /// List configured port forwarding rules.
    pub fn list_port_forwards(&self) -> CoreResult<Vec<PortForwardRule>> {
        Ok(self.load_config()?.port_forwards)
    }

    /// Add a dynamic port forwarding rule: checks LAN safety & host port conflict, applies live via QMP if running,
    /// and persists to `config.json`.
    pub async fn add_port_forward(
        &self,
        rule: PortForwardRule,
        confirm_lan_exposure: bool,
    ) -> CoreResult<Vec<PortForwardRule>> {
        if rule.is_lan_exposed() && !confirm_lan_exposure {
            return Err(CoreError::LanExposureUnconfirmed {
                port: rule.host_port,
            });
        }
        if rule.enabled {
            check_host_port_available(rule.protocol, &rule.bind_addr, rule.host_port)?;
        }

        let rt = self.read_runtime_state()?;
        if rt.state == VmState::Running && rule.enabled {
            self.apply_qmp_hostfwd_add(&rt, &rule).await?;
        }

        let mut cfg = self.load_config()?;
        upsert_port_forward(&mut cfg, rule.clone(), confirm_lan_exposure)?;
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
        let removed = remove_config_pf(&mut cfg, id);

        if let Some(rule) = removed {
            let rt = self.read_runtime_state()?;
            if rt.state == VmState::Running && rule.enabled {
                let _ = self.apply_qmp_hostfwd_remove(&rt, &rule).await;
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
            self.save_config(&cfg)?;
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
        let rule = cfg
            .port_forwards
            .iter_mut()
            .find(|r| r.id == id)
            .ok_or_else(|| CoreError::ConfigError(format!("port forward `{id}` not found")))?;

        if rule.enabled == enabled {
            return Ok(cfg.port_forwards);
        }

        let rt = self.read_runtime_state()?;
        if rt.state == VmState::Running {
            if enabled {
                self.apply_qmp_hostfwd_add(&rt, rule).await?;
            } else {
                self.apply_qmp_hostfwd_remove(&rt, rule).await?;
            }
        }
        rule.enabled = enabled;
        self.save_config(&cfg)?;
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

        // Locate backing image for configured tier
        let backing_image = find_local_tier_image(&paths, cfg.tier).ok_or_else(|| {
            CoreError::DiskImageError(format!(
                "no local `{}` qcow2 image found in {}; run `ntscvm image fetch` or `import` first",
                cfg.tier,
                paths.images_dir().display()
            ))
        })?;

        // Ensure dual disks exist; run dirty-disk check if stale qemu.pid exists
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

        // Allocate ephemeral loopback ports for QMP, Agent, SSH, noVNC, RDP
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

        // Generate per-boot token + SSH keypair + ssh/config + fw_cfg.json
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
        for rule in &cfg.port_forwards {
            if rule.enabled && check_host_port_available(rule.protocol, &rule.bind_addr, rule.host_port).is_ok() {
                initial_forwards.push(rule.clone());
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
            active_forwards: cfg
                .port_forwards
                .iter()
                .filter(|r| r.enabled)
                .cloned()
                .collect(),
        };
        self.persist_runtime_state(&paths, &starting_state)?;

        let child = TokioCommand::new(&qemu_bin)
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| CoreError::QemuProcessError(format!("failed to spawn QEMU: {e}")))?;

        let job = if bind_job_object {
            Some(guard_tokio_child(&child)?)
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

        // Connect QMP with retry
        let qmp_addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), qmp_port);
        let qmp = QmpClient::connect_with_retry(
            qmp_addr,
            Duration::from_secs(10),
            DEFAULT_QMP_COMMAND_TIMEOUT,
        )
        .await?;

        {
            let mut session = self.session.lock().await;
            session.child = Some(child);
            session.job = job;
            session.qmp = Some(qmp);
        }

        // Poll guest Agent /v1/healthz until ready
        let agent = AgentClient::new(agent_port, &agent_token)?;
        let deadline = Instant::now() + AGENT_BOOT_READY_TIMEOUT;
        while Instant::now() < deadline {
            if let Ok(hz) = agent.healthz().await {
                if hz.ready {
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

        starting_state.state = VmState::Error;
        starting_state.error_message = Some("timed out waiting for ntscvm-agent /v1/healthz".into());
        self.persist_runtime_state(&paths, &starting_state)?;
        Err(CoreError::QemuProcessError(
            "VM booted but ntscvm-agent did not become ready within 60s".into(),
        ))
    }

    async fn apply_qmp_hostfwd_add(
        &self,
        rt: &RuntimeState,
        rule: &PortForwardRule,
    ) -> CoreResult<()> {
        let mut session = self.session.lock().await;
        if let Some(ref qmp) = session.qmp {
            return qmp.hostfwd_add(rule).await;
        }
        if let Some(qmp_port) = rt.qmp_port {
            let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), qmp_port);
            let qmp = QmpClient::connect(addr, DEFAULT_QMP_COMMAND_TIMEOUT).await?;
            qmp.hostfwd_add(rule).await?;
            session.qmp = Some(qmp);
            return Ok(());
        }
        Err(CoreError::QmpError(
            "no active QMP port found for running VM".into(),
        ))
    }

    async fn apply_qmp_hostfwd_remove(
        &self,
        rt: &RuntimeState,
        rule: &PortForwardRule,
    ) -> CoreResult<()> {
        let mut session = self.session.lock().await;
        if let Some(ref qmp) = session.qmp {
            return qmp.hostfwd_remove(rule).await;
        }
        if let Some(qmp_port) = rt.qmp_port {
            let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), qmp_port);
            let qmp = QmpClient::connect(addr, DEFAULT_QMP_COMMAND_TIMEOUT).await?;
            qmp.hostfwd_remove(rule).await?;
            session.qmp = Some(qmp);
            return Ok(());
        }
        Err(CoreError::QmpError(
            "no active QMP port found for running VM".into(),
        ))
    }
}

#[async_trait]
impl VmLifecycle for VmManager {
    async fn status(&self) -> CoreResult<RuntimeState> {
        let mut rt = self.read_runtime_state()?;
        // Verify whether the tracked QEMU child in this process is still alive.
        let mut session = self.session.lock().await;
        if let Some(ref mut child) = session.child {
            if let Ok(Some(_exit_status)) = child.try_wait() {
                session.child = None;
                session.job = None;
                session.qmp = None;
                rt.state = VmState::Stopped;
                rt.qemu_pid = None;
                if let Ok(paths) = self.effective_paths() {
                    let _ = self.persist_runtime_state(&paths, &rt);
                }
            }
        }
        Ok(rt)
    }

    async fn start(&self) -> CoreResult<RuntimeState> {
        self.start_internal(true).await
    }

    async fn stop(&self) -> CoreResult<RuntimeState> {
        let paths = self.effective_paths()?;
        let mut rt = self.read_runtime_state()?;

        if rt.state == VmState::Stopped || rt.state == VmState::Uninitialized {
            return Ok(rt);
        }

        rt.state = VmState::Stopping;
        self.persist_runtime_state(&paths, &rt)?;

        // 1. Send QMP system_powerdown for graceful Linux ACPI shutdown
        let mut session = self.session.lock().await;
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
        } else if let Some(ref qmp) = session.qmp {
            // Detached CLI stop: poll QMP up to 25s until QEMU exits gracefully, then force quit.
            let deadline = Instant::now() + GRACEFUL_SHUTDOWN_TIMEOUT;
            let mut exited = false;
            while Instant::now() < deadline {
                sleep(Duration::from_millis(500)).await;
                if qmp.query_status().await.is_err() {
                    exited = true;
                    break;
                }
            }
            if !exited {
                let _ = qmp.quit().await;
                sleep(Duration::from_secs(1)).await;
            }
        }

        session.child = None;
        session.job = None;
        session.qmp = None;
        session.last_net_sample = None;

        let _ = fs::remove_file(paths.qemu_pid_file());
        rt.state = VmState::Stopped;
        rt.qemu_pid = None;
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
        let mut cfg = self.load_config()?;
        let paths = resolve_paths_with_config(&self.base_paths, &cfg);
        let mut rt = self.status().await?;

        if rt.state.is_active() {
            if mode == ResetMode::UpgradeDesktop {
                self.stop().await?;
                rt = self.status().await?;
            } else {
                return Err(CoreError::InvalidStateTransition {
                    from: rt.state,
                    to: VmState::Resetting,
                    action: "VM must be stopped before resetting disks".into(),
                });
            }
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
