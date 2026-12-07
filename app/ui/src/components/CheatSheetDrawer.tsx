import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, Check, Copy, CornerDownLeft, X } from 'lucide-react';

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

export const CheatSheetDrawer: React.FC<CheatSheetDrawerProps> = ({
  open,
  onClose,
  onPasteCommand,
}) => {
  const { t } = useTranslation();
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!open) return null;

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // ignore clipboard denial in headless tests
    }
    setCopiedKey(id);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  return (
    <aside
      aria-label={t('terminal.cheatSheetTitle')}
      className="flex h-full w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/95"
    >
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-cyan-400" />
          <span className="text-sm font-semibold text-slate-100">
            {t('terminal.cheatSheetTitle')}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="border-b border-slate-800/70 px-4 py-2 text-xs text-slate-400">
        {t('terminal.cheatSheetHint')}
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto p-4">
        {CHEAT_CATEGORIES.map((cat) => (
          <div key={cat.key}>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-cyan-400">
              {t(`terminal.categories.${cat.key}`)}
            </h3>
            <div className="space-y-2.5">
              {cat.items.map((item, idx) => {
                const id = `${cat.key}-${idx}`;
                return (
                  <div
                    key={id}
                    className="rounded-lg border border-slate-800 bg-slate-950/90 p-2.5"
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-200">
                        {item.label}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleCopy(id, item.cmd)}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
                          title="Copy"
                        >
                          {copiedKey === id ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onPasteCommand(item.cmd)}
                          className="inline-flex items-center gap-1 rounded bg-cyan-500/20 px-1.5 py-0.5 text-[11px] text-cyan-300 hover:bg-cyan-500/30"
                          title={t('terminal.pasteToTerm')}
                        >
                          <CornerDownLeft className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded bg-slate-900 p-2 text-[11px] font-mono-code text-emerald-300">
                      {item.cmd}
                    </pre>
                    <p className="mt-1 text-[11px] text-slate-400">{item.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
};
