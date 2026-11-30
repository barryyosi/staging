// Where focus goes once a preview comment form or card closes: the + of the
// block it belongs to, else (a file comment) the file's comment button.
// `from` is the element that had focus inside the form or card; a form or
// card sits after its block, so walk back to it.
export function previewFocusTarget(from) {
  let node = from?.closest?.(
    '.preview-comment-form-wrap, .preview-comment-bubble',
  );
  while (node && !node.classList.contains('preview-block')) {
    node = node.previousElementSibling;
  }
  return node ? { block: node.dataset.blockIndex } : { file: true };
}

export function previewBlockAdd(container, block) {
  return container?.querySelector(
    `.preview-block[data-block-index="${block}"] > .preview-block-add`,
  );
}

// A line to focus once its file's card shows it again. Applying an inline
// line edit reloads every diff, which re-mounts the cards, so the card that
// asked is gone by then; the new one takes this as it renders (DiffViewer).
// It lapses after a few seconds, and as soon as the reader presses or
// focuses anything outside the edit: the reload may destroy what they
// chose, but the line must not take focus back from them.
const PENDING_LINE_MS = 5000;
let pendingLine = null;

// Pressing, focusing, wheeling or paging anywhere outside the edit
const MOVE_ON_EVENTS = [
  'focusin',
  'pointerdown',
  'wheel',
  'touchmove',
  'keydown',
];

// Paging keys scroll the page even from the edit's own input
const PAGING_KEYS = new Set(['PageUp', 'PageDown']);

function movedOn(event) {
  if (event.type === 'keydown' && PAGING_KEYS.has(event.key)) {
    clearPendingLine();
    return;
  }
  if (!event.target.closest?.('.line-edit-wrap')) clearPendingLine();
}

export function focusLineWhenShown({ filePath, line, lineType }) {
  clearPendingLine();
  pendingLine = {
    filePath,
    line,
    lineType,
    until: performance.now() + PENDING_LINE_MS,
  };
  for (const type of MOVE_ON_EVENTS) {
    document.addEventListener(type, movedOn, { capture: true, passive: true });
  }
}

export function pendingLineFor(filePath) {
  if (pendingLine && performance.now() > pendingLine.until) clearPendingLine();
  return pendingLine?.filePath === filePath ? pendingLine : null;
}

export function clearPendingLine() {
  pendingLine = null;
  for (const type of MOVE_ON_EVENTS) {
    document.removeEventListener(type, movedOn, { capture: true });
  }
}

// An action that can take away the focused control (a hunk's actions, a
// file's card or sidebar row) notes where focus was first, then hands it to
// the nearest thing still there once the diff has updated in place: the
// same kind of button on the hunk now in that slot of the same section
// (staged or unstaged), never a destructive one in its place; else the
// card's first header button; else the next (or previous) card, brought to
// where the removed card was; in the sidebar, the row now in its place.
const FILE_ROW =
  '#file-list-items .file-list-item, #file-list-items .file-tree-file';
const SAFE_HUNK_ACTION =
  '[aria-label="Unstage hunk"], [aria-label="Stage hunk"]';

const sectionHunks = (card, unstaged) =>
  [...card.querySelectorAll('tbody.hunk-tbody')].filter(
    (tbody) => tbody.classList.contains('unstaged-hunk-tbody') === unstaged,
  );

export function noteFocusPlace() {
  const active = document.activeElement;
  if (!active || active === document.body) return null;
  const row = active.closest?.(FILE_ROW);
  if (row) {
    return {
      active,
      row: [...document.querySelectorAll(FILE_ROW)].indexOf(row),
    };
  }
  const card = active.closest?.('.diff-file');
  if (!card) return { active };
  const hunk = active.closest('tbody.hunk-tbody');
  const unstaged = Boolean(hunk?.classList.contains('unstaged-hunk-tbody'));
  return {
    active,
    label: active.getAttribute('aria-label'),
    path: card.dataset.filePath,
    cardTop: card.getBoundingClientRect().top,
    nextPath: card.nextElementSibling?.dataset?.filePath,
    previousPath: card.previousElementSibling?.dataset?.filePath,
    unstaged,
    hunk: hunk ? sectionHunks(card, unstaged).indexOf(hunk) : -1,
  };
}

const cardFor = (path) =>
  path
    ? [...document.querySelectorAll('.diff-file')].find(
        (el) => el.dataset.filePath === path,
      )
    : null;

const headerControl = (card) =>
  card?.querySelector('.diff-file-header button:not(:disabled)');

function hunkControl(card, place) {
  if (place.hunk < 0) return null;
  const hunks = sectionHunks(card, place.unstaged);
  const hunk = hunks[place.hunk] ?? hunks[place.hunk - 1];
  if (!hunk) return null;
  const same = place.label
    ? hunk.querySelector(`[aria-label="${CSS.escape(place.label)}"]`)
    : null;
  return same ?? hunk.querySelector(SAFE_HUNK_ACTION);
}

// The card that takes the removed one's place starts where it did (below
// the header), rather than leaving the reader deep in other files
function bringToPlace(card, savedTop) {
  const landing = parseFloat(getComputedStyle(card).scrollMarginTop) || 0;
  const top = card.getBoundingClientRect().top;
  const want = Math.max(savedTop, landing);
  if (top < landing || top > window.innerHeight) {
    window.scrollBy({ top: top - want, behavior: 'auto' });
  }
}

export function restoreFocusPlace(place) {
  if (!place) return;
  // Once the update has rendered: until the pressed control is gone (or
  // the update kept it), checked each frame for up to half a second
  let frames = 0;
  const attempt = () => {
    const active = document.activeElement;
    if (place.active.isConnected) {
      if (active === place.active && frames < 30) {
        frames += 1;
        requestAnimationFrame(attempt);
      }
      return;
    }
    if (active && active !== document.body) return;
    if (place.row != null) {
      const rows = [...document.querySelectorAll(FILE_ROW)];
      (rows[place.row] ?? rows[place.row - 1])?.focus({ preventScroll: true });
      return;
    }
    const card = cardFor(place.path);
    if (card) {
      (hunkControl(card, place) ?? headerControl(card))?.focus({
        preventScroll: true,
      });
      return;
    }
    // The next card takes the removed one's place; with none after it (the
    // last card), the page already ends at the previous one
    const next = cardFor(place.nextPath);
    if (next && place.cardTop != null) bringToPlace(next, place.cardTop);
    headerControl(next ?? cardFor(place.previousPath))?.focus({
      preventScroll: !!next,
    });
  };
  requestAnimationFrame(attempt);
}
