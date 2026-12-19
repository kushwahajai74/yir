import { Component, type ErrorInfo, type ReactNode } from 'react';

/** Last line of defence: a rendering error shows a clear message and a way out instead of a blank page. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI error:', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" className="mx-auto max-w-xl px-5 py-20">
        <h1 className="text-2xl font-semibold">Something went wrong</h1>
        <p className="read mt-2 text-pencil">The page hit an unexpected error. Anything you saved is safe on the server. Reload to continue.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" onClick={() => location.reload()} className="inline-flex min-h-10 items-center rounded-md bg-action px-4 text-sm font-semibold text-white hover:bg-action-hover">Reload the page</button>
          <a href="/" className="inline-flex min-h-10 items-center rounded-md border border-ink/30 px-4 text-sm font-semibold hover:bg-ink/5">Go to the home page</a>
        </div>
      </main>
    );
  }
}
