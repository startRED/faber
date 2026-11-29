//! A saved plan and its checkpoints. Run records own a snapshot so edits never change work in flight.
use serde::{Deserialize, Serialize};

const MAX_STEPS: usize = 24;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Step {
    Agent { title: String, prompt: String },
    Check { title: String, confirmed: String },
    Approval { title: String, question: String },
    Review { title: String },
}

impl Step {
    fn valid(&self) -> bool {
        let (title, detail) = match self {
            Self::Agent { title, prompt } => (title, Some(prompt)),
            Self::Check { title, confirmed } => (title, Some(confirmed)),
            Self::Approval { title, question } => (title, Some(question)),
            Self::Review { title } => (title, None),
        };
        !title.trim().is_empty() && title.len() <= 240 && detail.is_none_or(|text| !text.trim().is_empty() && text.len() <= 32_000)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workflow {
    pub id: String,
    pub title: String,
    pub revision: u64,
    pub steps: Vec<Step>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Ready,
    Running,
    Waiting,
    Interrupted,
    Failed,
    Done,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Attempt {
    pub id: String,
    pub conversation: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub attempt: String,
    pub detail: String,
    pub evidence: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: String,
    pub workflow: Workflow,
    pub status: Status,
    pub attempt: Option<Attempt>,
    pub finished: Vec<Receipt>,
}

impl Run {
    pub fn new(id: String, workflow: &Workflow) -> Option<Self> {
        if id.is_empty()
            || workflow.id.is_empty()
            || workflow.title.trim().is_empty()
            || workflow.steps.is_empty()
            || workflow.steps.len() > MAX_STEPS
            || !workflow.steps.iter().all(Step::valid)
        {
            return None;
        }
        Some(Self { id, workflow: workflow.clone(), status: Status::Ready, attempt: None, finished: Vec::new() })
    }

    pub fn current(&self) -> Option<&Step> {
        self.workflow.steps.get(self.finished.len())
    }

    /// A caller persists this attempt before launching a conversation, a confirmed check or a question.
    pub fn claim(&mut self, attempt: Attempt) -> bool {
        let Some(step) = self.current() else { return false };
        if self.status != Status::Ready || attempt.id.is_empty() || self.finished.iter().any(|row| row.attempt == attempt.id) {
            return false;
        }
        self.status = if matches!(step, Step::Approval { .. }) { Status::Waiting } else { Status::Running };
        self.attempt = Some(attempt);
        true
    }

    pub fn complete(&mut self, receipt: Receipt) -> bool {
        if !matches!(self.status, Status::Running | Status::Waiting)
            || self.attempt.as_ref().is_none_or(|try_| try_.id != receipt.attempt)
            || receipt.evidence.len() > 32
        {
            return false;
        }
        self.finished.push(receipt);
        self.attempt = None;
        self.status = if self.current().is_some() { Status::Ready } else { Status::Done };
        true
    }

    /// Recover by consulting the previously recorded attempt. The caller can find an agent by conversation id.
    /// A check that stopped mid-step may already have written files or sent something outside Faber.
    pub fn recover(&mut self) {
        if self.status == Status::Running {
            self.status = Status::Interrupted;
        }
    }

    pub fn resume(&mut self) -> bool {
        if !matches!(self.status, Status::Interrupted | Status::Failed) {
            return false;
        }
        self.attempt = None;
        self.status = Status::Ready;
        true
    }

    pub fn stop(&mut self) -> Option<Attempt> {
        if self.status != Status::Done && self.status != Status::Stopped {
            self.status = Status::Stopped;
            return self.attempt.take();
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plan() -> Workflow {
        Workflow {
            id: "weekly".into(),
            title: "Weekly report".into(),
            revision: 1,
            steps: vec![
                Step::Check { title: "Run checks".into(), confirmed: "check".into() },
                Step::Approval { title: "Send".into(), question: "Is it ready?".into() },
            ],
        }
    }

    fn attempt(id: &str) -> Attempt {
        Attempt { id: id.into(), conversation: None }
    }

    fn receipt(id: &str) -> Receipt {
        Receipt { attempt: id.into(), detail: "Finished".into(), evidence: vec!["proof".into()] }
    }

    #[test]
    fn reloading_a_checkpoint_keeps_finished_steps_and_the_original_revision() {
        let mut spec = plan();
        let mut run = Run::new("run".into(), &spec).unwrap();
        assert!(run.claim(attempt("first")));
        assert!(run.complete(receipt("first")));
        assert!(run.claim(attempt("question")));
        spec.revision = 2;
        spec.steps.clear();
        let mut saved: Run = serde_json::from_value(serde_json::to_value(run).unwrap()).unwrap();
        saved.recover();
        assert_eq!(saved.status, Status::Waiting);
        assert_eq!(saved.workflow.revision, 1);
        assert!(!saved.complete(receipt("first")));
        assert!(saved.complete(receipt("question")));
        assert_eq!(saved.status, Status::Done);
    }

    #[test]
    fn a_check_interrupted_by_restart_requires_a_new_explicit_attempt() {
        let mut run = Run::new("run".into(), &plan()).unwrap();
        assert!(run.claim(attempt("first")));
        run.recover();
        assert_eq!(run.status, Status::Interrupted);
        assert!(!run.claim(attempt("new")));
        assert!(run.resume());
        assert!(run.claim(attempt("new")));
        assert!(!run.complete(receipt("first")));
        assert_eq!(run.stop().unwrap().id, "new");
        assert!(!run.resume());
    }
}

const KEY: &str = "workflows";
const VERSION: u8 = 1;
const MAX_WORKFLOWS: usize = 24;
const MAX_RUNS: usize = 60;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    version: u8,
    pub workflows: Vec<Workflow>,
    pub runs: Vec<Run>,
}

impl Default for Book {
    fn default() -> Self {
        Self { version: VERSION, workflows: Vec::new(), runs: Vec::new() }
    }
}

impl Book {
    pub fn read(project: &faber_engine_core::model::Project) -> Result<Self, &'static str> {
        let Some(saved) = project.extra.get(KEY) else { return Ok(Self::default()) };
        let book: Self = serde_json::from_value(saved.clone()).map_err(|_| "error.store.corrupt")?;
        if book.version != VERSION || book.workflows.len() > MAX_WORKFLOWS || book.runs.len() > MAX_RUNS {
            return Err("error.store.corrupt");
        }
        Ok(book)
    }

    pub fn store(&self, project: &mut faber_engine_core::model::Project) -> Result<(), &'static str> {
        project.extra.insert(KEY.into(), serde_json::to_value(self).map_err(|_| "error.store.write")?);
        Ok(())
    }

    pub fn save(&mut self, mut workflow: Workflow) -> Result<(), &'static str> {
        if workflow.id.is_empty()
            || workflow.id.len() > 64
            || workflow.title.trim().is_empty()
            || workflow.title.len() > 240
            || workflow.steps.is_empty()
            || workflow.steps.len() > MAX_STEPS
            || !workflow.steps.iter().all(Step::valid)
        {
            return Err("error.workflow.invalid");
        }
        if let Some(old) = self.workflows.iter_mut().find(|old| old.id == workflow.id) {
            workflow.revision = old.revision.checked_add(1).ok_or("error.workflow.invalid")?;
            *old = workflow;
        } else {
            if self.workflows.len() >= MAX_WORKFLOWS {
                return Err("error.workflow.full");
            }
            workflow.revision = 1;
            self.workflows.push(workflow);
        }
        Ok(())
    }

    /// Add a stable invocation key once. Keep active and interrupted records when trimming retired history.
    pub fn start(&mut self, id: String, workflow: &str) -> Result<bool, &'static str> {
        if self.runs.iter().any(|run| run.id == id) {
            return Ok(false);
        }
        let definition = self.workflows.iter().find(|row| row.id == workflow).ok_or("error.workflow.unknown")?;
        let run = Run::new(id, definition).ok_or("error.workflow.invalid")?;
        if self.runs.len() == MAX_RUNS {
            let replaceable = self.runs.iter().position(|row| matches!(row.status, Status::Done | Status::Stopped));
            self.runs.remove(replaceable.ok_or("error.workflow.full")?);
        }
        self.runs.push(run);
        Ok(true)
    }
}
