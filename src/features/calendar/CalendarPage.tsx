import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from "@mantine/core";
import {
  IconCake,
  IconCandle,
  IconChevronLeft,
  IconChevronRight,
  IconRings,
} from "@tabler/icons-react";
import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router";
import { calendarApi, type CalendarEntry } from "../../api/calendar";
import { errorMessage } from "../../api/errors";
import type { PersonBrief } from "../../api/families";
import { useFormatDate } from "../dates/dateFormat";
import { eventLabel } from "../people/eventText";
import { formatName, useNameFormat } from "../people/names";
import { useStoredValue } from "../settings/preferences";
import { useOpenTree } from "../trees/treeContext";
import classes from "./Calendar.module.css";
import {
  addDays,
  addMonths,
  monthWeeks,
  monthsOf,
  occurrencesOn,
  sameDay,
  today as todayOnThisComputer,
  upcoming,
  type CalendarFilters,
  type Day,
  type Occurrence,
} from "./calendar";
import { calendarFilters } from "./calendarSettings";

/** How many entries a day of the month grid shows before "+N". */
const PER_DAY = 3;
/** How far ahead "Upcoming" looks, in days from tomorrow. */
const UPCOMING_DAYS = 30;

/** Birthdays and anniversaries, month by month (spec 6.15). */
export function CalendarPage() {
  const { tree, ready } = useOpenTree();
  if (!ready) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }
  if (!tree) return <Navigate to="/" replace />;
  return <CalendarView key={tree.path} />;
}

function useFormatters() {
  const { i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? "bg";
  const format = (options: Intl.DateTimeFormatOptions) => {
    const formatter = new Intl.DateTimeFormat(language, { ...options, timeZone: "UTC" });
    return (day: Day) => formatter.format(new Date(Date.UTC(day.year, day.month - 1, day.day)));
  };
  return {
    month: format({ month: "long", year: "numeric" }),
    date: format({ day: "numeric", month: "long", year: "numeric" }),
    longDay: format({ weekday: "long", day: "numeric", month: "long", year: "numeric" }),
    shortDay: format({ weekday: "short", day: "numeric", month: "long" }),
    weekday: format({ weekday: "short" }),
  };
}

function CalendarView() {
  const { t } = useTranslation();
  const { revision } = useOpenTree();
  const filters = useStoredValue(calendarFilters);
  const formats = useFormatters();
  const [today] = useState(todayOnThisComputer);
  const [shown, setShown] = useState({ year: today.year, month: today.month });
  const [selected, setSelected] = useState<Day>(today);
  const [data, setData] = useState<{ key: string; entries: CalendarEntry[] } | null>(null);
  const [error, setError] = useState<unknown>(null);

  const months = monthsOf(shown, selected, today, addDays(today, UPCOMING_DAYS));
  const key = months.join(",");
  useEffect(() => {
    let cancelled = false;
    calendarApi
      .entries(key.split(",").map(Number))
      .then((entries) => {
        if (cancelled) return;
        setData({ key, entries });
        setError(null);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [key, revision]);

  const setFilter = (name: keyof CalendarFilters, value: boolean) =>
    calendarFilters.set({ ...filters, [name]: value });
  const goTo = (month: { year: number; month: number }) => setShown(month);

  const entries = data?.entries ?? [];
  const monday = { year: 2024, month: 1, day: 1 };
  const monthTitle = formats.month({ ...shown, day: 1 });

  return (
    <Stack gap="md" maw={1200}>
      <Title order={2}>{t("nav.calendar")}</Title>
      <Group gap="lg">
        <Checkbox
          label={t("calendar.filters.births")}
          checked={filters.births}
          onChange={(e) => setFilter("births", e.currentTarget.checked)}
        />
        <Checkbox
          label={t("calendar.filters.marriages")}
          checked={filters.marriages}
          onChange={(e) => setFilter("marriages", e.currentTarget.checked)}
        />
        <Checkbox
          label={t("calendar.filters.deaths")}
          checked={filters.deaths}
          disabled={filters.livingOnly}
          onChange={(e) => setFilter("deaths", e.currentTarget.checked)}
        />
        <Checkbox
          label={t("calendar.filters.livingOnly")}
          checked={filters.livingOnly}
          onChange={(e) => setFilter("livingOnly", e.currentTarget.checked)}
        />
      </Group>
      {error ? <Alert color="red">{errorMessage(t, error)}</Alert> : null}

      <Group align="flex-start" gap="lg">
        <Paper withBorder p="sm" className={classes.month}>
          <Group justify="space-between" mb="sm">
            <Group gap="xs">
              <ActionIcon
                variant="default"
                aria-label={t("calendar.previous")}
                onClick={() => goTo(addMonths(shown, -1))}
              >
                <IconChevronLeft size={18} />
              </ActionIcon>
              <ActionIcon
                variant="default"
                aria-label={t("calendar.next")}
                onClick={() => goTo(addMonths(shown, 1))}
              >
                <IconChevronRight size={18} />
              </ActionIcon>
              <Title order={3} className={classes.capital}>
                {monthTitle}
              </Title>
            </Group>
            <Button
              variant="default"
              size="xs"
              onClick={() => {
                goTo({ year: today.year, month: today.month });
                setSelected(today);
              }}
            >
              {t("calendar.today")}
            </Button>
          </Group>
          {data === null && !error ? (
            <Center h={300}>
              <Loader />
            </Center>
          ) : (
            <table className={classes.grid} aria-label={monthTitle}>
              <thead>
                <tr>
                  {Array.from({ length: 7 }, (_, i) => (
                    <th key={i} scope="col">
                      {formats.weekday(addDays(monday, i))}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {monthWeeks(shown.year, shown.month).map((week, w) => (
                  <tr key={w}>
                    {week.map((number, d) => {
                      if (number === null) return <td key={d} className={classes.outside} />;
                      const day = { ...shown, day: number };
                      const found = occurrencesOn(entries, day, filters);
                      return (
                        <td key={d}>
                          <UnstyledButton
                            className={classes.day}
                            data-today={sameDay(day, today) || undefined}
                            aria-pressed={sameDay(day, selected)}
                            aria-label={formats.date(day)}
                            onClick={() => setSelected(day)}
                          >
                            <span className={classes.number}>{number}</span>
                            {found.slice(0, PER_DAY).map((occurrence) => (
                              <CellLine key={occurrence.entry.id} occurrence={occurrence} />
                            ))}
                            {found.length > PER_DAY ? (
                              <span className={classes.more}>
                                {t("calendar.more", { count: found.length - PER_DAY })}
                              </span>
                            ) : null}
                          </UnstyledButton>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Paper>

        <Stack gap="md" className={classes.side}>
          <Paper withBorder p="md">
            <Title order={4} mb="xs" className={classes.capital}>
              {formats.longDay(selected)}
            </Title>
            <EntryList
              label={formats.longDay(selected)}
              occurrences={occurrencesOn(entries, selected, filters)}
            />
          </Paper>
          <Paper withBorder p="md">
            <Title order={4} mb="xs">
              {t("calendar.upcoming", { count: UPCOMING_DAYS })}
            </Title>
            <Upcoming
              days={upcoming(entries, addDays(today, 1), UPCOMING_DAYS, filters)}
              today={today}
              label={t("calendar.upcoming", { count: UPCOMING_DAYS })}
              dayTitle={formats.shortDay}
            />
          </Paper>
        </Stack>
      </Group>
    </Stack>
  );
}

function KindIcon({ entry }: { entry: CalendarEntry }) {
  const props = { size: 14, className: classes.icon, "aria-hidden": true } as const;
  switch (entry.kind) {
    case "birth":
      return <IconCake {...props} />;
    case "death":
      return <IconCandle {...props} />;
    default:
      return <IconRings {...props} />;
  }
}

function usePersonName() {
  const { t } = useTranslation();
  const nameFormat = useNameFormat();
  return (person: PersonBrief) => formatName(person.name, nameFormat) || t("people.unnamed");
}

/** One entry in a day of the month grid: an icon and the names. */
function CellLine({ occurrence }: { occurrence: Occurrence }) {
  const name = usePersonName();
  const { entry } = occurrence;
  const names = entry.people.map(name).join(" + ");
  return (
    <span className={classes.line} data-round={occurrence.round || undefined} title={names}>
      <KindIcon entry={entry} />
      <span className={classes.lineText}>{names}</span>
    </span>
  );
}

/** What the entry is: "навършва 36 г.", "101 г. от смъртта". */
function useWhat() {
  const { t } = useTranslation();
  return ({ entry, years }: Occurrence) => {
    if (entry.bothRites) return t("calendar.sinceBothMarriages", { count: years });
    switch (entry.kind) {
      case "birth":
        return entry.living
          ? t("calendar.turns", { count: years })
          : t("calendar.sinceBirth", { count: years });
      case "death":
        return t("calendar.sinceDeath", { count: years });
      case "civil_marriage":
        return t("calendar.sinceCivilMarriage", { count: years });
      case "church_marriage":
        return t("calendar.sinceChurchMarriage", { count: years });
    }
  };
}

function EntryRow({ occurrence }: { occurrence: Occurrence }) {
  const { t } = useTranslation();
  const name = usePersonName();
  const what = useWhat();
  const formatDate = useFormatDate();
  const { entry } = occurrence;
  return (
    <li className={classes.entry}>
      <KindIcon entry={entry} />
      <div>
        <Text size="sm">
          {entry.people.map((person, i) => (
            <Fragment key={person.id}>
              {i > 0 ? ` ${t("calendar.and")} ` : null}
              <Anchor component={Link} to={`/people/${person.id}`}>
                {name(person)}
              </Anchor>
            </Fragment>
          ))}
          {" — "}
          {what(occurrence)}
          {occurrence.round ? (
            <Badge component="span" size="xs" variant="light" ml={6}>
              {t("calendar.round")}
            </Badge>
          ) : null}
        </Text>
        <Text size="xs" c="dimmed">
          {eventLabel(t, entry)}: {formatDate(entry.date, true)}
        </Text>
      </div>
    </li>
  );
}

function EntryList({ label, occurrences }: { label: string; occurrences: Occurrence[] }) {
  const { t } = useTranslation();
  if (occurrences.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {t("calendar.nothing")}
      </Text>
    );
  }
  return (
    <ul className={classes.list} aria-label={label}>
      {occurrences.map((occurrence) => (
        <EntryRow key={occurrence.entry.id} occurrence={occurrence} />
      ))}
    </ul>
  );
}

function Upcoming({
  days,
  today,
  label,
  dayTitle,
}: {
  days: { day: Day; occurrences: Occurrence[] }[];
  today: Day;
  label: string;
  dayTitle: (day: Day) => string;
}) {
  const { t } = useTranslation();
  if (days.length === 0) {
    return (
      <Text size="sm" c="dimmed">
        {t("calendar.nothingUpcoming")}
      </Text>
    );
  }
  const title = (day: Day) =>
    sameDay(day, addDays(today, 1)) ? t("calendar.tomorrow") : dayTitle(day);
  return (
    <ul className={classes.list} aria-label={label}>
      {days.map(({ day, occurrences }) => (
        <li key={`${day.year}-${day.month}-${day.day}`}>
          <Text size="xs" fw={700} c="dimmed" tt="uppercase" mt={4}>
            {title(day)}
          </Text>
          <ul className={classes.list}>
            {occurrences.map((occurrence) => (
              <EntryRow key={occurrence.entry.id} occurrence={occurrence} />
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
