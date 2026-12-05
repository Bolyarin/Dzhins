//! Character sets of GEDCOM files (spec 8.1): detected from the BOM, the `1 CHAR` line
//! of the header or the bytes themselves, and decoded to text.

use encoding_rs::{UTF_16BE, UTF_16LE, WINDOWS_1251, WINDOWS_1252};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum TextEncoding {
    /// Also ASCII, which is a part of it.
    Utf8,
    Utf16,
    Ansel,
    Windows1251,
    Windows1252,
}

/// Works out the character set of a GEDCOM file.
pub fn detect(bytes: &[u8]) -> TextEncoding {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return TextEncoding::Utf8;
    }
    if bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]) {
        return TextEncoding::Utf16;
    }
    // "0 HEAD" in UTF-16 without a BOM: every other byte is zero.
    if bytes.len() >= 4
        && ((bytes[0] == b'0' && bytes[1] == 0) || (bytes[0] == 0 && bytes[1] == b'0'))
    {
        return TextEncoding::Utf16;
    }
    let valid_utf8 = std::str::from_utf8(bytes).is_ok();
    match declared(bytes).as_deref() {
        Some("UTF-8" | "UTF8") => return TextEncoding::Utf8,
        Some("ANSEL") => return TextEncoding::Ansel,
        Some("WINDOWS-1251" | "CP1251" | "WIN1251" | "CP-1251" | "WINDOWS1251") => {
            return TextEncoding::Windows1251;
        }
        Some("WINDOWS-1252" | "CP1252" | "WINDOWS1252" | "LATIN1" | "ISO-8859-1") => {
            return TextEncoding::Windows1252;
        }
        _ => {}
    }
    if valid_utf8 {
        TextEncoding::Utf8
    } else if looks_cyrillic(bytes) {
        TextEncoding::Windows1251
    } else {
        TextEncoding::Windows1252
    }
}

/// The value of `1 CHAR` in the header (upper case), if there is one.
fn declared(bytes: &[u8]) -> Option<String> {
    let head = &bytes[..bytes.len().min(16 * 1024)];
    let text = String::from_utf8_lossy(head);
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with("0 ") && !line.starts_with("0 HEAD") {
            break;
        }
        if let Some(value) = line.strip_prefix("1 CHAR ") {
            return Some(value.trim().to_uppercase());
        }
    }
    None
}

/// Whether the high bytes look like Windows-1251 Cyrillic: most of them are letters
/// (0xC0–0xFF) and they come in runs, as words do.
fn looks_cyrillic(bytes: &[u8]) -> bool {
    let mut high = 0usize;
    let mut letters = 0usize;
    let mut in_runs = 0usize;
    let mut run = 0usize;
    for &byte in bytes {
        if byte >= 0x80 {
            high += 1;
            if byte >= 0xC0 {
                letters += 1;
                run += 1;
                if run >= 3 {
                    in_runs += 1;
                }
                continue;
            }
        }
        run = 0;
    }
    high > 0 && letters * 10 >= high * 8 && in_runs * 2 >= letters
}

/// Decodes the bytes; also says whether anything could not be decoded.
pub fn decode(bytes: &[u8], encoding: TextEncoding) -> (String, bool) {
    let (text, errors) = match encoding {
        TextEncoding::Utf8 => {
            let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
            match std::str::from_utf8(bytes) {
                Ok(text) => (text.to_string(), false),
                Err(_) => (String::from_utf8_lossy(bytes).into_owned(), true),
            }
        }
        TextEncoding::Utf16 => {
            let big_endian = bytes.starts_with(&[0xFE, 0xFF]) || (bytes.len() > 1 && bytes[0] == 0);
            let codec = if big_endian { UTF_16BE } else { UTF_16LE };
            let (text, _, errors) = codec.decode(bytes);
            (text.into_owned(), errors)
        }
        TextEncoding::Windows1251 => {
            let (text, _, errors) = WINDOWS_1251.decode(bytes);
            (text.into_owned(), errors)
        }
        TextEncoding::Windows1252 => {
            let (text, _, errors) = WINDOWS_1252.decode(bytes);
            (text.into_owned(), errors)
        }
        TextEncoding::Ansel => decode_ansel(bytes),
    };
    (text.trim_start_matches('\u{FEFF}').to_string(), errors)
}

/// ANSEL (ANSI Z39.47): ASCII, a few extra letters, and diacritics that come *before*
/// their letter (Unicode puts combining marks after it).
fn decode_ansel(bytes: &[u8]) -> (String, bool) {
    let mut text = String::with_capacity(bytes.len());
    let mut pending: Vec<char> = Vec::new();
    let mut errors = false;
    for &byte in bytes {
        if let Some(mark) = ansel_combining(byte) {
            pending.push(mark);
            continue;
        }
        let character = if byte < 0x80 {
            char::from(byte)
        } else if let Some(letter) = ansel_spacing(byte) {
            letter
        } else {
            errors = true;
            '\u{FFFD}'
        };
        text.push(character);
        // The marks belong to the letter that follows them; on a line break they are lost.
        if character != '\n' && character != '\r' {
            text.extend(pending.drain(..));
        } else {
            pending.clear();
        }
    }
    (text.nfc().collect(), errors)
}

fn ansel_spacing(byte: u8) -> Option<char> {
    Some(match byte {
        0xA1 => 'Ł',
        0xA2 => 'Ø',
        0xA3 => 'Đ',
        0xA4 => 'Þ',
        0xA5 => 'Æ',
        0xA6 => 'Œ',
        0xA7 => 'ʹ',
        0xA8 => '·',
        0xA9 => '♭',
        0xAA => '®',
        0xAB => '±',
        0xAC => 'Ơ',
        0xAD => 'Ư',
        0xAE => 'ʼ',
        0xB0 => 'ʻ',
        0xB1 => 'ł',
        0xB2 => 'ø',
        0xB3 => 'đ',
        0xB4 => 'þ',
        0xB5 => 'æ',
        0xB6 => 'œ',
        0xB7 => 'ʺ',
        0xB8 => 'ı',
        0xB9 => '£',
        0xBA => 'ð',
        0xBC => 'ơ',
        0xBD => 'ư',
        0xC0 => '°',
        0xC1 => 'ℓ',
        0xC2 => '℗',
        0xC3 => '©',
        0xC4 => '♯',
        0xC5 => '¿',
        0xC6 => '¡',
        0xC7 => 'ß',
        0xC8 => '€',
        _ => return None,
    })
}

fn ansel_combining(byte: u8) -> Option<char> {
    Some(match byte {
        0xE0 => '\u{0309}',
        0xE1 => '\u{0300}',
        0xE2 => '\u{0301}',
        0xE3 => '\u{0302}',
        0xE4 => '\u{0303}',
        0xE5 => '\u{0304}',
        0xE6 => '\u{0306}',
        0xE7 => '\u{0307}',
        0xE8 => '\u{0308}',
        0xE9 => '\u{030C}',
        0xEA => '\u{030A}',
        0xEB => '\u{FE20}',
        0xEC => '\u{FE21}',
        0xED => '\u{0315}',
        0xEE => '\u{030B}',
        0xEF => '\u{0310}',
        0xF0 => '\u{0327}',
        0xF1 => '\u{0328}',
        0xF2 => '\u{0323}',
        0xF3 => '\u{0324}',
        0xF4 => '\u{0325}',
        0xF5 => '\u{0333}',
        0xF6 => '\u{0332}',
        0xF7 => '\u{0326}',
        0xF8 => '\u{031C}',
        0xF9 => '\u{032E}',
        0xFA => '\u{FE22}',
        0xFB => '\u{FE23}',
        0xFE => '\u{0313}',
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_by_bom_char_line_and_bytes() {
        assert_eq!(detect(b"\xEF\xBB\xBF0 HEAD\n"), TextEncoding::Utf8);
        assert_eq!(detect(b"\xFF\xFE0\x00 \x00"), TextEncoding::Utf16);
        assert_eq!(detect(b"0\x00 \x00H\x00"), TextEncoding::Utf16);
        assert_eq!(
            detect(b"0 HEAD\n1 CHAR ANSEL\n0 TRLR\n"),
            TextEncoding::Ansel
        );
        assert_eq!(
            detect(b"0 HEAD\n1 CHAR WINDOWS-1251\n"),
            TextEncoding::Windows1251
        );
        assert_eq!(
            detect("0 HEAD\n1 NAME Иван\n".as_bytes()),
            TextEncoding::Utf8
        );
        // No CHAR, not UTF-8: Cyrillic words in Windows-1251.
        let (cp1251, _, _) = WINDOWS_1251.encode("0 HEAD\n1 NAME Иван /Петров/\n");
        assert_eq!(detect(&cp1251), TextEncoding::Windows1251);
        let (cp1252, _, _) = WINDOWS_1252.encode("0 HEAD\n1 NAME José /Müller/\n");
        assert_eq!(detect(&cp1252), TextEncoding::Windows1252);
        // "ANSI" is not trusted: the bytes decide.
        let mut ansi = b"0 HEAD\n1 CHAR ANSI\n".to_vec();
        ansi.extend_from_slice(&cp1251);
        assert_eq!(detect(&ansi), TextEncoding::Windows1251);
    }

    #[test]
    fn decodes_every_encoding() {
        let (text, errors) = decode("\u{FEFF}Иван".as_bytes(), TextEncoding::Utf8);
        assert_eq!((text.as_str(), errors), ("Иван", false));

        let utf16: Vec<u8> = [0xFF, 0xFE]
            .into_iter()
            .chain("Иван".encode_utf16().flat_map(u16::to_le_bytes))
            .collect();
        assert_eq!(decode(&utf16, TextEncoding::Utf16).0, "Иван");

        let (cp1251, _, _) = WINDOWS_1251.encode("Желеви");
        assert_eq!(decode(&cp1251, TextEncoding::Windows1251).0, "Желеви");
    }

    #[test]
    fn ansel_puts_the_diacritics_after_the_letter() {
        // "José Müller, Łódź" in ANSEL: E2 = acute, E8 = diaeresis, A1 = Ł.
        let bytes = b"Jos\xE2e M\xE8uller, \xA1\xE2od\xE2z";
        let (text, errors) = decode(bytes, TextEncoding::Ansel);
        assert_eq!(text, "José Müller, Łódź");
        assert!(!errors);
        let (_, errors) = decode(b"\x90", TextEncoding::Ansel);
        assert!(errors);
    }

    #[test]
    fn invalid_utf8_is_reported() {
        let (text, errors) = decode(b"ab\xFFcd", TextEncoding::Utf8);
        assert!(errors);
        assert_eq!(text, "ab\u{FFFD}cd");
    }
}
