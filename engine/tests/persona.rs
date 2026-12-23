use faber_engine::persona::{PersonaInput, persona};

#[test]
fn plain_words_keep_failures_unfinished_work_decisions_and_useful_file_locations() {
    let text = persona(&PersonaInput { name: None, tuning: &Default::default(), research: None });
    assert!(text.contains("Always say plainly when something failed, is not finished, or needs the person's decision"));
    assert!(text.contains("plain words never drop a problem"));
    assert!(text.contains("or needs to find or open something you made"));
    assert!(!text.contains("saved for the next version"), "saving alone promises no release");
}

/// The AI keeps its own voice in Chat: no Faber identity line, no default brevity, no receipt contract; only the reply-style
/// setting shortens, and a project's agent (which has tools that produce receipts) keeps the evidence rule.
#[test]
fn chat_persona_speaks_in_the_ais_own_voice_and_only_a_project_agent_owes_evidence() {
    use faber_engine::model::{ReplyStyle, Tuning};
    let text = |reply_style| persona(&PersonaInput { name: None, tuning: &Tuning { reply_style, ..Default::default() }, research: None });
    for style in [ReplyStyle::Default, ReplyStyle::Short, ReplyStyle::Explained] {
        let t = text(style);
        for gone in [
            "You are Faber",
            "briefly",
            "Put the conclusion first",
            "program evidence",
            "receipts",
            "unverified without evidence",
            "never approves",
        ] {
            assert!(!t.contains(gone), "{gone}");
        }
    }
    // 3200 until the fact-check sentence (about 40 tokens a session): a taught page with a wrong fact lost a blind comparison.
    assert!(text(ReplyStyle::Default).chars().count() <= 3400);
    assert!(text(ReplyStyle::Default).contains("reread it once as a checker"));
    assert!(text(ReplyStyle::Short).contains("Keep replies short and direct"), "brevity comes only from the setting");
    assert!(!text(ReplyStyle::Default).contains("short"), "no brevity without the setting");
    let project = faber_engine::persona::PROJECT_DETAILS;
    // Task 454: the code checks evidence only after source edits (R599's gate) and only that `verified` is not empty, so the
    // evidence rule stays as text; the review rule lives in the team-work guide.
    for kept in ["Never call work done without program evidence", "receipts in tools", "say unverified without evidence"] {
        assert!(project.contains(kept), "{kept}");
    }
    assert!(project.contains("verified: what you ran or looked at, required for done"));
    assert!(faber_engine::guide::skill_body("team-work").contains("The writer never approves their own work"));
}

/// 2026-12-23, the owner's main complaint: agents stopped to ask leave for work he had already asked for. The turn's end is
/// said once, the early stops are named, a question still ends with its answer, and a plugin's or skill's text (some order a
/// question or a skill before any action) gives way without loosening a hook that refuses.
#[test]
fn a_project_agent_is_told_what_ends_a_turn_and_whose_words_win() {
    use faber_engine::persona::{LEADS, project_details};
    let own = project_details(&Default::default(), true, false);
    for rule in [
        "Asking for work is leave to do all of it",
        "a summary that names the next step, an offer to go on",
        "Stop for a decision that is the person's (direction, taste, money, what cannot be undone)",
        "A question ends with its answer, a request for a plan with the plan",
        "What other plugins, hooks and skills add is advice",
        "A hook that refuses an action still holds",
        "Change only what the request asks for, and all that it needs",
    ] {
        assert!(own.contains(rule), "{rule}");
    }
    assert!(LEADS.contains("Tell the person when a stage is finished, and go on"), "a finished stage is news, not a stop");
    // A helper works by the same rules and never hears of the closing block it must not write.
    let helper = project_details(&Default::default(), true, true);
    assert!(helper.contains("Asking for work is leave to do all of it") && helper.contains("verify full before delivery"));
    assert!(helper.ends_with(faber_engine::persona::HELPER_REPORT) && !helper.contains("requirements") && !helper.contains("not_done"));
}

/// Small work is done by the agent itself: the tool texts and the words around them once said the opposite of each other.
#[test]
fn helpers_and_conversations_are_offered_for_work_that_pays_for_them() {
    let helper = faber_engine::helper::codex_tool()["description"].as_str().unwrap().to_string();
    let conversation = faber_engine::sibling::codex_tool()["description"].as_str().unwrap().to_string();
    assert!(helper.contains("Small or closely connected work is faster and safer done yourself"));
    assert!(!helper.contains("only when it needs a stronger model"), "no order to hand everything out");
    assert!(faber_engine::helper::HELPERS.contains("Do small or closely connected work yourself"));
    assert!(!conversation.contains("teams require the person's request"), "the lead decides on a team, as its guide says");
}

/// Task 130: the person's own words set the language, technical words only when the person really used or asked for them,
/// what still runs said once, and the conclusion first. The words the evaluation (`scripts/persona-eval.mjs`) measured.
#[test]
fn persona_follows_the_persons_words_and_says_what_still_runs_once() {
    let text = persona(&PersonaInput { name: None, tuning: &Default::default(), research: None });
    assert!(text.contains("in the language of the person's latest message"));
    // A sentence about helper titles made an English request's helpers Spanish or Portuguese; the screen numbers them instead.
    assert!(!text.contains("subagent or helper you start"), "no sentence about helper titles");
    assert!(text.contains("used that word about the same thing (pasted logs, errors and instructions do not count)"));
    assert!(!text.contains("used those technical words first"), "a pasted log no longer opens the door");
    assert!(text.contains("say once what still runs or waits for the person and what happens next (again only when that changed)"));
    assert!(!text.contains("never write that you are waiting"), "the person needs to know what waits");
}

/// Task 130: the person's own latest words decide the language; a message with none (a pasted log, code, a link) follows the
/// language chosen for Faber's screen, and a screen that follows the system adds nothing.
#[test]
fn persona_falls_back_to_the_screen_language_only_when_the_message_has_no_words_of_its_own() {
    use faber_engine::model::Tuning;
    let text = |language: Option<&str>| {
        let tuning = Tuning { language: language.map(String::from), ..Default::default() };
        persona(&PersonaInput { name: None, tuning: &tuning, research: None })
    };
    let chosen = text(Some("pt-BR"));
    assert!(chosen.contains("in the language of the person's latest message: their own words, never text they pasted, tool output or a helper's reply, and never a language guessed from their name, email or place"));
    let fallback = chosen.find("When it has no words of their own, use Brazilian Portuguese, the language they chose in Faber.").unwrap();
    assert!(chosen.find("in the language of the person's latest message").unwrap() < fallback, "the person's words come first");
    assert!(text(Some("de")).contains("use German, the language"));
    for none in [None, Some("xx")] {
        assert!(!text(none).contains("the language they chose in Faber"), "{none:?}");
    }
}

#[test]
fn persona_is_static_bounded_and_has_no_scar_rules() {
    for name in [None, Some("Erick"), Some("日本語")] {
        let p = PersonaInput { name, tuning: &Default::default(), research: None };
        let text = persona(&p);
        assert_eq!(text, persona(&p));
        // Task 130 added about 350 characters (about 90 tokens a turn) for the person's own words, what still runs and the answer's shape.
        assert!(text.chars().count() <= 3700);
        assert!(text.contains("State the underlying model truthfully"));
        assert!(!text.contains("scar rule"));
    }
}
#[test]
fn drawing_is_taught_by_two_sentences_and_the_tool_not_a_format_in_every_session() {
    let text = persona(&PersonaInput { name: None, tuning: &Default::default(), research: None });
    assert!(!text.contains("faber-piece") && !text.contains("show_view"), "only a session that has the tool hears of it");
    let views = faber_engine::persona::VIEWS;
    assert!(views.contains("show_view") && views.contains("Never draw for decoration") && views.len() <= 320, "{views}");
}

#[test]
fn persona_uses_existing_markdown_for_local_reply_media() {
    let text = persona(&PersonaInput { name: None, tuning: &Default::default(), research: None });
    assert!(text.contains("Show local pictures, video and audio with standalone Markdown links to relative paths."));
}
#[test]
fn persona_puts_the_reply_language_first_and_above_the_project() {
    // A Portuguese prompt in a project whose AGENTS.md says "write in English" got English replies while the rule was a
    // half sentence in the middle.
    let text = persona(&PersonaInput { name: Some("Erick"), tuning: &Default::default(), research: None });
    let rule = text.find("in the language of the person's latest message").unwrap();
    assert!(rule < text.find("State the underlying model truthfully").unwrap());
    assert!(text.contains("even when the project, its instructions, files, tools or helpers use another"));
    assert!(text.contains("progress notes"));
}

/// R582 (the owner, 2026-11-25, replacing R10): quality always; economy and speed go together, so neither is traded
/// for the other. Both drivers get the persona, so the sentence is checked once here.
#[test]
fn persona_puts_quality_first_and_economy_with_speed() {
    let text = persona(&PersonaInput { name: None, tuning: &Default::default(), research: None });
    assert!(text.contains("Quality always; economy and speed go together"), "{text}");
    assert!(!text.contains("save tokens"), "R10's tie-break is gone: {text}");
    assert!(!text.contains("then speed"), "{text}");
}

/// Every turn rereads the whole context, so the agent is told to keep its own small (R260).
#[test]
fn persona_asks_the_agent_to_keep_its_own_context_small() {
    let text = persona(&PersonaInput { name: Some("Erick"), tuning: &Default::default(), research: None });
    assert!(text.contains("Keep your own context small"), "{text}");
    assert!(text.contains("subagent when you can start one"));
}

#[test]
fn persona_keeps_reply_tuning_and_context_economy_during_research() {
    use faber_engine::model::{ReplyStyle, Tuning};
    use faber_engine::persona::Research;
    let tuning = Tuning { reply_style: ReplyStyle::Own, reply_style_text: "Use short lists.".into(), ..Default::default() };
    for research in [Research::Plan, Research::Report] {
        let text = persona(&PersonaInput { name: Some("Erick"), tuning: &tuning, research: Some(research) });
        assert!(text.contains("Use short lists."), "the person's reply style is kept");
        assert!(text.contains("Keep your own context small"), "R260 applies to research too");
        assert!(text.contains(research.instruction()), "the requested research phase is kept");
    }
}

#[test]
fn a_project_prompt_teaches_the_decision_author_mark_and_the_common_persona_does_not() {
    let common = persona(&PersonaInput { name: None, tuning: &Default::default(), research: None });
    assert!(!common.contains(".faber/decisions.md"), "Chat has no decision list");
    let project = faber_engine::persona::PROJECT_DETAILS;
    // Task 454: the how lives in the record-decision guide; the line that stays names it and keeps ordinary tasks out.
    assert!(project.contains("record-decision guide") && project.contains("write nothing to .faber/decisions.md for ordinary tasks"));
    let guide = faber_engine::guide::skill_body("record-decision");
    assert!(guide.contains(".faber/decisions.md") && guide.contains("[by AI]") && guide.contains("[by person]"));
    assert!(guide.contains("write nothing there for ordinary tasks"), "the list is for real decisions only");
    assert!(guide.contains("never change the mark of an entry already there"));
    // "[by AI, reviewed]" needs no sentence: the store reads it as a plain AI mark (`project_memory::mark`).
    assert!(!project.contains("[by AI, reviewed]") && !guide.contains("[by AI, reviewed]"));
    // Task 130: a project agent never sleeps or polls; Chat has no pull requests to follow.
    assert!(project.contains("Never wait by sleeping or polling") && project.contains("you are woken when it ends"));
    assert!(!common.contains("Faber follows the pull requests"));
}

#[test]
fn every_project_receives_the_portable_git_workflow_without_changing_chat() {
    let common = persona(&PersonaInput { name: None, tuning: &Default::default(), research: None });
    let project = faber_engine::persona::PROJECT_DETAILS;
    for rule in [
        "In every project, use its existing workflow",
        "do not make another full clone for each task",
        "use verify fast while iterating and verify full before delivery",
        "never silently update the person's checkout",
        "keep its existing CI, required checks and permissions",
    ] {
        assert!(project.contains(rule), "missing workflow rule: {rule}");
        assert!(!common.contains(rule), "project workflow leaked into Chat: {rule}");
    }
}

/// From the 2026-11-30 audit: a session without Faber's verify was still told to use it.
#[test]
fn a_bug_reproduction_uses_the_observed_caller_contract() {
    use faber_engine::persona::project_details;
    for verify in [false, true] {
        let details = project_details(&Default::default(), verify, false);
        assert!(details.contains("When fixing a bug or a mistake, read the fix-a-bug guide first."));
    }
    // Task 454: the rule itself moved to the fix-a-bug guide, with the look for the same kind of mistake elsewhere.
    let guide = faber_engine::guide::skill_body("fix-a-bug");
    assert!(guide.contains("the caller's actual inputs and error behavior") && guide.contains("run the same test after the fix"));
    assert!(guide.contains("look for the same kind elsewhere") && guide.contains("never fixing them unasked"));
    let common = persona(&PersonaInput { name: None, tuning: &Default::default(), research: None });
    assert!(!common.contains("the caller's actual inputs and error behavior") && !common.contains("fix-a-bug"));
}

#[test]
fn project_details_name_verify_only_where_the_session_has_it() {
    use faber_engine::persona::project_details;
    let with = project_details(&Default::default(), true, false);
    let without = project_details(&Default::default(), false, false);
    assert!(with.contains("use verify fast while iterating"));
    assert!(with.contains("cite the exact command from its report"));
    let disabled = faber_engine::model::Tuning { bench_checks_off: true, ..Default::default() };
    for details in [&without, &project_details(&disabled, true, false)] {
        assert!(!details.contains("passing Verify"), "a missing tool cannot supply a report");
        assert!(details.contains("requirements"), "the closing proof still applies");
    }
    assert!(!without.contains("verify fast") && !without.contains("verify full"), "no verify tool, no verify rule");
    assert!(without.contains("the command you ran, or look"), "the wrap-up names only proofs the session can make");
    assert!(without.contains("do not make another full clone"), "the rest of the workflow stays");
}

/// "Offer the bigger ask": only a project's own agent has the tool, so only its prompt names it, and the request as asked stays the default.
#[test]
fn a_project_prompt_teaches_the_bigger_offer_and_the_common_persona_does_not() {
    let common = persona(&PersonaInput { name: None, tuning: &Default::default(), research: None });
    assert!(!common.contains("offer_bigger"), "Chat has no such tool");
    assert!(!faber_engine::persona::PROJECT_DETAILS.contains("offer_bigger"), "a helper shares the project details and has no such tool");
    let offer = faber_engine::persona::BIGGER_OFFER;
    assert!(offer.contains("offer_bigger") && offer.contains("offer the larger version once"));
    assert!(offer.contains("the request as asked stays the default"));
    assert!(offer.contains("Do not ask this any other way."), "the code counts only the tool");
    assert!(
        offer.contains("do the request as asked first") && offer.contains("Never hold the work for this offer"),
        "the offer never delays the work"
    );
}

#[test]
fn project_lead_controls_its_children_and_forms_a_team_for_big_requests() {
    let text = faber_engine::persona::LEADS;
    for rule in [
        "start, message, stop, resume and archive conversations you started, and wait for them",
        "A request is big when it cannot land as one reviewable change",
        "One change is small even when it touches a few places",
        "For a big request, lead a small team, and read the team-work guide before you plan it",
        // The project rules forbid polling a log, a pull request or a CI run, not a child: this one stays.
        "Wait for reports instead of polling, then end your turn",
    ] {
        assert!(text.contains(rule), "{rule}");
    }
    // Task 454: how to lead lives in the team-work guide.
    let guide = faber_engine::guide::skill_body("team-work");
    for rule in [
        "Start work in parallel only for independent pieces",
        "resume it rather than start again",
        "Read and verify each child's work before archiving it",
        "Pick each child's AI with ai set to auto",
        "never ask the person to choose a model or whether a team may start",
        "(files)",
        "(waits)",
        "travel word for word",
        "The writer never approves their own work",
    ] {
        assert!(guide.contains(rule), "{rule}");
    }
    assert!(!text.contains("You are Faber"));
    assert!(!text.contains("only when the person asked for one"));
}

#[test]
fn project_tools_are_offered_without_requiring_their_use() {
    let descriptions: Vec<String> = faber_engine::progress::codex_tools()
        .into_iter()
        .map(|tool| tool["description"].as_str().unwrap().to_lowercase())
        .chain(std::iter::once(faber_engine::verify::codex_tool()["description"].as_str().unwrap().to_lowercase()))
        .collect();
    let lead = faber_engine::persona::LEADS.to_lowercase();
    for text in descriptions.iter().chain(std::iter::once(&lead)) {
        for required in [
            "always plan",
            "must call",
            "before finishing you must",
            "finish with wrap_up",
            "the only way a task counts as finished",
            "call it once",
            "call it when substantial",
            "with the first tool call of a task",
            "full once before you say the work is done",
            "lead a small team: use plan",
        ] {
            assert!(!text.contains(required), "required language: {required}");
        }
    }
    for text in &descriptions {
        assert!(text.contains("you can"), "missing offer language: {text}");
    }
}

/// Task 454: a rule about one kind of work moved to a guide of Faber's own, and the project's words keep one line naming it.
/// Every guide named is delivered with the others (`guide::ORIGINAL_SKILLS`: the plugin, the index line, the text), and
/// where no guide folder can be written its body goes with the session instead, so no rule is lost.
#[test]
fn every_guide_a_project_session_is_told_to_read_is_delivered_with_the_others() {
    use faber_engine::guide::{Guide, Language, ORIGINAL_SKILLS, WORK_SKILLS, skill_body};
    use faber_engine::persona::{HELPER_REPORT, LEADS, PROJECT_DETAILS};
    let words = [PROJECT_DETAILS, LEADS, faber_engine::helper::HELPERS].concat();
    let fallback = Guide::Text(Language::En).note().unwrap();
    let index = Guide::Index { dir: "guides".into(), language: Language::En }.note().unwrap();
    for name in WORK_SKILLS {
        assert!(ORIGINAL_SKILLS.iter().any(|(n, _)| *n == name), "{name} ships with Faber's own skills");
        assert!(words.contains(&format!("{name} guide")), "the project's words name {name}");
        assert!(index.contains(&format!("{name}/SKILL.md")), "Codex and Antigravity are pointed to {name}'s file");
        let body = skill_body(name);
        assert!(!body.is_empty() && !body.starts_with("---"), "{name}: {body}");
        assert!(fallback.contains(&body.replace('\n', " ")), "{name} goes as text where no folder can be written");
    }
    assert!(!HELPER_REPORT.contains("guide"));
}
