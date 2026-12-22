//! The person's own MCP servers: saved, read back without their values, and handed to sessions (`engine-projects`).

use super::*;
use crate::own_servers::{OwnServer, OwnServerView, save};

impl Engine {
    /// Never with the values of variables and headers; `off` is the switch of `project_id`.
    pub fn own_mcp_servers(&self, project_id: Option<&str>) -> Result<Vec<OwnServerView>, String> {
        let (saved, disabled) = self.with(|core| (core.store.own_servers(), core.project_disabled_servers(project_id)));
        let saved = saved.map_err(|fault| fault.key().to_string())?;
        Ok(saved.iter().map(|server| OwnServerView { off: disabled.contains(&server.full_name()), ..server.view() }).collect())
    }

    /// Looks the program up first, outside the lock: a command that names nothing is told now, not at the next message.
    pub fn save_own_mcp_server(&self, draft: OwnServer, edit: bool) -> Result<(), String> {
        let command = draft.command.trim();
        if draft.url.trim().is_empty() && !command.is_empty() && crate::own_launch::resolve(command).is_none() {
            return Err("error.ownServer.command".into());
        }
        self.with(|core| {
            let saved = core.store.own_servers().map_err(|fault| fault.key().to_string())?;
            let next = save(&saved, draft, edit, uuid::Uuid::new_v4().to_string())?;
            core.store.save_own_servers(&next).map_err(|fault| fault.key().to_string())?;
            // Drawn apps of a changed server are asked about again (`apps.rs`).
            (core.emit)(AppEvent::Catalog);
            Ok(())
        })
    }

    /// Also forgets that projects had switched it off, so a new server of the same name starts on.
    pub fn remove_own_mcp_server(&self, name: &str) -> Result<(), String> {
        self.with(|core| {
            let mut saved = core.store.own_servers().map_err(|fault| fault.key().to_string())?;
            let Some(at) = saved.iter().position(|server| server.name == name) else { return Ok(()) };
            let gone = saved.remove(at).full_name();
            core.store.save_own_servers(&saved).map_err(|fault| fault.key().to_string())?;
            (core.emit)(AppEvent::Catalog);
            let mut projects = core.store.projects_checked().map_err(|fault| fault.key().to_string())?;
            let mut changed = false;
            for project in &mut projects {
                changed |= project.disabled_mcp_servers.remove(&gone);
            }
            if changed {
                core.store.save_projects(&projects).map_err(|fault| fault.key().to_string())?;
                core.list_changed();
            }
            Ok(())
        })
    }
}

impl Core {
    /// What tells the person's servers of a launch apart; none where the launch gets none. A file that cannot be read
    /// gives none rather than stopping the message.
    pub(super) fn own_identity(&self, area: Area, permissions: Permissions, disabled: &[String]) -> Option<String> {
        crate::own_launch::identity(&self.store.own_servers().unwrap_or_default(), disabled, area, permissions)
    }
}
