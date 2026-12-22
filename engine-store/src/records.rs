//! How one conversation lies on disk.
//!
//! A conversation is one JSON file, `{id}.json`. A long one also has `{id}.parts/`: its earlier messages, a few megabytes
//! per file, written once and never changed. The main file names them and keeps only the newest messages, so a save
//! writes what changed and not the whole conversation: before, one real conversation of 101 MB was written again in full
//! at every step (2026-12-21).
//!
//! The parts are written before the main file that names them and removed after the one that stopped naming them, so a
//! crash leaves a whole conversation, at worst with a file nobody reads. Read together ([`open`]) they are the same JSON
//! the single file would be.
//!
//! The main file calls its messages `newestMessages`: a Faber from before the parts reads a conversation without
//! `messages` as damaged and leaves it alone, where `messages` would have it save the newest ones as if they were all.
use crate::messages::{Messages, Shared};
use crate::model::{Conversation, Message};
use crate::store::{Disk, Fault, replace_with};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::File;
use std::io::{self, Cursor, Read, Seek};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};

/// Above this a conversation's earlier messages go to parts.
const SPLIT: usize = 3 << 20;
/// A part takes messages until it reaches this.
const PART: usize = 4 << 20;
/// The newest messages stay in the main file: they are the ones still changing.
const KEPT: usize = 2;
/// How a main file with parts begins; every other conversation file begins with its own first field.
const MARK: &[u8] = br#"{"earlierMessages":"#;
/// What comes before the messages in a main file with parts, and in every other conversation file.
const NEWEST: &[u8] = br#""newestMessages":["#;
const ALL: &[u8] = br#""messages":["#;

#[derive(Clone, Serialize, Deserialize)]
struct Part {
    file: String,
    count: usize,
    bytes: u64,
}

#[derive(Serialize, Deserialize)]
struct Earlier {
    /// The size of the messages in the main file: they are the last thing in it, before `]}`.
    newest: usize,
    parts: Vec<Part>,
}

/// A part on disk and the messages it holds. A message changes by moving to a new place (`Messages`), so a part is still
/// right while the conversation points at the same ones.
#[derive(Clone)]
pub(crate) struct Known {
    part: Part,
    messages: Arc<[Weak<Message>]>,
}

impl Known {
    fn new(part: Part, messages: &[Shared]) -> Self {
        Self { part, messages: messages.iter().map(Arc::downgrade).collect() }
    }

    fn holds(&self, messages: &[Shared]) -> bool {
        self.messages.len() == messages.len()
            && self.messages.iter().zip(messages).all(|(kept, now)| std::ptr::eq(kept.as_ptr(), Arc::as_ptr(now)))
    }

    /// Whether some conversation in memory still uses the messages of this part.
    pub(crate) fn in_use(&self) -> bool {
        self.messages.iter().any(|m| m.strong_count() > 0)
    }
}

fn folder(id: &str) -> String {
    format!("{id}.parts")
}

fn json<T: Serialize + ?Sized>(value: &T) -> Vec<u8> {
    serde_json::to_vec(value).expect("plain data always serializes")
}

/// Messages as the inside of a JSON list, and where each one ends.
fn list(messages: &[Shared]) -> (Vec<u8>, Vec<usize>) {
    let (mut bytes, mut ends) = (Vec::new(), Vec::with_capacity(messages.len()));
    for m in messages {
        if !bytes.is_empty() {
            bytes.push(b',');
        }
        serde_json::to_writer(&mut bytes, &**m).expect("plain data always serializes");
        ends.push(bytes.len());
    }
    (bytes, ends)
}

/// A save about to happen: the main file, the parts it names, and the ones among them this save wrote. Dropped before it
/// is [`Prepared::done`], the save did not happen and what it wrote goes, so tries that fail never pile up.
pub(crate) struct Prepared {
    pub(crate) main: Vec<u8>,
    parts: Vec<Known>,
    new: New,
}

impl Prepared {
    /// The main file is on disk: the parts it names are the ones known now.
    pub(crate) fn done(self) -> Vec<Known> {
        let Self { parts, mut new, .. } = self;
        new.files.clear();
        parts
    }
}

struct New {
    main: PathBuf,
    files: Vec<PathBuf>,
}

impl Drop for New {
    fn drop(&mut self) {
        if self.files.is_empty() {
            return;
        }
        // A disk can fail after the main file was replaced, and then that file names them: they stay, and so do they when it
        // cannot be read.
        let named = match std::fs::read(&self.main).map(split) {
            Ok(Ok(split)) => split.map_or(vec![], |split| split.parts),
            Err(e) if e.kind() == io::ErrorKind::NotFound => vec![],
            _ => return,
        };
        for path in self.files.iter().filter(|p| !named.iter().any(|part| p.file_name().is_some_and(|n| n == part.file.as_str()))) {
            drop(std::fs::remove_file(path));
        }
    }
}

struct Writer<'a> {
    disk: &'a dyn Disk,
    folder: PathBuf,
    parts: Vec<Known>,
    new: New,
}

impl Writer<'_> {
    /// Writes `messages`, whose JSON is `list`, as one part.
    fn part(&mut self, messages: &[Shared], list: &[u8]) -> Result<(), Fault> {
        let mut bytes = Vec::with_capacity(list.len() + 2);
        bytes.push(b'[');
        bytes.extend_from_slice(list);
        bytes.push(b']');
        std::fs::create_dir_all(&self.folder).map_err(|e| Fault::of_write(&e))?;
        let file = format!("{}.json", uuid::Uuid::new_v4().simple());
        let path = self.folder.join(&file);
        self.new.files.push(path.clone());
        replace_with(self.disk, &path, &bytes, true)?;
        self.parts.push(Known::new(Part { file, count: messages.len(), bytes: bytes.len() as u64 }, messages));
        Ok(())
    }

    /// Writes `messages` as parts of about [`PART`] each.
    fn parts(&mut self, messages: &[Shared], list: &[u8], ends: &[usize]) -> Result<(), Fault> {
        let (mut from, mut start) = (0, 0);
        for (at, end) in ends.iter().enumerate() {
            if end - start >= PART || at + 1 == ends.len() {
                self.part(&messages[from..=at], &list[start..*end])?;
                (from, start) = (at + 1, end + 1);
            }
        }
        Ok(())
    }
}

/// Writes the parts of `c` that changed since `known` and gives its main file, still to be written, with the parts it names.
pub(crate) fn prepare(disk: &dyn Disk, directory: &Path, c: &Conversation, known: &[Known]) -> Result<Prepared, Fault> {
    let new = New { main: directory.join(format!("{}.json", c.id)), files: vec![] };
    if known.is_empty() {
        let whole = json(c);
        if whole.len() <= SPLIT || c.messages.len() <= KEPT {
            return Ok(Prepared { main: whole, parts: vec![], new });
        }
    }
    let mut writer = Writer { disk, folder: directory.join(folder(&c.id)), parts: vec![], new };
    let main = write(&mut writer, c, known)?;
    Ok(Prepared { main, parts: writer.parts, new: writer.new })
}

fn write(writer: &mut Writer, c: &Conversation, known: &[Known]) -> Result<Vec<u8>, Fault> {
    let mut at = 0;
    for part in known {
        let end = at + part.messages.len();
        // The newest message always stays in the main file.
        if end >= c.messages.len() {
            break;
        }
        let messages = &c.messages[at..end];
        if part.holds(messages) {
            writer.parts.push(part.clone());
        } else {
            let (bytes, ends) = list(messages);
            writer.parts(messages, &bytes, &ends)?;
        }
        at = end;
    }
    let (mut newest, ends) = list(&c.messages[at..]);
    if newest.len() > SPLIT && ends.len() > KEPT {
        let sealed = ends.len() - KEPT;
        writer.parts(&c.messages[at..at + sealed], &newest, &ends[..sealed])?;
        newest.drain(..=ends[sealed - 1]);
    }
    if writer.parts.is_empty() {
        return Ok(json(c));
    }
    let earlier = Earlier { newest: newest.len(), parts: writer.parts.iter().map(|k| k.part.clone()).collect() };
    let mut head = serde_json::to_value(Conversation { messages: Messages::new(), ..c.clone() }).expect("plain data always serializes");
    head.as_object_mut().expect("a conversation is an object").remove("messages");
    let mut main = MARK.to_vec();
    main.extend(json(&earlier));
    main.push(b',');
    main.extend_from_slice(&json(&head)[1..]);
    main.pop();
    main.push(b',');
    main.extend_from_slice(NEWEST);
    main.extend(newest);
    main.extend_from_slice(b"]}");
    Ok(main)
}

/// Removes the parts of conversation `id` when it has no main file any more: a delete that was cut in half.
pub(crate) fn sweep(directory: &Path, id: &str) {
    if matches!(directory.join(format!("{id}.json")).try_exists(), Ok(false)) {
        tidy(directory, id, &[]);
    }
}

/// Removes the part files the main file just written does not name. Best effort: one that stays is never read.
pub(crate) fn tidy(directory: &Path, id: &str, named: &[Known]) {
    let folder = directory.join(folder(id));
    if named.is_empty() {
        drop(std::fs::remove_dir_all(folder));
        return;
    }
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        if !named.iter().any(|k| entry.file_name().to_str() == Some(&k.part.file)) {
            drop(std::fs::remove_file(entry.path()));
        }
    }
}

/// A main file with parts, as the JSON of a conversation again: `{` and its fields up to `"messages":[`, the newest
/// messages with the closing `]}`, and what comes between them.
struct Split {
    head: Vec<u8>,
    newest: Vec<u8>,
    parts: Vec<Part>,
}

/// `None` for a conversation in one file.
fn split(mut main: Vec<u8>) -> io::Result<Option<Split>> {
    let Some(rest) = main.strip_prefix(MARK) else { return Ok(None) };
    let mut values = serde_json::Deserializer::from_slice(rest).into_iter::<Earlier>();
    let earlier = values.next().ok_or(io::ErrorKind::InvalidData)??;
    let after = MARK.len() + values.byte_offset() + 1;
    // The names come from a file: only the names Faber makes are opened.
    let ours = |p: &Part| p.file.strip_suffix(".json").is_some_and(|n| n.len() == 32 && n.bytes().all(|b| b.is_ascii_hexdigit()));
    let at = main.len().checked_sub(earlier.newest.saturating_add(2)).ok_or(io::ErrorKind::InvalidData)?;
    if !earlier.parts.iter().all(ours) || !main.get(after..at).is_some_and(|head| head.ends_with(NEWEST)) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let newest = main.split_off(at);
    main.truncate(at - NEWEST.len());
    main.extend_from_slice(ALL);
    main.drain(1..after);
    Ok(Some(Split { head: main, newest, parts: earlier.parts }))
}

/// A conversation's JSON, read as one stream whatever files hold it.
pub(crate) enum Record {
    Whole(File),
    Pieces(VecDeque<Piece>),
}

pub(crate) enum Piece {
    Bytes(Cursor<Vec<u8>>),
    File(io::Take<File>),
}

impl Read for Record {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        let pieces = match self {
            Record::Whole(file) => return file.read(into),
            Record::Pieces(pieces) => pieces,
        };
        while let Some(piece) = pieces.front_mut() {
            let read = match piece {
                Piece::Bytes(bytes) => bytes.read(into)?,
                Piece::File(file) => file.read(into)?,
            };
            if read > 0 || into.is_empty() {
                return Ok(read);
            }
            pieces.pop_front();
        }
        Ok(0)
    }
}

/// Opens a conversation as one JSON stream. `file` opens a path under the conversations folder. With `limit`, only the
/// newest parts that fit in it are read, for a reader that wants recent messages and not all of them.
pub(crate) fn open(id: &str, limit: Option<u64>, file: impl Fn(&Path) -> io::Result<File>) -> io::Result<Record> {
    let name = format!("{id}.json");
    let folder = folder(id);
    again(|| {
        let mut main = file(Path::new(&name))?;
        let mut bytes = Vec::new();
        (&mut main).take(MARK.len() as u64).read_to_end(&mut bytes)?;
        if bytes != MARK {
            main.rewind()?;
            return Ok(Record::Whole(main));
        }
        main.read_to_end(&mut bytes)?;
        let Split { head, newest, parts } = split(bytes)?.ok_or(io::ErrorKind::InvalidData)?;
        let mut left = limit.unwrap_or(u64::MAX).saturating_sub(head.len() as u64 + newest.len() as u64);
        let mut pieces = VecDeque::from([Piece::Bytes(Cursor::new(newest))]);
        for part in parts.iter().rev() {
            if part.bytes > left {
                break;
            }
            left -= part.bytes;
            let mut opened = file(&Path::new(&folder).join(&part.file))?;
            opened.seek(io::SeekFrom::Start(1))?;
            pieces.push_front(Piece::Bytes(Cursor::new(b",".to_vec())));
            pieces.push_front(Piece::File(opened.take(part.bytes.saturating_sub(2))));
        }
        pieces.push_front(Piece::Bytes(Cursor::new(head)));
        Ok(Record::Pieces(pieces))
    })
}

/// A save may replace the main file and remove an old part between opening one and the other: then the new one is read.
fn again<T>(mut read: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let mut left = 3;
    loop {
        match read() {
            Err(e) if e.kind() == io::ErrorKind::NotFound && left > 0 => left -= 1,
            other => return other,
        }
    }
}

fn fault(e: &io::Error) -> Fault {
    if e.kind() == io::ErrorKind::InvalidData { Fault::Corrupt } else { Fault::Read }
}

/// Opens a conversation in the conversations folder `directory`; `None` when there is none.
pub(crate) fn open_in(directory: &Path, id: &str) -> Result<Option<Record>, Fault> {
    match open(id, None, |path| File::open(directory.join(path))) {
        Ok(record) => Ok(Some(record)),
        // A main file without one of its parts is a damaged conversation, not a missing one.
        Err(e) if e.kind() == io::ErrorKind::NotFound && !directory.join(format!("{id}.json")).exists() => Ok(None),
        Err(e) => Err(if e.kind() == io::ErrorKind::NotFound { Fault::Corrupt } else { fault(&e) }),
    }
}

pub(crate) fn text(directory: &Path, id: &str) -> Result<Option<String>, Fault> {
    let Some(mut record) = open_in(directory, id)? else { return Ok(None) };
    let mut text = String::new();
    record.read_to_string(&mut text).map_err(|e| fault(&e))?;
    Ok(Some(text))
}

/// The fields of a saved conversation that `T` wants.
pub(crate) fn parse<T: DeserializeOwned>(directory: &Path, id: &str) -> Result<Option<T>, Fault> {
    let Some(text) = text(directory, id)? else { return Ok(None) };
    serde_json::from_str(&text).map(Some).map_err(|_| Fault::Corrupt)
}

/// A conversation as its main file alone says: every field, but only the newest messages of a long one.
pub(crate) fn main(directory: &Path, id: &str) -> Result<Option<Conversation>, Fault> {
    let bytes = match std::fs::read(directory.join(format!("{id}.json"))) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(fault(&e)),
    };
    alone(bytes).map(|(c, _)| Some(c)).map_err(|_| Fault::Corrupt)
}

fn alone(main: Vec<u8>) -> io::Result<(Conversation, Vec<Part>)> {
    if !main.starts_with(MARK) {
        return Ok((serde_json::from_slice(&main)?, vec![]));
    }
    let Split { mut head, newest, parts } = split(main)?.ok_or(io::ErrorKind::InvalidData)?;
    head.extend(newest);
    Ok((serde_json::from_slice(&head)?, parts))
}

/// A whole conversation and the parts it was read from. The parts are read side by side.
pub(crate) fn load(directory: &Path, id: &str) -> Result<Option<(Conversation, Vec<Known>)>, Fault> {
    let path = directory.join(format!("{id}.json"));
    let loaded = again(|| {
        let (mut c, named) = alone(std::fs::read(&path)?)?;
        if named.is_empty() {
            return Ok((c, vec![]));
        }
        let folder = directory.join(folder(id));
        let read = |part: &Part| -> io::Result<Messages> {
            let messages: Messages = serde_json::from_slice(&std::fs::read(folder.join(&part.file))?)?;
            if messages.len() == part.count { Ok(messages) } else { Err(io::ErrorKind::InvalidData.into()) }
        };
        let readers = std::thread::available_parallelism().map_or(2, |n| (n.get() / 2).clamp(1, 8));
        let each = named.len().div_ceil(readers).max(1);
        let parts = std::thread::scope(|scope| {
            let running: Vec<_> =
                named.chunks(each).map(|chunk| scope.spawn(move || chunk.iter().map(read).collect::<io::Result<Vec<_>>>())).collect();
            running.into_iter().map(|r| r.join().unwrap_or_else(|_| Err(io::ErrorKind::InvalidData.into()))).collect::<io::Result<Vec<_>>>()
        })?;
        let mut all = Messages::new();
        let mut known = Vec::with_capacity(named.len());
        for (part, messages) in named.into_iter().zip(parts.into_iter().flatten()) {
            known.push(Known::new(part, &messages));
            all.extend(messages.iter_shared());
        }
        all.extend(c.messages.iter_shared());
        c.messages = all;
        Ok((c, known))
    });
    match loaded {
        Ok(loaded) => Ok(Some(loaded)),
        Err(e) if e.kind() == io::ErrorKind::NotFound && !path.exists() => Ok(None),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Err(Fault::Corrupt),
        // serde_json reports a wrong value as invalid data and a cut file as an early end.
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => Err(Fault::Corrupt),
        Err(e) => Err(fault(&e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Role;
    use crate::store::Store;
    use std::collections::BTreeSet;

    fn long(messages: usize) -> Conversation {
        let mut c: Conversation = serde_json::from_str(include_str!("../../tests/fixtures/conversation-export.json")).unwrap();
        c.id = "long".into();
        c.messages =
            (0..messages).map(|n| Message::new(format!("m{n}"), Role::User, format!("{n} {}", "é".repeat(500_000)), n as u64)).collect();
        c
    }

    fn parts(root: &Path) -> BTreeSet<String> {
        let folder = root.join("conversations/long.parts");
        std::fs::read_dir(folder).into_iter().flatten().flatten().map(|e| e.file_name().into_string().unwrap()).collect()
    }

    #[test]
    fn a_long_conversation_keeps_its_earlier_messages_in_parts_and_reads_back_whole() {
        let root = tempfile::tempdir().unwrap();
        let mut c = long(12);
        Store::new(root.path()).save_checked(&c).unwrap();
        let directory = root.path().join("conversations");
        assert!(
            std::fs::metadata(directory.join("long.json")).unwrap().len() < SPLIT as u64,
            "the main file holds only the newest messages"
        );
        assert!(parts(root.path()).len() > 1);
        // Another start of Faber: nothing in memory.
        let store = Store::new(root.path());
        assert_eq!(store.get("long").unwrap(), c);
        let together: serde_json::Value = serde_json::from_str(&text(&directory, "long").unwrap().unwrap()).unwrap();
        assert_eq!(together, serde_json::to_value(&c).unwrap(), "read as one, the files are the JSON a single file would hold");
        let tail = store.history_tail("long", 5).unwrap();
        assert_eq!((tail.count, tail.messages.first().map(|m| m.id.as_str())), (12, Some("m7")));
        assert_eq!(store.mentioning("m3"), ["long"]);
        c.messages.truncate(1);
        store.save_checked(&c).unwrap();
        assert!(!directory.join("long.parts").exists(), "a short conversation is one file again");
        assert_eq!(Store::new(root.path()).get("long").unwrap(), c);
    }

    #[test]
    fn a_save_writes_only_the_parts_whose_messages_changed() {
        let root = tempfile::tempdir().unwrap();
        Store::new(root.path()).save_checked(&long(12)).unwrap();
        let store = Store::new(root.path());
        let mut c = store.get("long").unwrap();
        let before = parts(root.path());
        c.messages.last_mut().unwrap().text = "changed".into();
        c.messages.push(Message::new("new".into(), Role::User, "short".into(), 99));
        store.save_checked(&c).unwrap();
        assert_eq!(parts(root.path()), before, "earlier messages are not written again");
        c.messages.find_mut(|m| m.id == "m0").unwrap().text = "edited".into();
        // A reading by someone else does not make the next save forget which parts are current.
        store.get("long").unwrap();
        store.save_checked(&c).unwrap();
        let after = parts(root.path());
        assert_eq!(
            (after.len(), after.intersection(&before).count()),
            (before.len(), before.len() - 1),
            "one part was replaced and none left over"
        );
        assert_eq!(Store::new(root.path()).get("long").unwrap(), c);
        c.messages.remove(0);
        store.save_checked(&c).unwrap();
        assert_eq!(Store::new(root.path()).get("long").unwrap(), c);
        store.remove_checked("long").unwrap();
        assert!(!root.path().join("conversations/long.parts").exists());
        assert!(store.get("long").is_none());
    }

    #[test]
    fn a_lost_part_is_a_damaged_conversation_and_a_strange_name_is_never_opened() {
        let root = tempfile::tempdir().unwrap();
        Store::new(root.path()).save_checked(&long(12)).unwrap();
        let directory = root.path().join("conversations");
        let name = parts(root.path()).into_iter().next().unwrap();
        std::fs::rename(directory.join("long.parts").join(&name), root.path().join("kept.json")).unwrap();
        assert!(matches!(load(&directory, "long"), Err(Fault::Corrupt)));
        assert!(matches!(open_in(&directory, "long"), Err(Fault::Corrupt)));
        let store = Store::new(root.path());
        // One failed read may be a file being written: the second says it is damaged.
        store.list();
        assert_eq!(store.list()[0].reason.as_deref(), Some("reason.conversation_damaged"));
        let main = std::fs::read_to_string(directory.join("long.json")).unwrap().replace(&name, "../../kept.json");
        std::fs::write(directory.join("long.json"), main).unwrap();
        assert!(matches!(load(&directory, "long"), Err(Fault::Corrupt)));
    }

    #[test]
    fn a_save_that_fails_leaves_the_conversation_as_it_was() {
        struct NoMain;
        impl Disk for NoMain {
            fn write(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
                crate::store::RealDisk.write(path, bytes)
            }
            fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
                if to.ends_with("long.json") { Err(io::ErrorKind::StorageFull.into()) } else { crate::store::RealDisk.rename(from, to) }
            }
        }
        let root = tempfile::tempdir().unwrap();
        let c = long(12);
        Store::new(root.path()).save_checked(&c).unwrap();
        let store = Store::with_disk(root.path(), std::sync::Arc::new(NoMain));
        let mut changed = store.get("long").unwrap();
        changed.messages.find_mut(|m| m.id == "m0").unwrap().text = "edited".into();
        assert_eq!(store.save_checked(&changed), Err(Fault::DiskFull));
        assert_eq!(Store::new(root.path()).get("long").unwrap(), c);
        let named = |root: &Path| std::fs::read_to_string(root.join("conversations/long.json")).unwrap();
        for _ in 0..3 {
            assert_eq!(store.save_checked(&changed), Err(Fault::DiskFull));
        }
        assert!(parts(root.path()).iter().all(|p| named(root.path()).contains(p.as_str())), "tries that fail pile nothing up");
        // The next one that works writes the edit and leaves nothing behind.
        let store = Store::new(root.path());
        store.save_checked(&changed).unwrap();
        assert_eq!(Store::new(root.path()).get("long").unwrap(), changed);
        assert!(parts(root.path()).iter().all(|p| named(root.path()).contains(p.as_str())));
    }

    /// A Faber from before the parts must not take the newest messages for the whole conversation and save them.
    #[test]
    fn an_older_faber_reads_a_long_conversation_as_damaged() {
        let root = tempfile::tempdir().unwrap();
        Store::new(root.path()).save_checked(&long(12)).unwrap();
        let file = root.path().join("conversations/long.json");
        let main = std::fs::read(&file).unwrap();
        assert!(serde_json::from_slice::<Conversation>(&main).is_err(), "it reads the file as one conversation");
        // The same file written again by someone else's editor is damaged too, never a short conversation.
        let value: serde_json::Value = serde_json::from_slice(&main).unwrap();
        std::fs::write(&file, serde_json::to_vec_pretty(&value).unwrap()).unwrap();
        assert!(Store::new(root.path()).get("long").is_none());
        assert!(!parts(root.path()).is_empty());
    }

    #[test]
    fn search_and_usage_see_the_earlier_messages() {
        let root = tempfile::tempdir().unwrap();
        let mut c = long(12);
        c.area = crate::model::Area::Chat;
        c.messages[1].text.insert_str(0, "marsupial ");
        c.messages[2].role = Role::Assistant;
        c.messages[2].input_tokens = Some(7);
        let store = Store::new(root.path());
        store.save_checked(&c).unwrap();
        let hits = store.search().query("marsupial", c.area).unwrap().hits;
        assert_eq!(hits.iter().map(|h| h.message_index).collect::<Vec<_>>(), [1]);
        use crate::usage_history::{Meter, Window};
        let mut meter = Meter::new(Window::Days7, 100, None);
        Store::new(root.path()).usage_input(0, None).collect(&mut meter, vec![]);
        assert_eq!(meter.finish().total.input_tokens, 7);
    }

    #[test]
    fn parts_without_their_conversation_are_removed_at_the_start() {
        let root = tempfile::tempdir().unwrap();
        Store::new(root.path()).save_checked(&long(12)).unwrap();
        Store::new(root.path()).start_scan();
        assert!(!parts(root.path()).is_empty());
        std::fs::remove_file(root.path().join("conversations/long.json")).unwrap();
        Store::new(root.path()).start_scan();
        assert!(!root.path().join("conversations/long.parts").exists());
    }
}
