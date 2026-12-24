import { useDesk } from "../../app/Workspace";
import { MessageComposer } from "./MessageComposer";
import { ResearchChoices } from "../research/ResearchChoices";

export function WorkbenchView() {
  const { say } = useDesk();
  return (
    <div className="home scroll">
      <section className="welcome">
        <h1>{say("What would you like to research?", "这次想研究什么？")}</h1>
        <p className="specialty">
          {say(
            "Start with a question, or pick a study below.",
            "说说你想弄清的问题，或从下面的研究场景开始。",
          )}
        </p>
        <MessageComposer />
        <ResearchChoices compact />
      </section>
    </div>
  );
}
