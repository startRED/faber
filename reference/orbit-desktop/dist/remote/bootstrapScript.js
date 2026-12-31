"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.LOG_ROTATE_BYTES = exports.KEEPER = void 0;
exports.shQuote = shQuote;
exports.buildBootstrapScript = buildBootstrapScript;
/**
 * Builds the POSIX sh script the Hub writes to `ssh -T ... -- <host> sh -s`.
 * It attaches to the user's running language server (LS), whatever its
 * version, unless the Hub asks it to replace exactly that server
 * (BootstrapParams.displace: an older one the Hub decided to restart). When
 * none runs, or once that one is stopped, it installs the Hub's version and
 * starts it detached in --persistent_mode, with what the user's login shell
 * adds to the environment (as in a terminal). Then it relays the sign-in URLs
 * the LS logs (see parseBootstrapLine).
 *
 * Caller contract:
 * - After the script, keep stdin open and write nothing; after NEED_UPLOAD,
 *   write the binary gzipped and end stdin (EOF alone declines).
 * - STATUS `checking`, then `attached`, or `waiting`, `invalid binary
 *   removed`, `downloading`, `installed`, `replacing` and `starting` as they
 *   apply, and `checking other host` and `taking over` (a home shared with
 *   another host); then
 *   FEATURES, READY and OPEN_URL lines, or OTHER_HOST and ERROR.
 * - An empty line every heartbeatSec during long waits and while streaming:
 *   once the Hub is gone, the next write fails and ends ssh and the script.
 * - SERVER_GONE once the LS it serves is gone, then it exits 0: ssh itself
 *   may stay up, waiting for forwarded channels to close (e.g. a browser's
 *   idle pooled socket). It also exits once its log's tail or the connection
 *   is gone (not 0, no event). The LS keeps running.
 */
const loginShellPolicy_1 = require("../loginShellPolicy");
const bootstrapProtocol_1 = require("./bootstrapProtocol");
const types_1 = require("./types");
const DEFAULT_START_TIMEOUT_SEC = 60;
/**
 * Ends before the Hub's connect timeout, leaving time to read the login
 * shell's environment and start the LS (roughly: ssh's setup and a download
 * aren't counted): the user sees who holds the lock.
 */
const DEFAULT_LOCK_TIMEOUT_SEC = types_1.REMOTE_CONNECT_TIMEOUT_SEC -
    DEFAULT_START_TIMEOUT_SEC -
    loginShellPolicy_1.LOGIN_SHELL_ENV_WAIT_SEC;
const DEFAULT_HEARTBEAT_SEC = 30;
/** Bounds how long a session outlives its LS; each check is a cheap kill -0. */
const DEFAULT_TICK_SEC = 2;
/** What the login shell is given (loginShellPolicy.ts), as `NAME='value' ...`. */
const LOGIN_ENV_GIVEN = Object.entries(loginShellPolicy_1.LOGIN_SHELL_INJECTED_ENV)
    .map(([name, value]) => `${name}=${shQuote(value)}`)
    .join(' ');
/** What isn't taken from it: the names above, and the dropped ones. */
const LOGIN_ENV_GIVEN_NAMES = Object.keys(loginShellPolicy_1.LOGIN_SHELL_INJECTED_ENV).join(' ');
const LOGIN_ENV_DROPPED = loginShellPolicy_1.LOGIN_SHELL_DROPPED_VARS.join(' ');
/** The login shells given the command on stdin, as a case pattern. */
const LOGIN_SHELLS_ON_STDIN = loginShellPolicy_1.LOGIN_SHELLS_READING_STDIN.join('|');
const MAX_LOCK_TIMEOUT_SEC = 24 * 60 * 60;
const MAX_START_TIMEOUT_SEC = 60 * 60;
const MAX_HEARTBEAT_SEC = 60 * 60;
const MAX_TICK_SEC = 60;
/**
 * A home directory shared by hosts: the keeper of the server that one of
 * them runs renews its lease this often, ...
 */
const SHARED_HOME_LEASE_SEC = 30;
/** ... others take a lease this old over (after watching it not change), ... */
const SHARED_HOME_STALE_SEC = 180;
/** ... and wait this long for its keeper to stop the server they take over. */
const SHARED_HOME_TAKE_OVER_SEC = 90;
/**
 * How often a keeper looks: a stop waits up to this long for it, against
 * forks and NFS round trips at each look.
 */
const KEEPER_TICK_SEC = 10;
/** A server asked to stop (SIGTERM) gets this long before SIGKILL. */
const SERVER_STOP_GRACE_SEC = 12;
/**
 * The shared-home protocol, between hosts that share one home directory and
 * may run different Hub versions (a keeper outlives Hub updates). Next to
 * the discovery file DISC:
 * - DISC.host `HOST PID`: the host and pid of the server DISC names, written
 *   by the bootstrap that starts it or attaches to it (older Hubs too).
 * - DISC.lease `HOST PID N v1`: renewed every SHARED_HOME_LEASE_SEC by that
 *   server's keeper, N counting up. Readers match the `HOST PID ` prefix,
 *   compare whole lines, and ignore later fields.
 * - DISC.stop `HOST PID`: another host asks that server's keeper to stop it.
 * - DISC.keeper `HOST KPID KSTART PID`: that keeper itself (its pid and the
 *   start time in /proc/KPID/stat), so that no second one runs.
 * Writers write a temp file and rename it. A keeper removes the notes that
 * name its server once the server is gone.
 *
 * The keeper: `AGY_KEEPER=KEEPER sh -c 'eval "$AGY_KEEPER"' orbit-keeper DISC
 * HOST PID LEASE_SEC TICK_SEC START_SEC DISC_RE`. Its script is in the
 * environment, so that its arguments lead its command line: ps shows them,
 * and pgrep finds them (busybox reads only the first 1 KB). DISC_RE is DISC
 * as an ERE. It's started (in a session of its own) with each server, and
 * for a server of this host that we attach to, and runs for as long as that
 * process (its pid and start time, not a reused pid) does. Once DISC names
 * that server, it records itself and renews the lease, and it exits at once
 * if another live keeper of it is recorded (or, while it can't record
 * itself, if pgrep finds an older one). A failed write, and that pgrep, wait
 * a lease period before the next try, so a home that takes no writes (full,
 * read-only, AFS tokens gone) costs no more. If DISC doesn't name it within
 * START_SEC (the bootstrap's start timeout and a quarter, so that a
 * bootstrap still waiting acts first), its start failed and the Hub that
 * waited for it is gone: the keeper stops it. It stops the server
 * (SIGTERM, which the LS takes as its Exit RPC; SIGKILL after
 * SERVER_STOP_GRACE_SEC, to its group too if it leads one) when another host
 * asks (DISC.stop) or, once DISC has named it, another server takes DISC
 * over (which it then puts back: the LS removes it as it exits).
 */
exports.KEEPER = `set +aCefmvx
unset AGY_KEEPER
d=$1 h=$2 pid=$3 lease=$4 tick=$5 start=$6 re=$7 me="$2 $3" n=0 t=$4 w=0 r=$4
kf=$1.keeper armed=
ident() {
  id= pg= st=
  { IFS= read -r st <"/proc/$1/stat"; } 2>/dev/null || return 1
  st=\${st##*') '}
  set -- "$1" $st
  id="$1 \${21:-}" pg=\${4:-}
}
alive() {
  ident "$pid" && [ "$id" = "$sid" ]
}
other() {
  case $1 in "$h "*" $pid") ;; *) return 1 ;; esac
  [ "$1" != "$kid" ] || return 1
  set -- $1
  ident "$2" && [ "$id" = "$2 $3" ]
}
record() {
  { printf '%s\\n' "$kid" >"$kf.$$" && mv -f "$kf.$$" "$kf"; } 2>/dev/null ||
    rm -f "$kf.$$" 2>/dev/null
}
# Whether pgrep finds an older keeper of this server. Not pid order: our own
# command substitution's subshell has our command line, and may get a lower pid.
older() {
  for p in $(pgrep -f "[a]gy-keeper $re $h $pid " 2>/dev/null); do
    [ "$p" != "$$" ] && ident "$p" || continue
    set -- $id
    case $2 in ''|*[!0-9]*) continue ;; esac
    if [ "$2" -lt "$kst" ] || { [ "$2" = "$kst" ] && [ "$p" -lt "$$" ]; }; then
      return 0
    fi
  done
  return 1
}
stop() {
  kill -TERM "$pid" 2>/dev/null
  i=0
  while alive && [ "$i" -lt ${SERVER_STOP_GRACE_SEC} ]; do
    sleep 1
    i=$((i + 1))
  done
  if alive; then
    [ "$pg" != "$pid" ] || kill -KILL "-$pid" 2>/dev/null
    kill -KILL "$pid" 2>/dev/null
  fi
}
ident "$pid" || exit 0
sid=$id
ident $$ || exit 0
kid="$h $id $pid" kst=\${id#* }
while alive; do
  s=
  { IFS= read -r s <"$d.stop"; } 2>/dev/null
  if [ "$s" = "$me" ]; then
    stop
    break
  fi
  j= l=
  { while IFS= read -r l; do j=$j$l; done <"$d"; } 2>/dev/null
  j=$j$l
  case $j in
    *'"pid"'*)
      p=\${j#*'"pid"'}
      p=\${p#"\${p%%[!: ]*}"}
      p=\${p%%[!0-9]*}
      if [ "$p" = "$pid" ]; then
        armed=1
      elif [ -n "$p" ] && [ -n "$armed" ]; then
        stop
        # On its way out, the server removed the discovery file: another's.
        [ -e "$d" ] ||
          { printf '%s' "$j" >"$d.$$" && mv -f "$d.$$" "$d"; } 2>/dev/null
        break
      fi
      ;;
  esac
  if [ -z "$armed" ]; then
    # Not up after the start timeout: the Hub that waited for it is gone.
    if [ "$w" -gt "$start" ]; then
      stop
      break
    fi
  else
    k=
    { IFS= read -r k <"$kf"; } 2>/dev/null
    if [ "$k" != "$kid" ]; then
      other "$k" && exit 0
      if [ "$r" -ge "$lease" ]; then
        r=0
        record
        # Still unrecorded (e.g. a full home): the oldest keeper stays.
        k=
        { IFS= read -r k <"$kf"; } 2>/dev/null
        if [ "$k" != "$kid" ] && older; then
          exit 0
        fi
      fi
    fi
    if [ "$t" -ge "$lease" ]; then
      n=$((n + 1))
      t=0
      { printf '%s %s v1\\n' "$me" "$n" >"$d.lease.$$" && mv -f "$d.lease.$$" "$d.lease"; } 2>/dev/null ||
        rm -f "$d.lease.$$" 2>/dev/null
    fi
  fi
  sleep "$tick" 2>/dev/null
  t=$((t + tick)) w=$((w + tick)) r=$((r + tick))
done
for f in "$d.lease" "$d.host" "$d.stop"; do
  s=
  { IFS= read -r s <"$f"; } 2>/dev/null
  case $s in "$me"|"$me "*) rm -f "$f" 2>/dev/null ;; esac
done
k=
{ IFS= read -r k <"$kf"; } 2>/dev/null
[ "$k" != "$kid" ] || rm -f "$kf" 2>/dev/null
rm -f "$d.lease.$$" "$kf.$$" "$d.$$" 2>/dev/null
`;
/** An LS log bigger than this moves to `<log>.1` before a start. */
exports.LOG_ROTATE_BYTES = 50 * 1024 * 1024;
/** Quotes `s` as one POSIX shell word; throws on NUL, which none can hold. */
function shQuote(s) {
    if (s.includes('\0')) {
        throw new Error('shQuote: value contains a NUL character');
    }
    return `'${s.replace(/'/g, "'\\''")}'`;
}
const NAME_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;
const DISCOVERY_FILE_PATTERN = /^ls_[a-f0-9]{16}\.json$/;
// Printable ASCII without spaces; the scheme rules out a leading '-'.
const HTTPS_URL_PATTERN = /^https:\/\/[!-~]+$/;
const INSECURE_URL_PATTERN = /^(?:http|file):\/\/[!-~]+$/;
function hasControlChar(s) {
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        if (c < 0x20 || c === 0x7f) {
            return true;
        }
    }
    return false;
}
function checkName(what, value) {
    if (typeof value !== 'string' ||
        !NAME_PATTERN.test(value) ||
        /^\.+$/.test(value)) {
        throw new Error(`buildBootstrapScript: invalid ${what}: ${String(value)}`);
    }
}
function checkSeconds(what, value, defaultValue, max) {
    const v = value ?? defaultValue;
    if (!Number.isInteger(v) || v < 1 || v > max) {
        throw new Error(`buildBootstrapScript: invalid ${what}: ${String(value)}`);
    }
    return v;
}
function checkArtifactUrl(arch, url, allowInsecure) {
    const u = url ?? '';
    if (u &&
        !HTTPS_URL_PATTERN.test(u) &&
        !(allowInsecure && INSECURE_URL_PATTERN.test(u))) {
        throw new Error(`buildBootstrapScript: invalid ${arch} artifact URL (https:// required)`);
    }
    return u;
}
/** Linux PATH_MAX. */
const MAX_SERVER_PATH = 4096;
function checkServerPath(serverPath) {
    if (serverPath === undefined) {
        return '';
    }
    if (typeof serverPath !== 'string' ||
        !serverPath.startsWith('/') ||
        serverPath.length > MAX_SERVER_PATH ||
        hasControlChar(serverPath)) {
        throw new Error('buildBootstrapScript: invalid serverPath (an absolute path is required)');
    }
    return serverPath;
}
/** What orbit_safe leaves of a host name, as OTHER_HOST reports it. */
const HOST_PATTERN = /^[A-Za-z0-9._/@+:,~-]{1,255}$/;
/** p.displace, checked: only on a full connect, with valid values. */
function checkDisplace(p) {
    const d = p.displace;
    if (d === undefined) {
        return undefined;
    }
    if (p.attachOnly === true) {
        throw new Error(`buildBootstrapScript: ${d.kind} needs a full connect`);
    }
    if (d.kind === 'replace') {
        checkName('replace version', d.server.version);
    }
    else if (typeof d.server.host !== 'string' ||
        !HOST_PATTERN.test(d.server.host)) {
        throw new Error('buildBootstrapScript: invalid takeOver host');
    }
    const { pid } = d.server;
    if (!Number.isInteger(pid) || pid < 1 || pid > 0x7fffffff) {
        throw new Error(`buildBootstrapScript: invalid ${d.kind} pid: ${String(pid)}`);
    }
    return d;
}
/** A Go flag's value (`--n v`, `-n=v`, ...; the last one wins, as in Go). */
function flagValue(args, name) {
    let value;
    for (let i = 0; i < args.length; i++) {
        for (const prefix of [`--${name}`, `-${name}`]) {
            if (args[i] === prefix && i + 1 < args.length) {
                value = args[i + 1];
            }
            else if (args[i].startsWith(`${prefix}=`)) {
                value = args[i].slice(prefix.length + 1);
            }
        }
    }
    return value;
}
/** `args` without any of a Go flag's occurrences (as flagValue reads them). */
function withoutFlag(args, name) {
    const out = [];
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === `--${name}` || arg === `-${name}`) {
            i++; // Its value.
        }
        else if (!arg.startsWith(`--${name}=`) && !arg.startsWith(`-${name}=`)) {
            out.push(arg);
        }
    }
    return out;
}
function checkLsArgs(p) {
    if (!Array.isArray(p.lsArgs)) {
        throw new Error('buildBootstrapScript: lsArgs must be an array');
    }
    for (const arg of p.lsArgs) {
        if (typeof arg !== 'string' || hasControlChar(arg)) {
            throw new Error('buildBootstrapScript: lsArgs must be strings without control characters');
        }
    }
    // The script finds the LS through these; a mismatch would never attach.
    const ideVersion = flagValue(p.lsArgs, 'override_ide_version');
    if (ideVersion !== undefined && ideVersion !== p.version) {
        throw new Error('buildBootstrapScript: --override_ide_version must equal version');
    }
    const appDataDir = flagValue(p.lsArgs, 'app_data_dir');
    if (appDataDir !== undefined && appDataDir !== p.appDataDir) {
        throw new Error('buildBootstrapScript: --app_data_dir must equal appDataDir');
    }
    const workspaceId = flagValue(p.lsArgs, 'workspace_id');
    if (workspaceId !== undefined &&
        (0, bootstrapProtocol_1.discoveryFileNameFor)(workspaceId) !== p.discoveryFileName) {
        throw new Error('buildBootstrapScript: discoveryFileName does not match --workspace_id');
    }
}
/**
 * Tag for shell source: raw text (`\n` reaches the shell as is), and `\${`
 * for a shell `${`. Values go in verbatim: callers must quote them.
 */
function sh(strings, ...values) {
    let out = '';
    for (const [i, chunk] of strings.raw.entries()) {
        out += chunk.replace(/\\\$\{/g, () => '${');
        if (i < values.length) {
            out += values[i];
        }
    }
    return out;
}
/**
 * Validates every input (throws) and shQuote()s every value. CSRF tokens
 * appear only in READY; OPEN_URL lines and LS_START_FAILED text mask them.
 */
function buildBootstrapScript(p) {
    if (typeof p.marker !== 'string' || !bootstrapProtocol_1.MARKER_PATTERN.test(p.marker)) {
        throw new Error('buildBootstrapScript: invalid marker');
    }
    checkName('version', p.version);
    checkName('appDataDir', p.appDataDir);
    if (typeof p.discoveryFileName !== 'string' ||
        !DISCOVERY_FILE_PATTERN.test(p.discoveryFileName)) {
        throw new Error('buildBootstrapScript: invalid discoveryFileName');
    }
    const overrides = p.testOverrides ?? {};
    const allowInsecure = overrides.allowInsecureArtifactUrls === true;
    const urlX64 = checkArtifactUrl('x64', p.artifacts?.x64?.url, allowInsecure);
    const urlArm64 = checkArtifactUrl('arm64', p.artifacts?.arm64?.url, allowInsecure);
    checkLsArgs(p);
    const serverPath = checkServerPath(p.serverPath);
    const displace = checkDisplace(p);
    const replace = displace?.kind === 'replace' ? displace.server : undefined;
    const takeOver = displace?.kind === 'takeOver' ? displace.server : undefined;
    const leaseSec = checkSeconds('leaseSec', overrides.leaseSec, SHARED_HOME_LEASE_SEC, SHARED_HOME_LEASE_SEC);
    const takeOverSec = checkSeconds('takeOverSec', overrides.takeOverSec, SHARED_HOME_TAKE_OVER_SEC, SHARED_HOME_TAKE_OVER_SEC);
    const lockTimeout = checkSeconds('lockTimeoutSec', p.lockTimeoutSec, DEFAULT_LOCK_TIMEOUT_SEC, MAX_LOCK_TIMEOUT_SEC);
    const startTimeout = checkSeconds('startTimeoutSec', p.startTimeoutSec, DEFAULT_START_TIMEOUT_SEC, MAX_START_TIMEOUT_SEC);
    const heartbeat = checkSeconds('heartbeatSec', p.heartbeatSec, DEFAULT_HEARTBEAT_SEC, MAX_HEARTBEAT_SEC);
    const tick = checkSeconds('tickSec', overrides.tickSec, DEFAULT_TICK_SEC, MAX_TICK_SEC);
    const envTimeout = checkSeconds('loginEnvTimeoutSec', overrides.loginEnvTimeoutSec, loginShellPolicy_1.LOGIN_SHELL_ENV_WAIT_SEC, loginShellPolicy_1.LOGIN_SHELL_ENV_WAIT_SEC);
    const token = flagValue(p.lsArgs, 'csrf_token') ?? '';
    const workspaceId = flagValue(p.lsArgs, 'workspace_id') ?? '';
    // The token goes in separately (orbit_exec_ls).
    const lsArgs = withoutFlag(p.lsArgs, 'csrf_token')
        .map((a) => ` \\\n    ${shQuote(a)}`)
        .join('');
    const header = sh `#!/bin/sh
set +aCefmvx
# Undoes a login environment's options (bash as sh imports SHELLOPTS; xtrace
# would print the token). orbit_main runs last: sh -s has read it all by then.

orbit_main() {
  orbit_marker=${shQuote(p.marker)}
  orbit_version=${shQuote(p.version)}
  orbit_appdir=${shQuote(p.appDataDir)}
  orbit_discname=${shQuote(p.discoveryFileName)}
  orbit_wsid=${shQuote(workspaceId)}
  orbit_rootname=${shQuote(types_1.REMOTE_INSTALL_ROOT)}
  orbit_url_x64=${shQuote(urlX64)}
  orbit_url_arm64=${shQuote(urlArm64)}
  orbit_serverpath=${shQuote(serverPath)}
  orbit_attach_only=${p.attachOnly === true ? '1' : '0'}
  orbit_rep_ver=${shQuote(replace?.version ?? '')}
  orbit_rep_pid=${replace ? String(replace.pid) : "''"}
  orbit_to_host=${shQuote(takeOver?.host ?? '')}
  orbit_to_pid=${takeOver ? String(takeOver.pid) : "''"}
  orbit_lease_sec=${String(leaseSec)}
  orbit_stale=${String(SHARED_HOME_STALE_SEC)}
  orbit_to_wait=${String(takeOverSec)}
  orbit_ktick=${String(Math.min(KEEPER_TICK_SEC, leaseSec))}
  orbit_keeper_sh=${shQuote(exports.KEEPER)}
  orbit_tok=${shQuote(token)}
  orbit_lock_timeout=${String(lockTimeout)}
  orbit_upload_timeout=${String(types_1.REMOTE_UPLOAD_TIMEOUT_SEC)}
  orbit_start_timeout=${String(startTimeout)}
  orbit_hb=${String(heartbeat)}
  orbit_tick=${String(tick)}
  orbit_env_timeout=${String(envTimeout)}
  orbit_rotate_bytes=${String(exports.LOG_ROTATE_BYTES)}
  orbit_binchk=${overrides.skipServerBinaryCheck === true ? '0' : '1'}
  orbit_run
}

# Its stdio must not hold the SSH channel open. Its argv, which ps shows to
# every user of the host, has no token: an LS that reads
# ORBIT_SERVER_CSRF_TOKEN gets it in its environment, which only the user
# and root can read; an older one as --csrf_token (orbit_token_via, README).
# The former also keeps it out of its start page (GET /), which anyone on the
# host can load: the Hub opens the page with a one-time token instead (#t=).
orbit_exec_ls() {
  set --${lsArgs}
  unset ORBIT_SERVER_CSRF_TOKEN AGY_REQUIRE_AUTHENTICATED_UI_BOOTSTRAP \
    ORBIT_ENABLE_CREDENTIAL_IMPORT
  case $orbit_tokvia in
    env)
      # Credential import works only on such a server (the LS checks).
      ORBIT_SERVER_CSRF_TOKEN=$orbit_tok
      AGY_REQUIRE_AUTHENTICATED_UI_BOOTSTRAP=1
      ORBIT_ENABLE_CREDENTIAL_IMPORT=1
      export ORBIT_SERVER_CSRF_TOKEN AGY_REQUIRE_AUTHENTICATED_UI_BOOTSTRAP \
        ORBIT_ENABLE_CREDENTIAL_IMPORT
      ;;
    argv) set -- "$@" --csrf_token "$orbit_tok" ;;
  esac
  exec \${orbit_ss:+"$orbit_ss"} \${orbit_nh:+"$orbit_nh"} "$orbit_bin" "$@" \
    </dev/null >>"$orbit_log" 2>&1
}
`;
    return header + SCRIPT_BODY;
}
const SCRIPT_BODY = sh `
orbit_run() {
  # End a partial line the login shell printed.
  printf '\n'
  set -u
  orbit_nl='
'
  orbit_cr=$(printf '\r')
  orbit_tmpf=
  orbit_bgpid=
  orbit_envpg=
  orbit_lockdir=
  orbit_brk=
  orbit_stopnote=
  orbit_json=
  orbit_dpid=
  orbit_dver=
  orbit_dtok=
  orbit_ss=
  orbit_nh=
  orbit_tokvia=none
  orbit_uiboot=
  orbit_tailfrom='-n 0'
  orbit_host=$(uname -n 2>/dev/null) || orbit_host=
  trap orbit_cleanup EXIT
  # Signals (SIGPIPE: the Hub is gone) exit through the EXIT trap's cleanup.
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 141' PIPE
  trap 'exit 143' TERM
  orbit_umask0=$(umask)
  umask 077
  if sleep 0.01 2>/dev/null; then
    orbit_nap_s=0.2
    orbit_naps=5
  else
    orbit_nap_s=1
    orbit_naps=1
  fi
  orbit_emit STATUS checking
  orbit_probe
  orbit_paths
  orbit_check_paths
  # A replace decides under the lock (orbit_attach_or_start).
  if [ -z "$orbit_rep_pid" ] && orbit_read_disc && orbit_is_ls_pid "$orbit_dpid"; then
    # Installs nothing, so no lock.
    orbit_attached
  elif [ "$orbit_attach_only" = 1 ]; then
    # A connect from elsewhere may be starting one, e.g. replacing the server
    # this session served: wait while it holds the install lock.
    orbit_await_unlocked
    if ! { orbit_read_disc_settled && orbit_is_ls_pid "$orbit_dpid"; }; then
      # Another pool machine sharing this home may run it (its lease is
      # live, or an older Hub left no lease): say where, not that it stopped.
      orbit_check_other_host unlocked
      orbit_fail LS_STOPPED 'no server is running'
    fi
    orbit_attached
  else
    orbit_check_other_host unlocked
    mkdir -p "$orbit_root/bin" "$orbit_datadir" 2>/dev/null ||
      orbit_fail INSTALL_FAILED "cannot create $orbit_root"
    chmod 700 "$orbit_root" 2>/dev/null
    # Attach-or-start under the lock too: concurrent connects start one LS.
    orbit_lock
    orbit_attach_or_start
    orbit_unlock
  fi
  orbit_emit FEATURES "\${orbit_uiboot:+ui-bootstrap}"
  orbit_emit READY "$orbit_json"
  orbit_stream && orbit_emit SERVER_GONE ''
}

orbit_emit() {
  orbit_p=$2
  case $orbit_p in
    *"$orbit_nl"*|*"$orbit_cr"*) orbit_p=$(printf '%s' "$orbit_p" | tr '\r\n' '  ') ;;
  esac
  printf '%s %s %s\n' "$orbit_marker" "$1" "$orbit_p"
}

orbit_fail() {
  orbit_emit ERROR "code=$1 $2"
  exit 1
}

orbit_cleanup() {
  if [ -n "$orbit_bgpid" ]; then
    kill "$orbit_bgpid" 2>/dev/null
  fi
  if [ -n "$orbit_envpg" ]; then
    kill -KILL "-$orbit_envpg" 2>/dev/null
    # tcsh puts its background jobs in groups of their own.
    pkill -KILL -s "$orbit_envpg" 2>/dev/null
  fi
  if [ -n "$orbit_tmpf" ]; then
    rm -f "$orbit_tmpf" 2>/dev/null
  fi
  if [ -n "$orbit_brk" ]; then
    rmdir "$orbit_brk" 2>/dev/null
  fi
  orbit_withdraw_stop
  orbit_unlock
}

orbit_nap() {
  sleep "$orbit_nap_s" 2>/dev/null || sleep 1
}

# Keep-alive; a failed write (SIGPIPE may be ignored) means the Hub is gone.
orbit_beat() {
  printf '\n' 2>/dev/null || exit 141
}

# orbit_beating CMD...: runs CMD with keep-alives; sets orbit_rc to its status.
orbit_beating() {
  "$@" </dev/null >/dev/null 2>&1 &
  orbit_bgpid=$!
  orbit_i=0
  while kill -0 "$orbit_bgpid" 2>/dev/null; do
    orbit_nap
    orbit_i=$((orbit_i + 1))
    if [ "$orbit_i" -ge $((orbit_hb * orbit_naps)) ]; then
      orbit_i=0
      orbit_beat
    fi
  done
  wait "$orbit_bgpid"
  orbit_rc=$?
  orbit_bgpid=
}

# Sets orbit_s to $1 with unusual characters replaced by _.
orbit_safe() {
  case $1 in
    *[!A-Za-z0-9._/@+:,~-]*)
      orbit_s=$(printf '%s' "$1" | LC_ALL=C tr -c 'A-Za-z0-9._/@+:,~-' '_') ;;
    *) orbit_s=$1 ;;
  esac
}

# Sets orbit_r to $1 with both CSRF tokens (ours, the server's) masked.
orbit_redact() {
  orbit_r=$1
  orbit_redact1 "$orbit_tok"
  orbit_redact1 "$orbit_dtok"
}

orbit_redact1() {
  [ -n "$1" ] || return 0
  orbit_rest=$orbit_r
  orbit_r=
  while :; do
    case $orbit_rest in
      *"$1"*)
        orbit_r=$orbit_r\${orbit_rest%%"$1"*}'<redacted>'
        orbit_rest=\${orbit_rest#*"$1"}
        ;;
      *) break ;;
    esac
  done
  orbit_r=$orbit_r$orbit_rest
}

# Refuses hosts the LS can't run on, and those without awk (for sign-in URLs).
orbit_probe() {
  orbit_os=$(uname -s 2>/dev/null) || orbit_os=
  orbit_march=$(uname -m 2>/dev/null) || orbit_march=
  orbit_safe "\${orbit_os:-unknown}"
  orbit_p_os=$orbit_s
  orbit_safe "\${orbit_march:-unknown}"
  orbit_p_arch=$orbit_s
  [ "$orbit_os" = Linux ] ||
    orbit_fail UNSUPPORTED_HOST "unsupported operating system: $orbit_p_os (Linux is required)"
  case $orbit_march in
    x86_64|amd64) orbit_arch=x64 ;;
    aarch64|arm64) orbit_arch=arm64 ;;
    *) orbit_fail UNSUPPORTED_HOST "unsupported CPU architecture: $orbit_p_arch (x86_64 or aarch64 is required)" ;;
  esac
  orbit_lb=$(getconf LONG_BIT 2>/dev/null) || orbit_lb=
  [ "$orbit_lb" != 32 ] ||
    orbit_fail UNSUPPORTED_HOST "32-bit userland on $orbit_p_arch is not supported"
  orbit_libc
  command -v awk >/dev/null 2>&1 ||
    orbit_fail UNSUPPORTED_HOST 'awk is required'
}

# Needs glibc 2.26 or newer, not musl; carries on when it can't tell.
orbit_libc() {
  orbit_g=$(getconf GNU_LIBC_VERSION 2>/dev/null) || orbit_g=
  case $orbit_g in
    'glibc '*) orbit_g=\${orbit_g#glibc } ;;
    *)
      orbit_g=$(ldd --version 2>&1 </dev/null | head -n 1)
      case $orbit_g in
        *musl*) orbit_fail UNSUPPORTED_HOST 'musl libc is not supported (glibc 2.26 or newer is required)' ;;
        *GLIBC*|*'GNU libc'*|*'GNU C Library'*) orbit_g=\${orbit_g##* } ;;
        *) return 0 ;;
      esac
      ;;
  esac
  case $orbit_g in
    [0-9]*.[0-9]*) ;;
    *) return 0 ;;
  esac
  orbit_gmaj=\${orbit_g%%.*}
  orbit_gmin=\${orbit_g#*.}
  orbit_gmin=\${orbit_gmin%%[!0-9]*}
  case $orbit_gmaj in *[!0-9]*) return 0 ;; esac
  if [ "$orbit_gmaj" -lt 2 ] || { [ "$orbit_gmaj" -eq 2 ] && [ "$orbit_gmin" -lt 26 ]; }; then
    orbit_safe "$orbit_g"
    orbit_fail UNSUPPORTED_HOST "glibc $orbit_s is too old (2.26 or newer is required)"
  fi
  return 0
}

orbit_paths() {
  case \${HOME:-} in
    /*) ;;
    *) orbit_fail INSTALL_FAILED 'HOME is not set to an absolute path' ;;
  esac
  orbit_root=$HOME/$orbit_rootname
  orbit_bindir=$orbit_root/bin/$orbit_version-$orbit_arch
  orbit_bin=$orbit_bindir/language_server
  orbit_datadir=$orbit_root/data
  orbit_log=$orbit_datadir/ls-$orbit_version.log
  orbit_daemon=$HOME/.beacon/$orbit_appdir/daemon
  orbit_disc=$orbit_daemon/$orbit_discname
  orbit_disc_re=
  if [ "$orbit_arch" = arm64 ]; then
    orbit_url=$orbit_url_arm64
  else
    orbit_url=$orbit_url_x64
  fi
  [ -z "$orbit_serverpath" ] || orbit_bin=$orbit_serverpath
}

# Other users must not swap our binary or plant a server: what exists must
# be ours (-O follows symlinks). A server path is the user's own choice.
orbit_check_paths() {
  set -- "$orbit_root" "$orbit_root/bin" "$orbit_datadir" "$orbit_daemon" "$orbit_disc"
  [ -n "$orbit_serverpath" ] || set -- "$@" "$orbit_bindir" "$orbit_bin"
  for orbit_f do
    [ -e "$orbit_f" ] || continue
    [ -O "$orbit_f" ] ||
      orbit_fail INSTALL_FAILED "$orbit_f is not owned by you"
  done
}

# mkdir lock; its pid file names the holder (orbit_holder). A gone holder of
# this host is taken over; others are waited for (can't check other hosts).
orbit_lock() {
  orbit_ld=$orbit_root/install.lock.d
  orbit_waited=0
  until mkdir "$orbit_ld" 2>/dev/null; do
    if [ ! -d "$orbit_ld" ]; then
      # The holder just left, or we can't create it.
      mkdir "$orbit_ld" 2>/dev/null && break
      [ -d "$orbit_ld" ] ||
        orbit_fail INSTALL_FAILED "cannot create $orbit_ld"
    fi
    orbit_o=
    { IFS= read -r orbit_o <"$orbit_ld/pid"; } 2>/dev/null
    # Holder gone: one waiter at a time (break) removes the lock, only if it
    # still names that holder; a killed breaker leaves it to the timeout.
    if orbit_holder_gone "$orbit_o" && mkdir "$orbit_ld/break" 2>/dev/null; then
      orbit_brk=$orbit_ld/break
      orbit_o2=
      { IFS= read -r orbit_o2 <"$orbit_ld/pid"; } 2>/dev/null
      if [ "$orbit_o2" = "$orbit_o" ]; then
        rm -rf "$orbit_ld" 2>/dev/null
      else
        rmdir "$orbit_brk" 2>/dev/null
      fi
      orbit_brk=
      continue
    fi
    [ "$orbit_waited" -gt 0 ] || orbit_emit STATUS waiting
    [ "$orbit_waited" -lt "$orbit_lock_timeout" ] || orbit_lock_timed_out
    sleep 1
    orbit_waited=$((orbit_waited + 1))
    [ $((orbit_waited % orbit_hb)) -ne 0 ] || orbit_beat
  done
  orbit_lockdir=$orbit_ld
  orbit_holder $$
  { printf '%s\n' "$orbit_h" >"$orbit_ld/pid"; } 2>/dev/null
  return 0
}

# Names orbit_o's holder: its pid here, else its host (only it can check).
orbit_lock_timed_out() {
  orbit_record_age "$orbit_ld/pid"
  orbit_m='no connect is running'
  case $orbit_o in
    "$orbit_host "[0-9]*) orbit_w=\${orbit_o#"$orbit_host "}; orbit_w="pid \${orbit_w%% *}" ;;
    *' '[0-9]*)
      orbit_safe "\${orbit_o%% *}"
      orbit_w="host $orbit_s"
      orbit_m="$orbit_s is no longer connecting"
      ;;
    *) orbit_w='another process' ;;
  esac
  orbit_fail INSTALL_FAILED "timed out after $orbit_lock_timeout s waiting for another installation (held by $orbit_w$orbit_hage); delete $orbit_ld if $orbit_m"
}

# Sets orbit_h to "<host> <PID> <start time>": the start time (empty once PID
# is gone) tells PID from a later process with that pid, e.g. after a reboot.
# Sets orbit_pg to PID's process group.
orbit_holder() {
  orbit_h=
  { IFS= read -r orbit_h <"/proc/$1/stat"; } 2>/dev/null
  # Strip "pid (comm) " (comm may have spaces), then split the rest unquoted.
  orbit_h=\${orbit_h##*') '}
  set -- "$1" $orbit_h
  orbit_pg=\${4:-}
  orbit_h="$orbit_host $1 \${21:-}"
}

# Whether lock holder $1 (as orbit_holder names it) is gone from this host.
orbit_holder_gone() {
  case $1 in "$orbit_host "[0-9]*) ;; *) return 1 ;; esac
  orbit_lp=\${1#"$orbit_host "}
  orbit_holder "\${orbit_lp%% *}"
  [ "$orbit_h" != "$1" ]
}

orbit_unlock() {
  if [ -n "$orbit_lockdir" ]; then
    rm -rf "$orbit_lockdir" 2>/dev/null
    orbit_lockdir=
  fi
}

# $1 starts like a 64-bit little-endian ELF executable for orbit_arch.
orbit_elf_ok() {
  [ "$orbit_binchk" = 1 ] || return 0
  orbit_e=$(od -An -tu1 -N20 "$1" 2>/dev/null </dev/null) || return 1
  set -- $orbit_e
  [ "$#" -eq 20 ] && [ "$1.$2.$3.$4.$5.$6" = 127.69.76.70.2.1 ] || return 1
  case $orbit_arch in
    x64) [ "\${19}.\${20}" = 62.0 ] ;;
    arm64) [ "\${19}.\${20}" = 183.0 ] ;;
    *) return 1 ;;
  esac
}

orbit_bin_ok() {
  [ -f "$orbit_bin" ] && [ -x "$orbit_bin" ] && orbit_elf_ok "$orbit_bin"
}

# Fails before a download where nothing can run (noexec): not every test -x
# sees that, so this runs a tiny script.
orbit_check_exec() {
  orbit_tmpf=$orbit_bindir/.exec-test.$$
  if printf '#!/bin/sh\nexit 0\n' 2>/dev/null >"$orbit_tmpf"; then
    chmod 755 "$orbit_tmpf" 2>/dev/null
    "$orbit_tmpf" </dev/null >/dev/null 2>&1
    orbit_rc=$?
    rm -f "$orbit_tmpf" 2>/dev/null
    [ "$orbit_rc" -ne 126 ] ||
      orbit_fail INSTALL_FAILED "cannot run programs from $orbit_bindir (is it on a noexec mount?)"
  fi
  orbit_tmpf=
}

# Removes exec tests, and .partial.<pid> downloads whose pid is gone.
orbit_clean_partials() {
  for orbit_f in "$orbit_bindir"/.partial.* "$orbit_bindir"/.exec-test.*; do
    [ -e "$orbit_f" ] || continue
    case $orbit_f in
      */.partial.*)
        orbit_op=\${orbit_f##*.}
        case $orbit_op in
          ''|*[!0-9]*) ;;
          *) ! kill -0 "$orbit_op" 2>/dev/null || continue ;;
        esac
        ;;
    esac
    rm -f "$orbit_f" 2>/dev/null
  done
}

orbit_install() {
  orbit_clean_partials
  orbit_check_exec
  if [ -e "$orbit_bin" ] || [ -L "$orbit_bin" ]; then
    if [ -f "$orbit_bin" ] && orbit_elf_ok "$orbit_bin"; then
      [ -x "$orbit_bin" ] || chmod 755 "$orbit_bin" 2>/dev/null
      return 0
    fi
    rm -rf "$orbit_bin" 2>/dev/null
    orbit_emit STATUS 'invalid binary removed'
  fi
  [ -n "$orbit_url" ] ||
    orbit_fail INSTALL_FAILED "no download URL for linux-$orbit_arch"
  orbit_tmpf=$orbit_bindir/.partial.$$
  orbit_download || orbit_upload
  chmod 755 "$orbit_tmpf" 2>/dev/null && mv -f "$orbit_tmpf" "$orbit_bin" 2>/dev/null ||
    orbit_fail INSTALL_FAILED 'could not install the binary'
  orbit_tmpf=
  orbit_emit STATUS installed
  orbit_prune
}

# On failure, orbit_why says why. Timeouts: a stall must not hold the lock.
orbit_download() {
  orbit_emit STATUS downloading
  if command -v curl >/dev/null 2>&1; then
    orbit_dl=curl
    set -- -fsSL --connect-timeout 10 --speed-time 60 --speed-limit 1024
    case $orbit_url in
      https://*) set -- "$@" --proto =https --proto-redir =https ;;
    esac
    orbit_beating curl "$@" -o "$orbit_tmpf" "$orbit_url"
  elif command -v wget >/dev/null 2>&1; then
    orbit_dl=wget
    set -- -q -T 20 -t 2
    case $orbit_url in
      https://*)
        # A redirect could go to http:// (--https-only is for recursive
        # downloads); a wget that can't refuse it (busybox) isn't used.
        case $(wget --help 2>&1 </dev/null) in
          *--max-redirect*) set -- "$@" --max-redirect=0 ;;
          *) orbit_why='wget cannot enforce https (install curl)'; return 1 ;;
        esac
        ;;
    esac
    orbit_beating wget "$@" -O "$orbit_tmpf" "$orbit_url"
  else
    orbit_why='neither curl nor wget is installed'
    return 1
  fi
  orbit_why="$orbit_dl exit code $orbit_rc"
  [ "$orbit_rc" -eq 0 ] || return 1
  orbit_why="not a linux-$orbit_arch executable"
  orbit_elf_ok "$orbit_tmpf"
}

# NEED_UPLOAD, then the binary gzipped on stdin until EOF (gzip checks length
# and CRC; no data: the Hub can't). It holds the lock: fail after two
# keep-alives without data (sshd may take hours to notice a sleeping laptop).
orbit_upload() {
  command -v gzip >/dev/null 2>&1 ||
    orbit_fail INSTALL_FAILED "download failed: $orbit_why (an upload needs gzip)"
  orbit_emit NEED_UPLOAD "$orbit_arch $orbit_why"
  # A background job's stdin is /dev/null: pass ours on fd 4.
  exec 4<&0
  gzip -dc <&4 >"$orbit_tmpf" 2>/dev/null 4<&- &
  orbit_bgpid=$!
  exec 4<&-
  orbit_t=0
  orbit_idle=0
  orbit_sz0=
  while kill -0 "$orbit_bgpid" 2>/dev/null; do
    sleep 1
    orbit_t=$((orbit_t + 1))
    # Not only wc -c (POSIX): busybox's reads the whole file each time.
    orbit_sz=$(stat -c %s "$orbit_tmpf" 2>/dev/null </dev/null) ||
      orbit_sz=$({ wc -c <"$orbit_tmpf"; } 2>/dev/null) || orbit_sz=
    [ "$orbit_sz" = "$orbit_sz0" ] && orbit_idle=$((orbit_idle + 1)) || orbit_idle=0
    orbit_sz0=$orbit_sz
    [ "$orbit_idle" -lt $((2 * orbit_hb)) ] ||
      orbit_fail INSTALL_FAILED "upload failed: no data for $orbit_idle s"
    [ "$orbit_t" -lt "$orbit_upload_timeout" ] ||
      orbit_fail INSTALL_FAILED "upload failed: not done after $orbit_upload_timeout s"
    [ $((orbit_t % orbit_hb)) -ne 0 ] || orbit_beat
  done
  wait "$orbit_bgpid"
  orbit_rc=$?
  orbit_bgpid=
  [ -s "$orbit_tmpf" ] || orbit_fail INSTALL_FAILED "download failed: $orbit_why"
  [ "$orbit_rc" -eq 0 ] ||
    orbit_fail INSTALL_FAILED 'upload failed: incomplete or corrupt'
  orbit_elf_ok "$orbit_tmpf" ||
    orbit_fail INSTALL_FAILED "upload failed: not a linux-$orbit_arch executable"
}

# Keeps the two newest installs (another Hub may use one) and what a process
# runs; removes other versions, and logs of uninstalled ones. Nothing while
# another host runs a server (its processes are invisible here).
orbit_prune() {
  for orbit_f in "$HOME"/.beacon/*/daemon/ls_*.json; do
    [ -f "$orbit_f" ] || continue
    ! orbit_foreign "$orbit_f" || return 0
  done
  # procps ps cuts args at an exported COLUMNS even when piped.
  orbit_procs=$(unset COLUMNS; ps -eo args 2>/dev/null </dev/null) || return 0
  [ -n "$orbit_procs" ] || return 0
  set --
  for orbit_f in "$orbit_root"/bin/*/language_server; do
    orbit_n=\${orbit_f%/language_server}
    orbit_n=\${orbit_n##*/}
    case $orbit_n in .*|*[!A-Za-z0-9._-]*) continue ;; esac
    [ ! -f "$orbit_f" ] || set -- "$@" "$orbit_n"
  done
  [ "$#" -gt 0 ] || return 0
  orbit_new=$(cd "$orbit_root/bin" && ls -1dt -- "$@" 2>/dev/null </dev/null) ||
    return 0
  orbit_k1=\${orbit_new%%"$orbit_nl"*}
  orbit_new=\${orbit_new#*"$orbit_nl"}
  orbit_k2=\${orbit_new%%"$orbit_nl"*}
  for orbit_d in "$orbit_root"/bin/*; do
    [ -d "$orbit_d" ] || continue
    orbit_n=\${orbit_d##*/}
    case $orbit_n in .*|*[!A-Za-z0-9._-]*) continue ;; esac
    case $orbit_n in "$orbit_version-$orbit_arch"|"$orbit_k1"|"$orbit_k2") continue ;; esac
    case $orbit_procs in *"$orbit_d/"*) continue ;; esac
    rm -rf "$orbit_d" 2>/dev/null
  done
  for orbit_f in "$orbit_datadir"/ls-*.log "$orbit_datadir"/ls-*.log.*; do
    [ -f "$orbit_f" ] || continue
    orbit_lv=\${orbit_f##*/ls-}
    orbit_lv=\${orbit_lv%.log*}
    case $orbit_lv in ''|.*|*[!A-Za-z0-9._-]*) continue ;; esac
    [ -d "$orbit_root/bin/$orbit_lv-x64" ] || [ -d "$orbit_root/bin/$orbit_lv-arm64" ] ||
      rm -f "$orbit_f" 2>/dev/null
  done
  return 0
}

# orbit_jnum/orbit_jstr JSON KEY: set orbit_v to that field of the flat JSON.
orbit_jnum() {
  orbit_v=
  orbit_k="\"$2\""
  case $1 in *"$orbit_k"*) ;; *) return 1 ;; esac
  orbit_v=\${1#*"$orbit_k"}
  orbit_v=\${orbit_v#"\${orbit_v%%[!: ]*}"}
  orbit_v=\${orbit_v%%[!0-9]*}
  [ -n "$orbit_v" ]
}

orbit_jstr() {
  orbit_v=
  orbit_k="\"$2\""
  case $1 in *"$orbit_k"*) ;; *) return 1 ;; esac
  orbit_v=\${1#*"$orbit_k"}
  orbit_v=\${orbit_v#"\${orbit_v%%[!: ]*}"}
  case $orbit_v in '"'*) ;; *) orbit_v=; return 1 ;; esac
  orbit_v=\${orbit_v#?}
  orbit_v=\${orbit_v%%'"'*}
  return 0
}

# Sets orbit_json, orbit_dpid, orbit_dver, orbit_dtok. Fails on a file not ours, or
# partial (the LS doesn't write it atomically).
orbit_read_disc() {
  orbit_json=
  orbit_dpid=
  orbit_dver=
  orbit_dtok=
  [ -f "$orbit_disc" ] && [ -O "$orbit_disc" ] || return 1
  orbit_j=$({ tr -d '\r\n' <"$orbit_disc"; } 2>/dev/null) || return 1
  case $orbit_j in '{'*'}') ;; *) return 1 ;; esac
  case $orbit_j in *'"csrfToken"'*) ;; *) return 1 ;; esac
  orbit_jnum "$orbit_j" pid || return 1
  orbit_jp=$orbit_v
  orbit_jstr "$orbit_j" lsVersion || return 1
  orbit_jv=$orbit_v
  orbit_jstr "$orbit_j" csrfToken || orbit_v=
  orbit_json=$orbit_j
  orbit_dpid=$orbit_jp
  orbit_dver=$orbit_jv
  orbit_dtok=$orbit_v
  return 0
}

# PID runs a server with our --workspace_id and --app_data_dir, whatever its
# binary, so it isn't a reused pid, nor another app's server (insiders and
# stable share the install root, not the app data dir). 2: alive, but its
# command line can't be read (e.g. tr can't fork).
orbit_is_ls_pid() {
  case $1 in ''|*[!0-9]*) return 1 ;; esac
  kill -0 "$1" 2>/dev/null || return 1
  orbit_c=$({ tr '\000' ' ' <"/proc/$1/cmdline"; } 2>/dev/null) ||
    { kill -0 "$1" 2>/dev/null && return 2; return 1; }
  case $orbit_c in *" --workspace_id $orbit_wsid "*) ;; *) return 1 ;; esac
  case $orbit_c in *" --app_data_dir $orbit_appdir "*) return 0 ;; esac
  return 1
}

# SIGTERM (to its group under setsid), up to SERVER_STOP_GRACE_SEC to exit,
# then SIGKILL, to its process group too if it leads one. With "alone" (a
# server being replaced), SIGTERM goes to PID alone, as its Exit RPC would:
# the LS shuts down gracefully and stops its agents.
orbit_stop() {
  orbit_sp=$1
  [ "\${2:-}" = alone ] || [ -z "$orbit_ss" ] || orbit_sp=-$1
  kill -TERM "$orbit_sp" 2>/dev/null || kill -TERM "$1" 2>/dev/null || return 0
  orbit_i=0
  while kill -0 "$1" 2>/dev/null; do
    orbit_i=$((orbit_i + 1))
    if [ "$orbit_i" -gt $((${String(SERVER_STOP_GRACE_SEC)} * orbit_naps)) ]; then
      orbit_holder "$1"
      [ "$orbit_pg" != "$1" ] || kill -KILL "-$1" 2>/dev/null
      kill -KILL "$1" 2>/dev/null
      break
    fi
    orbit_nap
  done
  return 0
}

# orbit_read_disc, giving a server that is writing the file a moment.
orbit_read_disc_settled() {
  orbit_i=0
  until orbit_read_disc || [ ! -f "$orbit_disc" ]; do
    orbit_i=$((orbit_i + 1))
    [ "$orbit_i" -le $((2 * orbit_naps)) ] || return 1
    orbit_nap
  done
}

# orbit_foreign DISC: DISC.host (orbit_record_host) names another host, and DISC
# still holds its pid. Sets orbit_ohost and orbit_opid.
orbit_foreign() {
  [ -n "$orbit_host" ] || return 1
  orbit_o=
  { IFS= read -r orbit_o <"$1.host"; } 2>/dev/null
  orbit_ohost=\${orbit_o% *}
  orbit_opid=\${orbit_o##* }
  [ -n "$orbit_ohost" ] && [ "$orbit_ohost" != "$orbit_o" ] &&
    [ "$orbit_ohost" != "$orbit_host" ] || return 1
  orbit_j=$({ tr -d '\r\n' <"$1"; } 2>/dev/null) || return 1
  orbit_jnum "$orbit_j" pid && [ "$orbit_v" = "$orbit_opid" ]
}

# Notes "<host> <PID>" next to the discovery file (one server per app data
# dir) for hosts sharing this home (NFS), which can't see our processes.
orbit_record_host() {
  [ -n "$orbit_host" ] || return 0
  orbit_nn=
  { IFS= read -r orbit_nn <"$orbit_disc.host"; } 2>/dev/null
  [ "$orbit_nn" != "$orbit_host $1" ] || return 0
  { printf '%s %s\n' "$orbit_host" "$1" >"$orbit_disc.host.$$" &&
    mv -f "$orbit_disc.host.$$" "$orbit_disc.host"; } 2>/dev/null
  return 0
}

# Another host's server is invisible here, and a second one would take over
# its discovery file. Its keeper's lease (orbit_lease_state) says whether it
# still runs. $1: unlocked (look only), locked (take over a server whose
# lease is stale, or the one the Hub asked for), or strict (refuse any).
orbit_check_other_host() {
  orbit_foreign "$orbit_disc" || return 0
  orbit_lease_state
  if [ "$1" != strict ] && { [ "$orbit_lstate" = stale ] || orbit_take_over_asked; }; then
    [ "$1" = locked ] || return 0
    orbit_take_over
    return 0
  fi
  orbit_other_host_fail
}

orbit_take_over_asked() {
  [ -n "$orbit_to_pid" ] && [ "$orbit_ohost" = "$orbit_to_host" ] &&
    [ "$orbit_opid" = "$orbit_to_pid" ]
}

# Sets orbit_lstate for the server orbit_foreign found: live while its keeper
# renews DISC.lease, stale once that's orbit_stale s old by this host's
# clock, unknown without one for that server (an older Hub started it).
orbit_lease_state() {
  orbit_lstate=unknown
  orbit_lease=
  { IFS= read -r orbit_lease <"$orbit_disc.lease"; } 2>/dev/null
  case $orbit_lease in "$orbit_ohost $orbit_opid "*) ;; *) return 0 ;; esac
  orbit_lstate=live
  orbit_age "$orbit_disc.lease" || return 0
  [ "$orbit_a" -lt "$orbit_stale" ] || orbit_lstate=stale
}

# Under the lock, takes the server's notes over from the other host, so
# ours starts: once its lease didn't change for orbit_lease_sec + 5 s (clocks
# can differ between hosts), or, if the Hub asked, once its keeper stopped
# it (DISC.stop) or, with no keeper (unknown), at once: the user confirmed.
orbit_take_over() {
  if [ "$orbit_lstate" = stale ]; then
    orbit_emit STATUS 'checking other host'
    orbit_wait_lease_gone
  fi
  orbit_emit STATUS 'taking over'
  if [ "$orbit_lstate" = live ]; then
    # Noted first: a signal right after the write still withdraws it.
    orbit_stopnote="$orbit_ohost $orbit_opid"
    { printf '%s %s\n' "$orbit_ohost" "$orbit_opid" >"$orbit_disc.stop.$$" &&
      mv -f "$orbit_disc.stop.$$" "$orbit_disc.stop"; } 2>/dev/null ||
      orbit_fail INSTALL_FAILED "cannot write $orbit_disc.stop"
    orbit_wait_lease_gone
    orbit_stopnote=
  fi
  rm -f "$orbit_disc.host" "$orbit_disc.lease" "$orbit_disc.stop" \
    "$orbit_disc.keeper" 2>/dev/null
}

# Waits until no note names that server: its keeper removes them once the
# server's pid is gone, which can be well after the server deleted its
# discovery file (as it starts shutting down). Or until its lease doesn't
# change for orbit_lease_sec + 5 s: no keeper renews it. A stale lease that is
# renewed makes it live: only the Hub's request (the user's) goes on then,
# to ask its keeper.
orbit_wait_lease_gone() {
  orbit_l0=$orbit_lease
  orbit_same=0
  orbit_w=0
  while orbit_notes_name_other; do
    orbit_l=
    { IFS= read -r orbit_l <"$orbit_disc.lease"; } 2>/dev/null
    # A lease that vanished (its keeper cleaning up) isn't a renewal.
    if [ -z "$orbit_l" ] || [ "$orbit_l" = "$orbit_l0" ]; then
      orbit_same=$((orbit_same + 1))
      [ "$orbit_same" -le $((orbit_lease_sec + 5)) ] || return 0
    elif [ "$orbit_lstate" = stale ]; then
      orbit_lstate=live
      orbit_take_over_asked || orbit_other_host_fail
      return 0
    else
      orbit_same=0
      orbit_l0=$orbit_l
    fi
    if [ "$orbit_w" -ge "$orbit_to_wait" ]; then
      # Told it didn't stop, the user expects it to keep running.
      orbit_withdraw_stop
      orbit_safe "$orbit_ohost"
      orbit_fail SHARED_HOME_UNSUPPORTED "the Orbit server on host $orbit_s (pid $orbit_opid) did not stop within $orbit_to_wait s"
    fi
    sleep 1
    orbit_w=$((orbit_w + 1))
    [ $((orbit_w % orbit_hb)) -ne 0 ] || orbit_beat
  done
}

# Whether .host or .lease still names the server orbit_foreign found.
orbit_notes_name_other() {
  orbit_nn=
  { IFS= read -r orbit_nn <"$orbit_disc.host"; } 2>/dev/null
  [ "$orbit_nn" != "$orbit_ohost $orbit_opid" ] || return 0
  orbit_nn=
  { IFS= read -r orbit_nn <"$orbit_disc.lease"; } 2>/dev/null
  case $orbit_nn in "$orbit_ohost $orbit_opid "*) return 0 ;; esac
  return 1
}

# Withdraws orbit_take_over's request that the other host's keeper stop its
# server, if no one is waiting for it any more (a timeout, or the Hub left).
orbit_withdraw_stop() {
  [ -n "$orbit_stopnote" ] || return 0
  rm -f "$orbit_disc.stop.$$" 2>/dev/null
  orbit_nn=
  { IFS= read -r orbit_nn <"$orbit_disc.stop"; } 2>/dev/null
  [ "$orbit_nn" != "$orbit_stopnote" ] || rm -f "$orbit_disc.stop" 2>/dev/null
  orbit_stopnote=
}

# OTHER_HOST <live|unknown> <pid> <its host> <this host>, then the error.
orbit_other_host_fail() {
  orbit_safe "\${orbit_host:--}"
  orbit_me=$orbit_s
  orbit_safe "$orbit_ohost"
  orbit_record_age "$orbit_disc.host"
  orbit_emit OTHER_HOST "$orbit_lstate $orbit_opid $orbit_s $orbit_me"
  orbit_fail SHARED_HOME_UNSUPPORTED "the Orbit server for this home directory runs on host $orbit_s (pid $orbit_opid$orbit_hage)"
}

# Sets orbit_a to $1's age in seconds by this host's clock, if it can tell.
orbit_age() {
  orbit_hmt=$(stat -c %Y "$1" 2>/dev/null </dev/null) || return 1
  orbit_hnow=$(date +%s 2>/dev/null </dev/null) || return 1
  case $orbit_hmt in ''|*[!0-9]*) return 1 ;; esac
  case $orbit_hnow in ''|*[!0-9]*) return 1 ;; esac
  orbit_a=$((orbit_hnow - orbit_hmt))
}

# Sets orbit_hage to ", recorded <age> ago" from $1's mtime, or to nothing.
orbit_record_age() {
  orbit_hage=
  orbit_age "$1" || return 0
  if [ "$orbit_a" -ge 172800 ]; then
    orbit_hage=", recorded $((orbit_a / 86400)) days ago"
  elif [ "$orbit_a" -ge 7200 ]; then
    orbit_hage=", recorded $((orbit_a / 3600)) hours ago"
  elif [ "$orbit_a" -ge 0 ]; then
    orbit_hage=", recorded $((orbit_a / 60)) minutes ago"
  fi
}

# Under the lock: attaches to a server that started meanwhile, or starts one.
# The server the Hub asked to replace is stopped once ours is installed, so a
# failed download leaves it running.
orbit_attach_or_start() {
  orbit_read_disc_settled
  if orbit_is_ls_pid "$orbit_dpid"; then
    if [ -z "$orbit_rep_pid" ] || [ "$orbit_dpid" != "$orbit_rep_pid" ] ||
      [ "$orbit_dver" != "$orbit_rep_ver" ]; then
      orbit_attached
      return 0
    fi
    # Never one that another host's note claims (its pid may be reused here).
    orbit_check_other_host strict
    orbit_prepare
    orbit_emit STATUS replacing
    orbit_stop "$orbit_dpid" alone
  else
    # Again: another host may have started one while we waited for the lock.
    # Refuse now, but take nothing over before ours is installed: a failed
    # or slow install must leave the other host's server running.
    orbit_check_other_host unlocked
    orbit_prepare
    orbit_check_other_host locked
  fi
  orbit_start
}

# The binary to start: the server path, or ours, installed if needed.
orbit_prepare() {
  if [ -n "$orbit_serverpath" ]; then
    orbit_check_server_path
  else
    mkdir -p "$orbit_bindir" 2>/dev/null ||
      orbit_fail INSTALL_FAILED "cannot create $orbit_bindir"
    orbit_install
  fi
}

orbit_check_server_path() {
  [ -e "$orbit_bin" ] ||
    orbit_fail INSTALL_FAILED "$orbit_bin does not exist"
  [ -f "$orbit_bin" ] && orbit_elf_ok "$orbit_bin" ||
    orbit_fail INSTALL_FAILED "$orbit_bin is not a linux-$orbit_arch executable"
  [ -x "$orbit_bin" ] ||
    orbit_fail INSTALL_FAILED "$orbit_bin is not executable"
}

# Its log is ls-<its version>.log (its stdout), not ours after a Hub update.
orbit_attached() {
  orbit_emit STATUS attached
  orbit_record_host "$orbit_dpid"
  orbit_keep_attached
  # Its page takes one-time UI tokens if its binary reads the token from the
  # environment (orbit_token_via); older ones may mint tokens their page can't use.
  ! grep -q -F ORBIT_SERVER_CSRF_TOKEN "/proc/$orbit_dpid/exe" </dev/null >/dev/null 2>&1 ||
    orbit_uiboot=1
  orbit_l=$(readlink "/proc/$orbit_dpid/fd/1" 2>/dev/null </dev/null) || orbit_l=
  case $orbit_l in
    "$orbit_datadir/ls-"*.log)
      orbit_l=\${orbit_l#"$orbit_datadir/ls-"}
      orbit_l=\${orbit_l%.log}
      ;;
    *) orbit_l= ;;
  esac
  for orbit_n in "$orbit_l" "$orbit_dver"; do
    case $orbit_n in ''|*[!A-Za-z0-9._-]*) continue ;; esac
    orbit_log=$orbit_datadir/ls-$orbit_n.log
    break
  done
  orbit_mark_log
}

# Sets orbit_sz (0 without a log).
orbit_log_size() {
  orbit_sz=$({ wc -c <"$orbit_log"; } 2>/dev/null) || orbit_sz=0
  orbit_sz=\${orbit_sz##* }
  case $orbit_sz in ''|*[!0-9]*) orbit_sz=0 ;; esac
}

# Streams from the log's current end: earlier sign-in URLs are stale.
orbit_mark_log() {
  orbit_log_size
  orbit_tailfrom="-c +$((orbit_sz + 1))"
}

# The new LS's last log line: masked before it's cut (no token prefix left).
orbit_lastline() {
  orbit_last=$(tail -c +$((orbit_logoff + 1)) "$orbit_log" 2>/dev/null </dev/null |
    LC_ALL=C tr -c '\040-\176\n' ' ' | grep -v '^ *$' | tail -n 1)
  orbit_redact "\${orbit_last:-(no output)}"
  orbit_last=$(printf '%.300s' "$orbit_r")
}

# Sets orbit_envsh to commands exporting what the user's login shell, started
# as a terminal's (interactive login), adds to or changes in our environment;
# else to nothing. One line in the LS log says which. It takes at most about
# orbit_env_timeout s, however slow or broken the rc files.
# TODO(nathanjuan): Leave this to the LS's own login shell reader (shellenv)
# once it reads the whole environment for its subprocesses. It's read here as
# the LS's environment is set when it starts.
orbit_login_env() {
  orbit_envsh=
  orbit_why=
  orbit_envdrop='${LOGIN_ENV_DROPPED}'
  orbit_pw=$(getent passwd "$(id -u 2>/dev/null)" 2>/dev/null </dev/null) || orbit_pw=
  for orbit_lsh in "\${orbit_pw##*:}" "\${SHELL:-}" /bin/sh; do
    case $orbit_lsh in /*) [ -f "$orbit_lsh" ] && [ -x "$orbit_lsh" ] && break ;; esac
  done
  orbit_lin=
  case \${orbit_lsh##*/} in
    # Their -l works only alone, and makes no login shell with -c: they read
    # the command on stdin.
    ${LOGIN_SHELLS_ON_STDIN}) set -- -l; orbit_lin=1 ;;
    *) set -- -l -i ;;
  esac
  orbit_awk=$(command -v awk 2>/dev/null) || orbit_awk=awk
  case $orbit_awk in [!/]*|*[!A-Za-z0-9/._+-]*) orbit_awk=awk ;; esac
  orbit_em=orbit-login-env-$$
  # One line without quotes, !, $ or backslashes: csh and fish pass it as is.
  orbit_dump='function e(s,c,r,o,i){o="";while((i=index(s,c))>0){o=o substr(s,1,i-1) r;s=substr(s,i+1)}return o s}BEGIN{b=sprintf("%c",92);n=sprintf("%c",10);printf "%s%s{%s",n,m,n;for(k in ENVIRON)printf "%s=%s%s",k,e(e(ENVIRON[k],b,b b),n,b "n"),n;printf "%s}%s",m,n}'
  orbit_cmd="exec $orbit_awk -v m=$orbit_em '$orbit_dump'"
  orbit_tmpf=$orbit_datadir/.login-env.$$
  # Private (umask 077) before the shell gets the user's umask.
  : 2>/dev/null >"$orbit_tmpf"
  (
    umask "$orbit_umask0"
    # For rc files that skip slow or interactive work.
    export ${LOGIN_ENV_GIVEN}
    # No terminal, and its own session (setsid), which a timeout ends with
    # what the rc files started.
    if [ -n "$orbit_lin" ]; then
      exec \${orbit_ss:+"$orbit_ss"} "$orbit_lsh" "$@" 2>/dev/null >"$orbit_tmpf" <<AGY_EOF
$orbit_cmd
AGY_EOF
    fi
    exec \${orbit_ss:+"$orbit_ss"} "$orbit_lsh" "$@" -c "$orbit_cmd" \
      2>/dev/null </dev/null >"$orbit_tmpf"
  ) &
  orbit_bgpid=$!
  [ -z "$orbit_ss" ] || orbit_envpg=$orbit_bgpid
  # Short naps first: most shells answer in well under a second.
  for orbit_q in 1 2 3 4; do
    kill -0 "$orbit_bgpid" 2>/dev/null && sleep 0.05 2>/dev/null || break
  done
  orbit_i=0
  while kill -0 "$orbit_bgpid" 2>/dev/null; do
    if [ "$orbit_i" -ge $((orbit_env_timeout * orbit_naps)) ]; then
      orbit_why="no answer within $orbit_env_timeout s"
      orbit_end_login
      break
    fi
    orbit_nap
    orbit_i=$((orbit_i + 1))
    [ $((orbit_i % (orbit_hb * orbit_naps))) -ne 0 ] || orbit_beat
  done
  if [ -z "$orbit_why" ]; then
    # Not after a timeout: a process stuck in the kernel can't be waited for.
    wait "$orbit_bgpid"
    orbit_rc=$?
    if [ "$orbit_rc" -ne 0 ]; then
      orbit_why="exit code $orbit_rc"
    else
      orbit_envsh=$(orbit_parse_env "$orbit_tmpf") ||
        { orbit_envsh=; orbit_why='no environment in its output'; }
    fi
  fi
  orbit_bgpid=
  orbit_envpg=
  rm -f "$orbit_tmpf" 2>/dev/null
  orbit_tmpf=
  if [ -n "$orbit_envsh" ]; then
    printf 'orbit: starting the language server with the environment of %s %s (new or changed variables: %s)\n' \
      "$orbit_lsh" "$*" "\${orbit_envsh##*# }"
  else
    printf "orbit: starting the language server with the SSH session's environment: %s %s gave none (%s)\n" \
      "$orbit_lsh" "$*" "$orbit_why"
  fi 2>/dev/null >>"$orbit_log"
}

# Ends the login shell's session as a closed terminal would (SIGHUP), then
# for good; pkill -s also gets tcsh's background jobs, each in a group of its
# own.
orbit_end_login() {
  if [ -n "$orbit_envpg" ]; then
    kill -HUP "-$orbit_envpg" 2>/dev/null
    sleep 1
    kill -KILL "-$orbit_envpg" 2>/dev/null
    pkill -KILL -s "$orbit_envpg" 2>/dev/null
  fi
  kill -KILL "$orbit_bgpid" 2>/dev/null
}

# Prints commands exporting the variables of orbit_dump's output in $1 that are
# new or changed, then "# <how many>"; fails without its closing marker.
orbit_parse_env() {
  AGY_M=$orbit_em AGY_SKIP="$orbit_envdrop ${LOGIN_ENV_GIVEN_NAMES} SSH_AUTH_SOCK SSH_AGENT_PID DISPLAY XAUTHORITY ORBIT_VSCODE_HOST HOME IFS" "$orbit_awk" '
    function dec(s,    o, i, c) {
      o = ""
      while ((i = index(s, b)) > 0) {
        c = substr(s, i + 1, 1)
        o = o substr(s, 1, i - 1) (c == "n" ? n : c)
        s = substr(s, i + 2)
      }
      return o s
    }
    function shq(s,    o, i) {
      o = ""
      while ((i = index(s, q)) > 0) {
        o = o substr(s, 1, i - 1) q b q q
        s = substr(s, i + 1)
      }
      return q o s q
    }
    BEGIN {
      b = sprintf("%c", 92); n = sprintf("%c", 10); q = sprintf("%c", 39)
      m = ENVIRON["AGY_M"]
      split(ENVIRON["AGY_SKIP"], a, " ")
      for (i in a) skip[a[i]] = 1
    }
    !on { on = ($0 == m "{"); next }
    $0 == m "}" { done = 1; exit }
    {
      i = index($0, "=")
      k = substr($0, 1, i - 1)
      v = dec(substr($0, i + 1))
      # HOME places the discovery file; IFS and orbit_* belong to this script.
      if (k !~ /^[A-Za-z_][A-Za-z0-9_]*$/ || k ~ /^orbit_/ || k in skip) next
      # Unchanged, or one awk adds to ENVIRON (gawk: AWKPATH).
      if ((k in ENVIRON) && ENVIRON[k] == v) next
      printf "command export %s=%s 2>/dev/null%s", k, shq(v), n
      count++
    }
    END {
      if (!done) exit 1
      printf "# %d%s", count, n
    }' "$1"
}

orbit_start() {
  orbit_log_size
  if [ "$orbit_sz" -gt "$orbit_rotate_bytes" ]; then
    mv -f "$orbit_log" "$orbit_log.1" 2>/dev/null
  fi
  # Created under umask 077 before the LS appends to it.
  true 2>/dev/null >>"$orbit_log" ||
    orbit_fail LS_START_FAILED "cannot write $orbit_log"
  orbit_detacher
  orbit_emit STATUS starting
  orbit_login_env
  orbit_token_via
  orbit_spawn_ls
  orbit_i=0
  orbit_max=$((orbit_start_timeout * orbit_naps))
  # Only accept the server started here, with our token.
  until orbit_started; do
    if ! kill -0 "$orbit_lspid" 2>/dev/null; then
      wait "$orbit_lspid"
      orbit_rc=$?
      if [ -n "$orbit_envsh" ]; then
        # Its environment may be why (e.g. a malformed GOMEMLIMIT, which any Go
        # program dies of): once more with the session's, or it would fail
        # every time.
        printf "orbit: the language server exited during startup (exit code %s) with the login shell's environment; starting it with the SSH session's\n" \
          "$orbit_rc" 2>/dev/null >>"$orbit_log"
        orbit_envsh=
        orbit_spawn_ls
        continue
      fi
      orbit_lastline
      if [ "$orbit_rc" -eq 126 ] || [ "$orbit_rc" -eq 127 ]; then
        # Not runnable: reinstall next time, unless the binary is fine (the
        # host lacks a library) or is the user's server path.
        [ -n "$orbit_serverpath" ] || orbit_bin_ok || rm -f "$orbit_bin" 2>/dev/null
        orbit_fail LS_START_FAILED "the language server could not be run (exit code $orbit_rc): $orbit_last"
      fi
      orbit_fail LS_START_FAILED "the language server exited during startup (exit code $orbit_rc): $orbit_last"
    fi
    orbit_i=$((orbit_i + 1))
    if [ "$orbit_i" -gt "$orbit_max" ]; then
      orbit_stop "$orbit_lspid"
      orbit_lastline
      orbit_fail LS_START_FAILED "the language server did not start within $orbit_start_timeout s: $orbit_last"
    fi
    [ $((orbit_i % (orbit_hb * orbit_naps))) -ne 0 ] || orbit_beat
    orbit_nap
  done
  orbit_record_host "$orbit_lspid"
  [ "$orbit_tokvia" != env ] || orbit_uiboot=1
  # Stream all it logged, so an early sign-in URL isn't missed.
  orbit_tailfrom="-c +$((orbit_logoff + 1))"
}

# Sets orbit_tokvia to how orbit_exec_ls passes our token: env if the binary
# reads it from there (it names the variable; such servers also mint the
# UI's one-time tokens), else argv (older releases, which ignore it: they
# would run without one), or none without a token.
orbit_token_via() {
  orbit_tokvia=none
  [ -n "$orbit_tok" ] || return 0
  orbit_tokvia=argv
  if grep -q -F ORBIT_SERVER_CSRF_TOKEN "$orbit_bin" </dev/null >/dev/null 2>&1; then
    orbit_tokvia=env
  else
    printf "orbit: this language server can't take its token from its environment, so it gets it as --csrf_token, which other users of this host can see\n" \
      2>/dev/null >>"$orbit_log"
  fi
}

# The server started here wrote its discovery file, with our token. One that
# has none or another (it didn't read the environment) is stopped and, if it
# had the token there, started again with --csrf_token.
orbit_started() {
  orbit_read_disc && [ "$orbit_dpid" = "$orbit_lspid" ] && orbit_is_ls_pid "$orbit_dpid" ||
    return 1
  [ "$orbit_dtok" != "$orbit_tok" ] || return 0
  orbit_stop "$orbit_lspid"
  wait "$orbit_lspid" 2>/dev/null
  [ "$orbit_tokvia" = env ] ||
    orbit_fail LS_START_FAILED 'the language server did not take its token'
  printf 'orbit: the language server did not take its token from its environment; starting it with --csrf_token\n' \
    2>/dev/null >>"$orbit_log"
  orbit_tokvia=argv
  orbit_spawn_ls
  return 1
}

# Sets orbit_ss (setsid) or orbit_nh (nohup), what detaches the server and its
# keeper from the session.
orbit_detacher() {
  # By path: the LS's PATH may be the login shell's.
  orbit_ss=$(command -v setsid 2>/dev/null) || orbit_ss=
  orbit_nh=
  if [ -z "$orbit_ss" ]; then
    # Fallback only: everything the LS starts inherits the ignored SIGHUP.
    orbit_nh=$(command -v nohup 2>/dev/null) || orbit_nh=
  fi
}

# The server we attach to runs here (orbit_is_ls_pid): it gets a keeper, which
# exits at once if another one of it runs (else an older Hub started it, or
# its keeper was killed). Hosts sharing the home then see it live, and can
# ask it to stop.
orbit_keep_attached() {
  orbit_detacher
  orbit_spawn_keeper "$orbit_dpid"
}

# Sets orbit_disc_re to the discovery file's path as an extended regular
# expression (pgrep's patterns), once.
orbit_disc_ere() {
  [ -z "$orbit_disc_re" ] || return 0
  orbit_disc_re=$(printf '%s\n' "$orbit_disc" | sed 's/[][\\.*^$+?(){}|]/\\&/g')
}

# For an attach-only connect: waits while another connect holds the install
# lock, up to orbit_start_timeout s, or until a holder on this host is gone.
orbit_await_unlocked() {
  orbit_ld=$orbit_root/install.lock.d
  orbit_w=0
  while [ -d "$orbit_ld" ] && [ "$orbit_w" -lt "$orbit_start_timeout" ]; do
    orbit_lo=
    { IFS= read -r orbit_lo <"$orbit_ld/pid"; } 2>/dev/null
    ! orbit_holder_gone "$orbit_lo" || return 0
    [ "$orbit_w" -gt 0 ] || orbit_emit STATUS waiting
    sleep 1
    orbit_w=$((orbit_w + 1))
    [ $((orbit_w % orbit_hb)) -ne 0 ] || orbit_beat
  done
}

# Starts the server's keeper (KEEPER), detached like the server.
orbit_spawn_keeper() {
  [ -n "$orbit_host" ] || return 0
  orbit_disc_ere
  # Its script in the environment: its arguments lead its command line.
  AGY_KEEPER=$orbit_keeper_sh \${orbit_ss:+"$orbit_ss"} \${orbit_nh:+"$orbit_nh"} \
    /bin/sh -c 'eval "$AGY_KEEPER"' orbit-keeper "$orbit_disc" "$orbit_host" "$1" \
    "$orbit_lease_sec" "$orbit_ktick" "$((orbit_start_timeout + orbit_start_timeout / 4))" \
    "$orbit_disc_re" \
    </dev/null >/dev/null 2>&1 &
}

# Starts the LS in the background (orbit_lspid), with orbit_envsh's environment
# if set; its output starts at orbit_logoff in its log.
orbit_spawn_ls() {
  orbit_log_size
  orbit_logoff=$orbit_sz
  (
    cd "$HOME" 2>/dev/null || cd / 2>/dev/null
    umask "$orbit_umask0"
    if [ -n "$orbit_envsh" ]; then
      eval "$orbit_envsh"
      command unset $orbit_envdrop 2>/dev/null
    fi
    # Outlives the session: no agent/X11 forwarding; the LS uses SSH_CONNECTION.
    unset SSH_AUTH_SOCK DISPLAY XAUTHORITY
    ORBIT_VSCODE_HOST=1
    export ORBIT_VSCODE_HOST
    orbit_exec_ls
  ) &
  orbit_lspid=$!
  # Now, not once it's up: a drop during the start must not leave a server
  # that other hosts sharing the home can't see.
  mkdir -p "\${orbit_disc%/*}" 2>/dev/null
  orbit_record_host "$orbit_lspid"
  orbit_spawn_keeper "$orbit_lspid"
}

# Relays sign-in URLs. Each tick checks tail and the server (kill -0; at
# keep-alive time its command line too, for a reused pid); keep-alives go to
# fd 3. Then it returns 0 if the server is gone, else 2.
orbit_stream() {
  # Untrapped: a trapped signal would wait until the pipeline ends.
  trap - HUP INT PIPE TERM
  exec 3>&1
  [ "$orbit_hb" -ge "$orbit_tick" ] || orbit_tick=$orbit_hb
  {
    tail $orbit_tailfrom -F "$orbit_log" 2>/dev/null </dev/null 3>&- &
    orbit_tp=$!
    # A failed keep-alive must not kill this subshell before it stops tail.
    trap '' PIPE
    orbit_t=0
    while sleep "$orbit_tick" 3>&-; do
      kill -0 "$orbit_tp" 2>/dev/null || break
      orbit_t=$((orbit_t + orbit_tick))
      if [ "$orbit_t" -lt "$orbit_hb" ]; then
        kill -0 "$orbit_dpid" 2>/dev/null || break
      else
        orbit_t=0
        orbit_is_ls_pid "$orbit_dpid" || break
        printf '\n' >&3 2>/dev/null || break
      fi
    done
    kill "$orbit_tp" 2>/dev/null
  } | orbit_filter_log 3>&-
  orbit_is_ls_pid "$orbit_dpid"
  [ $? = 1 ] || return 2
}

# Only lines that are exactly "ORBIT_OPEN_URL: <url>", tokens masked.
orbit_filter_log() {
  # mawk buffers a pipe: the lone sign-in URL would wait for more output.
  case $(awk -W version 2>&1 </dev/null) in
    mawk*) orbit_ai='-W interactive' ;;
    *) orbit_ai= ;;
  esac
  AGY_M=$orbit_marker AGY_T1=$orbit_tok AGY_T2=$orbit_dtok awk $orbit_ai '
    function redact(s, t,    out, i) {
      if (t == "") return s
      out = ""
      while ((i = index(s, t)) > 0) {
        out = out substr(s, 1, i - 1) "<redacted>"
        s = substr(s, i + length(t))
      }
      return out s
    }
    {
      sub(/\r$/, "")
      if ($0 !~ /^ORBIT_OPEN_URL: [^ \t]+$/) next
      url = substr($0, length("ORBIT_OPEN_URL: ") + 1)
      printf "%s OPEN_URL %s\n", ENVIRON["AGY_M"], redact(redact(url, ENVIRON["AGY_T1"]), ENVIRON["AGY_T2"])
      fflush()
    }'
}

orbit_main; exit $?
`;
