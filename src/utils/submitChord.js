// Ctrl/Cmd+Enter posts a comment, and the same chord elsewhere opens the
// commit dialog. Once a form posts with it, focus moves on to the line, so a
// second Enter with the modifier still held (a double press, or a held key
// repeating) would run on into the commit shortcut. Until the modifier is let
// go, that Enter is taken as part of the same post and dropped.
export function holdSubmitChord() {
  function swallow(e) {
    if (!e.ctrlKey && !e.metaKey) {
      release();
      return;
    }
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
  }
  function handleKeyUp(e) {
    if (e.key === 'Control' || e.key === 'Meta') release();
  }
  function release() {
    document.removeEventListener('keydown', swallow, true);
    document.removeEventListener('keyup', handleKeyUp, true);
    window.removeEventListener('blur', release);
  }
  document.addEventListener('keydown', swallow, true);
  document.addEventListener('keyup', handleKeyUp, true);
  window.addEventListener('blur', release);
}

export function isSubmitChord(e) {
  return e.key === 'Enter' && (e.ctrlKey || e.metaKey);
}
