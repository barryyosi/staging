import { useState, useEffect, useRef, useMemo, memo } from 'react';

const STATS_POPOVER_ID = 'progress-stats-popover';

// Ring plus a check that draws in once every file is reviewed. Both are
// always rendered and move by transition, so the page never animates on load
function ProgressRing({ reviewed, total }) {
  const size = 18;
  const stroke = 2;
  const radius = (size - stroke) / 2;
  const circumference = radius * 2 * Math.PI;
  const progress = total > 0 ? reviewed / total : 0;
  const strokeDashoffset = circumference - progress * circumference;
  const complete = total > 0 && reviewed >= total;

  return (
    <svg
      className={`progress-ring-svg${complete ? ' is-complete' : ''}`}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
    >
      <circle
        className="progress-ring-track"
        fill="none"
        strokeWidth={stroke}
        r={radius}
        cx={size / 2}
        cy={size / 2}
      />
      <circle
        className="progress-ring-fill"
        fill="none"
        strokeWidth={stroke}
        strokeDasharray={`${circumference} ${circumference}`}
        strokeDashoffset={strokeDashoffset}
        strokeLinecap="round"
        r={radius}
        cx={size / 2}
        cy={size / 2}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <path
        className="progress-ring-check"
        d="M5.75 9.25 8 11.5l4.25-4.5"
        fill="none"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength="1"
      />
    </svg>
  );
}

function StatsPopover({ id, additions, deletions, onClose }) {
  const popoverRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(e) {
      if (popoverRef.current && !popoverRef.current.contains(e.target)) {
        onClose();
      }
    }

    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        onClose();
      }
    }

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  return (
    <div
      id={id}
      ref={popoverRef}
      className="stats-popover"
      role="dialog"
      aria-label="Line change statistics"
    >
      {additions > 0 && <span className="add">+{additions}</span>}
      {deletions > 0 && <span className="del">-{deletions}</span>}
      {additions === 0 && deletions === 0 && (
        <span className="stats-empty">No line changes</span>
      )}
    </div>
  );
}

function ProgressRingWithStats({ files, reviewedFiles }) {
  const [showStats, setShowStats] = useState(false);
  const triggerRef = useRef(null);

  const stats = useMemo(() => {
    return {
      total: files?.length || 0,
      reviewed: reviewedFiles?.size || 0,
      additions: files?.reduce((s, f) => s + (f.additions || 0), 0) || 0,
      deletions: files?.reduce((s, f) => s + (f.deletions || 0), 0) || 0,
    };
  }, [files, reviewedFiles]);

  const handleClick = () => {
    setShowStats((prev) => !prev);
  };

  const handleCloseStats = (restoreFocus = true) => {
    setShowStats(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  };

  return (
    <div className="progress-ring-wrap">
      <button
        id="progress-stats-trigger"
        ref={triggerRef}
        className="progress-ring-btn"
        onClick={handleClick}
        aria-label={`${stats.reviewed} of ${stats.total} files reviewed`}
        aria-haspopup="dialog"
        aria-expanded={showStats}
        aria-controls={showStats ? STATS_POPOVER_ID : undefined}
        title="Click to view line stats"
        type="button"
      >
        <ProgressRing reviewed={stats.reviewed} total={stats.total} />
        <span className="progress-ring-label">
          <span className="progress-ring-count">{stats.reviewed}</span> of{' '}
          {stats.total}
          <span className="progress-ring-suffix"> reviewed</span>
        </span>
      </button>
      {showStats && (
        <StatsPopover
          id={STATS_POPOVER_ID}
          additions={stats.additions}
          deletions={stats.deletions}
          onClose={() => handleCloseStats(true)}
        />
      )}
    </div>
  );
}

export default memo(ProgressRingWithStats);
