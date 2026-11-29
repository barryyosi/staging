import { memo, useState, useEffect, useRef, useCallback } from 'react';
import {
  HelpCircle,
  ChevronsUpDown,
  ChevronsDownUp,
  MessageSquare,
  ChevronDown,
  Check,
  PenLine,
  Columns2,
  AlignJustify,
} from 'lucide-react';
import ProjectNavigator from './ProjectNavigator';
import ProgressRingWithStats from './ProgressRing';
import GitActionPicker from './GitActionPicker';
import CommentPanel from './CommentPanel';
import AppearanceButtons from './AppearanceButtons';
import { useDismissablePopover } from '../hooks/useDismissablePopover';
import {
  CommitIcon,
  CommitAndPushIcon,
  PushIcon,
  PullRequestIcon,
  GitHubIcon,
  GitLabIcon,
  BitbucketIcon,
} from './GitIcons';

const MEDIUM_META = {
  clipboard: { label: 'Clipboard' },
  file: { label: 'File' },
  cli: { label: 'CLI stdout' },
};

const ALL_MEDIUMS = ['clipboard', 'file', 'cli'];

const SEND_MEDIUM_PICKER_ID = 'send-medium-picker';
const GIT_ACTION_PICKER_ID = 'git-action-picker';
const COMMENTS_PANEL_ID = 'comments-dropdown-panel';

function NoCommentsDialog({ onSendApproval, onSendCustom, onClose }) {
  const [mode, setMode] = useState(null); // null = choosing, 'custom' = typing
  const [customMsg, setCustomMsg] = useState('');
  const ref = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    }
    function handleKeyDown(e) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('pointerdown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    if (mode === 'custom' && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [mode]);

  if (mode === 'custom') {
    return (
      <div className="no-comments-dialog" ref={ref}>
        <div className="no-comments-dialog-title">Custom message</div>
        <textarea
          ref={textareaRef}
          className="no-comments-custom-input"
          placeholder="Type your message…"
          value={customMsg}
          onChange={(e) => setCustomMsg(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              (e.ctrlKey || e.metaKey) &&
              customMsg.trim()
            ) {
              e.preventDefault();
              onSendCustom(customMsg.trim());
            }
          }}
          rows={3}
        />
        <div className="no-comments-dialog-actions">
          <button
            className="btn btn-sm"
            onClick={() => setMode(null)}
            type="button"
          >
            Back
          </button>
          <button
            className="btn btn-sm btn-primary"
            disabled={!customMsg.trim()}
            onClick={() => onSendCustom(customMsg.trim())}
            type="button"
          >
            Send
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="no-comments-dialog" ref={ref}>
      <div className="no-comments-dialog-title">No comments to send</div>
      <div className="no-comments-dialog-subtitle">
        What would you like to send?
      </div>
      <div className="no-comments-dialog-options">
        <button
          className="no-comments-option"
          onClick={onSendApproval}
          type="button"
        >
          <span className="no-comments-option-icon" aria-hidden="true">
            <Check size={16} strokeWidth={1.75} />
          </span>
          <span className="no-comments-option-text">
            <span className="no-comments-option-label">Approve</span>
            <span className="no-comments-option-desc">
              Send &ldquo;Looks good, no changes needed&rdquo;
            </span>
          </span>
        </button>
        <button
          className="no-comments-option"
          onClick={() => setMode('custom')}
          type="button"
        >
          <span className="no-comments-option-icon" aria-hidden="true">
            <PenLine size={16} strokeWidth={1.75} />
          </span>
          <span className="no-comments-option-text">
            <span className="no-comments-option-label">Custom message</span>
            <span className="no-comments-option-desc">
              Write your own feedback
            </span>
          </span>
        </button>
      </div>
    </div>
  );
}

export function SendMediumPicker({
  id,
  labelledBy,
  selectedMediums,
  onToggleMedium,
  onClose,
}) {
  const ref = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (ref.current && !ref.current.contains(e.target)) {
        onClose();
      }
    }

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        onClose();
      }
    }

    document.addEventListener('pointerdown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const titleId = `${id}-title`;

  return (
    <div
      id={id}
      className="send-medium-picker"
      ref={ref}
      role="menu"
      aria-labelledby={labelledBy || titleId}
    >
      <div className="send-medium-title" id={titleId}>
        Send via
      </div>
      <div className="send-medium-list">
        {ALL_MEDIUMS.map((mediumId) => {
          const meta = MEDIUM_META[mediumId];
          const checked = selectedMediums.includes(mediumId);
          return (
            <button
              key={mediumId}
              type="button"
              className={`send-medium-option${checked ? ' active' : ''}`}
              role="menuitemcheckbox"
              aria-checked={checked}
              aria-label={`${checked ? 'Disable' : 'Enable'} ${meta.label}`}
              onClick={() => onToggleMedium(mediumId)}
            >
              <span
                className={`send-medium-toggle${checked ? ' is-selected' : ''}`}
                aria-hidden="true"
              >
                {checked && <Check size={14} strokeWidth={2} />}
              </span>
              <span className="send-medium-option-label">{meta.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Header({
  scheme,
  onToggleScheme,
  onOpenAppearance,
  appearanceOpen,
  diffLayout,
  onToggleDiffLayout,
  files,
  reviewedFiles,
  hasReviewItems,
  reviewItemCount,
  commentsByFile,
  previousCount,
  onDeleteComment,
  onDismissAllComments,
  onClearPreviousComments,
  onSelectFile,
  onSendComments,
  committed,
  allCollapsed,
  onToggleCollapseAll,
  onShowShortcuts,
  projectInfo,
  onSwitchProject,
  compareBase,
  onChangeCompareBase,
  pullRequest,
  onRefreshPullRequest,
  selectedMediums,
  onChangeMediums,
  onGitAction,
  gitActionType,
  updateStatus,
  onOpenWhatsNew,
  onRestart,
  generalNote,
  generalNotePending,
  isEditingGeneralNote,
  onToggleEditGeneralNote,
  onSaveGeneralNote,
  onClearGeneralNote,
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [gitPickerOpen, setGitPickerOpen] = useState(false);
  const [noCommentsDialogOpen, setNoCommentsDialogOpen] = useState(false);
  const commentsWrapRef = useRef(null);
  const commentsButtonRef = useRef(null);
  const sendPickerToggleRef = useRef(null);
  const gitPickerToggleRef = useRef(null);
  const canSend =
    !committed && Array.isArray(selectedMediums) && selectedMediums.length > 0;

  const {
    isOpen: commentsOpen,
    close: closeComments,
    toggle: toggleComments,
  } = useDismissablePopover({
    wrapRef: commentsWrapRef,
    triggerRef: commentsButtonRef,
  });

  const handleToggleMedium = useCallback(
    (id) => {
      const next = selectedMediums.includes(id)
        ? selectedMediums.filter((m) => m !== id)
        : [...selectedMediums, id];
      onChangeMediums(next);
    },
    [selectedMediums, onChangeMediums],
  );

  const handleMainClick = useCallback(() => {
    if (!hasReviewItems) {
      // Close other dropdowns
      setPickerOpen(false);
      setGitPickerOpen(false);
      closeComments(false);
      setNoCommentsDialogOpen(true);
      return;
    }
    onSendComments(selectedMediums);
  }, [closeComments, hasReviewItems, onSendComments, selectedMediums]);

  const closePicker = useCallback((restoreFocus = true) => {
    setPickerOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => sendPickerToggleRef.current?.focus());
    }
  }, []);

  const closeGitPicker = useCallback((restoreFocus = true) => {
    setGitPickerOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => gitPickerToggleRef.current?.focus());
    }
  }, []);

  const handleSendApproval = useCallback(() => {
    setNoCommentsDialogOpen(false);
    onSendComments(selectedMediums, { approvalMessage: true });
  }, [onSendComments, selectedMediums]);

  const handleSendCustom = useCallback(
    (message) => {
      setNoCommentsDialogOpen(false);
      onSendComments(selectedMediums, { customMessage: message });
    },
    [onSendComments, selectedMediums],
  );

  const closeNoCommentsDialog = useCallback(() => {
    setNoCommentsDialogOpen(false);
  }, []);

  const handleTogglePicker = useCallback(() => {
    closeComments(false);
    setGitPickerOpen(false);
    setNoCommentsDialogOpen(false);
    setPickerOpen((prev) => !prev);
  }, [closeComments]);

  const handleToggleGitPicker = useCallback(() => {
    closeComments(false);
    setPickerOpen(false);
    setNoCommentsDialogOpen(false);
    setGitPickerOpen((prev) => !prev);
  }, [closeComments]);

  const handleToggleComments = useCallback(() => {
    setPickerOpen(false);
    setGitPickerOpen(false);
    setNoCommentsDialogOpen(false);
    toggleComments();
  }, [toggleComments]);

  const isGitLab = projectInfo?.remoteUrl?.toLowerCase().includes('gitlab');
  const isGitHub = projectInfo?.remoteUrl?.toLowerCase().includes('github');
  const isBitbucket = projectInfo?.remoteUrl
    ?.toLowerCase()
    .includes('bitbucket');

  const getGitActionInfo = (type) => {
    switch (type) {
      case 'commit':
        return { label: 'Commit', Icon: CommitIcon };
      case 'commit-and-push':
        return { label: 'Commit & push', Icon: CommitAndPushIcon };
      case 'push':
        return { label: 'Push', Icon: PushIcon };
      case 'pr': {
        const prLabel = isGitLab ? 'Create MR' : 'Create PR';
        let PrIcon = PullRequestIcon;
        if (isGitHub) PrIcon = GitHubIcon;
        else if (isGitLab) PrIcon = GitLabIcon;
        else if (isBitbucket) PrIcon = BitbucketIcon;
        return { label: prLabel, Icon: PrIcon };
      }
      default:
        return { label: 'Commit', Icon: CommitIcon };
    }
  };

  const { label: gitLabel, Icon: GitIcon } = getGitActionInfo(gitActionType);

  return (
    <header id="header">
      <div className="header-left">
        {projectInfo ? (
          <ProjectNavigator
            projectName={projectInfo.projectName}
            branch={projectInfo.branch}
            projects={projectInfo.projects}
            worktrees={projectInfo.worktrees}
            gitRoot={projectInfo.gitRoot}
            onSwitchProject={onSwitchProject}
            branches={projectInfo.branches}
            defaultBase={projectInfo.defaultBase}
            compareBase={compareBase}
            onChangeCompareBase={onChangeCompareBase}
            pullRequest={pullRequest}
            onRefreshPullRequest={onRefreshPullRequest}
          />
        ) : (
          <h1 className="logo">staging</h1>
        )}
        <span className="header-divider" aria-hidden="true" />
        <ProgressRingWithStats files={files} reviewedFiles={reviewedFiles} />
      </div>
      <div className="header-right">
        <div className="header-group" role="group" aria-label="View">
          <button
            className="btn-collapse-all icon-btn"
            onClick={onToggleCollapseAll}
            aria-label={
              allCollapsed ? 'Expand all files' : 'Collapse all files'
            }
            title={allCollapsed ? 'Expand all files' : 'Collapse all files'}
            type="button"
          >
            {allCollapsed ? (
              <ChevronsUpDown size={18} strokeWidth={1.6} />
            ) : (
              <ChevronsDownUp size={18} strokeWidth={1.6} />
            )}
          </button>
          <button
            className="btn-diff-layout icon-btn"
            onClick={onToggleDiffLayout}
            aria-label={
              diffLayout === 'split'
                ? 'Switch to unified diff'
                : 'Switch to side-by-side diff'
            }
            aria-pressed={diffLayout === 'split'}
            title={
              diffLayout === 'split'
                ? 'Switch to unified diff'
                : 'Switch to side-by-side diff'
            }
            type="button"
          >
            {diffLayout === 'split' ? (
              <Columns2 size={18} strokeWidth={1.6} />
            ) : (
              <AlignJustify size={18} strokeWidth={1.6} />
            )}
          </button>
        </div>
        <div className="header-group" role="group" aria-label="Appearance">
          <AppearanceButtons
            scheme={scheme}
            onToggleScheme={onToggleScheme}
            onOpenAppearance={onOpenAppearance}
            appearanceOpen={appearanceOpen}
          />
        </div>
        <div className="header-group">
          <button
            className="btn-shortcuts icon-btn"
            onClick={onShowShortcuts}
            aria-label="Show keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            type="button"
          >
            <HelpCircle size={18} strokeWidth={1.6} />
          </button>
        </div>
        <div className="header-actions">
          <div className="comments-dropdown-wrap" ref={commentsWrapRef}>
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
              {reviewItemCount > 0 ? (
                <span className="btn-badge">{reviewItemCount}</span>
              ) : previousCount > 0 ? (
                // Only already-sent or stale comments: worth a muted hint that
                // the panel is not empty
                <span
                  className="btn-badge btn-badge-stale"
                  title={`${previousCount} earlier comment${previousCount === 1 ? '' : 's'}, not in the next send`}
                >
                  {previousCount}
                </span>
              ) : null}
            </button>
            {commentsOpen && (
              <CommentPanel
                id={COMMENTS_PANEL_ID}
                commentsByFile={commentsByFile}
                reviewItemCount={reviewItemCount}
                previousCount={previousCount}
                onDeleteComment={onDeleteComment}
                onDismissAll={onDismissAllComments}
                onClearPrevious={onClearPreviousComments}
                onSelectComment={() => closeComments(true)}
                onSelectFile={onSelectFile}
                generalNote={generalNote}
                generalNotePending={generalNotePending}
                isEditingGeneralNote={isEditingGeneralNote}
                onToggleEditGeneralNote={onToggleEditGeneralNote}
                onSaveGeneralNote={onSaveGeneralNote}
                onClearGeneralNote={onClearGeneralNote}
              />
            )}
          </div>
          <div
            className={`split-btn-wrap header-action-split header-action-send${pickerOpen ? ' is-open' : ''}`}
          >
            <button
              className={`btn btn-secondary header-action-btn split-btn-main${canSend ? ' is-ready' : ''}`}
              disabled={!canSend}
              onClick={handleMainClick}
              type="button"
            >
              <span className="header-action-label">
                Send<span className="header-action-label-extra"> to agent</span>
              </span>
              {hasReviewItems && (
                <span className="btn-badge">{reviewItemCount}</span>
              )}
            </button>
            <button
              ref={sendPickerToggleRef}
              id="send-medium-picker-trigger"
              className={`btn btn-secondary header-action-btn split-btn-caret${canSend ? ' is-ready' : ''}`}
              disabled={!canSend}
              onClick={handleTogglePicker}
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
                labelledBy="send-medium-picker-trigger"
                selectedMediums={selectedMediums}
                onToggleMedium={handleToggleMedium}
                onClose={() => closePicker(true)}
              />
            )}
            {noCommentsDialogOpen && (
              <NoCommentsDialog
                onSendApproval={handleSendApproval}
                onSendCustom={handleSendCustom}
                onClose={closeNoCommentsDialog}
              />
            )}
          </div>
          <div
            className={`split-btn-wrap header-action-split header-action-commit${gitPickerOpen ? ' is-open' : ''}`}
          >
            <button
              className="btn btn-secondary header-action-btn split-btn-main"
              disabled={committed}
              onClick={() => onGitAction(gitActionType || 'commit')}
              title={gitLabel}
              type="button"
            >
              <GitIcon className="git-action-icon" />
              <span className="header-action-label">{gitLabel}</span>
            </button>
            <button
              ref={gitPickerToggleRef}
              id="git-action-picker-trigger"
              className="btn btn-secondary header-action-btn split-btn-caret"
              onClick={handleToggleGitPicker}
              aria-label="Git actions"
              aria-haspopup="menu"
              aria-expanded={gitPickerOpen}
              aria-controls={gitPickerOpen ? GIT_ACTION_PICKER_ID : undefined}
              title="Git actions"
              type="button"
            >
              <ChevronDown
                size={16}
                strokeWidth={1.75}
                className="split-btn-chevron"
              />
            </button>
            {gitPickerOpen && (
              <GitActionPicker
                id={GIT_ACTION_PICKER_ID}
                labelledBy="git-action-picker-trigger"
                remoteUrl={projectInfo?.remoteUrl}
                onAction={onGitAction}
                onClose={() => closeGitPicker(true)}
                committed={committed}
              />
            )}
          </div>
        </div>
        {updateStatus?.status === 'update-available' && (
          <button
            className="update-indicator"
            onClick={onOpenWhatsNew}
            aria-label="Update available. Show what's new"
            type="button"
          >
            <span className="update-indicator-dot" />
            <span className="update-indicator-label">Update</span>
          </button>
        )}
        {updateStatus?.status === 'updating' && (
          <button
            className="update-indicator is-updating"
            disabled
            type="button"
          >
            <span className="update-indicator-dot" />
            <span className="update-indicator-label">Updating</span>
          </button>
        )}
        {updateStatus?.status === 'restart-needed' && (
          <button
            className="update-indicator is-restart"
            onClick={onRestart}
            aria-label="Restart to apply update"
            type="button"
          >
            <span className="update-indicator-dot" />
            <span className="update-indicator-label">Restart</span>
          </button>
        )}
      </div>
    </header>
  );
}

export default memo(Header);
