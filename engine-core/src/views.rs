//! Faber Views: a small line language the AI writes to show its work (a map of parts, before and after, the team, any
//! piece), which it can rewrite by name at any moment. The syntax follows OpenUI Lang's core (one `name = Kind(...)`
//! statement per line, positional arguments, forward references, `root` is the entry) without its variables,
//! expressions, queries or actions: a view has no behaviour. Faber's one addition is fact references (`@check("unit")`),
//! which a later step resolves against what Faber saw happen. Everything here is a pure function over text, and invalid
//! output never takes a view down: a bad statement is dropped and reported, the rest stands.

use crate::model::PartState;
use crate::pieces::PieceData;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value as Json};
use std::collections::{HashMap, HashSet};
use std::fmt;

/// Bytes of one program, the same as a `faber-piece` block.
pub const PROGRAM_BYTES: usize = 8192;
/// Statements in one program, and in a view after its patches merge.
pub const STATEMENTS: usize = 64;
/// The longest string any kind accepts (a piece's longest text).
const TEXT_CHARS: usize = 500;
/// Nesting of lists, objects and calls, the same as the depth of a piece's calculation.
const DEPTH: usize = 16;
/// Entries in one list, object or call written in the source.
const ENTRIES: usize = 64;
/// Values once references are filled in, so `a = [b, b, b]`, `b = [c, c, c]` cannot grow without end.
const EXPANDED: usize = 4096;
const NAME_CHARS: usize = 64;
const FACT_CHARS: usize = 200;

/// A value as written, before references are filled in.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Number(f64),
    Text(String),
    List(Vec<Value>),
    Object(Vec<(String, Value)>),
    /// Another statement, by name.
    Ref(String),
    Fact(Fact),
    Call(String, Vec<Value>),
}

/// A pointer at something Faber holds; the AI names it and cannot type its value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Fact {
    pub kind: FactKind,
    pub id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FactKind {
    Check,
    Files,
    Helper,
    Picture,
}

const FACTS: [(&str, FactKind); 4] =
    [("check", FactKind::Check), ("files", FactKind::Files), ("helper", FactKind::Helper), ("picture", FactKind::Picture)];

impl FactKind {
    fn word(self) -> &'static str {
        FACTS.iter().find(|(_, kind)| *kind == self).map_or("", |(word, _)| word)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Statement {
    pub name: String,
    pub value: Value,
}

/// Statements in the order they were first written.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Program {
    pub statements: Vec<Statement>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Code {
    /// Not a statement of this language: a stray character, an unterminated string, a raw line break inside a string.
    Parse,
    UnknownKind,
    MissingRequired,
    TypeMismatch,
    /// More arguments than the kind has: the extras are dropped and the statement still shows.
    ExcessArgs,
    Unresolved,
    Cycle,
    OverLimit,
    NoRoot,
}

/// One problem, as plain data a tool can hand back to the model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Issue {
    pub code: Code,
    /// The statement's name, `line N` when no name could be read, or empty for the whole program.
    pub statement: String,
    pub text: String,
}

type Fail = (Code, String);

fn fail<T>(code: Code, text: impl Into<String>) -> Result<T, Fail> {
    Err((code, text.into()))
}

// ---------------------------------------------------------------------------------------------------------------------
// Kind table: the one source of the validator, the model's prompt and the screen's JSON.

#[derive(Debug, Clone, Copy)]
pub enum Ty {
    /// Non-empty text up to this many characters.
    Text(usize),
    /// A finite number up to this size either way.
    Number(f64),
    /// One of these words, written as a string (a bare word is accepted too).
    Word(&'static [&'static str]),
    Fact(FactKind),
    /// One to this many values.
    List(&'static Ty, usize),
    /// An object with exactly these fields.
    Record(&'static [(&'static str, Ty)]),
    /// One to this many children of these kinds (any kind when empty).
    Kids(&'static [&'static str], usize),
}

#[derive(Debug, Clone, Copy)]
pub struct Arg {
    pub name: &'static str,
    pub ty: Ty,
    pub required: bool,
}

#[derive(Debug, Clone, Copy)]
pub struct Kind {
    pub name: &'static str,
    pub args: &'static [Arg],
    /// A today's `faber-piece` kind: it resolves to that piece and must pass the piece's own rules.
    pub piece: bool,
}

const fn arg(name: &'static str, ty: Ty) -> Arg {
    Arg { name, ty, required: true }
}

const fn opt(name: &'static str, ty: Ty) -> Arg {
    Arg { name, ty, required: false }
}

const TITLE: Arg = arg("title", Ty::Text(120));
const LABEL: Ty = Ty::Text(120);
const LONG: Ty = Ty::Text(TEXT_CHARS);
const LABEL_TEXT: Ty = Ty::Record(&[("label", LABEL), ("text", LONG)]);
pub const STATES: &[&str] = &["missing", "now", "done", "redo"];

/// Most used arguments first; required before optional (a test enforces it).
pub const KINDS: &[Kind] = &[
    Kind { name: "Stack", args: &[arg("children", Ty::Kids(&[], 12))], piece: false },
    Kind { name: "Map", args: &[arg("parts", Ty::Kids(&["Part"], 40))], piece: false },
    Kind {
        name: "Part",
        args: &[
            arg("area", LABEL),
            arg("name", LABEL),
            arg("state", Ty::Word(STATES)),
            opt("why", LONG),
            opt("example", LONG),
            opt("check", Ty::Fact(FactKind::Check)),
            opt("files", Ty::Fact(FactKind::Files)),
            opt("picture", Ty::Fact(FactKind::Picture)),
        ],
        piece: false,
    },
    Kind {
        name: "Compare",
        args: &[TITLE, arg("before", Ty::Fact(FactKind::Picture)), arg("after", Ty::Fact(FactKind::Picture)), opt("note", LONG)],
        piece: false,
    },
    Kind { name: "Team", args: &[arg("members", Ty::Kids(&["Member"], 12))], piece: false },
    Kind { name: "Member", args: &[arg("name", LABEL), arg("task", LONG), opt("helper", Ty::Fact(FactKind::Helper))], piece: false },
    Kind { name: "Number", args: &[TITLE, arg("items", Ty::List(&Ty::Record(&[("label", LABEL), ("value", LONG)]), 12))], piece: true },
    Kind {
        name: "Table",
        args: &[TITLE, arg("columns", Ty::List(&LABEL, 6)), arg("rows", Ty::List(&Ty::List(&LONG, 6), 12))],
        piece: true,
    },
    Kind {
        name: "Chart",
        args: &[TITLE, arg("items", Ty::List(&Ty::Record(&[("label", LABEL), ("value", Ty::Number(1e12))]), 12))],
        piece: true,
    },
    Kind {
        name: "Calculation",
        args: &[
            TITLE,
            arg("label", LABEL),
            arg("min", Ty::Number(1e6)),
            arg("max", Ty::Number(1e6)),
            arg("step", Ty::Number(2e6)),
            arg("value", Ty::Number(1e6)),
            arg("expression", Ty::Text(128)),
        ],
        piece: true,
    },
    Kind { name: "Checklist", args: &[TITLE, arg("items", Ty::List(&LONG, 12))], piece: true },
    Kind { name: "Steps", args: &[TITLE, arg("items", Ty::List(&LONG, 12))], piece: true },
    Kind { name: "Tabs", args: &[TITLE, arg("items", Ty::List(&LABEL_TEXT, 12))], piece: true },
    Kind { name: "Timeline", args: &[TITLE, arg("items", Ty::List(&LABEL_TEXT, 12))], piece: true },
    Kind { name: "Form", args: &[TITLE, arg("options", Ty::List(&LONG, 12))], piece: true },
    Kind { name: "Notice", args: &[TITLE, arg("text", LONG)], piece: true },
];

pub fn kind(name: &str) -> Option<&'static Kind> {
    KINDS.iter().find(|kind| kind.name == name)
}

impl fmt::Display for Ty {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Ty::Text(_) => f.write_str("text"),
            Ty::Number(_) => f.write_str("number"),
            Ty::Word(words) => f.write_str(&words.iter().map(|word| format!("\"{word}\"")).collect::<Vec<_>>().join("|")),
            Ty::Fact(kind) => write!(f, "@{}", kind.word()),
            Ty::List(inner, _) => write!(f, "[{inner}]"),
            Ty::Record(fields) => {
                let fields: Vec<String> = fields.iter().map(|(name, ty)| format!("{name}: {ty}")).collect();
                write!(f, "{{{}}}", fields.join(", "))
            }
            Ty::Kids([], _) => f.write_str("[any kind]"),
            Ty::Kids(kinds, _) => write!(f, "[{}]", kinds.join("|")),
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The resolved tree the screen draws.

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Node {
    /// The statement's name, which a patch addresses; none for a call written inline inside another.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    #[serde(flatten)]
    pub body: Body,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind")]
pub enum Body {
    Stack {
        children: Vec<Node>,
    },
    Map {
        parts: Vec<Node>,
    },
    Part {
        area: String,
        name: String,
        state: PartState,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        why: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        example: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        check: Option<Fact>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        files: Option<Fact>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        picture: Option<Fact>,
    },
    Compare {
        title: String,
        before: Fact,
        after: Fact,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        note: Option<String>,
    },
    Team {
        members: Vec<Node>,
    },
    Member {
        name: String,
        task: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        helper: Option<Fact>,
    },
    /// One of today's ten pieces, drawn as it is drawn today.
    Piece {
        data: PieceData,
    },
}

impl Body {
    fn kind(&self) -> &'static str {
        match self {
            Body::Stack { .. } => "Stack",
            Body::Map { .. } => "Map",
            Body::Part { .. } => "Part",
            Body::Compare { .. } => "Compare",
            Body::Team { .. } => "Team",
            Body::Member { .. } => "Member",
            Body::Piece { data } => piece_kind(data),
        }
    }
}

fn piece_kind(data: &PieceData) -> &'static str {
    match data {
        PieceData::Number { .. } => "Number",
        PieceData::Table { .. } => "Table",
        PieceData::Chart { .. } => "Chart",
        PieceData::Calculation { .. } => "Calculation",
        PieceData::Checklist { .. } => "Checklist",
        PieceData::Tabs { .. } => "Tabs",
        PieceData::Steps { .. } => "Steps",
        PieceData::Form { .. } => "Form",
        PieceData::Notice { .. } => "Notice",
        PieceData::Timeline { .. } => "Timeline",
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Parsing: text to statements. Each statement fails alone.

/// Reads a complete program. Bad statements are dropped and reported; a later statement with the same name replaces an
/// earlier one in place.
pub fn parse(source: &str) -> (Program, Vec<Issue>) {
    let mut program = Program::default();
    let mut issues = Vec::new();
    if source.len() > PROGRAM_BYTES {
        issues.push(Issue { code: Code::OverLimit, statement: String::new(), text: format!("over {PROGRAM_BYTES} bytes") });
        return (program, issues);
    }
    for (line, text) in split(source) {
        let mut reader = Reader { src: text, at: 0 };
        match reader.statement() {
            Ok(statement) => {
                if let Some(old) = program.statements.iter_mut().find(|old| old.name == statement.name) {
                    *old = statement;
                } else if program.statements.len() == STATEMENTS {
                    issues.push(Issue { code: Code::OverLimit, statement: statement.name, text: format!("over {STATEMENTS} statements") });
                } else {
                    program.statements.push(statement);
                }
            }
            Err((code, message)) => {
                let mut name = Reader { src: text, at: 0 };
                let statement = match name.ident() {
                    Some(name) if name.len() <= NAME_CHARS => name.to_string(),
                    _ => format!("line {line}"),
                };
                issues.push(Issue { code, statement, text: message });
            }
        }
    }
    (program, issues)
}

/// Cuts the source into statements: a statement ends at a line break outside brackets, and a line that starts with
/// `name =` always starts a new one, so an unclosed bracket or string costs only its own statement.
fn split(source: &str) -> Vec<(usize, &str)> {
    let mut result = Vec::new();
    let mut open: Option<(usize, usize)> = None;
    let mut depth = 0i64;
    let mut offset = 0;
    for (index, line) in source.split_inclusive('\n').enumerate() {
        if let Some((number, start)) = open
            && (depth <= 0 || starts_statement(line))
        {
            result.push((number, &source[start..offset]));
            open = None;
        }
        if open.is_none() {
            if line.trim().is_empty() {
                offset += line.len();
                continue;
            }
            open = Some((index + 1, offset));
            depth = 0;
        }
        depth += brackets(line);
        offset += line.len();
    }
    if let Some((number, start)) = open {
        result.push((number, &source[start..]));
    }
    result
}

fn starts_statement(line: &str) -> bool {
    let mut reader = Reader { src: line, at: 0 };
    reader.ident().is_some() && {
        reader.space();
        let rest = &line.as_bytes()[reader.at..];
        rest.first() == Some(&b'=') && rest.get(1) != Some(&b'=')
    }
}

/// Opened minus closed brackets on a line, outside strings; a string still open at the line's end ends there.
fn brackets(line: &str) -> i64 {
    let mut depth = 0;
    let mut quoted = false;
    let mut escaped = false;
    for byte in line.bytes() {
        if quoted {
            match byte {
                _ if escaped => escaped = false,
                b'\\' => escaped = true,
                b'"' => quoted = false,
                _ => {}
            }
            continue;
        }
        match byte {
            b'"' => quoted = true,
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => depth -= 1,
            _ => {}
        }
    }
    depth
}

struct Reader<'a> {
    src: &'a str,
    at: usize,
}

impl<'a> Reader<'a> {
    fn peek(&self) -> Option<u8> {
        self.src.as_bytes().get(self.at).copied()
    }

    fn space(&mut self) {
        while matches!(self.peek(), Some(b' ' | b'\t' | b'\r' | b'\n')) {
            self.at += 1;
        }
    }

    fn eat(&mut self, byte: u8) -> bool {
        self.space();
        let found = self.peek() == Some(byte);
        if found {
            self.at += 1;
        }
        found
    }

    fn ident(&mut self) -> Option<&'a str> {
        self.space();
        let start = self.at;
        if !self.peek().is_some_and(|byte| byte.is_ascii_alphabetic() || byte == b'_') {
            return None;
        }
        while self.peek().is_some_and(|byte| byte.is_ascii_alphanumeric() || byte == b'_') {
            self.at += 1;
        }
        Some(&self.src[start..self.at])
    }

    fn statement(&mut self) -> Result<Statement, Fail> {
        let Some(name) = self.ident() else { return fail(Code::Parse, "expected `name = Kind(...)`") };
        if name.len() > NAME_CHARS {
            return fail(Code::OverLimit, format!("names are at most {NAME_CHARS} characters"));
        }
        if !self.eat(b'=') {
            return fail(Code::Parse, "expected `=` after the name");
        }
        let value = self.value(0)?;
        self.space();
        if self.at != self.src.len() {
            return fail(Code::Parse, "unexpected text after the value");
        }
        Ok(Statement { name: name.into(), value })
    }

    fn value(&mut self, depth: usize) -> Result<Value, Fail> {
        if depth > DEPTH {
            return fail(Code::OverLimit, format!("nested deeper than {DEPTH}"));
        }
        self.space();
        match self.peek() {
            None => fail(Code::Parse, "a value is missing"),
            Some(b'"') => self.text().map(Value::Text),
            Some(b'[') => {
                self.at += 1;
                self.entries(b']', depth, |reader, depth| reader.value(depth + 1)).map(Value::List)
            }
            Some(b'{') => {
                self.at += 1;
                self.entries(b'}', depth, |reader, depth| {
                    reader.space();
                    let key = if reader.peek() == Some(b'"') {
                        reader.text()?
                    } else {
                        reader.ident().ok_or((Code::Parse, "expected a field name".into()))?.to_string()
                    };
                    if !reader.eat(b':') {
                        return fail(Code::Parse, "expected `:` after a field name");
                    }
                    Ok((key, reader.value(depth + 1)?))
                })
                .map(Value::Object)
            }
            Some(b'@') => {
                self.at += 1;
                let name = self.ident().unwrap_or_default();
                let Some(kind) = FACTS.iter().find(|(word, _)| *word == name).map(|(_, kind)| *kind) else {
                    return fail(Code::UnknownKind, format!("`@{name}` is not a fact; use @check, @files, @helper or @picture"));
                };
                if !self.eat(b'(') {
                    return fail(Code::Parse, format!("expected `(` after @{name}"));
                }
                let args = self.entries(b')', depth, |reader, depth| reader.value(depth + 1))?;
                match args.as_slice() {
                    [Value::Text(id)] if id.chars().count() > FACT_CHARS => {
                        fail(Code::OverLimit, format!("@{name} takes at most {FACT_CHARS} characters"))
                    }
                    [Value::Text(id)] if clean(id) => Ok(Value::Fact(Fact { kind, id: id.clone() })),
                    _ => fail(Code::TypeMismatch, format!("@{name} takes one non-empty string")),
                }
            }
            Some(b'-' | b'0'..=b'9') => self.number(),
            Some(byte) if byte.is_ascii_alphabetic() || byte == b'_' => {
                let name = self.ident().unwrap_or_default();
                if name.len() > NAME_CHARS {
                    return fail(Code::OverLimit, format!("names are at most {NAME_CHARS} characters"));
                }
                if self.eat(b'(') {
                    let args = self.entries(b')', depth, |reader, depth| reader.value(depth + 1))?;
                    return Ok(Value::Call(name.into(), args));
                }
                Ok(match name {
                    "null" => Value::Null,
                    "true" => Value::Bool(true),
                    "false" => Value::Bool(false),
                    _ => Value::Ref(name.into()),
                })
            }
            Some(_) => fail(Code::Parse, "unexpected character"),
        }
    }

    /// Comma-separated entries up to `close`, the opening bracket already read; a trailing comma is allowed.
    fn entries<T>(&mut self, close: u8, depth: usize, mut entry: impl FnMut(&mut Self, usize) -> Result<T, Fail>) -> Result<Vec<T>, Fail> {
        let mut result = Vec::new();
        loop {
            if self.eat(close) {
                return Ok(result);
            }
            if result.len() == ENTRIES {
                return fail(Code::OverLimit, format!("over {ENTRIES} entries in one list"));
            }
            result.push(entry(self, depth)?);
            if !self.eat(b',') && !self.eat(close) {
                return fail(Code::Parse, format!("expected `,` or `{}`", close as char));
            }
            if self.src.as_bytes()[self.at - 1] == close {
                return Ok(result);
            }
        }
    }

    fn text(&mut self) -> Result<String, Fail> {
        self.at += 1;
        let mut result = String::new();
        let mut count = 0;
        let mut chars = self.src[self.at..].char_indices();
        while let Some((offset, char)) = chars.next() {
            count += 1;
            if count > TEXT_CHARS + 1 {
                return fail(Code::OverLimit, format!("a string is over {TEXT_CHARS} characters"));
            }
            match char {
                '"' => {
                    self.at += offset + 1;
                    return Ok(result);
                }
                '\n' | '\r' => return fail(Code::Parse, "a line break inside a string; write \\n"),
                '\\' => {
                    let escaped = match chars.next().map(|(_, char)| char) {
                        Some('"') => '"',
                        Some('\\') => '\\',
                        Some('/') => '/',
                        Some('n') => '\n',
                        Some('t') => '\t',
                        Some('u') => {
                            let hex: String = (0..4).filter_map(|_| chars.next().map(|(_, char)| char)).collect();
                            match u32::from_str_radix(&hex, 16).ok().filter(|_| hex.len() == 4).and_then(char::from_u32) {
                                Some(char) => char,
                                None => return fail(Code::Parse, "a bad \\u escape"),
                            }
                        }
                        _ => return fail(Code::Parse, "an unknown escape in a string"),
                    };
                    result.push(escaped);
                }
                _ => result.push(char),
            }
        }
        fail(Code::Parse, "a string is not closed")
    }

    fn number(&mut self) -> Result<Value, Fail> {
        let start = self.at;
        while self.peek().is_some_and(|byte| byte.is_ascii_digit() || matches!(byte, b'-' | b'+' | b'.' | b'e' | b'E')) {
            self.at += 1;
        }
        match self.src[start..self.at].parse::<f64>() {
            Ok(number) if number.is_finite() => Ok(Value::Number(number)),
            _ => fail(Code::Parse, "a bad number"),
        }
    }
}

/// Non-empty, and no control characters but line breaks and tabs (the rule of a piece's text).
fn clean(text: &str) -> bool {
    !text.trim().is_empty() && !text.chars().any(|char| char.is_control() && !matches!(char, '\n' | '\t'))
}

// ---------------------------------------------------------------------------------------------------------------------
// Printing: statements back to source, so a view's current program can be handed to the model.

impl fmt::Display for Value {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Value::Null => f.write_str("null"),
            Value::Bool(value) => write!(f, "{value}"),
            Value::Number(value) => write!(f, "{value}"),
            Value::Text(text) => quote(f, text),
            Value::List(items) => {
                f.write_str("[")?;
                join(f, items)?;
                f.write_str("]")
            }
            Value::Object(fields) => {
                f.write_str("{")?;
                for (index, (key, value)) in fields.iter().enumerate() {
                    if index > 0 {
                        f.write_str(", ")?;
                    }
                    let plain = Reader { src: key, at: 0 }.ident().is_some_and(|ident| ident.len() == key.len());
                    if plain {
                        f.write_str(key)?;
                    } else {
                        quote(f, key)?;
                    }
                    write!(f, ": {value}")?;
                }
                f.write_str("}")
            }
            Value::Ref(name) => f.write_str(name),
            Value::Fact(fact) => {
                write!(f, "@{}(", fact.kind.word())?;
                quote(f, &fact.id)?;
                f.write_str(")")
            }
            Value::Call(name, args) => {
                write!(f, "{name}(")?;
                join(f, args)?;
                f.write_str(")")
            }
        }
    }
}

fn join(f: &mut fmt::Formatter<'_>, values: &[Value]) -> fmt::Result {
    for (index, value) in values.iter().enumerate() {
        if index > 0 {
            f.write_str(", ")?;
        }
        write!(f, "{value}")?;
    }
    Ok(())
}

fn quote(f: &mut fmt::Formatter<'_>, text: &str) -> fmt::Result {
    f.write_str("\"")?;
    for char in text.chars() {
        match char {
            '"' => f.write_str("\\\"")?,
            '\\' => f.write_str("\\\\")?,
            '\n' => f.write_str("\\n")?,
            '\t' => f.write_str("\\t")?,
            char if char.is_control() => write!(f, "\\u{:04x}", char as u32)?,
            char => write!(f, "{char}")?,
        }
    }
    f.write_str("\"")
}

impl fmt::Display for Program {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for statement in &self.statements {
            writeln!(f, "{} = {}", statement.name, statement.value)?;
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Resolving: statements to the tree, checked against the kind table.

/// A value with its references filled in.
#[derive(Debug, Clone)]
enum Filled {
    Null,
    /// No kind takes a boolean yet; kept so one is reported as a mismatch, not as missing.
    Bool,
    Number(f64),
    Text(String),
    List(Vec<Filled>),
    Object(Vec<(String, Filled)>),
    Fact(Fact),
    /// A node and its whole subtree's size, so a statement used many times is charged what it expands to.
    Node(Node, usize),
    /// A name no statement has (a bare state word lands here too).
    Missing(String),
    /// A statement that failed; its own issue says why.
    Gone(String),
}

impl Filled {
    fn size(&self) -> usize {
        match self {
            Filled::List(items) => 1 + items.iter().map(Filled::size).sum::<usize>(),
            Filled::Object(fields) => 1 + fields.iter().map(|(_, value)| value.size()).sum::<usize>(),
            Filled::Node(_, size) => *size,
            _ => 1,
        }
    }
}

/// Resolves the tree from `root`. Only statements reachable from it are checked.
pub fn resolve(program: &Program) -> (Option<Node>, Vec<Issue>) {
    let mut resolver = Resolver {
        statements: program.statements.iter().map(|statement| (statement.name.as_str(), &statement.value)).collect(),
        done: HashMap::new(),
        active: HashSet::new(),
        issues: Vec::new(),
        budget: EXPANDED,
    };
    if !resolver.statements.contains_key("root") {
        let issue = Issue { code: Code::NoRoot, statement: String::new(), text: "no `root = ...` statement".into() };
        return (None, vec![issue]);
    }
    let root = match resolver.statement("root") {
        Some(Filled::Node(node, _)) => Some(node),
        Some(_) => {
            resolver.report("root", (Code::TypeMismatch, "`root` must be a kind, such as `Stack(...)`".into()));
            None
        }
        None => None,
    };
    (root, resolver.issues)
}

struct Resolver<'a> {
    statements: HashMap<&'a str, &'a Value>,
    done: HashMap<&'a str, Option<Filled>>,
    active: HashSet<&'a str>,
    issues: Vec<Issue>,
    budget: usize,
}

impl<'a> Resolver<'a> {
    fn report(&mut self, statement: &str, (code, text): Fail) {
        self.issues.push(Issue { code, statement: statement.into(), text });
    }

    fn charge(&mut self, size: usize) -> Result<(), Fail> {
        self.budget = self.budget.checked_sub(size).ok_or((Code::OverLimit, format!("over {EXPANDED} values")))?;
        Ok(())
    }

    fn statement(&mut self, name: &'a str) -> Option<Filled> {
        if let Some(done) = self.done.get(name) {
            return done.clone();
        }
        if !self.active.insert(name) {
            self.report(name, (Code::Cycle, format!("`{name}` contains itself through other statements")));
            return None;
        }
        let value = self.statements[name];
        let result = match self.fill(value, name) {
            Ok(Filled::Node(mut node, size)) => {
                node.id = Some(name.into());
                Some(Filled::Node(node, size))
            }
            Ok(filled) => Some(filled),
            Err(fail) => {
                self.report(name, fail);
                None
            }
        };
        self.active.remove(name);
        self.done.insert(name, result.clone());
        result
    }

    fn fill(&mut self, value: &'a Value, owner: &'a str) -> Result<Filled, Fail> {
        self.charge(1)?;
        Ok(match value {
            Value::Null => Filled::Null,
            Value::Bool(_) => Filled::Bool,
            Value::Number(value) => Filled::Number(*value),
            Value::Text(text) => Filled::Text(text.clone()),
            Value::Fact(fact) => Filled::Fact(fact.clone()),
            Value::List(items) => Filled::List(items.iter().map(|item| self.fill(item, owner)).collect::<Result<_, _>>()?),
            Value::Object(fields) => {
                Filled::Object(fields.iter().map(|(key, value)| Ok((key.clone(), self.fill(value, owner)?))).collect::<Result<_, Fail>>()?)
            }
            Value::Ref(name) => match self.statements.get_key_value(name.as_str()) {
                None => Filled::Missing(name.clone()),
                Some((&name, _)) => match self.statement(name) {
                    Some(filled) => {
                        self.charge(filled.size())?;
                        filled
                    }
                    None => Filled::Gone(name.to_string()),
                },
            },
            Value::Call(name, args) => self.call(name, args, owner)?,
        })
    }

    fn call(&mut self, name: &str, args: &'a [Value], owner: &'a str) -> Result<Filled, Fail> {
        let Some(kind) = kind(name) else {
            let names: Vec<&str> = KINDS.iter().map(|kind| kind.name).collect();
            return fail(Code::UnknownKind, format!("`{name}` is not a kind; kinds: {}", names.join(", ")));
        };
        if args.len() > kind.args.len() {
            let text = format!("{} takes {} arguments; the extra {} were dropped", name, kind.args.len(), args.len() - kind.args.len());
            self.report(owner, (Code::ExcessArgs, text));
        }
        let mut fields = Map::new();
        let mut size = 1;
        for (index, arg) in kind.args.iter().enumerate() {
            let value = match args.get(index) {
                Some(value) => self.fill(value, owner)?,
                None => Filled::Null,
            };
            size += value.size();
            if matches!(value, Filled::Null) {
                if arg.required {
                    return fail(Code::MissingRequired, format!("{name} needs `{}` (argument {})", arg.name, index + 1));
                }
                continue;
            }
            let checked = self.check(value, arg.ty, &format!("{name} `{}`", arg.name), owner)?;
            fields.insert(arg.name.into(), checked);
        }
        let body = if kind.piece {
            fields.insert("type".into(), Json::from(name.to_lowercase()));
            let mut piece = Map::new();
            piece.insert("data".into(), Json::Object(fields));
            piece
        } else {
            fields
        };
        let mut json = body;
        json.insert("kind".into(), Json::from(if kind.piece { "Piece" } else { name }));
        let body: Body = serde_json::from_value(Json::Object(json))
            .map_err(|error| (Code::TypeMismatch, format!("{name} does not fit its kind: {error}")))?;
        if let Body::Piece { data } = &body
            && !data.valid()
        {
            return fail(Code::TypeMismatch, format!("{name} breaks its rules (see its line in the guide)"));
        }
        Ok(Filled::Node(Node { id: None, body }, size))
    }

    /// Checks a filled value against a type and gives its JSON. References in lists that cannot show are dropped.
    fn check(&mut self, value: Filled, ty: Ty, at: &str, owner: &str) -> Result<Json, Fail> {
        let mismatch = || fail(Code::TypeMismatch, format!("{at} must be {ty}"));
        match (ty, value) {
            (_, Filled::Gone(name)) => fail(Code::Unresolved, format!("{at} uses `{name}`, which could not be shown")),
            (Ty::Word(words), Filled::Text(word) | Filled::Missing(word)) if words.contains(&word.as_str()) => Ok(Json::from(word)),
            (_, Filled::Missing(name)) => fail(Code::Unresolved, format!("{at} uses `{name}`, which is not defined")),
            (Ty::Text(limit), Filled::Text(text)) => {
                if !clean(&text) {
                    mismatch()
                } else if text.chars().count() > limit {
                    fail(Code::OverLimit, format!("{at} is at most {limit} characters"))
                } else {
                    Ok(Json::from(text))
                }
            }
            (Ty::Number(limit), Filled::Number(number)) => {
                if number.abs() > limit {
                    fail(Code::OverLimit, format!("{at} is at most {limit} either way"))
                } else {
                    Ok(Json::from(number))
                }
            }
            (Ty::Fact(kind), Filled::Fact(fact)) if fact.kind == kind => Ok(serde_json::to_value(fact).expect("a fact serializes")),
            (Ty::List(inner, limit), Filled::List(items)) => {
                let items = self.present(items, at, owner);
                self.count(items.len(), limit, at)?;
                items.into_iter().map(|item| self.check(item, *inner, at, owner)).collect::<Result<_, _>>().map(Json::Array)
            }
            (Ty::Record(shape), Filled::Object(fields)) => {
                if let Some((key, _)) = fields.iter().find(|(key, _)| !shape.iter().any(|(name, _)| name == key)) {
                    return fail(Code::TypeMismatch, format!("{at} has no field `{key}`; it takes {ty}"));
                }
                let mut result = Map::new();
                for (name, field) in shape {
                    let Some(value) = fields.iter().rev().find(|(key, _)| key == name).map(|(_, value)| value.clone()) else {
                        return fail(Code::MissingRequired, format!("{at} needs `{name}` in each entry"));
                    };
                    result.insert((*name).into(), self.check(value, *field, at, owner)?);
                }
                Ok(Json::Object(result))
            }
            (Ty::Kids(kinds, limit), Filled::List(items)) => {
                let items = self.present(items, at, owner);
                self.count(items.len(), limit, at)?;
                let mut result = Vec::new();
                for item in items {
                    match item {
                        Filled::Node(node, _) if kinds.is_empty() || kinds.contains(&node.body.kind()) => {
                            result.push(serde_json::to_value(node).expect("a node serializes"));
                        }
                        _ => return mismatch(),
                    }
                }
                Ok(Json::Array(result))
            }
            _ => mismatch(),
        }
    }

    /// Drops list entries that cannot show (OpenUI's rule: no holes); an undefined name is reported.
    fn present(&mut self, items: Vec<Filled>, at: &str, owner: &str) -> Vec<Filled> {
        let mut result = Vec::new();
        for item in items {
            match item {
                Filled::Gone(_) => {}
                Filled::Missing(name) => {
                    self.report(owner, (Code::Unresolved, format!("{at} uses `{name}`, which is not defined; dropped")))
                }
                item => result.push(item),
            }
        }
        result
    }

    fn count(&self, count: usize, limit: usize, at: &str) -> Result<(), Fail> {
        match count {
            0 => fail(Code::MissingRequired, format!("{at} needs at least one entry")),
            count if count > limit => fail(Code::OverLimit, format!("{at} takes at most {limit} entries")),
            _ => Ok(()),
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Living views: a patch merges into the view's program by statement name, and a view is the fold of its patches.

/// Merges a complete patch into a program (OpenUI's rule): a name already there is replaced in place, a new name is
/// added at the end, `name = null` deletes, names the patch does not mention are kept. When the result has a `root`,
/// statements it no longer reaches are dropped; without one nothing is dropped, so parts may arrive before the root.
pub fn merge(program: &Program, patch: &Program) -> Program {
    let mut result = program.clone();
    for statement in &patch.statements {
        let at = result.statements.iter().position(|old| old.name == statement.name);
        match (at, &statement.value) {
            (Some(at), Value::Null) => {
                result.statements.remove(at);
            }
            (None, Value::Null) => {}
            (Some(at), _) => result.statements[at] = statement.clone(),
            (None, _) => result.statements.push(statement.clone()),
        }
    }
    if result.statements.iter().any(|statement| statement.name == "root") {
        let mut reached = HashSet::from(["root".to_string()]);
        let mut queue = vec!["root".to_string()];
        while let Some(name) = queue.pop() {
            let Some(statement) = result.statements.iter().find(|statement| statement.name == name) else { continue };
            let mut names = Vec::new();
            refs(&statement.value, &mut names);
            for name in names {
                if reached.insert(name.clone()) {
                    queue.push(name);
                }
            }
        }
        result.statements.retain(|statement| reached.contains(&statement.name));
    }
    result
}

fn refs(value: &Value, names: &mut Vec<String>) {
    match value {
        Value::Ref(name) => names.push(name.clone()),
        Value::List(items) | Value::Call(_, items) => items.iter().for_each(|item| refs(item, names)),
        Value::Object(fields) => fields.iter().for_each(|(_, value)| refs(value, names)),
        _ => {}
    }
}

/// A living view: its current program, the tree the screen draws, and what is wrong now.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct View {
    #[serde(skip)]
    pub program: Program,
    pub root: Option<Node>,
    /// What the last patch lost (statements it could not read, or the whole patch when the view would grow past its
    /// limits), then what the merged view cannot show.
    pub issues: Vec<Issue>,
}

/// Folds a view's patches in order. Each patch is a complete program; one that would push the view past its limits is
/// refused whole and the view stays as it was.
pub fn fold<'a>(patches: impl IntoIterator<Item = &'a str>) -> View {
    let mut program = Program::default();
    let mut issues = Vec::new();
    for source in patches {
        issues = patch(&mut program, source);
    }
    let (root, found) = resolve(&program);
    issues.extend(found);
    View { program, root, issues }
}

/// Applies one complete patch in place and gives what it lost; one that would push the view past its limits is refused whole.
pub fn patch(program: &mut Program, source: &str) -> Vec<Issue> {
    let (patch, mut issues) = parse(source);
    let merged = merge(program, &patch);
    if merged.statements.len() > STATEMENTS || merged.to_string().len() > PROGRAM_BYTES {
        let text = format!("the view would pass {STATEMENTS} statements or {PROGRAM_BYTES} bytes; the patch was not applied");
        issues.push(Issue { code: Code::OverLimit, statement: String::new(), text });
    } else {
        *program = merged;
    }
    issues
}

// ---------------------------------------------------------------------------------------------------------------------
// A conversation's living views, derived from its stored messages every time (R494): never a second record.

/// Living views one conversation holds at most.
pub const LIVING: usize = 8;
/// The name both drivers give a call of the `view` tool; not `View`, which early Claude Code gave its file reading.
pub const TOOL: &str = "FaberView";
/// The view a block or call without an id patches.
pub const MAIN: &str = "main";
const ID_CHARS: usize = 32;
const FENCE: &str = "faber-view";

/// One living view as the screen gets it: the tree and the message that last changed it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Living {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub root: Option<Node>,
    pub message_id: String,
    /// Milliseconds since the Unix epoch.
    pub at: u64,
    #[serde(skip)]
    pub program: Program,
    /// The messages whose patch changed this view, oldest first: the screen leaves a quiet line only where one did.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub changed_by: Vec<String>,
    /// What Faber itself saw for each fact the view points at, by `kind:id` (`see`); never what the AI said.
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub facts: std::collections::BTreeMap<String, Seen>,
}

pub fn valid_id(id: &str) -> bool {
    (1..=ID_CHARS).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

/// Applies one patch to a conversation's views; a bad id or a ninth view is refused with an issue.
pub fn apply(views: &mut Vec<Living>, id: &str, source: &str, message_id: &str, at: u64) -> Vec<Issue> {
    let refuse = |text: String| vec![Issue { code: Code::OverLimit, statement: String::new(), text }];
    if !valid_id(id) {
        return refuse(format!("a view id is 1 to {ID_CHARS} letters, digits, - or _"));
    }
    let index = views.iter().position(|view| view.id == id);
    if index.is_none() && views.len() == LIVING {
        return refuse(format!("a conversation holds at most {LIVING} views; patch one of them"));
    }
    let mut program = index.map_or_else(Program::default, |index| views[index].program.clone());
    let issues = patch(&mut program, source);
    // A patch that changed nothing leaves the view as it was, and a new id whose patch was wholly invalid takes no slot.
    let view = match index {
        Some(index) if views[index].program != program => &mut views[index],
        None if program != Program::default() => {
            views.push(Living {
                id: id.into(),
                root: None,
                message_id: String::new(),
                at,
                program: Program::default(),
                changed_by: Vec::new(),
                facts: Default::default(),
            });
            views.last_mut().expect("just pushed")
        }
        _ => return issues,
    };
    (view.program, view.message_id, view.at) = (program, message_id.into(), at);
    if view.changed_by.last().is_none_or(|last| last != message_id) {
        view.changed_by.push(message_id.into());
    }
    issues
}

/// The `faber-view` blocks and `view` calls of one assistant message, in the order they were written: a block where it
/// ends, a call where the text stood when it was made.
fn patches(message: &crate::model::Message) -> Vec<(String, String, u64)> {
    use pulldown_cmark::{CodeBlockKind, Event, Parser, Tag, TagEnd};
    let mut found: Vec<(usize, String, String, u64)> = Vec::new();
    let mut open: Option<(String, String)> = None;
    // Only a message that names the fence is parsed: opening a long conversation stays cheap.
    let text = if message.text.contains(FENCE) { message.text.as_str() } else { "" };
    for (event, range) in Parser::new(text).into_offset_iter() {
        match event {
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(info))) => {
                let mut words = info.split_whitespace();
                if words.next() == Some(FENCE) {
                    open = Some((words.next().unwrap_or(MAIN).into(), String::new()));
                }
            }
            Event::Text(text) => {
                if let Some((_, source)) = &mut open
                    && source.len() <= PROGRAM_BYTES
                {
                    source.push_str(&text);
                }
            }
            Event::End(TagEnd::CodeBlock) => {
                let Some((id, source)) = open.take() else { continue };
                // An unclosed fence runs to the end of the message: it was cut off, not written. Closed means a last line of
                // the opening fence's mark, at least as long (a shorter one is a line of the program).
                let raw = message.text[range.clone()].trim_end();
                let open = raw.trim_start_matches(' ');
                let mark = open.bytes().next().unwrap_or(b'`');
                let width = open.bytes().take_while(|&byte| byte == mark).count();
                let last = raw.lines().next_back().unwrap_or_default().trim();
                if raw.lines().count() > 1 && last.len() >= width && last.bytes().all(|byte| byte == mark) {
                    found.push((message.text[..range.end].encode_utf16().count(), id, source, message.at));
                }
            }
            _ => {}
        }
    }
    // A call the person declined, or that failed, never reached Faber: it patches nothing.
    for tool in message.tools.iter().flatten().filter(|tool| tool.name == TOOL && !tool.declined && tool.ok != Some(false)) {
        if let Some(source) = tool.input["source"].as_str() {
            let id = tool.input["id"].as_str().unwrap_or(MAIN);
            found.push((tool.at.unwrap_or(usize::MAX), id.into(), source.into(), tool.started.unwrap_or(message.at)));
        }
    }
    // Stable: at the same place a block, written first, comes before a call.
    found.sort_by_key(|(at, ..)| *at);
    found.into_iter().map(|(_, id, source, at)| (id, source, at)).collect()
}

/// A conversation's living views, folded in message order from what is stored, oldest first. Rewinding to a message is
/// folding the messages up to it.
pub fn living(messages: &[crate::model::Message]) -> Vec<Living> {
    let mut views = Vec::new();
    for message in messages.iter().filter(|message| message.role == crate::model::Role::Assistant) {
        for (id, source, at) in patches(message) {
            apply(&mut views, &id, &source, &message.id, at);
        }
    }
    for view in &mut views {
        view.root = resolve(&view.program).0;
    }
    views
}

// ---------------------------------------------------------------------------------------------------------------------
// Facts: what Faber saw, read from the stored steps (and the pictures it kept), never from what the AI wrote.

/// One resolved fact. A reference to nothing Faber holds is `NotFound`, never a guess.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "seen", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Seen {
    /// The newest finished run of the check: `passed` is None when it never ran; `changed_after` when a file changed since.
    Check {
        passed: Option<bool>,
        at: Option<u64>,
        changed_after: bool,
    },
    /// Distinct files matching the glob that a step of this conversation changed.
    Files {
        changed: u32,
    },
    Helper {
        state: HelperState,
        title: String,
    },
    /// A browser capture Faber kept (`site_picture` shows it).
    Picture {
        call: String,
        at: u64,
    },
    NotFound,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HelperState {
    Running,
    Finished,
    Stopped,
}

/// Fills each view's `facts`. `pictures` are the conversation's kept captures, oldest first, as (call, milliseconds).
pub fn see(views: &mut [Living], messages: &[crate::model::Message], pictures: &[(String, u64)]) {
    for view in views {
        let mut found = Vec::new();
        if let Some(root) = &view.root {
            facts_in(root, &mut found);
        }
        view.facts = found.into_iter().map(|fact| (format!("{}:{}", fact.kind.word(), fact.id), seen(fact, messages, pictures))).collect();
    }
}

fn facts_in<'a>(node: &'a Node, found: &mut Vec<&'a Fact>) {
    match &node.body {
        Body::Stack { children: kids } | Body::Map { parts: kids } | Body::Team { members: kids } => {
            kids.iter().for_each(|kid| facts_in(kid, found))
        }
        Body::Part { check, files, picture, .. } => found.extend([check, files, picture].into_iter().flatten()),
        Body::Compare { before, after, .. } => found.extend([before, after]),
        Body::Member { helper, .. } => found.extend(helper),
        Body::Piece { .. } => {}
    }
}

fn seen(fact: &Fact, messages: &[crate::model::Message], pictures: &[(String, u64)]) -> Seen {
    let steps = || {
        messages
            .iter()
            .filter(|m| m.role == crate::model::Role::Assistant)
            .flat_map(|m| m.tools.iter().flatten().map(move |t| (m, t)))
            .filter(|(_, t)| !t.declined)
    };
    fn edited(t: &crate::model::ToolUse) -> Vec<&str> {
        if t.ok == Some(true) { crate::nudge::edited(t) } else { Vec::new() }
    }
    let id = fact.id.as_str();
    match fact.kind {
        FactKind::Picture => {
            let picture = if id == "latest" { pictures.last() } else { pictures.iter().find(|(call, _)| call == id) };
            picture.map_or(Seen::NotFound, |(call, at)| Seen::Picture { call: call.clone(), at: *at })
        }
        // The team list's source: the lead's own helper calls, by call id or by the member name Faber gave it.
        FactKind::Helper => steps()
            .map(|(_, t)| t)
            .filter(|t| t.name == "Helper" && t.parent.is_none())
            .rfind(|t| t.id == id || t.team.as_ref().is_some_and(|team| team.name.eq_ignore_ascii_case(id)))
            .map_or(Seen::NotFound, |t| {
                let ended = t.team.as_ref().is_some_and(|team| team.state == crate::model::TeamState::Ended);
                let state = match t.ok {
                    _ if t.interrupted => HelperState::Stopped,
                    Some(false) => HelperState::Stopped,
                    Some(true) => HelperState::Finished,
                    None if ended => HelperState::Finished,
                    None => HelperState::Running,
                };
                let title = t.team.as_ref().map(|team| team.title.clone()).or_else(|| t.input["title"].as_str().map(str::to_owned));
                Seen::Helper { state, title: title.unwrap_or_default() }
            }),
        FactKind::Files => {
            let changed: HashSet<&str> = steps().flat_map(|(_, t)| edited(t)).filter(|path| glob(id, path)).collect();
            Seen::Files { changed: changed.len() as u32 }
        }
        // A check is named by whole words of its commands ("unit" in `cargo test unit`, not in `unit_tests`), read as the proof
        // gate reads them. It passed only when the newest run of every command it names passed; an edit after the oldest of
        // those runs, finished or still running, is a change since.
        FactKind::Check => {
            let name = id.to_lowercase();
            let mut runs: HashMap<String, (bool, usize, u64)> = HashMap::new();
            let mut last_edit = None;
            for (step, (m, t)) in steps().enumerate() {
                if t.ok != Some(false) && !crate::nudge::edited(t).is_empty() {
                    last_edit = Some(step);
                }
                let at = t.ended.or(t.started).unwrap_or(m.at);
                if t.name == crate::nudge::TOOL {
                    for (list, ok) in t.verify_checks.iter().flat_map(|checks| [(&checks.passed, true), (&checks.failed, false)]) {
                        for command in list.iter().map(|c| c.to_lowercase()).filter(|c| names(c, &name)) {
                            runs.insert(command, (ok, step, at));
                        }
                    }
                } else if t.check
                    && let Some(command) = crate::nudge::command(t).map(str::to_lowercase).filter(|c| names(c, &name))
                    && let Some(ok) = crate::proof::check_verdict(t)
                {
                    runs.insert(command, (ok, step, at));
                }
            }
            let oldest = runs.values().map(|&(_, step, _)| step).min();
            Seen::Check {
                passed: (!runs.is_empty()).then(|| runs.values().all(|&(ok, ..)| ok)),
                at: runs.values().map(|&(.., at)| at).max(),
                changed_after: oldest.is_some_and(|oldest| last_edit.is_some_and(|edit| edit > oldest)),
            }
        }
    }
}

/// Whether `name` is in `command` as whole words: not inside a longer word of letters, digits, `_` or `-`.
fn names(command: &str, name: &str) -> bool {
    let word = |c: char| c.is_alphanumeric() || matches!(c, '_' | '-');
    !name.is_empty()
        && command.match_indices(name).any(|(at, _)| {
            !command[..at].chars().next_back().is_some_and(word) && !command[at + name.len()..].chars().next().is_some_and(word)
        })
}

/// Whether `path`, or a tail of it after a `/`, matches `pattern`: `*` within one folder, `**` across folders, `?` one
/// character; `\` reads as `/`, so an absolute Windows path matches a project-relative glob.
/// One table row per pattern position, filled from the end, so many stars cost no backtracking.
fn glob(pattern: &str, path: &str) -> bool {
    let (pattern, path) = (pattern.replace('\\', "/"), path.replace('\\', "/"));
    let (p, s) = (pattern.trim_start_matches("./").as_bytes(), path.as_bytes());
    let n = s.len();
    // `rows[i][j]`: p[i..] matches s[j..].
    let mut rows = vec![vec![false; n + 1]; p.len() + 1];
    rows[p.len()][n] = true;
    for i in (0..p.len()).rev() {
        if p[i..].starts_with(b"**") {
            let rest = if p.get(i + 2) == Some(&b'/') { i + 3 } else { i + 2 };
            if rest == p.len() {
                rows[i].fill(true);
                continue;
            }
            // `**` takes nothing, or whole folders: the rest starts here or right after any later `/`.
            let mut after_slash = false;
            for j in (0..=n).rev() {
                if j < n && s[j] == b'/' && rows[rest][j + 1] {
                    after_slash = true;
                }
                rows[i][j] = rows[rest][j] || after_slash;
            }
        } else {
            for j in (0..=n).rev() {
                rows[i][j] = match p[i] {
                    b'*' => rows[i + 1][j] || (j < n && s[j] != b'/' && rows[i][j + 1]),
                    b'?' => j < n && s[j] != b'/' && rows[i + 1][j + 1],
                    c => j < n && s[j] == c && rows[i + 1][j + 1],
                };
            }
        }
    }
    (0..n).any(|j| (j == 0 || s[j - 1] == b'/') && rows[0][j])
}

// ---------------------------------------------------------------------------------------------------------------------
// The model's instructions, and today's pieces as statements, both read off the kind table.

/// What the model reads to write views: the rules in a few lines, one signature per kind, one example.
pub fn prompt() -> String {
    let mut text = String::from(
        "Faber view: one statement per line, `name = Kind(arg, ...)`; `root = ...` is what shows.\n\
         Arguments are positional, in the order below; leave out trailing optional ones (?), write null to skip one. \
         Untyped arguments are \"text\" (\\n for a line break).\n\
         Values: \"text\", numbers, true, false, null, [lists], {field: value}, another statement's name (it may come \
         later), and facts Faber checks itself: @check(\"name\"), @files(\"glob\"), @helper(\"id\"), @picture(\"id\").\n\
         A statement root does not reach is dropped. Lists hold 1 to 12 entries (Map 40, Table 6 columns).\n\
         To change a view, write only what changes: the same name replaces, a new name adds, `name = null` removes.\n",
    );
    for kind in KINDS {
        let args: Vec<String> = kind
            .args
            .iter()
            .map(|arg| {
                let mark = if arg.required { "" } else { "?" };
                match arg.ty {
                    Ty::Text(_) => format!("{}{mark}", arg.name),
                    ty => format!("{}{mark}: {ty}", arg.name),
                }
            })
            .collect();
        text.push_str(&format!("{}({})\n", kind.name, args.join(", ")));
    }
    text.push_str(
        "Example:\nroot = Map([p1, p2])\np1 = Part(\"Site\", \"Login page\", \"done\", null, null, @check(\"unit\"))\n\
         p2 = Part(\"Site\", \"Booking form\", \"now\", \"Needs the login first\")\n",
    );
    text
}

/// Today's `faber-piece` as an equal view statement.
pub fn from_piece(name: &str, data: &PieceData) -> Statement {
    let kind = kind(piece_kind(data)).expect("every piece kind is in the table");
    let json = serde_json::to_value(data).expect("a piece serializes");
    let args = kind.args.iter().map(|arg| from_json(&json[arg.name])).collect();
    Statement { name: name.into(), value: Value::Call(kind.name.into(), args) }
}

fn from_json(json: &Json) -> Value {
    match json {
        Json::Null => Value::Null,
        Json::Bool(value) => Value::Bool(*value),
        Json::Number(number) => Value::Number(number.as_f64().unwrap_or_default()),
        Json::String(text) => Value::Text(text.clone()),
        Json::Array(items) => Value::List(items.iter().map(from_json).collect()),
        Json::Object(fields) => Value::Object(fields.iter().map(|(key, value)| (key.clone(), from_json(value))).collect()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree(source: &str) -> (Option<Node>, Vec<Issue>) {
        let (program, mut issues) = parse(source);
        let (root, more) = resolve(&program);
        issues.extend(more);
        (root, issues)
    }

    fn codes(source: &str) -> Vec<(Code, String)> {
        tree(source).1.into_iter().map(|issue| (issue.code, issue.statement)).collect()
    }

    fn fact(kind: FactKind, id: &str) -> Option<Fact> {
        Some(Fact { kind, id: id.into() })
    }

    fn part(id: &str, area: &str, name: &str, state: PartState, why: Option<&str>, check: Option<Fact>) -> Node {
        Node {
            id: Some(id.into()),
            body: Body::Part {
                area: area.into(),
                name: name.into(),
                state,
                why: why.map(Into::into),
                example: None,
                check,
                files: None,
                picture: None,
            },
        }
    }

    #[test]
    fn the_map_example_resolves_with_bare_or_quoted_states() {
        for quote in ["", "\""] {
            let source = format!(
                "root = Map([p1, p2, p3])\np1 = Part(\"Site\", \"Login page\", {quote}now{quote})\n\
                 p2 = Part(\"Site\", \"Booking form\", {quote}missing{quote}, \"Needs the login first\")\n\
                 p3 = Part(\"Data\", \"Customer list\", {quote}done{quote}, null, null, @check(\"unit\"))\n"
            );
            let (root, issues) = tree(&source);
            assert_eq!(issues, vec![]);
            let expected = Node {
                id: Some("root".into()),
                body: Body::Map {
                    parts: vec![
                        part("p1", "Site", "Login page", PartState::Now, None, None),
                        part("p2", "Site", "Booking form", PartState::Missing, Some("Needs the login first"), None),
                        part("p3", "Data", "Customer list", PartState::Done, None, fact(FactKind::Check, "unit")),
                    ],
                },
            };
            assert_eq!(root, Some(expected));
        }
    }

    #[test]
    fn compare_and_team_examples_resolve() {
        let (root, issues) = tree(r#"root = Compare("Booking button", @picture("p-12"), @picture("latest"), "Bigger, green")"#);
        assert_eq!(issues, vec![]);
        let Some(Node { body: Body::Compare { title, before, after, note }, .. }) = root else { panic!("{root:?}") };
        assert_eq!((title.as_str(), note.as_deref()), ("Booking button", Some("Bigger, green")));
        assert_eq!((Some(before), Some(after)), (fact(FactKind::Picture, "p-12"), fact(FactKind::Picture, "latest")));

        let (root, issues) = tree(
            "root = Team([h1, h2])\n\
             h1 = Member(\"Styles helper\", \"Restyle the buttons\", @helper(\"h-3\"))\n\
             h2 = Member(\"Tests helper\", \"Add the booking tests\", @helper(\"h-4\"))",
        );
        assert_eq!(issues, vec![]);
        let json = serde_json::to_value(root.unwrap()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({"id": "root", "kind": "Team", "members": [
                {"id": "h1", "kind": "Member", "name": "Styles helper", "task": "Restyle the buttons",
                 "helper": {"kind": "helper", "id": "h-3"}},
                {"id": "h2", "kind": "Member", "name": "Tests helper", "task": "Add the booking tests",
                 "helper": {"kind": "helper", "id": "h-4"}},
            ]})
        );
    }

    #[test]
    fn values_statements_inline_calls_and_multi_line_lists_work() {
        let source = "root = Stack([\n  note,\n  Table(\"Plan\", cols, [[\"a\", \"b\"]]),\n])\ncols = [\"One\", \"Two\"]\n\
                      note = Notice(\"Heads up\", \"Line one\\nline \\\"two\\\" \\u00e9\")";
        let (root, issues) = tree(source);
        assert_eq!(issues, vec![]);
        let Some(Node { body: Body::Stack { children }, .. }) = root else { panic!() };
        assert_eq!(children.len(), 2);
        assert_eq!(
            children[0].body,
            Body::Piece { data: PieceData::Notice { title: "Heads up".into(), text: "Line one\nline \"two\" é".into() } }
        );
        assert_eq!(children[1].id, None);
    }

    #[test]
    fn printing_then_parsing_gives_the_same_program() {
        let source = "root = Stack([a, Notice(\"T\", \"q\\\"\\\\\\n\\t\"), b])\na = Chart(\"C\", [{label: \"x\", value: -1.5}])\n\
                      b = Part(\"A\", \"B\", \"now\", null, null, @check(\"unit\"), @files(\"src/**\"))\nc = {\"odd key\": true}\n";
        let (program, issues) = parse(source);
        assert_eq!(issues, vec![]);
        assert_eq!(parse(&program.to_string()).0, program);
    }

    #[test]
    fn each_error_code_has_a_case() {
        let cases: &[(&str, Code, &str)] = &[
            ("root = Notice(\"a\", \"b\") ?", Code::Parse, "root"),
            ("root = Stack([x])\nx = Panel(\"a\")", Code::UnknownKind, "x"),
            ("root = @news(\"a\")", Code::UnknownKind, "root"),
            ("root = Part(\"Site\", \"Login\")", Code::MissingRequired, "root"),
            ("root = Part(\"Site\", null, \"now\")", Code::MissingRequired, "root"),
            ("root = Part(\"Site\", \"Login\", \"later\")", Code::TypeMismatch, "root"),
            ("root = Compare(\"t\", @check(\"a\"), @picture(\"b\"))", Code::TypeMismatch, "root"),
            ("root = Map([Member(\"a\", \"b\")])", Code::TypeMismatch, "root"),
            ("root = Notice(\"a\", \"b\", \"c\")", Code::ExcessArgs, "root"),
            ("root = Team([h1, h9])\nh1 = Member(\"a\", \"b\")", Code::Unresolved, "root"),
            ("root = Notice(title, \"b\")", Code::Unresolved, "root"),
            ("root = Stack([a])\na = Stack([root])", Code::Cycle, "root"),
            (
                "root = Checklist(\"a\", [\"1\",\"2\",\"3\",\"4\",\"5\",\"6\",\"7\",\"8\",\"9\",\"10\",\"11\",\"12\",\"13\"])",
                Code::OverLimit,
                "root",
            ),
            ("p = Notice(\"a\", \"b\")", Code::NoRoot, ""),
        ];
        for (source, code, statement) in cases {
            let found = codes(source);
            assert!(found.contains(&(*code, statement.to_string())), "{source}: {found:?}");
        }
    }

    #[test]
    fn excess_arguments_are_dropped_and_the_statement_still_shows() {
        let (root, issues) = tree("root = Notice(\"a\", \"b\", \"c\", 4)");
        assert_eq!(issues.iter().map(|issue| issue.code).collect::<Vec<_>>(), vec![Code::ExcessArgs]);
        assert!(root.is_some());
    }

    #[test]
    fn a_bad_statement_is_dropped_and_the_rest_stands() {
        let (root, issues) = tree(
            "root = Map([p1, p2, p3])\np1 = Part(\"Site\", \"Login\", \"now\")\np2 = Part(\"Site\", \"Booking\", \"soon\")\n\
             p3 = Part(\"Data\", \"List\", \"done\"",
        );
        let Some(Node { body: Body::Map { parts }, .. }) = root else { panic!() };
        assert_eq!(parts.iter().map(|part| part.id.as_deref().unwrap()).collect::<Vec<_>>(), vec!["p1"]);
        let found: Vec<_> = issues.iter().map(|issue| (issue.code, issue.statement.as_str())).collect();
        assert_eq!(found, vec![(Code::Parse, "p3"), (Code::TypeMismatch, "p2"), (Code::Unresolved, "root")]);
    }

    #[test]
    fn pieces_keep_their_own_rules() {
        // Table rows must match the columns, as in pieces.rs.
        assert!(codes("root = Table(\"t\", [\"a\", \"b\"], [[\"1\"]])").contains(&(Code::TypeMismatch, "root".into())));
        assert!(codes("root = Calculation(\"t\", \"x\", 5, 1, 1, 2, \"x\")").contains(&(Code::TypeMismatch, "root".into())));
        let (root, issues) = tree("root = Calculation(\"t\", \"x\", 0, 10, 1, 2, \"x * 2\")");
        assert_eq!((root.is_some(), issues), (true, vec![]));
    }

    #[test]
    fn hostile_input_is_rejected_within_the_limits() {
        // Raw line break and unterminated string cost only their own statement.
        let found = codes("root = Stack([a, b])\na = Notice(\"t\", \"one\ntwo\")\nb = Notice(\"t\", \"open)\n");
        assert!(found.contains(&(Code::Parse, "a".into())) && found.contains(&(Code::Parse, "b".into())), "{found:?}");
        // An unclosed bracket ends at the next statement.
        let (root, _) = tree("root = Stack([a\na = Notice(\"t\", \"x\")");
        assert!(root.is_none());
        let (root, issues) = tree("a = Stack([b\nroot = Notice(\"t\", \"x\")");
        assert!(root.is_some(), "{issues:?}");
        // Deep nesting.
        let deep = format!("root = {}1{}", "[".repeat(3000), "]".repeat(3000));
        assert!(codes(&deep).contains(&(Code::OverLimit, "root".into())));
        let deep = format!("root = {}Notice(\"a\", \"b\"){}", "Stack([".repeat(40), "])".repeat(40));
        assert!(codes(&deep).contains(&(Code::OverLimit, "root".into())));
        // Huge strings and huge programs.
        assert!(codes(&format!("root = Notice(\"t\", \"{}\")", "x".repeat(501))).contains(&(Code::OverLimit, "root".into())));
        assert!(codes(&format!("root = Notice(\"t\", \"{}\")", "x".repeat(9000))).contains(&(Code::OverLimit, String::new())));
        // Too many statements.
        let many: String = (0..70).map(|n| format!("s{n} = 1\n")).collect();
        assert!(codes(&many).contains(&(Code::OverLimit, "s64".into())));
        // Exponential growth through references.
        let mut source = String::from("root = Stack([l0])\n");
        for n in 0..12 {
            source.push_str(&format!("l{n} = [l{m}, l{m}, l{m}, l{m}]\n", m = n + 1));
        }
        source.push_str("l12 = Notice(\"a\", \"b\")\n");
        assert!(tree(&source).1.iter().any(|issue| issue.code == Code::OverLimit));
        // Nodes made of nodes: each is charged its whole subtree, so 12^40 stops at the budget instead of hanging.
        let mut source = String::from("root = Stack([s0])\n");
        for n in 0..40 {
            source.push_str(&format!("s{n} = Stack([{}])\n", vec![format!("s{}", n + 1); 12].join(", ")));
        }
        source.push_str("s40 = Notice(\"a\", \"b\")\n");
        let started = std::time::Instant::now();
        assert!(fold([source.as_str()]).issues.iter().any(|issue| issue.code == Code::OverLimit));
        assert!(started.elapsed() < std::time::Duration::from_secs(1), "{:?}", started.elapsed());
        // A self-reference and a longer cycle.
        assert!(codes("root = root").contains(&(Code::Cycle, "root".into())));
        assert!(codes("root = Stack([a])\na = Stack([b])\nb = Stack([a])").iter().any(|(code, _)| *code == Code::Cycle));
        // Control characters and odd bytes never panic.
        for source in [
            "root = \"\u{0}\"",
            "root = Notice(\"\u{7}\", \"b\")",
            "root = \"\\u12\"",
            "\u{feff}root = 1",
            "= =",
            "root = -",
            "root = 1e999",
            "root = Notice(\"a\" \"b\")",
            "root = [1,,2]",
            "@",
            "root = @check(",
            "root = Notice(\"é",
            "root = {a 1}",
        ] {
            let _ = tree(source);
        }
    }

    #[test]
    fn required_arguments_come_before_optional_ones() {
        for kind in KINDS {
            let first_optional = kind.args.iter().position(|arg| !arg.required).unwrap_or(kind.args.len());
            assert!(
                kind.args[first_optional..].iter().all(|arg| !arg.required),
                "{} has a required argument after an optional one",
                kind.name
            );
        }
    }

    fn names(program: &Program) -> Vec<&str> {
        program.statements.iter().map(|statement| statement.name.as_str()).collect()
    }

    const MAP: &str = "root = Map([p1, p2, p3])\np1 = Part(\"Site\", \"Login page\", now)\n\
                       p2 = Part(\"Site\", \"Booking form\", missing, \"Needs the login first\")\n\
                       p3 = Part(\"Data\", \"Customer list\", done, null, null, @check(\"unit\"))\n";

    #[test]
    fn a_patch_replaces_in_place_adds_deletes_and_keeps() {
        let view = fold([
            MAP,
            "p1 = Part(\"Site\", \"Login page\", done, null, null, @check(\"unit\"))\np2 = Part(\"Site\", \"Booking form\", now)",
        ]);
        assert_eq!(view.issues, vec![]);
        assert_eq!(names(&view.program), vec!["root", "p1", "p2", "p3"]);
        let Some(Node { body: Body::Map { parts }, .. }) = &view.root else { panic!() };
        let states: Vec<_> = parts
            .iter()
            .map(|part| match &part.body {
                Body::Part { state, why, .. } => (*state, why.clone()),
                _ => panic!(),
            })
            .collect();
        assert_eq!(states, vec![(PartState::Done, None), (PartState::Now, None), (PartState::Done, None)]);

        // Add: a new statement joins at the end; it shows once root reaches it.
        let view = fold([MAP, "p4 = Part(\"Data\", \"Export\", missing)\nroot = Map([p1, p2, p3, p4])"]);
        assert_eq!(names(&view.program), vec!["root", "p1", "p2", "p3", "p4"]);
        // Delete: `name = null` removes it, and the list that named it drops it with a report.
        let view = fold([MAP, "p2 = null"]);
        assert_eq!(names(&view.program), vec!["root", "p1", "p3"]);
        assert_eq!(view.issues.iter().map(|issue| issue.code).collect::<Vec<_>>(), vec![Code::Unresolved]);
        let Some(Node { body: Body::Map { parts }, .. }) = &view.root else { panic!() };
        assert_eq!(parts.len(), 2);
    }

    #[test]
    fn statements_root_no_longer_reaches_are_dropped() {
        let view = fold([MAP, "root = Map([p1])"]);
        assert_eq!(names(&view.program), vec!["root", "p1"]);
        // Through a chain: p3 named only by a list statement that root stops using.
        let view = fold(["root = Stack([m])\nm = Map(list)\nlist = [p1]\np1 = Part(\"a\", \"b\", now)", "root = Notice(\"t\", \"x\")"]);
        assert_eq!(names(&view.program), vec!["root"]);
    }

    #[test]
    fn a_patch_without_root_keeps_the_views_root() {
        let view = fold([MAP, "p3 = Part(\"Data\", \"Customer list\", redo)"]);
        assert_eq!(view.issues, vec![]);
        assert_eq!(view.root.as_ref().and_then(|root| root.id.as_deref()), Some("root"));
        assert_eq!(names(&view.program), vec!["root", "p1", "p2", "p3"]);
    }

    #[test]
    fn a_first_patch_without_root_is_an_error_until_root_arrives() {
        let view = fold(["p1 = Part(\"Site\", \"Login page\", now)"]);
        assert_eq!((view.root.is_none(), view.issues.iter().map(|issue| issue.code).collect::<Vec<_>>()), (true, vec![Code::NoRoot]));
        // Its statements wait for a root instead of being thrown away.
        let view = fold(["p1 = Part(\"Site\", \"Login page\", now)", "root = Map([p1])"]);
        assert_eq!((view.issues, names(&view.program)), (vec![], vec!["p1", "root"]));
    }

    #[test]
    fn a_patch_that_would_overgrow_the_view_is_refused_whole() {
        // 61 new parts that root reaches: the view would hold 65 statements.
        let parts: Vec<String> = (0..61).map(|n| format!("q{n}")).collect();
        let mut many = format!("root = Map([p1, p2, p3, {}])\n", parts.join(", "));
        many.extend(parts.iter().map(|name| format!("{name} = Part(\"a\", \"b\", now)\n")));
        let view = fold([MAP, &many]);
        assert_eq!(names(&view.program), vec!["root", "p1", "p2", "p3"]);
        assert!(view.issues.iter().any(|issue| issue.code == Code::OverLimit));
        assert!(view.root.is_some());
    }

    #[test]
    fn folding_the_first_n_patches_equals_the_state_after_n() {
        let patches = [
            "root = Map([p1, p2])\np1 = Part(\"Site\", \"Login page\", now)\np2 = Part(\"Site\", \"Booking form\", missing)",
            "p1 = Part(\"Site\", \"Login page\", done, null, null, @check(\"unit\"))\np2 = Part(\"Site\", \"Booking form\", now)",
            "p3 = Part(\"Data\", \"Customer list\", now)\nroot = Map([p1, p2, p3])",
            "root = Stack([map, team])\nmap = Map([p1, p2, p3])\nteam = Team([h1])\nh1 = Member(\"Tests helper\", \"Add tests\", @helper(\"h-4\"))",
            "p2 = null\nmap = Map([p1, p3])\nbad = Part(\"x\")",
            "p3 = Part(\"Data\", \"Customer list\", done)\nh1 = Member(\"Tests helper\", \"Add tests\")",
        ];
        let mut program = Program::default();
        for n in 0..=patches.len() {
            if n > 0 {
                program = merge(&program, &parse(patches[n - 1]).0);
            }
            let view = fold(patches[..n].iter().copied());
            assert_eq!(view.program, program, "after {n}");
            assert_eq!(view.root, resolve(&program).0, "after {n}");
        }
        let last = fold(patches);
        assert_eq!(names(&last.program), vec!["root", "p1", "p3", "map", "team", "h1"]);
        assert_eq!(serde_json::to_value(&last.root).unwrap()["children"][1]["members"][0]["helper"], serde_json::Value::Null);
    }

    /// The prompt's size, pinned so a change to it is a decision.
    const PROMPT_BYTES: usize = 1566;

    #[test]
    fn the_prompt_names_every_kind_and_stays_small() {
        let text = prompt();
        for kind in KINDS {
            assert!(text.contains(&format!("\n{}(", kind.name)), "{} is missing", kind.name);
        }
        assert_eq!(text.len(), PROMPT_BYTES, "{text}");
        assert!(text.len() < 2000);
        // Its own example is a valid view.
        let example = text.split("Example:\n").nth(1).unwrap();
        assert_eq!(tree(example).1, vec![]);
    }

    #[test]
    fn every_piece_kind_has_an_equal_view_statement() {
        let label = |label: &str, text: &str| crate::pieces::TextItem { label: label.into(), text: text.into() };
        let pieces = vec![
            PieceData::Number {
                title: "Usage".into(),
                items: vec![crate::pieces::NumberItem { label: "Users".into(), value: "1,200".into() }],
            },
            PieceData::Table {
                title: "Plan".into(),
                columns: vec!["Name".into(), "Price".into()],
                rows: vec![vec!["Basic".into(), "$5".into()]],
            },
            PieceData::Chart { title: "Sales".into(), items: vec![crate::pieces::ChartItem { label: "May".into(), value: -2.5 }] },
            PieceData::Calculation {
                title: "Tip".into(),
                label: "Bill".into(),
                min: 0.0,
                max: 100.0,
                step: 0.5,
                value: 20.0,
                expression: "x * 0.15".into(),
            },
            PieceData::Checklist { title: "Before launch".into(), items: vec!["Tests".into(), "Docs".into()] },
            PieceData::Tabs { title: "Options".into(), items: vec![label("A", "First"), label("B", "Second")] },
            PieceData::Steps { title: "Setup".into(), items: vec!["Install".into(), "Run".into()] },
            PieceData::Form { title: "Pick one".into(), options: vec!["Red".into(), "Blue".into()] },
            PieceData::Notice { title: "Heads up".into(), text: "Line one\n\"two\"".into() },
            PieceData::Timeline { title: "History".into(), items: vec![label("2024", "Start")] },
        ];
        let mut seen = HashSet::new();
        for data in pieces {
            seen.insert(piece_kind(&data));
            let statement = from_piece("root", &data);
            // Through the text the model would write, and back.
            let source = Program { statements: vec![statement] }.to_string();
            let (root, issues) = tree(&source);
            assert_eq!(issues, vec![], "{source}");
            assert_eq!(root.map(|node| node.body), Some(Body::Piece { data: data.clone() }), "{source}");
        }
        assert_eq!(seen.len(), KINDS.iter().filter(|kind| kind.piece).count());
    }

    fn reply(at: u64, text: &str, calls: &[(Option<&str>, &str, usize)]) -> crate::model::Message {
        let mut message = crate::model::Message::new(format!("r{at}"), crate::model::Role::Assistant, text.into(), at);
        let tools = calls.iter().enumerate().map(|(n, (id, source, offset))| {
            let input = match id {
                Some(id) => serde_json::json!({ "id": id, "source": source }),
                None => serde_json::json!({ "source": source }),
            };
            serde_json::from_value(serde_json::json!({ "id": format!("t{n}"), "name": TOOL, "input": input, "at": offset })).unwrap()
        });
        message.tools = Some(tools.collect());
        message
    }

    fn states(view: &Living) -> Vec<(String, PartState)> {
        let Some(Node { body: Body::Map { parts }, .. }) = &view.root else { panic!("{view:?}") };
        parts
            .iter()
            .map(|part| match &part.body {
                Body::Part { name, state, .. } => (name.clone(), *state),
                _ => panic!(),
            })
            .collect()
    }

    #[test]
    fn a_block_patches_its_view_and_a_call_patches_by_id() {
        let first = reply(
            1,
            &format!("Here is the plan.\n\n```faber-view map\n{MAP}```\n\nAnd a note.\n```faber-view\nroot = Notice(\"Hi\", \"x\")\n```\n"),
            &[],
        );
        let second = reply(2, "Done with the login.", &[(Some("map"), "p1 = Part(\"Site\", \"Login page\", done)", 0)]);
        let views = living(&[first.clone(), second.clone()]);
        assert_eq!(views.iter().map(|view| view.id.as_str()).collect::<Vec<_>>(), vec!["map", "main"]);
        assert_eq!(states(&views[0])[0], ("Login page".into(), PartState::Done));
        assert_eq!((views[0].message_id.as_str(), views[1].message_id.as_str()), ("r2", "r1"));
        // A call with no id patches `main`; an unclosed block was cut off and changes nothing.
        let third = reply(3, "```faber-view map\np2 = null\n", &[(None, "root = Notice(\"Bye\", \"y\")", 0)]);
        let views = living(&[first.clone(), second.clone(), third.clone()]);
        assert_eq!(states(&views[0]).len(), 3);
        assert_eq!(views[1].message_id, "r3");
        assert_eq!(
            (views[0].changed_by.clone(), views[1].changed_by.clone()),
            (vec!["r1".into(), "r2".into()], vec!["r1".into(), "r3".into()])
        );
        // A four-mark fence closed by three marks was cut off; a declined call and a failed one never reached Faber.
        let mut fourth = reply(4, "````faber-view map\np2 = null\n```\n", &[(Some("map"), "p1 = null", 0), (Some("map"), "p3 = null", 0)]);
        let tools = fourth.tools.as_mut().unwrap();
        (tools[0].declined, tools[1].ok) = (true, Some(false));
        let views = living(&[first, second, third, fourth]);
        assert_eq!((states(&views[0]).len(), views[0].changed_by.len()), (3, 2));
        let closed = reply(5, "````faber-view map\np2 = null\n````\n", &[]);
        assert_eq!(states(&living(&[reply(1, &format!("```faber-view map\n{MAP}```"), &[]), closed])[0]).len(), 2);
    }

    #[test]
    fn blocks_and_calls_fold_in_the_order_they_were_written() {
        let text = "```faber-view map\nroot = Map([p1])\np1 = Part(\"A\", \"One\", now)\n```\nthen\n```faber-view map\np1 = Part(\"A\", \"One\", redo)\n```\n";
        let middle = text.find("then").unwrap();
        // The call came between the two blocks, so the second block wins.
        let views = living(&[reply(1, text, &[(Some("map"), "p1 = Part(\"A\", \"One\", done)", middle)])]);
        assert_eq!(states(&views[0]), vec![("One".into(), PartState::Redo)]);
        // Made after all the text, the call wins.
        let views = living(&[reply(1, text, &[(Some("map"), "p1 = Part(\"A\", \"One\", done)", text.len())])]);
        assert_eq!(states(&views[0]), vec![("One".into(), PartState::Done)]);
    }

    #[test]
    fn a_conversation_holds_eight_views_and_refuses_a_ninth() {
        let mut views = Vec::new();
        // A new id whose patch is wholly unreadable takes no slot.
        assert!(!apply(&mut views, "junk", "%%% not a view", "r0", 0).is_empty());
        assert!(views.is_empty());
        for n in 0..LIVING {
            assert_eq!(apply(&mut views, &format!("v{n}"), "root = Notice(\"t\", \"x\")", "r1", 1), vec![]);
        }
        let issues = apply(&mut views, "v8", "root = Notice(\"t\", \"x\")", "r1", 1);
        assert_eq!((views.len(), issues[0].code), (LIVING, Code::OverLimit));
        // A ninth id in a stored message is skipped the same way, and an existing one still takes patches.
        assert!(apply(&mut views, "v0", "root = Notice(\"t\", \"y\")", "r2", 2).is_empty());
        assert!(!apply(&mut views, "bad id!", "root = Notice(\"t\", \"x\")", "r2", 2).is_empty());
    }

    #[test]
    fn rewinding_to_a_message_gives_the_views_as_they_were_then() {
        let messages = [
            reply(1, &format!("```faber-view map\n{MAP}```"), &[]),
            crate::model::Message::new("u2".into(), crate::model::Role::User, "```faber-view map\nroot = null\n```".into(), 2),
            reply(3, "", &[(Some("map"), "p1 = Part(\"Site\", \"Login page\", done)", 0)]),
            reply(4, "", &[(Some("map"), "p3 = null\nroot = Map([p1, p2])", 0)]),
        ];
        let full = living(&messages);
        for n in 1..=messages.len() {
            let mut program = Program::default();
            for message in messages[..n].iter().filter(|message| message.role == crate::model::Role::Assistant) {
                for (_, source, _) in patches(message) {
                    patch(&mut program, &source);
                }
            }
            let views = living(&messages[..n]);
            assert_eq!(views[0].program, program, "at {n}");
        }
        assert_eq!(states(&living(&messages[..3])[0]).len(), 3);
        assert_eq!(states(&full[0]).len(), 2);
        assert_eq!(full[0].message_id, "r4");
    }
    #[test]
    fn facts_resolve_from_what_faber_saw_and_a_missing_one_says_so() {
        let source = "root = Stack([m, t, c])\nm = Map([p1, p2])\n\
                      p1 = Part(\"Site\", \"Login\", done, null, null, @check(\"unit\"), @files(\"src/login/**\"))\n\
                      p2 = Part(\"Site\", \"Docs\", done, null, null, @check(\"e2e\"), @files(\"docs/*\"))\n\
                      t = Team([a, b])\na = Member(\"Ada\", \"Styles\", @helper(\"ada\"))\nb = Member(\"Bo\", \"Tests\", @helper(\"h-9\"))\n\
                      c = Compare(\"Page\", @picture(\"latest\"), @picture(\"p-12\"))\n";
        let mut message = crate::model::Message::new("r1".into(), crate::model::Role::Assistant, format!("```faber-view\n{source}```"), 1);
        let step = |value: serde_json::Value| serde_json::from_value::<crate::model::ToolUse>(value).unwrap();
        let team = serde_json::json!({ "name": "Ada", "job": "build", "title": "Restyle the buttons", "files": [], "state": "ended", "messages": [] });
        message.tools = Some(vec![
            step(serde_json::json!({ "id": "e1", "name": "Edit", "input": { "file_path": "F:\\p\\src\\login\\a.ts" }, "ok": true })),
            step(
                serde_json::json!({ "id": "c1", "name": "Bash", "input": { "command": "cargo test unit" }, "ok": false, "check": true, "ended": 10 }),
            ),
            step(serde_json::json!({ "id": "v1", "name": "Verify", "input": {}, "ok": true, "ended": 20,
                "verify_checks": { "passed": ["cargo test unit"], "failed": [] } })),
            step(serde_json::json!({ "id": "e2", "name": "Write", "input": { "file_path": "src/login/b.ts" }, "ok": true })),
            step(serde_json::json!({ "id": "e3", "name": "Edit", "input": { "file_path": "src/other.ts" }, "ok": false })),
            step(serde_json::json!({ "id": "h1", "name": "Helper", "input": { "title": "Styles" }, "ok": true, "team": team })),
        ]);
        let messages = [message];
        let mut views = living(&messages);
        see(&mut views, &messages, &[("a".into(), 1), ("b".into(), 2)]);
        let facts = &views[0].facts;
        let expect = [
            ("check:unit", Seen::Check { passed: Some(true), at: Some(20), changed_after: true }),
            ("check:e2e", Seen::Check { passed: None, at: None, changed_after: false }),
            ("files:src/login/**", Seen::Files { changed: 2 }),
            ("files:docs/*", Seen::Files { changed: 0 }),
            ("helper:ada", Seen::Helper { state: HelperState::Finished, title: "Restyle the buttons".into() }),
            ("helper:h-9", Seen::NotFound),
            ("picture:latest", Seen::Picture { call: "b".into(), at: 2 }),
            ("picture:p-12", Seen::NotFound),
        ];
        for (key, seen) in expect {
            assert_eq!(facts.get(key), Some(&seen), "{key}: {facts:?}");
        }
        // The failed run alone: a check that did not pass, with nothing changed since.
        let mut first = messages[0].clone();
        first.tools.as_mut().unwrap().truncate(2);
        let mut views = living(std::slice::from_ref(&first));
        see(&mut views, std::slice::from_ref(&first), &[]);
        assert_eq!(views[0].facts["check:unit"], Seen::Check { passed: Some(false), at: Some(10), changed_after: false });
        assert_eq!(views[0].facts["picture:latest"], Seen::NotFound);
        assert!(glob("src/*.ts", "C:\\x\\src\\a.ts") && !glob("src/*.ts", "src/sub/a.ts") && glob("**/*.md", "docs/a/b.md"));
    }

    #[test]
    fn a_check_names_whole_words_and_passes_only_when_every_command_it_names_last_passed() {
        // Faber's Verify for runs; a failed command run reads the same through the proof gate.
        let run = |id: &str, command: &str, ok: Option<bool>| match ok {
            Some(true) => serde_json::json!({ "id": id, "name": "Verify", "input": {}, "ok": true, "ended": 10,
                "verify_checks": { "passed": [command], "failed": [] } }),
            _ => serde_json::json!({ "id": id, "name": "Bash", "input": { "command": command }, "ok": ok, "check": true, "ended": 10 }),
        };
        let check = |steps: Vec<serde_json::Value>| {
            let mut message = crate::model::Message::new(
                "r1".into(),
                crate::model::Role::Assistant,
                "```faber-view\nroot = Part(\"A\", \"B\", done, null, null, @check(\"unit\"))\n```".into(),
                1,
            );
            message.tools = Some(steps.into_iter().map(|step| serde_json::from_value(step).unwrap()).collect());
            let messages = [message];
            let mut views = living(&messages);
            see(&mut views, &messages, &[]);
            views[0].facts["check:unit"].clone()
        };
        let seen = |passed, changed_after| Seen::Check { passed, at: passed.map(|_| 10), changed_after };
        // `unit_tests` and `community` are other words.
        assert_eq!(
            check(vec![run("a", "cargo test unit_tests", Some(true)), run("b", "npm run community", Some(true))]),
            seen(None, false)
        );
        assert_eq!(check(vec![run("a", "npm run test:unit", Some(true))]), seen(Some(true), false));
        // Two commands name it: the newest run of each must pass, whichever ran last.
        assert_eq!(check(vec![run("a", "cargo test unit", Some(false)), run("b", "npm test unit", Some(true))]), seen(Some(false), false));
        assert_eq!(
            check(vec![
                run("a", "cargo test unit", Some(false)),
                run("b", "npm test unit", Some(true)),
                run("c", "cargo test unit", Some(true))
            ]),
            seen(Some(true), false)
        );
        // An edit still running after the run is a change since; a failed one is not.
        let edit = |ok: Option<bool>| serde_json::json!({ "id": "e", "name": "Edit", "input": { "file_path": "src/a.ts" }, "ok": ok });
        assert_eq!(check(vec![run("a", "cargo test unit", Some(true)), edit(None)]), seen(Some(true), true));
        assert_eq!(check(vec![run("a", "cargo test unit", Some(true)), edit(Some(false))]), seen(Some(true), false));
    }

    #[test]
    fn a_glob_of_many_stars_answers_at_once() {
        let pattern = "a*".repeat(100) + "x";
        let path = "a".repeat(180);
        let started = std::time::Instant::now();
        assert!(!glob(&pattern, &path) && glob(&pattern, &(path.clone() + "x")));
        assert!(!glob(&"**/a".repeat(40), &"a/".repeat(90)));
        assert!(started.elapsed() < std::time::Duration::from_millis(500), "{:?}", started.elapsed());
        assert!(glob("src/**", "src/a/b.ts") && glob("src/**/b.ts", "src/b.ts") && glob("a?c", "x/abc") && !glob("a?c", "a/c"));
    }
}
