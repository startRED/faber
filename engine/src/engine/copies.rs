//! A project conversation's own copy (R201, `crate::project::copy`): made before its first turn starts and used as
//! the agent's folder from then on, removed with the conversation, and retired in an idle sweep when its work is merged.
//! Git runs outside the engine's lock, since a checkout can take seconds; the lock only reads what to do and records it.
use super::*;
use crate::project::copy::{self, WorkCopy};
use crate::project::git::{Executor, same_path};

/// Opens a git runner. The shell gives the real one; without one (tests, a PC without git) every project conversation
/// works in the project folder, as before copies.
pub type GitRunner = Arc<dyn Fn() -> Option<Box<dyn Executor + Send>> + Send + Sync>;

/// A copy made for conversation `.0`, not yet recorded on it.
type Made = Option<(String, WorkCopy)>;

/// What a deleted conversation would take that exists nowhere else: what the question before the delete says, and then what the
/// person's yes counts for.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Loss {
    /// A few of the files only its copy has.
    pub files: Vec<String>,
    /// Work on the project would go too (changes, commits, an agent still at it), not only files git ignores.
    pub changes: bool,
    /// A few of the files made or changed in its private folder. A chat moved to a project can lose these and a copy at once.
    pub made: Vec<String>,
    /// Its private folder could not be read, so nobody can say what is in it.
    pub unread: bool,
}

impl Loss {
    /// What a yes to nothing in particular answers for.
    pub fn everything() -> Loss {
        Loss { changes: true, unread: true, ..Loss::default() }
    }

    fn of_copy(&self) -> bool {
        self.changes || !self.files.is_empty()
    }

    fn of_folder(&self) -> bool {
        self.unread || !self.made.is_empty()
    }

    /// Whether a yes to this one answers for `now` too. The question gives names as examples of all the files in one place, so
    /// it answers for that place; a place it did not speak of, or changes where it only spoke of ignored files, is news.
    fn covers(&self, now: &Loss) -> bool {
        (self.changes || !now.changes) && (self.of_copy() || !now.of_copy()) && (self.of_folder() || !now.of_folder())
    }
}

/// Why a conversation was not deleted: the error key and, for `error.copy.unsaved` and `error.chat.hasFiles`, what would go
/// with it.
#[derive(Debug, PartialEq, Eq)]
pub struct RemoveRefused {
    pub key: String,
    pub loss: Loss,
}

impl From<String> for RemoveRefused {
    fn from(key: String) -> Self {
        RemoveRefused { key, loss: Loss::default() }
    }
}

/// How many files the question before a delete names from each place.
const NAMED: usize = 3;

/// What a conversation made or changed in its private folder.
#[derive(Default)]
pub(super) struct MadeThere {
    /// The name the person is told, a folder's ending in `/` as git writes one, and where it is.
    things: Vec<(String, PathBuf)>,
    /// A part of the folder that has no name to give could not be read.
    unread: bool,
    folder: PathBuf,
}

impl MadeThere {
    /// What Show files selects in the file manager.
    pub(super) fn first(self) -> Option<PathBuf> {
        self.things.into_iter().next().map(|(_, path)| path).or(self.unread.then_some(self.folder))
    }
}

/// Whether `name` is in what tools install or cache, which tells nobody what a conversation made.
fn installed(name: &str) -> bool {
    name.split('/').any(|part| part.starts_with('.') || matches!(part, "node_modules" | "venv" | "env" | "__pycache__" | "target"))
}

/// Whether `path`, the file `name` of a chat's `attachments`, is still what Faber wrote there: what the person attached, or a file
/// of the chat's group (`groups` keeps the originals). One that cannot be vouched for is not, so the delete asks.
fn as_attached(conv: &Conversation, groups: &Path, name: &str, path: &Path) -> bool {
    let Some(now) = FileMark::of(path) else { return false };
    if let Some(left) = conv.attached.get(name) {
        return *left == now;
    }
    // A record from before Faber kept marks: only a group's file still has its original. When an attached one was written says
    // nothing, since a version attaches again, with its own message, what the AI had changed.
    let original = name.split_once('/').and_then(|(group, file)| group.strip_prefix("group-").zip(file.strip_suffix(".txt")));
    original.is_some_and(|(group, file)| copy::same_file(path, &groups.join(group).join(file)))
}

/// What was made or changed in `folder`, a chat's private folder: all but Faber's own folder and the files still as they were
/// attached. The files its answers showed come first, the newest answer's before, then the rest, and last what tools install:
/// a `.venv` must not hide the report. What cannot be read counts, since nothing is deleted on a guess.
fn made_in(folder: PathBuf, conv: Option<&Conversation>, groups: &Path) -> MadeThere {
    fn holds(entry: std::io::Result<std::fs::DirEntry>) -> bool {
        let Ok(entry) = entry else { return true };
        !entry.file_type().is_ok_and(|kind| kind.is_dir()) || std::fs::read_dir(entry.path()).map_or(true, |mut entries| entries.any(holds))
    }
    let (mut found, mut unread) = (vec![], false);
    let mut dirs = vec![(String::new(), folder.clone())];
    while let Some((inside, dir)) = dirs.pop() {
        let entries = match std::fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) => {
                unread |= error.kind() != std::io::ErrorKind::NotFound;
                continue;
            }
        };
        for entry in entries {
            let Ok(entry) = entry else {
                unread = true;
                continue;
            };
            let (name, path) = (format!("{inside}{}", entry.file_name().to_string_lossy()), entry.path());
            let attached = name.strip_prefix("attachments/");
            if name == ".faber" || attached.zip(conv).is_some_and(|(name, conv)| as_attached(conv, groups, name, &path)) {
                continue;
            }
            let is_folder = entry.file_type().is_ok_and(|kind| kind.is_dir());
            if is_folder && (name == "attachments" || attached.is_some_and(|name| name.starts_with("group-") && !name.contains('/'))) {
                dirs.push((format!("{name}/"), path));
            } else if holds(Ok(entry)) {
                found.push((if is_folder { name + "/" } else { name }, path));
            }
        }
    }
    let holder = |card: &str, name: &str| card == name || name.ends_with('/') && card.starts_with(name);
    let mut things: Vec<(String, PathBuf)> = vec![];
    for card in conv.iter().flat_map(|conv| conv.messages.iter().rev()).flat_map(|m| m.files.iter().flatten()) {
        let new = !installed(&card.path) && !things.iter().any(|(name, _)| *name == card.path);
        if things.len() < NAMED && new && found.iter().any(|(name, _)| holder(&card.path, name)) {
            let path = inside_folder(&folder, &card.path).filter(|path| path.is_file());
            things.extend(path.map(|path| (card.path.clone(), path)));
        }
    }
    found.retain(|(name, _)| !things.iter().any(|(card, _)| holder(card, name)));
    found.sort_by_cached_key(|(name, _)| (installed(name), name.clone()));
    things.append(&mut found);
    MadeThere { things, unread, folder }
}

/// A private folder set aside to be deleted. A folder a program held cannot be renamed: a file of that name beside it says it is
/// to go. A start finishes the ones a closed Faber left ([`finish_deleting`]).
const DELETING: &str = "removing";

/// Deletes the private folder of a conversation that is gone. It is renamed at once and emptied on a thread of its own, since
/// thousands of files take seconds and the caller holds the engine's lock.
pub(super) fn delete_folder(folder: PathBuf) {
    let aside = folder.with_extension(DELETING);
    match std::fs::rename(&folder, &aside) {
        Ok(()) => clear(aside, None),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        // A CLI just closed can still stand in it, or the person has one of its files open.
        Err(_) => {
            let _ = std::fs::write(&aside, "");
            clear(folder, Some(aside));
        }
    }
}

/// Finishes at a start the deletions a closed Faber cut in `chats`, the folder of the private folders. A note answers only for a
/// conversation whose record is gone from the disk: one there again (a restored backup), even locked or damaged, keeps its folder
/// and drops the note, so no later start can act on it.
pub(super) fn finish_deleting(chats: &Path, store: &crate::store::Store) {
    let entries = std::fs::read_dir(chats).into_iter().flatten().flatten().map(|entry| entry.path());
    for path in entries.filter(|path| path.extension().is_some_and(|end| end == DELETING)) {
        if path.is_dir() {
            clear(path, None);
            continue;
        }
        let folder = path.with_extension("");
        let id = folder.file_name().and_then(|name| name.to_str()).filter(|id| crate::model::valid_id(id));
        match id.map(|id| store.recorded(id)) {
            Some(Ok(false)) => clear(folder, Some(path)),
            Some(Ok(true)) => drop(std::fs::remove_file(path)),
            // Not a note of Faber's, or the disk does not say: a later start asks again.
            None | Some(Err(_)) => {}
        }
    }
}

/// Empties and removes `folder`, trying again while a program holds it, and then the `note` that said it was to go. The person
/// can go on working in that program after their yes, so a folder with a file saved since the note stays and only the note goes.
fn clear(folder: PathBuf, note: Option<PathBuf>) {
    std::thread::spawn(move || {
        for _ in 0..10 {
            let stays = note.as_ref().is_some_and(|note| !unchanged_since(&folder, note));
            let done = if stays { Ok(()) } else { std::fs::remove_dir_all(&folder) };
            match done {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => std::thread::sleep(Duration::from_millis(500)),
                _ => {
                    let _ = note.map(std::fs::remove_file);
                    return;
                }
            }
        }
    });
}

/// Whether no file in `folder` was written or put there after `note` was. What cannot be read may have been.
fn unchanged_since(folder: &Path, note: &Path) -> bool {
    fn older(path: &Path, note: std::time::SystemTime) -> std::io::Result<bool> {
        // Asked of the file itself: a folder's listing on Windows can still give the time from before an open file was written.
        let meta = match path.symlink_metadata() {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(true),
            meta => meta?,
        };
        if !meta.is_dir() {
            // A file copied in keeps the time it was written, not the time it was made, which some disks do not have.
            return Ok(meta.modified()? <= note && meta.created().map_or(true, |made| made <= note));
        }
        for entry in std::fs::read_dir(path)? {
            if !older(&entry?.path(), note)? {
                return Ok(false);
            }
        }
        Ok(true)
    }
    note.metadata().and_then(|meta| meta.modified()).and_then(|note| older(folder, note)).unwrap_or(false)
}

/// Copies a chat's private folder for its new version: all of it or an error, so no version opens with files missing. Faber's
/// own folder, git's, links and files the AI may not read stay behind, and so does a file that went while it was copied.
fn copy_folder(from: &Path, to: &Path) -> std::io::Result<()> {
    let gone = |path: &Path, error| if path.symlink_metadata().is_err() { Ok(()) } else { Err(error) };
    std::fs::create_dir_all(to)?;
    let entries = match std::fs::read_dir(from) {
        Ok(entries) => entries,
        Err(error) => return gone(from, error),
    };
    for entry in entries {
        let entry = entry?;
        let (name, kind) = (entry.file_name(), entry.file_type()?);
        if name == ".faber"
            || name == ".git"
            || kind.is_symlink()
            || !crate::permissions::allows(from, "Read", &serde_json::json!({ "file_path": name.to_string_lossy() }))
        {
            continue;
        }
        let target = to.join(&name);
        if kind.is_dir() {
            copy_folder(&entry.path(), &target)?;
        } else if let Err(error) = std::fs::copy(entry.path(), target) {
            gone(&entry.path(), error)?;
        }
    }
    Ok(())
}

struct Sweep(Weak<super::slow_lock::Timed<Core>>);
impl Drop for Sweep {
    fn drop(&mut self) {
        if let Some(core) = self.0.upgrade() {
            core.lock().unwrap_or_else(|e| e.into_inner()).copy_sweeps.finish();
        }
    }
}

enum SweepAction {
    Stop,
    Skip,
    Busy,
    Kept,
    Retire(copy::Retirement),
}

/// How many stopped copies of one project keep their build folders for [`copy::BUILD_KEEP`]: the ones used most recently.
const KEEP_BUILT: usize = 2;
/// How long any other stopped copy keeps them, and every stopped copy on a drive under seeding's free-space floor.
const PRESSED_WAIT: Duration = Duration::from_secs(60 * 60);

/// A copy the sweep kept, stopped and with unmerged work, whose build folders may go.
struct Stopped {
    data: PathBuf,
    id: String,
    record: WorkCopy,
    mark: (usize, u64),
    age: Duration,
}

/// How long each stopped copy keeps its build folders, for copies given from the most recently used, each with its
/// project's folder and whether its drive has seeding's free room: [`copy::BUILD_KEEP`] for the first [`KEEP_BUILT`] of
/// each project on a drive with room, [`PRESSED_WAIT`] for the rest.
fn build_waits<'a>(stopped: impl IntoIterator<Item = (&'a str, bool)>) -> Vec<Duration> {
    let mut built: Vec<(String, usize)> = vec![];
    stopped
        .into_iter()
        .map(|(root, room)| {
            // One project however its folder is spelled: Windows ignores case and takes either slash.
            let project = if cfg!(windows) { root.to_lowercase().replace('\\', "/") } else { root.to_string() };
            let at = built.iter().position(|(seen, _)| *seen == project).unwrap_or_else(|| {
                built.push((project, 0));
                built.len() - 1
            });
            built[at].1 += 1;
            if built[at].1 <= KEEP_BUILT && room { copy::BUILD_KEEP } else { PRESSED_WAIT }
        })
        .collect()
}

/// What the sweep knows of conversation `id`'s copy in the storage folder `data`: its record, whether anything works in
/// it, and its activity mark. Every writer in the copy counts, including ones outside the conversation's main session.
fn sweep_state(c: &mut Core, id: &str, data: &Path) -> Option<(WorkCopy, bool, (usize, u64))> {
    let (record, busy, mark) = c.copy_state(id)?;
    if c.copy_storage(id, &record).as_deref() != Some(data) {
        return None;
    }
    let busy = busy
        || c.live.contains_key(id)
        || !c.session_idle(id)
        || c.rewind_blocked(id)
        // A closed session's final rewind scan still reads this folder.
        || c.rewind_sealing_in(Path::new(&record.path))
        || c.app_active(id, Path::new(&record.path))
        // The person's own shell may stand in the copy.
        || c.terminals.is_open(id)
        || c.asking.values().any(|a| a.conversation() == id)
        || c.verifier.as_ref().is_some_and(|verifier| verifier.active_in(Path::new(&record.path)));
    Some((record, busy, mark))
}

#[derive(Default)]
struct SweepCounts {
    retired: usize,
    kept_unmerged: usize,
    kept_busy: usize,
}

impl SweepCounts {
    fn log(self) {
        eprintln!(
            "faber: copy sweep retired {}, kept {} without a confirmed merge, kept {} busy",
            self.retired, self.kept_unmerged, self.kept_busy
        );
    }
}

/// A first message waiting for its copy: its reply, and what starts the answer once the copy is attached.
pub(super) struct Held {
    pub(super) reply: String,
    pub(super) tail: Option<Tail>,
}

/// The turn `Core::dispatch` was asked to start while the copy was pending.
pub(super) struct Tail {
    pub(super) pick: Pick,
    pub(super) text: String,
    pub(super) images: Vec<Image>,
    pub(super) by_hand: bool,
}

/// What making a copy needs, read under the lock.
pub(super) struct Plan {
    run: GitRunner,
    folder: PathBuf,
    data: PathBuf,
    profile: PathBuf,
    id: String,
    branch: String,
    from: Option<String>,
    /// The commit the copy starts at (a standing goal's crashed build), when it is not the head.
    at: Option<String>,
    /// The copy is a plan step's: the commit it starts at is read once it is made, for the step to record.
    step: bool,
}

impl Engine {
    pub fn set_git(&self, run: GitRunner) {
        let missing = run().is_none();
        self.with(|c| {
            c.git = Some(run);
            c.git_missing = missing;
        });
    }

    pub(super) fn refresh_git(&self) {
        crate::project::git::Process::refresh();
        let run = self.with(|c| c.git.clone());
        let missing = run.is_some_and(|run| run().is_none());
        self.with(|c| {
            if c.git_missing != missing {
                c.git_missing = missing;
                c.list_changed();
            }
        });
    }

    pub(super) fn make_copy(plan: Option<Plan>) -> Result<Made, String> {
        let Some(plan) = plan else { return Ok(None) };
        if !storage_available(&plan.profile, &plan.data) {
            return Err("error.storage.unreachable".into());
        }
        let Some(mut exec) = (plan.run)() else { return Ok(None) };
        let fresh = std::fs::symlink_metadata(copy::home(&plan.data).join(&plan.id)).is_err();
        let made = copy::make(&mut *exec, &plan.folder, &plan.data, &plan.id, &plan.branch, plan.from.as_deref(), plan.at.as_deref())
            .map_err(str::to_string)?;
        if fresh && let Some(copy) = &made {
            seed_build_folders(&plan.data, &plan.id, copy);
        }
        Ok(made.map(|c| (plan.id, c)))
    }

    /// Sends a message. A project conversation's copy is made after the message is recorded, away from the lock, and the
    /// answer starts once it is there (`Core::hold_for_copy`), so the screen never waits for git.
    pub fn send(&self, req: SendRequest) -> Result<String, String> {
        self.with(|c| {
            let kept = c.kept_kind(&req);
            let sent = c.send(req, None);
            if let (Ok(_), Some(kind)) = (&sent, kept) {
                c.learn_kept(&kind);
            }
            sent
        })
    }

    /// "Forget what Auto learned": every nudge Auto took from the answers this person redid or kept, here and on disk. The error
    /// key says the file could not be written: what is in memory is forgotten, but the next start would load the old file.
    pub fn forget_auto_learned(&self) -> Result<(), String> {
        self.with(|c| c.forget_learned()).map_err(|_| "error.autoLearned.forget".to_string())
    }

    /// Edits a message or redoes an answer as a new conversation; in a project it gets a copy of its own, from the
    /// source's branch when the source has one.
    pub fn branch(&self, req: BranchRequest) -> Result<String, String> {
        self.branch_as(req, false)
    }

    /// "Branch from here" on an answer (parity T7): a new conversation with every message up to it, where nothing is sent
    /// until the person writes.
    pub fn branch_here(&self, conversation_id: &str, message_id: &str) -> Result<String, String> {
        let title = self.with(|c| c.load(conversation_id).map(|c| c.title.clone())).ok_or("error.messageGone")?;
        let choice = Choice { vendor: "auto".into(), model: None, effort: None };
        self.branch_as(BranchRequest { conversation_id: conversation_id.into(), message_id: message_id.into(), text: title, choice }, true)
    }

    fn branch_as(&self, req: BranchRequest, here: bool) -> Result<String, String> {
        self.branch_with(req, here, copy_folder)
    }

    /// `branch_as`, with the private folder copied by `copy_files`. A chat's folder can hold thousands of files and a
    /// project's copy is git's work, so both are made with the engine free; the lock only plans them and records the result.
    fn branch_with(
        &self,
        req: BranchRequest,
        here: bool,
        copy_files: impl FnOnce(&Path, &Path) -> std::io::Result<()>,
    ) -> Result<String, String> {
        let (id, plan, folder) = self.with(|c| {
            let plan = c.copy_plan_branch(&req);
            let id = plan.as_ref().map_or_else(new_id, |plan| plan.id.clone());
            if plan.is_some() {
                c.copying.insert(id.clone(), Held { reply: String::new(), tail: None });
            }
            let folder = c.folder_to_branch(&req).map(|from| (from, c.scratch_of(&id)));
            (id, plan, folder)
        });
        let copied = folder.as_ref().map_or(Ok(()), |(from, to)| copy_files(from, to));
        let made = copied.map_err(|_| "error.chat.copyFailed".to_string()).and_then(|()| Self::make_copy(plan));
        let (result, stray, kept) = self.with(|c| {
            c.copying.remove(&id);
            let (result, made) = match made {
                Ok(made) => (c.branch(req, Some((id.clone(), made.as_ref().map(|(_, copy)| copy.clone()))), here), made),
                Err(error) => (Err(error), None),
            };
            // A branch refused before its conversation existed leaves its copy and its folder behind.
            let kept = c.convs.contains_key(&id);
            (result, made.filter(|_| !kept), kept)
        });
        self.drop_copy(stray);
        if let Some((_, to)) = folder.filter(|_| !kept) {
            let _ = std::fs::remove_dir_all(to);
        }
        result
    }

    /// Deletes a conversation; see [`Engine::remove_naming`]. `discard` answers for everything.
    pub fn remove_with(&self, id: &str, discard: bool) -> Result<(), String> {
        let agreed = if discard { Loss::everything() } else { Loss::default() };
        self.remove_naming(id, &agreed).map_err(|refused| refused.key)
    }

    /// Deletes a conversation. What exists nowhere else is never deleted unsaid: the answer says all that would be lost, the
    /// screen asks the person, and their yes comes back as `agreed`, what the question said. A loss it did not speak of asks again.
    ///
    /// `error.copy.unsaved`: its copy holds changes not committed, files git ignores or commits no other branch has. An agent
    /// still at work there may write more after any look, so its copy counts as unsaved too. `error.chat.hasFiles`: only its
    /// private folder holds files made or changed there; what is still as the person attached it and Faber's own folder do not count.
    pub fn remove_naming(&self, id: &str, agreed: &Loss) -> Result<(), RemoveRefused> {
        let found = self.with_rewind_delete(id, |c| Ok::<_, String>(c.copy_state(id).map(|state| (state, c.git.clone()))))?;
        let mut loss = Loss::default();
        if found.is_some() && agreed.changes {
            // A yes to changes answers for the whole copy, so git is not asked again; a new question still says it.
            (loss.changes, loss.files) = (true, agreed.files.clone());
        } else if let Some(((copy, busy, _), run)) = &found {
            let mut exec = run.as_ref().and_then(|run| run());
            let had = exec.is_some();
            let found = exec.as_mut().map(|exec| copy::unsaved(&mut **exec, copy));
            let lost = found.as_ref().is_none_or(copy::Unsaved::any);
            // One line for whoever reads the log: which look kept the copy (a person only sees "Delete it all?").
            eprintln!("faber: deleting {id} asks first (at work: {busy}, git answered: {had}, work found nowhere else: {lost})");
            if *busy || lost {
                loss.changes = *busy || found.as_ref().is_none_or(copy::Unsaved::work);
                loss.files = found.map(|found| found.names(NAMED)).unwrap_or_default();
            }
        }
        let refused = self.with_rewind_delete(id, |c| {
            // A message sent while git looked may have started the agent again, or given the conversation its copy: then the
            // look no longer holds, and it asks.
            loss.changes |= match (&found, c.copy_state(id)) {
                (Some(((_, _, seen), _)), Some((_, busy, now))) => busy || now != *seen,
                (seen, now) => seen.is_none() && now.is_some(),
            };
            // Looked at last, with the lock the deletion needs: a file made meanwhile counts.
            let made = c.made_by(id, NAMED);
            loss.unread = made.unread;
            loss.made = made.things.into_iter().map(|(name, _)| name).collect();
            if !agreed.covers(&loss) {
                let key = if loss.of_copy() { "error.copy.unsaved" } else { "error.chat.hasFiles" };
                return Ok(Some(RemoveRefused { key: key.into(), loss: loss.clone() }));
            }
            c.remove(id)?;
            Ok::<_, String>(None)
        })?;
        if let Some(refused) = refused {
            return Err(refused);
        }
        self.drop_copy(found.map(|((copy, ..), _)| (id.to_string(), copy)));
        Ok(())
    }

    /// Removes a copy away from the lock. The conversation's CLI has just been closed and may still hold its files for a
    /// moment, so it tries again a few times.
    pub(super) fn drop_copy(&self, made: Made) {
        let Some((id, copy)) = made else { return };
        let Some((run, data)) = self
            .with(|c| {
                let data = c.copy_storage(&id, &copy)?;
                c.copy_storage_available(&data).then(|| (c.git.clone(), data))
            })
            .and_then(|(run, data)| Some((run?, data)))
        else {
            return;
        };
        std::thread::spawn(move || {
            let Some(mut exec) = run() else { return };
            for attempt in 0..10 {
                match copy::remove(&mut *exec, &data, &id, &copy) {
                    Ok(()) => return,
                    Err(_) if attempt < 9 => std::thread::sleep(Duration::from_millis(500)),
                    Err(reason) => eprintln!("faber: a conversation's copy stays ({reason})"),
                }
            }
        });
    }

    /// Run at start and idle turn boundaries, away from the lock: a deleted conversation's copy goes, and so does the copy of a
    /// conversation that is idle, clean and merged into the person's branch. That conversation keeps its record, and its
    /// next message makes the copy again in the same folder, so its CLI session resumes.
    pub fn sweep_copies(&self) {
        if self.with(Core::start_copy_sweep) {
            // Background thread priority must never leak into Tokio's reusable blocking pool.
            std::thread::scope(|scope| {
                let result = std::thread::Builder::new().name("project-storage".into()).spawn_scoped(scope, || {
                    let _runtime = self.runtime.enter();
                    self.sweep_project_storage().log();
                });
                if let Ok(worker) = result {
                    let _ = worker.join();
                } else {
                    self.with(|c| c.copy_sweeps.finish());
                }
            });
        }
    }

    fn sweep_project_storage(&self) -> SweepCounts {
        let _finish = Sweep(Arc::downgrade(&self.core));
        let mut counts = SweepCounts::default();
        // Linux has no background class here yet: the sweep keeps its normal priority there.
        #[cfg(any(windows, target_os = "macos"))]
        let _background = faber_winproc::background_thread();
        let Some((run, profile, roots)) = self.with(|c| c.git.clone().map(|run| (run, c.opts.data_dir.clone(), c.storage_roots.clone())))
        else {
            return counts;
        };
        let Some(mut exec) = run() else { return counts };
        if !self.with(|c| c.copy_sweep_allowed()) {
            return counts;
        }
        let roots = std::iter::once(profile.clone())
            .chain(roots.into_iter().map(|root| (*root).clone()))
            .filter(|root| storage_available(&profile, root));
        let mut stopped = vec![];
        for (data, id) in roots
            .inspect(|root| crate::project::seed::sweep_leftovers(root))
            .flat_map(|root| copy::found(&root, || self.with(|c| c.copy_sweep_allowed())).into_iter().map(move |id| (root.clone(), id)))
        {
            if !self.with(|c| c.copy_sweep_allowed()) {
                break;
            }
            // A copy whose build folders are being copied in stays as it is until that ends.
            if crate::project::seed::seeding(&copy::home(&data).join(&id)) {
                continue;
            }
            let saved = profile.join("conversations").join(format!("{id}.json"));
            let known = |c: &Core| c.copying.contains_key(&id) || c.convs.contains_key(&id) || saved.exists();
            if !self.with(|c| known(c)) {
                // A conversation is deleted only once its copy is saved or the person said so: what is left is removed.
                // One a program still used was left half removed, and only Faber's own note says whose it was: a folder with
                // neither that note nor a repository could be anybody's, and stays.
                if let Some(orphan) = copy::accepted(&data, &id).or_else(|| copy::orphan(&mut *exec, &data, &id))
                    && self.with(|c| c.copy_sweep_allowed() && !known(c))
                {
                    let _ = copy::remove(&mut *exec, &data, &id, &orphan);
                }
                continue;
            }
            let state = |c: &mut Core| sweep_state(c, &id, &data);
            let Some((record, busy, mark)) = self.with(state) else { continue };
            if busy {
                counts.kept_busy += 1;
                continue;
            }
            let merged = copy::merged(&mut *exec, &record);
            let unchanged = |current: &(WorkCopy, bool, (usize, u64))| !current.1 && current.2 == mark && current.0 == record;
            // Recheck and register the rename in the same lock that admits new sends.
            let action = self.with(|c| {
                if !c.copy_sweep_allowed() {
                    SweepAction::Stop
                } else {
                    match state(c) {
                        None => SweepAction::Skip,
                        Some(current) if !unchanged(&current) => SweepAction::Busy,
                        Some(_) if merged => copy::set_aside(&data, &id, &record).map_or(SweepAction::Busy, SweepAction::Retire),
                        Some(_) => SweepAction::Kept,
                    }
                }
            });
            match action {
                SweepAction::Stop => break,
                SweepAction::Skip => continue,
                SweepAction::Busy => {
                    counts.kept_busy += 1;
                    continue;
                }
                SweepAction::Kept => counts.kept_unmerged += 1,
                SweepAction::Retire(retirement) => {
                    if retirement.finish(&mut *exec, &record).is_ok() {
                        counts.retired += 1;
                    } else {
                        counts.kept_busy += 1;
                    }
                    continue;
                }
            }
            if mark.1 != 0 {
                let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
                let age = now.saturating_sub(Duration::from_millis(mark.1));
                stopped.push(Stopped { data, id, record, mark, age });
            }
        }
        // The build folders of stopped copies: the project's most recently used ones keep theirs for a week, the rest
        // and every one on a drive short of room give them up after an hour (R600).
        stopped.sort_by_key(|s| s.age);
        let free = |path: &Path| faber_winproc::rewind::Root::open(path).ok()?.available_space().ok();
        let floor = crate::project::seed::limits().keep_free;
        let waits = build_waits(stopped.iter().map(|s| (s.record.root.as_str(), free(&s.data).is_some_and(|room| room >= floor))));
        for (s, wait) in stopped.into_iter().zip(waits) {
            if !self.with(|c| c.copy_sweep_allowed()) {
                break;
            }
            let unchanged = |current: &(WorkCopy, bool, (usize, u64))| !current.1 && current.2 == s.mark && current.0 == s.record;
            copy::cleanup_after(&mut *exec, &s.data, &s.id, &s.record, s.age, wait, false, |remove| {
                self.with(|c| {
                    if c.copy_sweep_allowed() && sweep_state(c, &s.id, &s.data).as_ref().is_some_and(unchanged) {
                        remove();
                    }
                });
            });
        }
        let roots = self
            .with(|c| c.project_storage_idle().then(|| c.store.projects().into_iter().map(|p| PathBuf::from(p.path)).collect::<Vec<_>>()));
        if let Some(roots) = roots {
            crate::project::maintenance::run(&mut *exec, &roots, || self.with(|c| c.project_storage_idle()));
        }
        counts
    }
}

/// A new copy starts its build folders from the project's on a thread of its own, so the answer never waits for the copying
/// (task 203). The thread reads and writes files only, starts no process and ends when the folders are in place.
fn seed_build_folders(data: &Path, id: &str, copy: &WorkCopy) {
    let Some(plan) = crate::project::seed::plan(data, id, Path::new(&copy.root), Path::new(&copy.path)) else { return };
    // Marked before the thread starts, so a sweep in between never retires the copy.
    let seeding = crate::project::seed::begin(plan);
    let id = id.to_string();
    let _ = std::thread::Builder::new().name("faber-copy-seed".into()).spawn(move || {
        let free = |path: &Path| faber_winproc::rewind::Root::open(path).ok()?.available_space().ok();
        for (folder, outcome) in seeding.run(crate::project::seed::limits(), free) {
            eprintln!("faber: copy {id} build folder {} {outcome:?}", folder.display());
        }
    });
}

fn storage_available(profile: &Path, root: &Path) -> bool {
    root == profile
        || (crate::storage::external_root_name(root)
            && crate::project::lease::real_path(&copy::home(root)).is_ok()
            && crate::storage::owns_external_root(profile, root))
}

impl Core {
    pub(super) fn copy_storage(&self, id: &str, copy: &WorkCopy) -> Option<PathBuf> {
        std::iter::once(&self.opts.data_dir)
            .chain(self.storage_roots.iter().map(Arc::as_ref))
            .find(|root| same_path(&copy::home(root).join(id), Path::new(&copy.path)))
            .cloned()
            .or_else(|| {
                // A copy recorded before storage could be chosen, or at a path no chosen folder holds, keeps the main
                // data folder's rules, as it always had; one inside a chosen folder under another name is refused.
                // No link on the way either: one could lead into a chosen folder's copy of another conversation.
                let path = Path::new(&copy.path);
                let chosen = self.storage_roots.iter().any(|root| crate::project::git::path_within(path, &copy::home(root)));
                (!chosen && crate::project::lease::real_path(path).is_ok()).then(|| self.opts.data_dir.clone())
            })
    }

    /// The conversation's own copy, which a protected Claude Code session on Windows, the lead's or a helper's, may change.
    pub(super) fn guarded_copy(&self, conv: &str, vendor: Vendor, permissions: Permissions) -> Option<crate::claude::GuardedCopy> {
        let c = self.convs.get(conv)?;
        if !self.opts.windows || vendor.driver() != Vendor::Claude || c.area != Area::Project || !permissions.guarded() || c.temporary {
            return None;
        }
        let copy = c.copy.as_ref()?;
        let data = self.copy_storage(conv, copy).filter(|root| self.copy_storage_available(root))?;
        Some(crate::claude::GuardedCopy { data, conversation: conv.into(), copy: copy.clone() })
    }

    pub(super) fn copy_storage_available(&self, root: &Path) -> bool {
        storage_available(&self.opts.data_dir, root)
    }

    pub(super) fn checked_copy_folder(&self, id: &str, copy: &WorkCopy) -> Option<PathBuf> {
        let root = self.copy_storage(id, copy)?;
        let folder = copy.folder();
        if root == self.opts.data_dir {
            return Some(folder);
        }
        if !self.copy_storage_available(&root) || !crate::project::git::path_within(&folder, Path::new(&copy.path)) {
            return None;
        }
        crate::project::lease::real_path(&folder).ok()
    }

    fn new_copy_storage(&self) -> PathBuf {
        self.new_storage.as_ref().unwrap_or(&self.opts.data_dir).clone()
    }

    fn copy_sweep_allowed(&self) -> bool {
        !self.closing
            && self.agent_installs == 0
            && self.copying.is_empty()
            && self.verifier.as_ref().is_none_or(|v| v.idle() && !v.game_in_front())
    }

    fn project_storage_idle(&self) -> bool {
        self.copy_sweep_allowed() && self.goals.running.is_empty() && self.convs.keys().all(|id| self.session_idle(id))
    }

    fn start_copy_sweep(&mut self) -> bool {
        self.git.is_some() && self.copy_sweep_allowed() && self.copy_sweeps.begin(std::time::Instant::now())
    }

    pub(super) fn schedule_copy_sweep(&mut self) {
        if !self.start_copy_sweep() {
            return;
        }
        let Some(core) = self.me.upgrade() else {
            self.copy_sweeps.finish();
            return;
        };
        let engine = Engine { core, runtime: self.opts.runtime.clone() };
        let result = std::thread::Builder::new().name("project-storage".into()).spawn(move || {
            let _runtime = engine.runtime.enter();
            engine.sweep_project_storage().log();
        });
        if result.is_err() {
            self.copy_sweeps.finish();
        }
    }

    /// The project a conversation belongs to.
    pub(super) fn project_of(&self, id: Option<&str>) -> Option<Project> {
        let id = id?;
        self.store.projects().into_iter().find(|p| p.id == id)
    }

    /// Whether this conversation will get a copy at its first message: a warm-up must not start its CLI in the project
    /// folder only to move it a moment later.
    pub(super) fn copy_due(&self, id: &str) -> bool {
        self.git.is_some()
            && (self.copying.contains_key(id)
                || self.convs.get(id).is_some_and(|c| {
                    c.area == Area::Project
                        && (c.copy.as_ref().is_some_and(|copy| copy.root.is_empty())
                            || (c.copy.is_none()
                                && (c.messages.is_empty() || c.project_start_pending)
                                && self.project_of(c.project_id.as_deref()).is_some_and(|p| p.separate_copies)))
                }))
    }

    /// The copy is named and saved before its first project turn starts: whatever happens meanwhile, a restart
    /// included, the conversation's next message makes this copy and nothing runs in the project folder. A record without a
    /// repository (`root`) is only that name, until `attach_copy` replaces it.
    pub(super) fn name_copy(&mut self, id: &str, plan: &Plan) {
        if let Some(c) = self.convs.get_mut(id)
            && c.copy.is_none()
        {
            let path = copy::home(&plan.data).join(id).to_string_lossy().into_owned();
            c.copy = Some(WorkCopy { path, branch: plan.branch.clone(), root: String::new(), sub: String::new(), base: None });
        }
    }

    /// The message is recorded and its copy is made on a blocking thread; `tail` starts the answer once it is attached.
    pub(super) fn hold_for_copy(&mut self, id: &str, reply: &str, plan: Plan, tail: Tail) {
        self.copying.insert(id.to_string(), Held { reply: reply.to_string(), tail: Some(tail) });
        let (me, runtime, id) = (self.me.clone(), self.opts.runtime.clone(), id.to_string());
        self.opts.runtime.spawn_blocking(move || {
            let (step, run) = (plan.step, plan.run.clone());
            let made = Engine::make_copy(Some(plan));
            let started = made.as_ref().ok().and_then(|m| m.as_ref()).filter(|_| step);
            let base = started.and_then(|(_, c)| run().and_then(|mut exec| copy::head(&mut *exec, Path::new(&c.path))));
            let Some(core) = me.upgrade() else { return };
            let engine = Engine { core, runtime };
            let stray = engine.with(|c| c.copy_made(&id, made, base));
            engine.drop_copy(stray);
        });
    }

    /// The copy is ready, or git could not make it: attach it, then start what waited for it. An answer stopped or
    /// removed meanwhile starts nothing, and a copy that no longer fits comes back to be removed.
    fn copy_made(&mut self, id: &str, made: Result<Made, String>, base: Option<String>) -> Made {
        let failure = made
            .as_ref()
            .err()
            .map(|key| if key == "error.storage.unreachable" { "error.storage.unreachable" } else { "error.copy.failed" });
        let mut stray = None;
        match made {
            Ok(Some((made_for, copy))) => {
                let branch = copy.branch.clone();
                stray = self.attach_copy(&made_for, copy);
                // Saved now: an answer stopped meanwhile writes nothing else, and the next message must find its copy.
                if stray.is_none() {
                    self.save(&made_for);
                    // A plan step's worker: the step records the branch and the leader's commit the copy started at.
                    self.edit_worker(&made_for, |w| {
                        if w.branch.is_empty() {
                            (w.branch, w.base) = (branch, base.unwrap_or_default());
                        }
                    });
                }
            }
            // Not a repository with a commit after all: the conversation works in the folder, and its placeholder goes.
            Ok(None) => {
                if let Some(c) = self.convs.get_mut(id)
                    && c.copy.as_ref().is_some_and(|copy| copy.root.is_empty())
                {
                    c.copy = None;
                    self.save(id);
                }
            }
            // The placeholder stays, so the next message tries this copy again.
            Err(_) => {}
        }
        let Some(Held { reply, tail }) = self.copying.remove(id) else { return stray };
        if !self.convs.contains_key(id) {
            self.try_seal_rewind(id);
        }
        let streaming = !self.closing
            && self
                .convs
                .get(id)
                .and_then(|c| c.messages.iter().find(|m| m.id == reply))
                .is_some_and(|m| m.status == Some(Status::Streaming));
        if !streaming {
            self.finish_worker_admission(&Self::turn_admission_key(id, &reply));
            return stray;
        }
        match tail {
            _ if let Some(failure) = failure => {
                self.fail_reply(id, &reply, failure.into());
                self.step_not_started(id);
            }
            Some(Tail { pick, text, images, by_hand }) => {
                // An agent's brief may have been marked unattended after send returned, while git worked.
                let by_hand = by_hand && self.transfers.get(id).is_none_or(|t| t.by_hand);
                if let Err(error) = self.dispatch(id, &reply, &pick, text, images, by_hand) {
                    self.fail_reply(id, &reply, error);
                    self.step_not_started(id);
                }
            }
            // Auto's route is not back yet: it starts the answer when it is, and nothing waits for the copy any more.
            None => {}
        }
        stray
    }

    /// What the common session entrance must make before the first project turn, or restore after a merged copy retired.
    pub(super) fn copy_plan(&self, id: &str) -> Option<Plan> {
        let c = self.convs.get(id)?;
        if c.area != Area::Project || self.installing {
            return None;
        }
        let run = self.git.clone()?;
        let project = self.project_of(c.project_id.as_deref())?;
        let branch = match &c.copy {
            // A placeholder (no `root`) is a copy not finished: it is made again.
            Some(copy) if !copy.root.is_empty() && Path::new(&copy.path).is_dir() => return None,
            Some(copy) => copy.branch.clone(),
            // A conversation an agent started has its title already: a better name than the brief.
            // A session picked up from a terminal (parity F5) goes on in the folder it ran in; a moved chat has none left.
            None if (c.messages.is_empty() || c.project_start_pending) && c.sessions.is_empty() && project.separate_copies => {
                copy::branch_for(&c.title, id)
            }
            None => return None,
        };
        let data = match &c.copy {
            Some(copy) => self.copy_storage(id, copy)?,
            None => self.new_copy_storage(),
        };
        // A plan step's conversation starts from the leader's latest work, as a branched one starts from its source.
        let lead = self.step_lead(id);
        Some(Plan {
            run,
            folder: PathBuf::from(project.path),
            data,
            profile: self.opts.data_dir.clone(),
            id: id.to_string(),
            branch,
            from: lead.clone().flatten(),
            at: self.goals.at.get(id).cloned(),
            step: lead.is_some(),
        })
    }

    /// The private folder a branch takes along: a chat's, or the one a chat moved to a project keeps for its earlier files.
    /// `None` when there is none, or when `Core::branch` will refuse the request anyway.
    fn folder_to_branch(&mut self, req: &BranchRequest) -> Option<PathBuf> {
        if self.installing {
            return None;
        }
        let source = self.load(&req.conversation_id)?;
        if source.temporary || source.working_folder.is_some() || !source.messages.iter().any(|m| m.id == req.message_id) {
            return None;
        }
        Some(self.scratch_of(&req.conversation_id)).filter(|folder| folder.is_dir())
    }

    fn copy_plan_branch(&mut self, req: &BranchRequest) -> Option<Plan> {
        let run = self.git.clone()?;
        let source = self.load(&req.conversation_id)?.clone();
        let project = self.project_of(source.project_id.as_deref())?;
        if source.area != Area::Project || (source.copy.is_none() && !project.separate_copies) {
            return None;
        }
        let id = new_id();
        let branch = copy::branch_for(&req.text, &id);
        let data = self.new_copy_storage();
        Some(Plan {
            run,
            folder: PathBuf::from(project.path),
            data,
            profile: self.opts.data_dir.clone(),
            id,
            branch,
            from: source.copy.map(|c| c.branch),
            at: None,
            step: false,
        })
    }

    /// For a conversation started for a plan step: the branch of its leader's copy, None when the leader works in the project
    /// folder itself. None for any other conversation.
    fn step_lead(&self, id: &str) -> Option<Option<String>> {
        let lead = self.convs.get(self.convs.get(id)?.started_by.as_ref()?)?;
        let is = |s: &PlanStep| s.worker.as_ref().is_some_and(|w| w.conversation == id);
        lead.plan.as_ref()?.steps.iter().any(is).then(|| lead.copy.as_ref().map(|c| c.branch.clone()))
    }

    /// The first `limit` things a conversation made or changed in its private folder, which go with it ([`made_in`]). A temporary
    /// chat keeps nothing, so it has none to say.
    pub(super) fn made_by(&mut self, id: &str, limit: usize) -> MadeThere {
        if !crate::model::valid_id(id) {
            return MadeThere::default();
        }
        let (folder, groups) = (self.scratch_of(id), self.store.chat_groups_dir());
        let conv = self.load(id);
        if conv.as_ref().is_some_and(|conv| conv.temporary) {
            return MadeThere::default();
        }
        let mut made = made_in(folder, conv.as_deref(), &groups);
        made.things.truncate(limit);
        made
    }

    /// The marks of the files under `attachments` in `id`'s private folder, just copied from `source`, whose new version it is. One
    /// changed since it was attached stays changed there.
    pub(super) fn version_marks(&self, source: &Conversation, id: &str) -> BTreeMap<String, FileMark> {
        let folder = |id| self.scratch_of(id).join("attachments");
        let (from, to, groups) = (folder(&source.id), folder(id), self.store.chat_groups_dir());
        let names = source.messages.iter().flat_map(|m| m.attachments.iter().flatten()).chain(source.attached.keys());
        names
            .filter_map(|name| {
                let copied = FileMark::of(&to.join(name))?;
                Some((name.clone(), if as_attached(source, &groups, name, &from.join(name)) { copied } else { FileMark::default() }))
            })
            .collect()
    }

    /// A conversation's copy, whether its agent is at work or about to be (a turn running, a reply still open while Auto
    /// picks who answers, messages queued), and a mark that changes with every message.
    fn copy_state(&mut self, id: &str) -> Option<(WorkCopy, bool, (usize, u64))> {
        let turn = self.live.get(id).is_some_and(|l| l.turn.is_some());
        let conv = self.load(id)?;
        let open = conv.messages.last().is_some_and(|m| m.status == Some(Status::Streaming));
        let busy = turn || open || !conv.queued.is_empty();
        // A placeholder has no repository to ask git about: nothing there is the person's work yet.
        Some((conv.copy.clone().filter(|copy| !copy.root.is_empty())?, busy, (conv.messages.len(), conv.updated_at)))
    }

    /// Records a copy on its conversation; one that no longer fits (another send got there first) comes back to be removed.
    pub(super) fn attach_copy(&mut self, id: &str, copy: WorkCopy) -> Made {
        match self.convs.get_mut(id) {
            Some(c) if c.copy.as_ref().map_or(c.messages.is_empty(), |had| same_path(Path::new(&had.path), Path::new(&copy.path))) => {
                c.copy = Some(copy);
                self.goals.at.remove(id);
                None
            }
            _ => Some((id.to_string(), copy)),
        }
    }
}

#[cfg(test)]
mod private_folder_tests {
    use super::*;

    #[tokio::test]
    async fn a_chat_folder_is_copied_with_the_engine_free_for_other_commands() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let (id, folder) = engine.with(|core| {
            let id = core.blank(Area::Chat, None);
            core.convs.get_mut(&id).unwrap().messages.push(Message::new("asked".into(), Role::User, "Make a site".into(), 1));
            core.save(&id);
            let folder = core.scratch_of(&id);
            (id, folder)
        });
        std::fs::create_dir_all(folder.join("site")).unwrap();
        std::fs::write(folder.join("site/index.html"), "<p>").unwrap();
        let (request, other) = (
            BranchRequest {
                conversation_id: id.clone(),
                message_id: "asked".into(),
                text: "Make a site".into(),
                choice: Choice { vendor: "auto".into(), model: None, effort: None },
            },
            engine.clone(),
        );
        // While the folder is being copied another command asks for the lock; held, it would never come.
        let branch = engine.branch_with(request, true, move |from, to| {
            let (answered, answer) = std::sync::mpsc::channel();
            std::thread::spawn(move || answered.send(other.with(|core| core.convs.len())));
            let seen = answer.recv_timeout(Duration::from_secs(20)).map_err(|_| std::io::Error::other("the engine was locked"))?;
            assert_eq!(seen, 1, "the new version is not there before its files are");
            copy_folder(from, to)
        });
        let made = engine.with(|core| core.scratch_of(branch.as_deref().unwrap()));
        assert_eq!(std::fs::read_to_string(made.join("site/index.html")).unwrap(), "<p>");
        engine.shutdown();
    }
}

#[cfg(test)]
mod build_wait_tests {
    use super::*;

    #[test]
    fn a_project_s_two_most_recent_stopped_copies_keep_their_builds_and_the_rest_free_the_room_soon() {
        let week = copy::BUILD_KEEP;
        let waits = build_waits([("/p/app", true), ("/p/site", true), ("/p/app", true), ("/p/app", true), ("/p/site", true)]);
        assert_eq!(waits, [week, week, week, PRESSED_WAIT, week], "two per project, each project counted on its own");
        // A drive short of room frees every stopped copy's build folders soon, even the most recent.
        assert_eq!(build_waits([("/p/app", false), ("/p/app", true)]), [PRESSED_WAIT, week]);
        if cfg!(windows) {
            assert_eq!(build_waits([("C:\\P\\App", true), ("c:/p/app", true), ("C:/p/APP", true)])[2], PRESSED_WAIT, "one project");
        }
        assert!(PRESSED_WAIT < week);
    }
}

#[cfg(test)]
mod storage_choice_tests {
    use super::*;
    use crate::project::git::{GitError, Invocation, Output};

    struct Git(PathBuf);

    impl Executor for Git {
        fn execute(&mut self, call: &Invocation) -> Result<Output, GitError> {
            let mut args = call.args.as_slice();
            while args.first().is_some_and(|arg| arg == "-c") {
                args = &args[2..];
            }
            let text = match args.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
                ["rev-parse", "--show-toplevel", "--show-prefix"] => format!("{}\n\n", self.0.display()),
                ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"] => "1".repeat(40),
                ["symbolic-ref", "--quiet", "HEAD"] => "refs/heads/main".into(),
                ["rev-parse", ..] => return Ok(Output { success: false, stdout: vec![] }),
                // A copy on a chosen drive is locked against `git worktree prune` while that drive is away.
                ["worktree", "add", "--lock", "-b", _, "--", path, _] => {
                    std::fs::create_dir(path).unwrap();
                    String::new()
                }
                ["worktree", "prune"] | ["worktree", "unlock", "--", _] => String::new(),
                ["status", ..] => " M changed.txt".into(),
                other => panic!("unexpected git arguments: {other:?}"),
            };
            Ok(Output { success: true, stdout: text.into_bytes() })
        }
    }

    #[tokio::test]
    async fn storage_choice_places_new_copies_and_keeps_the_previous_location_on_reset() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let temp = tempfile::tempdir().unwrap();
        let temp = temp.path().canonicalize().unwrap();
        let folder = temp.join("project");
        let storage = temp.join("Faber-storage");
        std::fs::create_dir(&folder).unwrap();
        std::fs::create_dir(&storage).unwrap();
        std::fs::write(storage.join(".faber-owner"), dir.path().to_str().unwrap()).unwrap();
        let project = engine.add_project(folder.to_str().unwrap()).unwrap();
        engine.set_git(Arc::new(move || Some(Box::new(Git(folder.clone())))));
        let first = engine.with(|core| core.blank(Area::Project, Some(project.id.clone())));
        engine.set_new_storage(Some(storage.clone()), [storage.clone()].into());
        let (_, copy) = Engine::make_copy(engine.with(|core| core.copy_plan(&first))).unwrap().unwrap();
        assert_eq!(Path::new(&copy.path), copy::home(&storage).join(&first));
        assert!(Path::new(&copy.path).is_dir());
        let detached = temp.join("detached");
        std::fs::rename(&storage, &detached).unwrap();
        let plan = engine.with(|core| {
            let next = core.blank(Area::Project, Some(project.id.clone()));
            core.copy_plan(&next)
        });
        assert_eq!(Engine::make_copy(plan).err().as_deref(), Some("error.storage.unreachable"));
        std::fs::rename(detached, &storage).unwrap();
        engine.set_new_storage(None, [storage.clone()].into());
        engine.with(|core| {
            assert_eq!(core.copy_storage(&first, &copy), Some(storage.clone()));
            assert!(core.checked_copy_folder(&first, &copy).is_some());
            let conversation = core.convs.get_mut(&first).unwrap();
            conversation.copy = Some(copy.clone());
            conversation.updated_at = 0;
            let next = core.blank(Area::Project, Some(project.id));
            assert_eq!(core.copy_plan(&next).unwrap().data, core.opts.data_dir);
        });
        assert_eq!(engine.sweep_project_storage().kept_unmerged, 1);
        std::fs::write(storage.join(".faber-owner"), "a different profile").unwrap();
        engine.with(|core| assert!(core.checked_copy_folder(&first, &copy).is_none()));
    }
}
