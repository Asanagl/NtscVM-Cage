export type VmState =
  | 'Uninitialized'
  | 'Downloading'
  | 'Stopped'
  | 'Starting'
  | 'Running'
  | 'Stopping'
  | 'Resetting'
  | 'Error';

export type ImageTier = 'base' | 'desktop';
export type AccelMode = 'auto' | 'whpx' | 'tcg';
export type Protocol = 'tcp' | 'udp';
export type DesktopMode = 'none' | 'vnc' | 'rdp';

export type DistroId =
  | 'debian13'
  | 'ubuntu2404'
  | 'centos_stream9'
  | 'fedora42'
  | 'kali';

export type ToolkitId =
  | 'net_core'
  | 'packet_sec'
  | 'web_lab'
  | 'dev_build'
  | 'desktop';

export interface VmInstance {
  id: string;
  name: string;
  distro: DistroId;
  tier: ImageTier;
  toolkits: ToolkitId[];
  vcpus: number;
  memory_mb: number;
  provisioned: boolean;
  legacy_prebuilt: boolean;
  created_at: string;
}

export interface InstallDriveInfo {
  exe_path: string;
  exe_drive: string;
  system_drive: string;
  on_system_drive: boolean;
  storage_drive: string;
}

export interface PortForwardRule {
  id: string;
  name: string;
  protocol: Protocol;
  bind_addr: string;
  host_port: number;
  guest_port: number;
  auto_detected: boolean;
  enabled: boolean;
}

export interface DetectedPort {
  protocol: Protocol;
  port: number;
  process_name: string;
  pid?: number;
  bind_addr?: string;
}

export interface DoctorCheck {
  id: string;
  name: string;
  status: 'pass' | 'warn' | 'fail';
  blocking?: boolean;
  message: string;
  remediation?: string;
}

export interface DoctorReport {
  passed: boolean;
  whpx_available: boolean;
  recommended_accel: AccelMode;
  checks: DoctorCheck[];
  dism_command: string;
  install_drive?: InstallDriveInfo | null;
}

export interface HealthSnapshot {
  ready: boolean;
  cpu_percent: number;
  ram_used_mb: number;
  ram_total_mb: number;
  disk_used_gb: number;
  disk_total_gb: number;
  uptime_secs: number;
  rx_bytes: number;
  tx_bytes: number;
  rx_bps: number;
  tx_bps: number;
  desktop_mode: DesktopMode;
  desktop_running: boolean;
  capture_active: boolean;
  capture_file?: string | null;
  primary_interface?: string;
  distro?: string | null;
  listening_ports: DetectedPort[];
}

export interface VmConfig {
  tier: ImageTier;
  vcpus: number;
  memory_mb: number;
  accel: AccelMode;
  storage_dir: string;
  apt_mirror: string;
  host_proxy_port: number | null;
  port_forwards: PortForwardRule[];
  active_instance_id?: string;
  instances?: VmInstance[];
  import_host_ssh_keys?: boolean;
  custom_ssh_public_keys?: string[];
}

export interface RuntimeState {
  state: VmState;
  instance_id?: string;
  distro?: DistroId;
  tier: ImageTier;
  accel: AccelMode;
  agent_port: number | null;
  agent_token: string | null;
  novnc_port: number | null;
  rdp_port: number | null;
  ssh_port: number | null;
  qmp_port: number | null;
  qemu_pid?: number | null;
  error_message?: string | null;
  provisioning_stage?: string | null;
}

export interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
  size: number;
  modified: string;
}

export interface MirrorProbe {
  name: string;
  url: string;
  latency_ms: number | null;
  selected: boolean;
}

export interface DownloadProgress {
  tier: ImageTier;
  distro?: DistroId | null;
  mirror_name: string;
  downloaded_bytes: number;
  total_bytes: number;
  speed_bps: number;
  phase:
    | 'probing'
    | 'downloading'
    | 'verifying'
    | 'extracting'
    | 'initializing'
    | 'provisioning'
    | 'done'
    | 'error';
  step_index?: number | null;
  step_total?: number | null;
  stage_message?: string | null;
  sha256?: string;
  error?: string;
}

export interface ToolkitStatus {
  id: string;
  name: string;
  installed: boolean;
  packages: string[];
  missing_packages: string[];
}

export interface PackageCatalogResponse {
  distro: string;
  pkg_manager: string;
  toolkits: ToolkitStatus[];
}

export interface PackageInstallResponse {
  exit_code: number;
  installed: string[];
  skipped: string[];
  log: string;
}

export interface DesktopCredentials {
  username: string;
  vnc_password: string;
  rdp_password: string;
}

export interface SshSettingsResult {
  config: VmConfig;
  host_keys: string[];
}

/** Windows host resource usage, used to compare QEMU's footprint against the rest of the OS. */
export interface HostMetrics {
  logical_cores: number;
  cpu_total_percent: number;
  qemu_cpu_percent: number;
  ram_total_mb: number;
  ram_used_mb: number;
  qemu_ram_mb: number;
}

export interface AppSnapshot {
  config: VmConfig;
  runtime: RuntimeState;
  health: HealthSnapshot | null;
  host?: HostMetrics | null;
  install_drive?: InstallDriveInfo | null;
}

export type ThemeMode = 'light' | 'dark';
