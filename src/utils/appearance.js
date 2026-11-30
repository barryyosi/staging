// Appearance: the theme and font catalogs, settings validation, and the
// circular theme reveal. Turning settings into DOM state is done by
// src/public/appearance-boot.js (it runs before first paint); this module
// calls into it through window.__stagingAppearance.

import { flushSync } from 'react-dom';
import {
  accentTint,
  contrastRatio,
  deltaE,
  ensureContrast,
  isHexColor,
  mixHex,
  mixOklab,
  normalizeHex,
  readableOn,
} from './color.js';
import { handOverPress } from './pressHandover.js';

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
    note: 'Glacial mist, petrol accent',
  },
  {
    id: 'ink',
    name: 'Ink',
    scheme: 'light',
    note: 'Indigo ink on ivory, maximum contrast',
  },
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
  { id: 'plex-sans', name: 'IBM Plex Sans', short: 'Plex Sans' },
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

const MAX_NAME_LENGTH = 40;

function boot() {
  return window.__stagingAppearance;
}

export function getDefaults() {
  return boot()?.DEFAULTS;
}

// The built-in theme a scheme falls back to, and that a custom theme of that
// scheme paints on top of (so a seed it lacks still has a value)
export function defaultThemeFor(scheme) {
  const defaults = getDefaults();
  return scheme === 'dark' ? defaults.darkTheme : defaults.lightTheme;
}

export function findTheme(id, customThemes = []) {
  return (
    THEMES.find((t) => t.id === id) ||
    customThemes.find((t) => t.id === id) ||
    null
  );
}

// Keeps every valid seed and drops the rest; the theme still paints, on top
// of its scheme's default (see appearance-boot.js), so a theme saved before a
// seed existed is not thrown away. Only the plain hex the boot script accepts
// counts, so the first paint and React agree.
function sanitizeCustomTheme(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !boot().CUSTOM_ID.test(raw.id)) {
    return null;
  }
  if (raw.scheme !== 'light' && raw.scheme !== 'dark') return null;
  const seeds = {};
  for (const key of ALL_SEED_KEYS) {
    const value = raw.seeds?.[key];
    if (isHexColor(value)) seeds[key] = value.toLowerCase();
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
    .slice(0, boot().MAX_CUSTOM_THEMES);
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

// Reads CSS custom properties off a hidden `.theme-scope` painted as
// `themeId` in `scheme`, so nothing here keeps a second copy of themes.css
function probeTheme(themeId, scheme, read) {
  const probe = document.createElement('div');
  probe.className = 'theme-scope';
  probe.dataset.theme = themeId;
  probe.dataset.scheme = scheme;
  probe.hidden = true;
  document.body.appendChild(probe);
  try {
    return read(getComputedStyle(probe));
  } finally {
    probe.remove();
  }
}

function builtInSeeds(themeId) {
  const theme = THEMES.find((t) => t.id === themeId);
  return probeTheme(themeId, theme?.scheme || 'light', (style) => {
    const seeds = {};
    for (const key of ALL_SEED_KEYS) {
      seeds[key] =
        normalizeHex(style.getPropertyValue(`--c-${key}`)) || '#000000';
    }
    return seeds;
  });
}

// A theme's full set of seeds, so the editor can start a custom theme from
// any of them. A custom theme missing a seed gets its scheme default's.
export function readThemeSeeds(themeId, customThemes = []) {
  const custom = customThemes.find((t) => t.id === themeId);
  if (!custom) return builtInSeeds(themeId);
  return { ...builtInSeeds(defaultThemeFor(custom.scheme)), ...custom.seeds };
}

// How strongly the scheme tints diff rows, their gutter and the selected row
// (percentages, as in themes.css), for checking a palette against what is
// actually painted
const tintCache = {};
export function readSchemeTints(scheme) {
  if (!tintCache[scheme]) {
    tintCache[scheme] = probeTheme(defaultThemeFor(scheme), scheme, (s) => ({
      row: parseFloat(s.getPropertyValue('--tint-diff')),
      gutter: parseFloat(s.getPropertyValue('--tint-gutter')),
      selected: parseFloat(s.getPropertyValue('--tint-selected')),
    }));
  }
  return tintCache[scheme];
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
// contrast each one reaches. Added and removed text is measured where the
// diff paints it, on its tinted row and gutter, and faint text on the
// selected row's fill (`tints` from readSchemeTints), each mixed as
// themes.css mixes it and as tests/theme-contrast-verify.js checks the
// built-ins; a pair with several backgrounds reports the weakest.
export function auditSeeds(seeds, tints) {
  const tinted = (color) => [
    mixHex(color, tints.row, seeds.surface),
    mixHex(color, tints.gutter, seeds.surface),
  ];
  // --bg-selected: the accent over a touch of text on the surface
  const selectedRow = mixHex(
    seeds.accent,
    tints.selected,
    mixOklab(seeds.text, 4, seeds.surface),
  );
  const pairs = [
    { label: 'Text', fg: seeds.text, bgs: [seeds.surface], min: 4.5 },
    { label: 'Muted text', fg: seeds.muted, bgs: [seeds.surface], min: 4.5 },
    { label: 'Faint text', fg: seeds.subtle, bgs: [seeds.bg], min: 4.5 },
    {
      label: 'Faint text on selected row',
      fg: seeds.subtle,
      bgs: [selectedRow],
      min: 4.5,
    },
    {
      label: 'Accent button',
      fg: seeds['on-accent'],
      bgs: [seeds.accent],
      min: 4.5,
    },
    { label: 'Focus ring', fg: seeds.accent, bgs: [seeds.bg], min: 3 },
    { label: 'Added', fg: seeds.add, bgs: tinted(seeds.add), min: 4.5 },
    { label: 'Removed', fg: seeds.del, bgs: tinted(seeds.del), min: 4.5 },
  ];
  return pairs.map(({ label, fg, bgs, min }) => {
    const measured = bgs.map((bg) => ({ bg, ratio: contrastRatio(fg, bg) }));
    const weakest = measured.reduce((a, b) => (b.ratio < a.ratio ? b : a));
    return { label, fg, min, ...weakest, pass: weakest.ratio >= min };
  });
}

// Minimum distances (deltaE) between colors that must never be mistaken for
// each other, held by every built-in theme (tests/theme-contrast-verify.js)
// and checked for custom ones (auditSeparation). The selected-row fill and a
// diff row tint are both faint washes, so 5 already reads as a different
// color there; the accent and syntax colors are full-strength text and
// fills, which need more room. Palettes where selection read as "removed"
// sat at 1-2 (fill) and 7-10 (accent), and syntax that looked added or
// removed at 0-5; the built-ins now clear 5.3, 16.2 and 10.5. The accent
// (Send button, selected row, focus ring) and the modified color (Modified
// chip, file dots) are both full-strength too: Ember and Void had them at
// 8.6 and 9.4, where the two read as one amber, so they get the accent's
// room; the built-ins now clear 15.4. A sidebar file's status dot is small
// and only its color tells modified from removed: Classic Light had the two
// at 6.7, where its brown and red dots looked alike, so they get the syntax
// colors' room; the built-ins now clear 11.5.
export const SEPARATION = {
  selectedFill: 5,
  accent: 15,
  modified: 15,
  modifiedRemoved: 10,
  syntax: 10,
};

// The selected row is an accent-tinted fill, so it has to carry the accent
// visibly: at least this much of its color along the accent's hue (about 2
// is the smallest difference people notice). Tidepool's coral over a teal
// surface cancelled out to 1.3 and then 2.1, a gray taupe that did not read
// as coral; the built-ins now reach 2.3.
export const SELECTED_ACCENT_TINT = 2.2;

// The colors that carry meaning, checked for staying apart the way the
// built-ins are (SEPARATION), for a custom palette: each entry is the two
// colors, how far apart they are and the minimum. The last ('tint') is the
// other way round: how much of the accent the selected row shows.
export function auditSeparation(seeds, tints) {
  const selectedRow = mixHex(
    seeds.accent,
    tints.selected,
    mixOklab(seeds.text, 4, seeds.surface),
  );
  const delRow = mixHex(seeds.del, tints.row, seeds.surface);
  const addRow = mixHex(seeds.add, tints.row, seeds.surface);
  const pairs = [
    ['Accent and removed', seeds.accent, seeds.del, SEPARATION.accent],
    ['Accent and added', seeds.accent, seeds.add, SEPARATION.accent],
    ['Accent and modified', seeds.accent, seeds.warn, SEPARATION.modified],
    ['Modified and removed', seeds.warn, seeds.del, SEPARATION.modifiedRemoved],
    ['Selected and removed rows', selectedRow, delRow, SEPARATION.selectedFill],
    ['Selected and added rows', selectedRow, addRow, SEPARATION.selectedFill],
  ];
  const checks = pairs.map(([label, a, b, min]) => {
    const distance = deltaE(a, b);
    return { label, a, b, distance, min, pass: distance >= min };
  });
  // A gray accent has no hue for the selected row to carry
  const tint = accentTint(selectedRow, seeds.accent);
  if (tint !== null) {
    checks.push({
      kind: 'tint',
      label: 'Selected row shows the accent',
      a: selectedRow,
      b: seeds.accent,
      distance: tint,
      min: SELECTED_ACCENT_TINT,
      pass: tint >= SELECTED_ACCENT_TINT,
    });
  }
  return checks;
}

export function newCustomId() {
  const random = Math.random().toString(36).slice(2, 10).padEnd(6, '0');
  return `custom-${random}`;
}

// The reveal on screen, if any: { transition, animation, ended }
let activeReveal = null;
let lastRevealRequest = -Infinity;

function motionToken(name) {
  return getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
}

// A duration token in ms; the build may have rewritten "560ms" as ".56s"
function durationToken(name, fallback) {
  const match = /^(\d*\.?\d+)(ms|s)$/.exec(motionToken(name));
  if (!match) return fallback;
  return Number(match[1]) * (match[2] === 's' ? 1000 : 1);
}

// Chromium crashes the tab when a view transition is torn down under a
// running pseudo-element animation. A transition can also end without us
// (a viewport resize or a hidden tab skips it), and an animation left
// running then sits under the next transition. So every animation aimed at
// a transition pseudo-element is cancelled before a transition is skipped
// or started, and a reveal's own animation whenever its transition ends.
function cancelTransitionAnimations() {
  for (const animation of document.getAnimations()) {
    if (animation.effect?.pseudoElement?.includes('view-transition')) {
      animation.cancel();
    }
  }
}

// Clears what a reveal set up, once it is no longer the one on screen
function releaseReveal(reveal) {
  reveal.ended = true;
  reveal.animation?.cancel();
  if (activeReveal !== reveal) return;
  activeReveal = null;
  window.removeEventListener('pointerdown', endRevealOnPress, true);
  delete document.documentElement.dataset.themeTransition;
}

// Ends the running reveal now: its update still applies, without the
// animation (cancelled first, see above)
function finishActiveReveal() {
  const reveal = activeReveal;
  if (!reveal) return;
  reveal.animation?.cancel();
  cancelTransitionAnimations();
  try {
    reveal.transition.skipTransition();
  } catch {
    // Already finished
  }
  releaseReveal(reveal);
}

// A press while a reveal plays ends it at once, as a rapid change does, and
// still lands where it was aimed (handOverPress). Listened for on window, in
// the capture phase, so no handler sees the press on <html> first.
function endRevealOnPress(event) {
  finishActiveReveal();
  handOverPress(event);
}

// The signature moment: the next theme spreads as a circle from wherever
// the change was asked for (the clicked control). Reduced motion gets a
// short cross-fade; browsers without view transitions switch instantly, and
// so do changes that arrive faster than a reveal plays (a held arrow key, t
// tapped repeatedly): one reveal at a time, never a stack of them. A press
// anywhere ends the reveal and still lands (endRevealOnPress).
// `update` must paint the newest state whenever it runs, because a reveal
// cut short still runs its update after the newer one.
export function withThemeReveal(update, origin) {
  const root = document.documentElement;
  const duration = durationToken('--motion-reveal', 560);
  const now = performance.now();
  const rapid = activeReveal !== null || now - lastRevealRequest < duration;
  lastRevealRequest = now;
  finishActiveReveal();

  const canAnimate =
    !rapid &&
    typeof document.startViewTransition === 'function' &&
    document.visibilityState === 'visible';
  if (!canAnimate) {
    update();
    return;
  }

  const reduceMotion = window.matchMedia(
    '(prefers-reduced-motion: reduce)',
  ).matches;
  cancelTransitionAnimations();
  root.dataset.themeTransition = reduceMotion ? 'fade' : 'reveal';

  let transition;
  try {
    transition = document.startViewTransition(() => flushSync(update));
  } catch {
    delete root.dataset.themeTransition;
    update();
    return;
  }
  const reveal = { transition, animation: null, ended: false };
  activeReveal = reveal;
  window.addEventListener('pointerdown', endRevealOnPress, true);

  // A throwing update skips the transition (finished settles below); the
  // error itself should still be seen
  transition.updateCallbackDone.catch((err) => console.error(err));

  transition.ready
    .then(() => {
      // Not on a transition that has already ended, skipped from outside
      if (reduceMotion || reveal.ended || activeReveal !== reveal) return;
      const x = origin?.x ?? window.innerWidth / 2;
      const y = origin?.y ?? 0;
      const radius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );
      reveal.animation = root.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${radius}px at ${x}px ${y}px)`,
          ],
        },
        {
          duration,
          easing: motionToken('--ease-out') || 'ease-out',
          pseudoElement: '::view-transition-new(root)',
        },
      );
    })
    // Rejected when the transition was skipped before it started
    .catch(() => {});

  // However it ended: played out, cut short here, or skipped from outside
  transition.finished.catch(() => {}).finally(() => releaseReveal(reveal));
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
