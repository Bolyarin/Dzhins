import type { PersonBrief, Timeline, TimelineEvent } from "../../api/families";
import { dateOfDay, type DateValue } from "../../lib/dates";

/** Between two events further apart than this the line is dashed (spec 6.14). */
export const GAP_YEARS = 10;

export interface Age {
  person: PersonBrief;
  years: number;
  /** One of the two dates is not exact: "ок. 34 г.". */
  about: boolean;
}

export interface TimelineRow {
  event: TimelineEvent;
  /** On the first event of each year. */
  year: number | null;
  /** The years to the next event, when more than `GAP_YEARS`. */
  gapAfter: number | null;
  ages: Age[];
}

export interface TimelineRows {
  dated: TimelineRow[];
  undated: TimelineEvent[];
}

/** A plain date with the day: an age from it is exact. */
function exact(date: DateValue | null | undefined): boolean {
  return date?.kind === "plain" && date.start?.month !== undefined && date.start.day !== undefined;
}

function yearOf(day: number): number {
  return dateOfDay("gregorian", day).year;
}

/** Whole years from one sort day to another. */
export function yearsBetween(from: number, to: number): number {
  const a = dateOfDay("gregorian", from);
  const b = dateOfDay("gregorian", to);
  const before = b.month < a.month || (b.month === a.month && b.day < a.day);
  return b.year - a.year - (before ? 1 : 0);
}

/**
 * The rows of a timeline (spec 6.14). On a person's timeline (`lifetime`) the
 * relatives' events are shown only with `relatives`, and only those during the
 * person's life; on a couple's all of them are.
 */
export function timelineRows(
  timeline: Timeline,
  { relatives, lifetime }: { relatives: boolean; lifetime: boolean },
): TimelineRows {
  const [subject] = timeline.subjects;
  const shown = timeline.events.filter((event) => {
    if (event.relation === "own" || event.relation === "couple") return true;
    if (!relatives) return false;
    if (!lifetime || !subject) return true;
    if (event.sortDay === null) return false;
    return (
      (subject.bornOn === null || event.sortDay >= subject.bornOn) &&
      (subject.diedOn === null || event.sortDay <= subject.diedOn)
    );
  });

  const datedEvents = shown.filter((event) => event.sortDay !== null);
  const dated = datedEvents.map((event, index): TimelineRow => {
    const day = event.sortDay as number;
    const year = yearOf(day);
    const previous = datedEvents[index - 1];
    const next = datedEvents[index + 1];
    const gap = next ? yearOf(next.sortDay as number) - year : 0;
    const ages = timeline.subjects.flatMap(({ person, bornOn, diedOn }): Age[] => {
      if (bornOn === null || day <= bornOn || (diedOn !== null && day > diedOn)) return [];
      return [
        {
          person,
          years: yearsBetween(bornOn, day),
          about: !exact(person.birth) || !exact(event.date),
        },
      ];
    });
    return {
      event,
      year: previous && yearOf(previous.sortDay as number) === year ? null : year,
      gapAfter: gap > GAP_YEARS ? gap : null,
      ages,
    };
  });
  return { dated, undated: shown.filter((event) => event.sortDay === null) };
}
