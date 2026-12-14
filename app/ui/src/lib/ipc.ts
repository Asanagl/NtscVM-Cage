import type {
  AppSnapshot,
  DesktopMode,
  DoctorReport,
  DownloadProgress,
  FileEntry,
  HealthSnapshot,
  HostMetrics,
  ImageTier,
  MirrorProbe,
  PortForwardRule,
  Protocol,
  RuntimeState,
  VmConfig,
} from './types';

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

// ---------- Realistic Mock State for standalone Vite & Vitest ----------

const DISM_WHPX_CMD =
  'dism /online /enable-feature /featurename:HypervisorPlatform /all /norestart';

let mockConfig: VmConfig = {
  tier: 'base',
  vcpus: 2,
  memory_mb: 1536,
  accel: 'whpx',
  storage_dir: 'C:\\Users\\Student\\.ntscvm-cage',
  apt_mirror: 'https://mirrors.ustc.edu.cn/debian',
  host_proxy_port: null,
  port_forwards: [
    {
      id: 'pf-http-8080',
      name: 'Nginx Lab',
      protocol: 'tcp',
      bind_addr: '127.0.0.1',
      host_port: 8080,
      guest_port: 80,
      auto_detected: false,
      enabled: true,
    },
    {
      id: 'pf-ssh-2222',
      name: 'OpenSSH',
      protocol: 'tcp',
      bind_addr: '127.0.0.1',
      host_port: 2222,
      guest_port: 22,
      auto_detected: false,
      enabled: true,
    },
  ],
};

let mockRuntime: RuntimeState = {
  state: 'Running',
  tier: 'base',
  accel: 'whpx',
  agent_port: 17700,
  agent_token: 'mock-dev-token-ntscvm',
  novnc_port: 16080,
  rdp_port: 13389,
  ssh_port: 2222,
  qmp_port: 14444,
  qemu_pid: 4812,
  error_message: null,
};

// Windows host comparison mock: "OS & other apps" baseline drifts slightly, QEMU share
// tracks the guest's CPU/RAM while Running and drops to zero when Stopped.
const MOCK_HOST_CORES = 16;
const MOCK_HOST_RAM_MB = 32_768;
let mockHostOverride: Partial<HostMetrics> | null = null;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function buildMockHostMetrics(): HostMetrics {
  const running = mockRuntime.state === 'Running';
  const otherCpu = 18 + Math.random() * 8;
  const otherRamMb = Math.round(10_400 + Math.random() * 400);
  // Guest CPU% is relative to its vCPUs; scale onto the host's logical cores + emulator overhead.
  const qemuCpu = running
    ? Math.min(100, (mockHealth.cpu_percent * mockConfig.vcpus) / MOCK_HOST_CORES + 0.8)
    : 0;
  const qemuRamMb = running
    ? Math.min(mockConfig.memory_mb + 256, mockHealth.ram_used_mb + 380)
    : 0;
  const base: HostMetrics = {
    logical_cores: MOCK_HOST_CORES,
    cpu_total_percent: round1(Math.min(100, otherCpu + qemuCpu)),
    qemu_cpu_percent: round1(qemuCpu),
    ram_total_mb: MOCK_HOST_RAM_MB,
    ram_used_mb: Math.min(MOCK_HOST_RAM_MB, otherRamMb + qemuRamMb),
    qemu_ram_mb: qemuRamMb,
  };
  return mockHostOverride ? { ...base, ...mockHostOverride } : base;
}

let mockHealth: HealthSnapshot = {
  ready: true,
  cpu_percent: 14.2,
  ram_used_mb: 412,
  ram_total_mb: 1536,
  disk_used_gb: 2.4,
  disk_total_gb: 32.0,
  uptime_secs: 1842,
  rx_bytes: 18_420_000,
  tx_bytes: 4_120_000,
  rx_bps: 128_400,
  tx_bps: 34_200,
  desktop_mode: 'none',
  desktop_running: false,
  capture_active: false,
  capture_file: null,
  listening_ports: [
    { protocol: 'tcp', port: 22, process_name: 'sshd', pid: 412, bind_addr: '0.0.0.0' },
    { protocol: 'tcp', port: 80, process_name: 'nginx', pid: 618, bind_addr: '0.0.0.0' },
    { protocol: 'tcp', port: 8000, process_name: 'python3', pid: 1094, bind_addr: '0.0.0.0' },
    { protocol: 'udp', port: 5353, process_name: 'dnsmasq', pid: 722, bind_addr: '0.0.0.0' },
  ],
};

const mockFilesMap: Record<string, FileEntry[]> = {
  '/home/ntsc': [
    { name: 'captures', path: '/home/ntsc/captures', is_dir: true, size: 4096, modified: '2026-12-07 19:20' },
    { name: 'scripts', path: '/home/ntsc/scripts', is_dir: true, size: 4096, modified: '2026-12-07 18:10' },
    { name: 'http_lab.py', path: '/home/ntsc/http_lab.py', is_dir: false, size: 1420, modified: '2026-12-07 20:02' },
    { name: 'notes.md', path: '/home/ntsc/notes.md', is_dir: false, size: 842, modified: '2026-12-07 19:55' },
  ],
  '/home/ntsc/captures': [
    { name: 'tcp-handshake.pcapng', path: '/home/ntsc/captures/tcp-handshake.pcapng', is_dir: false, size: 245760, modified: '2026-12-07 20:15' },
    { name: 'dns-trace.pcapng', path: '/home/ntsc/captures/dns-trace.pcapng', is_dir: false, size: 61440, modified: '2026-12-07 20:05' },
  ],
  '/home/ntsc/scripts': [
    { name: 'netns_router.sh', path: '/home/ntsc/scripts/netns_router.sh', is_dir: false, size: 2048, modified: '2026-12-07 18:12' },
  ],
};

export function resetMockState(overrides?: Partial<{ config: Partial<VmConfig>; runtime: Partial<RuntimeState>; health: Partial<HealthSnapshot>; host: Partial<HostMetrics> | null }>) {
  mockHostOverride = overrides?.host ?? null;
  mockConfig = {
    tier: 'base',
    vcpus: 2,
    memory_mb: 1536,
    accel: 'whpx',
    storage_dir: 'C:\\Users\\Student\\.ntscvm-cage',
    apt_mirror: 'https://mirrors.ustc.edu.cn/debian',
    host_proxy_port: null,
    port_forwards: [
      {
        id: 'pf-http-8080',
        name: 'Nginx Lab',
        protocol: 'tcp',
        bind_addr: '127.0.0.1',
        host_port: 8080,
        guest_port: 80,
        auto_detected: false,
        enabled: true,
      },
      {
        id: 'pf-ssh-2222',
        name: 'OpenSSH',
        protocol: 'tcp',
        bind_addr: '127.0.0.1',
        host_port: 2222,
        guest_port: 22,
        auto_detected: false,
        enabled: true,
      },
    ],
    ...overrides?.config,
  };
  mockRuntime = {
    state: 'Running',
    tier: mockConfig.tier,
    accel: mockConfig.accel,
    agent_port: 17700,
    agent_token: 'mock-dev-token-ntscvm',
    novnc_port: 16080,
    rdp_port: 13389,
    ssh_port: 2222,
    qmp_port: 14444,
    qemu_pid: 4812,
    error_message: null,
    ...overrides?.runtime,
  };
  mockHealth = {
    ready: true,
    cpu_percent: 14.2,
    ram_used_mb: 412,
    ram_total_mb: mockConfig.memory_mb,
    disk_used_gb: 2.4,
    disk_total_gb: 32.0,
    uptime_secs: 1842,
    rx_bytes: 18_420_000,
    tx_bytes: 4_120_000,
    rx_bps: 128_400,
    tx_bps: 34_200,
    desktop_mode: 'none',
    desktop_running: false,
    capture_active: false,
    capture_file: null,
    listening_ports: [
      { protocol: 'tcp', port: 22, process_name: 'sshd', pid: 412, bind_addr: '0.0.0.0' },
      { protocol: 'tcp', port: 80, process_name: 'nginx', pid: 618, bind_addr: '0.0.0.0' },
      { protocol: 'tcp', port: 8000, process_name: 'python3', pid: 1094, bind_addr: '0.0.0.0' },
      { protocol: 'udp', port: 5353, process_name: 'dnsmasq', pid: 722, bind_addr: '0.0.0.0' },
    ],
    ...overrides?.health,
  };
}

// ---------- Typed IPC API ----------

export const ipc = {
  async runDoctor(): Promise<DoctorReport> {
    if (isTauriRuntime()) {
      return tauriInvoke<DoctorReport>('cmd_doctor');
    }
    return {
      passed: true,
      whpx_available: true,
      recommended_accel: 'whpx',
      dism_command: DISM_WHPX_CMD,
      checks: [
        { id: 'os', name: 'Windows OS Version (x64)', status: 'pass', message: 'Windows 11 24H2 (Build 26100) x64' },
        { id: 'disk', name: 'Available Disk Space', status: 'pass', message: '64.2 GB free (>= 8 GB recommended)' },
        { id: 'webview2', name: 'WebView2 Runtime', status: 'pass', message: 'Edge WebView2 131.x detected' },
        { id: 'whpx', name: 'WHPX Hardware Virtualization', status: 'pass', message: 'Windows Hypervisor Platform enabled' },
        { id: 'qemu', name: 'Bundled QEMU Runtime & SAC Check', status: 'pass', message: 'qemu-system-x86_64.exe verified (SHA-256 OK)' },
      ],
    };
  },

  async getSnapshot(): Promise<AppSnapshot> {
    if (isTauriRuntime()) {
      return tauriInvoke<AppSnapshot>('cmd_get_snapshot');
    }
    if (mockRuntime.state === 'Running') {
      mockHealth = {
        ...mockHealth,
        cpu_percent: Number((10 + Math.random() * 14).toFixed(1)),
        rx_bps: Math.round(80_000 + Math.random() * 160_000),
        tx_bps: Math.round(20_000 + Math.random() * 60_000),
        uptime_secs: mockHealth.uptime_secs + 2,
      };
    }
    return {
      config: { ...mockConfig, port_forwards: [...mockConfig.port_forwards] },
      runtime: { ...mockRuntime, qemu_pid: mockRuntime.state === 'Running' ? mockRuntime.qemu_pid ?? 4812 : null },
      health: mockRuntime.state === 'Running' ? { ...mockHealth } : null,
      host: buildMockHostMetrics(),
    };
  },

  async probeMirrors(tier: ImageTier): Promise<MirrorProbe[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<MirrorProbe[]>('cmd_probe_mirrors', { tier });
    }
    return [
      { name: 'USTC Mirror (中国科学技术大学)', url: `https://mirrors.ustc.edu.cn/ntscvm/debian13-${tier}.qcow2`, latency_ms: 28, selected: true },
      { name: 'NJU Mirror (南京大学)', url: `https://mirrors.nju.edu.cn/ntscvm/debian13-${tier}.qcow2`, latency_ms: 41, selected: false },
      { name: 'GitHub Releases (Official)', url: `https://github.com/ntscvm/cage/releases/download/v0.1.1/debian13-${tier}.qcow2`, latency_ms: 196, selected: false },
    ];
  },

  async downloadImage(
    tier: ImageTier,
    onProgress?: (p: DownloadProgress) => void
  ): Promise<{ sha256: string }> {
    if (isTauriRuntime()) {
      let unlisten: (() => void) | undefined;
      if (onProgress) {
        const { listen } = await import('@tauri-apps/api/event');
        unlisten = await listen<DownloadProgress>('ntscvm://download-progress', (evt) => {
          onProgress(evt.payload);
        });
      }
      try {
        return await tauriInvoke<{ sha256: string }>('cmd_download_image', { tier });
      } finally {
        unlisten?.();
      }
    }
    const total = tier === 'desktop' ? 1_120_000_000 : 395_000_000;
    const sha256 =
      tier === 'desktop'
        ? 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
        : '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
    const steps = [0.25, 0.55, 0.85, 1.0];
    for (const frac of steps) {
      onProgress?.({
        tier,
        mirror_name: 'USTC Mirror (中国科学技术大学)',
        downloaded_bytes: Math.round(total * frac),
        total_bytes: total,
        speed_bps: 48_500_000,
        phase: frac < 1 ? 'downloading' : 'verifying',
      });
      await new Promise((r) => setTimeout(r, 120));
    }
    onProgress?.({
      tier,
      mirror_name: 'USTC Mirror (中国科学技术大学)',
      downloaded_bytes: total,
      total_bytes: total,
      speed_bps: 0,
      phase: 'done',
      sha256,
    });
    mockConfig.tier = tier;
    mockRuntime.tier = tier;
    if (mockRuntime.state === 'Uninitialized') {
      mockRuntime.state = 'Stopped';
    }
    return { sha256 };
  },

  async importLocalImage(tier: ImageTier, filePath: string): Promise<{ sha256: string }> {
    if (isTauriRuntime()) {
      return tauriInvoke<{ sha256: string }>('cmd_import_image', { tier, filePath });
    }
    if (!filePath.trim().endsWith('.qcow2')) {
      throw new Error('Selected file must be a valid .qcow2 image');
    }
    mockConfig.tier = tier;
    mockRuntime.tier = tier;
    if (mockRuntime.state === 'Uninitialized') {
      mockRuntime.state = 'Stopped';
    }
    return { sha256: 'a1b2c3d4e5f60718293a4b5c6d7e8f90123456789abcdef0123456789abcdef0' };
  },

  async startVm(): Promise<RuntimeState> {
    if (isTauriRuntime()) {
      return tauriInvoke<RuntimeState>('cmd_vm_start');
    }
    mockRuntime = { ...mockRuntime, state: 'Running', error_message: null };
    return { ...mockRuntime };
  },

  async stopVm(): Promise<RuntimeState> {
    if (isTauriRuntime()) {
      return tauriInvoke<RuntimeState>('cmd_vm_stop');
    }
    mockRuntime = { ...mockRuntime, state: 'Stopped' };
    mockHealth = { ...mockHealth, desktop_running: false, desktop_mode: 'none', capture_active: false };
    return { ...mockRuntime };
  },

  async restartVm(): Promise<RuntimeState> {
    if (isTauriRuntime()) {
      return tauriInvoke<RuntimeState>('cmd_vm_restart');
    }
    mockRuntime = { ...mockRuntime, state: 'Running' };
    mockHealth = { ...mockHealth, uptime_secs: 1 };
    return { ...mockRuntime };
  },

  async resetSystem(): Promise<RuntimeState> {
    if (isTauriRuntime()) {
      return tauriInvoke<RuntimeState>('cmd_vm_reset_system');
    }
    mockRuntime = { ...mockRuntime, state: 'Stopped' };
    return { ...mockRuntime };
  },

  async factoryReset(): Promise<RuntimeState> {
    if (isTauriRuntime()) {
      return tauriInvoke<RuntimeState>('cmd_vm_factory_reset');
    }
    mockRuntime = { ...mockRuntime, state: 'Stopped' };
    return { ...mockRuntime };
  },

  async upgradeToDesktop(
    onProgress?: (p: DownloadProgress) => void
  ): Promise<RuntimeState> {
    if (isTauriRuntime()) {
      let unlisten: (() => void) | undefined;
      if (onProgress) {
        const { listen } = await import('@tauri-apps/api/event');
        unlisten = await listen<DownloadProgress>('ntscvm://download-progress', (evt) => {
          onProgress(evt.payload);
        });
      }
      try {
        return await tauriInvoke<RuntimeState>('cmd_upgrade_to_desktop');
      } finally {
        unlisten?.();
      }
    }
    await new Promise((r) => setTimeout(r, 350));
    mockConfig.tier = 'desktop';
    mockConfig.vcpus = Math.max(mockConfig.vcpus, 4);
    mockConfig.memory_mb = Math.max(mockConfig.memory_mb, 3072);
    mockRuntime.tier = 'desktop';
    return { ...mockRuntime };
  },

  async addPortForward(
    rule: Omit<PortForwardRule, 'id'>,
    confirmLan = false
  ): Promise<PortForwardRule> {
    if (isTauriRuntime()) {
      return tauriInvoke<PortForwardRule>('cmd_port_add', {
        rule: { ...rule, confirm_lan: confirmLan },
      });
    }
    const created: PortForwardRule = {
      ...rule,
      id: `pf-${rule.protocol}-${rule.host_port}-${Date.now().toString(36)}`,
    };
    mockConfig.port_forwards = [...mockConfig.port_forwards, created];
    return created;
  },

  async removePortForward(id: string): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke<void>('cmd_port_remove', { id });
    }
    mockConfig.port_forwards = mockConfig.port_forwards.filter((r) => r.id !== id);
  },

  async openExternalTerminal(): Promise<string> {
    if (isTauriRuntime()) {
      return tauriInvoke<string>('cmd_open_external_ssh');
    }
    return `wt.exe ssh -F "%USERPROFILE%\\.ntscvm-cage\\ssh\\config" ntscvm`;
  },

  async startDesktop(mode: DesktopMode): Promise<{ novnc_port?: number; rdp_port?: number }> {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_desktop_start', { mode });
    }
    mockHealth = { ...mockHealth, desktop_mode: mode, desktop_running: mode !== 'none' };
    return { novnc_port: mockRuntime.novnc_port ?? 16080, rdp_port: mockRuntime.rdp_port ?? 13389 };
  },

  async stopDesktop(): Promise<void> {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_desktop_stop');
    }
    mockHealth = { ...mockHealth, desktop_mode: 'none', desktop_running: false };
  },

  async openNativeRdp(): Promise<string> {
    if (isTauriRuntime()) {
      return tauriInvoke<string>('cmd_open_rdp');
    }
    mockHealth = { ...mockHealth, desktop_mode: 'rdp', desktop_running: true };
    return `mstsc.exe /v:127.0.0.1:${mockRuntime.rdp_port ?? 13389}`;
  },

  async execInGuest(command: string): Promise<{ exit_code: number; stdout: string; stderr: string }> {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_guest_exec', { command });
    }
    return { exit_code: 0, stdout: `[mock exec] ${command}`, stderr: '' };
  },

  async startCapture(name?: string): Promise<{ file: string }> {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_capture_start', { name });
    }
    const file = `/home/ntsc/captures/${name || `capture-${Date.now()}.pcapng`}`;
    mockHealth = { ...mockHealth, capture_active: true, capture_file: file };
    return { file };
  },

  async stopCapture(): Promise<{ file: string }> {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_capture_stop');
    }
    const file = mockHealth.capture_file || '/home/ntsc/captures/edge-capture.pcapng';
    mockHealth = { ...mockHealth, capture_active: false, capture_file: null };
    if (!mockFilesMap['/home/ntsc/captures'].some((f) => f.path === file)) {
      mockFilesMap['/home/ntsc/captures'].unshift({
        name: file.split('/').pop() || 'capture.pcapng',
        path: file,
        is_dir: false,
        size: 131072,
        modified: new Date().toISOString().slice(0, 16).replace('T', ' '),
      });
    }
    return { file };
  },

  async listFiles(dirPath: string): Promise<FileEntry[]> {
    if (isTauriRuntime()) {
      return tauriInvoke<FileEntry[]>('cmd_files_list', { path: dirPath });
    }
    return [...(mockFilesMap[dirPath] ?? [])];
  },

  async uploadFile(dirPath: string, fileName: string, contentBase64: string): Promise<FileEntry> {
    if (isTauriRuntime()) {
      return tauriInvoke<FileEntry>('cmd_files_upload', {
        dirPath,
        fileName,
        contentBase64,
      });
    }
    const entry: FileEntry = {
      name: fileName,
      path: `${dirPath.replace(/\/$/, '')}/${fileName}`,
      is_dir: false,
      size: Math.floor((contentBase64.length * 3) / 4),
      modified: new Date().toISOString().slice(0, 16).replace('T', ' '),
    };
    mockFilesMap[dirPath] = [entry, ...(mockFilesMap[dirPath] ?? []).filter((f) => f.name !== fileName)];
    return entry;
  },

  async downloadFile(guestPath: string): Promise<{ host_path: string }> {
    if (isTauriRuntime()) {
      return tauriInvoke<{ host_path: string }>('cmd_files_download', { path: guestPath });
    }
    const fileName = guestPath.split('/').pop() || 'download.bin';
    return { host_path: `${mockConfig.storage_dir}\\captures\\${fileName}` };
  },

  async updateResources(vcpus: number, memoryMb: number): Promise<VmConfig> {
    if (isTauriRuntime()) {
      return tauriInvoke<VmConfig>('cmd_update_resources', { vcpus, memoryMb });
    }
    mockConfig = { ...mockConfig, vcpus, memory_mb: memoryMb };
    return { ...mockConfig };
  },

  async migrateStorage(newDir: string): Promise<VmConfig> {
    if (isTauriRuntime()) {
      return tauriInvoke<VmConfig>('cmd_migrate_storage', { newDir });
    }
    mockConfig = { ...mockConfig, storage_dir: newDir };
    return { ...mockConfig };
  },

  async switchAptMirror(): Promise<{ mirror: string; latency_ms: number }> {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_apt_mirror');
    }
    mockConfig.apt_mirror = 'https://mirrors.ustc.edu.cn/debian';
    return { mirror: mockConfig.apt_mirror, latency_ms: 24 };
  },

  async syncHostProxy(port: number | null): Promise<{ proxy_url: string | null }> {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_network_proxy', { port });
    }
    mockConfig.host_proxy_port = port;
    return { proxy_url: port ? `http://10.0.2.2:${port}` : null };
  },

  async exportDiagnostics(): Promise<{ zip_path: string }> {
    if (isTauriRuntime()) {
      return tauriInvoke('cmd_export_diagnostics');
    }
    return { zip_path: `${mockConfig.storage_dir}\\logs\\ntscvm-diagnostics-sanitized.zip` };
  },

  getPtyWsUrl(runtime: RuntimeState): string | null {
    if (!runtime.agent_port || !runtime.agent_token) return null;
    return `ws://127.0.0.1:${runtime.agent_port}/v1/pty?token=${encodeURIComponent(runtime.agent_token)}`;
  },

  getNoVncWsUrl(runtime: RuntimeState): string | null {
    if (!runtime.novnc_port) return null;
    return `ws://127.0.0.1:${runtime.novnc_port}`;
  },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatBps(bps: number): string {
  return `${formatBytes(bps)}/s`;
}

export function formatUptime(secs: number): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function makePresetRule(
  preset: 'http' | 'https' | 'ssh' | 'netcat'
): Omit<PortForwardRule, 'id'> {
  const map: Record<typeof preset, { name: string; protocol: Protocol; host_port: number; guest_port: number }> = {
    http: { name: 'HTTP Web Lab', protocol: 'tcp', host_port: 8080, guest_port: 80 },
    https: { name: 'HTTPS TLS Lab', protocol: 'tcp', host_port: 8443, guest_port: 443 },
    ssh: { name: 'OpenSSH Server', protocol: 'tcp', host_port: 2222, guest_port: 22 },
    netcat: { name: 'Netcat Listener', protocol: 'tcp', host_port: 9000, guest_port: 9000 },
  };
  return {
    ...map[preset],
    bind_addr: '127.0.0.1',
    auto_detected: false,
    enabled: true,
  };
}
