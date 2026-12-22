use super::*;
use crate::mcp_servers::{List, Reported};
use std::collections::BTreeSet;

pub(super) const CHECK_PENDING: &str = "catalog launch check pending";
type CheckedKit = (crate::tools::Delivery, crate::tools::kits::Report);
type AfterCheck = Box<dyn FnOnce(&mut Core) + Send>;

#[derive(Default)]
pub(super) struct KitFilter {
    pub(super) job: Option<String>,
    pub(super) skills: Option<Vec<String>>,
}

#[derive(Clone, PartialEq, Eq)]
struct CheckKey {
    vendor: Vendor,
    area: Area,
    permissions: Permissions,
    cwd: PathBuf,
    request: String,
    job_filter: Option<String>,
    requested_skills: Option<Vec<String>>,
    snapshot: Option<String>,
    skills: Option<Vec<String>>,
    servers: Option<String>,
    generation: u64,
    disabled: Vec<String>,
    native: Option<String>,
    previous: Vec<String>,
    own: Option<String>,
}

pub(super) struct LaunchCheck {
    key: CheckKey,
    pub(super) token: u64,
    pub(super) rules_refreshed: bool,
    ready: Option<CheckedKit>,
    after: Option<AfterCheck>,
    pub(super) owner: String,
    owner_sid: Option<u64>,
}

fn own_session(saved: &[crate::own_servers::OwnServer], key: &CheckKey, data_dir: &Path) -> crate::own_launch::Session {
    let folder = data_dir.join(crate::own_servers::FOLDER);
    crate::own_launch::session(saved, &key.disabled, key.area, key.permissions, folder, &crate::own_launch::resolve)
}

/// What the project itself brings to this launch, read on the launch worker. `trust` is what the person trusted, given for the
/// CLIs that take no list of sources: whether this one may load what the folder brings, and the written instructions Codex
/// skips when it may not.
fn project_sources(
    delivery: &mut crate::tools::Delivery,
    key: &CheckKey,
    data: Option<&Path>,
    trust: Option<crate::project_settings::Trusted>,
) {
    let home = crate::project_settings::home();
    delivery.project_instructions = data.and_then(|data| crate::project_instructions::file(&key.cwd, home.as_deref(), data));
    if let Some(record) = trust {
        let found = crate::project_settings::found_by(key.vendor, &key.cwd, home.as_deref());
        delivery.own_config =
            found.is_empty() || (key.permissions != Permissions::Isolated && crate::project_settings::loads(&found, &record, key.vendor));
        if key.vendor == Vendor::Codex && !delivery.own_config {
            delivery.codex_instructions = crate::project_instructions::text_for_codex(&key.cwd, home.as_deref());
        }
    }
}

fn verify_kit(store: crate::tools::Store, key: CheckKey, (delivery, mut report): CheckedKit) -> CheckedKit {
    let CheckKey { vendor, area, permissions, disabled, mut previous, native, requested_skills, .. } = key;
    if let Some(ids) = requested_skills {
        previous.retain(|id| ids.contains(id));
    }
    let may_retain = delivery.servers.is_empty();
    let (mut delivery, damaged, io_error) = delivery.verified_for_launch(vendor);
    report.ids.retain(|id| {
        delivery.skill_ids.as_ref().is_some_and(|ids| ids.contains(id))
            || delivery.servers.iter().any(|server| server.name == format!("faber-{id}"))
    });
    if !damaged.is_empty() {
        report.error = Some("error.tools.reinstall".into());
    } else if io_error {
        report.error = Some("error.tools.snapshot".into());
    }
    if vendor == Vendor::Codex
        && native.is_some()
        && may_retain
        && delivery.servers.is_empty()
        && store.retain_servers(&mut delivery, &previous, area, permissions, &disabled)
    {
        report.ids.retain(|id| delivery.skill_ids.as_ref().is_some_and(|ids| ids.contains(id)));
    }
    if report.error.is_none() {
        report.error = store.preparation_error().or_else(|| previous.iter().find_map(|id| store.item_status(id)));
    }
    (delivery, report)
}

pub(super) struct Reading {
    pub sid: u64,
    pub conversation: String,
    pub added: BTreeSet<String>,
    pub servers: Vec<Reported>,
    pub read_at: Option<f64>,
    pub cwd: PathBuf,
}

impl Engine {
    /// Called only while the catalog's server part is open. Never starts a CLI to get a list.
    pub async fn mcp_servers(&self, project_id: &str) -> Result<Vec<List>, String> {
        self.project(project_id)?;
        let latest = self.with(|core| {
            core.mcp_servers.get(&(project_id.into(), Vendor::Codex)).and_then(|reading| {
                let live = core.live.get(&reading.conversation).filter(|l| l.sid == reading.sid && l.vendor == Vendor::Codex)?;
                Some((reading.conversation.clone(), reading.sid, live.session.mcp_status()))
            })
        });
        if let Some((conversation, sid, receive)) = latest
            && let Ok(Ok(Some(servers))) = tokio::time::timeout(Duration::from_secs(5), receive).await
        {
            self.with(|core| core.note_mcp_servers(&conversation, sid, servers));
        }
        let project = self.project(project_id)?;
        let installed: BTreeSet<_> = self
            .with(|c| c.catalog_store())
            .installed_resources()
            .into_keys()
            .filter(|id| crate::tools::plugins::find_resource(id).is_some_and(|i| i.serves()))
            .map(|id| format!("faber-{id}"))
            .collect();
        let snapshots = self.with(|core| {
            core.opts
                .clis
                .keys()
                .map(|vendor| {
                    let reading = core.mcp_servers.get(&(project_id.into(), *vendor));
                    (
                        *vendor,
                        reading.map(|r| r.cwd.clone()).unwrap_or_else(|| PathBuf::from(&project.path)),
                        reading.map(|r| (r.servers.clone(), r.added.clone(), r.read_at)),
                    )
                })
                .collect::<Vec<_>>()
        });
        Ok(snapshots
            .into_iter()
            .map(|(vendor, folder, reading)| {
                let (servers, added, read_at) = reading.unwrap_or_default();
                let project_names = crate::mcp_servers::project_names(&folder, vendor);
                List {
                    vendor,
                    read_at,
                    rows: crate::mcp_servers::rows(&servers, &added, &installed, &project.disabled_mcp_servers, &project_names),
                }
            })
            .collect())
    }

    pub fn set_mcp_server(&self, project_id: &str, name: &str, enabled: bool) -> Result<(), String> {
        let own =
            || self.own_mcp_servers(None).is_ok_and(|all| all.iter().any(|s| name == format!("{}{}", crate::own_servers::PREFIX, s.name)));
        if !crate::tools::plugins::resources().iter().any(|i| i.serves() && name == format!("faber-{}", i.id)) && !own() {
            return Err("error.tools.unknown".into());
        }
        let before = self.project(project_id)?;
        let mut project = before.clone();
        if enabled {
            project.disabled_mcp_servers.remove(name);
        } else {
            project.disabled_mcp_servers.insert(name.into());
        }
        self.update_project(&before, &project)?;
        self.computer_revoke();
        Ok(())
    }
}

impl Core {
    pub(super) fn session_tools(
        &self,
        vendor: Vendor,
        area: Area,
        permissions: Permissions,
        project_id: Option<&str>,
        request: &str,
        cwd: &Path,
    ) -> (crate::tools::Delivery, crate::tools::kits::Report) {
        self.session_tools_filtered(vendor, area, permissions, project_id, request, cwd, None, None)
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn session_tools_filtered(
        &self,
        vendor: Vendor,
        area: Area,
        permissions: Permissions,
        project_id: Option<&str>,
        request: &str,
        cwd: &Path,
        job_filter: Option<&str>,
        requested_skills: Option<&[String]>,
    ) -> CheckedKit {
        let deferred = area == Area::Project;
        #[cfg(test)]
        let deferred = deferred && !self.synchronous_kit_checks;
        if deferred {
            return Default::default();
        }
        let disabled = self.session_disabled_servers(project_id, vendor);
        let store = self.catalog_store();
        // Chat consumes bounded instructions directly; it never discovers files through a plugin.
        let selection_vendor = if vendor == Vendor::Claude && area == Area::Chat { Vendor::Codex } else { vendor };
        let facts = (area == Area::Project).then(|| crate::project::rules::kit_facts(cwd).ok()).flatten();
        let (mut delivery, report) = store.ready_kit_from_facts_filtered(
            selection_vendor,
            request,
            Some(cwd),
            area,
            permissions,
            &disabled,
            facts.as_ref(),
            job_filter,
            requested_skills,
        );
        if vendor == Vendor::Claude && area == Area::Chat {
            delivery.plugin = None;
        }
        let (request, cwd) = (request.to_string(), cwd.to_path_buf());
        let prepare = move || store.prepare_kit_for(selection_vendor, &request, Some(&cwd), area, permissions, &disabled);
        // A detached worker races the next try_lock in ready_kit_for and empties its kit; tests prepare in line.
        #[cfg(test)]
        if self.synchronous_kit_checks {
            prepare();
            return (delivery, report);
        }
        self.opts.runtime.spawn_blocking(prepare);
        (delivery, report)
    }

    pub(super) fn after_kit_check(&mut self, key: &str, after: impl FnOnce(&mut Core) + Send + 'static) {
        if let Some(check) = self.kit_checks.get_mut(key) {
            check.after = Some(Box::new(after));
        }
    }

    pub(super) fn checked_session_tools(
        &mut self,
        conv: &str,
        vendor: Vendor,
        permissions: Permissions,
        cwd: &Path,
        facts: Option<(PathBuf, crate::project::rules::Facts)>,
    ) -> Result<CheckedKit, String> {
        let c = self.convs.get(conv).ok_or("error.conversationGone")?;
        let area = c.area;
        let request = c.messages.iter().rev().find(|m| m.role == Role::User).map(|m| m.text.clone()).unwrap_or_default();
        let project = c.project_id.clone();
        let native = c.resumable(vendor).cloned();
        let previous = c
            .session_kits
            .get(&vendor)
            .filter(|(id, _, _)| Some(id) == native.as_ref())
            .map(|(_, ids, _)| ids.clone())
            .or_else(|| {
                native.as_ref().and_then(|_| {
                    c.messages
                        .iter()
                        .rev()
                        .filter(|m| m.vendor == Some(vendor))
                        .find_map(|m| m.tool_kit.as_ref().map(|kit| kit.ids.clone()))
                })
            })
            .unwrap_or_default();
        let delegated = (!c.delegated_skills.is_empty()).then(|| c.delegated_skills.clone());
        let mut raw = self.session_tools_filtered(vendor, area, permissions, project.as_deref(), &request, cwd, None, delegated.as_deref());
        raw.0.guide = self.guide_for(vendor, area, permissions);
        let disabled = self.session_disabled_servers(project.as_deref(), vendor);
        raw.0.disabled_servers.clone_from(&disabled);
        self.check_kit(
            conv,
            conv,
            vendor,
            area,
            permissions,
            cwd,
            request,
            native,
            previous,
            disabled,
            raw,
            facts,
            KitFilter { job: None, skills: delegated },
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub(super) fn check_kit(
        &mut self,
        name: &str,
        owner: &str,
        vendor: Vendor,
        area: Area,
        permissions: Permissions,
        cwd: &Path,
        request: String,
        native: Option<String>,
        previous: Vec<String>,
        disabled: Vec<String>,
        mut raw: CheckedKit,
        facts: Option<(PathBuf, crate::project::rules::Facts)>,
        filter: KitFilter,
    ) -> Result<CheckedKit, String> {
        let store = self.catalog_store();
        // The person's own servers: what is saved is read here, the programs are looked up on the check's worker.
        let own = self.store.own_servers().unwrap_or_default();
        let own_identity = crate::own_launch::identity(&own, &disabled, area, permissions);
        let key = CheckKey {
            vendor,
            area,
            permissions,
            cwd: cwd.into(),
            request,
            job_filter: filter.job,
            requested_skills: filter.skills,
            snapshot: raw.0.identity(),
            skills: raw.0.skill_ids.clone(),
            servers: raw.0.server_identity(),
            generation: store.generation(),
            disabled,
            native,
            previous,
            own: own_identity,
        };
        // Excluding damaged resources changes the pick; keep this launch's diagnosis across that retry only.
        if let Some(check) = self.kit_checks.get(name) {
            let mut previous = check.key.clone();
            previous.skills = key.skills.clone();
            previous.servers = key.servers.clone();
            if key.snapshot.is_none() {
                previous.snapshot = None;
            }
            if previous == key && raw.1.error.is_none() {
                raw.1.error = check.ready.as_ref().and_then(|(_, report)| report.error.clone());
            }
        }
        if area != Area::Project && raw.0.lease.is_none() && raw.0.servers.is_empty() {
            self.kit_checks.remove(name);
            return Ok(raw);
        }
        // The project's own skills (R606): which of them this session may get is read with the record of what Faber wrote
        // or the person turned on, for the lead and for every helper, in the folder the session works in.
        // A conversation of no known project has no record: everything in its folder is told off, nothing is in use. Only
        // the tool that does not read the folder itself gets copies.
        let project_skills = (area == Area::Project).then(|| {
            let project = self.convs.get(owner).and_then(|c| c.project_id.clone()).unwrap_or_default();
            let native = vendor == Vendor::Claude
                && permissions != Permissions::Isolated
                && self.loads_project_settings(Some(&project), cwd, vendor);
            let trust = (vendor != Vendor::Claude).then(|| self.store.settings_trust_reader(&project));
            (self.store.kept_skills_reader(&project), (vendor == Vendor::Claude).then(|| self.opts.data_dir.clone()), native, trust)
        });
        #[cfg(test)]
        if self.synchronous_kit_checks {
            if let Some((kept, data, native, trust)) = project_skills {
                project_sources(&mut raw.0, &key, data.as_deref(), trust.map(|read| read()));
                raw.0.project_skills = Some(Arc::new(crate::project_skills::session(&key.cwd, &kept(), data.as_deref(), native)));
            }
            raw.0.own = own_session(&own, &key, &self.opts.data_dir);
            return Ok(verify_kit(store, key, raw));
        }
        if let Some(check) = self.kit_checks.get_mut(name).filter(|check| check.key == key && (facts.is_none() || check.rules_refreshed)) {
            if let Some(ready) = check.ready.take() {
                self.kit_checks.remove(name);
                return Ok(ready);
            }
            return Err(CHECK_PENDING.into());
        }
        self.tick += 1;
        let token = self.tick;
        self.kit_checks.insert(
            name.into(),
            LaunchCheck {
                key: key.clone(),
                token,
                rules_refreshed: facts.is_some(),
                ready: None,
                after: None,
                owner: owner.into(),
                owner_sid: self.live.get(owner).filter(|_| name.starts_with("helper:")).map(|live| live.sid),
            },
        );
        let (me, name, gate, data_dir) = (self.me.clone(), name.to_string(), self.kit_check_gate.clone(), self.opts.data_dir.clone());
        let kept = (area == Area::Project && name == owner && !self.bench.off(BenchPart::StartCard))
            .then(|| self.convs.get(owner).and_then(|c| c.project_id.as_deref()))
            .flatten()
            .map(|project| (self.store.kept_decisions_reader(project), self.store.approved_learning_reader(project)));
        #[cfg(test)]
        let hook = self.kit_check_hook.take();
        self.opts.runtime.spawn(async move {
            let Ok(permit) = gate.acquire_owned().await else { return };
            let Some(core) = me.upgrade() else { return };
            {
                let core = core.lock().unwrap_or_else(|e| e.into_inner());
                if core.kit_checks.get(&name).is_none_or(|check| check.token != token) {
                    return;
                }
            }
            let checked = tokio::task::spawn_blocking(move || {
                let _permit = permit;
                #[cfg(test)]
                if let Some((started, gate, _)) = &hook {
                    let _ = started.send(());
                    gate.wait();
                }
                #[cfg(test)]
                let started_at = std::time::Instant::now();
                // Reuse the rules snapshot; a separate working copy gets one bounded read on this worker.
                let facts = (key.area == Area::Project).then(|| {
                    facts.filter(|(folder, _)| *folder == key.cwd).map(|(_, facts)| facts).unwrap_or_else(|| {
                        if kept.is_some() { crate::project::rules::facts(&key.cwd) } else { crate::project::rules::kit_facts(&key.cwd) }
                            .unwrap_or_default()
                    })
                });
                let mut raw = if let Some(facts) = &facts {
                    let mut selected = store.kit_from_facts_filtered(
                        key.vendor,
                        &key.request,
                        &key.cwd,
                        key.permissions,
                        &key.disabled,
                        facts,
                        key.job_filter.as_deref(),
                        key.requested_skills.as_deref(),
                    );
                    selected.0.guide = raw.0.guide;
                    selected
                } else {
                    raw
                };
                if let Some((read_kept, read_learning)) = kept {
                    use crate::project::{memory, rules};
                    let decisions = memory::kept_for_card(&key.cwd, &read_kept()).unwrap_or_default();
                    let taste = memory::taste_for_card(&key.cwd, &read_learning()).unwrap_or_default();
                    let proj_map = crate::project_map::render_cached(&key.cwd);
                    let global_prefs = crate::global_memory::load(&data_dir).map(|m| m.for_card()).unwrap_or_default();
                    raw.0.start_card = Some(rules::card_with_context(
                        facts.as_ref().unwrap_or(&rules::Facts::default()),
                        &decisions.iter().map(String::as_str).collect::<Vec<_>>(),
                        &taste.iter().map(String::as_str).collect::<Vec<_>>(),
                        proj_map.as_deref(),
                        &global_prefs.iter().map(String::as_str).collect::<Vec<_>>(),
                    ));
                }
                if let Some((kept, data, native, trust)) = project_skills {
                    project_sources(&mut raw.0, &key, data.as_deref(), trust.map(|read| read()));
                    raw.0.project_skills = Some(Arc::new(crate::project_skills::session(&key.cwd, &kept(), data.as_deref(), native)));
                }
                raw.0.own = own_session(&own, &key, &data_dir);
                let checked = verify_kit(store, key, raw);
                #[cfg(test)]
                if let Some((_, _, finished)) = hook {
                    let _ = finished.send(started_at.elapsed());
                }
                checked
            })
            .await;
            let Some(core) = me.upgrade() else { return };
            let mut core = core.lock().unwrap_or_else(|e| e.into_inner());
            if checked.is_err() {
                core.failed_kit_check(&name, token);
                return;
            }
            let Some(check) = core.kit_checks.get_mut(&name).filter(|check| check.token == token) else { return };
            check.ready = checked.ok();
            if let Some(after) = check.after.take() {
                after(&mut core);
            }
            // A stopped/deleted owner or a failed gate must not retain the checked snapshot indefinitely.
            if core.kit_checks.get(&name).is_some_and(|check| check.token == token && check.ready.is_some()) {
                core.kit_checks.remove(&name);
            }
        });
        Err(CHECK_PENDING.into())
    }

    pub(super) fn failed_kit_check(&mut self, name: &str, token: u64) {
        let Some(check) = self.kit_checks.get(name).filter(|check| check.token == token) else { return };
        let owner = check.owner.clone();
        let owner_sid = check.owner_sid;
        self.kit_checks.remove(name);
        if let Some(call) = name.strip_prefix("helper:") {
            self.finish_worker_admission(name);
            if let Some(live) = self.live.get(&owner).filter(|live| Some(live.sid) == owner_sid) {
                let (_, text) = crate::helper::report(false, "", &[], Some("the catalog files could not be checked"));
                live.session.helper_reply(call, false, text);
            }
        } else if self.convs.get(&owner).is_some_and(|conversation| conversation.compacting) && self.compacts.remove(&owner).is_some() {
            if let Some(conversation) = self.convs.get_mut(&owner) {
                conversation.compacting = false;
            }
            self.list_changed();
            self.drain(&owner);
        } else if let Some(reply) = self
            .convs
            .get(&owner)
            .and_then(|conversation| conversation.messages.last())
            .filter(|message| message.status == Some(Status::Streaming))
            .map(|message| message.id.clone())
        {
            self.fail_reply(&owner, &reply, "error.tools.snapshot".into());
        }
    }

    pub(super) fn project_disabled_servers(&self, project_id: Option<&str>) -> Vec<String> {
        project_id
            .and_then(|id| self.store.projects().into_iter().find(|p| p.id == id))
            .map(|p| p.disabled_mcp_servers.into_iter().collect())
            .unwrap_or_default()
    }

    pub(super) fn note_mcp_servers(&mut self, conversation: &str, sid: u64, servers: Vec<Reported>) {
        let Some(live) = self.live.get(conversation).filter(|live| live.sid == sid) else { return };
        let Some(project) = self.convs.get(conversation).and_then(|c| c.project_id.as_ref()) else { return };
        let key = (project.clone(), live.vendor);
        let at = self.secs();
        if let Some(reading) = self.mcp_servers.get_mut(&key).filter(|r| r.sid == sid && r.conversation == conversation) {
            reading.servers = servers;
            reading.read_at = Some(at);
        }
    }
}
