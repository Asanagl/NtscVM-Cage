import { useEffect, useState } from 'react';
import type { HealthSnapshot } from '../lib/types';

export interface TelemetrySample {
  t: number;
  cpu: number;
  ramMb: number;
  rxBps: number;
  txBps: number;
}

const WINDOW_MS = 60_000;
const MAX_SAMPLES = 60;

/**
 * Rolling 60-second telemetry window. Because snapshots are structurally shared,
 * `health` only changes identity when the guest reports new data, so each sample is
 * appended exactly once. History is cleared whenever the VM leaves the Running state.
 */
export function useTelemetryHistory(health: HealthSnapshot | null, running: boolean) {
  const [samples, setSamples] = useState<TelemetrySample[]>([]);

  useEffect(() => {
    if (!running || !health) {
      setSamples((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const now = Date.now();
    setSamples((prev) => {
      const next = prev.filter((s) => now - s.t <= WINDOW_MS);
      next.push({
        t: now,
        cpu: health.cpu_percent,
        ramMb: health.ram_used_mb,
        rxBps: health.rx_bps,
        txBps: health.tx_bps,
      });
      return next.length > MAX_SAMPLES ? next.slice(next.length - MAX_SAMPLES) : next;
    });
  }, [health, running]);

  return samples;
}
