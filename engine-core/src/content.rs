//! What a tool returned besides plain words: pictures, resources, structured data. The drivers read the CLI's content
//! blocks into `Part`s; the engine keeps a picture's bytes on disk, never in the conversation record.

use crate::model::ToolDetail;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// How much of one result is kept. A picture past its size keeps its kind alone.
pub const MAX_PARTS: usize = 16;
pub const MAX_PART_TEXT: usize = 16_000;
/// Characters of an address a server names: longer than any a person could read.
pub const MAX_PART_URI: usize = 2048;
/// Characters of a media type: the longest registered ones are under this.
pub const MAX_PART_MIME: usize = 128;
/// Base64 characters of one picture: about 4 MB of image.
pub const MAX_PART_IMAGE: usize = 6 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Part {
    Text {
        text: String,
    },
    /// `data` (base64) from the driver to the engine, which puts it on disk and keeps `stored`, the pages to read it back.
    Image {
        mime: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        data: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        stored: Option<ToolDetail>,
    },
    Resource {
        uri: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        mime: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<String>,
    },
    Json {
        value: Value,
    },
    /// An interface a tool server offers for its result (`ui://`).
    Ui {
        uri: String,
        mime: String,
    },
}

/// Where the engine keeps the picture that is part `n` of the call `call`, in the conversation's detail pages.
pub fn picture_key(call: &str, n: usize) -> String {
    format!("part:{n}:{call}")
}

fn cut(text: &str) -> String {
    text.chars().take(MAX_PART_TEXT).collect()
}

impl Part {
    /// One content block in the shapes of MCP (Codex, Antigravity) and of Claude Code.
    pub fn from_block(block: &Value) -> Option<Part> {
        let string = |v: &Value| v.as_str().map(String::from);
        match block["type"].as_str()? {
            "text" => block["text"].as_str().map(|text| Part::Text { text: cut(text) }),
            "image" => {
                let source = if block["source"].is_object() { &block["source"] } else { block };
                let mime = string(&source["media_type"]).or_else(|| string(&source["mimeType"]))?;
                let data = string(&source["data"]).filter(|data| data.len() <= MAX_PART_IMAGE);
                Some(Part::Image { mime, data, stored: None })
            }
            kind @ ("resource" | "resource_link") => {
                let resource = if kind == "resource" { &block["resource"] } else { block };
                let uri = string(&resource["uri"])?;
                let mime = string(&resource["mimeType"]);
                Some(match uri.starts_with("ui://") {
                    true => Part::Ui { uri, mime: mime.unwrap_or_default() },
                    false => Part::Resource { uri, mime, text: resource["text"].as_str().map(cut) },
                })
            }
            // A kind Faber has no name for is shown as it came.
            _ => Part::json(block),
        }
    }

    /// The names a server chose, cut to their limits.
    fn bounded(mut self) -> Part {
        let cap = |text: &mut String, max: usize| {
            if let Some((at, _)) = text.char_indices().nth(max) {
                text.truncate(at);
            }
        };
        match &mut self {
            Part::Image { mime, .. } => cap(mime, MAX_PART_MIME),
            Part::Resource { uri, mime, .. } => {
                cap(uri, MAX_PART_URI);
                if let Some(mime) = mime {
                    cap(mime, MAX_PART_MIME);
                }
            }
            Part::Ui { uri, mime } => {
                cap(uri, MAX_PART_URI);
                cap(mime, MAX_PART_MIME);
            }
            Part::Text { .. } | Part::Json { .. } => {}
        }
        self
    }

    /// Structured data beside the blocks; none when there is none or it is larger than a part may be.
    pub fn json(value: &Value) -> Option<Part> {
        (!value.is_null() && value.to_string().len() <= MAX_PART_TEXT).then(|| Part::Json { value: value.clone() })
    }
}

/// The parts of a result worth keeping. Its words are left out: every driver already puts them in the step's output.
pub fn parts(blocks: &Value, more: impl IntoIterator<Item = Part>) -> Vec<Part> {
    let all = blocks.as_array().into_iter().flatten().filter_map(Part::from_block).chain(more);
    all.filter(|part| !matches!(part, Part::Text { .. })).take(MAX_PARTS).map(Part::bounded).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn server_strings_are_cut_and_words_are_not_stored_twice() {
        let long = "x".repeat(10_000);
        let seen = parts(
            &json!([
                { "type": "text", "text": "the answer" },
                { "type": "image", "mimeType": long, "data": "AAAA" },
                { "type": "resource_link", "uri": format!("file:///{long}"), "mimeType": long },
            ]),
            [Part::Ui { uri: format!("ui://{long}"), mime: long.clone() }],
        );
        assert_eq!(seen.len(), 3, "the text block is the step's output already");
        for part in &seen {
            let (uri, mime) = match part {
                Part::Image { mime, .. } => ("", mime.as_str()),
                Part::Resource { uri, mime, .. } => (uri.as_str(), mime.as_deref().unwrap()),
                Part::Ui { uri, mime } => (uri.as_str(), mime.as_str()),
                other => panic!("{other:?}"),
            };
            assert!(uri.len() <= MAX_PART_URI && mime.len() <= MAX_PART_MIME);
        }
    }

    #[test]
    fn words_alone_make_no_parts_and_the_rest_is_typed() {
        assert!(parts(&json!([{ "type": "text", "text": "done" }]), []).is_empty());
        assert!(parts(&json!("done"), []).is_empty());
        let seen = parts(
            &json!([
                { "type": "text", "text": "see" },
                { "type": "image", "source": { "type": "base64", "media_type": "image/png", "data": "AAAA" } },
                { "type": "image", "mimeType": "image/jpeg", "data": "BBBB" },
                { "type": "resource", "resource": { "uri": "file:///a", "mimeType": "text/plain", "text": "x" } },
                { "type": "resource_link", "uri": "ui://w/1", "mimeType": "text/html" },
            ]),
            Part::json(&json!({ "rows": 1 })),
        );
        assert_eq!(seen.len(), 5);
        assert!(matches!(&seen[0], Part::Image { mime, data: Some(data), .. } if mime == "image/png" && data == "AAAA"));
        assert!(matches!(&seen[3], Part::Ui { uri, .. } if uri == "ui://w/1"));
        let big = json!([{ "type": "image", "mimeType": "image/png", "data": "A".repeat(MAX_PART_IMAGE + 1) }]);
        assert!(matches!(&parts(&big, [])[0], Part::Image { data: None, .. }), "too large: the kind alone");
    }
}
