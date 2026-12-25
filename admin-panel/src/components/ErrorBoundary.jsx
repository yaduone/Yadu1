import { Component } from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * Contains a render crash to the page that caused it. Without a boundary React
 * unmounts the whole app, leaving a blank screen with no navigation.
 *
 * Key it by route so moving to another page clears the error.
 */
export default class ErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error('Page crashed:', error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;

    return (
      <div role="alert" className="card p-12 text-center">
        <AlertTriangle size={40} className="mx-auto text-amber-400 mb-3" />
        <p className="text-slate-700 font-medium">This page could not be displayed</p>
        <p className="text-sm text-slate-500 mt-1 mb-4">
          Something went wrong while showing it. The rest of the panel still works.
        </p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          Reload page
        </button>
      </div>
    );
  }
}
