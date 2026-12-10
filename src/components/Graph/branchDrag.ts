import type { RefKind } from "../../api/types";

export const BRANCH_DRAG_MIME = "application/x-kraken-branch";

export interface DraggedBranch {
  name: string;
  kind: RefKind;
}

// Fallback module-level store because some WebViews (including Tauri/WebView2 & jsdom)
// restrict reading custom MIME types during dragover.
let activeDrag: DraggedBranch | null = null;

export function startBranchDrag(e: React.DragEvent, branch: DraggedBranch) {
  activeDrag = branch;
  e.dataTransfer.effectAllowed = "move";
  try {
    e.dataTransfer.setData(BRANCH_DRAG_MIME, JSON.stringify(branch));
    e.dataTransfer.setData("text/plain", branch.name);
  } catch {
    /* ignore in restricted test envs */
  }
}

export function endBranchDrag() {
  activeDrag = null;
}

export function getActiveDrag(): DraggedBranch | null {
  return activeDrag;
}

export function readDroppedBranch(e: React.DragEvent): DraggedBranch | null {
  try {
    const raw = e.dataTransfer.getData(BRANCH_DRAG_MIME);
    if (raw) {
      const parsed = JSON.parse(raw) as DraggedBranch;
      if (parsed && typeof parsed.name === "string") return parsed;
    }
  } catch {
    /* fallback below */
  }
  return activeDrag;
}
