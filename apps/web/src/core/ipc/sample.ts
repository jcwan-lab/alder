import { invoke, isTauri } from "@tauri-apps/api/core";

export interface SampleFile {
  name: string;
  evidence: string;
  duplicate: boolean;
}
export interface SampleReport {
  files: SampleFile[];
  steps: number;
}

export function inspectSample() {
  return invoke<SampleReport>("inspect_sample");
}

export function chooseFolderLabel() {
  return invoke<string | null>("choose_folder_label");
}

export const desktop = isTauri();
