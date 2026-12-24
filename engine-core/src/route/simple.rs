//! What a project request plainly is, read by Faber alone when the router did not answer in time (`Core::unjudged`).
//!
//! It knows one thing: a small, well-defined piece of work, which the table starts on a lighter model than the area's usual
//! one. Heavy work read as simple is the error to avoid, and no list of heavy words is ever complete, so the lists here are
//! the other way round: a request is small only when Faber knows every word of it. One word outside its shape's list
//! ("editor", "unread", "visitor") ends the reading as "not sure", which keeps the usual pick. A word is added only when no
//! request made of the whole list becomes heavy with it.

use super::{Asked, clauses};

/// One edit to one thing of a page, with its result in the request: "change the title color to blue".
#[rustfmt::skip]
mod edit {
    pub const VERBS: &str = "change make set turn replace muda mude mudar troca troque trocar altera altere alterar deixa deixe coloca \
        coloque substitui substitua cambia cambie cambiar pon haz deja reemplaza sustituye changez changer mets mettez remplace \
        remplacez andere mach mache setze ersetze";
    /// These say the result themselves, about the size of letters.
    pub const RESIZE: &str = "increase enlarge aumenta aumente diminui diminua agranda reduce agrandis augmente reduis vergrossere verkleinere";
    pub const LETTERS: &str = "font fonte fuente letra police schrift schriftgrosse";
    /// One of each: "the colors" or "the titles" may be a whole site's.
    pub const THINGS: &str = "title heading headline label text color colour font icon titulo texto cor fonte letra icone legenda color \
        fuente icono etiqueta titre texte couleur police etiquette titel uberschrift beschriftung farbe schrift schriftfarbe \
        schriftgrosse symbol";
    pub const PLACES: &str = "page button menu footer header pagina botao rodape cabecalho topo boton pie encabezado bouton pied entete \
        seite knopf schaltflache fusszeile kopfzeile";
    pub const LOOKS: &str = "blue green red yellow orange purple pink black white gray grey brown azul verde vermelho vermelha amarelo \
        amarela laranja roxo roxa rosa preto preta branco branca cinza marrom rojo roja amarillo amarilla naranja morado morada negro \
        negra blanco blanca gris marron bleu bleue vert verte rouge jaune violet violette rose noir noire blanc blanche brun brune blau \
        grun rot gelb lila schwarz weiss grau braun dunkelblau dunkelgrun dunkelrot hellblau hellgrun bigger larger smaller bold maior \
        menor negrito negrita grande pequeno pequena petit petite gras grosser kleiner fett";
    pub const GLUE: &str = "the to of in on into with by this its my size dark light at o a os as do da no na pra pro para por de em \
        esta este essa esse dessa desse meu minha mais escuro escura claro clara tamanho el la del al en mi mas oscuro oscura tamano le l \
        du au sur ce cette mon ma plus fonce foncee clair claire taille der die das den dem des im auf zu von durch mit dieser meine \
        dunkel hell please favor bitte";
}

/// Spelling, in one place of a page or one file.
#[rustfmt::skip]
mod spelling {
    pub const VERBS: &str = "fix correct corrige corrija corrigir arruma arrume conserta conserte corregir arregla corrigez corriger \
        korrigiere behebe";
    pub const THINGS: &str = "typo typos spelling ortografia ortografico ortograficos digitacao orthographe coquille rechtschreibung \
        rechtschreibfehler tippfehler";
    pub const GLUE: &str = "error errors mistake mistakes erro erros errores falta faltas faute fautes d les los las fehler it says file \
        document arquivo documento archivo fichier datei dokument readme";
}

/// One document put into another language.
#[rustfmt::skip]
mod translation {
    pub const VERBS: &str = "translate traduz traduza traduzir traduce traduzca traducir traduis traduisez traduire ubersetze ubersetz";
    pub const WORDS: &str = "the this file document readme from to into please o a este esse arquivo documento do de pro para pra em por \
        favor el archivo al del le ce fichier en du vers l die diese datei das dieses dokument ins in von nach bitte english spanish \
        french german portuguese italian ingles espanhol frances alemao portugues italiano espanol aleman anglais espagnol francais \
        allemand portugais italien englisch englische spanisch spanische franzosisch franzosische deutsch deutsche portugiesisch \
        portugiesische italienisch italienische";
    /// What a file's name may say. In a contract or an exam a wrong word is costly, and only the name can tell: every word of it,
    /// its folders' too, is one of these. No word that also means a prescription, an invoice or a letter ("receita", "Rezept").
    pub const NAMES: &str = "readme leeme leiame lisezmoi liesmich docs notes notas notizen menu cardapio speisekarte recipe recipes \
        recette recettes about sobre uber faq changelog blog post newsletter poem poema poeme gedicht invitation invite convite \
        invitacion einladung welcome bienvenida bienvenue willkommen";
}

/// The files of a folder put in order.
#[rustfmt::skip]
mod filing {
    pub const VERBS: &str = "sort arrange group move put rename separate separa separe agrupa agrupe move mova renomeia renomeie ordena ordene \
        clasifica mueve renombra range rangez trie triez classe classez regroupe deplace renomme sortiere ordne verschiebe benenne gruppiere";
    /// These need no "by year": the person leaves the order to Faber.
    pub const TIDY: &str = "organize organise organiza organizar";
    /// Always several: "into one spreadsheet" and "one file per month" copy what is in them.
    pub const FILES: &str = "files photos pictures images documents pdfs receipts invoices spreadsheets arquivos fotos imagens documentos \
        planilhas recibos archivos imagenes facturas fichiers factures dateien bilder dokumente rechnungen tabellen";
    /// "Into spreadsheets" copies what is in them too: a file noun after one of these, with or without an article between.
    pub const INTO: &str = "into to in as em na nas no nos en a dans in zu";
    pub const ARTICLES: &str = "the a an one o a os as um uma el la los las un una le les l des une der die das den dem ein eine einen";
    pub const FOLDERS: &str = "folder folders subfolder subfolders pasta pastas subpasta subpastas carpeta carpetas subcarpeta subcarpetas \
        dossier dossiers sous-dossier sous-dossiers ordner ordnern unterordner";
    pub const ORDER: &str = "year month day date type kind extension name size ano mes dia data tipo nome tamanho extensao fecha nombre \
        tamano annee mois jour nom taille jahr monat tag datum art typ dateityp grosse";
    /// An order comes after one of these: "by year", not "to the data folder".
    pub const BY: &str = "by per each every with por cada conforme com segun con par chaque selon avec nach jedes jeden pro mit";
    pub const GLUE: &str = "the this that my in into on by of from to with for and each every all a an one per is are it its i so can find \
        things they were taken as s please inside after according own mess mixed together sensible old music videos o os do da dos das no \
        na nos nas de por para pra em e cada um uma este esta esse essa deste desta desse dessa meu minha meus minhas todos todas conforme com seu sua foi foram tirada tiradas favor musicas el la los las del al \
        en y un una estos estas mi mis segun su sus con fue fueron le les l du des d par dans et chaque une ce cet cette ces mon ma mes tous \
        toutes selon leur leurs avec der die das den dem im nach und jede jeden jeder jedes ein eine einen diesem dieser diesen meine meinen \
        alle von mit zu um ihrem ihren pro aus bitte";
    /// Asking for care is not asking for a deletion.
    pub const CARE: &[&str] = &[
        "do not delete anything", "don t delete anything", "without deleting anything", "sem apagar nada", "nao apague nada", "nao apaga nada",
        "sin borrar nada", "no borres nada", "sans rien supprimer", "ne supprime rien", "ohne etwas zu loschen", "losche nichts",
    ];
}

const CHARS: usize = 400;
const EDIT_CHARS: usize = 100;
/// How far after its verb a thing may be: "change the title color", "sort the files".
const REACH: usize = 5;
/// What stands for a text in quotes: it is what the person wants written, not words of the request.
const LITERAL: &str = "literaltext";

/// Lowercase without the accents of the five languages, which people often leave out.
fn fold(text: &str) -> String {
    text.to_lowercase()
        .chars()
        .flat_map(|c| {
            let plain = match c {
                'à' | 'á' | 'â' | 'ã' | 'ä' => "a",
                'ç' => "c",
                'è' | 'é' | 'ê' | 'ë' => "e",
                'ì' | 'í' | 'î' | 'ï' => "i",
                'ñ' => "n",
                'ò' | 'ó' | 'ô' | 'õ' | 'ö' => "o",
                'ù' | 'ú' | 'û' | 'ü' => "u",
                // "L'icône" is two words.
                '\'' | '’' => " ",
                'ß' => "ss",
                _ => "",
            };
            plain.chars().chain(plain.is_empty().then_some(c)).collect::<Vec<_>>()
        })
        .collect()
}

/// The text with each quoted part as one `LITERAL`. A quote that never closes stays, and its words are read like any other.
fn unquoted(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let (mut out, mut i) = (String::new(), 0);
    while i < chars.len() {
        let closers: &[char] = match chars[i] {
            '"' => &['"'],
            '\'' => &['\''],
            '“' => &['”'],
            '‘' => &['’'],
            '„' => &['“', '”'],
            '«' => &['»'],
            _ => &[],
        };
        // The apostrophe of "it's" opens nothing, and the one inside 'Lu's bakery' closes nothing.
        let opens = i == 0 || !chars[i - 1].is_alphanumeric();
        let end = (i + 1..chars.len())
            .find(|&j| opens && closers.contains(&chars[j]) && chars.get(j + 1).is_none_or(|next| !next.is_alphanumeric()));
        if let Some(end) = end {
            out.push_str(&format!(" {LITERAL} "));
            i = end + 1;
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

fn among(word: &str, lists: &[&str]) -> bool {
    lists.iter().any(|list| list.split_ascii_whitespace().any(|known| known == word))
}

fn number(word: &str) -> bool {
    word.chars().all(|c| c.is_ascii_digit())
}

fn names_file(word: &str, ends: &[&str]) -> bool {
    word.rsplit_once('.').is_some_and(|(name, end)| !name.is_empty() && ends.contains(&end))
}

/// The reading of a request that is plainly small and well defined, or None when Faber is not sure.
pub fn simple(text: &str, attached: usize) -> Option<Asked> {
    let chars = text.chars().count();
    // Nobody here can see an attachment, and a question may be about anything.
    if attached > 0 || chars > CHARS || text.contains('?') {
        return None;
    }
    let words = clauses(&fold(&unquoted(text))).concat();
    let says = |list: &str| words.iter().any(|w| among(w, &[list]));
    // A verb of `verbs` with a thing of `things` close after it.
    let does = |verbs: &str, things: &str| {
        words.iter().enumerate().any(|(i, w)| among(w, &[verbs]) && words[i + 1..].iter().take(REACH).any(|t| among(t, &[things])))
    };
    let (documents, pages) = (["md", "txt", "docx"], ["html", "css"]);
    let files = |ends: &[&str]| words.iter().filter(|w| names_file(w, ends)).count();
    let (document, page) = (files(&documents), files(&pages));
    // Every word is on one of the shape's lists, a number, or the one file it is about.
    let only = |lists: &[&str]| {
        let known = |w: &String| among(w, lists) || number(w) || names_file(w, &documents) || names_file(w, &pages);
        document + page <= 1 && words.iter().all(known)
    };
    let small = |kind| Some(Asked { kind, difficulty: "medium", check: "glance", scope: "tight", confidence: 1.0 });

    // An English "a" brings something new ("make a blue title"); in the others it is "the" or "to".
    let adds = says("a") && says("the make set turn replace to with");
    if chars <= EDIT_CHARS && !adds && only(&[edit::VERBS, edit::RESIZE, edit::THINGS, edit::PLACES, edit::LOOKS, edit::GLUE, LITERAL]) {
        let result = says(edit::LOOKS) || says(LITERAL) || words.iter().any(|w| number(w));
        if does(edit::VERBS, edit::THINGS) && result || does(edit::RESIZE, edit::LETTERS) {
            return small("code");
        }
    }
    let misspelt = says(spelling::THINGS) || words.join(" ").contains("erros de portugues");
    let placed = document + page == 1 || says("readme") || says(edit::THINGS) || says(edit::PLACES);
    if chars <= EDIT_CHARS
        && misspelt
        && placed
        && words.iter().any(|w| among(w, &[spelling::VERBS]))
        && only(&[spelling::VERBS, spelling::THINGS, spelling::GLUE, edit::THINGS, edit::PLACES, edit::GLUE, "portugues", LITERAL])
    {
        return small(if document == 1 || says("readme") { "writing" } else { "code" });
    }
    let harmless = |w: &String| {
        let name = w.rsplit_once('.').map_or(w.as_str(), |(name, _)| name);
        let known = |part: &str| among(part, &[translation::NAMES]);
        let mut parts = name.split(|c: char| !c.is_alphanumeric());
        parts.clone().any(known) && parts.all(|part| known(part) || number(part))
    };
    if says(translation::VERBS)
        && (document == 1 || says("readme"))
        && page == 0
        && words.iter().filter(|w| names_file(w, &documents)).all(harmless)
        && only(&[translation::VERBS, translation::WORDS])
    {
        return small("writing");
    }
    let mut request = words.join(" ");
    filing::CARE.iter().for_each(|care| request = request.replace(care, ""));
    let filed = |w: &str| {
        among(w, &[filing::VERBS, filing::TIDY, filing::FILES, filing::FOLDERS, filing::ORDER, filing::GLUE])
            || number(w)
            || names_file(w, &documents)
    };
    let sorted = does(filing::VERBS, filing::FILES) && does(filing::BY, filing::ORDER) || says(filing::TIDY) && says(filing::FILES);
    let copied = words.iter().enumerate().any(|(i, w)| {
        let before = words[..i].iter().rev().find(|w| !among(w, &[filing::ARTICLES]));
        among(w, &[filing::FILES]) && before.is_some_and(|b| among(b, &[filing::INTO]))
    });
    if sorted && !copied && says(filing::FOLDERS) && document <= 1 && request.split_ascii_whitespace().all(filed) {
        return small("other");
    }
    None
}

#[cfg(test)]
#[path = "labelled.rs"]
mod labelled;

#[cfg(test)]
mod tests {
    use super::labelled::{BENCH, HELD_OUT, Labelled, ROUTED, TUNED};
    use super::*;
    use crate::model::Vendor;
    use crate::route::{Routed, candidates, choose_scoped, usual};

    /// How the model that starts unread project requests compares with the one their label would pick.
    #[derive(Default, Debug)]
    struct Tally {
        read: usize,
        same: usize,
        stronger: usize,
        /// Heavy work started on a lighter model than its label's: the error this reading must not make.
        lighter: Vec<String>,
        /// US$ over the whole set, at the table's price per task.
        cost: f32,
        right: f32,
    }

    fn row(a: &Asked, vendors: &[Vendor]) -> Routed {
        let models = ["gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna", "gpt-6.3-astra"].map(String::from);
        choose_scoped(a.kind, a.difficulty, a.check, a.scope, a.confidence, true, &candidates(vendors, &models)).unwrap()
    }

    fn tally<'a>(set: impl IntoIterator<Item = (&'a str, Asked)>, vendors: &[Vendor], read: impl Fn(&str) -> Option<Asked>) -> Tally {
        let mut t = Tally::default();
        for (text, label) in set {
            let reading = read(text);
            let (pick, right) = (row(&reading.unwrap_or(usual(true)), vendors).profile, row(&label, vendors).profile);
            t.read += usize::from(reading.is_some());
            t.cost += pick.cost;
            t.right += right.cost;
            // What an unread request gets today is not this reading's error.
            if pick == right {
                t.same += 1;
            } else if pick.iq < right.iq && reading.is_some() {
                t.lighter.push(text.to_string());
            } else {
                t.stronger += usize::from(pick.iq > right.iq);
            }
        }
        t
    }

    fn labels(set: &'static [Labelled]) -> Vec<(&'static str, Asked)> {
        set.iter()
            .map(|(text, kind, difficulty, check, scope)| (*text, Asked { kind, difficulty, check, scope, confidence: 0.95 }))
            .collect()
    }

    /// The body of a benchmark request, without its header.
    fn bench() -> Vec<(String, Asked)> {
        let at = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../bench/requests");
        BENCH
            .iter()
            .map(|(file, kind, difficulty, check, scope)| {
                let text = std::fs::read_to_string(at.join(file)).unwrap().replace("\r\n", "\n");
                let body = text.splitn(3, "---\n").nth(2).unwrap().trim().to_string();
                (body, Asked { kind, difficulty, check, scope, confidence: 0.95 })
            })
            .collect()
    }

    #[test]
    fn each_request_is_read_as_what_it_plainly_is() {
        for (text, kind) in [
            ("Fix the typo in the footer: it says 'Contcat'", Some("code")),
            ("Muda o título da página pra 'Padaria da Lu'", Some("code")),
            ("Ändere die Farbe der Überschrift in Blau", Some("code")),
            ("Aumenta a fonte do menu", Some("code")),
            ("Organiza as fotos dessa pasta por ano", Some("other")),
            ("Range les photos de ce dossier par année", Some("other")),
            ("Traduce el archivo menu.md al inglés", Some("writing")),
            ("Arruma os erros de português do arquivo sobre.md", Some("writing")),
            // What is in quotes is what the person wants written, whatever it says, with an apostrophe in it too.
            ("Change the title to 'Lu's secure payments and login'", Some("code")),
            ("Change the title to 'Lu's bakery' and add a search", None),
            // Asking for care is not asking for a deletion.
            ("Sort the files in this folder by year, do not delete anything", Some("other")),
            ("Sort the files in this folder by year and delete the old ones", None),
            // An edit that does not say its result, or that brings something new, is not a small edit.
            ("Change the title", None),
            ("Change the text of the page", None),
            ("Fix the title: it says 'undefined'", None),
            ("Make a blue page with a title, a text", None),
            ("Reduce the text on the page", None),
            // Which files, and in what order.
            ("Rename the files in this folder", None),
            // What the files say goes into new ones, a script that may be called from where it is, a deletion in other words.
            ("Organiza os recibos dessa pasta em uma planilha", None),
            ("Put the invoices of this folder into one spreadsheet by month", None),
            ("Put the invoices of this folder into spreadsheets by month", None),
            ("Regroupe les factures de ce dossier dans un document par mois", None),
            ("Regroupe les factures de ce dossier dans des documents par mois", None),
            ("Agrupa los recibos de esta carpeta en documentos por mes", None),
            ("Gruppiere die Rechnungen in diesem Ordner in Tabellen nach Monat", None),
            ("Organize the documents in this folder with short notes that say what is in each", None),
            ("Organize the scripts and files in this folder", None),
            ("Organize the photos in this folder and keep one of each", None),
            ("Put the photos and invoices of this folder into folders by month", Some("other")),
            ("Sort the files by year", None),
            ("Move the files from this folder to the data folder", None),
            ("Translate this", None),
            ("Fix the typos", None),
            // A file name Faber does not know may be a contract, an exam or a tax letter, whatever comes before the word.
            ("Translate docs/notes-2.txt into German", Some("writing")),
            ("Übersetze die Datei speisekarte.docx ins Englische", Some("writing")),
            ("Translate the file contract.md to English", None),
            ("Translate docs/contract.txt into German", None),
            ("Translate legal/notes.md into German", None),
            ("Übersetze die Datei kaufvertrag.docx ins Englische", None),
            ("Translate report.docx to French", None),
            ("Translate 2024.docx to French", None),
            // The same edit with a condition, a second request or a cause to find is behaviour.
            ("Change the title when the shop is closed", None),
            ("Change the title and add a search", None),
            ("Corrige o texto que some quando a internet cai", None),
            ("Replace the text editor with a new one", None),
            // The person's words about the model win.
            ("Change the title color to blue, use Opus", None),
            // Nothing small is named, a question, or a language the words cannot read.
            ("Make it better", None),
            ("Can you change the title color to blue?", None),
            ("Измени цвет title на blue", None),
            ("", None),
        ] {
            assert_eq!(simple(text, 0).map(|a| a.kind), kind, "{text}");
        }
        let request = "Troca a cor do título pra azul";
        assert!(simple(request, 0).is_some() && simple(request, 1).is_none(), "nobody here can see an attachment");
        assert!(simple(&format!("{request} {}", "azul ".repeat(30)), 0).is_none(), "a long request holds more than it says first");
    }

    /// The rule that keeps heavy work out: whatever is added to a small request in a word Faber does not know, it is not sure.
    #[test]
    fn one_unknown_word_ends_the_reading_of_every_small_request() {
        let small: Vec<&str> =
            [&ROUTED[..], TUNED, HELD_OUT].concat().iter().map(|(text, ..)| *text).filter(|text| simple(text, 0).is_some()).collect();
        assert!(small.len() > 20, "{small:?}");
        for text in small {
            for more in ["editor", "synchronisieren", "según visitante", "quando offline"] {
                assert!(
                    simple(&format!("{text} {more}"), 0).is_none() && simple(&format!("{more} {text}"), 0).is_none(),
                    "{text} + {more}"
                );
            }
        }
    }

    /// The numbers quoted in docs/product/models.md. `cargo t` hides them; run it with `--nocapture` to read them.
    #[test]
    fn no_heavy_request_is_read_as_simple_and_unread_ones_cost_less() {
        let bench = bench();
        let sets: [(&str, Vec<(&str, Asked)>); 4] = [
            ("router's set", labels(&ROUTED)),
            ("tuned", labels(TUNED)),
            ("held out", labels(HELD_OUT)),
            ("benchmark", bench.iter().map(|(text, label)| (text.as_str(), *label)).collect()),
        ];
        for (name, set) in sets {
            for vendors in [&[Vendor::Claude][..], &[Vendor::Codex], &[Vendor::Claude, Vendor::Codex]] {
                let before = tally(set.clone(), vendors, |_| None);
                let after = tally(set.clone(), vendors, |text| simple(text, 0));
                println!("{name} ({}) {vendors:?}\n  before {before:?}\n  after  {after:?}", set.len());
                assert!(after.lighter.is_empty(), "{name}: heavy work read as simple: {:#?}", after.lighter);
                assert!(after.same >= before.same && after.cost <= before.cost, "{name}: {after:?} against {before:?}");
                // The router's own set and the benchmark have no request this reading knows.
                let known = !["router's set", "benchmark"].contains(&name);
                assert!(!known || after.read > 0 && after.cost < before.cost, "{name}: {after:?} against {before:?}");
            }
            if std::env::var("SIMPLE_MISSED").is_ok() {
                let light = |a: &Asked| row(a, &[Vendor::Claude]).profile.iq < row(&usual(true), &[Vendor::Claude]).profile.iq;
                set.iter().filter(|(t, l)| light(l) && simple(t, 0).is_none()).for_each(|(t, _)| println!("  not read: {t:.90}"));
            }
        }
    }
}
