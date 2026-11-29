// Applies the saved appearance to <html> before the first paint.
//
// Loaded as a classic, render-blocking script from index.html so a dark
// theme never flashes white. The server injects the saved settings as
// window.__STAGING_APPEARANCE__ (they live in ~/.staging-prefs.json, because
// the app's origin changes with its random port and browser storage would
// forget them); localStorage is only a fallback for the Vite dev server.
//
// src/utils/appearance.js reuses `apply` through window.__stagingAppearance,
// so this file is the one place that turns settings into DOM state.
(function () {
  'use strict';

  var root = document.documentElement;
  var CACHE_KEY = 'staging-appearance';
  var DEFAULTS = {
    mode: 'system',
    lightTheme: 'daylight',
    darkTheme: 'graphite',
    uiFont: 'geist',
    codeFont: 'geist-mono',
    codeSize: 13,
    ligatures: false,
    customThemes: [],
  };
  // The built-in theme ids per scheme, as in THEMES (src/utils/appearance.js)
  // and src/themes.css; tests/theme-contrast-verify.js keeps the three in step
  var BUILT_IN_THEMES = {
    light: ['daylight', 'riso', 'orchard', 'fjord', 'ink', 'classic-light'],
    dark: [
      'graphite',
      'ember',
      'tidepool',
      'afterglow',
      'void',
      'classic-dark',
    ],
  };
  var MIN_CODE_SIZE = 11;
  var MAX_CODE_SIZE = 18;
  // A saved custom theme counts only with an id of this shape and a scheme,
  // and only the first MAX_CUSTOM_THEMES of those; src/utils/appearance.js
  // reads both from here, so the first paint and React keep the same ones
  var CUSTOM_ID = /^custom-[a-z0-9]{4,16}$/;
  var MAX_CUSTOM_THEMES = 24;
  var SEED_KEY = /^[a-z][a-z-]*$/;
  var HEX = /^#[0-9a-f]{6}$/i;
  var appliedSeeds = [];

  function systemScheme() {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }

  // `forced` is a scheme imposed from outside (VS Code's theme, ?theme=)
  function resolveScheme(settings, forced) {
    if (forced === 'light' || forced === 'dark') return forced;
    var mode = settings && settings.mode;
    if (mode === 'light' || mode === 'dark') return mode;
    return systemScheme();
  }

  function isCustomTheme(theme) {
    return (
      !!theme &&
      typeof theme === 'object' &&
      typeof theme.id === 'string' &&
      CUSTOM_ID.test(theme.id) &&
      (theme.scheme === 'light' || theme.scheme === 'dark')
    );
  }

  function findCustom(settings, id) {
    var list = settings && settings.customThemes;
    if (!Array.isArray(list)) return null;
    var kept = 0;
    for (var i = 0; i < list.length && kept < MAX_CUSTOM_THEMES; i++) {
      if (!isCustomTheme(list[i])) continue;
      kept++;
      if (list[i].id === id) return list[i];
    }
    return null;
  }

  // What paints `scheme`: a built-in id, or a custom theme of that scheme.
  // Anything else (an id this version doesn't know, a theme of the other
  // scheme) falls back to the scheme's default rather than an unstyled app.
  // A custom theme paints on top of that default, so a seed it lacks (one
  // added by a later release, say) still has a value.
  function pickTheme(settings, scheme) {
    var base = scheme === 'dark' ? DEFAULTS.darkTheme : DEFAULTS.lightTheme;
    var id =
      settings && settings[scheme === 'dark' ? 'darkTheme' : 'lightTheme'];
    var custom = findCustom(settings, id);
    if (custom && custom.scheme === scheme) {
      return { base: base, custom: custom };
    }
    if (BUILT_IN_THEMES[scheme].indexOf(id) >= 0) {
      return { base: id, custom: null };
    }
    return { base: base, custom: null };
  }

  function clearSeeds() {
    for (var i = 0; i < appliedSeeds.length; i++) {
      root.style.removeProperty(appliedSeeds[i]);
    }
    appliedSeeds = [];
  }

  // Seeds go straight into CSS, so only plain hex colors are accepted
  function applySeeds(seeds) {
    if (!seeds || typeof seeds !== 'object') return;
    for (var key in seeds) {
      if (!Object.prototype.hasOwnProperty.call(seeds, key)) continue;
      if (!SEED_KEY.test(key) || !HEX.test(seeds[key])) continue;
      var prop = '--c-' + key;
      root.style.setProperty(prop, seeds[key]);
      appliedSeeds.push(prop);
    }
  }

  function apply(settings, forced) {
    var s = settings || {};
    var scheme = resolveScheme(s, forced);
    var theme = pickTheme(s, scheme);

    clearSeeds();
    root.setAttribute('data-theme', theme.base);
    if (theme.custom) {
      applySeeds(theme.custom.seeds);
      root.setAttribute('data-theme-id', theme.custom.id);
    } else {
      root.removeAttribute('data-theme-id');
    }
    root.setAttribute('data-scheme', scheme);
    root.setAttribute('data-ui-font', s.uiFont || DEFAULTS.uiFont);
    root.setAttribute('data-code-font', s.codeFont || DEFAULTS.codeFont);
    root.setAttribute('data-ligatures', s.ligatures ? 'on' : 'off');

    var size = Number(s.codeSize);
    if (size >= MIN_CODE_SIZE && size <= MAX_CODE_SIZE) {
      root.style.setProperty('--code-size', size + 'px');
    } else {
      root.style.removeProperty('--code-size');
    }
    return scheme;
  }

  function readCache() {
    try {
      return JSON.parse(window.localStorage.getItem(CACHE_KEY) || 'null');
    } catch {
      return null;
    }
  }

  var params = new URLSearchParams(window.location.search);
  var forcedParam = params.get('theme');

  window.__stagingAppearance = {
    DEFAULTS: DEFAULTS,
    BUILT_IN_THEMES: BUILT_IN_THEMES,
    MIN_CODE_SIZE: MIN_CODE_SIZE,
    MAX_CODE_SIZE: MAX_CODE_SIZE,
    CUSTOM_ID: CUSTOM_ID,
    MAX_CUSTOM_THEMES: MAX_CUSTOM_THEMES,
    CACHE_KEY: CACHE_KEY,
    initial: window.__STAGING_APPEARANCE__ || readCache(),
    forcedScheme:
      forcedParam === 'dark' || forcedParam === 'light' ? forcedParam : null,
    systemScheme: systemScheme,
    resolveScheme: resolveScheme,
    apply: apply,
  };

  apply(
    window.__stagingAppearance.initial,
    window.__stagingAppearance.forcedScheme,
  );
})();
