import { Component, type ErrorInfo, type ReactNode } from 'react';

/**
 * 全局错误边界：任何子树抛错都会被兜住，避免整个插件白屏。
 * UI 层必须用它包裹页面根组件。
 */

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** 自定义兜底 UI；不传则使用内置样式 */
  fallback?: (error: Error, reset: () => void) => ReactNode;
  /** 错误上报钩子（可接入日志/提示） */
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.props.onError?.(error, info);
    console.error('[WordBuddy] 未捕获的渲染错误：', error, info.componentStack);
  }

  private readonly reset = (): void => {
    this.setState({ error: null });
  };

  render(): ReactNode {
    const { error } = this.state;
    const { children, fallback } = this.props;
    if (!error) return children;
    if (fallback) return fallback(error, this.reset);

    return (
      <div className="m-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <p className="font-semibold">插件遇到了一个错误</p>
        <p className="mt-1 break-words text-xs text-red-600">{error.message}</p>
        <button type="button" className="wb-btn-ghost mt-3" onClick={this.reset}>
          重试
        </button>
      </div>
    );
  }
}

export default ErrorBoundary;
