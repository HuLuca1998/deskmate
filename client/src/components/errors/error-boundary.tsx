import { Component, type ComponentType, type ErrorInfo, type ReactNode } from "react";
import { describeError, type Failure, keysChanged } from "./failure.ts";

/**
 * 错误边界：里面渲染出错时只把这一块换成 fallback，不让整个页面被卸掉、窗口全黑
 * （2026-12-04 新建对话菜单抛错，整窗黑屏）。出错的经过 console.error 出去，
 * 主进程把客户端页面的报错写进运行日志 main.log（前缀 [client]）。
 * resetKeys 里任何一个变了就清掉出错状态重新画；fallback 也能拿到 reset 自己点「重试」。
 */

export interface FallbackProps {
  failure: Failure;
  reset(): void;
}

interface Props {
  /** 记日志用：哪一块，比如 root、panel:chat:xxx、widget:clock */
  scope: string;
  /** 一个组件（拿到 failure 和 reset，里面可以用 hook）或者直接一段内容 */
  fallback: ReactNode | ComponentType<FallbackProps>;
  resetKeys?: readonly unknown[];
  children?: ReactNode;
}

interface State {
  failure?: Failure;
  keys?: readonly unknown[];
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { keys: this.props.resetKeys };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { failure: describeError(error) };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    if (!keysChanged(state.keys, props.resetKeys)) return null;
    return { keys: props.resetKeys, failure: undefined };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    const { name, message } = describeError(error);
    console.error(`[boundary ${this.props.scope}] ${name}: ${message}${info.componentStack ?? ""}`);
  }

  private readonly reset = () => this.setState({ failure: undefined });

  render(): ReactNode {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    const Fallback = this.props.fallback;
    return typeof Fallback === "function" ? <Fallback failure={failure} reset={this.reset} /> : Fallback;
  }
}
