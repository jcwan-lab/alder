import { Clock3, Coins, Target } from "lucide-react";
import { memo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly";
import remarkGfm from "remark-gfm";

// Decorate only unambiguous metric names. Preserve arbitrary labels, links and formatting.
function metricIcon(label: string) {
  switch (label.trim().toLowerCase()) {
    case "准确率":
    case "accuracy":
      return Target;
    case "响应时间":
    case "response time":
    case "latency":
      return Clock3;
    case "使用成本":
    case "cost":
      return Coins;
  }
}

const components: Components = {
  // Never load remote assets or HTML from an untrusted answer.
  img: ({ alt }) => <>{alt}</>,
  a: ({ href, children }) =>
    href && /^https?:\/\//i.test(href) ? (
      <a href={href} rel="noreferrer noopener" target="_blank">
        {children}
      </a>
    ) : (
      <>{children}</>
    ),
  table: ({ children }) => (
    <div className="answer-table" tabIndex={0}>
      <table>{children}</table>
    </div>
  ),
  td: ({ children, style }) => {
    const Icon = typeof children === "string" && metricIcon(children);
    return (
      <td style={style}>
        {Icon && <Icon size={17} aria-hidden="true" />}
        {children}
      </td>
    );
  },
};

export const AnswerText = memo(function AnswerText({ text }: { text: string }) {
  return (
    <div className="answer-text">
      <Markdown skipHtml remarkPlugins={[remarkGfm, remarkCjkFriendly]} components={components}>
        {text}
      </Markdown>
    </div>
  );
});
