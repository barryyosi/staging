import { memo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { isLineRange } from '../utils/format';
import { isFreshComment } from '../utils/freshComment';
import SentBadge from './SentBadge';

function CommentBubble({
  comment,
  onEdit,
  onDelete,
  stackIndex = 0,
  commentIndex = 0,
  commentCount = 1,
  onPrevComment = null,
  onNextComment = null,
  colSpan = 3,
}) {
  const [isFresh] = useState(() => isFreshComment(comment));
  const location = isLineRange(comment)
    ? `${comment.file}:${comment.startLine}-${comment.line}`
    : `${comment.file}:${comment.line}`;
  const showPager = commentCount > 1;

  return (
    <tr
      className={`comment-row${comment.sentAt ? ' is-sent' : ''}`}
      data-comment-id={comment.id}
      style={{ '--comment-stack-index': stackIndex }}
    >
      <td className="comment-form-cell" colSpan={colSpan}>
        <div className={`comment-bubble${isFresh ? ' is-fresh' : ''}`}>
          <div className="comment-bubble-head">
            <span className="comment-loc" title={location}>
              <span className="comment-loc-text">{location}</span>
            </span>
            {comment.sentAt && <SentBadge />}
            <div className="comment-actions">
              {showPager && (
                <div className="comment-pager" aria-label="Comment navigation">
                  <button
                    type="button"
                    className="comment-pager-btn"
                    onClick={onPrevComment}
                    aria-label="Show previous comment"
                    title="Previous comment"
                  >
                    <ChevronLeft size={14} strokeWidth={1.75} />
                  </button>
                  <span className="comment-pager-index">
                    {commentIndex + 1}/{commentCount}
                  </span>
                  <button
                    type="button"
                    className="comment-pager-btn"
                    onClick={onNextComment}
                    aria-label="Show next comment"
                    title="Next comment"
                  >
                    <ChevronRight size={14} strokeWidth={1.75} />
                  </button>
                </div>
              )}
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
      </td>
    </tr>
  );
}

export default memo(CommentBubble);
