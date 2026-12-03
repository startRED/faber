//! Engine facade for Faber's global preferences memory (`faber_engine_store::global_memory`, R602).
//! All reads/writes stay inside `opts.data_dir/global-memory.json`; never touches CLI credential folders
//! and never holds the global `Core` mutex across disk I/O.

use super::*;
use crate::global_memory::{self, Category, GlobalMemoryView};
use std::sync::{Mutex, OnceLock};

fn io_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

impl Engine {
    fn global_memory_ctx(&self) -> (PathBuf, u64) {
        self.with(|c| (c.opts.data_dir.clone(), (c.secs() * 1000.0).max(0.0) as u64))
    }

    pub fn global_memory(&self) -> Result<GlobalMemoryView, String> {
        let (dir, _) = self.global_memory_ctx();
        let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
        global_memory::load(&dir).map(|m| m.view()).map_err(String::from)
    }

    pub fn global_memory_add(&self, category: &str, text: &str) -> Result<GlobalMemoryView, String> {
        let cat = Category::parse(category).ok_or_else(|| "error.globalMemory.invalid".to_string())?;
        let (dir, now_ms) = self.global_memory_ctx();
        let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut mem = global_memory::load(&dir).map_err(String::from)?;
        mem.add(cat, text, now_ms).map_err(String::from)?;
        global_memory::save(&dir, &mem).map_err(String::from)?;
        Ok(mem.view())
    }

    pub fn global_memory_remove(&self, id: &str) -> Result<GlobalMemoryView, String> {
        let (dir, _) = self.global_memory_ctx();
        let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut mem = global_memory::load(&dir).map_err(String::from)?;
        if mem.remove(id) {
            global_memory::save(&dir, &mem).map_err(String::from)?;
        }
        Ok(mem.view())
    }

    pub fn global_memory_promote(&self, candidate_id: &str) -> Result<GlobalMemoryView, String> {
        let (dir, now_ms) = self.global_memory_ctx();
        let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut mem = global_memory::load(&dir).map_err(String::from)?;
        mem.promote(candidate_id, now_ms).map_err(String::from)?;
        global_memory::save(&dir, &mem).map_err(String::from)?;
        Ok(mem.view())
    }

    pub fn global_memory_dismiss(&self, candidate_id: &str) -> Result<GlobalMemoryView, String> {
        let (dir, _) = self.global_memory_ctx();
        let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut mem = global_memory::load(&dir).map_err(String::from)?;
        if mem.dismiss_candidate(candidate_id) {
            global_memory::save(&dir, &mem).map_err(String::from)?;
        }
        Ok(mem.view())
    }

    pub fn global_memory_record_pattern(&self, project_id: &str, category: &str, text: &str) -> Result<GlobalMemoryView, String> {
        let cat = Category::parse(category).ok_or_else(|| "error.globalMemory.invalid".to_string())?;
        let (dir, now_ms) = self.global_memory_ctx();
        let _guard = io_lock().lock().unwrap_or_else(|e| e.into_inner());
        let mut mem = global_memory::load(&dir).map_err(String::from)?;
        mem.record_project_pattern(project_id, cat, text, now_ms).map_err(String::from)?;
        global_memory::save(&dir, &mem).map_err(String::from)?;
        Ok(mem.view())
    }
}
