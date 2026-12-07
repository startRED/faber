//! The PR tab of a project conversation that follows a pull request (board 5-17): what GitHub says of it, read with the
//! person's own gh, and the person's own merge. The view is kept in memory per pull request and read only while the tab is
//! open or a merge runs; following's polls (`pr_watch.rs`) read their own small set of fields. Only the person reaches
//! `pr_view` and `pr_merge`.
use super::*;
use crate::changes::Refused;
use crate::project::remote::{self, PrView};

type Gh = Arc<dyn Fn() -> Box<dyn remote::Runner + Send> + Send + Sync>;

/// The person's own gh, shell-free and hidden, run from a folder of Faber's own, and the last view of each pull request it
/// read.
#[derive(Clone)]
pub(super) struct PrGh {
    views: Arc<Mutex<HashMap<(String, u64), PrView>>>,
    gh: Gh,
}

impl PrGh {
    pub(super) fn new(data_dir: &Path) -> PrGh {
        let neutral = data_dir.join("neutral");
        PrGh { views: Arc::default(), gh: Arc::new(move || Box::new(remote::Process::find(neutral.clone()))) }
    }

    /// Reads a pull request now (one short-lived gh, a second when the merge is open) and keeps its view for the tab.
    fn read(&self, repo: &str, number: u64) -> Result<PrView, &'static str> {
        let read = remote::read(&mut *(self.gh)(), repo, number).map_err(remote::RemoteError::key)?;
        let mut views = self.views.lock().unwrap_or_else(|e| e.into_inner());
        // shortcut: a session follows a handful of pull requests; past 32 all are dropped and read again when a tab opens.
        if views.len() >= 32 {
            views.clear();
        }
        views.insert((repo.to_string(), number), read.clone());
        Ok(read)
    }

    fn kept(&self, repo: &str, number: u64) -> Option<PrView> {
        self.views.lock().unwrap_or_else(|e| e.into_inner()).get(&(repo.to_string(), number)).cloned()
    }
}

impl Engine {
    /// The pull request the conversation follows or followed last: `owner/name` and its number.
    fn followed_pr(&self, id: &str) -> Option<(String, u64)> {
        self.with(|c| c.load(id)?.messages.iter().rev().find_map(|m| m.follow.as_ref()).map(|f| (f.repo.clone(), f.number)))
    }

    /// The PR tab's view: as last read, or read now when `fresh` (the tab opened or refreshes) or never read. Errors are keys.
    pub fn pr_view(&self, id: &str, fresh: bool) -> Result<PrView, &'static str> {
        let (repo, number) = self.followed_pr(id).ok_or("error.pr.none")?;
        let gh = self.with(|c| c.pr_gh.clone());
        match gh.kept(&repo, number).filter(|_| !fresh) {
            Some(view) => Ok(view),
            None => gh.read(&repo, number),
        }
    }

    /// Merges the followed pull request as the person's own gh, the way they confirmed (`method`): only the commit they saw
    /// (`head`), and only when a reading now still finds every check green, GitHub saying it merges and the repository
    /// allowing that way. Never deletes the branch, never as an admin.
    pub fn pr_merge(&self, id: &str, head: &str, method: &str) -> Result<(), Refused> {
        let (repo, number) = self.followed_pr(id).ok_or("error.pr.none")?;
        let gh = self.with(|c| c.pr_gh.clone());
        let view = gh.read(&repo, number)?;
        if view.blocked.is_some() {
            return Err("error.pr.blocked".into());
        }
        if view.head_oid != head || view.method != Some(method) {
            return Err("error.pr.changed".into());
        }
        remote::merge(&mut *(gh.gh)(), &repo, number, head, method).map_err(|(key, detail)| Refused { key, detail })?;
        // Following reads it soon, so its line ends as merged and the conversation is put away as after any merge. Not at
        // once: the next delays grow from this one, and GitHub may still say open for a moment.
        self.with(|c| {
            if c.follows.contains_key(id) {
                c.look_later(id, Duration::from_secs(5));
            }
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::events::Session;
    use crate::follow::{self, Found};
    use remote::{Call, Lost, Reply, Runner};

    /// Answers `pr view` with its text and `repo view` with a repository that allows only squashing.
    struct Fake(Arc<Mutex<Vec<Vec<String>>>>, String);
    impl Runner for Fake {
        fn run(&mut self, call: &Call) -> Result<Reply, Lost> {
            self.0.lock().unwrap().push(call.args.clone());
            let stdout = match (call.args[0].as_str(), call.args[1].as_str()) {
                ("repo", _) => r#"{"mergeCommitAllowed": false, "squashMergeAllowed": true}"#.to_string(),
                (_, "view") => self.1.clone(),
                _ => String::new(),
            };
            Ok(Reply { code: 0, stdout, stderr: String::new() })
        }
        fn neutral(&self) -> PathBuf {
            "/faber/neutral".into()
        }
    }

    fn pr(head: &str, conclusion: &str) -> String {
        serde_json::json!({ "number": 412, "state": "OPEN", "headRefOid": head, "mergeable": "MERGEABLE", "mergeStateStatus": "CLEAN",
            "statusCheckRollup": [{ "__typename": "CheckRun", "name": "lint", "status": "COMPLETED", "conclusion": conclusion }] })
        .to_string()
    }

    #[tokio::test]
    async fn the_tab_reads_once_and_merge_runs_only_through_an_open_gate_on_the_commit_and_way_seen() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _) = super::super::answer::tests::engine(&dir);
        let id = super::super::answer::tests::seed(&engine, Session::from_fn(|_| {}), &[("answer", &[])]);
        let calls = Arc::new(Mutex::new(vec![]));
        let (head, other) = ("a".repeat(40), "b".repeat(40));
        let set = |json: String| {
            let calls = calls.clone();
            engine.with(|c| c.pr_gh.gh = Arc::new(move || Box::new(Fake(calls.clone(), json.clone()))));
        };
        assert_eq!(engine.pr_view(&id, false), Err("error.pr.none"), "no followed pull request, no tab");
        engine.with(|c| {
            let found = Found { repo: "acme/app".into(), number: 412, url: "https://github.com/acme/app/pull/412".into() };
            c.convs.get_mut(&id).unwrap().messages.last_mut().unwrap().follow = Some(follow::start(found, 1));
        });
        set(pr(&head, "FAILURE"));
        assert!(engine.pr_view(&id, false).unwrap().blocked.is_some());
        engine.pr_view(&id, false).unwrap();
        assert_eq!(calls.lock().unwrap().len(), 1, "a kept view is shown without running gh again");
        engine.pr_view(&id, true).unwrap();
        assert_eq!(calls.lock().unwrap().len(), 2, "a fresh read runs gh now");

        let merges = || calls.lock().unwrap().iter().filter(|args| args[1] == "merge").count();
        assert_eq!(engine.pr_merge(&id, &head, "squash").unwrap_err().key, "error.pr.blocked");
        set(pr(&other, "SUCCESS"));
        assert_eq!(engine.pr_merge(&id, &head, "squash").unwrap_err().key, "error.pr.changed", "a newer commit than the one seen");
        set(pr(&head, "SUCCESS"));
        assert_eq!(engine.pr_view(&id, true).unwrap().method, Some("squash"), "the way the repository allows");
        assert_eq!(engine.pr_merge(&id, &head, "merge").unwrap_err().key, "error.pr.changed", "a way the repository refuses");
        assert_eq!(merges(), 0, "gh never merges past the gate");
        engine.pr_merge(&id, &head, "squash").unwrap();
        let last = calls.lock().unwrap().last().unwrap().clone();
        assert_eq!(last, ["pr", "merge", "412", "--repo", "acme/app", "--squash", "--match-head-commit", head.as_str()]);
        engine.shutdown();
    }
}
