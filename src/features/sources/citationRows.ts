import type { CitationData, Reliability } from "../../api/sources";
import type { DateValue } from "../../lib/dates";
import { dateToText, textToDate } from "../dates/dateFormat";

/** A source chosen from the list (`id`) or typed by title (`id` null: created on save). */
export interface SourceValue {
  id: number | null;
  text: string;
}

/** A citation as the forms keep it. */
export interface CitationRow {
  /** Keeps React rows stable before saving. */
  key: number;
  id: number | null;
  /** A saved source has its id and gets its title from the source index. */
  source: SourceValue;
  page: string;
  dateText: string;
  reliability: Reliability | null;
  note: string;
}

export function citationToRow(
  citation: CitationData,
  key: number,
  formatDate: (value: DateValue) => string,
): CitationRow {
  return {
    key,
    id: citation.id,
    source:
      "id" in citation.source
        ? { id: citation.source.id, text: "" }
        : { id: null, text: citation.source.new },
    page: citation.page,
    dateText: dateToText(citation.date, formatDate),
    reliability: citation.reliability,
    note: citation.note,
  };
}

export function newCitationRow(key: number): CitationRow {
  return {
    key,
    id: null,
    source: { id: null, text: "" },
    page: "",
    dateText: "",
    reliability: null,
    note: "",
  };
}

/** The citations to save; a row without a source is left out. */
export function citationsFromRows(rows: readonly CitationRow[]): CitationData[] {
  return rows.flatMap((row) => {
    const typed = row.source.text.trim();
    if (row.source.id === null && typed === "") return [];
    return [
      {
        id: row.id,
        source: row.source.id !== null ? { id: row.source.id } : { new: typed },
        page: row.page,
        date: textToDate(row.dateText),
        reliability: row.reliability,
        note: row.note,
      },
    ];
  });
}
