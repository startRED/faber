//! Recover a private chat root using authority kept outside its writable contents.
use faber_winproc::{MemoryDirectory, Refusal, Why};
use serde::{Deserialize, Serialize};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};

const RECORD: &str = "chat-workspace.json";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    version: u32,
    data_parent: String,
    workspace_parent: String,
    workspace_leaf: String,
    root: String,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Stage {
    BeforeRecord,
    Recorded,
    Moved,
}

/// A place no person made: a wrong call, never a state of the folders (those are a `Refusal`, which names the folder).
fn refused() -> io::Error {
    io::ErrorKind::PermissionDenied.into()
}

fn identity(parent: &MemoryDirectory, leaf: &str) -> io::Result<Option<String>> {
    match parent.under(Path::new(leaf)) {
        Ok(child) => child.identity().map(Some),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

/// The workspace parent must exist; missing data components are created exclusively through held parents.
/// Failed setup may leave empty directories. The caller protects Faber data from AI writes; engine paths are unchanged.
/// File flushing and an atomic rename cover process interruption, not a guarantee against power loss.
pub fn relocate(data: &Path, workspace_parent: &Path, leaf: &str) -> io::Result<PathBuf> {
    relocate_staged(data, workspace_parent, leaf, |_| Ok(()))
}

/// Hold the recovered root, then check its protected identity again before any engine work starts.
pub fn open(data: &Path, destination: &Path) -> io::Result<(PathBuf, MemoryDirectory)> {
    let parent = destination.parent().ok_or_else(refused)?;
    let leaf = destination.file_name().and_then(|leaf| leaf.to_str()).ok_or_else(refused)?;
    let path = relocate(data, parent, leaf)?;
    let held = MemoryDirectory::open(&path, Path::new(""))?;
    relocate(data, parent, leaf)?;
    Ok((path, held))
}

fn relocate_staged(
    data: &Path,
    workspace_parent: &Path,
    leaf: &str,
    mut stage: impl FnMut(Stage) -> io::Result<()>,
) -> io::Result<PathBuf> {
    let mut parts = Path::new(leaf).components();
    if !matches!(parts.next(), Some(Component::Normal(_))) || parts.next().is_some() || leaf.contains(['/', '\\', ':']) {
        return Err(refused());
    }
    let parent = MemoryDirectory::open(workspace_parent, Path::new(""))?;
    let data = MemoryDirectory::open_or_create(data)?;
    let protected = data.resolved_path()?;
    let destination = parent.resolved_path()?.join(leaf);
    if destination.starts_with(&protected) || protected.starts_with(&destination) {
        return Err(refused());
    }
    let damaged = || Refusal::error(Why::Damaged, &protected.join(RECORD));
    // The folders on the disk are not the recorded ones: which one the person is told about.
    let unlike = |source: &Option<String>, target: &Option<String>| match (source, target) {
        (None, None) => Refusal::error(Why::Missing, &destination),
        (Some(_), None) => Refusal::error(Why::Copied, &protected.join("chat")),
        _ => Refusal::error(Why::Copied, &destination),
    };
    let record = match data.file(RECORD, false) {
        Ok(file) => {
            let mut bytes = Vec::new();
            file.take(4097).read_to_end(&mut bytes)?;
            if bytes.len() > 4096 {
                return Err(damaged());
            }
            serde_json::from_slice::<Record>(&bytes).map_err(|_| damaged())?
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            if identity(&parent, leaf)?.is_some() {
                return Err(Refusal::error(Why::Leftover, &destination));
            }
            let root = match identity(&data, "chat")? {
                Some(root) => root,
                None => data.create_under("chat")?.identity()?,
            };
            let record = Record {
                version: 1,
                data_parent: data.identity()?,
                workspace_parent: parent.identity()?,
                workspace_leaf: leaf.to_string(),
                root,
            };
            stage(Stage::BeforeRecord)?;
            let temporary = format!("chat-workspace-{}.tmp", uuid::Uuid::new_v4());
            let mut file = data.file(&temporary, true)?;
            let saved = (|| {
                serde_json::to_writer(&mut file, &record)?;
                file.flush()?;
                file.sync_all()?;
                data.publish(&file, RECORD)
            })();
            if saved.is_err() {
                let _ = data.discard(&file);
            }
            saved?;
            drop(file);
            record
        }
        Err(error) => return Err(error),
    };
    if record.version != 1 {
        return Err(damaged());
    }
    if record.data_parent != data.identity()? || record.workspace_parent != parent.identity()? || record.workspace_leaf != leaf {
        return Err(unlike(&identity(&data, "chat")?, &identity(&parent, leaf)?));
    }
    stage(Stage::Recorded)?;
    match (identity(&data, "chat")?, identity(&parent, leaf)?) {
        (Some(source), None) if source == record.root => {
            data.relocate_directory("chat", &parent, leaf, &record.root)?;
            stage(Stage::Moved)?;
        }
        (None, Some(target)) if target == record.root => {}
        // The recorded folder is in one of the two places, and something else stands in the other.
        (Some(source), Some(_)) if source == record.root => return Err(Refusal::error(Why::Leftover, &destination)),
        (Some(_), Some(target)) if target == record.root => return Err(Refusal::error(Why::Leftover, &protected.join("chat"))),
        (source, target) => return Err(unlike(&source, &target)),
    }
    let (source, target) = (identity(&data, "chat")?, identity(&parent, leaf)?);
    if source.is_some() || target.as_deref() != Some(record.root.as_str()) {
        return Err(unlike(&source, &target));
    }
    Ok(destination)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let owned = tempfile::tempdir().unwrap();
        let root = owned.path().canonicalize().unwrap();
        let data = root.join("data");
        let work = root.join("work");
        std::fs::create_dir(&data).unwrap();
        std::fs::create_dir(&work).unwrap();
        std::fs::create_dir(data.join("chat")).unwrap();
        std::fs::write(data.join("chat/answer.txt"), b"saved work").unwrap();
        (owned, data, work)
    }

    #[test]
    fn chat_relocation_creates_a_fresh_data_leaf_through_its_existing_parent() {
        let owned = tempfile::tempdir().unwrap();
        let root = owned.path().canonicalize().unwrap();
        let data = root.join("data");
        let work = root.join("work");
        std::fs::create_dir(&work).unwrap();
        let destination = relocate(&data, &work, "private").unwrap();
        assert_eq!(destination.file_name().unwrap(), "private");
        assert!(destination.is_dir());
        assert!(data.join(RECORD).is_file());
        assert!(!data.join("chat").exists());
        std::fs::write(destination.join("answer.txt"), b"retained across reopen").unwrap();
        assert_eq!(relocate(&data, &work, "private").unwrap(), destination);
        assert_eq!(std::fs::read(destination.join("answer.txt")).unwrap(), b"retained across reopen");
    }

    #[test]
    fn chat_relocation_creates_missing_data_ancestors_without_following_links() {
        let owned = tempfile::tempdir().unwrap();
        let root = owned.path().canonicalize().unwrap();
        let work = root.join("work");
        std::fs::create_dir(&work).unwrap();
        let data = root.join("custom/nested/data");
        let destination = relocate(&data, &work, "private").unwrap();
        let record = std::fs::read(data.join(RECORD)).unwrap();
        std::fs::write(destination.join("answer.txt"), b"preserved work").unwrap();
        assert_eq!(relocate(&data, &work, "private").unwrap(), destination);
        assert_eq!(std::fs::read(destination.join("answer.txt")).unwrap(), b"preserved work");
        assert_eq!(std::fs::read(data.join(RECORD)).unwrap(), record);
        assert!(!data.join("chat").exists());
    }

    #[test]
    fn chat_relocation_refuses_unsafe_fresh_data_paths_and_preserves_external_work() {
        let owned = tempfile::tempdir().unwrap();
        let root = owned.path().canonicalize().unwrap();
        let work = root.join("work");
        std::fs::create_dir(&work).unwrap();
        std::fs::create_dir(work.join("private")).unwrap();
        std::fs::write(work.join("private/answer.txt"), b"unrelated work").unwrap();
        assert!(relocate(&root.join("data"), &work, "private").is_err());
        assert!(!root.join("data").join(RECORD).exists());
        assert_eq!(std::fs::read(work.join("private/answer.txt")).unwrap(), b"unrelated work");

        let linked = root.join("linked");
        std::os::windows::fs::symlink_dir(&work, &linked).unwrap();
        assert!(relocate(&linked.join("data"), &work, "new-private").is_err());
        assert!(relocate(&linked, &work, "new-private").is_err());
        assert!(!work.join("data").exists());
        std::fs::write(root.join("file"), b"not a directory").unwrap();
        assert!(relocate(&root.join("file/data"), &work, "new-private").is_err());
        assert_eq!(std::fs::read(root.join("file")).unwrap(), b"not a directory");
        // Joining onto a verbatim Windows path would normalize away the parent component before this call.
        let traversal = PathBuf::from(format!("{}\\missing\\..\\data", root.display()));
        assert!(traversal.components().any(|part| part == Component::ParentDir));
        assert!(relocate(&traversal, &work, "new-private").is_err());
        assert!(!root.join("missing").exists());
        assert!(relocate(Path::new("relative-data"), &work, "new-private").is_err());
        assert!(!work.join("new-private").exists());
        let same = root.join("MixedData");
        std::fs::create_dir(&same).unwrap();
        assert!(relocate(&same, &root, "mixeddata").is_err());
        assert!(!same.join(RECORD).exists());
    }

    #[test]
    fn chat_relocation_pins_created_data_ancestors_until_the_move_finishes() {
        let owned = tempfile::tempdir().unwrap();
        let root = owned.path().canonicalize().unwrap();
        let work = root.join("work");
        std::fs::create_dir(&work).unwrap();
        let data = root.join("custom/nested/data");
        let mut checked = false;
        let destination = relocate_staged(&data, &work, "private", |stage| {
            if stage == Stage::BeforeRecord {
                assert!(std::fs::rename(root.join("custom"), root.join("replaced")).is_err());
                checked = true;
            }
            Ok(())
        })
        .unwrap();
        assert!(checked);
        assert!(data.join(RECORD).is_file());
        assert!(destination.is_dir());
        assert!(!root.join("replaced").exists());
    }

    #[test]
    fn chat_relocation_recovers_each_interruption_without_copying_or_replacing_work() {
        for interrupted in [Stage::BeforeRecord, Stage::Recorded, Stage::Moved] {
            let (_owned, data, work) = fixture();
            let error = relocate_staged(&data, &work, "private", |current| {
                if current == interrupted { Err(io::ErrorKind::Interrupted.into()) } else { Ok(()) }
            })
            .unwrap_err();
            assert_eq!(error.kind(), io::ErrorKind::Interrupted);
            let destination = relocate(&data, &work, "private").unwrap();
            assert_eq!(std::fs::read(destination.join("answer.txt")).unwrap(), b"saved work");
            assert!(!data.join("chat").exists());
            let record = std::fs::read(data.join(RECORD)).unwrap();
            assert_eq!(relocate(&data, &work, "private").unwrap(), destination);
            assert_eq!(std::fs::read(data.join(RECORD)).unwrap(), record);
        }
    }

    #[test]
    fn chat_relocation_refuses_unrecorded_destinations_and_corrupt_records() {
        let (_owned, data, work) = fixture();
        std::fs::create_dir(work.join("private")).unwrap();
        std::fs::write(work.join("private/answer.txt"), b"other work").unwrap();
        assert!(relocate(&data, &work, "private").is_err());
        assert!(!data.join(RECORD).exists());
        assert_eq!(std::fs::read(work.join("private/answer.txt")).unwrap(), b"other work");
        std::fs::write(data.join(RECORD), b"broken authority").unwrap();
        assert!(relocate(&data, &work, "elsewhere").is_err());
        assert_eq!(std::fs::read(data.join(RECORD)).unwrap(), b"broken authority");
        assert_eq!(std::fs::read(data.join("chat/answer.txt")).unwrap(), b"saved work");
    }

    #[test]
    fn chat_relocation_refuses_changed_configuration_and_substituted_roots() {
        let (_owned, data, work) = fixture();
        assert!(relocate_staged(&data, &work, "private", |_| Err(io::ErrorKind::Interrupted.into())).is_err());
        // Stop after the record exists but before the move.
        assert!(
            relocate_staged(&data, &work, "private", |s| {
                if s == Stage::Recorded { Err(io::ErrorKind::Interrupted.into()) } else { Ok(()) }
            })
            .is_err()
        );
        assert!(relocate(&data, &work, "changed").is_err());
        std::fs::rename(data.join("chat"), data.join("original")).unwrap();
        std::fs::create_dir(data.join("chat")).unwrap();
        assert!(relocate(&data, &work, "private").is_err());
        assert_eq!(std::fs::read(data.join("original/answer.txt")).unwrap(), b"saved work");
        assert!(!work.join("private").exists());
    }

    #[test]
    fn chat_relocation_initializes_without_authority_but_never_recreates_a_recorded_missing_root() {
        let owned = tempfile::tempdir().unwrap();
        let root = owned.path().canonicalize().unwrap();
        let data = root.join("data");
        let work = root.join("work");
        std::fs::create_dir(&data).unwrap();
        std::fs::create_dir(&work).unwrap();
        // A first run may stop after creating the fixed legacy source, before its record exists.
        assert!(
            relocate_staged(&data, &work, "private", |stage| {
                if stage == Stage::BeforeRecord { Err(io::ErrorKind::Interrupted.into()) } else { Ok(()) }
            })
            .is_err()
        );
        assert!(data.join("chat").is_dir());
        assert!(!data.join(RECORD).exists());
        let destination = relocate(&data, &work, "private").unwrap();
        std::fs::write(destination.join("work.txt"), b"work must survive").unwrap();
        let record = std::fs::read(data.join(RECORD)).unwrap();
        // Once recorded, a missing root is never silently replaced with a fresh, empty one.
        std::fs::rename(&destination, work.join("preserved")).unwrap();
        assert!(relocate(&data, &work, "private").is_err());
        assert!(!destination.exists());
        assert!(!data.join("chat").exists());
        assert_eq!(std::fs::read(data.join(RECORD)).unwrap(), record);
        assert_eq!(std::fs::read(work.join("preserved/work.txt")).unwrap(), b"work must survive");
    }

    #[test]
    fn chat_relocation_preserves_both_locations_on_a_collision_after_recording() {
        let (_owned, data, work) = fixture();
        assert!(
            relocate_staged(&data, &work, "private", |stage| {
                if stage == Stage::Recorded {
                    std::fs::create_dir(work.join("private"))?;
                    std::fs::write(work.join("private/other.txt"), b"other work")?;
                }
                Ok(())
            })
            .is_err()
        );
        assert_eq!(std::fs::read(data.join("chat/answer.txt")).unwrap(), b"saved work");
        assert_eq!(std::fs::read(work.join("private/other.txt")).unwrap(), b"other work");
        let record = std::fs::read(data.join(RECORD)).unwrap();
        assert!(relocate(&data, &work, "private").is_err());
        assert_eq!(std::fs::read(data.join(RECORD)).unwrap(), record);
    }

    #[test]
    fn chat_relocation_refuses_nested_workspaces_invalid_leaves_and_linked_authority() {
        let (owned, data, work) = fixture();
        for leaf in ["", ".", "..", "../elsewhere", "nested/leaf", "nested\\leaf", "C:leaf"] {
            assert!(relocate(&data, &work, leaf).is_err());
        }
        assert!(relocate(&data, &data, "nested").is_err());
        assert!(relocate(&data, data.parent().unwrap(), "data").is_err());
        let linked = owned.path().join("linked");
        std::os::windows::fs::symlink_dir(&work, &linked).unwrap();
        assert!(relocate(&data, &linked, "private").is_err());
        let outside = owned.path().join("outside.json");
        std::fs::write(&outside, b"outside record").unwrap();
        std::os::windows::fs::symlink_file(&outside, data.join(RECORD)).unwrap();
        assert!(relocate(&data, &work, "private").is_err());
        assert!(data.join(RECORD).symlink_metadata().unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read(outside).unwrap(), b"outside record");
        assert_eq!(std::fs::read(data.join("chat/answer.txt")).unwrap(), b"saved work");
        assert!(!work.join("private").exists());
    }

    /// The reason and the place a start is refused with.
    fn why(data: &Path, work: &Path) -> (Why, PathBuf) {
        let error = relocate(data, work, "private").unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::PermissionDenied);
        let refusal = Refusal::of(&error).unwrap_or_else(|| panic!("a refusal without a reason: {error}"));
        (refusal.why, refusal.path.clone())
    }

    #[test]
    fn a_refused_start_names_its_reason_and_place_and_the_steps_told_to_the_person_open_it_again() {
        // The steps are the ones of ui/locales/startup-refusal.json; here "somewhere else" is `aside`.
        let started = || {
            let (owned, data, work) = fixture();
            let private = relocate(&data, &work, "private").unwrap();
            let plain = |path: &Path| PathBuf::from(path.to_str().unwrap().trim_start_matches(r"\\?\"));
            let aside = data.with_file_name("aside");
            std::fs::create_dir(&aside).unwrap();
            (owned, plain(&data), plain(&work), plain(&private), plain(&aside))
        };
        let answer = |folder: &Path| std::fs::read(folder.join("answer.txt")).unwrap();

        // The data folder was deleted: the folder left behind goes away, or the old data folder comes back.
        let (_owned, data, work, private, aside) = started();
        std::fs::rename(&data, aside.join("data")).unwrap();
        assert_eq!(why(&data, &work), (Why::Leftover, private.clone()));
        std::fs::rename(&private, aside.join("private")).unwrap();
        relocate(&data, &work, "private").unwrap();
        std::fs::remove_dir_all(&data).unwrap();
        std::fs::remove_dir_all(&private).unwrap();
        std::fs::rename(aside.join("data"), &data).unwrap();
        std::fs::rename(aside.join("private"), &private).unwrap();
        relocate(&data, &work, "private").unwrap();
        assert_eq!(answer(&private), b"saved work");

        // The work folder is gone: it comes back, or the record goes away and an empty one is made.
        std::fs::rename(&private, aside.join("private")).unwrap();
        assert_eq!(why(&data, &work), (Why::Missing, private.clone()));
        std::fs::rename(aside.join("private"), &private).unwrap();
        relocate(&data, &work, "private").unwrap();
        std::fs::rename(&private, aside.join("private")).unwrap();
        std::fs::rename(data.join(RECORD), aside.join(RECORD)).unwrap();
        relocate(&data, &work, "private").unwrap();
        assert_eq!(std::fs::read_dir(&private).unwrap().count(), 0);

        // The folders are copies, or the record is damaged: both go away, and the files can be copied back.
        for damaged in [false, true] {
            let (_owned, data, work, private, aside) = started();
            if damaged {
                std::fs::write(data.join(RECORD), b"").unwrap();
                assert_eq!(why(&data, &work), (Why::Damaged, data.join(RECORD)));
            } else {
                std::fs::rename(&private, aside.join("original")).unwrap();
                std::fs::create_dir(&private).unwrap();
                std::fs::write(private.join("answer.txt"), b"saved work").unwrap();
                assert_eq!(why(&data, &work), (Why::Copied, private.clone()));
            }
            std::fs::rename(&private, aside.join("private")).unwrap();
            std::fs::rename(data.join(RECORD), aside.join(RECORD)).unwrap();
            relocate(&data, &work, "private").unwrap();
            std::fs::copy(aside.join("private/answer.txt"), private.join("answer.txt")).unwrap();
            relocate(&data, &work, "private").unwrap();
            assert_eq!(answer(&private), b"saved work");
        }

        // A data folder put back from a backup is not the recorded one, whichever work folder is there.
        let (_owned, data, work, private, aside) = started();
        std::fs::create_dir(aside.join("data")).unwrap();
        std::fs::copy(data.join(RECORD), aside.join("data").join(RECORD)).unwrap();
        std::fs::rename(&data, aside.join("original")).unwrap();
        std::fs::rename(aside.join("data"), &data).unwrap();
        assert_eq!(why(&data, &work), (Why::Copied, private.clone()));
        std::fs::rename(&private, aside.join("private")).unwrap();
        assert_eq!(why(&data, &work), (Why::Missing, private.clone()));
        std::fs::create_dir(data.join("chat")).unwrap();
        assert_eq!(why(&data, &work), (Why::Copied, data.join("chat")));
        std::fs::remove_dir(data.join("chat")).unwrap();

        // A second folder beside the recorded one is the one to move.
        let (_owned, data, work, private, _aside) = started();
        std::fs::create_dir(data.join("chat")).unwrap();
        assert_eq!(why(&data, &work), (Why::Leftover, data.join("chat")));
        std::fs::rename(&private, work.join("kept")).unwrap();
        std::fs::remove_dir(data.join("chat")).unwrap();
        std::fs::rename(work.join("kept"), data.join("chat")).unwrap();
        std::fs::create_dir(&private).unwrap();
        assert_eq!(why(&data, &work), (Why::Leftover, private.clone()));
        std::fs::remove_dir(&private).unwrap();
        relocate(&data, &work, "private").unwrap();
        assert_eq!(answer(&private), b"saved work");
    }

    #[test]
    fn a_link_in_the_way_is_refused_by_its_own_place_wherever_it_stands() {
        let (_owned, data, work) = fixture();
        let plain = |path: &Path| PathBuf::from(path.to_str().unwrap().trim_start_matches(r"\\?\"));
        let real = data.with_file_name("real");
        std::fs::rename(&data, &real).unwrap();
        junction::create(&real, &data).unwrap();
        assert_eq!(why(&data, &work), (Why::Link, plain(&data)));
        // A link above the data folder is the one named, not the data folder.
        assert_eq!(why(&data.join("nested"), &work), (Why::Link, plain(&data)));
        let opened = super::super::DataDirectory::open(&data).err().expect("a linked data folder opened");
        assert_eq!(Refusal::of(&opened).map(|refusal| refusal.why), Some(Why::Link));
        junction::delete(&data).unwrap();
        std::fs::remove_dir(&data).unwrap();
        std::fs::rename(&real, &data).unwrap();
        junction::create(&data, work.join("private")).unwrap();
        assert_eq!(why(&data, &work), (Why::Link, plain(&work.join("private"))));
        assert_eq!(std::fs::read(data.join("chat/answer.txt")).unwrap(), b"saved work");
    }
}
