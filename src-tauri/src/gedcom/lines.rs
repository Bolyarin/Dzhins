//! The lines of a GEDCOM file ("1 NAME Иван /Петров/") as a tree of nodes, with
//! `CONT`/`CONC` already joined into the values.

/// One line of a GEDCOM file with the lines under it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Node {
    pub level: usize,
    /// "@I1@" on a record that others point to.
    pub xref: Option<String>,
    pub tag: String,
    /// With continuation lines joined ("\n" for CONT).
    pub value: String,
    pub children: Vec<Node>,
    /// Line number in the file (from 1), for warnings.
    pub line: usize,
}

impl Node {
    /// The first child with this tag.
    pub fn child(&self, tag: &str) -> Option<&Node> {
        self.children.iter().find(|child| child.tag == tag)
    }

    /// The value of the first child with this tag ("" if there is none).
    pub fn value_of(&self, tag: &str) -> &str {
        self.child(tag).map_or("", |child| child.value.as_str())
    }

    /// Every child with this tag.
    pub fn children_with<'a>(&'a self, tag: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.children.iter().filter(move |child| child.tag == tag)
    }

    /// The value as a pointer ("@I1@"), if it is one.
    pub fn pointer(&self) -> Option<&str> {
        let value = self.value.trim();
        (value.len() > 2 && value.starts_with('@') && value.ends_with('@') && value != "@VOID@")
            .then_some(value)
    }
}

/// Parses the text of a GEDCOM file into top-level records. Lines that do not follow the
/// syntax are taken as a continuation of the line before (some programs write raw line
/// breaks into notes); their numbers come back as warnings.
pub fn parse(text: &str) -> (Vec<Node>, Vec<usize>) {
    let v7 = is_version_7(text);
    let unescape = |value: &str| unescape(value, v7);
    let mut records: Vec<Node> = Vec::new();
    // The chain of open nodes, from the record down to the last line.
    let mut stack: Vec<Node> = Vec::new();
    let mut odd_lines = Vec::new();

    fn close_to(stack: &mut Vec<Node>, records: &mut Vec<Node>, level: usize) {
        while let Some(top) = stack.last() {
            if top.level < level {
                break;
            }
            let node = stack.pop().unwrap_or_default();
            match stack.last_mut() {
                Some(parent) => parent.children.push(node),
                None => records.push(node),
            }
        }
    }

    for (index, raw) in text.lines().enumerate() {
        let number = index + 1;
        let line = raw.trim_start_matches('\u{FEFF}').trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let Some((level, xref, tag, value)) = split(line) else {
            // Not a GEDCOM line: part of the value before it.
            if let Some(last) = stack.last_mut() {
                last.value.push('\n');
                last.value.push_str(line);
            }
            odd_lines.push(number);
            continue;
        };
        if (tag == "CONT" || tag == "CONC")
            && let Some(last) = stack.last_mut()
            && level == last.level + 1
        {
            if tag == "CONT" {
                last.value.push('\n');
            }
            last.value.push_str(&unescape(value));
            continue;
        }
        close_to(&mut stack, &mut records, level);
        // A level that skips one is put under the last open node anyway.
        let node = Node {
            level: stack.last().map_or(0, |parent| parent.level + 1).min(level),
            xref: xref.map(str::to_string),
            tag: tag.to_string(),
            value: unescape(value),
            children: Vec::new(),
            line: number,
        };
        stack.push(node);
    }
    close_to(&mut stack, &mut records, 0);
    (records, odd_lines)
}

/// "1 @I1@ INDI" → (1, Some("@I1@"), "INDI", ""). The value is everything after the one
/// space that follows the tag.
fn split(line: &str) -> Option<(usize, Option<&str>, &str, &str)> {
    let line = line.trim_start();
    let (level, rest) = line.split_once(' ')?;
    let level: usize = level.parse().ok()?;
    let rest = rest.trim_start();
    let (xref, rest) = if rest.starts_with('@') {
        let (xref, rest) = rest.split_once(' ')?;
        (Some(xref), rest.trim_start())
    } else {
        (None, rest)
    };
    let (tag, value) = match rest.split_once(' ') {
        Some((tag, value)) => (tag, value),
        None => (rest, ""),
    };
    let valid = !tag.is_empty() && tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    valid.then_some((level, xref, tag, value))
}

/// "@@" stands for "@" in values: anywhere in 5.5.1, only at the start in 7.0.
fn unescape(value: &str, v7: bool) -> String {
    if v7 {
        match value.strip_prefix("@@") {
            Some(rest) => format!("@{rest}"),
            None => value.to_string(),
        }
    } else {
        value.replace("@@", "@")
    }
}

/// Whether the header says GEDCOM 7 ("2 VERS 7.0" under "1 GEDC").
fn is_version_7(text: &str) -> bool {
    let mut in_gedc = false;
    for line in text.lines().take(40) {
        let line = line.trim_start_matches('\u{FEFF}').trim();
        if line.starts_with("1 ") {
            in_gedc = line == "1 GEDC";
        } else if in_gedc && let Some(version) = line.strip_prefix("2 VERS ") {
            return version.trim().starts_with('7');
        } else if line.starts_with("0 ") && !line.starts_with("0 HEAD") {
            break;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_records_and_joins_continuations() {
        let text = "0 HEAD\n1 GEDC\n2 VERS 5.5.1\n0 @I1@ INDI\n1 NAME Иван /Петров/\n2 GIVN Иван\n1 NOTE Първи ред\n2 CONT втори\n2 CONC  ред \n2 CONC с имейл a@@b.bg\n0 TRLR\n";
        let (records, odd) = parse(text);
        assert!(odd.is_empty());
        assert_eq!(records.len(), 3);
        let person = &records[1];
        assert_eq!(person.xref.as_deref(), Some("@I1@"));
        assert_eq!(person.tag, "INDI");
        assert_eq!(person.child("NAME").unwrap().value, "Иван /Петров/");
        assert_eq!(person.child("NAME").unwrap().value_of("GIVN"), "Иван");
        assert_eq!(
            person.value_of("NOTE"),
            "Първи ред\nвтори ред с имейл a@b.bg"
        );
        assert_eq!(records[0].child("GEDC").unwrap().value_of("VERS"), "5.5.1");
    }

    #[test]
    fn raw_line_breaks_are_kept_and_reported() {
        let text = "0 @N1@ NOTE Начало\nпродължение без таг\n0 TRLR";
        let (records, odd) = parse(text);
        assert_eq!(records[0].value, "Начало\nпродължение без таг");
        assert_eq!(odd, vec![2]);
    }

    #[test]
    fn pointers_and_odd_levels() {
        let (records, _) =
            parse("0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @VOID@\n3 NOTE skipped a level\n");
        let family = &records[0];
        assert_eq!(family.child("HUSB").unwrap().pointer(), Some("@I1@"));
        assert_eq!(family.child("WIFE").unwrap().pointer(), None);
        assert_eq!(family.child("WIFE").unwrap().children[0].tag, "NOTE");
    }

    #[test]
    fn at_signs_by_version() {
        let (records, _) =
            parse("0 HEAD\n1 GEDC\n2 VERS 7.0\n0 @N1@ SNOTE @@me a@@b\n1 CONT @@x\n");
        assert_eq!(records[1].value, "@me a@@b\n@x");
        let (records, _) = parse("0 HEAD\n1 GEDC\n2 VERS 5.5.1\n0 @N1@ NOTE @@me a@@b\n");
        assert_eq!(records[1].value, "@me a@b");
    }

    #[test]
    fn windows_line_ends_and_indentation() {
        let (records, _) = parse("0 HEAD\r\n  1 CHAR UTF-8\r\n0 TRLR\r\n");
        assert_eq!(records[0].value_of("CHAR"), "UTF-8");
    }
}
