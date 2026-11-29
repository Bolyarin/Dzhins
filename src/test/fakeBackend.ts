import { mockIPC } from "@tauri-apps/api/mocks";
import type { AppError, ErrorCode } from "../api/errors";
import type {
  ChildData,
  FamilyBrief,
  FamilyData,
  NewRelative,
  PersonBrief,
  PersonFamily,
} from "../api/families";
import type { ChangeLabel, HistoryAction, HistoryState } from "../api/history";
import {
  emptyName,
  type EventData,
  type EventSummary,
  type NameFields,
  type Person,
  type PersonData,
  type PersonSummary,
} from "../api/people";
import type { Place, PlaceData, PlaceKind, PlaceSummary } from "../api/places";
import type { OpenTree, TreeListItem } from "../api/trees";
import { dayNumber, type DateValue } from "../lib/dates";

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
    events: [],
    ...overrides,
  };
}

/** An event for tests. */
export function eventData(
  kind: EventData["kind"],
  date: DateValue | null = null,
  place: EventData["place"] = null,
): EventData {
  return { id: null, kind, customKind: "", date, place, description: "" };
}

/** A place for tests. */
export function placeData(
  name: string,
  kind: PlaceKind = "other",
  parentId: number | null = null,
  overrides: Partial<PlaceData> = {},
): PlaceData {
  return { kind, name, parentId, latitude: null, longitude: null, otherNames: [], ...overrides };
}

/** A stored place (the fake keeps places without their usage). */
type StoredPlace = PlaceData & { id: number };

/** A stored family (couple) with its children. */
export type StoredFamily = FamilyData & { id: number };

interface FakeState {
  people: Map<number, Person>;
  places: Map<number, StoredPlace>;
  families: Map<number, StoredFamily>;
}

/** A family for tests. */
export function familyData(
  partner1: number | null,
  partner2: number | null,
  children: number[] = [],
  overrides: Partial<FamilyData> = {},
): FamilyData {
  return {
    kind: "unknown",
    partner1,
    partner2,
    events: [],
    children: children.map((personId) => ({
      personId,
      relation1: "biological",
      relation2: "biological",
    })),
    ...overrides,
  };
}

const shortName = (name: NameFields) => [name.given, name.surname].filter(Boolean).join(" ");

/** A name with some parts filled in. */
export function nameOf(parts: Partial<NameFields>): NameFields {
  return { ...emptyName(), ...parts };
}

interface FakeChange {
  label: ChangeLabel;
  before: FakeState;
  after: FakeState;
}

/** Abbreviations that give the type of a typed place (spec 5.5), as on the Rust side. */
const KIND_PREFIXES: [string, PlaceKind][] = [
  ["мах.", "hamlet"],
  ["с.", "village"],
  ["гр.", "town"],
  ["общ.", "municipality"],
  ["окол.", "district"],
  ["обл.", "province"],
];

/**
 * An in-memory stand-in for the Rust commands (`src-tauri/src/commands/`),
 * installed with Tauri's IPC mock so the real `invoke` calls reach it.
 */
export class FakeBackend {
  trees: TreeListItem[];
  open: OpenTree | null = null;
  /** The people of the open tree, by id. */
  people = new Map<number, Person>();
  /** The places of the open tree, by id. */
  places = new Map<number, StoredPlace>();
  /** The families (couples) of the open tree, by id. */
  families = new Map<number, StoredFamily>();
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

  /** Puts places into the open tree (without undo history). Returns their ids. */
  addPlaces(...places: PlaceData[]): number[] {
    return places.map((data) => this.insertPlace(data));
  }

  /** Puts families into the open tree (without undo history). Returns their ids. */
  addFamilies(...families: FamilyData[]): number[] {
    return families.map((data) => this.insertFamily(data));
  }

  /** The families a person is a child in (for assertions). */
  parentFamiliesOf(personId: number): StoredFamily[] {
    return [...this.families.values()].filter((f) =>
      f.children.some((c) => c.personId === personId),
    );
  }

  /** The families a person is a partner in (for assertions). */
  couplesOf(personId: number): StoredFamily[] {
    return [...this.families.values()].filter(
      (f) => f.partner1 === personId || f.partner2 === personId,
    );
  }

  /** The person with this given name (for assertions). */
  personNamed(given: string): Person | undefined {
    return [...this.people.values()].find((person) => person.name.given === given);
  }

  /** The place with this name (for assertions). */
  placeNamed(name: string): StoredPlace | undefined {
    return [...this.places.values()].find((place) => place.name === name);
  }

  /** "Баня, Пловдив, България". */
  placeTitle(id: number): string {
    const parts: string[] = [];
    let place = this.places.get(id);
    while (place && parts.length < 20) {
      parts.push(place.name);
      place = place.parentId === null ? undefined : this.places.get(place.parentId);
    }
    return parts.join(", ");
  }

  private insert(data: PersonData, id = this.nextId++): number {
    this.people.set(id, {
      ...structuredClone(data),
      otherNames: data.otherNames.map((other) => ({
        ...structuredClone(other),
        id: other.id ?? this.nextId++,
      })),
      events: data.events.map((event) => ({
        ...structuredClone(event),
        id: event.id ?? this.nextId++,
        place:
          event.place && "new" in event.place
            ? { id: this.resolvePlace(event.place.new) }
            : event.place,
      })),
      id,
      updatedAt: Date.UTC(2026, 10, 29, 12, 0) + id,
    });
    return id;
  }

  private insertFamily(data: FamilyData, id = this.nextId++): number {
    this.families.set(id, {
      ...structuredClone(data),
      events: data.events.map((event) => ({
        ...structuredClone(event),
        id: event.id ?? this.nextId++,
        place:
          event.place && "new" in event.place
            ? { id: this.resolvePlace(event.place.new) }
            : event.place,
      })),
      id,
    });
    return id;
  }

  private getFamily(id: number): StoredFamily {
    const family = this.families.get(id);
    if (!family) throw { code: "recordNotFound", message: `family ${id} does not exist` };
    return family;
  }

  private birthDay(personId: number): number | null {
    const person = this.people.get(personId);
    return person ? (this.toSummary(person).birth?.sortDay ?? null) : null;
  }

  private byBirth<T>(items: T[], personOf: (item: T) => number): T[] {
    return [...items].sort((a, b) => {
      const [x, y] = [this.birthDay(personOf(a)), this.birthDay(personOf(b))];
      if (x === null || y === null) return x === null ? (y === null ? 0 : 1) : -1;
      return x - y;
    });
  }

  private brief(personId: number): PersonBrief {
    const person = this.getPerson(personId);
    const date = (kind: EventData["kind"]) =>
      person.events.find((e) => e.kind === kind && e.date)?.date ?? null;
    return {
      id: person.id,
      sex: person.sex,
      name: { ...person.name },
      birth: date("birth"),
      death: date("death"),
    };
  }

  private familyBrief(family: StoredFamily): FamilyBrief {
    const partner = (id: number | null) => (id === null ? null : this.brief(id));
    return {
      id: family.id,
      kind: family.kind,
      partner1: partner(family.partner1),
      partner2: partner(family.partner2),
      date: family.events.find((e) => e.date)?.date ?? null,
      children: this.byBirth(family.children, (c) => c.personId).map((child) => ({
        person: this.brief(child.personId),
        relation1: child.relation1,
        relation2: child.relation2,
      })),
    };
  }

  private familySubject(family: FamilyData): string {
    return [family.partner1, family.partner2]
      .filter((id): id is number => id !== null && this.people.has(id))
      .map((id) => shortName(this.getPerson(id).name))
      .join(" и ");
  }

  private personFamily(personId: number): PersonFamily {
    this.getPerson(personId);
    const parentFamilies = this.parentFamiliesOf(personId);
    const siblings: { id: number; half: boolean }[] = [];
    const addSibling = (id: number, half: boolean) => {
      if (id !== personId && !siblings.some((s) => s.id === id)) siblings.push({ id, half });
    };
    for (const family of parentFamilies)
      family.children.forEach((c) => addSibling(c.personId, false));
    for (const family of parentFamilies) {
      for (const parent of [family.partner1, family.partner2]) {
        if (parent === null) continue;
        for (const other of this.couplesOf(parent)) {
          if (!parentFamilies.includes(other))
            other.children.forEach((c) => addSibling(c.personId, true));
        }
      }
    }
    return {
      parents: parentFamilies.map((f) => this.familyBrief(f)),
      couples: this.couplesOf(personId).map((f) => this.familyBrief(f)),
      siblings: this.byBirth(siblings, (s) => s.id).map((s) => ({
        person: this.brief(s.id),
        half: s.half,
      })),
    };
  }

  /** Like `add_relative` on the Rust side, without most of its checks. */
  private addRelative(personId: number, relative: NewRelative): number {
    const relativeId =
      "existing" in relative.person ? relative.person.existing : this.insert(relative.person.new);
    if (relativeId === personId) {
      throw { code: "relationshipLoop", message: "own relative" };
    }
    const child = (id: number, relation: ChildData["relation1"]): ChildData => ({
      personId: id,
      relation1: relation,
      relation2: relation,
    });
    switch (relative.kind) {
      case "father":
      case "mother": {
        const parents = this.parentFamiliesOf(personId);
        if (parents.some((f) => f.partner1 === relativeId || f.partner2 === relativeId)) {
          throw { code: "alreadyRelated", message: "already a parent" };
        }
        const free = parents.find((f) => f.partner1 === null || f.partner2 === null);
        if (free) {
          const slot = free.partner1 === null ? 1 : 2;
          free[slot === 1 ? "partner1" : "partner2"] = relativeId;
          const own = free.children.find((c) => c.personId === personId);
          if (own) own[slot === 1 ? "relation1" : "relation2"] = relative.relation;
        } else {
          this.insertFamily(
            familyData(relativeId, null, [], {
              children: [{ personId, relation1: relative.relation, relation2: "biological" }],
            }),
          );
        }
        break;
      }
      case "partner":
        this.insertFamily(familyData(personId, relativeId, [], { kind: "marriage" }));
        break;
      case "child": {
        const couples = this.couplesOf(personId);
        let family = relative.familyId === null ? undefined : this.getFamily(relative.familyId);
        if (!family && couples.length === 1) family = couples[0];
        if (!family && couples.length > 1) {
          throw { code: "invalidInput", message: "choose a couple" };
        }
        if (!family) family = this.getFamily(this.insertFamily(familyData(personId, null)));
        family.children.push(child(relativeId, relative.relation));
        break;
      }
      case "sibling": {
        let family = this.parentFamiliesOf(personId)[0];
        if (!family) family = this.getFamily(this.insertFamily(familyData(null, null, [personId])));
        family.children.push(child(relativeId, "biological"));
        break;
      }
    }
    return relativeId;
  }

  /** Takes a deleted person out of their families, like the Rust side. */
  private removeFromFamilies(personId: number): void {
    for (const family of [...this.families.values()]) {
      if (family.partner1 === personId) family.partner1 = null;
      if (family.partner2 === personId) family.partner2 = null;
      family.children = family.children.filter((c) => c.personId !== personId);
      if (family.partner1 === null && family.partner2 === null && family.children.length < 2) {
        this.families.delete(family.id);
      }
    }
  }

  private insertPlace(data: PlaceData, id = this.nextId++): number {
    this.places.set(id, {
      ...structuredClone(data),
      name: data.name.trim(),
      otherNames: data.otherNames
        .filter((other) => other.name.trim() !== "")
        .map((other) => ({ ...structuredClone(other), id: other.id ?? this.nextId++ })),
      id,
    });
    return id;
  }

  /** Finds or creates the places of a typed path, like `resolve_place` in Rust. */
  private resolvePlace(path: string): number {
    let parentId: number | null = null;
    const parts = path
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    for (const part of parts.reverse()) {
      const prefix = KIND_PREFIXES.find(([abbreviation]) =>
        part.toLowerCase().startsWith(abbreviation),
      );
      const name = prefix ? part.slice(prefix[0].length).trim() : part;
      const existing = [...this.places.values()].find(
        (place) => place.parentId === parentId && place.name.toLowerCase() === name.toLowerCase(),
      );
      parentId = existing
        ? existing.id
        : this.insertPlace(placeData(name, prefix?.[1] ?? "other", parentId));
    }
    return parentId as number;
  }

  private getPlace(id: number): StoredPlace {
    const place = this.places.get(id);
    if (!place) throw { code: "recordNotFound", message: `place ${id} does not exist` };
    return place;
  }

  private eventsAt(
    placeId: number,
  ): { personId: number | null; familyId: number | null; names: NameFields[]; event: EventData }[] {
    const at = (event: EventData) =>
      event.place !== null && "id" in event.place && event.place.id === placeId;
    return [
      ...[...this.people.values()].flatMap((person) =>
        person.events.filter(at).map((event) => ({
          personId: person.id,
          familyId: null,
          names: [{ ...person.name }],
          event,
        })),
      ),
      ...[...this.families.values()].flatMap((family) =>
        family.events.filter(at).map((event) => ({
          personId: null,
          familyId: family.id,
          names: [family.partner1, family.partner2]
            .filter((id): id is number => id !== null)
            .map((id) => ({ ...this.getPerson(id).name })),
          event,
        })),
      ),
    ];
  }

  private toSummary(person: Person): PersonSummary {
    const summary = (kind: EventData["kind"]): EventSummary | null => {
      const event = person.events.find((e) => e.kind === kind);
      if (!event) return null;
      const start = event.date?.start;
      return {
        date: event.date,
        sortDay: start
          ? dayNumber(
              event.date?.calendar ?? "gregorian",
              start.year,
              start.month ?? 1,
              start.day ?? 1,
            )
          : null,
        place: event.place && "id" in event.place ? this.placeTitle(event.place.id) : "",
      };
    };
    const died = person.events.some((event) => event.kind === "death" || event.kind === "burial");
    return {
      id: person.id,
      sex: person.sex,
      deceased: person.living === "deceased" || (person.living === "auto" && died),
      name: { ...person.name },
      otherNames: person.otherNames.map((other) => ({ ...other.name })),
      birth: summary("birth"),
      death: summary("death"),
      updatedAt: person.updatedAt,
    };
  }

  private getPerson(id: number): Person {
    const person = this.people.get(id);
    if (!person) throw { code: "recordNotFound", message: `person ${id} does not exist` };
    return person;
  }

  private snapshot(): FakeState {
    return structuredClone({ people: this.people, places: this.places, families: this.families });
  }

  /** Changes the tree as one undo step, like `History::edit` on the Rust side. */
  private edit(action: HistoryAction, subject: string, change: () => void): HistoryState {
    const before = this.snapshot();
    change();
    this.undoStack.push({ label: { action, subject }, before, after: this.snapshot() });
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
        return [...this.people.values()].sort((a, b) => a.id - b.id).map((p) => this.toSummary(p));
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
        return this.edit("deletePerson", short(person.name), () => {
          this.removeFromFamilies(id);
          this.people.delete(id);
        });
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
          const state = structuredClone(cmd === "undo" ? change.before : change.after);
          this.people = state.people;
          this.places = state.places;
          this.families = state.families;
          to.push(change);
        }
        return this.historyState();
      }
      default:
        return this.handleFamilies(cmd, args);
    }
  }

  private handleFamilies(cmd: string, args: Record<string, unknown>): unknown {
    const id = args.id as number;
    switch (cmd) {
      case "person_family":
        return this.personFamily(args.personId as number);
      case "get_family":
        return structuredClone(this.getFamily(id));
      case "update_family": {
        const data = args.family as FamilyData;
        this.getFamily(id);
        if (data.partner1 === null && data.partner2 === null && data.children.length < 2) {
          throw { code: "invalidInput", message: "nobody in the family" };
        }
        return this.edit("editFamily", this.familySubject(data), () => this.insertFamily(data, id));
      }
      case "delete_family": {
        const family = this.getFamily(id);
        return this.edit("deleteFamily", this.familySubject(family), () =>
          this.families.delete(id),
        );
      }
      case "add_relative": {
        const relative = args.relative as NewRelative;
        const personId = args.personId as number;
        this.getPerson(personId);
        const subject =
          "existing" in relative.person
            ? shortName(this.getPerson(relative.person.existing).name)
            : shortName(relative.person.new.name);
        const action =
          `add${relative.kind[0]?.toUpperCase()}${relative.kind.slice(1)}` as HistoryAction;
        // Work on a copy, so a refused change leaves nothing behind.
        const before = this.snapshot();
        let newId = 0;
        try {
          const history = this.edit(action, subject, () => {
            newId = this.addRelative(personId, relative);
          });
          return { value: newId, history };
        } catch (error) {
          this.people = before.people;
          this.places = before.places;
          this.families = before.families;
          throw error;
        }
      }
      default:
        return this.handlePlaces(cmd, args);
    }
  }

  private handlePlaces(cmd: string, args: Record<string, unknown>): unknown {
    const id = args.id as number;
    const data = args.place as PlaceData;
    switch (cmd) {
      case "list_places":
        return [...this.places.values()]
          .sort((a, b) => a.id - b.id)
          .map((place): PlaceSummary => ({
            id: place.id,
            parentId: place.parentId,
            kind: place.kind,
            name: place.name,
            otherNames: place.otherNames.map((other) => other.name),
            latitude: place.latitude,
            longitude: place.longitude,
            eventCount: this.eventsAt(place.id).length,
          }));
      case "get_place": {
        const place: Place = {
          ...structuredClone(this.getPlace(id)),
          usage: this.eventsAt(id).map(({ personId, familyId, names, event }) => ({
            personId,
            familyId,
            names,
            kind: event.kind,
            customKind: event.customKind,
            date: event.date,
          })),
        };
        return place;
      }
      case "create_place": {
        let newId = 0;
        const history = this.edit("addPlace", data.name.trim(), () => {
          newId = this.insertPlace(data);
        });
        return { value: newId, history };
      }
      case "update_place":
        this.getPlace(id);
        return this.edit("editPlace", data.name.trim(), () => this.insertPlace(data, id));
      case "delete_place": {
        const place = this.getPlace(id);
        const children = [...this.places.values()].some((other) => other.parentId === id);
        if (children || this.eventsAt(id).length > 0) {
          throw { code: "recordInUse", message: `place ${id} is in use` };
        }
        return this.edit("deletePlace", place.name, () => this.places.delete(id));
      }
      case "custom_event_kinds":
        return [
          ...new Set(
            [...this.people.values()].flatMap((person) =>
              person.events
                .filter((e) => e.kind === "other" && e.customKind)
                .map((e) => e.customKind),
            ),
          ),
        ].sort();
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
  return { path: tree.path, name: tree.name, folder: tree.folder, schemaVersion: 4 };
}

function fileStem(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  return file.replace(/\.dzhins$/i, "");
}
