# DESIGN.md

The visual system of Staging. Staging is an **operate** surface: people review a
diff in flow, many times a day. The tool should disappear into the task;
character lives in precise details, the theme system, and one signature moment.

## Color

- Every color is a token. Themes (`src/themes.css`) define ~25 seed colors
  (`--c-*`); everything components use is derived from them. Never hard-code a
  color or reach for a `--c-*` seed from a component.
- Roles:
  - Surfaces: `--bg-body` (canvas), `--bg-surface` (cards, panels),
    `--bg-surface-2` (recessed areas), `--bg-hover`, `--bg-selected`.
  - Text: `--text-1` primary, `--text-2` secondary, `--text-3` faint (still
    ≥ 4.5:1). No other grays.
  - Lines: `--border-1` (controls), `--border-2` (dividers inside surfaces).
  - Accent: `--accent` fills primary actions, selection and focus only.
    Accent-colored **text** uses `--accent-text`; text **on** an accent fill
    uses `--on-accent`. The accent is never decoration.
  - Diff and status: `--add-*`, `--del-*`, `--status-modified-*`,
    `--comment-*`, toasts. These keep their meaning in every theme.
- Light vs dark rules go under `[data-scheme='dark']`, never a theme id.
- A built-in theme declares only `--c-*` seeds (what a custom theme copies);
  scheme parameters such as `--tint-selected` are shared by every theme of a
  scheme. `--bg-selected` is the accent at `--tint-selected` over 4% text.
- Built-in palettes are checked by `tests/theme-contrast-verify.js`: WCAG AA
  for text, and the colors that carry meaning kept apart (`SEPARATION` in
  `src/utils/appearance.js`): accent from added, removed and modified;
  modified from removed; the selected fill from diff rows, and visibly
  carrying the accent. The theme editor shows the same checks for a custom
  palette.

## Type

Two families, two jobs (chosen by the user; defaults Geist + Geist Mono):

- `--font-ui`: all interface chrome. Buttons, labels, menus, headings,
  sidebar file names, comments, modals, toasts.
- `--font-code`: only code and machine text. Diff lines, line numbers, hunk
  headers, file paths in diff headers, branch and commit names, hashes,
  keyboard keys, `+12 −3` stats. Code areas size with `--code-size` and use
  `font-variant-ligatures: var(--code-ligatures)`.

Monospace is never a costume for "technical". Numbers that sit in columns or
change in place use `font-variant-numeric: tabular-nums`.

Scale (px, fixed, not fluid): 11 (micro, sparingly) · 12 (meta, labels) ·
13 (UI base) · 14 (emphasis, panel titles) · 15–16 (dialog titles).
Weights: 400 body, 500 controls, 600 labels/titles. Sentence case everywhere;
no uppercase shouting except single-letter status glyphs. No eyebrow labels
above headings.

## Shape and depth

- Radii: `--radius-sm` 8px for controls and inputs, 12px for cards and panels,
  16px for floating sheets, pills (`999px`) for header buttons and chips.
- Shadows come from `--shadow-sm|md|lg|overlay` (offset + soft blur, tinted
  per scheme). No zero-blur offset shadows, no glow halos.
- Selection is a fill (`--bg-selected`) or a full ring, never a stripe down
  one side of a box.

## Motion

- One authored moment: changing theme spreads the new palette as a circle
  from the control that asked for it (`withThemeReveal` in
  `src/utils/appearance.js`, a view transition).
- Everything else is feedback, state or continuity, 120–250 ms:
  `--motion-fast` 150, `--motion-base` 200, `--motion-slow` 300.
  Arrivals ease with `--ease-out` (`cubic-bezier(0.16, 1, 0.3, 1)`); exits are
  faster than entrances. No bounce, no page-load choreography.
- Hover never moves the hovered element; let a child carry any motion.
- Animate transform, opacity, clip-path, filter, color; never layout
  properties.
- Every animation has a `prefers-reduced-motion` path that keeps meaning
  (color/opacity) and drops travel.

## States

Every control has default, hover, focus-visible, active, disabled, and where
relevant loading and error. Focus is a 2px `--focus-ring` outline (or ring
shadow) with offset; never removed. Browser surfaces are themed too:
`::selection`, caret, scrollbars, range inputs.

## Components to reuse

- Icon buttons in bars: 30×30 round, `--text-2` → `--text-1` + `--bg-hover`.
- `.btn`, `.btn-primary` (accent fill), `.btn-secondary` (outline).
- Appearance sheet: `src/components/AppearancePanel.jsx` (non-modal: the
  review stays visible so changes are judged on the real diff).
