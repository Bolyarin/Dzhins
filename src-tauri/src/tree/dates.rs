//! Dates (spec 5.4).
//!
//! The UI reads what the user types (`src/lib/dates`) and sends a [`DateValue`]. Here it
//! is checked, stored as JSON and given a sort day: a Julian day number, one scale for
//! both calendars, so old-style and new-style dates sort and compare correctly.

use super::now_millis;
use crate::error::{AppError, AppResult, ErrorCode};
use rusqlite::types::Value;
use serde::{Deserialize, Serialize};

/// Longest free-text date, in characters.
pub const MAX_DATE_TEXT_CHARS: usize = 200;

/// How far an "about", calculated or estimated date may be off, in days (spec 7.1).
pub const ABOUT_DAYS: i64 = 5 * 365 + 1;

/// How many years after birth someone counts as deceased (spec 5.1).
pub const LIFESPAN_YEARS: i32 = 110;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DateKind {
    /// An exact or partial date: "5 March 1890", "March 1890", "1890".
    Plain,
    About,
    Calculated,
    Estimated,
    Before,
    After,
    /// "Between X and Y": sometime in that range.
    Between,
    /// "From X to Y" (either end may be missing): the whole time.
    Period,
    /// Free text that is not a date the app understands.
    Text,
}

/// New style (Gregorian) or old style (Julian; Bulgaria switched in 1916).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Calendar {
    #[default]
    Gregorian,
    Julian,
}

/// A year, optionally with a month, optionally with a day.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DatePart {
    pub year: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub month: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub day: Option<u8>,
}

/// A date as entered by the user. Which fields are set depends on `kind`:
/// one date in `start`, a range in `start` and `end` (a period may lack one of them),
/// or only `text`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DateValue {
    pub kind: DateKind,
    #[serde(default, skip_serializing_if = "is_gregorian")]
    pub calendar: Calendar,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<DatePart>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end: Option<DatePart>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
}

fn is_gregorian(calendar: &Calendar) -> bool {
    *calendar == Calendar::Gregorian
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::new(ErrorCode::InvalidInput, message)
}

impl DatePart {
    fn check(&self, calendar: Calendar) -> AppResult<()> {
        if !(1..=9999).contains(&self.year) {
            return Err(invalid(format!("year {} is out of range", self.year)));
        }
        match (self.month, self.day) {
            (None, None) => Ok(()),
            (None, Some(_)) => Err(invalid("a day needs a month")),
            (Some(month), day) => {
                if !(1..=12).contains(&month) {
                    return Err(invalid(format!("there is no month {month}")));
                }
                match day {
                    Some(day) if day < 1 || day > days_in_month(calendar, self.year, month) => {
                        Err(invalid(format!(
                            "there is no {day}.{month}.{} ({calendar:?})",
                            self.year
                        )))
                    }
                    _ => Ok(()),
                }
            }
        }
    }

    /// The first day this part can mean (1 January for a bare year).
    fn first_day(&self, calendar: Calendar) -> i64 {
        day_number(
            calendar,
            self.year,
            self.month.unwrap_or(1),
            self.day.unwrap_or(1),
        )
    }

    /// The last day this part can mean (31 December for a bare year).
    fn last_day(&self, calendar: Calendar) -> i64 {
        let month = self.month.unwrap_or(12);
        let day = self
            .day
            .unwrap_or_else(|| days_in_month(calendar, self.year, month));
        day_number(calendar, self.year, month, day)
    }
}

impl DateValue {
    /// Trims a free-text date and checks the rest. A free-text date that is empty
    /// after trimming means "no date".
    pub fn cleaned(mut self) -> AppResult<Option<Self>> {
        if self.kind == DateKind::Text {
            self.text = self.text.trim().to_string();
            if self.text.is_empty() && self.start.is_none() && self.end.is_none() {
                return Ok(None);
            }
        }
        self.check()?;
        Ok(Some(self))
    }

    fn check(&self) -> AppResult<()> {
        let calendar = self.calendar;
        match self.kind {
            DateKind::Text => {
                if self.start.is_some() || self.end.is_some() {
                    return Err(invalid("a free-text date has no date parts"));
                }
                if self.text.chars().count() > MAX_DATE_TEXT_CHARS {
                    return Err(invalid(format!(
                        "a free-text date is longer than {MAX_DATE_TEXT_CHARS} characters"
                    )));
                }
                return Ok(());
            }
            DateKind::Between | DateKind::Period => {
                let needs_both = self.kind == DateKind::Between;
                if (needs_both && (self.start.is_none() || self.end.is_none()))
                    || (self.start.is_none() && self.end.is_none())
                {
                    return Err(invalid(format!("{:?} is missing an end", self.kind)));
                }
            }
            _ => {
                if self.start.is_none() || self.end.is_some() {
                    return Err(invalid(format!("{:?} needs exactly one date", self.kind)));
                }
            }
        }
        if !self.text.is_empty() {
            return Err(invalid("only a free-text date has text"));
        }
        for part in [self.start, self.end].into_iter().flatten() {
            part.check(calendar)?;
        }
        if let (Some(start), Some(end)) = (self.start, self.end)
            && start.first_day(calendar) > end.last_day(calendar)
        {
            return Err(invalid("the end is before the start"));
        }
        Ok(())
    }

    /// Where the date goes when sorting (spec 5.4). Free text has no sort day.
    pub fn sort_day(&self) -> Option<i64> {
        let calendar = self.calendar;
        let start = self.start.map(|part| part.first_day(calendar));
        match self.kind {
            DateKind::Text => None,
            DateKind::Before => start.map(|day| day - 1),
            DateKind::After => self.start.map(|part| part.last_day(calendar) + 1),
            DateKind::Period => start.or_else(|| self.end.map(|part| part.first_day(calendar))),
            _ => start,
        }
    }
}

impl DateValue {
    /// The first and the last day the date can mean, where it has them (spec 7.1):
    /// "before" has no first day, "after" no last; free text has neither.
    pub fn bounds(&self) -> (Option<i64>, Option<i64>) {
        let calendar = self.calendar;
        let first = self.start.map(|part| part.first_day(calendar));
        let last = self.start.map(|part| part.last_day(calendar));
        match self.kind {
            DateKind::Text => (None, None),
            DateKind::Plain => (first, last),
            DateKind::About | DateKind::Calculated | DateKind::Estimated => (
                first.map(|day| day - ABOUT_DAYS),
                last.map(|day| day + ABOUT_DAYS),
            ),
            DateKind::Before => (None, first.map(|day| day - 1)),
            DateKind::After => (last.map(|day| day + 1), None),
            DateKind::Between | DateKind::Period => {
                (first, self.end.map(|part| part.last_day(calendar)))
            }
        }
    }
}

/// Whole years from one day to another (both Julian day numbers), counted in the
/// Gregorian calendar; negative when `to` is before `from`.
pub fn whole_years(from: i64, to: i64) -> i64 {
    if to < from {
        return -whole_years(to, from);
    }
    let (from_year, from_month, from_day) = date_of_day(Calendar::Gregorian, from);
    let (to_year, to_month, to_day) = date_of_day(Calendar::Gregorian, to);
    let before = (to_month, to_day) < (from_month, from_day);
    i64::from(to_year - from_year) - i64::from(before)
}

/// The two database columns of a date: the JSON and the sort day.
pub fn date_values(date: Option<&DateValue>) -> AppResult<[Value; 2]> {
    Ok(match date {
        None => [Value::Null, Value::Null],
        Some(date) => {
            let json = serde_json::to_string(date)
                .map_err(|error| AppError::new(ErrorCode::Database, error.to_string()))?;
            [
                Value::Text(json),
                date.sort_day().map_or(Value::Null, Value::Integer),
            ]
        }
    })
}

/// Reads a date column back.
pub fn date_from_column(json: Option<String>) -> AppResult<Option<DateValue>> {
    json.map(|json| {
        serde_json::from_str(&json).map_err(|error| {
            AppError::new(
                ErrorCode::Database,
                format!("unreadable date {json:?}: {error}"),
            )
        })
    })
    .transpose()
}

pub fn is_leap_year(calendar: Calendar, year: i32) -> bool {
    match calendar {
        Calendar::Julian => year % 4 == 0,
        Calendar::Gregorian => year % 4 == 0 && (year % 100 != 0 || year % 400 == 0),
    }
}

pub fn days_in_month(calendar: Calendar, year: i32, month: u8) -> u8 {
    match month {
        2 if is_leap_year(calendar, year) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// The Julian day number of a date in the given calendar (Fliegel and Van Flandern).
pub fn day_number(calendar: Calendar, year: i32, month: u8, day: u8) -> i64 {
    let a = (14 - i64::from(month)) / 12;
    let y = i64::from(year) + 4800 - a;
    let m = i64::from(month) + 12 * a - 3;
    let common = i64::from(day) + (153 * m + 2) / 5 + 365 * y + y / 4;
    match calendar {
        Calendar::Gregorian => common - y / 100 + y / 400 - 32045,
        Calendar::Julian => common - 32083,
    }
}

/// The date of a Julian day number in the given calendar (Richards' algorithm).
pub fn date_of_day(calendar: Calendar, day: i64) -> (i32, u8, u8) {
    let mut f = day + 1401;
    if calendar == Calendar::Gregorian {
        f += (((4 * day + 274_277) / 146_097) * 3) / 4 - 38;
    }
    let e = 4 * f + 3;
    let g = (e % 1461) / 4;
    let h = 5 * g + 2;
    let d = (h % 153) / 5 + 1;
    let m = ((h / 153 + 2) % 12) + 1;
    let y = e / 1461 - 4716 + (14 - m) / 12;
    // The values are in range for every date the app accepts.
    (y as i32, m as u8, d as u8)
}

/// Today's Julian day number (UTC).
pub fn today() -> i64 {
    let days = i64::try_from(now_millis() / 86_400_000).unwrap_or(0);
    days + 2_440_588
}

/// Someone born before this day counts as deceased (spec 5.1).
pub fn lifespan_cutoff(today: i64) -> i64 {
    let (year, month, day) = date_of_day(Calendar::Gregorian, today);
    let year = year - LIFESPAN_YEARS;
    let day = day.min(days_in_month(Calendar::Gregorian, year, month));
    day_number(Calendar::Gregorian, year, month, day)
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    pub fn on(year: i32, month: u8, day: u8) -> DatePart {
        DatePart {
            year,
            month: Some(month),
            day: Some(day),
        }
    }

    pub fn year(year: i32) -> DatePart {
        DatePart {
            year,
            month: None,
            day: None,
        }
    }

    pub fn date(kind: DateKind, start: DatePart) -> DateValue {
        DateValue {
            kind,
            calendar: Calendar::Gregorian,
            start: Some(start),
            end: None,
            text: String::new(),
        }
    }

    fn range(kind: DateKind, start: Option<DatePart>, end: Option<DatePart>) -> DateValue {
        DateValue {
            kind,
            calendar: Calendar::Gregorian,
            start,
            end,
            text: String::new(),
        }
    }

    pub fn text(text: &str) -> DateValue {
        DateValue {
            kind: DateKind::Text,
            calendar: Calendar::Gregorian,
            start: None,
            end: None,
            text: text.into(),
        }
    }

    fn julian(mut value: DateValue) -> DateValue {
        value.calendar = Calendar::Julian;
        value
    }

    #[test]
    fn day_numbers_match_known_dates() {
        // 1 January 2000 (Gregorian) is Julian day 2 451 545.
        assert_eq!(day_number(Calendar::Gregorian, 2000, 1, 1), 2_451_545);
        // The Gregorian reform: 4 October 1582 (Julian) was followed by 15 October 1582.
        assert_eq!(
            day_number(Calendar::Julian, 1582, 10, 4) + 1,
            day_number(Calendar::Gregorian, 1582, 10, 15)
        );
        // Bulgaria: 31 March 1916 old style was followed by 14 April 1916 new style.
        assert_eq!(
            day_number(Calendar::Julian, 1916, 3, 31) + 1,
            day_number(Calendar::Gregorian, 1916, 4, 14)
        );
    }

    #[test]
    fn converts_old_style_to_new_style() {
        let convert =
            |y, m, d| date_of_day(Calendar::Gregorian, day_number(Calendar::Julian, y, m, d));
        // The spec's example: 21 February 1890 old style = 5 March 1890 new style.
        assert_eq!(convert(1890, 2, 21), (1890, 3, 5));
        // 12 days in the 19th century, 13 from 1 March 1900 (old style) on.
        assert_eq!(convert(1900, 2, 28), (1900, 3, 12));
        assert_eq!(convert(1900, 2, 29), (1900, 3, 13));
        assert_eq!(convert(1900, 3, 1), (1900, 3, 14));
        // Across a year boundary.
        assert_eq!(convert(1877, 12, 25), (1878, 1, 6));
        // 10 days in the 17th century.
        assert_eq!(convert(1650, 6, 1), (1650, 6, 11));
    }

    #[test]
    fn day_numbers_round_trip_in_both_calendars() {
        for calendar in [Calendar::Gregorian, Calendar::Julian] {
            for year in [1, 4, 100, 1582, 1700, 1899, 1900, 1916, 2000, 2024, 9999] {
                for month in 1..=12 {
                    for day in [1, days_in_month(calendar, year, month)] {
                        let number = day_number(calendar, year, month, day);
                        assert_eq!(date_of_day(calendar, number), (year, month, day));
                    }
                }
            }
        }
    }

    #[test]
    fn leap_years_differ_between_the_calendars() {
        assert!(is_leap_year(Calendar::Julian, 1900));
        assert!(!is_leap_year(Calendar::Gregorian, 1900));
        assert!(is_leap_year(Calendar::Gregorian, 2000));
        assert!(!is_leap_year(Calendar::Gregorian, 1890));
        assert_eq!(days_in_month(Calendar::Julian, 1900, 2), 29);
        assert_eq!(days_in_month(Calendar::Gregorian, 1900, 2), 28);
    }

    #[test]
    fn accepts_every_kind_of_date() {
        let kinds = [
            date(DateKind::Plain, on(1890, 3, 5)),
            date(
                DateKind::Plain,
                DatePart {
                    year: 1890,
                    month: Some(3),
                    day: None,
                },
            ),
            date(DateKind::Plain, year(1890)),
            date(DateKind::About, year(1890)),
            date(DateKind::Calculated, year(1890)),
            date(DateKind::Estimated, year(1890)),
            date(DateKind::Before, year(1900)),
            date(DateKind::After, on(1900, 1, 1)),
            range(DateKind::Between, Some(year(1880)), Some(year(1885))),
            range(DateKind::Period, Some(year(1880)), Some(year(1885))),
            range(DateKind::Period, Some(year(1912)), None),
            range(DateKind::Period, None, Some(year(1945))),
            julian(date(DateKind::Plain, on(1900, 2, 29))),
            text("по време на войната"),
        ];
        for value in kinds {
            assert_eq!(value.clone().cleaned().unwrap(), Some(value));
        }
    }

    #[test]
    fn refuses_dates_that_do_not_exist() {
        let bad = [
            date(DateKind::Plain, on(1890, 2, 30)),
            date(DateKind::Plain, on(1900, 2, 29)),
            date(DateKind::Plain, on(1890, 13, 1)),
            date(
                DateKind::Plain,
                DatePart {
                    year: 1890,
                    month: None,
                    day: Some(5),
                },
            ),
            date(DateKind::Plain, year(0)),
            date(DateKind::Plain, year(10_000)),
            range(DateKind::Between, Some(year(1885)), Some(year(1880))),
            range(DateKind::Between, Some(year(1880)), None),
            range(DateKind::Period, None, None),
            range(DateKind::About, Some(year(1880)), Some(year(1885))),
            DateValue {
                start: Some(year(1890)),
                ..text("x")
            },
            DateValue {
                text: "x".into(),
                ..date(DateKind::Plain, year(1890))
            },
            text(&"я".repeat(MAX_DATE_TEXT_CHARS + 1)),
        ];
        for value in bad {
            let error = value.clone().cleaned().unwrap_err();
            assert_eq!(error.code, ErrorCode::InvalidInput, "{value:?}");
        }
    }

    #[test]
    fn a_range_may_start_and_end_in_the_same_year() {
        let value = range(
            DateKind::Between,
            Some(DatePart {
                year: 1890,
                month: Some(3),
                day: Some(5),
            }),
            Some(year(1890)),
        );
        assert!(value.cleaned().is_ok());
    }

    #[test]
    fn empty_free_text_means_no_date() {
        assert_eq!(text("   ").cleaned().unwrap(), None);
        assert_eq!(text("  войната ").cleaned().unwrap(), Some(text("войната")));
    }

    #[test]
    fn sort_days_follow_the_rules_of_the_spec() {
        let day = |y, m, d| day_number(Calendar::Gregorian, y, m, d);
        assert_eq!(
            date(DateKind::Plain, on(1890, 3, 5)).sort_day(),
            Some(day(1890, 3, 5))
        );
        // Partial dates count from their first day.
        assert_eq!(
            date(DateKind::Plain, year(1890)).sort_day(),
            Some(day(1890, 1, 1))
        );
        assert_eq!(
            date(DateKind::About, year(1890)).sort_day(),
            Some(day(1890, 1, 1))
        );
        // "Before X" is the day before X, "after X" the day after X ends.
        assert_eq!(
            date(DateKind::Before, year(1900)).sort_day(),
            Some(day(1899, 12, 31))
        );
        assert_eq!(
            date(DateKind::After, year(1900)).sort_day(),
            Some(day(1901, 1, 1))
        );
        assert_eq!(
            date(
                DateKind::After,
                DatePart {
                    year: 1900,
                    month: Some(2),
                    day: None
                }
            )
            .sort_day(),
            Some(day(1900, 3, 1))
        );
        // Ranges count from their start; a period without a start from its end.
        assert_eq!(
            range(DateKind::Between, Some(year(1880)), Some(year(1885))).sort_day(),
            Some(day(1880, 1, 1))
        );
        assert_eq!(
            range(DateKind::Period, None, Some(year(1945))).sort_day(),
            Some(day(1945, 1, 1))
        );
        assert_eq!(text("войната").sort_day(), None);
    }

    #[test]
    fn old_and_new_style_sort_on_one_scale() {
        // 21 Feb 1890 old style is 5 Mar 1890 new style: same day, so it sorts after
        // 1 Mar 1890 new style although "February" comes first.
        let old = julian(date(DateKind::Plain, on(1890, 2, 21)));
        let new = date(DateKind::Plain, on(1890, 3, 5));
        assert_eq!(old.sort_day(), new.sort_day());
        assert!(old.sort_day() > date(DateKind::Plain, on(1890, 3, 1)).sort_day());
    }

    #[test]
    fn stores_compact_json_and_reads_it_back() {
        let value = julian(date(DateKind::About, on(1890, 2, 21)));
        let [json, sort] = date_values(Some(&value)).unwrap();
        let Value::Text(json) = json else {
            panic!("{json:?}")
        };
        assert_eq!(
            json,
            r#"{"kind":"about","calendar":"julian","start":{"year":1890,"month":2,"day":21}}"#
        );
        assert_eq!(sort, Value::Integer(value.sort_day().unwrap()));
        assert_eq!(date_from_column(Some(json)).unwrap(), Some(value));

        let plain = date(DateKind::Plain, year(1890));
        let [Value::Text(json), _] = date_values(Some(&plain)).unwrap() else {
            panic!()
        };
        assert_eq!(json, r#"{"kind":"plain","start":{"year":1890}}"#);

        assert_eq!(date_values(None).unwrap(), [Value::Null, Value::Null]);
        assert_eq!(date_from_column(None).unwrap(), None);
        assert_eq!(
            date_from_column(Some("{".into())).unwrap_err().code,
            ErrorCode::Database
        );
    }

    #[test]
    fn reads_the_json_the_ui_sends() {
        let value: DateValue = serde_json::from_str(
            r#"{"kind":"between","calendar":"gregorian","start":{"year":1880},"end":{"year":1885,"month":6}}"#,
        )
        .unwrap();
        assert_eq!(value.kind, DateKind::Between);
        assert_eq!(value.end.unwrap().month, Some(6));
        assert!(
            serde_json::from_str::<DateValue>(r#"{"kind":"plain","start":{"year":1},"x":1}"#)
                .is_err()
        );
    }

    #[test]
    fn the_lifespan_cutoff_is_110_years_back() {
        let day = day_number(Calendar::Gregorian, 2026, 11, 29);
        assert_eq!(
            lifespan_cutoff(day),
            day_number(Calendar::Gregorian, 1916, 11, 29)
        );
        // 29 February has no twin 110 years earlier.
        let leap = day_number(Calendar::Gregorian, 2024, 2, 29);
        assert_eq!(
            lifespan_cutoff(leap),
            day_number(Calendar::Gregorian, 1914, 2, 28)
        );
        assert!(today() > day_number(Calendar::Gregorian, 2026, 1, 1));
    }
}
