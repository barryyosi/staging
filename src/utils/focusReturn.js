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
