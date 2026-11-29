// Appearance: the theme and font catalogs, settings validation, and the
// circular theme reveal. Turning settings into DOM state is done by
// src/public/appearance-boot.js (it runs before first paint); this module
// calls into it through window.__stagingAppearance.

import { flushSync } from 'react-dom';
import {
  contrastRatio,
  ensureContrast,
  isHexColor,
  normalizeHex,
  readableOn,
} from './color.js';

// Ids must match the blocks in src/themes.css
export const THEMES = [
  {
    id: 'daylight',
    name: 'Daylight',
    scheme: 'light',
    note: 'Crisp neutral, cobalt accent',
  },
  {
    id: 'riso',
    name: 'Riso',
    scheme: 'light',
    note: 'Print-shop paper, fluorescent inks',
  },
  {
    id: 'orchard',
    name: 'Orchard',
    scheme: 'light',
    note: 'Sage paper, plum accent',
  },
  {
    id: 'fjord',
    name: 'Fjord',
    scheme: 'light',
    note: 'Cool northern daylight',
  },
  { id: 'ink', name: 'Ink', scheme: 'light', note: 'Maximum contrast' },
  {
    id: 'classic-light',
    name: 'Classic Light',
    scheme: 'light',
    note: 'The original staging look',
  },
  {
    id: 'graphite',
    name: 'Graphite',
    scheme: 'dark',
    note: 'Neutral graphite, violet accent',
  },
  {
    id: 'ember',
    name: 'Ember',
    scheme: 'dark',
    note: 'Warm charcoal, glowing amber',
  },
  {
    id: 'tidepool',
    name: 'Tidepool',
    scheme: 'dark',
    note: 'Deep teal, coral accent',
  },
  {
    id: 'afterglow',
    name: 'Afterglow',
    scheme: 'dark',
    note: 'Night drive, neon signage',
  },
  { id: 'void', name: 'Void', scheme: 'dark', note: 'Maximum contrast' },
  {
    id: 'classic-dark',
    name: 'Classic Dark',
    scheme: 'dark',
    note: 'The original staging look',
  },
];

// Ids must match src/fonts.css
export const UI_FONTS = [
  { id: 'geist', name: 'Geist' },
  { id: 'inter', name: 'Inter' },
  { id: 'plex-sans', name: 'IBM Plex Sans' },
  { id: 'instrument', name: 'Instrument Sans', short: 'Instrument' },
  { id: 'mona', name: 'Mona Sans' },
  { id: 'onest', name: 'Onest' },
  { id: 'atkinson', name: 'Atkinson Hyperlegible', short: 'Atkinson' },
  { id: 'system', name: 'System' },
];

export const CODE_FONTS = [
  { id: 'geist-mono', name: 'Geist Mono' },
  { id: 'jetbrains-mono', name: 'JetBrains Mono', ligatures: true },
  { id: 'plex-mono', name: 'IBM Plex Mono' },
  { id: 'fira-code', name: 'Fira Code', ligatures: true },
  { id: 'victor-mono', name: 'Victor Mono', ligatures: true },
  { id: 'commit-mono', name: 'Commit Mono' },
  { id: 'martian-mono', name: 'Martian Mono' },
  { id: 'monaspace-neon', name: 'Monaspace Neon', ligatures: true },
  { id: 'spline-mono', name: 'Spline Sans Mono' },
  { id: 'system-mono', name: 'System' },
];

// The colors a custom theme exposes in the editor, in display order
export const SEED_FIELDS = [
  { key: 'bg', label: 'Canvas' },
  { key: 'surface', label: 'Surface' },
  { key: 'text', label: 'Text' },
  { key: 'muted', label: 'Muted text' },
  { key: 'subtle', label: 'Faint text' },
  { key: 'border', label: 'Border' },
  { key: 'accent', label: 'Accent' },
  { key: 'add', label: 'Added' },
  { key: 'del', label: 'Removed' },
  { key: 'warn', label: 'Modified' },
  { key: 'info', label: 'Info' },
];

export const SYNTAX_FIELDS = [
  { key: 'syn-keyword', label: 'Keyword' },
  { key: 'syn-string', label: 'String' },
  { key: 'syn-number', label: 'Number' },
  { key: 'syn-comment', label: 'Comment' },
  { key: 'syn-variable', label: 'Variable' },
  { key: 'syn-title', label: 'Function' },
  { key: 'syn-type', label: 'Type' },
  { key: 'syn-tag', label: 'Tag' },
  { key: 'syn-attr', label: 'Attribute' },
  { key: 'syn-builtin', label: 'Built-in' },
  { key: 'syn-meta', label: 'Meta' },
  { key: 'syn-punct', label: 'Punctuation' },
];

// Derived by the editor rather than picked: they must stay readable
const DERIVED_SEEDS = ['accent-text', 'on-accent'];
const ALL_SEED_KEYS = [
  ...SEED_FIELDS.map((f) => f.key),
  ...SYNTAX_FIELDS.map((f) => f.key),
  ...DERIVED_SEEDS,
];

const MAX_CUSTOM_THEMES = 24;
const MAX_NAME_LENGTH = 40;
const CUSTOM_ID = /^custom-[a-z0-9]{4,16}$/;

function boot() {
  return window.__stagingAppearance;
}

export function getDefaults() {
  return boot()?.DEFAULTS;
}

export function findTheme(id, customThemes = []) {
  return (
    THEMES.find((t) => t.id === id) ||
    customThemes.find((t) => t.id === id) ||
    null
  );
}

function sanitizeCustomTheme(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!CUSTOM_ID.test(raw.id)) return null;
  if (raw.scheme !== 'light' && raw.scheme !== 'dark') return null;
  const seeds = {};
  for (const key of ALL_SEED_KEYS) {
    const value = normalizeHex(raw.seeds?.[key]);
    if (!value) return null;
    seeds[key] = value;
  }
  const name =
    String(raw.name || '')
      .trim()
      .slice(0, MAX_NAME_LENGTH) || 'Untitled';
  return { id: raw.id, name, scheme: raw.scheme, seeds };
}

function validThemeFor(scheme, id, customThemes, fallback) {
  const theme = findTheme(id, customThemes);
  return theme && theme.scheme === scheme ? id : fallback;
}

// Whatever was saved (or nothing), coerced into a complete, safe settings
// object: unknown ids fall back to the defaults instead of breaking the UI
export function normalizeAppearance(raw) {
  const defaults = getDefaults();
  const input = raw && typeof raw === 'object' ? raw : {};
  const customThemes = (
    Array.isArray(input.customThemes) ? input.customThemes : []
  )
    .map(sanitizeCustomTheme)
    .filter(Boolean)
    .slice(0, MAX_CUSTOM_THEMES);
  const codeSize = Math.round(Number(input.codeSize));
  const { MIN_CODE_SIZE, MAX_CODE_SIZE } = boot();

  return {
    mode: ['system', 'light', 'dark'].includes(input.mode)
      ? input.mode
      : defaults.mode,
    lightTheme: validThemeFor(
      'light',
      input.lightTheme,
      customThemes,
      defaults.lightTheme,
    ),
    darkTheme: validThemeFor(
      'dark',
      input.darkTheme,
      customThemes,
      defaults.darkTheme,
    ),
    uiFont: UI_FONTS.some((f) => f.id === input.uiFont)
      ? input.uiFont
      : defaults.uiFont,
    codeFont: CODE_FONTS.some((f) => f.id === input.codeFont)
      ? input.codeFont
      : defaults.codeFont,
    codeSize:
      codeSize >= MIN_CODE_SIZE && codeSize <= MAX_CODE_SIZE
        ? codeSize
        : defaults.codeSize,
    ligatures: Boolean(input.ligatures),
    customThemes,
  };
}

export function applyAppearance(settings, forcedScheme) {
  return boot().apply(settings, forcedScheme);
}

export function resolveScheme(settings, forcedScheme) {
  return boot().resolveScheme(settings, forcedScheme);
}

export function systemScheme() {
  return boot().systemScheme();
}

// Reads a built-in theme's seeds back out of themes.css, so the editor can
// start a custom theme from any of them without a second copy of the palette
export function readThemeSeeds(themeId, customThemes = []) {
  const custom = customThemes.find((t) => t.id === themeId);
  if (custom) return { ...custom.seeds };
  const probe = document.createElement('div');
  probe.className = 'theme-scope';
  probe.dataset.theme = themeId;
  probe.hidden = true;
  document.body.appendChild(probe);
  const style = getComputedStyle(probe);
  const seeds = {};
  for (const key of ALL_SEED_KEYS) {
    seeds[key] =
      normalizeHex(style.getPropertyValue(`--c-${key}`)) || '#000000';
  }
  probe.remove();
  return seeds;
}

// Fills in the seeds the editor derives: a text-safe accent and the color
// that reads on top of the accent
export function completeSeeds(seeds) {
  const next = { ...seeds };
  next['on-accent'] = readableOn(next.accent, '#ffffff', next.text);
  if (contrastRatio(next['on-accent'], next.accent) < 4.5) {
    next['on-accent'] = readableOn(next.accent);
  }
  next['accent-text'] = ensureContrast(next.accent, next.surface, next.text);
  return next;
}

// The handful of pairs a custom palette most often gets wrong, with the
// contrast each one reaches (themes.css tints diff rows by --tint-diff)
export function auditSeeds(seeds, scheme) {
  const tint = scheme === 'dark' ? 17 : 12;
  const pairs = [
    { label: 'Text', fg: seeds.text, bg: seeds.surface, min: 4.5 },
    { label: 'Muted text', fg: seeds.muted, bg: seeds.surface, min: 4.5 },
    { label: 'Faint text', fg: seeds.subtle, bg: seeds.bg, min: 4.5 },
    {
      label: 'Accent button',
      fg: seeds['on-accent'],
      bg: seeds.accent,
      min: 4.5,
    },
    { label: 'Focus ring', fg: seeds.accent, bg: seeds.bg, min: 3 },
    { label: 'Added', fg: seeds.add, bg: seeds.surface, min: 4.5, tint },
    { label: 'Removed', fg: seeds.del, bg: seeds.surface, min: 4.5, tint },
  ];
  return pairs.map((pair) => {
    const ratio = contrastRatio(pair.fg, pair.bg);
    return { ...pair, ratio, pass: ratio >= pair.min };
  });
}

export function newCustomId() {
  const random = Math.random().toString(36).slice(2, 10).padEnd(6, '0');
  return `custom-${random}`;
}

export function isValidSeed(value) {
  return isHexColor(value);
}

// The signature moment: the next theme spreads as a circle from wherever
// the change was asked for (the clicked control). Reduced motion gets a
// short cross-fade; browsers without view transitions switch instantly.
export function withThemeReveal(update, origin) {
  const root = document.documentElement;
  const canAnimate =
    typeof document.startViewTransition === 'function' &&
    document.visibilityState === 'visible';
  if (!canAnimate) {
    update();
    return;
  }

  const reduceMotion = window.matchMedia(
    '(prefers-reduced-motion: reduce)',
  ).matches;
  root.dataset.themeTransition = reduceMotion ? 'fade' : 'reveal';

  const transition = document.startViewTransition(() => {
    flushSync(update);
  });

  if (!reduceMotion) {
    const x = origin?.x ?? window.innerWidth / 2;
    const y = origin?.y ?? 0;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    transition.ready
      .then(() => {
        root.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${radius}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 560,
            easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      })
      .catch(() => {});
  }

  transition.finished
    .catch(() => {})
    .finally(() => {
      delete root.dataset.themeTransition;
    });
}

// Center of the element an event came from: where the reveal starts
export function originFromEvent(event) {
  const target = event?.currentTarget;
  if (target && typeof target.getBoundingClientRect === 'function') {
    const rect = target.getBoundingClientRect();
    if (rect.width || rect.height) {
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
  }
  if (event && typeof event.clientX === 'number' && event.clientX) {
    return { x: event.clientX, y: event.clientY };
  }
  return null;
}
