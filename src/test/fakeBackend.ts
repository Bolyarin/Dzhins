import { mockIPC } from "@tauri-apps/api/mocks";
import type { AppError, ErrorCode } from "../api/errors";
import type { ChangeLabel, HistoryAction, HistoryState } from "../api/history";
import {
  emptyName,
  type NameFields,
  type Person,
  type PersonData,
  type PersonSummary,
} from "../api/people";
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

/** A person for tests: "Иван Петров" with the rest left empty. */
export function personData(
  given: string,
  surname = "",
  overrides: Partial<PersonData> = {},
): PersonData {
  return {
    sex: "unknown",
    living: "auto",
    name: { ...emptyName(), given, surname },
    otherNames: [],
    ...overrides,
  };
}

/** A name with some parts filled in. */
export function nameOf(parts: Partial<NameFields>): NameFields {
  return { ...emptyName(), ...parts };
}

interface FakeChange {
  label: ChangeLabel;
  before: Map<number, Person>;
  after: Map<number, Person>;
}

/**
 * An in-memory stand-in for the Rust commands (`src-tauri/src/commands/`),
 * installed with Tauri's IPC mock so the real `invoke` calls reach it.
 */
export class FakeBackend {
  trees: TreeListItem[];
  open: OpenTree | null = null;
  /** The people of the open tree, by id. */
  people = new Map<number, Person>();
  readonly calls: Call[] = [];
  /** What the next "open file/folder" dialog returns (null = cancelled). */
  dialogResult: string | null = null;
  private failures = new Map<string, AppError>();
  private nextId = 1;
  private undoStack: FakeChange[] = [];
  private redoStack: FakeChange[] = [];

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

  /** Puts people into the open tree (without undo history). Returns their ids. */
  addPeople(...people: PersonData[]): number[] {
    return people.map((data) => this.insert(data));
  }

  /** The person with this given name (for assertions). */
  personNamed(given: string): Person | undefined {
    return [...this.people.values()].find((person) => person.name.given === given);
  }

  private insert(data: PersonData, id = this.nextId++): number {
    this.people.set(id, {
      ...structuredClone(data),
      otherNames: data.otherNames.map((other) => ({
        ...structuredClone(other),
        id: other.id ?? this.nextId++,
      })),
      id,
      updatedAt: Date.UTC(2026, 10, 29, 12, 0) + id,
    });
    return id;
  }

  private getPerson(id: number): Person {
    const person = this.people.get(id);
    if (!person) throw { code: "recordNotFound", message: `person ${id} does not exist` };
    return person;
  }

  /** Changes the people as one undo step, like `History::edit` on the Rust side. */
  private edit(action: HistoryAction, subject: string, change: () => void): HistoryState {
    const before = structuredClone(this.people);
    change();
    this.undoStack.push({
      label: { action, subject },
      before,
      after: structuredClone(this.people),
    });
    this.redoStack = [];
    return this.historyState();
  }

  private historyState(): HistoryState {
    return {
      undo: this.undoStack.at(-1)?.label ?? null,
      redo: this.redoStack.at(-1)?.label ?? null,
    };
  }

  private handlePeople(cmd: string, args: Record<string, unknown>): unknown {
    const id = args.id as number;
    const data = args.person as PersonData;
    const short = (name: NameFields) => [name.given, name.surname].filter(Boolean).join(" ");
    switch (cmd) {
      case "list_people":
        return [...this.people.values()].sort((a, b) => a.id - b.id).map(toSummary);
      case "get_person":
        return structuredClone(this.getPerson(id));
      case "create_person": {
        let newId = 0;
        const history = this.edit("addPerson", short(data.name), () => {
          newId = this.insert(data);
        });
        return { value: newId, history };
      }
      case "update_person":
        this.getPerson(id);
        return this.edit("editPerson", short(data.name), () => this.insert(data, id));
      case "delete_person": {
        const person = this.getPerson(id);
        return this.edit("deletePerson", short(person.name), () => this.people.delete(id));
      }
      case "add_sample_people": {
        const count = args.count as number;
        return this.edit("addSamplePeople", String(count), () => {
          for (let i = 1; i <= count; i++) this.insert(personData(`Тест ${i}`, "Тестов"));
        });
      }
      case "history_state":
        return this.historyState();
      case "undo":
      case "redo": {
        const [from, to] =
          cmd === "undo" ? [this.undoStack, this.redoStack] : [this.redoStack, this.undoStack];
        const change = from.pop();
        if (change) {
          this.people = structuredClone(cmd === "undo" ? change.before : change.after);
          to.push(change);
        }
        return this.historyState();
      }
      default:
        throw new Error(`FakeBackend: unexpected command ${cmd}`);
    }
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
        return this.handlePeople(cmd, args);
    }
  }

  private find(path: string): TreeListItem {
    const tree = this.trees.find((t) => t.path === path);
    if (!tree) throw new Error(`FakeBackend: no tree at ${path}`);
    return tree;
  }
}

function toOpenTree(tree: TreeListItem): OpenTree {
  return { path: tree.path, name: tree.name, folder: tree.folder, schemaVersion: 2 };
}

function toSummary(person: Person): PersonSummary {
  return {
    id: person.id,
    sex: person.sex,
    deceased: person.living === "deceased",
    name: { ...person.name },
    otherNames: person.otherNames.map((other) => ({ ...other.name })),
    updatedAt: person.updatedAt,
  };
}

function fileStem(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  return file.replace(/\.dzhins$/i, "");
}
