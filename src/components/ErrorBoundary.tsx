import { Component, type ErrorInfo, type ReactNode } from 'react';

const RELOADED_KEY = 'bk-chunk-reload';

/** A screen's code failed to download: usually a new version went live while the app was open. */
function isChunkError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk|error loading dynamically/i.test(msg);
}

/**
 * Catches a screen that crashes while drawing, so the rest of the app (menus, your data) keeps working
 * instead of a blank page. After an update, a screen whose old code is gone reloads the app once.
 */
export class ErrorBoundary extends Component<{ children: ReactNode; full?: boolean; resetKey?: string }, { error: unknown }> {
  state = { error: null as unknown };

  componentDidUpdate(prev: { resetKey?: string }) {
    // Going to another screen clears the error.
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('Screen crashed', error, info.componentStack);
    if (isChunkError(error)) {
      // At most one automatic reload a minute, so a file that's really gone can't cause a reload loop.
      try {
        if (Date.now() - Number(sessionStorage.getItem(RELOADED_KEY) ?? 0) < 60_000) return;
        sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
      } catch {
        return;
      }
      window.location.reload();
    }
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const update = isChunkError(error);
    return (
      <div className={`flex flex-col items-start gap-3 ${this.props.full ? 'mx-auto max-w-lg p-6' : 'py-6'}`} role="alert">
        <h1 className="text-lg font-semibold">{update ? 'Bagkeeper was updated' : 'Something went wrong on this screen'}</h1>
        <p className="text-sm text-muted">
          {update ? 'Reload to get the new version.' : 'Your cards are safe: nothing was lost. Reload the app, or go back and try again.'}
        </p>
        {!update && <p className="max-w-full break-words font-mono text-xs text-muted">{error instanceof Error ? error.message : String(error)}</p>}
        <div className="flex gap-2">
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            Reload
          </button>
          {!update && (
            <button className="btn" onClick={() => this.setState({ error: null })}>
              Try again
            </button>
          )}
        </div>
      </div>
    );
  }
}
