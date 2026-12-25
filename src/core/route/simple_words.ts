// The word lists of `simple.ts`, generated once from engine-core/src/route/simple.rs.

export const EDIT = {
  VERBS: "change make set turn replace muda mude mudar troca troque trocar altera altere alterar deixa deixe coloca coloque substitui substitua cambia cambie cambiar pon haz deja reemplaza sustituye changez changer mets mettez remplace remplacez andere mach mache setze ersetze",
  // These say the result themselves, about the size of letters.
  RESIZE: "increase enlarge aumenta aumente diminui diminua agranda reduce agrandis augmente reduis vergrossere verkleinere",
  LETTERS: "font fonte fuente letra police schrift schriftgrosse",
  // One of each: "the colors" or "the titles" may be a whole site's.
  THINGS: "title heading headline label text color colour font icon titulo texto cor fonte letra icone legenda color fuente icono etiqueta titre texte couleur police etiquette titel uberschrift beschriftung farbe schrift schriftfarbe schriftgrosse symbol",
  PLACES: "page button menu footer header pagina botao rodape cabecalho topo boton pie encabezado bouton pied entete seite knopf schaltflache fusszeile kopfzeile",
  LOOKS: "blue green red yellow orange purple pink black white gray grey brown azul verde vermelho vermelha amarelo amarela laranja roxo roxa rosa preto preta branco branca cinza marrom rojo roja amarillo amarilla naranja morado morada negro negra blanco blanca gris marron bleu bleue vert verte rouge jaune violet violette rose noir noire blanc blanche brun brune blau grun rot gelb lila schwarz weiss grau braun dunkelblau dunkelgrun dunkelrot hellblau hellgrun bigger larger smaller bold maior menor negrito negrita grande pequeno pequena petit petite gras grosser kleiner fett",
  GLUE: "the to of in on into with by this its my size dark light at o a os as do da no na pra pro para por de em esta este essa esse dessa desse meu minha mais escuro escura claro clara tamanho el la del al en mi mas oscuro oscura tamano le l du au sur ce cette mon ma plus fonce foncee clair claire taille der die das den dem des im auf zu von durch mit dieser meine dunkel hell please favor bitte",
};

export const SPELLING = {
  VERBS: "fix correct corrige corrija corrigir arruma arrume conserta conserte corregir arregla corrigez corriger korrigiere behebe",
  THINGS: "typo typos spelling ortografia ortografico ortograficos digitacao orthographe coquille rechtschreibung rechtschreibfehler tippfehler",
  GLUE: "error errors mistake mistakes erro erros errores falta faltas faute fautes d les los las fehler it says file document arquivo documento archivo fichier datei dokument readme",
};

export const TRANSLATION = {
  VERBS: "translate traduz traduza traduzir traduce traduzca traducir traduis traduisez traduire ubersetze ubersetz",
  WORDS: "the this file document readme from to into please o a este esse arquivo documento do de pro para pra em por favor el archivo al del le ce fichier en du vers l die diese datei das dieses dokument ins in von nach bitte english spanish french german portuguese italian ingles espanhol frances alemao portugues italiano espanol aleman anglais espagnol francais allemand portugais italien englisch englische spanisch spanische franzosisch franzosische deutsch deutsche portugiesisch portugiesische italienisch italienische",
  // What a file's name may say. In a contract or an exam a wrong word is costly, and only the name can tell: every word of it,
  // its folders' too, is one of these. No word that also means a prescription, an invoice or a letter ("receita", "Rezept").
  NAMES: "readme leeme leiame lisezmoi liesmich docs notes notas notizen menu cardapio speisekarte recipe recipes recette recettes about sobre uber faq changelog blog post newsletter poem poema poeme gedicht invitation invite convite invitacion einladung welcome bienvenida bienvenue willkommen",
};

export const FILING = {
  VERBS: "sort arrange group move put rename separate separa separe agrupa agrupe move mova renomeia renomeie ordena ordene clasifica mueve renombra range rangez trie triez classe classez regroupe deplace renomme sortiere ordne verschiebe benenne gruppiere",
  // These need no "by year": the person leaves the order to Faber.
  TIDY: "organize organise organiza organizar",
  // Always several: "into one spreadsheet" and "one file per month" copy what is in them.
  FILES: "files photos pictures images documents pdfs receipts invoices spreadsheets arquivos fotos imagens documentos planilhas recibos archivos imagenes facturas fichiers factures dateien bilder dokumente rechnungen tabellen",
  // "Into spreadsheets" copies what is in them too: a file noun after one of these, with or without an article between.
  INTO: "into to in as em na nas no nos en a dans in zu",
  ARTICLES: "the a an one o a os as um uma el la los las un una le les l des une der die das den dem ein eine einen",
  FOLDERS: "folder folders subfolder subfolders pasta pastas subpasta subpastas carpeta carpetas subcarpeta subcarpetas dossier dossiers sous-dossier sous-dossiers ordner ordnern unterordner",
  ORDER: "year month day date type kind extension name size ano mes dia data tipo nome tamanho extensao fecha nombre tamano annee mois jour nom taille jahr monat tag datum art typ dateityp grosse",
  // An order comes after one of these: "by year", not "to the data folder".
  BY: "by per each every with por cada conforme com segun con par chaque selon avec nach jedes jeden pro mit",
  GLUE: "the this that my in into on by of from to with for and each every all a an one per is are it its i so can find things they were taken as s please inside after according own mess mixed together sensible old music videos o os do da dos das no na nos nas de por para pra em e cada um uma este esta esse essa deste desta desse dessa meu minha meus minhas todos todas conforme com seu sua foi foram tirada tiradas favor musicas el la los las del al en y un una estos estas mi mis segun su sus con fue fueron le les l du des d par dans et chaque une ce cet cette ces mon ma mes tous toutes selon leur leurs avec der die das den dem im nach und jede jeden jeder jedes ein eine einen diesem dieser diesen meine meinen alle von mit zu um ihrem ihren pro aus bitte",
  // Asking for care is not asking for a deletion.
  CARE: ["do not delete anything", "don t delete anything", "without deleting anything", "sem apagar nada", "nao apague nada", "nao apaga nada", "sin borrar nada", "no borres nada", "sans rien supprimer", "ne supprime rien", "ohne etwas zu loschen", "losche nichts"],
};
