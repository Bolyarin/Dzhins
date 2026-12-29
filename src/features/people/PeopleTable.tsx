import { Badge, Checkbox, Tooltip, UnstyledButton } from "@mantine/core";
import { IconArrowDown, IconArrowUp, IconGenderFemale, IconGenderMale } from "@tabler/icons-react";
import {
  columnVisibilityFeature,
  createColumnHelper,
  createSortedRowModel,
  FlexRender,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type Row,
  type SortingState,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { TFunction } from "i18next";
import {
  memo,
  useMemo,
  useRef,
  type CSSProperties,
  type Dispatch,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import type { EventSummary, NameFields } from "../../api/people";
import { compareText } from "../../lib/collation";
import { ClanBadge } from "../clans/ClanBadge";
import { ClanHint } from "../clans/ClanHint";
import { useSelection } from "../selection/selectionContext";
import { ConnectionBadge } from "./ConnectionBadge";
import classes from "./PeopleTable.module.css";
import type { ColumnChoice, PersonRow } from "./peopleRows";

const ROW_HEIGHT = 36;
/** The column with the checkboxes, before the others. */
const CHECK_WIDTH = 40;
const CHECK_STYLE: CSSProperties = { flex: `0 0 ${CHECK_WIDTH}px` };

const features = tableFeatures({
  columnVisibilityFeature,
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});

const helper = createColumnHelper<typeof features, PersonRow>();

/** Text columns sort by the Bulgarian alphabet; empty values always go last. */
const byText = {
  sortFn: (a: { getValue: (id: string) => unknown }, b: typeof a, id: string) =>
    compareText(String(a.getValue(id)), String(b.getValue(id))),
  sortUndefined: "last" as const,
};

/**
 * The day an event sorts by, with its time as a part of the day (twins); an event without a
 * time comes after the timed ones, as in the lists of the tree file.
 */
function sortMoment(event: EventSummary | null): number | undefined {
  if (event === null || event.sortDay === null) return undefined;
  if (event.time === null) return event.sortDay + 0.9999;
  const [hours = 0, minutes = 0] = event.time.split(":").map(Number);
  return event.sortDay + (hours * 60 + minutes) / 1440;
}

/** Date columns sort by the day the date means (spec 5.4); no date or free text last. */
const byDay = {
  sortFn: (a: { getValue: (id: string) => unknown }, b: typeof a, id: string) =>
    Number(a.getValue(id)) - Number(b.getValue(id)),
  sortUndefined: "last" as const,
  // Numbers would start with the newest; dates read better oldest first.
  sortDescFirst: false,
};

/**
 * Column widths: a base width in pixels and how much of the spare room it takes. The
 * default columns with "connection" fit in a window of 1280px (983px for the table).
 */
const LAYOUT: Record<string, { basis: number; grow: number }> = {
  name: { basis: 196, grow: 3 },
  sex: { basis: 80, grow: 0 },
  status: { basis: 122, grow: 0 },
  prefix: { basis: 100, grow: 0 },
  otherNames: { basis: 220, grow: 2 },
  birthDate: { basis: 150, grow: 1 },
  deathDate: { basis: 150, grow: 1 },
  birthPlace: { basis: 124, grow: 2 },
  deathPlace: { basis: 200, grow: 2 },
  labels: { basis: 200, grow: 1 },
  clans: { basis: 200, grow: 1 },
  connection: { basis: 118, grow: 1 },
  updatedAt: { basis: 170, grow: 0 },
};
const DEFAULT_LAYOUT = { basis: 150, grow: 1 };

function cellStyle(columnId: string): CSSProperties {
  const { basis, grow } = LAYOUT[columnId] ?? DEFAULT_LAYOUT;
  return { flex: `${grow} 0 ${basis}px` };
}

/** The whole text of a cell, for when it does not fit; the clans have a hint of their own. */
function cellTitle(columnId: string, value: unknown, row: PersonRow): string | undefined {
  if (columnId === "birthDate" || columnId === "deathDate") return row[columnId] || undefined;
  return columnId !== "clans" && typeof value === "string" ? value : undefined;
}

function nameColumn(id: Exclude<keyof NameFields, "suffix">, t: TFunction) {
  return helper.accessor((row) => row.person.name[id] || undefined, {
    id,
    header: t(`people.columns.${id}`),
    cell: (info) => info.getValue() ?? "",
    ...byText,
  });
}

function buildColumns(t: TFunction, language: string) {
  const dateFormat = new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return helper.columns([
    helper.accessor((row) => row.displayName || undefined, {
      id: "name",
      header: t("people.columns.name"),
      cell: (info) =>
        info.getValue() ?? <span className={classes.unnamed}>{t("people.unnamed")}</span>,
      enableHiding: false,
      ...byText,
    }),
    helper.accessor(
      (row) => (row.person.sex === "unknown" ? undefined : t(`sex.${row.person.sex}`)),
      {
        id: "sex",
        header: t("people.columns.sex"),
        cell: (info) => {
          const sex = info.row.original.person.sex;
          const Icon = sex === "male" ? IconGenderMale : sex === "female" ? IconGenderFemale : null;
          return (
            <>
              {Icon && <Icon size={16} className={classes.icon} aria-hidden />}
              {info.getValue() ?? ""}
            </>
          );
        },
        ...byText,
      },
    ),
    helper.accessor((row) => (row.person.deceased ? 1 : 0), {
      id: "status",
      header: t("people.columns.status"),
      cell: (info) =>
        t(info.getValue() ? "status.deceased" : "status.living", {
          context: info.row.original.person.sex,
        }),
    }),
    nameColumn("prefix", t),
    nameColumn("given", t),
    nameColumn("patronymic", t),
    nameColumn("surname", t),
    nameColumn("birthSurname", t),
    nameColumn("nickname", t),
    helper.accessor((row) => row.otherNames || undefined, {
      id: "otherNames",
      header: t("people.columns.otherNames"),
      cell: (info) => info.getValue() ?? "",
      ...byText,
    }),
    helper.accessor((row) => sortMoment(row.person.birth), {
      id: "birthDate",
      header: t("people.columns.birthDate"),
      cell: (info) => info.row.original.birthDate,
      ...byDay,
    }),
    helper.accessor((row) => row.person.birth?.place || undefined, {
      id: "birthPlace",
      header: t("people.columns.birthPlace"),
      cell: (info) => info.getValue() ?? "",
      ...byText,
    }),
    helper.accessor((row) => sortMoment(row.person.death), {
      id: "deathDate",
      header: t("people.columns.deathDate"),
      cell: (info) => info.row.original.deathDate,
      ...byDay,
    }),
    helper.accessor((row) => row.person.death?.place || undefined, {
      id: "deathPlace",
      header: t("people.columns.deathPlace"),
      cell: (info) => info.getValue() ?? "",
      ...byText,
    }),
    helper.accessor((row) => row.labels.map((label) => label.name).join(", ") || undefined, {
      id: "labels",
      header: t("people.columns.labels"),
      cell: (info) => (
        <span className={classes.labels}>
          {info.row.original.labels.map((label) => (
            <Badge key={label.id} color={label.color} variant="light" size="sm" tt="none">
              {label.name}
            </Badge>
          ))}
        </span>
      ),
      ...byText,
    }),
    helper.accessor((row) => row.clans.map(({ clan }) => clan.name).join(", ") || undefined, {
      id: "clans",
      header: t("people.columns.clans"),
      cell: (info) => {
        const { clans } = info.row.original;
        if (clans.length === 0) return "";
        // All of them in one hint: the last ones may not fit in the column.
        return (
          <Tooltip
            multiline
            maw={360}
            label={clans.map(({ clan }) => (
              <ClanHint key={clan.id} clan={clan} />
            ))}
          >
            <span className={classes.labels}>
              {clans.map(({ clan }) => (
                <ClanBadge key={clan.id} clan={clan} title="" />
              ))}
            </span>
          </Tooltip>
        );
      },
      ...byText,
    }),
    helper.accessor(
      (row) => (row.person.connection ? t(`connection.${row.person.connection}`) : undefined),
      {
        id: "connection",
        header: t("people.columns.connection"),
        cell: (info) => <ConnectionBadge mark={info.row.original.person.connection} />,
        ...byText,
      },
    ),
    helper.accessor((row) => row.person.updatedAt, {
      id: "updatedAt",
      header: t("people.columns.updatedAt"),
      cell: (info) => dateFormat.format(info.getValue()),
      sortDescFirst: true,
    }),
  ]);
}

interface PeopleTableProps {
  rows: PersonRow[];
  columns: ColumnChoice;
  /** Kept by the page, so it survives the table being hidden (e.g. no search results). */
  sorting: SortingState;
  onSortingChange: Dispatch<SetStateAction<SortingState>>;
  onOpen: (personId: number) => void;
}

/**
 * The people list (spec 6.3). Only the rows in view are in the page, so it stays fast
 * with tens of thousands of people.
 */
export function PeopleTable({
  rows: data,
  columns: choice,
  sorting,
  onSortingChange,
  onOpen,
}: PeopleTableProps) {
  const { t, i18n } = useTranslation();
  const columns = useMemo(() => buildColumns(t, i18n.language), [t, i18n.language]);

  const table = useTable({
    features,
    columns,
    data,
    getRowId: (row) => String(row.person.id),
    state: { sorting, columnVisibility: choice },
    onSortingChange,
    enableSortingRemoval: false,
  });

  const scrollRef = useRef<HTMLDivElement>(null);
  const rows = table.getRowModel().rows;
  // No React Compiler here, so its warning about this hook does not apply.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => rows[index]?.id ?? index,
    overscan: 12,
  });

  const visibleColumns = table.getVisibleLeafColumns();
  const columnsKey = visibleColumns.map((column) => column.id).join();
  const minWidth = visibleColumns.reduce(
    (sum, column) => sum + (LAYOUT[column.id] ?? DEFAULT_LAYOUT).basis,
    CHECK_WIDTH,
  );

  const { selected, toggle, add, remove } = useSelection();
  // The checkbox of the header is for the people shown, not for the whole tree.
  const chosen = useMemo(
    () => data.reduce((count, row) => count + (selected.has(row.person.id) ? 1 : 0), 0),
    [data, selected],
  );
  const allChosen = data.length > 0 && chosen === data.length;
  const toggleAll = () => (allChosen ? remove : add)(data.map((row) => row.person.id));

  return (
    <div ref={scrollRef} className={classes.scroller} data-virtual-scroll>
      <table
        role="table"
        className={classes.table}
        style={{ minWidth }}
        aria-label={t("people.title")}
        aria-rowcount={rows.length + 1}
      >
        <thead role="rowgroup" className={classes.head}>
          {table.getHeaderGroups().map((group) => (
            <tr role="row" key={group.id} className={classes.headRow} aria-rowindex={1}>
              <th role="columnheader" className={classes.check} style={CHECK_STYLE}>
                <Checkbox
                  size="xs"
                  aria-label={t("selection.all")}
                  checked={allChosen}
                  indeterminate={chosen > 0 && !allChosen}
                  onChange={toggleAll}
                />
              </th>
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                return (
                  <th
                    role="columnheader"
                    key={header.id}
                    className={classes.th}
                    style={cellStyle(header.column.id)}
                    aria-sort={
                      sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"
                    }
                  >
                    <UnstyledButton
                      className={classes.sortButton}
                      title={String(header.column.columnDef.header)}
                      onClick={header.column.getToggleSortingHandler()}
                    >
                      <span className={classes.headText}>
                        <table.FlexRender header={header} />
                      </span>
                      {sorted === "asc" && <IconArrowUp size={14} aria-hidden />}
                      {sorted === "desc" && <IconArrowDown size={14} aria-hidden />}
                    </UnstyledButton>
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>
        <tbody
          role="rowgroup"
          className={classes.body}
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map((item) => {
            const row = rows[item.index];
            return (
              row && (
                <PeopleRow
                  key={row.id}
                  row={row}
                  index={item.index}
                  start={item.start}
                  columnsKey={columnsKey}
                  chosen={selected.has(row.original.person.id)}
                  onToggle={toggle}
                  onOpen={onOpen}
                />
              )
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface PeopleRowProps {
  row: Row<typeof features, PersonRow>;
  index: number;
  start: number;
  /** Changes with the visible columns, so that the memoized rows redraw. */
  columnsKey: string;
  /** Among the chosen people (spec 4.4). */
  chosen: boolean;
  onToggle: (personId: number) => void;
  onOpen: (personId: number) => void;
}

/**
 * One row. Memoized: while scrolling, a row that stays in view keeps its props (its
 * position is fixed by its index), so only the rows coming into view are drawn.
 */
const PeopleRow = memo(function PeopleRow({
  row,
  index,
  start,
  chosen,
  onToggle,
  onOpen,
}: PeopleRowProps) {
  const { t } = useTranslation();
  const toggle = () => onToggle(row.original.person.id);
  const open = () => onOpen(row.original.person.id);
  return (
    <tr
      role="row"
      className={classes.row}
      style={{ height: ROW_HEIGHT, transform: `translateY(${start}px)` }}
      aria-rowindex={index + 2}
      tabIndex={0}
      onClick={open}
      onKeyDown={(event) => {
        if (event.key === "Enter") open();
        else if (event.key === " ") {
          // Not scrolling the list.
          event.preventDefault();
          toggle();
        }
      }}
    >
      {/* A click or a key here is for the checkbox, not for the row. */}
      <td
        role="cell"
        className={classes.check}
        style={CHECK_STYLE}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <Checkbox
          size="xs"
          aria-label={t("selection.person", {
            name: row.original.displayName || t("people.unnamed"),
          })}
          checked={chosen}
          onChange={toggle}
        />
      </td>
      {row.getVisibleCells().map((cell) => (
        <td
          role="cell"
          key={cell.id}
          className={classes.td}
          style={cellStyle(cell.column.id)}
          title={cellTitle(cell.column.id, cell.getValue(), row.original)}
        >
          <FlexRender cell={cell} />
        </td>
      ))}
    </tr>
  );
});
