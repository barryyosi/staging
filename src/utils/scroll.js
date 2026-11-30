// Scrolling helpers shared by every jump in the app (file and comment jumps,
// the sidebar following the active file).

// A long smooth scroll is travel; with reduced motion the jump lands at once
export function scrollBehavior() {
  if (typeof window === 'undefined' || !window.matchMedia) return 'smooth';
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth';
}

// Height of the sticky app header, from the --app-header-height token
export function appHeaderHeight() {
  const value = getComputedStyle(document.documentElement).getPropertyValue(
    '--app-header-height',
  );
  return parseFloat(value) || 64;
}

// Scrolls `container` (a scrolling list) just enough to show `el`, like
// scrollIntoView({ block: 'nearest' }) but without moving the page or any
// other ancestor: the sidebar follows the active file without pulling the
// window up to it where the list sits above the diff
export function scrollIntoViewWithin(container, el) {
  const box = container.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  // The container's scroll padding is room kept clear, as native focus
  // scrolling keeps it (the narrow file list's fade)
  const style = getComputedStyle(container);
  const top = box.top + (parseFloat(style.scrollPaddingTop) || 0);
  const bottom = box.bottom - (parseFloat(style.scrollPaddingBottom) || 0);
  const delta =
    rect.top < top
      ? rect.top - top
      : rect.bottom > bottom
        ? rect.bottom - bottom
        : 0;
  if (delta !== 0) {
    container.scrollBy({ top: delta, behavior: scrollBehavior() });
  }
}

// A jump to a comment from the Comments popover: the comment's file card
// opens whatever stands in the way (a collapsed body, the other view mode,
// the line's folded card) and brings the comment into view (DiffViewer
// listens). False when the file has no card yet (not loaded).
export const REVEAL_COMMENT_EVENT = 'staging:reveal-comment';

export function revealComment(comment) {
  // Matched by property, so a path with a quote in it cannot break a selector
  const card = [...document.querySelectorAll('.diff-file')].find(
    (el) => el.dataset.filePath === comment.file,
  );
  if (!card) return false;
  card.dispatchEvent(
    new CustomEvent(REVEAL_COMMENT_EVENT, { detail: comment }),
  );
  return true;
}

// Where a preview comment shows inside `container`: its highlighted quote,
// else its card, else (a block comment with no quote) the block itself.
// Block indexes repeat across previews, hence the container.
export function previewCommentTarget(container, comment) {
  if (!container) return null;
  const id = CSS.escape(String(comment.id));
  return (
    container.querySelector(
      `mark.preview-highlight[data-comment-id="${id}"]`,
    ) ??
    container.querySelector(
      `.preview-comment-bubble[data-comment-id="${id}"]`,
    ) ??
    container.querySelector(
      `.preview-block[data-block-index="${comment.blockIndex}"]`,
    )
  );
}
