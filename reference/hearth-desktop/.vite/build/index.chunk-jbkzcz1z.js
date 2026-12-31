(function (exports, require, module, __filename, __dirname) { "use strict";try{(function(){var e=typeof window<"u"?window:typeof global<"u"?global:typeof globalThis<"u"?globalThis:{},t="Error\n      at x ("+__filename+":1:1)";t&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[t]="a16fc5de-14a5-424b-9ab0-a2dc8b353414",e._sentryDebugIdIdentifier="sentry-dbid-a16fc5de-14a5-424b-9ab0-a2dc8b353414")})()}catch{}const e=require("./index.chunk-emuwrh3u.js");require("./index.chunk-fh081zv0.js");const t=require("./index.chunk-qvms6saz.js");require("./index.chunk-muhat8qj.js");let n=require("node:path"),r=require("node:url"),i=require("node:fs");require("node:os"),require("node:zlib");let a=require("node:crypto"),o=require("node:async_hooks");require("node:util/types");
/*! Changed by Meridian on 2026-07-24: @meridian/frame-emulator-node@0.1.0-dev.20261218.t071550.sha9019304 frame-emulator.node.gen.mjs */var s=Object.defineProperty,c=e=>e;function l(e,t){this[e]=c.bind(null,t)}var u=(e,t)=>{for(var n in t)s(e,n,{get:t[n],enumerable:!0,configurable:!0,set:l.bind(t,n)})},d=(e,t)=>()=>(e&&(t=e(e=0)),t),f=d(()=>{}),p=d(()=>{f()}),m=d(()=>{f()}),h,g=d(()=>{p(),m(),h=class extends Error{}});u({},{shellCsp:()=>x,serveShellPage:()=>S,generateCspNonce:()=>b,extractFrameUuid:()=>v,encodeAttr:()=>y,checkShellTemplate:()=>_,STAMPED_SELECTORS:()=>C});function _(e){let t=new Set(C),n=(e.template.placeholders??[]).filter(e=>!t.has(e));if(n.length>0)throw new h(`shell-manifest.json: template.placeholders names ${n.join(", ")}, which this emulator does not fill in: the viewer bundle is newer than this emulator understands. Update the emulator`)}function v(e){if(w.test(e))return e;let t=e.slice(-36);return e.length>=38&&e[e.length-37]==="-"&&T.test(e.slice(0,e.length-37))&&w.test(t)?t:""}function y(e){return e.replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/[\u0080-\u{10FFFF}]/gu,e=>"&#x"+e.codePointAt(0).toString(16)+";")}function b(){let e=crypto.getRandomValues(new Uint8Array(16));return btoa(String.fromCharCode(...e))}function x(e,t){return["frame-ancestors 'self'",t===null?"frame-src 'none'":`frame-src ${t}`,`script-src 'nonce-${e}' 'self' 'wasm-unsafe-eval' ${E.join(" ")}`,`style-src 'nonce-${e}'`,t===null?"connect-src 'self'":`connect-src 'self' ${t}`,"base-uri 'none'","object-src 'none'","form-action 'none'"].join("; ")}async function S(e,t,n,r){if(typeof r?.rewriter?.on!="function")throw Error("serveShellPage: opts.rewriter is missing or is not a rewriter. Pass an HTMLRewriter instance, a new one for each call. Bun has one built in. On Node, the htmlrewriter package gives one.");let i=n.read(n.manifest.template.html);if(!i)return new Response("frame-shell.html not found",{status:500});let a=v(t),o=a+r.ucSuffix,s=`${r.ucScheme??"http"}://${o}`,c=e.headers.get("Sec-Fetch-Dest")==="iframe"&&e.headers.get("Sec-Fetch-Site")==="same-origin",l=b(),u={element(e){e.setAttribute("nonce",l)}},d=new Headers({"Content-Type":"text/html; charset=utf-8"});a!==""&&d.set("Link",`<${s}>; rel=preconnect`),d.set("Cache-Control","private, no-store"),d.set("X-Robots-Tag","noindex, nofollow");let f=r.rewriter.on("html",{element(e){e.setAttribute("data-frame-uuid",a),e.setAttribute("data-frame-uchost",o),c&&e.setAttribute("data-embedded",""),r.journal&&e.setAttribute("data-base-enabled","")}}).on("head",{element(e){e.append('<meta name="robots" content="noindex, nofollow">',{html:!0}),a!==""&&e.append(`<link rel="preconnect" href="${y(s)}">`,{html:!0}),e.prepend(O,{html:!0})}}).on("title",{element(e){e.setInnerContent(y(ee.title),{html:!0})}}).on("script",u).on("style",u).on("div#frame-slot",{element(e){e.setAttribute("data-frame-uuid",a),e.setAttribute("data-frame-uchost",o)}}).transform(new Response(i.bytes,{status:200,headers:d})),p=f.headers;return p.set("X-Content-Type-Options","nosniff"),p.set("X-XSS-Protection","1; mode=block"),p.set("Referrer-Policy","strict-origin-when-cross-origin"),p.set("Permissions-Policy",D),p.set("Cross-Origin-Opener-Policy","same-origin-allow-popups"),p.set("Cross-Origin-Resource-Policy","same-origin"),p.set("Content-Security-Policy",x(l,a===""?null:s)),f}var C,w,T,E,ee,D,O;g();var k=!0,A=(0,n.dirname)((0,r.fileURLToPath)(require("node:url").pathToFileURL(__filename).href)),j=k?A:(0,n.resolve)(A,"..");process.env.FRAME_EMULATOR_CACHE?(0,n.resolve)(process.env.FRAME_EMULATOR_CACHE):(0,n.join)(j,".cache"),"emulator-organization".padEnd(43,"0");var M=262144;m(),f();var N=16;N*512+(N-1),f(),new TextEncoder,(0,a.randomBytes)(32),m(),[...new Set(["text/html","text/css","text/plain","text/markdown","text/csv","text/javascript","application/javascript","application/json","text/xml","application/xml"])],g(),f();var P={readAt:"2026-12-07T16:35:25.907Z",knobs:{liveChannel:"sync",sampleImages:!0,tokenExchange:!0},capabilities:{assets:!0,network:!1},contributorUploads:!0},F="capabilities.mcp";RegExp(`^host[${":\u02D0\u02F8\u0589\u05C3\u0703\u0704\u0705\u0706\u0903\u0983\u0A83\u0B03\u0C03\u0C83\u0D03\u0D83\u0F7F\u1038\u1361\u1365\u1366\u16EC\u17C7\u1803\u1804\u1809\u1B04\u205A\u205D\u205E\u2236\u2237\u2806\u2982\uA4FD\uA6F4\uA789\uA983\uFE13\uFE30\uFE55\uFF1A".replace(/[\\\]^-]/g,"\\$&")}]`,"iu"),`${F}`,`${F}`;var I="[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";RegExp(`^(?:(?:urn:uuid:)?${I}|\\{${I}\\}|[0-9a-f]{32})$`,"i");var L="[\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";RegExp(`^${L}+|${L}+$`,"gu");var R="frame-emulator-gpu-jail",z=["/usr/lib","/usr/lib64","/lib","/lib64","/nix/store"],B=["/etc/ld.so.cache","/dev/urandom","/dev/null"],V=256,H=[[32,0,0,4],[21,1,0,0xc000003e],[6,0,0,0x80000000],[32,0,0,0],[53,0,1,0x40000000],[6,0,0,0x80000000],[21,0,1,425],[6,0,0,327718],[21,2,0,41],[21,1,0,53],[6,0,0,0x7fff0000],[32,0,0,16],[21,0,1,1],[6,0,0,0x7fff0000],[6,0,0,327777]],U=e=>e.map(e=>`"${e}"`).join(", ");String.raw`
# The numbers, on x86-64, of the system calls that are made here by number.
my %NR = (getsockopt => 55, fcntl => 72, getrlimit => 97, setsid => 112, pivot_root => 155, prctl => 157,
  setrlimit => 160, mount => 165, umount2 => 166, mount_setattr => 442, landlock_create_ruleset => 444,
  landlock_add_rule => 445, landlock_restrict_self => 446);
sub stop { die "frame-emulator: the jail round Chromium's GPU process could not be built: $_[0]\n" }
# Only for a call that has just failed, whose error it prints.
sub fail { stop("it could not $_[0] ($!)") }
sub call { my ($name, @a) = (@_, 0, 0, 0, 0, 0); syscall($NR{$name}, @a[0 .. 4]) }
my ($first, $root, $own, $driver, @zygote) = @ARGV;
# The second run, inside the new namespaces, has "--inside" in place of unshare's path.
if ($first ne "--inside") {
  if (!grep { $_ eq "--no-zygote-sandbox" } @zygote) { exec { $zygote[0] } @zygote; die "frame-emulator: Chromium's sandboxed zygote could not be started ($!)\n" }
  # --fork: a new process namespace holds only what is forked after it is made.
  # --kill-child: the jail ends if unshare, which waits outside that namespace, is killed.
  my @next = ($first, "--user", "--map-root-user", "--mount", "--net", "--pid", "--ipc", "--fork",
    "--kill-child", $^X, $0, "--inside", $root, $own, $driver, @zygote);
  exec { $next[0] } @next; fail("start unshare");
}

my ($RDONLY, $NOSUID, $NODEV, $NOEXEC, $BIND, $REC, $AT_RECURSIVE) = (1, 2, 4, 8, 4096, 16384, 0x8000);
sub mnt { call("mount", @_) == 0 or fail("mount $_[1]") }
sub flags { my ($at, $attr) = ($_[0], pack("Q4", $_[1], 0, 0, 0)); call("mount_setattr", -100, $at, $_[2], $attr, 32) == 0 }
sub dirs { my $p = $root; mkdir($p .= "/$_") for grep { length } split m{/}, shift }
mnt("${R}", $root, "tmpfs", $NOSUID | $NODEV | $NOEXEC, "size=1g,nr_inodes=65536,mode=755");
for my $d (${U(z)}, $own, $driver) {
  next if !-d $d or -e "$root$d";
  if (-l $d) { dirs($d =~ s{/[^/]+$}{}r); symlink(readlink($d), "$root$d") or fail("make the link $d"); next }
  dirs($d); mnt($d, "$root$d", 0, $BIND | $REC);
  # On every mount below it too. A remount would reach the top one only.
  flags("$root$d", $RDONLY | $NOSUID | $NODEV, $AT_RECURSIVE) or fail("make $d read-only");
}
dirs($_) for "/etc", "/proc", "/tmp", "/dev/shm", "/old";
for my $f (grep { -e } ${U(B)}) {
  open(my $h, ">", "$root$f") or fail("make $f"); close($h);
  mnt($f, "$root$f", 0, $BIND);
  flags("$root$f", ($f eq "/dev/null" ? 0 : $RDONLY) | $NOSUID | $NOEXEC, 0) or fail("set the mount options of $f");
}
# No user namespace can be made inside this one, where a process would hold capabilities again.
# The limit is this namespace's own, and the file to raise it by is not in the jail.
open(my $limit, ">", "/proc/sys/user/max_user_namespaces") or fail("forbid further user namespaces");
print($limit "0\n") && close($limit) or fail("forbid further user namespaces");
# A /proc of the new process namespace. subset=pid leaves out all but processes, /proc/sys among the rest.
mnt("proc", "$root/proc", "proc", $RDONLY | $NOSUID | $NODEV | $NOEXEC, "subset=pid");
# pivot_root, then the old root is unmounted: unlike after chroot, no path leads back to it.
chdir($root) && call("pivot_root", ".", "old") == 0 && chdir("/") or fail("enter its root folder");
call("umount2", "/old", 2) == 0 && rmdir("/old") or fail("unmount the machine's root folder");

# What was open already must not reach the machine's files or network again. Chromium's own files,
# pipes and Unix sockets stay, and /dev/null and /dev/urandom.
opendir(my $fds, "/proc/self/fd") or fail("list what is open");
my @fds = grep { /^\d+$/ and $_ != fileno($fds) } readdir($fds); closedir($fds);
for my $n (@fds) {
  my $dev = (stat "/proc/self/fd/$n")[6];
  my $plain = -f _ || -p _ || (-c _ && ($dev == 0x103 || $dev == 0x109)); # /dev/null, /dev/urandom
  my ($family, $size) = (pack("L", 0), pack("L", 4));
  my $unix = -S _ && syscall($NR{getsockopt}, $n + 0, 1, 39, $family, $size) == 0 && unpack("L", $family) == 1; # SO_DOMAIN
  stop("file descriptor $n was open on a folder, a device, a socket that is not a Unix socket, or a path alone (O_PATH)")
    if !($plain or $unix) or call("fcntl", $n + 0, 3) & 010000000; # F_GETFL, O_PATH
}
call("setsid") > 0 or fail("leave the browser's process group");

# Core size 1 and not 0: at any other size the kernel still pipes a core to a program of the machine's, if one is set.
for ([4, 1, "core files"], [6, ${V}, "processes"]) {
  my ($what, $most, $name, $now) = (@$_, "\0" x 16);
  syscall($NR{getrlimit}, $what, $now) == 0 or fail("read the limit on $name");
  my $hard = unpack("x8 Q", $now);
  stop("the hard limit on $name is 0, and the jail needs at least 1") if $hard < 1;
  $most = $hard if $hard < $most;
  call("setrlimit", $what, pack("Q2", $most, $most)) == 0 or fail("set the limit on $name");
}

# Every capability goes from the bounding set (PR_CAPBSET_DROP, then PR_CAPBSET_READ). This process is
# user 0 of its namespace, and would otherwise get them all back when it starts Chromium below.
for my $cap (0 .. 63) { call("prctl", 24, $cap); stop("it could not give up capability $cap") if call("prctl", 23, $cap) > 0 }
call("prctl", 38, 1) == 0 or fail("forbid new privileges"); # PR_SET_NO_NEW_PRIVS

# Landlock 6 is the first that keeps a process off abstract Unix sockets, and off signalling others.
my $version = call("landlock_create_ruleset", 0, 0, 1);
stop("this kernel has " . ($version < 0 ? "no Landlock" : "Landlock version $version") . ", and the jail needs 6 or later") if $version < 6;
my ($EXEC, $WRITE, $READ, $LIST, $RMDIR, $RM, $MKDIR, $MK, $TRUNCATE) = (1, 2, 4, 8, 16, 32, 128, 256, 16384);
# What is refused unless a rule below allows it: all 16 rights over files, and TCP's two (bind, connect).
# The last number turns both scopes on (abstract sockets, signals), which take no rules.
my $rules = call("landlock_create_ruleset", pack("Q3", 0xffff, 3, 3), 24);
$rules >= 0 or fail("make Landlock rules");
my $scratch = $WRITE | $RMDIR | $RM | $MKDIR | $MK | $TRUNCATE;
for (["/", $EXEC | $READ | $LIST], ["/tmp", $scratch], ["/dev/shm", $scratch], ["/dev/null", $WRITE]) {
  open(my $d, "<", $_->[0]) or fail("open $_->[0]");
  call("landlock_add_rule", $rules, 1, pack("Ql", $_->[1], fileno($d))) == 0 or fail("add a Landlock rule for $_->[0]");
}
call("landlock_restrict_self", $rules) == 0 or fail("put Landlock on");

# The jail's own small seccomp filter (PR_SET_SECCOMP, SECCOMP_MODE_FILTER). Chromium's goes on over it later.
my @rows = (${H.map(e=>`[${e.join(", ")}]`).join(", ")});
my $filter = join "", map { pack("SCCL", @$_) } @rows;
call("prctl", 22, 2, pack("Sx6P", scalar(@rows), $filter)) == 0 or fail("put on the jail's seccomp filter");

@ENV{"HOME", "TMPDIR"} = ("/tmp", "/tmp");
exec { $zygote[0] } @zygote; fail("start the zygote");
`,Array.from({length:16},(e,t)=>61e3+t),(0,i.existsSync)("/run"),new TextEncoder,new TextDecoder;var W=262144;6*W+48e3+4096+524288+32768+4096,W>>10,new TextEncoder,new Set(["baseVersion","change","content","doc","idempotencyKey","label","manifest","mode","note","ops","path","protocol","token","verify"].map(e=>e.replace(/\u017f/g,"s").replace(/\u212a/g,"k").replace(/[A-Z]/g,e=>e.toLowerCase())));var G=String.raw`(?:unpkg\.com|cdn\.jsdelivr\.net/npm)/`,K=String.raw`cdnjs\.cloudflare\.com/ajax/libs/`;new RegExp(String.raw`^(?:https:)?//(?:${G}(react|react-dom)@\^?18(?:\.[\dx]+){0,2}|${K}(react|react-dom)/18\.\d+\.\d+)/umd/\1\2\.(?:development|production)(?:\.min)?\.js$`),new RegExp(String.raw`^(?:https:)?//(?:${G}@babel/standalone(?:@\^?7(?:\.[\dx]+){0,2})?(?:/babel(?:\.min)?\.js)?|${K}babel-standalone/7\.\d+\.\d+/babel(?:\.min)?\.js)$`),Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype),"byteLength").get,{...P.knobs},P.readAt,P.contributorUploads,g(),String.raw`(?:[a-z0-9.-]+|\[[0-9a-f:.]+\])(?::[1-9]\d{0,4})?`;var q=1,J="artifact.json",Y="uploads.json",X=/^[0-9a-f]{64}$/,Z=/^[0-9a-f]{32}$/;`${Y}${Y}`,new o.AsyncLocalStorage;function Q(e){if(typeof e!="object"||!e)return!1;let{ver:t,createdAt:n,entry:r,files:i,past:a}=e;return typeof t=="string"&&typeof n=="string"&&(r==="publish"||r==="page")&&[i,a].every(e=>e===void 0||Array.isArray(e)&&e.every(e=>Array.isArray(e)&&typeof e[0]=="string"&&typeof e[1]=="string"&&X.test(e[1])&&(e[2]===void 0||typeof e[2]=="string")))}function te(e){if(!Array.isArray(e)||!e[1])return!1;let{type:t,name:n,createdAt:r,sha256:i,by:a,size:o}=e[1];return typeof e[0]=="string"&&Z.test(e[0])&&typeof t=="string"&&typeof n=="string"&&typeof r=="number"&&typeof i=="string"&&X.test(i)&&typeof a=="string"&&typeof o=="number"}var ne=`${J} is damaged: it does not list the artifact's versions in the form that this version of Hearth reads.`;function re(e){let t;try{t=JSON.parse(e.toString("utf8"))}catch(e){return{code:"record_not_json",why:`${J} is damaged: it is not JSON.`,cause:e}}let{format:n,versions:r}=t??{};return typeof n=="number"&&n!==q?{code:"record_other_format",why:`it was saved by another version of Hearth, in format ${n}, and this version reads only format ${q}.`}:n===q&&Array.isArray(r)&&r.every(Q)?r:{code:"record_bad_shape",why:ne}}var ie=e=>e.every((e,t)=>e.ver===`v${t+1}`);function ae(e){let t=re(e);return Array.isArray(t)&&ie(t)?t:void 0}var oe=e=>e?.format===q&&Array.isArray(e.uploads)&&e.uploads.every(te);function $(e){try{let t=JSON.parse(e.toString("utf8"));return oe(t)?t.uploads:void 0}catch{return}}M+2048;var se=t=>e.cRn.open(t,"vm",{allowUnc:!0}),ce=async(t,n)=>t.catch(t=>{if(e.EHn(t)==="ENOENT")return n;throw t}),le=e=>Buffer.from(JSON.stringify({format:1,versions:e.map(({ver:e,createdAt:t,entry:n,files:r})=>({ver:e,createdAt:t,entry:n,files:r?.map(([e,t,n])=>n===void 0?[e,t]:[e,t,n])}))}));exports.i=le,exports.n=function(e,n){let r=ae(e),i=n?$(n):[];if(!r||!i)return;let a=i.map(([,e])=>e),o=r.flatMap(e=>e.files??[]);return{versions:r,uploads:a,names:new Set([...o.map(([,e])=>`blobs/${e}`),...a.map(({sha256:e})=>`${t.f}/${e}`)]),contentTypes:[...o.flatMap(([,,e])=>e??[]),...a.map(({type:e})=>e)]}},exports.r=se,exports.t=ce;
//# sourceMappingURL=index.chunk-jbkzcz1z.js.map
}).apply(this,arguments);