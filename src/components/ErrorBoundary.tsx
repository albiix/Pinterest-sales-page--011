import * as React from 'react';
import { Button } from './ui/primitives.tsx';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'An unexpected error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#FAF9F6] px-6">
          <div className="max-w-md space-y-4 rounded-xl border border-[#E5E3DC] bg-white p-8 text-center">
            <h1 className="font-serif text-2xl font-semibold text-[#141413]">
              Something interrupted the kitchen
            </h1>
            <p className="text-sm text-[#5A5954]">{this.state.message}</p>
            <Button onClick={() => window.location.reload()}>Reload Food Nest</Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
