use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::Path;

use chrono::Utc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::arch::{CoreError, CoreResult, DoctorReport, RuntimeState};
use crate::paths::AppPaths;

/// Structured JSONL event written to `%USERPROFILE%\.ntscvm-cage\logs\events.jsonl`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogEvent {
    pub timestamp: String,
    pub level: String,
    pub category: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub details: Value,
}

/// Append a structured JSONL event to `logs/events.jsonl`.
pub fn append_event(
    paths: &AppPaths,
    level: &str,
    category: &str,
    message: &str,
    details: Value,
) -> CoreResult<()> {
    paths.ensure_dirs()?;
    let event = LogEvent {
        timestamp: Utc::now().to_rfc3339(),
        level: level.to_string(),
        category: category.to_string(),
        message: message.to_string(),
        details,
    };
    let line = serde_json::to_string(&event)?;
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(paths.events_log_file())?;
    writeln!(file, "{line}")?;
    Ok(())
}

/// Scrub Bearer tokens, agent_token/vnc_password/rdp_password JSON fields, and SSH private keys
/// from arbitrary text before writing it into a diagnostic bundle.
pub fn sanitize_text(input: &str) -> String {
    let patterns = [
        (r"(?i)(Bearer\s+)[A-Za-z0-9._\-]{8,}", "${1}[REDACTED]"),
        (
            r#"(?i)("(?:agent_token|vnc_password|rdp_password|token|password)"\s*:\s*")[^"]*(")"#,
            "${1}[REDACTED]${2}",
        ),
        (
            r"(?i)([?&]token=)[^&\s\x22']+",
            "${1}[REDACTED]",
        ),
        (
            r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----",
            "[REDACTED PRIVATE KEY]",
        ),
    ];

    let mut out = input.to_string();
    for (pat, repl) in patterns {
        if let Ok(re) = Regex::new(pat) {
            out = re.replace_all(&out, repl).into_owned();
        }
    }
    out
}

/// Export a sanitized diagnostic zip archive (`docs/architecture-contracts.md` §1.4).
///
/// Strictly EXCLUDES:
/// - `secrets.json`
/// - `ssh/id_ed25519`
/// - `vm/fw_cfg.json`
///
/// Includes (sanitized):
/// - `doctor.json` (if provided)
/// - `config.json`
/// - `runtime.json` (with `agent_token` redacted)
/// - `logs/events.jsonl` (secret-scrubbed)
/// - `vm/serial.log` (last 512 KiB, secret-scrubbed)
pub fn export_diagnostic_bundle(
    paths: &AppPaths,
    dest_zip: &Path,
    doctor: Option<&DoctorReport>,
) -> CoreResult<String> {
    if let Some(parent) = dest_zip.parent() {
        fs::create_dir_all(parent)?;
    }

    let file = fs::File::create(dest_zip)?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    if let Some(report) = doctor {
        zip.start_file("doctor.json", options)
            .map_err(|e| CoreError::Other(format!("zip error: {e}")))?;
        let json = serde_json::to_string_pretty(report)?;
        zip.write_all(json.as_bytes())?;
    }

    if paths.config_file().is_file() {
        let raw = fs::read_to_string(paths.config_file())?;
        zip.start_file("config.json", options)
            .map_err(|e| CoreError::Other(format!("zip error: {e}")))?;
        zip.write_all(sanitize_text(&raw).as_bytes())?;
    }

    if paths.runtime_state_file().is_file() {
        let raw = fs::read_to_string(paths.runtime_state_file())?;
        let sanitized_json = match serde_json::from_str::<RuntimeState>(&raw) {
            Ok(rt) => serde_json::to_string_pretty(&rt.sanitized())?,
            Err(_) => sanitize_text(&raw),
        };
        zip.start_file("runtime.json", options)
            .map_err(|e| CoreError::Other(format!("zip error: {e}")))?;
        zip.write_all(sanitized_json.as_bytes())?;
    }

    if paths.events_log_file().is_file() {
        let raw = fs::read_to_string(paths.events_log_file())?;
        zip.start_file("logs/events.jsonl", options)
            .map_err(|e| CoreError::Other(format!("zip error: {e}")))?;
        zip.write_all(sanitize_text(&raw).as_bytes())?;
    }

    if paths.serial_log_file().is_file() {
        let bytes = fs::read(paths.serial_log_file())?;
        const MAX_SERIAL_BYTES: usize = 512 * 1024;
        let slice = if bytes.len() > MAX_SERIAL_BYTES {
            &bytes[bytes.len() - MAX_SERIAL_BYTES..]
        } else {
            &bytes[..]
        };
        let text = String::from_utf8_lossy(slice);
        zip.start_file("vm/serial.log", options)
            .map_err(|e| CoreError::Other(format!("zip error: {e}")))?;
        zip.write_all(sanitize_text(&text).as_bytes())?;
    }

    zip.finish()
        .map_err(|e| CoreError::Other(format!("zip finish error: {e}")))?;

    Ok(dest_zip.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn diagnostic_bundle_strips_secrets_and_excludes_private_files() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::with_data_dir(dir.path(), None);
        paths.ensure_dirs().unwrap();

        // Populate sensitive files that MUST NOT appear in the bundle.
        fs::write(paths.secrets_file(), r#"{"vnc_password":"SUPER_SECRET_VNC"}"#).unwrap();
        fs::write(paths.ssh_private_key(), "-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET\n-----END OPENSSH PRIVATE KEY-----").unwrap();
        fs::write(paths.fw_cfg_file(), r#"{"agent_token":"FWCFG_SECRET_TOKEN"}"#).unwrap();

        // Populate files that MUST appear sanitized.
        let rt = RuntimeState {
            agent_token: Some("abc123deadbeef9999".into()),
            ..Default::default()
        };
        fs::write(paths.runtime_state_file(), serde_json::to_string(&rt).unwrap()).unwrap();
        append_event(
            &paths,
            "info",
            "agent",
            "called with Authorization: Bearer abc123deadbeef9999 and ?token=xyz987654321",
            serde_json::json!({"agent_token": "abc123deadbeef9999"}),
        )
        .unwrap();

        let dest = dir.path().join("diag.zip");
        export_diagnostic_bundle(&paths, &dest, None).unwrap();

        let file = fs::File::open(&dest).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        let mut names = Vec::new();
        for i in 0..archive.len() {
            let mut entry = archive.by_index(i).unwrap();
            names.push(entry.name().to_string());
            let mut content = String::new();
            entry.read_to_string(&mut content).unwrap();
            assert!(!content.contains("abc123deadbeef9999"));
            assert!(!content.contains("xyz987654321"));
            assert!(!content.contains("SUPER_SECRET_VNC"));
            assert!(!content.contains("FWCFG_SECRET_TOKEN"));
        }
        assert!(!names.iter().any(|n| n.contains("secrets.json")));
        assert!(!names.iter().any(|n| n.contains("id_ed25519")));
        assert!(!names.iter().any(|n| n.contains("fw_cfg.json")));
        assert!(names.contains(&"runtime.json".to_string()));
        assert!(names.contains(&"logs/events.jsonl".to_string()));
    }
}
