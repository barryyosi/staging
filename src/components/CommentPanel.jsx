import { useState, useRef, useEffect, useCallback, memo } from 'react';
import { flushSync } from 'react-dom';
import { X, Quote, StickyNote, History, Check, Plus } from 'lucide-react';
import KeyCombo from './KeyCombo';
import { describeLines } from '../utils/format';
import { slugify } from '../utils/escape';
import { commentStatus } from '../utils/reviewStorage';
import { holdSubmitChord, isSubmitChord } from '../utils/submitChord';
import {
  previewCommentTarget,
  revealComment,
  scrollBehavior,
} from '../utils/scroll';

// The control a keyboard user lands on once the note is no longer being
// edited: the saved note, or the button that adds one
const GENERAL_NOTE_ENTRY = '.general-note-card, .general-note-empty';

// Dismissing takes away what had focus. Focus moves on to the item now in
// its place (else the one before, else the general note entry) and so stays
// in the popover, which remains open. A control still there and enabled
// afterwards (a confirm the reader declined) keeps it.
function dismissKeepingFocus(control, change) {
  const list = control
    .closest('.comments-dropdown')
    ?.querySelector('.comment-list');
  const items = () =>
    list ? [...list.querySelectorAll('.panel-comment-item')] : [];
  const index = items().indexOf(control.closest('.panel-comment-item'));
  flushSync(change);
  if (!list || (control.isConnected && !control.disabled)) return;
  const left = items();
  // While the note is being edited its editor stands in for the entry
  (
    left[index] ??
    left[index - 1] ??
    list.querySelector(`${GENERAL_NOTE_ENTRY}, .general-note-textarea`)
  )?.focus();
}

function GeneralNoteSection({
  generalNote,
  generalNotePending = true,
  isEditing,
  onToggleEdit,
  onSave,
  onClear,
}) {
  const [draft, setDraft] = useState(generalNote || '');
  const sectionRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => {
    if (isEditing && textareaRef.current) {
      textareaRef.current.focus();
      if (generalNote) {
        textareaRef.current.selectionStart = textareaRef.current.value.length;
      }
    }
  }, [isEditing, generalNote]);

  // Leaving the editor remounts this section (CommentPanel keys it by mode),
  // so the next control is found through the list that holds it. Focus
  // moves before the browser can drop it to the page, and stays in the
  // popover, which remains open
  const leaveEditor = (change) => {
    const list = sectionRef.current?.parentElement;
    flushSync(change);
    list?.querySelector(GENERAL_NOTE_ENTRY)?.focus();
  };

  const save = () => leaveEditor(() => onSave(draft));
  const cancel = () => leaveEditor(() => onToggleEdit(false));

  // Dismissing the note swaps its card for the add button in place
  const dismiss = () => {
    const section = sectionRef.current;
    flushSync(onClear);
    section?.querySelector(GENERAL_NOTE_ENTRY)?.focus();
  };

  function handleKeyDown(e) {
    if (isSubmitChord(e) && draft.trim()) {
      e.preventDefault();
      holdSubmitChord();
      save();
    }
    // The editor is the topmost layer for this Escape: it closes the editor,
    // not the popover around it
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  }

  if (isEditing) {
    return (
      <div className="general-note-section" ref={sectionRef}>
        <div className="general-note-label">
          <StickyNote size={12} strokeWidth={1.5} />
          General note
        </div>
        <div className="general-note-input-wrap">
          <textarea
            ref={textareaRef}
            className="general-note-textarea"
            placeholder="Write a general review note…"
            rows="3"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            aria-label="General review note"
          />
          <div className="general-note-actions">
            <span className="comment-form-hint">
              <KeyCombo mod keys={['Enter']} />
              <span className="comment-form-hint-label">to save</span>
            </span>
            <button
              className="btn btn-sm btn-secondary"
              onClick={cancel}
              type="button"
            >
              Cancel
            </button>
            <button
              className="btn btn-sm btn-primary"
              onClick={save}
              disabled={!draft.trim()}
              type="button"
            >
              Save
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (generalNote) {
    return (
      <div className="general-note-section" ref={sectionRef}>
        <div className="general-note-label">
          <StickyNote size={12} strokeWidth={1.5} />
          General note
          {!generalNotePending && (
            <span className="panel-status-chip is-sent" title="Already sent">
              <Check size={11} strokeWidth={2.25} aria-hidden="true" />
              Sent
            </span>
          )}
        </div>
        <div
          className={`general-note-card panel-comment-item${generalNotePending ? '' : ' is-sent'}`}
          role="button"
          tabIndex={0}
          onClick={() => onToggleEdit(true)}
          onKeyDown={(e) => {
            // The card's own keys; Enter on its dismiss button is the button's,
            // and Ctrl/Cmd+Enter is the commit shortcut's
            if (e.target !== e.currentTarget) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            onToggleEdit(true);
          }}
        >
          <button
            className="panel-dismiss-btn"
            type="button"
            aria-label="Dismiss general note"
            title="Dismiss general note"
            onClick={(e) => {
              e.stopPropagation();
              dismiss();
            }}
          >
            <X size={14} strokeWidth={1.5} />
          </button>
          <div className="panel-comment-text">{generalNote}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="general-note-section" ref={sectionRef}>
      <button
        className="general-note-empty"
        onClick={() => onToggleEdit(true)}
        type="button"
      >
        <StickyNote size={14} strokeWidth={1.5} aria-hidden="true" />
        Add a general note
      </button>
    </div>
  );
}

// What the next send carries, apart from what went out already (see
// commentStatus): sent comments still point at valid lines, stale ones sit
// on a file that changed since, so the line they name may no longer exist
function splitByStatus(commentsByFile) {
  const pending = [];
  const previous = [];
  for (const [file, comments] of Object.entries(commentsByFile)) {
    const next = comments.filter((c) => commentStatus(c) === 'pending');
    const done = comments.filter((c) => commentStatus(c) !== 'pending');
    if (next.length > 0) pending.push([file, next]);
    if (done.length > 0) previous.push([file, done]);
  }
  return { pending, previous };
}

const STATUS_CHIP = {
  sent: { label: 'Sent', title: 'Already sent to the agent' },
  stale: {
    label: 'File changed',
    title: 'The file changed since; this was probably addressed',
  },
};

function CommentLocation({ comment }) {
  if (comment.lineType === 'file') {
    return <span className="panel-line-ref-label">File comment</span>;
  }
  if (comment.lineType === 'preview') {
    // Quote only, no line number: the panel reads the store, whose srcLine
    // goes stale as soon as the document is edited above the comment. The
    // bubble and the agent payload resolve it against the current render;
    // showing the stored one here would contradict both.
    const label = comment.selectedText || comment.anchorText || '';
    return (
      <span className="panel-quote-ref">
        <Quote size={12} strokeWidth={1.5} aria-hidden="true" />
        {label.length > 50 ? label.slice(0, 50) + '…' : label}
      </span>
    );
  }
  return describeLines(comment);
}

function GroupHeading({ file, count }) {
  return (
    <h3 title={file}>
      <span className="panel-group-path">{file}</span>
      {count > 1 && <span className="panel-group-count">{count}</span>}
    </h3>
  );
}

function CommentItem({ comment, onActivate, onDelete }) {
  const status = commentStatus(comment);
  const chip = STATUS_CHIP[status];
  return (
    <div
      className={`panel-comment-item${status === 'pending' ? '' : ` is-${status}`}`}
      role="button"
      tabIndex={0}
      onClick={() => onActivate(comment)}
      onKeyDown={(event) => {
        // The item's own keys; Enter on its dismiss button is the button's,
        // and Ctrl/Cmd+Enter is the commit shortcut's
        if (event.target !== event.currentTarget) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onActivate(comment);
      }}
    >
      <button
        className="panel-dismiss-btn"
        type="button"
        aria-label="Dismiss comment"
        title="Dismiss comment"
        onClick={(e) => {
          e.stopPropagation();
          dismissKeepingFocus(e.currentTarget, () => onDelete(comment.id));
        }}
      >
        <X size={14} strokeWidth={1.5} />
      </button>
      <div className="panel-line-ref">
        <CommentLocation comment={comment} />
        {chip && (
          <span className={`panel-status-chip is-${status}`} title={chip.title}>
            {status === 'sent' && (
              <Check size={11} strokeWidth={2.25} aria-hidden="true" />
            )}
            {chip.label}
          </span>
        )}
      </div>
      <div className="panel-comment-text">{comment.content}</div>
    </div>
  );
}

function CommentPanel({
  id,
  commentsByFile,
  reviewItemCount,
  previousCount = 0,
  onDeleteComment,
  onDismissAll,
  onClearPrevious,
  onSelectComment,
  onSelectFile,
  generalNote,
  generalNotePending,
  isEditingGeneralNote,
  onToggleEditGeneralNote,
  onSaveGeneralNote,
  onClearGeneralNote,
}) {
  // In the review, the comment's file card brings it into view, first
  // expanding a collapsed body, switching to the view that shows it and
  // opening its line's card (revealComment); a file not loaded yet is loaded
  // and jumped to. The standalone preview has no cards: its comment is
  // scrolled to directly.
  const scrollToComment = useCallback(
    (comment) => {
      if (revealComment(comment)) return;
      if (comment.lineType === 'preview') {
        // Matched by property, so a path with a quote cannot break a selector
        const container = [
          ...document.querySelectorAll('.preview-container[data-file-path]'),
        ].find((el) => el.dataset.filePath === comment.file);
        previewCommentTarget(container, comment)?.scrollIntoView({
          behavior: scrollBehavior(),
          block: 'center',
        });
        return;
      }
      onSelectFile?.(comment.file);
    },
    [onSelectFile],
  );

  const handleCommentActivate = useCallback(
    (comment) => {
      scrollToComment(comment);
      onSelectComment?.();
    },
    [onSelectComment, scrollToComment],
  );

  // A stale comment has nothing inline to land on; the file it names is the
  // closest thing, when it is still in the diff. A sent one still has its
  // bubble
  const handlePreviousActivate = useCallback(
    (comment) => {
      if (!comment.stale) {
        handleCommentActivate(comment);
        return;
      }
      if (onSelectFile) {
        onSelectFile(comment.file);
      } else {
        const node = document.getElementById(`file-${slugify(comment.file)}`);
        if (node)
          node.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
      }
      onSelectComment?.();
    },
    [handleCommentActivate, onSelectComment, onSelectFile],
  );

  const { pending, previous } = splitByStatus(commentsByFile);
  const isEmpty = pending.length === 0 && previous.length === 0 && !generalNote;

  return (
    <aside
      id={id}
      className="comments-dropdown"
      role="dialog"
      aria-label="Comments"
    >
      <div className="panel-header">
        <h2>
          Comments
          <span className="comment-count panel-count">{reviewItemCount}</span>
        </h2>
        <button
          className="panel-dismiss-all-btn"
          type="button"
          onClick={(e) => dismissKeepingFocus(e.currentTarget, onDismissAll)}
          disabled={isEmpty}
        >
          Dismiss all
        </button>
      </div>
      <div className="comment-list">
        <GeneralNoteSection
          key={`gn-${isEditingGeneralNote ? 'edit' : 'view'}`}
          generalNote={generalNote}
          generalNotePending={generalNotePending}
          isEditing={isEditingGeneralNote}
          onToggleEdit={onToggleEditGeneralNote}
          onSave={onSaveGeneralNote}
          onClear={onClearGeneralNote}
        />
        {pending.length === 0 && (
          <div className="panel-empty">
            <p className="panel-empty-title">
              {previous.length > 0 ? 'Nothing new to send' : 'No comments yet'}
            </p>
            <p className="panel-empty-hint">
              Hover a line and click{' '}
              <span className="panel-empty-key" role="img" aria-label="+">
                <Plus size={12} strokeWidth={1.75} aria-hidden="true" />
              </span>{' '}
              in the gutter to comment.
            </p>
            <p className="panel-empty-hint">
              Drag down the gutter to cover a range.
            </p>
          </div>
        )}
        {pending.map(([file, fileComments]) => (
          <div key={file} className="panel-comment-group">
            <GroupHeading file={file} count={fileComments.length} />
            {fileComments.map((c) => (
              <CommentItem
                key={c.id}
                comment={c}
                onActivate={handleCommentActivate}
                onDelete={onDeleteComment}
              />
            ))}
          </div>
        ))}
        {previous.length > 0 && (
          <section
            className="panel-stale-section"
            aria-label="Earlier comments, not in the next send"
          >
            <div className="panel-stale-header">
              <span className="panel-stale-title">
                <History size={13} strokeWidth={1.5} aria-hidden="true" />
                Earlier
                <span className="panel-count">{previousCount}</span>
              </span>
              <button
                className="panel-dismiss-all-btn"
                type="button"
                onClick={(e) =>
                  dismissKeepingFocus(e.currentTarget, onClearPrevious)
                }
              >
                Clear earlier
              </button>
            </div>
            <p className="panel-stale-hint">
              Not in the next send. Edit a sent one to resend it; a changed file
              means the agent probably addressed it.
            </p>
            {previous.map(([file, fileComments]) => (
              <div key={file} className="panel-comment-group">
                <GroupHeading file={file} count={fileComments.length} />
                {fileComments.map((c) => (
                  <CommentItem
                    key={c.id}
                    comment={c}
                    onActivate={handlePreviousActivate}
                    onDelete={onDeleteComment}
                  />
                ))}
              </div>
            ))}
          </section>
        )}
      </div>
    </aside>
  );
}

export default memo(CommentPanel);
