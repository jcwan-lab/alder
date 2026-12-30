// The wire format uses [] for all grants. In the editor an empty manual
// selection must never be saved as that broader scope.
export function feishuSelection(draft: string[] | null, authorized: string[]) {
  return {
    checked: draft ?? authorized,
    projectIds: draft === null ? [] : draft.length ? draft : undefined,
  };
}
