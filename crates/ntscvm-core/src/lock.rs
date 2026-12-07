use std::fs;
use std::path::PathBuf;

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::arch::{CoreError, CoreResult};
use crate::paths::AppPaths;

/// Default Windows Named Mutex identifier preventing concurrent VM/disk corruption.
pub const DEFAULT_MUTEX_NAME: &str = r"Local\NtscVM-Cage-Instance";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LockFileMeta {
    pub pid: u32,
    pub acquired_at: String,
    pub mutex_name: String,
}

/// Process-wide single-instance lock backed by a Windows Named Mutex + `ntscvm.lock` metadata file.
pub struct InstanceLock {
    lock_file: PathBuf,
    #[cfg(windows)]
    mutex_handle: windows_sys::Win32::Foundation::HANDLE,
    #[cfg(not(windows))]
    _marker: (),
}

// SAFETY: A Win32 mutex handle owned exclusively by this guard is safe to send across threads
// when dropped on the owning process shutdown path.
unsafe impl Send for InstanceLock {}
unsafe impl Sync for InstanceLock {}

impl InstanceLock {
    /// Acquire the default single-instance lock for `paths`.
    pub fn acquire(paths: &AppPaths) -> CoreResult<Self> {
        Self::acquire_named(paths, DEFAULT_MUTEX_NAME)
    }

    /// Acquire a named single-instance lock (useful for isolated tests).
    pub fn acquire_named(paths: &AppPaths, mutex_name: &str) -> CoreResult<Self> {
        paths.ensure_dirs()?;
        let lock_file = paths.lock_file();

        #[cfg(windows)]
        let mutex_handle = acquire_windows_mutex(mutex_name)?;

        let meta = LockFileMeta {
            pid: std::process::id(),
            acquired_at: Utc::now().to_rfc3339(),
            mutex_name: mutex_name.to_string(),
        };
        if let Ok(json) = serde_json::to_string_pretty(&meta) {
            let _ = fs::write(&lock_file, json);
        }

        Ok(Self {
            lock_file,
            #[cfg(windows)]
            mutex_handle,
            #[cfg(not(windows))]
            _marker: (),
        })
    }

    pub fn lock_file(&self) -> &PathBuf {
        &self.lock_file
    }
}

impl Drop for InstanceLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.lock_file);
        #[cfg(windows)]
        if self.mutex_handle != 0 {
            unsafe {
                windows_sys::Win32::System::Threading::ReleaseMutex(self.mutex_handle);
                windows_sys::Win32::Foundation::CloseHandle(self.mutex_handle);
            }
            self.mutex_handle = 0;
        }
    }
}

#[cfg(windows)]
fn acquire_windows_mutex(name: &str) -> CoreResult<windows_sys::Win32::Foundation::HANDLE> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::ptr;

    use windows_sys::Win32::Foundation::{
        CloseHandle, ERROR_ALREADY_EXISTS, GetLastError,
    };
    use windows_sys::Win32::System::Threading::CreateMutexW;

    let wide: Vec<u16> = OsStr::new(name)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    let handle = unsafe { CreateMutexW(ptr::null(), 1, wide.as_ptr()) };
    if handle == 0 {
        let err = unsafe { GetLastError() };
        return Err(CoreError::InstanceLocked(format!(
            "CreateMutexW({name}) failed with Win32 error {err}"
        )));
    }

    let last_err = unsafe { GetLastError() };
    if last_err == ERROR_ALREADY_EXISTS {
        unsafe {
            CloseHandle(handle);
        }
        return Err(CoreError::InstanceLocked(format!(
            "mutex `{name}` is already held by another NtscVM-Cage instance"
        )));
    }

    Ok(handle)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn instance_lock_prevents_double_acquire_and_cleans_up_on_drop() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::with_data_dir(dir.path(), None);
        let name = format!(r"Local\NtscVM-Cage-Test-{}", uuid::Uuid::new_v4());

        let guard = InstanceLock::acquire_named(&paths, &name).unwrap();
        assert!(paths.lock_file().is_file());

        #[cfg(windows)]
        {
            let second = InstanceLock::acquire_named(&paths, &name);
            assert!(matches!(second, Err(CoreError::InstanceLocked(_))));
        }

        drop(guard);
        assert!(!paths.lock_file().exists());

        // Re-acquiring after drop succeeds.
        let guard2 = InstanceLock::acquire_named(&paths, &name).unwrap();
        drop(guard2);
    }
}
