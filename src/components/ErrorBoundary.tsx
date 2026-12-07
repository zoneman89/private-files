import { Component, type ReactNode } from "react";

// If the UI ever crashes, show a way back instead of a blank page.
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="grid min-h-screen place-items-center p-6 text-center">
        <div className="space-y-3">
          <h1 className="text-lg font-semibold">Something went wrong</h1>
          <p className="text-sm text-muted-foreground">{this.state.error.message}</p>
          <button className="rounded-md border px-4 py-2 text-sm" onClick={() => location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}
