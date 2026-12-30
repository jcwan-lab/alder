import type { SampleFile } from "../ipc/sample.ts";

export const organization = ["File organization", "文件整理"] as const;

export const scenarios = [
  {
    id: "duplicates",
    name: ["Find duplicates", "查找重复文件"],
    advice: [
      "Compare file sizes first, then verify matching content with SHA-256. Keep both copies until you know where each is used.",
      "先比大小，再用 SHA-256 比对内容。即使内容相同，也建议确认两份文件的用途后再处理。",
    ],
  },
  {
    id: "archive",
    name: ["Sort by month", "按月归档票据"],
    advice: [
      "Use the date printed on each receipt to choose a month. Leave duplicates and receipts without a clear date in place.",
      "按票面日期确定归档月份。遇到重复票据或日期不明的文件，先保留原件，单独核对。",
    ],
  },
  {
    id: "undated",
    name: ["Check dates", "核对缺失日期"],
    advice: [
      "Check the receipt against the original order. A file’s modification date can change when it is copied, so it is a poor substitute.",
      "用原始订单核对票面日期。复制文件可能改变修改时间，别直接把它当作消费日期。",
    ],
  },
] as const;

export type Focus = "all" | (typeof scenarios)[number]["id"];

// Suggestions only. A matching message cannot start a task or grant file access.
export function suggestedFocus(text: string): Focus | undefined {
  if (
    /重复的?(?:文件|下载|票据|发票)|文件查重|查重.{0,6}(?:文件|票据)|^查重$|find duplicates|duplicate (?:files?|downloads?|receipts?)\b/i.test(
      text,
    )
  )
    return "duplicates";
  if (
    /(?:票据|发票|文件|receipts?|invoices?)/i.test(text) &&
    /日期不明|缺少日期|缺失日期|没有日期|missing dates?|undated/i.test(text)
  )
    return "undated";
  if (/票据|发票|按月归档|\b(?:receipts?|invoices?)\b/i.test(text)) return "archive";
  if (
    /示例(?:目录|文件夹)|整理.{0,12}(?:目录|文件|桌面|下载)|sample folder|organi[sz]e.{0,24}(?:folder|files|downloads)/i.test(
      text,
    )
  )
    return "all";
}

export function destination(name: string) {
  if (name === "scan_01.pdf") return "December/Railway.pdf";
  if (name === "scan_02.pdf") return "December/Hotel.pdf";
  return "";
}

export function matchesFocus(file: SampleFile, focus: Focus) {
  switch (focus) {
    case "all":
      return true;
    case "duplicates":
      return file.duplicate;
    case "archive":
      return !file.duplicate && !!destination(file.name);
    case "undated":
      return !file.duplicate && !destination(file.name);
  }
}

export function prioritize(files: SampleFile[], focus: Focus) {
  if (focus === "all") return files;
  return [...files].sort((a, b) => Number(matchesFocus(b, focus)) - Number(matchesFocus(a, focus)));
}
