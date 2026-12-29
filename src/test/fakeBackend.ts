import { mockIPC } from "@tauri-apps/api/mocks";
import type { Clan, ClanData, Clans } from "../api/clans";
import type { AppError, ErrorCode } from "../api/errors";
import type {
  AncestorNode,
  ChildData,
  DescendantNode,
  Timeline,
  TimelineEvent,
  WholeTree,
  FamilyBrief,
  FamilyData,
  NewRelative,
  PersonBrief,
  PersonFamily,
  SiblingBrief,
} from "../api/families";
import type { ExportReport, ImportPreview, ImportReport, TextEncoding } from "../api/gedcom";
import type { ChangeLabel, HistoryAction, HistoryState } from "../api/history";
import {
  ownerKey,
  sameOwner,
  type LinkInfo,
  type Media,
  type MediaData,
  type MediaKind,
  type MediaOwner,
  type MediaSummary,
  type PhotoChoice,
  type PhotoTag,
  type StoredFile,
} from "../api/media";
import {
  emptyName,
  type ConnectionMark,
  type EventData,
  type EventSummary,
  type NameFields,
  type Person,
  type PersonData,
  type PersonSummary,
  type SelectionStep,
} from "../api/people";
import type { Place, PlaceData, PlaceEvent, PlaceKind, PlaceSummary } from "../api/places";
import type { Association, AssociationData, Label, LabelData } from "../api/relations";
import type { Issue, IssueEvent, IssueKind } from "../api/checks";
import type { DuplicateKind, PersonMerge, PlaceMerge, SourceMerge } from "../api/duplicates";
import type { RelationPath, Relationship, StepKind } from "../api/relationship";
import type {
  CitationData,
  CitationUse,
  RepositoryData,
  RepositorySummary,
  SourceData,
  SourceSummary,
} from "../api/sources";
import type { BackupInfo, BackupSettings, OpenTree, TreeListItem } from "../api/trees";
import type { CalendarEntry, CalendarKind } from "../api/calendar";
import type { Statistics } from "../api/statistics";
import type { Task, TaskData } from "../api/tasks";
import type {
  AncestorEntry,
  DescendantReport,
  FamilyReport,
  ProfileReport,
  ReportEvent,
  ReportPerson,
} from "../api/reports";
import { clanHolders, keepingClans } from "./fakeClans";
import { dayNumber, julianToGregorian, type DateValue } from "../lib/dates";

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
    note: "",
    citations: [],
    nameCitations: [],
    ...overrides,
  };
}

/** An event for tests. */
export function eventData(
  kind: EventData["kind"],
  date: DateValue | null = null,
  place: EventData["place"] = null,
): EventData {
  return {
    id: null,
    kind,
    customKind: "",
    date,
    time: null,
    registered: null,
    bothRites: false,
    place,
    description: "",
    note: "",
    citations: [],
  };
}

/** A place for tests. */
export function placeData(
  name: string,
  kind: PlaceKind = "other",
  parentId: number | null = null,
  overrides: Partial<PlaceData> = {},
): PlaceData {
  return {
    kind,
    name,
    parentId,
    latitude: null,
    longitude: null,
    otherNames: [],
    note: "",
    ...overrides,
  };
}

/** A stored place (the fake keeps places without their usage). */
type StoredPlace = PlaceData & { id: number };

/** A stored family (couple) with its children. */
export type StoredFamily = FamilyData & { id: number };

/** A media item as the fake keeps it. */
export interface StoredMedia {
  id: number;
  fileId: number;
  kind: MediaKind;
  fileName: string;
  title: string;
  date: DateValue | null;
  placeId: number | null;
  description: string;
  note: string;
  addedAt: number;
  links: MediaOwner[];
  tags: PhotoTag[];
}

/** A media item for tests (`addMedia`). */
export function mediaData(fileName: string, overrides: Partial<StoredMedia> = {}): StoredMedia {
  return {
    id: 0,
    fileId: 0,
    kind: kindOf(fileName),
    fileName,
    title: "",
    date: null,
    placeId: null,
    description: "",
    note: "",
    addedAt: Date.UTC(2026, 10, 30, 12, 0),
    links: [],
    tags: [],
    ...overrides,
  };
}

/** The kind of media a file name suggests, roughly like the Rust side. */
function kindOf(fileName: string): MediaKind {
  const extension = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (["jpg", "jpeg", "png", "gif", "webp", "bmp", "tif", "tiff", "heic"].includes(extension))
    return "photo";
  if (["pdf", "doc", "docx", "txt", "odt", "rtf"].includes(extension)) return "document";
  if (["mp3", "wav", "m4a", "ogg", "flac"].includes(extension)) return "audio";
  if (["mp4", "mov", "avi", "mkv", "wmv", "webm"].includes(extension)) return "video";
  return "other";
}

/** Pictures the fake "can read" (they get thumbnails). */
function hasThumbnail(fileName: string): boolean {
  return kindOf(fileName) === "photo" && !fileName.toLowerCase().endsWith(".heic");
}

interface FakeState {
  mainPerson: number | null;
  treeNote: string;
  media: Map<number, StoredMedia>;
  people: Map<number, Person>;
  places: Map<number, StoredPlace>;
  families: Map<number, StoredFamily>;
  sources: Map<number, StoredSource>;
  repositories: Map<number, StoredRepository>;
  associations: Map<number, StoredAssociation>;
  labels: Map<number, StoredLabel>;
  clans: Map<number, Clan>;
  clanMarks: Map<string, boolean>;
  tasks: Map<number, Task>;
  dismissedIssues: Set<string>;
  notDuplicates: Set<string>;
}

type StoredAssociation = AssociationData & { id: number };
type StoredLabel = LabelData & { id: number };

/** A stored source: the repository is kept by id. */
type StoredSource = Omit<SourceData, "repository"> & { id: number; repositoryId: number | null };
type StoredRepository = RepositoryData & { id: number };

/** A citation for tests. */
export function citationData(source: CitationData["source"], page = ""): CitationData {
  return { id: null, source, page, date: null, reliability: null, note: "" };
}

/** A source for tests. */
export function sourceData(title: string, overrides: Partial<SourceData> = {}): SourceData {
  return { title, author: "", publication: "", repository: null, note: "", ...overrides };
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
    note: "",
    citations: [],
    children: children.map((personId) => ({
      personId,
      relation1: "biological",
      relation2: "biological",
      inherit1: "auto",
      inherit2: "auto",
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
  /** The sources and repositories of the open tree, by id. */
  sources = new Map<number, StoredSource>();
  repositories = new Map<number, StoredRepository>();
  /** The media items of the open tree, by id. */
  media = new Map<number, StoredMedia>();
  /** Other relations (spec 5.7) and labels (spec 5.12), by id. */
  associations = new Map<number, StoredAssociation>();
  labels = new Map<number, StoredLabel>();
  /** Clans (spec 5.13) by id, and who was given one (true) or had it taken away (false). */
  clans = new Map<number, Clan>();
  clanMarks = new Map<string, boolean>();
  /** Research tasks (spec 7.6), by id. */
  tasks = new Map<number, Task>();
  /** What `check_tree` finds (see `addIssue`), and the keys marked "not an error". */
  issues: Issue[] = [];
  dismissedIssues = new Set<string>();
  /** What `duplicates` offers (see `addDuplicates`), and the pairs marked "not duplicates". */
  duplicatePairs: { kind: DuplicateKind; first: number; second: number }[] = [];
  notDuplicates = new Set<string>();
  /** What `statistics` answers, with the longest-lived people given by id; by default
   * only the number of people. */
  statisticsAnswer:
    (Omit<Statistics, "oldest"> & { oldest: { person: number; years: number }[] }) | null = null;
  /** What `relationship` answers for a pair of people (see `setRelationship`). */
  relationships = new Map<string, Relationship>();
  /** Every merge asked for, with the choices. */
  merges: { kind: DuplicateKind; keep: number; other: number; choice: unknown }[] = [];
  /** The person the family view starts from. */
  mainPerson: number | null = null;
  /** The note for the whole tree (HTML). */
  treeNote = "";
  /** What `take_launch_file` gives once: the file the app was started with. */
  launchFile: string | null = null;
  backupSettings: BackupSettings = { keep: 10, secondFolder: null };
  /** The backups of each tree, by tree path (newest first). */
  backups = new Map<string, BackupInfo[]>();
  /** What the next `take_backup_warning` returns. */
  backupWarning: AppError | null = null;
  /** What `gedcom_preview` returns (the encoding follows the request). */
  gedcomPreview: ImportPreview = gedcomPreview();
  /** What `import_gedcom` reports. */
  importReport: ImportReport = importReport();
  /** What `export_gedcom` reports. */
  exportReport: ExportReport = {
    people: 120,
    families: 40,
    sources: 3,
    repositories: 1,
    media: 15,
    files: 0,
    livingLimited: 0,
  };
  readonly calls: Call[] = [];
  /** What the next "open file/folder" dialog returns (null = cancelled). */
  dialogResult: string | string[] | null = null;
  /** Puts the records of the file `add_tree` adds into the open tree. */
  treeToAdd: () => void = () => {};
  private failures = new Map<string, AppError>();
  private held = new Map<string, Promise<void>>();
  private nextId = 1;
  private undoStack: FakeChange[] = [];
  private redoStack: FakeChange[] = [];

  constructor(trees: TreeListItem[] = []) {
    this.trees = trees.map((tree) => ({ ...tree }));
    const open = this.trees.find((tree) => tree.isOpen);
    if (open) this.open = toOpenTree(open);
  }

  install(): this {
    mockIPC(
      (cmd, payload) => {
        const args = (payload ?? {}) as Record<string, unknown>;
        this.calls.push({ cmd, args });
        const failure = this.failures.get(cmd);
        if (failure) {
          this.failures.delete(cmd);
          throw failure;
        }
        const held = this.held.get(cmd);
        if (held) return held.then(() => this.handle(cmd, args));
        return this.handle(cmd, args);
      },
      // `emit` from @tauri-apps/api/event reaches the listeners, as from the Rust side.
      { shouldMockEvents: true },
    );
    return this;
  }

  /** Makes the next call of `cmd` fail with the given error code. */
  failNext(cmd: string, code: ErrorCode, message = "test failure"): void {
    this.failures.set(cmd, { code, message });
  }

  /** The calls of `cmd` get their answers only after the returned function is called. */
  hold(cmd: string): () => void {
    let release = () => {};
    this.held.set(cmd, new Promise((resolve) => (release = resolve)));
    return () => {
      this.held.delete(cmd);
      release();
    };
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

  /** Puts media items into the open tree (without undo history). Returns their ids. */
  addMedia(...items: StoredMedia[]): number[] {
    return items.map((item) => {
      const id = this.nextId++;
      this.media.set(id, { ...structuredClone(item), id, fileId: item.fileId || id });
      return id;
    });
  }

  /** Puts sources into the open tree (without undo history). Returns their ids. */
  addSources(...sources: SourceData[]): number[] {
    return sources.map((data) => this.insertSource(data));
  }

  private insertSource(data: SourceData, id = this.nextId++): number {
    const { repository, ...rest } = structuredClone(data);
    this.sources.set(id, {
      ...rest,
      title: rest.title.trim(),
      repositoryId:
        repository === null
          ? null
          : "id" in repository
            ? repository.id
            : this.findOrCreate(this.repositories, "name", repository.new, (name) =>
                this.insertRepository({ name, address: "", note: "" }),
              ),
      id,
    });
    return id;
  }

  private insertRepository(data: RepositoryData, id = this.nextId++): number {
    this.repositories.set(id, { ...structuredClone(data), name: data.name.trim(), id });
    return id;
  }

  private findOrCreate<T extends { id: number }>(
    records: Map<number, T>,
    field: keyof T,
    name: string,
    create: (name: string) => number,
  ): number {
    const wanted = name.trim().toLowerCase();
    const found = [...records.values()].find(
      (record) => String(record[field]).toLowerCase() === wanted,
    );
    return found ? found.id : create(name.trim());
  }

  /** Gives citations ids and turns typed source titles into sources, like Rust. */
  private citations(citations: CitationData[]): CitationData[] {
    return citations.map((citation) => ({
      ...structuredClone(citation),
      id: citation.id ?? this.nextId++,
      source:
        "new" in citation.source
          ? {
              id: this.findOrCreate(this.sources, "title", citation.source.new, (title) =>
                this.insertSource(sourceData(title)),
              ),
            }
          : citation.source,
    }));
  }

  private events(events: EventData[]): EventData[] {
    return events.map((event) => ({
      ...structuredClone(event),
      id: event.id ?? this.nextId++,
      place:
        event.place && "new" in event.place
          ? { id: this.resolvePlace(event.place.new) }
          : event.place,
      citations: this.citations(event.citations),
    }));
  }

  private insert(data: PersonData, id = this.nextId++): number {
    this.people.set(id, {
      ...structuredClone(data),
      otherNames: data.otherNames.map((other) => ({
        ...structuredClone(other),
        id: other.id ?? this.nextId++,
        citations: this.citations(other.citations),
      })),
      events: this.events(data.events),
      citations: this.citations(data.citations),
      nameCitations: this.citations(data.nameCitations),
      id,
      updatedAt: Date.UTC(2026, 10, 29, 12, 0) + id,
      // The form does not change the profile photo nor the labels.
      photo: this.people.get(id)?.photo ?? null,
      labels: this.people.get(id)?.labels ?? [],
      // Worked out when the person is read.
      connection: null,
    });
    return id;
  }

  /** Every citation in the tree with what it is about (for the source form). */
  private allCitations(): CitationUse[] {
    const uses: CitationUse[] = [];
    const use = (
      citation: CitationData,
      record: CitationUse["record"],
      personId: number | null,
      names: NameFields[],
      extra: Partial<CitationUse> = {},
    ) => {
      uses.push({
        citationId: citation.id ?? 0,
        page: citation.page,
        date: citation.date,
        reliability: citation.reliability,
        record,
        personId,
        names,
        name: null,
        nameKind: null,
        eventKind: null,
        eventCustomKind: "",
        eventBothRites: false,
        eventDate: null,
        ...extra,
        // The source id rides along for filtering.
        ...({ sourceId: "id" in citation.source ? citation.source.id : 0 } as object),
      });
    };
    for (const person of this.people.values()) {
      const names = [{ ...person.name }];
      person.citations.forEach((c) => use(c, "person", person.id, names));
      person.nameCitations.forEach((c) =>
        use(c, "name", person.id, names, { name: { ...person.name }, nameKind: "main" }),
      );
      for (const other of person.otherNames) {
        other.citations.forEach((c) =>
          use(c, "name", person.id, names, { name: { ...other.name }, nameKind: other.kind }),
        );
      }
      for (const event of person.events) {
        event.citations.forEach((c) =>
          use(c, "event", person.id, names, {
            eventKind: event.kind,
            eventCustomKind: event.customKind,
            eventBothRites: event.bothRites,
            eventDate: event.date,
          }),
        );
      }
    }
    for (const family of this.families.values()) {
      const partners = [family.partner1, family.partner2].filter((p): p is number => p !== null);
      const names = partners.map((p) => ({ ...this.getPerson(p).name }));
      family.citations.forEach((c) => use(c, "family", partners[0] ?? null, names));
    }
    return uses;
  }

  private citationsOf(sourceId: number): CitationUse[] {
    return this.allCitations().filter(
      (use) => (use as CitationUse & { sourceId: number }).sourceId === sourceId,
    );
  }

  private insertFamily(data: FamilyData, id = this.nextId++): number {
    this.families.set(id, {
      ...structuredClone(data),
      events: this.events(data.events),
      citations: this.citations(data.citations),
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

  /** Like `TreeFile::ancestors`: biological parents first, father first. */
  private ancestors(personId: number, left: number): AncestorNode {
    const families = this.parentFamiliesOf(personId);
    const biological = families.find((family) => {
      const own = family.children.find((c) => c.personId === personId);
      return (
        (family.partner1 !== null && own?.relation1 === "biological") ||
        (family.partner2 !== null && own?.relation2 === "biological")
      );
    });
    const family = biological ?? families[0];
    const parents = [family?.partner1 ?? null, family?.partner2 ?? null]
      .filter((id): id is number => id !== null)
      .sort(
        (a, b) =>
          Number(this.getPerson(a).sex === "female") - Number(this.getPerson(b).sex === "female"),
      );
    return {
      person: this.brief(personId),
      parents: left <= 1 ? [] : parents.map((id) => this.ancestors(id, left - 1)),
      hasMore: left <= 1 && parents.length > 0,
    };
  }

  /** The events of a person or a couple for a timeline (like `read_events`). */
  private timelineEvents(
    events: EventData[],
    relation: TimelineEvent["relation"],
    person: PersonBrief | null,
    onlyLife = false,
  ): TimelineEvent[] {
    return events
      .filter((event) => !onlyLife || event.kind === "birth" || event.kind === "death")
      .map((event) => {
        const start = event.date?.start;
        return {
          id: event.id as number,
          kind: event.kind,
          customKind: event.customKind,
          date: event.date,
          time: event.time,
          registered: event.registered ? structuredClone(event.registered) : null,
          bothRites: event.bothRites,
          sortDay: start
            ? dayNumber(
                event.date?.calendar ?? "gregorian",
                start.year,
                start.month ?? 1,
                start.day ?? 1,
              )
            : null,
          place: event.place && "id" in event.place ? this.placeTitle(event.place.id) : "",
          description: event.description,
          relation,
          person,
        };
      });
  }

  private timelineSubject(personId: number): Timeline["subjects"][number] {
    const day = (kinds: string[]) => {
      const days = this.timelineEvents(this.getPerson(personId).events, "own", null)
        .filter((event) => kinds.includes(event.kind) && event.sortDay !== null)
        .map((event) => event.sortDay as number);
      return days.length > 0 ? Math.min(...days) : null;
    };
    return {
      person: this.brief(personId),
      bornOn: day(["birth"]),
      diedOn: day(["death", "burial"]),
    };
  }

  private sortedTimeline(events: TimelineEvent[]): TimelineEvent[] {
    // The order of `EventKind` on the Rust side: births first, deaths last.
    const order = [
      "birth",
      "baptism",
      "education",
      "occupation",
      "residence",
      "migration",
      "military",
      "religion",
      "award",
      "engagement",
      "civil_marriage",
      "church_marriage",
      "separation",
      "divorce",
      "other",
      "death",
      "burial",
    ];
    return events.sort(
      (a, b) =>
        Number(a.sortDay === null) - Number(b.sortDay === null) ||
        (a.sortDay ?? 0) - (b.sortDay ?? 0) ||
        order.indexOf(a.kind) - order.indexOf(b.kind) ||
        Number(a.time === null) - Number(b.time === null) ||
        (a.time ?? "").localeCompare(b.time ?? "") ||
        a.id - b.id,
    );
  }

  /** Like `TreeFile::timeline`. */
  private reportEvents(events: EventData[]): ReportEvent[] {
    return events.map((event) => ({
      kind: event.kind,
      customKind: event.customKind,
      date: event.date ? structuredClone(event.date) : null,
      time: event.time,
      registered: event.registered ? structuredClone(event.registered) : null,
      bothRites: event.bothRites,
      place: !event.place
        ? ""
        : "id" in event.place
          ? this.placeTitle(event.place.id)
          : event.place.new,
      description: event.description,
    }));
  }

  /** Like the real reports (spec 7.4), from the fake's own data. */
  private reportPerson(personId: number, all = false): ReportPerson {
    const vital = ["birth", "baptism", "death", "burial"];
    return {
      person: this.brief(personId),
      events: this.reportEvents(
        this.getPerson(personId).events.filter((event) => all || vital.includes(event.kind)),
      ),
    };
  }

  private reportProfile(personId: number): ProfileReport {
    const person = this.getPerson(personId);
    const family = this.personFamily(personId);
    const parents = family.parents
      .flatMap((couple) => [couple.partner1, couple.partner2])
      .filter((parent): parent is PersonBrief => parent !== null);
    return {
      person: this.reportPerson(personId, true),
      otherNames: person.otherNames.map((other) => ({
        kind: other.kind,
        name: { ...other.name },
        date: other.date ?? null,
      })),
      clans: (clanHolders(this).get(personId) ?? []).map(({ clanId, founder }) => ({
        name: this.clans.get(clanId)?.name ?? "",
        note: this.clans.get(clanId)?.note ?? "",
        founder: founder === null ? null : this.brief(founder),
      })),
      parents,
      siblings: family.siblings,
      couples: family.couples.map((couple) => ({
        family: couple.id,
        kind: couple.kind,
        partner: [couple.partner1, couple.partner2].find((p) => p && p.id !== personId) ?? null,
        events: this.reportEvents(this.getFamily(couple.id).events),
        children: couple.children.map((child) => child.person),
      })),
      note: person.note,
      sources: [],
    };
  }

  private reportFamily(familyId: number): FamilyReport {
    const family = this.getFamily(familyId);
    const partnersOf = (id: number) =>
      this.couplesOf(id)
        .map((couple) => (couple.partner1 === id ? couple.partner2 : couple.partner1))
        .filter((partner): partner is number => partner !== null)
        .map((partner) => this.brief(partner));
    return {
      family: familyId,
      kind: family.kind,
      partners: [family.partner1, family.partner2]
        .filter((id): id is number => id !== null)
        .map((id) => ({
          person: this.reportPerson(id),
          parents: this.ancestors(id, 2).parents.map((parent) => parent.person),
        })),
      events: this.reportEvents(family.events),
      children: this.byBirth(family.children, (child) => child.personId).map((child) => ({
        person: this.reportPerson(child.personId),
        relations: [child.relation1, child.relation2],
        partners: partnersOf(child.personId),
      })),
      note: family.note,
    };
  }

  private reportAncestors(personId: number, generations: number): AncestorEntry[] {
    const entries: AncestorEntry[] = [];
    const walk = (node: AncestorNode, number: number) => {
      entries.push({ number, person: this.reportPerson(node.person.id) });
      const [first, second] = node.parents;
      if (first && second) {
        walk(first, 2 * number);
        walk(second, 2 * number + 1);
      } else if (first) {
        walk(first, 2 * number + Number(first.person.sex === "female"));
      }
    };
    walk(this.ancestors(personId, generations), 1);
    return entries.sort((a, b) => a.number - b.number);
  }

  private reportDescendants(personId: number, left: number): DescendantReport {
    const couples = this.couplesOf(personId);
    return {
      person: this.reportPerson(personId),
      couples: couples.map((couple) => {
        const partner = couple.partner1 === personId ? couple.partner2 : couple.partner1;
        return {
          family: couple.id,
          partner: partner === null ? null : this.reportPerson(partner),
          events: this.reportEvents(couple.events),
          children:
            left <= 1
              ? []
              : this.byBirth(couple.children, (child) => child.personId).map((child) =>
                  this.reportDescendants(child.personId, left - 1),
                ),
        };
      }),
      hasMore: left <= 1 && couples.some((couple) => couple.children.length > 0),
    };
  }

  private statistics(): Statistics {
    const answer = this.statisticsAnswer;
    if (answer) {
      return {
        ...structuredClone(answer),
        oldest: answer.oldest.map(({ person, years }) => ({ person: this.brief(person), years })),
      };
    }
    const people = this.people.size;
    const holders = clanHolders(this);
    return {
      people,
      bySex: { male: 0, female: 0, other: 0, unknown: people },
      living: people,
      deceased: 0,
      couples: 0,
      childrenPerCouple: null,
      places: 0,
      sources: 0,
      media: 0,
      maleNames: [],
      femaleNames: [],
      surnames: [],
      lifespan: null,
      maleLifespan: null,
      femaleLifespan: null,
      lifespanByCentury: [],
      oldest: [],
      birthsByDecade: [],
      clans: [...this.clans.values()].map(({ id, name, color }) => {
        const members = [...holders]
          .filter(([, held]) => held.some((clan) => clan.clanId === id))
          .map(([person]) => this.brief(person));
        return {
          id,
          name,
          color,
          people: members.length,
          men: members.filter((person) => person.sex === "male").length,
          women: members.filter((person) => person.sex === "female").length,
          living: members.filter((person) => !person.deceased).length,
        };
      }),
      withoutClan: people - holders.size,
    };
  }

  /** Like the real calendar (spec 6.15), but a person's first exact birth (or death) is
   * the first in the list, not the earliest. */
  private calendar(months: number[]): CalendarEntry[] {
    const newStyle = (date: DateValue | null) => {
      const start = date?.kind === "plain" ? date.start : undefined;
      if (!start?.month || !start.day) return null;
      const part = { year: start.year, month: start.month, day: start.day };
      return date?.calendar === "julian" ? julianToGregorian(part) : part;
    };
    const entries: CalendarEntry[] = [];
    const add = (event: EventData, people: number[], family: number | null, living: boolean) => {
      const day = newStyle(event.date);
      if (!day || !months.includes(day.month) || !event.date) return;
      entries.push({
        id: event.id as number,
        kind: event.kind as CalendarKind,
        bothRites: event.bothRites,
        date: structuredClone(event.date),
        ...day,
        people: people.map((id) => this.brief(id)),
        family,
        living,
      });
    };
    for (const person of this.people.values()) {
      for (const kind of ["birth", "death"] as const) {
        const event = person.events.find((e) => e.kind === kind && newStyle(e.date));
        const living = kind === "birth" && !this.brief(person.id).deceased;
        if (event) add(event, [person.id], null, living);
      }
    }
    for (const family of this.families.values()) {
      const partners = [family.partner1, family.partner2].filter((id) => id !== null);
      const ended = family.events.some((e) => e.kind === "separation" || e.kind === "divorce");
      const living =
        partners.length === 2 && !ended && partners.every((id) => !this.brief(id).deceased);
      for (const event of family.events) {
        if (event.kind === "civil_marriage" || event.kind === "church_marriage") {
          add(event, partners, family.id, living);
        }
      }
    }
    const order: CalendarKind[] = ["birth", "civil_marriage", "church_marriage", "death"];
    return entries.sort(
      (a, b) =>
        a.month - b.month ||
        a.day - b.day ||
        order.indexOf(a.kind) - order.indexOf(b.kind) ||
        a.year - b.year ||
        a.id - b.id,
    );
  }

  private timeline(personId: number): Timeline {
    const person = this.getPerson(personId);
    const events = this.timelineEvents(person.events, "own", this.brief(personId));
    const relatives: [number, TimelineEvent["relation"]][] = [];
    for (const family of this.parentFamiliesOf(personId)) {
      for (const parent of [family.partner1, family.partner2]) {
        if (parent !== null) relatives.push([parent, "parent"]);
      }
      for (const child of family.children) relatives.push([child.personId, "sibling"]);
    }
    const couples: Timeline["couples"] = [];
    for (const family of this.couplesOf(personId)) {
      const partner = family.partner1 === personId ? family.partner2 : family.partner1;
      const brief = partner === null ? null : this.brief(partner);
      events.push(...this.timelineEvents(family.events, "couple", brief));
      if (partner !== null) relatives.push([partner, "partner"]);
      couples.push({ id: family.id, partner: brief });
      for (const child of family.children) {
        relatives.push([child.personId, "child"]);
        for (const grandFamily of this.couplesOf(child.personId)) {
          for (const grand of grandFamily.children) relatives.push([grand.personId, "grandchild"]);
        }
      }
    }
    const seen = new Set([personId]);
    for (const [id, relation] of relatives) {
      if (seen.has(id)) continue;
      seen.add(id);
      events.push(
        ...this.timelineEvents(this.getPerson(id).events, relation, this.brief(id), true),
      );
    }
    return {
      subjects: [this.timelineSubject(personId)],
      couples,
      events: this.sortedTimeline(events),
    };
  }

  /** Like `TreeFile::family_timeline`. */
  private familyTimeline(familyId: number): Timeline {
    const family = this.getFamily(familyId);
    const partners = [family.partner1, family.partner2].filter((id): id is number => id !== null);
    const events = partners.flatMap((id) =>
      this.timelineEvents(this.getPerson(id).events, "own", this.brief(id)),
    );
    events.push(...this.timelineEvents(family.events, "couple", null));
    const seen = new Set(partners);
    for (const child of family.children) {
      if (seen.has(child.personId)) continue;
      seen.add(child.personId);
      events.push(
        ...this.timelineEvents(
          this.getPerson(child.personId).events,
          "child",
          this.brief(child.personId),
          true,
        ),
      );
    }
    return {
      subjects: partners.map((id) => this.timelineSubject(id)),
      couples: [],
      events: this.sortedTimeline(events),
    };
  }

  /** Like `TreeFile::whole_tree`: everyone connected, breadth first. */
  private wholeTree(personId: number): WholeTree {
    this.getPerson(personId);
    const order = [personId];
    const families: WholeTree["families"] = [];
    const seenFamilies = new Set<number>();
    for (let head = 0; head < order.length; head++) {
      const current = order[head] as number;
      for (const family of [...this.parentFamiliesOf(current), ...this.couplesOf(current)]) {
        if (seenFamilies.has(family.id)) continue;
        seenFamilies.add(family.id);
        const partners = [family.partner1, family.partner2].filter(
          (id): id is number => id !== null,
        );
        const children = this.byBirth(family.children, (c) => c.personId).map((c) => c.personId);
        for (const id of [...partners, ...children]) if (!order.includes(id)) order.push(id);
        families.push({ id: family.id, partners, children });
      }
    }
    return { people: order.map((id) => this.brief(id)), families };
  }

  /** Like `connection_marks` in `connections.rs`. */
  private connectionMarks(): Map<number, ConnectionMark> {
    const groups: number[][] = [];
    for (const id of [...this.people.keys()].sort((a, b) => a - b)) {
      if (groups.some((group) => group.includes(id))) continue;
      groups.push(this.wholeTree(id).people.map((person) => person.id));
    }
    const main = this.mainPerson;
    const mainGroup =
      main === null
        ? groups.reduce<number[]>((best, group) => (group.length > best.length ? group : best), [])
        : groups.find((group) => group.includes(main));
    const marks = new Map<number, ConnectionMark>();
    for (const group of groups) {
      if (group.length > 1 && group === mainGroup) continue;
      for (const id of group) marks.set(id, group.length === 1 ? "unconnected" : "separateBranch");
    }
    return marks;
  }

  /** Like `TreeFile::descendants`. */
  private descendants(personId: number, left: number): DescendantNode {
    const partners: PersonBrief[] = [];
    const children: number[] = [];
    for (const couple of this.couplesOf(personId)) {
      const partner = couple.partner1 === personId ? couple.partner2 : couple.partner1;
      if (partner !== null) partners.push(this.brief(partner));
      for (const child of this.byBirth(couple.children, (c) => c.personId)) {
        if (!children.includes(child.personId)) children.push(child.personId);
      }
    }
    return {
      person: this.brief(personId),
      partners,
      children: left <= 1 ? [] : children.map((id) => this.descendants(id, left - 1)),
      hasMore: left <= 1 && children.length > 0,
    };
  }

  private brief(personId: number): PersonBrief {
    const person = this.getPerson(personId);
    const date = (kind: EventData["kind"]) =>
      person.events.find((e) => e.kind === kind && e.date)?.date ?? null;
    const births = person.events.filter((e) => e.kind === "birth");
    const birth = births.find((e) => e.date) ?? births[0];
    return {
      id: person.id,
      sex: person.sex,
      name: { ...person.name },
      birth: date("birth"),
      death: date("death"),
      birthPlace: birth?.place && "id" in birth.place ? this.placeTitle(birth.place.id) : "",
      birthTime: birth?.time ?? null,
      birthRegistered: birth?.registered ?? null,
      deceased: this.toSummary(person).deceased,
      photo: person.photo ? structuredClone(person.photo) : null,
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
      person: this.brief(personId),
      parents: parentFamilies.map((f) => this.familyBrief(f)),
      couples: this.couplesOf(personId).map((f) => this.familyBrief(f)),
      siblings: this.byBirth(siblings, (s) => s.id).map((s) => ({
        person: this.brief(s.id),
        half: s.half,
        position: this.siblingPosition(s.id, personId),
      })),
    };
  }

  private siblingPosition(sibling: number, person: number): SiblingBrief["position"] {
    const [theirs, own] = [this.birthDay(sibling), this.birthDay(person)];
    if (theirs === null || own === null) return "unknown";
    return theirs < own || (theirs === own && sibling < person) ? "older" : "younger";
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
      inherit1: "auto",
      inherit2: "auto",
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
              children: [
                {
                  personId,
                  relation1: relative.relation,
                  relation2: "biological",
                  inherit1: "auto",
                  inherit2: "auto",
                },
              ],
            }),
          );
        }
        break;
      }
      case "partner": {
        // A couple with an empty place is filled; otherwise a new couple.
        const open = relative.familyId === null ? undefined : this.families.get(relative.familyId);
        if (open && open.partner1 === null) open.partner1 = relativeId;
        else if (open && open.partner2 === null) open.partner2 = relativeId;
        else this.insertFamily(familyData(personId, relativeId, [], { kind: "marriage" }));
        break;
      }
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

  private deletePerson(id: number): void {
    if (this.mainPerson === id) this.mainPerson = null;
    this.removeFromFamilies(id);
    for (const [key, association] of this.associations) {
      if (association.personId === id || association.associateId === id) {
        this.associations.delete(key);
      }
    }
    for (const task of this.tasks.values()) {
      task.people = task.people.filter((person) => person !== id);
    }
    for (const key of [...this.clanMarks.keys()]) {
      if (key.startsWith(`${id}:`)) this.clanMarks.delete(key);
    }
    this.people.delete(id);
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

  private eventsAt(placeId: number): {
    personId: number | null;
    familyId: number | null;
    people: PlaceEvent["people"];
    event: EventData;
  }[] {
    const at = (event: EventData) =>
      event.place !== null && "id" in event.place && event.place.id === placeId;
    return [
      ...[...this.people.values()].flatMap((person) =>
        person.events.filter(at).map((event) => ({
          personId: person.id,
          familyId: null,
          people: [{ id: person.id, name: { ...person.name } }],
          event,
        })),
      ),
      ...[...this.families.values()].flatMap((family) =>
        family.events.filter(at).map((event) => ({
          personId: null,
          familyId: family.id,
          people: [family.partner1, family.partner2]
            .filter((id): id is number => id !== null)
            .map((id) => ({ id, name: { ...this.getPerson(id).name } })),
          event,
        })),
      ),
    ];
  }

  private toSummary(person: Person, marks = new Map<number, ConnectionMark>()): PersonSummary {
    const summary = (kind: EventData["kind"]): EventSummary | null => {
      const event = person.events.find((e) => e.kind === kind);
      if (!event) return null;
      const start = event.date?.start;
      return {
        date: event.date,
        time: event.time,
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
      labels: [...person.labels],
      connection: marks.get(person.id) ?? null,
    };
  }

  private getPerson(id: number): Person {
    const person = this.people.get(id);
    if (!person) throw { code: "recordNotFound", message: `person ${id} does not exist` };
    return person;
  }

  private snapshot(): FakeState {
    return structuredClone({
      mainPerson: this.mainPerson,
      treeNote: this.treeNote,
      media: this.media,
      people: this.people,
      places: this.places,
      families: this.families,
      sources: this.sources,
      repositories: this.repositories,
      associations: this.associations,
      labels: this.labels,
      clans: this.clans,
      clanMarks: this.clanMarks,
      tasks: this.tasks,
      dismissedIssues: this.dismissedIssues,
      notDuplicates: this.notDuplicates,
    });
  }

  private restore(snapshot: FakeState): void {
    const state = structuredClone(snapshot);
    this.mainPerson = state.mainPerson;
    this.treeNote = state.treeNote;
    this.media = state.media;
    this.people = state.people;
    this.places = state.places;
    this.families = state.families;
    this.sources = state.sources;
    this.repositories = state.repositories;
    this.associations = state.associations;
    this.labels = state.labels;
    this.tasks = state.tasks;
    this.dismissedIssues = state.dismissedIssues;
    this.notDuplicates = state.notDuplicates;
    this.clans = state.clans;
    this.clanMarks = state.clanMarks;
  }

  /** How many people would lose a clan by a change, which is not kept. */
  private previewClans(change: () => void): number {
    const before = this.snapshot();
    const count = keepingClans(this, change);
    this.restore(before);
    return count;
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
      case "list_people": {
        const marks = this.connectionMarks();
        return [...this.people.values()]
          .sort((a, b) => a.id - b.id)
          .map((p) => this.toSummary(p, marks));
      }
      case "extend_selection": {
        const chosen = new Set((args.people as number[]).filter((one) => this.people.has(one)));
        for (const one of [...chosen])
          this.addAround(one, args.add as SelectionStep | null, chosen);
        return [...chosen].sort((a, b) => a - b);
      }
      case "get_person":
        return structuredClone({
          ...this.getPerson(id),
          connection: this.connectionMarks().get(id) ?? null,
        });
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
          keepingClans(this, () => this.deletePerson(id));
        });
      }
      case "preview_delete_person":
        this.getPerson(id);
        return this.previewClans(() => this.deletePerson(id));
      case "main_person":
        return this.mainPerson;
      case "tree_note":
        return this.treeNote;
      case "set_tree_note": {
        const note = (args.note as string).trim();
        if (note === this.treeNote) return this.historyState();
        return this.edit("editTreeNote", "", () => {
          this.treeNote = note;
        });
      }
      case "set_main_person": {
        const personId = args.personId as number | null;
        const subject = personId === null ? "" : short(this.getPerson(personId).name);
        return this.edit("setMainPerson", subject, () => {
          this.mainPerson = personId;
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
          this.restore(cmd === "undo" ? change.before : change.after);
          to.push(change);
        }
        return this.historyState();
      }
      default:
        return this.handleFamilies(cmd, args);
    }
  }

  /** Puts the ancestors, descendants or partners of a person into a set. */
  private addAround(personId: number, step: SelectionStep | null, into: Set<number>): void {
    if (step === null) return;
    const partners = (family: StoredFamily) =>
      [family.partner1, family.partner2].filter((one): one is number => one !== null);
    const next =
      step === "ancestors"
        ? this.parentFamiliesOf(personId).flatMap(partners)
        : step === "descendants"
          ? this.couplesOf(personId).flatMap((f) => f.children.map((child) => child.personId))
          : this.couplesOf(personId).flatMap(partners);
    for (const one of next) {
      into.add(one);
      if (step !== "partners") this.addAround(one, step, into);
    }
  }

  private handleFamilies(cmd: string, args: Record<string, unknown>): unknown {
    const id = args.id as number;
    switch (cmd) {
      case "person_family":
        return this.personFamily(args.personId as number);
      case "ancestors":
        return this.ancestors(args.personId as number, args.generations as number);
      case "descendants":
        return this.descendants(args.personId as number, args.generations as number);
      case "whole_tree":
        return this.wholeTree(args.personId as number);
      case "timeline":
        return this.timeline(args.personId as number);
      case "calendar":
        return this.calendar(args.months as number[]);
      case "statistics":
        return this.statistics();
      case "report_profile":
        return this.reportProfile(args.personId as number);
      case "report_family":
        return this.reportFamily(args.familyId as number);
      case "report_ancestors":
        return this.reportAncestors(args.personId as number, args.generations as number);
      case "report_descendants":
        return this.reportDescendants(args.personId as number, args.generations as number);
      case "save_export":
      case "open_export":
        return null;
      case "family_timeline":
        return this.familyTimeline(args.familyId as number);
      case "get_family":
        return structuredClone(this.getFamily(id));
      case "update_family": {
        const data = args.family as FamilyData;
        this.getFamily(id);
        if (data.partner1 === null && data.partner2 === null && data.children.length < 2) {
          throw { code: "invalidInput", message: "nobody in the family" };
        }
        return this.edit("editFamily", this.familySubject(data), () => {
          keepingClans(this, () => this.insertFamily(data, id));
        });
      }
      case "preview_update_family":
        this.getFamily(id);
        return this.previewClans(() => this.insertFamily(args.family as FamilyData, id));
      case "preview_delete_family":
        this.getFamily(id);
        return this.previewClans(() => this.families.delete(id));
      case "delete_family": {
        const family = this.getFamily(id);
        return this.edit("deleteFamily", this.familySubject(family), () => {
          keepingClans(this, () => this.families.delete(id));
        });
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
          this.sources = before.sources;
          this.repositories = before.repositories;
          throw error;
        }
      }
      default:
        return this.handleSources(cmd, args);
    }
  }

  private handleSources(cmd: string, args: Record<string, unknown>): unknown {
    const id = args.id as number;
    switch (cmd) {
      case "list_sources":
        return [...this.sources.values()].map((source): SourceSummary => ({
          id: source.id,
          title: source.title,
          author: source.author,
          publication: source.publication,
          repositoryId: source.repositoryId,
          citationCount: this.citationsOf(source.id).length,
        }));
      case "get_source": {
        const source = this.sources.get(id);
        if (!source) throw { code: "recordNotFound", message: `source ${id}` };
        const { repositoryId, ...rest } = structuredClone(source);
        return {
          ...rest,
          repository: repositoryId === null ? null : { id: repositoryId },
          usage: this.citationsOf(id),
        };
      }
      case "create_source": {
        const data = args.source as SourceData;
        let newId = 0;
        const history = this.edit("addSource", data.title.trim(), () => {
          newId = this.insertSource(data);
        });
        return { value: newId, history };
      }
      case "update_source": {
        const data = args.source as SourceData;
        return this.edit("editSource", data.title.trim(), () => this.insertSource(data, id));
      }
      case "delete_source": {
        const source = this.sources.get(id);
        if (!source) throw { code: "recordNotFound", message: `source ${id}` };
        if (this.citationsOf(id).length > 0) throw { code: "recordInUse", message: "cited" };
        return this.edit("deleteSource", source.title, () => {
          this.sources.delete(id);
          for (const task of this.tasks.values()) {
            task.sources = task.sources.filter((other) => other !== id);
          }
        });
      }
      case "list_repositories":
        return [...this.repositories.values()].map((repository): RepositorySummary => ({
          id: repository.id,
          name: repository.name,
          address: repository.address,
          sourceCount: [...this.sources.values()].filter((s) => s.repositoryId === repository.id)
            .length,
        }));
      case "get_repository": {
        const repository = this.repositories.get(id);
        if (!repository) throw { code: "recordNotFound", message: `repository ${id}` };
        return {
          ...structuredClone(repository),
          sources: [...this.sources.values()].filter((s) => s.repositoryId === id).map((s) => s.id),
        };
      }
      case "create_repository": {
        const data = args.repository as RepositoryData;
        let newId = 0;
        const history = this.edit("addRepository", data.name.trim(), () => {
          newId = this.insertRepository(data);
        });
        return { value: newId, history };
      }
      case "update_repository": {
        const data = args.repository as RepositoryData;
        return this.edit("editRepository", data.name.trim(), () => this.insertRepository(data, id));
      }
      case "delete_repository": {
        const repository = this.repositories.get(id);
        if (!repository) throw { code: "recordNotFound", message: `repository ${id}` };
        if ([...this.sources.values()].some((s) => s.repositoryId === id)) {
          throw { code: "recordInUse", message: "holds sources" };
        }
        return this.edit("deleteRepository", repository.name, () => this.repositories.delete(id));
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
          usage: this.eventsAt(id).map(({ personId, familyId, people, event }) => ({
            personId,
            familyId,
            names: people.map(({ name }) => name),
            kind: event.kind,
            customKind: event.customKind,
            bothRites: event.bothRites,
            date: event.date,
          })),
        };
        return place;
      }
      case "place_events": {
        this.getPlace(id);
        const inside = [id];
        for (const parent of inside) {
          for (const place of this.places.values()) {
            if (place.parentId === parent) inside.push(place.id);
          }
        }
        const day = ({ date }: PlaceEvent) =>
          date?.start
            ? dayNumber(
                date.calendar ?? "gregorian",
                date.start.year,
                date.start.month ?? 1,
                date.start.day ?? 1,
              )
            : Infinity;
        return inside
          .flatMap((placeId) =>
            this.eventsAt(placeId).map(({ people, event }): PlaceEvent => ({
              id: event.id as number,
              placeId,
              people,
              kind: event.kind,
              customKind: event.customKind,
              bothRites: event.bothRites,
              date: event.date,
            })),
          )
          .sort((a, b) => (day(a) === day(b) ? a.id - b.id : day(a) - day(b)));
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
        return this.handleMedia(cmd, args);
    }
  }

  private mediaKey(media: StoredMedia): string {
    return `file${media.fileId}`;
  }

  private getMedia(id: number): StoredMedia {
    const media = this.media.get(id);
    if (!media) throw { code: "recordNotFound", message: `media ${id} does not exist` };
    return media;
  }

  /** The event with this id, with its owner. */
  private findEvent(
    id: number,
  ): { event: EventData; personId: number | null; familyId: number | null } | null {
    for (const person of this.people.values()) {
      const event = person.events.find((e) => e.id === id);
      if (event) return { event, personId: person.id, familyId: null };
    }
    for (const family of this.families.values()) {
      const event = family.events.find((e) => e.id === id);
      if (event) return { event, personId: null, familyId: family.id };
    }
    return null;
  }

  private ownerExists(owner: MediaOwner): boolean {
    if ("person" in owner) return this.people.has(owner.person);
    if ("family" in owner) return this.families.has(owner.family);
    if ("event" in owner) return this.findEvent(owner.event) !== null;
    if ("source" in owner) return this.sources.has(owner.source);
    return this.places.has(owner.place);
  }

  /** The links whose records still exist (deleting a record takes its media off). */
  private liveLinks(media: StoredMedia): MediaOwner[] {
    return media.links.filter((owner) => this.ownerExists(owner));
  }

  private mediaSummary(media: StoredMedia): MediaSummary {
    const start = media.date?.start;
    return {
      tag: null,
      id: media.id,
      kind: media.kind,
      title: media.title,
      fileName: media.fileName,
      date: media.date,
      dateSort: start
        ? dayNumber(
            media.date?.calendar ?? "gregorian",
            start.year,
            start.month ?? 1,
            start.day ?? 1,
          )
        : null,
      description: media.description,
      addedAt: media.addedAt,
      key: this.mediaKey(media),
      thumbnail: hasThumbnail(media.fileName),
      size: 1000 * media.fileId,
      linkCount: this.liveLinks(media).length,
      width: hasThumbnail(media.fileName) ? 800 : null,
      height: hasThumbnail(media.fileName) ? 600 : null,
    };
  }

  private describeOwner(owner: MediaOwner): LinkInfo {
    const info: LinkInfo = {
      owner,
      personId: null,
      names: [],
      eventKind: null,
      eventCustomKind: "",
      eventBothRites: false,
      eventDate: null,
      title: "",
    };
    const couple = (familyId: number) => {
      const family = this.families.get(familyId);
      const partners = [family?.partner1 ?? null, family?.partner2 ?? null].filter(
        (id): id is number => id !== null && this.people.has(id),
      );
      info.personId = partners[0] ?? null;
      info.names = partners.map((id) => ({ ...this.getPerson(id).name }));
    };
    if ("person" in owner) {
      info.personId = owner.person;
      info.names = [{ ...this.getPerson(owner.person).name }];
    } else if ("family" in owner) {
      couple(owner.family);
    } else if ("event" in owner) {
      const found = this.findEvent(owner.event);
      if (found) {
        info.eventKind = found.event.kind;
        info.eventCustomKind = found.event.customKind;
        info.eventBothRites = found.event.bothRites;
        info.eventDate = found.event.date;
        if (found.personId !== null) {
          info.personId = found.personId;
          info.names = [{ ...this.getPerson(found.personId).name }];
        } else if (found.familyId !== null) {
          couple(found.familyId);
        }
      }
    } else if ("source" in owner) {
      info.title = this.sources.get(owner.source)?.title ?? "";
    } else {
      info.title = this.placeTitle(owner.place);
    }
    return info;
  }

  private ownerSubject(owner: MediaOwner): string {
    const info = this.describeOwner(owner);
    return info.title || info.names.map((name) => shortName(name)).join(" и ");
  }

  private clearPhotos(mediaId: number, personId?: number): void {
    for (const person of this.people.values()) {
      if (person.photo?.mediaId === mediaId && (personId === undefined || person.id === personId)) {
        person.photo = null;
      }
    }
  }

  private handleMedia(cmd: string, args: Record<string, unknown>): unknown {
    const id = args.id as number;
    const owner = args.owner as MediaOwner;
    switch (cmd) {
      case "list_media":
        return [...this.media.values()]
          .sort((a, b) => b.id - a.id)
          .map((media) => this.mediaSummary(media));
      case "get_media": {
        const media = this.getMedia(id);
        const links = this.liveLinks(media);
        const summary = this.mediaSummary(media);
        const result: Media = {
          id,
          kind: media.kind,
          title: media.title,
          date: media.date,
          place: media.placeId === null ? null : { id: media.placeId },
          description: media.description,
          note: media.note,
          links,
          tags: media.tags.filter((tag) =>
            links.some((link) => "person" in link && link.person === tag.personId),
          ),
          fileName: media.fileName,
          addedAt: media.addedAt,
          file: {
            key: summary.key,
            size: summary.size,
            mime: summary.thumbnail ? "image/jpeg" : "application/octet-stream",
            width: summary.width,
            height: summary.height,
            thumbnail: summary.thumbnail,
            viewable: summary.thumbnail,
          },
          linkInfo: links.map((link) => this.describeOwner(link)),
        };
        return structuredClone(result);
      }
      case "owner_media":
        return (args.owners as MediaOwner[]).map((wanted) =>
          [...this.media.values()]
            .filter((media) => this.liveLinks(media).some((link) => sameOwner(link, wanted)))
            .map((media) => ({
              ...this.mediaSummary(media),
              tag:
                "person" in wanted
                  ? (media.tags.find((tag) => tag.personId === wanted.person)?.area ?? null)
                  : null,
            }))
            .sort(
              (a, b) =>
                (a.dateSort === null ? 1 : 0) - (b.dateSort === null ? 1 : 0) ||
                (a.dateSort ?? 0) - (b.dateSort ?? 0) ||
                a.id - b.id,
            ),
        );
      case "store_media_file": {
        const path = args.path as string;
        if (path.includes("broken")) throw { code: "io", message: `cannot read ${path}` };
        const fileName = path.split(/[\\/]/).pop() ?? path;
        const stored: StoredFile = { fileId: this.nextId++, fileName, kind: kindOf(fileName) };
        return stored;
      }
      case "create_media": {
        const files = args.files as StoredFile[];
        const target = args.owner as MediaOwner | null;
        const ids: number[] = [];
        const [action, subject]: [HistoryAction, string] =
          files.length === 1
            ? ["addMedia", files[0]?.fileName ?? ""]
            : ["addMediaFiles", String(files.length)];
        const history = this.edit(action, subject, () => {
          for (const file of files) {
            const [newId] = this.addMedia(
              mediaData(file.fileName, {
                fileId: file.fileId,
                kind: file.kind,
                links: target ? [target] : [],
              }),
            );
            if (newId !== undefined) ids.push(newId);
          }
        });
        return { value: ids, history };
      }
      case "update_media": {
        const media = this.getMedia(id);
        const data = args.media as MediaData;
        const placeId =
          data.place === null
            ? null
            : "id" in data.place
              ? data.place.id
              : (this.addPlaces(placeData(data.place.new.split(",")[0]?.trim() ?? ""))[0] ?? null);
        return this.edit("editMedia", data.title.trim() || media.fileName, () => {
          const removed = media.links.filter(
            (link) => !data.links.some((other) => sameOwner(link, other)),
          );
          for (const link of removed) if ("person" in link) this.clearPhotos(id, link.person);
          // One tag per person (the last), and a tagged person is linked.
          const tags = data.tags.filter(
            (tag, index) => !data.tags.slice(index + 1).some((o) => o.personId === tag.personId),
          );
          const links = [...data.links];
          for (const tag of tags) {
            if (!links.some((link) => "person" in link && link.person === tag.personId)) {
              links.push({ person: tag.personId });
            }
          }
          this.media.set(id, {
            ...media,
            tags: structuredClone(tags),
            kind: data.kind,
            title: data.title.trim(),
            date: data.date,
            placeId,
            description: data.description.trim(),
            note: data.note,
            links: links.filter(
              (link, index) => links.findIndex((other) => sameOwner(link, other)) === index,
            ),
          });
        });
      }
      case "delete_media": {
        const media = this.getMedia(id);
        return this.edit("deleteMedia", media.title || media.fileName, () => {
          this.clearPhotos(id);
          this.media.delete(id);
        });
      }
      case "link_media":
        return this.edit("linkMedia", this.ownerSubject(owner), () => {
          for (const mediaId of args.ids as number[]) {
            const media = this.getMedia(mediaId);
            if (!media.links.some((link) => sameOwner(link, owner))) media.links.push(owner);
          }
        });
      case "unlink_media": {
        const media = this.getMedia(id);
        return this.edit("unlinkMedia", this.ownerSubject(owner), () => {
          media.links = media.links.filter((link) => ownerKey(link) !== ownerKey(owner));
          if ("person" in owner) {
            this.clearPhotos(id, owner.person);
            media.tags = media.tags.filter((tag) => tag.personId !== owner.person);
          }
        });
      }
      case "set_profile_photo": {
        const person = this.getPerson(args.personId as number);
        const photo = args.photo as PhotoChoice | null;
        return this.edit("editPhoto", shortName(person.name), () => {
          if (photo === null) {
            person.photo = null;
            return;
          }
          const media = this.getMedia(photo.mediaId);
          const self: MediaOwner = { person: person.id };
          if (!media.links.some((link) => sameOwner(link, self))) media.links.push(self);
          person.photo = { mediaId: media.id, key: this.mediaKey(media), crop: photo.crop };
        });
      }
      case "media_link_targets": {
        const personId = args.personId as number;
        const person = this.getPerson(personId);
        const owners: MediaOwner[] = [
          { person: personId },
          ...person.events.flatMap((e) => (e.id === null ? [] : [{ event: e.id }])),
        ];
        for (const family of this.couplesOf(personId)) {
          owners.push({ family: family.id });
          owners.push(...family.events.flatMap((e) => (e.id === null ? [] : [{ event: e.id }])));
        }
        return owners.map((target) => this.describeOwner(target));
      }
      case "open_media": {
        const { fileName } = this.getMedia(id);
        // A few of the types the app does not open (spec 5.8).
        if (/\.(exe|bat)$/i.test(fileName)) throw { code: "blockedType", message: fileName };
        return null;
      }
      case "save_media":
        this.getMedia(id);
        return null;
      case "export_media":
        return this.media.size;
      default:
        return this.handleRelations(cmd, args);
    }
  }

  /** A finding of the data checks; returns its key. */
  addIssue(
    kind: IssueKind,
    personId: number,
    extra: {
      otherId?: number;
      event?: IssueEvent;
      compared?: DateValue;
      years?: number;
    } = {},
  ): string {
    const key = `${kind}:${personId}:${extra.otherId ?? ""}:${extra.event?.id ?? ""}`;
    this.issues.push({
      key,
      kind,
      person: this.brief(personId),
      other: extra.otherId === undefined ? null : this.brief(extra.otherId),
      event: extra.event ?? null,
      compared: extra.compared ?? null,
      years: extra.years ?? null,
      dismissed: false,
    });
    return key;
  }

  /**
   * What `relationship` answers for `a` and `b`: paths given as the steps from `a`, each
   * with the person it reaches. Siblings get their common parents from the tree.
   */
  setRelationship(
    a: number,
    b: number,
    blood: [StepKind, number][] | null,
    marriage: [StepKind, number][] | null = null,
  ): void {
    const parents = (person: number) =>
      [...this.families.values()]
        .filter((family) => family.children.some((child) => child.personId === person))
        .flatMap((family) => [family.partner1, family.partner2])
        .filter((parent): parent is number => parent !== null);
    const path = (steps: [StepKind, number][]): RelationPath => {
      let previous = a;
      return {
        people: [this.brief(a), ...steps.map(([, id]) => this.brief(id))],
        steps: steps.map(([kind, id]) => {
          const common =
            kind === "sibling"
              ? parents(previous).filter((parent) => parents(id).includes(parent))
              : [];
          previous = id;
          return {
            kind,
            half: false,
            via: common.map((parent) => this.brief(parent)),
            couple: kind === "partner" ? "marriage" : null,
          };
        }),
      };
    };
    this.relationships.set(`${a}:${b}`, {
      blood: blood && path(blood),
      marriage: marriage && path(marriage),
    });
  }

  /** Pairs that `duplicates` offers while both records exist. */
  addDuplicates(kind: DuplicateKind, ...pairs: [number, number][]): void {
    for (const [a, b] of pairs) {
      this.duplicatePairs.push({ kind, first: Math.min(a, b), second: Math.max(a, b) });
    }
  }

  private recordExists(kind: DuplicateKind, id: number): boolean {
    const records = { person: this.people, place: this.places, source: this.sources }[kind];
    return records.has(id);
  }

  private recordTitle(kind: DuplicateKind, id: number): string {
    switch (kind) {
      case "person":
        return shortName(this.getPerson(id).name);
      case "place":
        return this.places.get(id)?.name ?? "";
      case "source":
        return this.sources.get(id)?.title ?? "";
    }
  }

  private handleDuplicates(cmd: string, args: Record<string, unknown>): unknown {
    const kind = args.kind as DuplicateKind;
    const keep = args.keep as number;
    const other = args.other as number;
    const pick = <T>(side: "keep" | "other", a: T, b: T) => (side === "keep" ? a : b);
    const note = (side: "keep" | "other" | "both", a: string, b: string) =>
      side === "both" ? [a, b].filter(Boolean).join("\n") : pick(side, a, b);
    switch (cmd) {
      case "relationship": {
        const a = args.a as number;
        const b = args.b as number;
        this.getPerson(a);
        this.getPerson(b);
        return structuredClone(
          this.relationships.get(`${a}:${b}`) ?? { blood: null, marriage: null },
        );
      }
      case "duplicates":
        return this.duplicatePairs
          .filter(
            (pair) =>
              pair.kind === kind &&
              this.recordExists(kind, pair.first) &&
              this.recordExists(kind, pair.second) &&
              !this.notDuplicates.has(`${kind}:${pair.first}:${pair.second}`),
          )
          .map(({ first, second }) => ({ first, second }));
      case "mark_not_duplicates": {
        const first = Math.min(args.first as number, args.second as number);
        const second = Math.max(args.first as number, args.second as number);
        return this.edit("notDuplicates", this.recordTitle(kind, first), () => {
          this.notDuplicates.add(`${kind}:${first}:${second}`);
        });
      }
      case "merge_people": {
        const choice = args.choice as PersonMerge;
        const [a, b] = [this.getPerson(keep), this.getPerson(other)];
        this.merges.push({ kind: "person", keep, other, choice });
        const name = pick(choice.name, a.name, b.name);
        return this.edit("mergePeople", shortName(name), () => {
          const kept = this.getPerson(keep);
          const holders = clanHolders(this);
          const clans = [keep, other].flatMap((id) => holders.get(id) ?? []);
          const dropped = pick(choice.name, b.name, a.name);
          kept.name = structuredClone(name);
          kept.otherNames.push({
            id: this.nextId++,
            kind: "alias",
            name: structuredClone(dropped),
            date: null,
            citations: [],
          });
          kept.sex = pick(choice.sex, a.sex, b.sex);
          kept.living = pick(choice.living, a.living, b.living);
          kept.note = note(choice.note, a.note, b.note);
          kept.events.push(...structuredClone(b.events));
          kept.labels = [...new Set([...a.labels, ...b.labels])].sort((x, y) => x - y);
          for (const family of this.families.values()) {
            if (family.partner1 === other) family.partner1 = keep;
            if (family.partner2 === other) family.partner2 = keep;
            for (const child of family.children)
              if (child.personId === other) child.personId = keep;
          }
          if (this.mainPerson === other) this.mainPerson = keep;
          this.people.delete(other);
          // A clan that either of them had stays.
          for (const { clanId } of clans) {
            const [mark, otherMark] = [`${keep}:${clanId}`, `${other}:${clanId}`];
            if (this.clanMarks.get(mark) === false) this.clanMarks.delete(mark);
            if (this.clanMarks.get(otherMark)) this.clanMarks.set(mark, true);
            const held = clanHolders(this).get(keep) ?? [];
            if (!held.some((clan) => clan.clanId === clanId)) this.clanMarks.set(mark, true);
          }
          for (const key of [...this.clanMarks.keys()]) {
            if (key.startsWith(`${other}:`)) this.clanMarks.delete(key);
          }
        });
      }
      case "merge_places": {
        const choice = args.choice as PlaceMerge;
        const [a, b] = [this.places.get(keep), this.places.get(other)];
        if (!a || !b) throw { code: "recordNotFound", message: "place" };
        this.merges.push({ kind: "place", keep, other, choice });
        const name = pick(choice.name, a.name, b.name);
        return this.edit("mergePlaces", name, () => {
          this.places.set(keep, {
            ...a,
            name,
            kind: pick(choice.kind, a.kind, b.kind),
            parentId: pick(choice.parent, a.parentId, b.parentId),
            note: note(choice.note, a.note, b.note),
          });
          this.places.delete(other);
        });
      }
      case "merge_sources": {
        const choice = args.choice as SourceMerge;
        const [a, b] = [this.sources.get(keep), this.sources.get(other)];
        if (!a || !b) throw { code: "recordNotFound", message: "source" };
        this.merges.push({ kind: "source", keep, other, choice });
        const title = pick(choice.title, a.title, b.title);
        return this.edit("mergeSources", title, () => {
          this.sources.set(keep, {
            ...a,
            title,
            author: pick(choice.author, a.author, b.author),
            publication: pick(choice.publication, a.publication, b.publication),
            repositoryId: pick(choice.repository, a.repositoryId, b.repositoryId),
            note: note(choice.note, a.note, b.note),
          });
          this.sources.delete(other);
        });
      }
      default:
        throw new Error(`FakeBackend: unexpected command ${cmd}`);
    }
  }

  /** Puts labels into the open tree (without undo history). Returns their ids. */
  addLabels(...labels: LabelData[]): number[] {
    return labels.map((label) => {
      const id = this.nextId++;
      this.labels.set(id, { ...label, id });
      return id;
    });
  }

  /** Puts clans into the open tree (without undo history). Returns their ids. */
  addClans(...clans: (Partial<ClanData> & { name: string; people?: number[] })[]): number[] {
    return clans.map(({ people = [], ...clan }) => {
      const id = this.nextId++;
      this.clans.set(id, { color: "blue", note: "", ...clan, id });
      for (const person of people) this.clanMarks.set(`${person}:${id}`, true);
      return id;
    });
  }

  /** The names of the clans a person has (for assertions). */
  clansOf(personId: number): string[] {
    return (clanHolders(this).get(personId) ?? []).map(
      ({ clanId }) => this.clans.get(clanId)?.name ?? "",
    );
  }

  private checkClan(data: ClanData, id: number | null): ClanData {
    const name = data.name.trim();
    if (!name) throw { code: "invalidInput", message: "the clan has no name" };
    const same = [...this.clans.values()].find(
      (other) => other.id !== id && other.name.toLowerCase() === name.toLowerCase(),
    );
    if (same) throw { code: "alreadyExists", message: `there is already a clan ${same.name}` };
    return { name, color: data.color, note: data.note.trim() };
  }

  private handleClans(cmd: string, args: Record<string, unknown>): unknown {
    const id = args.id as number;
    switch (cmd) {
      case "clans": {
        const holders = clanHolders(this);
        const founders = [...holders.values()]
          .flat()
          .flatMap(({ founder }) => (founder === null ? [] : [founder]));
        const result: Clans = {
          clans: [...this.clans.values()].map((clan) => ({ ...clan })),
          people: Object.fromEntries(holders),
          founders: Object.fromEntries(founders.map((person) => [person, this.brief(person)])),
        };
        return structuredClone(result);
      }
      case "create_clan": {
        const data = this.checkClan(args.clan as ClanData, null);
        const personId = args.personId as number | null;
        let newId = 0;
        const history = this.edit("addClan", data.name, () => {
          newId = this.nextId++;
          this.clans.set(newId, { ...data, id: newId });
          if (personId !== null) this.clanMarks.set(`${personId}:${newId}`, true);
        });
        return { value: newId, history };
      }
      case "update_clan": {
        const data = this.checkClan(args.clan as ClanData, id);
        return this.edit("editClan", data.name, () => this.clans.set(id, { ...data, id }));
      }
      case "delete_clan": {
        const old = this.clans.get(id);
        if (!old) throw { code: "recordNotFound", message: `clan ${id}` };
        return this.edit("deleteClan", old.name, () => {
          this.clans.delete(id);
          for (const key of [...this.clanMarks.keys()]) {
            if (key.endsWith(`:${id}`)) this.clanMarks.delete(key);
          }
        });
      }
      case "add_person_clan":
      case "remove_person_clan": {
        const person = this.getPerson(args.personId as number);
        const clanId = args.clanId as number;
        const adding = cmd === "add_person_clan";
        const mark = `${person.id}:${clanId}`;
        return this.edit("editClans", shortName(person.name), () => {
          this.clanMarks.delete(mark);
          const held = (clanHolders(this).get(person.id) ?? []).some((c) => c.clanId === clanId);
          if (held !== adding) this.clanMarks.set(mark, adding);
        });
      }
      default:
        return this.handleTasks(cmd, args);
    }
  }

  /** Puts research tasks into the open tree (without undo history). Returns their ids. */
  addTasks(
    ...tasks: (Partial<TaskData> & { title: string; createdAt?: number; doneAt?: number | null })[]
  ): number[] {
    return tasks.map((task) => {
      const id = this.nextId++;
      this.tasks.set(id, {
        description: "",
        people: [],
        sources: [],
        createdAt: Date.now(),
        doneAt: null,
        ...structuredClone(task),
        id,
      });
      return id;
    });
  }

  private checkTask(data: TaskData): TaskData {
    const title = data.title.trim();
    if (!title) throw { code: "invalidInput", message: "the task has no title" };
    for (const person of data.people) this.getPerson(person);
    for (const source of data.sources) {
      if (!this.sources.has(source)) throw { code: "recordNotFound", message: `source ${source}` };
    }
    return {
      title,
      description: data.description.trim(),
      people: [...new Set(data.people)],
      sources: [...new Set(data.sources)],
    };
  }

  private getTask(id: number): Task {
    const task = this.tasks.get(id);
    if (!task) throw { code: "recordNotFound", message: `task ${id} does not exist` };
    return task;
  }

  private handleTasks(cmd: string, args: Record<string, unknown>): unknown {
    const id = args.id as number;
    switch (cmd) {
      case "list_tasks":
        return [...this.tasks.values()].sort((a, b) => a.id - b.id).map((t) => structuredClone(t));
      case "create_task": {
        const data = this.checkTask(args.task as TaskData);
        let newId = 0;
        const history = this.edit("addTask", data.title, () => {
          newId = this.nextId++;
          this.tasks.set(newId, { ...data, id: newId, createdAt: Date.now(), doneAt: null });
        });
        return { value: newId, history };
      }
      case "update_task": {
        const old = this.getTask(id);
        const data = this.checkTask(args.task as TaskData);
        return this.edit("editTask", data.title, () => this.tasks.set(id, { ...old, ...data }));
      }
      case "set_task_done": {
        const old = this.getTask(id);
        const done = args.done as boolean;
        if ((old.doneAt !== null) === done) return this.historyState();
        return this.edit(done ? "completeTask" : "reopenTask", old.title, () =>
          this.tasks.set(id, { ...old, doneAt: done ? Date.now() : null }),
        );
      }
      case "delete_task": {
        const old = this.getTask(id);
        return this.edit("deleteTask", old.title, () => this.tasks.delete(id));
      }
      default:
        return this.handleDuplicates(cmd, args);
    }
  }

  /** Puts other relations into the open tree (without undo history). */
  addAssociations(...associations: AssociationData[]): number[] {
    return associations.map((association) => {
      const id = this.nextId++;
      this.associations.set(id, { ...association, id });
      return id;
    });
  }

  private checkLabel(data: LabelData, id: number | null): LabelData {
    const name = data.name.trim();
    if (!name) throw { code: "invalidInput", message: "the label has no name" };
    const same = [...this.labels.values()].find(
      (other) => other.id !== id && other.name.toLowerCase() === name.toLowerCase(),
    );
    if (same) throw { code: "alreadyExists", message: `there is already a label ${same.name}` };
    return { name, color: data.color };
  }

  private handleRelations(cmd: string, args: Record<string, unknown>): unknown {
    const id = args.id as number;
    switch (cmd) {
      case "associations": {
        const personId = args.personId as number;
        this.getPerson(personId);
        return [...this.associations.values()]
          .filter((a) => a.personId === personId || a.associateId === personId)
          .sort(
            (a, b) =>
              Number(a.personId !== personId) - Number(b.personId !== personId) || a.id - b.id,
          )
          .map((a): Association => {
            const event = [...this.people.values(), ...this.families.values()]
              .flatMap((owner) => owner.events)
              .find((e) => e.id === a.eventId);
            return {
              ...structuredClone(a),
              person: this.brief(a.personId),
              associate: this.brief(a.associateId),
              event: event
                ? {
                    id: event.id as number,
                    kind: event.kind,
                    customKind: event.customKind,
                    bothRites: event.bothRites,
                    date: event.date,
                  }
                : null,
            };
          });
      }
      case "add_association": {
        const data = args.association as AssociationData;
        if (data.personId === data.associateId) {
          throw { code: "invalidInput", message: "the same person" };
        }
        let newId = 0;
        const history = this.edit(
          "addAssociation",
          shortName(this.getPerson(data.personId).name),
          () => {
            newId = this.nextId++;
            this.associations.set(newId, { ...structuredClone(data), id: newId });
          },
        );
        return { value: newId, history };
      }
      case "update_association": {
        const data = args.association as AssociationData;
        return this.edit("editAssociation", shortName(this.getPerson(data.personId).name), () => {
          this.associations.set(id, { ...structuredClone(data), id });
        });
      }
      case "delete_association": {
        const old = this.associations.get(id);
        if (!old) throw { code: "recordNotFound", message: `relation ${id}` };
        return this.edit("deleteAssociation", shortName(this.getPerson(old.personId).name), () => {
          this.associations.delete(id);
        });
      }
      case "list_labels":
        return [...this.labels.values()].map((label): Label => ({
          ...label,
          count: [...this.people.values()].filter((p) => p.labels.includes(label.id)).length,
        }));
      case "create_label": {
        const data = this.checkLabel(args.label as LabelData, null);
        let newId = 0;
        const history = this.edit("addLabel", data.name, () => {
          newId = this.nextId++;
          this.labels.set(newId, { ...data, id: newId });
        });
        return { value: newId, history };
      }
      case "update_label": {
        const data = this.checkLabel(args.label as LabelData, id);
        return this.edit("editLabel", data.name, () => this.labels.set(id, { ...data, id }));
      }
      case "delete_label": {
        const old = this.labels.get(id);
        if (!old) throw { code: "recordNotFound", message: `label ${id}` };
        return this.edit("deleteLabel", old.name, () => {
          this.labels.delete(id);
          for (const person of this.people.values()) {
            person.labels = person.labels.filter((label) => label !== id);
          }
        });
      }
      case "check_tree":
        return this.issues.map((issue) => ({
          ...structuredClone(issue),
          dismissed: this.dismissedIssues.has(issue.key),
        }));
      case "dismiss_issue":
      case "restore_issue": {
        const key = args.key as string;
        const person = this.getPerson(Number(key.split(":")[1]));
        const dismiss = cmd === "dismiss_issue";
        return this.edit(dismiss ? "dismissIssue" : "restoreIssue", shortName(person.name), () => {
          if (dismiss) this.dismissedIssues.add(key);
          else this.dismissedIssues.delete(key);
        });
      }
      case "set_person_labels": {
        const person = this.getPerson(args.personId as number);
        const labels = args.labels as number[];
        return this.edit("editLabels", shortName(person.name), () => {
          person.labels = [...labels].sort((a, b) => a - b);
        });
      }
      default:
        return this.handleClans(cmd, args);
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
      case "save_people_as_tree": {
        const folder = args.folder as string;
        const name = (args.name as string).trim();
        if (this.trees.some((tree) => tree.name === name && tree.folder === folder)) {
          throw { code: "alreadyExists", message: `${name} exists` };
        }
        const part = treeItem(name, { folder, path: `${folder}\\${name}.dzhins` });
        this.trees.unshift(part);
        return part.path;
      }
      case "add_tree": {
        if (args.tree !== this.open?.path) throw { code: "noTreeOpen", message: "not open" };
        const id = this.nextId - 1;
        const before = this.people.size;
        const history = this.edit("addTree", fileStem(path), this.treeToAdd);
        return {
          history,
          people: this.people.size - before,
          last: { person: id, place: id, source: id },
          report: args.options ? this.importReport : null,
        };
      }
      case "trash_tree":
      case "forget_tree":
        this.trees = this.trees.filter((tree) => tree.path !== path);
        return null;
      case "reveal_tree":
        return null;
      case "backup_settings":
        return this.backupSettings;
      case "set_backup_settings": {
        const settings = args.settings as BackupSettings;
        if (settings.keep < 1 || settings.keep > 100) {
          throw { code: "invalidInput", message: "keep is 1 to 100" };
        }
        this.backupSettings = { ...settings };
        return this.backupSettings;
      }
      case "list_backups":
        return this.backups.get(path) ?? [];
      case "restore_suggestion": {
        const parts = path.split("\\");
        const folder = parts.slice(0, -2).join("\\");
        const tree = (parts.at(-2) ?? "").replace(/ - резервни копия$/, "");
        return { folder, treeName: tree };
      }
      case "restore_backup": {
        const folder = args.folder as string;
        const name = (args.name as string).trim();
        if (this.trees.some((tree) => tree.name === name && tree.folder === folder)) {
          throw { code: "alreadyExists", message: `${name} exists` };
        }
        const tree = treeItem(name, {
          path: `${folder}\\${name}.dzhins`,
          folder,
          lastOpened: Date.now(),
        });
        this.trees.unshift(tree);
        this.open = toOpenTree(tree);
        return this.open;
      }
      case "gedcom_preview": {
        const encoding = (args.encoding as TextEncoding | null) ?? this.gedcomPreview.encoding;
        return {
          ...this.gedcomPreview,
          encoding,
          decodeErrors: encoding !== this.gedcomPreview.detectedEncoding,
        };
      }
      case "import_gedcom": {
        const folder = args.folder as string;
        const name = (args.name as string).trim();
        if (this.trees.some((tree) => tree.name === name && tree.folder === folder)) {
          throw { code: "alreadyExists", message: `${name} exists` };
        }
        const tree = treeItem(name, {
          path: `${folder}\\${name}.dzhins`,
          folder,
          lastOpened: Date.now(),
        });
        this.trees.unshift(tree);
        this.open = toOpenTree(tree);
        return { tree: this.open, report: this.importReport };
      }
      case "take_launch_file": {
        const file = this.launchFile;
        this.launchFile = null;
        return file;
      }
      case "export_gedcom":
        if (!this.open) throw { code: "noTreeOpen", message: "no tree is open" };
        return this.exportReport;
      case "take_backup_warning": {
        const warning = this.backupWarning;
        this.backupWarning = null;
        return warning;
      }
      case "plugin:dialog|open":
      case "plugin:dialog|save":
        return this.dialogResult;
      case "plugin:opener|open_url":
        return null;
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

/** A preview of a GEDCOM file for tests. */
export function gedcomPreview(overrides: Partial<ImportPreview> = {}): ImportPreview {
  return {
    version: "5.5.1",
    program: "MyHeritage Family Tree Builder",
    encoding: "utf8",
    detectedEncoding: "utf8",
    decodeErrors: false,
    people: 120,
    families: 40,
    sources: 3,
    repositories: 1,
    media: 15,
    patronymicCandidates: 0,
    patronymicSuggested: false,
    patronymicExamples: [],
    ...overrides,
  };
}

/** An import report for tests. */
export function importReport(overrides: Partial<ImportReport> = {}): ImportReport {
  return {
    people: 120,
    families: 40,
    places: 25,
    sources: 3,
    repositories: 1,
    media: 15,
    missingFiles: [],
    warnings: [],
    moreWarnings: 0,
    ...overrides,
  };
}

function toOpenTree(tree: TreeListItem): OpenTree {
  return { path: tree.path, name: tree.name, folder: tree.folder, schemaVersion: 5 };
}

function fileStem(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? path;
  return file.replace(/\.(dzhins|ged|gdz|zip)$/i, "");
}
