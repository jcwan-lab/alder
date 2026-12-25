import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { hasError: boolean };

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Keep error handling local without leaking workspace content to external logs.
  }

  private reset = () => {
    this.setState({ hasError: false });
  };

  render() {
    if (!this.state.hasError) return this.props.children;
    const zh = typeof document !== "undefined" && document.documentElement.lang.startsWith("zh");
    return (
      <main className="content" role="alert" style={{ padding: "2rem" }}>
        <h1>{zh ? "界面出现意外错误" : "Something went wrong"}</h1>
        <p>
          {zh
            ? "当前视图未能正常渲染。你可以重试恢复界面，未保存的窗口草稿可能会重置。"
            : "This view could not be rendered. Try recovering the interface; unsaved window drafts may reset."}
        </p>
        <div className="row">
          <button type="button" className="primary" onClick={this.reset}>
            {zh ? "重试" : "Try again"}
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              window.location.reload();
            }}
          >
            {zh ? "重新加载窗口" : "Reload window"}
          </button>
        </div>
      </main>
    );
  }
}
