use flate2::read::ZlibDecoder;
use regex::Regex;
use std::io::Read;
use std::sync::OnceLock;

fn hex_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<([0-9A-Fa-f]{4,})>").unwrap())
}

fn lit_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\(([^()\\]*(?:\\.[^()\\]*)*)\)").unwrap())
}

fn has_meaningful_char(s: &str) -> bool {
    s.chars().any(|c| {
        c.is_ascii_alphanumeric() || ('\u{AC00}'..='\u{D7A3}').contains(&c)
    })
}

fn strip_control_chars(s: &str) -> String {
    s.chars()
        .filter(|&c| {
            let code = c as u32;
            !(code <= 0x08 || code == 0x0B || code == 0x0C || (0x0E..=0x1F).contains(&code))
        })
        .collect()
}

fn decode_hex_text(hex: &str) -> String {
    let clean: String = hex.chars().filter(|c| !c.is_whitespace()).collect();
    if clean.len() < 2 {
        return String::new();
    }
    let mut bytes = Vec::with_capacity(clean.len() / 2);
    let raw = clean.as_bytes();
    let mut i = 0;
    while i + 1 < raw.len() {
        if let Ok(pair) = std::str::from_utf8(&raw[i..i + 2]) {
            if let Ok(b) = u8::from_str_radix(pair, 16) {
                bytes.push(b);
            }
        }
        i += 2;
    }

    if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
        // UTF-16BE
        let mut units = Vec::with_capacity((bytes.len() - 2) / 2);
        let mut j = 2;
        while j + 1 < bytes.len() {
            let code = ((bytes[j] as u16) << 8) | (bytes[j + 1] as u16);
            if code >= 0x20 && code != 0xFFFD {
                units.push(code);
            }
            j += 2;
        }
        String::from_utf16_lossy(&units)
    } else {
        let utf8 = String::from_utf8_lossy(&bytes);
        strip_control_chars(&utf8)
    }
}

fn decode_literal_text(lit: &str) -> String {
    let mut out = String::with_capacity(lit.len());
    let chars: Vec<char> = lit.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '\\' && i + 1 < chars.len() {
            let next = chars[i + 1];
            // Check 3-digit octal escape
            if i + 3 < chars.len()
                && ('0'..='7').contains(&chars[i + 1])
                && ('0'..='7').contains(&chars[i + 2])
                && ('0'..='7').contains(&chars[i + 3])
            {
                let oct: String = chars[i + 1..=i + 3].iter().collect();
                if let Ok(val) = u32::from_str_radix(&oct, 8) {
                    if let Some(ch) = char::from_u32(val) {
                        out.push(ch);
                    }
                    i += 4;
                    continue;
                }
            }
            match next {
                'n' => out.push('\n'),
                'r' | 't' => out.push(' '),
                '(' => out.push('('),
                ')' => out.push(')'),
                '\\' => out.push('\\'),
                other => out.push(other),
            }
            i += 2;
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    strip_control_chars(&out)
}

fn find_subslice(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    if needle.is_empty() || from >= haystack.len() || needle.len() > haystack.len() - from {
        return None;
    }
    haystack[from..]
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|pos| from + pos)
}

fn extract_from_decoded_stream(
    text: &str,
    max_chars: usize,
    total_len: &mut usize,
    chunks: &mut Vec<String>,
) {
    for cap in hex_regex().captures_iter(text) {
        if *total_len >= max_chars {
            break;
        }
        if let Some(m) = cap.get(1) {
            let decoded = decode_hex_text(m.as_str()).trim().to_string();
            if decoded.chars().count() >= 2 && has_meaningful_char(&decoded) {
                *total_len += decoded.chars().count() + 1;
                chunks.push(decoded);
            }
        }
    }

    for cap in lit_regex().captures_iter(text) {
        if *total_len >= max_chars {
            break;
        }
        if let Some(m) = cap.get(1) {
            let decoded = decode_literal_text(m.as_str()).trim().to_string();
            if decoded.chars().count() >= 2 && has_meaningful_char(&decoded) {
                *total_len += decoded.chars().count() + 1;
                chunks.push(decoded);
            }
        }
    }
}

/// Extract readable text from a PDF buffer locally (decompressing FlateDecode streams
/// and decoding UTF-16BE / PDF string literals) as a fallback when a very large PDF (>50MB)
/// exceeds Gemini's multimodal single-PDF size limit or triggers persistent 503 errors.
pub fn extract_text_from_pdf_buffer(pdf_bytes: &[u8], max_chars: usize) -> String {
    let mut chunks: Vec<String> = Vec::new();
    let mut total_len: usize = 0;

    // Scan PDF streams (up to first 40MB for fast extraction)
    let scan_limit = pdf_bytes.len().min(40 * 1024 * 1024);
    let stream_marker = b"stream";
    let endstream_marker = b"endstream";
    let mut offset: usize = 0;

    while offset < scan_limit && total_len < max_chars {
        let Some(start_idx) = find_subslice(pdf_bytes, stream_marker, offset) else {
            break;
        };
        if start_idx >= scan_limit {
            break;
        }

        // Ensure it's 'stream' and not 'endstream'
        if start_idx >= 3 && &pdf_bytes[start_idx - 3..start_idx] == b"end" {
            offset = start_idx + 6;
            continue;
        }

        let mut data_start = start_idx + 6;
        if data_start + 1 < pdf_bytes.len()
            && pdf_bytes[data_start] == 0x0D
            && pdf_bytes[data_start + 1] == 0x0A
        {
            data_start += 2;
        } else if data_start < pdf_bytes.len()
            && (pdf_bytes[data_start] == 0x0A || pdf_bytes[data_start] == 0x0D)
        {
            data_start += 1;
        } else {
            offset = start_idx + 6;
            continue;
        }

        let Some(end_idx) = find_subslice(pdf_bytes, endstream_marker, data_start) else {
            break;
        };
        if end_idx - data_start > 4 * 1024 * 1024 {
            offset = data_start + 1;
            continue;
        }

        let mut stream_end = end_idx;
        if stream_end >= data_start + 2
            && pdf_bytes[stream_end - 2] == 0x0D
            && pdf_bytes[stream_end - 1] == 0x0A
        {
            stream_end -= 2;
        } else if stream_end >= data_start + 1
            && (pdf_bytes[stream_end - 1] == 0x0A || pdf_bytes[stream_end - 1] == 0x0D)
        {
            stream_end -= 1;
        }

        let raw_slice = &pdf_bytes[data_start..stream_end];
        let mut decoder = ZlibDecoder::new(raw_slice);
        let mut inflated = Vec::new();
        if decoder.read_to_end(&mut inflated).is_ok() {
            // Convert bytes as latin-1 (ISO-8859-1) 1:1 into String
            let latin1: String = inflated.iter().map(|&b| b as char).collect();
            extract_from_decoded_stream(&latin1, max_chars, &mut total_len, &mut chunks);
        }

        offset = end_idx + 9;
    }

    let joined = chunks.join(" ");
    let mut collapsed = String::with_capacity(joined.len());
    let mut prev_space = false;
    for ch in joined.chars() {
        if ch.is_whitespace() {
            if !prev_space {
                collapsed.push(' ');
                prev_space = true;
            }
        } else {
            collapsed.push(ch);
            prev_space = false;
        }
    }
    collapsed.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    #[test]
    fn extracts_literal_and_utf16be_text_from_flate_stream() {
        let content = b"BT (Hello YPmind) Tj <FEFFAC00B098> Tj ET";
        let mut encoder = ZlibEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(content).unwrap();
        let compressed = encoder.finish().unwrap();

        let mut fake_pdf = Vec::new();
        fake_pdf.extend_from_slice(b"%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n");
        fake_pdf.extend_from_slice(&compressed);
        fake_pdf.extend_from_slice(b"\nendstream\nendobj\n%%EOF");

        let extracted = extract_text_from_pdf_buffer(&fake_pdf, 180_000);
        assert!(extracted.contains("Hello YPmind"), "got: {extracted}");
        assert!(extracted.contains("가나"), "got: {extracted}");
    }
}
