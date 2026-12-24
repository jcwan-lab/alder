import {
  ArrowUpRight,
  Building2,
  ChartColumn,
  ChartNoAxesCombined,
  Cpu,
  GraduationCap,
  Lightbulb,
} from "lucide-react";
import { Link } from "react-router-dom";
import { paths } from "../../app/navigation/paths";
import { useDesk } from "../../app/Workspace";
import { goals, type Goal } from "../../core/preview/research";
import { StudyButton } from "./StudyButton";
import { questions } from "../../core/preview/taskView";

const options = {
  models: GraduationCap,
  products: Building2,
  peers: ChartNoAxesCombined,
  industry: ChartColumn,
  technology: Cpu,
  ideas: Lightbulb,
};

export function ResearchChoices({ compact = false }: { compact?: boolean }) {
  const { label, say } = useDesk();
  return (
    <>
      {compact && (
        <div className="row catalog-heading">
          <strong>{say("Research starters", "研究场景")}</strong>
          <Link to={paths.capabilities}>
            {say("See all six", "查看全部 6 项")} <ArrowUpRight size={14} />
          </Link>
        </div>
      )}
      <div className={compact ? "research-grid quick" : "research-grid"}>
        {(Object.keys(options) as Goal[]).slice(0, compact ? 3 : 6).map((goal) => {
          const Icon = options[goal];
          return (
            <StudyButton key={goal} presetGoal={goal} variant="choice">
              <span className="research-symbol">
                <Icon size={20} />
              </span>
              <strong>{label(goals[goal])}</strong>
              {!compact && <small>{label(questions[goal])}</small>}
              <ArrowUpRight size={16} />
            </StudyButton>
          );
        })}
      </div>
    </>
  );
}
