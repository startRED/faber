//! On-demand usage accounting can open one conversation at a time outside the engine lock.
use super::*;
use faber_engine_core::usage_history::{Meter, SavedUsage};
use std::collections::BTreeSet;

pub struct UsageInput {
    root: Arc<PathBuf>,
    ids: Vec<String>,
    project: Option<String>,
}

impl Store {
    pub fn usage_input(&self, since: u64, project: Option<&str>) -> UsageInput {
        let ids = self
            .list()
            .into_iter()
            .filter(|row| row.updated_at >= since && !row.temporary && project.is_none_or(|id| row.project_id.as_deref() == Some(id)))
            .map(|row| row.id)
            .collect();
        UsageInput { root: self._data_root.clone(), ids, project: project.map(str::to_string) }
    }
}

impl UsageInput {
    pub fn collect(self, meter: &mut Meter, live: Vec<SavedUsage>) {
        let ids: BTreeSet<_> = live.iter().map(|saved| saved.id.clone()).collect();
        for saved in live {
            meter.add(saved);
        }
        let directory = crate::project_memory::Directory::open(&self.root, Path::new("conversations"));
        for id in self.ids {
            if ids.contains(&id) {
                continue;
            }
            if id.is_empty() || !id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-') {
                meter.unreadable_conversations += 1;
                continue;
            }
            let saved = directory
                .as_ref()
                .ok()
                .and_then(|dir| records::open(&id, None, |path| dir.beside(path)).ok())
                .and_then(|record| serde_json::from_reader::<_, SavedUsage>(io::BufReader::new(record)).ok());
            let Some(saved) = saved.filter(|saved| saved.id == id) else {
                meter.unreadable_conversations += 1;
                continue;
            };
            if self.project.as_deref().is_none_or(|project| saved.project_id.as_deref() == Some(project)) {
                meter.add(saved);
            }
        }
    }
}
