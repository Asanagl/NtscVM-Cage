use std::fs;
use std::path::{Path, PathBuf};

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

/// Add or replace a `PortForwardRule` in `config.port_forwards`, enforcing the LAN-exposure
/// safety guardrail (`0.0.0.0` requires `confirm_lan_exposure == true`).
pub fn upsert_port_forward(
    config: &mut VmConfig,
    rule: PortForwardRule,
    confirm_lan_exposure: bool,
) -> CoreResult<()> {
    if rule.is_lan_exposed() && !confirm_lan_exposure {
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

/// Write pretty JSON via a temporary sibling file and atomic rename.
pub fn atomic_write_json<T: serde::Serialize>(target: &Path, value: &T) -> CoreResult<()> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = target.with_extension("json.tmp");
    let serialized = serde_json::to_string_pretty(value)?;
    fs::write(&tmp, serialized)?;
    // On Windows, fs::rename fails if target exists; remove target first or replace cleanly.
    if target.exists() {
        let _ = fs::remove_file(target);
    }
    fs::rename(&tmp, target)?;
    Ok(())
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
        assert!(matches!(err, CoreError::LanExposureUnconfirmed { port: 8080 }));

        upsert_port_forward(&mut cfg, lan_rule, true).unwrap();
        save_config(&paths, &cfg).unwrap();

        let reloaded = load_config(&paths).unwrap();
        assert_eq!(reloaded.port_forwards.len(), 1);
        assert_eq!(reloaded.port_forwards[0].id, "pf-lan");
    }
}
