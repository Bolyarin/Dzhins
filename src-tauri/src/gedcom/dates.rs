//! GEDCOM dates (spec 8.1.2): the grammar of GEDCOM 5.5.1 and 7.0 read into the app's
//! [`DateValue`], and written back for the export.
//!
//! Read: exact and partial dates, `ABT`/`CAL`/`EST`, `BEF`/`AFT`, `BET … AND …`,
//! `FROM … TO …`, `INT … (…)`, the Julian calendar (`@#DJULIAN@` in 5.5.1, `JULIAN` in
//! 7.0) and double years (`1700/01`). Other calendars and anything else come back as
//! `None`, and the caller keeps the text as a free-text date.

use crate::tree::dates::{Calendar, DateKind, DatePart, DateValue};

const MONTHS: [&str; 12] = [
    "JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
];

const LONG_MONTHS: [&str; 12] = [
    "JANUARY",
    "FEBRUARY",
    "MARCH",
    "APRIL",
    "MAY",
    "JUNE",
    "JULY",
    "AUGUST",
    "SEPTEMBER",
    "OCTOBER",
    "NOVEMBER",
    "DECEMBER",
];

/// Reads a GEDCOM date. None if it is not a date the app can keep as such.
pub fn parse(value: &str) -> Option<DateValue> {
    let value = value.trim();
    if value.is_empty() {
        return None;
    }
    // A date phrase on its own: "(по време на войната)".
    if value.starts_with('(') {
        return None;
    }
    let upper = value.to_uppercase();
    // "INT 5 MAR 1890 (from a letter)": the date, without the phrase.
    let upper = match upper.strip_prefix("INT ") {
        Some(rest) => rest.split('(').next().unwrap_or("").trim().to_string(),
        None => upper,
    };
    let tokens: Vec<&str> = upper.split_whitespace().collect();
    let date = match tokens.first().copied()? {
        "ABT" | "ABOUT" | "CIRCA" | "CA" | "CA." | "C." => single(DateKind::About, &tokens[1..]),
        "CAL" | "CALCULATED" => single(DateKind::Calculated, &tokens[1..]),
        "EST" | "ESTIMATED" => single(DateKind::Estimated, &tokens[1..]),
        "BEF" | "BEFORE" | "BEF." => single(DateKind::Before, &tokens[1..]),
        "AFT" | "AFTER" | "AFT." => single(DateKind::After, &tokens[1..]),
        "BET" | "BETWEEN" => {
            let and = tokens.iter().position(|&t| t == "AND")?;
            range(
                DateKind::Between,
                Some(&tokens[1..and]),
                Some(&tokens[and + 1..]),
            )
        }
        "FROM" => match tokens.iter().position(|&t| t == "TO") {
            Some(to) => range(
                DateKind::Period,
                Some(&tokens[1..to]),
                Some(&tokens[to + 1..]),
            ),
            None => range(DateKind::Period, Some(&tokens[1..]), None),
        },
        "TO" => range(DateKind::Period, None, Some(&tokens[1..])),
        _ => single(DateKind::Plain, &tokens).or_else(|| numeric(value)),
    }?;
    date.cleaned().ok().flatten()
}

fn single(kind: DateKind, tokens: &[&str]) -> Option<DateValue> {
    let (calendar, part) = part(tokens)?;
    Some(DateValue {
        kind,
        calendar,
        start: Some(part),
        end: None,
        text: String::new(),
    })
}

fn range(kind: DateKind, start: Option<&[&str]>, end: Option<&[&str]>) -> Option<DateValue> {
    let start = start
        .map(part)
        .map(|part| part.ok_or(()))
        .transpose()
        .ok()?;
    let end = end.map(part).map(|part| part.ok_or(())).transpose().ok()?;
    let calendar = match (start, end) {
        (Some((a, _)), Some((b, _))) if a != b => return None,
        (Some((calendar, _)), _) | (_, Some((calendar, _))) => calendar,
        (None, None) => return None,
    };
    Some(DateValue {
        kind,
        calendar,
        start: start.map(|(_, part)| part),
        end: end.map(|(_, part)| part),
        text: String::new(),
    })
}

/// "[calendar] [day] [month] year[/yy]".
fn part(tokens: &[&str]) -> Option<(Calendar, DatePart)> {
    let (calendar, tokens) = match tokens.first().copied() {
        Some("@#DGREGORIAN@" | "GREGORIAN") => (Calendar::Gregorian, &tokens[1..]),
        Some("@#DJULIAN@" | "JULIAN") => (Calendar::Julian, &tokens[1..]),
        Some(other) if other.starts_with("@#") => return None,
        Some("HEBREW" | "FRENCH_R") => return None,
        _ => (Calendar::Gregorian, tokens),
    };
    let year = |token: &str| -> Option<i32> {
        match token.split_once('/') {
            // A double year: "1700/01" is 1701 in today's numbering.
            Some((first, second)) => {
                let first: i32 = first.parse().ok()?;
                let digits = u32::try_from(second.len())
                    .ok()
                    .filter(|d| (1..=2).contains(d))?;
                let second: i32 = second.parse().ok()?;
                let base = 10_i32.pow(digits);
                let mut year = first - first % base + second;
                if year < first {
                    year += base;
                }
                Some(year)
            }
            None => token.parse().ok(),
        }
    };
    let part = match tokens {
        [y] => DatePart {
            year: year(y)?,
            month: None,
            day: None,
        },
        [m, y] => DatePart {
            year: year(y)?,
            month: Some(month(m)?),
            day: None,
        },
        [d, m, y] => DatePart {
            year: year(y)?,
            month: Some(month(m)?),
            day: Some(d.parse().ok()?),
        },
        _ => return None,
    };
    Some((calendar, part))
}

fn month(token: &str) -> Option<u8> {
    let token = token.trim_end_matches('.');
    MONTHS
        .iter()
        .position(|&m| m == token)
        .or_else(|| LONG_MONTHS.iter().position(|&m| m == token))
        .and_then(|index| u8::try_from(index + 1).ok())
}

/// Dates some programs write outside the standard: "5.3.1890" and "1890-03-05".
fn numeric(value: &str) -> Option<DateValue> {
    let numbers: Vec<&str> = value.split(['.', '-', '/']).map(str::trim).collect();
    let parse = |text: &str| text.parse::<u16>().ok();
    let (year, month, day) = match numbers[..] {
        [y, m, d] if y.len() == 4 => (parse(y)?, parse(m)?, parse(d)?),
        [d, m, y] if y.len() == 4 => (parse(y)?, parse(m)?, parse(d)?),
        _ => return None,
    };
    Some(DateValue {
        kind: DateKind::Plain,
        calendar: Calendar::Gregorian,
        start: Some(DatePart {
            year: i32::from(year),
            month: Some(u8::try_from(month).ok()?),
            day: Some(u8::try_from(day).ok()?),
        }),
        end: None,
        text: String::new(),
    })
}

/// Which GEDCOM a date is written for.
#[allow(dead_code)] // The export comes in step 1.11.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dialect {
    V551,
    V7,
}

/// Writes a date. A free-text date comes back as `None` with its text as the phrase:
/// 5.5.1 writes it as "(text)", 7.0 as an empty `DATE` with a `PHRASE`.
#[allow(dead_code)] // The export comes in step 1.11.
pub fn format(date: &DateValue, dialect: Dialect) -> (String, Option<String>) {
    let calendar = date.calendar;
    let one = |part: &Option<DatePart>| part.map(|part| format_part(part, calendar, dialect));
    let value = match date.kind {
        DateKind::Text => {
            return match dialect {
                Dialect::V551 => (format!("({})", date.text.replace(['(', ')'], "")), None),
                Dialect::V7 => (String::new(), Some(date.text.clone())),
            };
        }
        DateKind::Plain => one(&date.start),
        DateKind::About => one(&date.start).map(|d| format!("ABT {d}")),
        DateKind::Calculated => one(&date.start).map(|d| format!("CAL {d}")),
        DateKind::Estimated => one(&date.start).map(|d| format!("EST {d}")),
        DateKind::Before => one(&date.start).map(|d| format!("BEF {d}")),
        DateKind::After => one(&date.start).map(|d| format!("AFT {d}")),
        DateKind::Between => match (one(&date.start), one(&date.end)) {
            (Some(start), Some(end)) => Some(format!("BET {start} AND {end}")),
            _ => None,
        },
        DateKind::Period => match (one(&date.start), one(&date.end)) {
            (Some(start), Some(end)) => Some(format!("FROM {start} TO {end}")),
            (Some(start), None) => Some(format!("FROM {start}")),
            (None, Some(end)) => Some(format!("TO {end}")),
            (None, None) => None,
        },
    };
    (value.unwrap_or_default(), None)
}

#[allow(dead_code)] // The export comes in step 1.11.
fn format_part(part: DatePart, calendar: Calendar, dialect: Dialect) -> String {
    let mut words = Vec::new();
    if calendar == Calendar::Julian {
        words.push(match dialect {
            Dialect::V551 => "@#DJULIAN@".to_string(),
            Dialect::V7 => "JULIAN".to_string(),
        });
    }
    if let Some(day) = part.day {
        words.push(day.to_string());
    }
    if let Some(month) = part.month {
        words.push(MONTHS[usize::from(month.clamp(1, 12)) - 1].to_string());
    }
    words.push(part.year.to_string());
    words.join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on(year: i32, month: u8, day: u8) -> DatePart {
        DatePart {
            year,
            month: Some(month),
            day: Some(day),
        }
    }

    fn year(year: i32) -> DatePart {
        DatePart {
            year,
            month: None,
            day: None,
        }
    }

    fn value(kind: DateKind, start: Option<DatePart>, end: Option<DatePart>) -> DateValue {
        DateValue {
            kind,
            calendar: Calendar::Gregorian,
            start,
            end,
            text: String::new(),
        }
    }

    #[test]
    fn reads_exact_partial_and_qualified_dates() {
        assert_eq!(
            parse("5 MAR 1890"),
            Some(value(DateKind::Plain, Some(on(1890, 3, 5)), None))
        );
        assert_eq!(
            parse("mar 1890").unwrap().start,
            Some(DatePart {
                year: 1890,
                month: Some(3),
                day: None
            })
        );
        assert_eq!(
            parse("1890"),
            Some(value(DateKind::Plain, Some(year(1890)), None))
        );
        assert_eq!(parse("ABT 1890").unwrap().kind, DateKind::About);
        assert_eq!(parse("CAL 1890").unwrap().kind, DateKind::Calculated);
        assert_eq!(parse("EST 1890").unwrap().kind, DateKind::Estimated);
        assert_eq!(parse("BEF 1900").unwrap().kind, DateKind::Before);
        assert_eq!(parse("AFT 1900").unwrap().kind, DateKind::After);
        assert_eq!(
            parse("BET 1880 AND 1885"),
            Some(value(DateKind::Between, Some(year(1880)), Some(year(1885))))
        );
        assert_eq!(
            parse("FROM 1912 TO 1934"),
            Some(value(DateKind::Period, Some(year(1912)), Some(year(1934))))
        );
        assert_eq!(
            parse("FROM 1912"),
            Some(value(DateKind::Period, Some(year(1912)), None))
        );
        assert_eq!(
            parse("TO 1945"),
            Some(value(DateKind::Period, None, Some(year(1945))))
        );
        assert_eq!(
            parse("INT 5 MAR 1890 (от писмо)"),
            Some(value(DateKind::Plain, Some(on(1890, 3, 5)), None))
        );
    }

    #[test]
    fn reads_calendars_and_double_years() {
        let julian = parse("@#DJULIAN@ 21 FEB 1890").unwrap();
        assert_eq!(julian.calendar, Calendar::Julian);
        assert_eq!(julian.start, Some(on(1890, 2, 21)));
        assert_eq!(
            parse("JULIAN 21 FEB 1890").unwrap().calendar,
            Calendar::Julian
        );
        assert_eq!(
            parse("@#DGREGORIAN@ 1890").unwrap().calendar,
            Calendar::Gregorian
        );
        assert_eq!(
            parse("10 FEB 1700/01").unwrap().start,
            Some(on(1701, 2, 10))
        );
        assert_eq!(parse("1699/00").unwrap().start, Some(year(1700)));
        // Calendars the app does not have, and mixed calendars, stay text.
        assert_eq!(parse("@#DHEBREW@ 5650"), None);
        assert_eq!(parse("FRENCH_R 1 VEND 8"), None);
        assert_eq!(parse("BET @#DJULIAN@ 1700 AND 1710"), None);
    }

    #[test]
    fn leaves_the_rest_as_text() {
        assert_eq!(parse("(по време на войната)"), None);
        assert_eq!(parse("31 FEB 1890"), None);
        assert_eq!(parse("около 1890"), None);
        assert_eq!(parse("1890 B.C."), None);
        assert_eq!(parse("BET 1890 AND 1880"), None);
        assert_eq!(parse(""), None);
    }

    #[test]
    fn reads_numeric_dates_outside_the_standard() {
        assert_eq!(parse("5.3.1890").unwrap().start, Some(on(1890, 3, 5)));
        assert_eq!(parse("1890-03-05").unwrap().start, Some(on(1890, 3, 5)));
    }

    #[test]
    fn writes_dates_for_both_versions() {
        let mut date = value(DateKind::About, Some(on(1890, 3, 5)), None);
        assert_eq!(format(&date, Dialect::V551).0, "ABT 5 MAR 1890");
        date.calendar = Calendar::Julian;
        assert_eq!(format(&date, Dialect::V551).0, "ABT @#DJULIAN@ 5 MAR 1890");
        assert_eq!(format(&date, Dialect::V7).0, "ABT JULIAN 5 MAR 1890");
        let period = value(DateKind::Period, None, Some(year(1945)));
        assert_eq!(format(&period, Dialect::V7).0, "TO 1945");
        let text = DateValue {
            kind: DateKind::Text,
            calendar: Calendar::Gregorian,
            start: None,
            end: None,
            text: "по време на войната".into(),
        };
        assert_eq!(
            format(&text, Dialect::V551),
            ("(по време на войната)".into(), None)
        );
        assert_eq!(
            format(&text, Dialect::V7),
            (String::new(), Some("по време на войната".into()))
        );
    }

    #[test]
    fn written_dates_read_back_the_same() {
        for text in [
            "5 MAR 1890",
            "MAR 1890",
            "ABT 1890",
            "BEF 1900",
            "BET 1880 AND 1885",
            "FROM 1912 TO 1934",
            "FROM 1912",
            "TO 1945",
            "@#DJULIAN@ 21 FEB 1890",
        ] {
            let date = parse(text).unwrap();
            assert_eq!(format(&date, Dialect::V551).0, text);
            let v7 = format(&date, Dialect::V7).0;
            assert_eq!(parse(&v7), Some(date), "{v7}");
        }
    }
}
