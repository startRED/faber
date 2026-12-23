//! What a model file says about itself, read from its first bytes: never its weights, and never past the words it was taught.
use std::io::{self, BufReader, Read};

/// The names a file starts with sit in its first kilobytes; a file that says more is not read further.
const LIMIT: u64 = 16 * 1024 * 1024;

/// What Faber needs to know to choose settings for a model.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Header {
    pub architecture: String,
    /// The longest conversation it was made for, in tokens.
    pub context: Option<u32>,
    /// It is a mixture of experts: most of it waits in normal memory while a few parts answer.
    pub experts: bool,
    /// It can guess its next words by itself (MTP).
    pub drafts: bool,
    /// Another kind of file: an add-on, or a model that turns text into numbers.
    pub silent: bool,
    /// The name of the only tensor in the file, when there is one alone.
    pub lone: Option<String>,
}

impl Header {
    /// Whether it can lead a conversation with room for an agent.
    pub fn answers(&self) -> bool {
        !self.silent && self.context.is_none_or(|most| most >= super::MIN_CONTEXT)
    }
}

pub fn of(file: &std::path::Path) -> io::Result<Header> {
    read(std::fs::File::open(file)?)
}

pub fn read(source: impl Read) -> io::Result<Header> {
    let mut source = BufReader::new(source.take(LIMIT));
    let mut magic = [0; 4];
    source.read_exact(&mut magic)?;
    if &magic != b"GGUF" {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let _version = u32_of(&mut source)?;
    let (tensors, fields) = (u64_of(&mut source)?, u64_of(&mut source)?);
    let mut header = Header::default();
    for _ in 0..fields {
        let key = text(&mut source)?;
        // The model's own words follow, megabytes of them.
        if key.starts_with("tokenizer.") {
            return Ok(header);
        }
        let kind = u32_of(&mut source)?;
        let value = value(&mut source, kind)?;
        let own = key.strip_prefix(header.architecture.as_str()).unwrap_or(&key);
        match (key.as_str(), own, value) {
            ("general.architecture", _, Value::Text(name)) => {
                header.silent |= name.contains("bert") || name == "clip";
                header.architecture = name;
            }
            ("general.type", _, Value::Text(kind)) => header.silent |= kind != "model",
            (_, ".context_length", Value::Whole(n)) => header.context = u32::try_from(n).ok(),
            (_, ".expert_count", Value::Whole(n)) => header.experts = n > 1,
            (_, ".nextn_predict_layers", Value::Whole(n)) => header.drafts = n > 0,
            (_, ".pooling_type", _) => header.silent = true,
            _ => {}
        }
    }
    if tensors == 1 {
        header.lone = Some(text(&mut source)?);
    }
    Ok(header)
}

enum Value {
    Whole(u64),
    Text(String),
    Other,
}

fn u32_of(source: &mut impl Read) -> io::Result<u32> {
    let mut bytes = [0; 4];
    source.read_exact(&mut bytes)?;
    Ok(u32::from_le_bytes(bytes))
}

fn u64_of(source: &mut impl Read) -> io::Result<u64> {
    let mut bytes = [0; 8];
    source.read_exact(&mut bytes)?;
    Ok(u64::from_le_bytes(bytes))
}

fn text(source: &mut impl Read) -> io::Result<String> {
    let length = u64_of(source)?;
    let mut bytes = vec![];
    if source.take(length).read_to_end(&mut bytes)? as u64 != length {
        return Err(io::ErrorKind::UnexpectedEof.into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn skip(source: &mut impl Read, length: u64) -> io::Result<()> {
    let passed = io::copy(&mut source.take(length), &mut io::sink())?;
    if passed == length { Ok(()) } else { Err(io::ErrorKind::UnexpectedEof.into()) }
}

/// The bytes one plain value takes, by the format's own number for its kind.
fn width(kind: u32) -> Option<u64> {
    match kind {
        0 | 1 | 7 => Some(1),
        2 | 3 => Some(2),
        4..=6 => Some(4),
        10..=12 => Some(8),
        _ => None,
    }
}

fn value(source: &mut impl Read, kind: u32) -> io::Result<Value> {
    const TEXT: u32 = 8;
    const LIST: u32 = 9;
    let wrong = || io::Error::from(io::ErrorKind::InvalidData);
    match kind {
        4 => u32_of(source).map(|n| Value::Whole(n.into())),
        10 => u64_of(source).map(Value::Whole),
        TEXT => text(source).map(Value::Text),
        LIST => {
            let (of, count) = (u32_of(source)?, u64_of(source)?);
            if of == TEXT {
                for _ in 0..count {
                    let length = u64_of(source)?;
                    skip(source, length)?;
                }
            } else {
                skip(source, width(of).and_then(|w| w.checked_mul(count)).ok_or_else(wrong)?)?;
            }
            Ok(Value::Other)
        }
        kind => skip(source, width(kind).ok_or_else(wrong)?).map(|()| Value::Other),
    }
}

/// A file's first bytes, for tests: its text and whole-number fields, then the names of its tensors.
#[cfg(any(test, feature = "test-support"))]
pub fn sample(fields: &[(&str, &str)], tensors: &[&str]) -> Vec<u8> {
    let text = |s: &str| [&(s.len() as u64).to_le_bytes()[..], s.as_bytes()].concat();
    let mut out = b"GGUF\x03\0\0\0".to_vec();
    out.extend((tensors.len() as u64).to_le_bytes());
    out.extend((fields.len() as u64).to_le_bytes());
    for (key, value) in fields {
        out.extend(text(key));
        match value.parse::<u32>() {
            Ok(number) => out.extend([4u32.to_le_bytes(), number.to_le_bytes()].concat()),
            Err(_) => out.extend([&8u32.to_le_bytes()[..], &text(value)].concat()),
        }
    }
    tensors.iter().for_each(|name| out.extend(text(name)));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_header_says_what_the_settings_need_and_stops_before_the_words() {
        let mut bytes = sample(
            &[
                ("general.architecture", "big"),
                ("general.type", "model"),
                ("big.context_length", "1048576"),
                ("big.expert_count", "256"),
                ("big.nextn_predict_layers", "1"),
                ("tokenizer.ggml.tokens", "never read"),
            ],
            &["a", "b"],
        );
        bytes.truncate(bytes.len() - 30);
        let header = read(&bytes[..]).unwrap();
        assert_eq!((header.architecture.as_str(), header.context), ("big", Some(1_048_576)));
        assert!(header.experts && header.drafts && header.answers());

        let numbers = read(&sample(&[("general.architecture", "small"), ("small.pooling_type", "1")], &[])[..]).unwrap();
        assert!(!numbers.answers(), "it turns text into numbers");
        assert!(!read(&sample(&[("general.architecture", "a"), ("a.context_length", "2048")], &[])[..]).unwrap().answers());
        assert_eq!(read(&sample(&[("split.no", "1")], &["table.weight"])[..]).unwrap().lone.as_deref(), Some("table.weight"));
    }

    #[test]
    fn a_file_that_lies_about_its_size_ends_instead_of_filling_the_memory() {
        let mut bytes = b"GGUF\x03\0\0\0".to_vec();
        bytes.extend(1u64.to_le_bytes());
        bytes.extend(u64::MAX.to_le_bytes());
        bytes.extend(u64::MAX.to_le_bytes());
        assert!(read(&bytes[..]).is_err());
        assert!(read(&b"PK\x03\x04"[..]).is_err());
    }
}
