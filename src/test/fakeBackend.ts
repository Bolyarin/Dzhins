import { mockIPC } from "@tauri-apps/api/mocks";
import type { AppError, ErrorCode } from "../api/errors";
import type { OpenTree, TreeListItem } from "../api/trees";

export const DEFAULT_FOLDER = "C:\\Users\\me\\Documents\\Dzhins";

export interface Call {
  cmd: string;
  args: Record<string, unknown>;
}

/** A start-screen row for tests. */
export function treeItem(name: string, overrides: Partial<TreeListItem> = {}): TreeListItem {
  return {
    path: `${DEFAULT_FOLDER}\\${name}.dzhins`,
    name,
    folder: DEFAULT_FOLDER,
    lastOpened: Date.UTC(2026, 10, 28, 12, 0),
    exists: true,
    isOpen: false,
    ...overrides,
  };
}

/**
 * An in-memory stand-in for the Rust commands (`src-tauri/src/commands.rs`),
 * installed with Tauri's IPC mock so the real `invoke` calls reach it.
 */
export class FakeBackend {
  trees: TreeListItem[];
  open: OpenTree | null = null;
  readonly calls: Call[] = [];
  /** What the next "open file/folder" dialog returns (null = cancelled). */
  dialogResult: string | null = null;
  private failures = new Map<string, AppError>();

  constructor(trees: TreeListItem[] = []) {
    this.trees = trees.map((tree) => ({ ...tree }));
    const open = this.trees.find((tree) => tree.isOpen);
    if (open) this.open = toOpenTree(open);
  }

  install(): this {
    mockIPC((cmd, payload) => {
      const args = (payload ?? {}) as Record<string, unknown>;
      this.calls.push({ cmd, args });
      const failure = this.failures.get(cmd);
      if (failure) {
        this.failures.delete(cmd);
        throw failure;
      }
      return this.handle(cmd, args);
    });
    return this;
  }

  /** Makes the next call of `cmd` fail with the given error code. */
  failNext(cmd: string, code: ErrorCode, message = "test failure"): void {
    this.failures.set(cmd, { code, message });
  }

  callsTo(cmd: string): Record<string, unknown>[] {
    return this.calls.filter((call) => call.cmd === cmd).map((call) => call.args);
  }

  private handle(cmd: string, args: Record<string, unknown>): unknown {
    const path = args.path as string;
    switch (cmd) {
      case "list_trees":
        return this.trees.map((tree) => ({ ...tree, isOpen: tree.path === this.open?.path }));
      case "current_tree":
        return this.open;
      case "default_tree_folder":
        return DEFAULT_FOLDER;
      case "create_tree": {
        const folder = args.folder as string;
        const name = (args.name as string).trim();
        const tree = treeItem(name, {
          path: `${folder}\\${name}.dzhins`,
          folder,
          lastOpened: Date.now(),
        });
        this.trees.unshift(tree);
        this.open = toOpenTree(tree);
        return this.open;
      }
      case "open_tree": {
        const tree = this.trees.find((t) => t.path === path) ?? treeItem(fileStem(path), { path });
        this.trees = [tree, ...this.trees.filter((t) => t !== tree)];
        this.open = toOpenTree(tree);
        return this.open;
      }
      case "close_tree":
        this.open = null;
        return null;
      case "rename_tree": {
        const tree = this.find(path);
        tree.name = args.newName as string;
        tree.path = `${tree.folder}\\${tree.name}.dzhins`;
        return tree.path;
      }
      case "duplicate_tree": {
        const source = this.find(path);
        const name = args.newName as string;
        const copy = treeItem(name, {
          folder: source.folder,
          path: `${source.folder}\\${name}.dzhins`,
          lastOpened: null,
        });
        this.trees.unshift(copy);
        return copy.path;
      }
      case "trash_tree":
      case "forget_tree":
        this.trees = this.trees.filter((tree) => tree.path !== path);
        return null;
      case "reveal_tree":
        return null;
      case "plugin:dialog|open":
        return this.dialogResult;
      default:
        throw new Error(`FakeBackend: unexpected command ${cmd}`);
    }
  }

  private find(path: string): TreeListItem {
    const tree = this.trees.find((t) => t.path === path);
    if (!tree) throw new Error(`FakeBackend: no tree at ${path}`);
    return tree;
  }
}

function toOpenTree(tree: TreeListItem): OpenTree {
  return { path: tree.path, name: tree.name, folder: tree.folder, schemaVersion: 1 };
}

function fileStem(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  return file.replace(/\.dzhins$/i, "");
}
