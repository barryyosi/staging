import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  applyAppearance,
  findTheme,
  normalizeAppearance,
  resolveScheme,
  systemScheme,
  withThemeReveal,
} from '../utils/appearance';

const params = new URLSearchParams(window.location.search);
const isVSCode = params.get('vscode') === '1';
const SAVE_DELAY_MS = 300;

function cacheLocally(settings) {
  try {
    window.localStorage.setItem(
      window.__stagingAppearance.CACHE_KEY,
      JSON.stringify(settings),
    );
  } catch {
    // Storage can be unavailable (private mode, VS Code webview); the server
    // copy is the one that matters
  }
}

// `keepalive` lets the request outlive the page (sent as it goes away)
async function saveToServer(settings, keepalive = false) {
  try {
    await fetch('/api/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appearance: settings }),
      keepalive,
    });
  } catch (err) {
    console.warn(`Failed to save appearance: ${err.message}`);
  }
}

// What is painted: the scheme, the theme on screen and, for a custom theme,
// its colors (editing one in place changes the look under the same id)
function paletteKey(settings, forced) {
  const scheme = resolveScheme(settings, forced);
  const id = scheme === 'dark' ? settings.darkTheme : settings.lightTheme;
  const custom = settings.customThemes.find((t) => t.id === id);
  return `${scheme}:${id}:${custom ? JSON.stringify(custom.seeds) : ''}`;
}

// Theme, fonts and code size. Settings persist in ~/.staging-prefs.json
// (through /api/preferences) so they survive the random port; the server
// hands them back inline in index.html for a flash-free first paint.
export function useAppearance() {
  const [settings, setSettings] = useState(() =>
    normalizeAppearance(window.__stagingAppearance.initial),
  );
  // A scheme imposed from outside: VS Code's theme or ?theme=
  const [forcedScheme, setForcedScheme] = useState(
    () => window.__stagingAppearance.forcedScheme,
  );
  const [system, setSystem] = useState(systemScheme);
  // The committed settings, ahead of React state while a reveal is playing
  const settingsRef = useRef(settings);
  const forcedRef = useRef(forcedScheme);
  // In VS Code the editor decides light or dark; the mode on disk belongs to
  // the browser app and stays as it was loaded
  const savedModeRef = useRef(settings.mode);
  const saveTimerRef = useRef(null);
  // What the timer will save, until it has been sent
  const pendingSaveRef = useRef(null);
  const loadedRef = useRef(false);

  const scheme = resolveScheme(settings, forcedScheme);
  const activeThemeId =
    scheme === 'dark' ? settings.darkTheme : settings.lightTheme;
  const activeTheme = findTheme(activeThemeId, settings.customThemes);

  // The boot script painted the raw saved settings; make sure what is on
  // screen is what React normalized them to
  useLayoutEffect(() => {
    applyAppearance(settingsRef.current, forcedRef.current);
  }, []);

  // `origin` is where the reveal starts; pass null for an instant change
  const commit = useCallback((nextSettings, { origin, forced } = {}) => {
    const next = normalizeAppearance(nextSettings);
    const nextForced = forced === undefined ? forcedRef.current : forced;
    const looksDifferent =
      paletteKey(settingsRef.current, forcedRef.current) !==
      paletteKey(next, nextForced);
    // Recorded now, not when the reveal paints, so a change made while one
    // plays builds on this one
    settingsRef.current = next;
    forcedRef.current = nextForced;
    // Paints the newest committed state whenever it runs: a reveal cut short
    // by a later change must not bring back the older one
    const paint = () => {
      applyAppearance(settingsRef.current, forcedRef.current);
      setSettings(settingsRef.current);
      setForcedScheme(forcedRef.current);
    };
    if (origin && looksDifferent) withThemeReveal(paint, origin);
    else paint();
  }, []);

  const update = useCallback(
    (patch, options) => commit({ ...settingsRef.current, ...patch }, options),
    [commit],
  );

  // What goes to disk: everything, except a mode picked inside VS Code
  const persistable = useCallback(
    (value) => (isVSCode ? { ...value, mode: savedModeRef.current } : value),
    [],
  );

  // Sends the change still waiting on the save delay, if there is one
  const flushSave = useCallback((keepalive) => {
    clearTimeout(saveTimerRef.current);
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (pending) saveToServer(pending, keepalive);
  }, []);

  // Persist every change after the first render (debounced: sliders)
  useEffect(() => {
    if (!loadedRef.current) {
      loadedRef.current = true;
      return undefined;
    }
    const toSave = persistable(settings);
    cacheLocally(toSave);
    pendingSaveRef.current = toSave;
    clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => flushSave(false), SAVE_DELAY_MS);
    return undefined;
  }, [settings, persistable, flushSave]);

  // A change still waiting on the delay is sent at once when the page goes
  // away (reload, closed tab, hidden tab) or the hook unmounts, rather than
  // dropped: the next load paints what the server inlines in the page.
  // beforeunload is the one that comes before a reload asks for that page;
  // pagehide and a hidden tab cover the ways out it does not see.
  useEffect(() => {
    const onLeave = () => flushSave(true);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onLeave();
    };
    const leaveEvents = ['beforeunload', 'pagehide'];
    leaveEvents.forEach((type) => window.addEventListener(type, onLeave));
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      leaveEvents.forEach((type) => window.removeEventListener(type, onLeave));
      document.removeEventListener('visibilitychange', onVisibility);
      flushSave(false);
    };
  }, [flushSave]);

  // Follow the OS while in system mode
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      setSystem(media.matches ? 'dark' : 'light');
      if (settingsRef.current.mode === 'system' && !forcedRef.current) {
        applyAppearance(settingsRef.current, null);
      }
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  // VS Code tells the webview when its own theme changes
  useEffect(() => {
    if (!isVSCode) return undefined;
    const onMessage = (e) => {
      if (e.data?.type !== 'setTheme') return;
      const next = e.data.theme === 'dark' ? 'dark' : 'light';
      commit(settingsRef.current, { forced: next });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [commit]);

  const setMode = useCallback(
    (mode, origin) => update({ mode }, { origin, forced: null }),
    [update],
  );

  // Flip between the user's light and dark theme
  const toggleScheme = useCallback(
    (origin) => {
      const current = resolveScheme(settingsRef.current, forcedRef.current);
      update(
        { mode: current === 'dark' ? 'light' : 'dark' },
        { origin, forced: null },
      );
    },
    [update],
  );

  // Picking a theme puts it in its scheme's slot and shows it: if it is the
  // other scheme from what is on screen, the mode follows the pick
  const selectTheme = useCallback(
    (id, origin, extra = {}) => {
      const current = settingsRef.current;
      const customThemes = extra.customThemes || current.customThemes;
      const theme = findTheme(id, customThemes);
      if (!theme) return;
      const slot = theme.scheme === 'dark' ? 'darkTheme' : 'lightTheme';
      const onScreen = resolveScheme(current, forcedRef.current);
      const patch = { ...extra, [slot]: id };
      let forced = forcedRef.current;
      if (onScreen !== theme.scheme) {
        patch.mode = theme.scheme;
        forced = null;
      }
      update(patch, { origin, forced });
    },
    [update],
  );

  const saveCustomTheme = useCallback(
    (theme, origin) => {
      const list = settingsRef.current.customThemes;
      const exists = list.some((t) => t.id === theme.id);
      const customThemes = exists
        ? list.map((t) => (t.id === theme.id ? theme : t))
        : [...list, theme];
      selectTheme(theme.id, origin, { customThemes });
    },
    [selectTheme],
  );

  const deleteCustomTheme = useCallback(
    (id, origin) => {
      const current = settingsRef.current;
      update(
        {
          customThemes: current.customThemes.filter((t) => t.id !== id),
          // normalizeAppearance falls back to the default theme for a slot
          // that pointed at it
        },
        { origin },
      );
    },
    [update],
  );

  // Paints a custom theme that is still being edited, without committing it
  const previewCustomTheme = useCallback((theme) => {
    const current = settingsRef.current;
    const others = current.customThemes.filter((t) => t.id !== theme.id);
    applyAppearance(
      {
        ...current,
        mode: theme.scheme,
        [theme.scheme === 'dark' ? 'darkTheme' : 'lightTheme']: theme.id,
        customThemes: [...others, theme],
      },
      null,
    );
  }, []);

  // Puts the committed appearance back on screen (after a preview)
  const restoreAppearance = useCallback(
    () => applyAppearance(settingsRef.current, forcedRef.current),
    [],
  );

  const resetAppearance = useCallback(
    (origin) =>
      commit(
        {
          ...window.__stagingAppearance.DEFAULTS,
          customThemes: settingsRef.current.customThemes,
        },
        { origin, forced: null },
      ),
    [commit],
  );

  return {
    settings,
    scheme,
    systemScheme: system,
    isVSCode,
    forcedScheme,
    activeThemeId,
    activeTheme,
    update,
    setMode,
    toggleScheme,
    selectTheme,
    saveCustomTheme,
    deleteCustomTheme,
    previewCustomTheme,
    restoreAppearance,
    resetAppearance,
  };
}
