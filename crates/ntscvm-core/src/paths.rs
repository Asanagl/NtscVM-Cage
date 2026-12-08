use std::env;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Manages all host filesystem locations for NtscVM-Cage.
///
/// Default root is `%USERPROFILE%\.ntscvm-cage` (or `$HOME/.ntscvm-cage` on non-Windows).
/// Large image/VM directories (`images/` and `vm/`) can optionally live under a separate
/// `storage_dir` (e.g., on `D:\NtscVM-Data`) to avoid filling the system drive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AppPaths {
    data_dir: PathBuf,
    storage_dir: Option<PathBuf>,
}

impl AppPaths {
    /// Resolve default paths, honoring non-empty `NTSCVM_DATA_DIR` if set.
    pub fn discover(custom_storage_dir: Option<PathBuf>) -> io::Result<Self> {
        let data_dir = match env::var("NTSCVM_DATA_DIR") {
            Ok(override_dir) if !override_dir.trim().is_empty() => {
                PathBuf::from(override_dir.trim())
            }
            _ => default_user_data_dir()?,
        };
        Ok(Self {
            data_dir,
            storage_dir: custom_storage_dir
                .filter(|p| !p.to_string_lossy().trim().is_empty()),
        })
    }

    /// Construct with an explicit data directory (useful for tests).
    pub fn with_data_dir(data_dir: impl Into<PathBuf>, storage_dir: Option<PathBuf>) -> Self {
        Self {
            data_dir: data_dir.into(),
            storage_dir: storage_dir
                .filter(|p| !p.to_string_lossy().trim().is_empty()),
        }
    }

    /// Base user data directory (`%USERPROFILE%\.ntscvm-cage`).
    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    /// Effective root for heavy storage (`images/` and `vm/`).
    pub fn storage_root(&self) -> &Path {
        self.storage_dir.as_deref().unwrap_or(&self.data_dir)
    }

    /// Returns the configured custom storage directory, if any.
    pub fn custom_storage_dir(&self) -> Option<&Path> {
        self.storage_dir.as_deref()
    }

    pub fn config_file(&self) -> PathBuf {
        self.data_dir.join("config.json")
    }

    pub fn secrets_file(&self) -> PathBuf {
        self.data_dir.join("secrets.json")
    }

    pub fn lock_file(&self) -> PathBuf {
        self.data_dir.join("ntscvm.lock")
    }

    pub fn images_dir(&self) -> PathBuf {
        self.storage_root().join("images")
    }

    pub fn vm_dir(&self) -> PathBuf {
        self.storage_root().join("vm")
    }

    pub fn system_disk(&self) -> PathBuf {
        self.vm_dir().join("system.qcow2")
    }

    pub fn home_disk(&self) -> PathBuf {
        self.vm_dir().join("home.qcow2")
    }

    pub fn fw_cfg_file(&self) -> PathBuf {
        self.vm_dir().join("fw_cfg.json")
    }

    pub fn runtime_state_file(&self) -> PathBuf {
        self.vm_dir().join("runtime.json")
    }

    pub fn serial_log_file(&self) -> PathBuf {
        self.vm_dir().join("serial.log")
    }

    pub fn qemu_pid_file(&self) -> PathBuf {
        self.vm_dir().join("qemu.pid")
    }

    pub fn ssh_dir(&self) -> PathBuf {
        self.data_dir.join("ssh")
    }

    pub fn ssh_private_key(&self) -> PathBuf {
        self.ssh_dir().join("id_ed25519")
    }

    pub fn ssh_public_key(&self) -> PathBuf {
        self.ssh_dir().join("id_ed25519.pub")
    }

    pub fn ssh_config_file(&self) -> PathBuf {
        self.ssh_dir().join("config")
    }

    pub fn downloads_dir(&self) -> PathBuf {
        self.storage_root().join("downloads")
    }

    pub fn captures_dir(&self) -> PathBuf {
        self.data_dir.join("captures")
    }

    pub fn logs_dir(&self) -> PathBuf {
        self.data_dir.join("logs")
    }

    pub fn events_log_file(&self) -> PathBuf {
        self.logs_dir().join("events.jsonl")
    }

    /// Create all required data and storage subdirectories.
    pub fn ensure_dirs(&self) -> io::Result<()> {
        for dir in [
            self.data_dir.clone(),
            self.images_dir(),
            self.vm_dir(),
            self.ssh_dir(),
            self.downloads_dir(),
            self.captures_dir(),
            self.logs_dir(),
        ] {
            fs::create_dir_all(dir)?;
        }
        Ok(())
    }

    /// Locate the bundled QEMU runtime directory (`qemu-system-x86_64.exe` and `qemu-img.exe`).
    ///
    /// Search order:
    /// 1. Non-empty `NTSCVM_RUNTIME_DIR` environment variable
    /// 2. `<exe_dir>/runtime/qemu` or `<exe_dir>/resources/runtime/qemu`
    /// 3. Parent directories of `<exe_dir>` containing `runtime/qemu` (for `target/debug` / `target/release` workspace runs)
    /// 4. `<cwd>/runtime/qemu` (debug builds only, preventing CWD binary hijacking in release)
    pub fn find_qemu_runtime_dir(&self) -> Option<PathBuf> {
        let mut candidates = Vec::new();
        if let Ok(env_dir) = env::var("NTSCVM_RUNTIME_DIR") {
            let trimmed = env_dir.trim();
            if !trimmed.is_empty() {
                let p = PathBuf::from(trimmed);
                candidates.push(p.join("qemu"));
                candidates.push(p);
            }
        }
        if let Ok(exe) = env::current_exe() {
            if let Some(exe_dir) = exe.parent() {
                candidates.push(exe_dir.join("runtime").join("qemu"));
                candidates.push(exe_dir.join("resources").join("runtime").join("qemu"));
                for ancestor in exe_dir.ancestors().skip(1).take(5) {
                    candidates.push(ancestor.join("runtime").join("qemu"));
                }
            }
        }
        #[cfg(debug_assertions)]
        if let Ok(cwd) = env::current_dir() {
            candidates.push(cwd.join("runtime").join("qemu"));
        }

        let qemu_bin = qemu_binary_name();
        candidates
            .into_iter()
            .find(|dir| dir.join(qemu_bin).is_file())
    }

    pub fn qemu_system_binary(&self) -> Option<PathBuf> {
        self.find_qemu_runtime_dir()
            .map(|d| d.join(qemu_binary_name()))
    }

    pub fn qemu_img_binary(&self) -> Option<PathBuf> {
        self.find_qemu_runtime_dir()
            .map(|d| d.join(qemu_img_binary_name()))
    }

    /// Migrate heavy storage directories (`images/`, `vm/`, `downloads/`) to a new root directory.
    ///
    /// Uses copy-then-verify-then-remove so cross-volume moves (e.g., `C:` -> `D:`) work safely
    /// on Windows. Rejects migrating into a subdirectory or ancestor of the current storage root.
    pub fn migrate_storage_dir(&self, new_storage_root: &Path) -> io::Result<AppPaths> {
        let old_root = self.storage_root().to_path_buf();
        fs::create_dir_all(&old_root)?;
        fs::create_dir_all(new_storage_root)?;

        let old_canon = fs::canonicalize(&old_root).unwrap_or(old_root.clone());
        let new_canon = fs::canonicalize(new_storage_root)
            .unwrap_or_else(|_| new_storage_root.to_path_buf());
        if old_canon == new_canon {
            return Ok(self.clone());
        }
        if new_canon.starts_with(&old_canon) || old_canon.starts_with(&new_canon) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                format!(
                    "target storage directory ({}) must not be nested inside or contain the current storage root ({})",
                    new_canon.display(),
                    old_canon.display()
                ),
            ));
        }

        for sub in ["images", "vm", "downloads"] {
            let src = old_root.join(sub);
            let dst = new_storage_root.join(sub);
            if src.exists() {
                copy_dir_recursive(&src, &dst)?;
            } else {
                fs::create_dir_all(&dst)?;
            }
        }

        // Remove old directories only after every copy succeeded.
        for sub in ["images", "vm", "downloads"] {
            let src = old_root.join(sub);
            if src.exists() {
                fs::remove_dir_all(&src)?;
            }
        }

        let custom = if fs::canonicalize(&self.data_dir).ok() == Some(new_canon) {
            None
        } else {
            Some(new_storage_root.to_path_buf())
        };

        Ok(AppPaths {
            data_dir: self.data_dir.clone(),
            storage_dir: custom,
        })
    }
}

pub fn qemu_binary_name() -> &'static str {
    if cfg!(windows) {
        "qemu-system-x86_64.exe"
    } else {
        "qemu-system-x86_64"
    }
}

pub fn qemu_img_binary_name() -> &'static str {
    if cfg!(windows) {
        "qemu-img.exe"
    } else {
        "qemu-img"
    }
}

fn default_user_data_dir() -> io::Result<PathBuf> {
    let home = env::var_os("USERPROFILE")
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from)
        .ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::NotFound,
                "Neither USERPROFILE nor HOME environment variable is set",
            )
        })?;
    Ok(home.join(".ntscvm-cage"))
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else if file_type.is_file() {
            let expected_len = entry.metadata()?.len();
            let copied = fs::copy(&src_path, &dst_path)?;
            if copied != expected_len {
                return Err(io::Error::other(format!(
                    "short copy for {}: expected {} bytes, copied {}",
                    src_path.display(),
                    expected_len,
                    copied
                )));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ensure_dirs_and_migrate_storage() {
        let dir = tempfile::tempdir().unwrap();
        let data_dir = dir.path().join("data");
        let new_storage = dir.path().join("d-drive");

        let paths = AppPaths::with_data_dir(&data_dir, None);
        paths.ensure_dirs().unwrap();
        fs::write(paths.images_dir().join("base.qcow2"), b"fake-qcow2-bytes").unwrap();
        fs::write(paths.vm_dir().join("home.qcow2"), b"home-bytes").unwrap();

        let migrated = paths.migrate_storage_dir(&new_storage).unwrap();
        assert_eq!(migrated.storage_root(), new_storage.as_path());
        assert_eq!(
            fs::read(migrated.images_dir().join("base.qcow2")).unwrap(),
            b"fake-qcow2-bytes"
        );
        assert_eq!(
            fs::read(migrated.vm_dir().join("home.qcow2")).unwrap(),
            b"home-bytes"
        );
        assert!(!data_dir.join("images").exists());
        assert!(!data_dir.join("vm").exists());
    }

    #[test]
    fn migrate_storage_rejects_nested_subdirectory() {
        let dir = tempfile::tempdir().unwrap();
        let data_dir = dir.path().join("data");
        let nested = data_dir.join("sub");
        let paths = AppPaths::with_data_dir(&data_dir, None);
        paths.ensure_dirs().unwrap();

        let err = paths.migrate_storage_dir(&nested).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidInput);
    }
}
