//! The test of a model on this PC: it runs the model as the person set it, reads and writes with it, asks it to use a tool, and
//! tries the one other way of placing it that may be faster here. Nothing of the person's is read and no file is touched.
//! Cost: the model itself, for two or three minutes, once per click.
use super::*;
use local_models::{MIN_CONTEXT, Measured};
use serde_json::{Value, json};

/// How often the test looks whether the model is loaded.
const LOOK: Duration = if cfg!(test) { Duration::from_millis(5) } else { Duration::from_millis(250) };
/// The longest one answer may take: past it the model is of no use here.
const ANSWER: Duration = Duration::from_secs(600);
/// Another way has to be this much faster to replace the person's own.
const GAIN: f32 = 0.9;

/// What a test ended with.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LocalTested {
    /// The model with what was measured. It is what is saved, unless the person changed it meanwhile.
    pub model: LocalModel,
    /// The other way of placing it was clearly faster, so it is the one saved.
    pub faster: bool,
    /// It only fit with a smaller context, so that is the one saved.
    pub smaller: bool,
    /// It did not load while guessing ahead, so that is off.
    pub plain: bool,
}

/// Why a try has no result.
enum Halt {
    /// It never loaded.
    Unloaded,
    /// It loaded and did not answer.
    Silent,
    /// The person stopped the test, or another one took its place.
    Stopped,
}

/// Ends the test whatever way it is left.
struct Running(Engine, u64);

impl Drop for Running {
    fn drop(&mut self) {
        self.0.with(|c| {
            if c.local_trial.take_if(|(number, _)| *number == self.1).is_some() {
                c.list_changed();
            }
        });
    }
}

struct Server {
    number: u64,
    port: u16,
    key: String,
}

impl Engine {
    /// Tries a model as it is set and saves what it measured, with a faster way of placing it when there is one.
    pub async fn test_local_model(&self, id: &str) -> Result<LocalTested, String> {
        let (trial, base, runner) = self.with(|c| {
            if c.local_trial.is_some() {
                return Err("error.localModel.testing".to_string());
            }
            if c.local_busy(None) {
                return Err("error.localModel.busy".into());
            }
            let saved = c.store.local_models().map_err(|fault| fault.key().to_string())?;
            let base = saved.models.iter().find(|m| m.id == id).ok_or(GONE)?.clone().checked()?;
            let runner = c.local_runner(&saved)?;
            c.next_sid += 1;
            c.local_trial = Some((c.next_sid, base.id.clone()));
            // One that waits could still sum its conversation up on the server being timed.
            c.retire_idle_local();
            c.list_changed();
            Ok((c.next_sid, base, runner))
        })?;
        let running = Running(self.clone(), trial);
        let file = base.file.clone();
        let experts = tokio::task::spawn_blocking(move || gguf::of(&file).is_ok_and(|header| header.experts)).await.unwrap_or(false);

        let mut model = base.clone();
        let (server, first) = loop {
            match self.measure(trial, &model, &runner).await {
                Ok(done) => break done,
                // It is the conversation, not the model, that a smaller context makes room for.
                Err(Halt::Unloaded) if model.context / 2 >= MIN_CONTEXT => model.context /= 2,
                // Some files say they can guess ahead and come without the part that does it.
                Err(Halt::Unloaded) if model.draft.take().is_some() => model.context = base.context,
                Err(halt) => return Err(self.halted(halt)),
            }
        };
        let tools = self.uses_tools(trial, &server).await.map_err(|halt| self.halted(halt))?;
        let mut best = (model, Measured { tools, ..first });
        if experts && !best.0.expert_cache {
            let other = LocalModel { expert_cache: true, ..best.0.clone() };
            match self.measure(trial, &other, &runner).await {
                Ok((_, speed)) if speed.step() < best.1.step() * GAIN => best = (other, Measured { tools, ..speed }),
                Err(Halt::Stopped) => return Err(self.halted(Halt::Stopped)),
                // An older engine does not know the other way: the person's own stays.
                _ => {}
            }
        }
        drop(running);

        let (mut model, measured) = best;
        model.measured = Some(measured);
        let (kept, was) = (model.clone(), base.arguments(0));
        self.with(|c| {
            // The faster one may be the one that ended; the next message loads it.
            if c.local.as_ref().is_some_and(|s| s.model.arguments(0) != kept.arguments(0)) && !c.local_busy(None) {
                c.stop_local();
            }
            c.local_failed = None;
            c.change_local_models(move |saved| {
                let now = saved.models.iter_mut().find(|m| m.id == kept.id).ok_or(GONE)?;
                // Changed meanwhile: what was measured is about something else.
                if now.arguments(0) == was {
                    *now = LocalModel { name: now.name.clone(), brief_only: now.brief_only, ..kept };
                }
                Ok(())
            })
        })?;
        Ok(LocalTested {
            faster: model.expert_cache != base.expert_cache,
            smaller: model.context != base.context,
            plain: model.draft != base.draft,
            model,
        })
    }

    /// The error of a test without a result. A server that only the test used goes with it.
    fn halted(&self, halt: Halt) -> String {
        let key = match halt {
            Halt::Unloaded => "error.localModel.testLoad",
            Halt::Silent => "error.localModel.testAnswer",
            Halt::Stopped => return "error.localModel.testStopped".into(),
        };
        self.with(|c| {
            // Its last words stay for the page: `stop_local` would take them.
            if c.local.is_some() {
                c.stop_local();
            }
        });
        key.into()
    }

    /// Loads `model` and times one reply of the size an agent asks for. The first one, not counted, brings the file into memory.
    async fn measure(&self, trial: u64, model: &LocalModel, runner: &Runner) -> Result<(Server, Measured), Halt> {
        let server = self.with(|c| {
            if !c.testing(trial) {
                return Err(Halt::Stopped);
            }
            if !c.local.as_ref().is_some_and(|s| s.program == runner.program && s.model.arguments(0) == model.arguments(0)) {
                c.start_local(model.clone(), runner.clone()).map_err(|_| Halt::Unloaded)?;
            }
            let served = c.local.as_ref().ok_or(Halt::Unloaded)?;
            Ok(Server { number: served.number, port: served.port, key: served.key.clone() })
        })?;
        loop {
            let loaded = self.with(|c| {
                if !c.testing(trial) {
                    return Err(Halt::Stopped);
                }
                c.local.as_ref().filter(|s| s.number == server.number).map(|s| s.loaded).ok_or(Halt::Unloaded)
            })?;
            if loaded {
                break;
            }
            tokio::time::sleep(LOOK).await;
        }
        let mut speed = Measured { read: 0.0, write: 0.0, tools: false };
        for (round, tokens) in [(1, 32), (2, 200)] {
            let code: String = (1..=80)
                .map(|n| {
                    format!("function step{n}(input) {{ return input * {} + {}; }} // part {n} of module {round}\n", n * 7 + round, n * n)
                })
                .collect();
            let asked = json!({
                "messages": [{ "role": "user", "content": format!("{code}\nSay in your own words what this module does and how you would test it.") }],
                "max_tokens": tokens, "cache_prompt": false, "stream": false,
            });
            let answer = self.ask_local(trial, &server, "/v1/chat/completions", &asked).await?;
            let rate = |name: &str| answer["timings"][name].as_f64().filter(|n| n.is_finite() && *n > 0.0).map(|n| n as f32);
            speed.read = rate("prompt_per_second").ok_or(Halt::Silent)?;
            speed.write = rate("predicted_per_second").ok_or(Halt::Silent)?;
        }
        Ok((server, speed))
    }

    /// Whether it does what every agent has to: ask for a file with the tool it was given, then answer from what came back. The
    /// file does not exist. One miss may be chance, two are not.
    async fn uses_tools(&self, trial: u64, server: &Server) -> Result<bool, Halt> {
        let words = "How many boxes are in stock? The number is in the file stock.txt. Read it with the tool, then answer with the number.";
        let tool = json!({ "name": "read_file", "description": "Reads a text file and returns what it says.",
            "input_schema": { "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] } });
        for _ in 0..2 {
            let mut messages = json!([{ "role": "user", "content": words }]);
            let ask = |messages: &Value| json!({ "model": "local", "max_tokens": 1500, "tools": [tool], "messages": messages });
            let first = self.ask_local(trial, server, "/v1/messages", &ask(&messages)).await?;
            let blocks = first["content"].as_array().cloned().unwrap_or_default();
            let call = blocks.iter().find(|block| block["type"] == "tool_use" && block["name"] == "read_file");
            let named = |call: &&Value| call["input"]["path"].as_str().is_some_and(|path| path.contains("stock.txt"));
            let Some(call) = call.filter(named) else { continue };
            let result = json!([{ "type": "tool_result", "tool_use_id": call["id"], "content": "Boxes in stock: 4817" }]);
            let list = messages.as_array_mut().expect("written above");
            list.push(json!({ "role": "assistant", "content": blocks }));
            list.push(json!({ "role": "user", "content": result }));
            let second = self.ask_local(trial, server, "/v1/messages", &ask(&messages)).await?;
            // A small model may stop at its thoughts with the number in them: it did read what came back.
            let text = |block: &Value| block["text"].as_str().or(block["thinking"].as_str()).map(String::from);
            let said = second["content"].as_array().into_iter().flatten().filter_map(text);
            if said.collect::<String>().replace([',', '.', ' '], "").contains("4817") {
                return Ok(true);
            }
        }
        Ok(false)
    }

    async fn ask_local(&self, trial: u64, server: &Server, path: &str, body: &Value) -> Result<Value, Halt> {
        let answer = async {
            crate::tls::install();
            // The server is on this PC: a proxy would read the request.
            let client = reqwest::Client::builder().no_proxy().timeout(ANSWER).build().ok()?;
            let request = client
                .post(format!("http://127.0.0.1:{}{path}", server.port))
                .header(reqwest::header::AUTHORIZATION, format!("Bearer {}", server.key))
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(body.to_string());
            let response = request.send().await.ok()?;
            let good = response.status().is_success();
            let bytes = crate::install::metadata_body(response, crate::install::METADATA_LIMIT, path).await.ok()?;
            if !good {
                eprintln!("faber: the model under test refused {path}: {}", String::from_utf8_lossy(&bytes[..bytes.len().min(400)]));
                return None;
            }
            serde_json::from_slice(&bytes).ok()
        }
        .await;
        if !self.with(|c| c.testing(trial)) {
            return Err(Halt::Stopped);
        }
        answer.ok_or(Halt::Silent)
    }
}

impl Core {
    fn testing(&self, trial: u64) -> bool {
        self.local_trial.as_ref().is_some_and(|(number, _)| *number == trial)
    }
}

#[cfg(test)]
mod tests {
    use super::super::tests::{Starts, spawner_of, until, with_model};
    use super::*;

    /// What the scripted model does.
    #[derive(Clone, Copy, Default)]
    struct Script {
        /// The largest context that fits.
        most: Option<u32>,
        /// Tokens a second it writes with its experts kept apart; 20 the other way.
        cached: f64,
        no_tools: bool,
        /// It uses the tool and stops at its thoughts.
        thinks: bool,
        silent: bool,
        /// Its file comes without the part that guesses ahead.
        no_heads: bool,
    }

    /// An engine whose `llama-server` listens on the port it was given and answers as the script says.
    fn scripted(starts: &Starts, script: Script) -> Spawner {
        let inner = spawner_of(starts, Arc::new(|_, _, _| Err(std::io::Error::other("no agent in this test"))));
        let starts = starts.clone();
        Arc::new(move |bin, args, cwd| {
            let started = inner(bin, args, cwd)?;
            let after = |flag: &str| args.iter().position(|a| a == flag).map(|at| args[at + 1].clone()).unwrap();
            let headless = script.no_heads && args.iter().any(|a| a == "draft-mtp");
            if headless || script.most.is_some_and(|most| after("--ctx-size").parse::<u32>().unwrap() > most) {
                // It says why and ends.
                drop(std::mem::replace(&mut starts.engines.lock().unwrap().last_mut().unwrap().log, tokio::io::duplex(1).0));
                return Ok(started);
            }
            let listener = std::net::TcpListener::bind(("127.0.0.1", after("--port").parse::<u16>().unwrap()))?;
            listener.set_nonblocking(true)?;
            let cached = args.iter().any(|a| a == "--moe-cache-fit");
            tokio::spawn(async move {
                let listener = tokio::net::TcpListener::from_std(listener).unwrap();
                while let Ok((mut stream, _)) = listener.accept().await {
                    let mut asked = vec![];
                    let mut piece = [0; 8192];
                    let whole = |asked: &[u8]| {
                        let text = String::from_utf8_lossy(asked).into_owned();
                        let (head, body) = text.split_once("\r\n\r\n")?;
                        let length = head.to_lowercase().split_once("content-length: ").and_then(|(_, n)| n.lines().next()?.parse().ok());
                        (body.len() >= length.unwrap_or(0)).then_some(text)
                    };
                    let text = loop {
                        if let Some(text) = whole(&asked) {
                            break text;
                        }
                        match stream.read(&mut piece).await {
                            Ok(n) if n > 0 => asked.extend(&piece[..n]),
                            _ => break String::new(),
                        }
                    };
                    let body = match text.split_whitespace().nth(1).unwrap_or_default() {
                        "/health" => json!({}),
                        "/v1/chat/completions" if script.silent => json!({}),
                        "/v1/chat/completions" => {
                            json!({ "timings": { "prompt_per_second": 100.0, "predicted_per_second": if cached { script.cached } else { 20.0 } } })
                        }
                        _ if script.no_tools => json!({ "content": [{ "type": "text", "text": "I think there are 12." }] }),
                        _ if text.contains("tool_result") && script.thinks => {
                            json!({ "content": [{ "type": "thinking", "thinking": "The file says 4817.", "signature": "" }] })
                        }
                        _ if text.contains("tool_result") => json!({ "content": [{ "type": "text", "text": "There are 4,817 boxes." }] }),
                        _ => json!({ "content": [{ "type": "tool_use", "id": "a", "name": "read_file", "input": { "path": "stock.txt" } }] }),
                    }
                    .to_string();
                    let reply = format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len());
                    let _ = stream.write_all(reply.as_bytes()).await;
                }
            });
            Ok(started)
        })
    }

    fn testing(dir: &crate::workspace::TestRoot, script: Script) -> (Engine, Starts, LocalModel) {
        let starts = Starts::default();
        let (engine, _, model) = with_model(dir, &starts);
        let experts = gguf::sample(&[("general.architecture", "big"), ("big.expert_count", "64")], &[]);
        std::fs::write(&model.file, experts).unwrap();
        engine.with(|c| c.opts.spawn = scripted(&starts, script));
        (engine, starts, model)
    }

    #[tokio::test]
    async fn the_test_measures_the_model_and_keeps_the_person_s_way_unless_another_is_clearly_faster() {
        for (cached, faster) in [(60.0, true), (21.0, false)] {
            let dir = crate::workspace::TestRoot::new();
            let (engine, starts, model) = testing(&dir, Script { cached, ..Default::default() });
            engine.save_local_model(LocalModel { threads: Some(6), ..model.clone() }).unwrap();
            let tested = engine.test_local_model(&model.id).await.unwrap();
            assert_eq!((tested.faster, tested.smaller), (faster, false));
            let view = engine.local_models().unwrap();
            let kept = &view.models[0];
            assert_eq!((kept.expert_cache, kept.threads), (faster, Some(6)), "the other settings are the person's");
            let measured = kept.measured.unwrap();
            assert_eq!((measured.read, measured.write, measured.tools), (100.0, if faster { 60.0 } else { 20.0 }, true));
            assert_eq!((view.testing, starts.count()), (None, 2));

            engine.save_local_model(LocalModel { name: "Another name".into(), measured: None, ..kept.clone() }).unwrap();
            assert!(engine.local_models().unwrap().models[0].measured.is_some(), "a name changes no speed");
            let (tested, ()) = tokio::join!(engine.test_local_model(&model.id), async {
                engine.save_local_model(LocalModel { brief_only: true, ..kept.clone() }).unwrap();
            });
            tested.unwrap();
            assert!(engine.local_models().unwrap().models[0].brief_only, "what the person chose while the test ran stays");
            engine.save_local_model(LocalModel { context: 16_384, ..kept.clone() }).unwrap();
            assert!(engine.local_models().unwrap().models[0].measured.is_none(), "measured with other settings");
            engine.shutdown();
        }
    }

    #[tokio::test]
    async fn a_model_that_does_not_fit_gets_a_smaller_context_and_one_that_cannot_use_tools_says_so() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _, model) = testing(&dir, Script { most: Some(16_384), cached: 5.0, no_tools: true, ..Default::default() });
        engine.save_local_model(LocalModel { context: 65_536, ..model.clone() }).unwrap();
        let tested = engine.test_local_model(&model.id).await.unwrap();
        assert!(tested.smaller);
        assert_eq!((tested.model.context, tested.model.measured.unwrap().tools), (16_384, false));

        engine.with(|c| c.opts.spawn = scripted(&Starts::default(), Script { most: Some(1), ..Default::default() }));
        engine.stop_local_model().unwrap();
        assert_eq!(engine.test_local_model(&model.id).await, Err("error.localModel.testLoad".into()));
        assert_eq!(engine.local_models().unwrap().models[0].context, 16_384, "a test without a result changes nothing");
        engine.with(|c| c.opts.spawn = scripted(&Starts::default(), Script { silent: true, ..Default::default() }));
        assert_eq!(engine.test_local_model(&model.id).await, Err("error.localModel.testAnswer".into()));
        assert!(engine.with(|c| c.local.is_none()));
        engine.shutdown();
    }

    #[tokio::test]
    async fn a_model_that_only_says_it_guesses_ahead_runs_without_it() {
        let dir = crate::workspace::TestRoot::new();
        let (engine, _, model) = testing(&dir, Script { cached: 5.0, no_heads: true, thinks: true, ..Default::default() });
        engine.save_local_model(LocalModel { context: 32_768, draft: Some(3), ..model.clone() }).unwrap();
        let tested = engine.test_local_model(&model.id).await.unwrap();
        assert_eq!((tested.model.draft, tested.model.context, tested.smaller, tested.plain), (None, 32_768, false, true));
        assert!(tested.model.measured.unwrap().tools, "the number it read is in its thoughts");
        engine.shutdown();
    }

    #[tokio::test]
    async fn closing_faber_ends_a_test_and_starts_no_other_server() {
        let dir = crate::workspace::TestRoot::new();
        let starts = Starts::default();
        let (engine, _, model) = with_model(&dir, &starts);
        let (other, id) = (engine.clone(), model.id.clone());
        let test = tokio::spawn(async move { other.test_local_model(&id).await });
        until("the model starts", || starts.count() == 1).await;
        assert!(engine.is_working());
        engine.shutdown();
        assert_eq!(test.await.unwrap(), Err("error.localModel.testStopped".into()));
        assert_eq!((starts.count(), starts.ended()), (1, 1));
    }

    #[tokio::test]
    async fn a_test_waits_for_nobody_s_reply_and_stops_when_the_person_says_so() {
        let dir = crate::workspace::TestRoot::new();
        let starts = Starts::default();
        // This one never finishes loading.
        let (engine, _, model) = with_model(&dir, &starts);
        let (other, id) = (engine.clone(), model.id.clone());
        let test = tokio::spawn(async move { other.test_local_model(&id).await });
        until("the model starts", || starts.count() == 1).await;
        assert_eq!(engine.local_models().unwrap().testing, Some(model.id.clone()));
        assert_eq!(engine.with(|c| c.serve("a", Some(&model.id))), Err("error.localModel.testing".into()));
        assert_eq!(engine.test_local_model(&model.id).await, Err("error.localModel.testing".into()));
        assert!(!test.is_finished());
        engine.stop_local_model().unwrap();
        assert_eq!(test.await.unwrap(), Err("error.localModel.testStopped".into()));
        assert_eq!((starts.count(), starts.ended()), (1, 1));
        assert!(engine.with(|c| c.serve("a", Some(&model.id))).is_ok(), "messages reach it again");

        let _busy = super::super::tests::answering(&engine);
        assert_eq!(engine.test_local_model(&model.id).await, Err("error.localModel.busy".into()));
        engine.shutdown();
    }
}
