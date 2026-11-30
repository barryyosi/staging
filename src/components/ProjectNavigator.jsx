import { useState, useRef, useCallback, useMemo, memo } from 'react';
import {
  Check,
  GitBranch,
  GitCompare,
  GitPullRequestArrow,
  ChevronDown,
  ExternalLink,
} from 'lucide-react';
import {
  handleMenuButtonKeyDown,
  useMenuKeyboard,
} from '../hooks/useMenuKeyboard';
import { useKeepInWindow } from '../utils/popupPlacement';

const PROJECT_DROPDOWN_ID = 'project-dropdown';
const WORKTREE_DROPDOWN_ID = 'worktree-dropdown';
const COMPARE_DROPDOWN_ID = 'compare-dropdown';
// Above this many branches the compare dropdown gets a filter box.
const COMPARE_FILTER_THRESHOLD = 8;
// A project name this short never gives way, however narrow the bar
const SHORT_PROJECT_NAME = 6;
// How much of the branch name stays when the bar runs short (all of a
// shorter name); the header can take it down to six as a last resort
const BRANCH_FLOOR = 10;

// Leading column shared by every row, so labels line up whether or not the
// row is the current one
function MenuCheck({ checked }) {
  return (
    <span className="nav-dropdown-lead" aria-hidden="true">
      {checked && <Check size={14} strokeWidth={2} />}
    </span>
  );
}

// Projects and worktrees: pick one, the current one checked
function SwitchDropdown({ id, label, triggerRef, options, onSelect, onClose }) {
  const ref = useRef(null);
  const { onKeyDown, close } = useMenuKeyboard({
    menuRef: ref,
    triggerRef,
    onClose,
  });
  useKeepInWindow(ref);

  return (
    <div
      ref={ref}
      id={id}
      className="nav-dropdown"
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      {options.map((option) => (
        <button
          key={option.path}
          className={`nav-dropdown-item${option.current ? ' active' : ''}`}
          role="menuitemradio"
          aria-checked={option.current}
          tabIndex={-1}
          onClick={() => {
            close(true);
            onSelect(option.path);
          }}
          type="button"
        >
          <MenuCheck checked={option.current} />
          <span
            className={`nav-dropdown-item-name${option.isRef ? ' nav-ref' : ''}`}
          >
            {option.name}
          </span>
          {option.hasStagedChanges && (
            <span
              className="nav-dropdown-dot"
              title="Has staged changes"
              aria-label="Has staged changes"
              role="img"
            />
          )}
        </button>
      ))}
    </div>
  );
}

// Branches offered as compare targets: the open request's target first,
// then the suggested base, then the rest of the local branches, then
// remote-tracking ones. The checked-out branch is left out — comparing
// against it is just the staged diff.
function orderCompareBranches(
  branches,
  currentBranch,
  defaultBase,
  pullRequest = null,
) {
  const local = (branches?.local || []).filter((b) => b !== currentBranch);
  const remote = branches?.remote || [];
  const ordered = [];
  const taken = new Set([currentBranch]);
  const push = (name, group, extra = {}) => {
    if (!name || taken.has(name)) return;
    taken.add(name);
    ordered.push({ name, group, ...extra });
  };
  if (pullRequest?.baseRef) {
    push(pullRequest.baseRef, 'request', {
      hint: `#${pullRequest.number}`,
      title: pullRequest.title,
    });
  }
  push(defaultBase, 'suggested');
  for (const name of local) push(name, 'local');
  for (const name of remote) push(name, 'remote');
  return ordered;
}

const capitalize = (s) => s.replace(/^./, (c) => c.toUpperCase());

function compareGroupLabel(group, pullRequest) {
  if (group === 'request') {
    return `Open ${pullRequest?.requestNoun || 'pull request'}`;
  }
  return {
    suggested: 'Suggested',
    local: 'Local branches',
    remote: 'Remote branches',
  }[group];
}

// Consecutive entries of one group, for the role="group" wrappers
function groupEntries(entries) {
  const groups = [];
  for (const entry of entries) {
    const last = groups[groups.length - 1];
    if (last?.group === entry.group) last.entries.push(entry);
    else groups.push({ group: entry.group, entries: [entry] });
  }
  return groups;
}

function CompareDropdown({
  id,
  triggerRef,
  branches,
  currentBranch,
  defaultBase,
  compareBase,
  pullRequest,
  onSelect,
  onClose,
}) {
  const [filter, setFilter] = useState('');
  const popupRef = useRef(null);
  const inputRef = useRef(null);
  const { onKeyDown, close } = useMenuKeyboard({
    menuRef: popupRef,
    triggerRef,
    onClose,
    filterRef: inputRef,
  });
  useKeepInWindow(popupRef);

  const entries = useMemo(
    () =>
      orderCompareBranches(branches, currentBranch, defaultBase, pullRequest),
    [branches, currentBranch, defaultBase, pullRequest],
  );
  const showFilter = entries.length > COMPARE_FILTER_THRESHOLD;
  const visible = useMemo(() => {
    const query = filter.trim().toLowerCase();
    if (!query) return entries;
    return entries.filter((entry) => entry.name.toLowerCase().includes(query));
  }, [entries, filter]);
  const unfetchedNoteId =
    pullRequest && !pullRequest.baseRef ? `${id}-unfetched` : undefined;

  const select = (base) => {
    close(true);
    onSelect(base);
  };

  return (
    <div
      ref={popupRef}
      className="nav-dropdown nav-dropdown-compare"
      onKeyDown={onKeyDown}
    >
      {showFilter && (
        <div className="nav-dropdown-filter">
          <input
            ref={inputRef}
            type="text"
            aria-label="Filter branches"
            aria-controls={id}
            placeholder="Filter branches…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && visible.length === 1) {
                e.preventDefault();
                select(visible[0].name);
              }
            }}
          />
        </div>
      )}
      <div
        id={id}
        className="nav-dropdown-scroll"
        role="menu"
        aria-label="Compare against"
        aria-describedby={unfetchedNoteId}
      >
        <button
          className={`nav-dropdown-item${compareBase ? '' : ' active'}`}
          role="menuitemradio"
          aria-checked={!compareBase}
          tabIndex={-1}
          onClick={() => select(null)}
          type="button"
        >
          <MenuCheck checked={!compareBase} />
          <span className="nav-dropdown-item-name">Staged changes</span>
          <span className="nav-dropdown-item-hint nav-ref">HEAD</span>
        </button>
        {groupEntries(visible).map(({ group, entries: groupItems }) => {
          const heading = compareGroupLabel(group, pullRequest);
          return (
            <div
              key={group}
              className="nav-dropdown-group"
              role="group"
              aria-label={heading}
            >
              <div className="nav-dropdown-group-label" aria-hidden="true">
                {heading}
              </div>
              {groupItems.map((entry) => {
                const active = entry.name === compareBase;
                return (
                  <button
                    key={entry.name}
                    className={`nav-dropdown-item${active ? ' active' : ''}`}
                    role="menuitemradio"
                    aria-checked={active}
                    tabIndex={-1}
                    onClick={() => select(entry.name)}
                    type="button"
                    title={
                      entry.title ? `${entry.name}\n${entry.title}` : entry.name
                    }
                  >
                    <MenuCheck checked={active} />
                    <span className="nav-dropdown-item-name nav-ref">
                      {entry.name}
                    </span>
                    {entry.hint && (
                      <span className="nav-dropdown-item-hint">
                        {entry.hint}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
        {visible.length === 0 && (
          <div className="nav-dropdown-empty">No matching branches</div>
        )}
        {unfetchedNoteId && (
          <div className="nav-dropdown-empty" id={unfetchedNoteId}>
            {capitalize(pullRequest.requestNoun)} #{pullRequest.number} targets{' '}
            {pullRequest.targetBranch}, which is not fetched locally. Run{' '}
            <code>git fetch</code> and reopen this menu.
          </div>
        )}
        {pullRequest?.url && (
          <a
            className="nav-dropdown-item nav-dropdown-link"
            role="menuitem"
            tabIndex={-1}
            href={pullRequest.url}
            target="_blank"
            rel="noreferrer"
            title={pullRequest.title}
            onClick={() => close(true)}
          >
            <span className="nav-dropdown-lead" aria-hidden="true">
              <GitPullRequestArrow size={14} strokeWidth={1.5} />
            </span>
            <span className="nav-dropdown-item-name">
              Open #{pullRequest.number} on {pullRequest.platformLabel}
            </span>
            <ExternalLink
              size={12}
              strokeWidth={1.5}
              className="nav-dropdown-external"
              aria-hidden="true"
            />
          </a>
        )}
      </div>
    </div>
  );
}

// A breadcrumb segment: a menu button when there is a choice to make, plain
// text when there is not
function NavSegment({
  menuId,
  open,
  onToggle,
  buttonRef,
  className = '',
  title,
  children,
}) {
  if (!onToggle) {
    return (
      <span className={`nav-segment nav-segment-static ${className}`}>
        {children}
      </span>
    );
  }
  return (
    <button
      ref={buttonRef}
      className={`nav-segment ${className}`}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? menuId : undefined}
      title={title}
      onClick={onToggle}
      onKeyDown={(event) =>
        handleMenuButtonKeyDown(event, { isOpen: open, onToggle })
      }
      type="button"
    >
      {children}
      <ChevronDown
        size={14}
        strokeWidth={1.5}
        className="nav-caret"
        aria-hidden="true"
      />
    </button>
  );
}

function ProjectNavigator({
  projectName,
  branch,
  projects,
  worktrees,
  gitRoot,
  onSwitchProject,
  branches,
  defaultBase,
  compareBase,
  onChangeCompareBase,
  pullRequest,
  onRefreshPullRequest,
}) {
  // The open dropdown: 'project', 'worktree', 'compare' or null
  const [openMenu, setOpenMenu] = useState(null);
  const projectButtonRef = useRef(null);
  const worktreeButtonRef = useRef(null);
  const compareButtonRef = useRef(null);
  const closeMenu = useCallback(() => setOpenMenu(null), []);
  const toggleMenu = (menu) =>
    setOpenMenu((current) => (current === menu ? null : menu));

  const hasMultipleProjects = projects && projects.length > 1;
  const hasMultipleWorktrees = worktrees && worktrees.length > 1;
  // Nothing to compare against in a single-branch repo, unless a base is
  // already active and needs a way back to the staged view
  const canCompare =
    Boolean(onChangeCompareBase) &&
    (Boolean(compareBase) ||
      orderCompareBranches(branches, branch, defaultBase, pullRequest).length >
        0);
  const comparingRequest = Boolean(
    compareBase && pullRequest && pullRequest.baseRef === compareBase,
  );

  const toggleCompare = () => {
    // Re-detect only when it can change something: the target was not
    // fetched last time, or no request was found yet
    if (openMenu !== 'compare' && !pullRequest?.baseRef) {
      onRefreshPullRequest?.();
    }
    toggleMenu('compare');
  };

  return (
    <nav className="project-nav" aria-label="Project">
      <h1 className="logo">staging</h1>
      <span className="nav-slash" aria-hidden="true">
        /
      </span>

      <div
        className={`nav-segment-wrap nav-segment-wrap-project${(projectName?.length || 0) > SHORT_PROJECT_NAME ? ' can-shrink' : ''}`}
      >
        <NavSegment
          menuId={PROJECT_DROPDOWN_ID}
          open={openMenu === 'project'}
          onToggle={hasMultipleProjects ? () => toggleMenu('project') : null}
          buttonRef={projectButtonRef}
        >
          <span className="nav-segment-label" title={projectName}>
            {projectName}
          </span>
        </NavSegment>
        {openMenu === 'project' && hasMultipleProjects && (
          <SwitchDropdown
            id={PROJECT_DROPDOWN_ID}
            label="Projects"
            triggerRef={projectButtonRef}
            options={projects.map((project) => ({
              ...project,
              current: project.path === gitRoot,
            }))}
            onSelect={onSwitchProject}
            onClose={closeMenu}
          />
        )}
      </div>

      <span className="nav-slash" aria-hidden="true">
        /
      </span>

      <div className="nav-segment-wrap nav-segment-wrap-branch">
        <NavSegment
          menuId={WORKTREE_DROPDOWN_ID}
          open={openMenu === 'worktree'}
          onToggle={hasMultipleWorktrees ? () => toggleMenu('worktree') : null}
          buttonRef={worktreeButtonRef}
        >
          <GitBranch
            size={14}
            strokeWidth={1.5}
            className="nav-segment-icon"
            aria-hidden="true"
          />
          <span
            className="nav-segment-label nav-ref"
            title={branch}
            style={{
              '--label-floor': `${Math.min(branch?.length || 0, BRANCH_FLOOR)}ch`,
            }}
          >
            {branch}
          </span>
        </NavSegment>
        {openMenu === 'worktree' && hasMultipleWorktrees && (
          <SwitchDropdown
            id={WORKTREE_DROPDOWN_ID}
            label="Worktrees"
            triggerRef={worktreeButtonRef}
            options={worktrees.map((wt) => ({
              path: wt.path,
              name: wt.branch,
              isRef: true,
              current: wt.isCurrent,
            }))}
            onSelect={onSwitchProject}
            onClose={closeMenu}
          />
        )}
      </div>

      {canCompare && (
        <div className="nav-segment-wrap nav-segment-wrap-compare">
          <NavSegment
            menuId={COMPARE_DROPDOWN_ID}
            open={openMenu === 'compare'}
            onToggle={toggleCompare}
            buttonRef={compareButtonRef}
            className={`nav-segment-compare${compareBase ? ' is-comparing' : ''}`}
            title={
              comparingRequest
                ? `Reviewing ${pullRequest.requestNoun} #${pullRequest.number}${pullRequest.title ? `: ${pullRequest.title}` : ''} against ${compareBase}`
                : compareBase
                  ? `Showing changes against ${compareBase}`
                  : 'Showing staged changes. Compare against a base branch'
            }
          >
            <GitCompare
              size={14}
              strokeWidth={1.5}
              className="nav-segment-icon"
              aria-hidden="true"
            />
            <span className="nav-segment-label">
              {compareBase ? (
                <>
                  <span className="nav-segment-vs">vs </span>
                  <span className="nav-ref">{compareBase}</span>
                </>
              ) : (
                'Staged'
              )}
            </span>
            {comparingRequest && (
              <span className="nav-segment-badge">#{pullRequest.number}</span>
            )}
          </NavSegment>
          {openMenu === 'compare' && (
            <CompareDropdown
              id={COMPARE_DROPDOWN_ID}
              triggerRef={compareButtonRef}
              branches={branches}
              currentBranch={branch}
              defaultBase={defaultBase}
              compareBase={compareBase}
              pullRequest={pullRequest}
              onSelect={onChangeCompareBase}
              onClose={closeMenu}
            />
          )}
        </div>
      )}
    </nav>
  );
}

export default memo(ProjectNavigator);
