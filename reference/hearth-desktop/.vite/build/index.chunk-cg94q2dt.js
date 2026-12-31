(function (exports, require, module, __filename, __dirname) { "use strict";try{(function(){var e=typeof window<"u"?window:typeof global<"u"?global:typeof globalThis<"u"?globalThis:{},t="Error\n      at x ("+__filename+":1:1)";t&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[t]="ce3cf0b2-2780-4556-950f-5eb0325fd095",e._sentryDebugIdIdentifier="sentry-dbid-ce3cf0b2-2780-4556-950f-5eb0325fd095")})()}catch{}require("./index.chunk-f5nm5rfn.js");const e=require("./index.chunk-emuwrh3u.js"),t=require("./index.chunk-m1nnegtx.js"),n=require("./index.chunk-tge0jnkh.js");var r=8388608,i=1e4,a=`p=$PATH; PATH=${t.a}; h=$(cd && pwd -P); nl='
'
set -- "$h/.hearth/remote/session-folders"/*; set -f; known=
if [ -e "$1" ]; then
  known=$(awk 'FNR == 1 { i = $3 } FNR > 1 { print i " " $0 }' "$@") || exit 126
fi
ok() {
  q=$(cd "$1" 2>/dev/null && pwd -P) || return 1
  while [ "$q" ] && [ "$q" != "$h" ]; do
    case $q in */.hearth/worktrees) return 1 ;; esac
    set -- $(ls -ldi "$q/.")
    case $2 in ????????w*) return 1 ;; esac
    case $known$nl in *" $q$nl"*) return 1 ;; esac
    case $nl$known in
      *"$nl$1 "*)
        IFS=$nl
        for was in $known; do
          [ "\${was%% *}" = "$1" ] && [ "$q/." -ef "\${was#* }/." ] || continue
          unset IFS; return 1
        done
        unset IFS ;;
    esac
    q=\${q%/*}
  done
}
walk() {
  rest=$1/; at=; n=0
  while [ "$rest" ]; do
    c=\${rest%%/*}; rest=\${rest#*/}
    case $c in '' | .) continue ;; esac
    if [ "$c" = .. ]; then ok "$at/" || return 1; at=\${at%/*}; continue; fi
    if [ ! -L "$at/$c" ]; then at=$at/$c; continue; fi
    n=$((n + 1)); [ $n -lt 40 ] && ok "$at/" && l=$(readlink "$at/$c") || return 1
    case $l in /*) at= ;; esac
    rest=$l/$rest
  done
  ok "\${at%/*}/"
}
IFS=:; set -- $p; unset IFS
for d; do
  case $d in /*) ;; *) continue ;; esac
  [ -f "$d/gh" ] && [ -x "$d/gh" ] && walk "$d/gh" || continue
  printf %s "$d/gh"; exit 0
done
exit 127`,o=6e4,s=new WeakMap;async function c(n,r,{stdin:c,timeoutMs:l}){let{peekRemoteServerController:f}=await Promise.resolve().then(()=>require("./index.chunk-ih7zafib.js")).then(e=>e.t),p=f(n);if(!p?.isConnected()||!/^(?:linux|darwin)-/.test(p.sshPlatform??""))throw new e.bs("gh: its server is not connected");if(!p.helperRecordsSessionFolders())throw Error("gh: an older helper keeps no record of session folders");let m=s.get(p);if(!m||Date.now()-m.at>o){let{code:e,stdout:n}=await d(p,t.g(),["-c",a],{timeoutMs:i});if(e!==0)throw Error("gh: its server could not be searched");m={gh:n,at:Date.now()},s.set(p,m)}let[h,...g]=[...u(r),m.gh,...r];try{return await(r[0]==="auth"||r[0]==="config"?d(p,t.g(),["-c",r[0]==="auth"?'"$0" "$@" >/dev/null':'t=$("$0" "$@") && [ "$t" ]',h,...g],{timeoutMs:l}):c===void 0?d(p,h,g,{timeoutMs:l}):d(p,t.g(),["-c",`(PATH=${t.a}; exec head -c "$0") | "$@"`,String(Buffer.byteLength(c)),h,...g],{stdin:c,timeoutMs:l}))}catch(e){throw s.delete(p),e}}function l(e){return e[e.findIndex(e=>/^--host(name)?$/.test(e))+1]}function u(e){return["/usr/bin/env",...["GH_HOST","GH_FORCE_TTY","CLICOLOR_FORCE","GH_ENTERPRISE_TOKEN","GITHUB_ENTERPRISE_TOKEN",...l(e)==="github.com"?[]:["GH_TOKEN","GITHUB_TOKEN"]].flatMap(e=>["-u",e])]}async function d(t,i,a,{stdin:o,timeoutMs:s}){let c=t.spawnAuxProcess({command:i,args:a,cwd:"~",stderrUnlogged:!0});o!==void 0&&c.stdin.write(o);let l=await n.u(c,{maxBytes:r,limitMs:s});if(l.ended!=="exited")throw c.kill("SIGKILL"),Error(`gh on the server: ${l.ended}`);if(l.exitCode===127)throw new e.gs(!0);return{code:l.exitCode,stdout:l.stdout,stderr:""}}exports.runGhOnServer=async function(e,t,n){let r=await c(e,t,n);return r.code!==0&&t[0]==="auth"&&t[1]==="token"?c(e,["config","get","--host",l(t),"oauth_token"],n):r};
//# sourceMappingURL=index.chunk-cg94q2dt.js.map
}).apply(this,arguments);