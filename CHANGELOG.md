# Changelog

## 0.8.0 - 2026-11-30

### Features
- Themes. An appearance panel (the palette button in the header, or `T`) offers twelve built-in themes, each shown as a live thumbnail of the review screen: Daylight, Riso, Orchard, Fjord, Ink and Classic Light; Graphite, Ember, Tidepool, Afterglow, Void and Classic Dark. Choose one light and one dark theme and a mode (light, dark or follow the system); in VS Code the extension's theme still decides light or dark. Changing theme spreads the new palette as a circle from the control you used (a cross-fade with reduced motion); changes faster than the circle apply at once, and a click while it spreads ends it and works as usual. On windows 1200px and wider the panel sits beside the review instead of covering it (1440px and wider in side-by-side view).
- Make your own theme from any theme: pick its colors with the whole app as the live preview, and a readability check shows the contrast of each pair, measured on the tinted rows where it is drawn, as you edit. A second list warns when colors that carry meaning (accent, added, removed, modified, the selected row) are too close to tell apart. Custom themes appear in the gallery and can be edited or deleted.
- Fonts. The interface now uses a sans-serif and only code is monospace. Pick both separately (eight interface fonts, ten code fonts, Geist and Geist Mono by default), plus the code size and ligatures.
- Appearance settings are kept in `~/.staging-prefs.json` and served inline with the page, so they survive relaunching on a new port and the first frame is already in your theme. A change made just before reloading or closing the tab is kept.
- `s` switches between unified and side-by-side view, also once a narrow header has dropped its button; like the button, it keeps the file you are reading in place.
- `t` flips between your light and dark theme and `T` opens the panel, in the review and in standalone preview, also while a theme card, option or slider has focus.

### Changes
- Fonts ship with the app instead of loading from Google Fonts, so staging no longer makes that request on every launch and looks the same offline.
- Every built-in palette meets WCAG AA contrast for text (also on selected rows), syntax colors on added and removed lines, and controls, and keeps its selection, accent and syntax colors clearly apart from the added and removed colors, its accent apart from the Modified color, and Modified apart from removed (checked by `tests/theme-contrast-verify.js`). Selected rows carry the theme's accent. Built-in themes are made of the same seed colors a custom theme copies, so "make your own" starts from an exact copy. Classic Light (the previous look) has slightly darker secondary text and an ochre Modified color, so a modified file's dot no longer looks like a deleted one.
- A design pass over the whole interface. Labels are in sentence case in the interface font. The header reads as one line (project, branch, "2 of 5 reviewed"), groups its view, appearance and help buttons, and makes "Send to agent" the one filled button, as is Commit in the commit dialog. Every menu shares one style and is opaque, and every control and text field shows a solid focus ring from the keyboard.
- As the window narrows, the header drops its least important pieces first, never scrolls sideways, and keeps the project name whole down to 640px. Anything it drops still works by its shortcut.
- Menus work from the keyboard: ArrowDown or ArrowUp on a menu button opens it on the first or last item, arrows, Home, End and typing a letter move through items, Escape returns to the menu button. Clicking a menu's button again closes it, clicking outside a menu leaves focus where you clicked, and popovers close when Tab leaves them. Header menus open above the appearance panel.
- Escape closes only the topmost thing (a menu, popover, dialog, panel or comment form); it no longer also folds every open comment card.
- Inline comment cards open just below their line with a pointer up at it, so the line stays readable, and in side-by-side view over their own half. The comment you just posted or saved stays open until you move on, one at a time. After a second comment on a line, the pager shows the new one.
- Side-by-side view keeps both halves the same width and fully on screen; long lines wrap inside their half, at their own indent, instead of scrolling sideways.
- Selecting a range of lines to comment on keeps added and removed lines in their colors. The gutter `+` and the hunk actions show on hover and keyboard focus, not after a mouse click. Tabs in diffs are four columns wide, as in preview.
- On narrow windows the file sidebar takes at most about a third of the width, and below 720px the file list sits above the diff, with its search and filters kept in view above the rows. Your sidebar width comes back when the window grows.
- Keyboard focus is never hidden under the sticky headers, returns to where it came from when the theme editor, the panel or a menu closes, and typing in a field never triggers a shortcut. After you post, save, cancel or delete a comment, or finish editing a line, focus stays on that line (or preview block), so Tab carries on inside the file; in standalone preview too. Dismissing comments in the comments panel keeps focus in the panel, and a dialog opened from a popover hands focus back to the popover's button.
- Diff rows, line numbers and the inline editor follow the chosen code size. The comment box grows with its text, and shortcuts are written as keycaps (Ctrl Enter, ⌘ Enter).
- Jumps to files and comments land at once when the system asks for reduced motion.
- Marking the last file reviewed closes the progress ring with a check.
- Retrying after "Could not reach the staging server" keeps the message up and says "Retrying…".

### Fixes
- Clicking a comment in the comments panel opens it in its own file; it could open the same line number in another file. It also expands a collapsed file and switches between Diff and Preview as needed.
- The comments dropdown, and the project, worktree and compare menus with long branch names, stay inside the window at narrow widths; long branch names in the compare menu end in an ellipsis instead of pushing its hints out of view.
- The line-stats popover on the progress ring no longer pulls focus back when you click elsewhere; clicking the ring again closes it.
- In side-by-side view the hunk actions no longer cover the gutter `+`, so clicking `+` can no longer unstage a hunk.
- Pressing Ctrl/Cmd+Enter twice when posting a comment no longer opens the commit dialog.
- Pressing `j` or `k` several times quickly moves that many files, and the first `j` after loading moves to the second file.
- `x` collapses the file you are on (the one `j` and `k` step from), and pressing it again opens it back; `z` keeps that file in view; `G` reaches the last file even when it is not loaded yet (unless you move on meanwhile). Shortcuts wait while the What's New dialog is open.
- Ctrl/Cmd+Enter asks first when review items are unsent, as the Commit button does.
- A reviewed file opens again when its review mark lapses because the file changed.
- Collapsed context reads "1 line", not "1 lines".
- Files that end in a change no longer scroll a few pixels inside their card.
- Staging, unstaging or reverting a hunk or file, or editing a line, updates the diff in place: the page no longer jumps to the top, the file search survives, other files keep their expanded context and preview, and focus moves to the nearest hunk, row or file when the one you used is gone (never onto a destructive button in its place). A second hunk action (stage, unstage or revert) sent right after the first no longer fails as stale.
- In unified view, editing a line no longer also opens an editor on the removed line with the same number, where Enter rewrote the staged line to its old text.
- Enter on the general note's or a comment's dismiss button in the comments panel dismisses it instead of opening or jumping to it.

## 0.7.0 - 2026-09-19

### Features
- A comment goes to the agent exactly once. Sending marks what went out as sent: it stays inline and in the panel, dimmed with a "sent" chip, and the next send carries only what is new. Editing a sent comment sends its new text again; the general note works the same way. Comments whose file changed since are listed as "file changed" in the panel's "Earlier" section (previously "Stale"), with one "Clear earlier" button for both. Header and sidebar badges count what the next send carries.

## 0.6.0 - 2026-09-15

### Features
- Review state survives closing the tab and relaunching staging. Comments, the general note and the files marked reviewed are kept on disk per repository (`~/.staging-reviews/`, served by the local server through `GET`/`PUT /api/review-state`), each with a fingerprint of the file's diff. On the next open, files whose diff is unchanged come back reviewed, comments on unchanged files come back live, and comments on files that changed since come back as stale: listed in a separate panel section for reference, not shown inline and not sent to the agent, with a "Clear stale" button. The diff summary now carries that fingerprint (`fingerprint`, the two blob ids of each file's diff).

- Markdown and HTML preview gains two actions: copy the file's text to the clipboard, and edit the file in place. In a repository the edit replaces the staged copy (written to the working tree and re-staged, like a line edit); in standalone preview it writes the document. A save is refused when the file has unstaged working tree changes it would drop; line edits now get the same guard.

### Changes
- The review no longer switches to the open pull request's target branch on its own. Detection still shows the request in the compare picker and names it in the handoff; pass `--pr` (or set `basePullRequest: true`) to open the review against the request's target.

## 0.5.0 - 2026-09-15

### Features
- Detect the open pull or merge request for the checked-out branch through the platform CLI already signed in on the machine (`gh`, `glab`, `az repos`) and default the review to its target branch, so the agent receives a review of the request itself. The compare picker shows the request, links to it, and the handoff names it. Opt out with `detectPullRequest: false`; force a platform for self-hosted remotes with `pullRequestProvider`.

## 0.4.0 - 2026-09-15

### Features
- Compare the review against a base branch: pick one from the header, pass `--base <branch>`, or set `baseBranch` in `.stagingrc.json`. The diff then covers everything the branch adds on top of its merge-base with that branch, committed and staged alike.

## 0.3.0 - 2026-09-06

### Features
- Side-by-side (split) diff layout with a global toggle.
- Standalone markdown and HTML file preview mode.
- Inline block comments in markdown previews, anchored to source lines, in both the diff view and the standalone preview.
- Drag the `+` gutter button to comment on a range of lines. Ranges are sent to the agent as `Lines a-b`.

### Fixes
- The update prompt shows the commit behind each version and how many commits are new, so it can no longer read "v0.2.0 → v0.2.0" when the version number was not bumped.
- The update prompt lists every changelog entry since the running version, and falls back to the new commits when the changelog has no entry for them.
- A checkout that was updated but not restarted now asks for a restart instead of reporting up to date.
- Preview comments send the agent their current line after a live reload instead of a stale one.
- Clipboard sends stay inside the click gesture (Safari) and report a refused write instead of claiming success.
- The block comment button in previews is reachable and clickable; reopening an open block form keeps its draft.
- Hunk actions are preserved for deletion-only rows in split view.

## 0.2.0 - 2026-03-21

### Features
- Open a "What's New" modal as soon as Staging detects a newer version on `origin/main`.
- Show the current version, the available version, and the latest feature highlights before the user updates.

### Fixes
- Keep update prompts tied to the remote changelog so the modal describes the version that will actually be installed.
- Let users dismiss the update prompt without losing access to it by reopening it from the header update indicator.

## 0.1.0 - 2026-03-20

### Features
- Initial release of Staging with staged diff review, inline comments, and agent handoff flows.

### Fixes
- First public release.
