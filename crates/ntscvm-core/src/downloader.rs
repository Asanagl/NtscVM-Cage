use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use reqwest::header::{CONTENT_RANGE, RANGE};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::fs::OpenOptions;
use tokio::io::AsyncWriteExt;

use crate::arch::{
    CoreError, CoreResult, DownloadPhase, DownloadProgress, ImageTier, MirrorProbe,
};
use crate::paths::AppPaths;

/// Top-level schema of `images-manifest.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageManifest {
    #[serde(default = "default_schema_v1", alias = "schema_version")]
    pub schema_version: u32,
    #[serde(default)]
    pub channel: String,
    #[serde(default, alias = "updated_at")]
    pub updated_at: String,
    pub images: Vec<ImageManifestEntry>,
}

fn default_schema_v1() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageManifestEntry {
    pub id: String,
    pub variant: ImageTier,
    pub version: String,
    pub filename: String,
    #[serde(default)]
    pub description: String,
    #[serde(default, alias = "backing_file")]
    pub backing_file: Option<String>,
    #[serde(default, alias = "size_bytes")]
    pub size_bytes: u64,
    pub sha256: String,
    #[serde(default)]
    pub mirrors: Vec<MirrorSource>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorSource {
    pub name: String,
    #[serde(default)]
    pub region: String,
    #[serde(default)]
    pub priority: u32,
    pub url: String,
}

/// Readiness snapshot of local base & desktop images (`docs/architecture-contracts.md` §2.5).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImageStatusSnapshot {
    pub base_ready: bool,
    pub desktop_ready: bool,
    pub active_tier: ImageTier,
    pub storage_dir: String,
    pub base_size_bytes: Option<u64>,
    pub desktop_size_bytes: Option<u64>,
}

impl ImageManifest {
    pub fn load_from_file(path: &Path) -> CoreResult<Self> {
        let raw = fs::read_to_string(path)?;
        let manifest: Self = serde_json::from_str(&raw)?;
        Ok(manifest)
    }

    pub fn find_tier(&self, tier: ImageTier) -> Option<&ImageManifestEntry> {
        self.images.iter().find(|img| img.variant == tier)
    }
}

/// Locate `images-manifest.json` using packaged NSIS/MSIX read-only & user-data search order:
/// 1. `NTSCVM_IMAGES_MANIFEST` environment variable
/// 2. `<data_dir>/images-manifest.json`
/// 3. `<exe_dir>/images-manifest.json`
/// 4. `<exe_dir>/resources/images-manifest.json`
/// 5. `<cwd>/images-manifest.json`
/// 6. `<exe_dir>` ancestor directories (dev workspace runs)
pub fn find_images_manifest() -> Option<PathBuf> {
    let data_dir = AppPaths::discover(None).ok().map(|p| p.data_dir().to_path_buf());
    find_images_manifest_inner(data_dir.as_deref())
}

/// Locate `images-manifest.json` using an explicit `AppPaths` data directory.
pub fn find_images_manifest_for_paths(paths: &AppPaths) -> Option<PathBuf> {
    find_images_manifest_inner(Some(paths.data_dir()))
}

fn find_images_manifest_inner(data_dir: Option<&Path>) -> Option<PathBuf> {
    let env_path = std::env::var("NTSCVM_IMAGES_MANIFEST").ok().map(PathBuf::from);
    let exe_path = std::env::current_exe().ok();
    let exe_dir = exe_path.as_deref().and_then(|p| p.parent());
    let cwd = std::env::current_dir().ok();
    resolve_images_manifest(env_path.as_deref(), data_dir, exe_dir, cwd.as_deref())
}

/// Pure, testable manifest path resolver for NSIS, MSIX (`WindowsApps`), and dev layouts.
pub fn resolve_images_manifest(
    env_override: Option<&Path>,
    data_dir: Option<&Path>,
    exe_dir: Option<&Path>,
    cwd: Option<&Path>,
) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(p) = env_override {
        candidates.push(p.to_path_buf());
    }
    if let Some(d) = data_dir {
        candidates.push(d.join("images-manifest.json"));
    }
    if let Some(e) = exe_dir {
        candidates.push(e.join("images-manifest.json"));
        candidates.push(e.join("resources").join("images-manifest.json"));
    }
    if let Some(c) = cwd {
        candidates.push(c.join("images-manifest.json"));
    }
    if let Some(e) = exe_dir {
        for ancestor in e.ancestors().skip(1).take(6) {
            candidates.push(ancestor.join("images-manifest.json"));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

/// Inspect local `images/` directory and return an `ImageStatusSnapshot`.
pub fn get_image_status(paths: &AppPaths, active_tier: ImageTier) -> ImageStatusSnapshot {
    let base_path = find_local_tier_image(paths, ImageTier::Base);
    let desktop_path = find_local_tier_image(paths, ImageTier::Desktop);

    let base_size_bytes = base_path
        .as_ref()
        .and_then(|p| fs::metadata(p).ok())
        .map(|m| m.len());
    let desktop_size_bytes = desktop_path
        .as_ref()
        .and_then(|p| fs::metadata(p).ok())
        .map(|m| m.len());

    ImageStatusSnapshot {
        base_ready: base_size_bytes.is_some(),
        desktop_ready: desktop_size_bytes.is_some(),
        active_tier,
        storage_dir: paths.storage_root().to_string_lossy().into_owned(),
        base_size_bytes,
        desktop_size_bytes,
    }
}

/// Find the installed `.qcow2` file for `tier` inside `<storage_root>/images/`.
///
/// Prefers the exact `entry.filename` listed in `images-manifest.json` (avoiding lexicographic
/// semver misordering like `0.10.0` vs `0.2.0`), falling back to prefix scan when no manifest exists.
pub fn find_local_tier_image(paths: &AppPaths, tier: ImageTier) -> Option<PathBuf> {
    let images_dir = paths.images_dir();
    if !images_dir.is_dir() {
        return None;
    }

    if let Some(manifest_path) = find_images_manifest_for_paths(paths) {
        if let Ok(manifest) = ImageManifest::load_from_file(&manifest_path) {
            if let Some(entry) = manifest.find_tier(tier) {
                let exact = images_dir.join(&entry.filename);
                if exact.is_file() {
                    return Some(exact);
                }
            }
        }
    }

    let prefix = format!("{}-", tier.artifact_id());
    let mut matches: Vec<PathBuf> = fs::read_dir(&images_dir)
        .ok()?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension().and_then(|e| e.to_str()) == Some("qcow2")
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.starts_with(&prefix))
        })
        .collect();
    matches.sort();
    matches.pop()
}

/// Concurrently probe mirrors using HTTP `Range: bytes=0-65535` to measure TTFB latency.
pub async fn probe_mirrors(mirrors: &[MirrorSource], probe_timeout: Duration) -> Vec<MirrorProbe> {
    let client = reqwest::Client::builder()
        .timeout(probe_timeout)
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let mut handles = Vec::with_capacity(mirrors.len());
    for mirror in mirrors {
        let client = client.clone();
        let name = mirror.name.clone();
        let url = mirror.url.clone();
        handles.push(tokio::spawn(async move {
            let started = Instant::now();
            let resp = client.get(&url).header(RANGE, "bytes=0-65535").send().await;
            let latency_ms = match resp {
                Ok(r) if r.status().is_success() || r.status().as_u16() == 206 => {
                    Some(started.elapsed().as_millis().max(1) as u64)
                }
                _ => None,
            };
            MirrorProbe {
                name,
                url,
                latency_ms,
                selected: false,
            }
        }));
    }

    let mut results = Vec::with_capacity(handles.len());
    for h in handles {
        if let Ok(probe) = h.await {
            results.push(probe);
        }
    }

    // Sort reachable mirrors by lowest latency, keeping unreachable ones at the end.
    results.sort_by_key(|p| p.latency_ms.unwrap_or(u64::MAX));
    if let Some(first) = results.first_mut() {
        if first.latency_ms.is_some() {
            first.selected = true;
        }
    }
    results
}

/// Download an image artifact using concurrent mirror probing, `.part` HTTP Range resume,
/// mirror failover, streaming SHA-256 verification, and atomic rename.
pub async fn download_image<F>(
    paths: &AppPaths,
    entry: &ImageManifestEntry,
    mut on_progress: F,
) -> CoreResult<PathBuf>
where
    F: FnMut(DownloadProgress) + Send,
{
    paths.ensure_dirs()?;
    if !is_real_sha256(&entry.sha256) {
        return Err(CoreError::DownloadError(format!(
            "manifest entry `{}` is missing a valid 64-char SHA-256 digest (got `{}`)",
            entry.id, entry.sha256
        )));
    }

    let final_path = paths.images_dir().join(&entry.filename);
    let part_path = paths.downloads_dir().join(format!("{}.part", entry.filename));

    // If final image already exists and matches expected SHA-256, short-circuit.
    if final_path.is_file() {
        let check_path = final_path.clone();
        let expected = entry.sha256.clone();
        let verified = tokio::task::spawn_blocking(move || verify_file_sha256(&check_path, &expected))
            .await
            .map_err(|e| CoreError::DownloadError(format!("hash task failed: {e}")))?;
        if verified.is_ok() {
            let size = fs::metadata(&final_path)?.len();
            on_progress(DownloadProgress {
                tier: entry.variant,
                mirror_name: "local-cache".into(),
                downloaded_bytes: size,
                total_bytes: size,
                speed_bps: 0,
                phase: DownloadPhase::Done,
                sha256: Some(entry.sha256.clone()),
                error: None,
            });
            return Ok(final_path);
        }
    }

    if entry.mirrors.is_empty() {
        return Err(CoreError::DownloadError(format!(
            "no mirrors configured for {}",
            entry.id
        )));
    }

    on_progress(DownloadProgress {
        tier: entry.variant,
        mirror_name: String::new(),
        downloaded_bytes: 0,
        total_bytes: entry.size_bytes,
        speed_bps: 0,
        phase: DownloadPhase::Probing,
        sha256: None,
        error: None,
    });

    let probes = probe_mirrors(&entry.mirrors, Duration::from_secs(5)).await;
    // Try reachable mirrors first (sorted by latency), then any remaining mirrors as fallback.
    let ordered_mirrors: Vec<MirrorSource> = probes
        .into_iter()
        .map(|p| MirrorSource {
            name: p.name,
            region: String::new(),
            priority: 0,
            url: p.url,
        })
        .collect();

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| CoreError::DownloadError(e.to_string()))?;

    let mut last_error: Option<CoreError> = None;

    for mirror in ordered_mirrors {
        match download_from_single_mirror(
            &client,
            &mirror,
            &part_path,
            entry,
            &mut on_progress,
        )
        .await
        {
            Ok(()) => {
                on_progress(DownloadProgress {
                    tier: entry.variant,
                    mirror_name: mirror.name.clone(),
                    downloaded_bytes: fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0),
                    total_bytes: entry.size_bytes,
                    speed_bps: 0,
                    phase: DownloadPhase::Verifying,
                    sha256: None,
                    error: None,
                });

                let hash_path = part_path.clone();
                let actual_sha = tokio::task::spawn_blocking(move || compute_file_sha256(&hash_path))
                    .await
                    .map_err(|e| CoreError::DownloadError(format!("hash task failed: {e}")))??;

                if !actual_sha.eq_ignore_ascii_case(&entry.sha256) {
                    let _ = fs::remove_file(&part_path);
                    let err = CoreError::HashMismatch {
                        artifact: entry.filename.clone(),
                        expected: entry.sha256.clone(),
                        actual: actual_sha,
                    };
                    // Fail over to the next mirror rather than aborting immediately on a corrupt proxy.
                    last_error = Some(err);
                    continue;
                }

                // Atomic move into images/
                if final_path.exists() {
                    let _ = fs::remove_file(&final_path);
                }
                if fs::rename(&part_path, &final_path).is_err() {
                    // Fallback across volumes
                    let src = part_path.clone();
                    let dst = final_path.clone();
                    tokio::task::spawn_blocking(move || -> std::io::Result<()> {
                        fs::copy(&src, &dst)?;
                        let _ = fs::remove_file(&src);
                        Ok(())
                    })
                    .await
                    .map_err(|e| CoreError::DownloadError(format!("copy task failed: {e}")))??;
                }

                let final_size = fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0);
                on_progress(DownloadProgress {
                    tier: entry.variant,
                    mirror_name: mirror.name,
                    downloaded_bytes: final_size,
                    total_bytes: final_size,
                    speed_bps: 0,
                    phase: DownloadPhase::Done,
                    sha256: Some(actual_sha),
                    error: None,
                });
                return Ok(final_path);
            }
            Err(err) => {
                last_error = Some(err);
                continue;
            }
        }
    }

    let final_err = last_error.unwrap_or_else(|| {
        CoreError::DownloadError(format!("all mirrors failed for {}", entry.id))
    });
    on_progress(DownloadProgress {
        tier: entry.variant,
        mirror_name: String::new(),
        downloaded_bytes: 0,
        total_bytes: entry.size_bytes,
        speed_bps: 0,
        phase: DownloadPhase::Error,
        sha256: None,
        error: Some(final_err.to_string()),
    });
    Err(final_err)
}

async fn download_from_single_mirror<F>(
    client: &reqwest::Client,
    mirror: &MirrorSource,
    part_path: &Path,
    entry: &ImageManifestEntry,
    on_progress: &mut F,
) -> CoreResult<()>
where
    F: FnMut(DownloadProgress) + Send,
{
    let existing_len = fs::metadata(part_path).map(|m| m.len()).unwrap_or(0);
    let mut req = client.get(&mirror.url);
    if existing_len > 0 {
        req = req.header(RANGE, format!("bytes={existing_len}-"));
    }

    let resp = req
        .send()
        .await
        .map_err(|e| CoreError::DownloadError(format!("mirror `{}` request failed: {e}", mirror.name)))?;

    let status = resp.status();
    if status.as_u16() == 416 && existing_len > 0 {
        // Server indicates `.part` is already at or beyond EOF; let caller verify SHA-256.
        return Ok(());
    }
    if !status.is_success() && status.as_u16() != 206 {
        return Err(CoreError::DownloadError(format!(
            "mirror `{}` returned HTTP {}",
            mirror.name, status
        )));
    }

    let (mut file, mut downloaded, total_bytes) = if status.as_u16() == 206 && existing_len > 0 {
        // Verify Content-Range starts at `existing_len` to prevent appending misaligned chunks.
        let expected_prefix = format!("bytes {existing_len}-");
        let range_ok = resp
            .headers()
            .get(CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .is_some_and(|s| s.trim().starts_with(&expected_prefix));
        if !range_ok {
            let _ = fs::remove_file(part_path);
            return Err(CoreError::DownloadError(format!(
                "mirror `{}` returned HTTP 206 with mismatched Content-Range (expected prefix `{expected_prefix}`)",
                mirror.name
            )));
        }

        let content_len = resp.content_length().unwrap_or(0);
        let total = if content_len > 0 {
            existing_len + content_len
        } else {
            entry.size_bytes
        };
        let f = OpenOptions::new()
            .create(true)
            .append(true)
            .open(part_path)
            .await?;
        (f, existing_len, total)
    } else {
        let total = resp.content_length().unwrap_or(entry.size_bytes);
        let f = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(part_path)
            .await?;
        (f, 0u64, total)
    };

    let started = Instant::now();
    let initial_bytes = downloaded;
    let mut stream = resp.bytes_stream();

    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| {
            CoreError::DownloadError(format!("mirror `{}` stream error: {e}", mirror.name))
        })?;
        file.write_all(&bytes).await?;
        downloaded += bytes.len() as u64;

        let elapsed = started.elapsed().as_secs_f64().max(0.001);
        let speed_bps = ((downloaded - initial_bytes) as f64 / elapsed) as u64;
        on_progress(DownloadProgress {
            tier: entry.variant,
            mirror_name: mirror.name.clone(),
            downloaded_bytes: downloaded,
            total_bytes,
            speed_bps,
            phase: DownloadPhase::Downloading,
            sha256: None,
            error: None,
        });
    }

    file.flush().await?;
    Ok(())
}

/// Offline import of a local `.qcow2` file into `<storage_root>/images/` with streaming SHA-256 verification.
pub fn import_local_image(
    paths: &AppPaths,
    source_path: &Path,
    target_filename: &str,
    expected_sha256: Option<&str>,
) -> CoreResult<(PathBuf, String)> {
    paths.ensure_dirs()?;
    if !source_path.is_file() {
        return Err(CoreError::DiskImageError(format!(
            "local image not found: {}",
            source_path.display()
        )));
    }

    let part_path = paths
        .downloads_dir()
        .join(format!("{target_filename}.import.part"));
    let final_path = paths.images_dir().join(target_filename);

    let mut reader = fs::File::open(source_path)?;
    let mut writer = fs::File::create(&part_path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];

    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        std::io::Write::write_all(&mut writer, &buf[..n])?;
    }
    std::io::Write::flush(&mut writer)?;
    drop(writer);

    let actual_sha = hex::encode(hasher.finalize());
    if let Some(expected) = expected_sha256 {
        if is_real_sha256(expected) && !actual_sha.eq_ignore_ascii_case(expected) {
            let _ = fs::remove_file(&part_path);
            return Err(CoreError::HashMismatch {
                artifact: target_filename.to_string(),
                expected: expected.to_string(),
                actual: actual_sha,
            });
        }
    }

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    if fs::rename(&part_path, &final_path).is_err() {
        fs::copy(&part_path, &final_path)?;
        let _ = fs::remove_file(&part_path);
    }

    Ok((final_path, actual_sha))
}

/// Compute lowercase hex SHA-256 of a file using streaming reads.
pub fn compute_file_sha256(path: &Path) -> CoreResult<String> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = file.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex::encode(hasher.finalize()))
}

/// Verify that `path` matches `expected_hex` (case-insensitive).
pub fn verify_file_sha256(path: &Path, expected_hex: &str) -> CoreResult<String> {
    let actual = compute_file_sha256(path)?;
    if !actual.eq_ignore_ascii_case(expected_hex) {
        return Err(CoreError::HashMismatch {
            artifact: path.display().to_string(),
            expected: expected_hex.to_string(),
            actual,
        });
    }
    Ok(actual)
}

pub fn is_real_sha256(s: &str) -> bool {
    s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// Spawn a minimal HTTP/1.1 mock server supporting Range requests and optional failure mode.
    async fn spawn_mock_http_server(
        payload: Vec<u8>,
        fail_with_500: bool,
    ) -> (String, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let url = format!("http://{addr}/image.qcow2");

        let handle = tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let data = payload.clone();
                tokio::spawn(async move {
                    let mut req_buf = vec![0u8; 4096];
                    let n = stream.read(&mut req_buf).await.unwrap_or(0);
                    if n == 0 {
                        return;
                    }
                    let req_str = String::from_utf8_lossy(&req_buf[..n]);

                    if fail_with_500 {
                        let _ = stream
                            .write_all(b"HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                            .await;
                        return;
                    }

                    // Parse optional Range: bytes=start-end
                    let mut range: Option<(usize, Option<usize>)> = None;
                    for line in req_str.lines() {
                        if let Some(val) = line
                            .strip_prefix("Range: bytes=")
                            .or_else(|| line.strip_prefix("range: bytes="))
                        {
                            let parts: Vec<&str> = val.trim().split('-').collect();
                            if let Ok(start) = parts[0].parse::<usize>() {
                                let end = parts.get(1).and_then(|s| s.parse::<usize>().ok());
                                range = Some((start, end));
                            }
                        }
                    }

                    if let Some((start, end_opt)) = range {
                        if start >= data.len() {
                            let _ = stream
                                .write_all(b"HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                                .await;
                            return;
                        }
                        let end = end_opt.map(|e| e.min(data.len() - 1)).unwrap_or(data.len() - 1);
                        let slice = &data[start..=end];
                        let header = format!(
                            "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nConnection: close\r\n\r\n",
                            slice.len(),
                            start,
                            end,
                            data.len()
                        );
                        let _ = stream.write_all(header.as_bytes()).await;
                        let _ = stream.write_all(slice).await;
                    } else {
                        let header = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            data.len()
                        );
                        let _ = stream.write_all(header.as_bytes()).await;
                        let _ = stream.write_all(&data).await;
                    }
                });
            }
        });

        (url, handle)
    }

    #[tokio::test]
    async fn mirror_failover_and_range_resume_with_sha256_verify() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::with_data_dir(dir.path(), None);
        paths.ensure_dirs().unwrap();

        let payload: Vec<u8> = (0u32..32768).map(|i| (i % 251) as u8).collect();
        let expected_sha = hex::encode(Sha256::digest(&payload));

        let (bad_url, bad_srv) = spawn_mock_http_server(payload.clone(), true).await;
        let (good_url, good_srv) = spawn_mock_http_server(payload.clone(), false).await;

        let entry = ImageManifestEntry {
            id: "debian13-base".into(),
            variant: ImageTier::Base,
            version: "0.1.0".into(),
            filename: "debian13-base-0.1.0.qcow2".into(),
            description: "test".into(),
            backing_file: None,
            size_bytes: payload.len() as u64,
            sha256: expected_sha.clone(),
            mirrors: vec![
                MirrorSource {
                    name: "broken-mirror".into(),
                    region: "test".into(),
                    priority: 1,
                    url: bad_url,
                },
                MirrorSource {
                    name: "healthy-mirror".into(),
                    region: "test".into(),
                    priority: 2,
                    url: good_url,
                },
            ],
        };

        // Pre-seed half of the `.part` file to verify HTTP Range 206 resume!
        let part_path = paths
            .downloads_dir()
            .join(format!("{}.part", entry.filename));
        fs::write(&part_path, &payload[..16384]).unwrap();

        let mut saw_done = false;
        let final_path = download_image(&paths, &entry, |p| {
            if p.phase == DownloadPhase::Done {
                saw_done = true;
            }
        })
        .await
        .expect("download should fail over to healthy mirror and resume .part");

        assert!(saw_done);
        assert!(final_path.is_file());
        assert!(!part_path.exists());
        assert_eq!(fs::read(&final_path).unwrap(), payload);

        bad_srv.abort();
        good_srv.abort();
    }

    #[tokio::test]
    async fn bad_sha256_hash_is_rejected_and_part_cleaned() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::with_data_dir(dir.path(), None);
        paths.ensure_dirs().unwrap();

        let payload = b"corrupted qcow2 payload bytes".to_vec();
        let (url, srv) = spawn_mock_http_server(payload.clone(), false).await;

        let entry = ImageManifestEntry {
            id: "debian13-base".into(),
            variant: ImageTier::Base,
            version: "0.1.0".into(),
            filename: "debian13-base-bad.qcow2".into(),
            description: "test".into(),
            backing_file: None,
            size_bytes: payload.len() as u64,
            sha256: "0".repeat(64),
            mirrors: vec![MirrorSource {
                name: "mock".into(),
                region: "test".into(),
                priority: 1,
                url,
            }],
        };

        let err = download_image(&paths, &entry, |_| {}).await.unwrap_err();
        assert!(matches!(err, CoreError::HashMismatch { .. }));
        assert!(!paths.images_dir().join(&entry.filename).exists());
        assert!(
            !paths
                .downloads_dir()
                .join(format!("{}.part", entry.filename))
                .exists()
        );

        srv.abort();
    }

    #[tokio::test]
    async fn corrupt_mirror_fails_over_to_healthy_mirror() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::with_data_dir(dir.path(), None);
        paths.ensure_dirs().unwrap();

        let good_payload = b"valid-qcow2-image-bytes-for-failover-test".to_vec();
        let expected_sha = hex::encode(Sha256::digest(&good_payload));
        let corrupt_payload = b"<html>proxy interstitial error</html>".to_vec();

        let (corrupt_url, corrupt_srv) = spawn_mock_http_server(corrupt_payload, false).await;
        let (good_url, good_srv) = spawn_mock_http_server(good_payload.clone(), false).await;

        let entry = ImageManifestEntry {
            id: "debian13-base".into(),
            variant: ImageTier::Base,
            version: "0.1.0".into(),
            filename: "debian13-base-failover.qcow2".into(),
            description: "test".into(),
            backing_file: None,
            size_bytes: good_payload.len() as u64,
            sha256: expected_sha,
            mirrors: vec![
                MirrorSource {
                    name: "corrupt-proxy".into(),
                    region: "cn".into(),
                    priority: 1,
                    url: corrupt_url,
                },
                MirrorSource {
                    name: "origin".into(),
                    region: "global".into(),
                    priority: 2,
                    url: good_url,
                },
            ],
        };

        let dst = download_image(&paths, &entry, |_| {})
            .await
            .expect("should fail over past corrupt mirror to origin");
        assert_eq!(fs::read(dst).unwrap(), good_payload);

        corrupt_srv.abort();
        good_srv.abort();
    }

    #[test]
    fn offline_local_image_import_verifies_sha256() {
        let dir = tempfile::tempdir().unwrap();
        let paths = AppPaths::with_data_dir(dir.path(), None);
        let src = dir.path().join("offline.qcow2");
        let bytes = b"offline-qcow2-content-12345";
        fs::write(&src, bytes).unwrap();
        let good_sha = hex::encode(Sha256::digest(bytes));

        // Bad hash rejected
        let bad = import_local_image(&paths, &src, "debian13-base-0.1.0.qcow2", Some(&"f".repeat(64)));
        assert!(matches!(bad, Err(CoreError::HashMismatch { .. })));

        // Good hash imported
        let (dst, actual) =
            import_local_image(&paths, &src, "debian13-base-0.1.0.qcow2", Some(&good_sha)).unwrap();
        assert_eq!(actual, good_sha);
        assert_eq!(fs::read(dst).unwrap(), bytes);
    }

    #[test]
    fn resolve_images_manifest_prefers_data_dir_then_exe_resources() {
        let dir = tempfile::tempdir().unwrap();
        let data_dir = dir.path().join("data");
        let exe_dir = dir.path().join("WindowsApps").join("NtscVM");
        let resources_dir = exe_dir.join("resources");
        let cwd_dir = dir.path().join("cwd");
        fs::create_dir_all(&data_dir).unwrap();
        fs::create_dir_all(&resources_dir).unwrap();
        fs::create_dir_all(&cwd_dir).unwrap();

        let resources_manifest = resources_dir.join("images-manifest.json");
        let cwd_manifest = cwd_dir.join("images-manifest.json");
        fs::write(&resources_manifest, "{}").unwrap();
        fs::write(&cwd_manifest, "{}").unwrap();

        // 1. When data_dir has no manifest, resolves <exe_dir>/resources/images-manifest.json before <cwd>
        let found = resolve_images_manifest(
            None,
            Some(&data_dir),
            Some(&exe_dir),
            Some(&cwd_dir),
        );
        assert_eq!(found.as_deref(), Some(resources_manifest.as_path()));

        // 2. When <data_dir>/images-manifest.json exists, it takes precedence over <exe_dir>/resources/
        let data_manifest = data_dir.join("images-manifest.json");
        fs::write(&data_manifest, "{}").unwrap();
        let found2 = resolve_images_manifest(
            None,
            Some(&data_dir),
            Some(&exe_dir),
            Some(&cwd_dir),
        );
        assert_eq!(found2.as_deref(), Some(data_manifest.as_path()));
    }
}
