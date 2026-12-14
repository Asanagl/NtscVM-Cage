import { useCallback, useRef, useState } from 'react';

/**
 * Editable draft of an externally owned value (e.g. `snapshot.config.vcpus`).
 * While the user has not touched the field, the draft follows external updates;
 * once edited (`dirty`), polling never overwrites the in-progress edit.
 */
export function useSyncedDraft<T>(external: T) {
  const [draft, setDraftState] = useState<T>(external);
  const [dirty, setDirty] = useState(false);
  const [prevExternal, setPrevExternal] = useState<T>(external);
  const externalRef = useRef(external);
  externalRef.current = external;

  // Render-phase state adjustment (React-sanctioned) avoids an extra commit per poll.
  if (!Object.is(prevExternal, external)) {
    setPrevExternal(external);
    if (!dirty) setDraftState(external);
  }

  const setDraft = useCallback((value: T) => {
    setDraftState(value);
    setDirty(true);
  }, []);

  /** Mark the current draft as saved; future external changes sync again. */
  const markSaved = useCallback(() => setDirty(false), []);

  /** Throw away the edit and return to the latest external value. */
  const discard = useCallback(() => {
    setDraftState(externalRef.current);
    setDirty(false);
  }, []);

  return { draft, setDraft, dirty, markSaved, discard };
}
