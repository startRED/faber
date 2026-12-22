//! The person's trust in a project's own settings files (`faber_engine_projects::project_settings`): per project, each
//! file and the hashes of the contents they trusted. Kept with Faber's other records of the person's decisions, so no agent
//! and no repository can write it.

use super::*;

type Record = BTreeMap<String, Vec<String>>;
/// Contents trusted per file: a separate copy of the project made a few versions ago still finds its own.
const HASHES: usize = 8;

impl Store {
    fn settings_trust_file(&self) -> PathBuf {
        self.skills_kept.with_file_name("settings-trust.json")
    }

    /// Read when the closure is called. A missing or damaged record trusts nothing.
    pub fn settings_trust_reader(&self, project: &str) -> impl FnOnce() -> Record + Send + 'static + use<> {
        let (path, project) = (self.settings_trust_file(), project.to_string());
        move || read::<BTreeMap<String, Record>>(&path).unwrap_or_default().remove(&project).unwrap_or_default()
    }

    /// Called under the engine lock; a failed write never reports trust as saved.
    pub fn trust_settings(&self, project: &str, files: impl IntoIterator<Item = (String, String)>) -> Result<(), Fault> {
        let path = self.settings_trust_file();
        let mut all: BTreeMap<String, Record> = read_checked(&path)?.unwrap_or_default();
        let record = all.entry(project.into()).or_default();
        for (file, hash) in files {
            let hashes = record.entry(file).or_default();
            hashes.retain(|kept| *kept != hash);
            hashes.push(hash);
            let extra = hashes.len().saturating_sub(HASHES);
            hashes.drain(..extra);
        }
        fs::create_dir_all(path.parent().expect("record has a parent")).map_err(|e| Fault::of_write(&e))?;
        self.write(&path, &all)
    }
}
