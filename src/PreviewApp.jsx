import {
  useState,
  useEffect,
  useCallback,
  useLayoutEffect,
  useRef,
} from 'react';
import {
  ChevronDown,
  FileText,
  MessageSquare,
  MessageSquarePlus,
  Copy,
  Pencil,
} from 'lucide-react';
import { useAppearance } from './hooks/useAppearance';
import { useAppearanceShortcuts } from './hooks/useAppearanceShortcuts';
import AppearanceButtons from './components/AppearanceButtons';
import AppearancePanel from './components/AppearancePanel';
import { useComments } from './hooks/useComments';
import { useDismissablePopover } from './hooks/useDismissablePopover';
import { handleMenuButtonKeyDown } from './hooks/useMenuKeyboard';
import PreviewBody from './components/PreviewBody';
import FileEditor from './components/FileEditor';
import CommentPanel from './components/CommentPanel';
import Toast from './components/Toast';
import { FileCommentBubble, FileCommentForm } from './components/FileComments';
import { SendMediumPicker } from './components/Header';
import { renderPreviewBlocks } from './utils/renderPreview';
import { withResolvedLines } from './utils/anchorComments';
import { copyToClipboard } from './utils/clipboard';
import { fetchFileContent, writeFileContent } from './utils/fileContent';
import { formatComments } from './utils/format';
import { previewBlockAdd, previewFocusTarget } from './utils/focusReturn';

const SEND_MEDIUM_PICKER_ID = 'send-medium-picker';
const COMMENTS_PANEL_ID = 'comments-dropdown-panel';
const POLL_INTERVAL_MS = 1000;

export default function PreviewApp({ preview, config }) {
  const appearance = useAppearance();
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const filePath = preview.file;
  const documentPath = `${preview.root}/${preview.file}`;
  const {
    commentsByFile,
    pendingComments,
    previousCount,
    generalNote,
    generalNotePending,
    setGeneralNote,
    clearGeneralNote,
    addComment,
    updateComment,
    deleteComment,
    markSent,
    unmarkSent,
    clearPreviousComments,
    deleteAllComments,
  } = useComments(documentPath);

  const [blocks, setBlocks] = useState(null);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);
  const [activeForm, setActiveForm] = useState(null);
  const [editingComment, setEditingComment] = useState(null);
  const [isEditingGeneralNote, setIsEditingGeneralNote] = useState(false);
  // Whole-file editor over the preview: the text it opened with, or null
  const [editorContent, setEditorContent] = useState(null);
  const [editorOpening, setEditorOpening] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedMediums, setSelectedMediums] = useState(
    () =>
      config?.preferences?.sendMediums ||
      config?.sendMediums || ['clipboard', 'file'],
  );
  const stampRef = useRef(null);
  const hasRenderedRef = useRef(false);
  const toastTimerRef = useRef(null);
  const commentsWrapRef = useRef(null);
  const commentsButtonRef = useRef(null);
  const pickerToggleRef = useRef(null);
  const {
    isOpen: commentsOpen,
    close: closeComments,
    toggle: toggleComments,
    onKeyDown: handleCommentsKeyDown,
  } = useDismissablePopover({
    wrapRef: commentsWrapRef,
    triggerRef: commentsButtonRef,
    keepInWindow: true,
  });

  // t / T, as advertised by the header buttons (same keys as the review)
  useAppearanceShortcuts({
    toggleScheme: appearance.toggleScheme,
    togglePanel: () => setAppearanceOpen((open) => !open),
    enabled: !(activeForm || editingComment),
  });

  const showToast = useCallback((message, type = 'info') => {
    setToast({ message, type });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3000);
  }, []);

  useEffect(
    () => () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    document.title = `${filePath} — staging`;
  }, [filePath]);

  const loadContent = useCallback(async () => {
    const res = await fetch(
      `/api/file-content?filePath=${encodeURIComponent(filePath)}`,
    );
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    setBlocks(renderPreviewBlocks(data.content, filePath));
    hasRenderedRef.current = true;
    setError(null);
  }, [filePath]);

  // Load + live reload in one poll loop. The first tick performs the initial
  // load (stampRef starts null, matching no stamp), and the stamp is only
  // recorded after a successful render — transient failures retry next tick
  // instead of pinning a stale render or error screen.
  useEffect(() => {
    let cancelled = false;
    // A load slower than the poll interval would otherwise let the next tick
    // overlap it, and the older response could land last and paint stale
    // content over newer content
    let inFlight = false;

    const tick = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const res = await fetch('/api/preview-status');
        const data = await res.json();
        if (cancelled) return;
        if (data.error) {
          // File unreadable: keep the last good render, but surface the
          // error if nothing has rendered yet
          if (!hasRenderedRef.current) setError(data.error);
          return;
        }
        // mtime + size: size catches writes landing within one mtime tick
        // on coarse-timestamp filesystems
        const stamp = `${data.mtimeMs}:${data.size}`;
        if (stamp === stampRef.current) return;
        await loadContent();
        if (!cancelled) stampRef.current = stamp;
      } catch (err) {
        if (!cancelled && !hasRenderedRef.current) setError(err.message);
      } finally {
        inFlight = false;
      }
    };

    tick();
    const timer = setInterval(() => {
      if (!document.hidden) tick();
    }, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [loadContent]);

  const handleAddPreviewComment = useCallback((file, anchor) => {
    setEditingComment(null);
    setIsEditingGeneralNote(false);
    setActiveForm({
      file,
      line: anchor.srcLine ?? 0,
      lineType: 'preview',
      ...anchor,
    });
  }, []);

  const handleCopyFile = useCallback(async () => {
    const content = fetchFileContent(filePath);
    // Started before any await so the click's user activation still covers
    // the clipboard write
    const copiedPromise = copyToClipboard(content);
    try {
      await content;
    } catch (err) {
      showToast(`Failed to read file: ${err.message}`, 'error');
      return;
    }
    const copied = await copiedPromise;
    showToast(
      copied ? `Copied ${filePath}` : 'Clipboard blocked by the browser',
      copied ? 'success' : 'error',
    );
  }, [filePath, showToast]);

  const handleOpenEditor = useCallback(() => {
    if (editorOpening || editorContent !== null) return;
    setEditorOpening(true);
    fetchFileContent(filePath)
      .then((content) => setEditorContent(content))
      .catch((err) => showToast(`Failed to read file: ${err.message}`, 'error'))
      .finally(() => setEditorOpening(false));
  }, [editorContent, editorOpening, filePath, showToast]);

  // The poll loop notices the new mtime and re-renders the preview
  const handleSaveEditor = useCallback(
    async (content) => {
      let changed;
      try {
        changed = await writeFileContent(filePath, content);
      } catch (err) {
        showToast(`Failed to save: ${err.message}`, 'error');
        throw err;
      }
      showToast(
        changed ? 'File saved' : 'No changes detected',
        changed ? 'success' : 'info',
      );
      setEditorContent(null);
    },
    [filePath, showToast],
  );

  const handleCloseEditor = useCallback(() => setEditorContent(null), []);

  // Once a comment form or card in the document closes, focus goes to its
  // block's + (or, for a file comment, the file comment button), so Tab
  // carries on from there. Only when focus was in the document: a comment
  // deleted from the Comments popover leaves focus in the popover.
  const mainRef = useRef(null);
  const fileCommentButtonRef = useRef(null);
  const [focusReturn, setFocusReturn] = useState(null);
  const returnFocusFrom = useCallback((from) => {
    if (mainRef.current?.contains(from)) {
      setFocusReturn(previewFocusTarget(from));
    }
  }, []);

  // Each target is a new object, so this runs once per close, right after
  // the render that removed the form or card
  useLayoutEffect(() => {
    if (!focusReturn) return;
    // Focus that already went somewhere (a click elsewhere) stays there
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const target =
      focusReturn.block != null
        ? previewBlockAdd(mainRef.current, focusReturn.block)
        : null;
    (target ?? fileCommentButtonRef.current)?.focus();
  }, [focusReturn]);

  const handleAddFileComment = useCallback(() => {
    setEditingComment(null);
    setIsEditingGeneralNote(false);
    setActiveForm({ file: filePath, line: 0, lineType: 'file' });
  }, [filePath]);

  const handleSubmitComment = useCallback(
    (content, anchorOverride) => {
      if (!content.trim()) return;
      returnFocusFrom(document.activeElement);
      if (editingComment) {
        updateComment(editingComment.id, content);
        setEditingComment(null);
      } else if (activeForm) {
        const isPreview = activeForm.lineType === 'preview';
        // anchorOverride carries the block the form was re-anchored to if the
        // document changed while it was open
        const extra = isPreview
          ? {
              blockIndex: activeForm.blockIndex,
              srcLine: activeForm.srcLine,
              anchorText: activeForm.anchorText,
              ...anchorOverride,
              selectedText: activeForm.selectedText,
              textOffset: activeForm.textOffset,
              textLength: activeForm.textLength,
            }
          : {};
        addComment(
          activeForm.file,
          isPreview ? (extra.srcLine ?? 0) : activeForm.line,
          activeForm.lineType,
          content,
          extra,
        );
      }
      setActiveForm(null);
    },
    [activeForm, editingComment, addComment, updateComment, returnFocusFrom],
  );

  const handleCancelForm = useCallback(() => {
    returnFocusFrom(document.activeElement);
    setActiveForm(null);
    setEditingComment(null);
  }, [returnFocusFrom]);

  const handleEditComment = useCallback((comment) => {
    setIsEditingGeneralNote(false);
    setActiveForm({
      file: comment.file,
      line: comment.line,
      lineType: comment.lineType,
    });
    setEditingComment(comment);
  }, []);

  const handleDeleteComment = useCallback(
    (id) => {
      returnFocusFrom(document.activeElement);
      deleteComment(id);
      // Deleting the comment being edited unmounts its form; clear the
      // pointers too so no invisible form stays "open"
      if (editingComment?.id === id) {
        setEditingComment(null);
        setActiveForm(null);
      }
    },
    [deleteComment, editingComment, returnFocusFrom],
  );

  const handleDismissAllComments = useCallback(() => {
    if (!confirm('Dismiss all review items?')) return;
    deleteAllComments();
    setActiveForm(null);
    setEditingComment(null);
    setIsEditingGeneralNote(false);
  }, [deleteAllComments]);

  const handleToggleEditGeneralNote = useCallback((open) => {
    if (open) {
      setActiveForm(null);
      setEditingComment(null);
    }
    setIsEditingGeneralNote(open);
  }, []);

  const handleSaveGeneralNote = useCallback(
    (text) => {
      setGeneralNote(text);
      setIsEditingGeneralNote(false);
    },
    [setGeneralNote],
  );

  const handleClearGeneralNote = useCallback(() => {
    clearGeneralNote();
    setIsEditingGeneralNote(false);
  }, [clearGeneralNote]);

  const handleToggleComments = useCallback(() => {
    setPickerOpen(false);
    toggleComments();
  }, [toggleComments]);

  const handleTogglePicker = useCallback(() => {
    closeComments(false);
    setPickerOpen((prev) => !prev);
  }, [closeComments]);

  const handleToggleMedium = useCallback(
    (id) => {
      const next = selectedMediums.includes(id)
        ? selectedMediums.filter((m) => m !== id)
        : [...selectedMediums, id];
      setSelectedMediums(next);
      // Persist like App does, so the choice survives the next launch
      fetch('/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sendMediums: next }),
      }).catch(() => {
        // Non-critical — selection still applies for this session
      });
    },
    [selectedMediums],
  );

  const sendComments = useCallback(async () => {
    // The snapshot this send formats; only these exact revisions get
    // stamped as sent afterwards
    const sentComments = pendingComments;
    const sentNote = generalNotePending ? generalNote : null;
    // The document live-reloads under the reviewer, so a comment's stored
    // srcLine may predate edits made above it. Re-resolve against the current
    // render before handing line numbers to the agent.
    const formatted = formatComments(
      withResolvedLines(sentComments, blocks, filePath),
      documentPath,
      sentNote,
      { context: 'preview' },
    );

    const copied = selectedMediums.includes('clipboard')
      ? await copyToClipboard(formatted)
      : null;

    const serverMediums = selectedMediums.filter((m) => m !== 'clipboard');
    // The cli medium makes the server print and exit, so the stamp has to be
    // on disk before that request; a failed request takes it back
    const claimAhead = selectedMediums.includes('cli');
    const claimedAt = claimAhead
      ? await markSent(sentComments, sentNote, { persistFirst: true })
      : null;
    if (serverMediums.length > 0) {
      try {
        const res = await fetch('/api/send-comments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ formatted, mediums: selectedMediums }),
        });
        const data = await res.json();
        if (!data.success) {
          if (claimedAt) unmarkSent(claimedAt);
          showToast(`Failed to send: ${data.error}`, 'error');
          return;
        }
      } catch (err) {
        if (claimedAt) unmarkSent(claimedAt);
        showToast(`Failed to send: ${err.message}`, 'error');
        return;
      }
    }

    const parts = [];
    if (copied) parts.push('copied to clipboard');
    if (selectedMediums.includes('file'))
      parts.push(`saved to ${config?.reviewFileName || '.staging-review.md'}`);
    if (selectedMediums.includes('cli')) parts.push('printed to CLI');
    // Don't claim the clipboard worked when the browser refused it
    if (parts.length === 0) {
      showToast('Clipboard blocked by the browser', 'error');
    } else {
      showToast(
        `Comments ${parts.join(' and ')}${copied === false ? ' (clipboard blocked)' : ''}`,
        copied === false ? 'info' : 'success',
      );
      // Out the door: kept for reference, not sent again (unless claimed
      // ahead, above)
      if (!claimAhead) markSent(sentComments, sentNote);
    }

    // CLI medium exits the server — close the browser tab
    if (selectedMediums.includes('cli')) {
      setTimeout(() => window.close(), 300);
    }
  }, [
    pendingComments,
    blocks,
    filePath,
    generalNote,
    generalNotePending,
    markSent,
    unmarkSent,
    documentPath,
    selectedMediums,
    config,
    showToast,
  ]);

  // One handoff at a time: a second click while the first is still in
  // flight would send the same comments twice
  const sendInFlightRef = useRef(false);

  const handleSendComments = useCallback(async () => {
    if (pendingComments.length === 0 && !generalNotePending) return;
    if (sendInFlightRef.current) {
      showToast('A send is already in progress', 'info');
      return;
    }
    sendInFlightRef.current = true;
    try {
      await sendComments();
    } finally {
      sendInFlightRef.current = false;
    }
  }, [pendingComments.length, generalNotePending, sendComments, showToast]);

  const fileComments = commentsByFile[filePath];
  const fileLevelComments = (fileComments || []).filter(
    (c) => c.lineType === 'file',
  );
  const reviewItemCount = pendingComments.length + (generalNotePending ? 1 : 0);
  const canSend = reviewItemCount > 0 && selectedMediums.length > 0;

  return (
    <div className="preview-standalone">
      <header id="header">
        <div className="header-left">
          <h1 className="logo">staging</h1>
          <span className="separator" />
          <span className="preview-standalone-filename" title={documentPath}>
            <FileText size={14} strokeWidth={1.5} aria-hidden="true" />
            <span className="preview-standalone-path">{filePath}</span>
          </span>
        </div>
        <div className="header-right">
          <button
            className="file-action-btn"
            type="button"
            title="Copy file content"
            aria-label="Copy file content"
            onClick={handleCopyFile}
          >
            <Copy size={18} strokeWidth={1.5} />
          </button>
          <button
            className={`file-action-btn${editorContent !== null ? ' is-active' : ''}`}
            type="button"
            title="Edit file"
            aria-label="Edit file"
            onClick={handleOpenEditor}
            disabled={editorOpening}
          >
            <Pencil size={18} strokeWidth={1.5} />
          </button>
          <button
            className={`file-action-btn${fileLevelComments.length > 0 ? ' has-file-comments' : ''}`}
            type="button"
            title="Add file comment"
            aria-label="Add file comment"
            ref={fileCommentButtonRef}
            onClick={handleAddFileComment}
          >
            <MessageSquarePlus size={18} strokeWidth={1.5} />
            {fileLevelComments.length > 0 && (
              <span className="file-comment-badge">
                {fileLevelComments.length}
              </span>
            )}
          </button>
          <AppearanceButtons
            scheme={appearance.scheme}
            onToggleScheme={appearance.toggleScheme}
            onOpenAppearance={() => setAppearanceOpen((open) => !open)}
            appearanceOpen={appearanceOpen}
          />
          <div
            className="comments-dropdown-wrap"
            ref={commentsWrapRef}
            onKeyDown={handleCommentsKeyDown}
          >
            <button
              ref={commentsButtonRef}
              className={`btn-comments icon-btn${commentsOpen ? ' is-open' : ''}`}
              onClick={handleToggleComments}
              aria-label={
                commentsOpen
                  ? 'Close comments dropdown'
                  : 'Open comments dropdown'
              }
              aria-haspopup="dialog"
              aria-expanded={commentsOpen}
              aria-controls={commentsOpen ? COMMENTS_PANEL_ID : undefined}
              title="Comments"
              type="button"
            >
              <MessageSquare size={18} strokeWidth={1.6} />
              {reviewItemCount > 0 && (
                <span className="btn-badge">{reviewItemCount}</span>
              )}
            </button>
            {commentsOpen && (
              <CommentPanel
                id={COMMENTS_PANEL_ID}
                commentsByFile={commentsByFile}
                reviewItemCount={reviewItemCount}
                previousCount={previousCount}
                onDeleteComment={handleDeleteComment}
                onDismissAll={handleDismissAllComments}
                onClearPrevious={clearPreviousComments}
                onSelectComment={() => closeComments(true)}
                generalNote={generalNote}
                generalNotePending={generalNotePending}
                isEditingGeneralNote={isEditingGeneralNote}
                onToggleEditGeneralNote={handleToggleEditGeneralNote}
                onSaveGeneralNote={handleSaveGeneralNote}
                onClearGeneralNote={handleClearGeneralNote}
              />
            )}
          </div>
          <div className="header-actions">
            <div
              className={`split-btn-wrap header-action-split header-action-send${pickerOpen ? ' is-open' : ''}`}
            >
              <button
                className={`btn btn-secondary header-action-btn split-btn-main${canSend ? ' is-ready' : ''}`}
                disabled={!canSend}
                onClick={handleSendComments}
                type="button"
              >
                <span className="header-action-label">
                  Send
                  <span className="header-action-label-extra"> to agent</span>
                </span>
                {reviewItemCount > 0 && (
                  <span className="btn-badge">{reviewItemCount}</span>
                )}
              </button>
              <button
                ref={pickerToggleRef}
                id="send-medium-picker-trigger"
                className={`btn btn-secondary header-action-btn split-btn-caret${canSend ? ' is-ready' : ''}`}
                disabled={!canSend}
                onClick={handleTogglePicker}
                onKeyDown={(event) =>
                  handleMenuButtonKeyDown(event, {
                    isOpen: pickerOpen,
                    onToggle: handleTogglePicker,
                  })
                }
                aria-label="Choose send mediums"
                aria-haspopup="menu"
                aria-expanded={pickerOpen}
                aria-controls={pickerOpen ? SEND_MEDIUM_PICKER_ID : undefined}
                title="Choose send mediums"
                type="button"
              >
                <ChevronDown
                  size={16}
                  strokeWidth={1.75}
                  className="split-btn-chevron"
                />
              </button>
              {pickerOpen && (
                <SendMediumPicker
                  id={SEND_MEDIUM_PICKER_ID}
                  triggerRef={pickerToggleRef}
                  selectedMediums={selectedMediums}
                  onToggleMedium={handleToggleMedium}
                  onClose={() => setPickerOpen(false)}
                />
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="preview-standalone-main" ref={mainRef}>
        {(fileLevelComments.length > 0 ||
          (activeForm &&
            activeForm.file === filePath &&
            activeForm.lineType === 'file') ||
          (editingComment &&
            editingComment.file === filePath &&
            editingComment.lineType === 'file')) && (
          <div className="file-comments-section">
            {fileLevelComments.map((c) => {
              const isEditing = editingComment && editingComment.id === c.id;
              if (isEditing) {
                return (
                  <FileCommentForm
                    key={`edit-${c.id}`}
                    initialContent={c.content}
                    onSubmit={handleSubmitComment}
                    onCancel={handleCancelForm}
                  />
                );
              }
              return (
                <FileCommentBubble
                  key={c.id}
                  comment={c}
                  onEdit={handleEditComment}
                  onDelete={handleDeleteComment}
                />
              );
            })}
            {activeForm &&
              activeForm.file === filePath &&
              activeForm.lineType === 'file' &&
              !editingComment && (
                <FileCommentForm
                  onSubmit={handleSubmitComment}
                  onCancel={handleCancelForm}
                />
              )}
          </div>
        )}

        {error ? (
          <div className="preview-standalone-error">
            Failed to load file: {error}
          </div>
        ) : editorContent !== null ? (
          <FileEditor
            filePath={filePath}
            draftScope={documentPath}
            initialContent={editorContent}
            onSave={handleSaveEditor}
            onCancel={handleCloseEditor}
          />
        ) : blocks === null ? (
          <div className="preview-standalone-loading">Loading…</div>
        ) : (
          <PreviewBody
            blocks={blocks}
            filePath={filePath}
            fileComments={fileComments}
            activeForm={activeForm}
            editingComment={editingComment}
            onAddPreviewComment={handleAddPreviewComment}
            onSubmitComment={handleSubmitComment}
            onCancelForm={handleCancelForm}
            onEditComment={handleEditComment}
            onDeleteComment={handleDeleteComment}
          />
        )}
      </main>

      <Toast toast={toast} />
      {appearanceOpen && (
        <AppearancePanel
          appearance={appearance}
          onClose={() => setAppearanceOpen(false)}
        />
      )}
    </div>
  );
}
