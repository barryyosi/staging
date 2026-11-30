// Checks every built-in theme in src/themes.css: WCAG AA contrast on the
// pairs the app actually paints (text on surfaces and on the selected row,
// syntax on diff rows, labels on the accent), that the colors which carry
// meaning stay apart (selection and accent vs added/removed, accent vs
// modified, modified vs removed, syntax vs added/removed), that the selected
// fill visibly carries the accent, that a theme is seeds only (what a
// custom theme copies from it), that theme and font ids agree between the
// CSS and the catalog in src/utils/appearance.js, and that the saved
// appearance is injected into index.html without a way to break out of its
// script tag.
// Run with: node tests/theme-contrast-verify.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { contrastRatio, mixHex, parseHex } from '../src/utils/color.js';
import {
  THEMES,
  UI_FONTS,
  CODE_FONTS,
  SEED_FIELDS,
  SYNTAX_FIELDS,
  normalizeAppearance,
} from '../src/utils/appearance.js';
import { injectAppearance } from '../lib/server.js';

const css = fs
  .readFileSync(new URL('../src/themes.css', import.meta.url), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '');
const fontsCss = fs.readFileSync(
  new URL('../src/fonts.css', import.meta.url),
  'utf8',
);

function readBlock(selector) {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `missing ${selector} in themes.css`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  const vars = {};
  for (const [, name, value] of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    vars[name] = value.replace(/\s+/g, ' ').trim();
  }
  return vars;
}

// The derived tokens are evaluated from their declarations in themes.css
// (color-mix in oklab over var() references), so these checks follow any
// change to a formula instead of repeating it. A name resolves to the theme's
// seed, then the scheme block, then the derived block.
const derived = readBlock(':root,\n.theme-scope {');
const schemes = {
  light: readBlock(`.theme-scope[data-scheme='light']`),
  dark: readBlock(`.theme-scope[data-scheme='dark']`),
};

// "Make your own" copies a theme's seeds and nothing else (readThemeSeeds in
// src/utils/appearance.js), so a built-in that declared anything more, or
// left a seed out, would look different once copied
const COPIED_SEEDS = [
  ...SEED_FIELDS.map((f) => f.key),
  ...SYNTAX_FIELDS.map((f) => f.key),
  'accent-text',
  'on-accent',
].map((key) => `c-${key}`);

// Splits "a, b(c, d), e" at its top-level separators
function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === separator && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
}

function tokensFor(seeds, scheme) {
  const lookup = (name) => {
    const value = seeds[name] ?? schemes[scheme][name] ?? derived[name];
    assert.ok(value, `--${name} is not defined for a ${scheme} theme`);
    return value;
  };
  const percent = (text) => {
    const ref = /^var\(--([a-z0-9-]+)\)$/.exec(text);
    return parseFloat(ref ? lookup(ref[1]) : text);
  };
  const evaluate = (expr) => {
    if (parseHex(expr) && expr.startsWith('#')) return expr;
    const ref = /^var\(--([a-z0-9-]+)\)$/.exec(expr);
    if (ref) return evaluate(lookup(ref[1]));
    const mix = /^color-mix\((.*)\)$/.exec(expr);
    assert.ok(mix, `cannot evaluate "${expr}"`);
    const [space, a, b] = splitTopLevel(mix[1], ',');
    assert.equal(space, 'in oklab', `only oklab mixes are evaluated: ${expr}`);
    const [colorA, pctA] = splitTopLevel(a, ' ');
    assert.ok(
      pctA && splitTopLevel(b, ' ').length === 1,
      `expected color-mix(in oklab, <color> <pct>, <color>): ${expr}`,
    );
    return mixHex(evaluate(colorA), percent(pctA), evaluate(b));
  };
  return (name) => evaluate(`var(--${name})`);
}

// OKLab distance × 100 (the space themes.css mixes in); about 2 is the
// smallest difference people notice side by side
const toLinear = (c) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
function oklab(hex) {
  const [r, g, b] = parseHex(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
function deltaE(a, b) {
  const [x, y] = [oklab(a), oklab(b)];
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

// How much of a fill's color runs along the accent's hue (× 100, the units
// of deltaE); null for an accent without a hue (a gray or near-black one)
function accentTint(fill, accent) {
  const [, a, b] = oklab(accent);
  const chroma = Math.hypot(a, b);
  if (chroma < 0.05) return null;
  const [, x, y] = oklab(fill);
  return (100 * (x * a + y * b)) / chroma;
}

// The selected row is an accent-tinted fill, so it has to carry the accent
// visibly: at least this much of its color along the accent's hue (about 2
// is the smallest difference people notice). Tidepool's coral over a teal
// surface cancelled out to 1.3 and then 2.1, a gray taupe that did not read
// as coral; the built-ins now reach 2.3.
const SELECTED_ACCENT_TINT = 2.2;

// Minimum distances between colors that must never be mistaken for each
// other. The selected-row fill and a diff row tint are both faint washes, so
// 5 already reads as a different color there; the accent and syntax colors
// are full-strength text and fills, which need more room. Palettes where
// selection read as "removed" sat at 1-2 (fill) and 7-10 (accent), and
// syntax that looked added or removed at 0-5; the built-ins now clear
// 5.3, 16.2 and 10.5. The accent (Send button, selected row, focus ring)
// and the modified color (Modified chip, file dots) are both full-strength
// too: Ember and Void had them at 8.6 and 9.4, where the two read as one
// amber, so they get the accent's room; the built-ins now clear 15.4.
// A sidebar file's status dot is small and only its color tells modified
// from removed: Classic Light had the two at 6.7, where its brown and red
// dots looked alike, so they get the syntax colors' room; the built-ins now
// clear 11.5.
const SEPARATION = {
  selectedFill: 5,
  accent: 15,
  modified: 15,
  modifiedRemoved: 10,
  syntax: 10,
};

const SYNTAX = [
  'keyword',
  'string',
  'number',
  'comment',
  'variable',
  'tag',
  'attr',
  'builtin',
  'title',
  'type',
  'meta',
  'punct',
];

let failures = 0;
function check(themeId, label, value, min, unit) {
  if (value >= min) return;
  failures++;
  console.error(
    `${themeId}: ${label} is ${value.toFixed(2)}${unit} (< ${min})`,
  );
}

for (const theme of THEMES) {
  const seeds = readBlock(`[data-theme='${theme.id}']`);
  assert.deepEqual(
    Object.keys(seeds).sort(),
    [...COPIED_SEEDS].sort(),
    `${theme.id} must declare exactly the seeds a custom theme copies`,
  );
  const token = tokensFor(seeds, theme.scheme);

  const surface = token('bg-surface');
  const addBg = token('add-bg');
  const delBg = token('del-bg');
  const hover = token('bg-hover');
  const selected = token('bg-selected');

  const pairs = [
    ['text / canvas', token('text-1'), token('bg-body'), 7],
    ['text / surface', token('text-1'), surface, 7],
    ['muted / surface', token('text-2'), surface, 4.5],
    ['faint / canvas', token('text-3'), token('bg-body'), 4.5],
    ['faint / hunk', token('text-3'), token('hunk-bg'), 4.5],
    // Hovered and selected rows (sidebar files, menus, font options)
    ...[
      ['hover', hover],
      ['selected', selected],
    ].flatMap(([name, bg]) => [
      [`text / ${name}`, token('text-1'), bg, 4.5],
      [`muted / ${name}`, token('text-2'), bg, 4.5],
      [`faint / ${name}`, token('text-3'), bg, 4.5],
    ]),
    ['accent text / surface', token('accent-text'), surface, 4.5],
    ['accent text / selected', token('accent-text'), selected, 4.5],
    ['added / selected', token('add-text'), selected, 4.5],
    ['removed / selected', token('del-text'), selected, 4.5],
    ['on accent / accent', token('on-accent'), token('accent'), 4.5],
    [
      'on accent / accent hover',
      token('on-accent'),
      token('accent-hover'),
      4.5,
    ],
    ['focus ring / canvas', token('focus-ring'), token('bg-body'), 3],
    ['focus ring / selected', token('focus-ring'), selected, 3],
    ['added / added row', token('add-text'), addBg, 4.5],
    ['added / gutter', token('add-text'), token('add-num'), 4.5],
    ['removed / removed row', token('del-text'), delBg, 4.5],
    ['removed / gutter', token('del-text'), token('del-num'), 4.5],
    ['text / added word', token('text-1'), token('add-bg-strong'), 4.5],
    ['text / removed word', token('text-1'), token('del-bg-strong'), 4.5],
    [
      'modified / chip',
      token('status-modified-text'),
      token('status-modified-bg'),
      4.5,
    ],
    ['info / surface', seeds['c-info'], surface, 4.5],
    ...SYNTAX.flatMap((k) => [
      [`${k} / surface`, seeds[`c-syn-${k}`], surface, 4.5],
      [`${k} / added row`, seeds[`c-syn-${k}`], addBg, 4.5],
      [`${k} / removed row`, seeds[`c-syn-${k}`], delBg, 4.5],
    ]),
  ];
  for (const [label, fg, bg, min] of pairs) {
    check(theme.id, label, contrastRatio(fg, bg), min, ':1');
  }

  const add = token('add-text');
  const del = token('del-text');
  const accent = token('accent');
  const modified = token('status-modified-text');
  const apart = [
    ['selected / added row', selected, addBg, SEPARATION.selectedFill],
    ['selected / removed row', selected, delBg, SEPARATION.selectedFill],
    ['accent / added', accent, add, SEPARATION.accent],
    ['accent / removed', accent, del, SEPARATION.accent],
    ['accent / modified', accent, modified, SEPARATION.modified],
    ['modified / removed', modified, del, SEPARATION.modifiedRemoved],
    ...SYNTAX.flatMap((k) => [
      [`${k} / added`, seeds[`c-syn-${k}`], add, SEPARATION.syntax],
      [`${k} / removed`, seeds[`c-syn-${k}`], del, SEPARATION.syntax],
    ]),
  ];
  for (const [label, a, b, min] of apart) {
    check(theme.id, `distance ${label}`, deltaE(a, b), min, ' ΔE');
  }

  const tint = accentTint(selected, accent);
  if (tint !== null) {
    check(theme.id, 'accent tint of selected', tint, SELECTED_ACCENT_TINT, '');
  }
}
assert.equal(failures, 0, `${failures} theme check(s) failed`);

// Every theme block in the CSS is in the catalog and vice versa
const cssIds = [...css.matchAll(/\[data-theme='([a-z-]+)'\]/g)].map(
  (m) => m[1],
);
assert.deepEqual(
  [...new Set(cssIds)].sort(),
  THEMES.map((t) => t.id).sort(),
  'theme ids differ between themes.css and appearance.js',
);

for (const [attr, list] of [
  ['data-ui-font', UI_FONTS],
  ['data-code-font', CODE_FONTS],
]) {
  const ids = [
    ...fontsCss.matchAll(new RegExp(`\\[${attr}='([a-z-]+)'\\]`, 'g')),
  ].map((m) => m[1]);
  assert.deepEqual(
    ids.sort(),
    list.map((f) => f.id).sort(),
    `${attr} ids differ`,
  );
}

// The boot script paints before React loads, so it keeps its own list of
// built-in ids: it must match the catalog, and a saved id it doesn't know
// (or one of the other scheme) must still paint a styled theme
const bootSource = fs.readFileSync(
  new URL('../src/public/appearance-boot.js', import.meta.url),
  'utf8',
);
function runBoot(saved) {
  const attrs = {};
  const props = {};
  const documentElement = {
    setAttribute: (name, value) => (attrs[name] = String(value)),
    removeAttribute: (name) => delete attrs[name],
    style: {
      setProperty: (name, value) => (props[name] = value),
      removeProperty: (name) => delete props[name],
    },
  };
  const window = {
    __STAGING_APPEARANCE__: saved,
    location: { search: '' },
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: () => null },
  };
  vm.runInNewContext(bootSource, {
    window,
    document: { documentElement },
    URLSearchParams,
  });
  return { window, boot: window.__stagingAppearance, attrs, props };
}
for (const scheme of ['light', 'dark']) {
  assert.deepEqual(
    // Spread: the array comes from the vm's realm
    [...runBoot(null).boot.BUILT_IN_THEMES[scheme]],
    THEMES.filter((t) => t.scheme === scheme).map((t) => t.id),
    `${scheme} theme ids differ between appearance-boot.js and appearance.js`,
  );
}
assert.equal(
  runBoot({ mode: 'light', lightTheme: 'solarized' }).attrs['data-theme'],
  'daylight',
  'an unknown theme id falls back to the default',
);
assert.equal(
  runBoot({ mode: 'light', lightTheme: 'graphite' }).attrs['data-theme'],
  'daylight',
  'a dark theme in the light slot falls back to the default',
);
const partial = runBoot({
  mode: 'dark',
  darkTheme: 'custom-abcd1234',
  customThemes: [
    {
      id: 'custom-abcd1234',
      scheme: 'dark',
      seeds: { bg: '#402020', text: 'red' },
    },
  ],
});
assert.equal(partial.attrs['data-theme'], 'graphite', 'custom paints on base');
assert.equal(partial.attrs['data-theme-id'], 'custom-abcd1234');
assert.deepEqual(partial.props, { '--c-bg': '#402020' }, 'only hex seeds');

// React repaints with its own reading of the same prefs (normalizeAppearance,
// then the boot script's apply), so hand-edited prefs must not paint one
// theme first and another once React loads
function themeShown({ attrs, props }) {
  const seeds = Object.entries(props).filter(([k]) => k.startsWith('--c-'));
  return {
    theme: attrs['data-theme'],
    id: attrs['data-theme-id'] ?? null,
    scheme: attrs['data-scheme'],
    seeds: Object.fromEntries(seeds),
  };
}
function paintedByReact(saved) {
  const first = runBoot(saved);
  const previous = globalThis.window;
  globalThis.window = first.window;
  try {
    return runBoot(normalizeAppearance(saved));
  } finally {
    globalThis.window = previous;
  }
}
const custom = (id, scheme = 'dark') => ({
  id,
  name: 'X',
  scheme,
  seeds: { bg: '#402020' },
});
const manyCustom = Array.from({ length: 25 }, (_, i) =>
  custom(`custom-many${String(i).padStart(2, '0')}`),
);
const handEdited = {
  'unknown light id': { mode: 'light', lightTheme: 'solarized' },
  'dark id in the light slot': { mode: 'light', lightTheme: 'graphite' },
  'valid custom': {
    mode: 'dark',
    darkTheme: 'custom-abcd1234',
    customThemes: [custom('custom-abcd1234')],
  },
  'custom id of another shape': {
    mode: 'dark',
    darkTheme: 'custom-AB',
    customThemes: [custom('custom-AB')],
  },
  'custom id that is not a string': {
    mode: 'dark',
    darkTheme: 'custom-abcd1234',
    customThemes: [{ ...custom('x'), id: ['custom-abcd1234'] }],
  },
  'custom without a scheme': {
    mode: 'dark',
    darkTheme: 'custom-abcd1234',
    customThemes: [{ ...custom('custom-abcd1234'), scheme: 'dim' }],
  },
  'custom past the limit': {
    mode: 'dark',
    darkTheme: 'custom-many24',
    customThemes: manyCustom,
  },
  'last custom within the limit': {
    mode: 'dark',
    darkTheme: 'custom-many23',
    customThemes: manyCustom,
  },
  'invalid entry before a valid twin': {
    mode: 'dark',
    darkTheme: 'custom-abcd1234',
    customThemes: [
      { id: 'custom-abcd1234', scheme: 'dim' },
      custom('custom-abcd1234'),
    ],
  },
  'custom themes not a list': {
    mode: 'dark',
    darkTheme: 'custom-abcd1234',
    customThemes: { 0: custom('custom-abcd1234'), length: 1 },
  },
};
for (const [name, saved] of Object.entries(handEdited)) {
  assert.deepEqual(
    themeShown(runBoot(saved)),
    themeShown(paintedByReact(saved)),
    `boot and React paint different themes for: ${name}`,
  );
}
assert.equal(
  runBoot(handEdited['custom id of another shape']).attrs['data-theme-id'],
  undefined,
  'a custom id React drops is not painted at boot either',
);
assert.equal(
  runBoot(handEdited['last custom within the limit']).attrs['data-theme-id'],
  'custom-many23',
);

// A saved theme name cannot close the inline script or use $-patterns
const html = '<head><!-- staging:appearance (x) --></head>';
const injected = injectAppearance(html, {
  customThemes: [{ name: '</script><script>alert(1)</script> $& $1' }],
});
assert.ok(!injected.includes('</script><script>alert'), 'script breakout');
assert.ok(injected.includes('$&'), 'replacement patterns must stay literal');
assert.ok(
  injected.startsWith('<head><script>window.__STAGING_APPEARANCE__ = '),
);
assert.equal(
  injectAppearance(html, undefined),
  '<head><script>window.__STAGING_APPEARANCE__ = null;</script></head>',
);

console.log(
  `theme-contrast-verify: ${THEMES.length} themes pass AA and keep their meaning colors apart`,
);
