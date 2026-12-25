import { projectTemplates } from "./projectTemplates.ts";
import type { Snapshot } from "../ipc/taskTypes.ts";
import { RunStatus } from "../enums/index.ts";
import type { SampleReport } from "../ipc/sample.ts";
import { destination, scenarios, suggestedFocus, type Focus } from "./fileOrganization.ts";

import {
  goals,
  recommendGoal,
  suggestedResearch,
  researchPresetsEnabled,
  type Input,
  type Goal,
  type Project,
  type Station,
  type Report,
} from "./research.ts";

export type Copy = readonly [string, string];
export type ThinkingStep = {
  kind: import("../ipc/chat.ts").StreamStepKind;
  startedAt: number;
  finishedAt?: number;
};
export type Turn = {
  privateTurn?:boolean;
  citations?:{path:string;version:string;first:number;last:number}[];
  retained?: boolean;
  startedAt?: number;
  timing?: import("../ipc/chat.ts").ReplyTiming;
  messageId?: string;
  user: Copy;
  answer: Copy;
  thinking?: string;
  steps?: ThinkingStep[];
  runId?: string;
  research?: "suggested" | "report";
  focus?: Focus;
  model?: string;
  receipt?: import("../ipc/chat.ts").Receipt;
  phase?: "sending" | "answered" | "failed";
};
export type Chat = { id: string; projectId?: string; title: Copy; renamed?: boolean; turns: Turn[] };
export type Changes = Record<string, string>;
export interface Run {
  file?: import("../ipc/filingTypes.ts").FileSnapshot;
  id: string;
  chatId: string;
  title: Copy;
  status: RunStatus;
  report?: SampleReport;
  focus?: Focus;
  changes: Changes;
  source: "example" | "sidecar";
}

export const example: SampleReport = {
  steps: 6,
  files: [
    { name: "scan_01.pdf", evidence: "Invoice 2026-12-06 Railway 85.00", duplicate: false },
    { name: "scan_02.pdf", evidence: "Invoice 2026-12-08 Hotel 326.00", duplicate: false },
    { name: "scan_02_copy.pdf", evidence: "Invoice 2026-12-08 Hotel 326.00", duplicate: true },
    { name: "scan_03.pdf", evidence: "Receipt with missing date", duplicate: false },
  ],
};

export function initialWorkspace() {
  const chats: Chat[] = [];
  const runs: Run[] = [];
  const projects: Project[] = [];
  const reports: Report[] = [];
  const stations: Station[] = [];
  return { chats, runs, projects, reports, stations };
}

// Legacy filing fixtures stay available for the isolated review tests.
export function filingDemo() {
  const chats: Chat[] = [
    {
      id: "C1",
      title: ["December receipts", "整理十二月票据"],
      turns: [
        {
          user: ["Organize my December receipts by month.", "请按月份整理我的十二月票据。"],
          answer: [
            "I found four sample receipts. Two have dates, one is a duplicate and one needs a closer look.",
            "四份示例票据中，两份可按日期归档，一份重复，一份日期不明。",
          ],
          runId: "R7",
        },
      ],
    },
    {
      id: "C2",
      title: ["Duplicate downloads", "查找重复下载的文件"],
      turns: [
        {
          focus: "duplicates",
          user: ["How do I spot duplicate downloads?", "怎样找出重复下载的文件？"],
          answer: [
            "Start with files of the same size, then compare their SHA-256 hashes. Keep both copies until you’ve checked where each is used.",
            "先筛选大小相同的文件，再比对 SHA-256。确认副本用途之前，先保留所有文件。",
          ],
        },
      ],
    },
    {
      id: "C3",
      title: ["Plan a folder structure", "规划项目文件夹"],
      turns: [
        {
          user: ["Suggest a simple folder structure for a project.", "帮我规划一个简单的项目目录。"],
          answer: [
            "Keep source files, working drafts and final exports in separate folders. Add a short README to record naming conventions.",
            "可以分成原始素材、工作草稿和最终交付三个目录，用 README 简要说明命名规则。",
          ],
        },
      ],
    },
  ];
  const runs: Run[] = [
    {
      id: "R7",
      chatId: "C1",
      title: chats[0].title,
      report: example,
      status: RunStatus.WAITING_APPROVAL,
      changes: {},
      source: "example",
    },
  ];
  const projects: Project[] = [];
  const reports: Report[] = [];
  const stations: Station[] = [];
  return { chats, runs, projects, reports, stations };
}

export function previewTurn(user: Copy, project?: Project): Turn {
  if (researchPresetsEnabled && suggestedResearch(user[0]))
    return {
      user,
      research: "suggested",
      answer: recommendGoal(user[0])
        ? [
            "I’ve picked a study for this question. Try the sample or paste a table, then review the plan.",
            "我为这个问题选了一种研究方法。可以先用示例体验，也可以粘贴表格，再核对研究方案。",
          ]
        : [
            "Choose what to compare. Try a sample or paste a table to check the evidence.",
            "选择想比较的对象，用示例或粘贴数据查看差异和依据。",
          ],
    };
  if (project) {
    const template = projectTemplates[project.template ?? "custom"];
    return {
      user,
      answer: [
        "For " +
          project.name +
          ", start with this question: " +
          template.question[0] +
          " Connect a model in Settings to continue the conversation.",
        "先从「" +
          project.name +
          "」的这个问题入手：" +
          template.question[1] +
          " 在设置中连接模型后就能继续讨论。",
      ],
    };
  }
  const focus = suggestedFocus(user[0]);
  if (!focus) {
    return {
      user,
      answer: [
        "Connect a model in Settings to chat, draft text or discuss code. For ongoing work, create a project in Workspaces.",
        "在设置中连接模型后，就可以自由聊天、起草文案或讨论代码。想持续推进一件事，可以在个人工作站中创建项目。",
      ],
    };
  }
  const scenario = scenarios.find((item) => item.id === focus);
  return {
    user,
    focus,
    answer: scenario?.advice ?? [
      "Start by finding duplicates, then sort dated receipts by month. Which results would you like to review first?",
      "建议先查重，再把日期明确的票据按月归档。你想先看哪一类结果？",
    ],
  };
}

export function validChanges(run: Run, changes: Changes) {
  const names = Object.keys(changes);
  if (!run.report || !names.length) return false;
  const occupied = new Set(run.report.files.map((f) => f.name.toLowerCase()));
  return names.every((name) => {
    const target = changes[name];
    if (!destination(name) || !run.report?.files.some((f) => f.name === name && !f.duplicate)) return false;
    if (
      !target ||
      target.length > 180 ||
      target !== target.trim() ||
      !/\.pdf$/i.test(target) ||
      /[\\:\x00-\x1f]/.test(target) ||
      target.split("/").some((p) => !p.trim() || p.startsWith("."))
    )
      return false;
    const key = target.normalize().toLowerCase();
    if (occupied.has(key)) return false;
    occupied.add(key);
    return true;
  });
}

// Preview receipts are window-local state. They never form a file execution request.
export function transition(run: Run, status: RunStatus, changes: Changes = {}): Run {
  if (run.status === RunStatus.WAITING_APPROVAL) {
    if (status === RunStatus.REJECTED) return { ...run, status };
    if (status === RunStatus.COMMITTED && validChanges(run, changes)) return { ...run, status, changes };
  }
  if (run.status === RunStatus.COMMITTED && status === RunStatus.ROLLED_BACK) return { ...run, status };
  return run;
}

export type PreviewState = ReturnType<typeof initialWorkspace>;
export type Study = {
  retained?: boolean;
  backend?: Snapshot;
  keep?: boolean;
  pause?: boolean;
  goal: Goal;
  input: Input;
  projectId?: string;
  chatId?: string;
};

// A project belongs to the conversation from its first message, even before any study.
export function conversationScope(state: PreviewState, chatId?: string, requested?: string) {
  const chat = state.chats.find((c) => c.id === chatId);
  if (chatId !== undefined && !chat) throw new Error("Unknown conversation");
  if (chat && requested !== undefined && chat.projectId !== requested)
    throw new Error("Study belongs to a different workspace");
  const projectId = chat?.projectId ?? requested;
  if (projectId !== undefined && !state.projects.some((p) => p.id === projectId))
    throw new Error("Unknown study scope");
  return projectId;
}

export function appendTurn(state: PreviewState, id: string, turn: Turn, projectId?: string): PreviewState {
  const current = state.chats.find((c) => c.id === id);
  const scope = conversationScope(state, current?.id, projectId);
  const chat: Chat = {
    ...current,
    id,
    title: current?.title ?? turn.user,
    turns: [...(current?.turns ?? []), turn],
    projectId: scope,
  };
  return { ...state, chats: [chat, ...state.chats.filter((c) => c.id !== id)] };
}

export function nextPrefixedId(prefix: string, existing: Iterable<string>, start = 1): string {
  const taken = new Set(existing);
  let index = Math.max(start, taken.size + start);
  while (taken.has(prefix + index)) index++;
  return prefix + index;
}

export function addStudy(state: PreviewState, study: Study): PreviewState {
  const { goal, input } = study;
  const projectId = conversationScope(state, study.chatId, study.projectId);
  if (!input.posts.length && !input.facts?.length) throw new Error("A study needs posts");
  const chatId =
    study.chatId ??
    study.backend?.conversation_id ??
    nextPrefixedId("C", state.chats.map((c) => c.id), 1);
  const id =
    study.backend?.run_id ??
    nextPrefixedId("S", state.reports.map((r) => r.id), 1);
  if (state.reports.some((r) => r.id === id)) return state;
  const title = goals[goal];
  const report: Report = { ...input, id, chatId, projectId, goal, title, retained: study.retained, backend: study.backend };
  const turn: Turn = {
    user: title,
    retained: study.retained,
    research: "report",
    runId: id,
    answer: study.backend
      ? ["Open the study to check progress and review the evidence.", "打开研究任务查看进度与证据。"]
      : ["Your comparison is ready. Check the source rows.", "对照表已生成，可核对原始记录。"],
  };
  return {
    ...appendTurn(state, chatId, turn, projectId),
    reports: [report, ...state.reports],
  };
}
