import {
  useState,
  useCallback,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  memo,
  Fragment,
} from 'react';
import {
  RotateCcw,
  MinusCircle,
  Plus,
  PlusCircle,
  Check,
  X,
  ChevronDown,
  ChevronUp,
  ChevronsUpDown,
  MessageSquarePlus,
  Copy,
  Pencil,
} from 'lucide-react';
import { slugify } from '../utils/escape';
import {
  previewCommentTarget,
  REVEAL_COMMENT_EVENT,
  scrollBehavior,
} from '../utils/scroll';
import { fetchFileContent } from '../utils/fileContent';
import { highlightLine } from '../utils/highlight';
import { isPreviewable, renderPreviewBlocks } from '../utils/renderPreview';
import {
  computeGaps,
  buildContextChanges,
  EXPAND_STEP,
} from '../utils/gapCalc';
import CommentForm from './CommentForm';
import CommentBubble from './CommentBubble';
import { FileCommentBubble, FileCommentForm } from './FileComments';
import PreviewBody from './PreviewBody';
import FileEditor from './FileEditor';
import { MarqueeFileName } from './FileSidebar';
import {
  clearPendingLine,
  focusLineWhenShown,
  pendingLineFor,
  previewBlockAdd,
  previewFocusTarget,
} from '../utils/focusReturn';

const EMPTY_SET = new Set();

const STATUS_LABELS = {
  added: 'Added',
  modified: 'Modified',
  deleted: 'Deleted',
  renamed: 'Renamed',
  copied: 'Copied',
};

// "@@ -1,7 +1,12 @@ function name" -> the range, then the enclosing scope
// git names after it (often empty)
function splitHunkHeader(header = '') {
  const match = header.match(/^(@@.*?@@)(.*)$/);
  return match ? [match[1], match[2]] : [header, ''];
}

// One drawing for both states, so marking a file reviewed can animate: the
// ring fills and the check draws in (see .reviewed-mark-* in style.css)
function ReviewedMark() {
  return (
    <svg
      className="reviewed-mark"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <circle className="reviewed-mark-ring" cx="12" cy="12" r="9.25" />
      <path
        className="reviewed-mark-check"
        d="M7.75 12.35l2.85 2.85 5.6-5.85"
        pathLength="1"
      />
    </svg>
  );
}

const lineNumOf = (change) =>
  change.type === 'context' ? change.ln2 : change.ln;

// Comment key: add/context on the new-side number, del on the old-side
// number. Unique within a file.
const changeKey = (change) => `${lineNumOf(change)}-${change.type}`;

// The largest line number either side of the file can show, expanded context
// included: the longer of the old and new file
function maxLineNumber(file) {
  const newTotal = file.totalNewLines ?? 0;
  let oldTotal = newTotal;
  let max = newTotal;
  const lastLine = (start, count) => start + count - 1;
  for (const chunk of file.chunks) {
    oldTotal += chunk.oldLines - chunk.newLines;
    max = Math.max(
      max,
      lastLine(chunk.oldStart, chunk.oldLines),
      lastLine(chunk.newStart, chunk.newLines),
    );
  }
  for (const chunk of file.unstagedChunks ?? []) {
    max = Math.max(
      max,
      lastLine(chunk.oldStart, chunk.oldLines),
      lastLine(chunk.newStart, chunk.newLines),
    );
  }
  return Math.max(max, oldTotal);
}

// The contiguous changes between two keys, in either order. Null when either
// key is not in `changes`: a range never crosses a hunk boundary.
function rangeBetween(changes, fromKey, toKey) {
  const keys = changes.map(changeKey);
  const from = keys.indexOf(fromKey);
  const to = keys.indexOf(toKey);
  if (from < 0 || to < 0) return null;
  return changes.slice(Math.min(from, to), Math.max(from, to) + 1);
}

function HunkHeader({ chunk, colSpan = 3 }) {
  const [range, scope] = splitHunkHeader(chunk.header);
  return (
    <tr className="diff-hunk-header">
      <td className="line-action" />
      <td className="line-num" />
      <td className="line-content" colSpan={colSpan - 2}>
        <span className="hunk-range">{range}</span>
        {scope && <span className="hunk-context">{scope}</span>}
      </td>
    </tr>
  );
}

function HunkActions({
  filePath,
  chunkIndex,
  chunk,
  onUnstageHunk,
  onRevertHunk,
}) {
  // Comparing against a base branch: the hunk may already be committed, so
  // there is nothing in the index to unstage or revert.
  if (!onUnstageHunk && !onRevertHunk) return null;

  const handleRevert = (e) => {
    e.stopPropagation();
    if (!confirm('Discard this hunk? This cannot be undone.')) return;
    onRevertHunk(filePath, chunkIndex, chunk.oldStart);
  };

  const handleUnstage = (e) => {
    e.stopPropagation();
    onUnstageHunk(filePath, chunkIndex, chunk.oldStart);
  };

  return (
    <div className="hunk-action-pill">
      <button
        className="hunk-action-btn hunk-action-revert"
        type="button"
        title="Revert hunk"
        aria-label="Revert hunk"
        onClick={handleRevert}
      >
        <RotateCcw size={14} strokeWidth={1.5} />
      </button>
      <button
        className="hunk-action-btn"
        type="button"
        title="Unstage hunk"
        aria-label="Unstage hunk"
        onClick={handleUnstage}
      >
        <MinusCircle size={14} strokeWidth={1.5} />
      </button>
    </div>
  );
}

function UnstagedHunkActions({ filePath, chunkIndex, chunk, onStageHunk }) {
  const handleStage = (e) => {
    e.stopPropagation();
    onStageHunk(filePath, chunkIndex, chunk.oldStart, chunk.newStart);
  };

  return (
    <div className="hunk-action-pill">
      <button
        className="hunk-action-btn"
        type="button"
        title="Stage hunk"
        aria-label="Stage hunk"
        onClick={handleStage}
      >
        <PlusCircle size={14} strokeWidth={1.5} />
      </button>
    </div>
  );
}

function LineEditInput({ content, onConfirm, onCancel }) {
  const [value, setValue] = useState(content);
  const inputRef = useRef(null);

  useEffect(() => {
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, []);

  function handleKeyDown(e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      onConfirm(value);
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    }
  }

  return (
    <span className="line-edit-wrap">
      <input
        ref={inputRef}
        className="line-edit-input"
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        spellCheck={false}
        aria-label="Edit line"
      />
      <span className="line-edit-actions">
        <button
          type="button"
          className="line-edit-btn line-edit-confirm"
          onClick={() => onConfirm(value)}
          title="Approve edit (Enter)"
          aria-label="Approve edit"
        >
          <Check size={14} strokeWidth={1.8} />
        </button>
        <button
          type="button"
          className="line-edit-btn line-edit-cancel"
          onClick={onCancel}
          title="Decline edit (Esc)"
          aria-label="Decline edit"
        >
          <X size={14} strokeWidth={1.8} />
        </button>
      </span>
    </span>
  );
}

// Renders the three diff cells (action / line-num / content) for a single
// change. Shared by the unified DiffLine and the side-by-side SplitDiffRow so
// both layouts keep identical highlighting, comment, and inline-edit behavior.
// Split view wraps long lines, and every visual line of a wrapped line
// starts at its indent, so nested code keeps its shape. The indentation sits
// in its own span: inline in unified view; in split view out of the flow
// (copied all the same, see keepSplitIndent), with --indent (its width in
// columns) as padding instead. Preserved whitespace in the flow would let a
// first word too long for the line break after the indentation and leave it
// alone on a line.
const TAB_SIZE = 4; // the table's tab-size

// How many leading characters to hang, and how many columns they take: the
// whole indentation, except on a line with a tab further along, whose tab
// stops count from the content edge. There the indentation hangs only up
// to its last full tab stop, so the stops stay where they were.
function hangingIndent(content) {
  let cols = 0;
  let lastStop = { chars: 0, cols: 0 };
  for (let i = 0; i < content.length; i += 1) {
    const ch = content[i];
    if (ch === '\t') cols += TAB_SIZE - (cols % TAB_SIZE);
    else if (ch === ' ') cols += 1;
    else return content.includes('\t', i) ? lastStop : { chars: i, cols };
    if (cols % TAB_SIZE === 0) lastStop = { chars: i + 1, cols };
  }
  return { chars: 0, cols: 0 }; // whitespace only: nothing to hang
}

// Highlighted HTML without its first `count` characters of leading
// whitespace, which may sit inside a token's span (tags are kept)
function dropLeadingWhitespace(html, count) {
  let out = '';
  let i = 0;
  let left = count;
  while (i < html.length && left > 0) {
    if (html[i] === '<') {
      const close = html.indexOf('>', i);
      if (close === -1) break;
      out += html.slice(i, close + 1);
      i = close + 1;
    } else {
      i += 1;
      left -= 1;
    }
  }
  return out + html.slice(i);
}

function LineCode({ content, html }) {
  const hang = hangingIndent(content);
  if (hang.chars === 0) {
    return html ? (
      <span className="line-code" dangerouslySetInnerHTML={{ __html: html }} />
    ) : (
      <span className="line-code">{content}</span>
    );
  }
  return (
    <span className="line-code" style={{ '--indent': `${hang.cols}ch` }}>
      <span className="line-indent">{content.slice(0, hang.chars)}</span>
      {html ? (
        <span
          dangerouslySetInnerHTML={{
            __html: dropLeadingWhitespace(html, hang.chars),
          }}
        />
      ) : (
        content.slice(hang.chars)
      )}
    </span>
  );
}

// The split view's indentation is out of the flow, so a selection made with
// the mouse (a drag from the line's start, a triple-click) begins after it.
// On copy, a selection that begins right after a line's indentation is
// widened to include it, so the copied code keeps its whitespace.
function keepSplitIndent() {
  const selection = document.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  const start =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? range.startContainer
      : range.startContainer.parentElement;
  const indent = start
    ?.closest('.diff-table-split .line-code')
    ?.querySelector(':scope > .line-indent');
  if (!indent || indent.contains(range.startContainer)) return;
  const between = document.createRange();
  between.setStartAfter(indent);
  between.setEnd(range.startContainer, range.startOffset);
  if (between.collapsed || between.toString() === '') {
    range.setStartBefore(indent);
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

// One copy listener however many cards are mounted
let copyListenerUsers = 0;
function useKeepSplitIndent() {
  useEffect(() => {
    copyListenerUsers += 1;
    if (copyListenerUsers === 1) {
      document.addEventListener('copy', keepSplitIndent, true);
    }
    return () => {
      copyListenerUsers -= 1;
      if (copyListenerUsers === 0) {
        document.removeEventListener('copy', keepSplitIndent, true);
      }
    };
  }, []);
}

function DiffLineCells({
  change,
  filePath,
  onAddComment,
  isLastChange,
  hunkActionsSlot,
  commentCount = 0,
  commentsExpanded = false,
  onToggleComments = null,
  isEditing = false,
  onConfirmEdit = null,
  onCancelEdit = null,
  displayLineNum = null,
  isMirror = false,
  groupId = null,
  onRangeDragStart = null,
  inRange = false,
}) {
  // Canonical line number used for comment keys / add-comment calls (context
  // keys on the new-side number, ln2). `displayLineNum` overrides only the
  // visible number, so the old (left) side of a split can show ln1.
  // `isMirror` marks that left copy of a context line: its button opens the
  // same form as the right one, so it stays a mouse target only, out of the
  // tab order and the accessibility tree.
  const lineNum = lineNumOf(change);
  const shownLineNum = displayLineNum ?? lineNum;
  const lineKey = changeKey(change);
  // Names the line for assistive tech: a removed line's number is the old one
  const lineLabel =
    change.type === 'del' ? `removed line ${lineNum}` : `line ${lineNum}`;
  const rangeClass = inRange ? ' range-selected' : '';
  const canDrag = onRangeDragStart != null && groupId != null;
  // Read back by the document-level drag listener via elementFromPoint
  const rangeAttrs = canDrag
    ? { 'data-range-group': groupId, 'data-range-key': lineKey }
    : {};

  const html = useMemo(
    () => highlightLine(change.content, filePath),
    [change.content, filePath],
  );

  // A mouse press starts a range drag and the document mouseup opens the form
  // for whatever was swept, so click only serves keyboard activation (detail 0)
  const handleCommentMouseDown = (e) => {
    if (e.button !== 0 || !canDrag) return;
    e.preventDefault();
    onRangeDragStart(groupId, lineKey);
  };
  const handleCommentClick = (e) => {
    if (canDrag && e.detail !== 0) return;
    onAddComment(filePath, lineNum, change.type);
  };

  return (
    <>
      <td className={`line-action${rangeClass}`} {...rangeAttrs}>
        {!isEditing && (
          <button
            className="btn-comment"
            title="Add comment (drag for a range)"
            aria-label={`Comment on ${lineLabel}`}
            aria-hidden={isMirror || undefined}
            tabIndex={isMirror ? -1 : undefined}
            type="button"
            onMouseDown={handleCommentMouseDown}
            onClick={handleCommentClick}
          >
            <Plus size={14} strokeWidth={1.5} />
          </button>
        )}
      </td>
      <td
        className={`line-num${commentCount > 0 ? ' has-comments' : ''}${rangeClass}`}
        data-comment-line={lineNum}
        data-comment-type={change.type}
        {...rangeAttrs}
      >
        {commentCount > 0 ? (
          <button
            className={`line-num-comment-toggle${commentsExpanded ? ' is-open' : ''}`}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleComments?.();
            }}
            aria-label={`${commentsExpanded ? 'Collapse' : 'Expand'} ${commentCount} comment${commentCount > 1 ? 's' : ''} on ${lineLabel}`}
            title={`${commentCount} comment${commentCount > 1 ? 's' : ''}`}
          >
            <span className="line-num-value">{shownLineNum}</span>
            <span className="line-comment-indicator">{commentCount}</span>
          </button>
        ) : (
          shownLineNum
        )}
      </td>
      <td
        className={`line-content${isLastChange ? ' hunk-actions-anchor' : ''}${isEditing ? ' is-editing' : ''}${rangeClass}`}
        {...rangeAttrs}
      >
        {isEditing ? (
          <LineEditInput
            content={change.content}
            onConfirm={onConfirmEdit}
            onCancel={onCancelEdit}
          />
        ) : (
          <>
            <LineCode content={change.content} html={html} />
            {isLastChange && hunkActionsSlot}
          </>
        )}
      </td>
    </>
  );
}

// Empty placeholder cells for the half of a split row that has no line (e.g.
// an addition with no paired deletion).
function EmptyCells({ isLastChange = false, hunkActionsSlot = null }) {
  return (
    <>
      <td className="line-action line-filler" />
      <td className="line-num line-filler" />
      <td
        className={`line-content line-filler${isLastChange ? ' hunk-actions-anchor' : ''}`}
      >
        {isLastChange && hunkActionsSlot}
      </td>
    </>
  );
}

function DiffLine(props) {
  const { change, isEditing = false, onStartEdit = null } = props;
  const lineNum = change.type === 'context' ? change.ln2 : change.ln;
  const canEdit =
    onStartEdit != null &&
    !isEditing &&
    (change.type === 'add' || change.type === 'context');

  return (
    <tr
      className={`diff-line diff-line-${change.type}${isEditing ? ' is-editing' : ''}`}
      onDoubleClick={
        canEdit
          ? () => onStartEdit(lineNum, change.type, change.content)
          : undefined
      }
    >
      <DiffLineCells {...props} />
    </tr>
  );
}

// One row of a side-by-side split diff: an old-side change on the left and a
// new-side change on the right. Either side may be null (rendered as filler).
function SplitDiffRow({
  left,
  right,
  filePath,
  onAddComment,
  leftCommentCount = 0,
  rightCommentCount = 0,
  leftCommentsExpanded = false,
  rightCommentsExpanded = false,
  onToggleLeftComments = null,
  onToggleRightComments = null,
  isLastChange = false,
  hunkActionsSlot = null,
  editingLineNum = null,
  onStartEditLine = null,
  onConfirmEditLine = null,
  onCancelEditLine = null,
  groupId = null,
  onRangeDragStart = null,
  leftInRange = false,
  rightInRange = false,
}) {
  // Inline editing applies to the new (right) side only, matching the unified
  // view where only add/context lines are editable.
  const rightLineNum = right
    ? right.type === 'context'
      ? right.ln2
      : right.ln
    : null;
  const rightEditing =
    right != null && editingLineNum != null && editingLineNum === rightLineNum;
  const canEditRight =
    right != null &&
    onStartEditLine != null &&
    !rightEditing &&
    (right.type === 'add' || right.type === 'context');

  const leftType = left ? left.type : 'empty';
  const rightType = right ? right.type : 'empty';

  return (
    <tr
      className={`diff-line diff-split-line split-left-${leftType} split-right-${rightType}`}
      onDoubleClick={
        canEditRight
          ? () => onStartEditLine(rightLineNum, right.type, right.content)
          : undefined
      }
    >
      {left ? (
        <DiffLineCells
          change={left}
          filePath={filePath}
          onAddComment={onAddComment}
          isLastChange={false}
          hunkActionsSlot={null}
          commentCount={leftCommentCount}
          commentsExpanded={leftCommentsExpanded}
          onToggleComments={onToggleLeftComments}
          displayLineNum={left.type === 'context' ? left.ln1 : null}
          isMirror={left.type === 'context'}
          groupId={groupId}
          onRangeDragStart={onRangeDragStart}
          inRange={leftInRange}
        />
      ) : (
        <EmptyCells />
      )}
      {right ? (
        <DiffLineCells
          change={right}
          filePath={filePath}
          onAddComment={onAddComment}
          isLastChange={isLastChange}
          hunkActionsSlot={hunkActionsSlot}
          commentCount={rightCommentCount}
          commentsExpanded={rightCommentsExpanded}
          onToggleComments={onToggleRightComments}
          isEditing={rightEditing}
          onConfirmEdit={
            rightEditing
              ? (newContent) => onConfirmEditLine(rightLineNum, newContent)
              : null
          }
          onCancelEdit={onCancelEditLine}
          groupId={groupId}
          onRangeDragStart={onRangeDragStart}
          inRange={rightInRange}
        />
      ) : (
        <EmptyCells
          isLastChange={isLastChange}
          hunkActionsSlot={hunkActionsSlot}
        />
      )}
    </tr>
  );
}

// Room kept between two cards when one steps down below the other
const SPLIT_PAIR_GAP = 8;

const SPLIT_CARD_SELECTOR = '.comment-form, .comment-bubble';

// Split view's halves are equal and never scroll sideways, so each card sits
// over its own half (style.css). In a narrow body a card wider than its half
// slides left into the old half; where a split row shows cards on both halves
// and they would cross, the new half's cards step down below the old half's
// (--pair-shift), so neither covers the other.
function placeSplitCards(body) {
  const rightRows = [...body.querySelectorAll('tr.is-right-half')];
  for (const row of rightRows) {
    row.cells[0]?.style.removeProperty('--pair-shift');
    row.cells[0]?.removeAttribute('data-paired');
  }
  // Read every pair first, then write, so the layout is worked out once
  const shifts = [];
  for (const first of rightRows) {
    // A split row's card rows: its old half's, then its new half's
    if (first.previousElementSibling?.classList.contains('is-right-half')) {
      continue;
    }
    const leftCards = [];
    for (
      let row = first.previousElementSibling;
      row?.classList.contains('is-left-half');
      row = row.previousElementSibling
    ) {
      leftCards.push(row.querySelector(SPLIT_CARD_SELECTOR));
    }
    if (leftCards.length === 0) continue;
    const rights = [];
    for (
      let row = first;
      row?.classList.contains('is-right-half');
      row = row.nextElementSibling
    ) {
      rights.push(row);
    }
    // Offsets, not client rects: the cards share one cell origin, and an
    // opening card's animation must not count
    const left = cardsBox(leftCards);
    const right = cardsBox(
      rights.map((r) => r.querySelector(SPLIT_CARD_SELECTOR)),
    );
    if (!left || !right) continue;
    const sideBySide =
      left.right + SPLIT_PAIR_GAP <= right.left ||
      right.right + SPLIT_PAIR_GAP <= left.left;
    if (sideBySide) continue;
    shifts.push([rights, left.bottom + SPLIT_PAIR_GAP - right.top]);
  }
  for (const [rows, shift] of shifts) {
    if (shift <= 0) continue;
    for (const row of rows) {
      row.cells[0]?.style.setProperty('--pair-shift', `${shift}px`);
      row.cells[0]?.setAttribute('data-paired', '');
    }
  }
}

// Inline cards float over the lines below theirs, so a card near the end of
// the table would be clipped by the body. The body gets exactly the room the
// lowest card needs below the table (--card-room), and none when every card
// fits over the code, instead of a fixed strip whenever any card is open.
const CARD_SELECTOR =
  '.comment-form-row .comment-form, .comment-row .comment-bubble';
const CARD_ROOM_GAP = 12;

function fitCardRoom(body) {
  const table = body.querySelector('table');
  const cards = body.querySelectorAll(CARD_SELECTOR);
  if (!table || cards.length === 0) {
    body.style.removeProperty('--card-room');
    return;
  }
  const tableBottom = table.getBoundingClientRect().bottom;
  let overflow = 0;
  for (const card of cards) {
    // offsetHeight, not the rect's height: an opening card's scale-in must
    // not count
    const bottom = card.getBoundingClientRect().top + card.offsetHeight;
    overflow = Math.max(overflow, bottom - tableBottom);
  }
  const room = overflow > 0 ? Math.ceil(overflow) + CARD_ROOM_GAP : 0;
  body.style.setProperty('--card-room', `${room}px`);
}

function cardsBox(cards) {
  let box = null;
  for (const card of cards) {
    if (!card) continue;
    const left = card.offsetLeft;
    const top = card.offsetTop;
    const right = left + card.offsetWidth;
    const bottom = top + card.offsetHeight;
    box = box
      ? {
          left: Math.min(box.left, left),
          top: Math.min(box.top, top),
          right: Math.max(box.right, right),
          bottom: Math.max(box.bottom, bottom),
        }
      : { left, top, right, bottom };
  }
  return box;
}

// How long a jump to a preview comment waits for the preview to load
const REVEAL_WAIT_MS = 4000;

// What a jump to a comment scrolls to, once its card has opened it
function revealTarget(card, comment) {
  if (!card) return null;
  const id = CSS.escape(String(comment.id));
  if (comment.lineType === 'file') {
    return card.querySelector(`.file-comment-row[data-comment-id="${id}"]`);
  }
  if (comment.lineType === 'preview') {
    return previewCommentTarget(
      card.querySelector('.preview-container'),
      comment,
    );
  }
  return card.querySelector(
    `.comment-row[data-comment-id="${id}"] .comment-bubble`,
  );
}

// Where focus lands once a comment form, card or the editor closes (see
// returnFocusTo): { line, lineType } is a diff line, { block } a preview
// block, { editor } the button that opens it, { file } the file itself
function focusReturnTarget(card, target) {
  if (!card) return null;
  const fileButton = card.querySelector('.file-action-comment');
  if (target.editor) {
    return card.querySelector('.file-action-edit') ?? fileButton;
  }
  if (target.line != null) {
    return lineGutterControl(card, target.line, target.lineType) ?? fileButton;
  }
  if (target.block != null) {
    return previewBlockAdd(card, target.block) ?? fileButton;
  }
  return fileButton;
}

// A line's comment count in the gutter, or its + when it has none. In split
// view a context line shows both halves; its comments live on the new half
// (the old half's + is a mouse-only mirror).
function lineGutterControl(card, line, lineType) {
  const cells = card.querySelectorAll(
    `.diff-file-body td.line-num[data-comment-line="${line}"][data-comment-type="${lineType}"]`,
  );
  for (const cell of cells) {
    const toggle = cell.querySelector('.line-num-comment-toggle');
    if (toggle) return toggle;
  }
  for (const cell of cells) {
    const add = cell.previousElementSibling?.querySelector(
      '.btn-comment:not([tabindex="-1"])',
    );
    if (add) return add;
  }
  return null;
}

function getGapKey(gap) {
  if (gap.afterChunkIndex === -1) return 'gap-top';
  if (gap.position === 'bottom') return 'gap-bottom';
  return `gap-after-${gap.afterChunkIndex}`;
}

function ExpandRow({ gap, expandedData, onExpand, colSpan = 3 }) {
  const topCount = expandedData?.topLines?.length || 0;
  const bottomCount = expandedData?.bottomLines?.length || 0;
  if (expandedData?.allLines) return null;

  const remaining = gap.lines - topCount - bottomCount;
  if (remaining <= 0) return null;

  const isLoading = expandedData?.isLoading || false;
  const showDirectional = remaining > EXPAND_STEP;

  return (
    <tbody className="expand-tbody">
      <tr className="diff-expand-row">
        <td className="line-action" />
        <td className="line-num" />
        <td className="line-content expand-content" colSpan={colSpan - 2}>
          <div className="expand-controls">
            {showDirectional && (
              <button
                className="expand-btn"
                type="button"
                onClick={() => onExpand(gap, 'down', EXPAND_STEP)}
                disabled={isLoading}
                title={`Expand ${EXPAND_STEP} lines down`}
              >
                <ChevronDown size={14} strokeWidth={1.5} />
                {EXPAND_STEP}
              </button>
            )}
            <button
              className="expand-btn expand-btn-all"
              type="button"
              onClick={() => onExpand(gap, 'all')}
              disabled={isLoading}
              title={`Expand all ${remaining} hidden ${remaining === 1 ? 'line' : 'lines'}`}
            >
              <ChevronsUpDown size={14} strokeWidth={1.5} />
              {isLoading
                ? 'Loading\u2026'
                : `${remaining} ${remaining === 1 ? 'line' : 'lines'}`}
            </button>
            {showDirectional && (
              <button
                className="expand-btn"
                type="button"
                onClick={() => onExpand(gap, 'up', EXPAND_STEP)}
                disabled={isLoading}
                title={`Expand ${EXPAND_STEP} lines up`}
              >
                <ChevronUp size={14} strokeWidth={1.5} />
                {EXPAND_STEP}
              </button>
            )}
          </div>
        </td>
      </tr>
    </tbody>
  );
}

function DiffViewer({
  file,
  fileComments,
  activeForm,
  editingComment,
  onAddComment,
  onAddPreviewComment,
  onSubmitComment,
  onCancelForm,
  onEditComment,
  onDeleteComment,
  onUnstageFile,
  onRevertFile,
  onUnstageHunk,
  onRevertHunk,
  onStageHunk,
  onEditLine,
  onCopyFile,
  onSaveFile,
  onNotify,
  draftScope,
  onFileReviewed,
  isReviewed,
  globalCollapsed,
  collapseVersion,
  diffLayout = 'unified',
}) {
  const isSplit = diffLayout === 'split';
  const RowsComponent = isSplit ? SplitChunkRows : ChunkRows;
  const [collapsed, setCollapsed] = useState(false);
  const [viewMode, setViewMode] = useState('diff');
  const [previewBlocks, setPreviewBlocks] = useState(null);
  // The rendered preview no longer matches the file: it stays on screen
  // until the fresh one replaces it, so the card never blanks in between
  const [previewStale, setPreviewStale] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  // The diff's height, held while its preview loads so the card (and every
  // card below it) does not collapse for a frame and spring back
  const [previewHoldHeight, setPreviewHoldHeight] = useState(null);
  // Whole-file editor over the preview: the text it opened with, or null
  const [editorContent, setEditorContent] = useState(null);
  const [editorOpening, setEditorOpening] = useState(false);
  const [editingLine, setEditingLine] = useState(null); // { lineNum, lineType, content }
  const [dragRange, setDragRange] = useState(null); // { groupId, anchorKey, currentKey }
  const dragRangeRef = useRef(null);
  const [expandedGaps, setExpandedGaps] = useState({});
  const expandedGapsRef = useRef(expandedGaps);
  const fileContentCache = useRef(null);
  const cardRef = useRef(null);
  useKeepSplitIndent();
  const bodyRef = useRef(null);
  const headerRef = useRef(null);

  useEffect(() => {
    expandedGapsRef.current = expandedGaps;
  }, [expandedGaps]);

  // The sticky header's real height, for the scroll margin that keeps a
  // focused control in this card clear of it: the header wraps to a second
  // line in a narrow card or for a long path
  useEffect(() => {
    const header = headerRef.current;
    const card = cardRef.current;
    if (!header || !card) return;
    const ro = new ResizeObserver(() => {
      card.style.setProperty(
        '--file-header-sticky',
        `${header.offsetHeight}px`,
      );
    });
    ro.observe(header);
    return () => ro.disconnect();
  }, []);

  // Sync global collapse signal to local state
  const [prevCollapseVersion, setPrevCollapseVersion] =
    useState(collapseVersion);
  if (collapseVersion !== prevCollapseVersion) {
    setPrevCollapseVersion(collapseVersion);
    setCollapsed(globalCollapsed);
  }

  // Clear expanded context and any active line edit when diff data changes
  const [prevChunks, setPrevChunks] = useState(file.chunks);
  if (file.chunks !== prevChunks) {
    setPrevChunks(file.chunks);
    setExpandedGaps({});
    if (editingLine !== null) setEditingLine(null);
    // The rendered preview is built from file content, so it is stale for the
    // same reason fileContentCache is: refetched while shown, else on the
    // next view
    if (previewBlocks !== null) setPreviewStale(true);
  }

  // A reviewed mark that lapses (the file changed since) opens the card
  // again: it collapsed when it was marked, and would hide the new change
  const [prevReviewed, setPrevReviewed] = useState(isReviewed);
  if (isReviewed !== prevReviewed) {
    setPrevReviewed(isReviewed);
    if (prevReviewed && !isReviewed) setCollapsed(false);
  }

  useEffect(() => {
    fileContentCache.current = null;
  }, [file.chunks]);

  useEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const update = () => {
      // Measure everything before writing: a read after the first write
      // would lay out the pill at its old offset and count its overhang
      const { scrollLeft, clientWidth, scrollWidth } = body;
      body.style.setProperty('--scroll-x', `${scrollLeft}px`);
      body.style.setProperty('--body-width', `${clientWidth}px`);
      body.style.setProperty('--scroll-width', `${scrollWidth}px`);
    };
    // A new width moves split cards between sitting side by side and
    // stepping down, and changes the room they need below the table
    const resize = () => {
      update();
      if (isSplit) placeSplitCards(body);
      fitCardRoom(body);
    };
    body.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(resize);
    ro.observe(body);
    resize();
    return () => {
      body.removeEventListener('scroll', update);
      ro.disconnect();
    };
    // Re-measured when the layout flips too: the unified table can overflow
    // the body where the split one never does
  }, [isSplit]);

  // Cards are placed again after every render (cards open, close and page
  // with it) and whenever one resizes (a draft growing): split cards first,
  // since a stepped-down card needs more room below the table
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const place = () => {
      if (isSplit) placeSplitCards(body);
      fitCardRoom(body);
    };
    place();
    const cards = body.querySelectorAll(CARD_SELECTOR);
    if (cards.length === 0) return;
    const ro = new ResizeObserver(place);
    cards.forEach((card) => ro.observe(card));
    return () => ro.disconnect();
  });

  const filePath = file.to || file.from;
  const canPreview = isPreviewable(filePath);
  const pathSlash = filePath.lastIndexOf('/');
  const fileDir = filePath.slice(0, pathSlash + 1);
  const fileBase = filePath.slice(pathSlash + 1);

  const handleToggleReviewed = useCallback(
    (e) => {
      e.stopPropagation();
      const willBeReviewed = !isReviewed;
      if (onFileReviewed) onFileReviewed(filePath, willBeReviewed);
      // Auto-collapse when marking as reviewed
      if (willBeReviewed) {
        setCollapsed(true);
      }
    },
    [filePath, isReviewed, onFileReviewed],
  );

  // Fetch preview content on demand
  useEffect(() => {
    if (viewMode !== 'preview' || (previewBlocks !== null && !previewStale)) {
      return;
    }
    let cancelled = false;

    fetchFileContent(filePath)
      .then((content) => {
        if (cancelled) return;
        setPreviewBlocks(renderPreviewBlocks(content, filePath));
        setPreviewStale(false);
      })
      .catch(() => {
        if (cancelled) return;
        setPreviewBlocks([
          {
            index: 0,
            type: 'html',
            html: '<p>Failed to load preview.</p>',
            srcLine: null,
            anchorText: '',
          },
        ]);
        setPreviewStale(false);
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [viewMode, filePath, previewBlocks, previewStale]);

  // Comments for this file, indexed by line+lineType
  const commentMap = useMemo(() => {
    const map = {};
    if (!fileComments) return map;
    for (const c of fileComments) {
      if (c.lineType === 'preview' || c.lineType === 'file') continue;
      const key = `${c.line}-${c.lineType}`;
      if (!map[key]) map[key] = [];
      map[key].push(c);
    }
    return map;
  }, [fileComments]);

  const fileLevelComments = useMemo(() => {
    if (!fileComments) return [];
    return fileComments.filter((c) => c.lineType === 'file');
  }, [fileComments]);

  // Split view's fixed gutters are sized for these (see .diff-table-split)
  const hasLineComments = Object.keys(commentMap).length > 0;
  const lineNumDigits = useMemo(
    () => String(maxLineNumber(file)).length,
    [file],
  );

  const activeLineKey =
    activeForm &&
    activeForm.file === filePath &&
    activeForm.lineType !== 'preview' &&
    activeForm.lineType !== 'file'
      ? `${activeForm.line}-${activeForm.lineType}`
      : null;

  const editingLineKey =
    editingComment &&
    editingComment.file === filePath &&
    editingComment.lineType !== 'preview' &&
    editingComment.lineType !== 'file'
      ? `${editingComment.line}-${editingComment.lineType}`
      : null;

  // Lines opened from their gutter count
  const [expandedCommentLines, setExpandedCommentLines] = useState(
    () => new Set(),
  );
  // A line's comments fold into its gutter count once its form closes. The
  // line just posted or saved on stays open ("landed") so the comment is seen
  // arriving; only one at a time, until another form opens anywhere, a click
  // lands elsewhere, or Esc
  const [landedLineKey, setLandedLineKey] = useState(null);
  const [visibleCommentIndexByLine, setVisibleCommentIndexByLine] = useState(
    {},
  );

  const openForm = activeForm ?? editingComment;
  const [prevOpenForm, setPrevOpenForm] = useState(openForm);
  if (openForm !== prevOpenForm) {
    setPrevOpenForm(openForm);
    if (openForm && landedLineKey !== null) setLandedLineKey(null);
  }

  const isCommentLineExpanded = useCallback(
    (lineKey) =>
      expandedCommentLines.has(lineKey) ||
      lineKey === activeLineKey ||
      lineKey === editingLineKey ||
      lineKey === landedLineKey,
    [expandedCommentLines, activeLineKey, editingLineKey, landedLineKey],
  );

  const toggleCommentLine = useCallback(
    (lineKey) => {
      const isOpen =
        expandedCommentLines.has(lineKey) || lineKey === landedLineKey;
      setLandedLineKey(null);
      setExpandedCommentLines((prev) => {
        const next = new Set(prev);
        if (isOpen) {
          next.delete(lineKey);
        } else {
          next.add(lineKey);
        }
        return next;
      });
    },
    [expandedCommentLines, landedLineKey],
  );

  // --- Focus once a comment (or the editor) closes ---
  // A form or card that closes under the focus would drop it to <body>, and
  // the next Tab would start over from the sidebar. Focus moves to what stays
  // on screen instead: the line's gutter count (the landed card stays open),
  // or its + once no comment is left; for a file comment the header's comment
  // button, for a preview comment its block's +, for the editor its button.
  // Only when focus was in this card: a comment deleted from the Comments
  // popover leaves focus there.
  const [focusReturn, setFocusReturn] = useState(null);
  const returnFocusTo = useCallback(
    (target) => {
      const focusCard = document.activeElement?.closest('.diff-file');
      if (focusCard?.dataset.filePath === filePath) setFocusReturn(target);
    },
    [filePath],
  );

  // Each target is a new object, so this runs once per close, right after
  // the render that removed the form or card
  useLayoutEffect(() => {
    if (!focusReturn) return;
    // Focus that already went somewhere (a click elsewhere) stays there
    const active = document.activeElement;
    if (active && active !== document.body) return;
    focusReturnTarget(cardRef.current, focusReturn)?.focus();
  }, [focusReturn]);

  // A line left pending by an inline edit (see handleConfirmEditLine): on
  // every render until this card shows the line. The edit still open means
  // wait; focus elsewhere means the reader moved on (focusReturn.js also
  // drops it the moment they press or focus anything else).
  useLayoutEffect(() => {
    const pending = pendingLineFor(filePath);
    if (!pending) return;
    const active = document.activeElement;
    if (active && active !== document.body) {
      if (!active.closest('.line-edit-wrap')) clearPendingLine();
      return;
    }
    const card = cardRef.current;
    if (!card?.querySelector('.diff-file-body td.line-num')) return;
    // An edited context line comes back as an added one, and an added line
    // edited back to its old text as a context one; with no line left to
    // land on, the file's comment button
    const control =
      lineGutterControl(card, pending.line, pending.lineType) ??
      lineGutterControl(card, pending.line, 'add') ??
      lineGutterControl(card, pending.line, 'context') ??
      card.querySelector('.file-action-comment');
    clearPendingLine();
    control?.focus();
  });

  const lineFormKey = activeLineKey || editingLineKey;
  const lineForm = activeLineKey ? activeForm : editingComment;
  const handleSubmitLineComment = useCallback(
    (content, ...rest) => {
      if (lineFormKey && content.trim()) {
        // Show the comment that just landed: a new one is appended to the
        // line's list, a saved one keeps its place
        const lineComments = commentMap[lineFormKey] ?? [];
        const landedIndex = editingComment
          ? lineComments.findIndex((c) => c.id === editingComment.id)
          : lineComments.length;
        setVisibleCommentIndexByLine((prev) => ({
          ...prev,
          [lineFormKey]: Math.max(0, landedIndex),
        }));
        setLandedLineKey(lineFormKey);
        returnFocusTo({ line: lineForm.line, lineType: lineForm.lineType });
      }
      onSubmitComment(content, ...rest);
    },
    [
      lineFormKey,
      lineForm,
      commentMap,
      editingComment,
      onSubmitComment,
      returnFocusTo,
    ],
  );

  const handleCancelLineForm = useCallback(() => {
    if (lineForm) {
      returnFocusTo({ line: lineForm.line, lineType: lineForm.lineType });
    }
    onCancelForm();
  }, [lineForm, onCancelForm, returnFocusTo]);

  const handleDeleteComment = useCallback(
    (id) => {
      const comment = fileComments?.find((c) => c.id === id);
      if (comment?.lineType === 'file') {
        returnFocusTo({ file: true });
      } else if (comment?.lineType === 'preview') {
        returnFocusTo(previewFocusTarget(document.activeElement));
      } else if (comment) {
        returnFocusTo({ line: comment.line, lineType: comment.lineType });
      }
      onDeleteComment(id);
    },
    [fileComments, onDeleteComment, returnFocusTo],
  );

  const handleSubmitFileComment = useCallback(
    (content) => {
      if (content.trim()) returnFocusTo({ file: true });
      onSubmitComment(content);
    },
    [onSubmitComment, returnFocusTo],
  );

  const handleCancelFileForm = useCallback(() => {
    returnFocusTo({ file: true });
    onCancelForm();
  }, [onCancelForm, returnFocusTo]);

  const handleSubmitPreviewComment = useCallback(
    (content, ...rest) => {
      if (content.trim()) {
        returnFocusTo(previewFocusTarget(document.activeElement));
      }
      onSubmitComment(content, ...rest);
    },
    [onSubmitComment, returnFocusTo],
  );

  const handleCancelPreviewForm = useCallback(() => {
    returnFocusTo(previewFocusTarget(document.activeElement));
    onCancelForm();
  }, [onCancelForm, returnFocusTo]);

  // Esc folds every open card, unless a layer above took it (a popover,
  // panel, dialog or comment form handles its Esc first and prevents its
  // default), so one Esc closes only the topmost thing
  const hasOpenLines = expandedCommentLines.size > 0 || landedLineKey !== null;
  useEffect(() => {
    if (!hasOpenLines) return;
    function handleKeyDown(e) {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      setExpandedCommentLines(new Set());
      setLandedLineKey(null);
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [hasOpenLines]);

  // A click anywhere but the landed card lets it fold away. This card's own
  // gutter counts are left to toggleCommentLine, which closes or swaps the
  // line itself; another card's count is a click elsewhere. On click, not
  // pointerdown: folding drops this body's bottom room, which would shift the
  // cards below between press and release and lose the click
  const landedCommentIds = useMemo(
    () =>
      new Set(
        (landedLineKey ? commentMap[landedLineKey] : null)?.map((c) =>
          String(c.id),
        ),
      ),
    [landedLineKey, commentMap],
  );
  useEffect(() => {
    if (landedLineKey === null) return;
    function handleClick(e) {
      const target = e.target instanceof Element ? e.target : null;
      if (
        target?.closest('.line-num-comment-toggle') &&
        bodyRef.current?.contains(target)
      ) {
        return;
      }
      const row = target?.closest('.comment-row');
      if (row && landedCommentIds.has(row.dataset.commentId)) return;
      setLandedLineKey(null);
    }
    document.addEventListener('click', handleClick, true);
    return () => document.removeEventListener('click', handleClick, true);
  }, [landedLineKey, landedCommentIds]);

  const getVisibleCommentIndex = useCallback(
    (lineKey, lineComments) => {
      if (!lineComments || lineComments.length === 0) return 0;
      if (editingComment) {
        const editingIdx = lineComments.findIndex(
          (c) => c.id === editingComment.id,
        );
        if (editingIdx >= 0) return editingIdx;
      }
      const storedIdx = visibleCommentIndexByLine[lineKey] ?? 0;
      return Math.max(0, Math.min(storedIdx, lineComments.length - 1));
    },
    [editingComment, visibleCommentIndexByLine],
  );

  const shiftVisibleComment = useCallback(
    (lineKey, lineComments, direction) => {
      const total = lineComments?.length || 0;
      if (total <= 1) return;
      setVisibleCommentIndexByLine((prev) => {
        const current = Math.max(0, Math.min(prev[lineKey] ?? 0, total - 1));
        const next = (current + direction + total) % total;
        if (next === current) return prev;
        return { ...prev, [lineKey]: next };
      });
    },
    [],
  );

  // --- Multi-line comment ranges ---
  // A range is a contiguous slice of one group (a hunk or an expanded-context
  // block), identified by its first and last line keys.
  const lineGroups = useMemo(() => {
    const groups = {};
    file.chunks.forEach((chunk, ci) => {
      groups[`chunk-${ci}`] = chunk.changes;
    });
    for (const [gapKey, data] of Object.entries(expandedGaps)) {
      if (data.allLines) groups[`${gapKey}-all`] = data.allLines;
      if (data.topLines?.length) groups[`${gapKey}-top`] = data.topLines;
      if (data.bottomLines?.length)
        groups[`${gapKey}-bottom`] = data.bottomLines;
    }
    return groups;
  }, [file.chunks, expandedGaps]);

  const findRange = useCallback(
    (fromKey, toKey) => {
      for (const changes of Object.values(lineGroups)) {
        const range = rangeBetween(changes, fromKey, toKey);
        if (range) return range;
      }
      return null;
    },
    [lineGroups],
  );

  // Lines to tint: the drag in progress, the open range form, and any
  // expanded range comment currently shown
  const rangeHighlightKeys = useMemo(() => {
    const spans = [];
    if (dragRange) spans.push([dragRange.anchorKey, dragRange.currentKey]);
    if (activeForm?.file === filePath && activeForm.startLine != null) {
      spans.push([
        `${activeForm.startLine}-${activeForm.startLineType}`,
        `${activeForm.line}-${activeForm.lineType}`,
      ]);
    }
    for (const [lineKey, lineComments] of Object.entries(commentMap)) {
      if (!isCommentLineExpanded(lineKey)) continue;
      const shown = lineComments[getVisibleCommentIndex(lineKey, lineComments)];
      if (shown.startLine != null) {
        spans.push([`${shown.startLine}-${shown.startLineType}`, lineKey]);
      }
    }
    const keys = new Set();
    for (const [from, to] of spans) {
      findRange(from, to)?.forEach((c) => keys.add(changeKey(c)));
    }
    return keys;
  }, [
    dragRange,
    activeForm,
    filePath,
    commentMap,
    isCommentLineExpanded,
    getVisibleCommentIndex,
    findRange,
  ]);

  const handleRangeDragStart = useCallback((groupId, key) => {
    dragRangeRef.current = { groupId, anchorKey: key, currentKey: key };
    setDragRange(dragRangeRef.current);
  }, []);

  const isDraggingRange = dragRange !== null;
  useEffect(() => {
    if (!isDraggingRange) return;

    const stop = () => {
      const drag = dragRangeRef.current;
      dragRangeRef.current = null;
      setDragRange(null);
      return drag;
    };

    const handleMouseMove = (e) => {
      const drag = dragRangeRef.current;
      if (!drag) return;
      const cell = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest('[data-range-key]');
      if (!cell || cell.dataset.rangeGroup !== drag.groupId) return;
      const key = cell.dataset.rangeKey;
      if (key === drag.currentKey) return;
      dragRangeRef.current = { ...drag, currentKey: key };
      setDragRange(dragRangeRef.current);
    };

    const handleMouseUp = () => {
      const drag = stop();
      const range = drag && findRange(drag.anchorKey, drag.currentKey);
      if (!range) return;
      const first = range[0];
      const last = range[range.length - 1];
      onAddComment(
        filePath,
        lineNumOf(last),
        last.type,
        range.length > 1
          ? { startLine: lineNumOf(first), startLineType: first.type }
          : null,
      );
    };

    // Esc drops the drag alone (see the Esc that folds cards)
    const handleKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      stop();
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isDraggingRange, findRange, filePath, onAddComment]);

  const toggleCollapse = useCallback(() => setCollapsed((c) => !c), []);

  const showViewMode = useCallback(
    (next) => {
      // The whole-file editor lives in the preview branch; switching away
      // would unmount it under the user
      if (editorContent !== null || next === viewMode) return;
      if (next === 'preview' && previewBlocks === null) {
        setPreviewHoldHeight(bodyRef.current?.offsetHeight || null);
        setPreviewLoading(true);
      }
      setViewMode(next);
    },
    [editorContent, previewBlocks, viewMode],
  );

  const handleToggleViewMode = useCallback(
    (e) => {
      e.stopPropagation();
      showViewMode(viewMode === 'diff' ? 'preview' : 'diff');
    },
    [showViewMode, viewMode],
  );

  // --- Jump to a comment (from the Comments popover, see revealComment) ---
  // The body expands, switches to the view the comment shows in and opens
  // its line's card on that comment; once that has rendered (a preview
  // first loads), the comment is scrolled into view, or the file when it
  // cannot be shown (its line is in context that is no longer expanded).
  const pendingRevealRef = useRef(null);
  const [revealCount, setRevealCount] = useState(0);
  const revealCommentHere = useCallback(
    (comment) => {
      setCollapsed(false);
      if (comment.lineType === 'preview') {
        showViewMode('preview');
      } else if (comment.lineType !== 'file') {
        showViewMode('diff');
        const lineKey = `${comment.line}-${comment.lineType}`;
        const index = (commentMap[lineKey] ?? []).findIndex(
          (c) => c.id === comment.id,
        );
        if (index >= 0) {
          setVisibleCommentIndexByLine((prev) => ({
            ...prev,
            [lineKey]: index,
          }));
        }
        setExpandedCommentLines((prev) =>
          prev.has(lineKey) ? prev : new Set(prev).add(lineKey),
        );
      }
      pendingRevealRef.current = {
        comment,
        until: performance.now() + REVEAL_WAIT_MS,
      };
      // Renders even when everything above was already in place
      setRevealCount((count) => count + 1);
    },
    [commentMap, showViewMode],
  );

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const handleReveal = (e) => revealCommentHere(e.detail);
    card.addEventListener(REVEAL_COMMENT_EVENT, handleReveal);
    return () => card.removeEventListener(REVEAL_COMMENT_EVENT, handleReveal);
  }, [revealCommentHere]);

  useEffect(() => {
    const pending = pendingRevealRef.current;
    if (!pending) return;
    const target = revealTarget(cardRef.current, pending.comment);
    if (!target && previewLoading && performance.now() < pending.until) {
      return;
    }
    pendingRevealRef.current = null;
    (target ?? cardRef.current).scrollIntoView({
      behavior: scrollBehavior(),
      block: target ? 'center' : 'start',
    });
  }, [revealCount, previewLoading, previewBlocks]);

  const handleStartEditLine = useCallback((lineNum, lineType, content) => {
    setEditingLine({ lineNum, lineType, content });
  }, []);

  // Once the edit closes, focus goes back to the line's gutter control. An
  // applied edit reloads the diffs and re-mounts this card, so the line is
  // focused by whichever card shows it next (the pending-line effect).
  const handleConfirmEditLine = useCallback(
    async (lineNum, newContent) => {
      if (cardRef.current?.contains(document.activeElement)) {
        focusLineWhenShown({
          filePath,
          line: lineNum,
          lineType: editingLine?.lineType,
        });
      }
      try {
        await onEditLine(filePath, lineNum, newContent);
        setEditingLine(null);
      } catch {
        // keep editing active on error so the user can retry
        clearPendingLine();
      }
    },
    [filePath, onEditLine, editingLine],
  );

  const handleCancelEditLine = useCallback(() => {
    if (editingLine) {
      returnFocusTo({
        line: editingLine.lineNum,
        lineType: editingLine.lineType,
      });
    }
    setEditingLine(null);
  }, [editingLine, returnFocusTo]);

  const handleRevertFile = useCallback(
    (e) => {
      e.stopPropagation();
      if (
        !confirm(`Discard all changes in ${filePath}? This cannot be undone.`)
      )
        return;
      onRevertFile(filePath);
    },
    [filePath, onRevertFile],
  );

  const handleCopyFile = useCallback(
    (e) => {
      e.stopPropagation();
      onCopyFile(filePath);
    },
    [filePath, onCopyFile],
  );

  const handleOpenEditor = useCallback(
    (e) => {
      e.stopPropagation();
      if (editorOpening || editorContent !== null) return;
      setEditorOpening(true);
      fetchFileContent(filePath)
        .then((content) => setEditorContent(content))
        .catch((err) =>
          onNotify?.(`Failed to read file: ${err.message}`, 'error'),
        )
        .finally(() => setEditorOpening(false));
    },
    [editorContent, editorOpening, filePath, onNotify],
  );

  // Closing the editor returns focus to the button that opened it
  // The editor disables itself while saving, so whether focus was in this
  // card is read before the save, not after
  const handleSaveEditor = useCallback(
    async (content) => {
      const hadFocus = cardRef.current?.contains(document.activeElement);
      await onSaveFile(filePath, content);
      if (hadFocus) setFocusReturn({ editor: true });
      setEditorContent(null);
    },
    [filePath, onSaveFile],
  );

  const handleCloseEditor = useCallback(() => {
    returnFocusTo({ editor: true });
    setEditorContent(null);
  }, [returnFocusTo]);

  const handleUnstageFile = useCallback(
    (e) => {
      e.stopPropagation();
      onUnstageFile(filePath);
    },
    [filePath, onUnstageFile],
  );

  // --- Expand context ---
  const gaps = useMemo(
    () => computeGaps(file.chunks, file.totalNewLines),
    [file.chunks, file.totalNewLines],
  );

  const gapsByAfterChunk = useMemo(() => {
    const map = {};
    for (const gap of gaps) map[gap.afterChunkIndex] = gap;
    return map;
  }, [gaps]);

  const fetchFileLines = useCallback(async () => {
    if (fileContentCache.current) return fileContentCache.current;
    const content = await fetchFileContent(filePath);
    const lines = content.split('\n');
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    fileContentCache.current = lines;
    return lines;
  }, [filePath]);

  const handleExpand = useCallback(
    async (gap, direction, count) => {
      const gapKey = getGapKey(gap);
      setExpandedGaps((prev) => ({
        ...prev,
        [gapKey]: {
          ...(prev[gapKey] || { topLines: [], bottomLines: [] }),
          isLoading: true,
        },
      }));

      try {
        const allFileLines = await fetchFileLines();
        const existing = expandedGapsRef.current[gapKey] || {
          topLines: [],
          bottomLines: [],
        };

        let fetchStart, fetchEnd;
        if (direction === 'all') {
          fetchStart = gap.newStart + existing.topLines.length;
          fetchEnd = gap.newEnd - existing.bottomLines.length;
        } else if (direction === 'down') {
          fetchStart = gap.newStart + existing.topLines.length;
          fetchEnd = Math.min(
            gap.newEnd - existing.bottomLines.length,
            fetchStart + count - 1,
          );
        } else {
          fetchEnd = gap.newEnd - existing.bottomLines.length;
          fetchStart = Math.max(
            gap.newStart + existing.topLines.length,
            fetchEnd - count + 1,
          );
        }

        if (fetchStart > fetchEnd) {
          setExpandedGaps((prev) => ({
            ...prev,
            [gapKey]: { ...(prev[gapKey] || {}), isLoading: false },
          }));
          return;
        }

        const rawLines = allFileLines.slice(fetchStart - 1, fetchEnd);
        const oldStartLine = gap.oldStart + (fetchStart - gap.newStart);
        const changes = buildContextChanges(rawLines, fetchStart, oldStartLine);

        setExpandedGaps((prev) => {
          const curr = prev[gapKey] || { topLines: [], bottomLines: [] };
          if (direction === 'all') {
            return {
              ...prev,
              [gapKey]: {
                allLines: [...curr.topLines, ...changes, ...curr.bottomLines],
                isLoading: false,
              },
            };
          } else if (direction === 'down') {
            return {
              ...prev,
              [gapKey]: {
                ...curr,
                topLines: [...curr.topLines, ...changes],
                isLoading: false,
              },
            };
          } else {
            return {
              ...prev,
              [gapKey]: {
                ...curr,
                bottomLines: [...changes, ...curr.bottomLines],
                isLoading: false,
              },
            };
          }
        });
      } catch {
        setExpandedGaps((prev) => ({
          ...prev,
          [gapKey]: { ...(prev[gapKey] || {}), isLoading: false },
        }));
      }
    },
    [fetchFileLines],
  );

  function renderExpandedContext(lines, key) {
    if (!lines || lines.length === 0) return null;
    const colSpan = isSplit ? 6 : 3;
    return (
      <tbody key={key} className="expanded-context-tbody">
        {lines.map((change) => {
          const lineNum = change.ln2;
          const lineKey = `${lineNum}-context`;
          const commentCount = commentMap[lineKey]?.length || 0;
          const commentsExpanded = isCommentLineExpanded(lineKey);
          const commentRows = lineCommentRows({
            lineKey,
            lineNum,
            lineType: 'context',
            colSpan,
            // Split view puts a context line's comments on the new side
            side: isSplit ? 'right' : null,
            keyPrefix: `exp${lineNum}-`,
            commentMap,
            activeForm,
            editingComment,
            filePath,
            onSubmitComment: handleSubmitLineComment,
            onCancelForm: handleCancelLineForm,
            onEditComment,
            onDeleteComment: handleDeleteComment,
            isCommentLineExpanded,
            getVisibleCommentIndex,
            onShiftVisibleComment: shiftVisibleComment,
          });
          const inRange = rangeHighlightKeys.has(lineKey);
          return (
            <Fragment key={`exp-${lineNum}`}>
              {isSplit ? (
                <SplitDiffRow
                  left={change}
                  right={change}
                  filePath={filePath}
                  onAddComment={onAddComment}
                  leftCommentCount={0}
                  rightCommentCount={commentCount}
                  rightCommentsExpanded={commentsExpanded}
                  onToggleRightComments={() => toggleCommentLine(lineKey)}
                  groupId={key}
                  onRangeDragStart={handleRangeDragStart}
                  leftInRange={inRange}
                  rightInRange={inRange}
                />
              ) : (
                <DiffLine
                  change={change}
                  filePath={filePath}
                  onAddComment={onAddComment}
                  isLastChange={false}
                  hunkActionsSlot={null}
                  commentCount={commentCount}
                  commentsExpanded={commentsExpanded}
                  onToggleComments={() => toggleCommentLine(lineKey)}
                  groupId={key}
                  onRangeDragStart={handleRangeDragStart}
                  inRange={inRange}
                />
              )}
              {commentRows}
            </Fragment>
          );
        })}
      </tbody>
    );
  }

  function renderGap(gap) {
    const gapKey = getGapKey(gap);
    const data = expandedGaps[gapKey];
    return (
      <Fragment key={gapKey}>
        {renderExpandedContext(data?.topLines, `${gapKey}-top`)}
        {data?.allLines ? (
          renderExpandedContext(data.allLines, `${gapKey}-all`)
        ) : (
          <ExpandRow
            gap={gap}
            expandedData={data}
            onExpand={handleExpand}
            colSpan={isSplit ? 6 : 3}
          />
        )}
        {renderExpandedContext(data?.bottomLines, `${gapKey}-bottom`)}
      </Fragment>
    );
  }

  return (
    <div
      ref={cardRef}
      className={`diff-file${isReviewed ? ' is-reviewed' : ''}`}
      id={`file-${slugify(filePath)}`}
      data-file-path={filePath}
    >
      <div
        ref={headerRef}
        className={`diff-file-header ${collapsed ? 'collapsed' : ''}`}
        onClick={toggleCollapse}
      >
        <span className={`file-status ${file.status}`}>
          {STATUS_LABELS[file.status] ?? file.status}
        </span>
        <MarqueeFileName title={filePath} className="file-path">
          {fileDir && <span className="file-path-dir">{fileDir}</span>}
          <span className="file-path-base">{fileBase}</span>
        </MarqueeFileName>
        <span className="file-stats">
          {file.additions > 0 && <span className="add">+{file.additions}</span>}
          {file.deletions > 0 && <span className="del">−{file.deletions}</span>}
        </span>
        {canPreview && (
          <button
            className="view-mode-toggle"
            type="button"
            data-mode={viewMode}
            onClick={handleToggleViewMode}
            disabled={editorContent !== null}
            title={editorContent !== null ? 'Finish editing first' : undefined}
            aria-label={`Switch to ${viewMode === 'diff' ? 'preview' : 'diff'} mode`}
          >
            <span
              className={`view-mode-option${viewMode === 'diff' ? ' active' : ''}`}
            >
              Diff
            </span>
            <span
              className={`view-mode-option${viewMode === 'preview' ? ' active' : ''}`}
            >
              Preview
            </span>
            <span className="view-mode-thumb" aria-hidden="true" />
          </button>
        )}
        <div className="file-actions">
          {viewMode === 'preview' && onCopyFile && (
            <button
              className="file-action-btn"
              type="button"
              title="Copy file content"
              aria-label="Copy file content"
              onClick={handleCopyFile}
            >
              <Copy size={16} strokeWidth={1.75} />
            </button>
          )}
          {viewMode === 'preview' && onSaveFile && (
            <button
              className={`file-action-btn file-action-edit${editorContent !== null ? ' is-active' : ''}`}
              type="button"
              title="Edit file"
              aria-label="Edit file"
              onClick={handleOpenEditor}
              disabled={editorOpening}
            >
              <Pencil size={16} strokeWidth={1.75} />
            </button>
          )}
          <button
            className={`file-action-btn file-action-comment${fileLevelComments.length > 0 ? ' has-file-comments' : ''}`}
            type="button"
            title="Add file comment"
            aria-label="Add file comment"
            onClick={(e) => {
              e.stopPropagation();
              onAddComment(filePath, 0, 'file');
            }}
          >
            <MessageSquarePlus size={16} strokeWidth={1.75} />
            {fileLevelComments.length > 0 && (
              <span className="file-comment-badge">
                {fileLevelComments.length}
              </span>
            )}
          </button>
          <button
            className={`file-action-btn file-action-reviewed${isReviewed ? ' is-reviewed' : ''}`}
            type="button"
            title={isReviewed ? 'Mark as unreviewed' : 'Mark as reviewed'}
            aria-label={isReviewed ? 'Mark as unreviewed' : 'Mark as reviewed'}
            onClick={handleToggleReviewed}
          >
            <ReviewedMark />
          </button>
          {onRevertFile && (
            <button
              className="file-action-btn file-action-revert"
              type="button"
              title="Revert file"
              aria-label="Revert file"
              onClick={handleRevertFile}
            >
              <RotateCcw size={16} strokeWidth={1.75} />
            </button>
          )}
          {onUnstageFile && (
            <button
              className="file-action-btn"
              type="button"
              title="Unstage file"
              aria-label="Unstage file"
              onClick={handleUnstageFile}
            >
              <MinusCircle size={16} strokeWidth={1.75} />
            </button>
          )}
          <button
            className="file-action-btn file-action-collapse"
            type="button"
            title={collapsed ? 'Expand file' : 'Collapse file'}
            aria-label={collapsed ? 'Expand file' : 'Collapse file'}
          >
            <ChevronUp size={16} strokeWidth={1.75} />
          </button>
        </div>
      </div>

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
                  onSubmit={handleSubmitFileComment}
                  onCancel={handleCancelFileForm}
                />
              );
            }
            return (
              <FileCommentBubble
                key={c.id}
                comment={c}
                onEdit={onEditComment}
                onDelete={handleDeleteComment}
              />
            );
          })}
          {activeForm &&
            activeForm.file === filePath &&
            activeForm.lineType === 'file' &&
            !editingComment && (
              <FileCommentForm
                onSubmit={handleSubmitFileComment}
                onCancel={handleCancelFileForm}
              />
            )}
        </div>
      )}

      <div
        ref={bodyRef}
        className={`diff-file-body ${collapsed ? 'collapsed' : ''}`}
        style={
          previewLoading && previewHoldHeight
            ? { minHeight: previewHoldHeight }
            : undefined
        }
      >
        {viewMode === 'diff' ? (
          file.isBinary ? (
            <div className="binary-notice">Binary file not shown</div>
          ) : (
            <table
              className={`diff-table${isSplit ? ` diff-table-split${hasLineComments ? ' has-line-comments' : ''}` : ''}`}
              style={
                isSplit ? { '--line-num-digits': lineNumDigits } : undefined
              }
            >
              {isSplit && (
                <colgroup>
                  <col className="split-col-action" />
                  <col className="split-col-num" />
                  <col className="split-col-content" />
                  <col className="split-col-action" />
                  <col className="split-col-num" />
                  <col className="split-col-content" />
                </colgroup>
              )}
              {gapsByAfterChunk[-1] && renderGap(gapsByAfterChunk[-1])}
              {file.chunks.map((chunk, ci) => (
                <Fragment key={ci}>
                  <tbody className="hunk-tbody">
                    <RowsComponent
                      chunk={chunk}
                      chunkIndex={ci}
                      filePath={filePath}
                      commentMap={commentMap}
                      activeForm={activeForm}
                      editingComment={editingComment}
                      onAddComment={onAddComment}
                      onSubmitComment={handleSubmitLineComment}
                      onCancelForm={handleCancelLineForm}
                      onEditComment={onEditComment}
                      onDeleteComment={handleDeleteComment}
                      onUnstageHunk={onUnstageHunk}
                      onRevertHunk={onRevertHunk}
                      editingLine={editingLine}
                      onStartEditLine={handleStartEditLine}
                      onConfirmEditLine={handleConfirmEditLine}
                      onCancelEditLine={handleCancelEditLine}
                      isCommentLineExpanded={isCommentLineExpanded}
                      onToggleCommentLine={toggleCommentLine}
                      getVisibleCommentIndex={getVisibleCommentIndex}
                      onShiftVisibleComment={shiftVisibleComment}
                      groupId={`chunk-${ci}`}
                      onRangeDragStart={handleRangeDragStart}
                      rangeHighlightKeys={rangeHighlightKeys}
                    />
                  </tbody>
                  {gapsByAfterChunk[ci] && renderGap(gapsByAfterChunk[ci])}
                </Fragment>
              ))}
              {file.unstagedChunks?.length > 0 && (
                <>
                  <tbody className="unstaged-section-header">
                    <tr>
                      <td className="line-action" />
                      <td className="line-num" />
                      <td
                        className="line-content unstaged-section-title"
                        colSpan={isSplit ? 4 : 1}
                      >
                        Unstaged changes
                      </td>
                    </tr>
                  </tbody>
                  {file.unstagedChunks.map((chunk, ci) => (
                    <tbody
                      key={`unstaged-${ci}`}
                      className="hunk-tbody unstaged-hunk-tbody"
                    >
                      <RowsComponent
                        chunk={chunk}
                        chunkIndex={ci}
                        filePath={filePath}
                        commentMap={{}}
                        activeForm={null}
                        editingComment={null}
                        onAddComment={() => {}}
                        onSubmitComment={() => {}}
                        onCancelForm={() => {}}
                        onEditComment={() => {}}
                        onDeleteComment={() => {}}
                        onUnstageHunk={null}
                        onRevertHunk={null}
                        onStageHunk={onStageHunk}
                        isUnstaged={true}
                        isCommentLineExpanded={() => false}
                        onToggleCommentLine={() => {}}
                        getVisibleCommentIndex={() => 0}
                        onShiftVisibleComment={() => {}}
                      />
                    </tbody>
                  ))}
                </>
              )}
            </table>
          )
        ) : editorContent !== null ? (
          <FileEditor
            filePath={filePath}
            draftScope={draftScope}
            initialContent={editorContent}
            onSave={handleSaveEditor}
            onCancel={handleCloseEditor}
          />
        ) : previewLoading ? (
          <div className="preview-loading">Loading preview…</div>
        ) : (
          <PreviewBody
            blocks={previewBlocks}
            filePath={filePath}
            fileComments={fileComments}
            activeForm={activeForm}
            editingComment={editingComment}
            onAddPreviewComment={onAddPreviewComment}
            onSubmitComment={handleSubmitPreviewComment}
            onCancelForm={handleCancelPreviewForm}
            onEditComment={onEditComment}
            onDeleteComment={handleDeleteComment}
          />
        )}
      </div>
    </div>
  );
}

// Builds the comment bubble / form rows shown beneath a diff line. Shared by
// both the unified and split layouts; `colSpan` covers the table width (3
// unified, 6 split), `side` ('left' / 'right', split only) keeps a card in the
// half its line is in, and `keyPrefix` keeps React keys unique when a split
// row renders comments for both its sides.
function lineCommentRows({
  lineKey,
  lineNum,
  lineType,
  colSpan = 3,
  side = null,
  keyPrefix = '',
  commentMap,
  activeForm,
  editingComment,
  filePath,
  onSubmitComment,
  onCancelForm,
  onEditComment,
  onDeleteComment,
  isCommentLineExpanded,
  getVisibleCommentIndex,
  onShiftVisibleComment,
}) {
  const rows = [];
  if (!isCommentLineExpanded(lineKey)) return rows;

  const lineComments = commentMap[lineKey];
  const commentCount = lineComments?.length || 0;
  const visibleIdx = getVisibleCommentIndex(lineKey, lineComments);
  const visibleComment = lineComments?.[visibleIdx];

  if (lineComments && visibleComment) {
    if (editingComment && editingComment.id === visibleComment.id) {
      rows.push(
        <CommentForm
          key={`${keyPrefix}edit-${visibleComment.id}`}
          colSpan={colSpan}
          side={side}
          initialContent={visibleComment.content}
          onSubmit={onSubmitComment}
          onCancel={onCancelForm}
          stackIndex={0}
        />,
      );
    } else {
      rows.push(
        <CommentBubble
          key={`${keyPrefix}comment-${visibleComment.id}`}
          colSpan={colSpan}
          side={side}
          comment={visibleComment}
          onEdit={onEditComment}
          onDelete={onDeleteComment}
          stackIndex={0}
          commentIndex={visibleIdx}
          commentCount={commentCount}
          onPrevComment={() => onShiftVisibleComment(lineKey, lineComments, -1)}
          onNextComment={() => onShiftVisibleComment(lineKey, lineComments, 1)}
        />,
      );
    }
  }

  if (
    activeForm &&
    !editingComment &&
    activeForm.file === filePath &&
    String(activeForm.line) === String(lineNum) &&
    activeForm.lineType === lineType
  ) {
    rows.push(
      <CommentForm
        key={`${keyPrefix}new-${lineKey}`}
        colSpan={colSpan}
        side={side}
        initialContent=""
        onSubmit={onSubmitComment}
        onCancel={onCancelForm}
        stackIndex={visibleComment ? 1 : 0}
      />,
    );
  }

  return rows;
}

function ChunkRows({
  chunk,
  chunkIndex,
  filePath,
  commentMap,
  activeForm,
  editingComment,
  onAddComment,
  onSubmitComment,
  onCancelForm,
  onEditComment,
  onDeleteComment,
  onUnstageHunk,
  onRevertHunk,
  onStageHunk,
  isUnstaged = false,
  editingLine = null,
  onStartEditLine = null,
  onConfirmEditLine = null,
  onCancelEditLine = null,
  isCommentLineExpanded,
  onToggleCommentLine,
  getVisibleCommentIndex,
  onShiftVisibleComment,
  groupId = null,
  onRangeDragStart = null,
  rangeHighlightKeys = EMPTY_SET,
}) {
  const rows = [];

  rows.push(<HunkHeader key={`hunk-${chunk.header}`} chunk={chunk} />);

  // Find the last add/del line to attach the action pill
  let lastChangeIdx = -1;
  for (let i = chunk.changes.length - 1; i >= 0; i--) {
    if (chunk.changes[i].type === 'add' || chunk.changes[i].type === 'del') {
      lastChangeIdx = i;
      break;
    }
  }

  const actionsSlot = isUnstaged ? (
    <UnstagedHunkActions
      filePath={filePath}
      chunkIndex={chunkIndex}
      chunk={chunk}
      onStageHunk={onStageHunk}
    />
  ) : (
    <HunkActions
      filePath={filePath}
      chunkIndex={chunkIndex}
      chunk={chunk}
      onUnstageHunk={onUnstageHunk}
      onRevertHunk={onRevertHunk}
    />
  );

  for (let i = 0; i < chunk.changes.length; i++) {
    const change = chunk.changes[i];
    const lineNum = change.type === 'context' ? change.ln2 : change.ln;
    const lineKey = `${lineNum}-${change.type}`;
    const isLastChange = i === lastChangeIdx;
    const lineComments = commentMap[lineKey];
    const commentCount = lineComments?.length || 0;
    const commentsExpanded = isCommentLineExpanded(lineKey);

    // The edit is on the new side: a removed line with the same number is
    // another line
    const isEditingThisLine =
      change.type !== 'del' && editingLine?.lineNum === lineNum;
    rows.push(
      <DiffLine
        key={`line-${i}`}
        change={change}
        filePath={filePath}
        onAddComment={onAddComment}
        isLastChange={isLastChange}
        hunkActionsSlot={isLastChange ? actionsSlot : null}
        commentCount={commentCount}
        commentsExpanded={commentsExpanded}
        onToggleComments={() => onToggleCommentLine(lineKey)}
        isEditing={isEditingThisLine}
        onStartEdit={onStartEditLine}
        onConfirmEdit={
          isEditingThisLine
            ? (newContent) => onConfirmEditLine(lineNum, newContent)
            : null
        }
        onCancelEdit={onCancelEditLine}
        groupId={groupId}
        onRangeDragStart={onRangeDragStart}
        inRange={rangeHighlightKeys.has(lineKey)}
      />,
    );

    rows.push(
      ...lineCommentRows({
        lineKey,
        lineNum,
        lineType: change.type,
        commentMap,
        activeForm,
        editingComment,
        filePath,
        onSubmitComment,
        onCancelForm,
        onEditComment,
        onDeleteComment,
        isCommentLineExpanded,
        getVisibleCommentIndex,
        onShiftVisibleComment,
      }),
    );
  }

  return <>{rows}</>;
}

// Side-by-side equivalent of ChunkRows: pairs deletions (left) with additions
// (right) and aligns context lines on both sides.
function SplitChunkRows({
  chunk,
  chunkIndex,
  filePath,
  commentMap,
  activeForm,
  editingComment,
  onAddComment,
  onSubmitComment,
  onCancelForm,
  onEditComment,
  onDeleteComment,
  onUnstageHunk,
  onRevertHunk,
  onStageHunk,
  isUnstaged = false,
  editingLine = null,
  onStartEditLine = null,
  onConfirmEditLine = null,
  onCancelEditLine = null,
  isCommentLineExpanded,
  onToggleCommentLine,
  getVisibleCommentIndex,
  onShiftVisibleComment,
  groupId = null,
  onRangeDragStart = null,
  rangeHighlightKeys = EMPTY_SET,
}) {
  const rows = [];
  const SPLIT_COLSPAN = 6;

  rows.push(
    <HunkHeader
      key={`hunk-${chunk.header}`}
      chunk={chunk}
      colSpan={SPLIT_COLSPAN}
    />,
  );

  const actionsSlot = isUnstaged ? (
    <UnstagedHunkActions
      filePath={filePath}
      chunkIndex={chunkIndex}
      chunk={chunk}
      onStageHunk={onStageHunk}
    />
  ) : (
    <HunkActions
      filePath={filePath}
      chunkIndex={chunkIndex}
      chunk={chunk}
      onUnstageHunk={onUnstageHunk}
      onRevertHunk={onRevertHunk}
    />
  );

  // Build aligned [left, right] pairs. Consecutive del/add runs are buffered
  // and paired positionally; context lines flush the buffer and align on both
  // sides. The last add/del change anchors the hunk action pill.
  const pairs = [];
  let dels = [];
  let adds = [];
  const flush = () => {
    const n = Math.max(dels.length, adds.length);
    for (let k = 0; k < n; k++) {
      pairs.push({ left: dels[k] || null, right: adds[k] || null });
    }
    dels = [];
    adds = [];
  };
  let lastChangeIndex = -1;
  for (const change of chunk.changes) {
    if (change.type === 'del') {
      dels.push(change);
    } else if (change.type === 'add') {
      adds.push(change);
    } else {
      flush();
      pairs.push({ left: change, right: change });
    }
  }
  flush();
  for (let i = pairs.length - 1; i >= 0; i--) {
    const r = pairs[i].right;
    const l = pairs[i].left;
    if (
      (r && (r.type === 'add' || r.type === 'del')) ||
      (l && l.type === 'del')
    ) {
      lastChangeIndex = i;
      break;
    }
  }

  pairs.forEach((pair, i) => {
    const { left, right } = pair;
    const leftLineNum = left
      ? left.type === 'context'
        ? left.ln2
        : left.ln
      : null;
    const leftKey = left ? `${leftLineNum}-${left.type}` : null;
    const rightLineNum = right
      ? right.type === 'context'
        ? right.ln2
        : right.ln
      : null;
    const rightKey = right ? `${rightLineNum}-${right.type}` : null;
    const isLastChange = i === lastChangeIndex;

    // Context lines share one comment key (the new-side ln2): show the comment
    // affordance on the right cell only, avoiding a duplicate indicator.
    const leftIsContext = left && left.type === 'context';

    rows.push(
      <SplitDiffRow
        key={`split-${i}`}
        left={left}
        right={right}
        filePath={filePath}
        onAddComment={onAddComment}
        leftCommentCount={
          leftKey && !leftIsContext ? commentMap[leftKey]?.length || 0 : 0
        }
        rightCommentCount={rightKey ? commentMap[rightKey]?.length || 0 : 0}
        leftCommentsExpanded={
          leftKey && !leftIsContext ? isCommentLineExpanded(leftKey) : false
        }
        rightCommentsExpanded={
          rightKey ? isCommentLineExpanded(rightKey) : false
        }
        onToggleLeftComments={
          leftKey ? () => onToggleCommentLine(leftKey) : null
        }
        onToggleRightComments={
          rightKey ? () => onToggleCommentLine(rightKey) : null
        }
        isLastChange={isLastChange}
        hunkActionsSlot={isLastChange ? actionsSlot : null}
        editingLineNum={editingLine?.lineNum ?? null}
        onStartEditLine={onStartEditLine}
        onConfirmEditLine={onConfirmEditLine}
        onCancelEditLine={onCancelEditLine}
        groupId={groupId}
        onRangeDragStart={onRangeDragStart}
        leftInRange={leftKey != null && rangeHighlightKeys.has(leftKey)}
        rightInRange={rightKey != null && rangeHighlightKeys.has(rightKey)}
      />,
    );

    // Comment rows for the left (deletion) side, then the right side. Context
    // lines only key on the right side.
    if (leftKey && !leftIsContext && left.type === 'del') {
      rows.push(
        ...lineCommentRows({
          lineKey: leftKey,
          lineNum: leftLineNum,
          lineType: left.type,
          colSpan: SPLIT_COLSPAN,
          side: 'left',
          keyPrefix: `l${i}-`,
          commentMap,
          activeForm,
          editingComment,
          filePath,
          onSubmitComment,
          onCancelForm,
          onEditComment,
          onDeleteComment,
          isCommentLineExpanded,
          getVisibleCommentIndex,
          onShiftVisibleComment,
        }),
      );
    }
    if (rightKey) {
      rows.push(
        ...lineCommentRows({
          lineKey: rightKey,
          lineNum: rightLineNum,
          lineType: right.type,
          colSpan: SPLIT_COLSPAN,
          side: 'right',
          keyPrefix: `r${i}-`,
          commentMap,
          activeForm,
          editingComment,
          filePath,
          onSubmitComment,
          onCancelForm,
          onEditComment,
          onDeleteComment,
          isCommentLineExpanded,
          getVisibleCommentIndex,
          onShiftVisibleComment,
        }),
      );
    }
  });

  return <>{rows}</>;
}

export default memo(DiffViewer);
