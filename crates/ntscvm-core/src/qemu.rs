use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::arch::{
    AccelMode, CoreError, CoreResult, FwCfgPayload, GUEST_AGENT_PORT, PortForwardRule, ResetMode,
    SLIRP_DNS_IP, SLIRP_GUEST_IP, SLIRP_HOST_GATEWAY_IP, SLIRP_SUBNET_CIDR,
};
use crate::config::atomic_write_json;
use crate::paths::AppPaths;

/// Strongly-typed QEMU x86_64 launch specification matching `plan.md` Section 7.1.
#[derive(Debug, Clone)]
pub struct QemuLaunchSpec {
    pub accel: AccelMode,
    pub vcpus: u32,
    pub memory_mb: u32,
    pub system_disk: PathBuf,
    pub home_disk: PathBuf,
    pub fw_cfg_path: PathBuf,
    pub serial_log: PathBuf,
    pub pid_file: PathBuf,
    pub qmp_port: u16,
    pub agent_port: u16,
    pub initial_forwards: Vec<PortForwardRule>,
    pub mac_address: String,
}

impl QemuLaunchSpec {
    pub const DEFAULT_MAC: &'static str = "52:54:00:12:34:56";
}

/// Escape commas as `,,` for QEMU key=value CLI options (`-drive`, `-fw_cfg`).
fn escape_qemu_opt_value(path: &Path) -> String {
    path.display().to_string().replace(',', ",,")
}

/// Apply `CREATE_NO_WINDOW` on Windows to prevent console window flashes in GUI builds.
fn configure_no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

/// Build the deterministic QEMU CLI argument vector strictly matching `plan.md` §7.1.
pub fn build_qemu_args(spec: &QemuLaunchSpec) -> Vec<String> {
    let mut args = vec![
        "-name".to_string(),
        "ntscvm-cage".to_string(),
        "-machine".to_string(),
        "q35".to_string(),
    ];

    match spec.accel {
        AccelMode::Whpx | AccelMode::Auto => {
            args.push("-accel".to_string());
            args.push("whpx,kernel-irqchip=off".to_string());
            args.push("-accel".to_string());
            args.push("tcg".to_string());
        }
        AccelMode::Tcg => {
            args.push("-accel".to_string());
            args.push("tcg".to_string());
        }
    }

    args.extend([
        "-cpu".to_string(),
        "max".to_string(),
        "-smp".to_string(),
        spec.vcpus.to_string(),
        "-m".to_string(),
        spec.memory_mb.to_string(),
        "-vga".to_string(),
        "none".to_string(),
        "-display".to_string(),
        "none".to_string(),
        "-drive".to_string(),
        format!(
            "if=virtio,file={},format=qcow2,discard=unmap",
            escape_qemu_opt_value(&spec.system_disk)
        ),
        "-drive".to_string(),
        format!(
            "if=virtio,file={},format=qcow2,discard=unmap",
            escape_qemu_opt_value(&spec.home_disk)
        ),
    ]);

    let mut netdev = format!(
        "user,id=net0,net={SLIRP_SUBNET_CIDR},host={SLIRP_HOST_GATEWAY_IP},dns={SLIRP_DNS_IP},dhcpstart={SLIRP_GUEST_IP},hostfwd=tcp:127.0.0.1:{}-:{GUEST_AGENT_PORT}",
        spec.agent_port
    );
    for rule in &spec.initial_forwards {
        if rule.enabled {
            netdev.push(',');
            netdev.push_str(&rule.to_qemu_hostfwd_arg());
        }
    }

    let mac = if spec.mac_address.is_empty() {
        QemuLaunchSpec::DEFAULT_MAC
    } else {
        spec.mac_address.as_str()
    };

    args.extend([
        "-netdev".to_string(),
        netdev,
        "-device".to_string(),
        format!("virtio-net-pci,netdev=net0,mac={mac}"),
        "-fw_cfg".to_string(),
        format!(
            "name=opt/ntscvm/runtime,file={}",
            escape_qemu_opt_value(&spec.fw_cfg_path)
        ),
        "-qmp".to_string(),
        format!("tcp:127.0.0.1:{},server=on,wait=off", spec.qmp_port),
        "-serial".to_string(),
        format!("file:{}", spec.serial_log.display()),
        "-pidfile".to_string(),
        spec.pid_file.display().to_string(),
    ]);

    args
}

/// Write `vm/fw_cfg.json` for read-only guest injection (`plan.md` §7.1).
pub fn write_fw_cfg(paths: &AppPaths, payload: &FwCfgPayload) -> CoreResult<PathBuf> {
    paths.ensure_dirs()?;
    let target = paths.fw_cfg_file();
    atomic_write_json(&target, payload)?;
    Ok(target)
}

/// Create `vm/system.qcow2` as a sparse qcow2 overlay backed by `backing_image` (default 32G).
///
/// When `backing_image` lives in the sibling `../images/` directory of `system_disk` (standard
/// `AppPaths` layout), writes a relative `../images/<filename>` backing reference so migrating
/// `storage_root` across drives never breaks the qcow2 backing chain.
pub fn create_system_overlay(
    qemu_img: &Path,
    backing_image: &Path,
    system_disk: &Path,
    size_gb: u32,
) -> CoreResult<()> {
    if !backing_image.is_file() {
        return Err(CoreError::DiskImageError(format!(
            "backing image does not exist: {}",
            backing_image.display()
        )));
    }
    let system_parent = system_disk.parent().ok_or_else(|| {
        CoreError::DiskImageError(format!(
            "invalid system disk path: {}",
            system_disk.display()
        ))
    })?;
    fs::create_dir_all(system_parent)?;
    if system_disk.exists() {
        fs::remove_file(system_disk)?;
    }

    // Prefer relative `../images/<filename>` backing reference when backing_image is in sibling images/.
    let backing_arg = relative_sibling_images_backing(backing_image, system_parent)
        .unwrap_or_else(|| backing_image.to_path_buf());

    let mut cmd = Command::new(qemu_img);
    configure_no_window(&mut cmd);
    cmd.current_dir(system_parent)
        .args(["create", "-f", "qcow2", "-F", "qcow2", "-b"])
        .arg(&backing_arg)
        .arg(system_disk)
        .arg(format!("{size_gb}G"));
    let output = cmd.output()?;

    if !output.status.success() {
        return Err(CoreError::DiskImageError(format!(
            "qemu-img create system.qcow2 failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    Ok(())
}

/// Unsafe-rebase `system.qcow2` to a relative `../images/<backing_filename>` backing reference
/// (used during storage directory migration to repair any pre-existing absolute backing paths).
pub fn rebase_system_overlay_relative(
    qemu_img: &Path,
    system_disk: &Path,
    backing_filename: &str,
) -> CoreResult<()> {
    if !system_disk.is_file() {
        return Ok(());
    }
    let system_parent = system_disk.parent().ok_or_else(|| {
        CoreError::DiskImageError(format!(
            "invalid system disk path: {}",
            system_disk.display()
        ))
    })?;
    let rel_backing = format!("../images/{backing_filename}");
    let mut cmd = Command::new(qemu_img);
    configure_no_window(&mut cmd);
    cmd.current_dir(system_parent)
        .args(["rebase", "-u", "-b", &rel_backing, "-F", "qcow2"])
        .arg(system_disk);
    let output = cmd.output()?;
    if !output.status.success() {
        return Err(CoreError::DiskImageError(format!(
            "qemu-img rebase failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    Ok(())
}

fn relative_sibling_images_backing(backing_image: &Path, system_parent: &Path) -> Option<PathBuf> {
    let storage_root = system_parent.parent()?;
    let expected_images_dir = fs::canonicalize(storage_root.join("images")).ok()?;
    let backing_parent = fs::canonicalize(backing_image.parent()?).ok()?;
    if backing_parent == expected_images_dir {
        let fname = backing_image.file_name()?.to_str()?;
        return Some(PathBuf::from(format!("../images/{fname}")));
    }
    None
}

/// Create standalone sparse `vm/home.qcow2` (default 32G) if it does not already exist.
pub fn create_home_disk(
    qemu_img: &Path,
    home_disk: &Path,
    size_gb: u32,
    force_recreate: bool,
) -> CoreResult<()> {
    if home_disk.is_file() && !force_recreate {
        return Ok(());
    }
    if let Some(parent) = home_disk.parent() {
        fs::create_dir_all(parent)?;
    }
    if home_disk.exists() {
        fs::remove_file(home_disk)?;
    }

    let mut cmd = Command::new(qemu_img);
    configure_no_window(&mut cmd);
    cmd.args(["create", "-f", "qcow2"])
        .arg(home_disk)
        .arg(format!("{size_gb}G"));
    let output = cmd.output()?;

    if !output.status.success() {
        return Err(CoreError::DiskImageError(format!(
            "qemu-img create home.qcow2 failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    Ok(())
}

/// Run `qemu-img check -r leaks <disk>` to repair dirty images after an unclean shutdown.
pub fn check_disk_image(qemu_img: &Path, disk: &Path) -> CoreResult<String> {
    if !disk.is_file() {
        return Ok(String::new());
    }
    let mut cmd = Command::new(qemu_img);
    configure_no_window(&mut cmd);
    cmd.args(["check", "-r", "leaks"]).arg(disk);
    let output = cmd.output()?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    // qemu-img check exit codes: 0 = clean, 3 = leaks repaired.
    match output.status.code() {
        Some(0) | Some(3) => Ok(stdout),
        code => Err(CoreError::DiskImageError(format!(
            "qemu-img check failed (exit {code:?}) for {}: {stderr} {stdout}",
            disk.display()
        ))),
    }
}

/// Execute dual-granularity reset or seamless Base -> Desktop upgrade (`docs/architecture-contracts.md` §5.2).
///
/// - `ResetMode::SystemOnly`: recreates `system.qcow2` only; NEVER touches `home.qcow2`.
/// - `ResetMode::Factory`: recreates both `system.qcow2` and `home.qcow2`.
/// - `ResetMode::UpgradeDesktop`: recreates `system.qcow2` pointing to `backing_image` (desktop layer); NEVER touches `home.qcow2`.
pub fn reset_disks(
    paths: &AppPaths,
    qemu_img: &Path,
    backing_image: &Path,
    system_disk_gb: u32,
    home_disk_gb: u32,
    mode: ResetMode,
) -> CoreResult<()> {
    paths.ensure_dirs()?;
    match mode {
        ResetMode::SystemOnly | ResetMode::UpgradeDesktop => {
            create_system_overlay(
                qemu_img,
                backing_image,
                &paths.system_disk(),
                system_disk_gb,
            )?;
            // Ensure home.qcow2 exists if missing, but NEVER overwrite an existing home.qcow2!
            create_home_disk(qemu_img, &paths.home_disk(), home_disk_gb, false)?;
        }
        ResetMode::Factory => {
            create_system_overlay(
                qemu_img,
                backing_image,
                &paths.system_disk(),
                system_disk_gb,
            )?;
            create_home_disk(qemu_img, &paths.home_disk(), home_disk_gb, true)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::arch::{DesktopMode, Protocol};

    #[test]
    fn qemu_args_match_plan_section_7_1_deterministically() {
        let spec = QemuLaunchSpec {
            accel: AccelMode::Whpx,
            vcpus: 4,
            memory_mb: 3072,
            system_disk: PathBuf::from(r"C:\data\vm\system.qcow2"),
            home_disk: PathBuf::from(r"C:\data\vm\home.qcow2"),
            fw_cfg_path: PathBuf::from(r"C:\data\vm\fw_cfg.json"),
            serial_log: PathBuf::from(r"C:\data\vm\serial.log"),
            pid_file: PathBuf::from(r"C:\data\vm\qemu.pid"),
            qmp_port: 54120,
            agent_port: 54121,
            initial_forwards: vec![PortForwardRule {
                id: "pf-ssh".into(),
                name: "SSH".into(),
                protocol: Protocol::Tcp,
                bind_addr: "127.0.0.1".into(),
                host_port: 54122,
                guest_port: 22,
                auto_detected: false,
                enabled: true,
            }],
            mac_address: QemuLaunchSpec::DEFAULT_MAC.to_string(),
        };

        let args = build_qemu_args(&spec);
        assert_eq!(
            args,
            vec![
                "-name",
                "ntscvm-cage",
                "-machine",
                "q35",
                "-accel",
                "whpx,kernel-irqchip=off",
                "-accel",
                "tcg",
                "-cpu",
                "max",
                "-smp",
                "4",
                "-m",
                "3072",
                "-vga",
                "none",
                "-display",
                "none",
                "-drive",
                r"if=virtio,file=C:\data\vm\system.qcow2,format=qcow2,discard=unmap",
                "-drive",
                r"if=virtio,file=C:\data\vm\home.qcow2,format=qcow2,discard=unmap",
                "-netdev",
                "user,id=net0,net=10.0.2.0/24,host=10.0.2.2,dns=10.0.2.3,dhcpstart=10.0.2.15,hostfwd=tcp:127.0.0.1:54121-:7700,hostfwd=tcp:127.0.0.1:54122-:22",
                "-device",
                "virtio-net-pci,netdev=net0,mac=52:54:00:12:34:56",
                "-fw_cfg",
                r"name=opt/ntscvm/runtime,file=C:\data\vm\fw_cfg.json",
                "-qmp",
                "tcp:127.0.0.1:54120,server=on,wait=off",
                "-serial",
                r"file:C:\data\vm\serial.log",
                "-pidfile",
                r"C:\data\vm\qemu.pid",
            ]
        );
    }

    #[test]
    fn qemu_args_tcg_mode_omits_whpx() {
        let spec = QemuLaunchSpec {
            accel: AccelMode::Tcg,
            vcpus: 2,
            memory_mb: 1536,
            system_disk: PathBuf::from("system.qcow2"),
            home_disk: PathBuf::from("home.qcow2"),
            fw_cfg_path: PathBuf::from("fw_cfg.json"),
            serial_log: PathBuf::from("serial.log"),
            pid_file: PathBuf::from("qemu.pid"),
            qmp_port: 50000,
            agent_port: 50001,
            initial_forwards: vec![],
            mac_address: QemuLaunchSpec::DEFAULT_MAC.to_string(),
        };
        let args = build_qemu_args(&spec);
        assert!(!args.iter().any(|a| a.contains("whpx")));
        assert!(args.iter().any(|a| a == "tcg"));
    }

    #[test]
    fn qemu_args_escapes_commas_in_paths() {
        let spec = QemuLaunchSpec {
            accel: AccelMode::Tcg,
            vcpus: 2,
            memory_mb: 1536,
            system_disk: PathBuf::from(r"C:\Users\A,B\vm\system.qcow2"),
            home_disk: PathBuf::from(r"C:\Users\A,B\vm\home.qcow2"),
            fw_cfg_path: PathBuf::from(r"C:\Users\A,B\vm\fw_cfg.json"),
            serial_log: PathBuf::from("serial.log"),
            pid_file: PathBuf::from("qemu.pid"),
            qmp_port: 50000,
            agent_port: 50001,
            initial_forwards: vec![],
            mac_address: QemuLaunchSpec::DEFAULT_MAC.to_string(),
        };
        let args = build_qemu_args(&spec);
        assert!(args.iter().any(
            |a| a == r"if=virtio,file=C:\Users\A,,B\vm\system.qcow2,format=qcow2,discard=unmap"
        ));
        assert!(
            args.iter()
                .any(|a| a == r"name=opt/ntscvm/runtime,file=C:\Users\A,,B\vm\fw_cfg.json")
        );
    }

    #[test]
    fn fw_cfg_writer_persists_valid_json() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::with_data_dir(dir.path(), None);
        let payload = FwCfgPayload {
            schema_version: 1,
            agent_token: "test-token".into(),
            ssh_public_keys: vec!["ssh-ed25519 AAAA ntscvm-host".into()],
            hostname: "ntscvm".into(),
            desktop_mode: DesktopMode::None,
            host_proxy_port: Some(7890),
            auto_apt_mirror: true,
        };
        let written = write_fw_cfg(&paths, &payload).unwrap();
        let parsed: FwCfgPayload =
            serde_json::from_str(&fs::read_to_string(written).unwrap()).unwrap();
        assert_eq!(parsed, payload);
    }
}
