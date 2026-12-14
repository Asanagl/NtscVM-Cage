import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import '../i18n';
import { setAppLanguage } from '../i18n';
import { useVmSnapshot } from '../hooks/useVmSnapshot';
import { bytesToBase64, isValidPort } from '../lib/encoding';
import {
  formatBytes,
  formatUptime,
  ipc,
  makePresetRule,
  resetMockState,
} from '../lib/ipc';
import { reconcileSnapshot } from '../lib/snapshot';
import { applyTheme, THEME_STORAGE_KEY } from '../lib/theme';
import App from '../App';

describe('NtscVM-Cage v0.1.1 UI, Hooks & IPC Suite', () => {
  beforeEach(() => {
    window.localStorage.removeItem(THEME_STORAGE_KEY);
    applyTheme('light');
    resetMockState();
    setAppLanguage('zh-CN');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds valid Agent PTY / noVNC WebSocket URLs, presets, encoding and snapshot sharing', async () => {
    const ptyUrl = ipc.getPtyWsUrl({
      state: 'Running',
      tier: 'base',
      accel: 'whpx',
      agent_port: 17700,
      agent_token: 'tok+123',
      novnc_port: 16080,
      rdp_port: 13389,
      ssh_port: 2222,
      qmp_port: 14444,
    });
    expect(ptyUrl).toBe('ws://127.0.0.1:17700/v1/pty?token=tok%2B123');

    const vncUrl = ipc.getNoVncWsUrl({
      state: 'Running',
      tier: 'desktop',
      accel: 'whpx',
      agent_port: 17700,
      agent_token: 'tok',
      novnc_port: 16080,
      rdp_port: 13389,
      ssh_port: 2222,
      qmp_port: 14444,
    });
    expect(vncUrl).toBe('ws://127.0.0.1:16080');

    expect(makePresetRule('http')).toMatchObject({
      protocol: 'tcp',
      bind_addr: '127.0.0.1',
      host_port: 8080,
      guest_port: 80,
    });
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatUptime(3665)).toBe('1h 1m 5s');

    // Chunked base64 encoder across multiple 32 KiB chunks
    const payload = new Uint8Array(70_000);
    for (let i = 0; i < payload.length; i++) payload[i] = i & 0xff;
    const encoded = bytesToBase64(payload);
    expect(atob(encoded).length).toBe(payload.length);
    expect(atob(encoded).charCodeAt(65_537)).toBe(65_537 & 0xff);

    // Strict port validator
    expect(isValidPort(1)).toBe(true);
    expect(isValidPort(65535)).toBe(true);
    expect(isValidPort(0)).toBe(false);
    expect(isValidPort(65536)).toBe(false);
    expect(isValidPort(80.5)).toBe(false);
    expect(isValidPort(Number.NaN)).toBe(false);

    // Snapshot structural sharing returns identical reference when unchanged
    const first = await ipc.getSnapshot();
    const clone = structuredClone(first);
    expect(reconcileSnapshot(first, clone)).toBe(first);
  });

  it('renders Caged Tux BrandLogo, version v0.1.1, collapsible sidebar, and Light/Dark theme toggle', async () => {
    setAppLanguage('en-US');
    render(<App initialPage="overview" />);

    await waitFor(() => {
      expect(screen.getByText(/Overview & Live Network Topology/)).toBeInTheDocument();
    });

    // Version v0.1.1 in sidebar header
    expect(screen.getByText('v0.1.1')).toBeInTheDocument();

    // Square vertical-bar cage + sitting Linux Penguin SVG logo (desktop 48x48 + mobile 32x32)
    const desktopLogo = screen.getByTestId('brand-logo');
    const mobileLogo = screen.getByTestId('brand-logo-sm');
    expect(desktopLogo.querySelector('svg')).toHaveAttribute('viewBox', '0 0 128 128');
    expect(desktopLogo.querySelector('svg')).toHaveAttribute('width', '100%');
    expect(mobileLogo.querySelector('svg')).toHaveAttribute('width', '100%');
    expect(desktopLogo.innerHTML.toLowerCase()).toContain('#fbbf24');
    expect(desktopLogo.querySelector('clipPath')?.id).not.toBe(
      mobileLogo.querySelector('clipPath')?.id
    );

    // Default theme is light; toggling persists dark -> light in localStorage and data-theme
    expect(document.documentElement.dataset.theme).toBe('light');
    const themeBtn = screen.getByRole('button', { name: /Toggle Light\/Dark theme/i });
    fireEvent.click(themeBtn);
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('dark');
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    });
    fireEvent.click(themeBtn);
    await waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    });

    // Sidebar collapse & expand
    const sidebar = screen.getByLabelText('Sidebar Navigation');
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');

    const collapseBtn = screen.getByRole('button', { name: /Collapse sidebar/i });
    fireEvent.click(collapseBtn);
    expect(sidebar).toHaveAttribute('data-collapsed', 'true');
    expect(sidebar.className).toContain('collapsed');

    const expandBtn = screen.getByRole('button', { name: /Expand sidebar/i });
    fireEvent.click(expandBtn);
    expect(sidebar).toHaveAttribute('data-collapsed', 'false');
    expect(sidebar.className).not.toContain('collapsed');
  });

  it('renders OverviewPage with HostFootprintCard, real disk_total_gb, topology, and ZH/EN switch', async () => {
    resetMockState({
      health: { disk_used_gb: 6.4, disk_total_gb: 64.0 },
      host: {
        logical_cores: 16,
        cpu_total_percent: 28.5,
        qemu_cpu_percent: 4.5,
        ram_total_mb: 32_768,
        ram_used_mb: 12_288,
        qemu_ram_mb: 1024,
      },
    });
    render(<App initialPage="overview" />);

    await waitFor(() => {
      expect(screen.getByText(/总览与实时网络透视/)).toBeInTheDocument();
    });
    expect(screen.getAllByText(/10\.0\.2\.2/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/10\.0\.2\.3/).length).toBeGreaterThan(0);
    expect(screen.getByText(/10\.0\.2\.15\/24/)).toBeInTheDocument();
    // Real health.disk_total_gb (64 GB), not hardcoded 32 GB
    expect(screen.getByText('/ 64 GB')).toBeInTheDocument();

    // Windows Host comparison card in zh-CN
    expect(screen.getByText(/Windows 宿主机占用对比/)).toBeInTheDocument();
    expect(screen.getByText(/负载充裕/)).toBeInTheDocument();
    expect(screen.getByText(/QEMU 进程: 4\.5%/)).toBeInTheDocument();

    // Switch language to English
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    await waitFor(() => {
      expect(screen.getByText(/Overview & Live Network Topology/)).toBeInTheDocument();
    });
    expect(screen.getByText(/Windows Host Resource Comparison/)).toBeInTheDocument();
    expect(screen.getByText(/Headroom Ample/)).toBeInTheDocument();
    expect(screen.getByText(/Host Total CPU \(16 Threads\)/)).toBeInTheDocument();
  });

  it('shows High Load badge on HostFootprintCard and preserves capture-stop banner after refresh', async () => {
    resetMockState({
      host: {
        logical_cores: 8,
        cpu_total_percent: 82.0,
        qemu_cpu_percent: 18.0,
        ram_total_mb: 16_384,
        ram_used_mb: 14_000,
        qemu_ram_mb: 2048,
      },
    });
    setAppLanguage('en-US');
    render(<App initialPage="overview" />);

    await waitFor(() => {
      expect(screen.getByText(/High Load/)).toBeInTheDocument();
    });

    // Start then stop edge capture; saved path banner must remain visible after refresh
    fireEvent.click(screen.getByRole('button', { name: /Edge Packet Capture/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Stop & Save Capture/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Stop & Save Capture/i }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Saved capture:.*\.pcapng/);
    });
  });

  it('uses custom ConfirmDialog (not window.confirm) for Reset System Disk and closes on Escape', async () => {
    setAppLanguage('en-US');
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<App initialPage="overview" />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Reset System Disk/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Reset System Disk/i }));
    const dialog = await screen.findByRole('alertdialog');
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/Reset System Disk \(system\.qcow2\)/i)).toBeInTheDocument();

    // Pressing Escape dismisses without resetting
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(screen.getByText(/Debian 13 Networking Lab Running/)).toBeInTheDocument();

    // Re-open and confirm reset
    fireEvent.click(screen.getByRole('button', { name: /Reset System Disk/i }));
    const dialog2 = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog2).getByRole('button', { name: /Reset System Disk/i }));

    await waitFor(() => {
      expect(screen.getByText(/Virtual Machine Stopped/i)).toBeInTheDocument();
    });
  });

  it('shows auto-discovered guest ports, enforces strict port validation and 0.0.0.0 LAN confirmation', async () => {
    setAppLanguage('en-US');
    const addSpy = vi.spyOn(ipc, 'addPortForward');
    render(<App initialPage="ports" />);

    await waitFor(() => {
      expect(screen.getByText(/Auto-Discovered Guest Listening Ports/)).toBeInTheDocument();
    });
    expect(screen.getByText(/python3/)).toBeInTheDocument();

    // Open add rule modal and try invalid port 70000
    fireEvent.click(screen.getByRole('button', { name: /Add Mapping Rule/i }));
    const hostInput = screen.getByLabelText(/Host Port/i);
    fireEvent.change(hostInput, { target: { value: '70000' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply Live \(QMP\)/i }));

    await waitFor(() => {
      expect(screen.getByText(/Ports must be integers between 1 and 65535/i)).toBeInTheDocument();
    });
    expect(addSpy).not.toHaveBeenCalled();

    // Fix host port to valid value, select 0.0.0.0 -> triggers LAN ConfirmDialog
    fireEvent.change(hostInput, { target: { value: '8088' } });
    const bindSelect = screen.getByLabelText(/Bind Address/i);
    fireEvent.change(bindSelect, { target: { value: '0.0.0.0' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply Live \(QMP\)/i }));

    await waitFor(() => {
      expect(screen.getByRole('alertdialog')).toBeInTheDocument();
      expect(screen.getByText(/LAN Exposure Security Confirmation/i)).toBeInTheDocument();
    });
  });

  it('renders Base -> Desktop seamless upgrade view and upgrades preserving /home', async () => {
    setAppLanguage('en-US');
    render(<App initialPage="desktop" />);

    await waitFor(() => {
      expect(screen.getByText(/Currently Running Base CLI Tier/i)).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole('button', {
        name: /Download & Upgrade to Desktop Layer/i,
      })
    );

    await waitFor(
      () => {
        expect(
          screen.getByRole('button', { name: /Open HD via Windows Remote Desktop/i })
        ).toBeInTheDocument();
      },
      { timeout: 3000 }
    );
  });

  it('renders TerminalPage with collapsible Cheat Sheet Drawer (closed by default below 1024px)', async () => {
    setAppLanguage('en-US');
    const origWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });

    const { unmount } = render(<App initialPage="terminal" />);
    await waitFor(() => {
      expect(screen.getByText(/Networking Cheat Sheet/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/nc -lvnp 9000/)).toBeInTheDocument();
    expect(screen.getByText(/dig \+trace www\.debian\.org/)).toBeInTheDocument();
    expect(screen.getByText(/ip netns add h1/)).toBeInTheDocument();
    unmount();

    // Narrow viewport (< 1024px): drawer defaults closed
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 768 });
    render(<App initialPage="terminal" />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Cheat Sheet/i })).toBeInTheDocument();
    });
    expect(screen.queryByLabelText(/Networking Cheat Sheet/i)).not.toBeInTheDocument();

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: origWidth });
  });

  it('shows clean offline empty state in FilesPage when VM is stopped', async () => {
    resetMockState({ runtime: { state: 'Stopped' } });
    setAppLanguage('en-US');
    const listSpy = vi.spyOn(ipc, 'listFiles');
    render(<App initialPage="files" />);

    await waitFor(() => {
      expect(screen.getByText(/Virtual Machine is Offline/i)).toBeInTheDocument();
    });
    expect(listSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Upload File/i })).toBeDisabled();
  });

  it('renders SettingsPage with custom Factory Reset ConfirmDialog and preserves dirty drafts on external config change', async () => {
    setAppLanguage('en-US');
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<App initialPage="settings" />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Factory Reset/i })).toBeInTheDocument();
    });

    // Edit storage directory (dirty) while leaving vCPU untouched (clean)
    const storageInput = screen.getByLabelText(/Data Root Directory/i) as HTMLInputElement;
    fireEvent.change(storageInput, { target: { value: 'E:\\CustomLabDir' } });
    expect(storageInput.value).toBe('E:\\CustomLabDir');

    // Simulate external config update via APT mirror action triggering onRefresh()
    resetMockState({ config: { vcpus: 6, storage_dir: 'D:\\ExternalDir' } });
    fireEvent.click(screen.getByRole('button', { name: /Benchmark & Switch Fastest APT Mirror/i }));

    await waitFor(() => {
      expect(screen.getByText('6 vCPU')).toBeInTheDocument();
    });
    // Dirty draft was NOT overwritten by external refresh
    expect(storageInput.value).toBe('E:\\CustomLabDir');

    fireEvent.click(screen.getByRole('button', { name: /Factory Reset/i }));
    const dialog = await screen.findByRole('alertdialog');
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(within(dialog).getByText(/permanently erase all files/i)).toBeInTheDocument();
  });

  it('pauses useVmSnapshot polling while document.hidden and refreshes on visibility resume', async () => {
    vi.useFakeTimers();
    try {
      const snapSpy = vi.spyOn(ipc, 'getSnapshot');
      const hiddenGetter = vi.spyOn(document, 'hidden', 'get');
      hiddenGetter.mockReturnValue(false);

      const { unmount } = renderHook(() => useVmSnapshot(1000));
      await act(async () => {
        await Promise.resolve();
      });
      expect(snapSpy).toHaveBeenCalledTimes(1);

      // Hide tab: advancing timer should not poll
      hiddenGetter.mockReturnValue(true);
      await act(async () => {
        vi.advanceTimersByTime(5000);
        await Promise.resolve();
      });
      expect(snapSpy).toHaveBeenCalledTimes(1);

      // Become visible again: immediate refresh fires
      hiddenGetter.mockReturnValue(false);
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        await Promise.resolve();
      });
      expect(snapSpy).toHaveBeenCalledTimes(2);
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders WizardPage doctor checks and completes multi-mirror probe & SHA-256 flow', async () => {
    setAppLanguage('en-US');
    render(<App initialPage="wizard" />);

    await waitFor(() => {
      expect(screen.getByText(/Windows OS Version/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Probe Mirrors & Download/i }));

    await waitFor(
      () => {
        expect(screen.getByText(/SHA-256 verified!/i)).toBeInTheDocument();
      },
      { timeout: 3000 }
    );
  });
});
