import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const STATUS_MAP = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
};
const GIT_BUFFER_SIZE = 50 * 1024 * 1024;
const DEFAULT_PAGE_SIZE = 40;
const MAX_PAGE_SIZE = 250;
// Diff summaries, keyed by repo and compare base (see summaryCacheKey).
const summaryCache = new Map();
const DEFAULT_BASE_CANDIDATES = ['main', 'master', 'develop', 'trunk'];

function toInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function getDiffFileKey(file) {
  return file.to || file.from || '';
}

function runGit(gitRoot, args) {
  return execFileSync('git', args, {
    cwd: gitRoot,
    encoding: 'utf-8',
    maxBuffer: GIT_BUFFER_SIZE,
  });
}

// Like runGit, but null instead of a throw when git exits non-zero.
function tryGit(gitRoot, args) {
  const result = spawnSync('git', args, {
    cwd: gitRoot,
    encoding: 'utf-8',
    maxBuffer: GIT_BUFFER_SIZE,
  });
  return result.status === 0 ? result.stdout : null;
}

function summaryCacheKey(gitRoot, base) {
  return `${gitRoot}\0${base || ''}`;
}

function invalidateSummaryCache(gitRoot) {
  const prefix = `${gitRoot}\0`;
  for (const key of summaryCache.keys()) {
    if (key.startsWith(prefix)) summaryCache.delete(key);
  }
}

function invalidBase(message) {
  const error = new Error(message);
  error.code = 'INVALID_BASE';
  return error;
}

// The commit the index is compared against. With no base that is HEAD (the
// plain staged diff). With a base branch it is the merge-base of that branch
// and HEAD, so the diff shows everything this branch adds on top of where it
// forked: its commits plus what is staged right now, exactly what would land
// on the base once the staged work is committed.
function resolveCompareBase(gitRoot, base) {
  if (!base) return null;
  if (typeof base !== 'string' || base.startsWith('-')) {
    throw invalidBase(`Invalid base branch "${base}"`);
  }
  if (tryGit(gitRoot, ['check-ref-format', '--branch', base]) === null) {
    throw invalidBase(`Invalid base branch "${base}"`);
  }
  const commit = tryGit(gitRoot, [
    'rev-parse',
    '--verify',
    '--quiet',
    `${base}^{commit}`,
  ]);
  if (commit === null) {
    throw invalidBase(`Base branch "${base}" not found`);
  }
  const mergeBase = tryGit(gitRoot, ['merge-base', commit.trim(), 'HEAD']);
  if (mergeBase === null) {
    throw invalidBase(`"${base}" shares no history with the current branch`);
  }
  return mergeBase.trim();
}

// `git diff --cached [<merge-base>]`: the index against HEAD, or against the
// resolved compare base.
function cachedDiffArgs(mergeBase, ...rest) {
  return ['diff', '--cached', ...(mergeBase ? [mergeBase] : []), ...rest];
}

function parseNameStatusOutput(raw) {
  if (!raw) return [];

  const tokens = raw.split('\0').filter(Boolean);
  const files = [];

  for (let i = 0; i < tokens.length; ) {
    const statusToken = tokens[i++];
    if (!statusToken) continue;

    const statusCode = statusToken.charAt(0);
    let from = null;
    let to = null;

    if (statusCode === 'R' || statusCode === 'C') {
      from = tokens[i++] || null;
      to = tokens[i++] || null;
    } else {
      const path = tokens[i++] || null;
      from = path;
      to = path;
      if (statusCode === 'A') from = null;
      if (statusCode === 'D') to = null;
    }

    files.push({
      from,
      to,
      status: STATUS_MAP[statusCode] || 'modified',
      additions: 0,
      deletions: 0,
    });
  }

  return files;
}

// `git diff --raw -z --no-abbrev` records, one per file:
//   ":<old mode> <new mode> <old blob> <new blob> <status>[score]" NUL <path> NUL
// with a second path after renames and copies. The two blob ids identify
// exactly what the file's diff covers, so together they fingerprint it: the
// UI uses that to tell whether a file changed since a review mark or comment
// was made.
function parseRawDiffOutput(raw) {
  if (!raw) return [];

  const tokens = raw.split('\0');
  const files = [];

  for (let i = 0; i < tokens.length; ) {
    const header = tokens[i++];
    if (!header || !header.startsWith(':')) continue;

    const [, , oldBlob = '', newBlob = '', statusToken = ''] =
      header.split(' ');
    const statusCode = statusToken.charAt(0);
    let from = null;
    let to = null;

    if (statusCode === 'R' || statusCode === 'C') {
      from = tokens[i++] || null;
      to = tokens[i++] || null;
    } else {
      const path = tokens[i++] || null;
      from = statusCode === 'A' ? null : path;
      to = statusCode === 'D' ? null : path;
    }

    files.push({
      from,
      to,
      status: STATUS_MAP[statusCode] || 'modified',
      additions: 0,
      deletions: 0,
      fingerprint: `${oldBlob}:${newBlob}`,
    });
  }

  return files;
}

function getStagedFileEntries(gitRoot, mergeBase = null) {
  const raw = runGit(
    gitRoot,
    cachedDiffArgs(mergeBase, '--raw', '-z', '--no-abbrev'),
  );
  return parseRawDiffOutput(raw);
}

function getUnstagedTrackedFileEntries(gitRoot) {
  const raw = runGit(gitRoot, ['diff', '--name-status', '-z']);
  return parseNameStatusOutput(raw);
}

function parseNumStatOutput(raw) {
  if (!raw) return {};

  const tokens = raw.split('\0');
  const stats = {};

  for (let i = 0; i < tokens.length; ) {
    const entry = tokens[i++];
    if (!entry) continue;

    const [addRaw, delRaw, pathRaw = ''] = entry.split('\t');
    const additions = toInt(addRaw, 0);
    const deletions = toInt(delRaw, 0);
    let filePath = pathRaw;

    // For rename/copy records, git emits "add<TAB>del<TAB>" followed by old/new paths.
    if (!filePath) {
      const from = tokens[i++] || '';
      const to = tokens[i++] || '';
      filePath = to || from;
    }

    if (!filePath) continue;
    stats[filePath] = { additions, deletions };
  }

  return stats;
}

function getFileStats(gitRoot, mergeBase = null) {
  const raw = runGit(gitRoot, cachedDiffArgs(mergeBase, '--numstat', '-z'));
  return parseNumStatOutput(raw);
}

function getUnstagedFileStats(gitRoot) {
  const raw = runGit(gitRoot, ['diff', '--numstat', '-z']);
  return parseNumStatOutput(raw);
}

function getFileStatuses(gitRoot) {
  const statuses = {};
  const files = getStagedFileEntries(gitRoot);
  for (const file of files) {
    const filePath = getDiffFileKey(file);
    if (!filePath) continue;
    statuses[filePath] = file.status;
  }
  return statuses;
}

function parseDiff(rawDiff) {
  const files = [];
  let currentFile = null;
  let currentChunk = null;
  let oldLineNum = 0;
  let newLineNum = 0;

  const lines = rawDiff.split('\n');

  for (const line of lines) {
    // File header — also extract paths as fallback
    if (line.startsWith('diff --git ')) {
      // Parse "diff --git a/path b/path"
      const gitMatch = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
      currentFile = {
        from: gitMatch ? gitMatch[1] : null,
        to: gitMatch ? gitMatch[2] : null,
        status: 'modified',
        additions: 0,
        deletions: 0,
        isBinary: false,
        chunks: [],
      };
      files.push(currentFile);
      currentChunk = null;
      continue;
    }

    if (!currentFile) continue;

    // Binary file
    if (line.startsWith('Binary files ')) {
      currentFile.isBinary = true;
      continue;
    }

    // Rename from/to
    if (line.startsWith('rename from ')) {
      currentFile.from = line.slice(12);
      currentFile.status = 'renamed';
      continue;
    }
    if (line.startsWith('rename to ')) {
      currentFile.to = line.slice(10);
      continue;
    }

    // Old file path
    if (line.startsWith('--- ')) {
      const p = line.slice(4);
      currentFile.from = p === '/dev/null' ? null : p.replace(/^a\//, '');
      if (p === '/dev/null') currentFile.status = 'added';
      continue;
    }

    // New file path
    if (line.startsWith('+++ ')) {
      const p = line.slice(4);
      currentFile.to = p === '/dev/null' ? null : p.replace(/^b\//, '');
      if (p === '/dev/null') currentFile.status = 'deleted';
      continue;
    }

    // Hunk header
    const hunkMatch = line.match(
      /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/,
    );
    if (hunkMatch) {
      oldLineNum = parseInt(hunkMatch[1], 10);
      newLineNum = parseInt(hunkMatch[3], 10);
      currentChunk = {
        header: line,
        oldStart: oldLineNum,
        oldLines: parseInt(hunkMatch[2] || '1', 10),
        newStart: newLineNum,
        newLines: parseInt(hunkMatch[4] || '1', 10),
        context: hunkMatch[5].trim(),
        changes: [],
      };
      currentFile.chunks.push(currentChunk);
      continue;
    }

    // Skip non-chunk lines (index, mode, similarity, etc.)
    if (!currentChunk) continue;

    // Context line
    if (line.startsWith(' ')) {
      currentChunk.changes.push({
        type: 'context',
        ln1: oldLineNum,
        ln2: newLineNum,
        content: line.slice(1),
      });
      oldLineNum++;
      newLineNum++;
      continue;
    }

    // Deletion
    if (line.startsWith('-')) {
      currentChunk.changes.push({
        type: 'del',
        ln: oldLineNum,
        content: line.slice(1),
      });
      oldLineNum++;
      currentFile.deletions++;
      continue;
    }

    // Addition
    if (line.startsWith('+')) {
      currentChunk.changes.push({
        type: 'add',
        ln: newLineNum,
        content: line.slice(1),
      });
      newLineNum++;
      currentFile.additions++;
      continue;
    }

    // "No newline at end of file" marker — skip
    if (line.startsWith('\\')) {
      continue;
    }
  }

  return { files };
}

function mergeSummaryIntoParsedFiles(parsedFiles, summaryFiles) {
  const parsedByPath = new Map();
  for (const parsedFile of parsedFiles) {
    const filePath = getDiffFileKey(parsedFile);
    if (!filePath) continue;
    parsedByPath.set(filePath, parsedFile);
  }

  return summaryFiles.map((summaryFile) => {
    const filePath = getDiffFileKey(summaryFile);
    const parsedFile = filePath ? parsedByPath.get(filePath) : null;

    if (!parsedFile) {
      return {
        ...summaryFile,
        isBinary: false,
        chunks: [],
      };
    }

    return {
      ...parsedFile,
      status: summaryFile.status,
      additions: summaryFile.additions,
      deletions: summaryFile.deletions,
    };
  });
}

function buildStagedDiffSummary(gitRoot, base) {
  const mergeBase = resolveCompareBase(gitRoot, base);
  const files = getStagedFileEntries(gitRoot, mergeBase);
  const statsByPath = getFileStats(gitRoot, mergeBase);

  let totalAdditions = 0;
  let totalDeletions = 0;

  for (const file of files) {
    const filePath = getDiffFileKey(file);
    const stats = filePath ? statsByPath[filePath] : null;
    file.additions = stats ? stats.additions : 0;
    file.deletions = stats ? stats.deletions : 0;
    totalAdditions += file.additions;
    totalDeletions += file.deletions;
  }

  return {
    base: base || null,
    mergeBase,
    files,
    totalFiles: files.length,
    totalAdditions,
    totalDeletions,
  };
}

function getUntrackedFiles(gitRoot) {
  const raw = runGit(gitRoot, [
    'ls-files',
    '--others',
    '--exclude-standard',
    '-z',
  ]);
  if (!raw) return [];
  return raw.split('\0').filter(Boolean);
}

function getUnstagedFiles(gitRoot) {
  const stagedPaths = new Set(
    getStagedFileEntries(gitRoot).map(getDiffFileKey).filter(Boolean),
  );
  const unstagedByPath = new Map();
  const unstagedTrackedFiles = getUnstagedTrackedFileEntries(gitRoot);
  const statsByPath = getUnstagedFileStats(gitRoot);

  for (const file of unstagedTrackedFiles) {
    const filePath = getDiffFileKey(file);
    if (!filePath || stagedPaths.has(filePath)) continue;
    const stats = statsByPath[filePath];
    unstagedByPath.set(filePath, {
      ...file,
      additions: stats ? stats.additions : 0,
      deletions: stats ? stats.deletions : 0,
    });
  }

  for (const filePath of getUntrackedFiles(gitRoot)) {
    if (
      !filePath ||
      stagedPaths.has(filePath) ||
      unstagedByPath.has(filePath)
    ) {
      continue;
    }
    unstagedByPath.set(filePath, {
      from: null,
      to: filePath,
      status: 'added',
      additions: 0,
      deletions: 0,
    });
  }

  return Array.from(unstagedByPath.values()).sort((a, b) => {
    const pathA = getDiffFileKey(a);
    const pathB = getDiffFileKey(b);
    return pathA.localeCompare(pathB);
  });
}

function getUnstagedDiffForStagedFiles(gitRoot, filePaths, contextLines = 3) {
  if (!filePaths || filePaths.length === 0) return [];
  try {
    const rawDiff = runGit(gitRoot, [
      'diff',
      `--unified=${contextLines}`,
      '--no-color',
      '--',
      ...filePaths,
    ]);
    return parseDiff(rawDiff).files;
  } catch {
    return [];
  }
}

function getStagedDiffSummary(gitRoot, { refresh = false, base = null } = {}) {
  const key = summaryCacheKey(gitRoot, base);
  if (!refresh) {
    const cachedSummary = summaryCache.get(key);
    if (cachedSummary) return cachedSummary;
  }

  const summary = buildStagedDiffSummary(gitRoot, base);
  summaryCache.set(key, summary);
  return summary;
}

function getStagedDiffPage(
  gitRoot,
  { contextLines = 3, offset = 0, limit = DEFAULT_PAGE_SIZE, base = null } = {},
) {
  const summary = getStagedDiffSummary(gitRoot, { base });
  const { mergeBase } = summary;
  const safeOffset = Math.max(0, toInt(offset, 0));
  const safeLimit = Math.max(
    1,
    Math.min(MAX_PAGE_SIZE, toInt(limit, DEFAULT_PAGE_SIZE)),
  );
  const summaryFiles = summary.files.slice(safeOffset, safeOffset + safeLimit);

  let parsedFiles = [];
  const pagePaths = summaryFiles.map(getDiffFileKey).filter(Boolean);
  if (pagePaths.length > 0) {
    try {
      const rawDiff = runGit(
        gitRoot,
        cachedDiffArgs(
          mergeBase,
          `--unified=${contextLines}`,
          '--no-color',
          '--',
          ...pagePaths,
        ),
      );
      parsedFiles = parseDiff(rawDiff).files;
    } catch {
      // If git diff fails (e.g., file no longer exists), try to get diffs individually
      for (const filePath of pagePaths) {
        try {
          const singleDiff = runGit(
            gitRoot,
            cachedDiffArgs(
              mergeBase,
              `--unified=${contextLines}`,
              '--no-color',
              '--',
              filePath,
            ),
          );
          const parsed = parseDiff(singleDiff).files;
          parsedFiles.push(...parsed);
        } catch {
          // Skip files that cause errors
          console.warn(`Skipping file with error: ${filePath}`);
        }
      }
    }
  }

  const files = mergeSummaryIntoParsedFiles(parsedFiles, summaryFiles);
  attachTotalLines(gitRoot, files);
  const nextOffset = safeOffset + summaryFiles.length;

  return {
    base: summary.base,
    mergeBase,
    files,
    totalFiles: summary.totalFiles,
    totalAdditions: summary.totalAdditions,
    totalDeletions: summary.totalDeletions,
    offset: safeOffset,
    limit: safeLimit,
    nextOffset,
    hasMore: nextOffset < summary.totalFiles,
  };
}

function getStagedDiff(gitRoot, contextLines = 3, base = null) {
  const summary = getStagedDiffSummary(gitRoot, { base });
  const { mergeBase } = summary;
  if (summary.files.length === 0) {
    return { base: summary.base, mergeBase, files: [] };
  }

  let parsedFiles = [];
  try {
    const rawDiff = runGit(
      gitRoot,
      cachedDiffArgs(mergeBase, `--unified=${contextLines}`, '--no-color'),
    );
    const parsed = parseDiff(rawDiff);
    parsedFiles = parsed.files;
  } catch {
    // If git diff fails, try to get diffs for each file individually
    const allPaths = summary.files.map(getDiffFileKey).filter(Boolean);
    for (const filePath of allPaths) {
      try {
        const singleDiff = runGit(
          gitRoot,
          cachedDiffArgs(
            mergeBase,
            `--unified=${contextLines}`,
            '--no-color',
            '--',
            filePath,
          ),
        );
        const parsed = parseDiff(singleDiff).files;
        parsedFiles.push(...parsed);
      } catch {
        // Skip files that cause errors
        console.warn(`Skipping file with error: ${filePath}`);
      }
    }
  }

  const files = mergeSummaryIntoParsedFiles(parsedFiles, summary.files);
  attachTotalLines(gitRoot, files);

  return { base: summary.base, mergeBase, files };
}

function commitChanges(gitRoot, message) {
  const result = spawnSync('git', ['commit', '-m', message], {
    cwd: gitRoot,
    encoding: 'utf-8',
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || 'Failed to commit changes');
  }
  invalidateSummaryCache(gitRoot);
  return result.stdout;
}

function clearSummaryCache() {
  summaryCache.clear();
}

function getCurrentBranch(gitRoot) {
  return runGit(gitRoot, ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
}

// Branch names under a ref prefix, skipping symbolic refs like
// `refs/remotes/origin/HEAD` (a pointer at the remote's default branch, not a
// branch itself).
function listRefNames(gitRoot, prefix) {
  const raw = tryGit(gitRoot, [
    'for-each-ref',
    '--format=%(refname)%09%(symref)',
    prefix,
  ]);
  if (!raw) return [];
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => line.split('\t'))
    .filter(([, symref]) => !symref)
    .map(([refname]) => refname.slice(prefix.length + 1));
}

// Local and remote-tracking branches a diff can be compared against.
function listBranches(gitRoot) {
  return {
    local: listRefNames(gitRoot, 'refs/heads'),
    remote: listRefNames(gitRoot, 'refs/remotes'),
  };
}

function refExists(gitRoot, ref) {
  return tryGit(gitRoot, ['rev-parse', '--verify', '--quiet', ref]) !== null;
}

function branchExists(gitRoot, name) {
  return refExists(gitRoot, `refs/heads/${name}`);
}

// The remote a branch pushes to (`branch.<name>.remote`), else origin.
function getBranchRemote(gitRoot, branch) {
  const remote = tryGit(gitRoot, [
    'config',
    '--get',
    `branch.${branch}.remote`,
  ]);
  return remote?.trim() || 'origin';
}

// A branch name as a platform reports it (say, a pull request's target)
// resolved to something `git diff` can use here: the remote-tracking ref
// when it exists, since that is what the platform compares against, else
// the local branch of that name, else null when neither has been fetched.
function resolveBranchRef(gitRoot, name, remote = 'origin') {
  if (!name) return null;
  if (refExists(gitRoot, `refs/remotes/${remote}/${name}`)) {
    return `${remote}/${name}`;
  }
  return branchExists(gitRoot, name) ? name : null;
}

// The branch this one most likely targets: the remote's default branch
// (preferring the local branch of the same name when there is one), else the
// first conventional name that exists locally.
function detectDefaultBaseBranch(gitRoot) {
  const originHead = tryGit(gitRoot, [
    'symbolic-ref',
    '--short',
    '--quiet',
    'refs/remotes/origin/HEAD',
  ]);
  if (originHead) {
    const remoteName = originHead.trim();
    const localName = remoteName.replace(/^origin\//, '');
    return branchExists(gitRoot, localName) ? localName : remoteName;
  }
  return (
    DEFAULT_BASE_CANDIDATES.find((name) => branchExists(gitRoot, name)) || null
  );
}

function discoverSiblingProjects(gitRoot) {
  const parentDir = path.dirname(gitRoot);
  let entries;
  try {
    entries = fs.readdirSync(parentDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const projects = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const entryPath = path.join(parentDir, entry.name);
    const gitDir = path.join(entryPath, '.git');
    if (!fs.existsSync(gitDir)) continue;

    // Verify it's a valid git repo (has at least one commit)
    try {
      execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
        cwd: entryPath,
        stdio: 'ignore',
      });
    } catch {
      continue;
    }

    let hasStagedChanges = false;
    try {
      execFileSync('git', ['diff', '--cached', '--quiet'], {
        cwd: entryPath,
        encoding: 'utf-8',
      });
    } catch {
      hasStagedChanges = true;
    }

    projects.push({ name: entry.name, path: entryPath, hasStagedChanges });
  }

  return projects;
}

function listWorktrees(gitRoot) {
  let raw;
  try {
    raw = runGit(gitRoot, ['worktree', 'list', '--porcelain']);
  } catch {
    return [];
  }

  const worktrees = [];
  let current = {};

  for (const line of raw.split('\n')) {
    if (line.startsWith('worktree ')) {
      current = { path: line.slice(9) };
    } else if (line.startsWith('branch refs/heads/')) {
      current.branch = line.slice(18);
    } else if (line === '') {
      if (current.path) {
        current.isCurrent =
          path.resolve(current.path) === path.resolve(gitRoot);
        current.branch = current.branch || 'HEAD (detached)';
        worktrees.push(current);
      }
      current = {};
    }
  }

  if (current.path) {
    current.isCurrent = path.resolve(current.path) === path.resolve(gitRoot);
    current.branch = current.branch || 'HEAD (detached)';
    worktrees.push(current);
  }

  return worktrees;
}

function getTrackedFiles(gitRoot) {
  const raw = runGit(gitRoot, ['ls-files', '-z']);
  if (!raw) return [];
  return raw.split('\0').filter(Boolean);
}

function buildHunkPatch(gitRoot, filePath, chunkIndex, expectedOldStart) {
  const rawDiff = runGit(gitRoot, [
    'diff',
    '--cached',
    '--no-color',
    '--',
    filePath,
  ]);
  const parsed = parseDiff(rawDiff);

  const file = parsed.files.find((f) => (f.to || f.from) === filePath);
  if (!file) throw new Error(`File "${filePath}" not found in staged diff`);

  // The staged diff's old side is HEAD, so a hunk's oldStart stays put when
  // other hunks of the file are unstaged; its index does not. The index is
  // tried first, then the hunk is found by its oldStart, so a second action
  // sent before the page caught up with the first still lands on its hunk.
  const chunk =
    file.chunks[chunkIndex]?.oldStart === expectedOldStart
      ? file.chunks[chunkIndex]
      : file.chunks.find((c) => c.oldStart === expectedOldStart);
  if (!chunk) {
    throw new Error(
      `Stale diff: no staged hunk starts at line ${expectedOldStart} any more. Please refresh.`,
    );
  }

  const fromPath = file.from ? `a/${file.from}` : '/dev/null';
  const toPath = file.to ? `b/${file.to}` : '/dev/null';

  const lines = [`--- ${fromPath}`, `+++ ${toPath}`, chunk.header];

  for (const change of chunk.changes) {
    if (change.type === 'add') lines.push(`+${change.content}`);
    else if (change.type === 'del') lines.push(`-${change.content}`);
    else lines.push(` ${change.content}`);
  }

  lines.push('');
  return lines.join('\n');
}

function buildUnstagedHunkPatch(
  gitRoot,
  filePath,
  chunkIndex,
  expectedOldStart,
  expectedNewStart,
) {
  const rawDiff = runGit(gitRoot, ['diff', '--no-color', '--', filePath]);
  const parsed = parseDiff(rawDiff);

  const file = parsed.files.find((f) => (f.to || f.from) === filePath);
  if (!file) throw new Error(`File "${filePath}" not found in unstaged diff`);

  // The unstaged diff's new side is the working tree, which staging a hunk
  // does not touch, so a hunk's newStart stays put while its index and
  // oldStart move: the hunk is found by its newStart (at its index first),
  // so a second Stage sent before the page caught up with the first lands
  // on its own hunk, never on another that moved into its old place.
  const atIndex = file.chunks[chunkIndex];
  let chunk;
  if (expectedNewStart == null) {
    chunk = atIndex?.oldStart === expectedOldStart ? atIndex : null;
  } else {
    chunk =
      atIndex?.newStart === expectedNewStart
        ? atIndex
        : file.chunks.find((c) => c.newStart === expectedNewStart);
  }
  if (!chunk) {
    throw new Error(
      `Stale diff: that unstaged hunk is not there any more. Please refresh.`,
    );
  }

  const fromPath = file.from ? `a/${file.from}` : '/dev/null';
  const toPath = file.to ? `b/${file.to}` : '/dev/null';

  const lines = [`--- ${fromPath}`, `+++ ${toPath}`, chunk.header];

  for (const change of chunk.changes) {
    if (change.type === 'add') lines.push(`+${change.content}`);
    else if (change.type === 'del') lines.push(`-${change.content}`);
    else lines.push(` ${change.content}`);
  }

  lines.push('');
  return lines.join('\n');
}

function stageHunk(gitRoot, filePath, chunkIndex, oldStart, newStart) {
  const patch = buildUnstagedHunkPatch(
    gitRoot,
    filePath,
    chunkIndex,
    oldStart,
    newStart,
  );
  const result = spawnSync('git', ['apply', '--cached'], {
    cwd: gitRoot,
    input: patch,
    encoding: 'utf-8',
  });

  if (result.status !== 0) {
    throw new Error(result.stderr || 'Failed to stage hunk');
  }

  invalidateSummaryCache(gitRoot);
}

function unstageHunk(gitRoot, filePath, chunkIndex, oldStart) {
  const patch = buildHunkPatch(gitRoot, filePath, chunkIndex, oldStart);
  const result = spawnSync('git', ['apply', '--cached', '--reverse'], {
    cwd: gitRoot,
    input: patch,
    encoding: 'utf-8',
  });

  if (result.status !== 0) {
    throw new Error(result.stderr || 'Failed to unstage hunk');
  }

  invalidateSummaryCache(gitRoot);
}

function revertHunk(gitRoot, filePath, chunkIndex, oldStart) {
  const patch = buildHunkPatch(gitRoot, filePath, chunkIndex, oldStart);

  // First unstage from index
  const unstageResult = spawnSync('git', ['apply', '--cached', '--reverse'], {
    cwd: gitRoot,
    input: patch,
    encoding: 'utf-8',
  });
  if (unstageResult.status !== 0) {
    throw new Error(unstageResult.stderr || 'Failed to unstage hunk');
  }

  // Then discard from working tree
  const revertResult = spawnSync('git', ['apply', '--reverse'], {
    cwd: gitRoot,
    input: patch,
    encoding: 'utf-8',
  });
  if (revertResult.status !== 0) {
    throw new Error(
      revertResult.stderr || 'Failed to revert hunk from working tree',
    );
  }

  invalidateSummaryCache(gitRoot);
}

function unstageFile(gitRoot, filePath) {
  const result = spawnSync('git', ['reset', 'HEAD', '--', filePath], {
    cwd: gitRoot,
    encoding: 'utf-8',
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || 'Failed to unstage file');
  }
  invalidateSummaryCache(gitRoot);
}

function stageFile(gitRoot, filePath, fromPath = null) {
  if (!filePath) {
    throw new Error('filePath is required');
  }

  const pathArgs = [];
  if (fromPath && fromPath !== filePath) {
    pathArgs.push(fromPath);
  }
  pathArgs.push(filePath);

  const result = spawnSync('git', ['add', '-A', '--', ...pathArgs], {
    cwd: gitRoot,
    encoding: 'utf-8',
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || 'Failed to stage file');
  }

  invalidateSummaryCache(gitRoot);
}

function revertFile(gitRoot, filePath) {
  // First unstage
  unstageFile(gitRoot, filePath);
  // Then discard working tree changes
  const result = spawnSync('git', ['checkout', 'HEAD', '--', filePath], {
    cwd: gitRoot,
    encoding: 'utf-8',
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || 'Failed to revert file');
  }
}

// Whether the working tree copy differs from the index (`git diff` exits 1
// when it does; any other failure is treated as dirty, the safe answer)
function hasUnstagedChanges(gitRoot, filePath) {
  const result = spawnSync('git', ['diff', '--quiet', '--', filePath], {
    cwd: gitRoot,
  });
  return result.status !== 0;
}

function getWorkingTreeFileContent(gitRoot, filePath) {
  return fs.readFileSync(path.join(gitRoot, filePath), 'utf-8');
}

function writeWorkingTreeFile(gitRoot, filePath, content) {
  fs.writeFileSync(path.join(gitRoot, filePath), content, 'utf-8');
}

function getStagedFileContent(gitRoot, filePath) {
  return runGit(gitRoot, ['show', `:${filePath}`]);
}

// Replaces what the index holds for a file: writes the working tree copy and
// stages it. Refuses when the working tree already differs from the index,
// because the write would silently drop those unstaged changes.
function writeStagedFile(gitRoot, filePath, content) {
  const staged = getStagedFileContent(gitRoot, filePath);
  // Git decides what counts as dirty: a byte comparison of the two copies
  // would misfire under autocrlf or a clean/smudge filter, where a clean
  // checkout still reads differently from `git show :path`. A file deleted
  // from the working tree has nothing there to lose.
  const onDisk = fs.existsSync(path.join(gitRoot, filePath));
  if (onDisk && hasUnstagedChanges(gitRoot, filePath)) {
    const err = new Error(
      'The working tree copy has unstaged changes; stage or discard them first',
    );
    err.code = 'UNSTAGED_CHANGES';
    throw err;
  }
  if (content === staged) return { changed: false };
  writeWorkingTreeFile(gitRoot, filePath, content);
  stageFile(gitRoot, filePath);
  return { changed: true };
}

function getStagedFileBuffer(gitRoot, filePath) {
  return execFileSync('git', ['show', `:${filePath}`], {
    cwd: gitRoot,
    maxBuffer: GIT_BUFFER_SIZE,
  });
}

function countFileLines(content) {
  if (!content) return 0;
  const lines = content.split('\n');
  return lines.length > 0 && lines[lines.length - 1] === ''
    ? lines.length - 1
    : lines.length;
}

function attachTotalLines(gitRoot, files) {
  for (const file of files) {
    if (file.to && !file.isBinary) {
      try {
        const content = getStagedFileContent(gitRoot, file.to);
        file.totalNewLines = countFileLines(content);
      } catch {
        // File not in index (shouldn't happen for staged diffs)
      }
    }
  }
}

function readPackageVersion(rawPackageJson) {
  if (!rawPackageJson) return null;

  try {
    const parsed = JSON.parse(rawPackageJson);
    return typeof parsed.version === 'string' ? parsed.version : null;
  } catch {
    return null;
  }
}

function getLocalPackageVersion(stagingRoot) {
  try {
    const packageJsonPath = path.join(stagingRoot, 'package.json');
    return readPackageVersion(fs.readFileSync(packageJsonPath, 'utf-8'));
  } catch {
    return null;
  }
}

function getGitFileAtRef(stagingRoot, ref, filePath) {
  try {
    return execFileSync('git', ['show', `${ref}:${filePath}`], {
      cwd: stagingRoot,
      encoding: 'utf-8',
      maxBuffer: GIT_BUFFER_SIZE,
    });
  } catch {
    return '';
  }
}

function normalizeChangelogSection(label) {
  const normalized = label.trim().toLowerCase();
  if (normalized.startsWith('feature')) return 'features';
  if (
    normalized === 'fix' ||
    normalized === 'fixes' ||
    normalized.includes('bug')
  ) {
    return 'fixes';
  }
  return 'notes';
}

function parseChangelogEntry(title, rawBody) {
  const entry = {
    title,
    version: title.match(/\b\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b/)?.[0] || null,
    date: title.match(/\b\d{4}-\d{2}-\d{2}\b/)?.[0] || null,
    features: [],
    fixes: [],
    notes: [],
  };

  let currentSection = 'notes';

  for (const rawLine of rawBody.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const sectionMatch = line.match(/^###\s+(.+)$/);
    if (sectionMatch) {
      currentSection = normalizeChangelogSection(sectionMatch[1]);
      continue;
    }

    const bulletMatch =
      line.match(/^[-*]\s+(.+)$/) || line.match(/^\d+\.\s+(.+)$/);
    entry[currentSection].push((bulletMatch?.[1] || line).trim());
  }

  return entry;
}

// Every `## <title>` section of CHANGELOG.md, in file order (newest first).
function parseChangelogEntries(markdown) {
  if (!markdown) return [];

  return markdown
    .split(/^##\s+/m)
    .slice(1)
    .map((section) => {
      const newline = section.indexOf('\n');
      const title = (
        newline === -1 ? section : section.slice(0, newline)
      ).trim();
      const body = newline === -1 ? '' : section.slice(newline + 1);
      return parseChangelogEntry(title, body);
    });
}

function compareVersions(a, b) {
  const parse = (version) => {
    const [base, ...prerelease] = String(version).split('-');
    return {
      parts: base.split('.').map((part) => parseInt(part, 10) || 0),
      prerelease: prerelease.join('-'),
    };
  };
  const left = parse(a);
  const right = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (left.parts[i] || 0) - (right.parts[i] || 0);
    if (diff !== 0) return diff;
  }
  // A release outranks any prerelease of the same version.
  if (left.prerelease === right.prerelease) return 0;
  if (!left.prerelease) return 1;
  if (!right.prerelease) return -1;
  return left.prerelease.localeCompare(right.prerelease, undefined, {
    numeric: true,
  });
}

function hasChangelogItems(entry) {
  return entry.features.length + entry.fixes.length + entry.notes.length > 0;
}

// The entries above the first release at or below `currentVersion`: the part
// of a changelog a user on that version has not necessarily seen.
function entriesAbove(entries, currentVersion) {
  if (!currentVersion) return entries;
  const cutoff = entries.findIndex(
    (entry) =>
      entry.version && compareVersions(entry.version, currentVersion) <= 0,
  );
  return cutoff === -1 ? entries : entries.slice(0, cutoff);
}

function collectChangelogItems(entries) {
  const items = new Set();
  for (const entry of entries) {
    for (const item of [...entry.features, ...entry.fixes, ...entry.notes]) {
      items.add(item);
    }
  }
  return items;
}

// The remote entries a user on `currentVersion` has not seen, minus the items
// their own changelog already lists above the same cutoff (an "Unreleased"
// section they already have, or bullets that since moved from it under a
// release heading).
function selectChangelogSince(remoteEntries, localEntries, currentVersion) {
  const seen = collectChangelogItems(
    entriesAbove(localEntries, currentVersion),
  );
  const isNew = (item) => !seen.has(item);

  return entriesAbove(remoteEntries, currentVersion)
    .map((entry) => ({
      ...entry,
      features: entry.features.filter(isNew),
      fixes: entry.fixes.filter(isNew),
      notes: entry.notes.filter(isNew),
    }))
    .filter(hasChangelogItems);
}

// The version and commit of the checkout at `stagingRoot` right now. The
// server snapshots this at startup so "current" always means the code that
// is actually running, not whatever a later pull left on disk.
function getBuildInfo(stagingRoot) {
  const version = getLocalPackageVersion(stagingRoot);
  try {
    const toplevel = runGit(stagingRoot, ['rev-parse', '--show-toplevel']);
    if (fs.realpathSync(toplevel.trim()) !== fs.realpathSync(stagingRoot)) {
      // Not a checkout of Staging itself (say, installed inside another
      // project's repo): git would be answering for the enclosing project,
      // and there is nothing here to self-update.
      return { version, commit: null };
    }
    return {
      version,
      commit: runGit(stagingRoot, ['rev-parse', 'HEAD']).trim(),
    };
  } catch {
    return { version, commit: null };
  }
}

function isAncestor(stagingRoot, commit, ref) {
  const result = spawnSync(
    'git',
    ['merge-base', '--is-ancestor', commit, ref],
    { cwd: stagingRoot, encoding: 'utf-8' },
  );
  return result.status === 0;
}

function countCommits(stagingRoot, args) {
  return (
    parseInt(runGit(stagingRoot, ['rev-list', '--count', ...args]), 10) || 0
  );
}

function listNewCommits(stagingRoot, range) {
  const output = runGit(stagingRoot, [
    'log',
    '--no-merges',
    '--format=%h%x09%s',
    '-n',
    '25',
    range,
  ]).trim();
  if (!output) return [];
  return output.split('\n').map((line) => {
    const [sha, ...subject] = line.split('\t');
    return { sha, subject: subject.join('\t') };
  });
}

function checkForUpdates(stagingRoot, running = getBuildInfo(stagingRoot)) {
  const currentVersion = running.version;
  const currentCommit = running.commit;
  const unknown = { status: 'unknown', currentVersion, currentCommit };
  if (!currentCommit) return unknown;

  // Needs no network: a checkout that moved onto published history under
  // this process (an update was pulled but the server never restarted) has
  // newer code on disk than is running, and only a restart can apply it.
  // Local work committed on top of the running build is not that.
  try {
    const head = runGit(stagingRoot, ['rev-parse', 'HEAD']).trim();
    if (
      head !== currentCommit &&
      isAncestor(stagingRoot, head, 'origin/main')
    ) {
      return {
        status: 'restart-needed',
        currentVersion,
        currentCommit,
        latestVersion: getLocalPackageVersion(stagingRoot),
        latestCommit: head,
      };
    }
  } catch {
    return unknown;
  }

  try {
    const fetch = spawnSync('git', ['fetch', 'origin', 'main', '--quiet'], {
      cwd: stagingRoot,
      encoding: 'utf-8',
      timeout: 10_000,
    });
    if (fetch.status !== 0 || fetch.error) return unknown;
  } catch {
    return unknown;
  }

  try {
    if (countCommits(stagingRoot, ['HEAD..origin/main']) === 0) {
      return {
        status: 'up-to-date',
        currentVersion,
        currentCommit,
        latestVersion: currentVersion,
        latestCommit: currentCommit,
      };
    }

    const remoteEntries = parseChangelogEntries(
      getGitFileAtRef(stagingRoot, 'origin/main', 'CHANGELOG.md'),
    );
    const localEntries = parseChangelogEntries(
      getGitFileAtRef(stagingRoot, 'HEAD', 'CHANGELOG.md'),
    );
    const latestVersion =
      readPackageVersion(
        getGitFileAtRef(stagingRoot, 'origin/main', 'package.json'),
      ) ||
      remoteEntries.find((entry) => entry.version)?.version ||
      null;

    return {
      status: 'update-available',
      currentVersion,
      currentCommit,
      latestVersion,
      latestCommit: runGit(stagingRoot, ['rev-parse', 'origin/main']).trim(),
      // Counted the same way the list below is built, so the two agree.
      commitsBehind: countCommits(stagingRoot, [
        '--no-merges',
        'HEAD..origin/main',
      ]),
      changelogEntries: selectChangelogSince(
        remoteEntries,
        localEntries,
        currentVersion,
      ),
      commits: listNewCommits(stagingRoot, 'HEAD..origin/main'),
    };
  } catch {
    return unknown;
  }
}

function performUpdate(stagingRoot) {
  const pull = spawnSync('git', ['pull', 'origin', 'main'], {
    cwd: stagingRoot,
    encoding: 'utf-8',
    timeout: 30_000,
  });
  if (pull.status !== 0) {
    throw new Error(pull.stderr || 'git pull failed');
  }

  const install = spawnSync('npm', ['install', '--no-audit', '--no-fund'], {
    cwd: stagingRoot,
    encoding: 'utf-8',
    timeout: 60_000,
  });
  if (install.status !== 0) {
    throw new Error(install.stderr || 'npm install failed');
  }

  const build = spawnSync('npm', ['run', 'build'], {
    cwd: stagingRoot,
    encoding: 'utf-8',
    timeout: 60_000,
  });
  if (build.status !== 0) {
    throw new Error(build.stderr || 'npm run build failed');
  }
}

function unstageAll(gitRoot) {
  const result = spawnSync('git', ['reset', 'HEAD'], {
    cwd: gitRoot,
    encoding: 'utf-8',
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || 'Failed to unstage all');
  }
  invalidateSummaryCache(gitRoot);
}

function getRemoteUrl(gitRoot, remote = 'origin') {
  return (
    tryGit(gitRoot, ['config', '--get', `remote.${remote}.url`])?.trim() || ''
  );
}

function pushChanges(gitRoot) {
  const result = spawnSync('git', ['push'], {
    cwd: gitRoot,
    encoding: 'utf-8',
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || 'Failed to push changes');
  }
  return result.stdout;
}

export {
  getStagedDiff,
  getStagedDiffPage,
  getStagedDiffSummary,
  parseDiff,
  getFileStatuses,
  commitChanges,
  clearSummaryCache,
  getCurrentBranch,
  listBranches,
  detectDefaultBaseBranch,
  getBranchRemote,
  resolveBranchRef,
  discoverSiblingProjects,
  listWorktrees,
  getTrackedFiles,
  getUnstagedFiles,
  getUnstagedDiffForStagedFiles,
  unstageHunk,
  revertHunk,
  stageHunk,
  stageFile,
  unstageFile,
  revertFile,
  unstageAll,
  getStagedFileContent,
  getStagedFileBuffer,
  getWorkingTreeFileContent,
  writeWorkingTreeFile,
  writeStagedFile,
  getRemoteUrl,
  pushChanges,
  getBuildInfo,
  checkForUpdates,
  performUpdate,
};
