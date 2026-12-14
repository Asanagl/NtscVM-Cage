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
export type AccelMode = 'whpx' | 'tcg';
export type Protocol = 'tcp' | 'udp';
export type DesktopMode = 'none' | 'vnc' | 'rdp';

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
  message: string;
  remediation?: string;
}

export interface DoctorReport {
  passed: boolean;
  whpx_available: boolean;
  recommended_accel: AccelMode;
  checks: DoctorCheck[];
  dism_command: string;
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
}

export interface RuntimeState {
  state: VmState;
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
  mirror_name: string;
  downloaded_bytes: number;
  total_bytes: number;
  speed_bps: number;
  phase: 'probing' | 'downloading' | 'verifying' | 'initializing' | 'done' | 'error';
  sha256?: string;
  error?: string;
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
}

export type ThemeMode = 'light' | 'dark';
