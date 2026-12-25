import {
  ChevronRight,
  Building2,
  ChartColumn,
  ChartNoAxesCombined,
  Cpu,
  GraduationCap,
  Lightbulb,
} from "lucide-react";
import { useDesk } from "../../app/Workspace";
import { goals, type Goal } from "../../core/preview/research";
import { questions } from "../../core/preview/taskView";

const options = {
  models: GraduationCap,
  products: Building2,
  peers: ChartNoAxesCombined,
  industry: ChartColumn,
  technology: Cpu,
  ideas: Lightbulb,
};

export function ResearchChoices({ onSelect }: { onSelect: (goal: Goal) => void }) {
  const { label } = useDesk();
  return (
    <div className="goal-list">
      {(Object.keys(goals) as Goal[]).map((key) => {
        const Icon = options[key];
        return (
          <button className="study-option" key={key} onClick={() => onSelect(key)}>
            <Icon />
            <span>
              <strong>{label(goals[key])}</strong>
              <small>{label(questions[key])}</small>
            </span>
            <ChevronRight size={16} />
          </button>
        );
      })}
    </div>
  );
}
