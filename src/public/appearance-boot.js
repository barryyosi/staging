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
  var MIN_CODE_SIZE = 11;
  var MAX_CODE_SIZE = 18;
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

  function findCustom(settings, id) {
    var list = (settings && settings.customThemes) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) return list[i];
    }
    return null;
  }

  function clearSeeds() {
    for (var i = 0; i < appliedSeeds.length; i++) {
      root.style.removeProperty(appliedSeeds[i]);
    }
    appliedSeeds = [];
  }

  // Seeds go straight into CSS, so only plain hex colors are accepted
  function applySeeds(seeds) {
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
    var id =
      scheme === 'dark'
        ? s.darkTheme || DEFAULTS.darkTheme
        : s.lightTheme || DEFAULTS.lightTheme;
    var custom = findCustom(s, id);

    clearSeeds();
    if (custom && custom.seeds) {
      applySeeds(custom.seeds);
      root.setAttribute('data-theme', 'custom');
      root.setAttribute('data-theme-id', custom.id);
    } else {
      root.setAttribute('data-theme', id);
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
    MIN_CODE_SIZE: MIN_CODE_SIZE,
    MAX_CODE_SIZE: MAX_CODE_SIZE,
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
