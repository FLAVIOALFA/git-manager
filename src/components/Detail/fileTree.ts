export interface FileTreeFolder<T extends { path: string }> {
  kind: "folder";
  /** Compacted display label, e.g. "src/_v2/modules/alignworks" or "assets". */
  name: string;
  /** Full path key from repo root, e.g. "src/_v2/modules/alignworks". */
  path: string;
  children: FileTreeNode<T>[];
  fileCount: number;
  allFiles: T[];
}

export interface FileTreeLeaf<T extends { path: string }> {
  kind: "file";
  /** Just the filename, e.g. "ProfilePage.tsx". */
  name: string;
  path: string;
  item: T;
}

export type FileTreeNode<T extends { path: string }> = FileTreeFolder<T> | FileTreeLeaf<T>;

export function splitFilePath(path: string): { dir: string; base: string } {
  const i = path.lastIndexOf("/");
  if (i < 0) return { dir: "", base: path };
  return { dir: path.slice(0, i + 1), base: path.slice(i + 1) };
}

function sortNodes<T extends { path: string }>(nodes: FileTreeNode<T>[]): FileTreeNode<T>[] {
  nodes.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  return nodes;
}

function compactAndFinalize<T extends { path: string }>(
  node: FileTreeNode<T>,
): FileTreeNode<T> {
  if (node.kind === "file") return node;

  // Compact chains where a folder has exactly one child and that child is also a folder.
  let cur: FileTreeFolder<T> = node;
  let name = cur.name;
  let path = cur.path;
  while (cur.children.length === 1 && cur.children[0].kind === "folder") {
    const only = cur.children[0];
    name = `${name}/${only.name}`;
    path = only.path;
    cur = only;
  }

  const finalizedChildren = sortNodes(cur.children.map(compactAndFinalize));
  const allFiles: T[] = [];
  for (const ch of finalizedChildren) {
    if (ch.kind === "file") allFiles.push(ch.item);
    else allFiles.push(...ch.allFiles);
  }

  return {
    kind: "folder",
    name,
    path,
    children: finalizedChildren,
    fileCount: allFiles.length,
    allFiles,
  };
}

/**
 * Builds a VS Code / GitKraken-style compacted folder tree from a flat list of file items.
 * Single-child intermediate folders are merged (e.g. `src/_v2/modules/alignworks`),
 * folders are sorted before files alphabetically, and each folder carries `fileCount` & `allFiles`.
 */
export function buildCompactFileTree<T extends { path: string }>(items: T[]): FileTreeNode<T>[] {
  const root: FileTreeNode<T>[] = [];

  for (const item of items) {
    const parts = item.path.split("/").filter(Boolean);
    if (parts.length === 0) continue;

    let cur = root;
    for (let idx = 0; idx < parts.length; idx++) {
      const part = parts[idx];
      const isLeaf = idx === parts.length - 1;
      const fullPath = parts.slice(0, idx + 1).join("/");

      if (isLeaf) {
        cur.push({ kind: "file", name: part, path: item.path, item });
      } else {
        let folder = cur.find(
          (n): n is FileTreeFolder<T> => n.kind === "folder" && n.name === part,
        );
        if (!folder) {
          folder = {
            kind: "folder",
            name: part,
            path: fullPath,
            children: [],
            fileCount: 0,
            allFiles: [],
          };
          cur.push(folder);
        }
        cur = folder.children;
      }
    }
  }

  return sortNodes(root.map(compactAndFinalize));
}

const VIEW_MODE_KEY = "kraken.fileViewMode";

export function loadFileViewMode(): "tree" | "path" {
  try {
    const saved = window.localStorage?.getItem(VIEW_MODE_KEY);
    if (saved === "path" || saved === "tree") return saved;
  } catch {
    /* ignore storage errors */
  }
  return "tree";
}

export function saveFileViewMode(mode: "tree" | "path") {
  try {
    window.localStorage?.setItem(VIEW_MODE_KEY, mode);
  } catch {
    /* ignore storage errors */
  }
}
