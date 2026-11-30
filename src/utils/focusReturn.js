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

function movedOn(event) {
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
// the nearest thing still there once the diff has updated in place, without
// scrolling: the same hunk slot or the one before it in that card, else the
// card's header button, else the next (or previous) card; in the sidebar,
// the row now in its place.
const FILE_ROW =
  '#file-list-items .file-list-item, #file-list-items .file-tree-file';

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
  return {
    active,
    path: card.dataset.filePath,
    nextPath: card.nextElementSibling?.dataset?.filePath,
    previousPath: card.previousElementSibling?.dataset?.filePath,
    hunk: hunk
      ? [...card.querySelectorAll('tbody.hunk-tbody')].indexOf(hunk)
      : -1,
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

function nearestTarget(place) {
  if (place.row != null) {
    const rows = [...document.querySelectorAll(FILE_ROW)];
    return rows[place.row] ?? rows[place.row - 1];
  }
  const card = cardFor(place.path);
  if (card) {
    const hunks = [...card.querySelectorAll('tbody.hunk-tbody')];
    const hunk =
      place.hunk >= 0 ? (hunks[place.hunk] ?? hunks[place.hunk - 1]) : null;
    return (
      hunk?.querySelector('.hunk-action-pill button') ?? headerControl(card)
    );
  }
  return headerControl(cardFor(place.nextPath) ?? cardFor(place.previousPath));
}

export function restoreFocusPlace(place) {
  if (!place) return;
  // After the update has rendered
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (place.active.isConnected || (active && active !== document.body))
      return;
    nearestTarget(place)?.focus({ preventScroll: true });
  });
}
