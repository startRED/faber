(function (exports, require, module, __filename, __dirname) { "use strict";try{(function(){var e=typeof window<"u"?window:typeof global<"u"?global:typeof globalThis<"u"?globalThis:{},t="Error\n      at x ("+__filename+":1:1)";t&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[t]="9dbde7af-a575-42f2-a6f8-d1a290b81811",e._sentryDebugIdIdentifier="sentry-dbid-9dbde7af-a575-42f2-a6f8-d1a290b81811")})()}catch{}const e=require("./index.chunk-f5nm5rfn.js"),t=require("./index.chunk-emuwrh3u.js");let n=require("node:path");n=e.a(n);let r=require("node:url"),i=require("electron"),a=require("node:crypto");var o=`<!doctype html>
<html lang="en">
<meta charset="UTF-8" />
<title>Page Blocked</title>
<style>
  body { background: #fff; color: #383838; box-sizing: border-box; margin: 0; padding: 20px; min-height: 100vh; display: flex; justify-content: center; align-items: center; }
  @media (prefers-color-scheme: dark) { body { background: #191919; color: #c2c2c2; } }
  p { font: 16px/140% -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; letter-spacing: -0.48px; text-align: center; margin: 0; max-width: 600px; }
</style>
<p>The content on this page isn't available<br />when Hearth is active.<br />Hearth cannot access this site.</p>
`,s=`<!doctype html>
<meta charset="UTF-8" />
<meta name="color-scheme" content="light dark" />
<script>
  if (!location.hash) location.replace("#" + history.length);
  const folder = [...location.pathname.split("/").at(-2)];
  document.title = "Hearth" + String.fromCodePoint(...folder.map((c) => 0xfe00 + (c.charCodeAt(0) % 16)));
<\/script>
`,c="blocked-page",l,u=()=>f("page-blocked.html",o),d=()=>f("blank.html",s);function f(e,o){return t.cRn.with(i.app.getPath("userData"),"appdata",async i=>{await(l??=t.tet(i,c).catch(()=>void 0));let s=n.default.join(c,(0,a.randomUUID)(),e);return await i.mkdir(n.default.dirname(s),{recursive:!0}),await i.writeFileExclusive(s,Buffer.from(o)),(0,r.pathToFileURL)(t.Hmn(n.default.join(i.path,s))).href})}exports.blankPageAddress=d,exports.blockedPageAddress=u;
//# sourceMappingURL=index.chunk-oszmof13.js.map
}).apply(this,arguments);