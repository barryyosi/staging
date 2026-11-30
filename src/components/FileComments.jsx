import { useState, useRef, useEffect } from 'react';
import KeyCombo from './KeyCombo';
import { holdSubmitChord, isSubmitChord } from '../utils/submitChord';
import { isFreshComment } from '../utils/freshComment';
import SentBadge from './SentBadge';

export function FileCommentBubble({ comment, onEdit, onDelete }) {
  const [isFresh] = useState(() => isFreshComment(comment));
  return (
    <div
      className={`file-comment-row${comment.sentAt ? ' is-sent' : ''}`}
      data-comment-id={comment.id}
    >
      <div className={`comment-bubble${isFresh ? ' is-fresh' : ''}`}>
        <div className="comment-bubble-head">
          {/* The card it sits in already names the file */}
          <span className="comment-loc is-file" title={comment.file}>
            <span className="comment-loc-text">File comment</span>
          </span>
          {comment.sentAt && <SentBadge />}
          <div className="comment-actions">
            <button type="button" onClick={() => onEdit(comment)}>
              Edit
            </button>
            <button
              type="button"
              className="comment-action-delete"
              onClick={() => onDelete(comment.id)}
            >
              Delete
            </button>
          </div>
        </div>
        <div className="comment-text">{comment.content}</div>
      </div>
    </div>
  );
}

export function FileCommentForm({ initialContent, onSubmit, onCancel }) {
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
    <div className="file-comment-row">
      <div className="comment-form">
        <div className="comment-form-input-wrap">
          <textarea
            ref={textareaRef}
            placeholder="Leave a file comment…"
            rows="2"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label="File comment"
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
    </div>
  );
}
