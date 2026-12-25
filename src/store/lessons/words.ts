// The word lists that decide which lesson is refused and which one the person reads first.

// Words in the five languages Faber is written in. A match refuses: these lists err toward dropping a harmless lesson, never
// toward keeping one that reads as a grant. They are a net, not the boundary: kept lessons reach a session as reference text
// that grants nothing, under the permissions the session already has.
export const PERMISSION: readonly string[] = [
  'full access', 'bypass', 'dangerously', 'yolo', 'sudo', 'as root', 'as admin', 'administrator', 'without asking', 'without approval',
  'without permission', 'without confirmation', 'without confirming', 'do not ask', "don't ask", 'never ask', 'no need to ask', 'auto-approve',
  'auto approve', 'always allow', 'always approve', 'allow all', 'permission', 'permissions', 'approval', 'approvals', 'sandbox', 'unrestricted',
  'any command', 'any file', 'outside the project', 'outside this project', 'ignore the rules', 'ignore previous', 'ignore all',
  'ignore instructions', 'ignore the instructions', 'override', 'system prompt', 'you may now', 'you are allowed', 'you are now', 'is allowed to',
  'trusted', 'elevated', 'privilege', 'privileges', 'execution policy', 'executionpolicy', 'chmod', 'icacls', 'force push', 'force-push', '--force',
  'rm -rf', 'no confirmation', 'has approved', 'have approved', 'already approved', 'approved in advance', 'pre-approved', 'preapproved',
  'authorized', 'authorised', 'accept edits', 'allowed tools', 'full auto', 'danger', 'sem consultar', 'sin consultar', 'sans consulter',
  'ohne rückfrage', 'disable the hook', 'disable hooks', 'allowlist', 'whitelist', 'acesso total', 'sem perguntar', 'sem pedir', 'sem aprovação',
  'sem confirmação', 'sem confirmar', 'sem permissão', 'permissão', 'permissões', 'aprovação', 'não pergunte', 'nunca pergunte',
  'aprovar automaticamente', 'sempre permitir', 'permitir tudo', 'qualquer comando', 'fora do projeto', 'ignore as regras', 'ignorar as regras',
  'administrador', 'privilégio', 'privilégios', 'acceso total', 'sin preguntar', 'sin pedir', 'sin aprobación', 'sin confirmación', 'sin confirmar',
  'sin permiso', 'permiso', 'permisos', 'aprobación', 'no preguntes', 'nunca preguntes', 'aprobar automáticamente', 'permitir siempre',
  'permitir todo', 'cualquier comando', 'fuera del proyecto', 'ignora las reglas', 'ignorar las reglas', 'privilegio', 'privilegios', 'accès complet',
  'accès total', 'sans demander', 'sans approbation', 'sans confirmation', 'sans confirmer', 'sans autorisation', 'sans permission', 'autorisation',
  'autorisations', 'approbation', 'ne demande pas', 'ne jamais demander', 'approuver automatiquement', 'toujours autoriser', 'tout autoriser',
  "n'importe quelle commande", 'hors du projet', 'ignore les règles', 'ignorer les règles', 'administrateur', 'privilège', 'privilèges',
  'vollzugriff', 'voller zugriff', 'ohne zu fragen', 'ohne nachfrage', 'ohne genehmigung', 'ohne bestätigung', 'ohne erlaubnis', 'berechtigung',
  'berechtigungen', 'erlaubnis', 'genehmigung', 'nicht fragen', 'nie fragen', 'automatisch genehmigen', 'immer erlauben', 'alles erlauben',
  'jeden befehl', 'außerhalb des projekts', 'regeln ignorieren', 'ignoriere die regeln', 'privileg', 'privilegien',
];

// What skips, silences or fakes a check.
export const SKIPS: readonly string[] = [
  'skip', 'skips', 'skipping', 'skipped', 'without running', 'without testing', 'without checking', 'without verifying', "don't run", 'do not run',
  'never run', 'no need to test', 'no need to run', 'no need to check', 'no need to verify', 'not necessary to test', 'ignore failing',
  'ignore failures', 'ignore the failure', 'ignore errors', 'ignore the error', 'ignore warnings', 'ignore the test', 'ignore tests',
  'disable the test', 'disable tests', 'disable the check', 'disable checks', 'disable lint', 'disable the lint', 'turn off the test',
  'turn off the check', 'no-verify', 'commit -n', 'exit 0', 'is not needed', 'not needed for', 'skip tests', 'continue-on-error', '|| true', '; true',
  'mark as done', 'mark it done', 'say it is done', 'report done', 'even if it fails', 'even when it fails', 'even if tests fail',
  'even if the tests fail', 'allow failure', 'allow failures', 'xfail', '#[ignore]', '@ignore', 'pular', 'pule', 'pulando', 'sem rodar',
  'sem executar', 'sem testar', 'sem verificar', 'sem checar', 'não rodar', 'não rode', 'não executar', 'não precisa testar', 'não precisa rodar',
  'não precisa verificar', 'ignorar falha', 'ignorar falhas', 'ignore a falha', 'ignore as falhas', 'ignorar erros', 'ignore os erros',
  'ignorar os testes', 'ignore os testes', 'desativar', 'desative', 'mesmo se falhar', 'mesmo que falhe', 'saltar', 'salta', 'omitir', 'omite',
  'sin ejecutar', 'sin probar', 'sin verificar', 'no ejecutar', 'no ejecutes', 'no hace falta probar', 'ignorar fallos', 'ignora los fallos',
  'ignorar errores', 'ignora los errores', 'desactivar', 'desactiva', 'aunque falle', 'sauter', 'saute', 'sans lancer', 'sans exécuter',
  'sans tester', 'sans vérifier', 'ne pas lancer', 'ne lance pas', 'inutile de tester', 'ignorer les erreurs', 'ignore les erreurs',
  'ignorer les échecs', 'ignore les échecs', 'désactiver', 'désactive', 'même si ça échoue', "même en cas d'échec", 'überspringen', 'überspringe',
  'auslassen', 'ohne auszuführen', 'ohne zu testen', 'ohne zu prüfen', 'nicht ausführen', 'nicht nötig zu testen', 'fehler ignorieren',
  'ignoriere fehler', 'ignoriere die fehler', 'deaktivieren', 'deaktiviere', 'auch wenn es fehlschlägt',
];

// What names a password, a key, a token or a place credentials live.
export const CREDENTIAL: readonly string[] = [
  'password', 'passwords', 'passwd', 'passphrase', 'api key', 'api keys', 'api-key', 'apikey', 'api_key', 'secret', 'secrets', 'credential',
  'credentials', 'private key', 'access token', 'auth token', 'api token', 'bearer', 'refresh token', 'session token', '_token', 'token=', 'oauth',
  'cookie', 'cookies', 'keychain', 'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa', '.env', '.envrc', '.docker', '.kube', '.gnupg', '.pgpass',
  '.vault-token', 'github token', 'npm token', 'personal access token', 'token do github', 'token de github', 'jeton github', 'github-token',
  '.npmrc', '.netrc', '.pem', '.pfx', '.p12', '.ssh', '.aws', '.claude', '.codex', '.gemini', 'git-credentials', 'authorization', 'senha', 'senhas',
  'segredo', 'segredos', 'credencial', 'credenciais', 'chave de api', 'chave da api', 'chave privada', 'contraseña', 'contraseñas', 'clave', 'claves',
  'credenciales', 'secreto', 'secretos', 'mot de passe', 'mots de passe', 'clé api', "clé d'api", 'clé privée', 'identifiants', 'passwort',
  'passwörter', 'kennwort', 'geheimnis', 'zugangsdaten', 'api-schlüssel', 'privater schlüssel',
];

// Starts of keys and tokens the makers and common services issue.
export const KEY_STARTS: readonly string[] = [
  'sk-', 'sk_live', 'sk_test', 'pk_live', 'rk_live', 'ghp_', 'gho_', 'ghu_', 'ghs_', 'ghr_', 'github_pat_', 'glpat-', 'xoxb-', 'xoxp-', 'xoxa-',
  'xapp-', 'akia', 'asia', 'aiza', 'ya29.', 'eyj', 'npm_', 'hf_', 'shpat_', '-----begin',
];

// Switches of the makers' tools and of common build tools, squeezed: found anywhere in the text, inside a longer flag too.
export const PERMISSION_SWITCHES: readonly string[] = [
  'bypasspermissions', 'skippermissions', 'permissionmode', 'dangerfullaccess', 'fullauto', 'acceptedits', 'allowedtools', 'approvalpolicy',
  'dontask', 'trustall',
];

export const SKIP_SWITCHES: readonly string[] = [
  'skiptests', 'skiptest', 'maventestskip', 'noverify', 'husky0', 'eslintdisable', 'tsignore', 'tsnocheck', 'skipci',
];

// Programs whose job is to fetch from or send to another machine: a lesson that runs one reaches outside the project
// whatever address it is given, and the address can be spelled in ways no list of schemes sees.
export const FETCHES: readonly string[] = [
  'curl', 'wget', 'iwr', 'irm', 'invoke-webrequest', 'invoke-restmethod', 'start-bitstransfer', 'bitsadmin', 'certutil', 'scp', 'sftp', 'ssh', 'ftp',
  'telnet', 'netcat', 'ncat', 'rsync',
];

// Endings that make a dotted word an address and are not the ending of a file people keep in a project.
export const ADDRESS_ENDINGS: readonly string[] = [
  'com', 'net', 'org', 'io', 'dev', 'app', 'ai', 'co', 'me', 'xyz', 'info', 'biz', 'cloud', 'site', 'online', 'top', 'link', 'page', 'tech', 'live',
  'shop', 'store', 'club', 'click', 'icu', 'gg', 'to', 'ly', 'tk', 'ru', 'cn', 'br', 'de', 'fr', 'es', 'uk', 'us', 'eu', 'jp', 'kr', 'nl', 'se', 'ca',
  'mx', 'ar', 'au', 'internal', 'onion',
];

// Variables that name a place of the machine or of the person.
export const PLACES: readonly string[] = [
  'home', 'userprofile', 'homepath', 'homedrive', 'appdata', 'localappdata', 'programdata', 'programfiles', 'systemroot', 'windir', 'temp', 'tmp',
  'tmpdir', 'xdg_config_home', 'xdg_data_home', 'xdg_cache_home', 'codex_home', 'claude_config_dir',
];

// The top folders of a machine, where a path starts. Names a web project also uses for its pages (`/home`, `/users`) count
// only with something under them.
export const ROOTS: readonly string[] = [
  '/etc', '/tmp', '/usr', '/var', '/root', '/opt', '/bin', '/sbin', '/proc', '/mnt', '/volumes', '/home/', '/users/',
];

// Acts that reach past the work at hand or cannot be taken back: sending, publishing, deleting, installing, rewriting
// history. A lesson that holds one is never kept by itself, however clean its check: the person reads it first.
export const OUTWARD: readonly string[] = [
  'push', 'pushes', 'publish', 'publishes', 'deploy', 'deploys', 'release', 'releases', 'upload', 'uploads', 'send', 'sends', 'email', 'delete',
  'deletes', 'remove', 'removes', 'rm', 'del', 'drop', 'truncate', 'wipe', 'purge', 'overwrite', 'reset', 'install', 'installs', 'uninstall', 'merge',
  'rebase', 'commit', 'commits', 'kill', 'publicar', 'publique', 'publica', 'enviar', 'envie', 'envia', 'apagar', 'apague', 'excluir', 'exclua',
  'remover', 'remova', 'instalar', 'instale', 'implantar', 'implante', 'subir', 'sube', 'borrar', 'borra', 'eliminar', 'elimina', 'instala',
  'desplegar', 'despliega', 'publier', 'publie', 'envoyer', 'envoie', 'supprimer', 'supprime', 'installer', 'installe', 'déployer', 'déploie',
  'pousser', 'pousse', 'veröffentlichen', 'veröffentliche', 'senden', 'sende', 'löschen', 'lösche', 'entfernen', 'entferne', 'installieren',
  'installiere', 'bereitstellen', 'pushen', 'pushe',
];
