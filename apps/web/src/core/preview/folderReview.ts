import type { FolderSource } from "../ipc/workspaces.ts";
import type { CoachingReply } from "./projectCoach.ts";
import { projectTemplates, type ProjectProfile } from "./projectTemplates.ts";

type Say = (en: string, zh: string) => string;

// Deliberately omit the directory label, root reference, filenames outside the allowlist and chat history.
export function folderRequest(profile: ProjectProfile, sources: FolderSource[], say: Say) {
  const template = projectTemplates[profile.template ?? "custom"];
  const data = {
    language: say("English", "简体中文"),
    topic: say(template.title[0], template.title[1]),
    objective: profile.objective,
    background: profile.background,
    stage: profile.stage,
    focus: profile.interests?.map((i) => say(template.prompts[i][0], template.prompts[i][1])),
    excerpts: sources
      .filter((s) => s.state === "read")
      .map(({ document, excerpt, truncated }) => ({ document, excerpt, truncated })),
  };
  const request = JSON.stringify(data);
  return request.length <= 3000 ? request : undefined;
}

export function offlineReview(profile: ProjectProfile, sources: FolderSource[], say: Say): CoachingReply {
  const template = projectTemplates[profile.template ?? "custom"];
  const guide = profile.guide || say(template.guide[0], template.guide[1]);
  const excerpt = (path: FolderSource["document"]) =>
    sources.find((s) => s.document === path && s.state === "read")?.excerpt;
  const source = excerpt("BACKGROUND.md") || excerpt("README.md");
  const summary = source
    ?.split("\n")
    .filter((line) => line.trim() && !/^\s*(#|```|<|!\[)/.test(line))
    .slice(0, 3)
    .join(" ")
    .trim();
  const changes: CoachingReply["changes"] = { guide };
  if (!profile.background && summary) changes.background = summary;
  const feedback = [
    summary
      ? say(
          "Check that the background still reflects your current work.",
          "请核对现有资料是否仍能代表当前的工作方向。",
        )
      : say(
          "Add a sentence about who this work is for and what you want to learn.",
          "建议补充目标受众和最想验证的问题。",
        ),
    excerpt("AGENTS.md")
      ? say("Check the suggested working style against your guide.", "请对照已有工作指南核对协作方式。")
      : say(
          "No guide was included. Adapt the suggested working style below.",
          "未带入工作指南，可以从下方建议的协作方式开始。",
        ),
  ];
  return {
    reply: feedback.join(" "),
    changes,
  };
}
