use std::path::PathBuf;
use std::process::Command;

use anyhow::{Context, Result, bail};
use clap::{Parser, Subcommand};
use ntscvm_core::arch::{
    AgentTransport, CheckStatus, ExecRequest, ImageTier, PortForwardRule, Protocol, ResetMode,
    VmLifecycle,
};
use ntscvm_core::downloader::{
    ImageManifest, find_images_manifest_for_paths, find_local_tier_image, verify_file_sha256,
};
use ntscvm_core::manager::VmManager;

#[derive(Debug, Parser)]
#[command(
    name = "ntscvm",
    version,
    about = "NtscVM-Cage CLI — local Linux computer networking lab VM"
)]
struct Cli {
    /// Emit machine-readable JSON output
    #[arg(long, global = true)]
    json: bool,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// Run host environment preflight diagnostics (OS build, disk, WebView2, WHPX, SAC/AV)
    Doctor,
    /// Manage layered Debian 13 base/desktop qcow2 images
    Image {
        #[command(subcommand)]
        action: ImageCommands,
    },
    /// Manage VM lifecycle
    Vm {
        #[command(subcommand)]
        action: VmCommands,
    },
    /// Manage dynamic QMP SLIRP port forwarding rules
    Port {
        #[command(subcommand)]
        action: PortCommands,
    },
    /// Open an interactive SSH session into the running VM
    Ssh {
        /// Extra arguments passed to ssh
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        args: Vec<String>,
    },
    /// Execute a non-interactive command inside the VM via ntscvm-agent
    Exec {
        /// Working directory inside guest
        #[arg(long)]
        cwd: Option<String>,
        /// Command timeout in seconds
        #[arg(long, default_value_t = 30)]
        timeout: u64,
        /// Command string and arguments to execute
        #[arg(required = true, trailing_var_arg = true, allow_hyphen_values = true)]
        command: Vec<String>,
    },
    /// Export a sanitized diagnostic zip bundle (strips tokens & secrets)
    Diag {
        /// Output zip file path
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
}

#[derive(Debug, Subcommand)]
enum ImageCommands {
    /// Download an image tier using multi-mirror speed probing, Range resume & SHA-256 verification
    Fetch {
        /// Image tier: base or desktop
        #[arg(long, default_value = "base")]
        tier: String,
        /// Optional path to images-manifest.json
        #[arg(long)]
        manifest: Option<PathBuf>,
    },
    /// Import a local .qcow2 image offline with optional SHA-256 verification
    Import {
        /// Source .qcow2 file path
        path: PathBuf,
        /// Image tier: base or desktop
        #[arg(long, default_value = "base")]
        tier: String,
        /// Optional expected SHA-256 hex digest
        #[arg(long)]
        sha256: Option<String>,
    },
    /// Verify installed images against images-manifest.json
    Verify {
        /// Optional path to images-manifest.json
        #[arg(long)]
        manifest: Option<PathBuf>,
    },
}

#[derive(Debug, Subcommand)]
enum VmCommands {
    /// Start the VM (waits for ntscvm-agent healthz; use --foreground to keep JobObject attached)
    Start {
        /// Stay in foreground with JobObject attached until Ctrl+C
        #[arg(long)]
        foreground: bool,
    },
    /// Gracefully stop the VM via QMP system_powerdown
    Stop,
    /// Show current VM runtime state and live telemetry
    Status,
    /// Reset VM disks (default: system-only preserving /home; --mode system|factory|upgrade-desktop)
    Reset {
        /// Reset mode: system (default), factory, or upgrade-desktop
        #[arg(long)]
        mode: Option<String>,
        /// Wipe both system.qcow2 and home.qcow2
        #[arg(long)]
        factory: bool,
        /// Upgrade system.qcow2 to desktop layer while preserving home.qcow2
        #[arg(long)]
        upgrade_desktop: bool,
    },
}

#[derive(Debug, Subcommand)]
enum PortCommands {
    /// Add a TCP/UDP port forwarding rule (applies live via QMP if VM is running)
    Add {
        #[arg(long, default_value = "tcp")]
        protocol: String,
        #[arg(long, default_value = "127.0.0.1")]
        bind: String,
        #[arg(long)]
        host: u16,
        #[arg(long)]
        guest: u16,
        #[arg(long)]
        name: Option<String>,
        /// Required when binding to 0.0.0.0 (LAN exposure)
        #[arg(long)]
        confirm_lan: bool,
    },
    /// Remove a port forwarding rule by ID
    Rm { id: String },
    /// List configured and auto-detected guest ports
    Ls,
}

fn parse_tier(s: &str) -> Result<ImageTier> {
    match s.to_ascii_lowercase().as_str() {
        "base" => Ok(ImageTier::Base),
        "desktop" => Ok(ImageTier::Desktop),
        other => bail!("unsupported tier `{other}`; expected `base` or `desktop`"),
    }
}

fn parse_protocol(s: &str) -> Result<Protocol> {
    match s.to_ascii_lowercase().as_str() {
        "tcp" => Ok(Protocol::Tcp),
        "udp" => Ok(Protocol::Udp),
        other => bail!("unsupported protocol `{other}`; expected `tcp` or `udp`"),
    }
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let manager = VmManager::discover().context("failed to initialize NtscVM manager")?;

    match cli.command {
        Commands::Doctor => {
            let report = manager.doctor()?;
            if cli.json {
                println!("{}", serde_json::to_string_pretty(&report)?);
            } else {
                println!("NtscVM-Cage Host Environment Doctor");
                println!("===================================");
                for c in &report.checks {
                    let badge = match c.status {
                        CheckStatus::Pass => "[PASS]",
                        CheckStatus::Warn => "[WARN]",
                        CheckStatus::Fail => "[FAIL]",
                    };
                    println!("{badge} {} ({}): {}", c.name, c.id, c.message);
                    if let Some(rem) = &c.remediation {
                        println!("       -> Remediation: {rem}");
                    }
                }
                println!("-----------------------------------");
                println!(
                    "Overall: {} | WHPX: {} | Recommended Accel: {:?}",
                    if report.passed { "READY" } else { "BLOCKED" },
                    if report.whpx_available {
                        "available"
                    } else {
                        "unavailable (TCG fallback)"
                    },
                    report.recommended_accel
                );
            }
        }

        Commands::Image { action } => match action {
            ImageCommands::Fetch { tier, manifest } => {
                let tier = parse_tier(&tier)?;
                let snap = manager
                    .fetch_image(tier, manifest.as_deref(), |p| {
                        if !cli.json {
                            eprintln!(
                                "[{:?}] {} {}/{} bytes ({} B/s)",
                                p.phase,
                                p.mirror_name,
                                p.downloaded_bytes,
                                p.total_bytes,
                                p.speed_bps
                            );
                        }
                    })
                    .await?;
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&snap)?);
                } else {
                    println!("Image `{tier}` ready in {}", snap.storage_dir);
                }
            }
            ImageCommands::Import { path, tier, sha256 } => {
                let tier = parse_tier(&tier)?;
                let snap = manager.import_image(tier, &path, sha256.as_deref())?;
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&snap)?);
                } else {
                    println!("Imported `{tier}` image into {}", snap.storage_dir);
                }
            }
            ImageCommands::Verify { manifest } => {
                let paths = manager.effective_paths()?;
                let manifest_path = manifest
                    .or_else(|| find_images_manifest_for_paths(&paths))
                    .context("images-manifest.json not found")?;
                let parsed = ImageManifest::load_from_file(&manifest_path)?;
                let mut results = Vec::new();
                for img in &parsed.images {
                    let local = find_local_tier_image(&paths, img.variant);
                    let status = match local {
                        None => "missing".to_string(),
                        Some(p) => {
                            if img.sha256.len() == 64 {
                                match verify_file_sha256(&p, &img.sha256) {
                                    Ok(_) => format!("ok ({})", p.display()),
                                    Err(e) => format!("corrupt: {e}"),
                                }
                            } else {
                                format!("present (manifest hash pending): {}", p.display())
                            }
                        }
                    };
                    results.push(serde_json::json!({
                        "id": img.id,
                        "variant": img.variant,
                        "status": status,
                    }));
                }
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&results)?);
                } else {
                    for r in &results {
                        println!("{}: {}", r["id"], r["status"]);
                    }
                }
            }
        },

        Commands::Vm { action } => match action {
            VmCommands::Start { foreground } => {
                let rt = if foreground {
                    manager.start().await?
                } else {
                    manager.start_detached().await?
                };
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&rt.sanitized())?);
                } else {
                    println!(
                        "VM Running (PID {:?}, accel {:?}, SSH 127.0.0.1:{:?}, Agent 127.0.0.1:{:?})",
                        rt.qemu_pid, rt.accel, rt.ssh_port, rt.agent_port
                    );
                }
                if foreground {
                    tokio::signal::ctrl_c().await?;
                    let _ = manager.stop().await;
                }
            }
            VmCommands::Stop => {
                let rt = manager.stop().await?;
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&rt.sanitized())?);
                } else {
                    println!("VM stopped (state: {})", rt.state);
                }
            }
            VmCommands::Status => {
                let rt = manager.status().await?;
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&rt.sanitized())?);
                } else {
                    println!(
                        "State: {} | Tier: {} | Accel: {:?} | PID: {:?} | SSH: {:?} | Agent: {:?}",
                        rt.state, rt.tier, rt.accel, rt.qemu_pid, rt.ssh_port, rt.agent_port
                    );
                }
            }
            VmCommands::Reset {
                mode,
                factory,
                upgrade_desktop,
            } => {
                let mode = if let Some(m) = mode {
                    match m.to_ascii_lowercase().as_str() {
                        "system" | "system_only" | "system-only" => ResetMode::SystemOnly,
                        "factory" | "all" => ResetMode::Factory,
                        "upgrade_desktop" | "upgrade-desktop" | "desktop" => {
                            ResetMode::UpgradeDesktop
                        }
                        other => bail!(
                            "unsupported reset mode `{other}`; expected `system`, `factory`, or `upgrade-desktop`"
                        ),
                    }
                } else if upgrade_desktop {
                    ResetMode::UpgradeDesktop
                } else if factory {
                    ResetMode::Factory
                } else {
                    ResetMode::SystemOnly
                };
                let rt = manager.reset(mode).await?;
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&rt.sanitized())?);
                } else {
                    println!("VM reset complete (mode: {mode:?}, state: {})", rt.state);
                }
            }
        },

        Commands::Port { action } => match action {
            PortCommands::Add {
                protocol,
                bind,
                host,
                guest,
                name,
                confirm_lan,
            } => {
                let proto = parse_protocol(&protocol)?;
                let id = format!("pf-{}-{host}", proto.as_str());
                let rule = PortForwardRule {
                    id: id.clone(),
                    name: name.unwrap_or_else(|| format!("{proto}:{host}->{guest}")),
                    protocol: proto,
                    bind_addr: bind,
                    host_port: host,
                    guest_port: guest,
                    auto_detected: false,
                    enabled: true,
                };
                let rules = manager.add_port_forward(rule, confirm_lan).await?;
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&rules)?);
                } else {
                    println!("Added port forward `{id}` ({} total rules)", rules.len());
                }
            }
            PortCommands::Rm { id } => {
                let rules = manager.remove_port_forward(&id).await?;
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&rules)?);
                } else {
                    println!("Removed port forward `{id}` ({} remaining)", rules.len());
                }
            }
            PortCommands::Ls => {
                let rules = manager.list_port_forwards()?;
                if cli.json {
                    println!("{}", serde_json::to_string_pretty(&rules)?);
                } else if rules.is_empty() {
                    println!("No custom port forwarding rules configured.");
                } else {
                    for r in &rules {
                        println!(
                            "{} [{}] {} {}:{} -> :{} ({})",
                            r.id,
                            if r.enabled { "on" } else { "off" },
                            r.protocol,
                            r.bind_addr,
                            r.host_port,
                            r.guest_port,
                            r.name
                        );
                    }
                }
            }
        },

        Commands::Ssh { args } => {
            let paths = manager.effective_paths()?;
            let ssh_cfg = paths.ssh_config_file();
            if !ssh_cfg.is_file() {
                bail!(
                    "SSH config not found at {}; start the VM first",
                    ssh_cfg.display()
                );
            }
            let status = Command::new("ssh")
                .arg("-F")
                .arg(&ssh_cfg)
                .arg("ntscvm")
                .args(&args)
                .status()
                .context("failed to launch ssh.exe")?;
            if !status.success() {
                std::process::exit(status.code().unwrap_or(1));
            }
        }

        Commands::Exec {
            cwd,
            timeout,
            command,
        } => {
            let client = manager.agent_client()?;
            let resp = client
                .exec(&ExecRequest {
                    command: command.join(" "),
                    cwd,
                    timeout_sec: Some(timeout),
                })
                .await?;
            if cli.json {
                println!("{}", serde_json::to_string_pretty(&resp)?);
            } else {
                print!("{}", resp.stdout);
                eprint!("{}", resp.stderr);
                if resp.exit_code != 0 {
                    std::process::exit(resp.exit_code);
                }
            }
        }

        Commands::Diag { output } => {
            let dest = output.unwrap_or_else(|| {
                let ts = chrono::Utc::now().format("%Y%m%d-%H%M%S");
                PathBuf::from(format!("ntscvm-diag-{ts}.zip"))
            });
            let written = manager.export_diagnostics(&dest)?;
            if cli.json {
                println!("{}", serde_json::json!({ "bundle_path": written }));
            } else {
                println!("Sanitized diagnostic bundle written to: {written}");
            }
        }
    }

    Ok(())
}
