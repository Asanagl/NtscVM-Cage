import { useCallback, useEffect, useState } from 'react';
import { applyTheme, readStoredTheme, THEME_STORAGE_KEY } from '../lib/theme';
import type { ThemeMode } from '../lib/types';

/** Light/Dark theme persisted in localStorage and mirrored to `<html data-theme>`. */
export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>(readStoredTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // storage may be unavailable (private mode); theme still applies for the session
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'light' ? 'dark' : 'light'));
  }, []);

  return { theme, setTheme: setThemeState, toggleTheme };
}
