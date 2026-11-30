import {
  memo,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useId,
} from 'react';
import { flushSync } from 'react-dom';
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
  handleMenuButtonKeyDown,
  useMenuKeyboard,
  usePopupFocus,
} from '../hooks/useMenuKeyboard';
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
const NO_COMMENTS_DIALOG_ID = 'no-comments-dialog';

// What the header gives up as it runs out of room, least needed first; each
// step hides one more thing (style.css keys off #header[data-shed~=step]).
// `keep` is how much of the branch name a step yields to: the icons and the
// wordmark go before the branch would be cut below 30 characters, the
// labels only before it would drop below 16. The branch never goes below
// its first ten characters, so the steps that keep 10 go only when the bar
// would otherwise overflow: they make room for the project name, which gives
// way last of all. Any step also goes when the bar would overflow.
const SHED_STEPS = [
  { step: 'reviewed', keep: 30 }, // the word after "3 of 5"
  { step: 'help', keep: 30 }, // still on the ? key
  { step: 'layout', keep: 30 }, // kept while side by side: the way back
  { step: 'collapse', keep: 30 }, // still on z
  { step: 'snug', keep: 30 }, // tighter gaps
  { step: 'wordmark', keep: 30 },
  { step: 'to-agent', keep: 16 },
  { step: 'tight', keep: 16 }, // tighter still
  { step: 'count', keep: 16 }, // "3 of 5": the ring and its name remain
  { step: 'staged', keep: 16 },
  { step: 'commit-label', keep: 16 },
  { step: 'vs', keep: 10 }, // "vs main" reads "main": the compare icon says it
  { step: 'branch-icon', keep: 10 },
  { step: 'theme', keep: 10 }, // still on t, and in Appearance
  { step: 'appearance', keep: 10 }, // still on T
  { step: 'branch-short', keep: 6 }, // the branch down to six characters
  { step: 'squeeze', keep: 6 }, // a long project name down to a few letters
  { step: 'compare-name', keep: 6 }, // the compare icon alone
  { step: 'carets', keep: 6 }, // the name menus open all the same
  // Last resort, at the narrowest widths with the Appearance panel open: its
  // button goes too (the panel has its own close, and T still toggles it)
  { step: 'appearance-open', keep: 6 },
];

// The rightmost in-flow child sticks out of its box
const overflows = (box) =>
  Boolean(box?.lastElementChild) &&
  box.lastElementChild.getBoundingClientRect().right >
    box.getBoundingClientRect().right + 0.5;

// One character of the branch label's font: the width of its `ch` unit
function charWidthOf(label) {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:absolute;visibility:hidden;width:10ch';
  label.appendChild(probe);
  const width = probe.getBoundingClientRect().width / 10;
  probe.remove();
  return width;
}

// Takes as few steps as the header's current width and content allow.
// Synchronous: each step is applied and measured before the next paint
function fitHeader(header) {
  const left = header.querySelector('.header-left');
  const nav = header.querySelector('.project-nav');
  const branch = header.querySelector(
    '.nav-segment-wrap-branch .nav-segment-label',
  );
  const length = branch?.textContent.length || 0;
  const charWidth = length ? charWidthOf(branch) : 0;
  const fits = (keep) =>
    !overflows(left) &&
    !overflows(nav) &&
    (!length ||
      branch.getBoundingClientRect().width + 1 >=
        Math.min(length, keep) * charWidth);

  let count = 0;
  const apply = () => {
    header.dataset.shed = SHED_STEPS.slice(0, count)
      .map(({ step }) => step)
      .join(' ');
  };
  apply();
  while (count < SHED_STEPS.length && !fits(SHED_STEPS[count].keep)) {
    count += 1;
    apply();
  }
}

// Refits on every render (content may have changed) and whenever the bar
// or its controls change size: a window resize, a font swap
function useHeaderFit(headerRef) {
  useLayoutEffect(() => {
    if (headerRef.current) fitHeader(headerRef.current);
  });

  useEffect(() => {
    const header = headerRef.current;
    if (!header) return undefined;
    const refit = () => fitHeader(header);
    const observer = new ResizeObserver(refit);
    observer.observe(header);
    observer.observe(header.querySelector('.header-right'));
    document.fonts?.addEventListener('loadingdone', refit);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener('loadingdone', refit);
    };
  }, [headerRef]);
}

function NoCommentsDialog({ id, triggerRef, onSend, onClose }) {
  const [mode, setMode] = useState(null); // null = choosing, 'custom' = typing
  const [customMsg, setCustomMsg] = useState('');
  const ref = useRef(null);
  const textareaRef = useRef(null);
  const customOptionRef = useRef(null);
  const titleId = useId();
  const close = usePopupFocus({
    popupRef: ref,
    triggerRef,
    onClose,
    initialFocus: (popup) => popup.querySelector('.no-comments-option'),
  });

  useEffect(() => {
    if (mode === 'custom') textareaRef.current?.focus();
  }, [mode]);

  const send = (options) => {
    close(true);
    onSend(options);
  };

  const backToChoices = () => {
    flushSync(() => setMode(null));
    customOptionRef.current?.focus();
  };

  // Non-modal: tabbing away closes it rather than leaving it open behind
  const handleBlur = (event) => {
    const next = event.relatedTarget;
    if (!next || ref.current?.contains(next)) return;
    if (triggerRef.current?.contains(next)) return;
    close(false);
  };

  const sendCustom = () => {
    if (customMsg.trim()) send({ customMessage: customMsg.trim() });
  };

  return (
    <div
      id={id}
      className="no-comments-dialog"
      ref={ref}
      role="dialog"
      aria-labelledby={titleId}
      onBlur={handleBlur}
    >
      {mode === 'custom' ? (
        <>
          <div className="no-comments-dialog-title" id={titleId}>
            Custom message
          </div>
          <textarea
            ref={textareaRef}
            className="no-comments-custom-input"
            aria-labelledby={titleId}
            placeholder="Type your message…"
            value={customMsg}
            onChange={(e) => setCustomMsg(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                sendCustom();
              }
            }}
            rows={3}
          />
          <div className="no-comments-dialog-actions">
            <button
              className="btn btn-sm"
              onClick={backToChoices}
              type="button"
            >
              Back
            </button>
            <button
              className="btn btn-sm btn-primary"
              disabled={!customMsg.trim()}
              onClick={sendCustom}
              type="button"
            >
              Send
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="no-comments-dialog-title" id={titleId}>
            No comments to send
          </div>
          <div className="no-comments-dialog-subtitle">
            What would you like to send?
          </div>
          <div className="no-comments-dialog-options">
            <button
              className="no-comments-option"
              onClick={() => send({ approvalMessage: true })}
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
              ref={customOptionRef}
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
        </>
      )}
    </div>
  );
}

export function SendMediumPicker({
  id,
  triggerRef,
  selectedMediums,
  onToggleMedium,
  onClose,
}) {
  const ref = useRef(null);
  const { onKeyDown } = useMenuKeyboard({ menuRef: ref, triggerRef, onClose });
  const titleId = `${id}-title`;

  return (
    <div className="send-medium-picker" ref={ref} onKeyDown={onKeyDown}>
      <div className="send-medium-title" id={titleId}>
        Send via
      </div>
      <div
        id={id}
        className="send-medium-list"
        role="menu"
        aria-labelledby={titleId}
      >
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
              tabIndex={-1}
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
  const headerRef = useRef(null);
  const commentsWrapRef = useRef(null);
  const commentsButtonRef = useRef(null);
  const sendButtonRef = useRef(null);
  const sendPickerToggleRef = useRef(null);
  const gitPickerToggleRef = useRef(null);
  const canSend =
    !committed && Array.isArray(selectedMediums) && selectedMediums.length > 0;

  useHeaderFit(headerRef);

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
      // Nothing to send yet: the button opens the approve / custom message
      // choice instead
      setPickerOpen(false);
      setGitPickerOpen(false);
      closeComments(false);
      setNoCommentsDialogOpen((open) => !open);
      return;
    }
    onSendComments(selectedMediums);
  }, [closeComments, hasReviewItems, onSendComments, selectedMediums]);

  const closePicker = useCallback(() => setPickerOpen(false), []);
  const closeGitPicker = useCallback(() => setGitPickerOpen(false), []);
  const closeNoCommentsDialog = useCallback(
    () => setNoCommentsDialogOpen(false),
    [],
  );

  const handleSendWithoutComments = useCallback(
    (options) => onSendComments(selectedMediums, options),
    [onSendComments, selectedMediums],
  );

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
    <header id="header" ref={headerRef}>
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
        <div
          className="header-group header-group-view"
          role="group"
          aria-label="View"
        >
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
            aria-keyshortcuts="s"
            title={
              diffLayout === 'split'
                ? 'Switch to unified diff (s)'
                : 'Switch to side-by-side diff (s)'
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
        <div
          className="header-group header-group-appearance"
          role="group"
          aria-label="Appearance"
        >
          <AppearanceButtons
            scheme={scheme}
            onToggleScheme={onToggleScheme}
            onOpenAppearance={onOpenAppearance}
            appearanceOpen={appearanceOpen}
          />
        </div>
        <button
          className="btn-shortcuts icon-btn"
          onClick={onShowShortcuts}
          aria-label="Show keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          type="button"
        >
          <HelpCircle size={18} strokeWidth={1.6} />
        </button>
        <div className="header-actions">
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
              ref={sendButtonRef}
              className={`btn btn-secondary header-action-btn split-btn-main${canSend ? ' is-ready' : ''}`}
              disabled={!canSend}
              onClick={handleMainClick}
              aria-haspopup={hasReviewItems ? undefined : 'dialog'}
              aria-expanded={hasReviewItems ? undefined : noCommentsDialogOpen}
              aria-controls={
                !hasReviewItems && noCommentsDialogOpen
                  ? NO_COMMENTS_DIALOG_ID
                  : undefined
              }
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
                triggerRef={sendPickerToggleRef}
                selectedMediums={selectedMediums}
                onToggleMedium={handleToggleMedium}
                onClose={closePicker}
              />
            )}
            {noCommentsDialogOpen && (
              <NoCommentsDialog
                id={NO_COMMENTS_DIALOG_ID}
                triggerRef={sendButtonRef}
                onSend={handleSendWithoutComments}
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
              <GitIcon className="git-action-icon" aria-hidden="true" />
              <span className="header-action-label">{gitLabel}</span>
            </button>
            <button
              ref={gitPickerToggleRef}
              id="git-action-picker-trigger"
              className="btn btn-secondary header-action-btn split-btn-caret"
              onClick={handleToggleGitPicker}
              onKeyDown={(event) =>
                handleMenuButtonKeyDown(event, {
                  isOpen: gitPickerOpen,
                  onToggle: handleToggleGitPicker,
                })
              }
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
                triggerRef={gitPickerToggleRef}
                remoteUrl={projectInfo?.remoteUrl}
                onAction={onGitAction}
                onClose={closeGitPicker}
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
