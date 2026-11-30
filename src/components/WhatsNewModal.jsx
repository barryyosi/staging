import { useRef } from 'react';
import { ArrowRight } from 'lucide-react';
import { useModalAccessibility } from '../hooks/useModalAccessibility';

function formatVersion(version, fallbackLabel) {
  return version ? `v${version}` : fallbackLabel;
}

function VersionPill({ label, version, commit, fallbackLabel }) {
  return (
    <span className="whats-new-version-pill">
      <span className="whats-new-version-label">{label}</span>{' '}
      <span className={version ? 'whats-new-version-number' : undefined}>
        {formatVersion(version, fallbackLabel)}
      </span>
      {commit && (
        <span className="whats-new-version-commit">{commit.slice(0, 7)}</span>
      )}
    </span>
  );
}

// Changelog lines are written in markdown; set their `code` spans as code
// rather than showing the backticks.
function withInlineCode(text) {
  if (typeof text !== 'string' || !text.includes('`')) return text;
  return text.split(/`([^`]+)`/).map((part, index) =>
    index % 2 === 1 ? (
      <code className="whats-new-code" key={index}>
        {part}
      </code>
    ) : (
      part
    ),
  );
}

function EntryHeading({ entry }) {
  return (
    <h4 className="whats-new-entry-title">
      {entry.version ? (
        <span className="whats-new-entry-version">v{entry.version}</span>
      ) : (
        entry.title
      )}
      {entry.date && <span className="whats-new-entry-date">{entry.date}</span>}
    </h4>
  );
}

function renderSection(title, items) {
  if (!items?.length) return null;

  return (
    <section className="whats-new-section">
      <h4>{title}</h4>
      <ul className="whats-new-list">
        {items.map((item, index) => (
          <li key={`${title}-${index}-${item}`}>{withInlineCode(item)}</li>
        ))}
      </ul>
    </section>
  );
}

function renderEntries(entries, latestVersion) {
  return entries.map((entry, index) => {
    // The modal title already names the version being installed; repeat a
    // heading only when the entry is something else (older, or unreleased).
    const showHeading =
      entries.length > 1 || !entry.version || entry.version !== latestVersion;
    return (
      <div className="whats-new-entry" key={`${entry.title}-${index}`}>
        {showHeading && <EntryHeading entry={entry} />}
        {renderSection('Features', entry.features)}
        {renderSection('Fixes', entry.fixes)}
        {renderSection('Notes', entry.notes)}
      </div>
    );
  });
}

function renderCommits(commits, commitsBehind) {
  const omitted = commitsBehind - commits.length;
  return (
    <section className="whats-new-section">
      <h4>Commits</h4>
      <ul className="whats-new-list">
        {commits.map((commit) => (
          <li key={commit.sha}>
            <span className="whats-new-commit-sha">{commit.sha}</span>
            {withInlineCode(commit.subject)}
          </li>
        ))}
        {omitted > 0 && (
          <li className="whats-new-commit-more">and {omitted} more</li>
        )}
      </ul>
    </section>
  );
}

export default function WhatsNewModal({ updateStatus, onClose, onUpdate }) {
  const modalRef = useRef(null);
  const updateButtonRef = useRef(null);
  const currentVersion = updateStatus?.currentVersion || '';
  const latestVersion = updateStatus?.latestVersion || '';
  const entries = updateStatus?.changelogEntries || [];
  const commits = updateStatus?.commits || [];
  const commitsBehind = updateStatus?.commitsBehind || 0;
  const sameVersion =
    Boolean(currentVersion) && currentVersion === latestVersion;
  const isUpdating = updateStatus?.status === 'updating';
  const titleId = 'whats-new-modal-title';

  useModalAccessibility({
    containerRef: modalRef,
    onClose,
    initialFocusRef: updateButtonRef,
  });

  function handleOverlayClick(e) {
    if (e.target === e.currentTarget) onClose();
  }

  let body;
  if (entries.length > 0) {
    body = (
      <div className="whats-new-sections">
        {renderEntries(entries, latestVersion)}
      </div>
    );
  } else if (commits.length > 0) {
    body = (
      <div className="whats-new-sections">
        {renderCommits(commits, commitsBehind)}
      </div>
    );
  } else {
    body = (
      <p className="whats-new-empty">
        Release notes were not found for this update, but a newer build is
        available.
      </p>
    );
  }

  return (
    <div className="modal-overlay" onClick={handleOverlayClick}>
      <div
        ref={modalRef}
        className="modal modal-whats-new"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <h3 id={titleId}>
          {latestVersion && !sameVersion
            ? `What's new in ${formatVersion(latestVersion)}`
            : "What's new"}
        </h3>

        <p className="whats-new-subtitle">
          {sameVersion
            ? `A newer build of v${currentVersion} is available. Its version number has not changed.`
            : 'A newer Staging build is available.'}
        </p>

        <div className="whats-new-version-row" aria-label="Version details">
          <VersionPill
            label="Current"
            version={currentVersion}
            commit={updateStatus?.currentCommit}
            fallbackLabel="unknown"
          />
          <ArrowRight
            className="whats-new-version-arrow"
            size={14}
            strokeWidth={1.75}
            aria-hidden="true"
          />
          <VersionPill
            label="Available"
            version={latestVersion}
            commit={updateStatus?.latestCommit}
            fallbackLabel="latest"
          />
          {commitsBehind > 0 && (
            <span className="whats-new-version-meta">
              {commitsBehind} new {commitsBehind === 1 ? 'commit' : 'commits'}{' '}
              on <span className="whats-new-branch">origin/main</span>
            </span>
          )}
        </div>

        {body}

        <div className="modal-actions">
          <button className="btn modal-dismiss" type="button" onClick={onClose}>
            Later
          </button>
          <button
            ref={updateButtonRef}
            className="btn btn-primary"
            type="button"
            disabled={isUpdating}
            onClick={onUpdate}
          >
            {isUpdating ? 'Updating…' : 'Update now'}
          </button>
        </div>
      </div>
    </div>
  );
}
