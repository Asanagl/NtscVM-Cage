import { useCallback, useEffect, useRef } from 'react';

/**
 * A single re-armable timeout that is cleared automatically on unmount and whenever it
 * is re-scheduled, so delayed state updates never fire on an unmounted component.
 */
export function useSafeTimeout() {
  const timerRef = useRef<number | undefined>(undefined);

  const clear = useCallback(() => {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  const schedule = useCallback(
    (fn: () => void, ms: number) => {
      clear();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = undefined;
        fn();
      }, ms);
    },
    [clear]
  );

  useEffect(() => clear, [clear]);

  return { schedule, clear };
}
