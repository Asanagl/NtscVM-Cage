import { useCallback, useEffect, useRef, useState } from 'react';
import { ipc } from '../lib/ipc';
import { reconcileSnapshot } from '../lib/snapshot';
import type { AppSnapshot } from '../lib/types';

export interface VmSnapshotState {
  snapshot: AppSnapshot | null;
  error: string | null;
  /** Fetch now. Concurrent callers share the in-flight request plus one trailing re-fetch. */
  refresh: () => Promise<void>;
}

/**
 * Sequential snapshot polling:
 * - the next poll is scheduled only after the previous one settles (no overlapping requests);
 * - polling pauses while `document.hidden` and refreshes immediately when the page is visible again;
 * - unchanged snapshots keep their identity (structural sharing) so the tree does not re-render.
 */
export function useVmSnapshot(intervalMs = 3000): VmSnapshotState {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const pendingRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback((): Promise<void> => {
    if (inFlightRef.current) {
      // A mutation finished while a poll was in flight: that response may predate the
      // mutation, so request exactly one trailing fetch and resolve after it.
      pendingRef.current = true;
      return inFlightRef.current;
    }
    const run = async () => {
      do {
        pendingRef.current = false;
        try {
          const next = await ipc.getSnapshot();
          if (!mountedRef.current) return;
          setSnapshot((prev) => reconcileSnapshot(prev, next));
          setError((prev) => (prev === null ? prev : null));
        } catch (err) {
          if (!mountedRef.current) return;
          const msg = err instanceof Error ? err.message : String(err);
          setError((prev) => (prev === msg ? prev : msg));
        }
      } while (pendingRef.current && mountedRef.current);
    };
    const promise = run().finally(() => {
      inFlightRef.current = null;
    });
    inFlightRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    let looping = false;

    const tick = async () => {
      timer = undefined;
      if (cancelled) return;
      if (document.hidden) {
        looping = false;
        return;
      }
      await refresh();
      if (cancelled || document.hidden) {
        looping = false;
        return;
      }
      timer = window.setTimeout(tick, intervalMs);
    };

    const start = () => {
      if (looping) return;
      looping = true;
      void tick();
    };

    const onVisibility = () => {
      if (document.hidden) return;
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
        looping = false;
      }
      start();
    };

    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refresh, intervalMs]);

  return { snapshot, error, refresh };
}
