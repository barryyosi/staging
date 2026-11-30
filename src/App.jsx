import {
  useState,
  useEffect,
  useCallback,
  useRef,
  useMemo,
  lazy,
  Suspense,
} from 'react';
import { MinusCircle } from 'lucide-react';
import { useAppearance } from './hooks/useAppearance';
import {
  isTypingTarget,
  useAppearanceShortcuts,
} from './hooks/useAppearanceShortcuts';
import { useDiffLayout } from './hooks/useDiffLayout';
import { useComments } from './hooks/useComments';
import { useProjectStore } from './hooks/useProjectStore';
import Header from './components/Header';
import FileSidebar from './components/FileSidebar';
import DiffViewer from './components/DiffViewer';
import Toast from './components/Toast';
import { formatComments, formatCommitMessageRequest } from './utils/format';
import { renderPreviewBlocks } from './utils/renderPreview';
import { withResolvedLines } from './utils/anchorComments';
import { copyToClipboard } from './utils/clipboard';
import { fetchFileContent, writeFileContent } from './utils/fileContent';
import { slugify } from './utils/escape';
import { appHeaderHeight, scrollBehavior } from './utils/scroll';
import { noteFocusPlace, restoreFocusPlace } from './utils/focusReturn';
import {
  loadReviewedMarks,
  saveReviewedMarks,
  setReviewedMark,
  clearReviewedMark,
  resolveReviewedFiles,
  isPendingComment,
} from './utils/reviewStorage';

const CommitModal = lazy(() => import('./components/CommitModal'));
const ShortcutsModal = lazy(() => import('./components/ShortcutsModal'));
const WhatsNewModal = lazy(() => import('./components/WhatsNewModal'));
const AppearancePanel = lazy(() => import('./components/AppearancePanel'));

const SIDEBAR_MIN_WIDTH = 180;
const SIDEBAR_MAX_WIDTH = 420;
const SIDEBAR_MAX_SHARE = 0.32;
const LEGACY_SIDEBAR_DEFAULT_WIDTH = 240;
const SIDEBAR_DEFAULT_WIDTH = 300;
const SIDEBAR_STORAGE_KEY = 'staging-sidebar-width';
const SIDEBAR_WIDTH_VERSION_KEY = 'staging-sidebar-width-version';
const SIDEBAR_WIDTH_VERSION = '2';
const DIFF_PAGE_SIZE = 40;
const FILE_JUMP_LIMIT = 1;
// A file jump that never lands (it had nowhere to go, or the reader scrolled
// away) stops counting as in flight after this
const JUMP_SETTLE_FALLBACK_MS = 1500;

// A file's landing line: its scroll margin below the header
function landingOf(file) {
  return (
    parseFloat(getComputedStyle(file).scrollMarginTop) || appHeaderHeight()
  );
}

// At its landing line, or as close as the page goes
function hasLanded(file) {
  const landing = landingOf(file);
  const top = file.getBoundingClientRect().top;
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  return (
    Math.abs(top - landing) < 2 ||
    (top > landing && window.scrollY >= maxScroll - 1) ||
    (top < landing && window.scrollY <= 0)
  );
}

// While a smooth jump to a file (a key, or a click in the sidebar) is still
// travelling, the scroll position is somewhere in between: presses made
// meanwhile (j j j, x) act on the file it is heading to. `jump` is
// { target, timer }; cleared once the scroll ends with that file in place
// (an earlier jump's scrollend can arrive after the next jump has started).
function clearJump(jump) {
  jump.target = null;
  if (jump.timer) clearTimeout(jump.timer);
  jump.timer = null;
}

function startJump(jump, file) {
  const behavior = scrollBehavior();
  clearJump(jump);
  if (behavior === 'smooth') {
    jump.target = file;
    // Covers a jump with nowhere to go (no scrollend), one the reader
    // scrolled away from, and browsers without the event
    jump.timer = setTimeout(() => clearJump(jump), JUMP_SETTLE_FALLBACK_MS);
  }
  file.scrollIntoView({ behavior, block: 'start' });
}

// The file whose top has reached its landing line; at the top of the page,
// the first file when it sits (about) at its landing line too. -1 when no
// file has reached it yet (the narrow layout's file list above the cards).
function fileIndexAtLanding(files) {
  let index =
    window.scrollY <= 0 &&
    files.length > 0 &&
    files[0].getBoundingClientRect().top - landingOf(files[0]) <= 8
      ? 0
      : -1;
  for (let i = 0; i < files.length; i++) {
    if (files[i].getBoundingClientRect().top > landingOf(files[i]) + 2) break;
    index = i;
  }
  return index;
}

// Runs `change`, then puts `file` back at the same distance from its landing
// line once the change has rendered (a layout switch makes cards above it
// taller or shorter)
function keepFileInPlace(file, change) {
  if (!file) {
    change();
    return;
  }
  const offset = file.getBoundingClientRect().top - landingOf(file);
  change();
  requestAnimationFrame(() => {
    const moved = file.getBoundingClientRect().top - landingOf(file) - offset;
    if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, behavior: 'auto' });
  });
}

// Unified <-> side-by-side without losing the reader's place: a smooth jump
// still travelling carries on to its file's new position; otherwise the
// file at the landing line stays where it is
function switchLayoutKeepingPlace(jump, toggleDiffLayout) {
  const target = jump.target;
  if (target) {
    toggleDiffLayout();
    requestAnimationFrame(() => startJump(jump, target));
    return;
  }
  const files = Array.from(document.querySelectorAll('.diff-file'));
  keepFileInPlace(files[fileIndexAtLanding(files)], toggleDiffLayout);
}

function clampWidth(width, min, max) {
  return Math.min(max, Math.max(min, width));
}

function clampSidebarWidth(width) {
  return clampWidth(width, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH);
}

// The widest the sidebar may show beside the diff: a share of the room the
// review has (the window, less a docked panel), so the diff keeps most of it
// on a narrow window. The saved width is kept and comes back as it grows.
function sidebarMaxWidthFor(layoutWidth) {
  return clampSidebarWidth(Math.floor(layoutWidth * SIDEBAR_MAX_SHARE));
}

function getInitialSidebarWidth() {
  if (typeof window === 'undefined') return SIDEBAR_DEFAULT_WIDTH;

  const raw = Number.parseInt(
    localStorage.getItem(SIDEBAR_STORAGE_KEY) || '',
    10,
  );
  const version = localStorage.getItem(SIDEBAR_WIDTH_VERSION_KEY);

  if (!Number.isFinite(raw)) return SIDEBAR_DEFAULT_WIDTH;
  if (!version && raw === LEGACY_SIDEBAR_DEFAULT_WIDTH) {
    return SIDEBAR_DEFAULT_WIDTH;
  }

  return clampSidebarWidth(raw);
}

function getFilePath(file) {
  return file.to || file.from || '';
}

function getWebUrlFromRemote(remote, branch) {
  if (!remote) return '';
  let url = remote.replace(/\.git$/, '');
  if (url.startsWith('git@')) {
    url = url.replace('git@', 'https://').replace(':', '/');
  }

  if (url.includes('gitlab')) {
    return `${url}/-/merge_requests/new?merge_request[source_branch]=${branch}`;
  } else if (url.includes('bitbucket')) {
    return `${url}/pull-requests/new?source=${branch}`;
  } else {
    // Default to github format
    return `${url}/pull/new/${branch}`;
  }
}

function mergeFileDetails(existing, files) {
  const next = { ...existing };
  for (const file of files) {
    const filePath = getFilePath(file);
    if (!filePath) continue;
    next[filePath] = file;
  }
  return next;
}

function retainLoadedFileDetails(detailsByPath, summaries) {
  const retained = {};
  for (const summaryFile of summaries) {
    const filePath = getFilePath(summaryFile);
    if (!filePath) continue;
    if (detailsByPath[filePath]) {
      retained[filePath] = detailsByPath[filePath];
    }
  }
  return retained;
}

function countContiguousLoadedFiles(summaries, detailsByPath) {
  let count = 0;
  for (const summaryFile of summaries) {
    const filePath = getFilePath(summaryFile);
    if (!filePath || !detailsByPath[filePath]) break;
    count += 1;
  }
  return count;
}

// The multi-line span of a diff comment or form, if it has one
const lineRangeOf = ({ startLine, startLineType }) =>
  startLine == null ? {} : { startLine, startLineType };

// What each file's diff currently covers (see the summary's `fingerprint`)
function fingerprintsOf(summaries) {
  const byPath = {};
  for (const file of summaries || []) {
    const filePath = getFilePath(file);
    if (filePath && file.fingerprint) byPath[filePath] = file.fingerprint;
  }
  return byPath;
}

// After an in-place reload, a file whose diff did not change keeps its
// previous details object, so its card keeps what the reader opened in it
// (expanded context, an inline edit, the rendered preview): DiffViewer
// resets those only when its chunks change
function keepUnchangedDetails(next, previous, fingerprintsBefore, summaries) {
  const fingerprintsAfter = fingerprintsOf(summaries);
  const kept = {};
  for (const [filePath, file] of Object.entries(next)) {
    const before = fingerprintsBefore[filePath];
    kept[filePath] =
      previous[filePath] && before && before === fingerprintsAfter[filePath]
        ? previous[filePath]
        : file;
  }
  return kept;
}

// Keeps each file's array identity when nothing is stale, so untouched
// cards do not re-render on every comment change
function filterCommentsByFile(commentsByFile, keep) {
  const next = {};
  for (const [file, comments] of Object.entries(commentsByFile)) {
    const kept = comments.every(keep) ? comments : comments.filter(keep);
    if (kept.length > 0) next[file] = kept;
  }
  return next;
}

export default function App() {
  const appearance = useAppearance();
  const { toggleScheme } = appearance;
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const { diffLayout, toggleDiffLayout } = useDiffLayout();
  const [gitRoot, setGitRoot] = useState('');
  const [fileSummaries, setFileSummaries] = useState(null);
  // The base the current summaries were built against (null: staged diff);
  // set in the same batch as fileSummaries
  const [summaryBase, setSummaryBase] = useState(null);
  const fingerprintByPath = useMemo(
    () => fingerprintsOf(fileSummaries),
    [fileSummaries],
  );
  // What comments are judged stale against: null while a summary is loading
  const diffSummary = useMemo(
    () => (fileSummaries ? { base: summaryBase, fingerprintByPath } : null),
    [fileSummaries, summaryBase, fingerprintByPath],
  );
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
  } = useComments(gitRoot, diffSummary);
  // Inline, a file shows what is pending and what was already sent (its
  // lines still hold); stale comments are for the panel only. The sidebar
  // counts only what the next send carries
  const visibleCommentsByFile = useMemo(
    () => filterCommentsByFile(commentsByFile, (c) => !c.stale),
    [commentsByFile],
  );
  const pendingCommentsByFile = useMemo(
    () => filterCommentsByFile(commentsByFile, isPendingComment),
    [commentsByFile],
  );

  const [unstagedFiles, setUnstagedFiles] = useState([]);
  const [fileDetailsByPath, setFileDetailsByPath] = useState({});
  const [unstagedChunksByPath, setUnstagedChunksByPath] = useState({});
  const [config, setConfig] = useState(null);
  const [projectInfo, setProjectInfo] = useState(null);
  const [error, setError] = useState(null);
  const [toast, setToast] = useState(null);
  const [showCommitModal, setShowCommitModal] = useState(false);
  const [gitActionType, setGitActionType] = useState('commit');
  const gitActionTypeRef = useRef(gitActionType);
  useEffect(() => {
    gitActionTypeRef.current = gitActionType;
  }, [gitActionType]);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showWhatsNewModal, setShowWhatsNewModal] = useState(false);
  const [committed, setCommitted] = useState(false);
  const [isLoadingPage, setIsLoadingPage] = useState(false);
  const [hasMoreFiles, setHasMoreFiles] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [isSwitchingProject, setIsSwitchingProject] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(getInitialSidebarWidth);
  const [layoutWidth, setLayoutWidth] = useState(() =>
    typeof window === 'undefined' ? Infinity : window.innerWidth,
  );
  const sidebarMaxWidth = sidebarMaxWidthFor(layoutWidth);
  const shownSidebarWidth = Math.min(sidebarWidth, sidebarMaxWidth);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const [globalCollapsed, setGlobalCollapsed] = useState(false);
  const [collapseVersion, setCollapseVersion] = useState(0);
  // Every file ever marked reviewed in this project, with the fingerprint it
  // had at the time; a mark only counts while the file's diff is unchanged
  const [reviewedMarks, setReviewedMarks] = useProjectStore(
    gitRoot,
    loadReviewedMarks,
    saveReviewedMarks,
  );
  const reviewedFiles = useMemo(
    () =>
      reviewedMarks
        ? resolveReviewedFiles(reviewedMarks, fingerprintByPath)
        : new Set(),
    [reviewedMarks, fingerprintByPath],
  );
  const [selectedMediums, setSelectedMediums] = useState(null);
  const [activeFilePath, setActiveFilePath] = useState(null);
  const [updateStatus, setUpdateStatus] = useState(null);
  // Branch the index is compared against; null shows the plain staged diff
  const [compareBase, setCompareBaseState] = useState(null);
  // Open pull/merge request for the checked-out branch, if the platform CLI
  // found one; its target becomes the default compare base
  const [pullRequest, setPullRequest] = useState(null);

  // Active comment form state
  const [activeForm, setActiveForm] = useState(null); // { file, line, lineType }
  const [isEditingGeneralNote, setIsEditingGeneralNote] = useState(false);
  const [editingComment, setEditingComment] = useState(null); // comment object

  // Refs for sidebar resize optimization
  const layoutRef = useRef(null);
  const sidebarWidthRef = useRef(sidebarWidth);
  const sidebarMaxWidthRef = useRef(sidebarMaxWidth);
  const sidebarPreviewWidthRef = useRef(sidebarWidth);
  const resizeGuideRef = useRef(null);
  const resizeGuideRafRef = useRef(0);

  // Refs for pagination and side effects
  const toastTimerRef = useRef(null);
  const loadMoreTriggerRef = useRef(null);
  const fileSummariesRef = useRef(null);
  // The smooth jump in flight (startJump) and G's pending jump to the real
  // last file, shared by the keyboard shortcuts and the sidebar
  const jumpRef = useRef({ target: null, timer: null });
  const deferredLastRef = useRef(null);
  const fileDetailsByPathRef = useRef({});
  const nextOffsetRef = useRef(0);
  const hasMoreFilesRef = useRef(false);
  const isLoadingPageRef = useRef(false);
  const fileSelectionRequestIdRef = useRef(0);
  const compareBaseRef = useRef(null);
  const diffLoadIdRef = useRef(0);
  const gitRootRef = useRef('');
  // Once the user picks a compare base themselves, a detected pull request
  // no longer overrides it
  const compareBaseTouchedRef = useRef(false);

  const setCompareBase = useCallback((base) => {
    compareBaseRef.current = base || null;
    setCompareBaseState(base || null);
  }, []);

  // /api/diff URL for the current compare base
  const diffUrl = useCallback((params) => {
    const search = new URLSearchParams(params);
    if (compareBaseRef.current) search.set('base', compareBaseRef.current);
    return `/api/diff?${search.toString()}`;
  }, []);

  useEffect(() => {
    fileSummariesRef.current = fileSummaries;
  }, [fileSummaries]);

  useEffect(() => {
    gitRootRef.current = gitRoot;
  }, [gitRoot]);

  useEffect(() => {
    fileDetailsByPathRef.current = fileDetailsByPath;
  }, [fileDetailsByPath]);

  useEffect(() => {
    nextOffsetRef.current = nextOffset;
  }, [nextOffset]);

  useEffect(() => {
    hasMoreFilesRef.current = hasMoreFiles;
  }, [hasMoreFiles]);

  const showToast = useCallback((message, type = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, type });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3000);
  }, []);

  // Check for updates after 2s delay on mount
  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/update-check');
        if (!res.ok) return;
        const data = await res.json();
        if (data.status === 'update-available') {
          setUpdateStatus(data);
          setShowWhatsNewModal(true);
        } else if (data.status === 'restart-needed') {
          setUpdateStatus(data);
        }
      } catch {
        // Silently ignore
      }
    }, 2000);
    return () => clearTimeout(timer);
  }, []);

  const handleUpdate = useCallback(async () => {
    setUpdateStatus((current) =>
      current ? { ...current, status: 'updating' } : { status: 'updating' },
    );
    try {
      const res = await fetch('/api/update', { method: 'POST' });
      const data = await res.json();
      if (data.success) {
        setShowWhatsNewModal(false);
        setUpdateStatus((current) =>
          current
            ? { ...current, status: 'restart-needed' }
            : { status: 'restart-needed' },
        );
        showToast('Update complete — restart to apply', 'success');
      } else {
        setUpdateStatus((current) =>
          current
            ? { ...current, status: 'update-available' }
            : { status: 'update-available' },
        );
        showToast(`Update failed: ${data.error}`, 'error');
      }
    } catch (err) {
      setUpdateStatus((current) =>
        current
          ? { ...current, status: 'update-available' }
          : { status: 'update-available' },
      );
      showToast(`Update failed: ${err.message}`, 'error');
    }
  }, [showToast]);

  const handleOpenWhatsNew = useCallback(() => {
    setShowWhatsNewModal(true);
  }, []);

  const handleCloseWhatsNew = useCallback(() => {
    setShowWhatsNewModal(false);
  }, []);

  const handleRestart = useCallback(async () => {
    try {
      await fetch('/api/restart', { method: 'POST' });
    } catch {
      // Server is restarting, connection will drop
    }
    // Wait for new server to come up, then reload
    const poll = setInterval(async () => {
      try {
        const res = await fetch('/api/config');
        if (res.ok) {
          clearInterval(poll);
          window.location.reload();
        }
      } catch {
        // Still restarting
      }
    }, 500);
    setTimeout(() => clearInterval(poll), 15000);
  }, []);

  const requestDiffPage = useCallback(
    async (offset, limit = DIFF_PAGE_SIZE) => {
      const response = await fetch(
        diffUrl({ mode: 'page', offset: String(offset), limit: String(limit) }),
      );
      if (!response.ok) throw new Error('Failed to load changes page');

      const data = await response.json();
      if (data.error) throw new Error(data.error);
      return data;
    },
    [diffUrl],
  );

  const requestDiffSummary = useCallback(async () => {
    const response = await fetch(diffUrl({ mode: 'summary' }));
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.error) {
      const error = new Error(data.error || 'Failed to load changes summary');
      error.code = data.code;
      throw error;
    }
    return data;
  }, [diffUrl]);

  // A base that stops resolving (deleted branch, another project) falls back
  // to the staged diff rather than leaving the review empty
  const requestDiffSummaryWithFallback = useCallback(async () => {
    try {
      return await requestDiffSummary();
    } catch (err) {
      if (err.code !== 'INVALID_BASE' || !compareBaseRef.current) throw err;
      showToast(`${err.message}. Showing staged changes`, 'error');
      setCompareBase(null);
      return requestDiffSummary();
    }
  }, [requestDiffSummary, setCompareBase, showToast]);

  const requestUnstagedFiles = useCallback(async () => {
    const response = await fetch('/api/unstaged-files');
    if (!response.ok) throw new Error('Failed to load unstaged files');

    const data = await response.json();
    if (data.error) throw new Error(data.error);
    return data.files || [];
  }, []);

  const requestUnstagedHunksForStagedFiles = useCallback(
    async (stagedFilePaths) => {
      if (!stagedFilePaths || stagedFilePaths.length === 0) return {};
      try {
        const params = stagedFilePaths.map(encodeURIComponent).join(',');
        const response = await fetch(`/api/unstaged-hunks?filePaths=${params}`);
        if (!response.ok) return {};
        const data = await response.json();
        const map = {};
        for (const file of data.files || []) {
          const fp = file.to || file.from || '';
          if (fp && file.chunks?.length > 0) {
            map[fp] = file.chunks;
          }
        }
        return map;
      } catch {
        return {};
      }
    },
    [],
  );

  // A reload that starts meanwhile owns the list: this page's result is
  // dropped, and the loading flags are the reload's to clear
  const loadNextPage = useCallback(async () => {
    if (isLoadingPageRef.current || !hasMoreFilesRef.current) return false;

    const loadId = diffLoadIdRef.current;
    const isCurrent = () => diffLoadIdRef.current === loadId;
    isLoadingPageRef.current = true;
    setIsLoadingPage(true);

    try {
      const data = await requestDiffPage(nextOffsetRef.current);
      if (!isCurrent()) return false;
      setFileDetailsByPath((prev) => mergeFileDetails(prev, data.files || []));

      const next = Number.isFinite(data.nextOffset)
        ? data.nextOffset
        : nextOffsetRef.current + (data.files ? data.files.length : 0);
      const more = Boolean(data.hasMore);

      nextOffsetRef.current = next;
      hasMoreFilesRef.current = more;
      setNextOffset(next);
      setHasMoreFiles(more);
      return true;
    } catch (err) {
      if (!isCurrent()) return false;
      setError(err.message);
      setHasMoreFiles(false);
      hasMoreFilesRef.current = false;
      showToast(`Failed to load more files: ${err.message}`, 'error');
      return false;
    } finally {
      if (isCurrent()) {
        isLoadingPageRef.current = false;
        setIsLoadingPage(false);
      }
    }
  }, [requestDiffPage, showToast]);

  // Summary and first page for the current compare base. Only the newest
  // call may touch state: a base switched twice in a row, or React re-running
  // the mount effect, must not let a stale response win.
  // `inPlace` is for an action's reload (a line edit, a stage, unstage or
  // revert): what is on screen stays until the new data replaces it in one
  // go (every file that was loaded, including any opened out of order from
  // the sidebar), so the cards and the sidebar stay mounted and the reader
  // keeps their place, focus and search. No page loads while it runs.
  const reloadDiffs = useCallback(
    async ({ inPlace = false } = {}) => {
      const loadId = ++diffLoadIdRef.current;
      const isCurrent = () => diffLoadIdRef.current === loadId;

      // The newest load owns every flag: a superseded load skips its own
      // cleanup below, so reset here rather than trusting the previous one
      setError(null);
      if (!inPlace) {
        setFileSummaries(null);
        setFileDetailsByPath({});
        setUnstagedChunksByPath({});
        setNextOffset(0);
        setHasMoreFiles(false);
        nextOffsetRef.current = 0;
        hasMoreFilesRef.current = false;
      }
      setCommitted(false);
      isLoadingPageRef.current = inPlace;
      setIsLoadingPage(inPlace);

      try {
        const [summaryData, unstaged] = await Promise.all([
          requestDiffSummaryWithFallback(),
          requestUnstagedFiles(),
        ]);
        if (!isCurrent()) return;

        const summaries = summaryData.files || [];
        const stagedPaths = summaries
          .map((f) => getFilePath(f))
          .filter(Boolean);
        const showSummary = () => {
          setGitRoot(summaryData.gitRoot || '');
          setSummaryBase(summaryData.base || null);
          setFileSummaries(summaries);
          setUnstagedFiles(unstaged);
        };

        if (summaries.length === 0) {
          showSummary();
          setFileDetailsByPath({});
          setUnstagedChunksByPath({});
          setNextOffset(0);
          setHasMoreFiles(false);
          nextOffsetRef.current = 0;
          hasMoreFilesRef.current = false;
          isLoadingPageRef.current = false;
          setIsLoadingPage(false);
          return;
        }
        // In place, the summary waits for its files, so the two never disagree
        if (!inPlace) showSummary();

        isLoadingPageRef.current = true;
        setIsLoadingPage(true);
        try {
          const previous = fileDetailsByPathRef.current;
          const fingerprintsBefore = fingerprintsOf(fileSummariesRef.current);
          const pageSize = inPlace
            ? Math.max(nextOffsetRef.current, DIFF_PAGE_SIZE)
            : DIFF_PAGE_SIZE;
          // Files loaded out of order, past that prefix, that are still here
          const outOfOrder = inPlace
            ? summaries
                .map((file, index) => ({ index, path: getFilePath(file) }))
                .filter(
                  ({ index, path }) => index >= pageSize && previous[path],
                )
            : [];
          const [firstPage, hunksMap, ...extraPages] = await Promise.all([
            requestDiffPage(0, pageSize),
            requestUnstagedHunksForStagedFiles(stagedPaths),
            ...outOfOrder.map(({ index }) =>
              requestDiffPage(index, FILE_JUMP_LIMIT),
            ),
          ]);
          if (!isCurrent()) return;
          if (inPlace) showSummary();
          let details = mergeFileDetails({}, firstPage.files || []);
          for (const page of extraPages) {
            details = mergeFileDetails(details, page.files || []);
          }
          if (inPlace) {
            details = keepUnchangedDetails(
              details,
              previous,
              fingerprintsBefore,
              summaries,
            );
          }
          if (inPlace) {
            // A file opened from the sidebar while this ran stays loaded
            const present = new Set(stagedPaths);
            setFileDetailsByPath((current) => {
              const meanwhile = {};
              for (const [path, file] of Object.entries(current)) {
                if (!details[path] && !previous[path] && present.has(path)) {
                  meanwhile[path] = file;
                }
              }
              return { ...meanwhile, ...details };
            });
          } else {
            setFileDetailsByPath(details);
          }
          setUnstagedChunksByPath(hunksMap);
          const initialNext = Number.isFinite(firstPage.nextOffset)
            ? firstPage.nextOffset
            : (firstPage.files || []).length;
          const initialMore = Boolean(firstPage.hasMore);
          setNextOffset(initialNext);
          setHasMoreFiles(initialMore);
          nextOffsetRef.current = initialNext;
          hasMoreFilesRef.current = initialMore;
        } finally {
          if (isCurrent()) {
            isLoadingPageRef.current = false;
            setIsLoadingPage(false);
          }
        }
      } catch (err) {
        if (isCurrent()) {
          setError(err.message);
          isLoadingPageRef.current = false;
          setIsLoadingPage(false);
        }
      }
    },
    [
      requestDiffPage,
      requestDiffSummaryWithFallback,
      requestUnstagedFiles,
      requestUnstagedHunksForStagedFiles,
    ],
  );

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const configRes = await fetch('/api/config');
        if (!configRes.ok) throw new Error('Failed to load config');
        const configData = await configRes.json();
        if (cancelled) return;

        setConfig(configData);
        setCompareBase(configData.baseBranch || null);
        await reloadDiffs();
      } catch (err) {
        if (!cancelled) {
          setError(err.message);
        }
      }
    }

    load();

    return () => {
      cancelled = true;
    };
  }, [reloadDiffs, setCompareBase]);

  // Initialize selectedMediums once config is available
  useEffect(() => {
    if (!config || selectedMediums !== null) return;
    const saved = config.preferences?.sendMediums;
    setSelectedMediums(saved || config.sendMediums || ['clipboard', 'file']);
  }, [config, selectedMediums]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, String(sidebarWidth));
    localStorage.setItem(SIDEBAR_WIDTH_VERSION_KEY, SIDEBAR_WIDTH_VERSION);
  }, [sidebarWidth]);

  // The room the review has, for the sidebar's share of it
  useEffect(() => {
    const layout = layoutRef.current;
    if (!layout) return;
    const ro = new ResizeObserver(([entry]) => {
      setLayoutWidth(Math.round(entry.contentRect.width));
    });
    ro.observe(layout);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    sidebarMaxWidthRef.current = sidebarMaxWidth;
  }, [sidebarMaxWidth]);

  useEffect(
    () => () => {
      document.body.classList.remove('is-resizing-sidebar');
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (resizeGuideRafRef.current) {
        cancelAnimationFrame(resizeGuideRafRef.current);
        resizeGuideRafRef.current = 0;
      }
    },
    [],
  );

  // Global keyboard shortcuts
  useEffect(() => {
    let ggTimer = null;
    let firstG = false;
    const jump = jumpRef.current;

    function handleKeyDown(e) {
      // Ignore keys typed into a field, a select or contenteditable
      if (isTypingTarget(e.target)) return;

      // Ignore if modal/form is open
      if (
        showCommitModal ||
        showShortcutsModal ||
        showWhatsNewModal ||
        activeForm ||
        editingComment
      ) {
        return;
      }

      // ? - Show shortcuts
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShowShortcutsModal(true);
        return;
      }

      // Cmd/Ctrl+Enter - Commit, through the same check as the Commit
      // button (unsent review items ask first)
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        handleGitActionRef.current?.(gitActionTypeRef.current);
        return;
      }

      // s - Unified / side-by-side (the header drops its button first when
      // narrow), keeping the file being read where it is
      if (e.key === 's' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        switchLayoutKeepingPlace(jump, toggleDiffLayout);
        return;
      }

      // z - Toggle collapse all, keeping the file being read at the top
      if (e.key === 'z' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const files = Array.from(document.querySelectorAll('.diff-file'));
        const current = files[currentFileIndex(files)];
        clearJump(jump);
        setGlobalCollapsed((prev) => !prev);
        setCollapseVersion((v) => v + 1);
        requestAnimationFrame(() =>
          current?.scrollIntoView({ behavior: 'auto', block: 'start' }),
        );
        return;
      }

      // j - Next file
      if (e.key === 'j' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        scrollToAdjacentFile('next');
        return;
      }

      // k - Previous file
      if (e.key === 'k' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        scrollToAdjacentFile('prev');
        return;
      }

      // G (shift+g) - Last file
      if (
        e.key === 'G' &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault();
        scrollToLastFile();
        return;
      }

      // g then g - First file
      if (
        e.key === 'g' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey
      ) {
        if (firstG) {
          e.preventDefault();
          if (ggTimer) clearTimeout(ggTimer);
          firstG = false;
          const files = document.querySelectorAll('.diff-file');
          if (files.length > 0) startJump(jump, files[0]);
          return;
        }
        e.preventDefault();
        firstG = true;
        ggTimer = setTimeout(() => {
          firstG = false;
        }, 1000);
        return;
      }

      // x - Toggle collapse current file
      if (e.key === 'x' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleCurrentFileCollapse();
        return;
      }
    }

    function handleScrollEnd() {
      if (jump.target && hasLanded(jump.target)) clearJump(jump);
    }

    // The file being jumped to, else the one at its landing line
    function currentFileIndex(files) {
      const pending = jump.target ? files.indexOf(jump.target) : -1;
      return pending >= 0 ? pending : fileIndexAtLanding(files);
    }

    function scrollToAdjacentFile(direction) {
      const files = Array.from(document.querySelectorAll('.diff-file'));
      if (files.length === 0) return;

      const currentIndex = currentFileIndex(files);
      const targetIndex =
        direction === 'next'
          ? Math.min(currentIndex + 1, files.length - 1)
          : Math.max(currentIndex - 1, 0);
      startJump(jump, files[targetIndex]);
    }

    // The last file loaded so far straight away; once every page is in and
    // rendered, on to the real last file, unless the reader has moved on
    // (any key, wheel, touch or click meanwhile drops it)
    function scrollToLastFile() {
      const files = document.querySelectorAll('.diff-file');
      if (files.length === 0) return;
      const shownLast = files[files.length - 1];
      startJump(jump, shownLast);
      const token = {};
      deferredLastRef.current = token;
      const stillWanted = () => deferredLastRef.current === token;
      loadRemainingPagesRef.current?.().then((loadedAll) => {
        if (!loadedAll || !stillWanted()) return;
        let frames = 0;
        const land = () => {
          if (!stillWanted()) return;
          const all = document.querySelectorAll('.diff-file');
          const expected = fileSummariesRef.current?.length ?? all.length;
          if (all.length < expected && frames < 120) {
            frames += 1;
            requestAnimationFrame(land);
            return;
          }
          deferredLastRef.current = null;
          const last = all[all.length - 1];
          if (last && last !== shownLast) startJump(jump, last);
        };
        requestAnimationFrame(land);
      });
    }

    function dropDeferredLast() {
      deferredLastRef.current = null;
    }

    // The same file j and k step from. Collapsed while its start was
    // scrolled off, it is brought back to the top, so it stays current and
    // a second x opens it again.
    function toggleCurrentFileCollapse() {
      const files = Array.from(document.querySelectorAll('.diff-file'));
      if (files.length === 0) return;
      const currentFile = files[Math.max(currentFileIndex(files), 0)];
      if (!currentFile) return;
      clearJump(jump);
      currentFile.querySelector('.file-action-collapse')?.click();
      requestAnimationFrame(() => {
        if (
          currentFile.getBoundingClientRect().top <
          landingOf(currentFile) - 2
        ) {
          currentFile.scrollIntoView({ behavior: 'auto', block: 'start' });
        }
      });
    }

    const moveOnEvents = ['wheel', 'touchmove', 'pointerdown', 'keydown'];
    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('scrollend', handleScrollEnd);
    for (const type of moveOnEvents) {
      document.addEventListener(type, dropDeferredLast, {
        capture: true,
        passive: true,
      });
    }
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('scrollend', handleScrollEnd);
      for (const type of moveOnEvents) {
        document.removeEventListener(type, dropDeferredLast, { capture: true });
      }
      if (ggTimer) clearTimeout(ggTimer);
      clearJump(jump);
      dropDeferredLast();
    };
  }, [
    showCommitModal,
    showShortcutsModal,
    showWhatsNewModal,
    activeForm,
    editingComment,
    toggleDiffLayout,
  ]);

  // t / T: theme flip and Appearance panel (shared with preview mode)
  useAppearanceShortcuts({
    toggleScheme,
    togglePanel: () => setAppearanceOpen((open) => !open),
    enabled: !(
      showCommitModal ||
      showShortcutsModal ||
      showWhatsNewModal ||
      activeForm ||
      editingComment
    ),
  });

  // `range` is { startLine, startLineType } for a comment dragged over several
  // lines; `line`/`lineType` is always the last line
  const handleAddComment = useCallback((file, line, lineType, range = null) => {
    setEditingComment(null);
    setIsEditingGeneralNote(false);
    setActiveForm({ file, line, lineType, ...range });
  }, []);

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

  const handleSubmitComment = useCallback(
    (content, anchorOverride) => {
      if (!content.trim()) return;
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
          : lineRangeOf(activeForm);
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
    [activeForm, editingComment, addComment, updateComment],
  );

  const handleCancelForm = useCallback(() => {
    setActiveForm(null);
    setEditingComment(null);
  }, []);

  const handleEditComment = useCallback((comment) => {
    setIsEditingGeneralNote(false);
    setActiveForm({
      file: comment.file,
      line: comment.line,
      lineType: comment.lineType,
      ...lineRangeOf(comment),
    });
    setEditingComment(comment);
  }, []);

  const handleDeleteComment = useCallback(
    (id) => {
      deleteComment(id);
      // Deleting the comment being edited unmounts its form, so the pointers
      // must go too — otherwise activeForm stays set with nothing on screen,
      // which silently swallows every keyboard shortcut
      if (editingComment?.id === id) {
        setEditingComment(null);
        setActiveForm(null);
      }
    },
    [deleteComment, editingComment],
  );

  const handleDismissAllComments = useCallback(() => {
    if (!confirm('Dismiss all review items?')) return;
    deleteAllComments();
    setActiveForm(null);
    setEditingComment(null);
    setIsEditingGeneralNote(false);
  }, [deleteAllComments]);

  // A preview comment's stored srcLine is captured when it is written and can
  // drift once the file changes underneath it — reverting a hunk above it, or
  // any refresh that invalidates the cached preview. Re-read each commented
  // file and re-resolve, so the agent gets the line as it stands on disk right
  // now. Falls back to the stored line if a file can't be read.
  const resolvePreviewLines = useCallback(async (comments) => {
    const files = [
      ...new Set(
        comments.filter((c) => c.lineType === 'preview').map((c) => c.file),
      ),
    ];
    let resolved = comments;
    for (const file of files) {
      try {
        const res = await fetch(
          `/api/file-content?filePath=${encodeURIComponent(file)}`,
        );
        const data = await res.json();
        if (data.error) continue;
        resolved = withResolvedLines(
          resolved,
          renderPreviewBlocks(data.content, file),
          file,
        );
      } catch {
        // Keep the stored line for this file
      }
    }
    return resolved;
  }, []);

  const sendComments = useCallback(
    async (mediums, options) => {
      // The snapshot this send formats; only these exact revisions get
      // stamped as sent afterwards
      const sentComments = pendingComments;
      const sentNote = generalNotePending ? generalNote : null;
      let formattedPromise;

      if (options.approvalMessage) {
        formattedPromise = Promise.resolve(
          '## Review: Approved\n\nLooks good, no changes needed. Approved to proceed.',
        );
      } else if (options.customMessage) {
        formattedPromise = Promise.resolve(
          `## Review Feedback\n\n${options.customMessage}`,
        );
      } else if (options.rawFormatted) {
        formattedPromise = Promise.resolve(options.rawFormatted);
      } else {
        if (sentComments.length === 0 && !sentNote) {
          return { ok: false, copied: null };
        }
        formattedPromise = resolvePreviewLines(sentComments).then((comments) =>
          formatComments(comments, gitRoot, sentNote, {
            compareBase: compareBaseRef.current,
            pullRequest:
              pullRequest && pullRequest.baseRef === compareBaseRef.current
                ? pullRequest
                : null,
          }),
        );
      }

      // Started before the first await so the click's user activation still
      // covers it — resolving preview lines can take a network round trip
      const clipboardPromise = mediums.includes('clipboard')
        ? copyToClipboard(formattedPromise)
        : null;

      const formatted = await formattedPromise;
      const copied = clipboardPromise ? await clipboardPromise : null;

      const serverMediums = mediums.filter((m) => m !== 'clipboard');
      // Only the plain comment send marks anything: approvals, free-text
      // messages and the commit-message request address nothing
      const isCommentSend =
        !options.approvalMessage &&
        !options.customMessage &&
        !options.rawFormatted;
      // The cli medium makes the server print and exit, so the stamp has to
      // be on disk before that request; a failed request takes it back
      const claimAhead = isCommentSend && mediums.includes('cli');
      const claimedAt = claimAhead
        ? await markSent(sentComments, sentNote, { persistFirst: true })
        : null;

      if (serverMediums.length > 0) {
        try {
          const res = await fetch('/api/send-comments', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ formatted, mediums }),
          });
          const data = await res.json();
          if (!data.success) {
            if (claimedAt) unmarkSent(claimedAt);
            showToast(`Failed to send: ${data.error}`, 'error');
            return { ok: false, copied };
          }
        } catch (err) {
          if (claimedAt) unmarkSent(claimedAt);
          showToast(`Failed to send: ${err.message}`, 'error');
          return { ok: false, copied };
        }
      }

      const parts = [];
      if (copied) parts.push('copied to clipboard');
      if (mediums.includes('file'))
        parts.push(`saved to ${config.reviewFileName}`);
      if (mediums.includes('cli')) parts.push('printed to CLI');

      const actionLabel = options.approvalMessage
        ? 'Approval'
        : options.customMessage
          ? 'Message'
          : options.rawFormatted
            ? 'Prompt'
            : 'Comments';
      if (!options.suppressToast) {
        // Never claim the clipboard worked when it didn't — the browser can
        // refuse the write and the user would paste stale content
        if (parts.length === 0) {
          showToast('Clipboard blocked by the browser', 'error');
        } else {
          showToast(
            `${actionLabel} ${parts.join(' and ')}${
              copied === false ? ' (clipboard blocked)' : ''
            }`,
            copied === false ? 'info' : 'success',
          );
        }
      }

      // The handoff is out: what it carried stays visible but is not sent
      // again (unless claimed ahead, above)
      if (isCommentSend && !claimAhead && parts.length > 0) {
        markSent(sentComments, sentNote);
      }

      // CLI medium exits the server — close the browser tab
      if (mediums.includes('cli')) {
        setTimeout(() => window.close(), 300);
      }

      // So a caller that suppressed the toast can still report honestly
      return { ok: true, copied };
    },
    [
      pendingComments,
      generalNote,
      generalNotePending,
      markSent,
      unmarkSent,
      gitRoot,
      config,
      pullRequest,
      showToast,
      resolvePreviewLines,
    ],
  );

  // One handoff at a time: a second click while the first is still being
  // formatted or delivered would send the same comments twice
  const sendInFlightRef = useRef(false);

  const handleSendComments = useCallback(
    async (mediums = ['clipboard', 'file'], options = {}) => {
      if (!config) {
        showToast('Config is still loading', 'error');
        return { ok: false, copied: null };
      }
      if (sendInFlightRef.current) {
        showToast('A send is already in progress', 'info');
        return { ok: false, copied: null };
      }
      sendInFlightRef.current = true;
      try {
        return await sendComments(mediums, options);
      } finally {
        sendInFlightRef.current = false;
      }
    },
    [config, sendComments, showToast],
  );

  const handleGenerateCommitViaAgent = useCallback(async () => {
    setShowCommitModal(false);
    // Passed as a promise, not awaited here: awaiting first would push the
    // clipboard write outside the click's user activation, which is the whole
    // reason copyToClipboard takes a promise. Preview comment lines still get
    // re-resolved, they just do it inside the send.
    const mediums = selectedMediums || ['clipboard', 'file'];
    // Context for a commit message is the whole review as it stands, sent
    // or not; nothing here gets marked as sent
    const reviewComments = Object.values(visibleCommentsByFile).flat();
    const result = await handleSendComments(mediums, {
      rawFormatted: resolvePreviewLines(reviewComments).then((comments) =>
        formatCommitMessageRequest(comments, gitRoot, generalNote),
      ),
      suppressToast: true,
    });
    if (!result?.ok) return; // handleSendComments already reported the failure
    if (result.copied === false && !mediums.includes('file')) {
      // Clipboard was the only destination and it was refused — nothing landed
      showToast('Clipboard blocked by the browser', 'error');
      return;
    }
    showToast(
      result.copied === false
        ? 'Commit message prompt sent — clipboard was blocked, open the review file instead'
        : 'Commit message prompt sent — paste the generated message when ready',
      result.copied === false ? 'info' : 'success',
    );
  }, [
    visibleCommentsByFile,
    generalNote,
    gitRoot,
    selectedMediums,
    handleSendComments,
    showToast,
    resolvePreviewLines,
  ]);

  // The header's layout button, like s: the file being read stays put
  const handleToggleDiffLayout = useCallback(
    () => switchLayoutKeepingPlace(jumpRef.current, toggleDiffLayout),
    [toggleDiffLayout],
  );

  const handleGitActionRef = useRef(null);
  const handleGitAction = useCallback(
    async (action) => {
      if (action === 'commit' || action === 'commit-and-push') {
        const itemCount = pendingComments.length + (generalNotePending ? 1 : 0);
        if (itemCount > 0) {
          if (
            !confirm(
              `You have ${itemCount} unresolved review item${itemCount === 1 ? '' : 's'}. Commit anyway?`,
            )
          ) {
            return;
          }
        }
        setGitActionType(action);
        setShowCommitModal(true);
        return;
      }

      if (action === 'push') {
        try {
          showToast('Pushing changes…', 'info');
          const res = await fetch('/api/push', { method: 'POST' });
          const data = await res.json();
          if (data.success) {
            showToast('Changes pushed successfully!', 'success');
          } else {
            showToast(`Push failed: ${data.error}`, 'error');
          }
        } catch (err) {
          showToast(`Push failed: ${err.message}`, 'error');
        }
        return;
      }

      if (action === 'pr') {
        if (projectInfo?.remoteUrl) {
          const url = getWebUrlFromRemote(
            projectInfo.remoteUrl,
            projectInfo.branch || 'main',
          );
          window.open(url, '_blank', 'noopener,noreferrer');
        } else {
          showToast('No remote URL found', 'error');
        }
        return;
      }
    },
    [pendingComments.length, generalNotePending, projectInfo, showToast],
  );
  useEffect(() => {
    handleGitActionRef.current = handleGitAction;
  }, [handleGitAction]);

  // Every remaining page, then true: what G needs before it can reach the
  // last file (false if a load failed)
  const loadRemainingPages = useCallback(async () => {
    for (let guard = 0; hasMoreFilesRef.current && guard < 500; guard += 1) {
      if (isLoadingPageRef.current) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        continue;
      }
      if (!(await loadNextPage())) return !hasMoreFilesRef.current;
    }
    return !hasMoreFilesRef.current;
  }, [loadNextPage]);
  const loadRemainingPagesRef = useRef(loadRemainingPages);
  useEffect(() => {
    loadRemainingPagesRef.current = loadRemainingPages;
  }, [loadRemainingPages]);

  const handleDoCommit = useCallback(
    async (message) => {
      if (!message.trim()) {
        showToast('Commit message cannot be empty', 'error');
        return;
      }
      try {
        const isPush = gitActionType === 'commit-and-push';
        const res = await fetch('/api/commit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: message.trim(), push: isPush }),
        });
        const data = await res.json();
        setShowCommitModal(false);
        if (data.success) {
          setCommitted(true);
          showToast(
            isPush ? 'Changes committed and pushed!' : 'Changes committed!',
            'success',
          );
        } else {
          showToast(`Commit failed: ${data.error}`, 'error');
        }
      } catch (err) {
        setShowCommitModal(false);
        showToast(`Commit failed: ${err.message}`, 'error');
      }
    },
    [gitActionType, showToast],
  );

  const persistPreferences = useCallback(async (prefs) => {
    try {
      const res = await fetch('/api/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prefs),
      });
      if (!res.ok) throw new Error('Failed to save preferences');
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error || 'Failed to save preferences');
      }
      if (data.preferences) {
        setConfig((prev) =>
          prev ? { ...prev, preferences: data.preferences } : prev,
        );
      }
    } catch (err) {
      console.warn(`Failed to persist preferences: ${err.message}`);
    }
  }, []);

  const handleChangeMediums = useCallback(
    (mediums) => {
      setSelectedMediums(mediums);
      void persistPreferences({ sendMediums: mediums });
    },
    [persistPreferences],
  );

  const handleCloseCommitModal = useCallback(
    () => setShowCommitModal(false),
    [],
  );

  const handleShowShortcuts = useCallback(() => {
    setShowShortcutsModal(true);
  }, []);

  const handleCloseShortcuts = useCallback(() => {
    setShowShortcutsModal(false);
  }, []);

  const handleToggleCollapseAll = useCallback(() => {
    setGlobalCollapsed((prev) => !prev);
    setCollapseVersion((v) => v + 1);
  }, []);

  const handleFileReviewed = useCallback(
    (filePath, isReviewed) => {
      const fingerprint = fingerprintByPath[filePath];
      setReviewedMarks((prev) =>
        isReviewed && fingerprint
          ? setReviewedMark(prev, filePath, fingerprint)
          : clearReviewedMark(prev, filePath),
      );
    },
    [fingerprintByPath, setReviewedMarks],
  );

  const fetchProjectInfo = useCallback(async () => {
    try {
      const res = await fetch('/api/project-info');
      if (res.ok) {
        const data = await res.json();
        setProjectInfo(data);
      }
    } catch {
      // non-critical — navigator just won't render
    }
  }, []);

  // The CLI lookup can take seconds and runs concurrently on the server, so
  // an answer for the project we just left can arrive after the switch.
  // Only the newest request may apply, and only for the project it answered
  const pullRequestRequestIdRef = useRef(0);
  const fetchPullRequest = useCallback(async (refresh = false) => {
    const requestId = ++pullRequestRequestIdRef.current;
    try {
      const res = await fetch(
        `/api/pull-request${refresh ? '?refresh=1' : ''}`,
      );
      if (!res.ok) return;
      const data = await res.json();
      if (requestId !== pullRequestRequestIdRef.current) return;
      // The id is the guard; the root echo is a belt-and-braces check that
      // only applies once the local root is known (it is empty at mount)
      if (
        data.gitRoot &&
        gitRootRef.current &&
        data.gitRoot !== gitRootRef.current
      ) {
        return;
      }
      setPullRequest(data.pullRequest || null);
    } catch {
      // non-critical — the compare picker just has no request to offer
    }
  }, []);

  useEffect(() => {
    fetchProjectInfo();
    fetchPullRequest();
  }, [fetchProjectInfo, fetchPullRequest]);

  // With `--pr` (or `basePullRequest` in config), default the review to the
  // request's target branch, so what the agent gets back is a review of the
  // pull request itself. An explicit base from the CLI or config, or one the
  // user picked, wins. Without it the request is only shown in the picker.
  useEffect(() => {
    if (!config?.basePullRequest) return;
    if (config.baseBranch || compareBaseTouchedRef.current) return;
    const baseRef = pullRequest?.baseRef;
    if (!baseRef || compareBaseRef.current === baseRef) return;
    setCompareBase(baseRef);
    reloadDiffs();
    showToast(
      `Comparing against ${baseRef} for ${pullRequest.requestNoun} #${pullRequest.number}`,
      'info',
    );
  }, [config, pullRequest, reloadDiffs, setCompareBase, showToast]);

  const switchProject = useCallback(
    async (targetPath) => {
      setIsSwitchingProject(true);
      try {
        const res = await fetch('/api/switch-project', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: targetPath }),
        });
        const data = await res.json();
        if (data.error) {
          showToast(`Failed to switch: ${data.error}`, 'error');
          setIsSwitchingProject(false);
          return;
        }
        setProjectInfo(data);
        setError(null);
        setActiveForm(null);
        setEditingComment(null);
        const knownBranches = [
          ...(data.branches?.local || []),
          ...(data.branches?.remote || []),
        ];
        if (
          compareBaseRef.current &&
          !knownBranches.includes(compareBaseRef.current)
        ) {
          setCompareBase(null);
        }
        // A new project means a new branch and possibly a new request; the
        // id bump also retires any lookup still running for the old one
        compareBaseTouchedRef.current = false;
        gitRootRef.current = data.gitRoot || '';
        setPullRequest(null);
        fetchPullRequest();
        await reloadDiffs();
        // Delay flag reset to allow animation to complete (only on success)
        setTimeout(() => setIsSwitchingProject(false), 550);
      } catch (err) {
        showToast(`Failed to switch project: ${err.message}`, 'error');
        setIsSwitchingProject(false);
      }
    },
    [fetchPullRequest, reloadDiffs, setCompareBase, showToast],
  );

  const handleRefreshPullRequest = useCallback(() => {
    fetchPullRequest(true);
  }, [fetchPullRequest]);

  const handleChangeCompareBase = useCallback(
    (base) => {
      compareBaseTouchedRef.current = true;
      if ((base || null) === compareBaseRef.current) return;
      setCompareBase(base);
      setActiveForm(null);
      setEditingComment(null);
      reloadDiffs();
    },
    [reloadDiffs, setCompareBase],
  );

  const handleUnstageFile = useCallback(
    async (filePath) => {
      const place = noteFocusPlace();
      try {
        const res = await fetch('/api/file-unstage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filePath }),
        });
        const data = await res.json();
        if (data.success) {
          showToast('File unstaged', 'success');
          await reloadDiffs({ inPlace: true });
          restoreFocusPlace(place);
        } else {
          showToast(`Failed to unstage file: ${data.error}`, 'error');
        }
      } catch (err) {
        showToast(`Failed to unstage file: ${err.message}`, 'error');
      }
    },
    [reloadDiffs, showToast],
  );

  // Refresh the summary after one file's index entry changed, keeping every
  // other loaded file in place and (re)loading just that file's details
  const refreshDiffForFile = useCallback(
    async (filePath) => {
      const [summaryData, unstaged] = await Promise.all([
        requestDiffSummaryWithFallback(),
        requestUnstagedFiles(),
      ]);

      const summaries = summaryData.files || [];
      const retainedDetails = retainLoadedFileDetails(
        fileDetailsByPathRef.current,
        summaries,
      );
      setGitRoot(summaryData.gitRoot || '');
      setSummaryBase(summaryData.base || null);
      setFileSummaries(summaries);
      setUnstagedFiles(unstaged);
      setFileDetailsByPath(retainedDetails);

      fileSummariesRef.current = summaries;
      fileDetailsByPathRef.current = retainedDetails;

      const contiguousLoadedCount = countContiguousLoadedFiles(
        summaries,
        retainedDetails,
      );
      const next = Math.min(
        summaries.length,
        Math.max(contiguousLoadedCount, nextOffsetRef.current),
      );
      const more = next < summaries.length;
      nextOffsetRef.current = next;
      hasMoreFilesRef.current = more;
      setNextOffset(next);
      setHasMoreFiles(more);

      // The changed file's details are stale by definition; they are kept in
      // place until the fresh page lands so its card never unmounts (and
      // loses its view mode) in between
      const targetIndex = summaries.findIndex(
        (file) => getFilePath(file) === filePath,
      );
      if (targetIndex !== -1) {
        const targetPage = await requestDiffPage(targetIndex, FILE_JUMP_LIMIT);
        const mergedDetails = mergeFileDetails(
          fileDetailsByPathRef.current,
          targetPage.files || [],
        );
        setFileDetailsByPath(mergedDetails);
        fileDetailsByPathRef.current = mergedDetails;
      }
    },
    [requestDiffPage, requestDiffSummaryWithFallback, requestUnstagedFiles],
  );

  const handleStageFile = useCallback(
    async (filePath, fromPath = null) => {
      try {
        const res = await fetch('/api/file-stage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filePath, fromPath }),
        });
        const data = await res.json();
        if (data.success) {
          await refreshDiffForFile(filePath);

          showToast('File staged', 'success');

          const targetId = `file-${slugify(filePath)}`;
          const scrollToTarget = () => {
            const node = document.getElementById(targetId);
            if (!node) return false;
            node.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
            return true;
          };
          requestAnimationFrame(() => {
            if (scrollToTarget()) return;
            requestAnimationFrame(scrollToTarget);
          });
        } else {
          showToast(`Failed to stage file: ${data.error}`, 'error');
        }
      } catch (err) {
        showToast(`Failed to stage file: ${err.message}`, 'error');
      }
    },
    [refreshDiffForFile, showToast],
  );

  // Preview-mode "copy": the file's text as reviewed (its staged copy)
  const handleCopyFile = useCallback(
    async (filePath) => {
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
    },
    [showToast],
  );

  // Preview-mode "edit": replaces the staged copy, like a line edit does
  const handleSaveFile = useCallback(
    async (filePath, content) => {
      let changed;
      try {
        changed = await writeFileContent(filePath, content);
      } catch (err) {
        showToast(`Failed to save: ${err.message}`, 'error');
        throw err;
      }
      if (!changed) {
        showToast('No changes detected', 'info');
        return;
      }
      showToast('File saved and staged', 'success');
      // The write is done either way; a failed refresh must not keep the
      // editor open over content that is already on disk
      try {
        await refreshDiffForFile(filePath);
      } catch (err) {
        showToast(
          `Saved, but failed to reload the diff: ${err.message}`,
          'error',
        );
      }
    },
    [refreshDiffForFile, showToast],
  );

  const handleRevertFile = useCallback(
    async (filePath) => {
      const place = noteFocusPlace();
      try {
        const res = await fetch('/api/file-revert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filePath }),
        });
        const data = await res.json();
        if (data.success) {
          showToast('File reverted', 'success');
          await reloadDiffs({ inPlace: true });
          restoreFocusPlace(place);
        } else {
          showToast(`Failed to revert file: ${data.error}`, 'error');
        }
      } catch (err) {
        showToast(`Failed to revert file: ${err.message}`, 'error');
      }
    },
    [reloadDiffs, showToast],
  );

  const handleUnstageHunk = useCallback(
    async (filePath, chunkIndex, oldStart) => {
      const place = noteFocusPlace();
      try {
        const res = await fetch('/api/hunk-unstage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filePath, chunkIndex, oldStart }),
        });
        const data = await res.json();
        if (data.success) {
          showToast('Hunk unstaged', 'success');
          await reloadDiffs({ inPlace: true });
          restoreFocusPlace(place);
        } else {
          showToast(`Failed to unstage hunk: ${data.error}`, 'error');
        }
      } catch (err) {
        showToast(`Failed to unstage hunk: ${err.message}`, 'error');
      }
    },
    [reloadDiffs, showToast],
  );

  const handleRevertHunk = useCallback(
    async (filePath, chunkIndex, oldStart) => {
      const place = noteFocusPlace();
      try {
        const res = await fetch('/api/hunk-revert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filePath, chunkIndex, oldStart }),
        });
        const data = await res.json();
        if (data.success) {
          showToast('Hunk discarded', 'success');
          await reloadDiffs({ inPlace: true });
          restoreFocusPlace(place);
        } else {
          showToast(`Failed to discard hunk: ${data.error}`, 'error');
        }
      } catch (err) {
        showToast(`Failed to discard hunk: ${err.message}`, 'error');
      }
    },
    [reloadDiffs, showToast],
  );

  const handleEditLine = useCallback(
    async (filePath, lineNum, newContent) => {
      const res = await fetch('/api/edit-line', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filePath, lineNum, newContent }),
      });
      const data = await res.json();
      if (!data.success) {
        showToast(`Failed to apply edit: ${data.error}`, 'error');
        throw new Error(data.error);
      }
      if (data.changed === false) {
        showToast('No changes detected', 'info');
        return;
      }
      showToast('Line updated and staged', 'success');
      await reloadDiffs({ inPlace: true });
    },
    [reloadDiffs, showToast],
  );

  const handleStageHunk = useCallback(
    async (filePath, chunkIndex, oldStart, newStart) => {
      const place = noteFocusPlace();
      try {
        const res = await fetch('/api/hunk-stage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filePath, chunkIndex, oldStart, newStart }),
        });
        const data = await res.json();
        if (data.success) {
          showToast('Hunk staged', 'success');
          await reloadDiffs({ inPlace: true });
          restoreFocusPlace(place);
        } else {
          showToast(`Failed to stage hunk: ${data.error}`, 'error');
        }
      } catch (err) {
        showToast(`Failed to stage hunk: ${err.message}`, 'error');
      }
    },
    [reloadDiffs, showToast],
  );

  const handleUnstageAll = useCallback(async () => {
    if (!confirm('Unstage all files? Changes will remain in the working tree.'))
      return;
    try {
      const res = await fetch('/api/unstage-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json();
      if (data.success) {
        showToast('All files unstaged', 'success');
        await reloadDiffs();
      } else {
        showToast(`Failed to unstage all: ${data.error}`, 'error');
      }
    } catch (err) {
      showToast(`Failed to unstage all: ${err.message}`, 'error');
    }
  }, [reloadDiffs, showToast]);

  const ensureFileLoaded = useCallback(
    async (filePath) => {
      if (fileDetailsByPathRef.current[filePath]) return true;

      const summaries = fileSummariesRef.current;
      if (!summaries) return false;

      const targetIndex = summaries.findIndex(
        (file) => getFilePath(file) === filePath,
      );
      if (targetIndex === -1) return false;

      try {
        const data = await requestDiffPage(targetIndex, FILE_JUMP_LIMIT);
        setFileDetailsByPath((prev) =>
          mergeFileDetails(prev, data.files || []),
        );
        return (data.files || []).some(
          (file) => getFilePath(file) === filePath,
        );
      } catch (err) {
        showToast(`Failed to load file: ${err.message}`, 'error');
        return false;
      }
    },
    [requestDiffPage, showToast],
  );

  const handleSelectFile = useCallback(
    async (filePath) => {
      if (!filePath) return;
      setActiveFilePath(filePath);
      const requestId = fileSelectionRequestIdRef.current + 1;
      fileSelectionRequestIdRef.current = requestId;

      const targetId = `file-${slugify(filePath)}`;
      deferredLastRef.current = null;
      const scrollToTarget = () => {
        const node = document.getElementById(targetId);
        if (!node) return false;
        startJump(jumpRef.current, node);
        return true;
      };

      if (scrollToTarget()) return;

      const loaded = await ensureFileLoaded(filePath);
      if (!loaded || requestId !== fileSelectionRequestIdRef.current) return;

      requestAnimationFrame(() => {
        if (requestId !== fileSelectionRequestIdRef.current) return;
        scrollToTarget();
      });
    },
    [ensureFileLoaded],
  );

  // Sidebar resize: write CSS variable directly during drag, commit to state on release
  const handleSidebarResizeStart = useCallback((event) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = Math.min(
      sidebarWidthRef.current,
      sidebarMaxWidthRef.current,
    );
    sidebarPreviewWidthRef.current = startWidth;

    const drawGuide = () => {
      resizeGuideRafRef.current = 0;
      if (resizeGuideRef.current) {
        resizeGuideRef.current.style.setProperty(
          '--guide-left',
          `${sidebarPreviewWidthRef.current}px`,
        );
      }
    };

    drawGuide();

    const handlePointerMove = (moveEvent) => {
      const nextWidth = clampWidth(
        startWidth + moveEvent.clientX - startX,
        SIDEBAR_MIN_WIDTH,
        sidebarMaxWidthRef.current,
      );
      sidebarPreviewWidthRef.current = nextWidth;
      if (!resizeGuideRafRef.current) {
        resizeGuideRafRef.current = requestAnimationFrame(drawGuide);
      }
    };

    const stopResize = () => {
      setIsResizingSidebar(false);
      document.body.classList.remove('is-resizing-sidebar');
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
      if (resizeGuideRafRef.current) {
        cancelAnimationFrame(resizeGuideRafRef.current);
        resizeGuideRafRef.current = 0;
      }
      // A press that did not move keeps the saved width, which may be wider
      // than this window shows
      const finalWidth = sidebarPreviewWidthRef.current;
      if (finalWidth === startWidth) return;
      sidebarWidthRef.current = finalWidth;
      setSidebarWidth(finalWidth);
    };

    setIsResizingSidebar(true);
    document.body.classList.add('is-resizing-sidebar');
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('pointercancel', stopResize);
  }, []);

  const handleSidebarResizeKeyDown = useCallback((event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const delta = event.shiftKey ? 32 : 16;
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    setSidebarWidth((current) => {
      const max = sidebarMaxWidthRef.current;
      const shown = Math.min(current, max);
      const next = clampWidth(
        shown + direction * delta,
        SIDEBAR_MIN_WIDTH,
        max,
      );
      // At the limit nothing moves, so keep the saved width for a wider window
      if (next === shown) return current;
      sidebarWidthRef.current = next;
      return next;
    });
  }, []);

  const loadedFiles = useMemo(() => {
    if (!fileSummaries) return [];

    const orderedLoadedFiles = [];
    for (const summaryFile of fileSummaries) {
      const filePath = getFilePath(summaryFile);
      if (!filePath) continue;
      const loadedFile = fileDetailsByPath[filePath];
      if (loadedFile) {
        const unstagedChunks = unstagedChunksByPath[filePath] || [];
        orderedLoadedFiles.push(
          unstagedChunks.length > 0
            ? { ...loadedFile, unstagedChunks }
            : loadedFile,
        );
      }
    }

    return orderedLoadedFiles;
  }, [fileSummaries, fileDetailsByPath, unstagedChunksByPath]);

  // Track which file is current: the topmost card crossing the band under
  // the app header. Entries only report changes, so keep the set of crossing
  // cards and choose from all of them; the last entry to fire is often a card
  // that merely moved (one above it resized), not the one in view
  useEffect(() => {
    const diffFiles = document.querySelectorAll('.diff-file');
    if (diffFiles.length === 0) return;

    const crossing = new Set();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) crossing.add(entry.target);
          else crossing.delete(entry.target);
        }
        let topmost = null;
        for (const card of crossing) {
          if (
            !topmost ||
            card.getBoundingClientRect().top <
              topmost.getBoundingClientRect().top
          ) {
            topmost = card;
          }
        }
        const path = topmost?.dataset.filePath;
        if (path) setActiveFilePath(path);
      },
      { rootMargin: `-${appHeaderHeight()}px 0px -60% 0px`, threshold: 0 },
    );

    diffFiles.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [loadedFiles]);

  const contiguousLoadedCount = useMemo(() => {
    if (!fileSummaries) return 0;

    let count = 0;
    for (const file of fileSummaries) {
      const filePath = getFilePath(file);
      if (!filePath || !fileDetailsByPath[filePath]) break;
      count += 1;
    }
    return count;
  }, [fileSummaries, fileDetailsByPath]);

  const canAutoLoadMore =
    hasMoreFiles && loadedFiles.length === contiguousLoadedCount;

  // Re-created whenever a load finishes, so a sentinel that stayed in view
  // while a load (or an in-place reload) was running still loads the next
  // page: an observer only reports changes after its first report
  useEffect(() => {
    if (!canAutoLoadMore || isLoadingPage || !loadMoreTriggerRef.current) {
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        // Several entries can arrive at once (a first look, then a scroll):
        // any of them in view counts
        if (!entries.some((entry) => entry.isIntersecting)) return;
        loadNextPage();
      },
      { rootMargin: '500px 0px 500px 0px' },
    );

    observer.observe(loadMoreTriggerRef.current);

    return () => {
      observer.disconnect();
    };
  }, [canAutoLoadMore, isLoadingPage, loadNextPage]);

  const reviewItemCount = pendingComments.length + (generalNotePending ? 1 : 0);
  const hasReviewItems = reviewItemCount > 0;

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

  const handleToggleAppearance = useCallback(
    () => setAppearanceOpen((open) => !open),
    [],
  );
  const handleCloseAppearance = useCallback(() => setAppearanceOpen(false), []);

  return (
    <>
      <Header
        scheme={appearance.scheme}
        onToggleScheme={appearance.toggleScheme}
        onOpenAppearance={handleToggleAppearance}
        appearanceOpen={appearanceOpen}
        diffLayout={diffLayout}
        onToggleDiffLayout={handleToggleDiffLayout}
        files={fileSummaries}
        reviewedFiles={reviewedFiles}
        hasReviewItems={hasReviewItems}
        reviewItemCount={reviewItemCount}
        commentsByFile={commentsByFile}
        previousCount={previousCount}
        onDeleteComment={handleDeleteComment}
        onDismissAllComments={handleDismissAllComments}
        onClearPreviousComments={clearPreviousComments}
        onSelectFile={handleSelectFile}
        onSendComments={handleSendComments}
        onGitAction={handleGitAction}
        gitActionType={gitActionType}
        committed={committed}
        allCollapsed={globalCollapsed}
        onToggleCollapseAll={handleToggleCollapseAll}
        onShowShortcuts={handleShowShortcuts}
        projectInfo={projectInfo}
        onSwitchProject={switchProject}
        compareBase={compareBase}
        onChangeCompareBase={handleChangeCompareBase}
        pullRequest={pullRequest}
        onRefreshPullRequest={handleRefreshPullRequest}
        selectedMediums={selectedMediums || ['clipboard', 'file']}
        onChangeMediums={handleChangeMediums}
        updateStatus={updateStatus}
        onOpenWhatsNew={handleOpenWhatsNew}
        onRestart={handleRestart}
        generalNote={generalNote}
        generalNotePending={generalNotePending}
        isEditingGeneralNote={isEditingGeneralNote}
        onToggleEditGeneralNote={handleToggleEditGeneralNote}
        onSaveGeneralNote={handleSaveGeneralNote}
        onClearGeneralNote={handleClearGeneralNote}
      />

      <div
        id="layout"
        ref={layoutRef}
        style={{ '--sidebar-width': `${shownSidebarWidth}px` }}
      >
        <FileSidebar
          files={fileSummaries}
          unstagedFiles={unstagedFiles}
          loadedFilesByPath={fileDetailsByPath}
          onSelectFile={handleSelectFile}
          onStageFile={handleStageFile}
          onUnstageFile={compareBase ? null : handleUnstageFile}
          reviewedFiles={reviewedFiles}
          commentsByFile={pendingCommentsByFile}
          activeFile={activeFilePath}
          unstagedChunksByPath={unstagedChunksByPath}
        />
        <div
          className={`sidebar-resizer${isResizingSidebar ? ' active' : ''}`}
          role="separator"
          aria-label="Resize file sidebar"
          aria-orientation="vertical"
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={sidebarMaxWidth}
          aria-valuenow={shownSidebarWidth}
          tabIndex={0}
          onPointerDown={handleSidebarResizeStart}
          onKeyDown={handleSidebarResizeKeyDown}
        />

        <main
          id="diff-container"
          className={isSwitchingProject ? 'switching' : ''}
        >
          {error ? (
            <div id="loading">Error: {error}</div>
          ) : !fileSummaries || (loadedFiles.length === 0 && isLoadingPage) ? (
            <div id="loading">
              {compareBase
                ? `Loading changes against ${compareBase}…`
                : 'Loading staged changes…'}
            </div>
          ) : fileSummaries.length === 0 ? (
            <div id="loading">
              {compareBase
                ? `No changes against ${compareBase}.`
                : unstagedFiles.length > 0
                  ? 'No staged changes. Turn on Unstaged in the sidebar to stage files.'
                  : 'No staged changes.'}
            </div>
          ) : (
            <>
              {committed && (
                <div className="commit-banner success">
                  Committed successfully!
                </div>
              )}
              {loadedFiles.map((file) => {
                const filePath = getFilePath(file);
                return (
                  <DiffViewer
                    key={filePath}
                    file={file}
                    fileComments={visibleCommentsByFile[filePath]}
                    activeForm={activeForm}
                    editingComment={editingComment}
                    onAddComment={handleAddComment}
                    onAddPreviewComment={handleAddPreviewComment}
                    onSubmitComment={handleSubmitComment}
                    onCancelForm={handleCancelForm}
                    onEditComment={handleEditComment}
                    onDeleteComment={handleDeleteComment}
                    onUnstageFile={compareBase ? null : handleUnstageFile}
                    onRevertFile={compareBase ? null : handleRevertFile}
                    onUnstageHunk={compareBase ? null : handleUnstageHunk}
                    onRevertHunk={compareBase ? null : handleRevertHunk}
                    onStageHunk={handleStageHunk}
                    onEditLine={handleEditLine}
                    onCopyFile={handleCopyFile}
                    onSaveFile={handleSaveFile}
                    onNotify={showToast}
                    draftScope={gitRoot}
                    onFileReviewed={handleFileReviewed}
                    isReviewed={reviewedFiles.has(filePath)}
                    globalCollapsed={globalCollapsed}
                    collapseVersion={collapseVersion}
                    diffLayout={diffLayout}
                  />
                );
              })}

              {loadedFiles.length > 0 && !compareBase && (
                <button
                  className="btn btn-secondary btn-unstage-all"
                  type="button"
                  onClick={handleUnstageAll}
                >
                  <MinusCircle size={16} strokeWidth={1.5} />
                  Unstage all
                </button>
              )}

              <div className="diff-pagination">
                <span className="diff-pagination-count">
                  Loaded {loadedFiles.length} / {fileSummaries.length} files
                </span>
                {hasMoreFiles && (
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={loadNextPage}
                    disabled={isLoadingPage}
                  >
                    {isLoadingPage ? 'Loading…' : 'Load more files'}
                  </button>
                )}
              </div>

              <div
                className="diff-pagination-sentinel"
                ref={loadMoreTriggerRef}
                aria-hidden="true"
              />
            </>
          )}
        </main>
      </div>
      <div
        ref={resizeGuideRef}
        className={`sidebar-resize-guide${isResizingSidebar ? ' active' : ''}`}
        aria-hidden="true"
      />

      <Toast toast={toast} />

      {showCommitModal && (
        <Suspense fallback={null}>
          <CommitModal
            actionType={gitActionType}
            onCommit={handleDoCommit}
            onClose={handleCloseCommitModal}
            onGenerateViaAgent={handleGenerateCommitViaAgent}
            canGenerateViaAgent={
              Array.isArray(selectedMediums) && selectedMediums.length > 0
            }
          />
        </Suspense>
      )}

      {showWhatsNewModal &&
        (updateStatus?.status === 'update-available' ||
          updateStatus?.status === 'updating') && (
          <Suspense fallback={null}>
            <WhatsNewModal
              updateStatus={updateStatus}
              onClose={handleCloseWhatsNew}
              onUpdate={handleUpdate}
            />
          </Suspense>
        )}

      {showShortcutsModal && (
        <Suspense fallback={null}>
          <ShortcutsModal onClose={handleCloseShortcuts} />
        </Suspense>
      )}
      {appearanceOpen && (
        <Suspense fallback={null}>
          <AppearancePanel
            appearance={appearance}
            onClose={handleCloseAppearance}
          />
        </Suspense>
      )}
    </>
  );
}
