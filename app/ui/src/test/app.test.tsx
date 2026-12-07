import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '../i18n';
import { setAppLanguage } from '../i18n';
import {
  formatBytes,
  formatUptime,
  ipc,
  makePresetRule,
  resetMockState,
} from '../lib/ipc';
import App from '../App';

describe('NtscVM-Cage UI & IPC Protocol Suite', () => {
  beforeEach(() => {
    resetMockState();
    setAppLanguage('zh-CN');
  });

  it('builds valid Agent PTY and noVNC WebSocket URLs and presets', () => {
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
  });

  it('renders OverviewPage with Live Network Topology Map and switches zh-CN <-> en-US', async () => {
    render(<App initialPage="overview" />);

    await waitFor(() => {
      expect(screen.getByText(/总览与实时网络透视/)).toBeInTheDocument();
    });
    expect(screen.getAllByText(/10\.0\.2\.2/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/10\.0\.2\.3/).length).toBeGreaterThan(0);
    expect(screen.getByText(/10\.0\.2\.15\/24/)).toBeInTheDocument();

    // Switch language to English
    fireEvent.click(screen.getByRole('button', { name: 'EN' }));
    await waitFor(() => {
      expect(screen.getByText(/Overview & Live Network Topology/)).toBeInTheDocument();
    });
  });

  it('shows auto-discovered guest ports and enforces 0.0.0.0 LAN exposure confirmation', async () => {
    setAppLanguage('en-US');
    render(<App initialPage="ports" />);

    await waitFor(() => {
      expect(screen.getByText(/Auto-Discovered Guest Listening Ports/)).toBeInTheDocument();
    });
    expect(screen.getByText(/python3/)).toBeInTheDocument();

    // Open add rule modal and choose 0.0.0.0
    fireEvent.click(screen.getByRole('button', { name: /Add Mapping Rule/i }));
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

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /Open HD via Windows Remote Desktop/i })
      ).toBeInTheDocument();
    });
  });

  it('renders TerminalPage with collapsible Networking Cheat Sheet Drawer', async () => {
    setAppLanguage('en-US');
    render(<App initialPage="terminal" />);

    await waitFor(() => {
      expect(screen.getByText(/Networking Cheat Sheet/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/nc -lvnp 9000/)).toBeInTheDocument();
    expect(screen.getByText(/dig \+trace www\.debian\.org/)).toBeInTheDocument();
    expect(screen.getByText(/ip netns add h1/)).toBeInTheDocument();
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
