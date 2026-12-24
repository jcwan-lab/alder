import { ArrowUpRight, ChevronDown, FolderOpen, FolderHeart } from "lucide-react";
import { useState } from "react";
import { useDesk } from "../../app/Workspace";
import { organization, samplePrompt, scenarios } from "../../core/preview/fileOrganization";
import { StudyButton } from "../research/StudyButton";
import { scenarioIcons } from "./scenarioIcons";

export function FileStarters({ fill }: { fill: (value: string) => void }) {
  const { label, say, local } = useDesk();
  const [expanded, setExpanded] = useState(false);
  function select(value: string) {
    setExpanded(false);
    fill(value);
  }
  return (
    <>
      <div className="file-actions">
        <StudyButton />
        <button
          aria-expanded={expanded}
          aria-controls="file-scenarios"
          onClick={() => setExpanded(!expanded)}
        >
          <FolderOpen size={17} />
          {label(organization)}
          <ChevronDown size={14} />
        </button>
        {!local.active && (
          <button onClick={() => select(label(samplePrompt))}>
            <FolderHeart size={17} />
            {say("Try a sample", "试用示例目录")}
          </button>
        )}
      </div>
      <div id="file-scenarios" hidden={!expanded}>
        <div className="starters">
          {scenarios.map(({ id, name, prompt, question }) => {
            const Icon = scenarioIcons[id];
            const draft = label(local.active ? question : prompt);
            return (
              <button key={id} onClick={() => select(draft)} title={draft}>
                <span className="starter-icon">
                  <Icon size={18} />
                </span>
                <span>{label(name)}</span>
                <ArrowUpRight className="starter-arrow" size={14} />
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
