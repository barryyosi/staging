import { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import App from './App';

const PreviewApp = lazy(() => import('./PreviewApp'));

const BOOT_RETRIES = 3;
const BOOT_RETRY_DELAY_MS = 500;

// Mode gate: standalone file preview (`staging file.md`) vs the normal
// staged-changes review UI. The server reports preview mode via /api/config.
export default function Root() {
  const [boot, setBoot] = useState(null);
  const [failed, setFailed] = useState(false);
  // Keeps the error screen (and says so) while a retry is in flight
  const [retrying, setRetrying] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);

  // Resolves true once the config arrives, false when every attempt failed
  const fetchBoot = useCallback(async () => {
    for (let attempt = 0; attempt <= BOOT_RETRIES; attempt++) {
      try {
        const res = await fetch('/api/config');
        const cfg = await res.json();
        setBoot({ preview: cfg.preview || null, config: cfg });
        setFailed(false);
        return true;
      } catch {
        if (attempt < BOOT_RETRIES) {
          await new Promise((resolve) =>
            setTimeout(resolve, BOOT_RETRY_DELAY_MS * (attempt + 1)),
          );
        }
      }
    }
    // Don't guess a mode — mounting the git-review App against a
    // preview-mode server produces a wall of 400s
    setFailed(true);
    setRetrying(false);
    return false;
  }, []);

  // aria-disabled rather than disabled while retrying: a disabled button
  // drops keyboard focus to the page, so it would be lost when the retry fails
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    if (!(await fetchBoot())) setRetryFailed(true);
  };

  useEffect(() => {
    fetchBoot();
  }, [fetchBoot]);

  if (failed) {
    // Read out politely as it changes, so a retry that fails is heard too
    const status = retrying
      ? 'Retrying…'
      : retryFailed
        ? 'The server is still not responding.'
        : '';
    return (
      <>
        <div className="boot-error" role="alert">
          <h1 className="boot-error-title">
            Could not reach the staging server
          </h1>
          <p className="boot-error-hint">
            Check that <code>staging</code> is still running in your terminal,
            then retry.
          </p>
          <button
            className="btn btn-primary"
            onClick={retry}
            aria-disabled={retrying || undefined}
            type="button"
          >
            {retrying ? 'Retrying…' : 'Retry'}
          </button>
        </div>
        <p className="visually-hidden" role="status">
          {status}
        </p>
      </>
    );
  }

  if (!boot) return null;

  if (boot.preview) {
    return (
      <Suspense fallback={null}>
        <PreviewApp preview={boot.preview} config={boot.config} />
      </Suspense>
    );
  }

  return <App />;
}
