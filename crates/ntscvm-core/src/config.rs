use std::fs;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::str::FromStr;

use rand::RngCore;

use crate::arch::{CoreError, CoreResult, PortForwardRule, VmConfig};
use crate::paths::AppPaths;

/// Load `config.json` if it exists, or return `VmConfig::default()`.
pub fn load_config(paths: &AppPaths) -> CoreResult<VmConfig> {
    let path = paths.config_file();
    if !path.exists() {
        return Ok(VmConfig::default());
    }
    let raw = fs::read_to_string(&path)?;
    let cfg: VmConfig = serde_json::from_str(&raw)
        .map_err(|e| CoreError::ConfigError(format!("failed to parse {}: {e}", path.display())))?;
    Ok(cfg)
}

/// Atomically persist `VmConfig` to `config.json`.
pub fn save_config(paths: &AppPaths, config: &VmConfig) -> CoreResult<()> {
    paths.ensure_dirs()?;
    let target = paths.config_file();
    atomic_write_json(&target, config)
}

/// Validate a `VmConfig` before persisting or launching QEMU.
pub fn validate_config(config: &VmConfig) -> CoreResult<()> {
    if config.vcpus == 0 || config.vcpus > 64 {
        return Err(CoreError::ConfigError(format!(
            "vcpus must be between 1 and 64, got {}",
            config.vcpus
        )));
    }
    if config.memory_mb < 512 || config.memory_mb > 131_072 {
        return Err(CoreError::ConfigError(format!(
            "memory_mb must be between 512 and 131072, got {}",
            config.memory_mb
        )));
    }
    if config.system_disk_gb < 8 || config.home_disk_gb < 4 {
        return Err(CoreError::ConfigError(
            "system_disk_gb must be >= 8 and home_disk_gb must be >= 4".to_string(),
        ));
    }
    Ok(())
}

/// Parse and validate a `PortForwardRule::bind_addr` strictly as an `IpAddr`
/// to prevent QEMU `-netdev` / HMP option injection and empty-string `0.0.0.0` bypasses.
pub fn validate_bind_addr(bind_addr: &str) -> CoreResult<IpAddr> {
    let trimmed = bind_addr.trim();
    if trimmed.is_empty() {
        return Err(CoreError::ConfigError(
            "bind_addr must be a valid IP address (e.g. 127.0.0.1 or 0.0.0.0)".to_string(),
        ));
    }
    IpAddr::from_str(trimmed).map_err(|_| {
        CoreError::ConfigError(format!(
            "invalid bind_addr `{trimmed}`: must be a valid IPv4/IPv6 address"
        ))
    })
}

/// Add or replace a `PortForwardRule` in `config.port_forwards`, enforcing strict IP validation
/// and the LAN-exposure safety guardrail (any non-loopback IP requires `confirm_lan_exposure == true`).
pub fn upsert_port_forward(
    config: &mut VmConfig,
    mut rule: PortForwardRule,
    confirm_lan_exposure: bool,
) -> CoreResult<()> {
    let ip = validate_bind_addr(&rule.bind_addr)?;
    rule.bind_addr = ip.to_string();

    if (!ip.is_loopback() || rule.is_lan_exposed()) && !confirm_lan_exposure {
        return Err(CoreError::LanExposureUnconfirmed {
            port: rule.host_port,
        });
    }
    if rule.host_port == 0 || rule.guest_port == 0 {
        return Err(CoreError::ConfigError(
            "host_port and guest_port must be in 1..=65535".to_string(),
        ));
    }
    config.port_forwards.retain(|r| {
        !(r.id == rule.id
            || (r.protocol == rule.protocol
                && r.bind_addr == rule.bind_addr
                && r.host_port == rule.host_port))
    });
    config.port_forwards.push(rule);
    Ok(())
}

/// Remove a `PortForwardRule` by ID, returning the removed rule if found.
pub fn remove_port_forward(config: &mut VmConfig, id: &str) -> Option<PortForwardRule> {
    if let Some(idx) = config.port_forwards.iter().position(|r| r.id == id) {
        Some(config.port_forwards.remove(idx))
    } else {
        None
    }
}

/// Resolve `AppPaths` using `config.storage_dir` if non-empty.
pub fn resolve_paths_with_config(base_paths: &AppPaths, config: &VmConfig) -> AppPaths {
    let custom = if config.storage_dir.trim().is_empty() {
        None
    } else {
        Some(PathBuf::from(config.storage_dir.trim()))
    };
    AppPaths::with_data_dir(base_paths.data_dir(), custom)
}

/// Write pretty JSON via a unique sibling temporary file and atomic replacement.
///
/// On Windows, uses `MoveFileExW(..., MOVEFILE_REPLACE_EXISTING)` so the target file is
/// never unlinked before replacement completes.
pub fn atomic_write_json<T: serde::Serialize>(target: &Path, value: &T) -> CoreResult<()> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let nonce = rand::rngs::OsRng.next_u64();
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");
    let tmp = target.with_file_name(format!(".{file_name}.{nonce:016x}.tmp"));

    let serialized = serde_json::to_string_pretty(value)?;
    fs::write(&tmp, serialized)?;

    if let Err(err) = replace_file_atomic(&tmp, target) {
        let _ = fs::remove_file(&tmp);
        return Err(err.into());
    }
    Ok(())
}

#[cfg(windows)]
fn replace_file_atomic(src: &Path, dst: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW,
    };

    let src_w: Vec<u16> = src
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let dst_w: Vec<u16> = dst
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let ok = unsafe {
        MoveFileExW(
            src_w.as_ptr(),
            dst_w.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if ok == 0 {
        Err(std::io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(not(windows))]
fn replace_file_atomic(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::rename(src, dst)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::arch::Protocol;

    #[test]
    fn config_roundtrip_and_lan_guard() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::with_data_dir(dir.path(), None);

        let mut cfg = load_config(&paths).unwrap();
        assert_eq!(cfg.vcpus, 2);
        assert_eq!(cfg.memory_mb, 1536);

        // Empty or injected bind_addr must be rejected
        let bad_rule = PortForwardRule {
            id: "pf-bad".into(),
            name: "Bad".into(),
            protocol: Protocol::Tcp,
            bind_addr: "127.0.0.1,restrict=off".into(),
            host_port: 8080,
            guest_port: 80,
            auto_detected: false,
            enabled: true,
        };
        assert!(matches!(
            upsert_port_forward(&mut cfg, bad_rule, true),
            Err(CoreError::ConfigError(_))
        ));

        let empty_rule = PortForwardRule {
            id: "pf-empty".into(),
            name: "Empty".into(),
            protocol: Protocol::Tcp,
            bind_addr: "".into(),
            host_port: 8080,
            guest_port: 80,
            auto_detected: false,
            enabled: true,
        };
        assert!(matches!(
            upsert_port_forward(&mut cfg, empty_rule, false),
            Err(CoreError::ConfigError(_))
        ));

        // Non-loopback LAN IP must require confirmation
        let lan_ip_rule = PortForwardRule {
            id: "pf-lan-ip".into(),
            name: "LAN IP".into(),
            protocol: Protocol::Tcp,
            bind_addr: "192.168.1.50".into(),
            host_port: 8081,
            guest_port: 80,
            auto_detected: false,
            enabled: true,
        };
        assert!(matches!(
            upsert_port_forward(&mut cfg, lan_ip_rule, false),
            Err(CoreError::LanExposureUnconfirmed { port: 8081 })
        ));

        let lan_rule = PortForwardRule {
            id: "pf-lan".into(),
            name: "LAN Web".into(),
            protocol: Protocol::Tcp,
            bind_addr: "0.0.0.0".into(),
            host_port: 8080,
            guest_port: 80,
            auto_detected: false,
            enabled: true,
        };
        let err = upsert_port_forward(&mut cfg, lan_rule.clone(), false).unwrap_err();
        assert!(matches!(
            err,
            CoreError::LanExposureUnconfirmed { port: 8080 }
        ));

        upsert_port_forward(&mut cfg, lan_rule, true).unwrap();
        save_config(&paths, &cfg).unwrap();

        let reloaded = load_config(&paths).unwrap();
        assert_eq!(reloaded.port_forwards.len(), 1);
        assert_eq!(reloaded.port_forwards[0].id, "pf-lan");
    }
}
