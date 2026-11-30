import { useState, useRef, useEffect } from 'react';
import KeyCombo from './KeyCombo';
import { holdSubmitChord, isSubmitChord } from '../utils/submitChord';
import CommentRow from './CommentRow';

export default function CommentForm({
  initialContent,
  onSubmit,
  onCancel,
  stackIndex = 0,
  colSpan = 3,
  side = null,
}) {
  const [value, setValue] = useState(initialContent || '');
  const textareaRef = useRef(null);
  const canSubmit = value.trim().length > 0;

  useEffect(() => {
    const ta = textareaRef.current;
    if (ta) {
      ta.focus();
      if (initialContent) {
        ta.selectionStart = ta.value.length;
      }
    }
  }, [initialContent]);

  function handleKeyDown(e) {
    if (canSubmit && isSubmitChord(e)) {
      e.preventDefault();
      holdSubmitChord();
      onSubmit(value);
    }
    // Taken here: the diff's own Escape (fold every open card) skips it
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  }

  return (
    <CommentRow
      className="comment-form-row"
      stackIndex={stackIndex}
      colSpan={colSpan}
      side={side}
    >
      <div className="comment-form">
        <div className="comment-form-input-wrap">
          <textarea
            ref={textareaRef}
            placeholder="Leave a comment…"
            rows="2"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label="Comment"
          />
          <div className="comment-form-actions">
            <span className="comment-form-hint">
              <KeyCombo mod keys={['Enter']} />
              <span className="comment-form-hint-label">
                to {initialContent ? 'save' : 'comment'}
              </span>
            </span>
            <button
              className="btn btn-sm btn-secondary"
              onClick={onCancel}
              type="button"
            >
              Cancel
            </button>
            <button
              className="btn btn-sm btn-primary"
              onClick={() => onSubmit(value)}
              disabled={!canSubmit}
              type="button"
            >
              {initialContent ? 'Save' : 'Comment'}
            </button>
          </div>
        </div>
      </div>
    </CommentRow>
  );
}
