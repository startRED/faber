//! The app behind `scripts/mirror.mjs`: a hidden, sandboxed test build with seeded data, driven over stdin, one JSON
//! operation per line (eval, call: any DevTools method, press, quit), one JSON answer line each. Prints READY once
//! the window is up and CLEAN after the sandbox audit and cleanup passed.
//!
//! Options: `--seed boards|empty|data` (default boards), `--data <folder>` (with `data`: files staged by mirror.mjs from
//! an allow-list, copied into the sandbox's data folder), `--lang <code>` (default pt-BR), `--build` (builds the fake
//! CLI and the test app first). The fake CLI stands in for every AI, so nothing real runs and no quota is spent.

use faber_engine::model::Project;
use faber_testkit::{
    app::{Ctx, Paths},
    screen::{
        claude_chat,
        projects::{git, git_output},
    },
    testbuild::build_for_run,
};
use serde_json::{Value, json};
use std::io::{self, BufRead, Write};
use std::path::{Path, PathBuf};

type Result<T = ()> = std::result::Result<T, String>;
/// A seeded conversation: id, title, project, minutes ago, request, answer, wrap-up.
type Row<'a> = (&'a str, &'a str, Option<&'a str>, u64, &'a str, &'a str, Value);
/// The "Login com Google" conversation: a UUID, as every real one is, since saved points (its changes card) only keep those.
const LOGIN: &str = "0f5e2a1c-6b1d-4c3e-9a51-7d2c4b8e1a01";

fn main() -> Result {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let option = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).map(String::as_str);
    let seed = option("--seed").unwrap_or("boards");
    let lang = option("--lang").unwrap_or("pt-BR");
    let mut paths = Paths::discover()?;
    // The example lives in `<target>/debug/examples`; the fake CLI is built beside the runner, in `<target>/debug`.
    let target = paths.target.parent().ok_or("the test target has no parent folder")?.to_path_buf();
    paths.fake_cli = target.join(format!("debug/fake-cli{}", std::env::consts::EXE_SUFFIX));
    if args.iter().any(|a| a == "--build") {
        build_for_run(&paths, 2, false)?;
    }
    let mut ctx = Ctx::new(&paths)?;
    let git_bin = match seed {
        "empty" => {
            ctx.write_settings(&json!({ "language": lang }))?;
            None
        }
        "boards" => Some(boards(&ctx, lang, option("--recording").is_some())?),
        "data" => Some(staged(&ctx, Path::new(option("--data").ok_or("--seed data needs --data <folder>")?))?),
        other => return Err(format!("unknown seed {other}")),
    };
    let mut launch = claude_chat(&ctx);
    // A recording under tests/fixtures (mirror.mjs checks its name): what the fake Claude answers each message with.
    if let Some(recording) = option("--recording") {
        launch.recording = Some(ctx.paths.fixtures.join(recording));
    }
    launch.git_bin = git_bin;
    // Each view opens in its own folder, as in the installed app: one forced folder for all of them refuses the browser's
    // developer mode, whose options differ from the window's.
    launch.app_webview_profile = true;
    let mut app = ctx.launch(launch)?;
    println!("READY");
    io::stdout().flush().map_err(|e| e.to_string())?;
    for line in io::stdin().lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        let cmd: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
        let s = cmd["value"].as_str().unwrap_or("");
        let result: Result<Value> = match cmd["op"].as_str() {
            Some("quit") => break,
            Some("eval") => app.page.eval(s),
            Some("call") => app.page.cdp.call(s, cmd["params"].clone()),
            Some("log") => Ok(json!(ctx.stderr(app.id))),
            Some("press") => app.page.press(s).map(|()| json!(true)),
            _ => Err("unknown operation".into()),
        };
        let answer = match result {
            Ok(v) => json!({ "ok": v }),
            Err(e) => json!({ "error": e }),
        };
        println!("{answer}");
        io::stdout().flush().map_err(|e| e.to_string())?;
    }
    ctx.finish()?;
    println!("CLEAN");
    Ok(())
}

/// Lists the login copy's files to the rewind scan, as `git ls-files` would, without starting git.
struct Listing;
impl faber_engine::project::git::Executor for Listing {
    fn execute(
        &mut self,
        call: &faber_engine::project::git::Invocation,
    ) -> std::result::Result<faber_engine::project::git::Output, faber_engine::project::git::GitError> {
        let files = ["ui/Login.tsx", "ui/auth/google.ts", "ui/locales/en.ts", "ui/session.ts", "ui/tests/login.check.ts"];
        let ignored = call.args.iter().any(|arg| arg == "--ignored");
        let stdout = if ignored { vec![] } else { files.iter().flat_map(|f| [f.as_bytes(), b"\0"].concat()).collect() };
        Ok(faber_engine::project::git::Output { success: true, stdout })
    }
}

fn git_program() -> Result<String> {
    Ok(faber_engine::cli::find_cli("git").ok_or("git is unavailable")?.command)
}

fn bin_of(program: &str) -> Result<PathBuf> {
    Ok(Path::new(program).parent().ok_or("git has no directory")?.into())
}

/// A small git repository in the sandbox with one commit of `files`.
fn repo(git_cli: &str, at: &Path, files: &[(&str, &str)]) -> Result {
    std::fs::create_dir_all(at).map_err(|e| e.to_string())?;
    git(git_cli, at, &["init", "--initial-branch=main"])?;
    git(git_cli, at, &["config", "user.name", "Mirror"])?;
    git(git_cli, at, &["config", "user.email", "mirror@example.invalid"])?;
    for (name, body) in files {
        let path = at.join(name);
        std::fs::create_dir_all(path.parent().ok_or("no parent")?).map_err(|e| e.to_string())?;
        std::fs::write(&path, body).map_err(|e| e.to_string())?;
    }
    git(git_cli, at, &["add", "-A"])?;
    git(git_cli, at, &["commit", "--no-gpg-sign", "-m", "start"])?;
    Ok(())
}

/// The files of the project as `main` has them before "Login com Google" (board 5-19): the screen's lines 1 to 63 are
/// the ones the board's diff shows, with the button at 41 to 43, and the locale and check files it counts.
struct LoginBase {
    login: String,
    en: String,
    pt: String,
    check: String,
}

fn login_base() -> LoginBase {
    let mut lines: Vec<String> = (1..=36).map(|i| format!("// login screen, part {i}")).collect();
    lines.push("export function Login() {".into());
    lines.push("  const { t } = useI18n();".into());
    lines.push("  return (".into());
    lines.push("    <Card>".into());
    lines.push("      <Button onClick={signIn}>".into());
    lines.push("        {t('login.enter')}".into());
    lines.push("      </Button>".into());
    lines.extend((44..=60).map(|i| format!("      <span>note {i}</span>")));
    lines.extend(["    </Card>", "  );", "}"].map(String::from));
    let text = |n: usize, tag: &str| (1..=n).map(|i| format!("// {tag} {i}\n")).collect::<String>();
    LoginBase { login: lines.join("\n") + "\n", en: text(20, "en"), pt: text(20, "pt"), check: text(22, "check") }
}

/// The uncommitted state of the copy: Login.tsx with the button swapped and the e-mail login added (+4 −2 in the drawn hunks),
/// a new auth file, nine lines added to each locale and the check file rewritten to 13 lines.
fn login_changes(base: &LoginBase) -> Vec<(&'static str, String)> {
    let mut lines: Vec<String> = base.login.lines().map(String::from).collect();
    // Lines 41 to 43 (the old button) become the Google button; the e-mail login follows the card's last row.
    lines.splice(
        40..42,
        [
            "      <Button className=\"cta\" onClick={signInWithGoogle}>".to_string(),
            "        <GoogleMark />".to_string(),
            "        {t('login.google')}".to_string(),
        ],
    );
    let card = lines.iter().position(|l| l == "    </Card>").unwrap_or(lines.len());
    lines.insert(card, "      <EmailLogin />".into());
    let grow = |text: &str| text.to_string() + &(1..=9).map(|i| format!("// added {i}\n")).collect::<String>();
    let auth: String = (1..=41).map(|i| format!("// google sign-in, part {i}\n")).collect();
    vec![
        ("ui/Login.tsx", lines.join("\n") + "\n"),
        ("ui/auth/google.ts", auth),
        ("ui/locales/en.ts", grow(&base.en)),
        ("ui/locales/pt-BR.ts", grow(&base.pt)),
        ("tests/ui/login.check.ts", (1..=13).map(|i| format!("// new check {i}\n")).collect()),
    ]
}

fn write_json(path: &Path, value: &impl serde::Serialize) -> Result {
    std::fs::write(path, serde_json::to_vec(value).map_err(|e| e.to_string())?).map_err(|e| format!("{}: {e}", path.display()))
}

/// The fictional state of the Faber 2.0 boards (F:/wt/figma-map-tools/redesign): two projects with real repositories and
/// the conversations the boards' sidebars show. Kept as close as stored data allows: live runs and the quota bars need
/// a CLI turn, so they are not seeded.
/// `running`: the login task waits for its first message, for the fake Claude turn of board 4-12.
fn boards(ctx: &Ctx, lang: &str, running: bool) -> Result<PathBuf> {
    // The boards' composers say "Edita sozinho": the level new conversations start at.
    ctx.write_settings(
        &json!({ "language": lang, "setup": "done", "appearance": { "base": "sala" }, "tutorialDone": true, "permissions": "auto" }),
    )?;
    let git_cli = git_program()?;
    let padaria = ctx.sb.sandbox.join("padaria");
    let base = login_base();
    repo(
        &git_cli,
        &padaria,
        &[
            ("package.json", "{ \"name\": \"padaria\", \"private\": true }\n"),
            ("ui/Login.tsx", base.login.as_str()),
            ("ui/Cart.tsx", "export function Cart() {\n  return null;\n}\n"),
            ("ui/locales/en.ts", base.en.as_str()),
            ("ui/locales/pt-BR.ts", base.pt.as_str()),
            ("tests/ui/login.check.ts", base.check.as_str()),
        ],
    )?;
    // "2 arquivos com mudanças locais" in the original project.
    std::fs::write(padaria.join("ui/Cart.tsx"), "export function Cart() {\n  return 'carrinho';\n}\n").map_err(|e| e.to_string())?;
    std::fs::write(padaria.join("notes.md"), "Lembrar do Pix.\n").map_err(|e| e.to_string())?;
    // The task "Login com Google" works in its own copy on faber/login-google, as Faber's copies do.
    let copies = ctx.sb.data.join("copies");
    std::fs::create_dir_all(&copies).map_err(|e| e.to_string())?;
    // Named by the conversation, as Faber names its copies: a copy no conversation owns is put away at start.
    let login_copy = copies.join(LOGIN);
    git(&git_cli, &padaria, &["worktree", "add", "-b", "faber/login-google", &login_copy.to_string_lossy(), "main"])?;
    // The reply's saved point (what "5 arquivos mudaram" under it reads): the copy before the work, sealed after it, as the
    // engine records a turn.
    let saved_at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as u64;
    let mut history = faber_engine::rewind::History::open(&ctx.sb.data, saved_at)?;
    let asked: faber_engine::model::Conversation = serde_json::from_value(json!({ "id": LOGIN, "title": "Login com Google",
        "area": "project", "createdAt": 1, "updatedAt": 1,
        "messages": [{ "id": format!("{LOGIN}-q"), "role": "user", "text": "Faz o login com Google igual ao print.", "at": 1 }] }))
    .map_err(|e| e.to_string())?;
    let mut point = history.capture(&mut Listing, &login_copy, &asked, &format!("{LOGIN}-q"), &format!("{LOGIN}-a"), saved_at, false)?;
    // The five uncommitted files of board 5-19 ("Incluídos no commit · 5 arquivos"), written into the copy.
    for (name, body) in login_changes(&base) {
        let path = login_copy.join(name);
        std::fs::create_dir_all(path.parent().ok_or("no parent")?).map_err(|e| e.to_string())?;
        std::fs::write(&path, body).map_err(|e| e.to_string())?;
    }
    let sealing = history.scan_seal(&mut Listing, &login_copy)?;
    history.seal(sealing, saved_at + 1)?;
    drop(history);
    point.sealed = true;
    let loja = ctx.sb.sandbox.join("loja-da-ana");
    repo(&git_cli, &loja, &[("package.json", "{ \"name\": \"loja-da-ana\", \"private\": true }\n")])?;
    let projects = [
        Project::new("padaria".into(), "padaria".into(), padaria.to_string_lossy().into()),
        Project::new("loja-da-ana".into(), "loja-da-ana".into(), loja.to_string_lossy().into()),
    ];
    write_json(&ctx.sb.data.join("projects.json"), &projects)?;

    let folder = ctx.sb.data.join("conversations");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as u64;
    let min = 60_000;
    let done = |recap: &str| json!({ "recap": recap, "done": true });
    let asks = |recap: &str, ask: &str| json!({ "recap": recap, "ask": ask, "actions": [ask] });
    let rows: [Row; 14] = [
        (
            LOGIN,
            "Login com Google",
            Some("padaria"),
            1,
            "Faz o login com Google igual ao print.",
            "O botão do Google está na tela. O teste de login real espera o Client ID.",
            json!({ "recap": "O botão do Google está na tela.", "ask": "O login do Google precisa do seu Client ID",
                "actions": ["Preencher Client ID", "Onde encontro o Client ID?"], "outcome": "needsYou", "present": "sites",
                "summary": { "did": "O botão do Google está na tela.", "result": "O botão do Google está na tela.",
                    "notDone": "Libera o teste real. Salva em `.env.local` como `GOOGLE_CLIENT_ID`." } }),
        ),
        (
            "q-login",
            "Login da padaria",
            Some("padaria"),
            1,
            "Faz o login da padaria.",
            "A cota do Claude volta sexta às 14h. O Codex continua o pedido.",
            Value::Null,
        ),
        (
            "p-cart",
            "Corrigir teste do carrinho",
            Some("padaria"),
            2,
            "O teste do carrinho quebrou, corrige?",
            "Achei o problema: o total arredondava antes do desconto. Corrigi e o teste passa.",
            done("Teste do carrinho corrigido."),
        ),
        (
            "p-pr410",
            "Revisão do PR #410",
            Some("padaria"),
            30,
            "Revisa o PR #410.",
            "Revisei o PR #410. Uma mudança apaga o cache das fotos; quer manter assim?",
            asks("Uma mudança do PR #410 apaga o cache das fotos.", "Responder"),
        ),
        (
            "p-deps",
            "Atualizar dependências",
            Some("padaria"),
            90,
            "Atualiza as dependências.",
            "Atualizei as dependências e os testes passam.",
            done("Dependências atualizadas."),
        ),
        (
            "l-product",
            "Página de produto responsiva",
            Some("loja-da-ana"),
            26 * 60,
            "Deixa a página de produto boa no celular.",
            "A página de produto agora se ajusta ao celular.",
            done("Página de produto responsiva."),
        ),
        (
            "l-pix",
            "Checkout com Pix",
            Some("loja-da-ana"),
            4 * 24 * 60,
            "Adiciona Pix no checkout.",
            "O checkout aceita Pix com QR code.",
            done("Checkout com Pix pronto."),
        ),
        (
            "c-launch",
            "Plano de lançamento do app",
            None,
            3 * 24 * 60,
            "Monta um plano de lançamento do app.",
            "Aqui vai um plano em quatro semanas.",
            Value::Null,
        ),
        ("c-landing", "Texto da landing page", None, 2, "Escreve o texto da landing page.", "Uma primeira versão do texto.", Value::Null),
        (
            "c-stripe",
            "Dúvida sobre o Stripe",
            None,
            20,
            "Stripe ou Mercado Pago?",
            "Depende de onde estão seus clientes. Eles estão no Brasil?",
            asks("Preciso saber onde estão os clientes.", "Responder"),
        ),
        (
            "c-quota",
            "Cota em palavras simples",
            None,
            60,
            "Explica a cota em palavras simples.",
            "A cota é quanto você ainda pode usar.",
            Value::Null,
        ),
        ("c-names", "Ideias de nome para o app", None, 120, "Ideias de nome para o app?", "Forno, Fermento e Massa Madre.", Value::Null),
        (
            "c-article",
            "Resumo do artigo sobre agentes",
            None,
            26 * 60,
            "Resume este artigo sobre agentes.",
            "Em resumo: agentes planejam, agem e conferem.",
            Value::Null,
        ),
        ("c-contract", "Tradução do contrato", None, 28 * 60, "Traduz o contrato para o inglês.", "Aqui está a tradução.", Value::Null),
    ];
    for (id, title, project, ago, request, answer, wrap_up) in rows {
        let at = now - ago * min;
        let mut reply =
            json!({ "id": format!("{id}-a"), "role": "assistant", "text": answer, "at": at, "status": "done", "vendor": "claude" });
        if !wrap_up.is_null() {
            reply["wrapUp"] = wrap_up;
        }
        if id == LOGIN {
            // The board's header: "Opus 5.5 · Alto · escolhido pelo Auto".
            reply["model"] = json!("claude-opus-5-5");
            reply["effort"] = json!("high");
            reply["reason"] = json!("reason.autoDefault");
            // The work under it: what it read and edited, the tests that passed in 3 min, and the page it opened (the preview).
            let words = answer.encode_utf16().count();
            let step = |id: &str, name: &str, input: Value, output: &str| json!({ "id": id, "name": name, "input": input, "output": output, "ok": true, "at": words });
            let mut check =
                step("t-test", "Bash", json!({ "command": "npm test" }), " Test Files  3 passed (3)\n      Tests  12 passed (12)");
            check["check"] = json!(true);
            reply["tools"] = json!([
                step("t-read", "Read", json!({ "file_path": "ui/Login.tsx" }), ""),
                step("t-edit", "Edit", json!({ "file_path": "ui/Login.tsx" }), ""),
                check,
                step(
                    "t-page",
                    "Browser",
                    json!({ "url": "http://localhost:5173/login" }),
                    "Opened http://localhost:5173/login in Faber's browser\nTitle: Entrar na Padaria"
                ),
            ]);
            reply["took"] = json!(3 * min);
            let pictures = ctx.sb.data.join("attachments").join(id);
            std::fs::create_dir_all(&pictures).map_err(|e| e.to_string())?;
            let name = faber_engine::browser::picture_name("t-page").ok_or("no picture name")?;
            std::fs::copy(ctx.paths.fixtures.join("mirror/padaria-login.jpg"), pictures.join(name)).map_err(|e| e.to_string())?;
        }
        let mut conversation = json!({
            "id": id, "title": title, "area": if project.is_some() { "project" } else { "chat" }, "sessions": {},
            "createdAt": at - 5 * min, "updatedAt": at,
            "messages": [{ "id": format!("{id}-q"), "role": "user", "text": request, "at": at - 5 * min }, reply],
        });
        if let Some(project) = project {
            conversation["projectId"] = json!(project);
        }
        if id == "c-launch" {
            conversation["pinnedAt"] = json!(at);
        }
        if id == "q-login" && running {
            // Board 4-13 (`--recording mirror/padaria-login-ask.jsonl`): sent from the composer, so the fake Claude asks the question.
            conversation["messages"] = json!([]);
            conversation["choice"] = json!({ "vendor": "claude", "model": "opus", "effort": "high" });
        }
        if id == LOGIN {
            conversation["messages"][0]["attachments"] = json!(["print-login.png"]);
            conversation["messages"][0]["rewind"] = serde_json::to_value(&point).map_err(|e| e.to_string())?;
            conversation["context"] = json!({ "used": 84_000, "window": 200_000 });
            // The boards' composer on this conversation reads "Acesso total".
            conversation["access"] = json!({ "level": "dontAsk" });
            conversation["messages"][1]["follow"] = json!({ "repo": "padaria/padaria", "number": 412,
                "url": "https://github.com/padaria/padaria/pull/412", "state": "pending", "since": at });
            conversation["copy"] = json!({ "path": login_copy.to_string_lossy(), "branch": "faber/login-google",
                "root": padaria.to_string_lossy(), "base": "refs/heads/main" });
            // Board 4-12 (`--recording`) and board 4-14 (`--recording mirror/padaria-login-plan.jsonl`, a plan to approve): the same task before its first message, sent from the composer, so the fake Claude's
            // turn plays as the board's running reply. Its model is chosen (Auto's own pick would also go to the recording).
            if running {
                conversation["messages"] = json!([]);
                conversation["choice"] = json!({ "vendor": "claude", "model": "opus", "effort": "high" });
            }
        }
        write_json(&folder.join(format!("{id}.json")), &conversation)?;
    }
    bin_of(&git_cli)
}

/// The person's own records, staged by mirror.mjs from an allow-list, copied into the sandbox. Each project points at a
/// clone in the sandbox, under the real folder's own name: `git clone --shared` reads the real repository and writes only
/// the clone, and the real folder's uncommitted changes are read with `git --no-optional-locks diff` (which writes nothing)
/// and applied to the clone. So the screen shows the same branch, commits and changes, while nothing the mirror does
/// (copies, commits, the agent's edits) can reach the real folder. Untracked files are left out.
fn staged(ctx: &Ctx, from: &Path) -> Result<PathBuf> {
    copy_tree(from, &ctx.sb.data)?;
    let git_cli = git_program()?;
    let list = ctx.sb.data.join("projects.json");
    if list.exists() {
        let mut projects: Vec<Value> =
            serde_json::from_slice(&std::fs::read(&list).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        for (i, project) in projects.iter_mut().enumerate() {
            let real = PathBuf::from(project["path"].as_str().unwrap_or_default());
            let name: String = real
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "projeto".into())
                .chars()
                .filter(|c| c.is_alphanumeric() || "-_. ".contains(*c))
                .take(40)
                .collect();
            let parent = ctx.sb.sandbox.join("projects").join(i.to_string());
            std::fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
            let at = parent.join(&name);
            if let Err(e) = clone_view(&git_cli, &real, &parent, &name) {
                eprintln!("mirror: {} is shown as an empty folder: {e}", project["name"]);
                std::fs::create_dir_all(&at).map_err(|e| e.to_string())?;
            }
            project["path"] = json!(at.to_string_lossy());
        }
        write_json(&list, &projects)?;
    }
    bin_of(&git_cli)
}

/// A clone of `real` at `parent/name` with the real folder's uncommitted changes; the real folder is only read.
fn clone_view(git_cli: &str, real: &Path, parent: &Path, name: &str) -> Result {
    if !real.join(".git").exists() {
        return Err("not a git repository".into());
    }
    let source = real.to_string_lossy();
    // Large-file filters would start git-lfs and reach the network; the clone keeps their pointer files instead.
    let no_lfs = ["-c", "filter.lfs.process=", "-c", "filter.lfs.smudge=", "-c", "filter.lfs.required=false"];
    git(git_cli, parent, &[&no_lfs[..], &["clone", "--shared", "--quiet", "--no-hardlinks", &source, name]].concat())?;
    let diff = git_output(git_cli, real, &["--no-optional-locks", "diff", "HEAD", "--binary"])?;
    if !diff.status.success() || diff.stdout.is_empty() {
        return Ok(());
    }
    let patch = parent.join("changes.patch");
    std::fs::write(&patch, &diff.stdout).map_err(|e| e.to_string())?;
    let at = parent.join(name);
    if let Err(e) = git(git_cli, &at, &[&no_lfs[..], &["apply", "--whitespace=nowarn", &patch.to_string_lossy()]].concat()) {
        eprintln!("mirror: the uncommitted changes of {name} did not apply: {e}");
    }
    Ok(())
}

fn copy_tree(from: &Path, to: &Path) -> Result {
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(from).map_err(|e| format!("{}: {e}", from.display()))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let target = to.join(entry.file_name());
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            copy_tree(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), &target).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}
