import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, CornerDownLeft, X } from 'lucide-react';
import { useSafeTimeout } from '../hooks/useSafeTimeout';

interface CheatItem {
  label: string;
  cmd: string;
  desc: string;
}

interface CheatCategory {
  key: 'nc' | 'tcpdump' | 'dns' | 'netns';
  items: CheatItem[];
}

const CHEAT_CATEGORIES: CheatCategory[] = [
  {
    key: 'nc',
    items: [
      {
        label: 'TCP Listen (:9000)',
        cmd: 'nc -lvnp 9000',
        desc: 'Start a raw TCP listener on port 9000',
      },
      {
        label: 'TCP Connect & Send HTTP',
        cmd: 'printf "GET / HTTP/1.1\\r\\nHost: example.com\\r\\n\\r\\n" | nc example.com 80',
        desc: 'Craft a raw HTTP/1.1 request over TCP',
      },
      {
        label: 'UDP Echo Server',
        cmd: 'nc -ulvnp 9001',
        desc: 'Listen for raw UDP datagrams',
      },
    ],
  },
  {
    key: 'tcpdump',
    items: [
      {
        label: 'TCP 3-Way Handshake',
        cmd: 'sudo tcpdump -i eth0 -nn "tcp[tcpflags] & (tcp-syn|tcp-fin|tcp-rst) != 0"',
        desc: 'Observe SYN / SYN-ACK / FIN / RST flags',
      },
      {
        label: 'ARP & ICMP Only',
        cmd: 'sudo tcpdump -i eth0 -nn -e "arp or icmp"',
        desc: 'Inspect L2 MAC headers and ICMP echo',
      },
      {
        label: 'DNS & HTTP Capture to .pcapng',
        cmd: 'sudo tcpdump -i eth0 -nn "port 53 or port 80" -w ~/captures/lab.pcapng',
        desc: 'Save packets for Wireshark analysis',
      },
    ],
  },
  {
    key: 'dns',
    items: [
      {
        label: 'Iterative Trace from Root',
        cmd: 'dig +trace www.debian.org',
        desc: 'Follow root -> TLD -> authoritative DNS servers',
      },
      {
        label: 'Query Specific Resolver (SLIRP DNS)',
        cmd: 'dig @10.0.2.3 example.com A +stats',
        desc: 'Query QEMU SLIRP built-in DNS 10.0.2.3',
      },
    ],
  },
  {
    key: 'netns',
    items: [
      {
        label: '2-Host veth + Bridge Topology',
        cmd: [
          'sudo ip netns add h1 && sudo ip netns add h2',
          'sudo ip link add br0 type bridge && sudo ip link set br0 up',
          'sudo ip link add veth1 type veth peer name br-veth1',
          'sudo ip link add veth2 type veth peer name br-veth2',
          'sudo ip link set veth1 netns h1 && sudo ip link set veth2 netns h2',
          'sudo ip link set br-veth1 master br0 up && sudo ip link set br-veth2 master br0 up',
          'sudo ip -n h1 addr add 192.168.50.1/24 dev veth1 && sudo ip -n h1 link set veth1 up',
          'sudo ip -n h2 addr add 192.168.50.2/24 dev veth2 && sudo ip -n h2 link set veth2 up',
          'sudo ip netns exec h1 ping -c 3 192.168.50.2',
        ].join(' && \\\n'),
        desc: 'Build an isolated virtual switch with two Linux hosts inside the VM',
      },
      {
        label: 'Simulate 100ms Delay + 5% Loss (netem)',
        cmd: 'sudo tc qdisc add dev eth0 root netem delay 100ms 20ms loss 5%',
        desc: 'Emulate WAN latency & packet loss (remove with: sudo tc qdisc del dev eth0 root)',
      },
    ],
  },
];

interface CheatSheetDrawerProps {
  open: boolean;
  onClose: () => void;
  onPasteCommand: (cmd: string) => void;
}

export const CheatSheetDrawer: React.FC<CheatSheetDrawerProps> = React.memo(
  ({ open, onClose, onPasteCommand }) => {
    const { t } = useTranslation();
    const [copiedKey, setCopiedKey] = useState<string | null>(null);
    const { schedule } = useSafeTimeout();

    if (!open) return null;

    const handleCopy = async (id: string, text: string) => {
      try {
        await navigator.clipboard?.writeText(text);
      } catch {
        // ignore clipboard denial in headless tests
      }
      setCopiedKey(id);
      schedule(() => setCopiedKey(null), 1500);
    };

    return (
      <aside aria-label={t('terminal.cheatSheetTitle')} className="cheatsheet-drawer">
        <div className="cheatsheet-head">
          <span style={{ fontSize: 13, fontWeight: 600 }}>{t('terminal.cheatSheetTitle')}</span>
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ padding: '0 6px' }}
            onClick={onClose}
            aria-label={t('app.closeMenu')}
          >
            <X size={14} />
          </button>
        </div>

        <div
          style={{
            padding: '8px 16px',
            borderBottom: '1px solid var(--border)',
            fontSize: 12,
            color: 'var(--text-secondary)',
          }}
        >
          {t('terminal.cheatSheetHint')}
        </div>

        <div className="cheatsheet-body">
          {CHEAT_CATEGORIES.map((cat) => (
            <div key={cat.key}>
              <h3 className="section-label" style={{ marginBottom: 8 }}>
                {t(`terminal.categories.${cat.key}`)}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {cat.items.map((item, idx) => {
                  const id = `${cat.key}-${idx}`;
                  return (
                    <div key={id} className="cheat-card">
                      <div className="row-between" style={{ gap: 6 }}>
                        <span style={{ fontSize: 12, fontWeight: 600 }}>{item.label}</span>
                      </div>
                      <pre className="cheat-code">{item.cmd}</pre>
                      <p
                        className="text-secondary"
                        style={{ margin: '0 0 8px', fontSize: 11, lineHeight: 1.45 }}
                      >
                        {item.desc}
                      </p>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        <button
                          type="button"
                          className="btn btn-xs"
                          onClick={() => handleCopy(id, item.cmd)}
                          title={t('terminal.copy')}
                        >
                          {copiedKey === id ? <Check size={12} /> : <Copy size={12} />}
                          {copiedKey === id ? t('wizard.copied') : t('terminal.copy')}
                        </button>
                        <button
                          type="button"
                          className="btn btn-xs btn-primary"
                          onClick={() => onPasteCommand(item.cmd)}
                          title={t('terminal.pasteToTerm')}
                        >
                          <CornerDownLeft size={12} />
                          {t('terminal.pasteToTerm')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </aside>
    );
  }
);

CheatSheetDrawer.displayName = 'CheatSheetDrawer';
