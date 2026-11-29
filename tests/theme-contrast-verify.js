// Checks every built-in theme in src/themes.css for WCAG AA contrast on the
// pairs the app actually paints (text on surfaces, syntax on diff rows,
// labels on the accent), that theme and font ids agree between the CSS and
// the catalog in src/utils/appearance.js, and that the saved appearance is
// injected into index.html without a way to break out of its script tag.
// Run with: node tests/theme-contrast-verify.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { contrastRatio, mixHex } from '../src/utils/color.js';
import { THEMES, UI_FONTS, CODE_FONTS } from '../src/utils/appearance.js';
import { injectAppearance } from '../lib/server.js';

const css = fs.readFileSync(
  new URL('../src/themes.css', import.meta.url),
  'utf8',
);
const fontsCss = fs.readFileSync(
  new URL('../src/fonts.css', import.meta.url),
  'utf8',
);

function readBlock(selector) {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `missing ${selector} in themes.css`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  const vars = {};
  for (const [, name, value] of body.matchAll(/--([a-z-]+):\s*([^;]+);/g)) {
    vars[name] = value.trim();
  }
  return vars;
}

function tintOf(scheme, name) {
  const block = readBlock(`.theme-scope[data-scheme='${scheme}']`);
  return parseFloat(block[name]);
}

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
for (const theme of THEMES) {
  const c = readBlock(`[data-theme='${theme.id}']`);
  const seed = (name) => {
    assert.ok(c[`c-${name}`], `${theme.id}: missing --c-${name}`);
    return c[`c-${name}`];
  };
  const tint = tintOf(theme.scheme, 'tint-diff');
  const strong = tintOf(theme.scheme, 'tint-diff-strong');
  const gutter = tintOf(theme.scheme, 'tint-gutter');
  const surface = seed('surface');
  const addBg = mixHex(seed('add'), tint, surface);
  const delBg = mixHex(seed('del'), tint, surface);
  const hover = mixHex(seed('text'), 6, surface);
  const hunk = mixHex(seed('info'), 7, surface);

  const pairs = [
    ['text / canvas', seed('text'), seed('bg'), 7],
    ['text / surface', seed('text'), surface, 7],
    ['muted / surface', seed('muted'), surface, 4.5],
    ['muted / hover', seed('muted'), hover, 4.5],
    ['faint / canvas', seed('subtle'), seed('bg'), 4.5],
    ['faint / hover', seed('subtle'), hover, 4.5],
    ['faint / hunk', seed('subtle'), hunk, 4.5],
    ['accent text / surface', seed('accent-text'), surface, 4.5],
    ['on accent / accent', seed('on-accent'), seed('accent'), 4.5],
    ['focus ring / canvas', seed('accent'), seed('bg'), 3],
    ['added / added row', seed('add'), addBg, 4.5],
    ['added / gutter', seed('add'), mixHex(seed('add'), gutter, surface), 4.5],
    ['removed / removed row', seed('del'), delBg, 4.5],
    [
      'removed / gutter',
      seed('del'),
      mixHex(seed('del'), gutter, surface),
      4.5,
    ],
    [
      'text / added word',
      seed('text'),
      mixHex(seed('add'), strong, surface),
      4.5,
    ],
    [
      'text / removed word',
      seed('text'),
      mixHex(seed('del'), strong, surface),
      4.5,
    ],
    ['modified / chip', seed('warn'), mixHex(seed('warn'), 16, surface), 4.5],
    ['info / surface', seed('info'), surface, 4.5],
    ...SYNTAX.flatMap((k) => [
      [`${k} / surface`, seed(`syn-${k}`), surface, 4.5],
      [`${k} / added row`, seed(`syn-${k}`), addBg, 4.5],
      [`${k} / removed row`, seed(`syn-${k}`), delBg, 4.5],
    ]),
  ];

  for (const [label, fg, bg, min] of pairs) {
    const ratio = contrastRatio(fg, bg);
    if (ratio < min) {
      failures++;
      console.error(
        `${theme.id}: ${label} is ${ratio.toFixed(2)}:1 (< ${min})`,
      );
    }
  }
}
assert.equal(failures, 0, `${failures} contrast pair(s) below AA`);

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

console.log(`theme-contrast-verify: ${THEMES.length} themes pass AA`);
