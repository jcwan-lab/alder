import { useEffect, useRef } from "react";
import { useDesk } from "../../app/Workspace";
import { fieldLimits } from "../../core/preview/projectTemplates";
import { fieldNames, type EditorField, type Selection } from "../../core/preview/projectEditor";

type Props = {
  field: EditorField;
  value: string;
  change: (value: string) => void;
  select: (range: Selection) => void;
};

export function EditableSection({ field, value, change, select }: Props) {
  const { say, label } = useDesk();
  const input = useRef<HTMLTextAreaElement>(null);
  // Native select also covers selection changes without a key or pointer event.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const capture = () => select({ start: el.selectionStart, end: el.selectionEnd });
    el.addEventListener("select", capture);
    return () => el.removeEventListener("select", capture);
  }, [select]);
  const title = label(fieldNames[field]);
  const single = field === "name" || field === "stage";
  return (
    <div className="editor-section">
      <div className="editor-caption">
        <strong>{title}</strong>
      </div>
      <textarea
        ref={input}
        rows={single ? 1 : field === "guide" || field === "summary" ? 5 : 2}
        maxLength={fieldLimits[field]}
        aria-label={title}
        value={value}
        placeholder={say("Write here, or paste a draft…", "在这里输入或粘贴一段内容…")}
        onSelect={({ currentTarget }) =>
          select({ start: currentTarget.selectionStart, end: currentTarget.selectionEnd })
        }
        onChange={(e) => change(single ? e.target.value.replace(/\n/g, " ") : e.target.value)}
      />
    </div>
  );
}
