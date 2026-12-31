import"./c4d199b75-Ca6P2LRB.js";var a1="[task ",DJ=`

`;function $D(e){return`${a1}${e}]`}var Jj="[edit]",jW=["ask","comment"],Nv={ask:"[ask]",comment:"[comment]"},D2=["open","open above","answer","done not an answer"];function JM(e,t){return`[${t}] ${e}`}function Xo(e){var t=e.trimEnd(),n=t.lastIndexOf(`

`),r=n===-1?t:t.slice(n+2);if(r.includes(`
`))return;var i=r.endsWith(` ${Jj}`),a=i?void 0:jW.find(e=>r.endsWith(` ${Nv[e]}`)),o=i?Jj:a===void 0?void 0:Nv[a],s=o===void 0?r:r.slice(0,-o.length-1),c=s.lastIndexOf(a1);if(c===-1||!s.endsWith("]"))return;var l=s.slice(c+6,-1);if(!/^[A-Za-z0-9]{1,32}$/u.test(l))return;var u=$D(l),d=a==="ask"?D2.find(e=>s===JM(u,e)):void 0,f=d==="done not an answer";return{words:n===-1?"":t.slice(0,n).trimEnd(),line:d===void 0?s:u,taskId:l,edit:i||f,...a!==void 0&&!f&&{said:a},...d!==void 0&&{how:d}}}export{$D,DJ,Nv,Xo};