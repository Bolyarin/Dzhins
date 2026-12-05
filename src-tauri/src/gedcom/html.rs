//! Formatted notes (HTML from the note editor) as plain text, for GEDCOM, which has
//! only text: paragraphs are separated by a blank line, list items start with "- ", and
//! a link keeps its address in brackets.

/// The text of a formatted note.
pub fn to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    let mut link: Option<String> = None;
    let mut link_text = String::new();
    while let Some(start) = rest.find('<') {
        push_text(&mut out, &mut link, &mut link_text, &rest[..start]);
        let Some(end) = rest[start..].find('>') else {
            push_text(&mut out, &mut link, &mut link_text, &rest[start..]);
            rest = "";
            break;
        };
        let tag = &rest[start + 1..start + end];
        rest = &rest[start + end + 1..];
        let closing = tag.starts_with('/');
        let name: String = tag
            .trim_start_matches('/')
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric())
            .collect::<String>()
            .to_lowercase();
        match (name.as_str(), closing) {
            ("br", _) => out.push('\n'),
            ("p" | "div" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "ul" | "ol", true) => {
                out.push_str("\n\n")
            }
            ("li", false) => {
                if !out.is_empty() && !out.ends_with('\n') {
                    out.push('\n');
                }
                out.push_str("- ");
            }
            ("li", true) => out.push('\n'),
            ("a", false) => {
                link = attribute(tag, "href");
                link_text.clear();
            }
            ("a", true) => {
                if let Some(href) = link.take() {
                    let text = link_text.trim();
                    let href = decode_entities(&href);
                    if text.is_empty() || text == href || text == href.trim_start_matches("mailto:")
                    {
                        out.push_str(&href);
                    } else {
                        out.push_str(&format!("{text} ({href})"));
                    }
                }
                link_text.clear();
            }
            _ => {}
        }
    }
    push_text(&mut out, &mut link, &mut link_text, rest);
    tidy(&out)
}

fn push_text(out: &mut String, link: &mut Option<String>, link_text: &mut String, text: &str) {
    let text = decode_entities(text);
    if link.is_some() {
        link_text.push_str(&text);
    } else {
        out.push_str(&text);
    }
}

/// Lines trimmed at the end, at most one blank line in a row, no blank lines around.
fn tidy(text: &str) -> String {
    let mut lines: Vec<&str> = Vec::new();
    for line in text.lines() {
        let line = line.trim_end();
        if line.is_empty() && lines.last().is_none_or(|last| last.is_empty()) {
            continue;
        }
        lines.push(line);
    }
    while lines.last().is_some_and(|last| last.is_empty()) {
        lines.pop();
    }
    lines.join("\n")
}

fn attribute(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_lowercase();
    let at = lower.find(&format!("{name}="))? + name.len() + 1;
    let value = &tag[at..];
    let quote = value.chars().next()?;
    if quote == '"' || quote == '\'' {
        value[1..].split(quote).next().map(str::to_string)
    } else {
        value.split_whitespace().next().map(str::to_string)
    }
}

fn decode_entities(text: &str) -> String {
    if !text.contains('&') {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('&') {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        let Some(end) = rest.find(';').filter(|&end| end <= 10) else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let entity = &rest[1..end];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            _ => entity
                .strip_prefix("#x")
                .or_else(|| entity.strip_prefix("#X"))
                .and_then(|hex| u32::from_str_radix(hex, 16).ok())
                .or_else(|| entity.strip_prefix('#').and_then(|dec| dec.parse().ok()))
                .and_then(char::from_u32),
        };
        match decoded {
            Some(c) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paragraphs_breaks_lists_and_links() {
        assert_eq!(
            to_text(
                "<p>Първи <strong>ред</strong><br>втори</p><p>Трети &amp; &lt;четвърти&gt;</p>"
            ),
            "Първи ред\nвтори\n\nТрети & <четвърти>"
        );
        assert_eq!(
            to_text("<ul><li><p>едно</p></li><li><p>две</p></li></ul><p>край</p>"),
            "- едно\n\n- две\n\nкрай"
        );
        assert_eq!(
            to_text(
                r#"<p>Виж <a href="https://dar.bg/?a=1&amp;b=2" target="_blank">архива</a></p>"#
            ),
            "Виж архива (https://dar.bg/?a=1&b=2)"
        );
        assert_eq!(
            to_text(r#"<p><a href="mailto:a@b.bg">a@b.bg</a></p>"#),
            "mailto:a@b.bg"
        );
        assert_eq!(to_text("&#1048;&#x418; &bogus; 5 & 6"), "ИИ &bogus; 5 & 6");
        assert_eq!(to_text(""), "");
    }
}
