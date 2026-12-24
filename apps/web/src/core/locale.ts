export const messages = {
  en: {
    overview: "Overview", runtime: "Runtime", title: "Desktop Assistant",
    description: "Check the components running on this Mac.",
    checking: "Connecting", failed: "Unavailable", preview: "Preview", ready: "Connected",
    error: "Could not reach the local runtime. Check again or restart ALDER.",
    browser: "Open the desktop app to check the local runtime.",
    storage: "Storage engine", version: "Runtime version", connection: "Local connection",
    retry: "Check again", language: "Language", expand: "Expand sidebar", collapse: "Collapse sidebar",
    unavailable: "This language choice will only apply to the current window.",
    detail: "Runtime details", checked: "Last checked", channel: "Transport",
    pipes: "Private pipes", local: "On this Mac", desktop: "Desktop app",
    privacy: "Connection checks use an in-memory database. They don’t read your files or contact a model.",
    tasks: "File organization", later: "In development",
    status: "The desktop app currently supports connection checks. File previews and approvals are coming later.",
  },
  "zh-CN": {
    overview: "概览", runtime: "运行环境", title: "桌面助手",
    description: "查看这台 Mac 上的本地组件。",
    checking: "连接中", failed: "连接失败", preview: "预览", ready: "已连接",
    error: "无法连接本地运行时，请重试或重新启动 ALDER。",
    browser: "请打开桌面应用检查本地运行时。",
    storage: "存储引擎", version: "运行时版本", connection: "本机连接",
    retry: "重新检查", language: "语言", expand: "展开侧栏", collapse: "收起侧栏",
    unavailable: "当前只能在本窗口保留语言选择。",
    detail: "运行环境详情", checked: "上次检查", channel: "通信方式",
    pipes: "私有管道", local: "本机", desktop: "桌面应用",
    privacy: "连接检查使用内存数据库，不读取个人文件，也不调用模型。",
    tasks: "文件整理", later: "开发中",
    status: "当前桌面应用支持本机连接检查。文件预览和审批将在后续阶段接入。",
  },
} as const;

export type Locale = keyof typeof messages;
const key = "alder.locale";

export function initialLocale(): Locale {
  try {
    return localStorage.getItem(key) === "zh-CN" ? "zh-CN" : "en";
  } catch {
    return "en";
  }
}

export function saveLocale(locale: Locale): boolean {
  try {
    localStorage.setItem(key, locale);
    return true;
  } catch {
    return false;
  }
}
