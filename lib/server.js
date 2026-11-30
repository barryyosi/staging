import fs from 'node:fs';
import path from 'node:path';
import { exec, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { loadPreferences, savePreferences } from './config.js';
import { loadReviewState, saveReviewState } from './review-state.js';
import {
  PROVIDERS,
  findOpenPullRequest,
  clearPullRequestCache,
} from './pull-requests.js';
import {
  getStagedDiff,
  getStagedDiffPage,
  getStagedDiffSummary,
  commitChanges,
  clearSummaryCache,
  getCurrentBranch,
  listBranches,
  detectDefaultBaseBranch,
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
  writeStagedFile,
  getRemoteUrl,
  pushChanges,
  getBuildInfo,
  checkForUpdates,
  performUpdate,
} from './git.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseIntQuery(value, fallback) {
  const parsed = Number.parseInt(value || '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

// The `base` query of /api/diff: a branch to compare against, or null for
// the plain staged diff.
function parseBaseQuery(value) {
  const base = (value || '').trim();
  return base ? base : null;
}

function describeProject(gitRoot) {
  return {
    projectName: path.basename(gitRoot),
    branch: getCurrentBranch(gitRoot),
    gitRoot,
    projects: discoverSiblingProjects(gitRoot),
    worktrees: listWorktrees(gitRoot),
    remoteUrl: getRemoteUrl(gitRoot),
    branches: listBranches(gitRoot),
    defaultBase: detectDefaultBaseBranch(gitRoot),
  };
}

// Replaces the appearance placeholder in index.html with the saved settings.
// `<` is escaped so no saved value can close the script element.
export function injectAppearance(html, appearance) {
  const json = JSON.stringify(appearance ?? null).replace(/</g, '\\u003c');
  // A function replacement, so `$&` in a saved theme name stays literal
  return html.replace(
    /<!-- staging:appearance[^>]*-->/,
    () => `<script>window.__STAGING_APPEARANCE__ = ${json};</script>`,
  );
}

export function startServer({
  gitRoot: initialGitRoot,
  config,
  onCliSend = null,
  previewFile = null,
}) {
  let gitRoot = initialGitRoot;
  const previewMode = Boolean(previewFile);
  if (
    config.detectPullRequest &&
    config.pullRequestProvider &&
    !PROVIDERS[config.pullRequestProvider]
  ) {
    console.warn(
      `Warning: unknown pullRequestProvider "${config.pullRequestProvider}" (known: ${Object.keys(PROVIDERS).join(', ')}); pull request detection is off.`,
    );
  }
  const previewFileName = previewMode ? path.basename(previewFile) : null;
  const publicDir = path.join(__dirname, '..', 'dist');
  const app = new Hono();

  // --- Middleware ---

  // CSRF Protection: Only allow requests from localhost
  app.use('*', async (c, next) => {
    const origin = c.req.header('Origin');
    const referer = c.req.header('Referer');

    const isLocalHostname = (hostname) =>
      hostname === '127.0.0.1' ||
      hostname === 'localhost' ||
      hostname === '::1';

    const isLocal = (url) => {
      if (!url) return false;
      try {
        const u = new URL(url);
        if (isLocalHostname(u.hostname)) return true;
        if (u.protocol === 'vscode-webview:') return true;
        return false;
      } catch {
        return false;
      }
    };

    // Reject non-local Host headers (DNS rebinding: a hostname pointed at
    // 127.0.0.1 makes the browser send same-origin requests with no Origin).
    const host = c.req.header('Host');
    if (host) {
      try {
        if (!isLocalHostname(new URL(`http://${host}`).hostname)) {
          return c.text('Forbidden: Invalid Host', 403);
        }
      } catch {
        return c.text('Forbidden: Invalid Host', 403);
      }
    }

    if (origin && !isLocal(origin)) {
      return c.text('Forbidden: Invalid Origin', 403);
    }
    if (!origin && referer && !isLocal(referer)) {
      // Some browsers don't send Origin for some requests, check Referer as fallback
      return c.text('Forbidden: Invalid Referer', 403);
    }

    await next();
  });

  if (previewMode) {
    // Standalone preview mode: allowlist the routes that make sense without
    // a git repo. Everything else — including any git-backed route added in
    // the future — fails closed with a clear error instead of running git
    // against an arbitrary directory.
    const PREVIEW_ALLOWED_ROUTES = new Set([
      '/api/config',
      '/api/preferences',
      '/api/review-state',
      '/api/preview-status',
      '/api/send-comments',
      '/api/file-content',
      '/api/file-write',
      '/api/raw-file',
      '/api/update-check',
      '/api/update',
      '/api/restart',
      '/api/shutdown',
    ]);

    app.use('/api/*', async (c, next) => {
      if (!PREVIEW_ALLOWED_ROUTES.has(c.req.path)) {
        return c.json({ error: 'Not available in preview mode' }, 400);
      }
      await next();
    });
  }

  const validatePath = (p) => {
    if (!p) return false;
    try {
      const absoluteGitRoot = path.resolve(gitRoot);
      const absolutePath = path.resolve(gitRoot, p);
      const rel = path.relative(absoluteGitRoot, absolutePath);
      // Inside the root (or the root itself): a relative result with no
      // leading ".." segment. Works when the root is "/" too.
      return (
        rel === '' ||
        (!path.isAbsolute(rel) &&
          rel !== '..' &&
          !rel.startsWith('..' + path.sep))
      );
    } catch {
      return false;
    }
  };

  // --- API routes ---

  app.get('/api/diff', (c) => {
    try {
      const mode = c.req.query('mode');
      const base = parseBaseQuery(c.req.query('base'));

      if (mode === 'summary') {
        const summary = getStagedDiffSummary(gitRoot, { refresh: true, base });
        return c.json({ gitRoot, ...summary });
      }

      if (mode === 'page') {
        const offset = parseIntQuery(c.req.query('offset'), 0);
        const limit = parseIntQuery(c.req.query('limit'), 40);
        const page = getStagedDiffPage(gitRoot, {
          contextLines: config.diffContext,
          offset,
          limit,
          base,
        });
        return c.json({ gitRoot, ...page });
      }

      const fullDiff = getStagedDiff(gitRoot, config.diffContext, base);
      return c.json({ gitRoot, ...fullDiff });
    } catch (err) {
      const status = err.code === 'INVALID_BASE' ? 400 : 500;
      return c.json({ error: err.message, code: err.code }, status);
    }
  });

  app.get('/api/config', (c) => {
    const prefs = loadPreferences();
    return c.json({
      agentCommand: config.agentCommand,
      reviewFileName: config.reviewFileName,
      sendMediums: config.sendMediums,
      baseBranch: config.baseBranch || null,
      basePullRequest: Boolean(
        config.basePullRequest && config.detectPullRequest,
      ),
      preferences: prefs,
      preview: previewMode ? { file: previewFileName, root: gitRoot } : null,
    });
  });

  // Comments and reviewed marks for the project on screen, kept on disk per
  // project (lib/review-state.js). The client names the project it thinks it
  // is showing; anything but the current one is refused, so a save from a
  // tab that has not caught up with a project switch cannot land elsewhere
  const reviewStateKey = () =>
    previewMode
      ? path.resolve(gitRoot, previewFileName)
      : path.resolve(gitRoot);
  const isCurrentReviewKey = (key) =>
    typeof key === 'string' && path.resolve(key) === reviewStateKey();

  app.get('/api/review-state', (c) => {
    const key = c.req.query('key');
    if (!isCurrentReviewKey(key)) {
      return c.json({ error: 'Not the current project' }, 409);
    }
    try {
      return c.json({
        key: reviewStateKey(),
        ...loadReviewState(reviewStateKey()),
      });
    } catch (err) {
      return c.json({ error: err.message }, 500);
    }
  });

  app.put('/api/review-state', async (c) => {
    try {
      const { key, section, value } = await c.req.json();
      if (!isCurrentReviewKey(key)) {
        return c.json(
          { success: false, error: 'Not the current project' },
          409,
        );
      }
      saveReviewState(reviewStateKey(), section, value);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  app.get('/api/preview-status', (c) => {
    if (!previewMode) {
      return c.json({ error: 'Not in preview mode' }, 400);
    }
    try {
      const stat = fs.statSync(previewFile);
      return c.json({ mtimeMs: stat.mtimeMs, size: stat.size });
    } catch (err) {
      return c.json({ error: err.message }, 500);
    }
  });

  app.post('/api/preferences', async (c) => {
    try {
      const prefs = await c.req.json();
      const saved = savePreferences(prefs);
      return c.json({ success: true, preferences: saved });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  app.post('/api/send-comments', async (c) => {
    try {
      const { formatted, mediums = ['clipboard', 'file'] } = await c.req.json();
      let filePath = null;

      if (mediums.includes('file')) {
        const reviewPath = path.join(gitRoot, config.reviewFileName);
        fs.writeFileSync(reviewPath, formatted, 'utf-8');
        filePath = reviewPath;

        // Safer command execution: split command into arguments and replace placeholders
        // Note: Simple splitting on spaces, but handles placeholders as single arguments where possible
        const parts = config.agentCommand.split(/\s+/);
        const args = parts.map((part) =>
          part
            .replace(/\{file\}/g, reviewPath)
            .replace(/\{comments\}/g, formatted),
        );

        const command = args.shift();
        exec([command, ...args].join(' '), { cwd: gitRoot }, (err) => {
          if (err) {
            console.warn(`Agent command warning: ${err.message}`);
          }
        });
      }

      if (mediums.includes('cli') && onCliSend) {
        onCliSend(formatted);
      }

      return c.json({ success: true, filePath });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  app.post('/api/commit', async (c) => {
    try {
      const { message, push } = await c.req.json();
      if (!message) {
        return c.json(
          { success: false, error: 'Commit message is required' },
          400,
        );
      }
      const output = commitChanges(gitRoot, message);
      let pushOutput = null;
      if (push) {
        pushOutput = pushChanges(gitRoot);
      }
      return c.json({ success: true, output, pushOutput });
    } catch (err) {
      return c.json({ success: false, error: err.stderr || err.message }, 500);
    }
  });

  app.post('/api/push', async (c) => {
    try {
      const output = pushChanges(gitRoot);
      return c.json({ success: true, output });
    } catch (err) {
      return c.json({ success: false, error: err.stderr || err.message }, 500);
    }
  });

  app.get('/api/project-info', (c) => {
    try {
      return c.json(describeProject(gitRoot));
    } catch (err) {
      return c.json({ error: err.message }, 500);
    }
  });

  app.post('/api/switch-project', async (c) => {
    try {
      const { path: targetPath } = await c.req.json();
      if (!targetPath) {
        return c.json({ error: 'path is required' }, 400);
      }

      const gitDir = path.join(targetPath, '.git');
      if (!fs.existsSync(gitDir) && !fs.existsSync(targetPath + '/.git')) {
        return c.json({ error: 'Not a git repository' }, 400);
      }

      clearSummaryCache();
      clearPullRequestCache();
      gitRoot = targetPath;
      return c.json(describeProject(gitRoot));
    } catch (err) {
      return c.json({ error: err.message }, 500);
    }
  });

  // The open pull/merge request for the checked-out branch, found through
  // the platform CLI on this machine. Separate from project-info because the
  // CLI can take seconds and the diff must not wait for it.
  app.get('/api/pull-request', async (c) => {
    if (!config.detectPullRequest) {
      return c.json({ enabled: false, pullRequest: null });
    }
    try {
      const branch = getCurrentBranch(gitRoot);
      const pullRequest = await findOpenPullRequest(gitRoot, branch, {
        provider: config.pullRequestProvider || null,
        refresh: c.req.query('refresh') === '1',
      });
      return c.json({ enabled: true, gitRoot, pullRequest });
    } catch (err) {
      return c.json({
        enabled: true,
        gitRoot,
        pullRequest: null,
        error: err.message,
      });
    }
  });

  app.get('/api/tracked-files', (c) => {
    try {
      const files = getTrackedFiles(gitRoot);
      return c.json({ files });
    } catch (err) {
      return c.json({ error: err.message }, 500);
    }
  });

  app.get('/api/unstaged-files', (c) => {
    try {
      const files = getUnstagedFiles(gitRoot);
      return c.json({ files });
    } catch (err) {
      return c.json({ error: err.message }, 500);
    }
  });

  app.get('/api/unstaged-hunks', (c) => {
    try {
      const rawPaths = c.req.query('filePaths');
      if (!rawPaths) return c.json({ files: [] });
      const filePaths = rawPaths
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      for (const p of filePaths) {
        if (!validatePath(p)) {
          return c.json({ error: 'Invalid file path' }, 403);
        }
      }
      const files = getUnstagedDiffForStagedFiles(gitRoot, filePaths);
      return c.json({ files });
    } catch (err) {
      return c.json({ error: err.message }, 500);
    }
  });

  app.get('/api/file-content', (c) => {
    try {
      const filePath = c.req.query('filePath');
      if (!filePath) {
        return c.json({ error: 'filePath query parameter is required' }, 400);
      }
      if (!validatePath(filePath)) {
        return c.json({ error: 'Invalid file path' }, 403);
      }
      let content;
      if (previewMode) {
        // Only the previewed document itself is readable as text
        if (path.resolve(gitRoot, filePath) !== path.resolve(previewFile)) {
          return c.json({ error: 'Invalid file path' }, 403);
        }
        content = fs.readFileSync(previewFile, 'utf-8');
      } else {
        content = getStagedFileContent(gitRoot, filePath);
      }
      return c.json({ content });
    } catch (err) {
      return c.json({ error: err.message }, 500);
    }
  });

  app.post('/api/edit-line', async (c) => {
    try {
      const { filePath, lineNum, newContent } = await c.req.json();
      if (!filePath) {
        return c.json({ success: false, error: 'filePath is required' }, 400);
      }
      if (!validatePath(filePath)) {
        return c.json({ success: false, error: 'Invalid file path' }, 403);
      }
      const content = getStagedFileContent(gitRoot, filePath);
      const lines = content.split('\n');
      if (lineNum < 1 || lineNum > lines.length) {
        return c.json(
          { success: false, error: 'Line number out of range' },
          400,
        );
      }
      if (lines[lineNum - 1] === newContent) {
        return c.json({ success: true, changed: false });
      }
      lines[lineNum - 1] = newContent;
      const { changed } = writeStagedFile(gitRoot, filePath, lines.join('\n'));
      return c.json({ success: true, changed });
    } catch (err) {
      return c.json(
        { success: false, error: err.message, code: err.code },
        err.code === 'UNSTAGED_CHANGES' ? 409 : 500,
      );
    }
  });

  // Whole-file edit from the preview: the previewed document itself in
  // preview mode, otherwise the file's staged copy (written to the working
  // tree and re-staged, like /api/edit-line)
  app.post('/api/file-write', async (c) => {
    try {
      const { filePath, content } = await c.req.json();
      if (!filePath || typeof content !== 'string') {
        return c.json(
          { success: false, error: 'filePath and content are required' },
          400,
        );
      }
      if (!validatePath(filePath)) {
        return c.json({ success: false, error: 'Invalid file path' }, 403);
      }
      if (previewMode) {
        if (path.resolve(gitRoot, filePath) !== path.resolve(previewFile)) {
          return c.json({ success: false, error: 'Invalid file path' }, 403);
        }
        const current = fs.readFileSync(previewFile, 'utf-8');
        if (current === content)
          return c.json({ success: true, changed: false });
        fs.writeFileSync(previewFile, content, 'utf-8');
        return c.json({ success: true, changed: true });
      }
      const { changed } = writeStagedFile(gitRoot, filePath, content);
      return c.json({ success: true, changed });
    } catch (err) {
      return c.json(
        { success: false, error: err.message, code: err.code },
        err.code === 'UNSTAGED_CHANGES' ? 409 : 500,
      );
    }
  });

  app.get('/api/raw-file', (c) => {
    try {
      const filePath = c.req.query('filePath');
      if (!filePath) {
        return c.json({ error: 'filePath query parameter is required' }, 400);
      }
      if (!validatePath(filePath)) {
        return c.json({ error: 'Invalid file path' }, 403);
      }
      const ext = path.extname(filePath).toLowerCase();

      let contentType = 'application/octet-stream';
      if (ext === '.png') contentType = 'image/png';
      else if (ext === '.jpg' || ext === '.jpeg') contentType = 'image/jpeg';
      else if (ext === '.gif') contentType = 'image/gif';
      else if (ext === '.svg') contentType = 'image/svg+xml';
      else if (ext === '.webp') contentType = 'image/webp';

      let buffer;
      if (previewMode) {
        // Preview mode only needs image assets referenced by the document —
        // don't expose arbitrary files in the directory tree
        if (contentType === 'application/octet-stream') {
          return c.json({ error: 'Invalid file path' }, 403);
        }
        buffer = fs.readFileSync(path.resolve(gitRoot, filePath));
      } else {
        buffer = getStagedFileBuffer(gitRoot, filePath);
      }

      return c.body(buffer, 200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
      });
    } catch (err) {
      return c.json({ error: err.message }, 500);
    }
  });

  app.post('/api/file-unstage', async (c) => {
    try {
      const { filePath } = await c.req.json();
      unstageFile(gitRoot, filePath);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  app.post('/api/file-stage', async (c) => {
    try {
      const { filePath, fromPath = null } = await c.req.json();
      if (!filePath) {
        return c.json({ success: false, error: 'filePath is required' }, 400);
      }
      stageFile(gitRoot, filePath, fromPath);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  app.post('/api/file-revert', async (c) => {
    try {
      const { filePath } = await c.req.json();
      revertFile(gitRoot, filePath);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  app.post('/api/hunk-unstage', async (c) => {
    try {
      const { filePath, chunkIndex, oldStart } = await c.req.json();
      unstageHunk(gitRoot, filePath, chunkIndex, oldStart);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  app.post('/api/hunk-stage', async (c) => {
    try {
      const { filePath, chunkIndex, oldStart, newStart } = await c.req.json();
      stageHunk(gitRoot, filePath, chunkIndex, oldStart, newStart);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  app.post('/api/hunk-revert', async (c) => {
    try {
      const { filePath, chunkIndex, oldStart } = await c.req.json();
      revertHunk(gitRoot, filePath, chunkIndex, oldStart);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  app.post('/api/unstage-all', (c) => {
    try {
      unstageAll(gitRoot);
      return c.json({ success: true });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  const stagingRoot = path.join(__dirname, '..');
  // The build this process started from. Update checks compare against it so
  // "current" is the code the user is running, even after a pull that has
  // not been restarted into yet.
  const runningBuild = getBuildInfo(stagingRoot);

  app.get('/api/update-check', (c) => {
    try {
      const result = checkForUpdates(stagingRoot, runningBuild);
      return c.json(result);
    } catch (err) {
      return c.json({ status: 'unknown', error: err.message }, 500);
    }
  });

  app.post('/api/update', async (c) => {
    try {
      performUpdate(stagingRoot);
      return c.json({ success: true, restartRequired: true });
    } catch (err) {
      return c.json({ success: false, error: err.message }, 500);
    }
  });

  app.post('/api/restart', (c) => {
    setTimeout(() => {
      const [execPath, ...args] = process.argv;
      const child = spawn(execPath, args, {
        cwd: process.cwd(),
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      server.close();
      process.exit(0);
    }, 100);
    return c.json({ success: true });
  });

  app.post('/api/shutdown', (c) => {
    setTimeout(() => {
      server.close();
      process.exit(0);
    }, 100);
    return c.json({ success: true });
  });

  // --- Static file serving ---

  // The page carries the saved appearance inline, so the first paint is
  // already in the user's theme (see src/public/appearance-boot.js)
  const serveIndex = (c) => {
    const indexPath = path.join(publicDir, 'index.html');
    if (!fs.existsSync(indexPath)) return c.text('Not found', 404);
    const html = fs.readFileSync(indexPath, 'utf-8');
    return c.html(injectAppearance(html, loadPreferences().appearance));
  };

  app.get('/', serveIndex);
  app.get('/index.html', serveIndex);

  app.use(
    '/*',
    serveStatic({
      root: publicDir,
      rewriteRequestPath: (p) => p,
      index: 'index.html',
    }),
  );

  // SPA fallback — serve index.html for unmatched routes
  app.notFound(serveIndex);

  // Store server reference for shutdown route
  let server;

  return {
    listen(port, host, callback) {
      server = serve({ fetch: app.fetch, port, hostname: host }, callback);
      return server;
    },
  };
}
