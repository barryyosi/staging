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
  document.addEventListener('focusin', movedOn, true);
  document.addEventListener('pointerdown', movedOn, true);
}

export function pendingLineFor(filePath) {
  if (pendingLine && performance.now() > pendingLine.until) clearPendingLine();
  return pendingLine?.filePath === filePath ? pendingLine : null;
}

export function clearPendingLine() {
  pendingLine = null;
  document.removeEventListener('focusin', movedOn, true);
  document.removeEventListener('pointerdown', movedOn, true);
}
