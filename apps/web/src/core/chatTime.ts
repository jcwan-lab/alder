export function duration(ms: number, zh: boolean) {
  if (ms < 1000) return zh ? "不到 1 秒" : "<1s";
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const prefix = minutes ? minutes + (zh ? " 分 " : "m ") : "";
  return prefix + (seconds % 60) + (zh ? " 秒" : "s");
}

export function age(ms: number, zh: boolean) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return zh ? "刚刚" : "now";
  if (minutes < 60) return minutes + (zh ? " 分钟前" : "m");
  if (minutes < 1440) return Math.floor(minutes / 60) + (zh ? " 小时前" : "h");
  return Math.floor(minutes / 1440) + (zh ? " 天前" : "d");
}
