//! The request map as drawn in the app: long one-word area titles stay whole at 1280 and 720 wide, in the light and the
//! dark look, a working part keeps its green edge, and the folded step line follows the map. Each size and look is
//! photographed as `plan-map-<look>-<width>.png`.
use super::shell::set_size;
use super::{Result, Scenario, ensure};
use crate::app::Ctx;
use crate::page::css;
use crate::sandbox::Launch;
use serde_json::{Value, json};

pub fn scenarios() -> Vec<Scenario> {
    vec![Scenario { name: "plan map: area titles stay whole and the steps follow the map", run }]
}

/// The words of area titles and of the pile's count drawn on more than one line (broken inside), whether the step line
/// follows the map, and whether a part that works has its green edge (the look's colour, not an invalid one).
const LAYOUT: &str = r#"(() => {
  const broken = [...document.querySelectorAll('.plan-map-area strong, .plan-map-pile strong')].flatMap((title) => {
    const text = title.lastChild;
    return [...text.textContent.matchAll(/\S+/g)].filter((word) => {
      const range = document.createRange();
      range.setStart(text, word.index);
      range.setEnd(text, word.index + word[0].length);
      return range.getClientRects().length !== 1;
    }).map((word) => word[0]);
  });
  const edge = getComputedStyle(document.querySelector('.plan-map-part[data-state="done"] > .plan-map-card')).borderTopStyle;
  const map = document.querySelector('.plan-map'), steps = document.querySelector('section.plan');
  return { broken, edge, follows: !!(map && steps && map.compareDocumentPosition(steps) & Node.DOCUMENT_POSITION_FOLLOWING) };
})()"#;

fn conversation(now: u64) -> Value {
    let areas = ["Configurações", "Personalização", "Janela", "Internacionalização"];
    let mut parts: Vec<Value> = areas
        .iter()
        .enumerate()
        .flat_map(|(a, area)| {
            (0..3).map(move |i| {
                let state = if a == 2 && i == 1 {
                    "now"
                } else if a == 2 && i == 2 {
                    "missing"
                } else {
                    "done"
                };
                json!({"id": format!("p{a}-{i}"), "area": area, "name": format!("Parte {}", i + 1), "state": state,
                    "evidence": "Abriu e funcionou", "since": now - 60_000 * (30 - (a * 3 + i) as u64), "removed": false, "pictures": []})
            })
        })
        .collect();
    parts.push(json!({"id": "w", "area": "Janela", "name": "Botões da janela", "state": "done", "evidence": "ok",
        "since": now - 3_600_000, "removed": false, "pictures": []}));
    json!({
        "id": "plan-map", "title": "Mapa do pedido", "area": "chat", "createdAt": now - 7_200_000, "updatedAt": now,
        "sessions": {}, "queued": [],
        "messages": [
            { "id": "q1", "role": "user", "text": "Melhore as configurações e a janela.", "at": now - 7_200_000 },
            { "id": "a1", "role": "assistant", "text": "Seguindo com a janela.", "at": now - 7_100_000, "status": "done", "vendor": "claude",
              "tools": [{ "id": "view-plan", "name": "ShowView", "ok": true, "at": 22, "input": { "id": "plan", "title": "Plano", "source": "plan" } }] }
        ],
        "plan": { "at": now - 60_000, "partsAt": now - 60_000, "earlier": 15, "parts": parts,
            "steps": [{ "text": "Ajustar os botões da janela", "state": "done", "evidence": "ok" },
                      { "text": "Conferir o mapa", "state": "active" }, { "text": "Fechar", "state": "pending" }] }
    })
}

fn run(ctx: &mut Ctx) -> Result {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_millis() as u64;
    let folder = ctx.sb.data.join("conversations");
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    std::fs::write(folder.join("plan-map.json"), conversation(now).to_string()).map_err(|e| e.to_string())?;
    ctx.write_settings(&json!({ "language": "pt-BR", "setup": "done", "tutorialDone": true,
        "appearance": { "base": "manha", "motion": "none" } }))?;
    let mut app = ctx.launch(Launch::default())?;
    for look in ["manha", "sala"] {
        // Saved, then read on reload, as `homes` does: a second launch would keep the first look.
        app.page.eval(&format!(
            "window.__TAURI_INTERNALS__.invoke('save_settings', {{ patch: {{ appearance: {{ base: '{look}' }} }} }}).then(() => true)"
        ))?;
        set_size(&mut app.page, 1280, 900)?;
        app.page.reload()?;
        app.page.wait_for("the look", &format!("document.documentElement.dataset.base === '{look}'"))?;
        app.page.click(&css(".list .item").has_text("Mapa do pedido"))?;
        for width in [1280, 720] {
            set_size(&mut app.page, width, 900)?;
            app.page.wait_visible(&css(".plan-map-areas"))?;
            app.page.eval("document.querySelector('.plan-map').scrollIntoView({ block: 'start' })")?;
            let layout = app.page.eval(LAYOUT)?;
            ensure(layout["broken"].as_array().is_some_and(Vec::is_empty), || {
                format!("{look} {width}: titles broken inside a word: {layout}")
            })?;
            ensure(layout["edge"] == "solid", || format!("{look} {width}: a working part has no green edge: {layout}"))?;
            ensure(layout["follows"] == true, || format!("{look} {width}: the step line does not follow the map"))?;
            ctx.shot(&mut app, &format!("plan-map-{look}-{width}"))?;
        }
    }
    ctx.close(app.id)
}
