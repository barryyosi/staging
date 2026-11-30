import {
  memo,
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  useRef,
} from 'react';
import {
  Plus,
  Minus,
  List,
  FolderTree,
  ChevronRight,
  Check,
  Search,
} from 'lucide-react';
import { buildFileTree, filterTree } from '../utils/fileTree';
import { fuzzyFilterFiles, highlightMatch } from '../utils/fuzzySearch';
import { scrollIntoViewWithin } from '../utils/scroll';

const VIEW_STORAGE_KEY = 'staging-file-view';
const SHOW_UNSTAGED_STORAGE_KEY = 'staging-show-unstaged';
// Marks restored when a project loads (or its diff refreshes) arrive in the
// moments after its files do; only a mark made later is the reviewer's own
const REVIEW_MARKS_SETTLE_MS = 1000;
const JUST_REVIEWED_MS = 700;

// The path the reviewer has just marked reviewed, for a moment, so its check
// can draw itself in once (and not replay for marks loaded from disk)
function useJustReviewed(reviewedFiles, files) {
  const [justReviewed, setJustReviewed] = useState(null);
  const previousRef = useRef(reviewedFiles);
  const settledAtRef = useRef(null);

  // Layout effects run in order: a render that brings new files reopens the
  // settle window before the marks it brings are compared below
  useLayoutEffect(() => {
    settledAtRef.current = files ? Date.now() + REVIEW_MARKS_SETTLE_MS : null;
  }, [files]);

  // Before paint, so the check never shows a frame before its animation
  useLayoutEffect(() => {
    const previous = previousRef.current;
    previousRef.current = reviewedFiles;
    const settledAt = settledAtRef.current;
    if (settledAt === null || Date.now() < settledAt) return;

    const added = [...reviewedFiles].filter((path) => !previous.has(path));
    if (added.length === 1) setJustReviewed(added[0]);
  }, [reviewedFiles]);

  useEffect(() => {
    if (!justReviewed) return undefined;
    const timer = setTimeout(() => setJustReviewed(null), JUST_REVIEWED_MS);
    return () => clearTimeout(timer);
  }, [justReviewed]);

  return justReviewed;
}

// The list keeps the active file in view by scrolling itself only, never
// the page (where the list sits above the diff, the page would jump up to
// it as the reader scrolls on). The whole sidebar scrolls beside the diff;
// above it, on a narrow window, only its rows do.
function followActiveFile(item) {
  const rows = item?.closest('#file-list-items');
  const list =
    rows && rows.scrollHeight > rows.clientHeight
      ? rows
      : item?.closest('#file-list');
  if (list) scrollIntoViewWithin(list, item);
}

// Below 720px only the rows scroll (style.css); while more of them sit
// below, the list's bottom edge fades out, so a cut that happens to fall
// between two rows still reads as "more below"
function useMoreBelow(navRef, contentKey) {
  useEffect(() => {
    const rows = navRef.current?.querySelector('#file-list-items');
    if (!rows) return undefined;
    const update = () => {
      const more = rows.scrollTop + rows.clientHeight < rows.scrollHeight - 1;
      rows.toggleAttribute('data-more-below', more);
    };
    update();
    rows.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(rows);
    // Rows added inside a box that keeps its size (a folder expanded, the
    // tracked files arriving)
    const mutations = new MutationObserver(update);
    mutations.observe(rows, { childList: true, subtree: true });
    return () => {
      rows.removeEventListener('scroll', update);
      observer.disconnect();
      mutations.disconnect();
    };
  }, [navRef, contentKey]);
}

function ReviewedCheck() {
  return (
    <span
      className="file-reviewed-check"
      role="img"
      title="Reviewed"
      aria-label="Reviewed"
    >
      <Check size={13} strokeWidth={2.25} aria-hidden="true" />
    </span>
  );
}

function NoMatches({ query }) {
  return (
    <p className="file-sidebar-empty" role="status">
      No files match “{query}”
    </p>
  );
}

function MarqueeFileName({ children, title, className = '' }) {
  const outerRef = useRef(null);
  const innerRef = useRef(null);

  const handleMouseEnter = useCallback(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    const overflow = inner.scrollWidth - outer.clientWidth;
    if (overflow <= 0) return; // No truncation, skip

    // Calculate duration based on overflow (pixels / speed)
    const duration = Math.max(1.5, overflow / 40); // ~40px per second
    inner.style.setProperty('--marquee-offset', `-${overflow}px`);
    inner.style.setProperty('--marquee-duration', `${duration}s`);
    inner.classList.add('is-marquee');
  }, []);

  const handleMouseLeave = useCallback(() => {
    const inner = innerRef.current;
    if (!inner) return;
    inner.classList.remove('is-marquee');
    inner.style.removeProperty('--marquee-offset');
    inner.style.removeProperty('--marquee-duration');
  }, []);

  return (
    <span
      ref={outerRef}
      className={`file-name ${className}`}
      title={title}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <span ref={innerRef} className="file-name-inner">
        {children}
      </span>
    </span>
  );
}

function getFilePath(file) {
  return file.to || file.from;
}

function getFilePathParts(filePath) {
  const lastSlash = filePath.lastIndexOf('/');

  if (lastSlash === -1) {
    return {
      directory: '',
      baseName: filePath,
    };
  }

  return {
    directory: filePath.slice(0, lastSlash + 1),
    baseName: filePath.slice(lastSlash + 1),
  };
}

function splitHighlightedSegments(segments, splitIndex) {
  const before = [];
  const after = [];
  let offset = 0;

  for (const segment of segments) {
    let remaining = segment.text;

    while (remaining.length > 0) {
      const limit =
        offset < splitIndex ? splitIndex - offset : remaining.length;
      const nextText = remaining.slice(0, limit);
      const target = offset < splitIndex ? before : after;

      if (nextText) {
        target.push({
          text: nextText,
          highlight: segment.highlight,
        });
        offset += nextText.length;
      }

      remaining = remaining.slice(nextText.length);
    }
  }

  return { before, after };
}

function renderHighlightedSegments(segments) {
  return segments.map((segment, index) => (
    <mark
      key={`${segment.highlight ? 'hit' : 'text'}-${index}`}
      className={segment.highlight ? 'match' : ''}
    >
      {segment.text}
    </mark>
  ));
}

function isActivationKey(event) {
  return event.key === 'Enter' || event.key === ' ';
}

function getFileStageState({ isStaged, isUnstaged, hasUnstagedChanges }) {
  if (isStaged && hasUnstagedChanges) return 'mixed';
  if (isStaged) return 'staged';
  if (isUnstaged) return 'unstaged';
  return null;
}

function FileStageButton({
  mode,
  filePath,
  fromPath,
  onStageFile,
  onUnstageFile,
}) {
  const isStage = mode === 'stage';
  // No handler means the action is unavailable (comparing against a base
  // branch shows committed files that cannot be unstaged).
  if (isStage ? !onStageFile : !onUnstageFile) return null;

  return (
    <button
      className={`file-stage-btn${isStage ? ' is-stage' : ' is-unstage'}`}
      type="button"
      aria-label={`${isStage ? 'Stage' : 'Unstage'} ${filePath}`}
      title={isStage ? 'Stage file' : 'Unstage file'}
      onClick={(event) => {
        event.stopPropagation();
        if (isStage) onStageFile?.(filePath, fromPath);
        else onUnstageFile?.(filePath);
      }}
    >
      {isStage ? (
        <Plus size={14} strokeWidth={1.5} />
      ) : (
        <Minus size={14} strokeWidth={1.5} />
      )}
    </button>
  );
}

function FilePathLabel({ filePath, highlighted, showMetaLine }) {
  if (!showMetaLine) {
    return (
      <MarqueeFileName title={filePath}>
        {highlighted ? renderHighlightedSegments(highlighted) : filePath}
      </MarqueeFileName>
    );
  }

  const { directory, baseName } = getFilePathParts(filePath);
  const splitSegments = highlighted
    ? splitHighlightedSegments(highlighted, directory.length)
    : null;
  const baseContent =
    splitSegments?.after?.length > 0
      ? renderHighlightedSegments(splitSegments.after)
      : baseName || filePath;
  const directoryContent =
    splitSegments?.before?.length > 0
      ? renderHighlightedSegments(splitSegments.before)
      : directory;

  return (
    <span className="file-label-stack">
      <MarqueeFileName title={filePath} className="file-name-primary">
        {baseContent}
      </MarqueeFileName>
      <span className="file-subline" title={filePath}>
        {directory && (
          <span className="file-parent-path">{directoryContent}</span>
        )}
      </span>
    </span>
  );
}

function FlatFileList({
  files,
  loadedFilesByPath,
  onSelectFile,
  searchQuery,
  unstagedChunksByPath,
  onStageFile,
  onUnstageFile,
  reviewedFiles = new Set(),
  justReviewed = null,
  commentsByFile = {},
  activeFile = null,
}) {
  const filteredResults = useMemo(() => {
    return fuzzyFilterFiles(files, searchQuery);
  }, [files, searchQuery]);

  const activeRef = useRef(null);

  useEffect(() => {
    followActiveFile(activeRef.current);
  }, [activeFile]);

  if (searchQuery && filteredResults.length === 0) {
    return <NoMatches query={searchQuery} />;
  }

  return (
    <ul id="file-list-items">
      {filteredResults.map(({ file, result }) => {
        const filePath = getFilePath(file);
        const isUnstaged = Boolean(file.isUnstaged);
        const stageState = getFileStageState({
          isStaged: !isUnstaged,
          isUnstaged,
          hasUnstagedChanges:
            !isUnstaged && Boolean(unstagedChunksByPath[filePath]?.length),
        });
        const isLoaded = !isUnstaged && Boolean(loadedFilesByPath[filePath]);
        const isPending = !isUnstaged && !isLoaded;
        const highlighted = highlightMatch(result);
        const isActive = filePath === activeFile;
        const isReviewed = reviewedFiles.has(filePath);
        const isJustReviewed = isReviewed && filePath === justReviewed;
        const fileCommentCount = (commentsByFile[filePath] || []).length;

        return (
          <li
            key={filePath}
            ref={isActive ? activeRef : undefined}
            className={`file-list-item${isPending ? ' pending' : ''}${isUnstaged ? ' unstaged' : ''}${isActive ? ' active' : ''}${isReviewed ? ' reviewed' : ''}${isJustReviewed ? ' is-just-reviewed' : ''}`}
            onClick={isUnstaged ? undefined : () => onSelectFile?.(filePath)}
            role={isUnstaged ? undefined : 'button'}
            tabIndex={isUnstaged ? undefined : 0}
            onKeyDown={
              isUnstaged
                ? undefined
                : (event) => {
                    if (event.target !== event.currentTarget) return;
                    if (!isActivationKey(event)) return;
                    event.preventDefault();
                    onSelectFile?.(filePath);
                  }
            }
          >
            <span
              className={`status-dot ${file.status}${stageState ? ` stage-${stageState}` : ''}`}
            />
            <FilePathLabel
              filePath={filePath}
              highlighted={highlighted}
              showMetaLine={true}
            />
            {fileCommentCount > 0 && (
              <span
                className="file-comment-count"
                title={`${fileCommentCount} comment${fileCommentCount > 1 ? 's' : ''}`}
              >
                {fileCommentCount}
              </span>
            )}
            {isReviewed && <ReviewedCheck />}
            <span className="stats">
              {file.additions > 0 && (
                <span className="add">+{file.additions}</span>
              )}
              {file.deletions > 0 && (
                <span className="del">−{file.deletions}</span>
              )}
            </span>
            <FileStageButton
              mode={isUnstaged ? 'stage' : 'unstage'}
              filePath={filePath}
              fromPath={file.from || null}
              onStageFile={onStageFile}
              onUnstageFile={onUnstageFile}
            />
          </li>
        );
      })}
    </ul>
  );
}

function FileTreeNode({
  node,
  depth,
  loadedFilesByPath,
  onSelectFile,
  unstagedChunksByPath,
  onStageFile,
  onUnstageFile,
  forceExpanded,
  expandedMap,
  reviewedFiles = new Set(),
  justReviewed = null,
  commentsByFile = {},
  activeFile = null,
}) {
  const [expanded, setExpanded] = useState(() => {
    if (expandedMap.has(node.path)) return expandedMap.get(node.path);
    return true;
  });

  const isExpanded = forceExpanded || expanded;
  const activeRef = useRef(null);

  useEffect(() => {
    if (node.isFile && node.path === activeFile) {
      followActiveFile(activeRef.current);
    }
  }, [activeFile, node.isFile, node.path]);

  if (node.isFile) {
    const isStaged = node.isStaged;
    const isUnstaged = !isStaged && node.isUnstaged;
    const fileMeta = isStaged ? node.file : node.unstagedFile;
    const isTrackedOnly = !isStaged && !isUnstaged;
    const filePath = node.path;
    const stageState = getFileStageState({
      isStaged,
      isUnstaged,
      hasUnstagedChanges:
        isStaged && Boolean(unstagedChunksByPath[filePath]?.length),
    });
    const isLoaded = isStaged && Boolean(loadedFilesByPath[filePath]);
    const isPending = isStaged && !isLoaded;
    const highlighted = highlightMatch(node.fuzzyResult);
    const isActive = filePath === activeFile;
    const isReviewed = reviewedFiles.has(filePath);
    const isJustReviewed = isReviewed && filePath === justReviewed;
    const fileCommentCount = (commentsByFile[filePath] || []).length;

    return (
      <li
        ref={isActive ? activeRef : undefined}
        className={`file-tree-file${isPending ? ' pending' : ''}${isUnstaged ? ' unstaged' : ''}${isTrackedOnly ? ' tracked-only' : ''}${isActive ? ' active' : ''}${isReviewed ? ' reviewed' : ''}${isJustReviewed ? ' is-just-reviewed' : ''}`}
        style={{ '--depth': depth }}
        onClick={isStaged ? () => onSelectFile?.(filePath) : undefined}
        role={isStaged ? 'button' : undefined}
        tabIndex={isStaged ? 0 : undefined}
        onKeyDown={
          isStaged
            ? (event) => {
                if (event.target !== event.currentTarget) return;
                if (!isActivationKey(event)) return;
                event.preventDefault();
                onSelectFile?.(filePath);
              }
            : undefined
        }
      >
        {fileMeta && (
          <span
            className={`status-dot ${fileMeta.status}${stageState ? ` stage-${stageState}` : ''}`}
          />
        )}
        <MarqueeFileName title={filePath}>
          {highlighted
            ? highlighted.map((seg, i) => (
                <mark key={i} className={seg.highlight ? 'match' : ''}>
                  {seg.text}
                </mark>
              ))
            : node.name}
        </MarqueeFileName>
        {fileCommentCount > 0 && (
          <span
            className="file-comment-count"
            title={`${fileCommentCount} comment${fileCommentCount > 1 ? 's' : ''}`}
          >
            {fileCommentCount}
          </span>
        )}
        {isReviewed && <ReviewedCheck />}
        {fileMeta && (
          <span className="stats">
            {fileMeta.additions > 0 && (
              <span className="add">+{fileMeta.additions}</span>
            )}
            {fileMeta.deletions > 0 && (
              <span className="del">−{fileMeta.deletions}</span>
            )}
          </span>
        )}
        {(isStaged || isUnstaged) && (
          <FileStageButton
            mode={isUnstaged ? 'stage' : 'unstage'}
            filePath={filePath}
            fromPath={fileMeta?.from || null}
            onStageFile={onStageFile}
            onUnstageFile={onUnstageFile}
          />
        )}
      </li>
    );
  }

  // --depth indents the label and places the children's indent guide
  return (
    <li className="file-tree-dir" style={{ '--depth': depth }}>
      <button
        className="file-tree-dir-label"
        type="button"
        aria-expanded={isExpanded}
        onClick={() => {
          setExpanded((prev) => {
            const next = !prev;
            expandedMap.set(node.path, next);
            return next;
          });
        }}
      >
        <ChevronRight
          className={`tree-caret${isExpanded ? ' expanded' : ''}`}
          size={14}
          strokeWidth={1.5}
        />
        <span className="dir-name">{node.name}</span>
      </button>
      {isExpanded && (
        <ul className="file-tree-children">
          {node.children.map((child) => (
            <FileTreeNode
              key={child.path}
              node={child}
              depth={depth + 1}
              loadedFilesByPath={loadedFilesByPath}
              onSelectFile={onSelectFile}
              unstagedChunksByPath={unstagedChunksByPath}
              onStageFile={onStageFile}
              onUnstageFile={onUnstageFile}
              forceExpanded={forceExpanded}
              expandedMap={expandedMap}
              reviewedFiles={reviewedFiles}
              justReviewed={justReviewed}
              commentsByFile={commentsByFile}
              activeFile={activeFile}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function FileTreeView({
  files,
  loadedFilesByPath,
  onSelectFile,
  searchQuery,
  showAllFiles,
  trackedFiles,
  unstagedFiles,
  showUnstaged,
  unstagedChunksByPath,
  onStageFile,
  onUnstageFile,
  expandedMap,
  reviewedFiles = new Set(),
  justReviewed = null,
  commentsByFile = {},
  activeFile = null,
}) {
  const tree = useMemo(() => {
    const base = buildFileTree(
      files,
      showAllFiles ? trackedFiles : null,
      showUnstaged ? unstagedFiles : null,
    );
    return filterTree(base, searchQuery);
  }, [
    files,
    showAllFiles,
    trackedFiles,
    showUnstaged,
    unstagedFiles,
    searchQuery,
  ]);

  const isSearching = Boolean(searchQuery);

  if (isSearching && tree.length === 0) {
    return <NoMatches query={searchQuery} />;
  }

  return (
    <ul id="file-list-items" className="file-tree-root">
      {tree.map((node) => (
        <FileTreeNode
          key={node.path}
          node={node}
          depth={0}
          loadedFilesByPath={loadedFilesByPath}
          onSelectFile={onSelectFile}
          unstagedChunksByPath={unstagedChunksByPath}
          onStageFile={onStageFile}
          onUnstageFile={onUnstageFile}
          forceExpanded={isSearching}
          expandedMap={expandedMap}
          reviewedFiles={reviewedFiles}
          justReviewed={justReviewed}
          commentsByFile={commentsByFile}
          activeFile={activeFile}
        />
      ))}
    </ul>
  );
}

function FileSidebar({
  files,
  unstagedFiles = [],
  loadedFilesByPath = {},
  onSelectFile,
  onStageFile,
  onUnstageFile,
  reviewedFiles = new Set(),
  commentsByFile = {},
  activeFile = null,
  unstagedChunksByPath = {},
}) {
  const [viewMode, setViewMode] = useState(() => {
    if (typeof window === 'undefined') return 'flat';
    return localStorage.getItem(VIEW_STORAGE_KEY) || 'flat';
  });
  const [showUnstaged, setShowUnstaged] = useState(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(SHOW_UNSTAGED_STORAGE_KEY) === 'true';
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllFiles, setShowAllFiles] = useState(false);
  const [trackedFiles, setTrackedFiles] = useState(null);
  const trackedFilesFetched = useRef(false);
  const [expandedMap] = useState(() => new Map());
  const navRef = useRef(null);
  useMoreBelow(
    navRef,
    [viewMode, searchQuery, showUnstaged, showAllFiles, files?.length].join(),
  );

  useEffect(() => {
    localStorage.setItem(VIEW_STORAGE_KEY, viewMode);
  }, [viewMode]);

  useEffect(() => {
    localStorage.setItem(SHOW_UNSTAGED_STORAGE_KEY, String(showUnstaged));
  }, [showUnstaged]);

  // Fetch tracked files when "show all" is toggled on for the first time
  useEffect(() => {
    if (!showAllFiles || trackedFilesFetched.current) return;
    trackedFilesFetched.current = true;

    fetch('/api/tracked-files')
      .then((res) => res.json())
      .then((data) => {
        if (data.files) setTrackedFiles(data.files);
      })
      .catch(() => {
        // non-critical
      });
  }, [showAllFiles]);

  const handleSearchChange = useCallback((e) => {
    setSearchQuery(e.target.value);
  }, []);

  const unstagedOnlyCount = useMemo(() => {
    if (!Array.isArray(files) || !Array.isArray(unstagedFiles)) return 0;
    const stagedPaths = new Set(files.map(getFilePath).filter(Boolean));

    let count = 0;
    for (const file of unstagedFiles) {
      const filePath = getFilePath(file);
      if (!filePath || stagedPaths.has(filePath)) continue;
      count += 1;
    }

    return count;
  }, [files, unstagedFiles]);

  const partiallyUnstagedCount = useMemo(() => {
    if (!Array.isArray(files)) return 0;
    let count = 0;
    for (const file of files) {
      const filePath = getFilePath(file);
      if (filePath && unstagedChunksByPath[filePath]?.length > 0) count += 1;
    }
    return count;
  }, [files, unstagedChunksByPath]);

  const flatFiles = useMemo(() => {
    if (!Array.isArray(files)) return files;
    if (!showUnstaged || unstagedFiles.length === 0) return files;

    const mergedFiles = [...files];
    const stagedPaths = new Set(files.map(getFilePath).filter(Boolean));

    for (const file of unstagedFiles) {
      const filePath = getFilePath(file);
      if (!filePath || stagedPaths.has(filePath)) continue;
      mergedFiles.push({ ...file, isUnstaged: true });
    }

    return mergedFiles;
  }, [files, showUnstaged, unstagedFiles]);

  const justReviewed = useJustReviewed(reviewedFiles, files);

  if (!files) {
    return (
      <nav id="file-list">
        <div className="file-sidebar-header">
          <h2>Files</h2>
        </div>
      </nav>
    );
  }

  const isTree = viewMode === 'tree';

  return (
    <nav id="file-list" ref={navRef}>
      <div className="file-sidebar-header">
        <h2>
          Files <span className="file-sidebar-count">{files.length}</span>
        </h2>

        {/* The thumb slides under the active icon (see aria-checked in CSS) */}
        <button
          className="file-view-toggle"
          type="button"
          role="switch"
          aria-checked={isTree}
          aria-label="Toggle tree view"
          title={isTree ? 'Show as list' : 'Show as tree'}
          onClick={() => setViewMode(isTree ? 'flat' : 'tree')}
        >
          <span className="file-view-toggle-thumb" />
          <span
            className={`file-view-toggle-option${!isTree ? ' active' : ''}`}
          >
            <List size={14} strokeWidth={1.75} />
          </span>
          <span className={`file-view-toggle-option${isTree ? ' active' : ''}`}>
            <FolderTree size={14} strokeWidth={1.75} />
          </span>
        </button>
      </div>

      <div className="file-sidebar-search">
        <Search
          className="file-sidebar-search-icon"
          size={14}
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <input
          type="text"
          aria-label="Search files"
          placeholder="Search files"
          spellCheck={false}
          autoComplete="off"
          value={searchQuery}
          onChange={handleSearchChange}
        />
      </div>

      <div
        className="file-sidebar-filters"
        role="group"
        aria-label="File filters"
      >
        <button
          className={`file-sidebar-filter${showUnstaged ? ' on' : ''}`}
          type="button"
          aria-pressed={showUnstaged}
          title={
            showUnstaged ? 'Hide unstaged files' : 'Show unstaged files too'
          }
          onClick={() => setShowUnstaged((v) => !v)}
        >
          <span className="file-sidebar-filter-label">Unstaged</span>
          <span className="file-sidebar-filter-count">
            {unstagedOnlyCount}
            {partiallyUnstagedCount > 0 && (
              <span
                className="file-sidebar-filter-partial"
                title={`${partiallyUnstagedCount} staged file${partiallyUnstagedCount > 1 ? 's' : ''} with additional unstaged changes`}
              >
                +{partiallyUnstagedCount}
              </span>
            )}
          </span>
        </button>

        {isTree && (
          <button
            className={`file-sidebar-filter${showAllFiles ? ' on' : ''}`}
            type="button"
            aria-pressed={showAllFiles}
            title={
              showAllFiles
                ? 'Show changed files only'
                : 'Show every tracked file'
            }
            onClick={() => setShowAllFiles((v) => !v)}
          >
            <span className="file-sidebar-filter-label">All files</span>
          </button>
        )}
      </div>

      {!isTree ? (
        <FlatFileList
          files={flatFiles}
          loadedFilesByPath={loadedFilesByPath}
          onSelectFile={onSelectFile}
          searchQuery={searchQuery}
          unstagedChunksByPath={unstagedChunksByPath}
          onStageFile={onStageFile}
          onUnstageFile={onUnstageFile}
          reviewedFiles={reviewedFiles}
          justReviewed={justReviewed}
          commentsByFile={commentsByFile}
          activeFile={activeFile}
        />
      ) : (
        <FileTreeView
          files={files}
          loadedFilesByPath={loadedFilesByPath}
          onSelectFile={onSelectFile}
          searchQuery={searchQuery}
          showAllFiles={showAllFiles}
          trackedFiles={trackedFiles}
          unstagedFiles={unstagedFiles}
          showUnstaged={showUnstaged}
          unstagedChunksByPath={unstagedChunksByPath}
          onStageFile={onStageFile}
          onUnstageFile={onUnstageFile}
          expandedMap={expandedMap}
          reviewedFiles={reviewedFiles}
          justReviewed={justReviewed}
          commentsByFile={commentsByFile}
          activeFile={activeFile}
        />
      )}
    </nav>
  );
}

export default memo(FileSidebar);
export { MarqueeFileName };
