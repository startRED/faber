try{(function(){var e=typeof window<"u"?window:typeof global<"u"?global:typeof globalThis<"u"?globalThis:typeof self<"u"?self:{},t=new e.Error().stack;t&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[t]="b8f05c73-efa0-4195-a2a9-bdb2919686f1",e._sentryDebugIdIdentifier="sentry-dbid-b8f05c73-efa0-4195-a2a9-bdb2919686f1")})()}catch{}import{i as e,n as t,o as n}from"./main-BBYI3EGU.js";var r=class extends Error{code;detail;constructor(e,t,n){super(t),this.name="OoxmlError",this.code=e,n!==void 0&&(this.detail=n.slice(0,80).replace(/\p{Cc}/gu,""))}},i=Object.freeze({fuel:6e7,xmlElements:5e5,slides:1e3,slideBytes:33554432,decorationParseBytes:16777216,diagramBytes:16777216,inkBytes:4194304,shapes:1e5,tableCells:2e4,chartPoints:2e5,documentItems:1e6,vmlElements:15e4,transcodeWork:4e6,svgParseWork:16777216,transcodePixels:24e6,transcodeSvgBytes:16777216,dashes:1e5,mediaBytes:0xc000000,slidePicturePixels:48e6,slidePictureWork:4e6,slidePaint:2e6,slideInlineBytes:33554432,slideAutofitBodies:200,slideAutofitText:2e4,slideColumnText:1e6,markupBytes:33554432,slideMarkupBytes:8388608,layoutWork:75e5,slideLayoutWork:1e6});function a(e,t){let n={...e};for(let e of Object.keys(n)){let r=t[e];typeof r=="number"&&Number.isFinite(r)&&r>=0&&(n[e]=Math.min(n[e],r))}return n}function o(e={}){return a(i,e)}function s(e,t,n){return _(n,t),!(n>=0)||e[t]<n?!1:(e[t]-=n,!0)}var c,l,u=!1,d,f=0,p=0,m=64,h=65536,g="the conversion was stopped by the caller's stop hook";function _(e,t){if(u)throw new r("stopped",g);if(!(!l||--f>0&&!((p+=e)>=h))){f=m,p=0;try{u=l()}catch(e){d={error:e},u=!0}if(u)throw new r("stopped",g)}}function v(e=0){_(e)}function y(){return u}function b(){if(u)throw new r("stopped",g)}function x(e){return u||e.fuel<=0}function S(e,t,n){let i=c===void 0,a=C(e);i&&(l=n,f=1);try{let e=t();if(i&&d)throw new r("stopped",g);return e}catch(e){throw i&&d?d.error:e}finally{a(),i&&(l=void 0,u=!1,d=void 0)}}function C(e){let t=c;return c=e,()=>{c=t}}function w(){if(!c)throw TypeError("no budgets in force: wrap the call in withBudgets()");return c}function T(e,t=w()){if(_(e,"fuel"),!(e>=0)||(t.fuel-=e)<0)throw t.fuel=0,new r("too-big","the file takes more work to read than is allowed")}var E=(e,t=[],n={})=>({name:e,attrs:n,children:t,text:""}),D=512,O=64,k=64,A=2048,j=new Set(["descr","title","alt","string"]),M=new Set(["path","points"]),N=64,P=40;function F(e){return Object.assign(Object.create(null),e)}var ee=F({amp:"&",lt:"<",gt:">",quot:'"',apos:"'"}),te=32,ne=16;function re(e,t=w()){let n=e.indexOf("&");if(n<0)return e;let r=[],i=0;for(;n>=0;){T(te,t);let a=n+1,o=Math.min(e.length,a+ne);for(;a<o&&/[#0-9a-zA-Z]/.test(e[a]);)a++;let s=e.slice(n+1,a);e[a]===";"&&/^(?:#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*)$/.test(s)&&(r.push(e.slice(i,n),ie(s)),i=a+1),n=e.indexOf("&",a)}return r.push(e.slice(i)),r.join("")}function ie(e){if(e.startsWith("#")){let t=e[1]==="x",n=parseInt(e.slice(t?2:1),t?16:10),i=n===9||n===10||n===13||n>=32&&n<=55295||n>=57344&&n<=65533||n>=65536&&n<=1114111;if(!Number.isFinite(n)||n>1114111)throw new r("invalid","bad character reference");return i?String.fromCodePoint(n):""}let t=ee[e];if(t===void 0)throw new r("invalid","unsupported entity");return t}var ae=e=>e===32||e===10||e===9||e===13,oe=e=>ae(e)||e===47||e===62;function se(e){let t=e.indexOf(":");return t<0?e:e.slice(t+1)}function ce(e){let t=(e[0]??0)<<8|(e[1]??0);return new TextDecoder(t===65534?"utf-16le":t===65279?"utf-16be":"utf-8").decode(e)}function le(e,t=w(),n=A){let i=typeof e=="string"?e:ce(e);T((i.length>>4)+1,t);let a=0,o=i.length,s=null,c=[],l=new Map,u=(e,t="invalid")=>{throw new r(t,e+" at offset "+a)},d=0,f=!1,p=e=>{f&&e.text!==""&&!(++d&3)&&--t.xmlElements<0&&u("too many elements","too-big")},m=(e,n)=>{if(n<=e)return;let r=c[c.length-1];r&&(p(r),r.text+=re(i.slice(e,n),t))},h=0;for(;a<o;){let e=i.indexOf("<",a);if(e<0)break;if(m(h,e),a=e,f=i.charCodeAt(a+1)===63||i.charCodeAt(a+1)===33,i.startsWith("<?",a)){let e=i.indexOf("?>",a+2);e<0&&u("unterminated processing instruction"),a=e+2}else if(i.startsWith("<!--",a)){let e=i.indexOf("-->",a+4);e<0&&u("unterminated comment"),a=e+3}else if(i.startsWith("<![CDATA[",a)){let e=i.indexOf("]]>",a+9);e<0&&u("unterminated CDATA");let t=c[c.length-1];t&&(p(t),t.text+=i.slice(a+9,e)),a=e+3}else if(i.startsWith("<!",a))u("DOCTYPE and other declarations are not allowed");else if(i.startsWith("</",a)){let e=i.indexOf(">",a);e<0&&u("unterminated closing tag");let t=se(i.slice(a+2,e).trim()),n=c.pop();!n||n.name!==t?u("mismatched closing tag"):n.children.length>0&&/^[ \t\r\n]*$/.test(n.text)&&(n.text=""),a=e+1}else{let e=a+1;for(;e<o&&!oe(i.charCodeAt(e));)e++;--t.xmlElements<0&&u("too many elements","too-big"),c.length>=D&&u("nesting too deep","too-big"),e-a-1>k&&u("name too long");let r=i.slice(a+1,e),d=l.get(r);d===void 0&&l.set(r,d=se(r));let f={name:d,attrs:Object.create(null),children:[],text:""},p=!1,m=0;for(;;){for(;e<o&&ae(i.charCodeAt(e));)e++;e>=o&&u("unterminated tag");let r=i[e];if(r===">"){e++;break}if(r==="/"){i[e+1]!==">"&&u("stray / in tag"),p=!0,e+=2;break}let a=e;for(;a<o&&i[a]!=="="&&!oe(i.charCodeAt(a));)a++;let s=i.slice(e,a),c=i.charCodeAt(e);for((c>=48&&c<=57||c===45||c===46)&&u("attribute name begins with a digit, - or .");a<o&&ae(i.charCodeAt(a));)a++;for(i[a]!=="="&&u("attribute without value"),a++;a<o&&ae(i.charCodeAt(a));)a++;let l=i[a];l!=='"'&&l!=="'"&&u("unquoted attribute value");let d=i.indexOf(l,a+1);d<0&&u("unterminated attribute value");let h=i.slice(a+1,d);h.includes("<")&&u("< in an attribute value");let g=h.length>n,_=g?se(s):"";if(++m<=O&&s.length<=k&&(!g||j.has(_)||M.has(_))){let e=re(h,t);f.attrs[s]=j.has(_)?e.slice(0,n).replace(/[\ud800-\udbff]$/,""):e}e=d+1}T(m,t),(t.xmlElements-=m>>2)<0&&u("too many elements","too-big");let h=c[c.length-1];h?h.children.push(f):s?u("multiple root elements"):s=f,p||c.push(f),a=e}h=a}if(c.length>0)throw new r("invalid","unclosed element");if(!s)throw new r("invalid","no root element");return s}function I(e,t){return T(e.children.length+1),e.children.filter(e=>e.name===t)}function L(e){return T(e.children.length+1),e.children}function R(e,t){let n=e.children;for(let e=0;e<n.length;e++)if(n[e].name===t)return T(e+1),n[e];T(n.length+1)}function z(e,t){let n=[],r=[e];for(;r.length>0;){let i=r.pop();T(1);for(let e=i.children.length-1;e>=0;e--)r.push(i.children[e]);i!==e&&i.name===t&&n.push(i)}return n}function B(e,t){let n=[e],r=[0];for(;n.length>0;){let e=n.length-1,i=n[e].children,a=r[e];if(a>=i.length){n.pop(),r.pop();continue}r[e]=a+1;let o=i[a];if(T(1),o.name===t)return o;o.children.length>0&&(n.push(o),r.push(0))}}function ue(e){return e.length>N&&T(e.length>>4),e}function V(e,t){let n=e.attrs[t];if(n!==void 0)return ue(n);let r=1;for(let n in e.attrs){r++;let i=n.indexOf(":");if(i>=0&&n.slice(i+1)===t&&!n.startsWith("xmlns:"))return T(r),ue(e.attrs[n])}T(r)}var de=F({"%":1e3,mm:36e3,cm:36e4,in:914400,pt:12700,pc:152400,pi:152400});function H(e,t){let n=V(e,t);if(n===void 0||n.length>P)return;let r=/^([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)(%|mm|cm|in|pt|pc|pi)?$/.exec(n);if(!r)return;let i=Number(r[1])*(r[2]?de[r[2]]:1);if(Math.abs(i)<=1e15)return r[2]?Math.round(i):Math.trunc(i)}function U(e,t){let n=V(e,t);if(n!==void 0)return n==="1"||n==="true"}var fe=new WeakMap;function pe(e,t){let n=fe.get(e);return n||(n=new Map,fe.set(e,n)),n.has(t)||n.set(t,B(e,t)),n.get(t)}var me=4,he=0,ge=1,_e=2;function ve(e){let t=e.length;for(;--t>=0;)e[t]=0}var ye=29,be=256,xe=286,Se=30,Ce=19,we=573,Te=15,Ee=16,De=256,Oe=16,ke=17,Ae=18,je=new Uint8Array([0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0]),Me=new Uint8Array([0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13]);new Uint8Array([0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,2,3,7]);var Ne=new Uint8Array([16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15]),Pe=512,Fe=Array(576);ve(Fe);var Ie=Array(Se*2);ve(Ie);var Le=Array(Pe);ve(Le);var Re=Array(256);ve(Re);var ze=Array(ye);ve(ze);var Be=Array(Se);ve(Be);var Ve=e=>e<256?Le[e]:Le[256+(e>>>7)],He=(e,t)=>{e.pending_buf[e.pending++]=t&255,e.pending_buf[e.pending++]=t>>>8&255},Ue=(e,t,n)=>{e.bi_valid>Ee-n?(e.bi_buf|=t<<e.bi_valid&65535,He(e,e.bi_buf),e.bi_buf=t>>Ee-e.bi_valid,e.bi_valid+=n-Ee):(e.bi_buf|=t<<e.bi_valid&65535,e.bi_valid+=n)},We=(e,t,n)=>{Ue(e,n[t*2],n[t*2+1])},Ge=(e,t)=>{let n=0;do n|=e&1,e>>>=1,n<<=1;while(--t>0);return n>>>1},Ke=(e,t)=>{let n=t.dyn_tree,r=t.max_code,i=t.stat_desc.static_tree,a=t.stat_desc.has_stree,o=t.stat_desc.extra_bits,s=t.stat_desc.extra_base,c=t.stat_desc.max_length,l,u,d,f,p,m,h=0;for(f=0;f<=Te;f++)e.bl_count[f]=0;for(n[e.heap[e.heap_max]*2+1]=0,l=e.heap_max+1;l<we;l++)u=e.heap[l],f=n[n[u*2+1]*2+1]+1,f>c&&(f=c,h++),n[u*2+1]=f,u>r||(e.bl_count[f]++,p=0,u>=s&&(p=o[u-s]),m=n[u*2],e.opt_len+=m*(f+p),a&&(e.static_len+=m*(i[u*2+1]+p)));if(h!==0){do{for(f=c-1;e.bl_count[f]===0;)f--;e.bl_count[f]--,e.bl_count[f+1]+=2,e.bl_count[c]--,h-=2}while(h>0);for(f=c;f!==0;f--)for(u=e.bl_count[f];u!==0;)d=e.heap[--l],d>r||(n[d*2+1]!==f&&(e.opt_len+=(f-n[d*2+1])*n[d*2],n[d*2+1]=f),u--)}},qe=(e,t,n)=>{let r=Array(16),i=0,a,o;for(a=1;a<=Te;a++)i=i+n[a-1]<<1,r[a]=i;for(o=0;o<=t;o++){let t=e[o*2+1];t!==0&&(e[o*2]=Ge(r[t]++,t))}},Je=e=>{let t=0;for(;t<xe;t++)e.dyn_ltree[t*2]=0;for(t=0;t<Se;t++)e.dyn_dtree[t*2]=0;for(t=0;t<Ce;t++)e.bl_tree[t*2]=0;e.dyn_ltree[De*2]=1,e.opt_len=e.static_len=0,e.sym_next=e.matches=0},Ye=e=>{e.bi_valid>8?He(e,e.bi_buf):e.bi_valid>0&&(e.pending_buf[e.pending++]=e.bi_buf),e.bi_buf=0,e.bi_valid=0},Xe=(e,t,n,r)=>{let i=t*2,a=n*2;return e[i]<e[a]||e[i]===e[a]&&r[t]<=r[n]},Ze=(e,t,n)=>{let r=e.heap[n],i=n<<1;for(;i<=e.heap_len&&(i<e.heap_len&&Xe(t,e.heap[i+1],e.heap[i],e.depth)&&i++,!Xe(t,r,e.heap[i],e.depth));)e.heap[n]=e.heap[i],n=i,i<<=1;e.heap[n]=r},Qe=(e,t,n)=>{let r,i,a=0,o,s;if(e.sym_next!==0)do r=e.pending_buf[e.sym_buf+a++]&255,r+=(e.pending_buf[e.sym_buf+a++]&255)<<8,i=e.pending_buf[e.sym_buf+a++],r===0?We(e,i,t):(o=Re[i],We(e,o+be+1,t),s=je[o],s!==0&&(i-=ze[o],Ue(e,i,s)),r--,o=Ve(r),We(e,o,n),s=Me[o],s!==0&&(r-=Be[o],Ue(e,r,s)));while(a<e.sym_next);We(e,De,t)},$e=(e,t)=>{let n=t.dyn_tree,r=t.stat_desc.static_tree,i=t.stat_desc.has_stree,a=t.stat_desc.elems,o,s,c=-1,l;for(e.heap_len=0,e.heap_max=we,o=0;o<a;o++)n[o*2]===0?n[o*2+1]=0:(e.heap[++e.heap_len]=c=o,e.depth[o]=0);for(;e.heap_len<2;)l=e.heap[++e.heap_len]=c<2?++c:0,n[l*2]=1,e.depth[l]=0,e.opt_len--,i&&(e.static_len-=r[l*2+1]);for(t.max_code=c,o=e.heap_len>>1;o>=1;o--)Ze(e,n,o);l=a;do o=e.heap[1],e.heap[1]=e.heap[e.heap_len--],Ze(e,n,1),s=e.heap[1],e.heap[--e.heap_max]=o,e.heap[--e.heap_max]=s,n[l*2]=n[o*2]+n[s*2],e.depth[l]=(e.depth[o]>=e.depth[s]?e.depth[o]:e.depth[s])+1,n[o*2+1]=n[s*2+1]=l,e.heap[1]=l++,Ze(e,n,1);while(e.heap_len>=2);e.heap[--e.heap_max]=e.heap[1],Ke(e,t),qe(n,c,e.bl_count)},et=(e,t,n)=>{let r,i=-1,a,o=t[1],s=0,c=7,l=4;for(o===0&&(c=138,l=3),t[(n+1)*2+1]=65535,r=0;r<=n;r++)a=o,o=t[(r+1)*2+1],++s<c&&a===o||(s<l?e.bl_tree[a*2]+=s:a===0?s<=10?e.bl_tree[34]++:e.bl_tree[36]++:(a!==i&&e.bl_tree[a*2]++,e.bl_tree[32]++),s=0,i=a,o===0?(c=138,l=3):a===o?(c=6,l=3):(c=7,l=4))},tt=(e,t,n)=>{let r,i=-1,a,o=t[1],s=0,c=7,l=4;for(o===0&&(c=138,l=3),r=0;r<=n;r++)if(a=o,o=t[(r+1)*2+1],!(++s<c&&a===o)){if(s<l)do We(e,a,e.bl_tree);while(--s!==0);else a===0?s<=10?(We(e,ke,e.bl_tree),Ue(e,s-3,3)):(We(e,Ae,e.bl_tree),Ue(e,s-11,7)):(a!==i&&(We(e,a,e.bl_tree),s--),We(e,Oe,e.bl_tree),Ue(e,s-3,2));s=0,i=a,o===0?(c=138,l=3):a===o?(c=6,l=3):(c=7,l=4)}},nt=e=>{let t;for(et(e,e.dyn_ltree,e.l_desc.max_code),et(e,e.dyn_dtree,e.d_desc.max_code),$e(e,e.bl_desc),t=18;t>=3&&e.bl_tree[Ne[t]*2+1]===0;t--);return e.opt_len+=3*(t+1)+5+5+4,t},rt=(e,t,n,r)=>{let i;for(Ue(e,t-257,5),Ue(e,n-1,5),Ue(e,r-4,4),i=0;i<r;i++)Ue(e,e.bl_tree[Ne[i]*2+1],3);tt(e,e.dyn_ltree,t-1),tt(e,e.dyn_dtree,n-1)},it=e=>{let t=0xf3ffc07f,n=0;for(;n<=31;n++,t>>>=1)if(t&1&&e.dyn_ltree[n*2]!==0)return he;if(e.dyn_ltree[18]!==0||e.dyn_ltree[20]!==0||e.dyn_ltree[26]!==0)return ge;for(n=32;n<be;n++)if(e.dyn_ltree[n*2]!==0)return ge;return he},at=(e,t,n,r)=>{Ue(e,+!!r,3),Ye(e),He(e,n),He(e,~n),n&&e.pending_buf.set(e.window.subarray(t,t+n),e.pending),e.pending+=n},ot=(e,t,n,r)=>{let i,a,o=0;e.level>0?(e.strm.data_type===_e&&(e.strm.data_type=it(e)),$e(e,e.l_desc),$e(e,e.d_desc),o=nt(e),i=e.opt_len+3+7>>>3,a=e.static_len+3+7>>>3,(a<=i||e.strategy===me)&&(i=a)):i=a=n+5,n+4<=i&&t!==-1?at(e,t,n,r):e.strategy===me||a===i?(Ue(e,2+ +!!r,3),Qe(e,Fe,Ie)):(Ue(e,4+ +!!r,3),rt(e,e.l_desc.max_code+1,e.d_desc.max_code+1,o+1),Qe(e,e.dyn_ltree,e.dyn_dtree)),Je(e),r&&Ye(e)},st=(e,t,n)=>(e.pending_buf[e.sym_buf+e.sym_next++]=t,e.pending_buf[e.sym_buf+e.sym_next++]=t>>8,e.pending_buf[e.sym_buf+e.sym_next++]=n,t===0?e.dyn_ltree[n*2]++:(e.matches++,t--,e.dyn_ltree[(Re[n]+be+1)*2]++,e.dyn_dtree[Ve(t)*2]++),e.sym_next===e.sym_end),ct=(e,t,n,r)=>{let i=e&65535,a=e>>>16&65535,o=0;for(;n!==0;){o=n>2e3?2e3:n,n-=o;do i=i+t[r++]|0,a=a+i|0;while(--o);i%=65521,a%=65521}return i|a<<16},lt=(()=>{let e=new Uint32Array(2048),t;for(let n=0;n<256;n++){t=n;for(let e=0;e<8;e++)t=t&1?0xedb88320^t>>>1:t>>>1;e[n]=t}for(let n=0;n<256;n++){t=e[n];for(let r=256;r<2048;r+=256)t=e[t&255]^t>>>8,e[r+n]=t}return e})(),ut=(e,t,n,r)=>{let i=lt,a=r+n,o=r;e^=-1;for(let n=a-7;o<n;o+=8)e^=t[o]|t[o+1]<<8|t[o+2]<<16|t[o+3]<<24,e=i[1792+(e&255)]^i[1536+(e>>>8&255)]^i[1280+(e>>>16&255)]^i[1024+(e>>>24)]^i[768+t[o+4]]^i[512+t[o+5]]^i[256+t[o+6]]^i[t[o+7]];for(;o<a;o++)e=e>>>8^i[(e^t[o])&255];return e^-1},dt={2:"need dictionary",1:"stream end",0:"","-1":"file error","-2":"stream error","-3":"data error","-4":"insufficient memory","-5":"buffer error","-6":"incompatible version"},ft=3,pt=258,mt=262,ht=1,gt=2,_t=3,vt=4,yt=e=>{let t,n,r,i=e.w_size;t=e.hash_size,r=t;do n=e.head[--r],e.head[r]=n>=i?n-i:0;while(--t);t=i,r=t;do n=e.prev[--r],e.prev[r]=n>=i?n-i:0;while(--t)},bt=(e,t,n)=>(t<<e.hash_shift^n)&e.hash_mask,xt=(e,t)=>{let n;if(e.legacy_hash)n=e.ins_h=bt(e,e.ins_h,e.window[t+ft-1]);else{let r=e.window,i=r[t]|r[t+1]<<8|r[t+2]<<16|r[t+3]<<24;n=e.ins_h=Math.imul(i,66521)+66521>>>16&e.hash_mask}let r=e.prev[t&e.w_mask]=e.head[n];return e.head[n]=t,r},St=e=>{let t=e.state,n=t.pending;n>e.avail_out&&(n=e.avail_out),n!==0&&(e.output.set(t.pending_buf.subarray(t.pending_out,t.pending_out+n),e.next_out),e.next_out+=n,t.pending_out+=n,e.total_out+=n,e.avail_out-=n,t.pending-=n,t.pending===0&&(t.pending_out=0))},Ct=(e,t)=>{ot(e,e.block_start>=0?e.block_start:-1,e.strstart-e.block_start,t),e.block_start=e.strstart,St(e.strm)},wt=(e,t,n,r)=>{let i=e.avail_in;return i>r&&(i=r),i===0?0:(e.avail_in-=i,t.set(e.input.subarray(e.next_in,e.next_in+i),n),e.state.wrap===1?e.adler=ct(e.adler,t,i,n):e.state.wrap===2&&(e.adler=ut(e.adler,t,i,n)),e.next_in+=i,e.total_in+=i,i)},Tt=(e,t)=>{let n=e.max_chain_length,r=e.strstart,i,a,o=e.prev_length,s=e.nice_match,c=e.strstart>e.w_size-mt?e.strstart-(e.w_size-mt):0,l=e.window,u=e.w_mask,d=e.prev,f=e.strstart+pt,p=l[r+o-1],m=l[r+o];e.prev_length>=e.good_match&&(n>>=2),s>e.lookahead&&(s=e.lookahead);do if(i=t,l[i+o]===m&&l[i+o-1]===p&&l[i]===l[r]&&l[++i]===l[r+1]){r+=2,i++;do;while(l[++r]===l[++i]&&l[++r]===l[++i]&&l[++r]===l[++i]&&l[++r]===l[++i]&&l[++r]===l[++i]&&l[++r]===l[++i]&&l[++r]===l[++i]&&l[++r]===l[++i]&&r<f);if(a=pt-(f-r),r=f-pt,a>o){if(e.match_start=t,o=a,a>=s)break;p=l[r+o-1],m=l[r+o]}}while((t=d[t&u])>c&&--n!==0);return o<=e.lookahead?o:e.lookahead},Et=e=>{let t=e.w_size,n,r,i;do{if(r=e.window_size-e.lookahead-e.strstart,e.strstart>=t+(t-mt)&&(e.window.set(e.window.subarray(t,t+t-r),0),e.match_start-=t,e.strstart-=t,e.block_start-=t,e.insert>e.strstart&&(e.insert=e.strstart),yt(e),r+=t),e.strm.avail_in===0)break;if(n=wt(e.strm,e.window,e.strstart+e.lookahead,r),e.lookahead+=n,!e.legacy_hash){if(e.lookahead+e.insert>ft)for(i=e.strstart-e.insert;e.insert&&(xt(e,i),i++,e.insert--,!(e.lookahead+e.insert<=ft)););}else if(e.lookahead+e.insert>=ft)for(i=e.strstart-e.insert,e.ins_h=e.window[i],e.ins_h=bt(e,e.ins_h,e.window[i+1]);e.insert&&(xt(e,i),i++,e.insert--,!(e.lookahead+e.insert<ft)););}while(e.lookahead<mt&&e.strm.avail_in!==0)},Dt=(e,t)=>{let n=e.pending_buf_size-5>e.w_size?e.w_size:e.pending_buf_size-5,r,i,a,o=0,s=e.strm.avail_in;do{if(r=65535,a=e.bi_valid+42>>3,e.strm.avail_out<a||(a=e.strm.avail_out-a,i=e.strstart-e.block_start,r>i+e.strm.avail_in&&(r=i+e.strm.avail_in),r>a&&(r=a),r<n&&(r===0&&t!==4||t===0||r!==i+e.strm.avail_in)))break;o=+(t===4&&r===i+e.strm.avail_in),at(e,0,0,o),e.pending_buf[e.pending-4]=r,e.pending_buf[e.pending-3]=r>>8,e.pending_buf[e.pending-2]=~r,e.pending_buf[e.pending-1]=~r>>8,St(e.strm),i&&(i>r&&(i=r),e.strm.output.set(e.window.subarray(e.block_start,e.block_start+i),e.strm.next_out),e.strm.next_out+=i,e.strm.avail_out-=i,e.strm.total_out+=i,e.block_start+=i,r-=i),r&&(wt(e.strm,e.strm.output,e.strm.next_out,r),e.strm.next_out+=r,e.strm.avail_out-=r,e.strm.total_out+=r)}while(o===0);return s-=e.strm.avail_in,s&&(s>=e.w_size?(e.matches=2,e.window.set(e.strm.input.subarray(e.strm.next_in-e.w_size,e.strm.next_in),0),e.strstart=e.w_size,e.insert=e.strstart):(e.window_size-e.strstart<=s&&(e.strstart-=e.w_size,e.window.set(e.window.subarray(e.w_size,e.w_size+e.strstart),0),e.matches<2&&e.matches++,e.insert>e.strstart&&(e.insert=e.strstart)),e.window.set(e.strm.input.subarray(e.strm.next_in-s,e.strm.next_in),e.strstart),e.strstart+=s,e.insert+=s>e.w_size-e.insert?e.w_size-e.insert:s),e.block_start=e.strstart),e.high_water<e.strstart&&(e.high_water=e.strstart),o?vt:t!==0&&t!==4&&e.strm.avail_in===0&&e.strstart===e.block_start?gt:(a=e.window_size-e.strstart,e.strm.avail_in>a&&e.block_start>=e.w_size&&(e.block_start-=e.w_size,e.strstart-=e.w_size,e.window.set(e.window.subarray(e.w_size,e.w_size+e.strstart),0),e.matches<2&&e.matches++,a+=e.w_size,e.insert>e.strstart&&(e.insert=e.strstart)),a>e.strm.avail_in&&(a=e.strm.avail_in),a&&(wt(e.strm,e.window,e.strstart,a),e.strstart+=a,e.insert+=a>e.w_size-e.insert?e.w_size-e.insert:a),e.high_water<e.strstart&&(e.high_water=e.strstart),a=e.bi_valid+42>>3,a=e.pending_buf_size-a>65535?65535:e.pending_buf_size-a,n=a>e.w_size?e.w_size:a,i=e.strstart-e.block_start,(i>=n||(i||t===4)&&t!==0&&e.strm.avail_in===0&&i<=a)&&(r=i>a?a:i,o=+(t===4&&e.strm.avail_in===0&&r===i),at(e,e.block_start,r,o),e.block_start+=r,St(e.strm)),o?_t:ht)},Ot=(e,t)=>{let n,r;for(;;){if(e.lookahead<mt){if(Et(e),e.lookahead<mt&&t===0)return ht;if(e.lookahead===0)break}if(n=0,e.lookahead>=ft&&(n=xt(e,e.strstart)),n!==0&&e.strstart-n<=e.w_size-mt&&(e.match_length=Tt(e,n)),e.match_length>=ft){if(r=st(e,e.strstart-e.match_start,e.match_length-ft),e.lookahead-=e.match_length,e.match_length<=e.max_lazy_match&&e.lookahead>=ft){e.match_length--;do e.strstart++,n=xt(e,e.strstart);while(--e.match_length!==0);e.strstart++}else e.strstart+=e.match_length,e.match_length=0,e.legacy_hash&&(e.ins_h=e.window[e.strstart],e.ins_h=bt(e,e.ins_h,e.window[e.strstart+1]))}else r=st(e,0,e.window[e.strstart]),e.lookahead--,e.strstart++;if(r&&(Ct(e,!1),e.strm.avail_out===0))return ht}return e.insert=e.strstart<ft-1?e.strstart:ft-1,t===4?(Ct(e,!0),e.strm.avail_out===0?_t:vt):e.sym_next&&(Ct(e,!1),e.strm.avail_out===0)?ht:gt},kt=(e,t)=>{let n,r,i;for(;;){if(e.lookahead<mt){if(Et(e),e.lookahead<mt&&t===0)return ht;if(e.lookahead===0)break}if(n=0,e.lookahead>=ft&&(n=xt(e,e.strstart)),e.prev_length=e.match_length,e.prev_match=e.match_start,e.match_length=ft-1,n!==0&&e.prev_length<e.max_lazy_match&&e.strstart-n<=e.w_size-mt&&(e.match_length=Tt(e,n),e.match_length<=5&&(e.strategy===1||e.match_length===ft&&e.strstart-e.match_start>4096)&&(e.match_length=ft-1)),e.prev_length>=ft&&e.match_length<=e.prev_length){i=e.strstart+e.lookahead-ft,r=st(e,e.strstart-1-e.prev_match,e.prev_length-ft),e.lookahead-=e.prev_length-1,e.prev_length-=2;do++e.strstart<=i&&(n=xt(e,e.strstart));while(--e.prev_length!==0);if(e.match_available=0,e.match_length=ft-1,e.strstart++,r&&(Ct(e,!1),e.strm.avail_out===0))return ht}else if(e.match_available){if(r=st(e,0,e.window[e.strstart-1]),r&&Ct(e,!1),e.strstart++,e.lookahead--,e.strm.avail_out===0)return ht}else e.match_available=1,e.strstart++,e.lookahead--}return e.match_available&&=(r=st(e,0,e.window[e.strstart-1]),0),e.insert=e.strstart<ft-1?e.strstart:ft-1,t===4?(Ct(e,!0),e.strm.avail_out===0?_t:vt):e.sym_next&&(Ct(e,!1),e.strm.avail_out===0)?ht:gt},At=class{constructor(e,t,n,r,i){this.good_length=e,this.max_lazy=t,this.nice_length=n,this.max_chain=r,this.func=i}};new At(0,0,0,0,Dt),new At(4,4,8,4,Ot),new At(4,5,16,8,Ot),new At(4,6,32,32,Ot),new At(4,4,16,16,kt),new At(8,16,32,32,kt),new At(8,16,128,128,kt),new At(8,32,128,256,kt),new At(32,128,258,1024,kt),new At(32,258,258,4096,kt);var jt=16209,Mt=16191;function Nt(e,t){let n,r,i,a,o,s,c,l,u,d,f,p,m,h,g,_,v,y,b,x,S,C,w,T,E=e.state;n=e.next_in,w=e.input,r=n+(e.avail_in-5),i=e.next_out,T=e.output,a=i-(t-e.avail_out),o=i+(e.avail_out-257),s=E.dmax,c=E.wsize,l=E.whave,u=E.wnext,d=E.window,f=E.hold,p=E.bits,m=E.lencode,h=E.distcode,g=(1<<E.lenbits)-1,_=(1<<E.distbits)-1;e:do for(p<15&&(f+=w[n++]<<p,p+=8,f+=w[n++]<<p,p+=8),v=m[f&g];;){if(y=v>>>24,f>>>=y,p-=y,y=v>>>16&255,y===0)T[i++]=v&65535;else if(y&16)for(b=v&65535,y&=15,y&&(p<y&&(f+=w[n++]<<p,p+=8),b+=f&(1<<y)-1,f>>>=y,p-=y),p<15&&(f+=w[n++]<<p,p+=8,f+=w[n++]<<p,p+=8),v=h[f&_];;){if(y=v>>>24,f>>>=y,p-=y,y=v>>>16&255,y&16){if(x=v&65535,y&=15,p<y&&(f+=w[n++]<<p,p+=8,p<y&&(f+=w[n++]<<p,p+=8)),x+=f&(1<<y)-1,x>s){e.msg="invalid distance too far back",E.mode=jt;break e}if(f>>>=y,p-=y,y=i-a,x>y){if(y=x-y,y>l&&E.sane){e.msg="invalid distance too far back",E.mode=jt;break e}if(S=0,C=d,u===0){if(S+=c-y,y<b){b-=y;do T[i++]=d[S++];while(--y);S=i-x,C=T}}else if(u<y){if(S+=c+u-y,y-=u,y<b){b-=y;do T[i++]=d[S++];while(--y);if(S=0,u<b){y=u,b-=y;do T[i++]=d[S++];while(--y);S=i-x,C=T}}}else if(S+=u-y,y<b){b-=y;do T[i++]=d[S++];while(--y);S=i-x,C=T}for(;b>2;)T[i++]=C[S++],T[i++]=C[S++],T[i++]=C[S++],b-=3;b&&(T[i++]=C[S++],b>1&&(T[i++]=C[S++]))}else{S=i-x;do T[i++]=T[S++],T[i++]=T[S++],T[i++]=T[S++],b-=3;while(b>2);b&&(T[i++]=T[S++],b>1&&(T[i++]=T[S++]))}}else if(y&64){e.msg="invalid distance code",E.mode=jt;break e}else{v=h[(v&65535)+(f&(1<<y)-1)];continue}break}else if(!(y&64)){v=m[(v&65535)+(f&(1<<y)-1)];continue}else if(y&32){E.mode=Mt;break e}else{e.msg="invalid literal/length code",E.mode=jt;break e}break}while(n<r&&i<o);b=p>>3,n-=b,p-=b<<3,f&=(1<<p)-1,e.next_in=n,e.next_out=i,e.avail_in=n<r?5+(r-n):5-(n-r),e.avail_out=i<o?257+(o-i):257-(i-o),E.hold=f,E.bits=p}var Pt=15,Ft=852,It=592,Lt=0,Rt=1,zt=2,Bt=new Uint16Array([3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258,0,0]),Vt=new Uint8Array([16,16,16,16,16,16,16,16,17,17,17,17,18,18,18,18,19,19,19,19,20,20,20,20,21,21,21,21,16,199,75]),Ht=new Uint16Array([1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577,0,0]),Ut=new Uint8Array([16,16,16,16,17,17,18,18,19,19,20,20,21,21,22,22,23,23,24,24,25,25,26,26,27,27,28,28,29,29,64,64]),Wt=(e,t,n,r,i,a,o,s)=>{let c=s.bits,l=0,u=0,d=0,f=0,p=0,m=0,h=0,g=0,_=0,v=0,y,b,x,S,C,w=null,T,E=new Uint16Array(16),D=new Uint16Array(16),O=null,k,A,j;for(l=0;l<=Pt;l++)E[l]=0;for(u=0;u<r;u++)E[t[n+u]]++;for(p=c,f=Pt;f>=1&&E[f]===0;f--);if(p>f&&(p=f),f===0)return i[a++]=20971520,i[a++]=20971520,s.bits=1,0;for(d=1;d<f&&E[d]===0;d++);for(p<d&&(p=d),g=1,l=1;l<=Pt;l++)if(g<<=1,g-=E[l],g<0)return-1;if(g>0&&(e===Lt||f!==1))return-1;for(D[1]=0,l=1;l<Pt;l++)D[l+1]=D[l]+E[l];for(u=0;u<r;u++)t[n+u]!==0&&(o[D[t[n+u]]++]=u);if(e===Lt?(w=O=o,T=20):e===Rt?(w=Bt,O=Vt,T=257):(w=Ht,O=Ut,T=0),v=0,u=0,l=d,C=a,m=p,h=0,x=-1,_=1<<p,S=_-1,e===Rt&&_>Ft||e===zt&&_>It)return 1;for(;;){k=l-h,o[u]+1<T?(A=0,j=o[u]):o[u]>=T?(A=O[o[u]-T],j=w[o[u]-T]):(A=96,j=0),y=1<<l-h,b=1<<m,d=b;do b-=y,i[C+(v>>h)+b]=k<<24|A<<16|j;while(b!==0);for(y=1<<l-1;v&y;)y>>=1;if(y===0?v=0:(v&=y-1,v+=y),u++,--E[l]===0){if(l===f)break;l=t[n+o[u]]}if(l>p&&(v&S)!==x){for(h===0&&(h=p),C+=d,m=l-h,g=1<<m;m+h<f&&(g-=E[m+h],!(g<=0));)m++,g<<=1;if(_+=1<<m,e===Rt&&_>Ft||e===zt&&_>It)return 1;x=v&S,i[x]=p<<24|m<<16|C-a}}return v!==0&&(i[C+v]=l-h<<24|4194304),s.bits=p,0},Gt=0,Kt=1,qt=2,Jt=16180,Yt=16181,Xt=16182,Zt=16183,Qt=16184,$t=16185,en=16186,tn=16187,nn=16188,rn=16189,an=16190,on=16191,sn=16192,cn=16193,ln=16194,un=16195,dn=16196,fn=16197,pn=16198,mn=16199,hn=16200,gn=16201,_n=16202,vn=16203,yn=16204,bn=16205,xn=16206,Sn=16207,Cn=16208,wn=16209,Tn=16210,En=16211,Dn=852,On=592,kn=e=>(e>>>24&255)+(e>>>8&65280)+((e&65280)<<8)+((e&255)<<24),An=class{constructor(){this.strm=null,this.mode=0,this.last=!1,this.wrap=0,this.havedict=!1,this.flags=0,this.dmax=0,this.check=0,this.total=0,this.head=null,this.wbits=0,this.wsize=0,this.whave=0,this.wnext=0,this.window=null,this.hold=0,this.bits=0,this.length=0,this.offset=0,this.extra=0,this.lencode=null,this.distcode=null,this.lenbits=0,this.distbits=0,this.ncode=0,this.nlen=0,this.ndist=0,this.have=0,this.next=null,this.lens=new Uint16Array(320),this.work=new Uint16Array(288),this.lendyn=null,this.distdyn=null,this.sane=0,this.back=0,this.was=0}},jn=e=>{if(!e)return 1;let t=e.state;return+(!t||t.strm!==e||t.mode<Jt||t.mode>En)},Mn=e=>{if(jn(e))return-2;let t=e.state;return e.total_in=e.total_out=t.total=0,e.msg="",t.wrap&&(e.adler=t.wrap&1),t.mode=Jt,t.last=0,t.havedict=0,t.flags=-1,t.dmax=32768,t.head=null,t.hold=0,t.bits=0,t.lencode=t.lendyn=new Int32Array(Dn),t.distcode=t.distdyn=new Int32Array(On),t.sane=1,t.back=-1,0},Nn=e=>{if(jn(e))return-2;let t=e.state;return t.wsize=0,t.whave=0,t.wnext=0,Mn(e)},Pn=(e,t)=>{let n;if(jn(e))return-2;let r=e.state;return t<0?(n=0,t=-t):(n=(t>>4)+5,t<48&&(t&=15)),t&&(t<8||t>15)?-2:(r.window!==null&&r.wbits!==t&&(r.window=null),r.wrap=n,r.wbits=t,Nn(e))},Fn=(e,t)=>{if(!e)return-2;let n=new An;e.state=n,n.strm=e,n.window=null,n.mode=Jt;let r=Pn(e,t);return r!==0&&(e.state=null),r},In=!0,Ln,Rn,zn=e=>{if(In){Ln=new Int32Array(512),Rn=new Int32Array(32);let t=0;for(;t<144;)e.lens[t++]=8;for(;t<256;)e.lens[t++]=9;for(;t<280;)e.lens[t++]=7;for(;t<288;)e.lens[t++]=8;for(Wt(Kt,e.lens,0,288,Ln,0,e.work,{bits:9}),t=0;t<32;)e.lens[t++]=5;Wt(qt,e.lens,0,32,Rn,0,e.work,{bits:5}),In=!1}e.lencode=Ln,e.lenbits=9,e.distcode=Rn,e.distbits=5},Bn=(e,t,n,r)=>{let i,a=e.state;return a.window===null&&(a.window=new Uint8Array(1<<a.wbits)),a.wsize===0&&(a.wsize=1<<a.wbits,a.wnext=0,a.whave=0),r>=a.wsize?(a.window.set(t.subarray(n-a.wsize,n),0),a.wnext=0,a.whave=a.wsize):(i=a.wsize-a.wnext,i>r&&(i=r),a.window.set(t.subarray(n-r,n-r+i),a.wnext),r-=i,r?(a.window.set(t.subarray(n-r,n),0),a.wnext=r,a.whave=a.wsize):(a.wnext+=i,a.wnext===a.wsize&&(a.wnext=0),a.whave<a.wsize&&(a.whave+=i))),0},Vn=(e,t)=>{let n,r,i,a,o,s,c,l,u,d,f,p,m,h,g=0,_,v,y,b,x,S,C,w,T=new Uint8Array(4),E,D,O=new Uint8Array([16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15]);if(jn(e)||!e.output||!e.input&&e.avail_in!==0)return-2;n=e.state,n.mode===on&&(n.mode=sn),o=e.next_out,i=e.output,c=e.avail_out,a=e.next_in,r=e.input,s=e.avail_in,l=n.hold,u=n.bits,d=s,f=c,w=0;e:for(;;)switch(n.mode){case Jt:if(n.wrap===0){n.mode=sn;break}for(;u<16;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}if(n.wrap&2&&l===35615){n.wbits===0&&(n.wbits=15),n.check=0,T[0]=l&255,T[1]=l>>>8&255,n.check=ut(n.check,T,2,0),l=0,u=0,n.mode=Yt;break}if(n.head&&(n.head.done=!1),!(n.wrap&1)||(((l&255)<<8)+(l>>8))%31){e.msg="incorrect header check",n.mode=wn;break}if((l&15)!=8){e.msg="unknown compression method",n.mode=wn;break}if(l>>>=4,u-=4,C=(l&15)+8,n.wbits===0&&(n.wbits=C),C>15||C>n.wbits){e.msg="invalid window size",n.mode=wn;break}n.dmax=1<<n.wbits,n.flags=0,e.adler=n.check=1,n.mode=l&512?rn:on,l=0,u=0;break;case Yt:for(;u<16;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}if(n.flags=l,(n.flags&255)!=8){e.msg="unknown compression method",n.mode=wn;break}if(n.flags&57344){e.msg="unknown header flags set",n.mode=wn;break}n.head&&(n.head.text=l>>8&1),n.flags&512&&n.wrap&4&&(T[0]=l&255,T[1]=l>>>8&255,n.check=ut(n.check,T,2,0)),l=0,u=0,n.mode=Xt;case Xt:for(;u<32;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}n.head&&(n.head.time=l>>>0),n.flags&512&&n.wrap&4&&(T[0]=l&255,T[1]=l>>>8&255,T[2]=l>>>16&255,T[3]=l>>>24&255,n.check=ut(n.check,T,4,0)),l=0,u=0,n.mode=Zt;case Zt:for(;u<16;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}n.head&&(n.head.xflags=l&255,n.head.os=l>>8),n.flags&512&&n.wrap&4&&(T[0]=l&255,T[1]=l>>>8&255,n.check=ut(n.check,T,2,0)),l=0,u=0,n.mode=Qt;case Qt:if(n.flags&1024){for(;u<16;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}n.length=l,n.head&&(n.head.extra_len=l),n.flags&512&&n.wrap&4&&(T[0]=l&255,T[1]=l>>>8&255,n.check=ut(n.check,T,2,0)),l=0,u=0}else n.head&&(n.head.extra=null);n.mode=$t;case $t:if(n.flags&1024&&(p=n.length,p>s&&(p=s),p&&(n.head&&(C=n.head.extra_len-n.length,n.head.extra||(n.head.extra=new Uint8Array(n.head.extra_len)),n.head.extra.set(r.subarray(a,a+p),C)),n.flags&512&&n.wrap&4&&(n.check=ut(n.check,r,p,a)),s-=p,a+=p,n.length-=p),n.length))break e;n.length=0,n.mode=en;case en:if(n.flags&2048){if(s===0)break e;p=0;do C=r[a+p++],n.head&&C&&n.length<65536&&(n.head.name+=String.fromCharCode(C),n.length++);while(C&&p<s);if(n.flags&512&&n.wrap&4&&(n.check=ut(n.check,r,p,a)),s-=p,a+=p,C)break e}else n.head&&(n.head.name=null);n.length=0,n.mode=tn;case tn:if(n.flags&4096){if(s===0)break e;p=0;do C=r[a+p++],n.head&&C&&n.length<65536&&(n.head.comment+=String.fromCharCode(C),n.length++);while(C&&p<s);if(n.flags&512&&n.wrap&4&&(n.check=ut(n.check,r,p,a)),s-=p,a+=p,C)break e}else n.head&&(n.head.comment=null);n.mode=nn;case nn:if(n.flags&512){for(;u<16;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}if(n.wrap&4&&l!==(n.check&65535)){e.msg="header crc mismatch",n.mode=wn;break}l=0,u=0}n.head&&(n.head.hcrc=n.flags>>9&1,n.head.done=!0),e.adler=n.check=0,n.mode=on;break;case rn:for(;u<32;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}e.adler=n.check=kn(l),l=0,u=0,n.mode=an;case an:if(n.havedict===0)return e.next_out=o,e.avail_out=c,e.next_in=a,e.avail_in=s,n.hold=l,n.bits=u,2;e.adler=n.check=1,n.mode=on;case on:if(t===5||t===6)break e;case sn:if(n.last){l>>>=u&7,u-=u&7,n.mode=xn;break}for(;u<3;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}switch(n.last=l&1,l>>>=1,--u,l&3){case 0:n.mode=cn;break;case 1:if(zn(n),n.mode=mn,t===6){l>>>=2,u-=2;break e}break;case 2:n.mode=dn;break;case 3:e.msg="invalid block type",n.mode=wn}l>>>=2,u-=2;break;case cn:for(l>>>=u&7,u-=u&7;u<32;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}if((l&65535)!=(l>>>16^65535)){e.msg="invalid stored block lengths",n.mode=wn;break}if(n.length=l&65535,l=0,u=0,n.mode=ln,t===6)break e;case ln:n.mode=un;case un:if(p=n.length){if(p>s&&(p=s),p>c&&(p=c),p===0)break e;i.set(r.subarray(a,a+p),o),s-=p,a+=p,c-=p,o+=p,n.length-=p;break}n.mode=on;break;case dn:for(;u<14;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}if(n.nlen=(l&31)+257,l>>>=5,u-=5,n.ndist=(l&31)+1,l>>>=5,u-=5,n.ncode=(l&15)+4,l>>>=4,u-=4,n.nlen>286||n.ndist>30){e.msg="too many length or distance symbols",n.mode=wn;break}n.have=0,n.mode=fn;case fn:for(;n.have<n.ncode;){for(;u<3;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}n.lens[O[n.have++]]=l&7,l>>>=3,u-=3}for(;n.have<19;)n.lens[O[n.have++]]=0;if(n.lencode=n.lendyn,n.lenbits=7,E={bits:n.lenbits},w=Wt(Gt,n.lens,0,19,n.lencode,0,n.work,E),n.lenbits=E.bits,w){e.msg="invalid code lengths set",n.mode=wn;break}n.have=0,n.mode=pn;case pn:for(;n.have<n.nlen+n.ndist;){for(;g=n.lencode[l&(1<<n.lenbits)-1],_=g>>>24,v=g>>>16&255,y=g&65535,!(_<=u);){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}if(y<16)l>>>=_,u-=_,n.lens[n.have++]=y;else{if(y===16){for(D=_+2;u<D;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}if(l>>>=_,u-=_,n.have===0){e.msg="invalid bit length repeat",n.mode=wn;break}C=n.lens[n.have-1],p=3+(l&3),l>>>=2,u-=2}else if(y===17){for(D=_+3;u<D;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}l>>>=_,u-=_,C=0,p=3+(l&7),l>>>=3,u-=3}else{for(D=_+7;u<D;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}l>>>=_,u-=_,C=0,p=11+(l&127),l>>>=7,u-=7}if(n.have+p>n.nlen+n.ndist){e.msg="invalid bit length repeat",n.mode=wn;break}for(;p--;)n.lens[n.have++]=C}}if(n.mode===wn)break;if(n.lens[256]===0){e.msg="invalid code -- missing end-of-block",n.mode=wn;break}if(n.lenbits=9,E={bits:n.lenbits},w=Wt(Kt,n.lens,0,n.nlen,n.lencode,0,n.work,E),n.lenbits=E.bits,w){e.msg="invalid literal/lengths set",n.mode=wn;break}if(n.distbits=6,n.distcode=n.distdyn,E={bits:n.distbits},w=Wt(qt,n.lens,n.nlen,n.ndist,n.distcode,0,n.work,E),n.distbits=E.bits,w){e.msg="invalid distances set",n.mode=wn;break}if(n.mode=mn,t===6)break e;case mn:n.mode=hn;case hn:if(s>=6&&c>=258){e.next_out=o,e.avail_out=c,e.next_in=a,e.avail_in=s,n.hold=l,n.bits=u,Nt(e,f),o=e.next_out,i=e.output,c=e.avail_out,a=e.next_in,r=e.input,s=e.avail_in,l=n.hold,u=n.bits,n.mode===on&&(n.back=-1);break}for(n.back=0;g=n.lencode[l&(1<<n.lenbits)-1],_=g>>>24,v=g>>>16&255,y=g&65535,!(_<=u);){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}if(v&&!(v&240)){for(b=_,x=v,S=y;g=n.lencode[S+((l&(1<<b+x)-1)>>b)],_=g>>>24,v=g>>>16&255,y=g&65535,!(b+_<=u);){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}l>>>=b,u-=b,n.back+=b}if(l>>>=_,u-=_,n.back+=_,n.length=y,v===0){n.mode=bn;break}if(v&32){n.back=-1,n.mode=on;break}if(v&64){e.msg="invalid literal/length code",n.mode=wn;break}n.extra=v&15,n.mode=gn;case gn:if(n.extra){for(D=n.extra;u<D;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}n.length+=l&(1<<n.extra)-1,l>>>=n.extra,u-=n.extra,n.back+=n.extra}n.was=n.length,n.mode=_n;case _n:for(;g=n.distcode[l&(1<<n.distbits)-1],_=g>>>24,v=g>>>16&255,y=g&65535,!(_<=u);){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}if(!(v&240)){for(b=_,x=v,S=y;g=n.distcode[S+((l&(1<<b+x)-1)>>b)],_=g>>>24,v=g>>>16&255,y=g&65535,!(b+_<=u);){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}l>>>=b,u-=b,n.back+=b}if(l>>>=_,u-=_,n.back+=_,v&64){e.msg="invalid distance code",n.mode=wn;break}n.offset=y,n.extra=v&15,n.mode=vn;case vn:if(n.extra){for(D=n.extra;u<D;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}n.offset+=l&(1<<n.extra)-1,l>>>=n.extra,u-=n.extra,n.back+=n.extra}if(n.offset>n.dmax){e.msg="invalid distance too far back",n.mode=wn;break}n.mode=yn;case yn:if(c===0)break e;if(p=f-c,n.offset>p){if(p=n.offset-p,p>n.whave&&n.sane){e.msg="invalid distance too far back",n.mode=wn;break}p>n.wnext?(p-=n.wnext,m=n.wsize-p):m=n.wnext-p,p>n.length&&(p=n.length),h=n.window}else h=i,m=o-n.offset,p=n.length;p>c&&(p=c),c-=p,n.length-=p;do i[o++]=h[m++];while(--p);n.length===0&&(n.mode=hn);break;case bn:if(c===0)break e;i[o++]=n.length,c--,n.mode=hn;break;case xn:if(n.wrap){for(;u<32;){if(s===0)break e;s--,l|=r[a++]<<u,u+=8}if(f-=c,e.total_out+=f,n.total+=f,n.wrap&4&&f&&(e.adler=n.check=n.flags?ut(n.check,i,f,o-f):ct(n.check,i,f,o-f)),f=c,n.wrap&4&&(n.flags?l:kn(l))!==n.check){e.msg="incorrect data check",n.mode=wn;break}l=0,u=0}n.mode=Sn;case Sn:if(n.wrap&&n.flags){for(;u<32;){if(s===0)break e;s--,l+=r[a++]<<u,u+=8}if(n.wrap&4&&l!==(n.total|0)){e.msg="incorrect length check",n.mode=wn;break}l=0,u=0}n.mode=Cn;case Cn:w=1;break e;case wn:w=-3;break e;case Tn:return-4;case En:default:return-2}return e.next_out=o,e.avail_out=c,e.next_in=a,e.avail_in=s,n.hold=l,n.bits=u,(n.wsize||f!==e.avail_out&&n.mode<wn&&(n.mode<xn||t!==4))&&Bn(e,e.output,e.next_out,f-e.avail_out)?(n.mode=Tn,-4):(d-=e.avail_in,f-=e.avail_out,e.total_in+=d,e.total_out+=f,n.total+=f,n.wrap&4&&f&&(e.adler=n.check=n.flags?ut(n.check,i,f,e.next_out-f):ct(n.check,i,f,e.next_out-f)),e.data_type=n.bits+(n.last?64:0)+(n.mode===on?128:0)+(n.mode===mn||n.mode===ln?256:0),(d===0&&f===0||t===4)&&w===0&&(w=-5),w)},Hn=e=>{if(jn(e))return-2;let t=e.state;return t.window&&=null,e.state=null,0},Un=(e,t)=>{let n=t.length,r,i;return jn(e)||(r=e.state,r.wrap!==0&&r.mode!==an)?-2:r.mode===an&&(i=1,i=ct(i,t,n,0),i!==r.check)?-3:Bn(e,t,n,n)?(r.mode=Tn,-4):(r.havedict=1,0)},Wn=class{constructor(){this.input=null,this.next_in=0,this.avail_in=0,this.total_in=0,this.output=null,this.next_out=0,this.avail_out=0,this.total_out=0,this.msg="",this.state=null,this.data_type=2,this.adler=0}},Gn=e=>{let t=new Uint8Array(e.reduce((e,t)=>e+t.length,0)),n=0;for(let r of e)t.set(r,n),n+=r.length;return t},Kn=Object.prototype.toString,qn={chunkSize:65536,windowBits:15,raw:!1,dictionary:new Uint8Array},Jn=class{options;err;msg;ended;started;chunks;strm;result;constructor(e={}){this.options=Object.assign({},qn,e);let t=this.options;t.raw&&t.windowBits>=0&&t.windowBits<16&&(t.windowBits=-t.windowBits,t.windowBits===0&&(t.windowBits=-15)),t.windowBits>=0&&t.windowBits<16&&!e.windowBits&&(t.windowBits+=32),t.windowBits>15&&t.windowBits<48&&(t.windowBits&15||(t.windowBits|=15)),this.err=0,this.msg="",this.ended=!1,this.started=!1,this.chunks=[],this.result=new Uint8Array,this.strm=new Wn,this.strm.avail_out=0;let n=Fn(this.strm,t.windowBits);if(n!==0)throw Error(dt[n]);Kn.call(t.dictionary)==="[object ArrayBuffer]"&&(t.dictionary=new Uint8Array(t.dictionary));let r=t.dictionary;if(t.raw&&r.length&&(n=Un(this.strm,r),n!==0))throw Error(dt[n])}push(e,t=!1){let n=this.strm,r=this.options.chunkSize,i,a,o;if(this.ended)return this.err===0;for(a=typeof t=="number"?t:t===!0?4:0,n.input=Kn.call(e)==="[object ArrayBuffer]"?new Uint8Array(e):e,n.next_in=0,n.avail_in=n.input.length,this.started||(this.started=!0,this.onStart(n));;){if(n.avail_out===0&&(n.output=new Uint8Array(r),n.next_out=0,n.avail_out=r),i=Vn(n,a),i===2){let e=this.options.dictionary;e.length&&(i=Un(n,e),i===0?i=Vn(n,a):i===-3&&(i=2))}for(;n.avail_in>0&&i===1&&n.state.wrap&2&&n.state.flags!==0&&n.input[n.next_in]!==0;)Nn(n),i=Vn(n,a);if(i===-2||i===-3||i===2||i===-4)break;if(o=n.avail_out,n.next_out&&(n.avail_out===0||i===1||a>0)&&(this.onData(n.output.length===n.next_out?n.output:n.output.subarray(0,n.next_out)),n.avail_out=0,n.next_out=0),i!==0&&i!==-5||o!==0){if(i===1){i=Hn(this.strm);break}if(n.avail_in===0){if(a===4){i=Hn(this.strm),i===0&&(i=-5);break}return!0}}}return this.err=i,this.msg=n.msg||dt[i],this.ended=!0,this.onEnd(i),i===0}onStart(e){}onData(e){this.chunks.push(e)}onEnd(e){e===0&&(this.result=Gn(this.chunks)),this.chunks=[]}},Yn=0x6054b50,Xn=33639248,Zn=67324752,Qn=65557,$n=16384,er=65536,tr=1024,nr=(e,t)=>e[t]|e[t+1]<<8,rr=(e,t)=>(nr(e,t)|nr(e,t+2)<<16)>>>0;function ir(e,t){let n=-1,i=Math.max(0,e.length-Qn);for(let t=e.length-22;t>=i;t--)if(rr(e,t)===Yn&&t+22+nr(e,t+20)===e.length){n=t;break}if(n<0)throw new r("invalid","not a zip archive");let a=nr(e,n+10),o=rr(e,n+16);if(a===65535||o===0xffffffff)throw new r("invalid","ZIP64 archives are not supported");let s=new TextDecoder,c=[],l=o;for(;l+46<=n&&rr(e,l)===Xn;){if(c.length>=t)throw new r("too-big","too many archive entries");let i=nr(e,l+28);if(i>tr)throw new r("invalid","a name in the zip directory is too long");let a=l+46+i+nr(e,l+30)+nr(e,l+32);if(a>n)throw new r("invalid","corrupt zip directory");let o=rr(e,l+20),u=rr(e,l+24),d=rr(e,l+42);if(o===0xffffffff||u===0xffffffff||d===0xffffffff)throw new r("invalid","ZIP64 archives are not supported");c.push({name:s.decode(e.subarray(l+46,l+46+i)),method:nr(e,l+10),compressedSize:o,originalSize:u,headerOffset:d,encrypted:(nr(e,l+8)&1)==1}),l=a}if(c.length!==a)throw new r("invalid","corrupt zip directory");let u=[...c].sort((e,t)=>e.headerOffset-t.headerOffset);for(let t=0;t<u.length;t++){let n=u[t],i=t+1<u.length?u[t+1].headerOffset:o,a=n.headerOffset;if((a+30<=e.length?a+30+nr(e,a+26)+nr(e,a+28):1/0)+n.compressedSize>i)throw new r("invalid","corrupt zip directory")}return c}function ar(e,t,n=w()){let i=t.headerOffset;if(i+30>e.length||rr(e,i)!==Zn)throw new r("invalid","corrupt zip entry",t.name);let a=i+30+nr(e,i+26)+nr(e,i+28),o=a+t.compressedSize;if(o>e.length)throw new r("invalid","corrupt zip entry",t.name);if(t.encrypted)throw new r("invalid","encrypted zip entry",t.name);if(t.method===0){if(t.compressedSize!==t.originalSize)throw new r("invalid","zip entry size mismatch",t.name);return T((t.originalSize>>3)+1,n),e.slice(a,o)}if(t.method!==8)throw new r("invalid","unsupported zip compression",t.name);let s=new Uint8Array(t.originalSize),c=0,l=new Jn({raw:!0,chunkSize:er});l.onData=e=>{if(c+e.length>s.length)throw new r("invalid","zip entry size mismatch",t.name);s.set(e,c),c+=e.length,T((e.length>>3)+1,n)};for(let t=a;!l.ended&&t<o;t+=$n){let r=Math.min(t+$n,o);T(1,n),v(r-t),l.push(e.subarray(t,r),r===o)}if(l.err!==0)throw new r("invalid","corrupt zip entry",t.name);if(c!==s.length)throw new r("invalid","zip entry size mismatch",t.name);return s}var or=Object.freeze({entries:8192,xmlPartBytes:16777216,mediaPartBytes:67108864,totalXmlBytes:33554432,totalBytes:536870912});function sr(e){let t=e.lastIndexOf("/");return t<0?"":e.slice(0,t)}function cr(e){let t=[];for(let n of e.split("/"))if(n!==""&&n!=="."){if(n===".."){if(t.length===0)return;t.pop()}else t.push(n)}return t.join("/")}function lr(e){let t=decodeURIComponent(e.replace(/%(2f|5c)/gi,"%00"));if(/\p{Cc}/u.test(t))throw new r("invalid","relationship target");return t}var ur="[Content_Types].xml";function dr(e,t){if(e.includes("%")&&!/%(?![0-9a-f]{2})/i.test(e))try{return lr(e).toLowerCase()}catch{T(64,t)}return e.toLowerCase()}var fr=class{zip;entries=new Map;xmlCache=new Map;relsCache=new Map;contentTypes=null;names=new Map;failures=new Map;xmlParts=new Set;relsByKind=new Map;relsById=new Map;budgets;sink;constructor(e,t,n,i,o){this.budgets=n,this.sink=i;let s=a(or,t);this.zip=e;let c=0,l=0,u=0,d=ir(e,s.entries),f=e=>e.name.toLowerCase()===ur.toLowerCase();for(let e of[...d.filter(f),...d.filter(e=>!f(e))]){let t=e.name,i=dr(t,n);this.names.has(i)||this.names.set(i,t);let a=()=>this.contentTypeOf(t)??"",d=o.xml(t,a),p=!d&&o.media(t,a);if(d||p){if(e.originalSize>(d?s.xmlPartBytes:s.mediaPartBytes))this.failures.set(t,"too-big"),this.sink.add("part-over-cap",t);else{if(d&&!f(e)&&o.apart?.(t,a)){if(u+=e.originalSize,u>s.totalXmlBytes){this.failures.set(t,"too-big"),this.sink.add("part-over-cap",t);continue}}else if(d&&(l+=e.originalSize,l>s.totalXmlBytes))throw new r("too-big","archive exceeds total XML cap");if(c+=e.originalSize,c>s.totalBytes)throw new r("too-big","archive exceeds total decompression cap");this.entries.set(t,e),d&&this.xmlParts.add(t)}}}}named(e){return this.has(e)?e:this.names.get(dr(e,this.budgets))??e}failureOf(e){return this.failures.get(e)??"invalid"}has(e){return this.entries.has(e)||this.failures.has(e)}sizeOf(e){return this.entries.get(e)?.originalSize??0}bytes(e){let t=this.maybeBytes(e);if(!t)throw new r("invalid","missing part",e);return t}maybeBytes(e){let t=this.entries.get(e);if(t&&!this.failures.has(e))try{return ar(this.zip,t,this.budgets)}catch(t){if(x(this.budgets))throw t;this.failures.set(e,"invalid"),this.sink.add("part-unreadable",e);return}}elements=new Map;readings=new Set;mayRead(e){return this.readings.has(e)?this.readAgain(e):(this.readings.add(e),!0)}readAgain(e){return s(this.budgets,"xmlElements",this.elements.get(e)??0)}xml(e){let t=this.xmlCache.get(e);if(t)return t;if(this.entries.has(e)&&!this.xmlParts.has(e))throw new r("invalid","not an XML part",e);let n=this.bytes(e),i=this.budgets.xmlElements,a=le(n,this.budgets);return this.elements.set(e,i-this.budgets.xmlElements),this.xmlCache.set(e,a),a}forgetXml(e){this.xmlCache.delete(e)}forgetAllXml(){this.xmlCache.clear()}maybeXml(e){if(this.entries.has(e)&&!this.failures.has(e))try{return this.xml(e)}catch(t){if(x(this.budgets))throw t;if(this.failures.has(e))return;this.failures.set(e,t instanceof r?t.code:"invalid"),this.sink.add(t instanceof r&&t.code==="too-big"?"part-too-big":"part-malformed",e);return}}rels(e){let t=this.relsCache.get(e);if(t)return t;let n=sr(e),i=(n?n+"/":"")+"_rels/"+e.slice(n?n.length+1:0)+".rels",a=this.names.get(dr(e,this.budgets))===e,o=e===""||a?this.named(i):i,c=[],l=0,u=this.maybeXml(o);if(u)for(let e of L(u)){if(e.name!=="Relationship")continue;let t=e.attrs.Id,i=e.attrs.Type,a=e.attrs.Target;if(e.attrs.TargetMode==="External"&&t&&i)c.push({id:t,type:i,target:a??"",external:!0});else if(t&&i&&a){if(/^[a-z][a-z0-9+.-]*:/i.test(a))l++;else{if(T(n.length>>2,this.budgets),!s(this.budgets,"xmlElements",n.length>>5))throw new r("too-big","too many relationships",o);try{let e=e=>cr(e.startsWith("/")?e:n+"/"+e),r=e(a);if(r!==void 0&&!this.has(r)&&a.includes("%")){let t=/%(?![0-9a-f]{2})/i.test(a)?void 0:e(lr(a));r=t===void 0||this.has(t)?t:r}if(r===void 0){l++;continue}c.push({id:t,type:i,target:this.named(r),external:!1})}catch{T(64,this.budgets),l++}}}}return l>0&&this.sink.add("relationship-refused",void 0,l),!u&&this.has(o)&&this.sink.add("relationships-lost",o),this.relsCache.set(e,c),c}relById(e,t){let n=this.relsById.get(e);if(!n){n=new Map;for(let t of this.rels(e))n.has(t.id)||n.set(t.id,t);this.relsById.set(e,n)}return n.get(t)}relsOfKind(e,t){let n=t+`
`+e,r=this.relsByKind.get(n);return r||(r=this.rels(e).filter(e=>!e.external&&e.type.endsWith("/"+t)),this.relsByKind.set(n,r)),r}partOfKind(e,t,n){let r=this.relsOfKind(e,t)[0]?.target;return r!==void 0&&this.has(r)?r:this.named(n)}contentTypeOf(e){if(!this.contentTypes){let e=new Map,t=new Map,n=this.maybeXml(this.named(ur));if(n){for(let r of L(n))if(r.name==="Default"){let t=r.attrs.Extension,n=r.attrs.ContentType;t&&n&&e.set(t.toLowerCase(),n)}else if(r.name==="Override"){let e=r.attrs.PartName,n=r.attrs.ContentType;e&&n&&t.set(dr(e,this.budgets).replace(/^\//,""),n)}}this.contentTypes={defaults:e,overrides:t}}let t=this.contentTypes.overrides.get(dr(e,this.budgets));if(t)return t;let n=e.lastIndexOf(".");if(!(n<0))return this.contentTypes.defaults.get(e.slice(n+1).toLowerCase())}},pr={"part-over-cap":{loss:!1,words:"part over the size limit, not read"},"part-unreadable":{loss:!1,words:"part cannot be unpacked, not read"},"part-malformed":{loss:!1,words:"part is not well-formed XML, not read"},"part-too-big":{loss:!1,words:"part not read: it, or the file up to it, holds more elements than are read, or nests too deep"},"relationship-refused":{loss:!1,words:"relationship that points outside the package, ignored"},"relationships-lost":{loss:!0,words:"a part's list of relationships cannot be read, so the parts, pictures and links it names are not shown"},"notes-cut":{loss:!0,words:"speaker notes cut short"},"notes-unreadable":{loss:!0,words:"speaker notes cannot be read"},"slides-over-cap":{loss:!0,words:"slides left out: over the limit on slides in a deck"},"slide-over-allowance":{loss:!0,words:"this slide and all after it left out: the slides together are too large"},"slide-not-in-file":{loss:!0,words:"slide left out: the file lists it and does not hold it"},"inherited-part-unreadable":{loss:!0,words:"layout, master, theme or table styles cannot be read; what the slide takes from them is missing"},"slide-unreadable":{loss:!0,words:"slide cannot be read"},"slide-failed":{loss:!0,words:"slide could not be drawn"},"slide-too-big":{loss:!0,words:"slide not drawn: over a limit on size, on work or on what it may hold or cost to paint"},"slide-stopped":{loss:!0,words:"slide not read or not drawn: the program that shows it stopped the work, at a limit of its own on time or memory"},"pages-over-cap":{loss:!1,words:"the document has more than 5,000 page breaks; what follows them is shown on the last page, or that page is left blank if it is too much for one"},"page-failed":{loss:!0,words:"a page could not be drawn"},"page-too-big":{loss:!0,words:"a page was not drawn because it, or the whole document, is too large"},"page-stopped":{loss:!0,words:"a page was not drawn: the program that shows it stopped the work, at a limit of its own on time or memory"},"page-number-unknown":{loss:!1,words:"a page or section number is shown as a dash because the file does not say reliably where its pages end"},"drawing-left-out":{loss:!0,words:"drawing of shapes, left out of the text"},"embedded-document-left-out":{loss:!0,words:"another document that this one pulls in is not shown"},"number-format-approximated":{loss:!0,words:"a list, note or page number uses an unknown number format and is shown in digits"},"picture-bullet-replaced":{loss:!0,words:"a picture used as a list bullet is shown as a round bullet"},"field-without-result":{loss:!0,words:"a field shows nothing or a dash: it has no stored result, such as an index that was never built, or its result holds for one page only"},"contents-built":{loss:!1,words:"the table of contents was never built, so it is built from the headings, without page numbers"},"part-lost":{loss:!0,words:"a part of the file cannot be read, so what it held (styles, list numbers, notes or a header) is not shown"},"layout-approximated":{loss:!1,words:"part of the layout is simplified"},"content-unread":{loss:!0,words:"text is not shown because it stands where this reader does not look"},"field-unclosed":{loss:!1,words:"a field that is never closed is ignored, and the text after it is shown"},"text-nested-too-deep":{loss:!0,words:"a text box, table or note is nested too deeply and is not shown"},"note-left-out":{loss:!0,words:"a note referenced from another note, or a note or comment from a header or a footer, is not shown"},"ruby-flattened":{loss:!1,words:"a reading above text (ruby) is shown in brackets after the text, because it stands inside another or there are too many"},"vml-approximated":{loss:!0,words:"part of a legacy drawing is drawn in a simpler form"},"master-shapes-left-out":{loss:!0,words:"shapes of the master and layouts left out: over the limit for reading them"},"builds-by-shape":{loss:!1,words:"animations by paragraph are shown for the whole shape"},"pattern-drawn-flat":{loss:!1,words:"pattern drawn as one flat color: its kind is not drawn, or the slide has too many gradients and patterns or costs too much to paint"},"gradient-drawn-flat":{loss:!1,words:"gradient drawn as one flat color: it fills a run of text that is long or may not fit on one line, or the slide has too many gradients and patterns or costs too much to paint"},"effect-not-drawn":{loss:!1,words:"shadow or other effect not drawn: the slide has too many, or already costs too much to paint"},"tile-stretched":{loss:!0,words:"tiled picture fill drawn as one stretched picture"},"columns-not-drawn":{loss:!0,words:"text set in one column: the columns are too narrow or too full, or the slide is over its limit on text in columns"},"faces-over-allowance":{loss:!1,words:"the file names more typefaces or sizes of letters than are kept; the rest are shown in one that was kept"},"languages-over-allowance":{loss:!1,words:"the document marks text as being in more than 512 languages; the rest is taken to be in the language of the text around it"},"text-not-fitted":{loss:!0,words:"text not shrunk to fit: over the limit on text to be fitted on one slide"},"dashes-drawn-solid":{loss:!0,words:"dashed line drawn solid: too many dashes or dashed borders, a slide that costs too much to paint, or dashes in an SVG that cannot be measured"},"line-drawn-thinner":{loss:!1,words:"wide line drawn thinner: the slide's wide lines have too many corners"},"outline-over-allowance":{loss:!1,words:"shape drawn as a rectangle: its outline, or the slide's outlines together, have too many segments"},"preset-as-rectangle":{loss:!0,words:"shape drawn as a rectangle: its kind is not known, or its outline cannot be drawn"},"object-unsupported":{loss:!1,words:"object of a kind that cannot be drawn"},"diagram-over-allowance":{loss:!1,words:"diagram not read: over the limit for reading diagrams"},"picture-not-in-file":{loss:!1,words:"picture is linked from outside the file, its relationship is gone, or it names no picture"},"shape-without-place":{loss:!0,words:"shape left out: it has no position of its own and none to inherit"},"shapes-over-allowance":{loss:!0,words:"shapes left out: over the limit on shapes in a deck"},"equation-flattened":{loss:!0,words:"part of an equation is of an unknown kind; its contents are written in a row"},"symbols-unknown":{loss:!0,words:"characters of a symbol font (such as Wingdings) with no known equivalent, or symbols that name no character, shown as boxes"},"link-dropped":{loss:!1,words:"link removed, its text kept: its address is missing or too long, or is no web, mail or slide link"},"table-columns-cut":{loss:!0,words:"table columns left out: over the limit on table cells in a deck"},"table-text-covered":{loss:!0,words:"text of a table cell under another cell's span left out"},"table-rows-cut":{loss:!0,words:"table rows left out: over the limit on table cells in a deck"},"chart-unreadable":{loss:!1,words:"chart cannot be read"},"chart-over-allowance":{loss:!1,words:"chart left out: the deck's charts hold more points than are read, or the slide holds too much or costs too much to paint"},"chart-series-cut":{loss:!0,words:"chart series left out: over the limit for one chart"},"chart-points-cut":{loss:!0,words:"chart points left out: over the limit for one series or for all the charts of a deck"},"chart-marks-cut":{loss:!0,words:"chart bars, markers or labels left out: over the limit for one chart"},"chart-lines-cut":{loss:!0,words:"chart lines or areas left out: more corners than one chart may have"},"chart-plots-left-out":{loss:!0,words:"part of a combined chart not drawn"},"chart-legend-cut":{loss:!0,words:"legend entries left out: no room"},"chart-labels-left-out":{loss:!0,words:"chart titles or labels left out: no room"},"chart-category-levels-cut":{loss:!0,words:"outer category levels left out"},"chart-label-text-left-out":{loss:!0,words:"label text that cannot be worked out from the chart not shown"},"chart-trendline-left-out":{loss:!0,words:"trendline not drawn"},"chart-trendline-label-left-out":{loss:!0,words:"equation or R squared of a trendline not shown"},"chart-error-bars-left-out":{loss:!0,words:"error bars not drawn"},"chart-guide-lines-left-out":{loss:!0,words:"drop lines, high-low lines, series lines or up-down bars not drawn"},"chart-drawn-plainer":{loss:!0,words:"a 3-D chart drawn flat, or a pie of pie as one pie"},"chart-data-table-left-out":{loss:!0,words:"data table under the chart not drawn"},"chart-drawings-left-out":{loss:!0,words:"shapes drawn on the chart not shown"},"chart-points-off-scale":{loss:!0,words:"chart points not drawn: they have no place on an axis"},"media-not-played":{loss:!1,words:"a movie or sound is shown by its picture and is not played"},"picture-missing":{loss:!1,words:"media part is not in the package"},"picture-unreadable":{loss:!1,words:"media part cannot be read"},"picture-type-refused":{loss:!1,words:"media of a type that is not shown"},"picture-not-converted":{loss:!1,words:"picture could not be converted"},"picture-over-cap":{loss:!1,words:"media file over the cap for one file"},"picture-url-refused":{loss:!1,words:"pictureUrl threw, or gave something other than a blob: or data: URL"},"pictures-over-allowance":{loss:!1,words:"media left out: over a limit for media on the slide or in the deck, cut to an outline of too many segments, or the slide costs too much to paint"},"picture-lost":{loss:!0,words:"picture not drawn"},"chart-lost":{loss:!0,words:"chart not drawn"},"video-lost":{loss:!0,words:"movie not drawn: no picture to show for it"},"audio-lost":{loss:!0,words:"sound not drawn: no picture to show for it"},"object-lost":{loss:!0,words:"object not drawn"},"diagram-lost":{loss:!0,words:"diagram not drawn"}},mr=80,hr=/[\p{Cc}\p{Cs}]/gu,gr=class{slide;records=new Map;add(e,t,n=1){let r=e+" "+(this.slide??""),i=this.records.get(r);if(i){i.count+=n;return}let a={code:e,loss:pr[e].loss,count:n};this.slide!==void 0&&(a.slide=this.slide),t!==void 0&&(a.detail=String(t).slice(0,mr).replace(hr,"")),this.records.set(r,a)}forget(e){for(let t of Object.keys(pr))this.records.delete(t+" "+e)}muted(e){let t=this.records;this.records=new Map;try{return e()}finally{this.records=t}}pour(e){for(let t of this.records.values())e?.add(t.code,t.detail,t.count);this.records.clear()}list(){return Array.from(this.records.values(),e=>({...e}))}};function _r(e){let t=0;for(let n of e)n.loss&&(t+=n.count);return t}var vr=["br","circle","col","ellipse","image","img","line","path","polygon","polyline","rect","stop"],yr=["a","colgroup","defs","div","linearGradient","marker","pattern","radialGradient","section","span","svg","table","tbody","td","text","tr"],br=["audio","video"],xr=["controls","data-build-step","data-name","data-speaker-notes","poster","preload"],Sr="alt.aria-label.class.colspan.cx.cy.d.data-autofit.data-failed.data-lost.fill.fill-opacity.fill-rule.font-family.font-size.font-style.font-weight.height.href.id.lengthAdjust.marker-end.marker-start.markerHeight.markerUnits.markerWidth.offset.orient.overflow.patternUnits.points.preserveAspectRatio.r.refX.refY.role.rowspan.rx.ry.src.stop-color.stroke.stroke-dasharray.stroke-linecap.stroke-linejoin.stroke-width.text-anchor.textLength.transform.viewBox.width.x.x1.x2.xmlns.y.y1.y2".split("."),Cr="-webkit-background-clip.align-self.background.background-blend-mode.background-clip.background-color.background-image.background-repeat.background-size.border.border-bottom.border-collapse.border-left.border-radius.border-right.border-top.box-shadow.clip-path.color.column-count.column-gap.direction.display.filter.font-family.font-size.font-style.font-variant.font-weight.height.inset.justify-content.left.letter-spacing.line-height.margin-bottom.margin-top.mask-composite.mask-image.min-width.object-fit.opacity.overflow.overflow-wrap.padding.padding-left.padding-right.position.tab-size.table-layout.text-align.text-decoration.text-indent.text-orientation.text-shadow.text-transform.top.transform.vertical-align.white-space.width.writing-mode".split("."),wr=[...vr,...yr],Tr=Sr,Er=Cr,Dr={empty:vr,container:yr,attributes:Sr,properties:Cr},Or=new Set(br),kr=new Set(xr),Ar=/(?![\t\n\r\x7f-\x9f])\p{Cc}|[\p{Cs}\ufffe\uffff]/gu,jr=/[&<>"'\p{Cc}\p{Cs}\ufffe\uffff]/u;function Mr(e){return jr.test(e)?e.replace(Ar,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"):e}function Nr(e){return jr.test(e)?Mr(e).replace(/"/g,"&quot;").replace(/'/g,"&#39;").replace(/[\t\n\r]/g,e=>"&#"+e.charCodeAt(0)+";"):e}var Pr=[/^(?:https?:|mailto:|#)/i,"begin with http:, https:, mailto: or #"],Fr=[/^#/,"begin with #"],Ir=[/^(?:blob|data):/,"be a blob: or data: URL"],Lr=[/^(?:#\w+|rgba?\([\d\s.,%eE+-]*\)|[a-zA-Z]+|url\(#[\w-]+\))$/,"be a color, a keyword or url(#id)"],Rr=[/^url\(#[\w-]+\)$/,"be url(#id)"],zr=new Map([["href",Ir],["src",Ir],["poster",Ir],["fill",Lr],["stroke",Lr],["stop-color",Lr],["marker-start",Rr],["marker-end",Rr]]),Br=/[;{}\\"'<>\n\r\f]|\/\*|url\(/i,Vr=/url\("(?:blob|data):[^"\\\n\r\f]*"\)/g,Hr=/'[^'\\\n\r\f]*'/g,Ur=class{styleAttribute;document;charge;painted;lettered;adopted;empty;container;attributes;properties;link;constructor(e){let t=e.names??Dr;this.empty=new Set(t.empty),this.container=new Set(t.container),this.attributes=new Set(t.attributes),this.properties=new Set(t.properties);let n=e.styleAttribute;if(n!=="style"&&!/^data-[a-z][a-z0-9-]*$/.test(n))throw TypeError("styleAttribute must be 'style' or a lowercase data-* name");if(this.attributes.has(n)||kr.has(n))throw TypeError("styleAttribute '"+n+"' is already an attribute of the markup; choose another data-* name");this.styleAttribute=n,this.document=e.document,this.charge=e.charge,this.painted=e.painted,this.lettered=e.lettered,this.adopted=e.adopted,this.link=e.links==="inside"?Fr:Pr}el(e,t,n){if(Or.has(e)){if(!this.document)throw TypeError("<"+e+"> can be written only in the self-contained document")}else if(!(n===void 0?this.empty:this.container).has(e))throw TypeError("<"+e+"> is not in the writer's lists");this.painted?.(e,t);let r="<"+e,i=0,a=e=>(this.charge(e.length),i+=e.length,e);for(let n of Object.keys(t)){let i=t[n];if(i===void 0)continue;if(typeof i=="object"){if(n!=="style")throw TypeError(n+" must be a string or a number");let e=this.styleText(i);e&&(r+=" "+this.styleAttribute+'="'+Nr(a(e))+'"');continue}if(kr.has(n)){if(!this.document)continue}else if(!this.attributes.has(n))throw TypeError(n+" is not in the writer's lists");let o=a(String(i)),s=e==="a"&&n==="href"?this.link:zr.get(n);if(s&&!s[0].test(o))throw TypeError(n+" must "+s[1]);r+=" "+n+'="'+Nr(o)+'"'}let o=n===void 0?2:e.length+4;return this.charge(Math.max(0,r.length+o-i)),n===void 0?r+"/>":r+">"+n+"</"+e+">"}text(e){this.charge(e.length),this.lettered?.(e);let t=Mr(e);return this.charge(Math.max(0,t.length-e.length)),t}foreign(e,t=0){return this.charge(Math.max(0,e.length-t)),this.adopted?.(e),e}styleText(e){let t="";for(let[n,r]of e){if(!this.properties.has(n))throw TypeError(n+" is not in the writer's lists");let e=r.replace(Ar,"");if(Br.test(e)){let t=e.replace(Vr,"");if((n==="font-family"||n==="clip-path")&&(t=t.replace(Hr,"")),Br.test(t))throw TypeError(n+": a style value may not hold ; { } \\ quotes, < > or url() other than a picture's")}t+=(t?" ":"")+n+": "+e+";"}return t}},Wr=`.slide { all: initial; display: block; position: relative; overflow: clip; color-scheme: light; color: #000; font-family: system-ui, sans-serif; font-variant-emoji: unicode; }
.slide .sh { position: absolute; box-sizing: border-box; }
.slide .sh > svg.geom { position: absolute; inset: 0; overflow: visible; }
.slide .tx { position: absolute; inset: 0; display: flex; flex-direction: column; box-sizing: border-box; }
.slide .p { margin: 0; flex-shrink: 0; tab-size: 96px; }
.slide .p { min-height: 1lh; }
.slide .cols { column-fill: auto; max-height: 100%; min-height: 0; flex-shrink: 0; }
.slide .p .bu { display: inline-block; text-indent: 0; }
.slide .tb { display: inline-flex; align-items: baseline; white-space: pre; text-indent: 0; box-sizing: border-box; padding-right: 0.3em; }
.slide .tb.to { padding-right: 0; column-gap: 0.3em; }
.slide .tb > .r, .slide .tb > .c { margin-left: auto; }
.slide .tb > .c { transform: translateX(50%); }
.slide a { color: inherit; text-decoration: none; }
`;function Gr(e){let t=Array.from(e.querySelectorAll("[data-autofit]")),n=new Set(Array.from(e.querySelectorAll('[data-autofit="cols"]'))),r=t.map(e=>e.style.justifyContent);for(let e of t)e.style.justifyContent="flex-start",e.style.zoom="";let i=t,a=1;for(;i.length>0&&a>.4;){i=i.filter(e=>e.scrollHeight>e.clientHeight+1||n.has(e)&&e.scrollWidth>e.clientWidth+1),a-=.03;for(let e of i)e.style.zoom=String(a)}t.forEach((e,t)=>{e.style.justifyContent=r[t]})}var Kr=9525;function W(e){return e/Kr}function qr(e){return e/100*(96/72)}function Jr(e){return e/6e4}function Yr(e){return e/1e5}function Xr(e,t,n){let r=e>0&&e<=400?e*1e3:e;return Math.max(t,Math.min(n,r))/1e5}function G(e){return Math.round(e*100)/100}var Zr=F({windowText:"000000",window:"FFFFFF",btnText:"000000",btnFace:"F0F0F0",menuText:"000000",menu:"F0F0F0",grayText:"6D6D6D",highlight:"0078D7",highlightText:"FFFFFF",infoText:"000000",infoBk:"FFFFE1",captionText:"000000",windowFrame:"646464"}),Qr=F(Object.fromEntries("aliceblue f0f8ff antiquewhite faebd7 aqua 00ffff aquamarine 7fffd4 azure f0ffff beige f5f5dc bisque ffe4c4 black 000000 blanchedalmond ffebcd blue 0000ff blueviolet 8a2be2 brown a52a2a burlywood deb887 cadetblue 5f9ea0 chartreuse 7fff00 chocolate d2691e coral ff7f50 cornflowerblue 6495ed cornsilk fff8dc crimson dc143c cyan 00ffff darkblue 00008b darkcyan 008b8b darkgoldenrod b8860b darkgray a9a9a9 darkgreen 006400 darkgrey a9a9a9 darkkhaki bdb76b darkmagenta 8b008b darkolivegreen 556b2f darkorange ff8c00 darkorchid 9932cc darkred 8b0000 darksalmon e9967a darkseagreen 8fbc8f darkslateblue 483d8b darkslategray 2f4f4f darkslategrey 2f4f4f darkturquoise 00ced1 darkviolet 9400d3 deeppink ff1493 deepskyblue 00bfff dimgray 696969 dimgrey 696969 dodgerblue 1e90ff firebrick b22222 floralwhite fffaf0 forestgreen 228b22 fuchsia ff00ff gainsboro dcdcdc ghostwhite f8f8ff gold ffd700 goldenrod daa520 gray 808080 green 008000 greenyellow adff2f grey 808080 honeydew f0fff0 hotpink ff69b4 indianred cd5c5c indigo 4b0082 ivory fffff0 khaki f0e68c lavender e6e6fa lavenderblush fff0f5 lawngreen 7cfc00 lemonchiffon fffacd lightblue add8e6 lightcoral f08080 lightcyan e0ffff lightgoldenrodyellow fafad2 lightgray d3d3d3 lightgreen 90ee90 lightgrey d3d3d3 lightpink ffb6c1 lightsalmon ffa07a lightseagreen 20b2aa lightskyblue 87cefa lightslategray 778899 lightslategrey 778899 lightsteelblue b0c4de lightyellow ffffe0 lime 00ff00 limegreen 32cd32 linen faf0e6 magenta ff00ff maroon 800000 mediumaquamarine 66cdaa mediumblue 0000cd mediumorchid ba55d3 mediumpurple 9370db mediumseagreen 3cb371 mediumslateblue 7b68ee mediumspringgreen 00fa9a mediumturquoise 48d1cc mediumvioletred c71585 midnightblue 191970 mintcream f5fffa mistyrose ffe4e1 moccasin ffe4b5 navajowhite ffdead navy 000080 oldlace fdf5e6 olive 808000 olivedrab 6b8e23 orange ffa500 orangered ff4500 orchid da70d6 palegoldenrod eee8aa palegreen 98fb98 paleturquoise afeeee palevioletred db7093 papayawhip ffefd5 peachpuff ffdab9 peru cd853f pink ffc0cb plum dda0dd powderblue b0e0e6 purple 800080 red ff0000 rosybrown bc8f8f royalblue 4169e1 saddlebrown 8b4513 salmon fa8072 sandybrown f4a460 seagreen 2e8b57 seashell fff5ee sienna a0522d silver c0c0c0 skyblue 87ceeb slateblue 6a5acd slategray 708090 slategrey 708090 snow fffafa springgreen 00ff7f steelblue 4682b4 tan d2b48c teal 008080 thistle d8bfd8 tomato ff6347 turquoise 40e0d0 violet ee82ee wheat f5deb3 white ffffff whitesmoke f5f5f5 yellow ffff00 yellowgreen 9acd32".split(" ").reduce((e,t,n,r)=>(n%2==0&&e.push([t,"#"+r[n+1]]),e),[])));function $r(e){if(!(e.length>24))return Qr[e.replace(/^dk(?=[A-Z])/,"dark").replace(/^lt(?=[A-Z])/,"light").replace(/^med(?=[A-Z])/,"medium").toLowerCase()]}function ei(e){let t=e.replace("#","");return{r:parseInt(t.slice(0,2),16),g:parseInt(t.slice(2,4),16),b:parseInt(t.slice(4,6),16),a:1}}function ti(e){return Math.max(0,Math.min(255,Math.round(e)))}function ni(e){if(e.a>=1){let t=e=>ti(e).toString(16).padStart(2,"0");return"#"+t(e.r)+t(e.g)+t(e.b)}return"rgba("+ti(e.r)+", "+ti(e.g)+", "+ti(e.b)+", "+Math.round(e.a*1e3)/1e3+")"}function ri(e){let t=t=>t<1||t>=e.length?Math.min(t,1):(e[t-1].pos+e[t].pos)/2,n=e.map(({color:e},n)=>{let[r=0,i=0,a=0,o=1]=e.match(/[\d.]+/g)?.map(Number)??[],s=e.startsWith("#")?ei(e):{r,g:i,b:a,a:o};return{...s,a:s.a*Math.max(0,t(n+1)-t(n))}}),r=n.reduce((e,t)=>e+t.a,0),i=e=>n.reduce((t,n)=>t+n[e]*n.a,0)/(r||1);return ni({r:i("r"),g:i("g"),b:i("b"),a:G(r)})}function ii(e){let t=e.r/255,n=e.g/255,r=e.b/255,i=Math.max(t,n,r),a=Math.min(t,n,r),o=(i+a)/2;if(i===a)return{h:0,s:0,l:o};let s=i-a,c=o>.5?s/(2-i-a):s/(i+a),l;return l=i===t?((n-r)/s+(n<r?6:0))/6:i===n?((r-t)/s+2)/6:((t-n)/s+4)/6,{h:l,s:c,l:o}}function ai(e,t,n,r){let i=(e,t,n)=>{let r=n;return r<0&&(r+=1),r>1&&--r,r<1/6?e+(t-e)*6*r:r<.5?t:r<2/3?e+(t-e)*(2/3-r)*6:e};if(t===0){let e=n*255;return{r:e,g:e,b:e,a:r}}let a=n<.5?n*(1+t):n+t-n*t,o=2*n-a;return{r:i(o,a,e+1/3)*255,g:i(o,a,e)*255,b:i(o,a,e-1/3)*255,a:r}}function oi(e){let t=e/255;return t<=.04045?t/12.92:((t+.055)/1.055)**2.4}function si(e){let t=Math.max(0,Math.min(1,e));return 255*(t<=.0031308?t*12.92:1.055*t**(1/2.4)-.055)}function ci(e,t){let n=H(t,"val");if(n===void 0&&!/^(comp|inv|gray|gamma|invGamma)$/.test(t.name))return e;let r=Yr(n??0),i=e=>Math.max(0,Math.min(1,e)),a=t=>{let n=e.hsl??ii(e),r={...n,...t(n)},a={h:(r.h%1+1)%1,s:i(r.s),l:i(r.l)};return{...ai(a.h,a.s,a.l,e.a),hsl:a}},o=t=>({r:t(e.r),g:t(e.g),b:t(e.b),a:e.a}),s=(t,n)=>({...o(e=>e),[t]:si(i(n(oi(e[t]))))});switch(t.name){case"hue":return a(()=>({h:(n??0)/216e5}));case"hueOff":return a(({h:e})=>({h:e+(n??0)/216e5}));case"sat":return a(()=>({s:r}));case"satOff":return a(({s:e})=>({s:e+r}));case"lum":return a(()=>({l:r}));case"red":return s("r",()=>r);case"redMod":return s("r",e=>e*r);case"redOff":return s("r",e=>e+r);case"green":return s("g",()=>r);case"greenMod":return s("g",e=>e*r);case"greenOff":return s("g",e=>e+r);case"blue":return s("b",()=>r);case"blueMod":return s("b",e=>e*r);case"blueOff":return s("b",e=>e+r);case"alpha":return{...e,a:i(r)};case"alphaMod":return{...e,a:i(e.a*r)};case"alphaOff":return{...e,a:i(e.a+r)};case"tint":return o(e=>si(oi(e)*r+(1-r)));case"shade":return o(e=>si(oi(e)*r));case"gamma":return o(e=>si(e/255));case"invGamma":return o(e=>oi(e)*255);case"lumMod":return a(({l:e})=>({l:e*r}));case"lumOff":return a(({l:e})=>({l:e+r}));case"satMod":return a(({s:e})=>({s:e*r}));case"hueMod":return a(({h:e})=>({h:e*r}));case"comp":return a(({h:e})=>({h:e+.5}));case"inv":return o(e=>255-e);case"gray":{let t=.299*e.r+.587*e.g+.114*e.b;return{r:t,g:t,b:t,a:e.a}}default:return e}}var li=16,ui=32;function di(e,t){T(ui);let n;switch(e.name){case"srgbClr":{let t=V(e,"val");t&&/^[0-9a-fA-F]{6}$/.test(t)&&(n=ei(t));break}case"sysClr":{let t=/^[0-9a-fA-F]{6}$/,r=V(e,"lastClr"),i=V(e,"val")??"",a=i!=="window"&&i!=="windowText"&&r&&t.test(r)?r:Zr[i];a&&t.test(a)&&(n=ei(a));break}case"schemeClr":{let r=V(e,"val");if(!r)break;let i=t.map[r]??r,a=t.scheme[i];a?n=ei(a):r==="phClr"&&(n=ei("#808080"));break}case"prstClr":{let t=V(e,"val"),r=t?$r(t):void 0;r&&(n=ei(r));break}case"hslClr":{let t=H(e,"hue"),r=H(e,"sat"),i=H(e,"lum");if(t!==void 0&&r!==void 0&&i!==void 0){let e=e=>Math.max(0,Math.min(1,e));n=ai((t/216e5%1+1)%1,e(Yr(r)),e(Yr(i)),1)}break}case"scrgbClr":{let t=H(e,"r"),r=H(e,"g"),i=H(e,"b");t!==void 0&&r!==void 0&&i!==void 0&&(n={r:si(Yr(t)),g:si(Yr(r)),b:si(Yr(i)),a:1});break}default:return}if(!(!n||e.children.length>li)){T(ui*e.children.length);for(let t of L(e))n=ci(n,t);return ni(n)}}function fi(e,t){for(let n of L(e)){let e=di(n,t);if(e!==void 0)return e}}var pi=8,mi=(e,t,n=0)=>Yr(H(e,t)??n);function hi(e){if(!e)return;let[t,n,r,i]=[mi(e,"l"),mi(e,"t"),mi(e,"r"),mi(e,"b")];return t||n||r||i?{l:t,t:n,r,b:i}:void 0}function gi(e,t){let n=n=>{let r=R(e,n);return r?fi(r,t):void 0};switch(e.name){case"grayscl":return{kind:"gray"};case"biLevel":return{kind:"biLevel",threshold:mi(e,"thresh",5e4)};case"lum":{let[t,n]=[mi(e,"bright"),mi(e,"contrast")];return t||n?{kind:"lum",bright:t,contrast:n}:void 0}case"duotone":{let[n,r]=(e.children.length===2?L(e):[]).map(e=>di(e,t));return n&&r?{kind:"duotone",dark:n,light:r}:void 0}case"clrChange":{let[t,r]=[n("clrFrom"),n("clrTo")],i=t?.startsWith("rgba")&&U(e,"useA")!==!1;return t&&r&&!i?{kind:"change",from:t,to:r}:void 0}case"blur":case"clrRepl":case"fillOverlay":case"hsl":case"tint":return{kind:"other"};default:return}}function _i(e,t){let n={},r=hi(R(e,"srcRect"));r&&(n.crop=r);let i=R(e,"stretch"),a=hi(i&&R(i,"fillRect"));a&&(n.inset=a);let o=R(e,"tile");o&&(n.tiling={sx:mi(o,"sx",1e5),sy:mi(o,"sy",1e5),tx:G(W(H(o,"tx")??0)),ty:G(W(H(o,"ty")??0)),flipX:/x/.test(V(o,"flip")??""),flipY:/y/.test(V(o,"flip")??""),align:V(o,"algn")??"tl"});let s=R(e,"blip"),c=s?R(s,"alphaModFix"):void 0,l=c?H(c,"amt"):void 0;l!==void 0&&l<1e5&&(n.opacity=G(Math.max(0,Yr(l))));let u=(s?L(s):[]).slice(0,pi).map(e=>gi(e,t)).filter(e=>e!==void 0);return u.length>0&&(n.recolor=u),n}function vi(e,t){return{...e,partPath:t}}var yi={ox:0,oy:0,sx:1,sy:1};function bi(e){return Math.abs((Jr(e)%180+180)%180-90)<45}function xi(e,t=yi){let n=(t,n)=>{let r=R(e,t);return r?H(r,n):void 0},r=(e,t)=>{let r=n("chExt",e),i=r?t*(n("ext",e)??0)/r:t;return Number.isFinite(i)?i:1},i=bi(H(e,"rot")??0),a=t=>n("chOff",t)??(R(e,"chExt")?0:n("off",t)??0);return{ox:a("x"),oy:a("y"),sx:r("cx",i?t.sy:t.sx),sy:r("cy",i?t.sx:t.sy)}}function Si(e,t=yi){if(!e)return;let n=R(e,"off"),r=R(e,"ext");if(!n||!r)return;let i=H(e,"rot"),a=H(r,"cx")??0,o=H(r,"cy")??0,[s,c]=[Math.abs(a),Math.abs(o)],l=(H(n,"x")??0)+Math.min(a,0),u=(H(n,"y")??0)+Math.min(o,0),d=i?Jr(i):0,[f,p]=bi(i??0)?[t.sy,t.sx]:[t.sx,t.sy],m=(l+s/2-t.ox)*t.sx,h=(u+c/2-t.oy)*t.sy,g=e=>G(W(Math.max(-5e9,Math.min(5e9,Number.isFinite(e)?e:0)))),_=Math.min(1,5e9/Math.max(s*f,c*p,1)),[v,y]=[s*f*_,c*p*_],b={x:g(m-v/2),y:g(h-y/2),w:g(v),h:g(y)};return Math.min(v,y)>0&&Math.min(b.w,b.h)<1&&(b.exact=[W(v),W(y)]),i&&(b.rot=G(d)),(U(e,"flipH")??!1)!==a<0&&(b.flipH=!0),(U(e,"flipV")??!1)!==o<0&&(b.flipV=!0),b}function Ci(e,t,n){let r=/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i,i=r.exec(e),a=r.exec(t);return!i||!a?e:"#"+[1,2,3].map(e=>Math.round(parseInt(i[e],16)*n+parseInt(a[e],16)*(1-n)).toString(16).padStart(2,"0")).join("")}function wi(e,t,n){let r=/^pct(\d+)$/.exec(e),i=/diagCross|openDmnd/i.test(e)?["up","down"]:/^cross$|Grid$/.test(e)&&!e.startsWith("dot")?["h","v"]:/horz$/i.test(e)?["h"]:/vert$/i.test(e)?["v"]:e.endsWith("UpDiag")?["up"]:e.endsWith("DnDiag")?["down"]:[],[a,o]=e.startsWith("dk")?[3,6]:e.startsWith("wd")?[4,10]:e.startsWith("nar")?[1.5,3]:e.startsWith("lg")?[1,10]:[1,6],s=r?Math.min(Number(r[1]),100)/100:i.length>0?Math.min(a/o*i.length,1):.5;return{type:"pattern",preset:e.slice(0,16),fg:t,bg:n,blend:Ci(t,n,s),lines:i,thick:a,pitch:o}}function Ti(e,t){let n=e?V(e,"embed"):void 0,r=n?t.archive.relById(t.partPath,n):void 0;return r&&!r.external?r.target:void 0}function Ei(e,t){let n=e?R(e,"extLst"):void 0;return Ti(n&&B(n,"svgBlip"),t)}function Di(e,t){for(let n of L(e))switch(n.name){case"noFill":return{type:"none"};case"solidFill":{let e=fi(n,t.colors);return e?{type:"solid",color:e}:void 0}case"gradFill":return ki(n,t);case"blipFill":{let e=R(n,"blip"),r=Ti(e,t);if(!r)return;let i=Ei(e,t),a=[r,i??""].some(e=>t.archive.has(e));if(t.editable&&!a)return t.sink.add("picture-not-in-file"),{type:"none"};let o=_i(n,t.colors),s={type:"image",mediaPath:r,tile:o.tiling!==void 0,...o};i&&(s.svgPath=i),U(n,"rotWithShape")===!1&&(s.level=!0);let c=o.recolor?.find(e=>e.kind==="duotone");return c&&(s.duotone=[c.dark,c.light]),s}case"pattFill":{let e=R(n,"fgClr"),r=R(n,"bgClr"),i=e?fi(e,t.colors):void 0,a=(r?fi(r,t.colors):void 0)??"#ffffff";return wi(V(n,"prst")??"",i??"#000000",a)}case"grpFill":return}}var Oi=32;function ki(e,t){let n=R(e,"gsLst");if(!n)return;let r=[];for(let e of L(n)){if(e.name!=="gs")continue;let n=Yr(H(e,"pos")??0),i=fi(e,t.colors);if(i&&r.push({pos:n,color:i}),r.length>=Oi)break}if(r.length===0)return;r.sort((e,t)=>e.pos-t.pos);let i=R(e,"path"),a=i!==void 0,o=90,s=R(e,"lin");if(s){let e=H(s,"ang");o=((e===void 0?0:Jr(e))+90)%360}let c={type:"gradient",angleDeg:G(o),stops:r,radial:a};if(s&&U(s,"scaled")&&(c.scaled=!0),U(e,"rotWithShape")===!1&&(c.level=!0),i){let t=V(i,"path");t==="circle"?c.circle=!0:c.path=t==="rect"?"rect":"shape";let n=R(e,"tileRect"),r=(e,t)=>Yr((n&&(H(n,e)??0)+(H(n,t)??0))??0);(r("l","r")||r("t","b"))&&(c.tileSize={w:G(1-r("l","r")),h:G(1-r("t","b"))});let a=R(i,"fillToRect");if(a){let e=e=>Yr(H(a,e)??0);c.focus={x:G((e("l")+1-e("r"))/2),y:G((e("t")+1-e("b"))/2)}}}return c}var Ai=F({solid:"solid",dash:"dashed",dashDot:"dashed",lgDash:"dashed",lgDashDot:"dashed",lgDashDotDot:"dashed",sysDash:"dashed",sysDashDot:"dashed",sysDashDotDot:"dashed",dot:"dotted",sysDot:"dotted"}),ji=F({dot:[1,3],dash:[4,3],lgDash:[8,3],dashDot:[4,3,1,3],lgDashDot:[8,3,1,3],lgDashDotDot:[8,3,1,3,1,3],sysDot:[1,1],sysDash:[3,1],sysDashDot:[3,1,1,1],sysDashDotDot:[3,1,1,1,1,1]}),Mi=F({sm:2,med:3,lg:5});function Ni(e){let t=e?V(e,"type"):void 0;if(!(!e||t!=="triangle"&&t!=="stealth"&&t!=="arrow"&&t!=="diamond"&&t!=="oval"))return{type:t,w:Mi[V(e,"w")??"med"]??3,len:Mi[V(e,"len")??"med"]??3}}var Pi=8;function Fi(e){let t=(e?L(e):[]).slice(0,Pi).flatMap(e=>[H(e,"d"),H(e,"sp")]).map(e=>G(Math.max(Yr(e??0),0)));return t.some((e,t)=>t%2==1&&e>0)?t:void 0}function Ii(e){let t={},n=e?R(e,"prstDash"):void 0,r=n?ji[V(n,"val")??""]:void 0;r&&(t.dashArray=r.slice());let i=Fi(e?R(e,"custDash"):void 0);i&&(t.dashArray=i);let a=e?V(e,"cmpd"):void 0;(a==="dbl"||a==="thickThin"||a==="thinThick"||a==="tri")&&(t.compound=a);let o=Ni(e?R(e,"headEnd"):void 0);o&&(t.head=o);let s=Ni(e?R(e,"tailEnd"):void 0);s&&(t.tail=s);let c=e?V(e,"cap"):void 0;(c==="rnd"||c==="sq")&&(t.cap=c==="rnd"?"round":"square");let l=["round","bevel","miter"].find(t=>e&&R(e,t));return l&&(t.join=l),t}var Li=240;function Ri(e){return e===void 0?1:Math.min(Math.max(G(W(e)),.5),Li)}function zi(e,t,n){if(!e||R(e,"noFill"))return;let r=R(e,"solidFill"),i=R(e,"gradFill"),a=!r&&i?ki(i,t):void 0,o=a?.type==="gradient"?a:void 0,s=r?fi(r,t.colors):o?.stops[0]?.color;if(!s)return;let c=Wi(e,n,s);return o&&(c.gradient=o),c}function Bi(e,t,n,r){let i=zi(e,r,t);if(i||!n||(H(n,"idx")??0)<=0||e&&R(e,"noFill"))return i;let a=fi(n,r.colors);if(!a||t&&R(t,"noFill"))return;if(!t||R(t,"pattFill")||!a.startsWith("#"))return Wi(e,t,a);let o=ia(r.colors,a),s=zi(t,{...r,colors:o}),c=s&&Wi(e,t,s.color);return s?.gradient&&c?{...c,gradient:s.gradient}:c}var Vi=[["prstDash","custDash"],["round","bevel","miter"],["headEnd"],["tailEnd"]],Hi=["noFill","solidFill","gradFill","pattFill"];function Ui(e){let t=e.flatMap(e=>R(e,"ln")??[]),n=e=>t.flatMap(t=>e.flatMap(e=>R(t,e)??[])).slice(0,1);return t.length<2?t[0]:{name:"ln",attrs:Object.assign({},...t.map(e=>e.attrs).reverse()),children:[Hi,...Vi].flatMap(n),text:""}}function Wi(e,t,n){let r=n=>{let r=e=>e&&n.map(t=>R(e,t)).find(Boolean),i=r(e)??r(t);return i?[i]:[]},i={name:"ln",attrs:{...t?.attrs,...e?.attrs},children:Vi.flatMap(r),text:""},a=Ii(i),o=R(i,"prstDash"),s=Gi(o?V(o,"val"):void 0);return{width:Ri(H(i,"w")),color:n,dash:s==="solid"&&a.dashArray?"dashed":s,...a}}function Gi(e){return e&&Ai[e]||"solid"}function Ki(e,t){let n=R(e,"effectLst"),r=n?R(n,"glow"):void 0,i=r?fi(r,t.colors):void 0,a=G(W((r?H(r,"rad"):void 0)??0));return i&&a>0?{dx:0,dy:0,blur:a,color:i}:void 0}function qi(e){let t=R(e,"effectLst"),n=t?R(t,"softEdge"):void 0,r=G(W((n?H(n,"rad"):void 0)??0));return r>0?r:void 0}function Ji(e){let t=R(e,"effectLst"),n=t?R(t,"reflection"):void 0;if(!n)return;let r=e=>G(Math.min(Math.max(Yr(H(n,e)??1e5),0),1)),i=e=>G(Math.max(W(H(n,e)??0),0));return{opacity:r("stA"),length:r("endPos"),gap:i("dist"),blur:i("blurRad")}}var Yi=108e5;function Xi(e,t){let n=R(t,"scene3d"),r=n&&R(n,"camera"),i=r&&R(r,"rot"),[a=0,o=0,s=0]=["lat","lon","rev"].map(e=>i&&H(i,e));if(a%Yi!==0||o%Yi!==0){let n=R(t,"sp3d"),r=W((n&&H(n,"extrusionH"))??0);e.seen={lat:Jr(a),lon:Jr(o),depth:r}}else s&&(e.rot=G((e.rot??0)-Jr(s))),o===Yi&&(e.flipH=!e.flipH),a===Yi&&(e.flipV=!e.flipV)}function Zi(e,t){let n=n=>R(e,n)??(t&&R(t,n)),r=n("sp3d"),i=n("scene3d"),a=i&&R(i,"camera"),o=a&&R(a,"rot");return r!==void 0&&(R(r,"bevelT")!==void 0||(H(r,"extrusionH")??0)>0)||a!==void 0&&V(a,"prst")!=="orthographicFront"||o!==void 0&&["lat","lon"].some(e=>(H(o,e)??0)%Yi)}var Qi=["angle","slope"];function $i(e,t){let n=n=>R(e,n)??(t&&R(t,n)),[r,i]=[n("sp3d"),n("scene3d")],a=r&&R(r,"bevelT");if(!a)return;let[o,s]=["w","h"].map(e=>G(W(H(a,e)??76200))),c=i&&R(i,"lightRig"),l=(c&&V(c,"dir"))??"t",u=(e,t)=>l.includes(e)?-1:+!!l.includes(t);return o>0&&s>0?{width:o,height:s,rounded:!Qi.includes(V(a,"prst")??"circle"),light:[u("l","r"),u("t","b")]}:void 0}function ea(e,t,n="outerShdw"){if(!e)return;let r=R(e,"effectLst");if(!r)return;let i=R(r,n);if(!i)return;let a=fi(i,t.colors)??"rgba(0, 0, 0, 0.4)",o=W(H(i,"dist")??0),s=Jr(H(i,"dir")??0)*Math.PI/180,c={dx:G(o*Math.cos(s)),dy:G(o*Math.sin(s)),blur:G(Math.max(W(H(i,"blurRad")??0),0)),color:a},[l,u]=[H(i,"sx")??1e5,H(i,"sy")??1e5];(l!==1e5||u!==1e5)&&(c.scale=[G(Yr(l)),G(Yr(u))]);let[d,f]=[H(i,"kx")??0,H(i,"ky")??0];return(d||f)&&(c.skew=[G(Jr(d)),G(Jr(f))]),(c.scale??c.skew)&&(c.align=V(i,"algn")?.slice(0,3)??"b"),U(i,"rotWithShape")===!1&&(c.level=!0),c}var ta=/^(https?:|mailto:)/i,na=/^ppaction:\/\/hlinkshowjump\?jump=(first|last|next|previous)slide$/;function ra(e,t,n){if(!e)return;let r=V(e,"action"),i=t.editable?na.exec(r??"")?.[1]:void 0;if(i)return{href:"#"+i};let a=V(e,"id");if(a){let e=t.archive.relById(t.partPath,a);if(e){if(e.external){if(e.target.length<=2048&&ta.test(e.target))return t.linkless?void 0:{href:e.target};t.sink.add("link-dropped");return}let r=n?.get(e.target);if(r!==void 0&&!t.linkless)return{href:"#slide-"+r}}}t.editable&&r&&!/^ppaction:\/\/(noaction|media)/.test(r)&&t.sink.add("link-dropped")}function ia(e,t){return{map:e.map,scheme:Object.assign(Object.create(e.scheme),{phClr:t})}}var aa=new WeakMap;function oa(e,t){let n=H(e,"idx")??0,r=fi(e,t.colors);if(n<=0)return;let i=n>1e3?t.bgFillStyles?.[n-1001]:t.fillStyles?.[n-1];if(i&&r&&/^#[0-9a-fA-F]{6}$/.test(r)){let e=aa.get(i);e||aa.set(i,e=new Map);let n=r+"|"+JSON.stringify(t.colors.map);if(e.has(n))return e.get(n);let a={...t,partPath:t.themePath??t.partPath,colors:ia(t.colors,r)},o=Di({name:"wrap",attrs:{},children:[i],text:""},a)??{type:"solid",color:r};return o.type==="gradient"&&Object.freeze(o.stops),e.set(n,Object.freeze(o)),o}return r?{type:"solid",color:r}:void 0}var sa=Array.from(" !\u2200#\u2203%&\u220B()\u2217+,\u2212./0123456789:;<=>?\u2245\u0391\u0392\u03A7\u0394\u0395\u03A6\u0393\u0397\u0399\u03D1\u039A\u039B\u039C\u039D\u039F\u03A0\u0398\u03A1\u03A3\u03A4\u03A5\u03C2\u03A9\u039E\u03A8\u0396[\u2234]\u22A5_\u203E\u03B1\u03B2\u03C7\u03B4\u03B5\u03C6\u03B3\u03B7\u03B9\u03D5\u03BA\u03BB\u03BC\u03BD\u03BF\u03C0\u03B8\u03C1\u03C3\u03C4\u03C5\u03D6\u03C9\u03BE\u03C8\u03B6{|}\u223C"),ca=Array.from("\u20AC\u03D2\u2032\u2264\u2044\u221E\u0192\u2663\u2666\u2665\u2660\u2194\u2190\u2191\u2192\u2193\u00B0\u00B1\u2033\u2265\u00D7\u221D\u2202\u2022\u00F7\u2260\u2261\u2248\u2026\u2502\u2500\u21B5\u2135\u2111\u211C\u2118\u2297\u2295\u2205\u2229\u222A\u2283\u2287\u2284\u2282\u2286\u2208\u2209\u2220\u2207\u00AE\u00A9\u2122\u220F\u221A\u22C5\u00AC\u2227\u2228\u21D4\u21D0\u21D1\u21D2\u21D3\u25CA\u3008\u00AE\u00A9\u2122\u2211\u239B\u239C\u239D\u23A1\u23A2\u23A3\u23A7\u23A8\u23A9\u23AA \u3009\u222B\u2320\u23AE\u2321\u239E\u239F\u23A0\u23A4\u23A5\u23A6\u23AB\u23AC\u23AD"),la={33:"\u270F",34:"\u2702",35:"\u2701",36:"\uD83D\uDC53",37:"\uD83D\uDD14",38:"\uD83D\uDCD6",39:"\uD83D\uDD6F",40:"\u260E",41:"\u2706",42:"\u2709",44:"\uD83D\uDCEA",45:"\uD83D\uDCEB",46:"\uD83D\uDCEC",47:"\uD83D\uDCED",48:"\uD83D\uDCC1",49:"\uD83D\uDCC2",50:"\uD83D\uDCC4",53:"\uD83D\uDDC4",54:"\u231B",55:"\u2328",56:"\uD83D\uDDB1",58:"\uD83D\uDCBB",60:"\uD83D\uDCBE",62:"\u2707",63:"\u270D",65:"\u270C",66:"\uD83D\uDC4C",67:"\uD83D\uDC4D",68:"\uD83D\uDC4E",69:"\u261C",70:"\u261E",71:"\u261D",72:"\u261F",73:"\uD83D\uDD90",74:"\u263A",75:"\uD83D\uDE10",76:"\u2639",77:"\uD83D\uDCA3",78:"\u2620",79:"\u2690",81:"\u2708",82:"\u263C",83:"\uD83D\uDCA7",84:"\u2744",86:"\u271E",88:"\u2720",89:"\u2721",90:"\u262A",91:"\u262F",92:"\u0950",93:"\u2638",108:"\u25CF",109:"\u274D",110:"\u25A0",111:"\u25A1",112:"\u25A1",113:"\u2751",114:"\u2752",115:"\u2B27",116:"\u29EB",117:"\u25C6",118:"\u2756",119:"\u2B25",120:"\u2327",122:"\u2318",123:"\u2740",124:"\u273F",125:"\u275D",126:"\u275E",128:"\u24EA",129:"\u2460",130:"\u2461",131:"\u2462",132:"\u2463",133:"\u2464",134:"\u2465",135:"\u2466",136:"\u2467",137:"\u2468",138:"\u2469",139:"\u24FF",140:"\u2776",141:"\u2777",142:"\u2778",143:"\u2779",144:"\u277A",145:"\u277B",146:"\u277C",147:"\u277D",148:"\u277E",149:"\u277F",158:"\u00B7",159:"\u2022",160:"\u25AA",161:"\u25CB",162:"\u25CB",163:"\u25CB",164:"\u25C9",165:"\u25CE",167:"\u25AA",168:"\u25FB",170:"\u2726",171:"\u2605",172:"\u2736",173:"\u2734",174:"\u2739",175:"\u2735",177:"\u2316",178:"\u27E1",179:"\u2311",181:"\u272A",182:"\u2730",213:"\u232B",214:"\u2326",216:"\u27A2",220:"\u27B2",223:"\u2190",224:"\u2192",225:"\u2191",226:"\u2193",227:"\u2196",228:"\u2197",229:"\u2199",230:"\u2198",231:"\uD83E\uDC50",232:"\u2794",233:"\uD83E\uDC51",234:"\uD83E\uDC53",235:"\u2196",236:"\u2197",237:"\u2199",238:"\u2198",239:"\u21E6",240:"\u21E8",241:"\u21E7",242:"\u21E9",243:"\u2B04",244:"\u21F3",249:"\u25AD",250:"\u25AB",251:"\u2718",252:"\u2713",253:"\u2612",254:"\u2611"},ua={79:"\u2717",80:"\u2713",81:"\u2612",82:"\u2611",105:"\u24EA",106:"\u2460",107:"\u2461",108:"\u2462",109:"\u2463",110:"\u2464",111:"\u2465",112:"\u2466",113:"\u2467",114:"\u2468",115:"\u2469",116:"\u24FF",117:"\u2776",118:"\u2777",119:"\u2778",120:"\u2779",121:"\u277A",122:"\u277B",123:"\u277C",124:"\u277D",125:"\u277E",126:"\u277F",149:"\u00B7",150:"\u2022",151:"\u25CF",152:"\u25CF",153:"\u25CB",154:"\u25CB",155:"\u25CB",156:"\u25CB",157:"\u2299",158:"\u29BF",159:"\u25AA",160:"\u25AA",161:"\u25A0",162:"\u25A0",163:"\u25A1",164:"\u25A1",165:"\u25A1",166:"\u25A1",168:"\u25A3",173:"\u2B29",174:"\u2B25",175:"\u25C7"},da={...Object.fromEntries([33,102,137,141,145,149,153,157,161,209,217,225].flatMap(e=>Array.from("\u2190\u2192\u2191\u2193",(t,n)=>[e+n,t]))),90:"\u21E6",91:"\u21E8",112:"\u25B2",113:"\u25BC",114:"\u25B3",115:"\u25BD",116:"\u25C0",117:"\u25B6",118:"\u25C1",119:"\u25B7",120:"\u25E3",121:"\u25E2",122:"\u25E4",123:"\u25E5",124:"\u25C0",125:"\u25B6",126:"\u25B2",128:"\u25BC",129:"\u25B2",130:"\u25BC",131:"\u25C0",132:"\u25B6",134:"\u27A4",173:"\u25AC",180:"\u2794"},fa=Object.fromEntries([...Array.from("\u260E\u261B\u261E\u2605\u25CF\u25A0\u25B2\u25BC\u25C6\u25D7",(e,t)=>["%*+Hlnstuw".charCodeAt(t),e]),...Array.from("\u2663\u2666\u2665\u2660\u2460\u2461\u2462\u2463\u2464\u2465\u2466\u2467\u2468\u2469",(e,t)=>[168+t,e]),...Array.from("\u2192\u2194\u2195",(e,t)=>[213+t,e])]),pa=e=>fa[e]??(e>32&&e<=126?String.fromCharCode(e+9952):e>=161&&e<=254&&e!==240?String.fromCharCode(e+9920):void 0);function ma(e){if(!(!e||e.length>32))switch(e.trim().toLowerCase()){case"symbol":case"symbolmt":case"symbolps":return"symbol";case"wingdings":return"wingdings";case"wingdings 2":return"wingdings2";case"wingdings 3":return"wingdings3";case"monotype sorts":case"zapfdingbats":case"zapf dingbats":return"dingbats";case"webdings":case"mt extra":case"marlett":return"untabled";default:return}}function ha(e,t){if(e==="wingdings")return la[t];if(e==="wingdings2")return ua[t];if(e==="wingdings3")return da[t];if(e==="dingbats")return pa(t);if(e==="untabled")return;let n=t>=32&&t<=126?sa[t-32]:t>=160&&t<=254?ca[t-160]:void 0;return n===" "?void 0:n}function ga(e,t,n){T((e.length>>1)+1);let r=e=>{let r=e.codePointAt(0),i=r>=61472&&r<=61695?r-61440:n&&r<=255?r:-1;return i>32?ha(t,i)??"\u25AF":i===32?" ":e},i=[];for(let t=0;t<e.length;t+=_a){let n=e.slice(t,t+_a);i.push(Array.from(n,r).join("")),v(n.length)}return i.join("")}var _a=4096;function va(e,t){return t?{...e,...t}:e}function ya(e,t){if(e)return e==="+mj-lt"?t.majorFont:e==="+mn-lt"?t.minorFont:e.startsWith("+")?t.scriptFonts?.[e]:e.slice(0,128)}var ba=[["ea","eastAsianFont","eastAsianFaces"],["cs","complexFont","complexFaces"]],xa=35,Sa=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u,Ca=/[\u0590-\u07bf\u0900-\u0eff\u1000-\u109f\u1780-\u17ff\ufb1d-\ufdff\ufe70-\ufefc]/,wa=/[\p{Script=Hiragana}\p{Script=Katakana}]/u,Ta=/\p{Script=Hangul}/u,Ea="Arab Hebr Syrc Thaa Deva Beng Guru Gujr Orya Taml Telu Knda Mlym Sinh Thai Laoo Mymr Khmr".split(" ").map(e=>({code:e,re:new RegExp(String.raw`\p{Script=${e}}`,"u")}));function Da(e,t){let n=e==="major"?"+mj":"+mn";return{fontFamily:e==="major"?t.majorFont:t.minorFont,fontKind:void 0,eastAsianFont:t.scriptFonts?.[n+"-ea"],complexFont:t.scriptFonts?.[n+"-cs"],eastAsianFaces:t.facesByScript?.[n],complexFaces:t.facesByScript?.[n]}}function Oa(e,t=""){return wa.test(e)?"Jpan":Ta.test(e)||t.startsWith("ko")?"Hang":t.startsWith("ja")?"Jpan":/^zh-(TW|HK|MO|Hant)/i.test(t)?"Hant":"Hans"}function ka(e,t){if(Sa.test(e))return t.eastAsianFont??t.eastAsianFaces?.[Oa(e,t.lang)];if(!Ca.test(e))return;let n=Ea.find(({re:t})=>t.test(e));return t.complexFont??(n&&t.complexFaces?.[n.code])}var Aa=1e3;function ja(e){return Math.min(G(qr(Math.max(e,100))),Aa)}var Ma=[[/^wavy/,"wavy"],[/^dbl/,"double"],[/^dotted/,"dotted"],[/dash/i,"dashed"]];function Na(e=0){let[t,n]=[e>>4&15,e&3];return n===1||t===3&&n!==2?"mono":[void 0,"serif","sans","sans","script"][t]}function Pa(e,t,n){let r={};if(!e)return r;let i=H(e,"sz");i!==void 0&&(r.fontSize=ja(i));let a=U(e,"b");a!==void 0&&(r.bold=a);let o=U(e,"i");o!==void 0&&(r.italic=o);let s=V(e,"u");s!==void 0&&(r.underline=s!=="none",r.underlineStyle=Ma.find(([e])=>e.test(s))?.[1]);let c=R(e,"uFill"),l=c?R(c,"solidFill"):void 0;(l||R(e,"uFillTx"))&&(r.underlineColor=l&&fi(l,t.colors));let u=R(e,"ln");u&&(r.outline=zi(u,t));let d=V(e,"strike");d!==void 0&&(r.strike=d!=="noStrike");let f=H(e,"spc");if(f!==void 0){let t=/[a-z]$/.test(V(e,"spc")??"")?f/127:f;r.letterSpacing=G(Math.min(Math.max(t,-4e5),4e5)/100*(96/72))}let p=H(e,"baseline");p!==void 0&&(r.baseline=p>0?"super":p<0?"sub":"none");let m=V(e,"cap");(m==="all"||m==="small"||m==="none")&&(r.caps=m);let h=R(e,"latin"),g=ya(h?V(h,"typeface"):void 0,t);g&&(r.fontFamily=g,r.fontKind=Na(h&&H(h,"pitchFamily")));for(let[n,i,a]of ba){let o=R(e,n),s=o?V(o,"typeface"):void 0,c=ya(s,t);c?r[i]=c:s?.startsWith("+")&&t.facesByScript&&(r[i]=void 0,r[a]=t.facesByScript[s.slice(0,3)])}let _=V(e,"lang");_&&_.length<=xa&&(r.lang=_);let v=R(e,"sym"),y=ya(v?V(v,"typeface"):void 0,t);y&&(r.symFont=y);let b=R(e,"solidFill");if(b){let e=fi(b,t.colors);e&&(r.color=e,r.gradient=void 0,r.texture=void 0)}else if(R(e,"noFill"))r.color="transparent",r.gradient=void 0,r.texture=void 0;else{let n=Di(e,t);n?.type==="gradient"?(r.gradient=n,r.texture=void 0):(n?.type==="image"||n?.type==="pattern")&&(r.texture=n,t.editable&&(r.gradient=void 0))}let x=R(e,"effectLst");x&&(r.shadow=ea(e,t),r.glow=Ki(e,t),r.otherEffect=x.children.some(e=>e.name!=="outerShdw"&&e.name!=="glow"));let S=R(e,"highlight");if(S){let e=fi(S,t.colors);e&&(r.highlight=e)}let C=R(e,"hlinkClick"),w=ra(C,t,n);if(w&&(r.link=w),C&&(V(C,"id")||V(C,"action"))){let e=B(C,"hlinkClr"),n=e&&V(e,"val")==="tx"?void 0:t.colors.scheme[t.colors.map.hlink??"hlink"];n&&(r.color=n,r.gradient=void 0,r.texture=void 0),r.underline=!0}return r}var Fa=(e,t)=>e.includes("\uF0E0")&&!/[\ue000-\uf8ff]/.test(e.replaceAll("\uF0E0",""))&&!/awesome|icon|icomoon|mdl2|glyph|symbol/i.test(t);function Ia(e,t,n){let r={text:t},i=n??1,a=ma(e.fontFamily),o=a??ma(e.symFont)??(Fa(t,[e.fontFamily,e.symFont].join())?"wingdings":void 0);o&&(r.text=ga(t,o,a!==void 0),r.text.includes("\u25AF")&&!t.includes("\u25AF")&&(r.unknownGlyphs=!0)),e.fontFamily&&!a&&(r.fontFamily=e.fontFamily);let s=ka(t,e);return s&&(r.scriptFont=s),e.lang&&(r.lang=e.lang),r.fontSize=G((e.fontSize??24)*i),e.bold&&(r.bold=!0),e.italic&&(r.italic=!0),e.underline&&(r.underline=!0,(e.underlineStyle||e.underlineColor)&&(r.underlineLook={style:e.underlineStyle,color:e.underlineColor})),e.texture&&(r.texture=e.texture),e.otherEffect&&(r.otherEffect=!0),e.outline&&(r.outline=e.outline),e.fontKind&&(r.fontKind=e.fontKind),e.strike&&(r.strike=!0),r.color=e.color??"#000000",e.gradient&&(r.gradient=e.gradient),e.highlight&&(r.highlight=e.highlight),e.letterSpacing!==void 0&&(r.letterSpacing=e.letterSpacing),e.baseline&&e.baseline!=="none"&&(r.baseline=e.baseline),e.shadow&&(r.shadow=e.shadow),e.glow&&(r.glow=e.glow),e.caps&&e.caps!=="none"&&(r.caps=e.caps),e.link&&(r.link=e.link),r}var La={bentArrow:{av:"adj1 25000; adj2 25000; adj3 25000; adj4 43750",gd:`a2 pin 0 adj2 50000
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      a3 pin 0 adj3 50000
      th */ ss a1 100000
      aw2 */ ss a2 100000
      th2 */ th 1 2
      dh2 +- aw2 0 th2
      ah */ ss a3 100000
      bw +- r 0 ah
      bh +- b 0 dh2
      bs min bw bh
      maxAdj4 */ 100000 bs ss
      a4 pin 0 adj4 maxAdj4
      bd */ ss a4 100000
      bd3 +- bd 0 th
      bd2 max bd3 0
      x3 +- th bd2 0
      x4 +- r 0 ah
      y3 +- dh2 th 0
      y4 +- y3 dh2 0
      y5 +- dh2 bd 0`,paths:["M l b L l y5 A bd bd cd2 cd4 L x4 dh2 L x4 t L r aw2 L x4 y4 L x4 y3 L x3 y3 A bd2 bd2 3cd4 -5400000 L th b Z"]},bentUpArrow:{av:"adj1 25000; adj2 25000; adj3 25000",gd:`a1 pin 0 adj1 50000
      a2 pin 0 adj2 50000
      a3 pin 0 adj3 50000
      y1 */ ss a3 100000
      dx1 */ ss a2 50000
      x1 +- r 0 dx1
      dx3 */ ss a2 100000
      x3 +- r 0 dx3
      dx2 */ ss a1 200000
      x2 +- x3 0 dx2
      x4 +- x3 dx2 0
      dy2 */ ss a1 100000
      y2 +- b 0 dy2`,rect:"l y2 x4 b",paths:["M l y2 L x2 y2 L x2 y1 L x1 y1 L x3 t L r y1 L x4 y1 L x4 b L l b Z"]},leftUpArrow:{av:"adj1 25000; adj2 25000; adj3 25000",gd:`a2 pin 0 adj2 50000
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      maxAdj3 +- 100000 0 maxAdj1
      a3 pin 0 adj3 maxAdj3
      x1 */ ss a3 100000
      dx2 */ ss a2 50000
      x2 +- r 0 dx2
      y2 +- b 0 dx2
      dx4 */ ss a2 100000
      x4 +- r 0 dx4
      y4 +- b 0 dx4
      dx3 */ ss a1 200000
      x3 +- x4 0 dx3
      x5 +- x4 dx3 0
      y3 +- y4 0 dx3
      y5 +- y4 dx3 0
      il */ dx3 x1 dx4`,rect:"il y3 x4 y5",paths:["M l y4 L x1 y2 L x1 y3 L x3 y3 L x3 x1 L x2 x1 L x4 t L r x1 L x5 x1 L x5 y5 L x1 y5 L x1 b Z"]},leftRightUpArrow:{av:"adj1 25000; adj2 25000; adj3 25000",gd:`a2 pin 0 adj2 50000
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      q1 +- 100000 0 maxAdj1
      maxAdj3 */ q1 1 2
      a3 pin 0 adj3 maxAdj3
      x1 */ ss a3 100000
      dx2 */ ss a2 100000
      x2 +- hc 0 dx2
      x5 +- hc dx2 0
      dx3 */ ss a1 200000
      x3 +- hc 0 dx3
      x4 +- hc dx3 0
      x6 +- r 0 x1
      dy2 */ ss a2 50000
      y2 +- b 0 dy2
      y4 +- b 0 dx2
      y3 +- y4 0 dx3
      y5 +- y4 dx3 0
      il */ dx3 x1 dx2
      ir +- r 0 il`,rect:"il y3 ir y5",paths:["M l y4 L x1 y2 L x1 y3 L x3 y3 L x3 x1 L x2 x1 L hc t L x5 x1 L x4 x1 L x4 y3 L x6 y3 L x6 y2 L r y4 L x6 b L x6 y5 L x1 y5 L x1 b Z"]},quadArrow:{av:"adj1 22500; adj2 22500; adj3 22500",gd:`a2 pin 0 adj2 50000
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      q1 +- 100000 0 maxAdj1
      maxAdj3 */ q1 1 2
      a3 pin 0 adj3 maxAdj3
      x1 */ ss a3 100000
      dx2 */ ss a2 100000
      x2 +- hc 0 dx2
      x5 +- hc dx2 0
      dx3 */ ss a1 200000
      x3 +- hc 0 dx3
      x4 +- hc dx3 0
      x6 +- r 0 x1
      y2 +- vc 0 dx2
      y5 +- vc dx2 0
      y3 +- vc 0 dx3
      y4 +- vc dx3 0
      y6 +- b 0 x1
      il */ dx3 x1 dx2
      ir +- r 0 il`,rect:"il y3 ir y4",paths:["M l vc L x1 y2 L x1 y3 L x3 y3 L x3 x1 L x2 x1 L hc t L x5 x1 L x4 x1 L x4 y3 L x6 y3 L x6 y2 L r vc L x6 y5 L x6 y4 L x4 y4 L x4 y6 L x5 y6 L hc b L x2 y6 L x3 y6 L x3 y4 L x1 y4 L x1 y5 Z"]},circularArrow:{av:"adj1 12500; adj2 1142319; adj3 20457681; adj4 10800000; adj5 12500",gd:`a5 pin 0 adj5 25000
      maxAdj1 */ a5 2 1
      a1 pin 0 adj1 maxAdj1
      enAng pin 1 adj3 21599999
      stAng pin 0 adj4 21599999
      th */ ss a1 100000
      thh */ ss a5 100000
      th2 */ th 1 2
      rw1 +- wd2 th2 thh
      rh1 +- hd2 th2 thh
      rw2 +- rw1 0 th
      rh2 +- rh1 0 th
      rw3 +- rw2 th2 0
      rh3 +- rh2 th2 0
      wtH sin rw3 enAng
      htH cos rh3 enAng
      dxH cat2 rw3 htH wtH
      dyH sat2 rh3 htH wtH
      xH +- hc dxH 0
      yH +- vc dyH 0
      rI min rw2 rh2
      u1 */ dxH dxH 1
      u2 */ dyH dyH 1
      u3 */ rI rI 1
      u4 +- u1 0 u3
      u5 +- u2 0 u3
      u6 */ u4 u5 u1
      u7 */ u6 1 u2
      u8 +- 1 0 u7
      u9 sqrt u8
      u10 */ u4 1 dxH
      u11 */ u10 1 dyH
      u12 +/ 1 u9 u11
      u13 at2 1 u12
      u14 +- u13 21600000 0
      u15 ?: u13 u13 u14
      u16 +- u15 0 enAng
      u17 +- u16 21600000 0
      u18 ?: u16 u16 u17
      u19 +- u18 0 cd2
      u20 +- u18 0 21600000
      u21 ?: u19 u20 u18
      maxAng abs u21
      aAng pin 0 adj2 maxAng
      ptAng +- enAng aAng 0
      wtA sin rw3 ptAng
      htA cos rh3 ptAng
      dxA cat2 rw3 htA wtA
      dyA sat2 rh3 htA wtA
      xA +- hc dxA 0
      yA +- vc dyA 0
      wtE sin rw1 stAng
      htE cos rh1 stAng
      dxE cat2 rw1 htE wtE
      dyE sat2 rh1 htE wtE
      xE +- hc dxE 0
      yE +- vc dyE 0
      dxG cos thh ptAng
      dyG sin thh ptAng
      xG +- xH dxG 0
      yG +- yH dyG 0
      dxB cos thh ptAng
      dyB sin thh ptAng
      xB +- xH 0 dxB
      yB +- yH 0 dyB
      sx1 +- xB 0 hc
      sy1 +- yB 0 vc
      sx2 +- xG 0 hc
      sy2 +- yG 0 vc
      rO min rw1 rh1
      x1O */ sx1 rO rw1
      y1O */ sy1 rO rh1
      x2O */ sx2 rO rw1
      y2O */ sy2 rO rh1
      dxO +- x2O 0 x1O
      dyO +- y2O 0 y1O
      dO mod dxO dyO 0
      q1 */ x1O y2O 1
      q2 */ x2O y1O 1
      DO +- q1 0 q2
      q3 */ rO rO 1
      q4 */ dO dO 1
      q5 */ q3 q4 1
      q6 */ DO DO 1
      q7 +- q5 0 q6
      q8 max q7 0
      sdelO sqrt q8
      ndyO */ dyO -1 1
      sdyO ?: ndyO -1 1
      q9 */ sdyO dxO 1
      q10 */ q9 sdelO 1
      q11 */ DO dyO 1
      dxF1 +/ q11 q10 q4
      q12 +- q11 0 q10
      dxF2 */ q12 1 q4
      adyO abs dyO
      q13 */ adyO sdelO 1
      q14 */ DO dxO -1
      dyF1 +/ q14 q13 q4
      q15 +- q14 0 q13
      dyF2 */ q15 1 q4
      q16 +- x2O 0 dxF1
      q17 +- x2O 0 dxF2
      q18 +- y2O 0 dyF1
      q19 +- y2O 0 dyF2
      q20 mod q16 q18 0
      q21 mod q17 q19 0
      q22 +- q21 0 q20
      dxF ?: q22 dxF1 dxF2
      dyF ?: q22 dyF1 dyF2
      sdxF */ dxF rw1 rO
      sdyF */ dyF rh1 rO
      xF +- hc sdxF 0
      yF +- vc sdyF 0
      x1I */ sx1 rI rw2
      y1I */ sy1 rI rh2
      x2I */ sx2 rI rw2
      y2I */ sy2 rI rh2
      dxI +- x2I 0 x1I
      dyI +- y2I 0 y1I
      dI mod dxI dyI 0
      v1 */ x1I y2I 1
      v2 */ x2I y1I 1
      DI +- v1 0 v2
      v3 */ rI rI 1
      v4 */ dI dI 1
      v5 */ v3 v4 1
      v6 */ DI DI 1
      v7 +- v5 0 v6
      v8 max v7 0
      sdelI sqrt v8
      v9 */ sdyO dxI 1
      v10 */ v9 sdelI 1
      v11 */ DI dyI 1
      dxC1 +/ v11 v10 v4
      v12 +- v11 0 v10
      dxC2 */ v12 1 v4
      adyI abs dyI
      v13 */ adyI sdelI 1
      v14 */ DI dxI -1
      dyC1 +/ v14 v13 v4
      v15 +- v14 0 v13
      dyC2 */ v15 1 v4
      v16 +- x1I 0 dxC1
      v17 +- x1I 0 dxC2
      v18 +- y1I 0 dyC1
      v19 +- y1I 0 dyC2
      v20 mod v16 v18 0
      v21 mod v17 v19 0
      v22 +- v21 0 v20
      dxC ?: v22 dxC1 dxC2
      dyC ?: v22 dyC1 dyC2
      sdxC */ dxC rw2 rI
      sdyC */ dyC rh2 rI
      xC +- hc sdxC 0
      yC +- vc sdyC 0
      ist0 at2 sdxC sdyC
      ist1 +- ist0 21600000 0
      istAng ?: ist0 ist0 ist1
      isw1 +- stAng 0 istAng
      isw2 +- isw1 0 21600000
      iswAng ?: isw1 isw2 isw1
      p1 +- xF 0 xC
      p2 +- yF 0 yC
      p3 mod p1 p2 0
      p4 */ p3 1 2
      p5 +- p4 0 thh
      xGp ?: p5 xF xG
      yGp ?: p5 yF yG
      xBp ?: p5 xC xB
      yBp ?: p5 yC yB
      en0 at2 sdxF sdyF
      en1 +- en0 21600000 0
      en2 ?: en0 en0 en1
      sw0 +- en2 0 stAng
      sw1 +- sw0 21600000 0
      swAng ?: sw0 sw0 sw1
      idx cos rw1 2700000
      idy sin rh1 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M xE yE A rw1 rh1 stAng swAng L xGp yGp L xA yA L xBp yBp L xC yC A rw2 rh2 istAng iswAng Z"]},leftCircularArrow:{av:"adj1 12500; adj2 -1142319; adj3 1142319; adj4 10800000; adj5 12500",gd:`a5 pin 0 adj5 25000
      maxAdj1 */ a5 2 1
      a1 pin 0 adj1 maxAdj1
      enAng pin 1 adj3 21599999
      stAng pin 0 adj4 21599999
      th */ ss a1 100000
      thh */ ss a5 100000
      th2 */ th 1 2
      rw1 +- wd2 th2 thh
      rh1 +- hd2 th2 thh
      rw2 +- rw1 0 th
      rh2 +- rh1 0 th
      rw3 +- rw2 th2 0
      rh3 +- rh2 th2 0
      wtH sin rw3 enAng
      htH cos rh3 enAng
      dxH cat2 rw3 htH wtH
      dyH sat2 rh3 htH wtH
      xH +- hc dxH 0
      yH +- vc dyH 0
      rI min rw2 rh2
      u1 */ dxH dxH 1
      u2 */ dyH dyH 1
      u3 */ rI rI 1
      u4 +- u1 0 u3
      u5 +- u2 0 u3
      u6 */ u4 u5 u1
      u7 */ u6 1 u2
      u8 +- 1 0 u7
      u9 sqrt u8
      u10 */ u4 1 dxH
      u11 */ u10 1 dyH
      u12 +/ 1 u9 u11
      u13 at2 1 u12
      u14 +- u13 21600000 0
      u15 ?: u13 u13 u14
      u16 +- u15 0 enAng
      u17 +- u16 21600000 0
      u18 ?: u16 u16 u17
      u19 +- u18 0 cd2
      u20 +- u18 0 21600000
      u21 ?: u19 u20 u18
      u22 abs u21
      minAng */ u22 -1 1
      u23 abs adj2
      a2 */ u23 -1 1
      aAng pin minAng a2 0
      ptAng +- enAng aAng 0
      wtA sin rw3 ptAng
      htA cos rh3 ptAng
      dxA cat2 rw3 htA wtA
      dyA sat2 rh3 htA wtA
      xA +- hc dxA 0
      yA +- vc dyA 0
      wtE sin rw1 stAng
      htE cos rh1 stAng
      dxE cat2 rw1 htE wtE
      dyE sat2 rh1 htE wtE
      xE +- hc dxE 0
      yE +- vc dyE 0
      wtD sin rw2 stAng
      htD cos rh2 stAng
      dxD cat2 rw2 htD wtD
      dyD sat2 rh2 htD wtD
      xD +- hc dxD 0
      yD +- vc dyD 0
      dxG cos thh ptAng
      dyG sin thh ptAng
      xG +- xH dxG 0
      yG +- yH dyG 0
      dxB cos thh ptAng
      dyB sin thh ptAng
      xB +- xH 0 dxB
      yB +- yH 0 dyB
      sx1 +- xB 0 hc
      sy1 +- yB 0 vc
      sx2 +- xG 0 hc
      sy2 +- yG 0 vc
      rO min rw1 rh1
      x1O */ sx1 rO rw1
      y1O */ sy1 rO rh1
      x2O */ sx2 rO rw1
      y2O */ sy2 rO rh1
      dxO +- x2O 0 x1O
      dyO +- y2O 0 y1O
      dO mod dxO dyO 0
      q1 */ x1O y2O 1
      q2 */ x2O y1O 1
      DO +- q1 0 q2
      q3 */ rO rO 1
      q4 */ dO dO 1
      q5 */ q3 q4 1
      q6 */ DO DO 1
      q7 +- q5 0 q6
      q8 max q7 0
      sdelO sqrt q8
      ndyO */ dyO -1 1
      sdyO ?: ndyO -1 1
      q9 */ sdyO dxO 1
      q10 */ q9 sdelO 1
      q11 */ DO dyO 1
      dxF1 +/ q11 q10 q4
      q12 +- q11 0 q10
      dxF2 */ q12 1 q4
      adyO abs dyO
      q13 */ adyO sdelO 1
      q14 */ DO dxO -1
      dyF1 +/ q14 q13 q4
      q15 +- q14 0 q13
      dyF2 */ q15 1 q4
      q16 +- x2O 0 dxF1
      q17 +- x2O 0 dxF2
      q18 +- y2O 0 dyF1
      q19 +- y2O 0 dyF2
      q20 mod q16 q18 0
      q21 mod q17 q19 0
      q22 +- q21 0 q20
      dxF ?: q22 dxF1 dxF2
      dyF ?: q22 dyF1 dyF2
      sdxF */ dxF rw1 rO
      sdyF */ dyF rh1 rO
      xF +- hc sdxF 0
      yF +- vc sdyF 0
      x1I */ sx1 rI rw2
      y1I */ sy1 rI rh2
      x2I */ sx2 rI rw2
      y2I */ sy2 rI rh2
      dxI +- x2I 0 x1I
      dyI +- y2I 0 y1I
      dI mod dxI dyI 0
      v1 */ x1I y2I 1
      v2 */ x2I y1I 1
      DI +- v1 0 v2
      v3 */ rI rI 1
      v4 */ dI dI 1
      v5 */ v3 v4 1
      v6 */ DI DI 1
      v7 +- v5 0 v6
      v8 max v7 0
      sdelI sqrt v8
      v9 */ sdyO dxI 1
      v10 */ v9 sdelI 1
      v11 */ DI dyI 1
      dxC1 +/ v11 v10 v4
      v12 +- v11 0 v10
      dxC2 */ v12 1 v4
      adyI abs dyI
      v13 */ adyI sdelI 1
      v14 */ DI dxI -1
      dyC1 +/ v14 v13 v4
      v15 +- v14 0 v13
      dyC2 */ v15 1 v4
      v16 +- x1I 0 dxC1
      v17 +- x1I 0 dxC2
      v18 +- y1I 0 dyC1
      v19 +- y1I 0 dyC2
      v20 mod v16 v18 0
      v21 mod v17 v19 0
      v22 +- v21 0 v20
      dxC ?: v22 dxC1 dxC2
      dyC ?: v22 dyC1 dyC2
      sdxC */ dxC rw2 rI
      sdyC */ dyC rh2 rI
      xC +- hc sdxC 0
      yC +- vc sdyC 0
      ist0 at2 sdxC sdyC
      ist1 +- ist0 21600000 0
      istAng0 ?: ist0 ist0 ist1
      isw1 +- stAng 0 istAng0
      isw2 +- isw1 21600000 0
      iswAng0 ?: isw1 isw1 isw2
      istAng +- istAng0 iswAng0 0
      iswAng +- 0 0 iswAng0
      p1 +- xF 0 xC
      p2 +- yF 0 yC
      p3 mod p1 p2 0
      p4 */ p3 1 2
      p5 +- p4 0 thh
      xGp ?: p5 xF xG
      yGp ?: p5 yF yG
      xBp ?: p5 xC xB
      yBp ?: p5 yC yB
      en0 at2 sdxF sdyF
      en1 +- en0 21600000 0
      en2 ?: en0 en0 en1
      sw0 +- en2 0 stAng
      sw1 +- sw0 0 21600000
      swAng ?: sw0 sw1 sw0
      stAng0 +- stAng swAng 0
      swAng0 +- 0 0 swAng
      idx cos rw1 2700000
      idy sin rh1 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M xE yE L xD yD A rw2 rh2 istAng iswAng L xBp yBp L xA yA L xGp yGp L xF yF A rw1 rh1 stAng0 swAng0 Z"]},leftRightCircularArrow:{av:"adj1 12500; adj2 1142319; adj3 20457681; adj4 11942319; adj5 12500",gd:`a5 pin 0 adj5 25000
      maxAdj1 */ a5 2 1
      a1 pin 0 adj1 maxAdj1
      enAng pin 1 adj3 21599999
      stAng pin 0 adj4 21599999
      th */ ss a1 100000
      thh */ ss a5 100000
      th2 */ th 1 2
      rw1 +- wd2 th2 thh
      rh1 +- hd2 th2 thh
      rw2 +- rw1 0 th
      rh2 +- rh1 0 th
      rw3 +- rw2 th2 0
      rh3 +- rh2 th2 0
      wtH sin rw3 enAng
      htH cos rh3 enAng
      dxH cat2 rw3 htH wtH
      dyH sat2 rh3 htH wtH
      xH +- hc dxH 0
      yH +- vc dyH 0
      rI min rw2 rh2
      u1 */ dxH dxH 1
      u2 */ dyH dyH 1
      u3 */ rI rI 1
      u4 +- u1 0 u3
      u5 +- u2 0 u3
      u6 */ u4 u5 u1
      u7 */ u6 1 u2
      u8 +- 1 0 u7
      u9 sqrt u8
      u10 */ u4 1 dxH
      u11 */ u10 1 dyH
      u12 +/ 1 u9 u11
      u13 at2 1 u12
      u14 +- u13 21600000 0
      u15 ?: u13 u13 u14
      u16 +- u15 0 enAng
      u17 +- u16 21600000 0
      u18 ?: u16 u16 u17
      u19 +- u18 0 cd2
      u20 +- u18 0 21600000
      u21 ?: u19 u20 u18
      maxAng abs u21
      aAng pin 0 adj2 maxAng
      ptAng +- enAng aAng 0
      wtA sin rw3 ptAng
      htA cos rh3 ptAng
      dxA cat2 rw3 htA wtA
      dyA sat2 rh3 htA wtA
      xA +- hc dxA 0
      yA +- vc dyA 0
      dxG cos thh ptAng
      dyG sin thh ptAng
      xG +- xH dxG 0
      yG +- yH dyG 0
      dxB cos thh ptAng
      dyB sin thh ptAng
      xB +- xH 0 dxB
      yB +- yH 0 dyB
      sx1 +- xB 0 hc
      sy1 +- yB 0 vc
      sx2 +- xG 0 hc
      sy2 +- yG 0 vc
      rO min rw1 rh1
      x1O */ sx1 rO rw1
      y1O */ sy1 rO rh1
      x2O */ sx2 rO rw1
      y2O */ sy2 rO rh1
      dxO +- x2O 0 x1O
      dyO +- y2O 0 y1O
      dO mod dxO dyO 0
      q1 */ x1O y2O 1
      q2 */ x2O y1O 1
      DO +- q1 0 q2
      q3 */ rO rO 1
      q4 */ dO dO 1
      q5 */ q3 q4 1
      q6 */ DO DO 1
      q7 +- q5 0 q6
      q8 max q7 0
      sdelO sqrt q8
      ndyO */ dyO -1 1
      sdyO ?: ndyO -1 1
      q9 */ sdyO dxO 1
      q10 */ q9 sdelO 1
      q11 */ DO dyO 1
      dxF1 +/ q11 q10 q4
      q12 +- q11 0 q10
      dxF2 */ q12 1 q4
      adyO abs dyO
      q13 */ adyO sdelO 1
      q14 */ DO dxO -1
      dyF1 +/ q14 q13 q4
      q15 +- q14 0 q13
      dyF2 */ q15 1 q4
      q16 +- x2O 0 dxF1
      q17 +- x2O 0 dxF2
      q18 +- y2O 0 dyF1
      q19 +- y2O 0 dyF2
      q20 mod q16 q18 0
      q21 mod q17 q19 0
      q22 +- q21 0 q20
      dxF ?: q22 dxF1 dxF2
      dyF ?: q22 dyF1 dyF2
      sdxF */ dxF rw1 rO
      sdyF */ dyF rh1 rO
      xF +- hc sdxF 0
      yF +- vc sdyF 0
      x1I */ sx1 rI rw2
      y1I */ sy1 rI rh2
      x2I */ sx2 rI rw2
      y2I */ sy2 rI rh2
      dxI +- x2I 0 x1I
      dyI +- y2I 0 y1I
      dI mod dxI dyI 0
      v1 */ x1I y2I 1
      v2 */ x2I y1I 1
      DI +- v1 0 v2
      v3 */ rI rI 1
      v4 */ dI dI 1
      v5 */ v3 v4 1
      v6 */ DI DI 1
      v7 +- v5 0 v6
      v8 max v7 0
      sdelI sqrt v8
      v9 */ sdyO dxI 1
      v10 */ v9 sdelI 1
      v11 */ DI dyI 1
      dxC1 +/ v11 v10 v4
      v12 +- v11 0 v10
      dxC2 */ v12 1 v4
      adyI abs dyI
      v13 */ adyI sdelI 1
      v14 */ DI dxI -1
      dyC1 +/ v14 v13 v4
      v15 +- v14 0 v13
      dyC2 */ v15 1 v4
      v16 +- x1I 0 dxC1
      v17 +- x1I 0 dxC2
      v18 +- y1I 0 dyC1
      v19 +- y1I 0 dyC2
      v20 mod v16 v18 0
      v21 mod v17 v19 0
      v22 +- v21 0 v20
      dxC ?: v22 dxC1 dxC2
      dyC ?: v22 dyC1 dyC2
      sdxC */ dxC rw2 rI
      sdyC */ dyC rh2 rI
      xC +- hc sdxC 0
      yC +- vc sdyC 0
      ist0 at2 sdxC sdyC
      ist1 +- ist0 21600000 0
      istAng ?: ist0 ist0 ist1
      p1 +- xF 0 xC
      p2 +- yF 0 yC
      p3 mod p1 p2 0
      p4 */ p3 1 2
      p5 +- p4 0 thh
      xGp ?: p5 xF xG
      yGp ?: p5 yF yG
      xBp ?: p5 xC xB
      yBp ?: p5 yC yB
      en0 at2 sdxF sdyF
      en1 +- en0 21600000 0
      en2 ?: en0 en0 en1
      od0 +- en2 0 enAng
      od1 +- od0 21600000 0
      od2 ?: od0 od0 od1
      st0 +- stAng 0 od2
      st1 +- st0 21600000 0
      st2 ?: st0 st0 st1
      sw0 +- en2 0 st2
      sw1 +- sw0 21600000 0
      swAng ?: sw0 sw0 sw1
      id0 +- istAng 0 enAng
      id1 +- id0 0 21600000
      id2 ?: id0 id1 id0
      ien0 +- stAng 0 id2
      ien1 +- ien0 0 21600000
      ien2 ?: ien1 ien1 ien0
      isw1 +- ien2 0 istAng
      isw2 +- isw1 0 21600000
      iswAng ?: isw1 isw2 isw1
      wtE sin rw1 st2
      htE cos rh1 st2
      dxE cat2 rw1 htE wtE
      dyE sat2 rh1 htE wtE
      xE +- hc dxE 0
      yE +- vc dyE 0
      wtD sin rw2 ien2
      htD cos rh2 ien2
      dxD cat2 rw2 htD wtD
      dyD sat2 rh2 htD wtD
      xD +- hc dxD 0
      yD +- vc dyD 0
      wtI sin rw3 stAng
      htI cos rh3 stAng
      dxI2 cat2 rw3 htI wtI
      dyI2 sat2 rh3 htI wtI
      xI +- hc dxI2 0
      yI +- vc dyI2 0
      aL +- stAng 0 aAng
      wtL sin rw3 aL
      htL cos rh3 aL
      dxL cat2 rw3 htL wtL
      dyL sat2 rh3 htL wtL
      xL +- hc dxL 0
      yL +- vc dyL 0
      dxK cos thh aL
      dyK sin thh aL
      xK +- xI dxK 0
      yK +- yI dyK 0
      xJ +- xI 0 dxK
      yJ +- yI 0 dyK
      xKp ?: p5 xE xK
      yKp ?: p5 yE yK
      xJp ?: p5 xD xJ
      yJp ?: p5 yD yJ
      idx cos rw1 2700000
      idy sin rh1 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M xL yL L xKp yKp L xE yE A rw1 rh1 st2 swAng L xGp yGp L xA yA L xBp yBp L xC yC A rw2 rh2 istAng iswAng L xJp yJp Z"]},stripedRightArrow:{av:"adj1 50000; adj2 50000",gd:`maxAdj2 */ 84375 w ss
      a1 pin 0 adj1 100000
      a2 pin 0 adj2 maxAdj2
      x4 */ ss 5 32
      dx5 */ ss a2 100000
      x5 +- r 0 dx5
      dy1 */ h a1 200000
      y1 +- vc 0 dy1
      y2 +- vc dy1 0
      dx6 */ dy1 dx5 hd2
      x6 +- r 0 dx6`,rect:"x4 y1 x6 y2",paths:["M l y1 L ssd32 y1 L ssd32 y2 L l y2 Z M ssd16 y1 L ssd8 y1 L ssd8 y2 L ssd16 y2 Z M x4 y1 L x5 y1 L x5 t L r vc L x5 b L x5 y2 L x4 y2 Z"]},swooshArrow:{av:"adj1 25000; adj2 16667",gd:`a1 pin 1 adj1 75000
      maxAdj2 */ 70000 w ss
      a2 pin 0 adj2 maxAdj2
      ad1 */ h a1 100000
      ad2 */ ss a2 100000
      xB +- r 0 ad2
      yB +- t ssd8 0
      alfa */ cd4 1 14
      dx0 tan ssd8 alfa
      xC +- xB 0 dx0
      dx1 tan ad1 alfa
      yF +- yB ad1 0
      xF +- xB dx1 0
      xE +- xF dx0 0
      yE +- yF ssd8 0
      dy2 */ yE 1 2
      dy3 */ h 1 20
      yD +- t dy2 dy3
      dy4 */ hd6 1 1
      yP1 +- hd6 dy4 0
      xP1 val wd6
      dy5 */ hd6 1 2
      yP2 +- yF dy5 0
      xP2 val wd4`,paths:["M l b Q xP1 yP1 xB yB L xC t L r yD L xE yE L xF yF Q xP2 yP2 l b Z"]},mathDivide:{av:"adj1 23520; adj2 5880; adj3 11760",gd:`a1 pin 1000 adj1 36745
      ma1 +- 0 0 a1
      ma3h +/ 73490 ma1 4
      ma3w */ 36745 w h
      maxAdj3 min ma3h ma3w
      a3 pin 1000 adj3 maxAdj3
      m4a3 */ -4 a3 1
      maxAdj2 +- 73490 m4a3 a1
      a2 pin 0 adj2 maxAdj2
      dy1 */ h a1 200000
      yg */ h a2 100000
      rad */ h a3 100000
      dx1 */ w 73490 200000
      y3 +- vc 0 dy1
      y4 +- vc dy1 0
      a +- yg rad 0
      y2 +- y3 0 a
      y1 +- y2 0 rad
      y5 +- b 0 y1
      x1 +- hc 0 dx1
      x3 +- hc dx1 0`,rect:"x1 y3 x3 y4",paths:["M hc y1 A rad rad 3cd4 21600000 Z M hc y5 A rad rad cd4 21600000 Z M x1 y3 L x3 y3 L x3 y4 L x1 y4 Z"]},mathEqual:{av:"adj1 23520; adj2 11760",gd:`a1 pin 0 adj1 36745
      2a1 */ a1 2 1
      mAdj2 +- 100000 0 2a1
      a2 pin 0 adj2 mAdj2
      dy1 */ h a1 100000
      dy2 */ h a2 200000
      dx1 */ w 73490 200000
      y2 +- vc 0 dy2
      y3 +- vc dy2 0
      y1 +- y2 0 dy1
      y4 +- y3 dy1 0
      x1 +- hc 0 dx1
      x2 +- hc dx1 0`,rect:"x1 y1 x2 y4",paths:["M x1 y1 L x2 y1 L x2 y2 L x1 y2 Z M x1 y3 L x2 y3 L x2 y4 L x1 y4 Z"]},mathMultiply:{av:"adj1 23520",gd:`a1 pin 0 adj1 51965
      th */ ss a1 100000
      a at2 w h
      sa sin 1 a
      ca cos 1 a
      ta tan 1 a
      dl mod w h 0
      rw */ dl 51965 100000
      lM +- dl 0 rw
      xM */ ca lM 2
      yM */ sa lM 2
      dxAM */ sa th 2
      dyAM */ ca th 2
      xA +- xM 0 dxAM
      yA +- yM dyAM 0
      xB +- xM dxAM 0
      yB +- yM 0 dyAM
      xBC +- hc 0 xB
      yBC */ xBC ta 1
      yC +- yBC yB 0
      xD +- r 0 xB
      xE +- r 0 xA
      yFE +- vc 0 yA
      xFE */ yFE 1 ta
      xF +- xE 0 xFE
      xL +- xA xFE 0
      yG +- b 0 yA
      yH +- b 0 yB
      yI +- b 0 yC`,rect:"xA yB xE yH",paths:["M xA yA L xB yB L hc yC L xD yB L xE yA L xF vc L xE yG L xD yH L hc yI L xB yH L xA yG L xL vc Z"]},mathNotEqual:{av:"adj1 23520; adj2 6600000; adj3 11760",gd:`a1 pin 0 adj1 50000
      crAng pin 4200000 adj2 6600000
      2a1 */ a1 2 1
      maxAdj3 +- 100000 0 2a1
      a3 pin 0 adj3 maxAdj3
      dy1 */ h a1 100000
      dy2 */ h a3 200000
      dx1 */ w 73490 200000
      x1 +- hc 0 dx1
      x8 +- hc dx1 0
      y2 +- vc 0 dy2
      y3 +- vc dy2 0
      y1 +- y2 0 dy1
      y4 +- y3 dy1 0
      cadj2 +- crAng 0 cd4
      xadj2 tan hd2 cadj2
      len mod xadj2 hd2 0
      bhw */ len dy1 hd2
      bhw2 */ bhw 1 2
      x7 +- hc xadj2 bhw2
      dx67 */ xadj2 y1 hd2
      x6 +- x7 0 dx67
      dx57 */ xadj2 y2 hd2
      x5 +- x7 0 dx57
      dx47 */ xadj2 y3 hd2
      x4 +- x7 0 dx47
      dx37 */ xadj2 y4 hd2
      x3 +- x7 0 dx37
      rx7 +- x7 bhw 0
      rx6 +- x6 bhw 0
      rx5 +- x5 bhw 0
      rx4 +- x4 bhw 0
      rx3 +- x3 bhw 0
      dx7 */ dy1 hd2 len
      rxt +- x7 dx7 0
      lxt +- rx7 0 dx7
      rx ?: cadj2 rxt rx7
      lx ?: cadj2 x7 lxt
      dy3 */ dy1 xadj2 len
      dy4 +- 0 0 dy3
      ry ?: cadj2 dy3 t
      ly ?: cadj2 t dy4
      dlx +- w 0 rx
      drx +- w 0 lx
      dly +- h 0 ry
      dry +- h 0 ly`,rect:"x1 y1 x8 y4",paths:["M x1 y1 L x6 y1 L lx ly L rx ry L rx6 y1 L x8 y1 L x8 y2 L rx5 y2 L rx4 y3 L x8 y3 L x8 y4 L rx3 y4 L drx dry L dlx dly L x3 y4 L x1 y4 L x1 y3 L x4 y3 L x5 y2 L x1 y2 Z"]},corner:{av:"adj1 50000; adj2 50000",gd:`maxAdj1 */ 100000 h ss
      maxAdj2 */ 100000 w ss
      a1 pin 0 adj1 maxAdj1
      a2 pin 0 adj2 maxAdj2
      x1 */ ss a2 100000
      dy1 */ ss a1 100000
      y1 +- b 0 dy1
      d +- w 0 h
      it ?: d y1 t
      ir ?: d r x1`,rect:"l it ir b",paths:["M l t L x1 t L x1 y1 L r y1 L r b L l b Z"]},halfFrame:{av:"adj1 33333; adj2 33333",gd:`maxAdj2 */ 100000 w ss
      a2 pin 0 adj2 maxAdj2
      x1 */ ss a2 100000
      g1 */ h x1 w
      g2 +- h 0 g1
      maxAdj1 */ 100000 g2 ss
      a1 pin 0 adj1 maxAdj1
      y1 */ ss a1 100000
      dx2 */ y1 w h
      x2 +- r 0 dx2
      dy2 */ x1 h w
      y2 +- b 0 dy2`,paths:["M l t L r t L x2 y1 L x1 y1 L x1 y2 L l b Z"]},diagStripe:{av:"adj 50000",gd:`a pin 0 adj 100000
      x2 */ w a 100000
      x3 +/ x2 r 2
      y2 */ h a 100000
      y3 +/ y2 b 2`,rect:"l t x3 y3",paths:["M l y2 L x2 t L r t L l b Z"]},nonIsoscelesTrapezoid:{av:"adj1 25000; adj2 25000",gd:`maxAdj */ 50000 w ss
      a1 pin 0 adj1 maxAdj
      a2 pin 0 adj2 maxAdj
      x2 */ ss a1 100000
      dx3 */ ss a2 100000
      x3 +- r 0 dx3
      il */ wd3 a1 maxAdj
      adjm max a1 a2
      it */ hd3 adjm maxAdj
      irt */ wd3 a2 maxAdj
      ir +- r 0 irt`,rect:"il it ir b",paths:["M l b L x2 t L x3 t L r b Z"]},pieWedge:{gd:`g1 cos w 13500000
      g2 sin h 13500000
      x1 +- r g1 0
      y1 +- b g2 0`,rect:"x1 y1 r b",paths:["M l b A w h cd2 cd4 L r b Z"]}},Ra={triangle:{av:"adj 50000",gd:`a pin 0 adj 100000
      x1 */ w a 200000
      x2 */ w a 100000
      x3 +- x1 wd2 0`,rect:"x1 vc x3 b",paths:["M l b L x2 t L r b Z"]},rtTriangle:{gd:`it */ h 7 12
      ir */ w 7 12
      ib */ h 11 12`,rect:"wd12 it ir ib",paths:["M l b L l t L r b Z"]},parallelogram:{av:"adj 25000",gd:`maxAdj */ 100000 w ss
      a pin 0 adj maxAdj
      x1 */ ss a 200000
      x2 */ ss a 100000
      x6 +- r 0 x1
      x5 +- r 0 x2
      x3 */ x5 1 2
      x4 +- r 0 x3
      q1 */ 5 a maxAdj
      q2 +/ 1 q1 12
      il */ q2 w 1
      it */ q2 h 1
      ir +- r 0 il
      ib +- b 0 it
      q3 */ h hc x2
      y1 pin 0 q3 h
      y2 +- b 0 y1`,rect:"il it ir ib",paths:["M l b L x2 t L r t L x5 b Z"]},trapezoid:{av:"adj 25000",gd:`maxAdj */ 50000 w ss
      a pin 0 adj maxAdj
      x1 */ ss a 200000
      x2 */ ss a 100000
      x3 +- r 0 x2
      x4 +- r 0 x1
      il */ wd3 a maxAdj
      it */ hd3 a maxAdj
      ir +- r 0 il`,rect:"il it ir b",paths:["M l b L x2 t L x3 t L r b Z"]},diamond:{gd:`ir */ w 3 4
      ib */ h 3 4`,rect:"wd4 hd4 ir ib",paths:["M l vc L hc t L r vc L hc b Z"]},pentagon:{av:"hf 105146; vf 110557",gd:`swd2 */ wd2 hf 100000
      shd2 */ hd2 vf 100000
      svc */ vc vf 100000
      dx1 cos swd2 1080000
      dx2 cos swd2 18360000
      dy1 sin shd2 1080000
      dy2 sin shd2 18360000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc dx2 0
      x4 +- hc dx1 0
      y1 +- svc 0 dy1
      y2 +- svc 0 dy2
      it */ y1 dx2 dx1`,rect:"x2 it x3 y2",paths:["M x1 y1 L hc t L x4 y1 L x3 y2 L x2 y2 Z"]},hexagon:{av:"adj 25000; vf 115470",gd:`maxAdj */ 50000 w ss
      a pin 0 adj maxAdj
      shd2 */ hd2 vf 100000
      x1 */ ss a 100000
      x2 +- r 0 x1
      dy1 sin shd2 3600000
      y1 +- vc 0 dy1
      y2 +- vc dy1 0
      q1 */ maxAdj -1 2
      q2 +- a q1 0
      q3 ?: q2 4 2
      q4 ?: q2 3 2
      q5 ?: q2 q1 0
      q6 +/ a q5 q1
      q7 */ q6 q4 -1
      q8 +- q3 q7 0
      il */ w q8 24
      it */ h q8 24
      ir +- r 0 il
      ib +- b 0 it`,rect:"il it ir ib",paths:["M l vc L x1 y1 L x2 y1 L r vc L x2 y2 L x1 y2 Z"]},heptagon:{av:"hf 102572; vf 105210",gd:`swd2 */ wd2 hf 100000
      shd2 */ hd2 vf 100000
      svc */ vc vf 100000
      dx1 */ swd2 97493 100000
      dx2 */ swd2 78183 100000
      dx3 */ swd2 43388 100000
      dy1 */ shd2 62349 100000
      dy2 */ shd2 22252 100000
      dy3 */ shd2 90097 100000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc 0 dx3
      x4 +- hc dx3 0
      x5 +- hc dx2 0
      x6 +- hc dx1 0
      y1 +- svc 0 dy1
      y2 +- svc dy2 0
      y3 +- svc dy3 0
      ib +- b 0 y1`,rect:"x2 y1 x5 ib",paths:["M x1 y2 L x2 y1 L hc t L x5 y1 L x6 y2 L x4 y3 L x3 y3 Z"]},octagon:{av:"adj 29289",gd:`a pin 0 adj 50000
      x1 */ ss a 100000
      x2 +- r 0 x1
      y2 +- b 0 x1
      il */ x1 1 2
      ir +- r 0 il
      ib +- b 0 il`,rect:"il il ir ib",paths:["M l x1 L x1 t L x2 t L r x1 L r y2 L x2 b L x1 b L l y2 Z"]},decagon:{av:"vf 105146",gd:`shd2 */ hd2 vf 100000
      dx1 cos wd2 2160000
      dx2 cos wd2 4320000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc dx2 0
      x4 +- hc dx1 0
      dy1 sin shd2 4320000
      dy2 sin shd2 2160000
      y1 +- vc 0 dy1
      y2 +- vc 0 dy2
      y3 +- vc dy2 0
      y4 +- vc dy1 0`,rect:"x1 y2 x4 y3",paths:["M l vc L x1 y2 L x2 y1 L x3 y1 L x4 y2 L r vc L x4 y3 L x3 y4 L x2 y4 L x1 y3 Z"]},dodecagon:{gd:`x1 */ w 2894 21600
      x2 */ w 7906 21600
      x3 */ w 13694 21600
      x4 */ w 18706 21600
      y1 */ h 2894 21600
      y2 */ h 7906 21600
      y3 */ h 13694 21600
      y4 */ h 18706 21600`,rect:"x1 y1 x4 y4",paths:["M l y2 L x1 y1 L x2 t L x3 t L x4 y1 L r y2 L r y3 L x4 y4 L x3 b L x2 b L x1 y4 L l y3 Z"]},plus:{av:"adj 25000",gd:`a pin 0 adj 50000
      x1 */ ss a 100000
      x2 +- r 0 x1
      y2 +- b 0 x1
      d +- w 0 h
      il ?: d l x1
      ir ?: d r x2
      it ?: d x1 t
      ib ?: d y2 b`,rect:"il it ir ib",paths:["M l x1 L x1 x1 L x1 t L x2 t L x2 x1 L r x1 L r y2 L x2 y2 L x2 b L x1 b L x1 y2 L l y2 Z"]},snip1Rect:{av:"adj 16667",gd:`a pin 0 adj 50000
      dx1 */ ss a 100000
      x1 +- r 0 dx1
      it */ dx1 1 2
      ir +/ x1 r 2`,rect:"l it ir b",paths:["M l t L x1 t L r dx1 L r b L l b Z"]},snip2DiagRect:{av:"adj1 0; adj2 16667",gd:`a1 pin 0 adj1 50000
      a2 pin 0 adj2 50000
      lx1 */ ss a1 100000
      lx2 +- r 0 lx1
      ly1 +- b 0 lx1
      rx1 */ ss a2 100000
      rx2 +- r 0 rx1
      ry1 +- b 0 rx1
      d +- lx1 0 rx1
      dx ?: d lx1 rx1
      il */ dx 1 2
      ir +- r 0 il
      ib +- b 0 il`,rect:"il il ir ib",paths:["M lx1 t L rx2 t L r rx1 L r ly1 L lx2 b L rx1 b L l ry1 L l lx1 Z"]},snip2SameRect:{av:"adj1 16667; adj2 0",gd:`a1 pin 0 adj1 50000
      a2 pin 0 adj2 50000
      tx1 */ ss a1 100000
      tx2 +- r 0 tx1
      bx1 */ ss a2 100000
      bx2 +- r 0 bx1
      by1 +- b 0 bx1
      d +- tx1 0 bx1
      dx ?: d tx1 bx1
      il */ dx 1 2
      ir +- r 0 il
      it */ tx1 1 2
      ib +/ by1 b 2`,rect:"il it ir ib",paths:["M tx1 t L tx2 t L r tx1 L r by1 L bx2 b L bx1 b L l by1 L l tx1 Z"]},snipRoundRect:{av:"adj1 16667; adj2 16667",gd:`a1 pin 0 adj1 50000
      a2 pin 0 adj2 50000
      x1 */ ss a1 100000
      dx2 */ ss a2 100000
      x2 +- r 0 dx2
      il */ x1 29289 100000
      ir +/ x2 r 2`,rect:"il il ir b",paths:["M x1 t L x2 t L r dx2 L r b L l b L l x1 A x1 x1 cd2 cd4 Z"]},round1Rect:{av:"adj 16667",gd:`a pin 0 adj 50000
      dx1 */ ss a 100000
      x1 +- r 0 dx1
      idx */ dx1 29289 100000
      ir +- r 0 idx`,rect:"l t ir b",paths:["M l t L x1 t A dx1 dx1 3cd4 cd4 L r b L l b Z"]},round2DiagRect:{av:"adj1 16667; adj2 0",gd:`a1 pin 0 adj1 50000
      a2 pin 0 adj2 50000
      x1 */ ss a1 100000
      y1 +- b 0 x1
      a */ ss a2 100000
      x2 +- r 0 a
      y2 +- b 0 a
      dx1 */ x1 29289 100000
      dx2 */ a 29289 100000
      d +- dx1 0 dx2
      dx ?: d dx1 dx2
      ir +- r 0 dx
      ib +- b 0 dx`,rect:"dx dx ir ib",paths:["M x1 t L x2 t A a a 3cd4 cd4 L r y1 A x1 x1 0 cd4 L a b A a a cd4 cd4 L l x1 A x1 x1 cd2 cd4 Z"]},round2SameRect:{av:"adj1 16667; adj2 0",gd:`a1 pin 0 adj1 50000
      a2 pin 0 adj2 50000
      tx1 */ ss a1 100000
      tx2 +- r 0 tx1
      bx1 */ ss a2 100000
      bx2 +- r 0 bx1
      by1 +- b 0 bx1
      d +- tx1 0 bx1
      tdx */ tx1 29289 100000
      bdx */ bx1 29289 100000
      il ?: d tdx bdx
      ir +- r 0 il
      ib +- b 0 bdx`,rect:"il tdx ir ib",paths:["M tx1 t L tx2 t A tx1 tx1 3cd4 cd4 L r by1 A bx1 bx1 0 cd4 L bx1 b A bx1 bx1 cd4 cd4 L l tx1 A tx1 tx1 cd2 cd4 Z"]},pie:{av:"adj1 0; adj2 16200000",gd:`stAng pin 0 adj1 21599999
      enAng pin 0 adj2 21599999
      sw1 +- enAng 0 stAng
      sw2 +- sw1 21600000 0
      swAng ?: sw1 sw1 sw2
      wt1 sin wd2 stAng
      ht1 cos hd2 stAng
      dx1 cat2 wd2 ht1 wt1
      dy1 sat2 hd2 ht1 wt1
      x1 +- hc dx1 0
      y1 +- vc dy1 0
      wt2 sin wd2 enAng
      ht2 cos hd2 enAng
      dx2 cat2 wd2 ht2 wt2
      dy2 sat2 hd2 ht2 wt2
      x2 +- hc dx2 0
      y2 +- vc dy2 0
      idx cos wd2 2700000
      idy sin hd2 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,paths:["M x1 y1 A wd2 hd2 stAng swAng L hc vc Z"]},arc:{av:"adj1 16200000; adj2 0",gd:`stAng pin 0 adj1 21599999
      enAng pin 0 adj2 21599999
      sw11 +- enAng 0 stAng
      sw12 +- sw11 21600000 0
      swAng ?: sw11 sw11 sw12
      wt1 sin wd2 stAng
      ht1 cos hd2 stAng
      dx1 cat2 wd2 ht1 wt1
      dy1 sat2 hd2 ht1 wt1
      x1 +- hc dx1 0
      y1 +- vc dy1 0
      wt2 sin wd2 enAng
      ht2 cos hd2 enAng
      dx2 cat2 wd2 ht2 wt2
      dy2 sat2 hd2 ht2 wt2
      x2 +- hc dx2 0
      y2 +- vc dy2 0
      sw0 +- 21600000 0 stAng
      da1 +- swAng 0 sw0
      g1 max x1 x2
      ir ?: da1 r g1
      sw1 +- cd4 0 stAng
      sw2 +- 27000000 0 stAng
      sw3 ?: sw1 sw1 sw2
      da2 +- swAng 0 sw3
      g5 max y1 y2
      ib ?: da2 b g5
      sw4 +- cd2 0 stAng
      sw5 +- 32400000 0 stAng
      sw6 ?: sw4 sw4 sw5
      da3 +- swAng 0 sw6
      g9 min x1 x2
      il ?: da3 l g9
      sw7 +- 3cd4 0 stAng
      sw8 +- 37800000 0 stAng
      sw9 ?: sw7 sw7 sw8
      da4 +- swAng 0 sw9
      g13 min y1 y2
      it ?: da4 t g13`,rect:"il it ir ib",paths:["stroke=0 M x1 y1 A wd2 hd2 stAng swAng L hc vc Z","fill=none M x1 y1 A wd2 hd2 stAng swAng"]},chord:{av:"adj1 2700000; adj2 16200000",gd:`stAng pin 0 adj1 21599999
      enAng pin 0 adj2 21599999
      sw1 +- enAng 0 stAng
      sw2 +- sw1 21600000 0
      swAng ?: sw1 sw1 sw2
      wt1 sin wd2 stAng
      ht1 cos hd2 stAng
      dx1 cat2 wd2 ht1 wt1
      dy1 sat2 hd2 ht1 wt1
      x1 +- hc dx1 0
      y1 +- vc dy1 0
      wt2 sin wd2 enAng
      ht2 cos hd2 enAng
      dx2 cat2 wd2 ht2 wt2
      dy2 sat2 hd2 ht2 wt2
      x2 +- hc dx2 0
      y2 +- vc dy2 0
      idx cos wd2 2700000
      idy sin hd2 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M x1 y1 A wd2 hd2 stAng swAng Z"]},blockArc:{av:"adj1 10800000; adj2 0; adj3 25000",gd:`stAng pin 0 adj1 21599999
      istAng pin 0 adj2 21599999
      a3 pin 0 adj3 50000
      sw11 +- istAng 0 stAng
      sw12 +- sw11 21600000 0
      swAng ?: sw11 sw11 sw12
      iswAng +- 0 0 swAng
      wt1 sin wd2 stAng
      ht1 cos hd2 stAng
      wt3 sin wd2 istAng
      ht3 cos hd2 istAng
      dx1 cat2 wd2 ht1 wt1
      dy1 sat2 hd2 ht1 wt1
      dx3 cat2 wd2 ht3 wt3
      dy3 sat2 hd2 ht3 wt3
      x1 +- hc dx1 0
      y1 +- vc dy1 0
      x3 +- hc dx3 0
      y3 +- vc dy3 0
      dr */ ss a3 100000
      iwd2 +- wd2 0 dr
      ihd2 +- hd2 0 dr
      wt2 sin iwd2 istAng
      ht2 cos ihd2 istAng
      wt4 sin iwd2 stAng
      ht4 cos ihd2 stAng
      dx2 cat2 iwd2 ht2 wt2
      dy2 sat2 ihd2 ht2 wt2
      dx4 cat2 iwd2 ht4 wt4
      dy4 sat2 ihd2 ht4 wt4
      x2 +- hc dx2 0
      y2 +- vc dy2 0
      x4 +- hc dx4 0
      y4 +- vc dy4 0
      sw0 +- 21600000 0 stAng
      da1 +- swAng 0 sw0
      g1 max x1 x2
      g2 max x3 x4
      g3 max g1 g2
      ir ?: da1 r g3
      sw1 +- cd4 0 stAng
      sw2 +- 27000000 0 stAng
      sw3 ?: sw1 sw1 sw2
      da2 +- swAng 0 sw3
      g5 max y1 y2
      g6 max y3 y4
      g7 max g5 g6
      ib ?: da2 b g7
      sw4 +- cd2 0 stAng
      sw5 +- 32400000 0 stAng
      sw6 ?: sw4 sw4 sw5
      da3 +- swAng 0 sw6
      g9 min x1 x2
      g10 min x3 x4
      g11 min g9 g10
      il ?: da3 l g11
      sw7 +- 3cd4 0 stAng
      sw8 +- 37800000 0 stAng
      sw9 ?: sw7 sw7 sw8
      da4 +- swAng 0 sw9
      g13 min y1 y2
      g14 min y3 y4
      g15 min g13 g14
      it ?: da4 t g15`,rect:"il it ir ib",paths:["M x1 y1 A wd2 hd2 stAng swAng L x2 y2 A iwd2 ihd2 istAng iswAng Z"]}},za={borderCallout1:{av:"adj1 18750; adj2 -8333; adj3 112500; adj4 -38333",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000`,rect:"l t r b",paths:["M l t L r t L r b L l b Z","fill=none M x1 y1 L x2 y2"]},accentCallout1:{av:"adj1 18750; adj2 -8333; adj3 112500; adj4 -38333",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000`,rect:"l t r b",paths:["stroke=0 M l t L r t L r b L l b Z","fill=none M x1 t Z L x1 b","fill=none M x1 y1 L x2 y2"]},callout1:{av:"adj1 18750; adj2 -8333; adj3 112500; adj4 -38333",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000`,rect:"l t r b",paths:["stroke=0 M l t L r t L r b L l b Z","fill=none M x1 y1 L x2 y2"]},accentBorderCallout1:{av:"adj1 18750; adj2 -8333; adj3 112500; adj4 -38333",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000`,rect:"l t r b",paths:["M l t L r t L r b L l b Z","fill=none M x1 t Z L x1 b","fill=none M x1 y1 L x2 y2"]},borderCallout2:{av:"adj1 18750; adj2 -8333; adj3 18750; adj4 -16667; adj5 112500; adj6 -46667",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000
      y3 */ h adj5 100000
      x3 */ w adj6 100000`,rect:"l t r b",paths:["M l t L r t L r b L l b Z","fill=none M x1 y1 L x2 y2 L x3 y3"]},accentCallout2:{av:"adj1 18750; adj2 -8333; adj3 18750; adj4 -16667; adj5 112500; adj6 -46667",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000
      y3 */ h adj5 100000
      x3 */ w adj6 100000`,rect:"l t r b",paths:["stroke=0 M l t L r t L r b L l b Z","fill=none M x1 t Z L x1 b","fill=none M x1 y1 L x2 y2 L x3 y3"]},callout2:{av:"adj1 18750; adj2 -8333; adj3 18750; adj4 -16667; adj5 112500; adj6 -46667",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000
      y3 */ h adj5 100000
      x3 */ w adj6 100000`,rect:"l t r b",paths:["stroke=0 M l t L r t L r b L l b Z","fill=none M x1 y1 L x2 y2 L x3 y3"]},accentBorderCallout2:{av:"adj1 18750; adj2 -8333; adj3 18750; adj4 -16667; adj5 112500; adj6 -46667",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000
      y3 */ h adj5 100000
      x3 */ w adj6 100000`,rect:"l t r b",paths:["M l t L r t L r b L l b Z","fill=none M x1 t Z L x1 b","fill=none M x1 y1 L x2 y2 L x3 y3"]},borderCallout3:{av:"adj1 18750; adj2 -8333; adj3 18750; adj4 -16667; adj5 100000; adj6 -16667; adj7 112963; adj8 -8333",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000
      y3 */ h adj5 100000
      x3 */ w adj6 100000
      y4 */ h adj7 100000
      x4 */ w adj8 100000`,rect:"l t r b",paths:["M l t L r t L r b L l b Z","fill=none M x1 y1 L x2 y2 L x3 y3 L x4 y4"]},accentCallout3:{av:"adj1 18750; adj2 -8333; adj3 18750; adj4 -16667; adj5 100000; adj6 -16667; adj7 112963; adj8 -8333",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000
      y3 */ h adj5 100000
      x3 */ w adj6 100000
      y4 */ h adj7 100000
      x4 */ w adj8 100000`,rect:"l t r b",paths:["stroke=0 M l t L r t L r b L l b Z","fill=none M x1 t Z L x1 b","fill=none M x1 y1 L x2 y2 L x3 y3 L x4 y4"]},callout3:{av:"adj1 18750; adj2 -8333; adj3 18750; adj4 -16667; adj5 100000; adj6 -16667; adj7 112963; adj8 -8333",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000
      y3 */ h adj5 100000
      x3 */ w adj6 100000
      y4 */ h adj7 100000
      x4 */ w adj8 100000`,rect:"l t r b",paths:["stroke=0 M l t L r t L r b L l b Z","fill=none M x1 y1 L x2 y2 L x3 y3 L x4 y4"]},accentBorderCallout3:{av:"adj1 18750; adj2 -8333; adj3 18750; adj4 -16667; adj5 100000; adj6 -16667; adj7 112963; adj8 -8333",gd:`y1 */ h adj1 100000
      x1 */ w adj2 100000
      y2 */ h adj3 100000
      x2 */ w adj4 100000
      y3 */ h adj5 100000
      x3 */ w adj6 100000
      y4 */ h adj7 100000
      x4 */ w adj8 100000`,rect:"l t r b",paths:["M l t L r t L r b L l b Z","fill=none M x1 t Z L x1 b","fill=none M x1 y1 L x2 y2 L x3 y3 L x4 y4"]},rightArrowCallout:{av:"adj1 25000; adj2 25000; adj3 25000; adj4 64977",gd:`maxAdj2 */ 50000 h ss
      a2 pin 0 adj2 maxAdj2
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      maxAdj3 */ 100000 w ss
      a3 pin 0 adj3 maxAdj3
      q2 */ a3 ss w
      maxAdj4 +- 100000 0 q2
      a4 pin 0 adj4 maxAdj4
      dy1 */ ss a2 100000
      dy2 */ ss a1 200000
      y1 +- vc 0 dy1
      y2 +- vc 0 dy2
      y3 +- vc dy2 0
      y4 +- vc dy1 0
      dx3 */ ss a3 100000
      x3 +- r 0 dx3
      x2 */ w a4 100000
      x1 */ x2 1 2`,rect:"l t x2 b",paths:["M l t L x2 t L x2 y2 L x3 y2 L x3 y1 L r vc L x3 y4 L x3 y3 L x2 y3 L x2 b L l b Z"]},leftArrowCallout:{av:"adj1 25000; adj2 25000; adj3 25000; adj4 64977",gd:`maxAdj2 */ 50000 h ss
      a2 pin 0 adj2 maxAdj2
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      maxAdj3 */ 100000 w ss
      a3 pin 0 adj3 maxAdj3
      q2 */ a3 ss w
      maxAdj4 +- 100000 0 q2
      a4 pin 0 adj4 maxAdj4
      dy1 */ ss a2 100000
      dy2 */ ss a1 200000
      y1 +- vc 0 dy1
      y2 +- vc 0 dy2
      y3 +- vc dy2 0
      y4 +- vc dy1 0
      x1 */ ss a3 100000
      dx2 */ w a4 100000
      x2 +- r 0 dx2
      x3 +/ x2 r 2`,rect:"x2 t r b",paths:["M l vc L x1 y1 L x1 y2 L x2 y2 L x2 t L r t L r b L x2 b L x2 y3 L x1 y3 L x1 y4 Z"]},downArrowCallout:{av:"adj1 25000; adj2 25000; adj3 25000; adj4 64977",gd:`maxAdj2 */ 50000 w ss
      a2 pin 0 adj2 maxAdj2
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      maxAdj3 */ 100000 h ss
      a3 pin 0 adj3 maxAdj3
      q2 */ a3 ss h
      maxAdj4 +- 100000 0 q2
      a4 pin 0 adj4 maxAdj4
      dx1 */ ss a2 100000
      dx2 */ ss a1 200000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc dx2 0
      x4 +- hc dx1 0
      dy3 */ ss a3 100000
      y3 +- b 0 dy3
      y2 */ h a4 100000
      y1 */ y2 1 2`,rect:"l t r y2",paths:["M l t L r t L r y2 L x3 y2 L x3 y3 L x4 y3 L hc b L x1 y3 L x2 y3 L x2 y2 L l y2 Z"]},upArrowCallout:{av:"adj1 25000; adj2 25000; adj3 25000; adj4 64977",gd:`maxAdj2 */ 50000 w ss
      a2 pin 0 adj2 maxAdj2
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      maxAdj3 */ 100000 h ss
      a3 pin 0 adj3 maxAdj3
      q2 */ a3 ss h
      maxAdj4 +- 100000 0 q2
      a4 pin 0 adj4 maxAdj4
      dx1 */ ss a2 100000
      dx2 */ ss a1 200000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc dx2 0
      x4 +- hc dx1 0
      y1 */ ss a3 100000
      dy2 */ h a4 100000
      y2 +- b 0 dy2
      y3 +/ y2 b 2`,rect:"l y2 r b",paths:["M l y2 L x2 y2 L x2 y1 L x1 y1 L hc t L x4 y1 L x3 y1 L x3 y2 L r y2 L r b L l b Z"]},leftRightArrowCallout:{av:"adj1 25000; adj2 25000; adj3 25000; adj4 48123",gd:`maxAdj2 */ 50000 h ss
      a2 pin 0 adj2 maxAdj2
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      maxAdj3 */ 50000 w ss
      a3 pin 0 adj3 maxAdj3
      q2 */ a3 ss wd2
      maxAdj4 +- 100000 0 q2
      a4 pin 0 adj4 maxAdj4
      dy1 */ ss a2 100000
      dy2 */ ss a1 200000
      y1 +- vc 0 dy1
      y2 +- vc 0 dy2
      y3 +- vc dy2 0
      y4 +- vc dy1 0
      x1 */ ss a3 100000
      x4 +- r 0 x1
      dx2 */ w a4 200000
      x2 +- hc 0 dx2
      x3 +- hc dx2 0`,rect:"x2 t x3 b",paths:["M l vc L x1 y1 L x1 y2 L x2 y2 L x2 t L x3 t L x3 y2 L x4 y2 L x4 y1 L r vc L x4 y4 L x4 y3 L x3 y3 L x3 b L x2 b L x2 y3 L x1 y3 L x1 y4 Z"]},upDownArrowCallout:{av:"adj1 25000; adj2 25000; adj3 25000; adj4 48123",gd:`maxAdj2 */ 50000 w ss
      a2 pin 0 adj2 maxAdj2
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      maxAdj3 */ 50000 h ss
      a3 pin 0 adj3 maxAdj3
      q2 */ a3 ss hd2
      maxAdj4 +- 100000 0 q2
      a4 pin 0 adj4 maxAdj4
      dx1 */ ss a2 100000
      dx2 */ ss a1 200000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc dx2 0
      x4 +- hc dx1 0
      y1 */ ss a3 100000
      y4 +- b 0 y1
      dy2 */ h a4 200000
      y2 +- vc 0 dy2
      y3 +- vc dy2 0`,rect:"l y2 r y3",paths:["M l y2 L x2 y2 L x2 y1 L x1 y1 L hc t L x4 y1 L x3 y1 L x3 y2 L r y2 L r y3 L x3 y3 L x3 y4 L x4 y4 L hc b L x1 y4 L x2 y4 L x2 y3 L l y3 Z"]},quadArrowCallout:{av:"adj1 18515; adj2 18515; adj3 18515; adj4 48123",gd:`a2 pin 0 adj2 50000
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      maxAdj3 +- 50000 0 a2
      a3 pin 0 adj3 maxAdj3
      q2 */ a3 2 1
      maxAdj4 +- 100000 0 q2
      a4 pin a1 adj4 maxAdj4
      dx2 */ ss a2 100000
      dx3 */ ss a1 200000
      ah */ ss a3 100000
      dx1 */ w a4 200000
      dy1 */ h a4 200000
      x8 +- r 0 ah
      x2 +- hc 0 dx1
      x7 +- hc dx1 0
      x3 +- hc 0 dx2
      x6 +- hc dx2 0
      x4 +- hc 0 dx3
      x5 +- hc dx3 0
      y8 +- b 0 ah
      y2 +- vc 0 dy1
      y7 +- vc dy1 0
      y3 +- vc 0 dx2
      y6 +- vc dx2 0
      y4 +- vc 0 dx3
      y5 +- vc dx3 0`,rect:"x2 y2 x7 y7",paths:["M l vc L ah y3 L ah y4 L x2 y4 L x2 y2 L x4 y2 L x4 ah L x3 ah L hc t L x6 ah L x5 ah L x5 y2 L x7 y2 L x7 y4 L x8 y4 L x8 y3 L r vc L x8 y6 L x8 y5 L x7 y5 L x7 y7 L x5 y7 L x5 y8 L x6 y8 L hc b L x3 y8 L x4 y8 L x4 y7 L x2 y7 L x2 y5 L ah y5 L ah y6 Z"]}},Ba={star4:{av:"adj 12500",gd:`a pin 0 adj 50000
      iwd2 */ wd2 a 50000
      ihd2 */ hd2 a 50000
      sdx cos iwd2 2700000
      sdy sin ihd2 2700000
      sx1 +- hc 0 sdx
      sx2 +- hc sdx 0
      sy1 +- vc 0 sdy
      sy2 +- vc sdy 0`,rect:"sx1 sy1 sx2 sy2",paths:["M l vc L sx1 sy1 L hc t L sx2 sy1 L r vc L sx2 sy2 L hc b L sx1 sy2 Z"]},star5:{av:"adj 19098; hf 105146; vf 110557",gd:`a pin 0 adj 50000
      swd2 */ wd2 hf 100000
      shd2 */ hd2 vf 100000
      svc */ vc vf 100000
      dx1 cos swd2 1080000
      dx2 cos swd2 18360000
      dy1 sin shd2 1080000
      dy2 sin shd2 18360000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc dx2 0
      x4 +- hc dx1 0
      y1 +- svc 0 dy1
      y2 +- svc 0 dy2
      iwd2 */ swd2 a 50000
      ihd2 */ shd2 a 50000
      sdx1 cos iwd2 20520000
      sdx2 cos iwd2 3240000
      sdy1 sin ihd2 3240000
      sdy2 sin ihd2 20520000
      sx1 +- hc 0 sdx1
      sx2 +- hc 0 sdx2
      sx3 +- hc sdx2 0
      sx4 +- hc sdx1 0
      sy1 +- svc 0 sdy1
      sy2 +- svc 0 sdy2
      sy3 +- svc ihd2 0`,rect:"sx1 sy1 sx4 sy3",paths:["M x1 y1 L sx2 sy1 L hc t L sx3 sy1 L x4 y1 L sx4 sy2 L x3 y2 L hc sy3 L x2 y2 L sx1 sy2 Z"]},star6:{av:"adj 28868; hf 115470",gd:`a pin 0 adj 50000
      swd2 */ wd2 hf 100000
      dx1 cos swd2 1800000
      x1 +- hc 0 dx1
      x2 +- hc dx1 0
      y2 +- vc hd4 0
      iwd2 */ swd2 a 50000
      ihd2 */ hd2 a 50000
      sdx2 */ iwd2 1 2
      sx1 +- hc 0 iwd2
      sx2 +- hc 0 sdx2
      sx3 +- hc sdx2 0
      sx4 +- hc iwd2 0
      sdy1 sin ihd2 3600000
      sy1 +- vc 0 sdy1
      sy2 +- vc sdy1 0`,rect:"sx1 sy1 sx4 sy2",paths:["M x1 hd4 L sx2 sy1 L hc t L sx3 sy1 L x2 hd4 L sx4 vc L x2 y2 L sx3 sy2 L hc b L sx2 sy2 L x1 y2 L sx1 vc Z"]},star7:{av:"adj 34601; hf 102572; vf 105210",gd:`a pin 0 adj 50000
      swd2 */ wd2 hf 100000
      shd2 */ hd2 vf 100000
      svc */ vc vf 100000
      dx1 */ swd2 97493 100000
      dx2 */ swd2 78183 100000
      dx3 */ swd2 43388 100000
      dy1 */ shd2 62349 100000
      dy2 */ shd2 22252 100000
      dy3 */ shd2 90097 100000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc 0 dx3
      x4 +- hc dx3 0
      x5 +- hc dx2 0
      x6 +- hc dx1 0
      y1 +- svc 0 dy1
      y2 +- svc dy2 0
      y3 +- svc dy3 0
      iwd2 */ swd2 a 50000
      ihd2 */ shd2 a 50000
      sdx1 */ iwd2 97493 100000
      sdx2 */ iwd2 78183 100000
      sdx3 */ iwd2 43388 100000
      sx1 +- hc 0 sdx1
      sx2 +- hc 0 sdx2
      sx3 +- hc 0 sdx3
      sx4 +- hc sdx3 0
      sx5 +- hc sdx2 0
      sx6 +- hc sdx1 0
      sdy1 */ ihd2 90097 100000
      sdy2 */ ihd2 22252 100000
      sdy3 */ ihd2 62349 100000
      sy1 +- svc 0 sdy1
      sy2 +- svc 0 sdy2
      sy3 +- svc sdy3 0
      sy4 +- svc ihd2 0`,rect:"sx2 sy1 sx5 sy3",paths:["M x1 y2 L sx1 sy2 L x2 y1 L sx3 sy1 L hc t L sx4 sy1 L x5 y1 L sx6 sy2 L x6 y2 L sx5 sy3 L x4 y3 L hc sy4 L x3 y3 L sx2 sy3 Z"]},star8:{av:"adj 37500",gd:`a pin 0 adj 50000
      dx1 cos wd2 2700000
      x1 +- hc 0 dx1
      x2 +- hc dx1 0
      dy1 sin hd2 2700000
      y1 +- vc 0 dy1
      y2 +- vc dy1 0
      iwd2 */ wd2 a 50000
      ihd2 */ hd2 a 50000
      sdx1 */ iwd2 92388 100000
      sdx2 */ iwd2 38268 100000
      sdy1 */ ihd2 92388 100000
      sdy2 */ ihd2 38268 100000
      sx1 +- hc 0 sdx1
      sx2 +- hc 0 sdx2
      sx3 +- hc sdx2 0
      sx4 +- hc sdx1 0
      sy1 +- vc 0 sdy1
      sy2 +- vc 0 sdy2
      sy3 +- vc sdy2 0
      sy4 +- vc sdy1 0`,rect:"sx1 sy1 sx4 sy4",paths:["M l vc L sx1 sy2 L x1 y1 L sx2 sy1 L hc t L sx3 sy1 L x2 y1 L sx4 sy2 L r vc L sx4 sy3 L x2 y2 L sx3 sy4 L hc b L sx2 sy4 L x1 y2 L sx1 sy3 Z"]},star10:{av:"adj 42533; hf 105146",gd:`a pin 0 adj 50000
      swd2 */ wd2 hf 100000
      dx1 */ swd2 95106 100000
      dx2 */ swd2 58779 100000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc dx2 0
      x4 +- hc dx1 0
      dy1 */ hd2 80902 100000
      dy2 */ hd2 30902 100000
      y1 +- vc 0 dy1
      y2 +- vc 0 dy2
      y3 +- vc dy2 0
      y4 +- vc dy1 0
      iwd2 */ swd2 a 50000
      ihd2 */ hd2 a 50000
      sdx1 */ iwd2 80902 100000
      sdx2 */ iwd2 30902 100000
      sdy1 */ ihd2 95106 100000
      sdy2 */ ihd2 58779 100000
      sx1 +- hc 0 iwd2
      sx2 +- hc 0 sdx1
      sx3 +- hc 0 sdx2
      sx4 +- hc sdx2 0
      sx5 +- hc sdx1 0
      sx6 +- hc iwd2 0
      sy1 +- vc 0 sdy1
      sy2 +- vc 0 sdy2
      sy3 +- vc sdy2 0
      sy4 +- vc sdy1 0`,rect:"sx2 sy2 sx5 sy3",paths:["M x1 y2 L sx2 sy2 L x2 y1 L sx3 sy1 L hc t L sx4 sy1 L x3 y1 L sx5 sy2 L x4 y2 L sx6 vc L x4 y3 L sx5 sy3 L x3 y4 L sx4 sy4 L hc b L sx3 sy4 L x2 y4 L sx2 sy3 L x1 y3 L sx1 vc Z"]},star12:{av:"adj 37500",gd:`a pin 0 adj 50000
      dx1 cos wd2 1800000
      dy1 sin hd2 3600000
      x1 +- hc 0 dx1
      x3 */ w 3 4
      x4 +- hc dx1 0
      y1 +- vc 0 dy1
      y3 */ h 3 4
      y4 +- vc dy1 0
      iwd2 */ wd2 a 50000
      ihd2 */ hd2 a 50000
      sdx1 cos iwd2 900000
      sdx2 cos iwd2 2700000
      sdx3 cos iwd2 4500000
      sdy1 sin ihd2 4500000
      sdy2 sin ihd2 2700000
      sdy3 sin ihd2 900000
      sx1 +- hc 0 sdx1
      sx2 +- hc 0 sdx2
      sx3 +- hc 0 sdx3
      sx4 +- hc sdx3 0
      sx5 +- hc sdx2 0
      sx6 +- hc sdx1 0
      sy1 +- vc 0 sdy1
      sy2 +- vc 0 sdy2
      sy3 +- vc 0 sdy3
      sy4 +- vc sdy3 0
      sy5 +- vc sdy2 0
      sy6 +- vc sdy1 0`,rect:"sx2 sy2 sx5 sy5",paths:["M l vc L sx1 sy3 L x1 hd4 L sx2 sy2 L wd4 y1 L sx3 sy1 L hc t L sx4 sy1 L x3 y1 L sx5 sy2 L x4 hd4 L sx6 sy3 L r vc L sx6 sy4 L x4 y3 L sx5 sy5 L x3 y4 L sx4 sy6 L hc b L sx3 sy6 L wd4 y4 L sx2 sy5 L x1 y3 L sx1 sy4 Z"]},star16:{av:"adj 37500",gd:`a pin 0 adj 50000
      dx1 */ wd2 92388 100000
      dx2 */ wd2 70711 100000
      dx3 */ wd2 38268 100000
      dy1 */ hd2 38268 100000
      dy2 */ hd2 70711 100000
      dy3 */ hd2 92388 100000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc 0 dx3
      x4 +- hc dx3 0
      x5 +- hc dx2 0
      x6 +- hc dx1 0
      y1 +- vc 0 dy3
      y2 +- vc 0 dy2
      y3 +- vc 0 dy1
      y4 +- vc dy1 0
      y5 +- vc dy2 0
      y6 +- vc dy3 0
      iwd2 */ wd2 a 50000
      ihd2 */ hd2 a 50000
      sdx1 */ iwd2 98079 100000
      sdx2 */ iwd2 83147 100000
      sdx3 */ iwd2 55557 100000
      sdx4 */ iwd2 19509 100000
      sdy1 */ ihd2 98079 100000
      sdy2 */ ihd2 83147 100000
      sdy3 */ ihd2 55557 100000
      sdy4 */ ihd2 19509 100000
      sx1 +- hc 0 sdx1
      sx2 +- hc 0 sdx2
      sx3 +- hc 0 sdx3
      sx4 +- hc 0 sdx4
      sx5 +- hc sdx4 0
      sx6 +- hc sdx3 0
      sx7 +- hc sdx2 0
      sx8 +- hc sdx1 0
      sy1 +- vc 0 sdy1
      sy2 +- vc 0 sdy2
      sy3 +- vc 0 sdy3
      sy4 +- vc 0 sdy4
      sy5 +- vc sdy4 0
      sy6 +- vc sdy3 0
      sy7 +- vc sdy2 0
      sy8 +- vc sdy1 0
      idx cos iwd2 2700000
      idy sin ihd2 2700000
      il +- hc 0 idx
      it +- vc 0 idy
      ir +- hc idx 0
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M l vc L sx1 sy4 L x1 y3 L sx2 sy3 L x2 y2 L sx3 sy2 L x3 y1 L sx4 sy1 L hc t L sx5 sy1 L x4 y1 L sx6 sy2 L x5 y2 L sx7 sy3 L x6 y3 L sx8 sy4 L r vc L sx8 sy5 L x6 y4 L sx7 sy6 L x5 y5 L sx6 sy7 L x4 y6 L sx5 sy8 L hc b L sx4 sy8 L x3 y6 L sx3 sy7 L x2 y5 L sx2 sy6 L x1 y4 L sx1 sy5 Z"]},star24:{av:"adj 37500",gd:`a pin 0 adj 50000
      dx1 */ wd2 96593 100000
      dx2 */ wd2 86603 100000
      dx3 */ wd2 70711 100000
      dx4 */ wd2 50000 100000
      dx5 */ wd2 25882 100000
      dy1 */ hd2 25882 100000
      dy2 */ hd2 50000 100000
      dy3 */ hd2 70711 100000
      dy4 */ hd2 86603 100000
      dy5 */ hd2 96593 100000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc 0 dx3
      x4 +- hc 0 dx4
      x5 +- hc 0 dx5
      x6 +- hc dx5 0
      x7 +- hc dx4 0
      x8 +- hc dx3 0
      x9 +- hc dx2 0
      x10 +- hc dx1 0
      y1 +- vc 0 dy5
      y2 +- vc 0 dy4
      y3 +- vc 0 dy3
      y4 +- vc 0 dy2
      y5 +- vc 0 dy1
      y6 +- vc dy1 0
      y7 +- vc dy2 0
      y8 +- vc dy3 0
      y9 +- vc dy4 0
      y10 +- vc dy5 0
      iwd2 */ wd2 a 50000
      ihd2 */ hd2 a 50000
      sdx1 */ iwd2 99144 100000
      sdx2 */ iwd2 92388 100000
      sdx3 */ iwd2 79335 100000
      sdx4 */ iwd2 60876 100000
      sdx5 */ iwd2 38268 100000
      sdx6 */ iwd2 13053 100000
      sdy1 */ ihd2 99144 100000
      sdy2 */ ihd2 92388 100000
      sdy3 */ ihd2 79335 100000
      sdy4 */ ihd2 60876 100000
      sdy5 */ ihd2 38268 100000
      sdy6 */ ihd2 13053 100000
      sx1 +- hc 0 sdx1
      sx2 +- hc 0 sdx2
      sx3 +- hc 0 sdx3
      sx4 +- hc 0 sdx4
      sx5 +- hc 0 sdx5
      sx6 +- hc 0 sdx6
      sx7 +- hc sdx6 0
      sx8 +- hc sdx5 0
      sx9 +- hc sdx4 0
      sx10 +- hc sdx3 0
      sx11 +- hc sdx2 0
      sx12 +- hc sdx1 0
      sy1 +- vc 0 sdy1
      sy2 +- vc 0 sdy2
      sy3 +- vc 0 sdy3
      sy4 +- vc 0 sdy4
      sy5 +- vc 0 sdy5
      sy6 +- vc 0 sdy6
      sy7 +- vc sdy6 0
      sy8 +- vc sdy5 0
      sy9 +- vc sdy4 0
      sy10 +- vc sdy3 0
      sy11 +- vc sdy2 0
      sy12 +- vc sdy1 0
      idx cos iwd2 2700000
      idy sin ihd2 2700000
      il +- hc 0 idx
      it +- vc 0 idy
      ir +- hc idx 0
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M l vc L sx1 sy6 L x1 y5 L sx2 sy5 L x2 y4 L sx3 sy4 L x3 y3 L sx4 sy3 L x4 y2 L sx5 sy2 L x5 y1 L sx6 sy1 L hc t L sx7 sy1 L x6 y1 L sx8 sy2 L x7 y2 L sx9 sy3 L x8 y3 L sx10 sy4 L x9 y4 L sx11 sy5 L x10 y5 L sx12 sy6 L r vc L sx12 sy7 L x10 y6 L sx11 sy8 L x9 y7 L sx10 sy9 L x8 y8 L sx9 sy10 L x7 y9 L sx8 sy11 L x6 y10 L sx7 sy12 L hc b L sx6 sy12 L x5 y10 L sx5 sy11 L x4 y9 L sx4 sy10 L x3 y8 L sx3 sy9 L x2 y7 L sx2 sy8 L x1 y6 L sx1 sy7 Z"]},star32:{av:"adj 37500",gd:`a pin 0 adj 50000
      dx1 */ wd2 98079 100000
      dx2 */ wd2 92388 100000
      dx3 */ wd2 83147 100000
      dx4 */ wd2 70711 100000
      dx5 */ wd2 55557 100000
      dx6 */ wd2 38268 100000
      dx7 */ wd2 19509 100000
      dy1 */ hd2 19509 100000
      dy2 */ hd2 38268 100000
      dy3 */ hd2 55557 100000
      dy4 */ hd2 70711 100000
      dy5 */ hd2 83147 100000
      dy6 */ hd2 92388 100000
      dy7 */ hd2 98079 100000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc 0 dx3
      x4 +- hc 0 dx4
      x5 +- hc 0 dx5
      x6 +- hc 0 dx6
      x7 +- hc 0 dx7
      x8 +- hc dx7 0
      x9 +- hc dx6 0
      x10 +- hc dx5 0
      x11 +- hc dx4 0
      x12 +- hc dx3 0
      x13 +- hc dx2 0
      x14 +- hc dx1 0
      y1 +- vc 0 dy7
      y2 +- vc 0 dy6
      y3 +- vc 0 dy5
      y4 +- vc 0 dy4
      y5 +- vc 0 dy3
      y6 +- vc 0 dy2
      y7 +- vc 0 dy1
      y8 +- vc dy1 0
      y9 +- vc dy2 0
      y10 +- vc dy3 0
      y11 +- vc dy4 0
      y12 +- vc dy5 0
      y13 +- vc dy6 0
      y14 +- vc dy7 0
      iwd2 */ wd2 a 50000
      ihd2 */ hd2 a 50000
      sdx1 */ iwd2 99518 100000
      sdx2 */ iwd2 95694 100000
      sdx3 */ iwd2 88192 100000
      sdx4 */ iwd2 77301 100000
      sdx5 */ iwd2 63439 100000
      sdx6 */ iwd2 47140 100000
      sdx7 */ iwd2 29028 100000
      sdx8 */ iwd2 9802 100000
      sdy1 */ ihd2 99518 100000
      sdy2 */ ihd2 95694 100000
      sdy3 */ ihd2 88192 100000
      sdy4 */ ihd2 77301 100000
      sdy5 */ ihd2 63439 100000
      sdy6 */ ihd2 47140 100000
      sdy7 */ ihd2 29028 100000
      sdy8 */ ihd2 9802 100000
      sx1 +- hc 0 sdx1
      sx2 +- hc 0 sdx2
      sx3 +- hc 0 sdx3
      sx4 +- hc 0 sdx4
      sx5 +- hc 0 sdx5
      sx6 +- hc 0 sdx6
      sx7 +- hc 0 sdx7
      sx8 +- hc 0 sdx8
      sx9 +- hc sdx8 0
      sx10 +- hc sdx7 0
      sx11 +- hc sdx6 0
      sx12 +- hc sdx5 0
      sx13 +- hc sdx4 0
      sx14 +- hc sdx3 0
      sx15 +- hc sdx2 0
      sx16 +- hc sdx1 0
      sy1 +- vc 0 sdy1
      sy2 +- vc 0 sdy2
      sy3 +- vc 0 sdy3
      sy4 +- vc 0 sdy4
      sy5 +- vc 0 sdy5
      sy6 +- vc 0 sdy6
      sy7 +- vc 0 sdy7
      sy8 +- vc 0 sdy8
      sy9 +- vc sdy8 0
      sy10 +- vc sdy7 0
      sy11 +- vc sdy6 0
      sy12 +- vc sdy5 0
      sy13 +- vc sdy4 0
      sy14 +- vc sdy3 0
      sy15 +- vc sdy2 0
      sy16 +- vc sdy1 0
      idx cos iwd2 2700000
      idy sin ihd2 2700000
      il +- hc 0 idx
      it +- vc 0 idy
      ir +- hc idx 0
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M l vc L sx1 sy8 L x1 y7 L sx2 sy7 L x2 y6 L sx3 sy6 L x3 y5 L sx4 sy5 L x4 y4 L sx5 sy4 L x5 y3 L sx6 sy3 L x6 y2 L sx7 sy2 L x7 y1 L sx8 sy1 L hc t L sx9 sy1 L x8 y1 L sx10 sy2 L x9 y2 L sx11 sy3 L x10 y3 L sx12 sy4 L x11 y4 L sx13 sy5 L x12 y5 L sx14 sy6 L x13 y6 L sx15 sy7 L x14 y7 L sx16 sy8 L r vc L sx16 sy9 L x14 y8 L sx15 sy10 L x13 y9 L sx14 sy11 L x12 y10 L sx13 sy12 L x11 y11 L sx12 sy13 L x10 y12 L sx11 sy14 L x9 y13 L sx10 sy15 L x8 y14 L sx9 sy16 L hc b L sx8 sy16 L x7 y14 L sx7 sy15 L x6 y13 L sx6 sy14 L x5 y12 L sx5 sy13 L x4 y11 L sx4 sy12 L x3 y10 L sx3 sy11 L x2 y9 L sx2 sy10 L x1 y8 L sx1 sy9 Z"]},sun:{av:"adj 25000",gd:`a pin 12500 adj 46875
      g0 +- 50000 0 a
      g1 */ g0 30274 32768
      g2 */ g0 12540 32768
      g3 +- g1 50000 0
      g4 +- g2 50000 0
      g5 +- 50000 0 g1
      g6 +- 50000 0 g2
      g7 */ g0 23170 32768
      g8 +- 50000 g7 0
      g9 +- 50000 0 g7
      g10 */ g5 3 4
      g11 */ g6 3 4
      g12 +- g10 3662 0
      g13 +- g11 3662 0
      g14 +- g11 12500 0
      g15 +- 100000 0 g10
      g16 +- 100000 0 g12
      g17 +- 100000 0 g13
      g18 +- 100000 0 g14
      ox1 */ w 18436 21600
      oy1 */ h 3163 21600
      ox2 */ w 3163 21600
      oy2 */ h 18436 21600
      x8 */ w g8 100000
      x9 */ w g9 100000
      x10 */ w g10 100000
      x12 */ w g12 100000
      x13 */ w g13 100000
      x14 */ w g14 100000
      x15 */ w g15 100000
      x16 */ w g16 100000
      x17 */ w g17 100000
      x18 */ w g18 100000
      x19 */ w a 100000
      wR */ w g0 100000
      hR */ h g0 100000
      y8 */ h g8 100000
      y9 */ h g9 100000
      y10 */ h g10 100000
      y12 */ h g12 100000
      y13 */ h g13 100000
      y14 */ h g14 100000
      y15 */ h g15 100000
      y16 */ h g16 100000
      y17 */ h g17 100000
      y18 */ h g18 100000`,rect:"x9 y9 x8 y8",paths:["M r vc L x15 y18 L x15 y14 Z M ox1 oy1 L x16 y13 L x17 y12 Z M hc t L x18 y10 L x14 y10 Z M ox2 oy1 L x13 y12 L x12 y13 Z M l vc L x10 y14 L x10 y18 Z M ox2 oy2 L x12 y17 L x13 y16 Z M hc b L x14 y15 L x18 y15 Z M ox1 oy2 L x17 y16 L x16 y17 Z M x19 vc A wR hR cd2 21600000 Z"]},moon:{av:"adj 50000",gd:`a pin 0 adj 87500
      g0 */ ss a 100000
      g0w */ g0 w ss
      g1 +- ss 0 g0
      g2 */ g0 g0 g1
      g3 */ ss ss g1
      g4 */ g3 2 1
      g5 +- g4 0 g2
      g6 +- g5 0 g0
      g6w */ g6 w ss
      g7 */ g5 1 2
      g8 +- g7 0 g0
      dy1 */ g8 hd2 ss
      g10h +- vc 0 dy1
      g11h +- vc dy1 0
      g12 */ g0 9598 32768
      g12w */ g12 w ss
      g13 +- ss 0 g12
      q1 */ ss ss 1
      q2 */ g13 g13 1
      q3 +- q1 0 q2
      q4 sqrt q3
      dy4 */ q4 hd2 ss
      g15h +- vc 0 dy4
      g16h +- vc dy4 0
      g17w +- g6w 0 g0w
      g18w */ g17w 1 2
      dx2p +- g0w g18w w
      dx2 */ dx2p -1 1
      dy2 */ hd2 -1 1
      stAng1 at2 dx2 dy2
      enAngp1 at2 dx2 hd2
      enAng1 +- enAngp1 0 21600000
      swAng1 +- enAng1 0 stAng1`,rect:"g12w g15h g0w g16h",paths:["M r b A w hd2 cd4 cd2 A g18w dy1 stAng1 swAng1 Z"]},heart:{gd:`dx1 */ w 49 48
      dx2 */ w 10 48
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc dx2 0
      x4 +- hc dx1 0
      y1 +- t 0 hd3
      il */ w 1 6
      ir */ w 5 6
      ib */ h 2 3`,rect:"il hd4 ir ib",paths:["M hc hd4 C x3 y1 x4 hd4 hc b C x1 hd4 x2 y1 hc hd4 Z"]},lightningBolt:{gd:`x4 */ w 8757 21600
      x9 */ w 13917 21600
      y4 */ h 7437 21600
      y10 */ h 14277 21600`,rect:"x4 y4 x9 y10",paths:["w=21600 h=21600 M 8472 0 L 12860 6080 L 11050 6797 L 16577 12007 L 14767 12877 L 21600 21600 L 10012 14915 L 12222 13987 L 5022 9705 L 7602 8382 L 0 3890 Z"]},cloud:{gd:`il */ w 2977 21600
      it */ h 3262 21600
      ir */ w 17087 21600
      ib */ h 17337 21600`,rect:"il it ir ib",paths:["w=43200 h=43200 M 3900 14370 A 6753 9190 -11429249 7426832 A 5333 7267 -8646143 5396714 A 4365 5945 -8748475 5983381 A 4857 6595 -7859164 7034504 A 5333 7273 -4722533 6541615 A 6775 9220 -2776035 7816140 A 5785 7867 37501 6842000 A 6752 9215 1347096 6910353 A 7720 10543 3974558 4542661 A 4360 5918 -16496525 8804134 A 4345 5945 -14809710 9151131 Z","w=43200 h=43200 fill=none M 4693 26177 A 4345 5945 5204520 1585770 M 6928 34899 A 4360 5918 4416628 686848 M 16478 39090 A 6752 9215 8257449 844866 M 28827 34751 A 6752 9215 387196 959901 M 34129 22954 A 5785 7867 -4217541 4255042 M 41798 15354 A 5333 7273 1819082 1665090 M 38324 5426 A 4857 6595 -824660 891534 M 29078 3952 A 4857 6595 -8950887 1091722 M 22141 4720 A 4365 5945 -9809656 1061181 M 14000 5192 A 6753 9190 -4002417 739161 M 4127 15789 A 6753 9190 9459261 711490"]},cloudCallout:{av:"adj1 -20833; adj2 62500",gd:`dxPos */ w adj1 100000
      dyPos */ h adj2 100000
      xPos +- hc dxPos 0
      yPos +- vc dyPos 0
      ht cat2 hd2 dxPos dyPos
      wt sat2 wd2 dxPos dyPos
      g2 cat2 wd2 ht wt
      g3 sat2 hd2 ht wt
      g4 +- hc g2 0
      g5 +- vc g3 0
      g6 +- g4 0 xPos
      g7 +- g5 0 yPos
      g8 mod g6 g7 0
      g9 */ ss 6600 21600
      g10 +- g8 0 g9
      g11 */ g10 1 3
      g12 */ ss 1800 21600
      g13 +- g11 g12 0
      g14 */ g13 g6 g8
      g15 */ g13 g7 g8
      g16 +- g14 xPos 0
      g17 +- g15 yPos 0
      g18 */ ss 4800 21600
      g19 */ g11 2 1
      g20 +- g18 g19 0
      g21 */ g20 g6 g8
      g22 */ g20 g7 g8
      g23 +- g21 xPos 0
      g24 +- g22 yPos 0
      g25 */ ss 1200 21600
      g26 */ ss 600 21600
      x23 +- xPos g26 0
      x24 +- g16 g25 0
      x25 +- g23 g12 0
      il */ w 2977 21600
      it */ h 3262 21600
      ir */ w 17087 21600
      ib */ h 17337 21600`,rect:"il it ir ib",paths:["w=43200 h=43200 M 3900 14370 A 6753 9190 -11429249 7426832 A 5333 7267 -8646143 5396714 A 4365 5945 -8748475 5983381 A 4857 6595 -7859164 7034504 A 5333 7273 -4722533 6541615 A 6775 9220 -2776035 7816140 A 5785 7867 37501 6842000 A 6752 9215 1347096 6910353 A 7720 10543 3974558 4542661 A 4360 5918 -16496525 8804134 A 4345 5945 -14809710 9151131 Z","M x23 yPos A g26 g26 0 21600000 Z","M x24 g17 A g25 g25 0 21600000 Z","M x25 g24 A g12 g12 0 21600000 Z","w=43200 h=43200 fill=none M 4693 26177 A 4345 5945 5204520 1585770 M 6928 34899 A 4360 5918 4416628 686848 M 16478 39090 A 6752 9215 8257449 844866 M 28827 34751 A 6752 9215 387196 959901 M 34129 22954 A 5785 7867 -4217541 4255042 M 41798 15354 A 5333 7273 1819082 1665090 M 38324 5426 A 4857 6595 -824660 891534 M 29078 3952 A 4857 6595 -8950887 1091722 M 22141 4720 A 4365 5945 -9809656 1061181 M 14000 5192 A 6753 9190 -4002417 739161 M 4127 15789 A 6753 9190 9459261 711490"]},smileyFace:{av:"adj 4653",gd:`a pin -4653 adj 4653
      x1 */ w 4969 21699
      x2 */ w 6215 21600
      x3 */ w 13135 21600
      x4 */ w 16640 21600
      y1 */ h 7570 21600
      y3 */ h 16515 21600
      dy2 */ h a 100000
      y2 +- y3 0 dy2
      y4 +- y3 dy2 0
      dy3 */ h a 50000
      y5 +- y4 dy3 0
      wR */ w 1125 21600
      hR */ h 1125 21600
      idx cos wd2 2700000
      idy sin hd2 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["stroke=0 M l vc A wd2 hd2 cd2 21600000 Z","fill=darkenLess M x2 y1 A wR hR cd2 21600000 M x3 y1 A wR hR cd2 21600000","fill=none M x1 y2 Q hc y5 x4 y2","fill=none M l vc A wd2 hd2 cd2 21600000 Z"]},wedgeEllipseCallout:{av:"adj1 -20833; adj2 62500",gd:`dxPos */ w adj1 100000
      dyPos */ h adj2 100000
      xPos +- hc dxPos 0
      yPos +- vc dyPos 0
      sdx */ dxPos h 1
      sdy */ dyPos w 1
      pang at2 sdx sdy
      stAng +- pang 660000 0
      enAng +- pang 0 660000
      dx1 cos wd2 stAng
      dy1 sin hd2 stAng
      x1 +- hc dx1 0
      y1 +- vc dy1 0
      dx2 cos wd2 enAng
      dy2 sin hd2 enAng
      stAng1 at2 dx1 dy1
      enAng1 at2 dx2 dy2
      swAng1 +- enAng1 0 stAng1
      swAng2 +- swAng1 21600000 0
      swAng ?: swAng1 swAng1 swAng2
      idx cos wd2 2700000
      idy sin hd2 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M xPos yPos L x1 y1 A wd2 hd2 stAng1 swAng Z"]},wedgeRectCallout:{av:"adj1 -20833; adj2 62500",gd:`dxPos */ w adj1 100000
      dyPos */ h adj2 100000
      xPos +- hc dxPos 0
      yPos +- vc dyPos 0
      dq */ dxPos h w
      ady abs dyPos
      adq abs dq
      dz +- ady 0 adq
      xg1 ?: dxPos 7 2
      xg2 ?: dxPos 10 5
      x1 */ w xg1 12
      x2 */ w xg2 12
      yg1 ?: dyPos 7 2
      yg2 ?: dyPos 10 5
      y1 */ h yg1 12
      y2 */ h yg2 12
      t1 ?: dxPos l xPos
      xl ?: dz l t1
      t2 ?: dyPos x1 xPos
      xt ?: dz t2 x1
      t3 ?: dxPos xPos r
      xr ?: dz r t3
      t4 ?: dyPos xPos x1
      xb ?: dz t4 x1
      t5 ?: dxPos y1 yPos
      yl ?: dz y1 t5
      t6 ?: dyPos t yPos
      yt ?: dz t6 t
      t7 ?: dxPos yPos y1
      yr ?: dz y1 t7
      t8 ?: dyPos yPos b
      yb ?: dz t8 b`,paths:["M l t L x1 t L xt yt L x2 t L r t L r y1 L xr yr L r y2 L r b L x2 b L xb yb L x1 b L l b L l y2 L xl yl L l y1 Z"]},wedgeRoundRectCallout:{av:"adj1 -20833; adj2 62500; adj3 16667",gd:`dxPos */ w adj1 100000
      dyPos */ h adj2 100000
      xPos +- hc dxPos 0
      yPos +- vc dyPos 0
      dq */ dxPos h w
      ady abs dyPos
      adq abs dq
      dz +- ady 0 adq
      xg1 ?: dxPos 7 2
      xg2 ?: dxPos 10 5
      x1 */ w xg1 12
      x2 */ w xg2 12
      yg1 ?: dyPos 7 2
      yg2 ?: dyPos 10 5
      y1 */ h yg1 12
      y2 */ h yg2 12
      t1 ?: dxPos l xPos
      xl ?: dz l t1
      t2 ?: dyPos x1 xPos
      xt ?: dz t2 x1
      t3 ?: dxPos xPos r
      xr ?: dz r t3
      t4 ?: dyPos xPos x1
      xb ?: dz t4 x1
      t5 ?: dxPos y1 yPos
      yl ?: dz y1 t5
      t6 ?: dyPos t yPos
      yt ?: dz t6 t
      t7 ?: dxPos yPos y1
      yr ?: dz y1 t7
      t8 ?: dyPos yPos b
      yb ?: dz t8 b
      u1 */ ss adj3 100000
      u2 +- r 0 u1
      v2 +- b 0 u1
      il */ u1 29289 100000
      ir +- r 0 il
      ib +- b 0 il`,rect:"il il ir ib",paths:["M l u1 A u1 u1 cd2 cd4 L x1 t L xt yt L x2 t L u2 t A u1 u1 3cd4 cd4 L r y1 L xr yr L r y2 L r v2 A u1 u1 0 cd4 L x2 b L xb yb L x1 b L u1 b A u1 u1 cd4 cd4 L l y2 L xl yl L l y1 Z"]},bracePair:{av:"adj 8333",gd:`a pin 0 adj 25000
      x1 */ ss a 100000
      x2 */ ss a 50000
      x3 +- r 0 x2
      x4 +- r 0 x1
      y2 +- vc 0 x1
      y3 +- vc x1 0
      y4 +- b 0 x1
      it */ x1 29289 100000
      il +- x1 it 0
      ir +- r 0 il
      ib +- b 0 it`,rect:"il il ir ib",paths:["stroke=0 M x2 b A x1 x1 cd4 cd4 L x1 y3 A x1 x1 0 -5400000 A x1 x1 cd4 -5400000 L x1 x1 A x1 x1 cd2 cd4 L x3 t A x1 x1 3cd4 cd4 L x4 y2 A x1 x1 cd2 -5400000 A x1 x1 3cd4 -5400000 L x4 y4 A x1 x1 0 cd4 Z","fill=none M x2 b A x1 x1 cd4 cd4 L x1 y3 A x1 x1 0 -5400000 A x1 x1 cd4 -5400000 L x1 x1 A x1 x1 cd2 cd4 M x3 t A x1 x1 3cd4 cd4 L x4 y2 A x1 x1 cd2 -5400000 A x1 x1 3cd4 -5400000 L x4 y4 A x1 x1 0 cd4"]},bracketPair:{av:"adj 16667",gd:`a pin 0 adj 50000
      x1 */ ss a 100000
      x2 +- r 0 x1
      y2 +- b 0 x1
      il */ x1 29289 100000
      ir +- r 0 il
      ib +- b 0 il`,rect:"il il ir ib",paths:["stroke=0 M l x1 A x1 x1 cd2 cd4 L x2 t A x1 x1 3cd4 cd4 L r y2 A x1 x1 0 cd4 L x1 b A x1 x1 cd4 cd4 Z","fill=none M x1 b A x1 x1 cd4 cd4 L l x1 A x1 x1 cd2 cd4 M x2 t A x1 x1 3cd4 cd4 L r y2 A x1 x1 0 cd4"]},leftBrace:{av:"adj1 8333; adj2 50000",gd:`a2 pin 0 adj2 100000
      q1 +- 100000 0 a2
      q2 min q1 a2
      q3 */ q2 1 2
      maxAdj1 */ q3 h ss
      a1 pin 0 adj1 maxAdj1
      y1 */ ss a1 100000
      y3 */ h a2 100000
      y4 +- y3 y1 0
      dx1 cos wd2 2700000
      dy1 sin y1 2700000
      il +- r 0 dx1
      it +- y1 0 dy1
      ib +- b dy1 y1`,rect:"il it r ib",paths:["stroke=0 M r b A wd2 y1 cd4 cd4 L hc y4 A wd2 y1 0 -5400000 A wd2 y1 cd4 -5400000 L hc y1 A wd2 y1 cd2 cd4 Z","fill=none M r b A wd2 y1 cd4 cd4 L hc y4 A wd2 y1 0 -5400000 A wd2 y1 cd4 -5400000 L hc y1 A wd2 y1 cd2 cd4"]},rightBrace:{av:"adj1 8333; adj2 50000",gd:`a2 pin 0 adj2 100000
      q1 +- 100000 0 a2
      q2 min q1 a2
      q3 */ q2 1 2
      maxAdj1 */ q3 h ss
      a1 pin 0 adj1 maxAdj1
      y1 */ ss a1 100000
      y3 */ h a2 100000
      y2 +- y3 0 y1
      y4 +- b 0 y1
      dx1 cos wd2 2700000
      dy1 sin y1 2700000
      ir +- l dx1 0
      it +- y1 0 dy1
      ib +- b dy1 y1`,rect:"l it ir ib",paths:["stroke=0 M l t A wd2 y1 3cd4 cd4 L hc y2 A wd2 y1 cd2 -5400000 A wd2 y1 3cd4 -5400000 L hc y4 A wd2 y1 0 cd4 Z","fill=none M l t A wd2 y1 3cd4 cd4 L hc y2 A wd2 y1 cd2 -5400000 A wd2 y1 3cd4 -5400000 L hc y4 A wd2 y1 0 cd4"]},leftBracket:{av:"adj 8333",gd:`maxAdj */ 50000 h ss
      a pin 0 adj maxAdj
      y1 */ ss a 100000
      y2 +- b 0 y1
      dx1 cos w 2700000
      dy1 sin y1 2700000
      il +- r 0 dx1
      it +- y1 0 dy1
      ib +- b dy1 y1`,rect:"il it r ib",paths:["stroke=0 M r b A w y1 cd4 cd4 L l y1 A w y1 cd2 cd4 Z","fill=none M r b A w y1 cd4 cd4 L l y1 A w y1 cd2 cd4"]},rightBracket:{av:"adj 8333",gd:`maxAdj */ 50000 h ss
      a pin 0 adj maxAdj
      y1 */ ss a 100000
      y2 +- b 0 y1
      dx1 cos w 2700000
      dy1 sin y1 2700000
      ir +- l dx1 0
      it +- y1 0 dy1
      ib +- b dy1 y1`,rect:"l it ir ib",paths:["stroke=0 M l t A w y1 3cd4 cd4 L r y2 A w y1 0 cd4 Z","fill=none M l t A w y1 3cd4 cd4 L r y2 A w y1 0 cd4"]},teardrop:{av:"adj 100000",gd:`a pin 0 adj 200000
      r2 sqrt 2
      tw */ wd2 r2 1
      th */ hd2 r2 1
      sw */ tw a 100000
      sh */ th a 100000
      dx1 cos sw 2700000
      dy1 sin sh 2700000
      x1 +- hc dx1 0
      y1 +- vc 0 dy1
      x2 +/ hc x1 2
      y2 +/ vc y1 2
      idx cos wd2 2700000
      idy sin hd2 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M l vc A wd2 hd2 cd2 cd4 Q x2 t x1 y1 Q r y2 r vc A wd2 hd2 0 cd4 A wd2 hd2 cd4 cd4 Z"]}},Va={flowChartCollate:{gd:`ir */ w 3 4
      ib */ h 3 4`,rect:"wd4 hd4 ir ib",paths:["w=2 h=2 M 0 0 L 2 0 L 1 1 L 2 2 L 0 2 L 1 1 Z"]},flowChartDecision:{gd:`ir */ w 3 4
      ib */ h 3 4`,rect:"wd4 hd4 ir ib",paths:["w=2 h=2 M 0 1 L 1 0 L 2 1 L 1 2 Z"]},flowChartDelay:{gd:`idx cos wd2 2700000
      idy sin hd2 2700000
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"l it ir ib",paths:["M l t L hc t A wd2 hd2 3cd4 cd2 L l b Z"]},flowChartDocument:{gd:`y1 */ h 17322 21600
      y2 */ h 20172 21600`,rect:"l t r y1",paths:["w=21600 h=21600 M 0 0 L 21600 0 L 21600 17322 C 10800 17322 10800 23922 0 20172 Z"]},flowChartExtract:{gd:"x2 */ w 3 4",rect:"wd4 vc x2 b",paths:["w=2 h=2 M 0 2 L 1 0 L 2 2 Z"]},flowChartInputOutput:{gd:`x3 */ w 2 5
      x4 */ w 3 5
      x5 */ w 4 5
      x6 */ w 9 10`,rect:"wd5 t x5 b",paths:["w=5 h=5 M 0 5 L 1 0 L 5 0 L 4 5 Z"]},flowChartInternalStorage:{rect:"wd8 hd8 r b",paths:["w=1 h=1 stroke=0 M 0 0 L 1 0 L 1 1 L 0 1 Z","w=8 h=8 fill=none M 1 0 L 1 8 M 0 1 L 8 1","w=1 h=1 fill=none M 0 0 L 1 0 L 1 1 L 0 1 Z"]},flowChartMagneticDisk:{gd:"y3 */ h 5 6",rect:"l hd3 r y3",paths:["w=6 h=6 stroke=0 M 0 1 A 3 1 cd2 cd2 L 6 5 A 3 1 0 cd2 Z","w=6 h=6 fill=none M 6 1 A 3 1 0 cd2","w=6 h=6 fill=none M 0 1 A 3 1 cd2 cd2 L 6 5 A 3 1 0 cd2 Z"]},flowChartManualInput:{rect:"l hd5 r b",paths:["w=5 h=5 M 0 1 L 5 0 L 5 5 L 0 5 Z"]},flowChartManualOperation:{gd:`x3 */ w 4 5
      x4 */ w 9 10`,rect:"wd5 t x3 b",paths:["w=5 h=5 M 0 0 L 5 0 L 4 5 L 1 5 Z"]},flowChartMerge:{gd:"x2 */ w 3 4",rect:"wd4 t x2 vc",paths:["w=2 h=2 M 0 0 L 2 0 L 1 2 Z"]},flowChartOffpageConnector:{gd:"y1 */ h 4 5",rect:"l t r y1",paths:["w=10 h=10 M 0 0 L 10 0 L 10 8 L 5 10 L 0 8 Z"]},flowChartOr:{gd:`idx cos wd2 2700000
      idy sin hd2 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["stroke=0 M l vc A wd2 hd2 cd2 cd4 A wd2 hd2 3cd4 cd4 A wd2 hd2 0 cd4 A wd2 hd2 cd4 cd4 Z","fill=none M hc t L hc b M l vc L r vc","fill=none M l vc A wd2 hd2 cd2 cd4 A wd2 hd2 3cd4 cd4 A wd2 hd2 0 cd4 A wd2 hd2 cd4 cd4 Z"]},flowChartPredefinedProcess:{gd:"x2 */ w 7 8",rect:"wd8 t x2 b",paths:["w=1 h=1 stroke=0 M 0 0 L 1 0 L 1 1 L 0 1 Z","w=8 h=8 fill=none M 1 0 L 1 8 M 7 0 L 7 8","w=1 h=1 fill=none M 0 0 L 1 0 L 1 1 L 0 1 Z"]},flowChartPreparation:{gd:"x2 */ w 4 5",rect:"wd5 t x2 b",paths:["w=10 h=10 M 0 5 L 2 0 L 8 0 L 10 5 L 8 10 L 2 10 Z"]},flowChartSort:{gd:`ir */ w 3 4
      ib */ h 3 4`,rect:"wd4 hd4 ir ib",paths:["w=2 h=2 stroke=0 M 0 1 L 1 0 L 2 1 L 1 2 Z","w=2 h=2 fill=none M 0 1 L 2 1","w=2 h=2 fill=none M 0 1 L 1 0 L 2 1 L 1 2 Z"]},flowChartSummingJunction:{gd:`idx cos wd2 2700000
      idy sin hd2 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["stroke=0 M l vc A wd2 hd2 cd2 cd4 A wd2 hd2 3cd4 cd4 A wd2 hd2 0 cd4 A wd2 hd2 cd4 cd4 Z","fill=none M il it L ir ib M ir it L il ib","fill=none M l vc A wd2 hd2 cd2 cd4 A wd2 hd2 3cd4 cd4 A wd2 hd2 0 cd4 A wd2 hd2 cd4 cd4 Z"]},flowChartTerminator:{gd:`il */ w 1018 21600
      ir */ w 20582 21600
      it */ h 3163 21600
      ib */ h 18437 21600`,rect:"il it ir ib",paths:["w=21600 h=21600 M 3475 0 L 18125 0 A 3475 10800 3cd4 cd2 L 3475 21600 A 3475 10800 cd4 cd2 Z"]},wave:{av:"adj1 12500; adj2 0",gd:`a1 pin 0 adj1 20000
      a2 pin -10000 adj2 10000
      y1 */ h a1 100000
      dy2 */ y1 10 3
      y2 +- y1 0 dy2
      y3 +- y1 dy2 0
      y4 +- b 0 y1
      y5 +- y4 0 dy2
      y6 +- y4 dy2 0
      of */ w a2 100000
      of2 */ w a2 50000
      x1 abs of
      dx2 ?: of2 0 of2
      x2 +- l 0 dx2
      dx5 ?: of2 of2 0
      x5 +- r 0 dx5
      dx3 +/ dx2 x5 3
      x3 +- x2 dx3 0
      x4 +/ x3 x5 2
      x6 +- l dx5 0
      x10 +- r dx2 0
      x7 +- x6 dx3 0
      x8 +/ x7 x10 2
      x9 +- r 0 x1
      xAdj +- hc of 0
      xAdj2 +- hc 0 of
      il max x2 x6
      ir min x5 x10
      it */ h a1 50000
      ib +- b 0 it`,rect:"il it ir ib",paths:["M x2 y1 C x3 y2 x4 y3 x5 y1 L x10 y4 C x8 y6 x7 y5 x6 y4 Z"]},can:{av:"adj 25000",gd:`maxAdj */ 50000 h ss
      a pin 0 adj maxAdj
      y1 */ ss a 200000
      y2 +- y1 y1 0
      y3 +- b 0 y1`,rect:"l y2 r y3",paths:["stroke=0 M l y1 A wd2 y1 cd2 -10800000 L r y3 A wd2 y1 0 cd2 Z","fill=lighten stroke=0 M l y1 A wd2 y1 cd2 cd2 A wd2 y1 0 cd2 Z","fill=none M r y1 A wd2 y1 0 cd2 A wd2 y1 cd2 cd2 L r y3 A wd2 y1 0 cd2 L l y1"]},cube:{av:"adj 25000",gd:`a pin 0 adj 100000
      y1 */ ss a 100000
      y4 +- b 0 y1
      y2 */ y4 1 2
      y3 +/ y1 b 2
      x4 +- r 0 y1
      x2 */ x4 1 2
      x3 +/ y1 r 2`,rect:"l y1 x4 b",paths:["stroke=0 M l y1 L x4 y1 L x4 b L l b Z","fill=darkenLess stroke=0 M x4 y1 L r t L r y4 L x4 b Z","fill=lightenLess stroke=0 M l y1 L y1 t L r t L x4 y1 Z","fill=none M l y1 L y1 t L r t L r y4 L x4 b L l b Z M l y1 L x4 y1 L r t M x4 y1 L x4 b"]},bevel:{av:"adj 12500",gd:`a pin 0 adj 50000
      x1 */ ss a 100000
      x2 +- r 0 x1
      y2 +- b 0 x1`,rect:"x1 x1 x2 y2",paths:["stroke=0 M x1 x1 L x2 x1 L x2 y2 L x1 y2 Z","fill=lightenLess stroke=0 M l t L r t L x2 x1 L x1 x1 Z","fill=darkenLess stroke=0 M l b L x1 y2 L x2 y2 L r b Z","fill=lighten stroke=0 M l t L x1 x1 L x1 y2 L l b Z","fill=darken stroke=0 M r t L r b L x2 y2 L x2 x1 Z","fill=none M l t L r t L r b L l b Z M x1 x1 L x2 x1 L x2 y2 L x1 y2 Z M l t L x1 x1 M l b L x1 y2 M r t L x2 x1 M r b L x2 y2"]},foldedCorner:{av:"adj 16667",gd:`a pin 0 adj 50000
      dy2 */ ss a 100000
      dy1 */ dy2 1 5
      x1 +- r 0 dy2
      x2 +- x1 dy1 0
      y2 +- b 0 dy2
      y1 +- y2 dy1 0`,rect:"l t r y2",paths:["stroke=0 M l t L r t L r y2 L x1 b L l b Z","fill=darkenLess stroke=0 M x1 b L x2 y1 L r y2 Z","fill=none M x1 b L x2 y1 L r y2 L x1 b L l b L l t L r t L r y2"]},plaque:{av:"adj 16667",gd:`a pin 0 adj 50000
      x1 */ ss a 100000
      x2 +- r 0 x1
      y2 +- b 0 x1
      il */ x1 70711 100000
      ir +- r 0 il
      ib +- b 0 il`,rect:"il il ir ib",paths:["M l x1 A x1 x1 cd4 -5400000 L x2 t A x1 x1 cd2 -5400000 L r y2 A x1 x1 3cd4 -5400000 L x1 b A x1 x1 0 -5400000 Z"]},frame:{av:"adj1 12500",gd:`a1 pin 0 adj1 50000
      x1 */ ss a1 100000
      x4 +- r 0 x1
      y4 +- b 0 x1`,rect:"x1 x1 x4 y4",paths:["M l t L r t L r b L l b Z M x1 x1 L x1 y4 L x4 y4 L x4 x1 Z"]},donut:{av:"adj 25000",gd:`a pin 0 adj 50000
      dr */ ss a 100000
      iwd2 +- wd2 0 dr
      ihd2 +- hd2 0 dr
      idx cos wd2 2700000
      idy sin hd2 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M l vc A wd2 hd2 cd2 cd4 A wd2 hd2 3cd4 cd4 A wd2 hd2 0 cd4 A wd2 hd2 cd4 cd4 Z M dr vc A iwd2 ihd2 cd2 -5400000 A iwd2 ihd2 cd4 -5400000 A iwd2 ihd2 0 -5400000 A iwd2 ihd2 3cd4 -5400000 Z"]},noSmoking:{av:"adj 18750",gd:`a pin 0 adj 50000
      dr */ ss a 100000
      iwd2 +- wd2 0 dr
      ihd2 +- hd2 0 dr
      ang at2 w h
      ct cos ihd2 ang
      st sin iwd2 ang
      m mod ct st 0
      n */ iwd2 ihd2 m
      drd2 */ dr 1 2
      dang at2 n drd2
      2dang */ dang 2 1
      swAng +- -10800000 2dang 0
      t3 at2 w h
      stAng1 +- t3 0 dang
      stAng2 +- stAng1 0 cd2
      ct1 cos ihd2 stAng1
      st1 sin iwd2 stAng1
      m1 mod ct1 st1 0
      n1 */ iwd2 ihd2 m1
      dx1 cos n1 stAng1
      dy1 sin n1 stAng1
      x1 +- hc dx1 0
      y1 +- vc dy1 0
      x2 +- hc 0 dx1
      y2 +- vc 0 dy1
      idx cos wd2 2700000
      idy sin hd2 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0`,rect:"il it ir ib",paths:["M l vc A wd2 hd2 cd2 cd4 A wd2 hd2 3cd4 cd4 A wd2 hd2 0 cd4 A wd2 hd2 cd4 cd4 Z M x1 y1 A iwd2 ihd2 stAng1 swAng Z M x2 y2 A iwd2 ihd2 stAng2 swAng Z"]}},Ha={gear6:{av:"adj1 15000; adj2 3526",gd:`a1 pin 0 adj1 20000
      a2 pin 0 adj2 5358
      th */ ss a1 100000
      lFD */ ss a2 100000
      th2 */ th 1 2
      l2 */ lFD 1 2
      l3 +- th2 l2 0
      rh +- hd2 0 th
      rw +- wd2 0 th
      maxr min rw rh
      ha at2 maxr l3
      aA1 +- 19800000 0 ha
      aD1 +- 19800000 ha 0
      dxa1 cos rw aA1
      dya1 sin rh aA1
      bA1 at2 dxa1 dya1
      xA1 +- hc dxa1 0
      yA1 +- vc dya1 0
      dxd1 cos rw aD1
      dyd1 sin rh aD1
      bD1 at2 dxd1 dyd1
      xD1 +- hc dxd1 0
      yD1 +- vc dyd1 0
      xAD1 +- xA1 0 xD1
      yAD1 +- yA1 0 yD1
      aT1 at2 yAD1 xAD1
      dxF1 sin lFD aT1
      dyF1 cos lFD aT1
      xF1 +- xD1 dxF1 0
      yF1 +- yD1 dyF1 0
      xE1 +- xA1 0 dxF1
      yE1 +- yA1 0 dyF1
      yC1t sin th aT1
      xC1t cos th aT1
      yC1 +- yF1 yC1t 0
      xC1 +- xF1 0 xC1t
      yB1 +- yE1 yC1t 0
      xB1 +- xE1 0 xC1t
      aD6 +- 3cd4 ha 0
      dxd6 cos rw aD6
      dyd6 sin rh aD6
      bD6 at2 dxd6 dyd6
      xD6 +- hc dxd6 0
      yD6 +- vc dyd6 0
      xA6 +- hc 0 dxd6
      xF6 +- xD6 0 lFD
      xE6 +- xA6 lFD 0
      yC6 +- yD6 0 th
      swAng1 +- bA1 0 bD6
      swAng2 */ bD1 -2 1
      yA2 +- b 0 yD1
      yB2 +- b 0 yC1
      yC2 +- b 0 yB1
      yD2 +- b 0 yA1
      bD2 +- 0 0 bA1
      yD3 +- b 0 yD6
      yC3 +- b 0 yC6
      bD3 +- bD6 cd2 0
      xA5 +- r 0 xD1
      xB5 +- r 0 xC1
      xC5 +- r 0 xB1
      xD5 +- r 0 xA1
      bD4 +- cd2 bD1 0
      bD5 +- cd2 0 bA1`,rect:"xD5 yA1 xA1 yD2",paths:["M xA1 yA1 L xB1 yB1 L xC1 yC1 L xD1 yD1 A rw rh bD1 swAng2 L xC1 yB2 L xB1 yC2 L xA1 yD2 A rw rh bD2 swAng1 L xF6 yC3 L xE6 yC3 L xA6 yD3 A rw rh bD3 swAng1 L xC5 yC2 L xB5 yB2 L xA5 yA2 A rw rh bD4 swAng2 L xB5 yC1 L xC5 yB1 L xD5 yA1 A rw rh bD5 swAng1 L xE6 yC6 L xF6 yC6 L xD6 yD6 A rw rh bD6 swAng1 Z"]},gear9:{av:"adj1 10000; adj2 1763",gd:`a1 pin 0 adj1 20000
      a2 pin 0 adj2 2679
      th */ ss a1 100000
      lFD */ ss a2 100000
      th2 */ th 1 2
      l2 */ lFD 1 2
      l3 +- th2 l2 0
      rh +- hd2 0 th
      rw +- wd2 0 th
      maxr min rw rh
      ha at2 maxr l3
      aA1 +- 18600000 0 ha
      aD1 +- 18600000 ha 0
      dxa1 cos rw aA1
      dya1 sin rh aA1
      bA1 at2 dxa1 dya1
      xA1 +- hc dxa1 0
      yA1 +- vc dya1 0
      dxd1 cos rw aD1
      dyd1 sin rh aD1
      bD1 at2 dxd1 dyd1
      xD1 +- hc dxd1 0
      yD1 +- vc dyd1 0
      xAD1 +- xA1 0 xD1
      yAD1 +- yA1 0 yD1
      aT1 at2 yAD1 xAD1
      dxF1 sin lFD aT1
      dyF1 cos lFD aT1
      xF1 +- xD1 dxF1 0
      yF1 +- yD1 dyF1 0
      xE1 +- xA1 0 dxF1
      yE1 +- yA1 0 dyF1
      yC1t sin th aT1
      xC1t cos th aT1
      yC1 +- yF1 yC1t 0
      xC1 +- xF1 0 xC1t
      yB1 +- yE1 yC1t 0
      xB1 +- xE1 0 xC1t
      aA2 +- 21000000 0 ha
      aD2 +- 21000000 ha 0
      dxa2 cos rw aA2
      dya2 sin rh aA2
      bA2 at2 dxa2 dya2
      xA2 +- hc dxa2 0
      yA2 +- vc dya2 0
      dxd2 cos rw aD2
      dyd2 sin rh aD2
      bD2 at2 dxd2 dyd2
      xD2 +- hc dxd2 0
      yD2 +- vc dyd2 0
      xAD2 +- xA2 0 xD2
      yAD2 +- yA2 0 yD2
      aT2 at2 yAD2 xAD2
      dxF2 sin lFD aT2
      dyF2 cos lFD aT2
      xF2 +- xD2 dxF2 0
      yF2 +- yD2 dyF2 0
      xE2 +- xA2 0 dxF2
      yE2 +- yA2 0 dyF2
      yC2t sin th aT2
      xC2t cos th aT2
      yC2 +- yF2 yC2t 0
      xC2 +- xF2 0 xC2t
      yB2 +- yE2 yC2t 0
      xB2 +- xE2 0 xC2t
      aA3 +- 1800000 0 ha
      aD3 +- 1800000 ha 0
      dxa3 cos rw aA3
      dya3 sin rh aA3
      bA3 at2 dxa3 dya3
      xA3 +- hc dxa3 0
      yA3 +- vc dya3 0
      dxd3 cos rw aD3
      dyd3 sin rh aD3
      bD3 at2 dxd3 dyd3
      xD3 +- hc dxd3 0
      yD3 +- vc dyd3 0
      xAD3 +- xA3 0 xD3
      yAD3 +- yA3 0 yD3
      aT3 at2 yAD3 xAD3
      dxF3 sin lFD aT3
      dyF3 cos lFD aT3
      xF3 +- xD3 dxF3 0
      yF3 +- yD3 dyF3 0
      xE3 +- xA3 0 dxF3
      yE3 +- yA3 0 dyF3
      yC3t sin th aT3
      xC3t cos th aT3
      yC3 +- yF3 yC3t 0
      xC3 +- xF3 0 xC3t
      yB3 +- yE3 yC3t 0
      xB3 +- xE3 0 xC3t
      aA4 +- 4200000 0 ha
      aD4 +- 4200000 ha 0
      dxa4 cos rw aA4
      dya4 sin rh aA4
      bA4 at2 dxa4 dya4
      xA4 +- hc dxa4 0
      yA4 +- vc dya4 0
      dxd4 cos rw aD4
      dyd4 sin rh aD4
      bD4 at2 dxd4 dyd4
      xD4 +- hc dxd4 0
      yD4 +- vc dyd4 0
      xAD4 +- xA4 0 xD4
      yAD4 +- yA4 0 yD4
      aT4 at2 yAD4 xAD4
      dxF4 sin lFD aT4
      dyF4 cos lFD aT4
      xF4 +- xD4 dxF4 0
      yF4 +- yD4 dyF4 0
      xE4 +- xA4 0 dxF4
      yE4 +- yA4 0 dyF4
      yC4t sin th aT4
      xC4t cos th aT4
      yC4 +- yF4 yC4t 0
      xC4 +- xF4 0 xC4t
      yB4 +- yE4 yC4t 0
      xB4 +- xE4 0 xC4t
      aD9 +- 3cd4 ha 0
      dxd9 cos rw aD9
      dyd9 sin rh aD9
      bD9 at2 dxd9 dyd9
      xD9 +- hc dxd9 0
      yD9 +- vc dyd9 0
      xA9 +- hc 0 dxd9
      xF9 +- xD9 0 lFD
      xE9 +- xA9 lFD 0
      yC9 +- yD9 0 th
      sw91 +- bA1 0 bD9
      sw12 +- bA2 0 bD1
      sw23 +- bA3 0 bD2
      sw34 +- bA4 0 bD3
      bA5 +- cd2 0 bD4
      sw45 +- bA5 0 bD4
      xA5 +- r 0 xD4
      xB5 +- r 0 xC4
      xC5 +- r 0 xB4
      xD5 +- r 0 xA4
      bD5 +- cd2 0 bA4
      xA6 +- r 0 xD3
      xB6 +- r 0 xC3
      xC6 +- r 0 xB3
      xD6 +- r 0 xA3
      bD6 +- cd2 0 bA3
      xA7 +- r 0 xD2
      xB7 +- r 0 xC2
      xC7 +- r 0 xB2
      xD7 +- r 0 xA2
      bD7 +- cd2 0 bA2
      xA8 +- r 0 xD1
      xB8 +- r 0 xC1
      xC8 +- r 0 xB1
      xD8 +- r 0 xA1
      bD8 +- cd2 0 bA1`,rect:"xA8 yD1 xD1 yD3",paths:["M xA1 yA1 L xB1 yB1 L xC1 yC1 L xD1 yD1 A rw rh bD1 sw12 L xB2 yB2 L xC2 yC2 L xD2 yD2 A rw rh bD2 sw23 L xB3 yB3 L xC3 yC3 L xD3 yD3 A rw rh bD3 sw34 L xB4 yB4 L xC4 yC4 L xD4 yD4 A rw rh bD4 sw45 L xB5 yC4 L xC5 yB4 L xD5 yA4 A rw rh bD5 sw34 L xB6 yC3 L xC6 yB3 L xD6 yA3 A rw rh bD6 sw23 L xB7 yC2 L xC7 yB2 L xD7 yA2 A rw rh bD7 sw12 L xB8 yC1 L xC8 yB1 L xD8 yA1 A rw rh bD8 sw91 L xE9 yC9 L xF9 yC9 L xD9 yD9 A rw rh bD9 sw91 Z"]},irregularSeal1:{gd:`x5 */ w 4627 21600
      x12 */ w 8485 21600
      x21 */ w 16702 21600
      x24 */ w 14522 21600
      y3 */ h 6320 21600
      y6 */ h 8615 21600
      y9 */ h 13937 21600
      y18 */ h 13290 21600`,rect:"x5 y3 x21 y9",paths:["w=21600 h=21600 M 10800 5800 L 14522 0 L 14155 5325 L 18380 4457 L 16702 7315 L 21097 8137 L 17607 10475 L 21600 13290 L 16837 12942 L 18145 18095 L 14020 14457 L 13247 19737 L 10532 14935 L 8485 21600 L 7715 15627 L 4762 17617 L 5667 13937 L 135 14587 L 3722 11775 L 0 8615 L 4627 7617 L 370 2295 L 7312 6320 L 8352 2295 Z"]},irregularSeal2:{gd:`x2 */ w 9722 21600
      x5 */ w 5372 21600
      x16 */ w 11612 21600
      x19 */ w 14640 21600
      y2 */ h 1887 21600
      y3 */ h 6382 21600
      y8 */ h 12877 21600
      y14 */ h 19712 21600
      y16 */ h 18842 21600
      y17 */ h 15935 21600
      y24 */ h 6645 21600`,rect:"x5 y3 x19 y17",paths:["w=21600 h=21600 M 11462 4342 L 14790 0 L 14525 5777 L 18007 3172 L 16380 6532 L 21600 6645 L 16985 9402 L 18270 11290 L 16380 12310 L 18877 15632 L 14640 14350 L 14942 17370 L 12180 15935 L 11612 18842 L 9872 17370 L 8700 19712 L 7527 18125 L 4917 21600 L 4805 18240 L 1285 17825 L 3330 15370 L 0 12877 L 3935 11592 L 1172 8270 L 5372 7817 L 4502 3625 L 8550 6382 L 9722 1887 Z"]},cornerTabs:{gd:`md mod w h 0
      dx */ 1 md 20
      y1 +- 0 b dx
      x1 +- 0 r dx`,rect:"dx dx x1 y1",paths:["M l t L dx t L l dx Z","M l y1 L dx b L l b Z","M x1 t L r t L r dx Z","M r y1 L r b L x1 b Z"]},plaqueTabs:{gd:`md mod w h 0
      dx */ 1 md 20
      y1 +- 0 b dx
      x1 +- 0 r dx`,rect:"dx dx x1 y1",paths:["M l t L dx t A dx dx 0 cd4 Z","M l y1 A dx dx 3cd4 cd4 L l b Z","M x1 t L r t L r dx A dx dx cd4 cd4 Z","M r y1 L r b L x1 b A dx dx cd2 cd4 Z"]},squareTabs:{gd:`md mod w h 0
      dx */ 1 md 20
      y1 +- 0 b dx
      x1 +- 0 r dx`,rect:"dx dx x1 y1",paths:["M l t L dx t L dx dx L l dx Z","M l y1 L dx y1 L dx b L l b Z","M x1 t L r t L r dx L x1 dx Z","M x1 y1 L r y1 L r b L x1 b Z"]},chartPlus:{paths:["w=10 h=10 fill=none M 5 0 L 5 10 M 0 5 L 10 5","w=10 h=10 stroke=0 M 0 0 L 0 10 L 10 10 L 10 0 Z"]},chartStar:{paths:["w=10 h=10 fill=none M 0 0 L 10 10 M 0 10 L 10 0 M 5 0 L 5 10","w=10 h=10 stroke=0 M 0 0 L 0 10 L 10 10 L 10 0 Z"]},chartX:{paths:["w=10 h=10 fill=none M 0 0 L 10 10 M 0 10 L 10 0","w=10 h=10 stroke=0 M 0 0 L 0 10 L 10 10 L 10 0 Z"]},actionButtonBackPrevious:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g10 +- vc dx2 0
      g11 +- hc 0 dx2
      g12 +- hc dx2 0`,paths:["stroke=0 M l t L r t L r b L l b Z M g11 vc L g12 g9 L g12 g10 Z","stroke=0 fill=darken M g11 vc L g12 g9 L g12 g10 Z","fill=none M g11 vc L g12 g9 L g12 g10 Z","fill=none M l t L r t L r b L l b Z"]},actionButtonBeginning:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g10 +- vc dx2 0
      g11 +- hc 0 dx2
      g12 +- hc dx2 0
      g13 */ ss 3 4
      g14 */ g13 1 8
      g15 */ g13 1 4
      g16 +- g11 g14 0
      g17 +- g11 g15 0`,paths:["stroke=0 M l t L r t L r b L l b Z M g17 vc L g12 g9 L g12 g10 Z M g16 g9 L g11 g9 L g11 g10 L g16 g10 Z","stroke=0 fill=darken M g17 vc L g12 g9 L g12 g10 Z M g16 g9 L g11 g9 L g11 g10 L g16 g10 Z","fill=none M g17 vc L g12 g9 L g12 g10 Z M g16 g9 L g11 g9 L g11 g10 L g16 g10 Z","fill=none M l t L r t L r b L l b Z"]},actionButtonDocument:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g10 +- vc dx2 0
      dx1 */ ss 9 32
      g11 +- hc 0 dx1
      g12 +- hc dx1 0
      g13 */ ss 3 16
      g14 +- g12 0 g13
      g15 +- g9 g13 0`,paths:["stroke=0 M l t L r t L r b L l b Z M g11 g9 L g14 g9 L g12 g15 L g12 g10 L g11 g10 Z","stroke=0 fill=darkenLess M g11 g9 L g14 g9 L g14 g15 L g12 g15 L g12 g10 L g11 g10 Z","stroke=0 fill=darken M g14 g9 L g14 g15 L g12 g15 Z","fill=none M g11 g9 L g14 g9 L g12 g15 L g12 g10 L g11 g10 Z M g12 g15 L g14 g15 L g14 g9","fill=none M l t L r t L r b L l b Z"]},actionButtonEnd:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g10 +- vc dx2 0
      g11 +- hc 0 dx2
      g12 +- hc dx2 0
      g13 */ ss 3 4
      g14 */ g13 3 4
      g15 */ g13 7 8
      g16 +- g11 g14 0
      g17 +- g11 g15 0`,paths:["stroke=0 M l t L r t L r b L l b Z M g16 vc L g11 g9 L g11 g10 Z M g17 g9 L g12 g9 L g12 g10 L g17 g10 Z","stroke=0 fill=darken M g16 vc L g11 g9 L g11 g10 Z M g17 g9 L g12 g9 L g12 g10 L g17 g10 Z","fill=none M g16 vc L g11 g9 L g11 g10 Z M g17 g9 L g12 g9 L g12 g10 L g17 g10 Z","fill=none M l t L r t L r b L l b Z"]},actionButtonForwardNext:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g10 +- vc dx2 0
      g11 +- hc 0 dx2
      g12 +- hc dx2 0`,paths:["stroke=0 M l t L r t L r b L l b Z M g12 vc L g11 g9 L g11 g10 Z","stroke=0 fill=darken M g12 vc L g11 g9 L g11 g10 Z","fill=none M g12 vc L g11 g9 L g11 g10 Z","fill=none M l t L r t L r b L l b Z"]},actionButtonHelp:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g11 +- hc 0 dx2
      g13 */ ss 3 4
      g14 */ g13 1 7
      g15 */ g13 3 14
      g16 */ g13 2 7
      g19 */ g13 3 7
      g20 */ g13 4 7
      g21 */ g13 17 28
      g23 */ g13 21 28
      g24 */ g13 11 14
      g27 +- g9 g16 0
      g29 +- g9 g21 0
      g30 +- g9 g23 0
      g31 +- g9 g24 0
      g33 +- g11 g15 0
      g36 +- g11 g19 0
      g37 +- g11 g20 0
      g41 */ g13 1 14
      g42 */ g13 3 28`,paths:["stroke=0 M l t L r t L r b L l b Z M g33 g27 A g16 g16 cd2 cd2 A g14 g15 0 cd4 A g41 g42 3cd4 -5400000 L g37 g30 L g36 g30 L g36 g29 A g14 g15 cd2 cd4 A g41 g42 cd4 -5400000 A g14 g14 0 -10800000 Z M hc g31 A g42 g42 3cd4 21600000 Z","stroke=0 fill=darken M g33 g27 A g16 g16 cd2 cd2 A g14 g15 0 cd4 A g41 g42 3cd4 -5400000 L g37 g30 L g36 g30 L g36 g29 A g14 g15 cd2 cd4 A g41 g42 cd4 -5400000 A g14 g14 0 -10800000 Z M hc g31 A g42 g42 3cd4 21600000 Z","fill=none M g33 g27 A g16 g16 cd2 cd2 A g14 g15 0 cd4 A g41 g42 3cd4 -5400000 L g37 g30 L g36 g30 L g36 g29 A g14 g15 cd2 cd4 A g41 g42 cd4 -5400000 A g14 g14 0 -10800000 Z M hc g31 A g42 g42 3cd4 21600000 Z","fill=none M l t L r t L r b L l b Z"]},actionButtonHome:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g10 +- vc dx2 0
      g11 +- hc 0 dx2
      g12 +- hc dx2 0
      g13 */ ss 3 4
      g14 */ g13 1 16
      g15 */ g13 1 8
      g16 */ g13 3 16
      g17 */ g13 5 16
      g18 */ g13 7 16
      g19 */ g13 9 16
      g20 */ g13 11 16
      g21 */ g13 3 4
      g22 */ g13 13 16
      g23 */ g13 7 8
      g24 +- g9 g14 0
      g25 +- g9 g16 0
      g26 +- g9 g17 0
      g27 +- g9 g21 0
      g28 +- g11 g15 0
      g29 +- g11 g18 0
      g30 +- g11 g19 0
      g31 +- g11 g20 0
      g32 +- g11 g22 0
      g33 +- g11 g23 0`,paths:["stroke=0 M l t L r t L r b L l b Z M hc g9 L g11 vc L g28 vc L g28 g10 L g33 g10 L g33 vc L g12 vc L g32 g26 L g32 g24 L g31 g24 L g31 g25 Z","stroke=0 fill=darkenLess M g32 g26 L g32 g24 L g31 g24 L g31 g25 Z M g28 vc L g28 g10 L g29 g10 L g29 g27 L g30 g27 L g30 g10 L g33 g10 L g33 vc Z","stroke=0 fill=darken M hc g9 L g11 vc L g12 vc Z M g29 g27 L g30 g27 L g30 g10 L g29 g10 Z","fill=none M hc g9 L g31 g25 L g31 g24 L g32 g24 L g32 g26 L g12 vc L g33 vc L g33 g10 L g28 g10 L g28 vc L g11 vc Z M g31 g25 L g32 g26 M g33 vc L g28 vc M g29 g10 L g29 g27 L g30 g27 L g30 g10","fill=none M l t L r t L r b L l b Z"]},actionButtonInformation:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g11 +- hc 0 dx2
      g13 */ ss 3 4
      g14 */ g13 1 32
      g17 */ g13 5 16
      g18 */ g13 3 8
      g19 */ g13 13 32
      g20 */ g13 19 32
      g22 */ g13 11 16
      g23 */ g13 13 16
      g24 */ g13 7 8
      g25 +- g9 g14 0
      g28 +- g9 g17 0
      g29 +- g9 g18 0
      g30 +- g9 g23 0
      g31 +- g9 g24 0
      g32 +- g11 g17 0
      g34 +- g11 g19 0
      g35 +- g11 g20 0
      g37 +- g11 g22 0
      g38 */ g13 3 32`,paths:["stroke=0 M l t L r t L r b L l b Z M hc g9 A dx2 dx2 3cd4 21600000 Z","stroke=0 fill=darken M hc g9 A dx2 dx2 3cd4 21600000 Z M hc g25 A g38 g38 3cd4 21600000 M g32 g28 L g32 g29 L g34 g29 L g34 g30 L g32 g30 L g32 g31 L g37 g31 L g37 g30 L g35 g30 L g35 g28 Z","stroke=0 fill=lighten M hc g25 A g38 g38 3cd4 21600000 M g32 g28 L g35 g28 L g35 g30 L g37 g30 L g37 g31 L g32 g31 L g32 g30 L g34 g30 L g34 g29 L g32 g29 Z","fill=none M hc g9 A dx2 dx2 3cd4 21600000 Z M hc g25 A g38 g38 3cd4 21600000 M g32 g28 L g35 g28 L g35 g30 L g37 g30 L g37 g31 L g32 g31 L g32 g30 L g34 g30 L g34 g29 L g32 g29 Z","fill=none M l t L r t L r b L l b Z"]},actionButtonMovie:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g10 +- vc dx2 0
      g11 +- hc 0 dx2
      g12 +- hc dx2 0
      g13 */ ss 3 4
      g14 */ g13 1455 21600
      g15 */ g13 1905 21600
      g16 */ g13 2325 21600
      g17 */ g13 16155 21600
      g18 */ g13 17010 21600
      g19 */ g13 19335 21600
      g20 */ g13 19725 21600
      g21 */ g13 20595 21600
      g22 */ g13 5280 21600
      g23 */ g13 5730 21600
      g24 */ g13 6630 21600
      g25 */ g13 7492 21600
      g26 */ g13 9067 21600
      g27 */ g13 9555 21600
      g28 */ g13 13342 21600
      g29 */ g13 14580 21600
      g30 */ g13 15592 21600
      g31 +- g11 g14 0
      g32 +- g11 g15 0
      g33 +- g11 g16 0
      g34 +- g11 g17 0
      g35 +- g11 g18 0
      g36 +- g11 g19 0
      g37 +- g11 g20 0
      g38 +- g11 g21 0
      g39 +- g9 g22 0
      g40 +- g9 g23 0
      g41 +- g9 g24 0
      g42 +- g9 g25 0
      g43 +- g9 g26 0
      g44 +- g9 g27 0
      g45 +- g9 g28 0
      g46 +- g9 g29 0
      g47 +- g9 g30 0`,paths:["stroke=0 M l t L r t L r b L l b Z M g11 g39 L g11 g44 L g31 g44 L g32 g43 L g33 g43 L g33 g47 L g35 g47 L g35 g45 L g36 g45 L g38 g46 L g12 g46 L g12 g41 L g38 g41 L g37 g42 L g35 g42 L g35 g41 L g34 g40 L g32 g40 L g31 g39 Z","stroke=0 fill=darken M g11 g39 L g11 g44 L g31 g44 L g32 g43 L g33 g43 L g33 g47 L g35 g47 L g35 g45 L g36 g45 L g38 g46 L g12 g46 L g12 g41 L g38 g41 L g37 g42 L g35 g42 L g35 g41 L g34 g40 L g32 g40 L g31 g39 Z","fill=none M g11 g39 L g11 g44 L g31 g44 L g32 g43 L g33 g43 L g33 g47 L g35 g47 L g35 g45 L g36 g45 L g38 g46 L g12 g46 L g12 g41 L g38 g41 L g37 g42 L g35 g42 L g35 g41 L g34 g40 L g32 g40 L g31 g39 Z","fill=none M l t L r t L r b L l b Z"]},actionButtonReturn:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g10 +- vc dx2 0
      g11 +- hc 0 dx2
      g12 +- hc dx2 0
      g13 */ ss 3 4
      g14 */ g13 7 8
      g15 */ g13 3 4
      g16 */ g13 5 8
      g17 */ g13 3 8
      g18 */ g13 1 4
      g19 +- g9 g15 0
      g20 +- g9 g16 0
      g21 +- g9 g18 0
      g22 +- g11 g14 0
      g23 +- g11 g15 0
      g24 +- g11 g16 0
      g25 +- g11 g17 0
      g26 +- g11 g18 0
      g27 */ g13 1 8`,paths:["stroke=0 M l t L r t L r b L l b Z M g12 g21 L g23 g9 L hc g21 L g24 g21 L g24 g20 A g27 g27 0 cd4 L g25 g19 A g27 g27 cd4 cd4 L g26 g21 L g11 g21 L g11 g20 A g17 g17 cd2 -5400000 L hc g10 A g17 g17 cd4 -5400000 L g22 g21 Z","stroke=0 fill=darken M g12 g21 L g23 g9 L hc g21 L g24 g21 L g24 g20 A g27 g27 0 cd4 L g25 g19 A g27 g27 cd4 cd4 L g26 g21 L g11 g21 L g11 g20 A g17 g17 cd2 -5400000 L hc g10 A g17 g17 cd4 -5400000 L g22 g21 Z","fill=none M g12 g21 L g22 g21 L g22 g20 A g17 g17 0 cd4 L g25 g10 A g17 g17 cd4 cd4 L g11 g21 L g26 g21 L g26 g20 A g27 g27 cd2 -5400000 L hc g19 A g27 g27 cd4 -5400000 L g24 g21 L hc g21 L g23 g9 Z","fill=none M l t L r t L r b L l b Z"]},actionButtonSound:{gd:`dx2 */ ss 3 8
      g9 +- vc 0 dx2
      g10 +- vc dx2 0
      g11 +- hc 0 dx2
      g12 +- hc dx2 0
      g13 */ ss 3 4
      g14 */ g13 1 8
      g15 */ g13 5 16
      g16 */ g13 5 8
      g17 */ g13 11 16
      g18 */ g13 3 4
      g19 */ g13 7 8
      g20 +- g9 g14 0
      g21 +- g9 g15 0
      g22 +- g9 g17 0
      g23 +- g9 g19 0
      g24 +- g11 g15 0
      g25 +- g11 g16 0
      g26 +- g11 g18 0`,paths:["stroke=0 M l t L r t L r b L l b Z M g11 g21 L g11 g22 L g24 g22 L g25 g10 L g25 g9 L g24 g21 Z","stroke=0 fill=darken M g11 g21 L g11 g22 L g24 g22 L g25 g10 L g25 g9 L g24 g21 Z","fill=none M g11 g21 L g24 g21 L g25 g9 L g25 g10 L g24 g22 L g11 g22 Z M g26 g21 L g12 g20 M g26 vc L g12 vc M g26 g22 L g12 g23","fill=none M l t L r t L r b L l b Z"]}},Ua={rightArrow:{av:"adj1 50000; adj2 50000",gd:`maxAdj2 */ 100000 w ss
      a1 pin 0 adj1 100000
      a2 pin 0 adj2 maxAdj2
      dx1 */ ss a2 100000
      x1 +- r 0 dx1
      dy1 */ h a1 200000
      y1 +- vc 0 dy1
      y2 +- vc dy1 0
      dx2 */ y1 dx1 hd2
      x2 +- x1 dx2 0`,rect:"l y1 x2 y2",paths:["M l y1 L x1 y1 L x1 t L r vc L x1 b L x1 y2 L l y2 Z"]},leftArrow:{av:"adj1 50000; adj2 50000",gd:`maxAdj2 */ 100000 w ss
      a1 pin 0 adj1 100000
      a2 pin 0 adj2 maxAdj2
      dx2 */ ss a2 100000
      x2 +- l dx2 0
      dy1 */ h a1 200000
      y1 +- vc 0 dy1
      y2 +- vc dy1 0
      dx1 */ y1 dx2 hd2
      x1 +- x2 0 dx1`,rect:"x1 y1 r y2",paths:["M l vc L x2 t L x2 y1 L r y1 L r y2 L x2 y2 L x2 b Z"]},upArrow:{av:"adj1 50000; adj2 50000",gd:`maxAdj2 */ 100000 h ss
      a1 pin 0 adj1 100000
      a2 pin 0 adj2 maxAdj2
      dy2 */ ss a2 100000
      y2 +- t dy2 0
      dx1 */ w a1 200000
      x1 +- hc 0 dx1
      x2 +- hc dx1 0
      dy1 */ x1 dy2 wd2
      y1 +- y2 0 dy1`,rect:"x1 y1 x2 b",paths:["M l y2 L hc t L r y2 L x2 y2 L x2 b L x1 b L x1 y2 Z"]},downArrow:{av:"adj1 50000; adj2 50000",gd:`maxAdj2 */ 100000 h ss
      a1 pin 0 adj1 100000
      a2 pin 0 adj2 maxAdj2
      dy1 */ ss a2 100000
      y1 +- b 0 dy1
      dx1 */ w a1 200000
      x1 +- hc 0 dx1
      x2 +- hc dx1 0
      dy2 */ x1 dy1 wd2
      y2 +- y1 dy2 0`,rect:"x1 t x2 y2",paths:["M l y1 L x1 y1 L x1 t L x2 t L x2 y1 L r y1 L hc b Z"]},leftRightArrow:{av:"adj1 50000; adj2 50000",gd:`maxAdj2 */ 50000 w ss
      a1 pin 0 adj1 100000
      a2 pin 0 adj2 maxAdj2
      x2 */ ss a2 100000
      x3 +- r 0 x2
      dy */ h a1 200000
      y1 +- vc 0 dy
      y2 +- vc dy 0
      dx1 */ y1 x2 hd2
      x1 +- x2 0 dx1
      x4 +- x3 dx1 0`,rect:"x1 y1 x4 y2",paths:["M l vc L x2 t L x2 y1 L x3 y1 L x3 t L r vc L x3 b L x3 y2 L x2 y2 L x2 b Z"]},upDownArrow:{av:"adj1 50000; adj2 50000",gd:`maxAdj2 */ 50000 h ss
      a1 pin 0 adj1 100000
      a2 pin 0 adj2 maxAdj2
      y2 */ ss a2 100000
      y3 +- b 0 y2
      dx1 */ w a1 200000
      x1 +- hc 0 dx1
      x2 +- hc dx1 0
      dy1 */ x1 y2 wd2
      y1 +- y2 0 dy1
      y4 +- y3 dy1 0`,rect:"x1 y1 x2 y4",paths:["M l y2 L hc t L r y2 L x2 y2 L x2 y3 L r y3 L hc b L l y3 L x1 y3 L x1 y2 Z"]},notchedRightArrow:{av:"adj1 50000; adj2 50000",gd:`maxAdj2 */ 100000 w ss
      a1 pin 0 adj1 100000
      a2 pin 0 adj2 maxAdj2
      dx2 */ ss a2 100000
      x2 +- r 0 dx2
      dy1 */ h a1 200000
      y1 +- vc 0 dy1
      y2 +- vc dy1 0
      x1 */ dy1 dx2 hd2
      x3 +- r 0 x1`,rect:"x1 y1 x3 y2",paths:["M l y1 L x2 y1 L x2 t L r vc L x2 b L x2 y2 L l y2 L x1 vc Z"]},chevron:{av:"adj 50000",gd:`maxAdj */ 100000 w ss
      a pin 0 adj maxAdj
      x1 */ ss a 100000
      x2 +- r 0 x1
      dx +- x2 0 x1
      il ?: dx x1 l
      ir ?: dx x2 r`,rect:"il t ir b",paths:["M l t L x2 t L r vc L x2 b L l b L x1 vc Z"]},homePlate:{av:"adj 50000",gd:`maxAdj */ 100000 w ss
      a pin 0 adj maxAdj
      dx1 */ ss a 100000
      x1 +- r 0 dx1
      ir +/ x1 r 2`,rect:"l t ir b",paths:["M l t L x1 t L r vc L x1 b L l b Z"]},uturnArrow:{av:"adj1 25000; adj2 25000; adj3 25000; adj4 43750; adj5 75000",gd:`a2 pin 0 adj2 25000
      maxAdj1 */ a2 2 1
      a1 pin 0 adj1 maxAdj1
      q2 */ a1 ss h
      q3 +- 100000 0 q2
      maxAdj3 */ q3 h ss
      a3 pin 0 adj3 maxAdj3
      q1 +- a3 a1 0
      minAdj5 */ q1 ss h
      a5 pin minAdj5 adj5 100000
      th */ ss a1 100000
      aw2 */ ss a2 100000
      th2 */ th 1 2
      dh2 +- aw2 0 th2
      y5 */ h a5 100000
      ah */ ss a3 100000
      y4 +- y5 0 ah
      x9 +- r 0 dh2
      bw */ x9 1 2
      bs min bw y4
      maxAdj4 */ bs 100000 ss
      a4 pin 0 adj4 maxAdj4
      bd */ ss a4 100000
      bd3 +- bd 0 th
      bd2 max bd3 0
      x3 +- th bd2 0
      x8 +- r 0 aw2
      x6 +- x8 0 aw2
      x7 +- x6 dh2 0
      x4 +- x9 0 bd
      x5 +- x7 0 bd2`,paths:["M l b L l bd A bd bd cd2 cd4 L x4 t A bd bd 3cd4 cd4 L x9 y4 L r y4 L x8 y5 L x6 y4 L x7 y4 L x7 x3 A bd2 bd2 0 -5400000 L x3 th A bd2 bd2 3cd4 -5400000 L th b Z"]},curvedRightArrow:{av:"adj1 25000; adj2 50000; adj3 25000",gd:`maxAdj2 */ 50000 h ss
      a2 pin 0 adj2 maxAdj2
      a1 pin 0 adj1 a2
      th */ ss a1 100000
      aw */ ss a2 100000
      q1 +/ th aw 4
      hR +- hd2 0 q1
      q7 */ hR 2 1
      q8 */ q7 q7 1
      q9 */ th th 1
      q10 +- q8 0 q9
      q11 sqrt q10
      idx */ q11 w q7
      maxAdj3 */ 100000 idx ss
      a3 pin 0 adj3 maxAdj3
      ah */ ss a3 100000
      y3 +- hR th 0
      q2 */ w w 1
      q3 */ ah ah 1
      q4 +- q2 0 q3
      q5 sqrt q4
      dy */ q5 hR w
      y5 +- hR dy 0
      y7 +- y3 dy 0
      q6 +- aw 0 th
      dh */ q6 1 2
      y4 +- y5 0 dh
      y8 +- y7 dh 0
      aw2 */ aw 1 2
      y6 +- b 0 aw2
      x1 +- r 0 ah
      swAng at2 ah dy
      stAng +- cd2 0 swAng
      mswAng +- 0 0 swAng
      q12 */ th 1 2
      dang2 at2 idx q12
      swAng2 +- dang2 0 cd4
      swAng3 +- cd4 dang2 0
      stAng3 +- cd2 0 dang2`,paths:["stroke=0 M l hR A w hR cd2 mswAng L x1 y4 L r y6 L x1 y8 L x1 y7 A w hR stAng swAng Z","fill=darkenLess stroke=0 M r th A w hR 3cd4 swAng2 A w hR stAng3 swAng3 Z","fill=none M l hR A w hR cd2 mswAng L x1 y4 L r y6 L x1 y8 L x1 y7 A w hR stAng swAng L l hR A w hR cd2 cd4 L r th A w hR 3cd4 swAng2"]},curvedLeftArrow:{av:"adj1 25000; adj2 50000; adj3 25000",gd:`maxAdj2 */ 50000 h ss
      a2 pin 0 adj2 maxAdj2
      a1 pin 0 adj1 a2
      th */ ss a1 100000
      aw */ ss a2 100000
      q1 +/ th aw 4
      hR +- hd2 0 q1
      q7 */ hR 2 1
      q8 */ q7 q7 1
      q9 */ th th 1
      q10 +- q8 0 q9
      q11 sqrt q10
      idx */ q11 w q7
      maxAdj3 */ 100000 idx ss
      a3 pin 0 adj3 maxAdj3
      ah */ ss a3 100000
      y3 +- hR th 0
      q2 */ w w 1
      q3 */ ah ah 1
      q4 +- q2 0 q3
      q5 sqrt q4
      dy */ q5 hR w
      y5 +- hR dy 0
      y7 +- y3 dy 0
      q6 +- aw 0 th
      dh */ q6 1 2
      y4 +- y5 0 dh
      y8 +- y7 dh 0
      aw2 */ aw 1 2
      y6 +- b 0 aw2
      x1 +- l ah 0
      swAng at2 ah dy
      q12 */ th 1 2
      dang2 at2 idx q12
      swAng2 +- dang2 0 swAng
      swAng3 +- swAng dang2 0
      stAng3 +- 0 0 dang2`,paths:["stroke=0 M l y6 L x1 y4 L x1 y5 A w hR swAng swAng2 A w hR stAng3 swAng3 L x1 y8 Z","fill=darkenLess stroke=0 M r y3 A w hR 0 -5400000 L l t A w hR 3cd4 cd4 Z","fill=none M r y3 A w hR 0 -5400000 L l t A w hR 3cd4 cd4 L r y3 A w hR 0 swAng L x1 y8 L l y6 L x1 y4 L x1 y5 A w hR swAng swAng2"]},curvedUpArrow:{av:"adj1 25000; adj2 50000; adj3 25000",gd:`maxAdj2 */ 50000 w ss
      a2 pin 0 adj2 maxAdj2
      a1 pin 0 adj1 100000
      th */ ss a1 100000
      aw */ ss a2 100000
      q1 +/ th aw 4
      wR +- wd2 0 q1
      q7 */ wR 2 1
      q8 */ q7 q7 1
      q9 */ th th 1
      q10 +- q8 0 q9
      q11 sqrt q10
      idy */ q11 h q7
      maxAdj3 */ 100000 idy ss
      a3 pin 0 adj3 maxAdj3
      ah */ ss a3 100000
      x3 +- wR th 0
      q2 */ h h 1
      q3 */ ah ah 1
      q4 +- q2 0 q3
      q5 sqrt q4
      dx */ q5 wR h
      x5 +- wR dx 0
      x7 +- x3 dx 0
      q6 +- aw 0 th
      dh */ q6 1 2
      x4 +- x5 0 dh
      x8 +- x7 dh 0
      aw2 */ aw 1 2
      x6 +- r 0 aw2
      y1 +- t ah 0
      swAng at2 ah dx
      iy +- t idy 0
      ix +/ wR x3 2
      q12 */ th 1 2
      dang2 at2 idy q12
      swAng2 +- dang2 0 swAng
      stAng3 +- cd4 0 swAng
      swAng3 +- swAng dang2 0
      stAng2 +- cd4 0 dang2`,paths:["stroke=0 M x6 t L x8 y1 L x7 y1 A wR h stAng3 swAng3 A wR h stAng2 swAng2 L x4 y1 Z","fill=darkenLess stroke=0 M wR b A wR h cd4 cd4 L th t A wR h cd2 -5400000 Z","fill=none M ix iy A wR h stAng2 swAng2 L x4 y1 L x6 t L x8 y1 L x7 y1 A wR h stAng3 swAng L wR b A wR h cd4 cd4 L th t A wR h cd2 -5400000"]},curvedDownArrow:{av:"adj1 25000; adj2 50000; adj3 25000",gd:`maxAdj2 */ 50000 w ss
      a2 pin 0 adj2 maxAdj2
      a1 pin 0 adj1 100000
      th */ ss a1 100000
      aw */ ss a2 100000
      q1 +/ th aw 4
      wR +- wd2 0 q1
      q7 */ wR 2 1
      q8 */ q7 q7 1
      q9 */ th th 1
      q10 +- q8 0 q9
      q11 sqrt q10
      idy */ q11 h q7
      maxAdj3 */ 100000 idy ss
      a3 pin 0 adj3 maxAdj3
      ah */ ss a3 100000
      x3 +- wR th 0
      q2 */ h h 1
      q3 */ ah ah 1
      q4 +- q2 0 q3
      q5 sqrt q4
      dx */ q5 wR h
      x5 +- wR dx 0
      x7 +- x3 dx 0
      q6 +- aw 0 th
      dh */ q6 1 2
      x4 +- x5 0 dh
      x8 +- x7 dh 0
      aw2 */ aw 1 2
      x6 +- r 0 aw2
      y1 +- b 0 ah
      swAng at2 ah dx
      mswAng +- 0 0 swAng
      iy +- b 0 idy
      ix +/ wR x3 2
      q12 */ th 1 2
      dang2 at2 idy q12
      stAng +- 3cd4 swAng 0
      stAng2 +- 3cd4 0 dang2
      swAng2 +- dang2 0 cd4
      swAng3 +- cd4 dang2 0`,paths:["stroke=0 M x6 b L x4 y1 L x5 y1 A wR h stAng mswAng L x3 t A wR h 3cd4 swAng L x8 y1 Z","fill=darkenLess stroke=0 M ix iy A wR h stAng2 swAng2 L l b A wR h cd2 swAng3 Z","fill=none M ix iy A wR h stAng2 swAng2 L l b A wR h cd2 cd4 L x3 t A wR h 3cd4 swAng L x8 y1 L x6 b L x4 y1 L x5 y1 A wR h stAng mswAng"]},bentConnector3:{av:"adj1 50000",gd:"x1 */ w adj1 100000",paths:["fill=none M l t L x1 t L x1 b L r b"]},bentConnector4:{av:"adj1 50000; adj2 50000",gd:`x1 */ w adj1 100000
      y2 */ h adj2 100000`,paths:["fill=none M l t L x1 t L x1 y2 L r y2 L r b"]},bentConnector5:{av:"adj1 50000; adj2 50000; adj3 50000",gd:`x1 */ w adj1 100000
      x3 */ w adj3 100000
      y2 */ h adj2 100000`,paths:["fill=none M l t L x1 t L x1 y2 L x3 y2 L x3 b L r b"]},curvedConnector2:{paths:["fill=none M l t C wd2 t r hd2 r b"]},curvedConnector3:{av:"adj1 50000",gd:`x2 */ w adj1 100000
      x1 +/ l x2 2
      x3 +/ r x2 2
      y3 */ h 3 4`,paths:["fill=none M l t C x1 t x2 hd4 x2 vc C x2 y3 x3 b r b"]},curvedConnector4:{av:"adj1 50000; adj2 50000",gd:`x2 */ w adj1 100000
      x1 +/ l x2 2
      x3 +/ r x2 2
      x4 +/ x2 x3 2
      x5 +/ x3 r 2
      y4 */ h adj2 100000
      y1 +/ t y4 2
      y2 +/ t y1 2
      y3 +/ y1 y4 2
      y5 +/ b y4 2`,paths:["fill=none M l t C x1 t x2 y2 x2 y1 C x2 y3 x4 y4 x3 y4 C x5 y4 r y5 r b"]},curvedConnector5:{av:"adj1 50000; adj2 50000; adj3 50000",gd:`x3 */ w adj1 100000
      x6 */ w adj3 100000
      x1 +/ x3 x6 2
      x2 +/ l x3 2
      x4 +/ x3 x1 2
      x5 +/ x6 x1 2
      x7 +/ x6 r 2
      y4 */ h adj2 100000
      y1 +/ t y4 2
      y2 +/ t y1 2
      y3 +/ y1 y4 2
      y5 +/ b y4 2
      y6 +/ y5 y4 2
      y7 +/ y5 b 2`,paths:["fill=none M l t C x2 t x3 y2 x3 y1 C x3 y3 x4 y4 x1 y4 C x5 y4 x6 y6 x6 y5 C x6 y7 x7 b r b"]},lineInv:{paths:["fill=none M l b L r t"]},mathPlus:{av:"adj1 23520",gd:`a1 pin 0 adj1 73490
      dx1 */ w 73490 200000
      dy1 */ h 73490 200000
      dx2 */ ss a1 200000
      x1 +- hc 0 dx1
      x2 +- hc 0 dx2
      x3 +- hc dx2 0
      x4 +- hc dx1 0
      y1 +- vc 0 dy1
      y2 +- vc 0 dx2
      y3 +- vc dx2 0
      y4 +- vc dy1 0`,rect:"x1 y2 x4 y3",paths:["M x1 y2 L x2 y2 L x2 y1 L x3 y1 L x3 y2 L x4 y2 L x4 y3 L x3 y3 L x3 y4 L x2 y4 L x2 y3 L x1 y3 Z"]},mathMinus:{av:"adj1 23520",gd:`a1 pin 0 adj1 100000
      dy1 */ h a1 200000
      dx1 */ w 73490 200000
      y1 +- vc 0 dy1
      y2 +- vc dy1 0
      x1 +- hc 0 dx1
      x2 +- hc dx1 0`,rect:"x1 y1 x2 y2",paths:["M x1 y1 L x2 y1 L x2 y2 L x1 y2 Z"]}},Wa={ribbon:{av:"adj1 16667; adj2 50000",gd:`a1 pin 0 adj1 33333
      a2 pin 25000 adj2 75000
      x10 +- r 0 wd8
      dx2 */ w a2 200000
      x2 +- hc 0 dx2
      x9 +- hc dx2 0
      x3 +- x2 wd32 0
      x8 +- x9 0 wd32
      x5 +- x2 wd8 0
      x6 +- x9 0 wd8
      x4 +- x5 0 wd32
      x7 +- x6 wd32 0
      y1 */ h a1 200000
      y2 */ h a1 100000
      y4 +- b 0 y2
      y3 */ y4 1 2
      hR */ h a1 400000
      y5 +- b 0 hR
      y6 +- y2 0 hR`,rect:"x2 y2 x9 b",paths:["stroke=0 M l t L x4 t A wd32 hR 3cd4 cd2 L x3 y1 A wd32 hR 3cd4 -10800000 L x8 y2 A wd32 hR cd4 -10800000 L x7 y1 A wd32 hR cd4 cd2 L r t L x10 y3 L r y4 L x9 y4 L x9 y5 A wd32 hR 0 cd4 L x3 b A wd32 hR cd4 cd4 L x2 y4 L l y4 L wd8 y3 Z","fill=darkenLess stroke=0 M x5 hR A wd32 hR 0 cd4 L x3 y1 A wd32 hR 3cd4 -10800000 L x5 y2 Z M x6 hR A wd32 hR cd2 -5400000 L x8 y1 A wd32 hR 3cd4 cd2 L x6 y2 Z","fill=none M l t L x4 t A wd32 hR 3cd4 cd2 L x3 y1 A wd32 hR 3cd4 -10800000 L x8 y2 A wd32 hR cd4 -10800000 L x7 y1 A wd32 hR cd4 cd2 L r t L x10 y3 L r y4 L x9 y4 L x9 y5 A wd32 hR 0 cd4 L x3 b A wd32 hR cd4 cd4 L x2 y4 L l y4 L wd8 y3 Z M x5 hR L x5 y2 M x6 y2 L x6 hR M x2 y4 L x2 y6 M x9 y6 L x9 y4"]},ribbon2:{av:"adj1 16667; adj2 50000",gd:`a1 pin 0 adj1 33333
      a2 pin 25000 adj2 75000
      x10 +- r 0 wd8
      dx2 */ w a2 200000
      x2 +- hc 0 dx2
      x9 +- hc dx2 0
      x3 +- x2 wd32 0
      x8 +- x9 0 wd32
      x5 +- x2 wd8 0
      x6 +- x9 0 wd8
      x4 +- x5 0 wd32
      x7 +- x6 wd32 0
      dy1 */ h a1 200000
      y1 +- b 0 dy1
      dy2 */ h a1 100000
      y2 +- b 0 dy2
      y4 +- t dy2 0
      y3 +/ y4 b 2
      hR */ h a1 400000
      y6 +- b 0 hR
      y7 +- y1 0 hR`,rect:"x2 t x9 y2",paths:["stroke=0 M l b L x4 b A wd32 hR cd4 -10800000 L x3 y1 A wd32 hR cd4 cd2 L x8 y2 A wd32 hR 3cd4 cd2 L x7 y1 A wd32 hR 3cd4 -10800000 L r b L x10 y3 L r y4 L x9 y4 L x9 hR A wd32 hR 0 -5400000 L x3 t A wd32 hR 3cd4 -5400000 L x2 y4 L l y4 L wd8 y3 Z","fill=darkenLess stroke=0 M x5 y6 A wd32 hR 0 -5400000 L x3 y1 A wd32 hR cd4 cd2 L x5 y2 Z M x6 y6 A wd32 hR cd2 cd4 L x8 y1 A wd32 hR cd4 -10800000 L x6 y2 Z","fill=none M l b L x4 b A wd32 hR cd4 -10800000 L x3 y1 A wd32 hR cd4 cd2 L x8 y2 A wd32 hR 3cd4 cd2 L x7 y1 A wd32 hR 3cd4 -10800000 L r b L x10 y3 L r y4 L x9 y4 L x9 hR A wd32 hR 0 -5400000 L x3 t A wd32 hR 3cd4 -5400000 L x2 y4 L l y4 L wd8 y3 Z M x5 y6 L x5 y2 M x6 y2 L x6 y6 M x2 y7 L x2 y4 M x9 y4 L x9 y7"]},ellipseRibbon:{av:"adj1 25000; adj2 50000; adj3 12500",gd:`a1 pin 0 adj1 100000
      a2 pin 25000 adj2 75000
      q10 +- 100000 0 a1
      q11 */ q10 1 2
      q12 +- a1 0 q11
      minAdj3 max 0 q12
      a3 pin minAdj3 adj3 a1
      dx2 */ w a2 200000
      x2 +- hc 0 dx2
      x3 +- x2 wd8 0
      x4 +- r 0 x3
      x5 +- r 0 x2
      x6 +- r 0 wd8
      dy1 */ h a3 100000
      f1 */ 4 dy1 w
      q1 */ x3 x3 w
      q2 +- x3 0 q1
      y1 */ f1 q2 1
      cx1 */ x3 1 2
      cy1 */ f1 cx1 1
      cx2 +- r 0 cx1
      q1 */ h a1 100000
      dy3 +- q1 0 dy1
      q3 */ x2 x2 w
      q4 +- x2 0 q3
      q5 */ f1 q4 1
      y3 +- q5 dy3 0
      q6 +- dy1 dy3 y3
      q7 +- q6 dy1 0
      cy3 +- q7 dy3 0
      rh +- b 0 q1
      q8 */ dy1 14 16
      y2 +/ q8 rh 2
      y5 +- q5 rh 0
      y6 +- y3 rh 0
      cx4 */ x2 1 2
      q9 */ f1 cx4 1
      cy4 +- q9 rh 0
      cx5 +- r 0 cx4
      cy6 +- cy3 rh 0
      y7 +- y1 dy3 0
      cy7 +- q1 q1 y7
      y8 +- b 0 dy1`,rect:"x2 q1 x5 y6",paths:["stroke=0 M l t Q cx1 cy1 x3 y1 L x2 y3 Q hc cy3 x5 y3 L x4 y1 Q cx2 cy1 r t L x6 y2 L r rh Q cx5 cy4 x5 y5 L x5 y6 Q hc cy6 x2 y6 L x2 y5 Q cx4 cy4 l rh L wd8 y2 Z","fill=darkenLess stroke=0 M x3 y7 L x3 y1 L x2 y3 Q hc cy3 x5 y3 L x4 y1 L x4 y7 Q hc cy7 x3 y7 Z","fill=none M l t Q cx1 cy1 x3 y1 L x2 y3 Q hc cy3 x5 y3 L x4 y1 Q cx2 cy1 r t L x6 y2 L r rh Q cx5 cy4 x5 y5 L x5 y6 Q hc cy6 x2 y6 L x2 y5 Q cx4 cy4 l rh L wd8 y2 Z M x2 y5 L x2 y3 M x5 y3 L x5 y5 M x3 y1 L x3 y7 M x4 y7 L x4 y1"]},ellipseRibbon2:{av:"adj1 25000; adj2 50000; adj3 12500",gd:`a1 pin 0 adj1 100000
      a2 pin 25000 adj2 75000
      q10 +- 100000 0 a1
      q11 */ q10 1 2
      q12 +- a1 0 q11
      minAdj3 max 0 q12
      a3 pin minAdj3 adj3 a1
      dx2 */ w a2 200000
      x2 +- hc 0 dx2
      x3 +- x2 wd8 0
      x4 +- r 0 x3
      x5 +- r 0 x2
      x6 +- r 0 wd8
      dy1 */ h a3 100000
      f1 */ 4 dy1 w
      q1 */ x3 x3 w
      q2 +- x3 0 q1
      u1 */ f1 q2 1
      y1 +- b 0 u1
      cx1 */ x3 1 2
      cu1 */ f1 cx1 1
      cy1 +- b 0 cu1
      cx2 +- r 0 cx1
      q1 */ h a1 100000
      dy3 +- q1 0 dy1
      q3 */ x2 x2 w
      q4 +- x2 0 q3
      q5 */ f1 q4 1
      u3 +- q5 dy3 0
      y3 +- b 0 u3
      q6 +- dy1 dy3 u3
      q7 +- q6 dy1 0
      cu3 +- q7 dy3 0
      cy3 +- b 0 cu3
      rh +- b 0 q1
      q8 */ dy1 14 16
      u2 +/ q8 rh 2
      y2 +- b 0 u2
      u5 +- q5 rh 0
      y5 +- b 0 u5
      u6 +- u3 rh 0
      y6 +- b 0 u6
      cx4 */ x2 1 2
      q9 */ f1 cx4 1
      cu4 +- q9 rh 0
      cy4 +- b 0 cu4
      cx5 +- r 0 cx4
      cu6 +- cu3 rh 0
      cy6 +- b 0 cu6
      u7 +- u1 dy3 0
      y7 +- b 0 u7
      cu7 +- q1 q1 u7
      cy7 +- b 0 cu7`,rect:"x2 y6 x5 rh",paths:["stroke=0 M l b Q cx1 cy1 x3 y1 L x2 y3 Q hc cy3 x5 y3 L x4 y1 Q cx2 cy1 r b L x6 y2 L r q1 Q cx5 cy4 x5 y5 L x5 y6 Q hc cy6 x2 y6 L x2 y5 Q cx4 cy4 l q1 L wd8 y2 Z","fill=darkenLess stroke=0 M x3 y7 L x3 y1 L x2 y3 Q hc cy3 x5 y3 L x4 y1 L x4 y7 Q hc cy7 x3 y7 Z","fill=none M l b Q cx1 cy1 x3 y1 L x2 y3 Q hc cy3 x5 y3 L x4 y1 Q cx2 cy1 r b L x6 y2 L r q1 Q cx5 cy4 x5 y5 L x5 y6 Q hc cy6 x2 y6 L x2 y5 Q cx4 cy4 l q1 L wd8 y2 Z M x2 y3 L x2 y5 M x5 y5 L x5 y3 M x3 y7 L x3 y1 M x4 y1 L x4 y7"]},leftRightRibbon:{av:"adj1 50000; adj2 50000; adj3 16667",gd:`a3 pin 0 adj3 33333
      maxAdj1 +- 100000 0 a3
      a1 pin 0 adj1 maxAdj1
      w1 +- wd2 0 wd32
      maxAdj2 */ 100000 w1 ss
      a2 pin 0 adj2 maxAdj2
      x1 */ ss a2 100000
      x4 +- r 0 x1
      dy1 */ h a1 200000
      dy2 */ h a3 -200000
      ly1 +- vc dy2 dy1
      ry4 +- vc dy1 dy2
      ly2 +- ly1 dy1 0
      ry3 +- b 0 ly2
      ly4 */ ly2 2 1
      ry1 +- b 0 ly4
      ly3 +- ly4 0 ly1
      ry2 +- b 0 ly3
      hR */ a3 ss 400000
      x2 +- hc 0 wd32
      x3 +- hc wd32 0
      y1 +- ly1 hR 0
      y2 +- ry2 0 hR`,rect:"x1 ly1 x4 ry4",paths:["stroke=0 M l ly2 L x1 t L x1 ly1 L hc ly1 A wd32 hR 3cd4 cd2 A wd32 hR 3cd4 -10800000 L x4 ry2 L x4 ry1 L r ry3 L x4 b L x4 ry4 L hc ry4 A wd32 hR cd4 cd4 L x2 ly3 L x1 ly3 L x1 ly4 Z","fill=darkenLess stroke=0 M x3 y1 A wd32 hR 0 cd4 A wd32 hR 3cd4 -10800000 L x3 ry2 Z","fill=none M l ly2 L x1 t L x1 ly1 L hc ly1 A wd32 hR 3cd4 cd2 A wd32 hR 3cd4 -10800000 L x4 ry2 L x4 ry1 L r ry3 L x4 b L x4 ry4 L hc ry4 A wd32 hR cd4 cd4 L x2 ly3 L x1 ly3 L x1 ly4 Z M x3 y1 L x3 ry2 M x2 y2 L x2 ly3"]},horizontalScroll:{av:"adj 12500",gd:`a pin 0 adj 25000
      ch */ ss a 100000
      ch2 */ ch 1 2
      ch4 */ ch 1 4
      y3 +- ch ch2 0
      y4 +- ch ch 0
      y6 +- b 0 ch
      y7 +- b 0 ch2
      y5 +- y6 0 ch2
      x3 +- r 0 ch
      x4 +- r 0 ch2`,rect:"ch ch x4 y6",paths:["stroke=0 M r ch2 A ch2 ch2 0 cd4 L x4 ch2 A ch4 ch4 0 cd2 L x3 ch L ch2 ch A ch2 ch2 3cd4 -5400000 L l y7 A ch2 ch2 cd2 -10800000 L ch y6 L x4 y6 A ch2 ch2 cd4 -5400000 Z M ch2 y4 A ch2 ch2 cd4 -5400000 A ch4 ch4 0 -10800000 Z","fill=darkenLess stroke=0 M ch2 y4 A ch2 ch2 cd4 -5400000 A ch4 ch4 0 -10800000 Z M x4 ch A ch2 ch2 cd4 -16200000 A ch4 ch4 cd2 -10800000 Z","fill=none M l y3 A ch2 ch2 cd2 cd4 L x3 ch L x3 ch2 A ch2 ch2 cd2 cd2 L r y5 A ch2 ch2 0 cd4 L ch y6 L ch y7 A ch2 ch2 0 cd2 Z M x3 ch L x4 ch A ch2 ch2 cd4 -5400000 M x4 ch L x4 ch2 A ch4 ch4 0 cd2 M ch2 y4 L ch2 y3 A ch4 ch4 cd2 cd2 A ch2 ch2 0 cd2 M ch y3 L ch y6"]},verticalScroll:{av:"adj 12500",gd:`a pin 0 adj 25000
      ch */ ss a 100000
      ch2 */ ch 1 2
      ch4 */ ch 1 4
      x3 +- ch ch2 0
      x4 +- ch ch 0
      x6 +- r 0 ch
      x7 +- r 0 ch2
      x5 +- x6 0 ch2
      y3 +- b 0 ch
      y4 +- b 0 ch2`,rect:"ch ch x6 y4",paths:["stroke=0 M ch2 b A ch2 ch2 cd4 -5400000 L ch2 y4 A ch4 ch4 cd4 -10800000 L ch y3 L ch ch2 A ch2 ch2 cd2 cd4 L x7 t A ch2 ch2 3cd4 cd2 L x6 ch L x6 y4 A ch2 ch2 0 cd4 Z M x4 ch2 A ch2 ch2 0 cd4 A ch4 ch4 cd4 cd2 Z","fill=darkenLess stroke=0 M x4 ch2 A ch2 ch2 0 cd4 A ch4 ch4 cd4 cd2 Z M ch y4 A ch2 ch2 0 3cd4 A ch4 ch4 3cd4 cd2 Z","fill=none M ch y3 L ch ch2 A ch2 ch2 cd2 cd4 L x7 t A ch2 ch2 3cd4 cd2 L x6 ch L x6 y4 A ch2 ch2 0 cd4 L ch2 b A ch2 ch2 cd4 cd2 Z M x3 t A ch2 ch2 3cd4 cd2 A ch4 ch4 cd4 cd2 L x4 ch2 M x6 ch L x3 ch M ch2 y3 A ch4 ch4 3cd4 cd2 L ch y4 M ch2 b A ch2 ch2 cd4 -5400000 L ch y3"]},doubleWave:{av:"adj1 6250; adj2 0",gd:`a1 pin 0 adj1 12500
      a2 pin -10000 adj2 10000
      y1 */ h a1 100000
      dy2 */ y1 10 3
      y2 +- y1 0 dy2
      y3 +- y1 dy2 0
      y4 +- b 0 y1
      y5 +- y4 0 dy2
      y6 +- y4 dy2 0
      of */ w a2 100000
      of2 */ w a2 50000
      x1 abs of
      dx2 ?: of2 0 of2
      x2 +- l 0 dx2
      dx8 ?: of2 of2 0
      x8 +- r 0 dx8
      dx3 +/ dx2 x8 6
      x3 +- x2 dx3 0
      dx4 +/ dx2 x8 3
      x4 +- x2 dx4 0
      x5 +/ x2 x8 2
      x6 +- x5 dx3 0
      x7 +/ x6 x8 2
      x9 +- l dx8 0
      x15 +- r dx2 0
      x10 +- x9 dx3 0
      x11 +- x9 dx4 0
      x12 +/ x9 x15 2
      x13 +- x12 dx3 0
      x14 +/ x13 x15 2
      x16 +- r 0 x1
      xAdj +- hc of 0
      il max x2 x9
      ir min x8 x15
      it */ h a1 50000
      ib +- b 0 it`,rect:"il it ir ib",paths:["M x2 y1 C x3 y2 x4 y3 x5 y1 C x6 y2 x7 y3 x8 y1 L x15 y4 C x14 y6 x13 y5 x12 y4 C x11 y6 x10 y5 x9 y4 Z"]},flowChartDisplay:{gd:"x2 */ w 5 6",rect:"wd6 t x2 b",paths:["w=6 h=6 M 0 3 L 1 0 L 5 0 A 1 3 3cd4 cd2 L 1 6 Z"]},flowChartMagneticDrum:{gd:"x2 */ w 2 3",rect:"wd6 t x2 b",paths:["w=6 h=6 stroke=0 M 1 0 L 5 0 A 1 3 3cd4 cd2 L 1 6 A 1 3 cd4 cd2 Z","w=6 h=6 fill=lighten stroke=0 M 5 6 A 1 3 cd4 cd2 A 1 3 3cd4 cd2 Z","w=6 h=6 fill=none M 5 6 A 1 3 cd4 cd2","w=6 h=6 fill=none M 1 0 L 5 0 A 1 3 3cd4 cd2 L 1 6 A 1 3 cd4 cd2 Z"]},flowChartMagneticTape:{gd:`idx cos wd2 2700000
      idy sin hd2 2700000
      il +- hc 0 idx
      ir +- hc idx 0
      it +- vc 0 idy
      ib +- vc idy 0
      ang1 at2 w h`,rect:"il it ir ib",paths:["M hc b A wd2 hd2 cd4 cd4 A wd2 hd2 cd2 cd4 A wd2 hd2 3cd4 cd4 A wd2 hd2 0 ang1 L r ib L r b Z"]},flowChartMultidocument:{gd:`y2 */ h 3675 21600
      y8 */ h 20782 21600
      x3 */ w 9298 21600
      x4 */ w 12286 21600
      x5 */ w 18595 21600`,rect:"l y2 x5 y8",paths:["w=21600 h=21600 stroke=0 M 0 20782 C 9298 23542 9298 18022 18595 18022 L 18595 3675 L 0 3675 Z M 1532 3675 L 1532 1815 L 20000 1815 L 20000 16252 C 19298 16252 18595 16352 18595 16352 L 18595 3675 Z M 2972 1815 L 2972 0 L 21600 0 L 21600 14392 C 20800 14392 20000 14467 20000 14467 L 20000 1815 Z","w=21600 h=21600 fill=none M 0 3675 L 18595 3675 L 18595 18022 C 9298 18022 9298 23542 0 20782 Z M 1532 3675 L 1532 1815 L 20000 1815 L 20000 16252 C 19298 16252 18595 16352 18595 16352 M 2972 1815 L 2972 0 L 21600 0 L 21600 14392 C 20800 14392 20000 14467 20000 14467","w=21600 h=21600 fill=none stroke=0 M 0 20782 C 9298 23542 9298 18022 18595 18022 L 18595 16352 C 18595 16352 19298 16252 20000 16252 L 20000 14467 C 20000 14467 20800 14392 21600 14392 L 21600 0 L 2972 0 L 2972 1815 L 1532 1815 L 1532 3675 L 0 3675 Z"]},flowChartOfflineStorage:{gd:"x4 */ w 3 4",rect:"wd4 t x4 vc",paths:["w=2 h=2 stroke=0 M 0 0 L 2 0 L 1 2 Z","w=5 h=5 fill=none M 2 4 L 3 4","w=2 h=2 fill=none M 0 0 L 2 0 L 1 2 Z"]},flowChartOnlineStorage:{gd:"x2 */ w 5 6",rect:"wd6 t x2 b",paths:["w=6 h=6 M 1 0 L 6 0 A 1 3 3cd4 -10800000 L 1 6 A 1 3 cd4 cd2 Z"]},flowChartPunchedCard:{rect:"l hd5 r b",paths:["w=5 h=5 M 0 1 L 1 0 L 5 0 L 5 5 L 0 5 Z"]},flowChartPunchedTape:{gd:`y2 */ h 9 10
      ib */ h 4 5`,rect:"l hd5 r ib",paths:["w=20 h=20 M 0 2 A 5 2 cd2 -10800000 A 5 2 cd2 cd2 L 20 18 A 5 2 0 -10800000 A 5 2 0 cd2 Z"]},funnel:{gd:`d */ ss 1 20
      rw2 +- wd2 0 d
      rh2 +- hd4 0 d
      t1 cos wd2 480000
      t2 sin hd4 480000
      da at2 t1 t2
      2da */ da 2 1
      stAng1 +- cd2 0 da
      swAng1 +- cd2 2da 0
      swAng3 +- cd2 0 2da
      rw3 */ wd2 1 4
      rh3 */ hd4 1 4
      ct1 cos hd4 stAng1
      st1 sin wd2 stAng1
      m1 mod ct1 st1 0
      n1 */ wd2 hd4 m1
      dx1 cos n1 stAng1
      dy1 sin n1 stAng1
      x1 +- hc dx1 0
      y1 +- hd4 dy1 0
      ct3 cos rh3 da
      st3 sin rw3 da
      m3 mod ct3 st3 0
      n3 */ rw3 rh3 m3
      dx3 cos n3 da
      dy3 sin n3 da
      x3 +- hc dx3 0
      vc3 +- b 0 rh3
      y3 +- vc3 dy3 0
      x2 +- wd2 0 rw2
      cd */ cd2 2 1`,paths:["M x1 y1 A wd2 hd4 stAng1 swAng1 L x3 y3 A rw3 rh3 da swAng3 Z M x2 hd4 A rw2 rh2 cd2 -21600000 Z"]}},Ga=F({...za,...La,...Wa,...Ha,...Ra,...Va,...Ua,...Ba}),Ka=(e,t={},n=[])=>({name:e,attrs:F(t),children:n,text:""}),qa=(e,t)=>Ka("gd",{name:e,fmla:t}),Ja=e=>e.trim().split(/\s+/),Ya=F({M:[2,"moveTo"],L:[2,"lnTo"],A:[4,"arcTo"],Q:[4,"quadBezTo"],C:[6,"cubicBezTo"],Z:[0,"close"]});function Xa(e){let t={},n=[],r=Ja(e),i=0;for(;r[i]?.includes("=");i++){let[e,n]=r[i].split("=");t[e]=n}for(;i<r.length;){let e=Ya[r[i]];if(!e)throw TypeError("preset path: "+r[i]+" is no command");let t=r.slice(i+1,i+1+e[0]);if(i+=1+e[0],e[1]==="arcTo"){let[e,r,i,a]=t;n.push(Ka("arcTo",{wR:e,hR:r,stAng:i,swAng:a}));continue}let a=[];for(let e=0;e<t.length;e+=2)a.push(Ka("pt",{x:t[e],y:t[e+1]}));n.push(Ka(e[1],{},a))}return Ka("path",t,n)}var Za=new WeakMap;function Qa(e){let t=[Ka("gdLst",{},(e.gd??"").split(/[;\n]/).filter(e=>e.trim()).map(e=>{let[t,...n]=Ja(e);return qa(t,n.join(" "))})),Ka("pathLst",{},e.paths.map(Xa))];if(e.rect){let[n,r,i,a]=Ja(e.rect);t.push(Ka("rect",{l:n,t:r,r:i,b:a}))}let n=(e.av??"").split(";").filter(e=>e.trim()).map(e=>{let[t,n]=Ja(e);return[t,qa(t,"val "+n)]});return{av:n,rest:t,plain:Ka("custGeom",{},[Ka("avLst",{},n.map(([,e])=>e)),...t])}}function $a(e,t){let n=Za.get(e);return n||(n=Qa(e),Za.set(e,n)),n.av.some(([e])=>t[e]!==void 0)?Ka("custGeom",{},[Ka("avLst",{},n.av.map(([e,n])=>{let r=t[e];return r===void 0?n:qa(e,"val "+Math.trunc(r))})),...n.rest]):n.plain}function eo(e){let t=F({}),n=R(e,"avLst");if(!n)return t;for(let e of I(n,"gd")){let n=V(e,"name"),r=V(e,"fmla");if(!n||!r)continue;let i=/^val (-?\d+)$/.exec(r);i&&(t[n]=Math.max(-1e13,Math.min(1e13,Number(i[1]))))}return t}function to(e,t,[n,r,i,a],o){let s=R(e,"rect");if(!s)return;let c=(e,n)=>(t(fo(s,e,o))??NaN)*n,[l,u]=[n/i,r/a],d=[c("l",l),c("t",u),n-c("r",l),r-c("b",u)].map(e=>G(Math.max(0,e)));return d.every(Number.isFinite)&&d[0]+d[2]<n&&d[1]+d[3]<r?d:void 0}function no(e,t,n,r){let i=V(e,"prst")??"rect",a=eo(e);switch(i){case"rect":case"flowChartProcess":case"actionButtonBlank":return{geometry:{kind:"rect"}};case"roundRect":case"flowChartAlternateProcess":{let e=Math.max(0,Math.min(5e4,a.adj??16667))/1e5,r=Math.min(t,n)*e,i=r*.29289;return{geometry:{kind:"roundRect",radiusPx:G(r)},textRect:[i,i,i,i]}}case"ellipse":case"flowChartConnector":{let e=.14645;return{geometry:{kind:"ellipse"},textRect:[t*e,n*e,t*e,n*e]}}case"line":case"straightConnector1":return{geometry:{kind:"svgPath",d:"M0 0 L"+G(t)+" "+G(n),source:i,open:!0}};case"bentConnector2":return{geometry:{kind:"svgPath",d:"M0 0 L"+G(t)+" 0 L"+G(t)+" "+G(n),source:i,open:!0}};default:{let e=Ga[i];if(e){let[r,o]=[t||.01,n||.01],[s,c]=[r/W(1),o/W(1)],l=$a(e,a),u=ho(l,s,c),d=u&&yo(l,u,r,o,s,c,!0);if(u&&d?.kind==="svgPath")return{geometry:{...d,source:i},textRect:to(l,u,[r,o,s,c],!0)}}return r?.(i),{geometry:{kind:"rect"}}}}}var ro=F({darken:-.4,darkenLess:-.2,lighten:.4,lightenLess:.2}),io=1e3,ao=[2,3,4,5,6,8,10,12,32].map(e=>["wd"+e,"hd"+e,e]),oo=[2,4,6,8,16,32].map(e=>["ssd"+e,e]),so=16,co=32,lo=e=>{if(e===void 0||!/^-?\d+$/.test(e))return e;let t=Number(e);return Number.isFinite(t)?t:void 0},uo=new WeakMap;function fo(e,t,n){if(!n)return lo(V(e,t));let r=uo.get(e);return r||(r=F({}),uo.set(e,r)),t in r||(r[t]=lo(V(e,t))),r[t]}var po=new WeakMap;function mo(e){let t=po.get(e);if(!t){let[n,r,i,a]=(V(e,"fmla")??"").slice(0,200).trim().split(/\s+/);t={name:V(e,"name")?.slice(0,64),op:n,x:lo(r),y:lo(i),z:lo(a)},po.set(e,t)}return t}function ho(e,t,n){let r=F({l:0,t:0,r:t,b:n,w:t,h:n,hc:t/2,vc:n/2,ss:Math.min(t,n),ls:Math.max(t,n),cd2:108e5,cd4:54e5,cd8:27e5,"3cd4":162e5,"3cd8":81e5,"5cd8":135e5,"7cd8":189e5});for(let[e,i,a]of ao)r[e]=t/a,r[i]=n/a;for(let[e,i]of oo)r[e]=Math.min(t,n)/i;let i=e=>typeof e=="string"?r[e]:e,a=e=>e/6e4*(Math.PI/180),o=e=>e*180*6e4/Math.PI;for(let t of["avLst","gdLst"]){let n=R(e,t);if(!(n&&n.children.length>io))for(let e of n?I(n,"gd"):[]){T(so);let t=mo(e),[n,s,c]=[i(t.x)??NaN,i(t.y)??NaN,i(t.z)??NaN],l;switch(t.op){case"val":l=n;break;case"*/":l=n*s/c;break;case"+-":l=n+s-c;break;case"+/":l=(n+s)/c;break;case"?:":l=n>0?s:c;break;case"abs":l=Math.abs(n);break;case"sqrt":l=Math.sqrt(n);break;case"max":l=Math.max(n,s);break;case"min":l=Math.min(n,s);break;case"mod":l=Math.sqrt(n*n+s*s+c*c);break;case"pin":l=s<n?n:s>c?c:s;break;case"sin":l=n*Math.sin(a(s));break;case"cos":l=n*Math.cos(a(s));break;case"tan":l=n*Math.tan(a(s));break;case"at2":l=o(Math.atan2(s,n));break;case"cat2":l=n*Math.cos(Math.atan2(c,s));break;case"sat2":l=n*Math.sin(Math.atan2(c,s))}t.name&&l!==void 0&&Number.isFinite(l)&&(r[t.name]=l)}}return i}function go(e,t,n,r){let i=(e,t)=>Math.abs((r?H(r,e):void 0)??0)||t/W(1),[a,o]=[i("cx",t),i("cy",n)],s=R(e,"pathLst")?ho(e,a,o):void 0,c=s&&yo(e,s,t,n,a,o,!1);return s&&c?{geometry:c,textRect:to(e,s,[t,n,a,o],!1)}:void 0}var _o=new WeakMap,vo=e=>_o.get(e);function yo(e,t,n,r,i,a,o){let s=R(e,"pathLst");if(!s)return;let c=!1,l=(e,n)=>{let r=t(fo(e,n,o));return r===void 0&&(c=!0),r??0},u=[],d=[],f=[],p=[],m={all:0,filled:0,stroked:0,shaded:0,shade:0};for(let e of I(s,"path")){let t=[],o=H(e,"w")??0,s=H(e,"h")??0,c=n/(o>0?o:i)||0,h=r/(s>0?s:a)||0,g=e=>{let t=R(e,"pt");return t?G(l(t,"x")*c)+" "+G(l(t,"y")*h):"0 0"},_,v=!0,y=!1,b=()=>{v&&y&&_!==void 0&&t.push("L"+_),v=!0,y=!1};for(let n of L(e))switch(T(n.name==="arcTo"?128:co*(n.children.length||1)),n.name){case"moveTo":b(),_=g(n),t.push("M"+_);break;case"lnTo":{let e=g(n);e===_?y=!0:(t.push("L"+e),v=!1),_=e;break}case"cubicBezTo":case"quadBezTo":{let e=I(n,"pt").map(e=>G(l(e,"x")*c)+" "+G(l(e,"y")*h));e.length===(n.name==="cubicBezTo"?3:2)&&(t.push((e.length===3?"C":"Q")+e.join(" ")),_=e.at(-1),v=!1);break}case"arcTo":{_=void 0,v=!1;let[e,r]=[l(n,"wR"),l(n,"hR")],i=e*c,a=r*h,o=Jr(l(n,"stAng")),s=Jr(l(n,"swAng")),u=t=>{let n=t*Math.PI/180;if(!(e>0&&r>0))return n;let i=Math.atan2(e*Math.sin(n),r*Math.cos(n));return i+Math.round((n-i)/(2*Math.PI))*2*Math.PI},d=+(s>=0),f=(e,t,n)=>"a"+G(i)+" "+G(a)+" 0 "+n+" "+d+" "+G(i*(Math.cos(t)-Math.cos(e)))+" "+G(a*(Math.sin(t)-Math.sin(e))),p=(e,t)=>f(u(e),u(t),+(Math.abs(t-e)>180)),m=Math.max(-360,Math.min(360,s)),[g,y]=[u(o),u(o+m)];if(Math.abs(m)>=359.99)t.push(p(o,o+m/2),p(o+m/2,o+m));else if(e>0&&r>0&&Math.abs(y-g)>2*Math.PI-.1){let[e,n]=[(2*g+y)/3,(g+2*y)/3];t.push(f(g,e,0),f(e,n,0),f(n,y,0))}else t.push(p(o,o+m));break}case"close":b(),_=void 0,t.push("Z")}if(b(),t.length===0)continue;let x=t.join(" ");u.push(x),m.all+=t.length;let S=V(e,"fill");S!=="none"&&(d.push(x),m.filled+=t.length);let C=S===void 0?void 0:ro[S];C!==void 0&&(p.push({d:x,toward:C}),m.shaded+=t.length,m.shade=Math.max(m.shade,t.length));let w=V(e,"stroke");w!=="0"&&w!=="false"&&(f.push(x),m.stroked+=t.length)}let h=u.join(" ");if(u.length===0||c||/NaN|Infinity|e/.test(h))return;let g={kind:"svgPath",d:h,source:"custGeom"},_=d.length!==u.length||f.length!==u.length;_&&(g.fillD=d.join(" "),g.strokeD=f.join(" ")),p.length>0&&(g.shades=p);let v=new Set(p.map(e=>e.d)),y=d.filter(e=>!v.has(e));y.length>1&&(g.layers=y);let[b,x]=_?[m.filled,m.stroked]:[m.all,m.all];return _o.set(g,_||p.length>0?{whole:m.all,longest:Math.max(b,x,m.shade),together:b+x+m.shaded}:{whole:m.all,longest:m.all,together:m.all}),g}function bo(e){let t=/^(.*?)(Period|ParenR|ParenBoth|Plain|Minus)$/.exec(e??""),n=t?.[1]??"arabic";switch(t?.[2]){case"ParenR":return{kind:n,before:"",after:")"};case"ParenBoth":return{kind:n,before:"(",after:")"};case"Plain":return{kind:n,before:"",after:""};case"Minus":return{kind:n,before:"",after:" -"};default:return{kind:n,before:"",after:"."}}}var xo=32767;function So(e){let t=[[1e3,"M"],[900,"CM"],[500,"D"],[400,"CD"],[100,"C"],[90,"XC"],[50,"L"],[40,"XL"],[10,"X"],[9,"IX"],[5,"V"],[4,"IV"],[1,"I"]],n="",r=e;for(let[e,i]of t)for(;r>=e;)n+=i,r-=e;return n}function Co(e){let t="",n=e;for(;n>0;)n--,t=String.fromCharCode(65+n%26)+t,n=Math.floor(n/26);return t}function wo(e,t){let{kind:n,before:r,after:i}=bo(e),a=Number.isFinite(t)&&t>=1&&t<=32767,o;switch(a?n:"arabic"){case"romanUc":o=So(t);break;case"romanLc":o=So(t).toLowerCase();break;case"alphaUc":o=Co(t);break;case"alphaLc":o=Co(t).toLowerCase();break;case"circleNumDb":case"circleNumWdWhite":o=t<=20?String.fromCodePoint(9312+t-1):String(t);break;case"circleNumWdBlack":o=t<=10?String.fromCodePoint(10102+t-1):String(t);break;default:o=String(t)}return r+o+i}var To=1e3,Eo="([{\u27E8\u230A\u2308",Do=")]}\u27E9\u230B\u2309",Oo=/[\u{1D434}-\u{1D467}\u{1D6E2}-\u{1D71B}\u210E]/u,ko=/[\u{1D400}-\u{1D7FF}\u210E]/gu,Ao=/^(?:arc(?:sin|cos|tan)|(?:sin|cos|tan)h?|cot|sec|csc|log|ln|exp|lim|max|min|sup|inf|det|gcd|mod)$/,jo=/[\\/^_"&@\u00A6\u2592\u25A0\u2588\u252C\u2534\u251C\u2524\u3016\u3017\u00AF\u2581\u23DE\u23DF\u221A\u221B\u221C]/g,Mo=/^$|[=+\u2212\u00D7\u00B7\u2217<>\u2264\u2265\u2260\u2248\u2192\u2228\u2227,;:)\]}\u27E9\u230B\u2309\u2005]/,No=new Map([["noBar","\u00A6"],["lin","\\/"],["skw","\\/"]]),Po=class extends Error{},Fo=(e,t)=>{let n=I(e,e.name+"Pr").flatMap(e=>I(e,t))[0];return n&&(V(n,"val")??"").slice(0,8)},Io=(e,t)=>!/^(0|off|false)$/.test(Fo(e,t)??"0"),Lo=(e,t,n)=>{let r=Fo(e,t)??n;if(r!==n&&(!/^.?$/su.test(r)||r.match(jo)))throw new Po;return r},Ro=e=>e.replace(/\\.|(?:"[^"]*")+| +/gsu,(t,n)=>t[0]===" "?Mo.test(e[n+t.length]??"")&&!/^,\p{Nd}/u.test(e.slice(n+t.length))?"":" ":t[0]==='"'?t.replaceAll('""',""):t),zo=e=>z(e,"t").map(e=>e.text).join(""),Bo=/\\.|"[^"]*"|[([{\u27E8\u230A\u2308)\]}\u27E9\u230B\u2309]/gsu,Vo=e=>{let t=[],n=(e.match(Bo)??[]).map((e,n)=>e.length>1?!1:Eo.includes(e)?t.push(n)<0:t.pop()===void 0);t.forEach(e=>n[e]=!0);let r=0;return e=>e.replace(Bo,e=>n[r++]?"\\"+e:e)},Ho=e=>e.replace(/[\u2329\u3008]/g,"\u27E8").replace(/[\u232a\u3009]/g,"\u27E9"),Uo=e=>Math.sign(I(e,"rPr").map(e=>H(e,"baseline")??0).find(Boolean)??0);function Wo(e){let t=(e,t)=>{let n=Ho(zo(e)).replace(/\t+/g," ");if(Io(e,"nor")&&/^\p{L}$/u.test(n)&&I(e,"rPr").some(e=>U(e,"i")))return n.normalize("NFKC");if(Io(e,"nor")&&!n.includes('"'))return'"'+n.replace(ko,e=>e.normalize("NFKC"))+'"';if(Fo(e,"scr")!==void 0&&Fo(e,"scr")!=="roman")throw new Po;let r=Io(e,"nor")||/^[pb]$/.test(Fo(e,"sty")??""),i=n.replace(ko,e=>Oo.test(e)?e.normalize("NFKC"):e).replace(jo,e=>t&&e==="&"?e:"\\"+e).replace(/[ \u00a0]/g,"\u2005");return r?i.replace(/(?:(?![\u0391-\u03a9])\p{L})+/gu,e=>Ao.test(e)?e:'"'+e+'"'):i},n=(e,n=!1)=>{let r=e?[...L(e)].filter(e=>!e.name.endsWith("Pr")):[],a=r.map(e=>e.name==="r"?t(e,n):""),o=r.map(e=>e.name==="r"?Uo(e):0),c=Vo(a.filter((e,t)=>o[t]===0).join("")),[l,u]=["",""];for(let[e,t]of r.entries()){let n=o[e];if(u+=n===0?"":a[e],n===0?l+=t.name==="r"?c(a[e]):s(t,l):o[e+1]!==n&&(l+=(/^$|[ \u2005]$/.test(l)?"\u3016\u3017":"")+(n>0?"^":"_")+i(Vo(u)(u))+" ",u=""),l.length+u.length>To)throw new Po}return Ro(l)},r=(e,t)=>n(R(e,t)),i=e=>e===""?"\u3016\u3017":/^([\p{L}\p{N}\u221E]+|\p{N}+\.\p{N}+|"[^"]*")$/u.test(e)?e:"("+e+")",a=e=>{let t=R(e,"e")?.children.at(-1)?.name;return t==="r"||t==="d"||t==="acc"?r(e,"e"):"\u3016"+r(e,"e")+"\u3017"},o=e=>(R(e,"sub")&&!Io(e,"subHide")?"_"+i(r(e,"sub")):"")+(R(e,"sup")&&!Io(e,"supHide")?"^"+i(r(e,"sup")):"")+" ",s=(e,t)=>{switch(e.name){case"sSup":case"sSub":case"sSubSup":return a(e)+o(e);case"sPre":return" \u3016\u3017"+o(e)+r(e,"e")+" ";case"nary":return Lo(e,"chr","\u222B")+o(e)+r(e,"e")+" ";case"f":{let n=No.get(Fo(e,"type")??"")??"/",a=r(e,"num");return" "+(/[\p{L}\p{N}"]$/u.test(t)?"("+a+")":i(a))+n+i(r(e,"den"))+" "}case"d":{let[t,r]=[Lo(e,"begChr","("),Lo(e,"endChr",")")].map(Ho),i=I(e,"e").map(e=>n(e)).join("\\"+(Lo(e,"sepChr","|")||"|"));return Eo.includes(t)&&Do.includes(r)||t===r&&"|\u2016".includes(t)?(t||"\u251C")+i+(r||"\u2524"):(t&&"\\"+t)+i+(r&&"\\"+r)}case"rad":{let t=Io(e,"degHide")?"":r(e,"deg");return"\u221A("+(t&&t+"&")+r(e,"e")+") "}case"m":return"\u25A0("+I(e,"mr").map(e=>I(e,"e").map(e=>n(e)).join("&")).join("@")+")";case"eqArr":return"\u2588("+I(e,"e").map(e=>n(e,!0)).join("@")+")";case"func":return" "+r(e,"fName")+" "+r(e,"e")+" ";case"acc":{let[t,n]=[Fo(e,"chr")??"\u0302",r(e,"e")];if(!/^\p{Mn}$/u.test(t))throw new Po;return(/^.$/su.test(n)?n:"("+n+")")+t}case"bar":return(Fo(e,"pos")==="top"?"\u00AF(":"\u2581(")+r(e,"e")+")";case"groupChr":{let t=Lo(e,"chr",Fo(e,"chr")==="\u23DE"?"\u23DE":"\u23DF");return/^[\u23DE\u23DF]$/.test(t)?t+"("+r(e,"e")+")":t+(Fo(e,"pos")==="top"?"\u252C":"\u2534")+i(r(e,"e"))+" "}case"limLow":case"limUpp":{let t=r(e,"e");return(/^(\p{L}+|.|[\u23DE\u23DF]\(.*\))$/u.test(t)?t:"\u3016"+t+"\u3017")+(e.name==="limLow"?"\u252C":"\u2534")+i(r(e,"lim"))+" "}case"phant":return Fo(e,"show")===void 0||Io(e,"show")?r(e,"e")+" ":"";case"box":return r(e,"e")+" ";default:throw new Po}};return n(e).trim()}function Go(e,t,n){try{let r=z(e,"oMath").map(e=>{let r=z(e,"r").map(e=>I(e,"rPr").reduce((e,t)=>va(e,Pa(t,n.ctx,n.slideIndex)),t)),i=r.map(e=>Ia(e,"",n.fontScale)),a=i.map(e=>JSON.stringify([e.color,e.gradient,e.texture,e.outline,e.highlight,e.link])),o=i.map(e=>e.fontSize),s=o.some(e=>e<o[0]/2||e>o[0]*2);if(new Set(a).size>1||s||zo(e).length>2*To)throw new Po;return{...Ia(va(r[0]??t,{italic:!1,bold:!1,baseline:"none"}),Wo(e),n.fontScale),fontFamily:Ia(t,"",n.fontScale).fontFamily,math:!0,drawnAsMath:!0}});return r.length===0||r.some(e=>e.text.length>To)?void 0:r.flatMap((e,r)=>r>0?[{...Ia(t,"",n.fontScale),br:!0},e]:[e])}catch(e){if(e instanceof Po)return;throw e}}var Ko=/[\u{1D400}-\u{1D7FF}\u210E]/u,qo=/[\u{1D400}-\u{1D433}\u{1D468}-\u{1D49B}\u{1D6A8}-\u{1D6E1}\u{1D71C}-\u{1D755}\u{1D7CE}-\u{1D7D7}]/u,Jo=/[\u{1D49C}-\u{1D59F}\u{1D7D8}-\u{1D7E1}]/u,Yo=/ {0,8}((?<!-)[=<>\u2264\u2265\u2260\u2248\u2261\u223C\u2245\u221D\u2192\u2190\u2194\u21D2\u21D4\u2208\u2209\u2282\u2286\u00B1\u00D7\u00F7\u2228\u2227\u222A\u2229]+|(?<=[\p{L}\p{N})\]] {0,8})[+\u2212\u2217]) {0,8}/gu,Xo=/[\p{L}\p{N})\] ]$/u;function Zo(e,t,n){let r=[];for(let i of e){let e=Ko.test(i)&&!Jo.test(i)?i.normalize("NFKC"):i,a=t&&/\p{L}/u.test(e)&&!Jo.test(i),o=qo.test(i),s=r.at(-1);s?.italic===a&&s.bold===o?s.text+=e:(s&&n(),r.push({text:e,italic:a,bold:o}))}return r}function Qo(e){if(R(e,"r")??R(e,"fld"))return;let t=I(e,"m").flatMap(e=>I(e,"oMathPara"))[0],n=t&&z(t,"jc")[0],r=n&&V(n,"val");return t&&(r==="left"||r==="right"?r:"center")}function $o(e,t,n){let i=n.ctx.editable?Go(e,t,n):void 0;if(i)return i;let a=[],o=z(e,"oMath");if(o.length===0)return;let c=()=>{if(!s(n.ctx.budgets,"xmlElements",1))throw new r("too-big","too many elements")},l=(e,r)=>{c();let i=Ia(va(t,{}),e,n.fontScale);r&&(i.baseline=r),a.push(i)},u=(e,t,n)=>{let r=R(e,t),i=r?R(r,n):void 0;return i?(V(i,"val")??"").slice(0,8):void 0},d=(e,t,n)=>{let r=u(e,t,n);return r!==void 0&&r!=="0"&&r!=="off"&&r!=="false"},f=e=>{if(!e)return!0;let t=e.children.filter(e=>!e.name.endsWith("Pr")),n=t.length===1?t[0]:void 0;if(n?.name==="rad")return!0;if(n?.name==="d")return["begChr","endChr"].every(e=>u(n,"dPr",e)!=="");if(n&&/^(sSub|sSup|sSubSup|acc)$/.test(n.name))return f(R(n,"e"));if(t.length===0||t.some(e=>e.name!=="r"))return t.length===0;let r=z(e,"t").map(e=>e.text).join("");return/^[\p{L}\p{N}.,]*$/u.test(r)},p=(e,t,n=f(e))=>{e&&(n||l("(",t),h(e,t),n||l(")",t))},m=(e,t,n)=>{e&&(n?(l(t==="super"?"^(":"_(",n),h(e,n),l(")",n)):h(e,t))},h=(e,r,i=!1)=>{let o=e.children.filter(e=>!e.name.endsWith("Pr")).length<2,s=()=>/[=<>\u2264\u2265\u2248(] ?$/.test(a.at(-1)?.text.slice(-2)??"");for(let g of L(e))switch(g.name){case"r":{let e=z(g,"t").map(e=>e.text).join("");if(e){let i={};for(let e of I(g,"rPr"))i=va(i,Pa(e,n.ctx,n.slideIndex));let o=va(va(t,{italic:!0}),i),s=d(g,"rPr","nor")||/^[pb]$/.test(u(g,"rPr","sty")??"");T(e.length);let l=Xo.exec(a.at(-1)?.text.slice(-2)??"")?.[0]??"",f=r||d(g,"rPr","nor")?e:(l+e).replace(Yo," $1 ").slice(l.length);for(let{text:e,italic:t,bold:i}of Zo(f,!s&&o.italic!==!1,c)){let s=Ia(va(o,{italic:t,...i&&{bold:i}}),e,n.fontScale);r&&(s.baseline=r),a.push(s)}}break}case"sSup":case"sSub":case"sSubSup":{let e=R(g,"e"),t=e?.children.findLast(e=>!e.name.endsWith("Pr")),n=["sub","sup"].some(e=>t&&R(g,e)&&R(t,e));p(e,r,!n&&f(e)),m(R(g,"sub"),"sub",r),m(R(g,"sup"),"super",r);break}case"sPre":m(R(g,"sub"),"sub",r),m(R(g,"sup"),"super",r),p(R(g,"e"),r);break;case"nary":{let e=u(g,"naryPr","chr")??"\u222B";e&&l(e,r),d(g,"naryPr","subHide")||m(R(g,"sub"),"sub",r),d(g,"naryPr","supHide")||m(R(g,"sup"),"super",r),p(R(g,"e"),r);break}case"f":{let t=u(g,"fPr","type")==="noBar",n=t||!(o||!i&&s()&&g===e.children.at(-1));n&&l(t?"[":"(",r),p(R(g,"num"),r),l(t?"; ":"/",r),p(R(g,"den"),r),n&&l(t?"]":")",r);break}case"d":l(u(g,"dPr","begChr")??"(",r),I(g,"e").forEach((e,t)=>{t>0&&l(u(g,"dPr","sepChr")??"|",r),h(e,r)}),l(u(g,"dPr","endChr")??")",r);break;case"rad":{let e=R(g,"deg"),t=u(g,"radPr","degHide"),n=t!==void 0&&!/^(0|off|false)$/.test(t);l("\u221A",r),e&&!n&&e.children.length>0&&(l("[",r),h(e,r),l("]",r)),l("(",r);let i=R(g,"e");i&&h(i,r),l(")",r);break}case"m":case"eqArr":l("[",r),(g.name==="m"?I(g,"mr"):I(g,"e").map(e=>({...e,children:[e]}))).forEach((e,t)=>{t>0&&l("; ",r),I(e,"e").forEach((e,t)=>{t>0&&l(", ",r),h(e,r)})}),l("]",r);break;case"func":{let e=R(g,"fName");e&&h(e,r),l("\u2009",r),p(R(g,"e"),r);break}case"acc":case"bar":case"groupChr":{if(g.name==="bar"&&u(g,"barPr","pos")!=="top"){let e=a.length;h(g,r);for(let t of a.slice(e))t.underline=!0;break}p(R(g,"e"),r);let e=g.name==="acc"?u(g,"accPr","chr")??"\u0302":g.name==="bar"?"\u0305":u(g,"groupChrPr","chr")??"\u23DF";l(e,r);break}case"limLow":case"limUpp":p(R(g,"e"),r),m(R(g,"lim"),g.name==="limLow"?"sub":"super",r);break;case"phant":(u(g,"phantPr","show")===void 0||d(g,"phantPr","show"))&&h(g,r,!0);break;case"box":case"borderBox":case"e":h(g,r,i||g.name!=="e");break;case"oMath":break;default:if(g.name.endsWith("Pr"))break;n.ctx.sink.add("equation-flattened",g.name),h(g,r)}};o.forEach((e,t)=>{t>0&&l("   "),h(e)});for(let e of a)e.math=!0;return a}var es=1.2,ts=F({Calibri:1.22,"Calibri Light":1.22,Cambria:1.17,Arial:1.15,Helvetica:1.15,"Times New Roman":1.15,"Courier New":1.13,Verdana:1.21,Tahoma:1.21,Georgia:1.14,"Segoe UI":1.33,"Trebuchet MS":1.16,Garamond:1.13,"Century Gothic":1.18,"Comic Sans MS":1.39,Impact:1.22,"DejaVu Sans":1.16,"Noto Sans":1.36});function ns(e){return e&&ts[e]||es}function rs(e,t){if(!t)return e;let n={...e,...t};return e.bulletLook&&t.bulletLook&&(n.bulletLook={...e.bulletLook,...t.bulletLook},t.bulletLook.sizePx===void 0?t.bulletLook.sizeFraction!==void 0&&(n.bulletLook.sizePx=void 0):n.bulletLook.sizeFraction=void 0),n}function is(e,t){if(R(e,"buNone"))return{kind:"none"};let n=R(e,"buChar");if(n)return{kind:"char",char:Array.from((V(n,"char")??"\u2022").slice(0,4)).slice(0,2).join("")||"\u2022"};let r=R(e,"buBlip");if(r)return{kind:"char",char:"\u2022",picture:Ti(R(r,"blip"),t)??""};let i=R(e,"buAutoNum");if(i)return{kind:"autoNum",numFmt:(V(i,"type")||"arabicPeriod").slice(0,32),startAt:Math.min(Math.max(H(i,"startAt")??1,1),xo)}}function as(e,t){let n={},r=R(e,"buClr");if(r){let e=fi(r,t.colors);e&&(n.color=e)}let i=R(e,"buSzPct"),a=i?H(i,"val"):void 0;a!==void 0&&(n.sizeFraction=Xr(a,25e3,4e5));let o=R(e,"buSzPts"),s=o?H(o,"val"):void 0;s!==void 0&&(n.sizePx=ja(s));let c=R(e,"buFont"),l=ya(c?V(c,"typeface"):void 0,t);return l&&(n.font=l),R(e,"buClrTx")&&(n.color=void 0),R(e,"buSzTx")&&(n.sizeFraction=void 0,n.sizePx=void 0),R(e,"buFontTx")&&(n.font=void 0),Object.keys(n).length>0?n:void 0}function os(e,t,n){let r={};if(!e)return{para:r,defChar:{}};let i=U(e,"rtl");i!==void 0&&(r.rtl=i);let a=V(e,"algn");a==="ctr"?r.align="center":a==="r"?r.align="right":a==="just"||a==="justLow"||a==="dist"?r.align="justify":a==="l"&&(r.align="left");let o=H(e,"marL");o!==void 0&&(r.marL=G(W(o)));let s=H(e,"marR");s!==void 0&&(r.marR=G(W(Math.max(s,0))));let c=H(e,"indent");c!==void 0&&(r.indent=G(W(c)));let l=R(e,"tabLst");l&&(r.tabs=I(l,"tab").slice(0,1e3).map(e=>{let t=V(e,"algn");return{pos:Math.min(Math.max(G(W(H(e,"pos")??0)),0),1e4),align:t==="ctr"||t==="r"||t==="dec"?t:"l"}}).sort((e,t)=>e.pos-t.pos).slice(0,32));let u=H(e,"defTabSz");u!==void 0&&u>0&&(r.tabSize=Math.min(Math.max(G(W(u)),1),1e4));let d=(e,t)=>Math.min(Math.max(e,0),t),f=e=>{if(!e)return;let t=R(e,"spcPct");if(t){let e=H(t,"val");if(e!==void 0)return{kind:"pct",value:Yr(d(e,132e5))}}let n=R(e,"spcPts");if(n){let e=H(n,"val");if(e!==void 0)return{kind:"px",value:G(qr(d(e,158400)))}}},p=f(R(e,"lnSpc"));p&&(r.lineHeight=p);let m=f(R(e,"spcBef"));m&&(r.spaceBefore=m);let h=f(R(e,"spcAft"));h&&(r.spaceAfter=h);let g=is(e,t);g&&(r.bullet=g);let _=as(e,t);return _&&(r.bulletLook=_),{para:r,defChar:Pa(R(e,"defRPr"),t,n),lvl:H(e,"lvl")}}function ss(e,t){let n={};if(!e)return n;for(let r of L(e)){let e=/^lvl([1-9])pPr$/.exec(r.name);if(!e)continue;let i=Number(e[1])-1,{para:a,defChar:o}=os(r,t,void 0);n[i]={char:o,para:a}}let r=I(e,"defPPr")[0];if(r){let e=(()=>{let{para:e,defChar:n}=os(r,t,void 0);return{char:n,para:e}})();for(let t=0;t<9;t++)n[t]||(n[t]=e)}return n}function cs(e,t){let n={...e.baseChar},r={};for(let i of e.sources){let e=i[t];e&&(n=va(n,e.char),r=rs(r,e.para))}return{char:n,para:r}}function ls(e,t=[]){let n={anchor:"top",insets:[9.6,4.8,9.6,4.8],wrap:!0,more:{}},r=(e?[...t,e]:[...t]).reverse();if(r.length===0)return n;let i=e=>r.find(t=>V(t,e)!==void 0),a={name:"bodyPr",attrs:F({}),children:r.find(e=>L(e).some(e=>/^(no|norm|sp)AutoFit$/i.test(e.name)))?.children??[],text:""};for(let e of["anchor","lIns","tIns","rIns","bIns","wrap","vert","numCol","spcCol","spcFirstLastPara","rot","upright","anchorCtr"]){let t=i(e),n=t?V(t,e):void 0;n!==void 0&&(a.attrs[e]=n)}let o=V(a,"anchor");o==="ctr"?n.anchor="middle":o==="b"&&(n.anchor="bottom");let s=(e,t)=>{let n=H(a,e);return n===void 0?t:G(W(n))};n.insets=[s("lIns",9.6),s("tIns",4.8),s("rIns",9.6),s("bIns",4.8)],V(a,"wrap")==="none"&&(n.wrap=!1),U(a,"spcFirstLastPara")&&(n.edgeSpacing=!0);let c=V(a,"vert");c==="vert"||c==="eaVert"||c==="mongolianVert"?n.vertical="cw":c==="vert270"?n.vertical="ccw":c==="wordArtVert"?n.vertical="stack":c==="wordArtVertRtl"&&(n.vertical="stack-rtl"),(c==="eaVert"||c==="mongolianVert")&&(n.more.eastAsian=c==="eaVert"?"left":"right");let l=H(a,"rot");l&&(n.more.rot=G(l/6e4)),U(a,"upright")&&(n.more.upright=!0),U(a,"anchorCtr")&&(n.more.centered=!0);let u=Math.min(H(a,"numCol")??1,16);if(u>1){let e=G(W(H(a,"spcCol")??0));n.columns={count:u,gap:Math.min(Math.max(e,0),2e3)}}let d=e?R(e,"prstTxWarp"):void 0;d&&V(d,"prst")!=="textNoShape"&&(n.warp=!0,n.more.warpName=V(d,"prst")?.slice(0,32)),R(a,"spAutoFit")&&(n.more.hugs=!0);let f=R(a,"normAutofit");if(f){n.autofit=!0;let e=H(f,"fontScale");e!==void 0&&(n.fontScale=Xr(e,1e4,1e5));let t=H(f,"lnSpcReduction");t!==void 0&&(n.lnSpcReduction=Math.max(0,Math.min(.9,Yr(t))))}return n}function us(e,t,n,r){let i=ls(R(e,"bodyPr"),n.bodyPrs),a=ss(R(e,"lstStyle"),t),o={sources:[...n.sources,a],baseChar:n.baseChar},s=[];for(let n of I(e,"p")){let{para:e,defChar:a,lvl:c}=os(R(n,"pPr"),t,r),l=Math.max(0,Math.min(8,c??0)),u=cs(o,l),d=rs(u.para,e),f=va(u.char,a),p=[],m={ctx:t,slideIndex:r,fontScale:i.fontScale};for(let e of L(n))if(e.name==="r"){let n=Pa(R(e,"rPr"),t,r),a=va(f,n),o=R(e,"t");p.push(Ia(a,o?o.text:"",i.fontScale))}else if(e.name==="br"){let n=Pa(R(e,"rPr"),t,r),{link:a,...o}=va(f,n),s=Ia(o,"",i.fontScale);s.br=!0,p.push(s)}else if(e.name==="fld"){let n=Pa(R(e,"rPr"),t,r),a=va(f,n),o=R(e,"t"),s=Ia(a,o?o.text:"",i.fontScale);V(e,"type")==="slidenum"&&(s.slideNumber=!0,s.text||="\u2039#\u203A"),p.push(s)}else if(e.name==="AlternateContent"){let n=R(e,"Fallback"),a=n?I(n,"r"):[],o=a[0],s=o?Pa(R(o,"rPr"),t,r):{},c=va(f,s),l=R(e,"Choice"),u=l?$o(l,c,m):void 0;if(u)for(let e of u)p.push(e);else for(let e of a){let n=Pa(R(e,"rPr"),t,r),a=va(f,n),o=R(e,"t");p.push(Ia(a,o?o.text:"",i.fontScale))}}else if(e.name==="oMath"||e.name==="oMathPara"||e.name==="m"){let t={name:"wrap",attrs:{},children:[e],text:""};for(let e of $o(t,f,m)??[])p.push(e)}if(p.some(e=>e.unknownGlyphs)&&t.sink.add("symbols-unknown"),p.every(e=>!e.br&&e.text==="")||p.at(-1)?.br){let e=R(n,"endParaRPr");e&&(f=va(f,Pa(e,t,r)))}let h,g=1-(i.lnSpcReduction??0);if(d.lineHeight?.kind==="px")h={kind:"px",value:G(d.lineHeight.value*g)};else if(d.lineHeight?.kind==="pct"||g<1){let e=p.find(e=>e.text.length>0)?.fontFamily??f.fontFamily,t=d.lineHeight?.kind==="pct"?d.lineHeight.value:1;h={kind:"ratio",value:G(t*ns(e)*g),share:G(Math.max(t-(1-g),.1))}}let _=e=>{if(!e)return;if(e.kind==="px")return G(e.value*g);let n=p.find(e=>e.text.length>0),r=n?.fontFamily??f.fontFamily,a=n?.fontSize??G((f.fontSize??24)*(i.fontScale??1)),o=t.editable?1.2:ns(r);return G(e.value*a*o*g)},v={runs:p,lvl:l},y=Qo(n)??d.align;y&&(v.align=y),d.rtl&&(v.rtl=!0),d.marL!==void 0&&(v.marL=d.marL),d.marR&&(v.marR=d.marR),d.indent!==void 0&&(v.indent=d.indent),d.tabs&&d.tabs.length>0&&(v.tabs=d.tabs),d.tabSize!==void 0&&(v.tabSize=d.tabSize),h&&(v.lineHeight=h);let b=_(d.spaceBefore);b!==void 0&&(v.spaceBefore=b);let x=_(d.spaceAfter);if(x!==void 0&&(v.spaceAfter=x),d.bullet&&d.bullet.kind!=="none"){v.bullet={...d.bullet};for(let[e,t]of Object.entries(d.bulletLook??{}))t!==void 0&&Object.assign(v.bullet,{[e]:t});p.some(e=>e.text.length>0)||(v.bullet.hidden=!0),v.bullet.sizePx!==void 0&&i.fontScale&&(v.bullet.sizePx=G(v.bullet.sizePx*i.fontScale))}let S=i.fontScale??1;v.defaultFontSize=G((f.fontSize??24)*S),s.push(v)}let[c]=s;if(!i.edgeSpacing&&c){let{spaceBefore:e,...t}=c;s[0]=t;let{spaceAfter:n,...r}=s.at(-1)??t;s[s.length-1]=r}let l={paragraphs:s,anchor:i.anchor,insets:i.insets,wrap:i.wrap,...i.more};return i.fontScale!==void 0&&(l.fontScale=i.fontScale),i.autofit&&(l.autofit=!0),i.columns&&(l.columns=i.columns),i.vertical&&(l.vertical=i.vertical),i.warp&&(l.warp=!0),l}function ds(e,t){let n={sources:[],baseChar:t};return{ctx:e,slideIndex:new Map,defaultChain:n,chainForPlaceholder:()=>n,xfrmForPlaceholder:()=>void 0}}function fs(e,t){let n=L(e).find(e=>/^nv\w+Pr$/.test(e.name)),r=R(n||e,"cNvPr"),i=n?R(n,"nvPr"):void 0,a=i?R(i,"ph"):void 0,o={hidden:!1};if(r){o.id=H(r,"id"),o.name=V(r,"name")?.slice(0,200)||void 0,o.descr=V(r,"descr")?.slice(0,1e3)||void 0;let e=B(r,"decorative");o.decorative=e?U(e,"val"):void 0,U(r,"hidden")&&(o.hidden=!0);let n=ra(R(r,"hlinkClick"),t.ctx,t.slideIndex);n&&(o.link=n)}let s=n&&L(n).find(e=>/^cNv\w+Pr$/.test(e.name)),c=s&&L(s).find(e=>e.name.endsWith("Locks"));return c&&U(c,"noMove")&&(o.locked=!0),a&&(o.phType=V(a,"type")??"body",o.placeholder=V(a,"type")??"obj",o.phIdx=V(a,"idx"),o.slot=t.slotForPlaceholder?.(o.phType,o.phIdx)),o}function ps(e,t,n){e.x=t.x,e.y=t.y,e.w=t.w,e.h=t.h,t.rot&&(e.rot=t.rot),t.flipH&&(e.flipH=!0),t.flipV&&(e.flipV=!0),n.name&&(e.name=n.name),n.descr&&(e.descr=n.descr),n.decorative&&(e.decorative=!0),n.id!==void 0&&(e.spid=n.id),n.link&&(e.link=n.link),n.locked&&(e.locked=!0),n.slot!==void 0&&(e.slot=n.slot),n.placeholder!==void 0&&(e.placeholder=n.placeholder)}var ms=F({mult:"multiply",screen:"screen",darken:"darken",lighten:"lighten"});function hs(e,t,n){let r=ea(t,n);r&&(e.shadow=r);let i=ea(t,n,"innerShdw");i&&(e.innerShadow=i);let a=Ki(t,n);a&&(e.glow=a);let o=R(t,"effectLst"),s=o&&R(o,"fillOverlay"),c=s&&Di(s,n);c&&(e.overlay={fill:c,blend:ms[V(s,"blend")??""]??"normal"});let l=qi(t);l&&(e.softEdge=l);let u=Ji(t);u&&(e.reflection=u)}function gs(e,t,n){let r={kind:"lost",what:e,x:0,y:0,w:0,h:0};return ps(r,t,n),r}function _s(e,t=[],n){for(let r of L(e))if(r.name!=="AlternateContent")t.push(r);else{let[e,i]=[R(r,"Choice"),R(r,"Fallback")],a=e&&i&&n?.(e,i)?e:i??e;a&&_s(a,t,n)}return t}function vs(e){let t=e.kind==="svgPath"?e.strokeD??e.d:"";return t.split("M").length>t.split("Z").length}function ys(e,t){let{ctx:n}=t,r=fs(e,t);if(r.hidden)return;let i=R(e,"txSp"),a=R(e,"txBody")??(i?R(i,"txBody"):void 0),o=R(e,"spPr"),s=o?Si(R(o,"xfrm"),t.map):void 0;if(o&&!s&&r.phType!==void 0&&(s=t.xfrmForPlaceholder(r.phType,r.phIdx)),!o||!s){a&&z(a,"t").some(e=>e.text.trim()!=="")&&n.sink.add("shape-without-place");return}let c={kind:"text",x:0,y:0,w:0,h:0,geometry:{kind:"rect"}};ps(c,s,r),t.inDiagram&&(c.modelId=V(e,"modelId"));let l=r.phType===void 0?[]:t.spPrsForPlaceholder?.(r.phType,r.phIdx)??[],u=(e=>[o,...l].find(e)??o)(e=>!!R(e,"prstGeom")||!!R(e,"custGeom")),d=R(u,"prstGeom"),f=R(u,"custGeom");if(d){let[e,t]=s.exact??[s.w,s.h],r=no(d,e,t,e=>{n.sink.add("preset-as-rectangle",e),c.outlineLost=!0});c.geometry=r.geometry;let i=r.textRect;i&&(c.textRect=i.map(e=>G(e)))}else if(f){let e=R(o,"xfrm"),t=go(f,s.w,s.h,e?R(e,"ext"):void 0);t?(c.geometry=t.geometry,t.textRect&&(c.textRect=t.textRect)):(n.sink.add("preset-as-rectangle","custGeom"),c.outlineLost=!0)}let p=/^(no|solid|grad|patt|grp|blip)Fill$/,m=R(e,"style"),h=!m&&r.phType!==void 0?t.styleForPlaceholder?.(r.phType,r.phIdx):void 0,g=m??h?.style,_=[o,...l.slice(0,m?0:h?.under)],v=e=>_.find(e)??o,y=v(e=>L(e).some(e=>p.test(e.name))),b=y===o?void 0:t.partOfPlaceholder?.(r.phType,r.phIdx,y),x=Di(y,b?vi(n,b):n);x?c.fill=x:R(o,"grpFill")&&(c.grpFill=!0);let S=Ui(_),C=(e,t)=>{let n=g?R(g,e):void 0,r=n?H(n,"idx"):void 0;return r!==void 0&&r>0?t?.[r-1]:void 0},w=g?R(g,"fillRef"):void 0;if(!c.fill&&!c.grpFill&&w){let e=oa(w,n);e&&(c.fill=e)}let T=R(o,"gradFill");if(T&&w&&!R(T,"lin")&&!R(T,"path")){let[e,t]=[c.fill,oa(w,n)];if(e?.type==="gradient"&&t?.type==="gradient"){let{level:n}=V(T,"rotWithShape")?e:t;c.fill={...t,stops:e.stops,level:n}}}U(e,"useBgFill")&&(c.bgFill=!0);let E=Bi(S,C("lnRef",n.lineStyles),g?R(g,"lnRef"):void 0,n);E&&(c.line=!n.editable||vs(c.geometry)?E:{...E,head:void 0,tail:void 0});let D=C("effectRef",n.effectStyles),O=g?R(g,"effectRef"):void 0,k=O&&fi(O,n.colors),A=v(e=>!!R(e,"effectLst"));if(R(A,"effectLst")||!D)hs(c,A,n);else{let e=k?.startsWith("#")?ia(n.colors,k):n.colors;hs(c,D,{...n,colors:e})}Zi(o,D)&&(c.threeD=!0);let j=$i(o,D);j&&(c.bevel=j),Xi(c,o);let M=xs(e);if(M&&(c.glue=M),a){let i=r.phType===void 0?t.defaultChain:t.chainForPlaceholder(r.phType,r.phIdx),s=t.inks?.get(V(e,"modelId")??""),l={...i,sources:[...i.sources,...Ss(m,n,s)]};if(c.body=us(a,n,l,t.slideIndex),r.phType!==void 0&&c.body.paragraphs.every(e=>e.runs.every(e=>!e.text))){let e=c.fill&&c.fill.type!=="none"&&y===o&&(x||!h),i=R(o,"ln"),s=c.line&&i&&(m||zi(i,n)),u=n.editable&&r.placeholder==="body"&&(c.fill&&c.fill.type!=="none"||c.line)&&t.isArtPlaceholder?.(r.phType,r.phIdx);if(e||s||u)c.body=void 0;else if(n.editable)c.empty=!0,c.prompt=t.promptForPlaceholder?.(r.phType,r.phIdx),c.body=us(bs(a),n,l,t.slideIndex);else return}}let N=t.inDiagram?Si(R(e,"txXfrm"),t.map):void 0;if(N&&c.body&&!N.rot){let e=e=>G(Math.max(e,0));c.textRect=[e(N.x-s.x),e(N.y-s.y),e(s.x+s.w-N.x-N.w),e(s.y+s.h-N.y-N.h)]}let P=(!c.fill||c.fill.type==="none")&&!(n.editable&&c.bgFill);if(c.shadow&&c.body&&P&&!c.line){let{shadow:e,...t}=c;return c.body.shadow=e,t}return c}function bs(e){let t=R(e,"p"),n=t&&R(t,"endParaRPr"),r=E("r",[...n?[{...n,name:"rPr"}]:[],{...E("t"),text:"x"}]),i=t&&R(t,"pPr");return{...e,children:[...e.children.filter(e=>e.name!=="p"),E("p",i?[i,r]:[r])]}}function xs(e){let t=R(e,"nvCxnSpPr"),n=t?R(t,"cNvCxnSpPr"):void 0,r=e=>{let t=n?R(n,e):void 0;return t?H(t,"id"):void 0},[i,a]=[r("stCxn"),r("endCxn")];return i===void 0&&a===void 0?void 0:{start:i,end:a}}function Ss(e,t,n){let r=e?R(e,"fontRef"):void 0;if(!r)return[];let i={},a=n??fi(r,t.colors);a&&(i.color=a);let o=V(r,"idx"),s=o==="major"||o==="minor"?Da(o,t):void 0;s?.fontFamily&&Object.assign(i,s);let c={};for(let e=0;e<9;e++)c[e]={char:i,para:{}};return[c]}function Cs(e,t,n=""){let r=[],i=t;for(let t of e){if(i<=0)break;r.push(t.slice(0,i)),i-=t.length+n.length}return r.join(n)}function ws(e){let t=e.slice(0,255),n=t.charCodeAt(t.length-1);return n>=55296&&n<=56319?t.slice(0,-1):t}function Ts(e,t=!1){if(e)return(t?B(e,"rich"):void 0)??R(e,"txPr")}function Es(e){if(!e)return;let t=B(e,"rPr")??B(e,"defRPr"),n=t?H(t,"sz"):void 0,r=B(e,"defRPr"),i=n??(r?H(r,"sz"):void 0);return i!==void 0&&i>0?G(qr(Math.min(i,4e4))):void 0}function Ds(e,t){if(e)for(let n of["rPr","defRPr"]){let r=B(e,n),i=r?R(r,"solidFill"):void 0;if(i)return fi(i,t.colors)}}function Os(e){if(e)for(let t of["rPr","defRPr"]){let n=B(e,t),r=n?R(n,"latin"):void 0,i=r?V(r,"typeface"):void 0;if(i&&!i.startsWith("+"))return ws(i)}}function ks(e){if(e)for(let t of["rPr","defRPr"]){let n=B(e,t),r=n?U(n,"b"):void 0;if(r!==void 0)return r}}function As(e){let t=B(e,"rich")??R(e,"txPr"),n=t?[B(t,"rPr"),B(t,"defRPr")].find(e=>e!==void 0&&V(e,"b")!==void 0):void 0;return!n||U(n,"b")!==!1}var js="0123456789+-()no",Ms="\u2070\u00B9\u00B2\u00B3\u2074\u2075\u2076\u2077\u2078\u2079\u207A\u207B\u207D\u207E\u207F\u00BA",Ns="\u2080\u2081\u2082\u2083\u2084\u2085\u2086\u2087\u2088\u2089\u208A\u208B\u208D\u208E\u2099\u2092";function Ps(e,t){let n=(R(e,"t")?.text??"").slice(0,256),r=R(e,"rPr"),i=(r&&H(r,"baseline"))??0;if(i!==0&&/^[\d+\-()no]*$/.test(n.trim())){let e=i>0?Ms:Ns;return n.replace(/\S/g,t=>e[js.indexOf(t)])}return((r&&V(r,"cap"))??(t&&V(t,"cap")))==="all"?n.toUpperCase():n}function Fs(e){let t=e?R(e,"tx"):void 0;if(!t)return;let n=R(t,"rich"),r=[],i=256;for(let e of n?I(n,"p"):z(t,"v")){if(i<=0)break;let t=B(e,"defRPr"),a=Cs(n?L(e).map(e=>e.name==="br"?`
`:Ps(e,t)):[e.text],i),o=a.trim();if(o&&r.push(o),a.length>=i)break;i-=o?o.length+1:0}return r.length>0?ws(r.join(`
`)):void 0}function Is(e){return e&&e.length<=255?e:void 0}function Ls(e,t){let n=R(e,t);return n?U(n,"val")!==!1:void 0}var Rs=F({trendlineType:"linear",errBarType:"both",errValType:"fixedVal",scatterStyle:"marker",radarStyle:"standard",baseTimeUnit:"days",majorTimeUnit:"days",builtInUnit:"thousands",minorTickMark:"cross"});function K(e,t){let n=e?R(e,t):void 0;return n?V(n,"val")??Rs[t]:void 0}function zs(e,t){let n=R(e,t),r=n?H(n,"val"):void 0;return n&&r!==void 0&&V(n,"val")?.endsWith("%")?r/1e3:r}function Bs(e){let t=e?R(e,"layout"):void 0,n=t?R(t,"manualLayout"):void 0;if(!n||K(n,"xMode")!=="edge"||K(n,"yMode")!=="edge")return;let r=e=>{let t=Us(K(n,e)??null);return t===null?void 0:Math.max(0,Math.min(1,t))},i=r("x"),a=r("y");if(i===void 0||a===void 0)return;let o={x:i,y:a},s=(e,t)=>{let i=r(e),a=i!==void 0&&K(n,e+"Mode")==="edge"?i-t:i;a!==void 0&&a>0&&(o[e]=Math.min(a,1-t))};return s("w",i),s("h",a),{box:o,inner:K(n,"layoutTarget")==="inner"}}var Vs=1e15,Hs=/^\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*$/;function Us(e,t){if(e===null||typeof e=="string"&&(e.length>255||!Hs.test(e)))return null;let n=Number(e);return Math.abs(n)<=Vs?n:(Number.isNaN(n)||t?.(),null)}function Ws(e,t){let n=zi(e?R(e,"ln"):void 0,t);return n&&{color:n.color,width:Math.min(n.width,40)}}function Gs(e){let t=e&&R(e,"ln"),n=t&&H(t,"w");return n!==void 0&&n>0?G(Math.min(W(n),40)):void 0}function Ks(e,t){let n=e&&R(e,"gradFill")&&Di(e,t);return n?.type==="gradient"?ri(n.stops):qs(e,t)}function qs(e,t){if(!e)return;if(R(e,"noFill"))return"none";let n=R(e,"pattFill")?Di(e,t):void 0;if(n?.type==="pattern")return n.blend;let r=R(e,"gradFill"),i=e=>H(e,"pos")??0,a=(r?z(r,"gs"):[]).reduce((e,t)=>e&&i(e)<=i(t)?e:t,void 0),o=R(e,"solidFill")??a;return o?fi(o,t.colors):void 0}var Js=1e4,Ys=3;function Xs(e,t,n=1){e.lost.set(t,(e.lost.get(t)??0)+n)}function Zs(e,t,n,r){let i=r.ctx.budgets,a=Math.max(zs(t,"ptCount")??0,0);if(i.chartPoints<=0)return r.held+=Math.max(a,+!!R(e,"pt")),[];let o=I(e,"pt"),s=-1;for(let e of o){let t=H(e,"idx");t!==void 0&&t>s&&(s=t)}let c=Math.max(a,s+1),l=Math.min(c,Js,i.chartPoints);i.chartPoints-=l,r.held+=c,r.kept+=l;let u=Array.from({length:l},()=>null);for(let e of o){let t=H(e,"idx"),i=R(e,"v");t===void 0||!i||t<0||t>=l||(u[t]=n?Us(i.text,()=>Xs(r,"chart-points-off-scale")):ws(i.text))}return u}function Qs(e,t){let n={values:[],numeric:!1};if(!e)return n;let r=B(e,"numCache")??B(e,"numLit");if(r){let e={values:Zs(r,r,!0,t),numeric:!0},n=Is(R(r,"formatCode")?.text)?.trim(),i=R(r,"pt");return e.firstFormat=Is(i&&V(i,"formatCode")),n&&(e.formatCode=n),e}let i=B(e,"strCache")??B(e,"strLit");if(i)return{values:Zs(i,i,!1,t),numeric:!1};let a=B(e,"multiLvlStrCache"),[o,...s]=a?I(a,"lvl"):[];if(!a||!o)return n;let c={values:Zs(o,a,!1,t),numeric:!1};s.length>Ys&&Xs(t,"chart-category-levels-cut",s.length-Ys);let l=s.slice(0,Ys).map(e=>Zs(e,a,!1,t).map(e=>e===null||e===""?void 0:String(e))).filter(e=>e.some(e=>e!==void 0));return l.length>0&&(c.outer=l),c}function $s(e,t){let n=e?B(e,"f")?.text:void 0,r=n&&n.length<=255?n:void 0,i=r===void 0?void 0:t.categories.get(r);if(i)return i;let a=Qs(e,t),o={...a,values:a.values.map(e=>e??"")};return r!==void 0&&t.categories.set(r,o),t.outer??=o.outer,o}function ec(e,t){if(!e)return;let n={},r=R(e,"title"),i=Fs(r);if(r&&i){let e=Ts(r,!0);n.title=i.replace(/\n/g," "),n.titleBold=As(r);let a=Ds(e,t);a&&(n.titleColor=a);let o=Es(e);o!==void 0&&(n.titleSize=o);let s=Os(e);s&&(n.titleFace=s);let c=Bs(r);c&&(n.titleBox=c.box)}let a=Ds(Ts(e),t);a&&(n.color=a);let o=R(e,"scaling"),s=(e,t)=>Us(K(e,t)??null)??void 0,c=s(o,"min"),l=s(o,"max"),u=s(e,"majorUnit");c!==void 0&&(n.min=c),l!==void 0&&(n.max=l),u!==void 0&&u>0&&(n.majorUnit=u);let d=s(o,"logBase");d!==void 0&&(n.logBase=Math.max(2,Math.min(1e3,d)));let f=R(e,"numFmt"),p=Is(f?V(f,"formatCode"):void 0);p&&(n.numFmt=p),(!f||U(f,"sourceLinked"))&&(n.sourceLinked=!0);let m=Ts(e),h=m?R(m,"bodyPr"):void 0,g=h?H(h,"rot"):void 0,_=Math.abs(g??0)/6e4;_>=22.5&&_<=90?n.labelTurn=_>=67.5?90:45:g===0&&(n.labelsLevel=!0);let v=Es(Ts(e));v!==void 0&&(n.fontSize=v);let y=Os(Ts(e));y&&(n.fontFace=y);let b=ks(Ts(e));b!==void 0&&(n.bold=b);let x=K(e,"tickLblPos");(x==="low"||x==="high")&&(n.labelsAt=x);let S=K(e,"majorTimeUnit");(S==="days"||S==="months"||S==="years")&&(n.majorTimeUnit=S);let C=K(e,"majorTickMark")??"cross";(C==="out"||C==="in"||C==="cross")&&(n.tickMarks=C);let w=K(e,"minorTickMark");(w==="out"||w==="in"||w==="cross")&&(n.minorTickMarks=w);let T=s(e,"tickMarkSkip");T!==void 0&&T>=1&&(n.tickMarkSkip=Math.min(Math.trunc(T),Js));let E=K(e,"crossBetween");(E==="between"||E==="midCat")&&(n.crossBetween=E),Ls(e,"delete")&&(n.hidden=!0),K(e,"tickLblPos")==="none"&&(n.labelsHidden=!0);let D=s(e,"tickLblSkip");D!==void 0&&D>=1&&(n.labelSkip=Math.min(Math.trunc(D),Js)),K(o,"orientation")==="maxMin"&&(n.reversed=!0);let O=e=>{let n=e?R(e,"spPr"):void 0;return qs(n?R(n,"ln"):void 0,t)},k=e=>Gs(e&&R(e,"spPr")),A=R(e,"majorGridlines");A&&(n.gridlines=!0);let j=O(A);j&&(n.gridColor=j);let[M,N]=[k(A),k(e)];M&&(n.gridWidth=M),N&&(n.lineWidth=N);let P=A?R(A,"spPr"):void 0,F=Ii(P?R(P,"ln"):void 0).dashArray;F&&(n.gridDash=F);let ee=R(e,"minorGridlines");if(ee){n.minorGridlines=!0;let e=O(ee);e&&(n.minorGridColor=e)}let te=s(e,"minorUnit");te!==void 0&&te>0&&(n.minorUnit=te);let ne=O(e);ne&&(n.lineColor=ne);let re=s(e,"crossesAt"),ie=K(e,"crosses");return re===void 0?(ie==="min"||ie==="max")&&(n.crossesAt=ie):n.crossesAt=re,nc(n,R(e,"dispUnits")),n}var tc=F({hundreds:100,thousands:1e3,tenThousands:1e4,hundredThousands:1e5,millions:1e6,tenMillions:1e7,hundredMillions:1e8,billions:1e9,trillions:1e12});function nc(e,t){if(!t)return;let n=tc[K(t,"builtInUnit")??""]??Us(K(t,"custUnit")??null);if(!n||!(n>=1e-9&&n<=1e15))return;e.displayUnit=n;let r=R(t,"dispUnitsLbl");r&&(e.displayUnitLabel=Fs(r)?.replace(/\n/g," ")??"\u00D7"+n)}function rc(e,t){let n=t?e+1462:e<61?e+1:e,r=new Date((n-25569)*864e5);return r.getUTCFullYear()*12+r.getUTCMonth()}function ic(e,t){let n=e.map(Math.floor).sort((e,t)=>e-t).filter((e,t,n)=>e!==n[t-1]),r=1/0;for(let e=1;e<n.length;e++)r=Math.min(r,n[e]-n[e-1]);if(r===1/0)return"days";let i=n.map(e=>rc(e,t)),a=e=>e.every((t,n)=>t!==e[n-1]);return r>=365&&a(i.map(e=>Math.floor(e/12)))?"years":r>=28&&a(i)?"months":"days"}var ac=F({VALUE:"value",YVALUE:"value",XVALUE:"x",CATEGORYNAME:"category",SERIESNAME:"series",PERCENTAGE:"percent",BUBBLESIZE:"size",CELLRANGE:"cells"}),oc=32;function sc(e,t){let n=[],r=255,i=e=>{let t=ws(e).slice(0,r);r-=t.length,t&&n.push(t)};for(let[r,a]of I(e,"p").entries()){r>0&&i(`
`);for(let e of L(a)){let r=e.name==="fld"?ac[V(e,"type")??""]:void 0;if(e.name==="fld"&&!r||n.length>=oc){Xs(t,"chart-label-text-left-out");return}e.name==="r"?i(Ps(e,void 0)):e.name==="br"?i(`
`):r&&n.push({field:r})}}return n.some(e=>typeof e!="string"||e.trim()!=="")?n:void 0}var cc=F({showVal:"value",showPercent:"percent",showCatName:"category",showSerName:"series",showBubbleSize:"size"});function lc(e,t){let n={},r={},i=new Set;for(let a of L(e)){if(a.name==="dLbl"||i.has(a.name))continue;i.add(a.name);let o=cc[a.name];if(o)n[o]=U(a,"val")!==!1;else if(a.name==="separator")n.separator=a.text.slice(0,8);else if(a.name==="numFmt")n.format=U(a,"sourceLinked")?"linked":Is(V(a,"formatCode"))??"linked";else if(a.name==="dLblPos"){let e=V(a,"val");e&&/^[a-zA-Z]{1,8}$/.test(e)&&(n.pos=e)}else if(a.name==="layout"){let e=R(a,"manualLayout"),t=t=>Math.max(-1,Math.min(1,Us(K(e,t)??null)??0));e&&K(e,"xMode")!=="edge"&&(n.shift={x:t("x"),y:t("y")})}else if(a.name==="spPr"){let e=qs(a,t.ctx);e&&e!=="none"&&(n.fill=e);let r=Ws(a,t.ctx);r&&(n.edge=r.color)}else if(a.name==="txPr")Object.assign(n,{...uc(a,t),...r});else if(a.name==="extLst"){let t=Us(K(B(a,"manualLayout"),"w")??null);t!==null&&t>0&&e.name==="dLbl"&&(n.room=Math.min(t,1));let r=B(a,"showDataLabelsRange");r&&(n.cells=U(r,"val")!==!1)}else if(a.name==="tx"){let e=R(a,"rich"),i=e?void 0:Cs(z(a,"v").map(e=>e.text),256," ").trim(),o=e?sc(e,t):i?[ws(i)]:void 0;o&&s(t.ctx.budgets,"chartPoints",o.length)?n.text=o:o&&Xs(t,"chart-label-text-left-out"),e&&(r=uc(e,t),Object.assign(n,r))}}return n}function uc(e,t){let n={},r=Es(e);r!==void 0&&(n.fontSize=r);let i=Ds(e,t.ctx);i&&(n.color=i);let a=Os(e);a&&(n.fontFace=a);let o=ks(e);o!==void 0&&(n.bold=o);let s=R(e,"bodyPr");return s&&V(s,"rot")==="-5400000"&&(n.upright=!0),n}function dc(e,t){let{format:n,text:r,...i}={...t,...e},a={value:!1,percent:!1,category:!1,series:!1,...i};if(e.text&&(a.text=e.text),a.value||a.percent||a.category||a.series||a.size||a.cells||a.text)return n!==void 0&&n!=="linked"&&(a.numFmt=n),a}function fc(e,t){let n=R(e,"tx");if(!n)return;let r=R(n,"v");if(r&&r.text!=="")return ws(r.text);let i=Qs(n,t).values.filter(e=>e!==null&&e!=="");return i.length>0?ws(i.slice(0,8).join(" ")):void 0}function pc(e){let t=zs(e,"explosion");return t===void 0?void 0:Math.max(0,Math.min(400,t))}var mc=["circle","square","diamond","triangle","plus","x","star","dash"];function hc(e,t){let n={};if(!e)return n;let r=R(e,"spPr"),i=Ks(r,t);i&&(n.markerColor=i);let a=qs(r?R(r,"ln"):void 0,t);if(a&&a!=="none"){n.markerOutline=a;let e=r?R(r,"ln"):void 0,t=e?H(e,"w"):void 0;t!==void 0&&t>0&&(n.markerOutlineWidth=G(Math.min(W(t),10)))}let o=K(e,"symbol");if(o!==void 0){n.marker=o!=="none";let e=mc.find(e=>e===o.replace("dot","circle"));e&&(n.markerSymbol=e)}let s=zs(e,"size");return s!==void 0&&(n.markerSize=Math.max(2,Math.min(72,s))),n}function gc(e,t,n){let r=K(e,"errBarType")??"both",i={along:K(e,"errDir")==="x"?"x":"y",plus:r!=="minus",minus:r!=="plus",kind:"fixed",endCaps:!Ls(e,"noEndCap")},a=R(e,"spPr"),o=qs(a?R(a,"ln"):void 0,n.ctx);o&&(i.color=o);let s=Gs(a);s&&(i.width=s);let c=K(e,"errValType");if(c==="cust"){i.kind="custom";let r=r=>Qs(R(e,r),n).values.slice(0,t).map(e=>Us(e));return i.plusValues=r("plus"),i.minusValues=r("minus"),i}if(c!=="fixedVal"&&c!=="percentage")return;let l=Us(K(e,"val")??null);if(l!==null)return i.kind=c==="percentage"?"percent":"fixed",i.value=l,i}var _c=["exp","log","power","poly","movingAvg"];function vc(e,t){let n=K(e,"trendlineType"),r=_c.find(e=>e===n);if(n!=="linear"&&!r)return;let i=t=>Us(K(e,t)??null)??void 0,a={forward:Math.max(i("forward")??0,0),backward:Math.max(i("backward")??0,0)};r&&(a.curve=r,a.order=zs(e,r==="poly"?"order":"period"));let o=i("intercept");o!==void 0&&(a.intercept=o);let s=ws(R(e,"name")?.text??"").trim();s&&(a.name=s);let c=R(e,"spPr"),l=c?R(c,"ln"):void 0,u=qs(l,t.ctx);u&&(a.color=u);let d=l?H(l,"w"):void 0;d!==void 0&&d>0&&(a.width=G(Math.min(W(d),40)));let f=Ii(l).dashArray;f&&(a.dash=f);let p=Ls(e,"dispEq")===!0,m=Ls(e,"dispRSqr")===!0;if(p||m){let n=R(e,"trendlineLbl"),{format:r,...i}=n?lc(n,t):{},o=r==="linked"?void 0:r;a.label={...i,numFmt:o,equation:p,rSquared:m},Xs(t,"chart-trendline-label-left-out")}return a}function yc(e,t,n,r){let i=zs(e,"idx"),a={categories:[],values:[],colorIndex:i!==void 0&&i>=0?Math.min(i,1e6):n},o=fc(e,r);o&&(a.name=o);let s=e=>e.values.map(e=>Us(e)),c;if(t==="scatter"||t==="bubble"){c=Qs(R(e,"yVal"),r),a.values=s(c);let t=Qs(R(e,"xVal"),r);a.xValues=t.numeric?s(t):a.values.map((e,t)=>t+1),t.formatCode&&(a.categoryFormat=t.formatCode);let n=R(e,"bubbleSize");n&&(a.sizes=s(Qs(n,r)).slice(0,a.values.length))}else{let t=$s(R(e,"cat")??R(e,"xVal"),r);a.categories=t.values,t.formatCode&&(a.categoryFormat=t.formatCode),c=Qs(R(e,"val")??R(e,"yVal"),r),a.values=s(c)}c.formatCode&&(a.formatCode=c.formatCode),c.firstFormat&&(a.firstFormat=c.firstFormat);let l=R(e,"spPr"),u=l?R(l,"ln"):void 0,d=qs(l,r.ctx),f=qs(u,r.ctx),p=t==="line"||t==="scatter"||t==="radar",m=e=>e==="none"?void 0:e;Object.assign(a,hc(R(e,"marker"),r.ctx));let h=a.markerColor,g=a.markerOutline,_=p?m(f)??m(d)??(f==="none"?m(h)??m(g):void 0):m(d)??(d||t!=="bubble"?void 0:m(f));if(_&&(a.color=_),d==="none"&&!p&&(a.noFill=!0,m(f)&&(a.outline=f)),!p){let e=Ws(l,r.ctx);e&&(a.edge=e);let t=l?Di(l,r.ctx):void 0;(t?.type==="gradient"||t?.type==="pattern")&&(a.paint=t)}f==="none"&&(a.noLine=!0);let v=u?H(u,"w"):void 0;v!==void 0&&v>0&&(a.lineWidth=G(Math.min(W(v),40)));let y=Ii(u).dashArray;y&&(a.lineDash=y);let b=e=>e!==void 0&&e>=0&&e<a.values.length;for(let t of I(e,"dPt")){let e=zs(t,"idx"),n=Ks(R(t,"spPr"),r.ctx);n&&b(e)&&((a.pointColors??=[])[e]=n);let i=Ws(R(t,"spPr"),r.ctx);i&&b(e)&&((a.pointEdges??=[])[e]=i);let o=R(t,"marker");o&&b(e)&&((a.pointMarkers??=[])[e]=hc(o,r.ctx));let s=pc(t);s!==void 0&&b(e)&&((a.pointExplosions??=[])[e]=s)}let x=pc(e);x&&(a.explosion=x),Ls(e,"smooth")&&(a.smooth=!0);let S=R(e,"dLbls");if(S&&!Ls(S,"delete")){let e=lc(S,r),t=dc(e);t&&(a.labels=t);let n=R(S,"extLst"),i=[...n?I(n,"ext"):[],S].find(e=>Ls(e,"showLeaderLines"));if(i){let e=R(R(i,"leaderLines")??i,"spPr");a.leaders={color:qs(R(i,"leaderLines")&&e&&R(e,"ln"),r.ctx)}}for(let t of I(S,"dLbl")){let n=zs(t,"idx");b(n)&&((a.pointLabels??=[])[n]=Ls(t,"delete")?null:dc(lc(t,r),e)??null)}}let C=R(e,"extLst"),w=C?B(C,"dlblRangeCache"):void 0;return w?a.labelCells=Zs(w,w,!1,r).slice(0,a.values.length).map(e=>e===null?void 0:String(e)):(a.labels?.cells||a.pointLabels?.some(e=>e?.cells))&&Xs(r,"chart-label-text-left-out"),I(e,"errBars").forEach((e,n)=>{let i=n<2?gc(e,a.values.length,r):void 0;i&&(t!=="line"||i.along==="y")?(a.errorBars??=[]).push(i):Xs(r,"chart-error-bars-left-out")}),I(e,"trendline").forEach((e,t)=>{let n=t<8?vc(e,r):void 0;n?(a.trendlines??=[]).push(n):Xs(r,"chart-trendline-left-out")}),a}var bc=[88.5,55,78,92.5,70,30],xc=[5,55,78,15,70,30],Sc=9525;function Cc(e){let t=R(e,"AlternateContent"),n=R(e,"style")??(t&&B(t,"style")),r=(n&&H(n,"val"))??2;return r%100>=1&&r%100<=48?r%100:2}var wc=(e,t,n=[])=>({name:e,attrs:t,text:"",children:n});function Tc(e,t,n){let r=wc("tint",{val:String(t*1e3)});return di(wc("schemeClr",{val:e},[r]),n.colors)??"#888888"}function Ec(e,t,n){let r=(e-1)%8;if(r===0)return(e===41?xc:bc).map(e=>Tc("dk1",e,n));let i=t[r-2];return i===void 0?t:[i]}function Dc(e,t,n){let r=e[t%e.length]??"#888888",i=Math.ceil(Math.max(n,t+1)/e.length),a=-.7+1.4*(Math.floor(t/e.length)+.5)/i;if(Math.abs(a)<1e-6)return r;let o=Oc.get(e)??new Map;Oc.set(e,o);let s=r+a,c=o.get(s)??kc(r,a);return o.set(s,c),c}var Oc=new WeakMap;function kc(e,t){let n=wc(t<0?"shade":"tint",{val:String(Math.round((1-Math.abs(t))*1e5))});return di(wc("srgbClr",{val:e.slice(1)},[n]),{scheme:{},map:{}})??e}function Ac(e,t,n,r,i,a){let o=t.chartType==="pie"||t.chartType==="doughnut",s=n.groups.reduce((e,t)=>e+t.series.length,0),c=Dc(n.seriesCycle,e.colorIndex,s),l=!e.edge&&!e.noLine;if(l&&r>=9&&r<=16)e.edge={color:Tc("lt1",100,a),width:i};else if(l&&r>=33&&r<=40&&!e.color){let t=t=>o?Dc(n.seriesCycle,t,e.values.length):c;e.pointEdges=e.values.map((n,r)=>e.pointEdges?.[r]??{color:kc(t(r),-.5),width:i})}if((r>=17&&r<=32||r>40)&&!o&&!n.view&&!e.color&&!e.pointColors){let t=oa(wc("fillRef",{idx:"3"},[wc("srgbClr",{val:c.slice(1)})]),a);t?.type==="gradient"&&(e.paint=t)}}function jc(e,t,n,r,i){let a=i.lineStyles?.[0],o=t<=8?3:t>=25&&t<=32?7:5,s=W(a&&H(a,"w")||Sc),c=t>40&&!R(n,"spPr");c&&(e.background=Tc("dk1",100,i),e.textColor=Ds(Ts(n),i)??Tc("lt1",100,i)),t>32&&!e.view&&!R(r,"spPr")&&(e.plotBackground=Tc(t>34&&t<=40&&"accent"+String(t-34)||"dk1",t>40?95:20,i));let l=t>32?"dk1":"tx1";e.ruleColor=Tc(l,75,i),e.minorRuleColor=Tc(l,t>40?90:50,i);let u=Tc(c?"lt1":l,100,i);for(let n of e.groups)for(let r of n.series){/line|scatter|radar/.test(n.chartType)&&(r.lineWidth??=G(Math.min(s*o,40))),!/line|scatter|radar/.test(n.chartType)&&!r.noFill&&Ac(r,n,e,t,s,i);let{trendlines:a=[],errorBars:c=[],leaders:l}=r;for(let e of[...a,...c,l??{}])e.color??=u,e.width??=G(Math.min(s,40))}}var Mc=F({bg1:"lt1",tx1:"dk1",bg2:"lt2",tx2:"dk2"}),Nc=["bg1","tx1","bg2","tx2","accent1","accent2","accent3","accent4","accent5","accent6","hlink","folHlink"];function Pc(e){if(!e)return;let t=Object.create(null);for(let n of Nc){let r=e.attrs[n];r!==void 0&&r.length<=16&&(t[n]=r)}return t}function Fc(e){let t=pe(e,"clrMapOvr");if(t)return Pc(R(t,"overrideClrMapping"))}var Ic=F({}),Lc=new Set(["dk1","lt1","dk2","lt2","accent1","accent2","accent3","accent4","accent5","accent6","hlink","folHlink"]);function Rc(e){let t=F({});for(let n of e?I(e,"font"):[]){let e=V(n,"typeface")?.slice(0,128),r=V(n,"script");e&&r&&(t[r]=e)}return t}function zc(e){let t=Object.create(null),n,r,i=F({}),a=F({}),o=[],s=[],c=[],l=[];if(e){let u=B(e,"clrScheme");if(u)for(let e of L(u)){if(!Lc.has(e.name))continue;let n=fi(e,{scheme:Ic,map:Ic});n&&/^#[0-9a-fA-F]{6}$/.test(n)&&(t[e.name]=n)}let d=B(e,"majorFont"),f=B(e,"minorFont"),p=(e,t)=>{let n=e?R(e,t):void 0;return(n?V(n,"typeface"):void 0)?.slice(0,128)||void 0};n=p(d,"latin"),r=p(f,"latin");for(let e of["ea","cs"]){let[t,n]=[p(d,e),p(f,e)];Object.assign(i,t&&{["+mj-"+e]:t},n&&{["+mn-"+e]:n})}a["+mj"]=Rc(d),a["+mn"]=Rc(f);let m=B(e,"effectStyleLst");m&&(o=I(m,"effectStyle"));let h=B(e,"fillStyleLst");h&&(s=h.children);let g=B(e,"bgFillStyleLst");g&&(c=g.children);let _=B(e,"lnStyleLst");_&&(l=I(_,"ln"))}return{scheme:t,major:n,minor:r,scriptFonts:i,facesByScript:a,effectStyles:o,fillStyles:s,bgFillStyles:c,lineStyles:l}}var Bc=500,Vc=F({barChart:"bar",bar3DChart:"bar",lineChart:"line",line3DChart:"line",pieChart:"pie",pie3DChart:"pie",ofPieChart:"pie",stockChart:"line",doughnutChart:"doughnut",areaChart:"area",area3DChart:"area",scatterChart:"scatter",bubbleChart:"bubble",radarChart:"radar"}),Hc=["accent1","accent2","accent3","accent4","accent5","accent6"],Uc=({colors:e})=>e.scheme[e.map.tx1??"dk1"]??"#000000";function Wc(e){let t=[];for(let n of Hc){let r=e.colors.scheme[n];r&&t.push(r)}return t.length>0?t:["#4472C4","#ED7D31","#A5A5A5","#FFC000","#5B9BD5","#70AD47"]}var Gc=new Set(["column","line","area"]),Kc=["dropLines","serLines"],qc=e=>I(e,"ser").every(e=>{let t=R(e,"xVal");return!t||!(R(t,"numRef")??R(t,"numLit"))});function Jc(e){let t=new Map,n=[];for(let r of L(e)){if(r.name!=="catAx"&&r.name!=="dateAx"&&r.name!=="valAx")continue;n.length<4&&n.push(r);let e=K(r,"axId");e!==void 0&&!t.has(e)&&t.set(e,r)}let r=[],i=0;for(let a of L(e)){let e=Vc[a.name];if(!e){a.name.endsWith("Chart")&&i++;continue}if(!R(a,"ser"))continue;let o=e==="bar"&&K(a,"barDir")!=="bar"?"column":e==="scatter"&&/^(column|line|area)$/.test(r[0]?.chartType??"")&&qc(a)?"line":e,s=I(a,"axId").slice(0,4).map(e=>t.get(V(e,"val")??"")).filter(e=>e!==void 0),c=s.length>0?s:n,l={el:a,chartType:o},u=c.filter(e=>e.name==="valAx");(e==="scatter"||e==="bubble")&&u.length===c.length?(l.catAx=u.find(e=>/^[bt]$/.test(K(e,"axPos")??""))??(u.length>1?u[0]:void 0),l.valAx=u.find(e=>e!==l.catAx)):(l.catAx=c.find(e=>e.name!=="valAx"),l.valAx=u[0]),r.push(l)}return{plots:r,unknown:i}}function Yc(e,t,n,r){let i=I(e.el,"ser").map((e,t)=>({el:e,order:zs(e,"order")??t})).sort((e,t)=>e.order-t.order).slice(0,Math.max(n,0)).map(e=>e.el);if(i.length===0)return;let a=i.map((n,i)=>yc(n,e.chartType,t+i,r)),o=R(e.el,"dLbls"),s=o&&!Ls(o,"delete")?dc(lc(o,r)):void 0,c=K(e.el,"scatterStyle")??K(e.el,"radarStyle"),l=e.el.name==="scatterChart"?c!=="line"&&c!=="smooth":e.chartType==="line"?Ls(e.el,"marker")??!1:e.chartType==="radar"&&c==="marker";a.forEach((e,t)=>{s&&!R(i[t],"dLbls")&&(e.labels=s),e.marker===void 0&&(e.marker=l)});let u=K(e.el,"grouping")??"",d={chartType:e.chartType,stacked:/stacked/i.test(u),series:a,secondaryAxis:!1};u==="percentStacked"&&(d.percent=!0),e.chartType==="radar"&&c==="filled"&&(d.filled=!0,a.forEach((e,t)=>{let n=R(i[t],"spPr"),a=qs(n,r.ctx);Object.assign(e,a&&{color:a,edge:Ws(n,r.ctx)})}));let f=(t,n,r,i)=>{let a=R(e.el,t)?zs(e.el,t)??i:void 0;return a===void 0?void 0:Math.max(n,Math.min(r,a))},p=(e,t)=>{t!==void 0&&(d[e]=t)};p("gapWidth",f("gapWidth",0,500)),p("overlap",f("overlap",-100,100)),p("bubbleScale",f("bubbleScale",0,300)),p("holeSize",f("holeSize",10,90,10)),p("firstSliceAngle",f("firstSliceAng",0,360)),K(e.el,"sizeRepresents")==="w"&&(d.bubbleByWidth=!0),Ls(e.el,"showNegBubbles")&&(d.showNegBubbles=!0);for(let t of Kc)R(e.el,t)&&Xs(r,"chart-guide-lines-left-out");return/3D|^ofPie/.test(e.el.name)&&Xs(r,"chart-drawn-plainer"),$c(d,e.el,r),d}function Xc(e,t,n){let r=e.series.length===1?e.series[0]:void 0;r&&!r.color&&!r.noFill&&Qc(e)&&Ls(t,"varyColors")&&(e.varied=!0,r.pointColors=r.values.map((e,t)=>r.pointColors?.[t]??Dc(n.cycle,t,r.values.length)))}function Zc(e,t,n){let r=(e,t)=>{let n=R(e,"spPr");return n!==void 0&&t.some(e=>R(n,e))},i=["gradFill","pattFill","blipFill"],a=n.some(e=>Qc(e)&&e.series.some(e=>e.values.some(e=>(e??0)<0)));return[e,t,...z(t,"dPt")].some(e=>r(e,i))||["dLbls","dLbl"].some(e=>z(t,e).some(e=>r(e,[...i,"solidFill"])))||a&&z(t,"ser").some(e=>Ls(e,"invertIfNegative"))}var Qc=e=>e.chartType==="bar"||e.chartType==="column";function $c(e,t,n){let[r,i]=[R(t,"hiLowLines"),R(t,"upDownBars")];if((r||i)&&e.stacked){Xs(n,"chart-guide-lines-left-out");return}let a=e=>e?R(e,"spPr"):void 0,o={color:Uc(n.ctx),width:1},s=a(r),c=s&&R(s,"ln");if(r&&!(c&&R(c,"noFill"))&&(e.hiLow=Ws(s,n.ctx)??o),i){let t=(e,t)=>{let r=a(R(i,e)),s=r&&R(r,"ln");return{fill:qs(r,n.ctx)??t,edge:s?Ws(r,n.ctx):o}};e.upDown={gapWidth:Math.max(0,Math.min(500,zs(i,"gapWidth")??150)),up:t("upBars","#F9F9F9"),down:t("downBars","#3F3F3F")}}}function el(e,t,n){let r=n.archive.relsOfKind(e,"image");if(r.length===0)return;let i=new Set(z(t,"blip").map(e=>V(e,"embed")));return T(r.length),r.find(e=>!i.has(e.id))?.target}function tl(e,t){let n=[],r=[],i=0,a=0;for(let o of e){a+=I(o.el,"ser").length;let e=Yc(o,i,Bc-i,t);e&&(i+=e.series.length,n.push(e),r.push(o))}return a>i&&Xs(t,"chart-series-cut",a-i),{groups:n,drawn:r}}function nl(e,t,n,r,i){let a=R(n,"dispBlanksAs");if(a){let t=V(a,"val");e.blanks=t==="gap"||t==="span"?t:"zero"}Ls(t,"date1904")&&(e.date1904=!0),Ls(n,"showDLblsOverMax")===!1&&(e.hideLabelsOverMax=!0);let o=qs(R(t,"spPr"),i);o&&o!=="none"&&(e.background=o);let s=R(t,"spPr"),c=s&&R(s,"gradFill")&&Di(s,i);c&&(e.ground=c);let l=Bs(r);l&&l.box.w!==void 0&&l.box.h!==void 0&&(e.plotBox={...l.box,w:l.box.w,h:l.box.h,inner:l.inner});let u=Ks(R(r,"spPr"),i);u&&u!=="none"&&(e.plotBackground=u);let d=Ws(R(t,"spPr"),i);d&&(e.border=d);let f=Ws(R(r,"spPr"),i);f&&(e.plotBorder=f);let p=Es(Ts(t));e.fontSize=p??13.33,e.titleSize=p===void 0?24:G(p*1.2);let m=Os(Ts(t))??i.minorFont;m&&(e.fontFace=m),ks(Ts(t))&&(e.bold=!0)}function rl(e,t,n){let r=R(t,"title");if(!r)return;let i=Fs(r);i&&(e.title=i),e.titleBold=As(r),Ls(r,"overlay")&&(e.titleOver=!0);let a=Bs(r);a&&(e.titleBox=a.box);let o=Ds(Ts(r,!0),n);o&&(e.titleColor=o);let s=Es(Ts(r,!0));s!==void 0&&(e.titleSize=s);let c=Os(Ts(r,!0));c&&(e.titleFace=c)}function il(e,t,n){let r=[...new Set(t.map(e=>e.valAx).filter(e=>e!==void 0))],i=r.find(e=>!/^[rt]$/.test(K(e,"axPos")??""))??r[0];e.groups.forEach((e,n)=>{let r=t[n]?.valAx;r!==void 0&&r!==i&&(e.secondaryAxis=!0)});let a=t.find(e=>e.valAx===i)??t[0],o=[...new Set(e.groups.map(e=>e.series[0]?.categories))].flatMap(e=>e?.join(`
`)||[]),s=[a,...t].find(e=>e?.catAx&&!Ls(e.catAx,"delete")),c=(new Set(o).size<2?s?.catAx:void 0)??a?.catAx,l=ec(c,n);if(l&&c!==a?.catAx){let{crossesAt:e,reversed:t}=ec(a?.catAx,n)??{};Object.assign(l,{crossesAt:e,reversed:t})}l&&(e.catAxis=l);let u=ec(i,n);u&&(e.valAxis=u);let d=ec(r.find(e=>e!==i),n);d&&(e.valAxis2=d);let f=e.groups[0]?.series[0]?.categories??[];if(l&&c?.name==="dateAx"&&f.length>0&&f.every(e=>typeof e=="number")){let t=K(c,"baseTimeUnit");l.dateUnit=t==="days"||t==="months"||t==="years"?t:ic(f,e.date1904===!0)}for(let t of e.groups){let e=(t.secondaryAxis?d:u)?.displayUnit;for(let n of e===void 0?[]:t.series)n.displayUnit=e}}function al(e,t){let n={keys:Ls(e,"showKeys")===!0,rowLines:Ls(e,"showHorzBorder")===!0,columnLines:Ls(e,"showVertBorder")===!0,outline:Ls(e,"showOutline")===!0},r=Ts(e),i=Es(r);i!==void 0&&(n.fontSize=i);let a=Ds(r,t);a&&(n.color=a);let o=Os(r);o&&(n.fontFace=o);let s=ks(r);s!==void 0&&(n.bold=s);let c=R(e,"spPr"),l=qs(c?R(c,"ln"):void 0,t);return l&&(n.lineColor=l),n}function ol({groups:e},t,n){let[r]=e,i=e.flatMap(e=>e.series),a=/pie|doughnut/.test(r?.chartType??"")||r?.varied&&e.length===1?i.reduce((e,t)=>Math.max(e,t.values.length),0):i.reduce((e,t)=>e+1+(t.trendlines?.length??0),0),o=new Map(t.map(e=>[zs(e,"idx"),e])),s=new Set;for(let e=0;e<a;e++){let t=o.get(e);t&&Ls(t,"delete")||s.add(n(Ts(t)))}return s.size===1?[...s][0]:void 0}function sl(e,t,n){let r=R(t,"legend");if(e.legend="none",!r)return;let i=R(r,"legendPos")?K(r,"legendPos"):"r";e.legend=i==="b"||i==="t"||i==="l"?i:"r",i==="tr"&&(e.legendAtTop=!0),Ls(r,"overlay")&&(e.legendOver=!0);let a=Bs(r);if(a){e.legendBox=a.box,e.legendRoom=e.legend;let{x:t,y:n,w:r=0,h:i=1}=a.box,o=e.legend==="r"?t>.5:e.legend==="l"&&t+r<.5;r>2*i&&o?e.legendRow=!0:r>2*i&&(e.legend=n<.5?"t":"b")}let o=Ts(r),s=I(r,"legendEntry"),c=t=>ol(e,s,t)??t(o),l=c(Es);l!==void 0&&(e.legendSize=l);let u=c(e=>Ds(e,n));u&&(e.legendColor=u);let d=qs(R(r,"spPr"),n);d&&d!=="none"&&(e.legendBackground=d);let f=Ws(R(r,"spPr"),n);f&&(e.legendBorder=f.color);let p=c(Os);p&&(e.legendFace=p);let m=c(ks);m!==void 0&&(e.legendBold=m);let h=e.groups.flatMap(e=>e.series),g=[...h,...h.flatMap(e=>e.trendlines??[])];for(let e of s){let t=g[zs(e,"idx")??-1];t&&Ls(e,"delete")&&(t.legendHidden=!0)}}function cl(e,t,n){let r=n.archive.relsOfKind(e,"themeOverride")[0]?.target,i=zc(r?n.archive.maybeXml(r):void 0);return{...n,colors:{scheme:Object.assign(F({}),n.colors.scheme,i.scheme),map:Object.assign(F({}),n.colors.map,Pc(R(t,"clrMapOvr")))},majorFont:i.major??n.majorFont,minorFont:i.minor??n.minorFont}}function ll(e,t){let n=t.archive.maybeXml(e),r={};if(!n)return r;let i=cl(e,n,t),a=el(e,n,i);a&&(r.fallbackImagePath=a);let o=B(n,"chart"),s=o?R(o,"plotArea"):void 0;if(!o||!s)return r;let{plots:c,unknown:l}=Jc(s);if(c.length===0)return r;let u=c.filter(e=>Gc.has(e.chartType)),d=c.length>1&&u.length>1?u:c.slice(0,1),f=Cc(n),p={ctx:i,cycle:Ec(f,Wc(i),i),held:0,kept:0,categories:new Map,lost:new Map};c.length+l>d.length&&Xs(p,"chart-plots-left-out",c.length+l-d.length);let{groups:m,drawn:h}=tl(d,p);if(p.held>p.kept){if(p.kept===0)return{overAllowance:!0};Xs(p,"chart-points-cut",p.held-p.kept)}let g=m[0];if(!g)return r;m.length===1&&h[0]&&Xc(g,h[0].el,p);let _={groups:m,seriesCycle:p.cycle,textColor:Ds(Ts(n),i)??Uc(i),blanks:"gap"};if(nl(_,n,o,s,i),rl(_,o,i),il(_,h,i),p.outer&&(_.outerCategories=p.outer),!_.title&&Ls(o,"autoTitleDeleted")===!1){let e=R(o,"title"),t=m.length===1&&g.series.length===1?g.series[0]:void 0;if(t?.name){let n=e&&B(e,"defRPr");_.title=n&&V(n,"cap")==="all"?t.name.toUpperCase():t.name}else e&&!R(e,"tx")&&(_.title="Chart Title")}sl(_,o,i);let v=R(o,"view3D");v&&L(s).some(e=>e.name.endsWith("3DChart"))&&(_.view={above:zs(v,"rotX")??0,turned:zs(v,"rotY")??0}),jc(_,f,n,s,i);let y=R(s,"dTable");y&&(_.dataTable=al(y,i)),Zc(n,s,m)&&(_.plainer=!0);let b=R(n,"userShapes"),x=b&&i.archive.relById(e,V(b,"id")??"");return x&&!x.external&&i.archive.has(x.target)?(r.drawingPath=x.target,r.colors=i.colors):b&&Xs(p,"chart-drawings-left-out"),p.lost.size>0&&(_.lost=[...p.lost].map(([e,t])=>({code:e,detail:Math.min(t,1e6)}))),r.chart=_,r}var ul=262144;function dl(e,t){let n=R(e,t);return n&&R(n,"lvl")}function fl(e,t=Js){let n=[];return(e?I(e,"pt"):[]).forEach((e,r)=>{let i=H(e,"idx")??r;i>=0&&i<t&&(n[i]=e.text)}),Array.from(n)}function pl(e,t){let n=R(e,"visibility"),r=R(e,"numFmt"),i=e=>(n&&U(n,e))??e==="value";return{value:i("value"),percent:!1,category:i("categoryName"),series:i("seriesName"),pos:V(e,"pos"),numFmt:Is(r&&V(r,"formatCode")),fontSize:Es(R(e,"txPr")),color:Ds(R(e,"txPr"),t),bold:ks(R(e,"txPr"))}}function ml(e,t){let n=e&&R(e,"spPr");return qs(n&&R(n,"ln"),t)}function hl(e,t){let[n,r]=[R(e,"valScaling"),R(e,"title")],i=e=>Us((n&&V(n,e))??null)??void 0,[a,o]=[R(e,"majorGridlines"),R(e,"numFmt")],[s,c]=[ml(a,t),ml(e,t)];return{hidden:U(e,"hidden"),gridlines:a!==void 0,...s&&{gridColor:s},...c&&{lineColor:c},fontSize:Es(R(e,"txPr")),fontFace:Os(R(e,"txPr")),color:Ds(R(e,"txPr"),t),numFmt:Is(o&&V(o,"formatCode")),sourceLinked:!o||U(o,"sourceLinked"),min:i("min"),max:i("max"),majorUnit:[i("majorUnit")].find(e=>e!==void 0&&e>0),labelsHidden:!R(e,"tickLabels"),title:Fs(r),titleBold:r&&As(r),titleSize:Es(r),titleColor:Ds(r,t)}}function gl(e,t){let n=t.archive.sizeOf(e)<=ul?t.archive.maybeXml(e):void 0,[r,...i]=(n?z(n,"series"):[]).filter(e=>!U(e,"hidden"));if(!n||!r||i.length>0)return;let a=R(r,"dataId"),o=z(n,"data").find(e=>!a||V(e,"id")===V(a,"val")),c=V(r,"layoutId");if(!o||c!=="waterfall"&&c!=="funnel")return;let l=dl(o,"numDim"),u=fl(l).map(e=>Us(e??null));if(!u.some(e=>e)||c!=="waterfall"&&!u.every(e=>(e??0)>=0)||!s(t.budgets,"chartPoints",u.length))return;let d=B(r,"subtotals"),f=new Set((d?I(d,"idx"):[]).map(e=>H(e,"val"))),p=Wc(t),[m,h=m,g]=[p[0],p[1],Uc(t)],_=new Map(I(r,"dataPt").map(e=>[H(e,"idx"),qs(R(e,"spPr"),t)])),v=qs(R(r,"spPr"),t),y=[],b=0,x=u.map((e,t)=>{let n=f.has(t)&&e!==null?0:b;y.push(n),b=n+(e??0);let r=f.has(t)?g:(e??0)<0?h:m;return _.get(t)??v??r}),S=B(R(r,"layoutPr")??r,"visibility"),C=R(n,"txPr"),w=R(r,"dataLabels"),T=new Set(z(r,"dataLabelHidden").map(e=>H(e,"idx"))),E=R(n,"chart")??n,[D,O]=[R(E,"title"),R(E,"legend")],k=O&&V(O,"pos"),[A,j]=z(E,"axis").map(e=>hl(e,t)),M=B(E,"catScaling"),N=Us((M&&V(M,"gapWidth"))??null),P={name:Fs(r),categories:fl(dl(o,"strDim"),u.length).map(e=>ws(e??"")),values:u,pointColors:x,formatCode:Is(l&&V(l,"formatCode")),colorIndex:0,labels:w&&pl(w,t),pointLabels:u.map((e,t)=>T.has(t)?null:void 0)},F={secondaryAxis:!1,gapWidth:Math.max(0,Math.min(500,(N??(c==="funnel"?.11:.45))*100))},ee={plainer:I(R(o,"strDim")??o,"lvl").length>1||B(r,"dataLabel")!==void 0||z(E,"units").some(e=>V(e,"unit"))||void 0,legend:/^[rbtl]$/.test(k??"")?k:"none",legendSize:Es(O),legendColor:Ds(O,t),seriesCycle:p,textColor:Ds(C,t)??Uc(t),fontSize:Es(C)??13.33,fontFace:Os(C)??t.minorFont,blanks:"gap",title:Fs(D),titleBold:D&&As(D),titleSize:Es(D)??(Es(C)??20)*1.2,titleColor:Ds(D,t)};if(c==="funnel"){let e=u.reduce((e,t)=>Math.max(e,t??0),0),t={categories:P.categories,values:u.map(t=>(e-(t??0))/2),colorIndex:1,noFill:!0,legendHidden:!0};return{...ee,funnel:!0,groups:[{...F,chartType:"bar",stacked:!0,series:[t,{...P,color:v??m}]}],catAxis:{...A,reversed:!0},valAxis:{hidden:!0,min:0,max:e||void 0}}}return P.starts=y,P.totals=u.map((e,t)=>f.has(t)),P.apart=S&&U(S,"connectorLines")===!1,{...ee,groups:[{...F,chartType:"column",stacked:!1,series:[P]}],legendKeys:[{label:"Up",color:v??m},{label:"Down",color:v??h},{label:"Total",color:v??g}],catAxis:{...A,labelsAt:"low"},valAxis:j}}var _l=8,vl=1e3,yl=(e,t,n)=>{let r=R(e,t);return r?I(r,n):[]},bl=e=>{let t=R(e,"t");return(t?I(t,"p"):[]).map(e=>z(e,"t").map(e=>e.text).join("")).join(" ").slice(0,vl).trim()};function xl(e,t,n){let r=new Map;for(let i of e)if((V(i,"type")??"parOf")===t){let e=V(i,n);(r.get(e)??r.set(e,[]).get(e)).push(i)}return r}function Sl(e){let t=yl(e,"ptLst","pt"),n=yl(e,"cxnLst","cxn");T(t.length+n.length);let r=new Map(t.map(e=>[V(e,"modelId"),e])),i=xl(n,"parOf","srcId"),a=[],o=new Set,s=(e,t)=>{let n=e=>H(e,"srcOrd")??0,c=0;for(let l of(i.get(e)??[]).sort((e,t)=>n(e)-n(t))){let e=r.get(V(l,"destId"));if(!e||o.has(e)||t.length>_l)continue;o.add(e);let n=[...t,String(++c)];a.push({pt:e,link:l,path:n.join(".")}),s(V(e,"modelId"),n);let i=r.get(V(l,"sibTransId"));i&&!o.has(i)&&(o.add(i),/\p{L}{2}/u.test(bl(i))&&a.push({pt:i,path:[...t,String(++c)].join(".")}))}};return s(V(Cl(e)??e,"modelId"),[]),a}var Cl=e=>yl(e,"ptLst","pt").find(e=>V(e,"type")==="doc");function wl(e){let t=Cl(e),n=t&&R(t,"prSet");return(n&&V(n,"loTypeId"))?.split("/").pop()?.split("#")[0]??""}var Tl=e=>yl(e,"ptLst","pt").some(e=>{let t=R(e,"prSet"),n=t&&R(t,"presLayoutVars"),r=n&&R(n,"dir");return r!==void 0&&V(r,"val")==="rev"});function El(e,t){let n=Sl(e).map(({pt:e,path:t})=>({text:bl(e),depth:t.split(".").length-1})).filter(e=>e.text);if(n.length===0)return;let{scheme:r,map:i}=t.colors;return{layout:wl(e),items:n,fill:r[i.accent1??"accent1"]??"#000000",ink:r[i.bg1??"lt1"]??"#FFFFFF"}}function Dl(e){let t=new Map,n=new Map;for(let{pt:r,link:i,path:a}of Sl(e))n.set(V(r,"modelId"),a),t.set(V(r,"modelId"),a),i&&(t.set(V(i,"sibTransId"),a+"~"),t.set(V(i,"parTransId"),"~"+a));t.delete(void 0),n.delete(void 0);let r=xl(yl(e,"cxnLst","cxn"),"presOf","destId"),i=e=>e.split(".").length,a=[...new Map(yl(e,"ptLst","pt").map(e=>[V(e,"modelId"),e]))].map(([e,i])=>{let a=R(i,"prSet"),o=(r.get(e)??[]).flatMap(e=>n.get(V(e,"srcId"))??[]);return T(o.length),{id:e,said:o,own:t.get(a&&V(a,"presAssocID"))}}),o=new Set(a.flatMap(e=>e.own&&e.own===e.said[0]?i(e.own):[])),s=new Map;for(let{id:e,said:t,own:n}of a){let r=t.reduce((e,t)=>Math.min(e,i(t)),1/0),a=t.filter(e=>i(e)===r),c=a[0]?.replace(/\.?\d+$/,""),l=a.length>1||c&&c===n&&!o.has(r)?c+"*":a.length===1?a[0]+(t.length>1?"+":""):n;e&&l&&s.set(e,l)}return s}function Ol(e,t,n){let r=new Map;for(let e of t?I(t,"styleLbl"):[]){let t=R(e,"txFillClrLst");r.set(V(e,"name"),t?fi(t,n.colors):void 0)}let i=new Map;for(let t of yl(e,"ptLst","pt")){let e=R(t,"prSet"),n=r.get(e?V(e,"presStyleLbl"):void 0),a=V(t,"modelId");n&&a&&e&&!R(e,"style")&&i.set(a,n)}return i}function kl(e,{w:t,h:n},r){let[i,a]=[R(e,"bg"),R(e,"whole")],o=i?Di(i,r):void 0,s=zi(a?R(a,"ln"):void 0,r);return o&&o.type!=="none"||s?[{kind:"text",x:0,y:0,w:t,h:n,geometry:{kind:"rect"},fill:o,line:s}]:[]}function Al(e,t){let n=Si(R(t,"txXfrm"));if(e.kind!=="text"||!e.body||!n||!(n.rot||e.rot))return[e];let{body:r,...i}=e,a=((e.rot??0)+(n.rot??0))%360,{x:o,y:s,w:c,h:l}=n,{modelId:u}=e;return[i,{kind:"text",x:o,y:s,w:c,h:l,rot:a,geometry:{kind:"rect"},body:r,modelId:u}]}var jl=262144,Ml={cm:96/2.54,mm:96/25.4,in:96},[Nl,Pl]=[4,.5],Fl=/(?:([!'"])\s*)?(-?\d{1,15}(?:\.\d+)?|[*?TF])/g;function Il(e){let t=[0,1].map(()=>({kind:"!",at:0,step:0}));return e.split(",").map(e=>{let n=[...e.matchAll(Fl)];return t.map((e,t)=>{let[,r,i]=n[t]??[],a=Number(i)||0;return e.kind=r||e.kind,e.step=e.kind==="!"?a-e.at:e.kind==="'"?a:e.step+a,e.at+=e.step})})}function Ll(e,{w:t,h:n}){let r=z(e,"trace").map(e=>Il(e.text)),[i,a]=[[0,t],[1,n]].map(([e,t])=>{let n=r.flatMap(t=>t.map(t=>t[e])),i=n.reduce((e,t)=>Math.min(e,t),1/0),a=n.reduce((e,t)=>Math.max(e,t),-1/0)-i;return e=>G(t/2+(a?((e-i)/a-.5)*t:0))});return r.map(e=>{let t=[NaN,NaN];return"M"+e.map(([e,t])=>[i(e),a(t)]).filter(([n,r],i)=>{let a=!(Math.hypot(n-t[0],r-t[1])<Pl)||i===e.length-1;return t=a?[n,r]:t,a}).map(e=>e.join(" ")).join(" L")}).join(" ")}function Rl(e,t,n){let{archive:r,partPath:i,budgets:a}=n.ctx,o=r.relById(i,V(t,"id")??""),c=o&&!o.external&&r.sizeOf(o.target)<jl?r.maybeXml(o.target):void 0,l=Si(B(t,"xfrm"),n.map);if(!c||!l)return e;T(r.sizeOf(o.target),a);let u=z(c,"brush"),d=z(c,"brushProperty"),f=e=>d.filter(t=>V(t,"name")===e),p=f("rasterOp").some(e=>V(e,"value")==="maskPen"),[m,h,g]=["height","color","transparency"].map(e=>f(e)[0]),_=Number(m&&V(m,"value"))*(Ml[(m&&V(m,"units"))??""]??0),v=u.length===1&&!p&&!g&&!f("inkEffects")[0],y=Math.max(l.w,l.h)<_;if(r.has(e.mediaPath)&&(!v||y||!(_<=Nl))){let t=f("rasterOp").length===u.length;return p&&t?{...e,opacity:(e.opacity??1)/2}:e}let b=s(a,"inkBytes",r.sizeOf(o.target))?Ll(c,l):"";if(b==="")return e;let x=/^#[\da-f]{6}$/i.exec((h&&V(h,"value"))??"")?.[0],{spid:S,name:C,descr:w,link:E}=e;return{kind:"text",...l,spid:S,name:C,descr:w,link:E,geometry:{kind:"svgPath",source:"ink",d:b,open:!0},line:{width:_>0?G(Math.min(_,l.w+l.h)):1,color:(x??"#000000").toLowerCase(),dash:"solid",cap:"round",join:"round"}}}function zl(e,t,n){let{ctx:r}=t,i=fs(e,t);if(i.hidden)return;let a=R(e,"spPr"),o=Si(a?R(a,"xfrm"):void 0,t.map)??(i.phType===void 0?void 0:t.xfrmForPlaceholder(i.phType,i.phIdx))??n;if(!o){r.sink.add("shape-without-place");return}let s=_s(e).find(e=>e.name==="blipFill"),c=s?R(s,"blip"):void 0,l=B(e,"nvPr"),u=(...e)=>l&&e.map(e=>R(l,e)).find(Boolean),d=u("videoFile","quickTimeFile"),f=u("audioFile","wavAudioFile","audioCd");if(d||f){let n=d??f,a=l&&B(l,"media"),u=(a&&V(a,"embed"))??(n&&(V(n,"link")??V(n,"embed"))),p=u?r.archive.relById(r.partPath,u):void 0,m={kind:"video",x:0,y:0,w:0,h:0,audioOnly:f!==void 0};ps(m,o,i),p&&(p.external?p.target.length<=2048&&/^https?:/i.test(p.target)?r.linkless||(m.externalUrl=p.target):r.sink.add("link-dropped"):m.mediaPath=p.target);let h=l&&B(l,"trim");h&&(m.trim=[Number(V(h,"st")??0),Number(V(h,"end")??0)]);let g=Ti(c,r);g&&(m.posterPath=g);let _=s?_i(s,r.colors).crop:void 0;return _&&(m.crop=_),r.editable&&Bl(m,e,i,o,t),m}if(!c)return r.sink.add("picture-not-in-file"),r.editable?void 0:gs("picture",o,i);let p=Ti(c,r),m=Ei(c,r)??p;if(!m){r.sink.add("picture-not-in-file");let e=V(c,"link")??V(c,"embed");return r.editable&&!e?void 0:gs("picture",o,i)}let h={kind:"pic",x:0,y:0,w:0,h:0,mediaPath:m};return ps(h,o,i),V(B(e,"cNvPr")??e,"title")&&(h.titled=!0),p&&p!==m&&(h.rasterPath=p),s&&Object.assign(h,_i(s,r.colors)),Bl(h,e,i,o,t),h}function Bl(e,t,n,r,i){let{ctx:a}=i,o=R(t,"spPr"),s=R(t,"style"),c=!s&&n.phType!==void 0?i.styleForPlaceholder?.(n.phType,n.phIdx):void 0,l=s??c?.style,[u,d]=["lnRef","effectRef"].map(e=>l&&R(l,e)),f=s&&R(s,"fillRef"),p=(e,t)=>e&&t?.[(H(e,"idx")??0)-1];o&&Xi(e,o);let m=o?[o]:[],h=n.phType===void 0?m:[...m,...i.spPrsForPlaceholder?.(n.phType,n.phIdx)??[]],g=h.find(e=>R(e,"prstGeom")??R(e,"custGeom"));if(g){let t=o?R(o,"xfrm"):void 0,n=t?R(t,"ext"):void 0,i=R(g,"prstGeom"),s=R(g,"custGeom"),c=i?no(i,r.w,r.h,e=>a.sink.add("preset-as-rectangle",e)).geometry:s?go(s,r.w,r.h,n)?.geometry:void 0;c&&c.kind!=="rect"&&(e.geometry=c)}let _=h.slice(0,m.length+(s?0:c?.under??h.length)),v=p(u,a.lineStyles),y=Bi(Ui(_),v,u,a);if(y&&(e.line=y),o){let t=R(o,"grpFill")!==void 0,n=Di(o,a)??(f&&!t?oa(f,a):void 0);n?e.fill=n:t&&(e.grpFill=!0);let r=_.find(e=>R(e,"effectLst"))??p(d,a.effectStyles),i=d&&fi(d,a.colors),s=i?.startsWith("#")?ia(a.colors,i):a.colors;hs(e,r??o,{...a,colors:s}),Zi(o)&&(e.threeD=!0)}}var Vl=["left","right","top","bottom","insideH","insideV"],Hl=e=>G(W(Math.max(0,Math.min(e,51206400)))),Ul=F({"{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}":{kind:"medium2",base:"dk1"},"{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}":{kind:"medium2",base:"accent1"},"{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}":{kind:"medium2",base:"accent2"},"{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}":{kind:"medium2",base:"accent3"},"{00A15C55-8517-42AA-B614-E9B94910E393}":{kind:"medium2",base:"accent4"},"{7DF18680-E054-41AD-8BC1-D1AEF772440D}":{kind:"medium2",base:"accent5"},"{93296810-A885-4BE3-A3E7-6D5BEEA58F35}":{kind:"medium2",base:"accent6"},"{5940675A-B579-460E-94D1-54222C63F5DA}":{kind:"grid"},"{2D5ABB26-0587-4C30-8999-92F81FD0307C}":{kind:"plain"}});function Wl(e,t){let n=(e,n)=>di({name:"schemeClr",attrs:{val:e},text:"",children:n===void 0?[]:[{name:"tint",attrs:{val:String(n*1e3)},text:"",children:[]}]},t.ctx.colors)??"#000000",r=e=>({type:"solid",color:e}),i=(e,t)=>({width:G(e*96/72),color:t,dash:"solid"}),a=e=>Object.fromEntries(Vl.map(t=>[t,e]));if(e.kind!=="medium2"){let t=n("tx1");return{wholeTbl:{color:t,edges:e.kind==="grid"?a(i(1,t)):{}}}}let o=n("lt1"),s=(t={})=>({fill:r(n(e.base)),color:o,bold:!0,edges:t}),c={fill:r(n(e.base,40)),edges:{}};return{wholeTbl:{fill:r(n(e.base,20)),color:n("dk1"),edges:a(i(1,o))},band1H:c,band1V:c,firstCol:s(),lastCol:s(),firstRow:s({bottom:i(3,o)}),lastRow:s({top:i(3,o)})}}function Gl(e,t){let n=t.ctx,r={edges:{}},i=e.name==="tblBg"?e:R(e,"tcStyle"),a=i?R(i,"fill"):void 0,o=i?R(i,"fillRef"):void 0,s=a?Di(a,n):o?oa(o,n):void 0;s&&(r.fill=s);let c=i?R(i,"tcBdr"):void 0;if(c)for(let e of Vl){let t=R(c,e),i=t?R(t,"ln"):void 0;i&&(r.edges[e]=zi(i,n)??null);let a=t&&!i?R(t,"lnRef"):void 0;if(a){let t=H(a,"idx")??0,i=fi(a,n.colors),o=t>0?n.lineStyles?.[t-1]:void 0,s=o?H(o,"w"):void 0;r.edges[e]=t>0&&i?{width:Ri(s),color:i,dash:"solid"}:null}}let l=R(e,"tcTxStyle");if(l){V(l,"b")==="on"?r.bold=!0:V(l,"b")==="off"&&(r.bold=!1),V(l,"i")==="on"?r.italic=!0:V(l,"i")==="off"&&(r.italic=!1);let[e,t]=[R(l,"font"),R(l,"fontRef")],i=t&&V(t,"idx");e?r.faces=Pa(e,n,void 0):(i==="major"||i==="minor")&&(r.faces=Da(i,n));let a=fi({...l,children:L(l).filter(e=>e.name!=="fontRef")},n.colors),o=R(l,"fill"),s=o?Di(o,n):void 0;a?r.color=a:s?.type==="solid"&&(r.color=s.color)}return r}var Kl=new WeakMap,ql=new WeakMap;function Jl(e,t,n,r){if(r)return Yl(r,t);let i={};if(!n||n.length>64)return i;let a=e?Kl.get(e):void 0;if(e&&!a){a=new Map;for(let t of I(e,"tblStyle")){let e=V(t,"styleId");e&&!a.has(e)&&a.set(e,t)}Kl.set(e,a)}let o=a?.get(n);if(!o){let e=Ul[n];return e?Wl(e,t):i}return Yl(o,t)}function Yl(e,t){let n={},r=(t.ctx.themePath??"")+"|"+JSON.stringify(t.ctx.colors.map),i=ql.get(e);if(i?.key===r)return i.style;for(let r of["wholeTbl","band1H","band2H","band1V","band2V","firstCol","lastCol","firstRow","lastRow","nwCell","neCell","swCell","seCell","tblBg"]){let i=R(e,r);i&&(n[r]=Gl(i,t))}return ql.set(e,{key:r,style:n}),n}function Xl(e,t,n){let{ctx:r}=t,i=R(e,"tblPr"),a=e=>i?U(i,e)??!1:!1,o=a("firstRow"),s=a("lastRow"),c=a("firstCol"),l=a("lastCol"),u=a("bandRow"),d=a("bandCol"),f=(i?R(i,"tableStyleId"):void 0)?.text.trim();--r.budgets.tableCells;let{archive:p}=r,m=p.partOfKind(p.partOfKind("","officeDocument","ppt/presentation.xml"),"tableStyles","ppt/tableStyles.xml"),h=p.maybeXml(m);!h&&f&&p.has(m)&&r.sink.add("inherited-part-unreadable",m);let g=r.budgets.tableCells>0?Jl(h,t,f,i&&R(i,"tableStyle")):{},_=R(e,"tblGrid"),{budgets:v}=r,y=_?I(_,"gridCol"):[],b=Math.max(Math.min(y.length,v.tableCells),0);v.tableCells-=b,b<y.length&&r.sink.add("table-columns-cut");let x=y.slice(0,b).map(e=>Hl(H(e,"w")??0)),S=[],C=[],w=I(e,"tr");for(let e=0;e<w.length;e++){let n=w[e];if(v.tableCells-=Math.max(n.children.length,1),v.tableCells<0){r.sink.add("table-rows-cut",void 0,w.length-e);break}C.push(Hl(H(n,"h")??0));let i=[],a=I(n,"tc");for(let n=0;n<a.length;n++){let f=a[n],p={colSpan:Math.max(1,Math.min(H(f,"gridSpan")??1,a.length-n)),rowSpan:Math.max(1,Math.min(H(f,"rowSpan")??1,w.length-e)),merged:!1,borders:[void 0,void 0,void 0,void 0],insets:[9.6,4.8,9.6,4.8],anchor:"top"},m=R(f,"tcPr");if(m){let e=Di(m,r);e&&(p.fill=e);let t=e=>zi(R(m,e),r);p.borders=[t("lnT"),t("lnR"),t("lnB"),t("lnL")];let[n,i]=[t("lnTlToBr"),t("lnBlToTr")];(n||i)&&(p.diagonals=[n,i]);let a=(e,t)=>{let n=H(m,e);return n===void 0?t:Hl(n)};p.insets=[a("marL",9.6),a("marT",4.8),a("marR",9.6),a("marB",4.8)];let o=V(m,"anchor");o==="ctr"?p.anchor="middle":o==="b"&&(p.anchor="bottom");let s=V(m,"vert");s==="vert270"?p.vertical="ccw":(s==="vert"||s==="eaVert")&&(p.vertical="cw"),(s==="eaVert"||s?.startsWith("wordArtVert"))&&(p.stacked=!0)}let h=e+p.rowSpan-1,_=n+p.colSpan-1,v=w.length,y=a.length,b=o&&e===0,x=s&&h===v-1&&!b,S=[[g.wholeTbl,0,v-1,0,y-1]];if(u&&!b&&!x){let t=(o?e-1:e)%2==0;S.push([t?g.band1H:g.band2H,e,h,0,y-1])}if(d&&!(c&&n===0)&&!(l&&_===y-1)){let e=(c?n-1:n)%2==0;S.push([e?g.band1V:g.band2V,0,v-1,n,_])}if(c&&n===0&&S.push([g.firstCol,0,v-1,0,0]),l&&_===y-1&&S.push([g.lastCol,0,v-1,y-1,y-1]),x&&S.push([g.lastRow,v-1,v-1,0,y-1]),b&&S.push([g.firstRow,0,0,0,y-1]),b||x){let[t,r]=b?[g.nwCell,g.neCell]:[g.swCell,g.seCell];c&&n===0&&S.push([t,e,h,n,_]),l&&_===y-1&&S.push([r,e,h,n,_])}let C={},T,E=[void 0,void 0,void 0,void 0];for(let[t,i,a,o,s]of S)t&&(t.fill&&(T=t.fill),r.editable&&Object.assign(C,t.faces),t.color!==void 0&&(C.color=t.color),t.bold!==void 0&&(C.bold=t.bold),t.italic!==void 0&&(C.italic=t.italic),[e===i?"top":"insideH",_===s?"right":"insideV",h===a?"bottom":"insideH",n===o?"left":"insideV"].forEach((e,n)=>{let r=t.edges[e];r!==void 0&&(E[n]=r)}));!p.fill&&T&&(p.fill=T);let D=e=>m!==void 0&&R(m,e)!==void 0;["lnT","lnR","lnB","lnL"].forEach((e,t)=>{D(e)||(p.borders[t]=E[t]??void 0)});let O=R(f,"txBody");if(O){let e=t.cellChain??t.defaultChain;if(Object.keys(C).length>0){let t={};for(let e=0;e<9;e++)t[e]={char:C,para:{}};e={sources:[...e.sources,t],baseChar:e.baseChar}}p.body={...us(O,r,e,t.slideIndex),wrap:!0}}i.push(p)}S.push(i)}S.forEach((e,t)=>{e.forEach((n,i)=>{if(n.merged){n.body?.paragraphs.some(e=>e.runs.some(e=>e.text))&&r.sink.add("table-text-covered");let{body:t,...a}=n;e[i]={...a,colSpan:1,rowSpan:1}}else{n.rowSpan=Math.min(n.rowSpan,S.length-t);for(let e=0;e<n.rowSpan;e++){let r=S[t+e],a=Math.min(i+n.colSpan,r.length);T(1+Math.max(a-i,0));for(let t=e>0?i:i+1;t<a;t++)r[t].merged=!0}}})});let E={kind:"table",x:n.x,y:n.y,w:n.w,h:n.h,colWidths:x,rowHeights:C,rows:S},D=(i?Di(i,r):void 0)??g.tblBg?.fill;return D&&(E.fill=D),o&&(E.headerRow=!0),a("rtl")&&(E.rtl=!0),n.rot&&(E.rot=n.rot),E}var Zl=new WeakMap;function Ql(e,t){if(e)for(let n of t.archive.relsOfKind(t.partPath,"vmlDrawing").slice(0,4)){let r=t.archive.maybeXml(n.target);if(!r)continue;let i=Zl.get(r);if(!i){i=new Map;for(let e of I(r,"shape")){let t=R(e,"imagedata"),n=t?V(t,"relid"):void 0;for(let t of[e.attrs.id,V(e,"spid")])t&&n&&i.set(t,n)}Zl.set(r,i)}let a=i.get(e),o=a?t.archive.relById(n.target,a):void 0;if(o&&!o.external)return o.target}}function $l(e,t,n){let r=[],i=t.ctx.editable?tu(e):void 0,a=(e,n)=>{let[r]=L(e);return ru(r,t.ctx)&&(L(n).length===0||iu(r,t.ctx).chart!==void 0)};for(let o of _s(e,[],a)){if(n?.(o))continue;let e=i?.get(o),a=cu(e?.name==="graphicFrame"&&B(e,"tbl")?e:o,t),s=a?.kind==="pic"&&e?.name==="contentPart"?Rl(a,e,t):a;s?.kind==="text"&&e?.name==="sp"&&B(e,"oMath")&&(s.typed=ys(e,t)),s?.kind==="pic"&&e&&nu(e,t.ctx)?(s.ofChart=!0,s.locked=fs(e,t).locked):s&&ru(e,t.ctx)&&(s.kind==="chart"&&s.chart?s.chart={...s.chart,plainer:!0}:t.ctx.sink.add("chart-unreadable")),s?.kind==="pic"&&eu(s,t.ctx)?t.ctx.sink.add("picture-not-in-file"):s&&r.push(...t.inDiagram?Al(s,o):[s])}return r}var eu=(e,{archive:t,editable:n})=>n===!0&&!e.ofChart&&![e.mediaPath,e.rasterPath??""].some(e=>t.has(e));function tu(e){let t=new Map;for(let n of I(e,"AlternateContent")){let[e,r]=["Choice","Fallback"].map(e=>{let t=R(n,e);return t&&L(t)[0]});e&&r&&t.set(r,e)}return t}function nu(e,t){let n=B(e,"chart"),r=n&&V(n,"id"),i=r?t.archive.relById(t.partPath,r):void 0;return i&&!i.external?i.target:void 0}function ru(e,t){let n=e?.name==="graphicFrame"&&B(e,"graphicData");return t.editable===!0&&!!n&&V(n,"uri")?.endsWith("/chartex")===!0}function iu(e,t){let n=nu(e,t);if(!n)return{};let r=ru(e,t),i=JSON.stringify([n,r,t.colors.map,t.colors.scheme]),a=t.chartCache?.get(i);if(!a){let e=vi(t,n);a=r?{chart:gl(n,e)}:ll(n,e),t.chartCache?.set(i,a)}return a}function au(e){for(let t of L(e))if(t.name.startsWith("nv")){let e=R(t,"nvPr");if(e&&R(e,"ph"))return!0}return!1}function ou(e,t){return $l(e,t,au)}var su=new Set(["sp","cxnSp","wsp","pic","grpSp","wgp","wpc","lockedCanvas","graphicFrame","contentPart"]);function cu(e,t){let{budgets:n,sink:r}=t.ctx;if(su.has(e.name)){if(n.shapes<=0)r.add("shapes-over-allowance");else switch(n.shapes--,e.name){case"sp":case"cxnSp":case"wsp":return ys(e,t);case"pic":return zl(e,t);case"grpSp":case"wgp":case"wpc":case"lockedCanvas":return lu(e,t);case"graphicFrame":return _u(e,t);case"contentPart":{r.add("object-unsupported","contentPart");let n=Si(B(e,"xfrm"),t.map);return n?gs("object",n,fs(e,t)):void 0}default:return}}}function lu(e,t){let n=fs(e,t);if(n.hidden)return;let r=R(e,"grpSpPr"),i=r?R(r,"xfrm"):void 0,a=Si(i,t.map)??{x:0,y:0,w:0,h:0},o=i&&R(i,"off")&&R(i,"ext")?xi(i,t.map):t.map,s={kind:"group",x:0,y:0,w:0,h:0,children:[]};if(ps(s,a,n),r){let e=Di(r,t.ctx);e?s.fill=e:R(r,"grpFill")&&(s.grpFill=!0)}let c={...t};return o&&(c.map=o),s.children=$l(e,c),s.fill&&uu(s,s.fill),s}function uu(e,t){for(let n of e.children)n.kind==="text"&&n.typed?.grpFill&&(n.typed.fill=t),n.grpFill&&(n.fill=t,n.kind==="group"&&uu(n,t))}function du(e,t){let n=e?t.archive.relById(t.partPath,e):void 0;return n&&!n.external?n.target:void 0}function fu(e,t,n){let r=R(e,"relIds");return du(r&&V(r,t),n)}function pu(e,t,n){let r=fu(e,t,n);return r?n.archive.maybeXml(r):void 0}function mu(e,t,n,r){let{ctx:i}=r,a=fu(e,"dm",i),o=a?i.archive.maybeXml(a):void 0,s=o?pe(o,"dataModelExt"):void 0,c=du(s&&V(s,"relId"),i);if(!a||!o||!c)return;if(i.budgets.diagramBytes<=0){i.sink.add("diagram-over-allowance");return}i.budgets.diagramBytes-=i.archive.sizeOf(c);let l=i.archive.maybeXml(c),u=l?R(l,"spTree"):void 0;if(!u)return;if(!i.archive.mayRead(c)){i.sink.add("diagram-over-allowance");return}let d={kind:"group",x:0,y:0,w:0,h:0,children:[]};ps(d,t,n);let f=$l(u,{...r,map:void 0,inDiagram:!0,inks:Ol(o,pu(e,"cs",i),i),ctx:vi(i,c)}),p=kl(o,t,vi(i,a)),m=Dl(o);for(let e of f)e.item=m.get(e.modelId??"");return d.diagram=wl(o),d.reversed=Tl(o),d.children=[...p,...f],f.length>0?d:void 0}function hu(e,t,n){let{archive:r}=n.ctx,i=r.mayRead(t)?r.maybeXml(t):void 0,a={...e,x:0,y:0},o=[a],s=i!==void 0;for(let r of i?L(i):[]){let i=(e,t)=>Number(R(R(r,e)??r,t)?.text)||0,a=Si(B(r,"xfrm"));if(!a){s=!1;continue}let c=(a.w-a.h)/2,l=Math.round((a.rot??0)/90)%2==0?a:{x:a.x+c,y:a.y-c,w:a.h,h:a.w},[u,d]=[i("from","x")*e.w,i("from","y")*e.h],f=R(r,"ext"),p=f?W(H(f,"cx")??0):i("to","x")*e.w-u,m=f?W(H(f,"cy")??0):i("to","y")*e.h-d,h=l.w&&p/l.w||1,g=l.h&&m/l.h||1,_={ox:(l.x-u/h)*Kr,oy:(l.y-d/g)*Kr,sx:h,sy:g},v=vi(n.ctx,t);for(let{spid:e,...t}of $l(r,{...n,map:_,inDiagram:!0,ctx:v}))o.push(t)}if(!s&&a.chart){let e=a.chart.lost??[];a.chart={...a.chart,lost:[...e,{code:"chart-drawings-left-out"}]}}let{x:c,y:l,w:u,h:d,spid:f,name:p}=e;return{kind:"group",x:c,y:l,w:u,h:d,spid:f,name:p,children:o}}var gu=e=>V(e,"progId")?.startsWith("Excel.Sheet")===!0&&R(e,"pic")!==void 0;function _u(e,t){let{ctx:n}=t,r=fs(e,t);if(r.hidden)return;let i=Si(R(e,"xfrm"),t.map);if(!i){n.sink.add("shape-without-place");return}let a=R(e,"graphic"),o=a?R(a,"graphicData"):void 0;if(!o)return n.sink.add("object-unsupported","graphicFrame"),gs("object",i,r);let s=V(o,"uri")??"";if(s.endsWith("/table")){let e=R(o,"tbl");if(!e)return n.sink.add("object-unsupported","table"),gs("object",i,r);let a=Xl(e,t,i);return ps(a,i,r),a}if(s.endsWith("/chart")||ru(e,n)){let a={kind:"chart",x:0,y:0,w:0,h:0};ps(a,i,r);let o=iu(e,n);if(o.chart&&(a.chart=o.chart),o.fallbackImagePath&&(a.fallbackImagePath=o.fallbackImagePath),o.drawingPath&&!t.inDiagram){let e={...n,colors:o.colors??n.colors};return hu(a,o.drawingPath,{...t,ctx:e})}return!a.chart&&!a.fallbackImagePath&&n.sink.add(o.overAllowance?"chart-over-allowance":"chart-unreadable"),a}if(s.endsWith("/diagram")&&!t.inDiagram){let e=mu(o,i,r,t);if(e)return e}if(s.endsWith("/ole")){let e=_s(o).find(e=>e.name==="oleObj"),a=e?R(e,"pic"):void 0,s=a?zl(a,t,i):void 0;if(s)return ps(s,i,r),s.kind==="pic"&&e&&gu(e)&&(s.ofWorkbook=du(V(e,"id"),n)??""),s;let c=e?Ql(V(e,"spid"),n):void 0;if(c){let e={kind:"pic",x:0,y:0,w:0,h:0,mediaPath:c};return ps(e,i,r),e}if(e&&H(e,"imgW")===0&&H(e,"imgH")===0){n.sink.add("object-unsupported","ole");return}}if(n.sink.add("object-unsupported",s.slice(s.lastIndexOf("/")+1)),!s.endsWith("/diagram"))return gs("object",i,r);let c=gs("diagram",i,r),l=n.editable?pu(o,"dm",n):void 0,u=l?El(l,n):void 0;return u?{...c,outline:u}:c}function vu(e,t,n,r=!1){let i=(e,n)=>{let r=e?.[n];e&&r!==void 0&&(e[n]=t(r))},a=e=>{for(let t of e?.paragraphs??[]){ma(t.bullet?.font)||i(t.bullet,"font");for(let e of t.runs)i(e,"fontFamily"),r&&i(e,"scriptFont")}},o=e=>{i(e,"fontFace"),i(e,"titleFace"),i(e,"legendFace");for(let t of[e.catAxis,e.valAxis,e.valAxis2])i(t,"titleFace"),i(t,"fontFace");for(let t of e.groups.flatMap(e=>e.series))i(t.labels,"fontFace"),t.pointLabels?.forEach(e=>i(e,"fontFace"));i(e.dataTable,"fontFace")};for(let i of e)if(!n.has(i)){if(n.add(i),i.kind==="text")a(i.body),a(i.typed?.body);else if(i.kind==="chart"&&i.chart)n.has(i.chart)||(n.add(i.chart),o(i.chart));else if(i.kind==="group")vu(i.children,t,n,r);else if(i.kind==="table")for(let e of i.rows)for(let t of e)a(t.body)}}var yu="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/",bu,xu=786432;function Su(e){bu??=Uint8Array.from(yu,e=>e.charCodeAt(0));let t=bu,n=e.length,r=new Uint8Array(Math.ceil(n/3)*4),i=0,a=0;for(;a+2<n;){let o=Math.min(n-2,a+xu);for(v(o-a);a<o;a+=3){let n=e[a]<<16|e[a+1]<<8|e[a+2];r[i++]=t[n>>18],r[i++]=t[n>>12&63],r[i++]=t[n>>6&63],r[i++]=t[n&63]}}if(a<n){let o=e[a]<<16|(e[a+1]??0)<<8;r[i++]=t[o>>18],r[i++]=t[o>>12&63],r[i++]=a+1<n?t[o>>6&63]:61,r[i++]=61}return new TextDecoder("latin1").decode(r)}function Cu(e,t){return"data:"+e+";base64,"+Su(t)}var wu=4096,Tu=(e,t)=>[e[0]*t[0]+e[1]*t[2],e[0]*t[1]+e[1]*t[3],e[2]*t[0]+e[3]*t[2],e[2]*t[1]+e[3]*t[3],e[4]*t[0]+e[5]*t[2]+t[4],e[4]*t[1]+e[5]*t[3]+t[5]];function Eu(e,t=0){let n=e&15;return n>=1&&n<=4&&t>1||n===0||n===6?{kind:"solid"}:n===5?{kind:"null"}:n<=4?{kind:"dash",dash:n}:{kind:"other"}}var Du=[[],[18,6],[3,3],[9,6,3,6],[9,3,3,3,3,3]],Ou=[[],[3,1],[1,1],[3,1,1,1],[3,1,1,1,1,1]],ku=4e3,Au=(e,t=-1)=>e===0?"solid":e===1?"null":e===2&&t>=0&&t<=5?"hatch":"other",ju="M0 0 L8 8 M-1 7 L1 9 M7 -1 L9 1",Mu="M0 8 L8 0 M-1 1 L1 -1 M7 9 L9 7",Nu=["M0 4 L8 4","M4 0 L4 8",ju,Mu,"M0 4 L8 4 M4 0 L4 8",ju+" "+Mu],Pu={kind:"solid",width:0,cosmetic:!0,color:"#000000",cap:"round",join:"round"},Fu={kind:"solid",color:"#ffffff"},Iu={height:0,escapement:0,weight:400,italic:!1,underline:!1,strikeOut:!1,charset:0,face:""};function Lu(e,t){return"#"+(e[t]<<16|e[t+1]<<8|e[t+2]).toString(16).padStart(6,"0")}var Ru=class{slots=[];freed=[];get(e){return this.slots[e]}set(e,t){return e>=wu?!1:(this.slots[e]=t,!0)}add(e){return this.set(this.freed.length?this.popLowest():this.slots.length,e)}delete(e){if(this.slots[e]===void 0)return;this.slots[e]=void 0;let t=this.freed,n=t.push(e)-1;for(;n>0;){let e=n-1>>1;if(t[e]<=t[n])break;[t[e],t[n]]=[t[n],t[e]],n=e}}popLowest(){let e=this.freed,t=e[0],n=e.pop();if(e.length){e[0]=n;for(let t=0;;){let n=t;for(let r of[2*t+1,2*t+2])r<e.length&&e[r]<e[n]&&(n=r);if(n===t)break;[e[n],e[t]]=[e[t],e[n]],t=n}}return t}};function q(e){return e>-1e7?e<1e7?Math.round(e*100)/100:1e7:e<=-1e7?-1e7:0}var zu="M-8000000 -8000000 L8000000 -8000000 8000000 8000000 -8000000 8000000 Z ";function Bu(e){let t=e.match(/-?[\d.]+/g)??[],n=1/0,r=-1/0,i=1/0,a=-1/0;for(let e=0;e+1<t.length;e+=2){let o=Number(t[e]),s=Number(t[e+1]);n=Math.min(n,o),r=Math.max(r,o),i=Math.min(i,s),a=Math.max(a,s)}return t.length>1?(r-n)*(a-i):0}function Vu(e,t){let[n,r]=Hu(e,t);return n+r}function Hu(e,t){let n=(e,t,n)=>Math.min(Math.max(e,t),n),r=0,i=0,a=0,o=0,s=0,c=0,l=!0,u;for(let[d]of e.matchAll(/[MZ]|-?[\d.]+/g))if(d==="M")l=!0;else if(d==="Z")r+=Math.abs(s-a),i+=Math.abs(c-o),a=s,o=c;else if(u===void 0)u=t?n(Number(d),t[0],t[2]):Number(d);else{let e=t?n(Number(d),t[1],t[3]):Number(d);l?(s=u,c=e,l=!1):(r+=Math.abs(u-a),i+=Math.abs(e-o)),a=u,o=e,u=void 0}return[r,i]}var Uu=4194304,Wu=64,Gu=200,Ku=2e4,qu=.02,Ju=2e6,Yu=10,Xu=class{objects=new Ru;dc={mapMode:1,winX:0,winY:0,winW:1,winH:1,viewX:0,viewY:0,viewW:1,viewH:1,world:[1,0,0,1,0,0],pen:Pu,brush:Fu,font:Iu,textColor:"#000000",bkColor:"#ffffff",bkMode:2,textAlign:0,polyFill:1,rop2:13,clockwise:!1,miterLimit:10,x:0,y:0};refused;unitsPerMm=0;originX=0;originY=0;extent=1;left=0;top=0;area=1;pixelSize=0;stack=[];out=[];size=0;work=0;maxOutput;drawn=!1;fills=0;layers=0;dashes=0;hairDashes=[0,0,0];run=[0,0,0];spans=0;ids=0;openClip;map;pageX=1;pageY=1;pending;budgets;forgiving;wider;partly=!1;skipping=!1;constructor(e,t,n=!1){this.budgets=e,this.forgiving=n,T((t>>6)+1,e),this.wider=n?Yu:1,this.maxOutput=Math.min(Uu*this.wider,e.transcodeSvgBytes)}refuse(e){this.forgiving&&e==="unsupported"?this.partly=this.skipping=!0:this.refused??=e}dropPending(){let e=this.skipping;this.pending=void 0,this.refuse("unsupported"),this.skipping=e}record(){return this.skipping=!1,this.charge(1)}charge(e){return this.work+=e,this.work>Ju*this.wider?this.refuse("too large"):s(this.budgets,"transcodeWork",e)||this.refuse("over budget"),this.refused===void 0}chargeShaded(e){let t=Math.min(1,Math.max(qu,e/this.area));return this.charge(Math.ceil(Ku*t))}remap(){this.map=void 0}save(){if(this.stack.length>=Wu)return this.refuse("too large");this.stack.push({...this.dc})}restore(e){let t=e<0?this.stack.length+e:e-1,n=t>=0?this.stack[t]:void 0;if(!n)return this.refuse("damaged");this.dc=n,this.stack.length=t,this.remap()}select(e){if(!e)return this.refuse("damaged");"pen"in e?this.dc.pen=e.pen:"brush"in e?this.dc.brush=e.brush:"font"in e&&(this.dc.font=e.font)}stored(e){e||this.refuse("too large")}matrix(){if(this.map)return this.map;let e=this.dc,t=1,n=1;if(e.mapMode===7||e.mapMode===8){if(e.winW&&e.winH&&e.viewW&&e.viewH||this.refuse("damaged"),t=e.viewW/(e.winW||1),n=e.viewH/(e.winH||1),e.mapMode===7){let e=Math.min(Math.abs(t),Math.abs(n));t=Math.sign(t)*e,n=Math.sign(n)*e}}else if(e.mapMode!==1){let r=[.1,.01,.254,.0254,25.4/1440][e.mapMode-2];r&&this.unitsPerMm||(this.refused??="unsupported"),t=(r??1)*(this.unitsPerMm||1),n=-t}this.pageX=t,this.pageY=n;let[r,i,a,o,s,c]=e.world;return this.map=[r*t,i*n,a*t,o*n,(s-e.winX)*t+e.viewX-this.originX,(c-e.winY)*n+e.viewY-this.originY],this.map}X(e,t){let n=this.matrix();return q(n[0]*e+n[2]*t+n[4])}Y(e,t){let n=this.matrix();return q(n[1]*e+n[3]*t+n[5])}P(e,t){return this.X(e,t)+" "+this.Y(e,t)}scale(){let e=this.matrix(),t=Math.sqrt(Math.abs(e[0]*e[3]-e[1]*e[2]));return Number.isFinite(t)&&t>0?Math.min(t,1e7):1}room(e){return e<=this.maxOutput-this.size||(this.refuse(this.maxOutput<Uu*this.wider?"over budget":"too large"),!1)}raw(e){this.room(e.length)&&(this.size+=e.length,this.out.push(e))}closeClipGroup(){this.openClip&&this.raw("</g>"),this.openClip=void 0}share(e){return Math.min(1,e/this.area)}follow(e){let[t,n]=Hu(e);return this.run[0]+=t/this.extent,this.run[1]+=n/this.extent,[t,n]}emit(e,t=1,n=1,r=4){if(this.pending&&this.dropPending(),this.skipping||!this.charge(Gu))return!1;let i=this.dc.clip;if(i?.id!==this.openClip){if(this.closeClipGroup(),i&&!this.charge(i.work))return!1;i&&this.raw('<g clip-path="url(#'+i.id+')">'),this.openClip=i?.id}return this.raw(e),this.fills+=t,this.layers+=n,this.spans+=r,this.drawn=!0,!0}get hasDrawn(){return this.drawn}finish(e,t,n,r){if(this.pending&&this.refuse("unsupported"),this.closeClipGroup(),this.refused||this.partly&&!this.drawn)return{refused:this.refused??"unsupported"};if(!(n>0&&r>0))return{refused:"damaged"};if(!s(this.budgets,"transcodeSvgBytes",this.size))return{refused:"over budget"};let i=new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+[e,t,n,r].map(q).join(" ")+'" preserveAspectRatio="none">'+this.out.join("")+"</svg>"),{fills:a,layers:o,dashes:c,hairDashes:l}=this,u=[n/Math.max(n,r),r/Math.max(n,r)],[d,f]=[this.run,[this.spans,0]];return{bytes:i,fills:a,layers:o,dashes:c,hairDashes:l,frame:u,run:d,spans:f,...this.partly?{partly:!0}:{}}}},Zu=12e6,Qu=0,$u=3;function ed(e,t,n,r=!1){if(e.length<40)return"damaged";let i=new DataView(e.buffer,e.byteOffset,e.byteLength),a=i.getUint32(0,!0),o=i.getInt32(4,!0),c=i.getInt32(8,!0),l=Math.abs(c),u=i.getUint16(14,!0),d=i.getUint32(16,!0);if(a<40||a>124||a>e.length)return"damaged";if(![1,4,8,16,24,32].includes(u))return"unsupported";let f=d===$u&&(u===16||u===32);if(d!==Qu&&!f)return"unsupported";let p=!f||u===32&&e.length>=52&&[0xff0000,65280,255].every((e,t)=>i.getUint32(40+4*t,!0)===e);if(r&&(u!==32||!p))return"unsupported";if(o<1||l<1)return"damaged";if(o*l>Zu)return"too large";let m=i.getUint32(32,!0),h=u<=8?Math.min(m||1<<u,1<<u):Math.min(m,256),g=a+(f&&a===40?12:0),_=o*u+31>>5<<2;if(g+h*4>e.length||f&&e.length<52)return"damaged";let y=t??e.subarray(g+h*4);if(_*l>y.length)return"damaged";if(!s(n,"transcodePixels",o*l))return"over budget";let b=new DataView(y.buffer,y.byteOffset,y.byteLength),x=f?[i.getUint32(40,!0),i.getUint32(44,!0),i.getUint32(48,!0)]:[31744,992,31],S=(e,t)=>{if(!t)return 0;let n=31-Math.clz32(t&-t);return Math.round(((e&t)>>>n)*255/(t>>>n))},C=new Uint8Array(o*l*4);for(let t=0;t<l;t++){let n=(c>0?l-1-t:t)*_;for(let i=0;i<o;i++){i&65535||v(Math.min(o-i,65536));let a=(t*o+i)*4;if(C[a+3]=255,u===16||!p){let e=u===16?b.getUint16(n+i*2,!0):b.getUint32(n+i*4,!0);C[a]=S(e,x[0]),C[a+1]=S(e,x[1]),C[a+2]=S(e,x[2])}else if(u>=24){let e=n+i*(u>>3);if(C[a]=y[e+2],C[a+1]=y[e+1],C[a+2]=y[e],r){let t=y[e+3];C[a+3]=t;for(let e=0;e<3&&t>0&&t<255;e++)C[a+e]=Math.min(255,Math.round(C[a+e]*255/t))}}else{let t=y[n+(i*u>>3)]>>8-u-(i*u&7)&(1<<u)-1,r=g+Math.min(t,h-1)*4;C[a]=e[r+2],C[a+1]=e[r+1],C[a+2]=e[r]}}}return{rgba:C,w:o,h:l,bottomUp:c>0}}function td(e,[t,n,r,i],a){if(r<1||i<1)return;let o=a&&e.bottomUp?e.h-n-i:n,s=Math.max(t,0),c=Math.max(o,0),l=Math.min(t+r,e.w),u=Math.min(o+i,e.h);if(s>=l||c>=u)return;let d=[(s-t)/r,(c-o)/i,(l-s)/r,(u-c)/i];if(l-s===e.w&&u-c===e.h)return{bitmap:e,kept:d};let f=new Uint8Array((l-s)*(u-c)*4);for(let t=c;t<u;t++){v(l-s);let n=(t*e.w+s)*4;f.set(e.rgba.subarray(n,n+(l-s)*4),(t-c)*(l-s)*4)}return{bitmap:{rgba:f,w:l-s,h:u-c,bottomUp:e.bottomUp},kept:d}}var nd=16,rd=class extends Xu{bracket;path="";fineLines=!1;figureOpen=!1;figureX=0;figureY=0;hatches=new Map;inverted;mixed(e){let t=this.dc.rop2;return t===1?"#000000":t===16?"#ffffff":(t!==13&&this.refuse("unsupported"),e)}brushPaint(e,t){let n=this.dc.brush;if(n.kind==="null")return;if(n.kind==="other"&&this.refuse("unsupported"),n.kind!=="hatch")return e;if(!this.chargeShaded(Bu(t)))return;let r=this.dc.bkMode===1?"":this.dc.bkColor,i=n.hatch+e+r,a=this.hatches.get(i);return a||(a="h"+ ++this.ids,this.hatches.set(i,a),this.raw('<pattern id="'+a+'" patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="scale('+q(Math.max(this.pixelSize||this.extent/800,this.extent/ku,.01))+')">'+(r?'<path d="M0 0 L8 0 8 8 0 8 Z" fill="'+r+'"/>':"")+'<path d="'+Nu[n.hatch??0]+'" fill="none" stroke="'+e+'" stroke-width="1"/></pattern>')),"url(#"+a+")"}fillAttrs(e){let{black:t,color:n}=this.dc.brush,r=this.dc.rop2===9&&t!==void 0&&this.inverted,i=r||this.brushPaint(this.mixed(n),e);return i?' fill="'+i+'"'+(r?' fill-opacity="'+q(t)+'"':"")+(this.dc.polyFill===1?' fill-rule="evenodd"':""):' fill="none"'}strokeAttrs(e){let t=this.dc.pen;if(t.kind==="null")return' stroke="none"';t.kind==="other"&&this.refuse("unsupported");let n=t.cosmetic?0:t.width*this.scale(),r=n<this.extent/1e3||q(n)===0,i=r?1:q(n),a=' stroke="'+this.mixed(t.color)+'" stroke-width="'+i+'"';if(r?a+=' vector-effect="non-scaling-stroke"':this.forgiving&&!this.fineLines&&(a+=' data-least="1"'),t.kind==="dash"){let n=t.dashes??(r?Du:Ou)[t.dash??1],o=r?1:i,c=n.reduce((e,t)=>e+t,0)*o*(r?this.extent/ku:1)/(n.length/2),[l,u]=Hu(e),d=(l+u)/c;s(this.budgets,"dashes",d)||this.refuse("over budget"),r?(this.hairDashes[0]+=l/c,this.hairDashes[1]+=u/c):this.dashes+=d,a+=' stroke-dasharray="'+n.map(e=>q(e*o)).join(" ")+'"'}t.join==="miter"&&(a+=' stroke-miterlimit="'+this.dc.miterLimit+'"');let o=r&&t.kind==="dash"?"butt":t.cap;return a+' stroke-linejoin="'+t.join+'" stroke-linecap="'+o+'"'}paint(e,t,n){let{brush:r,pen:i,rop2:a}=this.dc,o=t&&r.kind!=="null"||n&&i.kind!=="null";if(a===11||o&&!this.room(e.length))return;let s=t?this.fillAttrs(e):' fill="none"';v(e.length);let c=n?this.strokeAttrs(e):' stroke="none"';if(v(e.length),s===' fill="none"'&&c===' stroke="none"')return;let l=s===' fill="none"'&&c.includes("non-scaling-stroke");if(this.charge(this.spanWork(e,l?50:500))){let t=c!==' stroke="none"'&&!c.includes("non-scaling-stroke"),{miterLimit:n}=this.dc,r=i.width*this.scale();v(e.length);let[a,o]=this.follow(e);v(e.length);let l=(a+o+e.length/4*(i.join==="miter"?n:1)*r)*r,u=1;for(let t=e.indexOf(" ");t>=0;t=e.indexOf(" ",t+1))u++;this.emit('<path d="'+e+'"'+s+c+"/>",(s===' fill="none"'?0:Math.min(1,Bu(e)/this.area))+(t?Math.min(1,l/this.area):0),(s===' fill="none"'?0:1)+ +!!t,u/2)}}spanWork(e,t=500){let n=this.extent,r=Vu(e,[this.left-n,this.top-n,this.left+2*n,this.top+2*n]);return Math.ceil(t*r/n)}figure(e,t,n=!1){let r=Math.ceil(e.length/4);if(n||this.charge(r*4)){if(!this.bracket)return this.paint(e,t,!0);this.room(e.length+1)&&(this.size+=e.length+1,this.bracket.push(e))}}lead(){return this.bracket&&this.figureOpen?"":(this.figureOpen=!0,this.figureX=this.dc.x,this.figureY=this.dc.y,"M"+this.P(this.dc.x,this.dc.y)+" ")}rectPath(e,t,n,r){return"M"+this.P(e,t)+" L"+this.P(n,t)+" "+this.P(n,r)+" "+this.P(e,r)+" Z"}beginPath(){this.bracket=[],this.figureOpen=!1}endPath(){if(!this.bracket)return this.refuse("damaged");this.path=this.bracket.join(" "),this.bracket=void 0}closeFigure(){this.bracket?.length&&this.room(2)&&(this.size+=2,this.bracket.push("Z")),this.figureOpen&&(this.dc.x=this.figureX,this.dc.y=this.figureY),this.figureOpen=!1}abortPath(){this.bracket=void 0,this.path=""}takePath(){let e=this.path;return this.path="",this.size-=e?e.length+1:0,e}paintPath(e,t){let n=this.takePath();n&&this.paint(n,e,t)}setClip(e,t,n){let r=n?this.dc.clip:this.dc.meta,i=(r?.depth??0)+1;if(i>nd)return this.refuse("too large");if(!this.charge(Math.ceil((e.length+64)/4)))return;let a="c"+ ++this.ids;this.closeClipGroup(),this.raw('<clipPath id="'+a+'"'+(r?' clip-path="url(#'+r.id+')"':"")+'><path d="'+e+'"'+(t?' clip-rule="evenodd"':"")+"/></clipPath>"),this.dc.clip={id:a,depth:i,work:(r?.work??0)+Math.ceil(e.length/4)*4+this.spanWork(e)}}intersectClipRect(e,t,n,r){this.setClip(this.rectPath(e,t,n,r),!1,!0)}excludeClipRect(e,t,n,r){this.setClip(zu+this.rectPath(e,t,n,r),!0,!0)}clipToPath(e){if(e!==1&&e!==5)return this.refuse("unsupported");let t=this.takePath();if(!t)return this.refuse("damaged");this.setClip(t,this.dc.polyFill===1,e===1)}clipToRects(e,t,n,r){if(e!==1&&e!==5)return this.refuse("unsupported");let i=this.matrix();if(i[0]!==1||i[1]||i[2]||i[3]!==1||i[4]!==-this.originX||i[5]!==-this.originY)return e===5&&this.resetClip(),this.refuse("unsupported");if(!this.room(r*4*4)||!this.charge(r*4*4))return;let a=[];for(let e=0,i=n;e<r;e++,i+=16)a.push(this.rectPath(t.getInt32(i,!0),t.getInt32(i+4,!0),t.getInt32(i+8,!0),t.getInt32(i+12,!0)));this.setClip(a.join(" "),!1,e===1)}resetClip(){this.dc.clip=this.dc.meta}keepClip(){this.dc.meta=this.dc.clip}get clipped(){return this.dc.clip!==void 0}},id=class extends rd{moveTo(e,t){this.dc.x=e,this.dc.y=t,this.figureOpen=!1}lineTo(e,t){this.figure(this.lead()+"L"+this.P(e,t),!1),this.dc.x=e,this.dc.y=t}points(e,t,n,r){if(this.room(n*4)&&this.charge(n*4))return this.pointList(e,t,n,r)}pointList(e,t,n,r){let[i,a,o,s,c,l]=this.matrix(),u=new Float64Array(n*2);for(let d=0,f=t;d<n;d++,f+=r?4:8){let t=r?e.getInt16(f,!0):e.getInt32(f,!0),n=r?e.getInt16(f+2,!0):e.getInt32(f+4,!0);u[d*2]=q(i*t+o*n+c),u[d*2+1]=q(a*t+s*n+l)}return u.join(" ")}poly(e,t,n,r,i,a){if(i<1)return;if(e==="bezier"&&(i-+!t)%3!=0)return this.refuse("damaged");let o=this.points(n,r,i,a);if(o===void 0)return;let s=e==="bezier"?"C":"L",c;if(c=t?this.lead()+s+o:e==="bezier"&&i>1?"M"+o.replace(/^(\S+ \S+) /,"$1 C"):"M"+o,this.figure(e==="polygon"?c+" Z":c,e==="polygon",!0),t){let e=r+(i-1)*(a?4:8);this.dc.x=a?n.getInt16(e,!0):n.getInt32(e,!0),this.dc.y=a?n.getInt16(e+2,!0):n.getInt32(e+4,!0)}else this.figureOpen=!1}polyDraw(e,t,n,r,i){if(n<1||!this.room(n*5)||!this.charge(n*4))return;let a=r?4:8,o=n=>r?e.getInt16(t+n*a,!0):e.getInt32(t+n*a,!0),s=n=>r?e.getInt16(t+n*a+2,!0):e.getInt32(t+n*a+4,!0),c=t=>e.getUint8(i+t)&-2,l=[c(0)===6?"":this.lead().trimEnd()],u=[this.figureX,this.figureY],d=u;for(let t=0;t<n;t++){if(c(t)===6)u=[o(t),s(t)],l.push("M"+this.P(o(t),s(t)));else if(c(t)===2)l.push("L"+this.P(o(t),s(t)));else if(c(t)===4&&t+2<n&&c(t+1)===4&&c(t+2)===4)l.push("C"+this.P(o(t),s(t))+" "+this.P(o(t+1),s(t+1))+" "+this.P(o(t+2),s(t+2))),t+=2;else return this.refuse("damaged");d=[o(t),s(t)],e.getUint8(i+t)&1&&(l.push("Z"),d=u)}this.figureOpen=!0,this.figure(l.filter(Boolean).join(" "),!1,!0),[this.figureX,this.figureY]=u,[this.dc.x,this.dc.y]=d}polyPoly(e,t,n,r,i){let a=t.reduce((e,t)=>e+t,0);if(!this.room(a*4)||!this.charge(a*4))return;let o=[];for(let a of t)a<1||(o.push("M"+this.pointList(n,r,a,i)+(e?" Z":"")),r+=a*(i?4:8));o.length&&this.figure(o.join(" "),e,!0),this.figureOpen=!1}rect(e,t,n,r){this.figure(this.rectPath(e,t,n,r),!0),this.figureOpen=!1}curves(e,t,n,r,i,a){let o=Math.max(1,Math.ceil(Math.abs(a)/(Math.PI/2)-1e-9)),s=a/o,c=4/3*Math.tan(s/4),l="C";for(let a=0;a<o;a++){let o=i+a*s,u=o+s;l+=this.P(e+n*(Math.cos(o)-c*Math.sin(o)),t+r*(Math.sin(o)+c*Math.cos(o)))+" "+this.P(e+n*(Math.cos(u)+c*Math.sin(u)),t+r*(Math.sin(u)-c*Math.cos(u)))+" "+this.P(e+n*Math.cos(u),t+r*Math.sin(u))+" "}return l}ellipse(e,t,n,r){let i=(e+n)/2,a=(t+r)/2,o=(n-e)/2,s=(r-t)/2;this.figure("M"+this.P(i+o,a)+" "+this.curves(i,a,o,s,0,2*Math.PI)+"Z",!0),this.figureOpen=!1}roundRect(e,t,n,r,i,a){let o=Math.min(e,n),s=Math.max(e,n),c=Math.min(t,r),l=Math.max(t,r),u=Math.min(Math.abs(i),s-o)/2,d=Math.min(Math.abs(a),l-c)/2;if(!u||!d)return this.rect(o,c,s,l);let f=Math.PI/2;this.figure("M"+this.P(o+u,c)+" L"+this.P(s-u,c)+" "+this.curves(s-u,c+d,u,d,-f,f)+"L"+this.P(s,l-d)+" "+this.curves(s-u,l-d,u,d,0,f)+"L"+this.P(o+u,l)+" "+this.curves(o+u,l-d,u,d,f,f)+"L"+this.P(o,c+d)+" "+this.curves(o+u,c+d,u,d,2*f,f)+"Z",!0),this.figureOpen=!1}arc(e,t,n,r,i,a,o,s,c){let l=(t+r)/2,u=(n+i)/2,d=Math.abs(r-t)/2,f=Math.abs(i-n)/2;if(!d||!f)return;let p=Math.atan2((o-u)/f,(a-l)/d),m=Math.atan2((c-u)/f,(s-l)/d),h=this.dc;this.matrix();let g=(h.clockwise?1:-1)*(this.pageX*this.pageY<0?-1:1),_=2*Math.PI,v=g*(((m-p)*g%_+_)%_||_),y=this.P(l+d*Math.cos(p),u+f*Math.sin(p)),b=(e==="arcTo"?this.lead()+"L":"M")+y+" "+this.curves(l,u,d,f,p,v);e==="pie"?this.figure(b+"L"+this.P(l,u)+" Z",!0):e==="chord"?this.figure(b+"Z",!0):this.figure(b.trimEnd(),!1),e==="arcTo"?(h.x=l+d*Math.cos(m),h.y=u+f*Math.sin(m)):this.figureOpen=!1}angleArc(e,t,n,r,i){this.matrix();let a=this.pageX*this.pageY<0?1:-1,o=a*r*Math.PI/180,s=a*Math.max(-360,Math.min(360,i))*Math.PI/180,c=this.lead()+"L"+this.P(e+n*Math.cos(o),t+n*Math.sin(o));this.figure(s?c+" "+this.curves(e,t,n,n,o,s).trimEnd():c,!1),this.dc.x=e+n*Math.cos(o+s),this.dc.y=t+n*Math.sin(o+s)}shadedTriangle(e){let t=[1,3,5].map(t=>Math.round(e.reduce((e,n)=>e+parseInt(n[2].slice(t,t+2),16),0)/3)),n="M"+e.map(([e,t])=>this.P(e,t)).join(" L")+" Z",r="rgb("+t.join()+")",i=this.share(Bu(n));this.partly||=i>.01&&e.some(t=>t[2]!==e[0]?.[2]),this.emit('<path d="'+n+'" fill="'+r+'" stroke="'+r+'" stroke-width="'+q(this.extent/2e3)+'"/>',i)}gradientRect(e,t,n,r,i,a,o){let s=this.matrix();if((s[1]||s[2])&&(s[0]||s[3]))return this.refuse("unsupported");let c=this.rectPath(e,t,r,i);if(!this.chargeShaded(Bu(c)))return;let l="g"+ ++this.ids,[u,d]=o?[e,i]:[r,t];this.follow(c),this.emit('<linearGradient id="'+l+'" gradientUnits="userSpaceOnUse" x1="'+this.X(e,t)+'" y1="'+this.Y(e,t)+'" x2="'+this.X(u,d)+'" y2="'+this.Y(u,d)+'"><stop offset="0" stop-color="'+n+'"/><stop offset="1" stop-color="'+a+'"/></linearGradient><path d="'+c+'" fill="url(#'+l+')"/>',6*this.share(Bu(c)),6)}pixel(e,t,n){let r=this.X(e,t),i=this.Y(e,t),[a,o]=[q(r+1),q(i+1)],s=`M${r} ${i} L${a} ${i} ${a} ${o} ${r} ${o} Z`;this.follow(s),this.emit('<path d="'+s+'" fill="'+n+'"/>',this.share(1))}},ad={0:"windows-1252",1:"windows-1252",77:"macintosh",128:"shift_jis",129:"euc-kr",134:"gbk",136:"big5",161:"windows-1253",162:"windows-1254",163:"windows-1258",177:"windows-1255",178:"windows-1256",186:"windows-1257",204:"windows-1251",222:"windows-874",238:"windows-1250"},od={h:"\u210F",l:"\u2113",m:"\u2213",o:"\u2218",K:"\u2026",L:"\u22EF",M:"\u22EE"," ":" "};function sd(e){let t=e;for(let[e,n]of cd){let r=t.length;t=t.replace(e,n),r>65535&&v(r)}return t}var cd=[[/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,""],[/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g,""],[/&/g,"&amp;"],[/</g,"&lt;"],[/>/g,"&gt;"],[/"/g,"&quot;"]],ld=Uint8Array,ud=Uint16Array,dd=Int32Array,fd=new ld([0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0,0,0,0]),pd=new ld([0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13,0,0]),md=new ld([16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15]),hd=function(e,t){for(var n=new ud(31),r=0;r<31;++r)n[r]=t+=1<<e[r-1];for(var i=new dd(n[30]),r=1;r<30;++r)for(var a=n[r];a<n[r+1];++a)i[a]=a-n[r]<<5|r;return{b:n,r:i}},gd=hd(fd,2),_d=gd.b,vd=gd.r;_d[28]=258,vd[258]=28;var yd=hd(pd,0);yd.b;for(var bd=yd.r,xd=new ud(32768),Sd=0;Sd<32768;++Sd){var Cd=(Sd&43690)>>1|(Sd&21845)<<1;Cd=(Cd&52428)>>2|(Cd&13107)<<2,Cd=(Cd&61680)>>4|(Cd&3855)<<4,xd[Sd]=((Cd&65280)>>8|(Cd&255)<<8)>>1}for(var wd=(function(e,t,n){for(var r=e.length,i=0,a=new ud(t);i<r;++i)e[i]&&++a[e[i]-1];var o=new ud(t);for(i=1;i<t;++i)o[i]=o[i-1]+a[i-1]<<1;var s;if(n){s=new ud(1<<t);var c=15-t;for(i=0;i<r;++i)if(e[i])for(var l=i<<4|e[i],u=t-e[i],d=o[e[i]-1]++<<u,f=d|(1<<u)-1;d<=f;++d)s[xd[d]>>c]=l}else for(s=new ud(r),i=0;i<r;++i)e[i]&&(s[i]=xd[o[e[i]-1]++]>>15-e[i]);return s}),Td=new ld(288),Sd=0;Sd<144;++Sd)Td[Sd]=8;for(var Sd=144;Sd<256;++Sd)Td[Sd]=9;for(var Sd=256;Sd<280;++Sd)Td[Sd]=7;for(var Sd=280;Sd<288;++Sd)Td[Sd]=8;for(var Ed=new ld(32),Sd=0;Sd<32;++Sd)Ed[Sd]=5;var Dd=wd(Td,9,0),Od=wd(Ed,5,0),kd=function(e){return(e+7)/8|0},Ad=function(e,t,n){return(t==null||t<0)&&(t=0),(n==null||n>e.length)&&(n=e.length),new ld(e.subarray(t,n))},jd=["unexpected EOF","invalid block type","invalid length/literal","invalid distance","stream finished","no stream handler",,"no callback","invalid UTF-8 data","invalid extra field","date not in range 1980-2099","filename too long","stream finishing","invalid zip data","comment too long"],Md=function(e,t,n){var r=Error(t||jd[e]);if(r.code=e,Error.captureStackTrace&&Error.captureStackTrace(r,Md),!n)throw r;return r},Nd=function(e,t,n){n<<=t&7;var r=t/8|0;e[r]|=n,e[r+1]|=n>>8},Pd=function(e,t,n){n<<=t&7;var r=t/8|0;e[r]|=n,e[r+1]|=n>>8,e[r+2]|=n>>16},Fd=function(e,t){for(var n=[],r=0;r<e.length;++r)e[r]&&n.push({s:r,f:e[r]});var i=n.length,a=n.slice();if(i<=1){var o=i&&n[0].s,s=new ld(o+1);return s[o]=1,{t:s,l:1}}n.sort(function(e,t){return e.f-t.f}),n.push({s:-1,f:25001});var c=n[0],l=n[1],u=0,d=1,f=2;for(n[0]={s:-1,f:c.f+l.f,l:c,r:l};d!=i-1;)c=n[n[u].f<n[f].f?u++:f++],l=n[u!=d&&n[u].f<n[f].f?u++:f++],n[d++]={s:-1,f:c.f+l.f,l:c,r:l};for(var p=a[0].s,r=1;r<i;++r)a[r].s>p&&(p=a[r].s);var m=new ud(p+1),h=Id(n[d-1],m,0);if(h>t){var r=0,g=0,_=h-t,v=1<<_;for(a.sort(function(e,t){return m[t.s]-m[e.s]||e.f-t.f});r<i;++r){var y=a[r].s;if(m[y]>t)g+=v-(1<<h-m[y]),m[y]=t;else break}for(g>>=_;g>0;){var b=a[r].s;m[b]<t?g-=1<<t-m[b]++-1:++r}for(;r>=0&&g;--r){var x=a[r].s;m[x]==t&&(--m[x],++g)}h=t}return{t:new ld(m),l:h}},Id=function(e,t,n){return e.s==-1?Math.max(Id(e.l,t,n+1),Id(e.r,t,n+1)):t[e.s]=n},Ld=function(e){for(var t=e.length;t&&!e[--t];);for(var n=new ud(++t),r=0,i=e[0],a=1,o=function(e){n[r++]=e},s=1;s<=t;++s)if(e[s]==i&&s!=t)++a;else{if(!i&&a>2){for(;a>138;a-=138)o(32754);a>2&&(o(a>10?a-11<<5|28690:a-3<<5|12305),a=0)}else if(a>3){for(o(i),--a;a>6;a-=6)o(8304);a>2&&(o(a-3<<5|8208),a=0)}for(;a--;)o(i);a=1,i=e[s]}return{c:n.subarray(0,r),n:t}},Rd=function(e,t){for(var n=0,r=0;r<t.length;++r)n+=e[r]*t[r];return n},zd=function(e,t,n){var r=n.length,i=kd(t+2);e[i]=r,e[i+1]=r>>8,e[i+2]=e[i]^255,e[i+3]=e[i+1]^255;for(var a=0;a<r;++a)e[i+a+4]=n[a];return(i+4+r)*8},Bd=function(e,t,n,r,i,a,o,s,c,l,u){Nd(t,u++,n),++i[256];for(var d=Fd(i,15),f=d.t,p=d.l,m=Fd(a,15),h=m.t,g=m.l,_=Ld(f),v=_.c,y=_.n,b=Ld(h),x=b.c,S=b.n,C=new ud(19),w=0;w<v.length;++w)++C[v[w]&31];for(var w=0;w<x.length;++w)++C[x[w]&31];for(var T=Fd(C,7),E=T.t,D=T.l,O=19;O>4&&!E[md[O-1]];--O);var k=l+5<<3,A=Rd(i,Td)+Rd(a,Ed)+o,j=Rd(i,f)+Rd(a,h)+o+14+3*O+Rd(C,E)+2*C[16]+3*C[17]+7*C[18];if(c>=0&&k<=A&&k<=j)return zd(t,u,e.subarray(c,c+l));var M,N,P,F;if(Nd(t,u,1+(j<A)),u+=2,j<A){M=wd(f,p,0),N=f,P=wd(h,g,0),F=h;var ee=wd(E,D,0);Nd(t,u,y-257),Nd(t,u+5,S-1),Nd(t,u+10,O-4),u+=14;for(var w=0;w<O;++w)Nd(t,u+3*w,E[md[w]]);u+=3*O;for(var te=[v,x],ne=0;ne<2;++ne)for(var re=te[ne],w=0;w<re.length;++w){var ie=re[w]&31;Nd(t,u,ee[ie]),u+=E[ie],ie>15&&(Nd(t,u,re[w]>>5&127),u+=re[w]>>12)}}else M=Dd,N=Td,P=Od,F=Ed;for(var w=0;w<s;++w){var ae=r[w];if(ae>255){var ie=ae>>18&31;Pd(t,u,M[ie+257]),u+=N[ie+257],ie>7&&(Nd(t,u,ae>>23&31),u+=fd[ie]);var oe=ae&31;Pd(t,u,P[oe]),u+=F[oe],oe>3&&(Pd(t,u,ae>>5&8191),u+=pd[oe])}else Pd(t,u,M[ae]),u+=N[ae]}return Pd(t,u,M[256]),u+N[256]},Vd=new dd([65540,131080,131088,131104,262176,1048704,1048832,2114560,2117632]),Hd=new ld(0),Ud=function(e,t,n,r,i,a){var o=a.z==null?e.length:a.z,s=new ld(r+o+5*(1+Math.ceil(o/7e3))+i),c=s.subarray(r,s.length-i),l=a.l,u=(a.r||0)&7,d=a.w||0;if(t){u&&(c[0]=a.r>>3);for(var f=Vd[t-1],p=f>>13,m=f&8191,h=(1<<n)-1,g=a.p||new ud(32768),_=a.h||new ud(h+1),v=Math.ceil(n/3),y=2*v,b=function(t){return(e[t]^e[t+1]<<v^e[t+2]<<y)&h},x=new dd(25e3),S=new ud(288),C=new ud(32),w=0,T=0,E=a.i||0,D=0,O=d;E+2<o;++E){var k=b(E),A=E&32767,j=_[k];if(g[A]=j,_[k]=A,d<=E){var M=o-E;if((w>7e3||D>24576)&&(M>423||!l)){u=Bd(e,c,0,x,S,C,T,D,O,E-O,u),D=w=T=0,O=E;for(var N=0;N<286;++N)S[N]=0;for(var N=0;N<30;++N)C[N]=0}var P=2,F=0,ee=m,te=A-j&32767;if(M>2&&k==b(E-te))for(var ne=Math.min(p,M)-1,re=Math.min(32767,E),ie=Math.min(258,M);te<=re&&--ee&&A!=j;){if(e[E+P]==e[E+P-te]){for(var ae=0;ae<ie&&e[E+ae]==e[E+ae-te];++ae);if(ae>P){if(P=ae,F=te,ae>ne)break;for(var oe=Math.min(te,ae-2),se=0,N=0;N<oe;++N){var ce=E-te+N&32767,le=ce-g[ce]&32767;le>se&&(se=le,j=ce)}}}A=j,j=g[A],te+=A-j&32767}if(F){x[D++]=268435456|vd[P]<<18|bd[F];var I=vd[P]&31,L=bd[F]&31;T+=fd[I]+pd[L],++S[257+I],++C[L],d=E+P,++w}else x[D++]=e[E],++S[e[E]]}}for(E=Math.max(E,d);E<o;++E)x[D++]=e[E],++S[e[E]];u=Bd(e,c,l,x,S,C,T,D,O,E-O,u),l||(a.r=u&7|c[u/8|0]<<3,u-=7,a.h=_,a.p=g,a.i=E)}else{for(var R=Math.max(o,d+l),E=d;E<R;E+=65535){var z=E+65535;z>=o&&(c[u/8|0]=l,z=o),u=zd(c,u+1,e.subarray(E,z))}a.i=o}return Ad(s,0,r+kd(u)+i)},Wd=function(){var e=1,t=0;return{p:function(n){for(var r=e,i=t,a=n.length|0,o=0;o!=a;){for(var s=Math.min(o+2655,a);o<s;++o)i+=r+=n[o];r=(r&65535)+15*(r>>16),i=(i&65535)+15*(i>>16)}e=r,t=i},d:function(){return e%=65521,t%=65521,(e&255)<<24|(e&65280)<<8|(t&255)<<8|t>>8}}},Gd=function(e,t,n,r,i){if(!i&&(i={l:1},t.dictionary)){var a=t.dictionary.subarray(-32768),o=new ld(a.length+e.length);o.set(a),o.set(e,a.length),e=o,i.w=a.length}return Ud(e,t.level==null?6:t.level,t.mem==null?i.l?Math.ceil(Math.max(8,Math.min(13,Math.log(e.length)))*1.5):20:12+t.mem,n,r,i)},Kd=function(e,t,n){for(;n;++t)e[t]=n,n>>>=8},qd=function(e,t){var n=t.level,r=n==0?0:n<6?1:n==9?3:2;if(e[0]=120,e[1]=r<<6|(t.dictionary&&32),e[1]|=31-(e[0]<<8|e[1])%31,t.dictionary){var i=Wd();i.p(t.dictionary),Kd(e,2,i.d())}},Jd=function(){function e(e,t){if(typeof e=="function"&&(t=e,e={}),this.ondata=t,this.o=e||{},this.s={l:0,z:0},this.b=new ld(98304),this.o.dictionary){var n=this.o.dictionary.subarray(-32768);this.b.set(n),this.s.z=this.s.w=n.length}}return e.prototype.p=function(e,t){this.ondata(Gd(e,this.o,0,0,this.s),t)},e.prototype.push=function(e,t){this.ondata||Md(5),this.s.l&&Md(4);var n=e.length+this.s.z;if(n>this.b.length){if(n>2*this.b.length-32768){var r=new ld(n&-32768);r.set(this.b.subarray(0,this.s.z)),this.b=r}var i=this.b.length-this.s.z;this.b.set(e.subarray(0,i),this.s.z),this.s.z=this.b.length,this.p(this.b,!1),this.b.set(this.b.subarray(-32768)),this.b.set(e.subarray(i),32768),this.s.z=e.length-i+32768,this.s.i=32766,this.s.w=32768}else this.b.set(e,this.s.z),this.s.z+=e.length;this.s.l=t&1,(this.s.z>this.s.w+8191||t)&&(this.p(this.b,t||!1),this.s.w=this.s.i,this.s.i-=2),t&&(this.s=this.o={l:1},this.b=Hd)},e.prototype.flush=function(e){if(this.ondata||Md(5),this.s.l&&Md(4),this.p(this.b,!1),this.s.w=this.s.i,this.s.i-=2,e){var t=new ld(6);t[0]=this.s.r>>3;var n=zd(t,(this.s.r&7)+1,Hd);this.s.r=0,this.ondata(t.subarray(0,n>>3),!1)}},e}(),Yd=function(){function e(e,t){this.c=Wd(),this.v=1,Jd.call(this,e,t)}return e.prototype.push=function(e,t){this.c.p(e),Jd.prototype.push.call(this,e,t)},e.prototype.p=function(e,t){var n=Gd(e,this.o,this.v&&(this.o.dictionary?6:2),t&&4,this.s);this.v&&=(qd(n,this.o),0),t&&Kd(n,n.length-4,this.c.d()),this.ondata(n,t)},e.prototype.flush=function(e){Jd.prototype.flush.call(this,e)},e}();function Xd(e,t){t||={};var n=Wd();n.p(e);var r=Gd(e,t,t.dictionary?6:2,4);return qd(r,t),Kd(r,r.length-4,n.d()),r}var Zd=typeof TextDecoder<"u"&&new TextDecoder;try{Zd.decode(Hd,{stream:!0})}catch{}var Qd=1048576,$d;function ef(e){if(!$d){$d=new Uint32Array(256);for(let e=0;e<256;e++){let t=e;for(let e=0;e<8;e++)t=t&1?0xedb88320^t>>>1:t>>>1;$d[e]=t>>>0}}let t=0xffffffff;for(let n of e)for(let e=0;e<n.length;){let r=Math.min(n.length,e+Qd);for(v(r-e);e<r;e++)t=$d[(t^n[e])&255]^t>>>8}return(t^0xffffffff)>>>0}function tf(e){if(e.length<=Qd)return Xd(e,{level:1});let t=[],n=new Yd({level:1},e=>t.push(e));for(let t=0;t<e.length;t+=Qd){let r=e.subarray(t,t+Qd);v(r.length),n.push(r,t+Qd>=e.length)}let r=new Uint8Array(t.reduce((e,t)=>e+t.length,0)),i=0;for(let e of t)r.set(e,i),i+=e.length;return r}function nf(e,t,n,r){let i=new Uint8Array((t*4+1)*n);for(let r=0;r<n;r++)v(t*4),i.set(e.subarray(r*t*4,(r+1)*t*4),r*(t*4+1)+1);let a=new Uint8Array(13),o=new DataView(a.buffer);o.setUint32(0,t),o.setUint32(4,n),a.set([8,6,0,0,0],8);let s;if(r){let e=Xd(r);s=new Uint8Array(5+e.length),s.set([105,99,99,0,0]),s.set(e,5)}let c=[["IHDR",a],...s?[["iCCP",s]]:[],["IDAT",tf(i)],["IEND",new Uint8Array]],l=c.reduce((e,[,t])=>e+12+t.length,8),u=new Uint8Array(l),d=new DataView(u.buffer);u.set([137,80,78,71,13,10,26,10]);let f=8;for(let[e,t]of c){let n=Uint8Array.from(e,e=>e.charCodeAt(0));d.setUint32(f,t.length),u.set(n,f+4),u.set(t,f+8),d.setUint32(f+8+t.length,ef([n,t])),f+=12+t.length}return u}function rf(e){let t="",n=!1;for(let r of e)r<=" "?n=t!=="":(t+=(n?" ":"")+r,n=!1);return t}var af=1e6,of=1e-6;function sf(e){let t=[],n="",r=!0;for(let i of e+" ")if(i!==","&&i>" ")n+=i;else{if(n){if(!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(n)||Number(n)>af)return;t.push(n),n="",r=!1}if(i===","){if(r)return;r=!0}}return r?void 0:t}function cf(e,t){let n=0,r=0,i=0,a=0,o=0,s=0,c=0,l=0,u="",d=!1,f="",p=0,m=0,h=()=>e.charAt(n)>="0"&&e.charAt(n)<="9",g=()=>{for(;n<e.length&&` ,	
\r\f`.includes(e.charAt(n));)n++},_=()=>{g();let t=n;(e.charAt(n)==="-"||e.charAt(n)==="+")&&n++;let r=0;for(;h();n++)r++;if(e.charAt(n)===".")for(n++;h();n++)r++;return r?Number(e.slice(t,n)):NaN},v=(e,t)=>{let n=Math.abs(r)+Math.abs(i)+Math.abs(e)+Math.abs(t);s+=Math.abs(e-r)+Math.abs(t-i)+of*n,d||=Math.abs(e)>af||Math.abs(t)>af,l++,r=e,i=t};for(g();n<e.length;g()){if(/[a-z]/i.test(e.charAt(n)))u=e.charAt(n++);else if(u===""||u==="z"||u==="Z")return;let h=u>="a",y=h?r:0,b=h?i:0,x=u.toUpperCase();if(t&&"STA".includes(x))return;let S=f;if(f="",x==="Z")c++,v(a,o);else if(x==="M")c++,r=a=y+_(),i=o=b+_(),u=h?"l":"L";else if(x==="H")v(y+_(),i);else if(x==="V")v(r,b+_());else if("LTQSC".includes(x)){if(f=x==="L"?"":x==="C"||x==="S"?"C":"Q",x==="S"||x==="T"){let e=S===f;v(e?2*r-p:r,e?2*i-m:i)}for(let e="LTQSC".indexOf(x)>>1;e>=0;e--)[p,m]=[r,i],v(y+_(),b+_())}else if(x==="A"){let t=Math.abs(_()),a=Math.abs(_()),[o,c]=[Math.max(t,a),Math.min(t,a)];d||=Number.isNaN(_());for(let t=0;t<2;t++)g(),d||=!"01".includes(e.charAt(n++)||"x");let[u,f]=[r,i];v(y+_(),b+_());let p=Math.abs(r-u)+Math.abs(i-f),m=c>0?Math.max(o,p/2*o/c):0;s+=7*m,l+=3,d||=m>af}else return;if(d||=Math.abs(r)>af||Math.abs(i)>af,d||!Number.isFinite(s+r+i))return}return{length:s,pieces:c,corners:l+c}}function lf(e,t,n,r){return Math.hypot((e+r)/2,(t-n)/2)+Math.hypot((e-r)/2,(t+n)/2)}var uf=1e-6;function df(e){return e.split(",").flatMap(e=>rf(e).split(" "))}function ff(e){let t=/^[ \t\n\r]*(translate|rotate|scale|matrix)\(([-+\d.eE, \t\n\r]*)\)[ \t\n\r]*(,?)/,n=1,r=e,i="";for(let e=t.exec(r);e;e=t.exec(r)){let t=df(e[2]??""),a=t.map(e=>pf(e,!0));if(!{translate:[1,2],rotate:[1,3],scale:[1,2],matrix:[6]}[e[1]].includes(a.length)||a.some(Number.isNaN))return NaN;let o=a.slice(0,4).some(e=>e>0&&e<uf),[s=0,c=0,l=0,u=0]=t.map((e,t)=>(a[t]??0)<uf?0:Number(e));n*=e[1]==="scale"?Math.max(...a.map(e=>e>0?Math.max(e,uf):0)):e[1]==="matrix"?lf(s,c,l,u)+(o?4*uf:0):1,r=r.slice(e[0].length),i=e[3]??""}return i===""&&/^[ \t\n\r]*$/.test(r)?n:NaN}function pf(e,t=!1){let n=rf(e);if(n.length>24)return NaN;let r=t?/[eE]([-+]?\d{1,3})$/.exec(n):null;if(Number(r?.[1])>38)return NaN;let i=r?n.slice(0,r.index):n,a=/^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(i)?Math.abs(Number(n)):NaN;return a<=af?a:NaN}function mf(e,t=!1){let n=t=>pf(e.attrs[t]??"0");if(e.name==="path")return cf(e.attrs.d??"",t);if(e.name==="polyline"||e.name==="polygon")return cf("M"+(e.attrs.points??"0 0")+"Z",t);let[r,i]=e.name==="line"?[n("x1")+n("x2")+n("y1")+n("y2"),0]:e.name==="rect"?[2*(n("width")+n("height")),n("x")+n("y")]:e.name==="circle"?[7*n("r"),n("cx")+n("cy")]:e.name==="ellipse"?[7*Math.max(n("rx"),n("ry")),n("cx")+n("cy")]:[NaN,NaN],a=r+16*of*(i+r),o=e.name==="rect"&&(e.attrs.rx??e.attrs.ry)===void 0,s=e.name==="line"?2:o?4:8;return Number.isFinite(a)?{length:a,pieces:1,corners:s}:void 0}var hf=class extends id{invertedAt;finish(e,t,n,r){return this.partly||=this.invertedAt!==void 0,super.finish(e,t,n,r)}decoders=new Map;characters(e,t){let n=this.dc.font,r=ma(n.face),i=/^mt extra$/i.test(n.face);if(r||i||n.charset===2){let n="";for(let a=0;a<e.length;a+=t?2:1){let o=e[a]|(t?e[a+1]<<8:0);o>=61440&&o<=61695&&(o-=61440);let s=o===32||this.forgiving&&o>255&&o<57344?String.fromCharCode(o):i?od[String.fromCharCode(o)]:r?ha(r,o):void 0;if(s===void 0)return;n+=s}return n}if(t){let t=new TextDecoder("utf-16le",{ignoreBOM:!0}).decode(e);return/[\ue000-\uf8ff]/.test(t)?void 0:t}let a=this.decoders.get(n.charset);if(a===void 0){let e=ad[n.charset];try{a=e?new TextDecoder(e):null}catch{a=null}this.decoders.set(n.charset,a)}return a?a.decode(e):e.some(e=>e>126)?void 0:new TextDecoder().decode(e)}text(e){let t=this.dc;if(this.bracket)return this.refuse("unsupported");if(e.opaque&&e.box){let n=this.rectPath(...e.box);this.follow(n),this.emit('<path d="'+n+'" fill="'+t.bkColor+'"/>',this.share(Bu(n)))}let n=e.bytes.length/(e.wide?2:1);if(!n||!this.charge(n))return;let r=e.glyphIndices?void 0:this.characters(e.bytes,e.wide),i=t.font;if(r===void 0||!i.height)return this.refuse("unsupported");let a=!!(t.textAlign&1),o=a?t.x:e.x,s=a?t.y:e.y;this.matrix();let c=Math.abs(this.pageY),l=Math.abs(this.pageX/this.pageY),u=t.world,d=e=>Math.abs(e)<1e7?Math.round(e*1e6)/1e6:q(e),[f=0,p=0,m=0,h=0]=u.slice(0,4).map(e=>d(e*c)),g="matrix("+[f,p,m,h].join(" ")+" "+this.P(o,s)+")"+(i.escapement?" rotate("+q(-i.escapement/10)+")":""),_=Math.abs(i.height)*(i.height>0?.87:1),y=e.advances&&r.length===n?e.advances:void 0,b=e.pairs?2:1,x=(e,t)=>{let r=0;for(let i=0;y&&i<n&&(i>0&&!(i&65535)&&v(65536),t?.(r,i)!==!1);i++)r+=e?-y(i*b+1):y(i*b)*l;return r},S=y?x(0):r.length*_*.5,C=!1;e.pairs&&x(1,e=>(C=e!==0,!C));let w=t.textAlign&6,T=w===6?-S/2:w===2?-S:0,E=t.textAlign&24,D=E===24?0:E===8?-_*.22:_*.9,O=(e,t,n=0)=>{let r=[],i=!0;return x(e,(e,a)=>{if(i=!!(a&65535)||this.room(n)){let i=String(q(e+t));r.push(i),n+=i.length+1}return i}),i?r.join(" "):void 0},k=y?O(0,T):"0",A=k!==void 0&&C?O(1,D,k.length):String(q(D));if(k===void 0||A===void 0)return;let j="";t.bkMode!==1&&!e.opaque&&(j+='<rect x="'+q(T)+'" y="'+q(D-_*.9)+'" width="'+q(S)+'" height="'+q(_*1.12)+'" fill="'+t.bkColor+'"/>');let M=ma(i.face)||i.charset===2?"":i.face.replace(/[^a-zA-Z0-9 _-]/g,"").slice(0,40),N=/times|roman|serif|georgia|cambria|garamond|mt extra|symbol/i.test(i.face),P=(i.underline?" underline":"")+(i.strikeOut?" line-through":"");j+='<text x="'+k+'" y="'+A+'" font-size="'+q(_)+'" fill="'+t.textColor+'"'+(y||!w?"":' text-anchor="'+(w===6?"middle":"end")+'"')+' font-family="'+(M?"'"+M+"', ":"")+(N?"serif":"sans-serif")+'"'+(i.weight>=600?' font-weight="700"':"")+(i.italic?' font-style="italic"':"")+(P?' text-decoration="'+P.trim()+'"':"")+' xml:space="preserve">'+sd(r)+"</text>";let F=t.clip;e.clipped&&e.box&&this.intersectClipRect(...e.box);let ee=j.startsWith("<rect")?Math.abs(S)*_*1.12:0,te=Math.abs(f*h-p*m);ee&&(this.run[2]+=2*(Math.abs(S)+_*1.12)*lf(f,p,m,h)/this.extent),this.emit('<g transform="'+g+'">'+j+"</g>",this.share(r.length*_*_*te)+this.share(ee*te),ee?2:1,ee?8:4),t.clip=F,a&&(t.x+=S/l)}patBlt(e,t,n,r,i){if(e===0xaa0029)return;let{kind:a,color:o}=this.dc.brush;if(e===5898313&&a==="solid"&&this.forgiving){let e=[o,t,n,r,i].join();this.partly||=this.invertedAt!==void 0&&this.invertedAt!==e,this.invertedAt=this.invertedAt===e?void 0:e,this.inverted=this.invertedAt&&o;return}let s;if(e===66)s="#000000";else if(e===0xff0062)s="#ffffff";else if(e!==0xf00021)return this.refuse("unsupported");let c=this.rectPath(t,n,t+r,n+i);e===0xf00021&&(s=this.brushPaint(this.dc.brush.color,c)),s&&(this.follow(c),this.emit('<path d="'+c+'" fill="'+s+'"/>',this.share(Bu(c))))}bitmap(e,t,n,r,i,a){if(e===0xaa0029||e===66||e===0xff0062||e===0xf00021)return this.patBlt(e,...r);let o=r.join();this.pending&&this.pending.place!==o&&this.dropPending();let s=this.pending;this.pending=void 0;let c=e===0xee0086||e===6684742;if(e===6684742&&!s){this.pending={stage:"xor",place:o};return}if(e===0xcc0020?s:e===8913094?s?.stage==="mask":!(c&&(s?s.stage==="mask":e===0xee0086)))return this.refuse("unsupported");let l=ed(t,n,this.budgets);if(typeof l=="string")return this.refuse(l);if(i&&(i[2]<0||i[3]<0))return this.refuse("unsupported");let u=i?td(l,i,a):{bitmap:l,kept:[0,0,1,1]};if(!u)return;let d=u.bitmap,f=s?.stage==="hole";if(e===8913094?!f:e===0xee0086&&!s){let t=e===8913094?"mask":"hole";this.pending={stage:t,place:o,mask:d};return}let p=s?.mask;if(p){if(p.w!==d.w||p.h!==d.h)return this.refuse("unsupported");for(let e=0;e<d.rgba.length;e+=4){e>0&&!(e&262143)&&v(65536);let t=p.rgba[e]+p.rgba[e+1]+p.rgba[e+2];if(t===(f?765:0))continue;if(f){let[n,r,i]=d.rgba.subarray(e,e+3);if(t!==0||(n&r&i)!==255)return this.refuse("unsupported");d.rgba[e+3]=0;continue}let n=d.rgba[e]|d.rgba[e+1]|d.rgba[e+2];if(t!==765||n)return this.refuse("unsupported");d.rgba[e+3]=0}}this.image(d,r,u.kept,"")}alphaBlend(e,t,n,r,i,a){let o=this.sourcePart(e,t,r,a);o&&this.image(o.bitmap,n,o.kept,i<255?' opacity="'+q(i/255)+'"':"")}transparentBlt(e,t,n,r,i){let a=this.sourcePart(e,t,r,!1);if(!a)return;let o=a.bitmap.rgba;for(let e=0;e<o.length;e+=4)e>0&&!(e&262143)&&v(65536),o[e]===i[0]&&o[e+1]===i[1]&&o[e+2]===i[2]&&(o[e+3]=0);this.image(a.bitmap,n,a.kept,"")}sourcePart(e,t,n,r){let i=ed(e,t,this.budgets,r);if(typeof i=="string"||n[2]<0||n[3]<0)this.refuse(typeof i=="string"?i:"unsupported");else return td(i,n,!1)}image(e,t,n,r){let i=t[0]+t[2]*n[0],a=t[1]+t[3]*n[1],o=t[2]*n[2],s=t[3]*n[3],c=this.X(i,a),l=this.Y(i,a),u=[this.X(i+o,a)-c,this.Y(i+o,a)-l,this.X(i,a+s)-c,this.Y(i,a+s)-l],d=Math.abs(u[0]*u[3]-u[1]*u[2]);this.chargeShaded(d)&&(this.run[2]+=2*(Math.hypot(u[0],u[1])+Math.hypot(u[2],u[3]))/this.extent,this.emit('<image width="1" height="1" preserveAspectRatio="none" transform="matrix('+u.map(q).join(" ")+" "+c+" "+l+')"'+r+' href="data:image/png;base64,',this.share(d))&&this.raw(Su(nf(e.rgba,e.w,e.h))+'"/>'))}},gf=1e3,_f=4,vf=4096,yf=[32,40,48,56,64,80,96,112,128,160,192,224,256,320],bf=[8,16,24,32,40,48,56,64,80,96,112,128,144,160];function xf(e,t){if(e.length<13)return;let n=e=>e&128?3<<(e&7)+1:0,r=t=>{let n=t;for(;n<e.length&&e[n]!==0;)n+=1+e[n];return n+1},i=t.getUint16(6,!0),a=t.getUint16(8,!0),o=0,s=13+n(e[10]);for(;s<e.length&&e[s]!==59;)if(e[s]===33)s=r(s+2);else if(e[s]===44&&s+10<=e.length){if(t.getUint16(s+1,!0)+t.getUint16(s+5,!0)>i||t.getUint16(s+3,!0)+t.getUint16(s+7,!0)>a)return;o++,s=r(s+10+n(e[s+9])+1)}else return;return o?i*a:void 0}function Sf(e,t){let[n,r,i]=[e[t]??0,e[t+1]??0,e[t+2]??0],a=r>>3&3,o=r>>1&3,s=i>>4,c=i>>2&3;if(n!==255||(r&224)!=224||a===1||o===0||s===15||c===3)return;if(o!==1||s===0)return 0;let l=a===3,u=(l?yf:bf)[s-1],d=[44100,48e3,32e3][c]>>(l?0:a===2?1:2);return Math.floor((l?144:72)*u*1e3/d)+(i>>1&1)}function Cf(e){let t=t=>e[t]??-1;if(t(0)===137&&t(1)===80)return"image/png";if(t(0)===255&&t(1)===216)return"image/jpeg";if(t(0)===71&&t(1)===73&&t(2)===70)return"image/gif";if(t(0)===66&&t(1)===77)return"image/bmp";if(t(0)===215&&t(1)===205&&t(2)===198&&t(3)===154)return"image/x-wmf";if(t(0)===1&&t(1)===0&&t(40)===32&&t(41)===69&&t(42)===77&&t(43)===70)return"image/x-emf";if(t(0)===73&&t(1)===73&&t(2)===42&&t(3)===0||t(0)===77&&t(1)===77&&t(2)===0&&t(3)===42)return"image/tiff";if(t(8)===87&&t(9)===69&&t(10)===66&&t(11)===80)return"image/webp";let n=e=>String.fromCharCode(t(e),t(e+1),t(e+2),t(e+3)),r=0;for(let e=0;e<_f;e++){let e=(t(r)<<24|t(r+1)<<16|t(r+2)<<8|t(r+3))>>>0;if(n(r+4)!=="free"&&n(r+4)!=="skip"||e<8)break;r+=e}if(n(r+4)==="ftyp")return n(r+8)==="M4A "||n(r+8)==="M4B "?"audio/mp4":n(r+8)==="qt  "?"video/quicktime":"video/mp4";if(["moov","mdat","wide"].includes(n(r+4)))return"video/quicktime";if(n(0)==="RIFF"&&n(8)==="WAVE")return"audio/wav";if(n(0).startsWith("ID3")||Sf(e,0)!==void 0)return"audio/mpeg";if(t(0)===26&&t(1)===69&&t(2)===223&&t(3)===163)return"video/webm";if(t(0)===0&&t(1)===1&&t(2)===0&&t(3)===0)return"font/ttf";if(t(0)===79&&t(1)===84&&t(2)===84&&t(3)===79)return"font/otf";if(t(0)===119&&t(1)===79&&t(2)===70)return t(3)===50?"font/woff2":"font/woff";let i=new TextDecoder().decode(e.slice(0,1024)).trimStart();if(i.startsWith("<svg")||i.startsWith("<?xml")&&/<svg[\s>]/.test(i))return"image/svg+xml";for(let t=1;t<Math.min(e.length,vf);t++){let n=e[t]===255?Sf(e,t):void 0;if(n&&Sf(e,t+n)!==void 0)return"audio/mpeg"}}function wf(e,t){if(e==="image/gif")return xf(t,new DataView(t.buffer,t.byteOffset,t.byteLength));let n=Tf(e,t);return n&&n.w*n.h}function Tf(e,t){let n=new DataView(t.buffer,t.byteOffset,t.byteLength);if(e==="image/png"&&t.length>=24)return{w:n.getUint32(16),h:n.getUint32(20)};if(e==="image/gif"&&t.length>=10)return{w:n.getUint16(6,!0),h:n.getUint16(8,!0)};if(e==="image/bmp"&&t.length>=26)return{w:Math.abs(n.getInt32(18,!0)),h:Math.abs(n.getInt32(22,!0))};if(e==="image/webp"&&t.length>=30){let e=String.fromCharCode(...t.subarray(12,16));if(e==="VP8 ")return{w:n.getUint16(26,!0)&16383,h:n.getUint16(28,!0)&16383};if(e==="VP8L"){let e=n.getUint32(21,!0);return{w:(e&16383)+1,h:(e>>>14&16383)+1}}if(e==="VP8X"){let e=e=>n.getUint16(e,!0)|t[e+2]<<16;return{w:e(24)+1,h:e(27)+1}}}if(e==="image/jpeg"){let e=2;for(let r=0;r<gf&&t[e]===255;r++){for(;t[e+1]===255;)e++;let r=t[e+1];if(e+9>t.length||r<192||r>=208&&r<=218||n.getUint16(e+2)<2)return;if(r>=192&&r<=207&&r!==196&&r!==200&&r!==204)return{w:n.getUint16(e+7),h:n.getUint16(e+5)};e+=2+n.getUint16(e+2)}}}var Ef=[1,0,0,1,0,0],[Df,Of,kf,Af]=[32768,16384,8192,2048],[jf,Mf]=[4096,1],[Nf,Pf,Ff,If,Lf,Rf]=[2,1e6,32,64,4096,16],zf=[0,0,0,1/72,1,1/300,1/25.4],Bf=[void 0,[3,1],[1,1],[3,1,1,1],[3,1,1,1,1,1]],Vf=[5,10,20,25,30,40,50,60,70,75,80,90,25,25,50,50,37.5,37.5,25,25,50,50,50,50,12.5,12.5,12.5,12.5,12.5,12.5,28,28,20,34,37.5,50,7,11,12.5,23,75,59,36,50,50,25,39],[Hf,Uf,Wf]=[.905,1.15,12e6],Gf=new Set([16386,16387,16413,16414,16415,16416,16417,16418,16419,16420,16440]),Kf=class extends Error{},qf=class e{at=0;bytes;pay;view;constructor(e,t){this.bytes=e,this.pay=t,this.view=new DataView(e.buffer,e.byteOffset,e.byteLength)}step(e){return this.at+=e,this.at-e}u8=()=>this.view.getUint8(this.step(1));u16=()=>this.view.getUint16(this.step(2),!0);i16=()=>this.view.getInt16(this.step(2),!0);u32=()=>this.view.getUint32(this.step(4),!0);f32=()=>{let e=this.view.getFloat32(this.step(4),!0);if(!Number.isFinite(e))throw RangeError("not a number");return e};take(e){if(this.at+e>this.bytes.length)throw RangeError("past the record");return this.bytes.subarray(this.step(e),this.at)}list(e,t){if(e>this.bytes.length-this.at)throw RangeError("past the record");return this.pay(e*4),Array.from({length:e},t)}matrix=()=>this.list(6,this.f32);rect=(e=!1)=>this.list(4,e?this.i16:this.f32);argb=()=>{let[e,t,n,r]=this.take(4);return[n,t,e,r/255]};short(){let e=this.u8();return e&128?((e&127)<<8|this.u8())<<17>>17:e<<25>>25}points(e,t){let[n,r]=[0,0],i=t&Of?this.i16:this.f32;return this.list(e,()=>t&Af?[n+=this.short(),r+=this.short()]:[i(),i()])}path(){this.u32();let[e,t]=[this.u32(),this.u32()],n=this.points(e,t);if(!(t&4096))return{points:n,types:this.take(e),winding:(t&kf)!==0};let r=new Uint8Array(e);for(let t=0;t<e;){let[e,n]=[Math.max(1,this.u8()&63),this.u8()];r.fill(n,t,t+=e)}return{points:n,types:r,winding:(t&kf)!==0}}cap(){if(this.u32(),this.u32()===1){let[e,t,n,r]=[this.f32(),this.f32(),this.f32(),this.u32()!==0];return{path:Qf([[-e/2,-t],[0,0],[e/2,-t],[0,n-t]].slice(0,r?4:3),r),filled:r,inset:r?t-n:0}}let[e,,t]=[this.u32(),this.u32(),this.f32()];return this.take(36),e&3?{path:this.sized().path(),filled:!!(e&1),inset:t}:void 0}sized=()=>new e(this.take(this.u32()),this.pay)},Jf=([e,t,n,r])=>"rgba("+[e,t,n].map(e=>Math.round(e)).join()+","+q(r)+")",Yf=(e,t,n)=>e.map((e,r)=>e+(t[r]-e)*n),Xf=e=>({kind:e[3]?"solid":"null",color:Jf(e)}),Zf=([e,t,n,r])=>[[e,t],[e+n,t],[e+n,t+r],[e,t+r]],Qf=(e,t=!0)=>({points:e,types:Uint8Array.from(e,(n,r)=>r===0?0:t&&r===e.length-1?129:1),winding:!1}),$f=e=>e.map(e=>Math.abs(e)<1e7?Math.round(e*1e6)/1e6:q(e)).join(" ");function ep(e,t,n){let r=t=>e[n?(t+e.length)%e.length:Math.max(0,Math.min(t,e.length-1))],i=(e,n)=>[0,1].map(i=>r(e)[i]+n*t*(r(e+1)[i]-r(e-1)[i])/3),a=[r(0),...e.slice(+!n).flatMap((e,t)=>[i(t,1),i(t+1,-1),r(t+1)])];return{points:a,types:Uint8Array.from(a,(e,t)=>t===0?0:n&&t===a.length-1?131:3),winding:!1}}function tp({points:e,types:t},n,r,i){let a=i?e.length-1:0,o=t=>t[0]!==e[a][0]||t[1]!==e[a][1],[s,c]=[e[a],i?e.findLast(o):e.find(o)];if(!s||!c||t[e.length-1]&128)return[];let l=Math.hypot(s[0]-c[0],s[1]-c[1]),[u,d]=[(s[0]-c[0])/l*r,(s[1]-c[1])/l*r],f=([e,t])=>[s[0]+e*d+t*u,s[1]-e*u+t*d],p=f([0,-Math.min(n.inset,l/(r||1))]);return[{...n,path:{...n.path,points:n.path.points.map(f)},at:a,stop:p}]}var np=class extends hf{handedOver=!1;inner;dpi=[96,96];slots=[];state={world:Ef,base:Ef,unit:2,scale:1,clip:void 0,meta:void 0};saved=new Map;pieces;pay=e=>{if(!this.charge(e))throw new Kf};play(e){let t=this.dc,n=new qf(e,this.pay);for(;n.at+12<=e.length&&this.record();){let[r,i,a]=[n.u16(),n.u16(),n.u32()];if(a<12||n.at+a-8>e.length){this.refuse("unsupported");break}let o=new qf(n.take(a-8).subarray(4),this.pay),{clip:s,meta:c}=this.state;this.dc={...t,mapMode:1,winX:0,winY:0,viewX:0,viewY:0,world:this.toDevice(),rop2:13,bkMode:1,clip:s,meta:c},this.remap(),this.handedOver=r===16388;try{this.one(r,i,o)}catch(e){if(!(e instanceof RangeError||e instanceof Kf))throw e;this.refuse("unsupported")}}this.dc=this.handedOver?{...t,clip:this.state.clip,meta:this.state.clip}:t,this.remap()}pixels(e,t=0){return zf[e]?zf[e]*this.dpi[t]:1}toDevice(){let{world:e,base:t,unit:n,scale:r}=this.state;return Tu(Tu(e,[r*this.pixels(n),0,0,r*this.pixels(n,1),0,0]),t)}sized(e,t){return t===0?e:e*this.pixels(t)/this.pixels(this.state.unit)}slot(e,t){let n=this.slots[e]?.[t];if(n===void 0)throw new Kf;return n}one(e,t,n){let r=t&255,i=()=>{let e=t&Df?n.argb():void 0;return e?()=>Xf(e):this.slot(n.u32(),"paint")},a=e=>{this.state.world=t&kf?Tu(this.state.world,e):Tu(e,this.state.world)},o=(e=1)=>{let r=n.u32();if(r<e)throw new Kf;return n.points(r,t)},s=()=>n.list(n.u32(),()=>Qf(Zf(n.rect((t&Of)!==0)))),c=e=>{let[r,i]=e?[n.f32(),Math.max(-360,Math.min(360,n.f32()))]:[0,360],[a,o,s,c]=n.rect((t&Of)!==0),l=e=>Math.atan2(Math.sin(e*Math.PI/180)*s,Math.cos(e*Math.PI/180)*c),u=l(r),d=(l(r+i)-u+4*Math.PI)%(2*Math.PI),f=Math.abs(i)===360?i*Math.PI/180:i<0&&d>0?d-2*Math.PI:d,[p,m]=[a+s/2,o+c/2],h="M"+this.P(p+s/2*Math.cos(u),m+c/2*Math.sin(u))+" "+this.curves(p,m,s/2,c/2,u,f);return e==="arc"?h.trimEnd():h+(e?"L"+this.P(p,m)+" Z":"Z")};switch(e){case 16385:n.take(8),this.dpi=[n.u32()||96,n.u32()||96];return;case 16388:return;case 16392:return this.object(t,n);case 16393:{let e=n.u32();this.partly||=e>>>24>0;return}case 16394:{let e=i();return s().forEach(t=>this.fill(this.outline(t),e))}case 16395:return s().forEach(e=>this.stroke(e,r));case 16396:{let e=i();return this.fill(this.outline(Qf(o())),e)}case 16397:return this.stroke(Qf(o(),(t&kf)!==0),r);case 16398:case 16400:{let t=i();return this.fill(c(e===16400?"pie":void 0),t)}case 16399:return this.stroke(c(),r);case 16401:case 16402:return this.stroke(c(e===16401?"pie":"arc"),r);case 16403:{let e=i();return this.narrow(this.slot(r,"region")),this.fill(zu,e)}case 16404:{let e=this.slot(r,"path");return this.fill(this.outline(e),i(),e.winding)}case 16405:return this.stroke(this.slot(r,"path"),n.u32());case 16406:{let[e,r]=[i(),n.f32()];return this.fill(this.outline(ep(o(),r,!0)),e,(t&kf)!==0)}case 16407:{let e=n.f32();return this.stroke(ep(o(),e,!0),r)}case 16408:{let[e,t,i]=[n.f32(),n.u32(),n.u32()],a=ep(o(),e,!1),s=a.points.slice(3*t,3*(t+i)+1);return this.stroke({...a,points:s},r)}case 16409:{let e=o();return this.stroke({points:e,types:Uint8Array.from(e,(e,t)=>t?3:0),winding:!1},r)}case 16410:case 16411:{this.partly||=e===16411&&(t&kf)!==0,n.take(8);let i=n.rect(),[a,s,,c]=e===16410?Zf(n.rect((t&Of)!==0)):[];return this.place(this.slot(r,"picture"),i,a?[a,s,c]:o(3))}case 16412:return this.string(this.slot(r,"font"),i(),n);case 16438:return this.glyphs(this.slot(r,"font"),i(),n);case 16421:case 16423:case 16424:{let[t,r]=e===16423?[n.rect(),n.rect()]:[];if(this.saved.size>=Lf)return this.refuse("too large");if(this.saved.set(n.u32(),{...this.state}),e!==16421){let[e,n]=t&&r?[t[2]/r[2],t[3]/r[3]]:[1,1],i=t&&r?[e,0,0,n,t[0]-r[0]*e,t[1]-r[1]*n]:Ef,{clip:a}=this.state;this.state={world:Ef,base:Tu(i,this.toDevice()),unit:2,scale:1,clip:a,meta:a}}return}case 16422:case 16425:{let e=n.u32();this.state=this.saved.get(e)??this.state,this.saved.delete(e);return}case 16426:this.state.world=n.matrix();return;case 16427:this.state.world=Ef;return;case 16428:return a(n.matrix());case 16429:return a([1,0,0,1,n.f32(),n.f32()]);case 16430:return a([n.f32(),0,0,n.f32(),0,0]);case 16431:{let e=n.f32()*Math.PI/180;return a([Math.cos(e),Math.sin(e),-Math.sin(e),Math.cos(e),0,0])}case 16432:[this.state.unit,this.state.scale]=[r,n.f32()];return;case 16433:this.state.clip=this.state.meta;return;case 16434:case 16435:case 16436:{let i=t>>8&15,a=e===16436?this.slot(r,"region"):{path:e===16435?this.slot(r,"path"):Qf(Zf(n.rect()))};if(i===0)this.resetClip();else if(i!==1&&i!==4)throw new Kf;this.narrow(a,i===4),this.state.clip=this.dc.clip;return}default:if(!Gf.has(e))throw new Kf}}outline({points:e,types:t}){if(!this.room(e.length*4)||!this.charge(e.length*4))return"";let n=[];for(let r=0;r<e.length;r++){let i=r===0?0:t[r]&7,a=i===3&&r+2<e.length,o=e.slice(r,a?(r+=2)+1:r+1).map(e=>this.P(...e));n.push((a?"C":i?"L":"M")+o.join(" ")+(t[r]&128?" Z":""))}return n.join(" ")}fill(e,t,n=!1){this.dc.brush=t(e),this.dc.polyFill=n?Nf:1,e&&this.paint(e,!0,!1)}stroke(e,t){let{paint:n,width:r,unit:i,look:a,miter:o,ends:s}=this.slot(t,"pen"),c=this.sized(r,i),l=typeof e=="string"?[]:s.flatMap((t,n)=>t?tp(e,t,c,n===1):[]),u=typeof e=="string"?e:this.outline((e=>({...e,points:e.points.map((e,t)=>l.find(e=>e.at===t)?.stop??e)}))(e)),{kind:d,color:f}=n(u);this.dc.pen={...a,kind:d==="null"?d:a.dashes?"dash":"solid",color:f,width:c,cosmetic:!1},this.dc.miterLimit=o,u&&this.paint(u,!1,!0),this.dc.pen={...this.dc.pen,kind:d==="null"?d:"solid"},this.dc.brush={kind:d==="null"?d:"solid",color:f};for(let{path:e,filled:t}of l)this.paint(this.outline(e),t,!t)}narrow(e,t=!1){if(this.pay(1),"both"in e&&!t&&(e.both===1||e.both>=4)){let[t,n]=e.both===5?[e.parts[1],e.parts[0]]:e.parts;return this.narrow(t),this.narrow(n,e.both!==1)}if("all"in e&&e.all!==t)return;let n=e=>{if(this.pay(zu.length),"both"in e&&e.both!==2)throw new Kf;return"both"in e?e.parts.map(n).join(" "):"path"in e?this.outline(e.path):e.all?zu:""},r=(t?zu:"")+n(e);this.setClip(r||"M0 0",t||"path"in e&&!e.path.winding,!0)}region(e,t=0){let n=e.u32();if(this.pay(4),t>Ff)throw new Kf;if(n>=1&&n<=5)return{both:n,parts:[this.region(e,t+1),this.region(e,t+1)]};if(n===268435457)return{path:e.sized().path()};let r=n===268435456?e.rect():void 0;return r&&Math.min(r[2],r[3])<Pf?{path:Qf(Zf(r))}:{all:n!==268435458}}object(e,t){let n=e&255;if(e&32768||this.pieces?.flags===e){let n=e&32768?t.u32():0;this.pieces?.flags!==(e&32767)&&(this.pay(n/8),this.pieces={flags:e&32767,whole:new Uint8Array(n),filled:0});let{whole:r,filled:i}=this.pieces,a=t.bytes.subarray(t.at,t.at+r.length-i);if(r.set(a,i),this.pieces.filled+=a.length,this.pieces.filled<r.length)return;t=new qf(r,this.pay)}switch(this.pieces=void 0,this.slots[n]={},this.charge(t.bytes.length>>6),e>>8&127){case 1:this.slots[n]={paint:this.brush(t)};return;case 2:this.slots[n]={pen:this.pen(t)};return;case 3:this.slots[n]={path:t.path()};return;case 4:t.take(8),this.slots[n]={region:this.region(t)};return;case 5:this.slots[n]={picture:this.picture(t)};return;case 6:{let[,e,r,i,,a]=[t.u32(),t.f32(),t.u32(),t.u32(),t.u32(),t.u32()],o=new TextDecoder("utf-16le").decode(t.take(Math.min(a,64)*2)),s={weight:i&1?700:400,italic:!!(i&2),underline:!!(i&4),strikeOut:!!(i&8)};this.slots[n]={font:{...Iu,...s,height:e,unit:r,face:o}};return}case 7:{let[,e,,r,i]=t.list(5,t.u32);this.partly||=!!(e&2),t.take(16),this.slots[n]={format:{across:r,down:i,margin:t.f32(),wraps:(e&jf)===0}}}}}pen(e){e.take(8);let[t,n,r]=[e.u32(),e.u32(),e.f32()],i=(e,n)=>t&e?n():void 0;i(1,e.matrix);let[a=0,o=0,s=0,c=10,l=0]=[i(2,e.u32),i(4,e.u32),i(8,e.u32),i(16,e.f32),i(32,e.u32)];this.partly||=[a,o].some(e=>e>=17&&e<=20),i(64,e.u32),i(128,e.f32);let u=i(256,()=>e.list(e.u32(),e.f32));i(512,e.u32),i(1024,()=>e.list(e.u32(),e.f32));let d=[2048,4096].map(t=>i(t,()=>e.sized().cap())),f=u?.slice(0,Rf).map(e=>Math.max(e,.1))??Bf[l],p={cap:["butt","square","round"][a]??"butt",join:["miter","bevel","round"][s]??"miter",dashes:f?.length?f:void 0};return{paint:this.brush(e),width:Math.abs(r),unit:n,look:p,miter:q(Math.max(1,Math.min(c,1e3))),ends:d}}brush(e){e.u32();let t=e.u32();if(t===0){let t=e.argb();return()=>Xf(t)}if(t===1){let[t,n,r]=[e.u32(),e.argb(),e.argb()];return t>5?()=>Xf(Yf(r,n,(Vf[t-6]??50)/100)):()=>([this.dc.bkMode,this.dc.bkColor]=[r[3]?2:1,Jf(r)],{kind:"hatch",hatch:t,color:Jf(n)})}let[n,r]=[e.u32(),e.u32()],i=(e,t,n,r)=>i=>{let a="p"+ ++this.ids;return this.chargeShaded(Bu(i))&&this.raw("<"+e+' id="'+a+'" '+t($f(Tu(n,this.matrix())))+">"+r+"</"+e+">"),{kind:"solid",color:"url(#"+a+")"}};if(t===2){let t=n&2?e.matrix():Ef,{markup:r,box:[,,a,o]}=this.picture(e);if(!a||!o)throw new Kf;return i("pattern",e=>'patternUnits="userSpaceOnUse" width="'+a+'" height="'+o+'" patternTransform="matrix('+e+')"',t,r)}if(t!==3&&t!==4)throw new Kf;let a,o,s,c;if(t===4){let[t,n,i,l]=e.rect();[a,o]=[e.argb(),e.argb()],e.take(8),[s,c]=['x1="0" y1="0" x2="1" y2="0" spreadMethod="'+(r&1?"reflect":"repeat")+'"',[i,0,0,l||1,t,n]]}else{o=e.argb();let[t,r]=[e.f32(),e.f32()];a=e.list(e.u32(),e.argb)[0]??o;let i=n&1?e.sized().path().points:e.points(e.u32(),0),[[l,u],[d,f]]=[0,1].map(e=>{let t=i.reduce((t,n)=>Math.min(t,n[e]),1/0);return[t,i.reduce((t,n)=>Math.max(t,n[e]),-1/0)-t||1]});[s,c]=['cx="0.5" cy="0.5" r="0.5" fx="'+q((t-l)/u)+'" fy="'+q((r-d)/f)+'"',[u,0,0,f,l,d]]}let l=Tu(c,n&2?e.matrix():Ef),u=n&28?e.u32():0,d=u?e.list(u,e.f32):[0,1],f=n&4&&u?e.list(u,e.argb):(u?e.list(u,e.f32):[0,1]).map(e=>Yf(a,o,e)),p=Math.ceil(d.length/If),m=d.flatMap((e,n)=>n%p&&n<d.length-1?[]:'<stop offset="'+q(t===4?e:1-e)+'" stop-color="'+Jf(f[n])+'"/>'),h=e=>'gradientUnits="userSpaceOnUse" '+s+' gradientTransform="matrix('+e+')"';return t===4?i("linearGradient",h,l,m.join("")):i("radialGradient",h,l,m.reverse().join(""))}picture(e){if(e.u32(),e.u32()===2){let t=e.u32(),{made:n,origin:r}=this.inner?.(e.take(e.u32()),t<3?"wmf":t===4?"plus":"emf")??{made:{refused:"unsupported"}};if(!n.bytes)throw new Kf;this.partly||=n.partly===!0;let i=new TextDecoder().decode(n.bytes).replace(/(\sid="|url\(#)/g,"$1n"+ ++this.ids+"-"),[a,o,s,c]=/viewBox="([^"]*)"/.exec(i)[1].split(" ").map(Number),l=r??[0,0],u=i.slice(i.indexOf(">")+1,-6);return{markup:'<g transform="translate('+$f(l)+')">'+u+"</g>",box:r?[0,0,0,0]:[a,o,s,c]}}let[t,n,r,i,a]=e.list(5,e.u32),o=a?e.bytes.subarray(e.at):void 0,c=o?Cf(o):"image/png",l=o&&c?Tf(c,o):{w:t,h:n},u=o?c?wf(c,o):0:t*n;if(!l||!/png|jpeg|gif/.test(c??"")||!u||!s(this.budgets,"transcodePixels",u))throw new Kf;let d="data:"+c+";base64,"+Su(o??nf(rp(e,t,n,r,i),t,n));return{markup:'<image width="'+l.w+'" height="'+l.h+'" preserveAspectRatio="none" href="'+d+'"/>',box:[0,0,l.w,l.h]}}place({markup:e,box:t},n,r){let[[i,a],[o,s],[c,l]]=r.slice(0,3).map(([e,t])=>[this.X(e,t),this.Y(e,t)]),u=[o-i,s-a,c-i,l-a],d=Math.abs(u[0]*u[3]-u[1]*u[2]),f=e.startsWith("<image")||!t[2]?n:t;if(!(f[2]>0&&f[3]>0)||!this.chargeShaded(d))return;let p=Math.sqrt(d/(f[2]*f[3]))||1,m=e.replace(/(stroke-width="(?=[\d.]+" vector-effect)|data-least=")([\d.]+)/g,(e,t,n)=>t+$f([Number(n)/p]));this.emit('<g transform="matrix('+$f([...u,i,a])+')"><svg width="1" height="1" preserveAspectRatio="none" viewBox="'+$f(f)+'">'+m+"</svg></g>",this.share(d))}write(e,t,n){let r=this.sized(e.height,e.unit);return this.dc.font={...e,height:-r},this.dc.textColor=t(zu).color,this.dc.textAlign=24|n,r}string(e,t,n){let{across:r=0,down:i=0,margin:a=1/6,wraps:o=!0}=this.slots[n.u32()]?.format??{},s=n.u32(),[c,l,u,d]=n.rect(),f=new TextDecoder("utf-16le").decode(n.take(s*2)).split(/\r?\n/),p=this.write(e,t,[0,6,2][r]??0);this.partly||=o&&u>0&&f.some(e=>e.length*Mf*p>u);let m=l+(d-f.length*Uf*p)*i/2;f.forEach((e,t)=>{let n=new Uint8Array(Uint16Array.from({length:e.length},(t,n)=>e.charCodeAt(n)).buffer);this.text({x:c+u*r/2+(1-r)*a*p,y:m+(t*Uf+Hf)*p,bytes:n,wide:!0})})}glyphs(e,t,n){let[r,i,a]=[n.u32(),n.u32(),n.u32()],o=n.take(a*2),s=n.bytes.length-n.at>=a*8+(i?24:0),c=n.points(r&4&&!s?1:a,0);i&&(this.dc.world=Tu(n.matrix(),this.dc.world),this.remap()),this.write(e,t,0);let l=e=>((c[(e>>1)+1]??c[e>>1])[e&1]-c[e>>1][e&1])*(e&1?-1:1),[u,d]=c[0]??[0,0];this.text({x:u,y:d,bytes:o,wide:!0,pairs:!0,advances:r&4?void 0:l,glyphIndices:!(r&1)})}};function rp(e,t,n,r,i){let a=i>>8&255,o=i&65536?(e.u32(),e.list(e.u32(),()=>e.take(4))):void 0;if((o?![1,4,8].includes(a):a!==24&&a!==32)||r*8<t*a||t*n>Wf)throw new Kf;let[s,c]=[o||i&262144,i&524288],l=e.take(r*n),u=new Uint8Array(t*n*4);for(let e=0,i=0;e<n;e++){v(t);for(let n=0;n<t;n++,i+=4){let t=e*r+(n*a>>3),d=o?o[l[t]>>8-a-(n*a&7)&(1<<a)-1]:l,f=o?0:t,p=s?d?.[f+3]??0:255;for(let e=0;e<3;e++){let t=d?.[f+2-e]??0;u[i+e]=c&&p?Math.min(255,t*255/p):t}u[i+3]=p}}return u}var J={HEADER:1,POLYBEZIER:2,POLYGON:3,POLYLINE:4,POLYBEZIERTO:5,POLYLINETO:6,POLYPOLYLINE:7,POLYPOLYGON:8,SETWINDOWEXTEX:9,SETWINDOWORGEX:10,SETVIEWPORTEXTEX:11,SETVIEWPORTORGEX:12,SETBRUSHORGEX:13,EOF:14,SETPIXELV:15,SETMAPPERFLAGS:16,SETMAPMODE:17,SETBKMODE:18,SETPOLYFILLMODE:19,SETROP2:20,SETSTRETCHBLTMODE:21,SETTEXTALIGN:22,SETCOLORADJUSTMENT:23,SETTEXTCOLOR:24,SETBKCOLOR:25,OFFSETCLIPRGN:26,MOVETOEX:27,SETMETARGN:28,EXCLUDECLIPRECT:29,INTERSECTCLIPRECT:30,SCALEVIEWPORTEXTEX:31,SCALEWINDOWEXTEX:32,SAVEDC:33,RESTOREDC:34,SETWORLDTRANSFORM:35,MODIFYWORLDTRANSFORM:36,SELECTOBJECT:37,CREATEPEN:38,CREATEBRUSHINDIRECT:39,DELETEOBJECT:40,ANGLEARC:41,ELLIPSE:42,RECTANGLE:43,ROUNDRECT:44,ARC:45,CHORD:46,PIE:47,SELECTPALETTE:48,CREATEPALETTE:49,SETPALETTEENTRIES:50,RESIZEPALETTE:51,REALIZEPALETTE:52,LINETO:54,ARCTO:55,POLYDRAW:56,SETARCDIRECTION:57,SETMITERLIMIT:58,BEGINPATH:59,ENDPATH:60,CLOSEFIGURE:61,FILLPATH:62,STROKEANDFILLPATH:63,STROKEPATH:64,FLATTENPATH:65,SELECTCLIPPATH:67,ABORTPATH:68,COMMENT:70,EXTSELECTCLIPRGN:75,BITBLT:76,STRETCHBLT:77,STRETCHDIBITS:81,EXTCREATEFONTINDIRECTW:82,EXTTEXTOUTA:83,EXTTEXTOUTW:84,POLYBEZIER16:85,POLYGON16:86,POLYLINE16:87,POLYBEZIERTO16:88,POLYLINETO16:89,POLYPOLYLINE16:90,POLYPOLYGON16:91,POLYDRAW16:92,CREATEMONOBRUSH:93,CREATEDIBPATTERNBRUSHPT:94,EXTCREATEPEN:95,SETICMMODE:98,CREATECOLORSPACE:99,SETCOLORSPACE:100,DELETECOLORSPACE:101,FORCEUFIMAPPING:109,SMALLTEXTOUT:108,ALPHABLEND:114,SETLAYOUT:115,TRANSPARENTBLT:116,GRADIENTFILL:118,SETLINKEDUFIS:119,SETTEXTJUSTIFICATION:120,COLORMATCHTOTARGETW:121,CREATECOLORSPACEW:122},ip=0x80000000,ap=65536,op=8192,sp=e=>({brush:{kind:"solid",color:e}}),cp={0:{brush:Fu},1:sp("#c0c0c0"),2:sp("#808080"),3:sp("#404040"),4:sp("#000000"),5:{brush:{kind:"null",color:"#000000"}},6:{pen:{...Pu,color:"#ffffff"}},7:{pen:Pu},8:{pen:{...Pu,kind:"null"}},10:{font:Iu},11:{font:Iu},12:{font:Iu},13:{font:Iu},14:{font:Iu},15:{other:!0},16:{font:Iu},17:{font:Iu},18:{brush:{kind:"other",color:"#000000"}},19:{pen:{...Pu,kind:"other"}}},Y={EOF:0,SAVEDC:30,REALIZEPALETTE:53,SETPALENTRIES:55,CREATEPALETTE:247,SETBKMODE:258,SETMAPMODE:259,SETROP2:260,SETRELABS:261,SETPOLYFILLMODE:262,SETSTRETCHBLTMODE:263,SETTEXTCHAREXTRA:264,RESTOREDC:295,SELECTCLIPREGION:300,SELECTOBJECT:301,SETTEXTALIGN:302,RESIZEPALETTE:313,DIBCREATEPATTERNBRUSH:322,SETLAYOUT:329,DELETEOBJECT:496,CREATEPATTERNBRUSH:505,SETBKCOLOR:513,SETTEXTCOLOR:521,SETTEXTJUSTIFICATION:522,SETWINDOWORG:523,SETWINDOWEXT:524,OFFSETWINDOWORG:527,LINETO:531,MOVETO:532,SETMAPPERFLAGS:561,SELECTPALETTE:564,CREATEPENINDIRECT:762,CREATEFONTINDIRECT:763,CREATEBRUSHINDIRECT:764,POLYGON:804,POLYLINE:805,SCALEWINDOWEXT:1040,EXCLUDECLIPRECT:1045,INTERSECTCLIPRECT:1046,ELLIPSE:1048,RECTANGLE:1051,ANIMATEPALETTE:1078,TEXTOUT:1313,POLYPOLYGON:1336,ROUNDRECT:1564,PATBLT:1565,ESCAPE:1574,CREATEREGION:1791,ARC:2071,PIE:2074,CHORD:2096,DIBBITBLT:2368,EXTTEXTOUT:2610,DIBSTRETCHBLT:2881,STRETCHDIB:3907};function lp(e,t,n=!1){let r=new DataView(e.buffer,e.byteOffset,e.byteLength),i=0,a;if(e.length>=22&&r.getUint32(0,!0)===0x9ac6cdd7&&(a=[6,8,10,12].map(e=>r.getInt16(e,!0)),i=22),i+18>e.length)return{refused:"damaged"};let o=r.getUint16(i,!0);if(o!==1&&o!==2||r.getUint16(i+2,!0)!==9)return{refused:"damaged"};i+=18;let s=new hf(t,e.length,n),c=()=>s.dc;a&&(s.extent=Math.max(Math.abs(a[2]-a[0]),Math.abs(a[3]-a[1]),1),s.area=Math.max(Math.abs((a[2]-a[0])*(a[3]-a[1])),1),s.left=Math.min(a[0],a[2]),s.top=Math.min(a[1],a[3]));let l,u=new TextDecoder("windows-1252"),d=!1,f=!1,p=!1,m=0,h=0,g=e=>(m+e>h&&s.refuse("damaged"),m+e<=h),_=e=>r.getInt16(m+e*2,!0),v=e=>r.getUint16(m+e*2,!0),y=t=>(e[t+3]===1&&s.refuse("unsupported"),Lu(e,t)),b=e=>s.stored(s.objects.add(e));for(;!d&&!s.refused;){if(i+6>e.length)return{refused:"damaged"};let t=r.getUint32(i,!0),n=r.getUint16(i+4,!0);if(h=i+t*2,t<3||h>e.length)return{refused:"damaged"};if(!s.record())break;m=i+6,i=h;let a=t===(n>>8)+3;switch(n){case Y.EOF:d=!0;break;case Y.REALIZEPALETTE:case Y.SETPALENTRIES:case Y.RESIZEPALETTE:case Y.ANIMATEPALETTE:case Y.SELECTPALETTE:case Y.SETSTRETCHBLTMODE:case Y.SETMAPPERFLAGS:case Y.SETRELABS:break;case Y.ESCAPE:t>=7&&v(0)===15&&r.getUint32(m+4,!0)===0x43464d57&&(p=!0);break;case Y.SETTEXTCHAREXTRA:case Y.SETTEXTJUSTIFICATION:g(2)&&v(0)!==0&&s.refuse("unsupported");break;case Y.SETLAYOUT:g(2)&&v(0)!==0&&(s.refused??="unsupported");break;case Y.SETMAPMODE:g(2)&&v(0)>=2&&v(0)<=6&&(s.refused??="unsupported");break;case Y.SETWINDOWORG:if(!g(4))break;c().winY=_(0),c().winX=_(1),s.remap();break;case Y.OFFSETWINDOWORG:if(!g(4))break;c().winY+=_(0),c().winX+=_(1),s.remap();break;case Y.SETWINDOWEXT:case Y.SCALEWINDOWEXT:{if(!g(n===Y.SETWINDOWEXT?4:8))break;let e=n===Y.SETWINDOWEXT?_(0):Math.trunc(c().winH*_(1)/_(0)),t=n===Y.SETWINDOWEXT?_(1):Math.trunc(c().winW*_(3)/_(2));if(!t||!e||!Number.isFinite(t+e)){s.refuse("damaged");break}if(!l&&s.hasDrawn){s.refused??="unsupported";break}let r=!s.hasDrawn&&!s.clipped&&!f;(!l||r&&n===Y.SETWINDOWEXT)&&(l={w:Math.abs(t),h:Math.abs(e)}),s.extent=Math.max(l.w,l.h),s.area=l.w*l.h,s.left=0,s.top=0,Object.assign(c(),{mapMode:8,winW:t,winH:e,viewW:l.w,viewH:l.h}),s.remap();break}case Y.SAVEDC:f||=l!==void 0,s.save();break;case Y.RESTOREDC:g(2)&&s.restore(_(0));break;case Y.SETBKCOLOR:g(4)&&(c().bkColor=y(m));break;case Y.SETBKMODE:g(2)&&(c().bkMode=v(0));break;case Y.SETTEXTCOLOR:g(4)&&(c().textColor=y(m));break;case Y.SETTEXTALIGN:g(2)&&(c().textAlign=v(0));break;case Y.SETPOLYFILLMODE:g(2)&&(c().polyFill=v(0));break;case Y.SETROP2:g(2)&&(c().rop2=v(0));break;case Y.CREATEPENINDIRECT:if(g(10)){let e=Eu(v(0),Math.abs(_(1)));b({pen:{...e,width:Math.abs(_(1)),cosmetic:e.kind==="dash",color:y(m+6),cap:"round",join:"round"}})}break;case Y.CREATEBRUSHINDIRECT:g(8)&&b({brush:{kind:Au(v(0),v(3)),color:y(m+2),hatch:v(3)}});break;case Y.DIBCREATEPATTERNBRUSH:case Y.CREATEPATTERNBRUSH:b({brush:{kind:"other",color:"#000000"}});break;case Y.CREATEFONTINDIRECT:{if(!g(18))break;let t=e.subarray(m+18,Math.min(m+50,h)),n=t.indexOf(0);b({font:{height:_(0),escapement:_(2),weight:_(4),italic:e[m+10]!==0,underline:e[m+11]!==0,strikeOut:e[m+12]!==0,charset:e[m+13],face:u.decode(n>=0?t.subarray(0,n):t)}});break}case Y.CREATEPALETTE:b({other:!0});break;case Y.CREATEREGION:b({region:!0});break;case Y.SELECTOBJECT:g(2)&&s.select(s.objects.get(v(0)));break;case Y.DELETEOBJECT:g(2)&&s.objects.delete(v(0));break;case Y.SELECTCLIPREGION:if(!g(2))break;"region"in(s.objects.get(v(0))??{})&&s.refuse("unsupported"),s.resetClip();break;case Y.INTERSECTCLIPRECT:g(8)&&s.intersectClipRect(_(3),_(2),_(1),_(0));break;case Y.EXCLUDECLIPRECT:g(8)&&s.excludeClipRect(_(3),_(2),_(1),_(0));break;case Y.MOVETO:g(4)&&s.moveTo(_(1),_(0));break;case Y.LINETO:g(4)&&s.lineTo(_(1),_(0));break;case Y.POLYGON:case Y.POLYLINE:g(2)&&g(2+v(0)*4)&&s.poly(n===Y.POLYGON?"polygon":"line",!1,r,m+2,v(0),!0);break;case Y.POLYPOLYGON:{if(!g(2)||!g(2+v(0)*2)||!s.charge(v(0)))break;let e=[],t=0;for(let n=0;n<v(0);n++)t+=e[n]=v(1+n);g(2+e.length*2+t*4)&&s.polyPoly(!0,e,r,m+2+e.length*2,!0);break}case Y.RECTANGLE:g(8)&&s.rect(_(3),_(2),_(1),_(0));break;case Y.ELLIPSE:g(8)&&s.ellipse(_(3),_(2),_(1),_(0));break;case Y.ROUNDRECT:g(12)&&s.roundRect(_(5),_(4),_(3),_(2),_(1),_(0));break;case Y.ARC:case Y.PIE:case Y.CHORD:g(16)&&s.arc(n===Y.ARC?"arc":n===Y.PIE?"pie":"chord",_(7),_(6),_(5),_(4),_(3),_(2),_(1),_(0));break;case Y.TEXTOUT:{if(!g(2))break;let t=2+(v(0)+1&-2);if(!g(t+4))break;s.text({x:r.getInt16(m+t+2,!0),y:r.getInt16(m+t,!0),bytes:dp(e.subarray(m+2,m+2+v(0))),wide:!1});break}case Y.EXTTEXTOUT:{if(!g(8))break;let t=v(2),n=v(3),i=!!(n&6),a=8+(i?8:0);if(!g(a+t))break;let o=m+a+(t+1&-2);s.text({x:_(1),y:_(0),bytes:dp(e.subarray(m+a,m+a+t)),wide:!1,advances:o+t*2<=h?e=>r.getInt16(o+e*2,!0):void 0,box:i?[_(4),_(5),_(6),_(7)]:void 0,opaque:!!(n&2),clipped:!!(n&4),glyphIndices:!!(n&16)});break}case Y.PATBLT:g(12)&&s.patBlt(r.getUint32(m,!0),_(5),_(4),_(3),_(2));break;case Y.DIBBITBLT:a?g(18)&&s.patBlt(r.getUint32(m,!0),_(8),_(7),_(6),_(5)):g(16)&&(_(2)||_(3)?s.refuse("unsupported"):s.bitmap(r.getUint32(m,!0),e.subarray(m+16,h),void 0,[_(7),_(6),_(5),_(4)],void 0,!1));break;case Y.DIBSTRETCHBLT:a?g(22)&&s.patBlt(r.getUint32(m,!0),_(10),_(9),_(8),_(7)):g(20)&&s.bitmap(r.getUint32(m,!0),e.subarray(m+20,h),void 0,[_(9),_(8),_(7),_(6)],[_(5),_(4),_(3),_(2)],!1);break;case Y.STRETCHDIB:if(!g(22))break;v(2)===0?s.bitmap(r.getUint32(m,!0),e.subarray(m+22,h),void 0,[_(10),_(9),_(8),_(7)],[_(6),_(5),_(4),_(3)],!0):s.refuse("unsupported");break;default:s.refuse("unsupported")}}return p&&!s.hasDrawn&&s.refuse("unsupported"),l?s.finish(0,0,l.w,l.h):a?s.finish(Math.min(a[0],a[2]),Math.min(a[1],a[3]),Math.abs(a[2]-a[0]),Math.abs(a[3]-a[1])):s.finish(0,0,0,0)}function up(e){let t=new DataView(e.buffer,e.byteOffset,e.byteLength),n=new Uint8Array(e.length),r=0,i=e.length>4&&t.getUint32(0,!0)===0x9ac6cdd7?40:18;for(;i+44<=e.length;){let a=i+Math.max(6,t.getUint32(i,!0)*2);if(t.getUint16(i+4,!0)===Y.ESCAPE&&t.getUint32(i+10,!0)===0x43464d57){let o=i+10+t.getUint16(i+8,!0),s=e.subarray(i+44,Math.min(a,o));n.set(s,r),r+=s.length}i=a}return r?n.subarray(0,r):void 0}function dp(e){let t=e.length;for(;t>0&&e[t-1]===0;)t--;return e.subarray(0,t)}function fp(e,t){if([e?.[4],e?.[14],e?.[40],e?.[44]].join()!=="8,1,0,255"||!t||t.length<32)return;let n=0;for(let e=0;e<64;e++)n+=t[(e>>3)*4]>>(e&7)&1;return 1-n/64}function pp(e,t,n){for(let r=t;r+28<=n;){let[t,n]=[e.getUint16(r+2,!0),e.getUint32(r+4,!0)],i=r+(t&32768?16:12);if(e.getUint16(r,!0)===16392&&(t>>8&127)==5&&e.getUint32(i+4,!0)===2&&e.getUint32(i+8,!0)===4)return!0;r+=Math.max(12,n)}return!1}var[mp,hp,gp]=[0x43494447,0x40000004,0x50444620];function _p(e){let t=new DataView(e.buffer,e.byteOffset,e.byteLength),n=e.length<88?e.length:t.getUint32(4,!0),r=r=>n+4*r+4<=e.length?t.getUint32(n+4*r,!0):0,i=[J.COMMENT,mp,hp,gp];return[0,3,4,10].every((e,t)=>r(e)===i[t])?e.slice(n+12+r(13),n+12+r(13)+r(12)):void 0}var vp=3;function yp(e,t,n=!1){return(n?bp(e,t,0):xp(e,t,!1)).made}function bp(e,t,n){let r=xp(e,t,!0,n);if(!r.plus||r.made.bytes&&!r.made.partly&&!r.blank)return r;let i=xp(e,t,!0),a=!r.made.bytes||r.blank||!i.made.partly;return i.made.bytes&&a?i:r}function xp(e,t,n,r){if(e.length<88)return{made:{refused:"damaged"}};let i=new DataView(e.buffer,e.byteOffset,e.byteLength);if(i.getUint32(0,!0)!==J.HEADER||i.getUint32(40,!0)!==0x464d4520)return{made:{refused:"damaged"}};let a=new np(t,e.length,n);r!==void 0&&r<vp&&(a.inner=(e,n)=>n==="wmf"?{made:lp(e,t,!0)}:n==="emf"?bp(e,t,r+1):xp(e,t,!0,r+1)),a.fineLines=_p(e)!==void 0;let o=!1,s=()=>a.dc,c=e=>i.getInt32(e,!0),l=c(80)>0&&c(72)>0?c(72)/c(80):0,u=c(84)>0&&c(76)>0?c(76)/c(84):0;a.unitsPerMm=l;let d=[c(24)*l/100,c(28)*u/100,(c(32)-c(24))*l/100,(c(36)-c(28))*u/100];if(d[2]>=1&&d[3]>=1||(d=[c(8),c(12),c(16)-c(8)+1,c(20)-c(12)+1]),!(d[2]>=1&&d[3]>=1&&d[2]<=1e7&&d[3]<=1e7))return{made:{refused:"damaged"}};a.originX=d[0],a.originY=d[1],a.extent=Math.max(d[2],d[3]),a.area=d[2]*d[3],a.pixelSize=1;let f=0,p=!1,m=new TextDecoder("utf-16le"),h=0,g=0,_=0,v=e=>(g+e>_&&a.refuse("damaged"),g+e<=_),y=e=>i.getInt32(g+e*4,!0),b=e=>i.getUint32(g+e*4,!0),x=e=>{let t=i.getFloat32(g+e*4,!0);return Number.isFinite(t)||a.refuse("damaged"),Number.isFinite(t)?t:0},S=e=>[x(e),x(e+1),x(e+2),x(e+3),x(e+4),x(e+5)],C=t=>(e[t+3]===1&&a.refuse("unsupported"),Lu(e,t)),w=e=>a.stored(a.objects.set(b(0),e)),T=(t,n)=>{if(h+t+n>_)a.refuse("damaged");else return e.subarray(h+t,h+t+n)};for(;!p&&!a.refused;){if(f+8>e.length)return{made:{refused:"damaged"}};let t=i.getUint32(f,!0),c=i.getUint32(f+4,!0);if(h=f,_=f+c,c<8||c%4||_>e.length)return{made:{refused:"damaged"}};if(!a.record())break;g=f+8,f=_;let l=t===J.COMMENT&&c>=20&&b(1)===726027589;if(o||=l,r!==void 0&&l&&a.play(e.subarray(g+8,Math.min(_,g+4+b(0)))),r!==void 0&&t!==J.EOF&&(l||o&&!a.handedOver))continue;let u=t>=J.POLYBEZIER16&&t<=J.POLYPOLYGON16;switch(t){case J.HEADER:h!==0&&a.refuse("damaged");break;case J.EOF:p=!0;break;case J.SETBRUSHORGEX:case J.SETMAPPERFLAGS:case J.SETSTRETCHBLTMODE:case J.SETCOLORADJUSTMENT:case J.SELECTPALETTE:case J.SETPALETTEENTRIES:case J.RESIZEPALETTE:case J.REALIZEPALETTE:case J.FLATTENPATH:case J.SETICMMODE:case J.SETCOLORSPACE:case J.DELETECOLORSPACE:case J.FORCEUFIMAPPING:case J.SETLINKEDUFIS:case J.COLORMATCHTOTARGETW:break;case J.CREATEPALETTE:case J.CREATECOLORSPACE:case J.CREATECOLORSPACEW:v(4)&&w({other:!0});break;case J.SETLAYOUT:v(4)&&b(0)!==0&&(a.refused??="unsupported");break;case J.SETTEXTJUSTIFICATION:v(4)&&b(0)!==0&&a.refuse("unsupported");break;case J.COMMENT:l&&i.getUint16(g+8,!0)===16385&&(i.getUint16(g+10,!0)&1||(a.refused??="unsupported")),n&&l&&pp(i,g+8,_)&&a.refuse("unsupported");break;case J.SETMAPMODE:v(4)&&(s().mapMode=b(0),a.remap());break;case J.SETWINDOWEXTEX:v(8)&&(s().winW=y(0),s().winH=y(1),a.remap());break;case J.SETWINDOWORGEX:v(8)&&(s().winX=y(0),s().winY=y(1),a.remap());break;case J.SETVIEWPORTEXTEX:v(8)&&(s().viewW=y(0),s().viewH=y(1),a.remap());break;case J.SETVIEWPORTORGEX:v(8)&&(s().viewX=y(0),s().viewY=y(1),a.remap());break;case J.SCALEWINDOWEXTEX:case J.SCALEVIEWPORTEXTEX:{if(!v(16))break;if(!y(1)||!y(3)){a.refuse("damaged");break}let[e,n]=t===J.SCALEWINDOWEXTEX?["winW","winH"]:["viewW","viewH"];s()[e]=Math.trunc(s()[e]*y(0)/y(1)),s()[n]=Math.trunc(s()[n]*y(2)/y(3)),a.remap();break}case J.SETWORLDTRANSFORM:v(24)&&(s().world=S(0),a.remap());break;case J.MODIFYWORLDTRANSFORM:{if(!v(28))break;let e=b(6);e===1?s().world=[1,0,0,1,0,0]:e===2?s().world=Tu(S(0),s().world):e===3?s().world=Tu(s().world,S(0)):e===4?s().world=S(0):a.refuse("damaged"),a.remap();break}case J.SAVEDC:a.save();break;case J.RESTOREDC:v(4)&&a.restore(y(0));break;case J.SETBKMODE:v(4)&&(s().bkMode=b(0));break;case J.SETBKCOLOR:v(4)&&(s().bkColor=C(g));break;case J.SETTEXTCOLOR:v(4)&&(s().textColor=C(g));break;case J.SETTEXTALIGN:v(4)&&(s().textAlign=b(0));break;case J.SETPOLYFILLMODE:v(4)&&(s().polyFill=b(0));break;case J.SETROP2:v(4)&&(s().rop2=b(0));break;case J.SETARCDIRECTION:v(4)&&(s().clockwise=b(0)===2);break;case J.SETMITERLIMIT:v(4)&&(s().miterLimit=Math.max(1,Math.min(b(0),1e3)));break;case J.CREATEPEN:if(v(20)){let e=Eu(b(1),Math.abs(y(2)));w({pen:{...e,width:Math.abs(y(2)),cosmetic:e.kind==="dash",color:C(g+16),cap:"round",join:"round"}})}break;case J.EXTCREATEPEN:{if(!v(40))break;let e=b(5),t=Au(b(7)),n={...Eu(e),width:b(6),cosmetic:!(e&ap),color:C(g+32),cap:["round","square","butt"][e>>8&15]??"round",join:["round","bevel","miter"][e>>12&15]??"round"};w({pen:t==="solid"?n:{...n,kind:t==="null"?"null":"other"}});break}case J.CREATEBRUSHINDIRECT:v(16)&&w({brush:{kind:Au(b(1),b(3)),color:C(g+8),hatch:b(3)}});break;case J.CREATEMONOBRUSH:case J.CREATEDIBPATTERNBRUSHPT:v(4)&&w({brush:{kind:"other",color:"#000000",black:n&&c>=32?fp(T(b(2),b(3)),T(b(4),b(5))):void 0}});break;case J.EXTCREATEFONTINDIRECTW:{if(!v(96))break;let t=m.decode(e.subarray(g+32,g+96));w({font:{height:y(1),escapement:y(3),weight:y(5),italic:e[g+24]!==0,underline:e[g+25]!==0,strikeOut:e[g+26]!==0,charset:e[g+27],face:t.split("\0",1)[0]}});break}case J.SELECTOBJECT:v(4)&&a.select(b(0)&0x80000000?cp[b(0)&~ip]:a.objects.get(b(0)));break;case J.DELETEOBJECT:v(4)&&a.objects.delete(b(0));break;case J.INTERSECTCLIPRECT:v(16)&&a.intersectClipRect(y(0),y(1),y(2),y(3));break;case J.EXCLUDECLIPRECT:v(16)&&a.excludeClipRect(y(0),y(1),y(2),y(3));break;case J.SELECTCLIPPATH:v(4)&&a.clipToPath(b(0));break;case J.EXTSELECTCLIPRGN:if(!v(8))break;b(0)===0?b(1)===5?a.resetClip():a.refuse("damaged"):v(40)&&v(8+b(0))&&(b(2)!==32||b(3)!==1||32+b(4)*16>b(0)?a.refuse("damaged"):a.clipToRects(b(1),i,g+40,b(4)));break;case J.SETMETARGN:a.keepClip();break;case J.OFFSETCLIPRGN:a.clipped&&a.refuse("unsupported");break;case J.MOVETOEX:v(8)&&a.moveTo(y(0),y(1));break;case J.LINETO:v(8)&&a.lineTo(y(0),y(1));break;case J.POLYBEZIER:case J.POLYGON:case J.POLYLINE:case J.POLYBEZIERTO:case J.POLYLINETO:case J.POLYBEZIER16:case J.POLYGON16:case J.POLYLINE16:case J.POLYBEZIERTO16:case J.POLYLINETO16:{if(!v(20)||!v(20+b(4)*(u?4:8)))break;let e=u?t-J.POLYBEZIER16+J.POLYBEZIER:t;a.poly(e===J.POLYGON?"polygon":e===J.POLYBEZIER||e===J.POLYBEZIERTO?"bezier":"line",e===J.POLYBEZIERTO||e===J.POLYLINETO,i,g+20,b(4),u);break}case J.POLYPOLYLINE:case J.POLYPOLYGON:case J.POLYPOLYLINE16:case J.POLYPOLYGON16:{if(!v(24)||!v(24+b(4)*4)||!a.charge(b(4)))break;let e=[],n=0;for(let t=0;t<b(4);t++)n+=e[t]=b(6+t);n===b(5)?v(24+e.length*4+n*(u?4:8))&&a.polyPoly(t===J.POLYPOLYGON||t===J.POLYPOLYGON16,e,i,g+24+e.length*4,u):a.refuse("damaged");break}case J.POLYDRAW:case J.POLYDRAW16:{let e=t===J.POLYDRAW16?4:8;v(20)&&v(20+b(4)*(e+1))&&a.polyDraw(i,g+20,b(4),e===4,g+20+b(4)*e);break}case J.ANGLEARC:v(20)&&a.angleArc(y(0),y(1),b(2),x(3),x(4));break;case J.SETPIXELV:v(12)&&a.pixel(y(0),y(1),C(g+8));break;case J.RECTANGLE:v(16)&&a.rect(y(0),y(1),y(2),y(3));break;case J.ELLIPSE:v(16)&&a.ellipse(y(0),y(1),y(2),y(3));break;case J.ROUNDRECT:v(24)&&a.roundRect(y(0),y(1),y(2),y(3),y(4),y(5));break;case J.ARC:case J.ARCTO:case J.CHORD:case J.PIE:v(32)&&a.arc(t===J.ARC?"arc":t===J.ARCTO?"arcTo":t===J.CHORD?"chord":"pie",y(0),y(1),y(2),y(3),y(4),y(5),y(6),y(7));break;case J.BEGINPATH:a.beginPath();break;case J.ENDPATH:a.endPath();break;case J.CLOSEFIGURE:a.closeFigure();break;case J.ABORTPATH:a.abortPath();break;case J.FILLPATH:a.paintPath(!0,!1);break;case J.STROKEANDFILLPATH:a.paintPath(!0,!0);break;case J.STROKEPATH:a.paintPath(!1,!0);break;case J.EXTTEXTOUTA:case J.EXTTEXTOUTW:{if(!v(52))break;let e=b(11),n=!(e&256);if(n&&!v(68))break;let r=t===J.EXTTEXTOUTW,o=(e&op)!==0,s=T(b(10),b(9)*(r?2:1)),c=b(n?16:12),l=c?T(c,b(9)*(o?8:4)):void 0;if(!s||c&&!l)break;a.text({x:y(7),y:y(8),bytes:s,wide:r,pairs:o,advances:l&&(e=>i.getInt32(h+c+e*4,!0)),box:n?[y(12),y(13),y(14),y(15)]:void 0,opaque:!!(e&2),clipped:!!(e&4),glyphIndices:!!(e&16)});break}case J.SMALLTEXTOUT:{if(!v(28))break;let t=b(3),n=!(t&256),r=28+(n?16:0),i=!!(t&512);if(!v(r+b(2)*(i?1:2))||!a.charge(b(2)))break;let o=e.subarray(g+r,g+r+b(2)*(i?1:2));if(i){let e=new Uint8Array(o.length*2);o.forEach((t,n)=>e[n*2]=t),o=e}a.text({x:y(0),y:y(1),bytes:o,wide:!0,box:n?[y(7),y(8),y(9),y(10)]:void 0,opaque:!!(t&2),clipped:!!(t&4),glyphIndices:!!(t&16)});break}case J.GRADIENTFILL:{if(!v(28))break;if(b(6)>(n?2:1)){a.refuse("unsupported");break}let t=b(4),r=b(6)===2?3:2;if(!v(28+t*16)||!v(28+t*16+b(5)*r*4))break;let o=t=>{let n=g+28+t*16,r=e[n+9]<<16|e[n+11]<<8|e[n+13];return[i.getInt32(n,!0),i.getInt32(n+4,!0),"#"+r.toString(16).padStart(6,"0")]};for(let e=0;e<b(5)&&!a.refused;e++){let n=Array.from({length:r},(n,a)=>i.getUint32(g+28+t*16+(e*r+a)*4,!0));if(n.some(e=>e>=t))a.refuse("damaged");else if(r===3)a.shadedTriangle(n.map(o));else{let[e,t]=n.map(o);a.gradientRect(...e,...t,b(6)===1)}}break}case J.BITBLT:case J.STRETCHBLT:case J.ALPHABLEND:case J.TRANSPARENTBLT:{if(!v(t===J.BITBLT?92:100))break;let n=[y(4),y(5),y(6),y(7)];if(!b(20)){t===J.BITBLT||t===J.STRETCHBLT?a.patBlt(b(8),...n):a.refuse("damaged");break}let r=S(11),i=T(b(19),b(20)),o=T(b(21),b(22));if(!i||!o)break;let s=y(9)+r[4],c=y(10)+r[5];if(b(18)!==0||r[0]!==1||r[1]||r[2]||r[3]!==1||!Number.isInteger(s)||!Number.isInteger(c)){a.refuse("unsupported");break}if(t===J.BITBLT){s||c?a.refuse("unsupported"):a.bitmap(b(8),i,o,n,void 0,!1);break}let l=[s,c,y(23),y(24)];t===J.STRETCHBLT?a.bitmap(b(8),i,o,n,l,!1):t===J.ALPHABLEND?e[g+32]||e[g+33]||e[g+35]>1?a.refuse("unsupported"):a.alphaBlend(i,o,n,l,e[g+34],e[g+35]===1):a.transparentBlt(i,o,n,l,[e[g+32],e[g+33],e[g+34]]);break}case J.STRETCHDIBITS:{if(!v(72))break;let e=T(b(10),b(11)),t=T(b(12),b(13));if(!e||!t)break;b(14)===0?a.bitmap(b(15),e,t,[y(4),y(5),y(16),y(17)],[y(6),y(7),y(8),y(9)],!0):a.refuse("unsupported");break}default:a.refuse("unsupported")}}return{made:a.finish(0,0,d[2],d[3]),origin:[d[0],d[1]],plus:o,blank:!a.hasDrawn}}var Sp="http://www.w3.org/2000/svg",Cp=524288,wp=5e3,Tp=16,Ep=32,Dp=200,Op=2e4,kp=1e3,Ap=50,jp=new Set(["","none","inherit","initial","unset"]),Mp=4,Np=2e3,Pp=12,Fp=200,Ip=40,Lp=400,Rp=800,zp=1e4,Bp=3e4,Vp=400,Hp=5e3,Up=6e3,Wp=2e6,Gp=64,Kp=e=>new Set(e.split(" ")),qp=Kp("g defs path rect circle ellipse line polyline polygon text linearGradient radialGradient"),Jp=new Map([["svg",qp],["g",qp],["defs",qp],["linearGradient",Kp("stop")],["radialGradient",Kp("stop")]]),Yp=Kp("title desc"),Xp=Kp("class role focusable version xml:lang xml:space xmlns:xlink"),Zp=Kp("x y x1 y1 x2 y2 cx cy r rx ry fx fy width height offset opacity fill-opacity stroke-opacity stop-opacity stroke-width stroke-miterlimit stroke-dashoffset font-size"),Qp=Kp("stroke-linecap stroke-linejoin text-anchor font-weight font-style fill-rule gradientUnits spreadMethod dominant-baseline preserveAspectRatio"),$p=Kp("fill stroke stop-color"),em=Kp("rgb rgba hsl hsla"),tm=Kp("rgb rgba hsl hsla url"),nm={"sans-serif":"system-ui,ui-sans-serif,-apple-system,blinkmacsystemfont,aptos,aptos display,arial,arial black,arial narrow,calibri,calibri light,candara,century gothic,comic sans ms,corbel,dejavu sans,franklin gothic medium,gill sans,helvetica,helvetica neue,ibm plex sans,impact,inter,lato,liberation sans,lucida sans unicode,montserrat,noto sans,nunito,open sans,poppins,raleway,roboto,segoe ui,segoe ui light,segoe ui semibold,source sans pro,tahoma,trebuchet ms,verdana",serif:"ui-serif,cambria,constantia,garamond,georgia,merriweather,palatino,palatino linotype,playfair display,times,times new roman",monospace:"ui-monospace,consolas,courier,courier new,fira code,jetbrains mono,lucida console,menlo,source code pro",cursive:"",fantasy:""},rm=new Set(Object.keys(nm)),im=new Map;for(let[e,t]of Object.entries(nm))for(let n of t.split(","))im.set(n,e);var am=["font-family","font-size","font-weight","font-style"],om=Kp("transform gradientTransform"),sm=Kp("matrix translate scale rotate skewX skewY"),cm=Kp("d points viewBox"),lm=Kp("d points id stroke-dasharray"),um=new Set([...Zp,...Qp,...$p,...om,...cm,...lm,"xmlns","font-family"]),dm=e=>Xp.has(e)||/^(aria|data)-[\w-]+$/.test(e),fm=e=>(e.attrs.d?.length??0)+(e.attrs.points?.length??0),pm="none";function mm(e,t){if(e.length>Cp)return{refused:"too large"};if(!s(t,"svgParseWork",e.length))return{refused:"over budget"};T((e.length>>6)+1,t);let n=new TextDecoder().decode(e),r=/^\s*<\?xml\s[^>]*?\?>/.exec(n)?.[0]??"";if((/encoding\s*=\s*["']([^"']*)/.exec(r)?.[1]??"utf-8").toLowerCase()!=="utf-8"||n.indexOf("<?",r.length)>=0)return{refused:"unsupported"};let i=wp*5,a=!0,o={get xmlElements(){return i},set xmlElements(e){a&&=s(t,"svgParseWork",(i-e)*Gp),i=a?e:-1},get fuel(){return t.fuel},set fuel(e){t.fuel=e}},c;try{c=le(n,o,1/0)}catch(e){if(o.xmlElements<0&&!x(t))return{refused:a?"too large":"over budget"};throw e}if(c.name!=="svg"||c.attrs.xmlns!==Sp)return{refused:"unsupported"};let l=new Map,u=new Set,d=0,f=0,p=0,m="unsupported",h=(e,t)=>{if(++d>wp||t>Tp)return m="too large",!1;let n=Object.keys(e.attrs);if(n.length>Ep||!n.every(t=>(um.has(t)||dm(t))&&(lm.has(t)||e.attrs[t].length<=Dp)))return!1;if(f+=fm(e),p+=e.name==="text"?e.text.length:0,f>Op||p>kp)return m="too large",!1;let r=e.attrs.id;if(r!==void 0){if(u.has(r))return!1;u.add(r),Jp.get(e.name)?.has("stop")&&l.set(r,"g"+(l.size+1))}return e.children.every(n=>Yp.has(n.name)||Jp.get(e.name)?.has(n.name)&&h(n,t+1))};if(!h(c,1))return{refused:m};let g=d*Fp+f*Ip+p*Lp;if(g>Wp||g>t.transcodeWork)return{refused:g>Wp?"too large":"over budget"};let _=0,v=0,y=0,b=!1,S=!1,C=1,w={width:1,join:"miter",limit:4,filled:!0},E=e=>rf(c.attrs[e]??"?").replace(/^([\d.]+)px$/,"$1"),D=df(c.attrs.viewBox??"0 0 "+E("width")+" "+E("height")),[O=0,k=0]=D.length===4&&D.every((e,t)=>pf(e)>=0&&(t<2||!e.includes("-")))&&!c.attrs.preserveAspectRatio?.includes("slice")?D.slice(2).map(Number):[],A=O*k,j=0,M=0,N=0,P=new Set,F=0,ee=0,te=0,ne=0,re=()=>{let e=Math.ceil(F)-ee;if(F>Wp)m="too large";else if(s(t,"transcodeWork",e))return ee+=e,!0;else m="over budget";return!1},ie=(e,t)=>{if(!/^[\w #.,%()+\t\n\r-]*$/.test(e))return;let n="",r=0;for(let i=e.indexOf("(");i>=0;i=e.indexOf("(",i+1)){let a=i;for(;a>0&&i-a<12&&/[\w-]/.test(e.charAt(a-1));)a--;let o=e.slice(a,i);if(!t.has(o))return;if(o==="url"){let t=e.indexOf(")",i),a=/^\s*#([\w.-]+)\s*$/.exec(e.slice(i+1,t))?.[1];if(a===void 0||t<0)return;_++,F+=Hp,n+=e.slice(r,i+1)+"#"+(l.get(a)??pm),r=t}}return rf(n+e.slice(r))},ae=e=>{let t=e.split(",").map(rf);if(t.every(e=>/^(?:[\w -]+|'[\w -]+'|"[\w -]+")$/.test(e))){for(let e of t){let t=e.replace(/['"]/g,"").toLowerCase();if(rm.has(t))return t;if(im.has(t))return e+", "+im.get(t)}return""}},oe=(e,t,n)=>{let r=t.length>Dp;if(!r&&jp.has(rf(t).toLowerCase()))return"";let i=r?void 0:sf(t),a=mf(e,!0),o=i?.reduce((e,t)=>e+Number(t),0)??1;if(o===0)return"";let s=i&&i.length<=Mp&&a?i.length*(a.length/o+2*a.pieces):1/0;return!i||v+s>Np?(b||=n,""):(v+=s,y+=n?s:0,F+=s*Vp,i.join(" "))},se=(e,t,n)=>{let r=dm(e),i=r?"":rf(t);return e==="xmlns"?t===Sp?"":void 0:r?"":Zp.has(e)?/^[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d{1,3})?(?:[a-z]{2,3}|%)?$/i.test(i)?i:void 0:Qp.has(e)?/^[a-zA-Z0-9][a-zA-Z0-9 -]*$/.test(i)?i:void 0:cm.has(e)?/^[a-zA-Z0-9 .,+-]*$/.test(i)?i:void 0:$p.has(e)?ie(t,n?em:tm):om.has(e)?ie(t,sm):e==="font-family"?ae(t):void 0},ce=(e,t,n)=>{if(F+=Fp+fm(e)*Ip,!re())return;let r=[...n],i=Jp.has(e.name)||e.name==="text",[a,o,s]=[S,C,w],u=t=>e.attrs["stroke-"+t],d=(e,t,n)=>{let r=u(e);return r===void 0?t:r.includes("-")||!(pf(r)>=n)?NaN:pf(r)};w={width:d("width",w.width,0),join:rf(u("linejoin")??w.join),limit:d("miterlimit",w.limit,1),filled:e.attrs.fill===void 0?w.filled:rf(e.attrs.fill)!=="none"},S||=e.name==="defs"||e.name.endsWith("Gradient");let f=e.attrs.transform??"";C*=e===c&&f!==""?NaN:ff(f);let p=e.attrs.stroke,m=p===void 0?t:rf(p)!=="none";e.attrs.opacity!==void 0&&(i||m)&&(F+=Up,!S&&(i||w.filled&&e.name!=="line")&&(te++,ne++));let h="<"+e.name+(e===c?' xmlns="'+Sp+'"':"");for(let t of Object.keys(e.attrs)){let n=e.attrs[t],a=t==="id"?l.get(n)??"":t==="stroke-dasharray"?oe(e,n,!S&&(i||m)):se(t,n,i);if(a===void 0)return;am.includes(t)&&(r[am.indexOf(t)]=a),t==="transform"&&/scale|matrix|skew/.test(a)&&(r[am.length]=(r[am.length]??"")+a),a!==""&&(F+=a.length,h+=" "+t+'="'+sd(a)+'"')}if(!S&&!Jp.has(e.name)){let t=mf(e),n=A>0&&Number.isFinite(C)?t:void 0,[i,a]=[(n?.length??NaN)*C,w.width*C],o=/^(round|bevel)$/.test(w.join)?1:w.limit,s=(i+(n?.corners??NaN)*o*a)*a,c=w.filled&&e.name!=="line",l=r[am.indexOf("font-size")]??"16",u=l.includes("-")?NaN:pf(l.replace(/^([\d.]+)px$/,"$1"))*C,d=e.name==="text"?e.text.length*u*u:(i/2)**2,f=t=>e.attrs[t]?.includes("url(")?6:1,[p,h]=[c?f("fill"):0,m?f("stroke"):0];if(te+=p*(A>0&&d<=A?d/A:1)+h*(s<=A?s/A:1),ne+=p+h,n&&(c||m))j+=i/Math.max(O,k),M+=n.corners;else if((c||m)&&e.name==="text")M+=4;else if(c||m){let n=e.attrs.d??e.attrs.points??"";N+=t?.corners??Math.max(8,n.length/1.5)}}let g="";if(e.name==="text"){g=sd(rf(e.text)),P.add(r.join("|"));for(let t of e.text){let e=t.codePointAt(0);F+=e>=8592&&e<=11263||e>65535||e===65039||e===8419?zp:m?Rp:Lp}}for(let t of e.children){if(Yp.has(t.name))continue;let n=Jp.get(e.name)?.has(t.name)?ce(t,m,r):void 0;if(n===void 0)return;g+=n}return[S,C,w]=[a,o,s],g?h+">"+g+"</"+e.name+">":h+"/>"},I=ce(c,!1,[]);return I===void 0?{refused:m}:_>Ap||P.size>Pp?{refused:"too large"}:(F+=P.size*Bp,re()?{bytes:new TextEncoder().encode(I),work:ee,fills:te,layers:ne,dashes:y,run:[0,0,j],spans:[M,N],...A>0?{frame:[O/Math.max(O,k),k/Math.max(O,k)]}:{},...b?{partly:!0}:{}}:{refused:m})}var hm=12e6,gm=65536,_m=1048576,vm={ImageWidth:256,ImageLength:257,BitsPerSample:258,Compression:259,PhotometricInterpretation:262,StripOffsets:273,Orientation:274,SamplesPerPixel:277,RowsPerStrip:278,StripByteCounts:279,PlanarConfiguration:284,Predictor:317,ColorMap:320,TileWidth:322,ExtraSamples:338,SampleFormat:339,ICCProfile:34675},ym=new Set(Object.values(vm)),bm=1,xm=5,Sm=32773,Cm=[8,32946],wm=128,Tm=Error("full");function Em(e,t){let n=0,r=new Jn({raw:!1,chunkSize:Math.min(t.length,16384)||1});r.onData=e=>{v(e.length);let r=e.subarray(0,t.length-n);if(t.set(r,n),n+=r.length,n===t.length)throw Tm};try{for(let t=0;!r.ended&&t<e.length;t+=16384)v(16384),r.push(e.subarray(t,t+16384),t+16384>=e.length)}catch(e){if(e!==Tm)throw e}return n===t.length}function Dm(e,t){let n=0,r=0;for(let i=65536;n<e.length&&r<t.length;){n+r>=i&&(v(65536),i=n+r+65536);let a=e[n++];if(a<128){let i=Math.min(n+a+1,e.length);for(;n<i&&r<t.length;)t[r++]=e[n++]}else if(a>128){let i=e[n++]??0;for(let e=257-a;e>0&&r<t.length;e--)t[r++]=i}}}function Om(){let e={prefix:new Uint16Array(4096),suffix:new Uint8Array(4096),first:new Uint8Array(4096),length:new Uint16Array(4096)};for(let t=0;t<256;t++)e.suffix[t]=t,e.first[t]=t,e.length[t]=1;return e}function km(e,t,n){let{prefix:r,suffix:i,first:a,length:o}=n,s=258,c=9,l=-1,u=0,d=0,f=0,p=0;for(let n=65536;p<t.length;){for(f+p>=n&&(v(65536),n=f+p+65536);u<c;){if(f>=e.length)return;d=(d<<8|e[f++])&0xffffff,u+=8}let m=d>>u-c&(1<<c)-1;if(u-=c,m===257)return;if(m===256){s=258,c=9,l=-1;continue}if(l<0){if(m>255)return}else if(s<4096){if(m>s)return;r[s]=l,i[s]=a[m===s?l:m],a[s]=a[l],o[s]=o[l]+1,s++}else if(m>=s)return;let h=o[m],g=m;for(let e=p+h-1;e>=p;e--)e<t.length&&(t[e]=i[g]),g=r[g];p+=h,l=m,s>=(1<<c)-1&&c<12&&c++}}function Am(e,t,n,r){let i=new DataView(e.buffer),a=new Uint8Array(e.length/2);v(a.length);for(let e=0;e<a.length;e++){let o=i.getUint16(2*e,t);n&&e%r>=n&&(o=o+i.getUint16(2*(e-n),t)&65535,i.setUint16(2*e,o,t)),a[e]=o>>8}return a}function jm(e,t){if(e.length<8)return{refused:"damaged"};let n=e[0]===73&&e[1]===73;if(!n&&(e[0]!==77||e[1]!==77))return{refused:"damaged"};let r=new DataView(e.buffer,e.byteOffset,e.byteLength),i=e=>r.getUint16(e,n),a=e=>r.getUint32(e,n);if(i(2)!==42)return{refused:"damaged"};let o=a(4);if(o+2>e.length)return{refused:"damaged"};let c=i(o);if(o+2+c*12>e.length)return{refused:"damaged"};T((e.length>>6)+1,t);let l=e=>s(t,"transcodeWork",e);if(!l(c))return{refused:"over budget"};let u=new Map;for(let t=0;t<c;t++){let n=o+2+t*12,r=i(n);if(!ym.has(r)||u.has(r))continue;let s=r===vm.ICCProfile&&i(n+2)===7,c=i(n+2)===3?2:i(n+2)===4?4:+!!s,l=a(n+4);if(!c||!l)continue;let d=l*c<=4?n+8:a(n+8);if(d+l*c>e.length)return{refused:"damaged"};u.set(r,{at:d,size:c,count:l})}let d=(e,t)=>e.size===2?i(e.at+t*2):a(e.at+t*4),f=(e,t)=>{let n=u.get(e);return n?d(n,0):t},p=(e,t)=>{let n=u.get(e);if(!(!n||n.count<t||!l(t)))return Array.from({length:t},(e,t)=>d(n,t))},m=f(vm.ImageWidth,0),h=f(vm.ImageLength,0);if(m<1||h<1)return{refused:"damaged"};if(m*h>hm)return{refused:"too large"};let g=f(vm.SamplesPerPixel,1),_=f(vm.PhotometricInterpretation,1),y=_===5&&g>=4,b=f(vm.Compression,bm),x=f(vm.Orientation,1);if(g<1||g>5||_>3&&!y||_===2&&g<3||f(vm.PlanarConfiguration,1)!==1||f(vm.SampleFormat,1)>(f(vm.BitsPerSample,1)===8?2:1)||f(vm.Predictor,1)>2||u.has(vm.TileWidth)||x<1||x>8||b!==bm&&b!==xm&&b!==Sm&&!Cm.includes(b))return{refused:"unsupported"};let S=u.get(vm.BitsPerSample),C=f(vm.BitsPerSample,1);for(let e=0;e<Math.min(S?.count??0,g);e++)if(d(S,e)!==C)return{refused:"unsupported"};if(C!==8&&(C!==16||_===3))return{refused:"unsupported"};let w=u.get(vm.ICCProfile),E;if(w?.size===1&&_>=2&&w.count<=_m){let t=e.subarray(w.at,w.at+w.count);if(String.fromCharCode(...t.subarray(16,20))==="RGB "){if(!l((w.count>>6)+1))return{refused:"over budget"};E=t}}let D=Math.min(f(vm.RowsPerStrip,h),h);if(D<1)return{refused:"damaged"};let O=Math.ceil(h/D);if(O>gm)return{refused:"too large"};if(t.transcodeWork<O*2+768||t.transcodePixels<m*h)return{refused:"over budget"};let k=p(vm.StripOffsets,O),A=p(vm.StripByteCounts,O);if(!k||!A||A.reduce((e,t)=>e+t,0)>e.length)return{refused:"damaged"};let j=_===3?p(vm.ColorMap,768):void 0;if(_===3&&!j)return{refused:"damaged"};if(!s(t,"transcodePixels",m*h))return{refused:"over budget"};let M=f(vm.Predictor,1),N=y?4:_===2?3:1,P=g>N?f(vm.ExtraSamples,0):0,F=x>=5?h:m,ee=(e,t)=>{switch(x){case 2:return t*F+(m-1-e);case 3:return(h-1-t)*F+(m-1-e);case 4:return(h-1-t)*F+e;case 5:return e*F+t;case 6:return e*F+(h-1-t);case 7:return(m-1-e)*F+(h-1-t);case 8:return(m-1-e)*F+t;default:return t*F+e}},te=Om(),ne=new Uint8Array(m*h*4),re=m*g;for(let t=0;t<O;t++){let r=Math.min(D,h-t*D),i=k[t],a=A[t];if(i+a>e.length)return{refused:"damaged"};let o=e.subarray(i,i+a),s=new Uint8Array(r*re*C/8);if(b===bm)s.set(o.subarray(0,s.length));else if(b===xm)km(o,s,te);else if(b!==Sm){if(!l(wm))return{refused:"over budget"};if(!Em(o,s))return{refused:"damaged"}}else Dm(o,s);let c=C===8?s:Am(s,n,M===2?g:0,re);for(let e=0;e<r;e++){let n=e*re;if(M===2&&C===8)for(let e=g;e<re;e++)c[n+e]=c[n+e]+c[n+e-g]&255;for(let r=0;r<m;r++){r&65535||v(Math.min(m-r,65536));let i=ee(r,t*D+e)*4,a=n+r*g,o=c[a];if(_===2)ne[i]=o,ne[i+1]=c[a+1],ne[i+2]=c[a+2];else if(y){let e=255-c[a+3];for(let t=0;t<3;t++)ne[i+t]=(255-c[a+t])*e/255}else if(j)ne[i]=j[o]>>8,ne[i+1]=j[256+o]>>8,ne[i+2]=j[512+o]>>8;else{let e=_===0?255-o:o;ne[i]=ne[i+1]=ne[i+2]=e}let s=P?c[a+N]:255;if(ne[i+3]=s,P===1&&s>0&&s<255)for(let e=0;e<3;e++)ne[i+e]=Math.min(255,Math.round(ne[i+e]*255/s))}}}return{bytes:nf(ne,F,m*h/F,E)}}var Mm=67108864,Nm=32e6,Pm=100,Fm=F({"image/png":"image","image/jpeg":"image","image/gif":"image","image/webp":"image","image/bmp":"image","image/svg+xml":"image","image/x-emf":"image","image/x-wmf":"image","image/tiff":"image","video/mp4":"video","video/webm":"video","video/quicktime":"video","audio/mpeg":"audio","audio/mp4":"audio","audio/wav":"audio","font/ttf":"font","font/otf":"font","font/woff":"font","font/woff2":"font"});function Im(e,t,n){let r=n?up(e):void 0,i=r&&yp(r,t,!0);return i?.bytes&&!i.partly?i:lp(e,t,n)}var Lm=F({"image/tiff":{to:"image/png",run:jm},"image/x-wmf":{to:"image/svg+xml",run:Im},"image/x-emf":{to:"image/svg+xml",run:yp}}),Rm=F({png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp",bmp:"image/bmp",svg:"image/svg+xml",emf:"image/x-emf",wmf:"image/x-wmf",tif:"image/tiff",tiff:"image/tiff",mp4:"video/mp4",m4v:"video/mp4",webm:"video/webm",mov:"video/quicktime",mp3:"audio/mpeg",m4a:"audio/mp4",wav:"audio/wav",ttf:"font/ttf",otf:"font/otf",woff:"font/woff",woff2:"font/woff2",fntdata:"font/ttf"}),zm=e=>e==="over budget"?"pictures-over-allowance":e==="too large"?"picture-over-cap":"picture-not-converted",Bm=class{cache=new Map;misplaced=new Set;wasted=0;room;largest;source;warnings;budgets;forgiving;constructor(e,t,n,r=1/0,i=!1){this.forgiving=i,this.source=e,this.warnings=t,this.budgets=n,this.room=n.mediaBytes,this.largest=r}resolve(e,t){this.cache.has(e)||this.cache.set(e,this.kept(e));let n=this.cache.get(e);if(n&&Fm[n.type]!==t)this.misplaced.has(t+" "+e)||this.warnings.add("picture-type-refused",e),this.misplaced.add(t+" "+e);else return n}kept(e){let t=()=>{this.warnings.add("pictures-over-allowance",e)};if(this.source.sizeOf(e)>this.room)return t();let n=this.make(e);if(!n)return;let r=Fm[n.type]==="font",i=Math.min(this.room,r?1/0:this.largest);return n.bytes.length>i?t():(this.room-=n.bytes.length,n)}typeOf(e,t){let n=e.slice(e.lastIndexOf(".")+1).toLowerCase(),r=Cf(t),i=this.source.contentTypeOf(e)??Rm[n];return r==="video/mp4"&&i==="audio/mp4"?i:r??i}make(e){let t=this.source.has(e),n=n=>{this.wasted+=+!!t,this.warnings.add(n,e)};if(t&&this.wasted>=Pm)return n("pictures-over-allowance");let r=this.source.maybeBytes(e);if(!r)return n(t?"picture-unreadable":"picture-missing");let i=this.typeOf(e,r);if(!i||!Fm[i])return n("picture-type-refused");if(r.length>Mm)return n("picture-over-cap");try{let t=Lm[i];if(t){let e=this.budgets.transcodeWork,i=t.run(r,this.budgets,this.forgiving);if(i.bytes){let n=wf(t.to,i.bytes);return{type:t.to,bytes:i.bytes,...n===void 0?{}:{pixels:n},...t.to==="image/svg+xml"?{work:e-this.budgets.transcodeWork,fills:i.fills??0,layers:i.layers??0,dashes:i.dashes??0,hairDashes:i.hairDashes,frame:i.frame,run:i.run,spans:i.spans??[0,0],partly:i.partly}:{}}}return n(zm(i.refused))}if(i==="image/svg+xml"){if(r.length>this.budgets.svgParseWork){this.warnings.add("pictures-over-allowance",e);return}let t=mm(r,this.budgets);return"refused"in t?n(zm(t.refused)):{type:i,...t}}}catch(e){if(x(this.budgets))throw e;return n("picture-unreadable")}if(Cf(r)===void 0)return n("picture-unreadable");if(Fm[i]!=="image")return{type:i,bytes:r};let a=wf(i,r);return a===void 0?n("picture-unreadable"):a>Nm?n("picture-over-cap"):{type:i,bytes:r,pixels:a}}};function X(e){return G(e)+"px"}function Vm(e){return'url("'+e+'")'}function Hm(e){let t=e.stops.map(e=>e.color+" "+G(e.pos*100)+"%").join(", ");if(e.radial){let n=e.focus?G(e.focus.x*100)+"% "+G(e.focus.y*100)+"%":"center";return"radial-gradient("+(e.circle?"circle":"ellipse")+" farthest-corner at "+n+", "+t+")"}return"linear-gradient("+G(e.angleDeg)+"deg, "+t+")"}function Um(e){return e.stops[Math.floor(e.stops.length/2)]?.color??"transparent"}function Wm(e){if(!e||e.type==="none")return[];switch(e.type){case"solid":return[["background",e.color]];case"gradient":return[["background",Hm(e)]];case"pattern":{if(e.lines.length===0)return[["background",e.blend]];let t={h:180,v:90,up:135,down:45};return[["background",e.lines.map(n=>"repeating-linear-gradient("+t[n]+"deg, "+e.fg+" 0 "+e.thick+"px, transparent "+e.thick+"px "+e.pitch+"px)").join(", ")+", "+e.bg]]}}}function Gm(e,t){let n=e=>"linear-gradient("+e+", "+e+")",r=e.duotone?[["background-image",n(e.duotone[0])+", "+n(e.duotone[1])+", "+Vm(t)],["background-blend-mode","screen, multiply, normal"]]:[["background-image",Vm(t)]];return e.tile?[...r,["background-repeat","repeat"]]:[...r,["background-size","100% 100%"],["background-repeat","no-repeat"]]}function Km(e){return e!==void 0&&e<1?[["opacity",String(G(Math.max(e,0)))]]:[]}function qm(e){return e?[["border",X(e.width)+" "+e.dash+" "+e.color]]:[]}var Jm=40,Ym=14;function Xm(e,t=Jm){let n=Math.min(Math.max(e.blur,0),t);return X(e.dx)+" "+X(e.dy)+" "+X(n)+" "+e.color}function Zm(e,t){let n=Math.min(Math.max(t?.blur??0,0),Jm),r=[...t?["0px 0px "+X(n)+" "+X(G(n/2))+" "+t.color]:[],...e?[Xm(e)]:[]];return r.length>0?[["box-shadow",r.join(", ")]]:[]}function Qm(e,t,n,r){let i=X(G(Math.min(Math.max(e,0),Jm,t/2,n/2))),a=e=>"linear-gradient(to "+e+", transparent, #000 "+i+", #000 calc(100% - "+i+"), transparent)";return r?[["mask-image","radial-gradient(closest-side, #000 calc(100% - "+i+"), transparent)"]]:[["mask-image",a("right")+", "+a("bottom")],["mask-composite","intersect"]]}function $m(e,t){let n=e=>Xm(e,Ym),r=[...t?[n(t),n(t)]:[],...e?[n(e)]:[]];return r.length>0?[["text-shadow",r.join(", ")]]:[]}function eh(e){return"blur("+X(G(Math.min(Math.max(e,0),Jm)))+")"}function th(e,t){let n=[...t?[t,t]:[],...e?[e]:[]].map(e=>"drop-shadow("+Xm(e)+")");return n.length>0?[["filter",n.join(" ")]]:[]}function nh(e,t,n){let r=[];return e&&r.push("rotate("+G(e)+"deg)"),t&&r.push("scaleX(-1)"),n&&r.push("scaleY(-1)"),r.length===0?[]:[["transform",r.join(" ")]]}var rh=F({Calibri:"Carlito","Calibri Light":"Carlito",Cambria:"Caladea",Arial:"Liberation Sans",Helvetica:"Liberation Sans","Times New Roman":"Liberation Serif","Courier New":"Liberation Mono"}),ih=F({Arial:"sans-serif",Helvetica:"sans-serif",Calibri:"sans-serif","Segoe UI":"sans-serif",Verdana:"sans-serif",Tahoma:"sans-serif","Times New Roman":"serif",Times:"serif",Cambria:"serif",Georgia:"serif",Garamond:"serif","Courier New":"monospace",Consolas:"monospace",Menlo:"monospace"});function ah(e){return e.slice(0,256).replace(/[^\p{L}\p{M}\p{N} _-]/gu,"").trim().slice(0,64)}function oh(e){return/\bmono\b|monospace|monaco|courier|consol|\bcode\b|menlo|terminal|typewriter/i.test(e)?"monospace":/sans|grotesk|gothic/i.test(e)?"sans-serif":/serif|roman|times|georgia|garamond|cambria|palatino|bookman|baskerville|caslon|didot|bodoni|minion|lora|merriweather|playfair|tiempos|century school|book antiqua|constantia/i.test(e)?"serif":"sans-serif"}function sh(e,t){let n=e??t;if(!n)return"sans-serif";let r=ah(n);if(!r)return"sans-serif";let i=ih[r]??oh(r),a=rh[r];return"'"+r+"', "+(a?"'"+a+"', ":"")+i+", 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji'"}function ch(e){let t=0,n=0,r=0,i=0,a=0,o=(e,i)=>{t+=Math.hypot(e-n,i-r),n=e,r=i};for(let[,s,c]of e.matchAll(/([A-Za-z])([^A-Za-z]*)/g)){let e=c.trim().split(/[\s,]+/).map(Number);switch(s){case"M":case"L":case"C":case"Q":if(e.length%2)return 1/0;s==="M"&&(n=i=e[0],r=a=e[1]);for(let t=0;t+1<e.length;t+=2)o(e[t],e[t+1]);break;case"A":case"a":{if(e.length!==7)return 1/0;let i=Math.abs(e[0]),a=Math.abs(e[1]),c=e[5]+(s==="a"?n:0),l=e[6]+(s==="a"?r:0),u=Math.hypot(c-n,l-r),d=Math.max(1,u/(2*Math.min(i,a)));i>0&&a>0&&(t+=4*(i+a)*d),o(c,l);break}case"Z":o(i,a);break;default:return 1/0}}return t>=0?t:1/0}function lh(e){let t={left:0,up:0,right:0,down:0},n=0,r=0,i=[0,0],a=(e,n,r=0)=>{t.left=Math.max(t.left,r-e),t.up=Math.max(t.up,r-n),t.right=Math.max(t.right,e+r),t.down=Math.max(t.down,n+r)},o={left:1/0,up:1/0,right:1/0,down:1/0};for(let[,t,s]of e.matchAll(/([A-Za-z])([^A-Za-z]*)/g)){let e=s.trim().split(/[\s,]+/).map(Number);switch(t){case"M":case"L":case"C":case"Q":if(e.length%2)return o;for(let t=0;t+1<e.length;t+=2)n=e[t],r=e[t+1],a(n,r);i=t==="M"?e:i;break;case"A":case"a":{if(e.length!==7)return o;let i=e[5]+(t==="a"?n:0),s=e[6]+(t==="a"?r:0);dh(n,r,i,s,e,a),n=i,r=s,a(n,r);break}case"Z":n=i[0],r=i[1];break;default:return o}}return t.left+t.up+t.right+t.down>=0?t:o}function uh(e){let t={left:1/0,up:1/0,right:-1/0,down:-1/0},n=0,r=0,i=[0,0],a=(e,n,r=0)=>{t.left=Math.min(t.left,e-r),t.up=Math.min(t.up,n-r),t.right=Math.max(t.right,e+r),t.down=Math.max(t.down,n+r)},o={w:1/0,h:1/0};for(let[,t,s]of e.matchAll(/([A-Za-z])([^A-Za-z]*)/g)){let e=s.trim().split(/[\s,]+/).map(Number);switch(t){case"M":case"L":case"C":case"Q":if(e.length%2)return o;for(let t=0;t+1<e.length;t+=2)n=e[t],r=e[t+1],a(n,r);i=t==="M"?e:i;break;case"A":case"a":{if(e.length!==7)return o;let i=e[5]+(t==="a"?n:0),s=e[6]+(t==="a"?r:0);if(e[0]===e[1]&&e[3]===0){let e=Math.hypot(i-n,s-r)/2;a(n,r,e),a(i,s,e)}else dh(n,r,i,s,e,a);n=i,r=s,a(n,r);break}case"Z":n=i[0],r=i[1];break;default:return o}}let[s,c]=[t.right-t.left,t.down-t.up];return s>=0&&c>=0?{w:s,h:c}:o}function dh(e,t,n,r,i,a){let o=Math.abs(i[0]),s=Math.abs(i[1]);if(!(o>0&&s>0)||e===n&&t===r)return;let c=i[2]*Math.PI/180,[l,u]=[Math.cos(c),Math.sin(c)],d=l*(e-n)/2+u*(t-r)/2,f=-u*(e-n)/2+l*(t-r)/2,p=Math.sqrt(d*d/(o*o)+f*f/(s*s));p>1&&(o*=p,s*=p);let m=o*o*f*f+s*s*d*d,h=(i[3]===i[4]?-1:1)*Math.sqrt(Math.max(0,(o*o*s*s-m)/m)||0),g=l*(h*o*f/s)+u*(h*s*d/o)+(e+n)/2,_=u*(h*o*f/s)-l*(h*s*d/o)+(t+r)/2;i[2]===0?(a(g-o,_-s),a(g+o,_+s)):a(g,_,Math.max(o,s))}var fh={element:1,inline:1,plain:1,"color-glyph":1,segments:1,picture:.9,tiled:.9,clip:.9,"dotted-border":.75,gradient:.65,pattern:.65,blend:.65,mark:1,"picture-pattern":.9,"text-clip":.65,vector:.9,dashes:.75,"capped-dashes":.75,mask:.5,"box-shadow":.5,"text-shadow":.5,filter:.5},ph={blurred:800,fills:400,pictures:400,cuts:100,dottedBorders:100,boxes:12e3,runs:12e3,segments:5e4,outline:1e4,largeLetters:200,colorGlyphs:1e3,letters:5e4,fonts:300,columns:1e3,walked:5e4,held:5e4},mh={segments:5e3,px:12},hh={element:"boxes",inline:"runs",plain:void 0,"color-glyph":"colorGlyphs",segments:"segments",picture:"pictures",tiled:void 0,clip:"cuts","dotted-border":"dottedBorders",gradient:"fills",pattern:"fills",blend:"fills",mark:void 0,"picture-pattern":void 0,"text-clip":void 0,vector:void 0,dashes:void 0,"capped-dashes":void 0,mask:"blurred","box-shadow":"blurred","text-shadow":"blurred",filter:"blurred"},gh=.2,[_h,vh]=[50,80];function yh(e,t,n,r){let i=(e,t,n)=>Math.min(Math.abs(e)+n,t),a=(a=0)=>i(Math.max(Math.abs(t),e.w??0),r.w,a)*i(Math.max(Math.abs(n),e.h??0),r.h,a)/1e3,o=(e,t,n=Math.hypot(r.w,r.h))=>10*e+Math.min(t,e*n)/4,s=e.blur??0,c=1500+80*a(3*s)*(1+s/10);switch(e.kind){case"element":return 100;case"inline":return 60;case"plain":return 2*a();case"color-glyph":return 1e3+1200*a();case"segments":return o(e.n??0,e.length??0);case"picture":return 30*a();case"tiled":return 10*a();case"clip":return 15*a();case"dotted-border":return 30*(i(t,r.w,0)+i(n,r.h,0))/Math.max(e.width??1,.1);case"gradient":return 12*a();case"pattern":case"mark":case"picture-pattern":return 20*a();case"dashes":return(e.n??0)*_h;case"capped-dashes":return(e.n??0)*vh;case"vector":{let s=Math.min((e.n??0)*a(),(e.spread??1/0)/1e3),[c=0,l=0]=e.dashes??[],[u=0,d=0]=e.spans??[],f=Math.hypot(i(t,r.w,0),i(n,r.h,0));return 2*s+c*_h+l*vh+o(u,e.length??1/0,f)+o(d,1/0,f)}case"text-clip":return 120*a();case"blend":return 50*a();case"mask":return 90*a();case"box-shadow":return(e.askew||4*s>=Math.min(Math.abs(t),Math.abs(n))?130:3)*a(3*s);case"text-shadow":return c-1500;case"filter":return c}}function bh(e,t){let n=0;for(let r of e.matchAll(t))n++;return n}function xh(e){let t=e.trim()===""?[]:e.trim().split(/[\s,]+/),n="";for(let e=0;e+1<t.length;e+=2)n+=(e===0?"M":"L")+t[e]+" "+t[e+1];return n}function Sh(e){return Math.max(bh(e,/[A-Za-z]/g),Math.ceil(bh(e,/[\d.]+/g)/7))}function Ch(e){let t=Th?.get(e);return{kind:"segments",n:t?.segments??Sh(e),length:t?.length??ch(e)}}function wh(e){return{segments:Sh(e),length:ch(e),reach:lh(e)}}var Th;function Eh(e,t){let n=Th;Th=e;try{return t()}finally{Th=n}}var Dh=RegExp("\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|\\p{Emoji_Modifier_Base}\\p{Emoji_Modifier}|\\p{Extended_Pictographic}\\uFE0F?[\\u{E0020}-\\u{E007F}]*|\\p{Regional_Indicator}|\\p{Emoji_Modifier}|\\uFE0F|\\u20E3|[\\u{E0020}-\\u{E007F}]","gu");function Oh(e){return bh(e,Dh)}var kh=["Greek","Cyrillic","Armenian","Hebrew","Arabic","Syriac","Thaana","Nko","Devanagari","Bengali","Tamil","Thai","Hangul","Georgian","Ethiopic"].map(e=>"\\p{Script="+e+"}"),Ah="\\p{Script=Latin}\\p{Nd}",jh="\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Bopomofo}",Mh=Ah+jh+kh.join(""),Nh=new RegExp(["["+Ah+"]","["+jh+"]",...kh.map(e=>"(?:(?!\\p{Nd})"+e+")"),"(?:(?!["+Mh+"])\\p{L})"].map(e=>e+"+").join("|"),"gu"),Ph=RegExp("([\\p{L}"+Mh+"]+)|[^\\p{L}"+Mh+"]+","gu"),Fh=/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]+/g;function Ih(e,t=1/0){let n=e.length-e.replace(Fh,"").length,r=0;for(let i of e.replace(Ph,"$1").matchAll(Nh))if(n+r++>t)break;return n+Math.max(0,r-1)}var Lh=4;function Rh(e,t){let n=Lh*Math.abs(t);return{w:e.left+e.right+n,h:e.up+e.down+n}}function zh(e){let t=/^<svg [^>]* font-family="([^"]*)"/.exec(e)?.[1];return Array.from(e.matchAll(/<text( [^>]*)>([^<]*)/g),([,e="",n=""])=>({face:/ font-family="([^"]*)"/.exec(e)?.[1]??t,size:parseFloat(/ font-size="([^"]*)"/.exec(e)?.[1]??""),text:n}))}function Bh(e){return(/ d="([^"]*)"/.exec(e)?.[1]??"")+xh(/ points="([^"]*)"/.exec(e)?.[1]??"")+(e.startsWith("<polygon ")?"Z":"")}function Vh(e,t,n,r,i=1){let a=(e,i)=>yh({kind:"plain"},Math.min(e,t),Math.min(i,n),r),o=a(t,n),s=e.length*gh;for(let[i,c]of e.matchAll(/<(circle|ellipse|line|path|polygon|polyline|rect) [^>]*>/g)){let e=e=>{let t=i.indexOf(" "+e+'="');return t<0?0:parseFloat(i.slice(t+e.length+3))};s+=200;let l=i.includes(' fill="none"'),[u,d]=[t,n],f;if(c==="circle")u=d=2*Math.abs(e("r"));else if(c==="rect")[u,d]=[Math.abs(e("width")),Math.abs(e("height"))];else if(c==="line")[u,d]=[0,0],f=Math.abs(e("x2")-e("x1"))+Math.abs(e("y2")-e("y1"));else if(c!=="ellipse"){let e=Bh(i),a=Ch(e);s+=yh(a,t,n,r),l||({w:u,h:d}=uh(e)),f=Math.min(a.length??0,(a.n??0)*Math.hypot(r.w,r.h))}let p=(f??2*(u+d))*Math.abs(e("stroke-width"));o+=(l?0:a(u,d))+Math.min(2*p/1e3,a(t,n))}for(let{size:t,text:n}of zh(e)){let e=Oh(n),i=e=>yh({kind:e},t,1.2*t,r);s+=(1+Ih(n))*i("inline"),o+=(n.length-e)*i("plain")+e*i("color-glyph")}return i*i*o+i*s}function Hh(e){return Array.from(e.matchAll(/<(?:circle|ellipse|line|path|polygon|polyline|rect) [^>]*>/g),([e])=>[{kind:"element"},Ch(Bh(e))]).concat(zh(e).map(({text:e})=>[...Array(Oh(e)).fill({kind:"color-glyph"}),...Array(1+Ih(e)).fill({kind:"inline"})])).flat()}var Uh=[],Wh=300;function Gh(e,t){return Array.from(t.matchAll(/-?[\d.]+px -?[\d.]+px ([\d.]+)px/g),t=>({kind:e,blur:Number(t[1])}))}function Kh(e,t){return t.length>0?t:[{kind:e,blur:Wh}]}function qh(e){return e.includes("repeating-linear-gradient(")?[{kind:"pattern"}]:e.includes("url(")?[{kind:"picture"}]:e.includes("-gradient(")?[{kind:"gradient"}]:[{kind:"plain"}]}function Jh(e){return/dotted|dashed/.test(e)?[{kind:"dotted-border",width:Number(/^([\d.]+)px/.exec(e)?.[1])}]:[{kind:"plain"}]}var Yh={"-webkit-background-clip":"free","align-self":"free",background:qh,"background-blend-mode":()=>[{kind:"blend"}],"background-clip":()=>[{kind:"text-clip"}],"background-color":()=>[{kind:"plain"}],"background-image":qh,"background-repeat":e=>e==="repeat"?[{kind:"tiled"}]:Uh,"background-size":"free",border:Jh,"border-bottom":Jh,"border-collapse":"free","border-left":Jh,"border-radius":"free","border-right":Jh,"border-top":Jh,"box-shadow":e=>Kh("box-shadow",Gh("box-shadow",e)),"clip-path":e=>[{kind:"clip"},Ch(/^path\('([^']*)'\)$/.exec(e)?.[1]??e)],color:"free","column-count":"free","column-gap":"free",direction:"free",display:"free",filter:e=>Kh("filter",[...Gh("filter",e),...Array.from(e.matchAll(/blur\(([\d.]+)px\)/g),e=>({kind:"filter",blur:Number(e[1])}))]),"font-family":"free","font-size":"free","font-style":"free","font-variant":"free","font-weight":"free",height:"free",inset:"free","justify-content":"free",left:"free","letter-spacing":"free","line-height":"free","margin-bottom":"free","margin-top":"free","mask-composite":"free","mask-image":()=>[{kind:"mask"}],"min-width":"free","object-fit":"free",opacity:"free",overflow:"free","overflow-wrap":"free",padding:"free","padding-left":"free","padding-right":"free",position:"free","tab-size":"free","table-layout":"free","text-align":"free","text-decoration":"free","text-indent":"free","text-orientation":"free","text-shadow":e=>Kh("text-shadow",Gh("text-shadow",e)),"text-transform":"free",top:"free",transform:"free","vertical-align":"free","white-space":"free",width:"free","writing-mode":"free"};function Xh(e){let t=String(e.d??"")+xh(String(e.points??"")),n=Ch(t),r=e.stroke!==void 0,i={kind:"plain",...Rh(Th?.get(t)?.reach??lh(t),r?Number(e["stroke-width"]??1):0)};return[{kind:"element"},...e.fill==="none"?[]:[i],...r?[i]:[],...n.n?[n]:[]]}var Zh=[{kind:"element"}],Qh=[{kind:"inline"}],$h={col:()=>Uh,colgroup:()=>Uh,defs:()=>Uh,section:()=>Uh,stop:()=>Uh,svg:()=>Uh,table:()=>Uh,tbody:()=>Uh,tr:()=>Uh,a:()=>Qh,br:()=>Qh,span:()=>Qh,text:()=>Qh,audio:()=>Zh,div:e=>/^(?:tx|cols|p)$/.test(String(e.class))?Uh:Zh,marker:()=>Zh,td:()=>Zh,video:()=>Zh,circle:Xh,ellipse:Xh,line:Xh,path:Xh,polygon:Xh,polyline:Xh,rect:Xh,image:()=>[{kind:"element"},{kind:"picture"}],img:()=>[{kind:"element"},{kind:"picture"}],linearGradient:()=>[{kind:"element"},{kind:"gradient"}],radialGradient:()=>[{kind:"element"},{kind:"gradient"}],pattern:()=>[{kind:"element"},{kind:"pattern"}]},eg=new Set(Object.keys({alt:"free","aria-label":"free",class:"read",colspan:"free",controls:"free",cx:"free",cy:"free",d:"read","data-autofit":"free","data-build-step":"free","data-failed":"read","data-lost":"read","data-name":"free","data-speaker-notes":"free",fill:"read","fill-opacity":"free","fill-rule":"free","font-family":"read","font-size":"read","font-style":"free","font-weight":"free",height:"free",href:"free",id:"free",lengthAdjust:"free","marker-end":"free","marker-start":"free",markerHeight:"free",markerUnits:"free",markerWidth:"free",offset:"free",orient:"free",overflow:"free",patternUnits:"free",points:"read",poster:"free",preload:"free",preserveAspectRatio:"free",r:"free",refX:"free",refY:"free",role:"free",rowspan:"free",rx:"free",ry:"free",src:"free","stop-color":"free",stroke:"read","stroke-dasharray":"free","stroke-linecap":"free","stroke-linejoin":"free","stroke-width":"read","text-anchor":"free",textLength:"free",transform:"free",viewBox:"free",width:"free",x:"free",x1:"free",x2:"free",xmlns:"free",y:"free",y1:"free",y2:"free"})),tg=new Map(Object.entries($h)),ng=new Map(Object.entries(Yh));function rg(e){let t=[];for(let[n,r]of typeof e=="object"?e:[]){let e=ng.get(n);if(e===void 0)throw TypeError(n+" is no CSS property the writer knows: list it in src/render/markup.ts, and in PROPERTIES in src/render/paint.ts say what it costs to paint");e!=="free"&&t.push(...e(r))}return t}function ig(e,t){let n=tg.get(e);if(n===void 0)throw TypeError("<"+e+"> is not in ELEMENTS in src/render/paint.ts: say there what it costs to paint");for(let e of Object.keys(t))if(e!=="style"&&!eg.has(e))throw TypeError(e+" is no attribute the writer knows: list it in src/render/markup.ts, and in ATTRIBUTES in src/render/paint.ts say whether a cost goes by it");let r=[...n(t),...rg(t.style)];return(t["data-lost"]!==void 0||t["data-failed"]!==void 0)&&r.push({kind:"mark"}),r}var ag=960,og=320;function sg(e,t){let{shownWidth:n=ag}=t;if(!(Number.isFinite(n)&&n>0))throw TypeError("shownWidth must be a finite number of px over 0");let r={...t,m:new Ur({styleAttribute:e,document:t.document,links:t.links,charge:e=>ug(r,e),painted:(e,t)=>{Sg(r,t);let n=ig(e,t);if((e==="span"||e==="a")&&(r.box.times??1)>1&&n.some(({kind:e})=>e==="mark"||hh[e]==="fills"))throw TypeError("<"+e+"> may wrap, so it can carry no gradient, pattern, blend, data-lost or data-failed: write a flat color, or enter a box of one line");for(let e of n){let t=r.paid.get(Pg(e))??0;if(t>0)r.paid.set(Pg(e),t-1);else{if(!kg(r,[e]))throw cg;Fg(r,xg(r,e))}}},lettered:e=>Fg(r,Ng(r,e)),adopted:e=>{if(r.paidChart===e)r.paidChart=void 0;else{if(!Cg(r,e))throw cg;Fg(r,Vg(r,e))}}}),fitWidth:t.width,shownWidth:Math.max(n,og),slidePaint:0,uncharged:!1,box:{w:t.width,h:t.height},paid:new Map,slideDashes:0,slideFonts:new Set,counted:new Map,wideSegments:0,slideFitText:0,askew:!1,turned:!1,lineWidth:1/0,paidChart:void 0,urls:new Map,keptUrls:0,slidePictures:new Set,slidePixels:0,slideColumnText:0,slideWork:0,marks:[],slideFits:0,slideInline:0,grants:[],replay:void 0,mirrored:!1,slideLeft:0,charging:!0,outcomes:new Map,idPrefix:"",ids:0};return r}var cg=Error("slide markup over a cap");function lg(e){return e===cg||e instanceof r&&e.code==="too-big"}function ug(e,t){if(e.slideLeft-=t,!(e.slideLeft>=0))throw cg;if(e.charging){if(!s(e.budgets,"markupBytes",t))throw cg}else e.uncharged||v(t)}function dg(e,t,n,r=!1){let i=e.replay?e.replay[e.grants.length]!==!1:s(e.budgets,t,n);return i&&t==="dashes"&&!Rg(e,[{kind:r?"capped-dashes":"dashes",n}],[])&&(i=!1,e.budgets.dashes+=e.replay?0:n),e.grants.push(i),i&&!e.replay&&t==="dashes"&&(e.slideDashes+=n),i}function fg(e){return e.buffer instanceof ArrayBuffer?e:new Uint8Array(e)}var pg=/^(blob|data):[!#-&*-;=?-[\]-~]*$/,mg="#svgView(preserveAspectRatio(none))",hg=8388608;function gg(e,t,n,r){let i=n.media.resolve(e,t);if(!i)return;let a=i.type==="image/svg+xml",o=e=>(e!==void 0&&i.partly&&(n.sink.add("dashes-drawn-solid"),n.marks.push("dashes")),e),c=[n.slidePaint,n.counted,n.paid],[l,u,d]=[n.slideWork,n.slidePixels,n.slidePictures.has(e)],f=()=>{[n.slidePaint,n.counted,n.paid]=c,[n.slideWork,n.slidePixels]=[l,u],d||n.slidePictures.delete(e)},p=()=>(n.charging&&n.reasons.add("pictures-over-allowance",e),f());[n.counted,n.paid]=[new Map(n.counted),new Map(n.paid)];let m={kind:"picture"},[h,g]=i.frame??[1,1],[_,v]=r?[Math.abs(r.w)/h,Math.abs(r.h)/g]:[1/0,1/0],y=([e,t,n]=[0,0,0])=>(e&&e*_)+(t&&t*v)+(n&&n*Math.max(_,v)),b=y(i.hairDashes)*Math.max(1,_g(n))/ku,x={kind:"vector",n:i.layers,spread:r&&(i.fills??0)*Math.abs(r.w*r.h),dashes:[b,i.dashes??0],length:y(i.run),spans:i.spans};if(t==="image"&&!Rg(n,[m,x],[m]))return p();if(i.pixels!==void 0&&!n.slidePictures.has(e)){if(n.slidePixels+i.pixels>n.budgets.slidePicturePixels)return p();n.slidePixels+=i.pixels,n.slidePictures.add(e)}if(i.work!==void 0){if(n.slideWork+i.work>n.budgets.slidePictureWork)return p();n.slideWork+=i.work}if(n.pictureUrl){let t="named "+e;if(!n.urls.has(t)){if(!s(n.budgets,"mediaBytes",i.bytes.length))return n.urls.set(t,void 0),p();let r="";try{r=n.pictureUrl(fg(i.bytes),i.type,i.pixels)}catch{}pg.test(r)?n.urls.set(t,r+(a?mg:"")):(n.reasons.add("picture-url-refused",e),n.urls.set(t,void 0))}return o(n.urls.get(t))??f()}if(n.slideInline+i.bytes.length>n.budgets.slideInlineBytes||!dg(n,"mediaBytes",i.bytes.length))return p();n.slideInline+=i.bytes.length;let S="inline "+e,C=n.urls.get(S);return C===void 0&&(C=Cu(i.type,i.bytes)+(a?mg:""),n.keptUrls+C.length<=hg&&(n.keptUrls+=C.length,n.urls.set(S,C))),n.slideLeft+=C.length,n.charging&&(n.budgets.markupBytes+=C.length),o(C)}function _g(e,t=e.shownWidth){let n=e.fitWidth>0?t/e.fitWidth:1;return e.document?Math.max(1,n):n}function vg(e){return _g(e,ag)}function yg(e,t,n){let r=mh.px/_g(e);return t<=r?t:e.wideSegments+n>mh.segments?r:(e.wideSegments+=n,t)}function bg(e,t,n,r){let i=_g(e),a=e=>e===void 0?void 0:e*i;return yh({kind:t.kind,askew:e.box.askew,n:t.n,blur:a(t.blur),length:a(t.length),width:a(t.width),spread:t.spread===void 0?void 0:t.spread*i*i,dashes:t.dashes,spans:t.spans,w:a(t.w),h:a(t.h)},n*i,r*i,{w:e.width*i,h:e.height*i})}function xg(e,t){return(e.box.times??1)*bg(e,t,e.box.w,e.box.h)}function Sg(e,t){let n=t.style,r=e=>(typeof n=="object"?n.find(([t])=>t===e)?.[1]:void 0)??(e in t?String(t[e]):void 0),i=r("font-family");if(i===void 0)return;let a=i+" "+r("font-size");if(!e.slideFonts.has(a)&&(e.slideFonts.add(a),!wg(e,"fonts",1)))throw cg}function Cg(e,t){let[n,r]=[new Map(e.counted),new Set(e.slideFonts)];return zh(t).every(({face:t,size:n,text:r})=>{let i=t+" "+n,a=+!e.slideFonts.has(i);return e.slideFonts.add(i),wg(e,"fonts",a)&&wg(e,"letters",r.length)&&(!(n*vg(e)>100)||wg(e,"largeLetters",r.length))})&&kg(e,Hh(t))?!0:([e.counted,e.slideFonts]=[n,r],!1)}function wg(e,t,n){if(e.uncharged)return!0;let r=(e.counted.get(t)??0)+n;return r<=ph[t]&&(e.counted.set(t,r),!0)}function Tg(e,t,n){return e.uncharged||t<=ph.outline&&(e.counted.get("segments")??0)+n<=ph.segments}function Eg(e,t,n){if(!e.uncharged&&!((e.counted.get(t)??0)+n<=ph[t]))throw cg}function Dg(e,t,n){if(!wg(e,t,n))throw cg}function Og(e,t){return t.kind==="segments"?t.n??0:e.box.times??1}function kg(e,t){let n=new Map(e.counted);for(let r of t){let t=hh[r.kind];if(r.kind==="segments"&&!((r.n??0)<=ph.outline)||t&&!wg(e,t,Og(e,r)))return e.counted=n,!1}return!0}var Ag=/^[\0-\x7F\xA0]*$/,jg=2,Mg=16;function Ng(e,t){let n=t.length;if(n===0||e.uncharged)return 0;if(!wg(e,"letters",n))throw cg;let r=Ag.test(t);T(r?0:jg*n,e.budgets);let i=r?0:Oh(t),a=r?0:Ih(t,ph.runs-(e.counted.get("runs")??0));T(Mg*a,e.budgets);let o=e.box.h*vg(e)>120;if(!wg(e,"colorGlyphs",i)||!wg(e,"runs",a)||o&&!wg(e,"largeLetters",n))throw cg;let s=e.box.times??1,c=t=>bg(e,{kind:t},e.box.w*s/n,e.box.h);return n*gh+a*bg(e,{kind:"inline"},0,0)+(n-i)*c("plain")+i*c("color-glyph")}function Pg(e){return[e.kind,e.blur,e.n,e.length,e.width,e.w,e.h].join(" ")}function Fg(e,t){if(!e.uncharged&&(e.slidePaint+=t,!(e.slidePaint<=e.budgets.slidePaint)))throw cg}function Ig(e,t){let n={box:e.box,paid:e.paid};return e.box=t,e.paid=new Map,n}function Lg(e,t){e.box=t.box,e.paid=t.paid}function Rg(e,t,n=t){let r=e.slidePaint,i=1;for(let n of t)r+=xg(e,n),i=Math.min(i,fh[n.kind]);if(!(r<=i*e.budgets.slidePaint)||!kg(e,t))return!1;e.slidePaint=r;for(let t of n)e.paid.set(Pg(t),(e.paid.get(Pg(t))??0)+1);return!0}function zg(e,t){let n=e.slidePaint,r=1;for(let[i,a]of t)n+=bg(e,a,i.w,i.h),r=Math.min(r,fh[a.kind]);let i=t.slice(0,1).map(([,e])=>e);return!(n<=r*e.budgets.slidePaint)||!kg(e,i)?!1:(e.slidePaint=n,!0)}function Bg(e,t){for(let n of rg(t)){let t=Pg(n);if(!e.paid.get(t)){if(!kg(e,[n]))throw cg;Fg(e,xg(e,n)),e.paid.set(t,1)}}}function Vg(e,t){return Vh(t,e.box.w,e.box.h,{w:e.width,h:e.height},Math.max(1,_g(e)))}function Hg(e,t){let[n,r]=[new Map(e.counted),new Set(e.slideFonts)];if(!Cg(e,t))return!1;let i=e.slidePaint+Vg(e,t);return i<=fh.picture*e.budgets.slidePaint?(e.slidePaint=i,e.paidChart=t,!0):([e.counted,e.slideFonts]=[n,r],!1)}function Ug(e,t,n,r,i){return t.length===0||Rg(e,rg(t))?t:(e.sink.add(r),i&&e.marks.push(i),n)}function Wg(e,t){return e.idPrefix+t+ ++e.ids}function Gg(e){e.uncharged=!0,e.slideLeft=1/0,e.box={w:e.width,h:e.height},e.paid=new Map}function Kg(e){e.uncharged=!1,e.slideLeft=e.budgets.slideMarkupBytes,e.slidePictures=new Set,e.slidePixels=0,e.slideColumnText=0,e.slidePaint=0,e.box={w:e.width,h:e.height},e.paid=new Map,e.paidChart=void 0,e.slideDashes=0,e.slideFonts=new Set,e.counted=new Map,e.wideSegments=0,e.slideFitText=0,e.slideWork=0,e.marks=[],e.slideFits=0,e.slideInline=0,e.grants=[],e.mirrored=!1}var qg="http://www.w3.org/2000/svg",Jg=[["position","absolute"],["inset","0"]],Yg=[["width","100%"],["height","100%"]];function Xg(e,t,n){return n.sink.add(`${e}-lost`),n.m.el("div",{...t,"data-lost":e},"")}function Zg(e){let t=Ig(e,{w:16,h:16}),n=[...new Set(e.marks)].map((t,n)=>e.m.el("div",{style:[["position","absolute"],["left",X(16*n)],["top","0"],["width","16px"],["height","16px"]],"data-lost":t},"")).join("");return Lg(e,t),e.marks=[],n}function Qg(e,t){if(e?.type==="pattern"){let n=[["background",e.blend]];return{css:Ug(t,Wm(e),n,"pattern-drawn-flat"),lost:""}}if(e?.type==="gradient"){let n=[["background",Um(e)]];return{css:Ug(t,Wm(e),n,"gradient-drawn-flat"),lost:""}}if(e?.type!=="image")return{css:Wm(e),lost:""};let n=gg(e.mediaPath,"image",t,e.tile?void 0:t.box);if(!n)return{css:[],lost:Xg("picture",{style:Jg},t)};let{duotone:r,...i}=e;return{css:e.duotone?Ug(t,Gm(e,n),Gm(i,n),"effect-not-drawn"):Gm(e,n),lost:"",faint:Km(e.opacity)}}function $g(e,t){return Ug(t,qm(e),qm(e?{...e,dash:"solid"}:void 0),"dashes-drawn-solid","dashes")}function e_(e){return!!e.flipH!=!!e.flipV}function t_(e){return[["left",X(e.x)],["top",X(e.y)],["width",X(e.w)],["height",X(e.h)],...nh(e.rot,e.flipH,e.flipV)]}function n_(e,t){return{class:"sh","data-build-step":e.buildStep,"data-name":e.name||void 0,style:t}}function r_(e,t){return e.descr?{...n_(e,t),role:"img","aria-label":e.descr}:n_(e,t)}function i_(e){return e!==void 0&&e.paragraphs.some(e=>e.runs.some(e=>e.link!==void 0))}function a_(e){return e.kind==="group"?e.children.some(e=>e.link!==void 0||a_(e)):e.kind==="text"?!e.body?.warp&&i_(e.body):e.kind==="video"?!e.audioOnly&&e.externalUrl!==void 0:e.kind==="table"&&e.rows.some(e=>e.some(e=>i_(e.body)))}function o_(e,t,n){return!e.link||a_(e)?t:n.m.el("a",{href:e.link.href},t)}var s_=/^(black|blue|cyan|green|magenta|red|white|yellow|color ?\d+|dbnum\d|natnum\d)$/i;function c_(e,t){switch(e.op){case"<":return t<e.n;case"<=":return t<=e.n;case">":return t>e.n;case">=":return t>=e.n;case"=":return t===e.n;default:return t!==e.n}}function l_(e,t){return(t.op==="<"&&t.n<=0||(t.op==="<="||t.op==="=")&&t.n<0)&&e.tokens.some(e=>e.k==="lit"&&/[-(]/.test(e.s))}var u_=new Map;function d_(e){return u_.has(e)||(u_.size>=32&&u_.clear(),u_.set(e,f_(e))),u_.get(e)}function f_(e){let t=[{tokens:[]}],n=()=>t[t.length-1],r=e=>{e&&n().tokens.push({k:"lit",s:e})};for(let i=0;i<e.length;i++){let a=e[i],o=e.slice(i,i+7).toLowerCase();if(a===";")t.push({tokens:[]});else if(a==='"'){let t=e.indexOf('"',i+1);t<0&&n().tokens.push({k:"unreadable"}),r(e.slice(i+1,t<0?e.length:t)),i=t<0?e.length:t}else if(a==="\\")r(e[++i]??"");else if(a==="_"||a==="*")i++;else if(a==="["){let t=e.indexOf("]",i);t<0&&n().tokens.push({k:"unreadable"});let a=e.slice(i+1,t<0?e.length:t);i=t<0?e.length:t;let o=/^(<=|>=|<>|<|>|=)\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.exec(a);if(o&&!n().condition)n().condition={op:o[1],n:Number(o[2])};else if(o||/^\s*[<>=]/.test(a))return;else a.startsWith("$")?r(a.slice(1).split("-")[0]??""):/^(h+|m+|s+)$/i.test(a)?n().tokens.push({k:"elapsed",c:a[0].toLowerCase(),n:a.length}):s_.test(a)||n().tokens.push({k:"unreadable"})}else if(a==="0"||a==="#"||a==="?")n().tokens.push({k:"digit",c:a});else if(a===".")n().tokens.push({k:"dot"});else if(a===",")n().tokens.push({k:"comma"});else if(a==="%")n().tokens.push({k:"percent"});else if(o.startsWith("general"))n().tokens.push({k:"general"}),i+=6;else if(o.startsWith("am/pm")||o.startsWith("a/p")){let e=!o.startsWith("am/pm");n().tokens.push({k:"ampm",short:e}),i+=e?2:4}else if(o.startsWith("e+")||o.startsWith("e-"))n().tokens.push({k:"exp",plus:o[1]==="+"}),i++;else if(/[ymdhs]/i.test(a)){let t=1;for(;(e[i+1]??"").toLowerCase()===a.toLowerCase();)t++,i++;n().tokens.push({k:"date",c:a.toLowerCase(),n:t})}else a==="@"||/[egb1-9]/i.test(a)?n().tokens.push({k:"unreadable"}):(/\p{L}/u.test(a)&&(n().bareLetters=!0),r(a))}return t}function p_(e,t){let[n,r,i]=e;if(!n.condition&&!r?.condition)return t<0&&r?{section:r,ownSign:!0}:t===0&&i?{section:i,ownSign:!0}:{section:n,ownSign:!1};let a=n.condition??{op:">",n:0};if(c_(a,t))return{section:n,ownSign:l_(n,a)};if(r)return i?r.condition?c_(r.condition,t)?{section:r,ownSign:l_(r,r.condition)}:{section:i,ownSign:!1}:t<0?{section:r,ownSign:!0}:{section:i,ownSign:!1}:r.condition&&!c_(r.condition,t)?void 0:{section:r,ownSign:r.condition?l_(r,r.condition):!1}}var m_=e=>e?.k==="digit",h_=["January","February","March","April","May","June","July","August","September","October","November","December"],g_=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"],__=2958465;function v_(e,t,n){if(!(e>=0))return;let r=10**n,i=Math.round(e*86400*r)/r,a=Math.floor(i/86400);if(a>__-(t?1462:0))return;let o={seconds:i-a*86400,elapsed:i};if(!t&&a===60)return{year:1900,month:2,day:29,weekday:3,...o};if(!t&&a===0)return{year:1900,month:1,day:0,weekday:6,...o};let s=new Date((t?Date.UTC(1904,0,1):Date.UTC(1899,11,a<60?31:30))+a*864e5);return{year:s.getUTCFullYear(),month:s.getUTCMonth()+1,day:s.getUTCDate(),weekday:t||a>60?s.getUTCDay():(s.getUTCDay()+6)%7,...o}}function y_(e,t=!1){return v_(e,t,0)}function b_(e,t,n,r=!1){let i=Date.UTC(e,t-1,n)/864e5+25569;return r?i-1462:i<=60?i-1:i}function x_(e,t,n){let r=0,i=[];for(let t=0;t<e.length;t++){let n=e[t],a=i[i.length-1];if(n.k==="dot"&&e[t+1]?.k==="digit"&&(a?.k==="date"||a?.k==="elapsed")&&a.c==="s"){let n=0;for(;e[t+1]?.k==="digit";)n++,t++;if(n>3)return;r=Math.max(r,n),i.push({k:"fraction",n})}else if(n.k==="dot")i.push({k:"lit",s:"."});else if(n.k==="comma")i.push({k:"lit",s:","});else if(n.k==="digit"||n.k==="percent"||n.k==="exp"||n.k==="general")return;else i.push(n)}let a=v_(t,n,r);if(!a)return;let o=i.filter(e=>e.k==="date"||e.k==="elapsed"),s=i.some(e=>e.k==="ampm"),c=Math.floor(a.seconds/3600),l=(e,t)=>String(e).padStart(t>=2?2:1,"0"),u="",d=-1;for(let e of i)if(e.k==="lit")u+=e.s;else if(e.k==="ampm")u+=(c<12?"AM":"PM").slice(0,e.short?1:2);else if(e.k==="fraction")u+="."+(a.seconds%1).toFixed(r).slice(2,2+e.n);else if(e.k==="elapsed"){d++;let t=e.c==="h"?3600:e.c==="m"?60:1;u+=String(Math.floor(a.elapsed/t)).padStart(e.n,"0")}else if(e.k==="date"){if(d++,e.c==="m"&&(o[d-1]?.c==="h"||o[d+1]?.c==="s"))u+=l(Math.floor(a.seconds/60)%60,e.n);else if(e.c==="y")u+=e.n<=2?l(a.year%100,2):String(a.year).padStart(4,"0");else if(e.c==="m"){let t=h_[a.month-1];u+=e.n<=2?l(a.month,e.n):e.n===3?t.slice(0,3):e.n===5?t.slice(0,1):t}else if(e.c==="d"){let t=g_[a.weekday];u+=e.n<=2?l(a.day,e.n):e.n===3?t.slice(0,3):t}else e.c==="h"?u+=l(s?c%12||12:c,e.n):u+=l(Math.floor(a.seconds)%60,e.n)}return u}function S_(e,t){let[n="0",r="0"]=e.toExponential().split("e");return Number(n+"e"+(Number(r)+t))}function C_(e,t){let n=Math.round(S_(Number(e.toPrecision(15)),t));if(!(n<1e21))return;let r=String(n).padStart(t+1,"0");return t===0?r:r.slice(0,-t)+"."+r.slice(-t)}function w_(e,t,n){let r=e.filter(e=>e.k==="digit").length,i=r,a="";for(let o of e){if(o.k==="lit"&&(a+=o.s),o.k!=="digit")continue;i--;let e=i===r-1,s=t.length-i,c=s<=0?"":t.slice(e?0:s-1,s);if(c==="")a+=o.c==="0"?"0":o.c==="?"?" ":"",n&&o.c==="0"&&i>0&&i%3==0&&(a+=",");else for(let e=0;e<c.length;e++){let t=i+c.length-1-e;a+=c[e]+(n&&t>0&&t%3==0?",":"")}}return a}function T_(e,t){let n=0,r=0;for(let t of e)t.k==="digit"&&++r&&t.c==="0"&&(n=r);let i=t.length;for(;i>n&&t[i-1]==="0";)i--;let a="";r=0;for(let n of e)n.k==="lit"&&(a+=n.s),n.k==="digit"&&(a+=r<i?t[r]??"0":n.c==="?"?" ":"",r++);return a}function E_(e){let t=!1,n=0,r=[];for(let i=0;i<e.length;i++){let a=e[i];if(a.k==="percent")n+=2,r.push({k:"lit",s:"%"});else if(a.k!=="comma")r.push(a);else{let a=i;for(;e[a+1]?.k==="comma";)a++;let o=a-i+1;m_(e[i-1])?m_(e[a+1])?t=!0:n-=3*o:r.push({k:"lit",s:",".repeat(o)}),i=a}}return{shown:r,grouped:t,power:n}}function D_(e,t){let{shown:n,grouped:r,power:i}=E_(e),a=S_(t,i),o=n.findIndex(e=>e.k==="exp"),s=o<0?n:n.slice(0,o),c=s.findIndex(e=>e.k==="dot"),l=c<0?s:s.slice(0,c),u=(c<0?[]:s.slice(c+1)).map(e=>e.k==="dot"?{k:"lit",s:"."}:e),d=u.filter(m_).length;if(o>=0&&(!n.slice(o+1).some(m_)||a>0&&a<1e-300))return;let f=0;if(o>=0&&a>0){let e=Math.max(l.filter(m_).length,1);f=Math.floor(Math.floor(Math.log10(a))/e)*e;let t=C_(a/10**f,d);t!==void 0&&Number(t)>=10**e&&(f+=e),a/=10**f}let p=C_(a,d);if(p===void 0)return;let[m="0",h=""]=p.split("."),g=m==="0"?"":m,_=l.some(m_)?w_(l,g,r):l.map(e=>e.k==="lit"?e.s:"").join("")+g;if(c>=0&&(_+="."+T_(u,h)),o>=0){let e=n.slice(o+1),t=n[o].plus;_+="E"+(f<0?"-":t?"+":""),_+=w_(e,String(Math.abs(f)),!1)}return _}function O_(e){if(!Number.isFinite(e))return"";let t=Number(e.toPrecision(11)),n=Number.isFinite(t)?t:e;if(n===0)return"0";let r=Math.abs(n);if(r>=1e11||r<1e-9){let[e="",t="0"]=n.toExponential(10).split("e"),r=Number(t);return k_(e)+"E"+(r<0?"-":"+")+String(Math.abs(r)).padStart(2,"0")}return r>=1e-6?String(n):k_(n.toFixed(Math.min(20,10-Math.floor(Math.log10(r)))))}function k_(e){return e.includes(".")?e.replace(/0+$/,"").replace(/\.$/,""):e}function A_(e){T(64+2*(e?.length??0))}function j_(e,t){if(!t||t.length>255)return;A_(t);let n=d_(t),r=n?p_(n.slice(0,3),e)?.section.tokens:void 0;if(!r||!r.some(m_)||r.some(e=>e.k!=="digit"&&e.k!=="lit"&&e.k!=="dot"&&e.k!=="comma"&&e.k!=="percent"))return;let i=r.findIndex(e=>e.k==="dot");return 10**(-(i<0?0:r.slice(i+1).filter(m_).length)-E_(r).power)}var M_=e=>e.k==="date"||e.k==="elapsed"||e.k==="ampm";function N_(e,t,n=!1){return A_(t),P_(e,t,n).trim()}function P_(e,t,n){if(!t||t.length>255)return O_(e);let r=d_(t),i=r?p_(r.slice(0,3),e):void 0;if(!i)return O_(e);let a=i.section.tokens;if(a.some(e=>e.k==="unreadable"))return O_(e);let o=e<0&&!i.ownSign?"-":"";if(a.some(M_))return x_(a,e,n)??O_(e);if(a.some(e=>e.k==="general"))return a.some(e=>e.k!=="general"&&e.k!=="lit")||a.filter(e=>e.k==="general").length>1?O_(e):o+a.map(t=>t.k==="lit"?t.s:O_(Math.abs(e))).join("");if(!a.some(e=>e.k==="digit"))return!i.section.bareLetters&&a.every(e=>e.k==="lit"||e.k==="percent")?a.map(e=>e.k==="lit"?e.s:"%").join(""):O_(e);let s=a.findIndex(m_);if(a.some((e,t)=>e.k==="lit"&&e.s==="/"&&t>s))return O_(e);let c=D_(a,Math.abs(e));return c===void 0?O_(e):o+c}function F_(e,t){return e.logBase===void 0?(t-e.lo)/(e.hi-e.lo):t>0?(Math.log(t)-Math.log(e.lo))/(Math.log(e.hi)-Math.log(e.lo)):NaN}function I_(e,t){return t>=e.lo&&t<=e.hi}function L_(e,t){return Math.max(e.lo,Math.min(e.hi,t))}var R_=1e-300;function z_(e,t,n){let r=e=>Math.log(e)/Math.log(n),i=e=>e!==void 0&&e>=R_?e:void 0,a=!(i(t.min)!==void 0&&i(t.max)!==void 0&&t.max<=t.min),o=a?i(t.min):void 0,s=a?i(t.max):void 0,c=s??Math.max(e.max,R_*n),l=Math.ceil(r(c)-1e-9),u=o??Math.max(e.minPositive,R_),d=Number.isFinite(u)?Math.floor(r(u)+1e-9):l-1;d>=l&&(o===void 0?d=l-1:l=d+1);let f=o??n**+d,p=s!==void 0&&s>f?s:n**+l,m=Math.max(1,Math.ceil((l-d)/12)),h=[];for(let e=d;e<=l;e+=m){let t=n**+e;t>=f*(1-1e-12)&&t<=p*(1+1e-12)&&h.push(t)}return{lo:f,hi:p,ticks:h,logBase:n}}function B_(e,t,n=10,r=!1,i=0){if(t?.logBase!==void 0)return z_(e,t,t.logBase);let a=e=>({lo:e[0],hi:e[e.length-1],ticks:e}),o=Math.max(2,Math.min(10,Math.floor(n))),s=r?0:(e.max-e.min)*.05,c=e.min<0?e.min-s:e.min,l=e.max>0?e.max+s:e.max,u=t?.min??(t?.max!==void 0&&c>0&&c>=t.max?0:c),d=t?.max??(t?.min!==void 0&&l<0&&l<=t.min?0:l);if(!(d>u))return a(Y_(e.min,e.max,o,i));let f=Y_(u,d,o,i),p=t?.majorUnit??f[1]-f[0],m=t?.min??Math.floor(u/p+1e-9)*p,h=t?.max??m+Math.ceil((d-m)/p-1e-9)*p;if(!(p>0)||!(h>m)||(h-m)/p>100||m+p===m){let e=a(f),n=t?.min??e.lo,r=t?.max??e.hi;return r>n?{lo:n,hi:r,ticks:f.filter(e=>e>=n&&e<=r)}:e}let g=[];for(let e=0;m+e*p<=h+p*1e-9&&e<=100;e++)g.push(J_(m+e*p,p));return{lo:m,hi:h,ticks:g}}function V_(e,t,n,r=10,i=!1){let a=B_(e,t,r,i);if(t?.majorUnit!==void 0||a.logBase!==void 0||a.ticks.length<2)return a;let o=t?.displayUnit??1,s=a.ticks.reduce((e,t)=>Math.max(e,(j_(t/o,n)??0)*o),0);return s>(a.ticks[1]-a.ticks[0])*(1+1e-9)?B_(e,t,r,i,s):a}var H_=502;function U_(e,t,n){let r=(e.ticks[1]??NaN)-(e.ticks[0]??NaN),i=t?.minorUnit??r/5,a=e.hi-e.lo;if(e.logBase!==void 0||!(i>0)||!(a>0)||!(n>0))return[];let o=i*Math.ceil(Math.max(2*a/(n*i),a/i/500,1)),s=Math.ceil(e.lo/o-1e-9);if(!Number.isFinite(o)||!Number.isSafeInteger(s+H_)||e.hi+o===e.hi)return[];T(H_);let c=[];for(let t=0;t<=H_;t++){let n=(s+t)*o;if(!(n<=e.hi+o*1e-9))break;e.ticks.some(e=>Math.abs(e-n)<o*1e-6)||c.push(n)}return c}function W_(e,t,n,r){return N_(e/(t?.displayUnit??1),n,r)}function G_(e,t){if(e.some(e=>e.percent))return"0%";let n=e[0]?.series[0],r=n?.firstFormat??n?.formatCode;return t?.sourceLinked&&r?r:t?.numFmt}function K_(e,t){let n=t-e;return e>=0?{min:n>t/6||n===0?0:e-n/2,max:t}:t<=0?{min:e,max:n>-e/6||n===0?0:t+n/2}:{min:e,max:t}}function q_(e){let t=1/0,n=-1/0,r=1/0,i=e.some(e=>e.stacked||e.percent||e.chartType==="area"||e.chartType==="radar");for(let i of e){for(let e of i.series){T(2*e.values.length);for(let t of e.values)typeof t=="number"&&t>0&&t<r&&(r=t)}if(i.percent)n=Math.max(n,1),t=Math.min(t,0),i.series.some(e=>e.values.some(e=>typeof e=="number"&&e<0))&&(t=-1);else if(i.stacked){let e=i.series.reduce((e,t)=>Math.max(e,t.values.length),0);T(e*i.series.length);for(let r=0;r<e;r++){let e=0,a=0;for(let t of i.series){let n=t.values[r];typeof n=="number"&&(n>=0?e+=n:a+=n)}n=Math.max(n,e),t=Math.min(t,a)}}else for(let e of i.series)e.values.forEach((r,i)=>{if(typeof r=="number"){let a=e.starts?.[i];n=Math.max(n,r+(a??0),a??r),t=Math.min(t,r+(a??0),a??r)}})}if(!(n>=t))return{min:0,max:1,minPositive:r};let a=i?{min:Math.min(t,0),max:Math.max(n,0)}:K_(t,n);return a.max===a.min&&(a.max=a.min+1),{...a,minPositive:r}}var J_=(e,t)=>Math.abs(e)<t*1e-9?0:e;function Y_(e,t,n,r=0){let i=(t-e)/Math.max(n,1),a=10**Math.floor(Math.log10(i)),o=i/a,s=1+1e-9,c=Math.max((o>5*s?10:o>2*s?5:o>s?2:1)*a,r);if(!(c>0)||!Number.isFinite(c))return[e,t];let l=Math.floor(e/c)*c,u=Math.ceil(t/c)*c;if(l+c===l)return[e,t];let d=[];for(let e=l;e<=u+c/2&&d.length<100&&(d.push(J_(e,c)),e+c!==e);e+=c);return d}function X_(e,t){let n=Array.from({length:t},()=>0);for(let r of e.series){T(t);for(let e=0;e<t;e++){let t=r.values[e];typeof t=="number"&&(n[e]=n[e]+Math.abs(t))}}return n}var Z=new Ur({styleAttribute:"style",document:!1,charge:e=>T(2*e)}),Q=e=>Number.isFinite(e)?G(e):0,Z_=e=>Number.isNaN(e)?0:Math.max(-1e4,Math.min(1e4,e)),Q_=e=>e.map(([e,t])=>Q(e)+","+Q(t)).join(" "),$_=5e3,e1=1e5;function t1(e,t,n,r,i){return{chart:e,width:t,height:n,plot:r,parts:[],marksLeft:$_,verticesLeft:e1,admitDashes:i,lost:new Map}}function n1(e,t,n=1){e.lost.set(t,(e.lost.get(t)??0)+n)}function r1(e){return e.marksLeft>0?(e.marksLeft--,!0):(n1(e,"chart-marks-cut",0),!1)}function i1(e,t){return e.verticesLeft>=t?(e.verticesLeft-=t,!0):(n1(e,"chart-lines-cut"),!1)}function a1(e,t){let n=e.groups.reduce((e,t)=>e+t.series.length,0);return t.color??Dc(e.seriesCycle,t.colorIndex,n)}function o1(e,t,n){return t.pointColors?.[n]??(t.noFill?"none":t.color??Dc(e.seriesCycle,n,t.values.length))}var s1=200,c1=Array.from({length:128},(e,t)=>{let n=String.fromCharCode(t);return"ijl.,:;'|!()[] ".includes(n)?.29:"mwMW@%".includes(n)?.84:n>="A"&&n<="Z"?.62:.51});function l1(e){let t=e.codePointAt(0)??0;return c1[t]??(t>11903?1:.51)}var u1=e=>e!==void 0&&/[0-9.,]/.test(e);function d1(e,t){let n=Math.max(Math.min(t,e.length),0);if(u1(e[n-1])&&u1(e[n])){for(;n>0&&u1(e[n-1]);)n--;if(n===0)for(;u1(e[n]);)n++}return n>=e.length?e.join(""):e.slice(0,n).join("").trimEnd()+"\u2026"}function f1(e,t){if(e.length<=t)return e;T(Math.min(e.length,402));let n=Array.from(e.slice(0,402));return n.length<=t?e:d1(n,Math.max(t-1,1))}var p1=/(?<=[^-/\d][-/])(?=[^-/])/;function m1(e,t,n,r=n){let i=h1(e,t,n,r,!1);return i.some(e=>e.endsWith("\u2026"))&&!e.trimEnd().endsWith("\u2026")?h1(e,t,n,r,!0):i}function h1(e,t,n,r,i){T(Math.min(e.length,s1)+1);let a=[],o=0;for(let n of f1(e,s1).split(/\s+/).filter(Boolean))(i?n.split(p1):[n]).forEach((e,n)=>{let i=0;for(let t of e)i+=l1(t);let s=o+(n===0?l1(" "):0)+i;a.length>0&&s*t<=r+.5?(a[a.length-1]+=(n===0?" ":"")+e,o=s):(a.push(e),o=i)});let s=a.slice(0,3);return a.length>3&&(s[2]+="\u2026"),s.map(e=>_1(e,t,n))}function g1(e,t,n){let r=[],i=0;for(let a of f1(e,s1).split(/\s+/).filter(Boolean)){T(a.length+1);let e=i+l1(" "),o=0;for(let t of a)e+=l1(t),o+=l1(t);r.length>0&&e*t<=n?(r[r.length-1]+=" "+a,i=e):(r.push(a),i=o)}return r.map(e=>_1(e,t,n))}function _1(e,t,n){if(E1(e,t)<=n+.5)return e;let r=Array.from(e.slice(0,s1));T(r.length);let i=1,a=0;for(let e=1;e<=r.length&&(a+=l1(r[e-1]),!((a+l1("\u2026"))*t>n));e++)i=e;return d1(r,i)}function v1(e,t,n){let r=n?700:n===!1&&e.chart.bold?400:void 0;return t||r?{"font-family":t?sh(t,void 0):void 0,"font-weight":r}:void 0}function y1(e,t,n,r){let i=0;for(let e=1;e<r.length;e++){let[t,n]=[r[e-1],r[e]];i+=Math.abs(n[0]-t[0])+Math.abs(n[1]-t[1])}let a=Math.max(t.reduce((e,t)=>e+t,0)*n,.01);if(e.admitDashes(Math.ceil(i/a)*t.length/2))return t;n1(e,"dashes-drawn-solid")}function b1(e,t,n,r){let i=e.lineWidth??2.5,a=e.lineDash&&y1(n,e.lineDash,i,r);return{fill:"none",stroke:t,"stroke-width":Q(i),"stroke-linejoin":"round","stroke-dasharray":a?.map(e=>Q(e*i)).join(" ")}}function x1(e,t){let n=e.pointMarkers?.[t];return n?{...e,...n}:e}function S1(e){let t=t=>e[Math.max(0,Math.min(e.length-1,t))],n="M"+Q(t(0)[0])+" "+Q(t(0)[1]);for(let r=0;r+1<e.length;r++){let[e,i,a,o]=[t(r-1),t(r),t(r+1),t(r+2)];n+=" C"+[i[0]+(a[0]-e[0])/6,i[1]+(a[1]-e[1])/6,a[0]-(o[0]-i[0])/6,a[1]-(o[1]-i[1])/6,a[0],a[1]].map(Q).join(" ")}return n}function C1(e,t,n,r){let i=t.smooth===!0&&r.length>2;return r.length<2||!i1(e,r.length*(i?3:1))?"":i?Z.el("path",{d:S1(r),...b1(t,n,e,r)}):Z.el("polyline",{points:Q_(r),...b1(t,n,e,r)})}var w1=e=>(e.markerSize??5)*(96/72)/2;function T1(e,t,n,r){let i=w1(e),a=e.markerColor??r,o=a==="none"||e.markerOutline&&e.markerOutline!==a?{fill:a,stroke:e.markerOutline??r,"stroke-width":Q(e.markerOutlineWidth??1)}:{fill:a},s=e=>Z.el("polygon",{points:Q_(e.map(([e,r])=>[t+e*i,n+r*i])),...o});switch(e.markerSymbol){case"square":return s([[-1,-1],[1,-1],[1,1],[-1,1]]);case"diamond":return s([[0,-1.2],[1.2,0],[0,1.2],[-1.2,0]]);case"triangle":return s([[0,-1.1],[1.1,.9],[-1.1,.9]]);default:return Z.el("circle",{cx:Q(t),cy:Q(n),r:Q(i),...o})}}function E1(e,t){let n=e.slice(0,s1);T(n.length+1);let r=0;for(let e of n)r+=l1(e);return r*t}function D1(e,t,n,r,i,a,o){return Z.el("text",{x:Q(e),y:Q(t),"text-anchor":i,"font-size":Q(r),fill:a||void 0,...o},Z.text(n))}function O1(e,t,n,r,i,a,o){let s=E1(r,i)/2;return t+s>e.width-2?D1(Math.max(e.width-2,t),n,r,i,"end",a,o):t-s<2?D1(Math.min(2,t),n,r,i,"start",a,o):D1(t,n,r,i,"middle",a,o)}function $(e,t,n,r,i,a){return i==="none"?"":Z.el("line",{x1:Q(e),y1:Q(t),x2:Q(n),y2:Q(r),stroke:i,"stroke-width":1,"stroke-dasharray":a})}function k1(e,t,n,r){let i=t?.gridDash;if(!i||!t?.gridlines||t.gridColor==="none"||n===0)return;let a=Math.max(i.reduce((e,t)=>e+t,0),.01),o=Math.ceil(n*r/a);if(!e.admitDashes(o*i.length/2))n1(e,"dashes-drawn-solid");else return i.map(Q).join(" ")}function A1(e,t,n,r,i,a,o=1){return Z.el("rect",{x:Q(e),y:Q(t),width:Q(n),height:Q(r),fill:i,...a&&{stroke:a,"stroke-width":Q(o)}})}var j1=4;function M1(e,t,n,r,i,a=!1){let o=a?e?.minorTickMarks:e?.tickMarks,s=a?j1/2:j1,c=e?.lineColor??"#999";if(!o||e?.hidden||c==="none"||t.length===0)return"";let l=Q(n+(o==="out"?0:-i*s)),u=Q(n+(o==="in"?0:i*s));return Z.el("path",{d:t.map(e=>r?"M"+l+" "+Q(e)+" L"+u+" "+Q(e):"M"+Q(e)+" "+l+" L"+Q(e)+" "+u).join(" "),fill:"none",stroke:c,"stroke-width":1})}var N1="#ddd",P1=1.5;function F1(e,t){if(t.length===0)return"";let n=P1,r=[e.x-n,e.y-n,e.w+2*n,e.h+2*n].map(Q);return Z.el("svg",{xmlns:"http://www.w3.org/2000/svg",x:r[0],y:r[1],width:r[2],height:r[3],viewBox:r.join(" ")},t.join(""))}var I1=4;function L1(e,t,n,r,i,a,o,s,c,l,u){for(let d of n.errorBars??[]){if(d.along!==i||d.color==="none")continue;let n=e=>d.kind==="fixed"?Math.abs(d.value??0):d.kind==="percent"?Math.abs(o)*Math.abs(d.value??0)/100:Math.abs((e?.length===1?e[0]:e?.[r])??0),f=[d.plus?a+n(d.plusValues):a,d.minus?a-n(d.minusValues):a];if(f[0]===f[1]||!r1(e))continue;let p=(e,t)=>u?Q(t)+" "+Q(e):Q(e)+" "+Q(t),m="M"+p(c(L_(s,f[0])),l)+" L"+p(c(L_(s,f[1])),l);for(let e of f)d.endCaps&&e!==a&&I_(s,e)&&(m+=" M"+p(c(e),l-I1)+" L"+p(c(e),l+I1));t.push(Z.el("path",{d:m,fill:"none",stroke:d.color??e.chart.textColor,"stroke-width":1}))}}function R1(e,t){let n=e.length,r=t!==void 0,i=r?0:e.reduce((e,[t])=>e+t,0)/n,a=t??e.reduce((e,[,t])=>e+t,0)/n,o=0,s=0;for(let[t,n]of e)o+=(t-i)*(t-i),s+=(t-i)*(n-a);if(!r&&n<2||!(o>0))return;let c=s/o;return{slope:c,intercept:a-c*i}}function z1(e,t,n,r,i){let a=[n[0]-t[0],n[1]-t[1]];for(let[n,o]of[[-a[0],t[0]-(e.x-P1)],[a[0],e.x+e.w+P1-t[0]],[-a[1],t[1]-(e.y-P1)],[a[1],e.y+e.h+P1-t[1]]])if(n<0)r=Math.max(r,o/n);else if(n>0)i=Math.min(i,o/n);else if(o<0)return;return r<=i?[r,i].map(e=>[t[0]+e*a[0],t[1]+e*a[1]]):void 0}function B1(e,t,n,r,i,a){let o=n.curve?void 0:R1(r,n.intercept);if(!o){n1(e,"chart-trendline-left-out");return}if(n.color==="none"||!r1(e))return;let s=1/0,c=-1/0;for(let[e]of r)s=Math.min(s,e),c=Math.max(c,e);let l=c-s||Math.min(Math.abs(s),n.forward+n.backward||1/0),[u,d]=[s,s+l].map(e=>a(e,o.slope*e+o.intercept)),f=z1(e.plot,u,d,-n.backward/l,(c-s+n.forward)/l);if(!f)return;let p=n.width??1.5,m=y1(e,n.dash??[1,2],p,f);t.push(Z.el("polyline",{points:Q_(f),fill:"none",stroke:n.color??i,"stroke-width":Q(p),"stroke-dasharray":m?.map(e=>Q(e*p)).join(" ")}))}var V1=40,H1=6;function U1(e,t){let n=e.pointLabels?.[t];return n===null?void 0:n??e.labels}function W1(e,t){let n=e.catAxis;return n&&!n.sourceLinked?n.numFmt:t?.categoryFormat??n?.numFmt}function G1(e){for(let t of e.groups){let e=t.series.find(e=>e.categories.length>0);if(e)return e}return e.groups[0]?.series[0]}function K1(e,t,n){let r=t.categories[n];return r===void 0?t.categories.length===0?String(n+1):"":typeof r=="number"?N_(r,W1(e,t),e.date1904):r}function q1(e,t,n,r){let i=K1(e,t,n);return typeof t.categories[n]=="number"?i:f1(i,r)}function J1(e,t,n,r,i,a,o=V1){let s=n.xValues?.[r],c=n.sizes?.[r],l={cells:()=>f1(n.labelCells?.[r]??"",o),series:()=>f1(n.name??"",o),category:()=>n.xValues?l.x():q1(e,n,r,o),x:()=>typeof s=="number"?N_(s/(e.catAxis?.displayUnit??1),n.categoryFormat,e.date1904):"",value:()=>N_(i/(n.displayUnit??1),t.numFmt??n.formatCode,e.date1904),percent:()=>a===void 0?"":N_(a,t.numFmt&&t.numFmt.includes("%")?t.numFmt:"0%"),size:()=>typeof c=="number"?N_(c,void 0):""},u;u=t.text?t.text.map(e=>typeof e=="string"?f1(e,o):l[e.field]()).join(""):[t.cells&&l.cells(),t.series&&l.series(),t.category&&l.category(),t.value&&l.value(),t.percent&&l.percent(),t.size&&l.size()].filter(e=>typeof e=="string"&&e!=="").join(t.separator??", ");let d=u.split(`
`).map(e=>e.trim()).filter(Boolean);return d.length>H1&&d.splice(5,1/0,d[5]+"\u2026"),d}function Y1(e,t){return Math.min(e.fontSize??t,t*2)}function X1(e,t,n,r,i,a){let o=t.reduce((e,t)=>Math.max(e,E1(t,i)),0),s=a==="start"?0:a==="end"?o:o/2,c=(e,t,n)=>Math.max(t,Math.min(n,e)),l=(t.length-1)/2*i*1.15,u=l+i*.8,d=l+i*.25;return[c(n,s+1,Math.max(e.width-1-(o-s),s+1)),c(r,u,Math.max(e.height-d,u))]}function Z1(e,t,n,r,i,a,o,s){if(n.length===0)return;if(n.reduce((e,t)=>Math.max(e,E1(t,a)),0)>e.width-2||n.length*a*1.15>e.height){n1(e,"chart-labels-left-out",1);return}let c=a*1.15,[l,u]=X1(e,n,r+(s.shift?.x??0)*e.width,i+(s.shift?.y??0)*e.height,a,o),d=v1(e,s.fontFace,s.bold);n.forEach((e,r)=>{t.push(D1(l,u+(r-(n.length-1)/2)*c,e,a,o,s.color,d))})}function Q1(e,t,n,r,i,a,o="t",s=0){let c=Y1(n,e.plot.base),l=c*.6+s,u=(r.length-1)/2*c*1.15;switch(n.pos??o){case"b":return Z1(e,t,r,i,a+l+c*.7+u,c,"middle",n);case"l":return Z1(e,t,r,i-l,a+c*.35,c,"end",n);case"r":return Z1(e,t,r,i+l,a+c*.35,c,"start",n);case"ctr":return Z1(e,t,r,i,a+c*.35,c,"middle",n);default:return Z1(e,t,r,i,a-l-u,c,"middle",n)}}function $1(e,t,n){return{count:n,names:t?.categories.some(e=>typeof e=="string")===!0,of:e=>e,label:(n,r,i)=>{let a=t?K1(e.chart,t,n):"";return typeof t?.categories[n]=="number"?[a]:m1(a,e.plot.catFs,r,i)}}}function e0(e,t,n){let r=e.chart.date1904,i=e=>{let t=y_(e,r);if(t)return n==="days"?Math.floor(e):n==="months"?t.year*12+t.month-1:t.year},a=1/0,o=-1/0,s=[],c=new Map;T(t.categories.length);for(let e of t.categories){let t=typeof e=="number"?i(e):void 0;if(t===void 0)return;s.push(t),c.has(t)||c.set(t,e),a=Math.min(a,t),o=Math.max(o,t)}if(s.length===0)return;let l=e.chart.catAxis,u=l?.min===void 0?void 0:i(l.min),d=l?.max===void 0?void 0:i(l.max);(d??o)>=(u??a)&&(a=u??a,o=d??o);let f=W1(e.chart,t),p=e=>c.get(e)??(n==="days"?e:n==="months"?b_(Math.floor(e/12),e%12+1,1,r):b_(e,1,1,r)),m=t0(l,n,n==="days"?y_(a,r):void 0,r);return{count:o-a+1,names:!1,of:e=>s[e]===void 0?void 0:s[e]-a,label:e=>[N_(p(a+e),f,r)],...m&&{major:m}}}function t0(e,t,n,r){let i=Math.floor(e?.majorUnit??0),a=e?.majorTimeUnit??t;if(!(i>=1))return;if(a===t)return e=>e*i;let o=i*(a==="years"?12:1);if(t==="months"&&a==="years")return e=>e*o;if(t==="days"&&a!=="days"&&n)return e=>b_(n.year,n.month+e*o,1,r)-b_(n.year,n.month,1,r)}function n0(e,t,n,r,i){let{plot:a}=e,o=n?.reversed===!0;return{scale:t,px:e=>{let n=o?1-Z_(F_(t,e)):Z_(F_(t,e));return r?a.x+n*a.w:a.y+a.h-n*a.h},base:i==="min"?t.lo:i==="max"?t.hi:L_(t,i??0),reversed:o}}function r0(e,t,n){let{plot:r}=e;return t?r.w/Math.max(n+r.fs,r.fs*3.33):r.h/(r.fs*1.5)}function i0(e,t,n,r){let i=q_(t),a=t.some(e=>e.percent),o=G_(t,n);return V_(i,n,o,r0(e,r,V_(i,n,o,10,a).ticks.reduce((t,r)=>Math.max(t,E1(W_(r,n,o,e.chart.date1904),e.plot.fs)),0)),a)}function a0(e,t,n,r){let{cv:i,slots:a}=e,o=!t.stacked&&!e.horizontal&&r.scale.logBase===void 0&&!i.chart.catAxis?.dateUnit;if(n.trendlines&&!o&&n1(i,"chart-trendline-left-out",n.trendlines.length),n.trendlines&&o){let t=[];n.values.forEach((e,n)=>{typeof e=="number"&&t.push([n+1,e])});let o=a.count>1?e.mid(1)-e.mid(0):0;for(let a of n.trendlines)B1(i,e.trends,a,t,a1(i.chart,n),(t,n)=>[e.mid(0)+(t-1)*o,r.px(n)])}let s=(n.errorBars??[]).filter(e=>e.along==="x").length,c=t.percent?n.errorBars?.length??0:s;return c>0&&n1(i,"chart-error-bars-left-out",c),n.errorBars!==void 0&&!t.percent}function o0(e,t,n){let r=Math.max(t,1),i=(n.gapWidth??150)/100,a=1-(r>1?n.overlap??0:0)/100,o=e/(1+(r-1)*a+i);return{size:Math.max(o,Math.min(e,1)),pitch:o*a,lead:o*i/2}}function s0(e,t,n,r,i){let{cv:a,horizontal:o,points:s,slots:c}=e,{chart:l,parts:u}=a,d=Array.from({length:t.stacked?s:0},()=>0),f=Array.from({length:t.stacked?s:0},()=>0),p=t.percent?X_(t,s):void 0,{size:m,pitch:h,lead:g}=o0(e.slot,r,t);t.series.forEach((_,v)=>{T(s);let y=a0(e,t,_,n),b=a1(l,_),x=i+(t.stacked?0:v),S=g+(e.flipped?r-1-x:x)*h;for(let r=0;r<s;r++){let i=_.values[r];if(typeof i!="number")continue;let h=c.of(r);if(h===void 0&&n1(a,"chart-points-off-scale"),h===void 0||h<0||h>=c.count)continue;let g=p?i/(p[r]||1):i,v=_.starts?.[r]??n.base,x=g+(_.starts?.[r]??0);if(t.stacked){let e=g>=0?d:f;v=e[r],x=v+g,e[r]=x}if(n.scale.logBase!==void 0&&!(x>0)){n1(a,"chart-points-off-scale");continue}let C=L_(n.scale,v),w=L_(n.scale,x);if(C===w&&!I_(n.scale,x))continue;let T=n.px(C),E=n.px(w),D=e.slotStart(h)+S;_.starts&&!_.apart&&r+1<s&&r1(a)&&u.push($(D+m,E,D+e.slot,E,N1));let O=_.pointColors?.[r]??(_.noFill?"none":b);if(O!=="none"||_.outline){if(!r1(a))return;let e=Math.min(T,E),t=Math.max(Math.abs(E-T),.5),n=O==="none"?_.outline:_.edge?.color;u.push(o?A1(e,D,t,m,O,n,_.edge?.width):A1(D,e,m,t,O,n,_.edge?.width))}y&&L1(a,e.whiskers,_,r,"y",x,i,n.scale,n.px,D+m/2,!o);let k=l.hideLabelsOverMax&&!I_(n.scale,x)?void 0:U1(_,r);k&&r1(a)&&c0(e,k,J1(l,k,_,r,i),T,E,D+m/2,t.stacked,x>=v!==n.reversed)}})}function c0(e,t,n,r,i,a,o,s){let{cv:c,horizontal:l}=e,u=Y1(t,c.plot.base),d=i===r?l===s?1:-1:Math.sign(i-r),f=/^(ctr|inEnd|inBase|outEnd)$/.test(t.pos??"")?t.pos:o?"ctr":"outEnd";if(o&&f==="outEnd"&&(f="inEnd"),!l){let o=u*(.25+.575*n.length),s=f==="ctr"?(r+i)/2:f==="inBase"?r+d*o:f==="inEnd"?i-d*o:i+d*o;Z1(c,e.labels,n,a,s+u*.35,u,"middle",t);return}let p=n.reduce((e,t)=>Math.max(e,E1(t,u)),0);f==="outEnd"&&(d>0?i+4+p>c.width:i-4-p<0)&&(f="inEnd");let m=a+u*.35,h=d>0?"start":"end",g=d>0?"end":"start";f==="ctr"?Z1(c,e.labels,n,(r+i)/2,m,u,"middle",t):f==="inBase"?Z1(c,e.labels,n,r+d*4,m,u,h,t):f==="inEnd"?Z1(c,e.labels,n,i-d*4,m,u,g,t):Z1(c,e.labels,n,i+d*4,m,u,h,t)}var l0=30,u0=1e6;function d0(e,t,n,r){let{chart:i,plot:a,width:o}=e.cv,s=a.catFs,c=a.catTurn===45,l=e.mid(n)+s*(c?.2:.35),u=a.catFar?a.y-s*.4:a.y+a.h+s*(c?.9:.4),d=c?Math.min((a.catH-s)/.71,((a.catFar?o-l:l)-2)/.75):a.catH-8;return D1(l,u,_1(t,s,Math.max(d,s*2)),s,a.catFar?"start":"end",i.catAxis?.color,{transform:"rotate(-"+a.catTurn+" "+Q(l)+" "+Q(u)+")",...r})}function f0(e){let{cv:t,horizontal:n,slots:r,slot:i}=e,{chart:a,plot:o,parts:s}=t,c=o.catFs,l=o.table&&!n&&a.dataTable||a.catAxis,u=l?.color,d=v1(t,l?.fontFace,l?.bold),f=c*2,p=Math.max(1,Math.floor(r.count/200));for(let e=0;e<r.count;e+=p)for(let t of r.label(e,o.catRoom,o.catAim))f=Math.max(f,E1(t,c));let m=Math.floor(n?o.h/(c*1.3):o.w/(f+c*.2)),h=Math.ceil(r.count/Math.max((n?o.h:o.w)/2,1)),g=Math.max(o.table&&!n?1:a.catAxis?.labelSkip??(o.catTurn||r.names&&r.count<=l0&&i>=c*1.1?1:Math.ceil(r.count/Math.max(m,1))),h,1),_=r.major,v=_?Math.ceil(Math.max(h,r.count/Math.max(m,1))/Math.max(_(1),1)):1,y=e=>_?_(e*v):e*g,b=_?_(v):g;for(let a=0;y(a)<r.count;a++){let l=y(a);if(!r1(t))break;let f=r.label(l,n?o.catRoom:o.catRoom*b,n?o.catAim:o.catAim*b);if(f.length!==0&&f[0]!==""){if(o.catTurn)s.push(d0(e,r.label(l,u0).join(" "),l,d));else if(n){let t=Math.max(1,Math.floor(i*b/(c*1.1))),n=f.length>t?[...f.slice(0,t-1),_1(f.slice(t-1).join(" "),c,o.catRoom)]:f;n.forEach((t,r)=>{s.push(D1(o.catFar?o.x+o.w+6:o.x-6,e.slotStart(l)+i/2+c*(.35+(r-(n.length-1)/2)*1.1),t,c,o.catFar?"start":"end",u,d))})}else f.forEach((n,r)=>{s.push(O1(t,e.mid(l),o.catFar?o.y-c*(.45+(f.length-1-r)*1.15):o.y+o.h+c*(1.25+r*1.15),n,c,u,d))})}}(a.outerCategories??[]).forEach((a,l)=>{let f=[];for(let e=0;e<Math.min(a.length,r.count);e++)a[e]!==void 0&&f.push(e);f.forEach((p,m)=>{if(!r1(t))return;let h=(f[m+1]??r.count)-1,g=Math.min(e.slotStart(p),e.slotStart(h)),_=Math.max(e.slotStart(p),e.slotStart(h))+i,v=f1(a[p],Math.max(3,Math.floor((_-g)/(c*.52))));if(n){let e=o.x-6-o.catW-c*(.6+l*1.5),t=(g+_)/2;s.push(D1(e,t,v,c,"middle",u,{transform:"rotate(-90 "+Q(e)+" "+Q(t)+")",...d})),s.push($(e-c*.9,g,o.x,g,N1),$(e-c*.9,_,o.x,_,N1))}else{let e=o.y+o.h+o.catH+c*(.9+l*1.4);s.push(D1((g+_)/2,e,v,c,"middle",u,d)),s.push($(g,o.y+o.h,g,e+c*.3,N1),$(_,o.y+o.h,_,e+c*.3,N1))}})})}var p0=200;function m0(e,t,n,r){let i={label:f1(n.name??"Series "+r,60),color:n.noFill?"none":a1(e,n)};return(t.chartType==="line"||t.chartType==="scatter"||t.chartType==="radar"&&!t.filled)&&(i.line=n,i.color=a1(e,n)),t.chartType==="bubble"&&(i.round=!0),i}function h0(e,t,n){let r=t.secondaryAxis?e.valAxis2:e.valAxis,i=t.chartType==="scatter"||t.chartType==="bubble";return r?.logBase===void 0&&(i?e.catAxis?.logBase===void 0:!t.stacked&&t.chartType!=="bar"&&!e.catAxis?.dateUnit)&&n.values.slice(0,200).filter(e=>typeof e=="number").length>=2}var g0=e=>(e.legend==="r"||e.legend==="l")&&!e.legendRow;function _0(e){if(!e.legend||e.legend==="none")return{entries:[],wanted:0};let t=e.groups[0],n=[],r=0,i=e=>{r++<p0&&n.push(e())};if(e.legendKeys)return{entries:e.legendKeys,wanted:e.legendKeys.length};if(t?.chartType==="pie"||t?.chartType==="doughnut"||t?.varied&&e.groups.length===1){let a=G1(e),o=(t.chartType==="pie"?t.series.slice(0,1):t.series).reduce((e,t)=>Math.max(e,t.values.length),a?.categories.length??0);T(o);for(let t=0;a&&t<o;t++)i(()=>({label:q1(e,a,t,60)||String(t+1),number:typeof a.categories[t]=="number",color:o1(e,a,t)}));return{entries:n,wanted:r}}let a=g0(e),o=0;for(let t of e.groups){T(t.series.length);let n=a&&t.stacked&&(t.chartType==="column"||t.chartType==="area"),r=t.series.map((e,t)=>t);for(let a of n?r.reverse():r){let n=t.series[a];if(n.legendHidden)continue;let r=o+a+1;i(()=>m0(e,t,n,r))}o+=t.series.length}for(let t of e.groups)for(let n of t.series)for(let r of h0(e,t,n)?n.trendlines??[]:[]){let t=r.name;t&&!r.curve&&r.color!=="none"&&!r.legendHidden&&i(()=>({label:f1(t,60),color:r.color??a1(e,n),line:{categories:[],values:[],colorIndex:n.colorIndex,lineWidth:r.width??1.5,lineDash:r.dash??[1,2]}}))}let s=n.some(e=>e.line&&!e.line.noLine);return{entries:n.map(e=>({...e,long:s})),wanted:r}}var v0=e=>e*.65,y0=(e,t)=>e.long?t*2:v0(t),b0=(e,t)=>e*(1.5-.6*t),x0=(e,t,n)=>y0(e,t)+t*.45+E1(e.label,t)*(1.06-.06*n)+b0(t,n),S0=(e,t,n)=>e.reduce((e,r)=>e+x0(r,t,n),0)-b0(t,n);function C0(e,t,n,r,i){let a=v0(i),o=r-i*.33,s=n+(y0(t,i)-a)/2,[c,l]=t.long?[n,n+y0(t,i)]:[n-a*.6,n+a*1.2],u=[[c,o],[l,o]];return t.line?(t.line.noLine?"":Z.el("polyline",{points:Q_(u),...b1(t.line,t.color,e,u)}))+(t.line.marker?T1(t.line,(c+l)/2,o,t.color):""):t.color==="none"?"":t.round?Z.el("circle",{cx:Q(s+a/2),cy:Q(r-a/2),r:Q(a/2),fill:t.color}):A1(s,r-a,a,a,t.color)}var w0=1.45,T0=1.4;function E0(e,t,n){let r=[],i=0;for(let a of e){let e=x0(a,n,1),o=r[r.length-1];!o||i+e>t?(r.push([a]),i=e):(o.push(a),i+=e)}return r}var D0={label:"\u2026",color:"none"};function O0(e,t,n,r){return e.length<=t&&n?e:[...e.slice(0,Math.max(Math.min(t,e.length+1)-1,0)),r]}function k0(e,t,n,r,i,a,o){let{chart:s,width:c,height:l,parts:u}=e,d=(t,n,r)=>C0(e,r,t,n,i)+D1(t+y0(r,i)+i*.45,n,r.label,i,"start",s.legendColor,v1(e,s.legendFace,s.legendBold));if(g0(s)){let e=o?o.x+4:s.legend==="r"?c-r+8:4,n=i*w0,f=o?o.y+Math.max(((o.h??0)-t.length*n)/2,0)+i:s.legendAtTop?a+i*1.6:Math.max((l-t.length*n)/2+i,i);for(let r of t)u.push(d(e,f,r)),f+=n}else n.forEach((e,t)=>{let r=S0(e,i,0),f=S0(e,i,1),p=(o?.w??c-8)-b0(i,1),m=r>f?Math.max(0,Math.min(1,(r-p)/(r-f))):0,h=S0(e,i,m),g=o?o.x+Math.max(((o.w??h)-h)/2,0):Math.max((c-h)/2,4),_=o?o.y+i*(1+T0*t):s.legend==="t"?a+i*(1.2+T0*t):l-i*(.5+T0*(n.length-1-t));for(let t of e)u.push(d(g,_,t)),g+=x0(t,i,m)})}var A0=e=>!e?.hidden&&!e?.labelsHidden,j0=e=>A0(e)?e?.displayUnitLabel:void 0,M0=e=>+!!e?.title+ +!!j0(e);function N0(e,t,n,r){let i=(t-16)/(e.titleBold===!1?1:1.08),a=(e.title??"").split(`
`).flatMap(e=>g1(e,r,i));return a.length>4&&a.splice(3,1/0,a[3]+"\u2026"),{lines:a,fs:r,h:a.length>0?r*(.5+1.2*a.length):0,...e.titleBox&&{at:{x:e.titleBox.x*t,y:e.titleBox.y*n}}}}function P0(e,t,n,r,i){let{entries:a,wanted:o}=_0(e),s=o===a.length,c=g0(e),l=e.legendBox,u=l&&a.length>0?{x:l.x*t,y:l.y*n,...l.w!==void 0&&{w:l.w*t},...l.h!==void 0&&{h:l.h*n}}:void 0,d=c?O0(a,Math.max(Math.floor((u?.h??n-r)/(i*w0)),1),s,D0):[],f=y0(a[0]??D0,i)+i*.95+12,p=e=>e.reduce((e,t)=>Math.max(e,E1(t.label,i)),0),m=c?Math.min(Math.max(Math.min(p(d)+f,u?.w??t*.45),p(d.filter(e=>e.number))+f),t*.8):e.legendRow&&u?e.legend==="r"?t-u.x:u.x+(u.w??0):0,h=d.map(e=>e===D0||e.number?e:{...e,label:_1(e.label,i,m-f)}),g=c?[]:O0(E0(a,u?.w??t-8,i),Math.max(Math.floor((u?.h??n/3)/(i*T0)),1),s,[D0]),_=e.legend==="b"||e.legend==="t"?i*(.5+T0*Math.max(g.length,1)):0;return{legend:{entries:h,rows:g,fs:i,w:m,...u&&{box:u},below:e.legend==="b"&&!e.legendOver?_:0,shown:(c?h:g.flat()).filter(e=>e!==D0).length,wanted:o},h:_}}function F0(e,t,n,r){let i=n?e.groups.filter(e=>e.secondaryAxis===t):e.groups,a=t?e.valAxis2:e.valAxis,o=G_(i,a);return V_(q_(i),a,o,10,i.some(e=>e.percent)).ticks.reduce((t,n)=>Math.max(t,E1(W_(n,a,o,e.date1904),r)),0)}function I0(e,t,n){let r=e.groups[0];if(!r||r.stacked||e.valAxis?.reversed)return 0;let i=V_(q_([r]),e.valAxis,G_([r],e.valAxis)),a=0,o=0;for(let s of r.series)for(let r=0;r<s.values.length&&o<200;r++){let c=s.values[r],l=U1(s,r);if(typeof c!="number"||!l||/^(ctr|inEnd|inBase)$/.test(l.pos??""))continue;o++;let u=F_(i,c);if(!(u>.5&&u<=1))continue;let d=Y1(l,t),f=J1(e,l,s,r,c).reduce((e,t)=>Math.max(e,E1(t,d)),0);a=Math.max(a,(f+6-n*(1-u))/u)}return a}var L0=8,R0=2,z0=(e,t)=>({left:t,right:t<L0?t:V0(e),top:0,bottom:t,catRoom:80,catAim:80,catH:0,catW:0,catTurn:0,catFar:!1}),B0=(e,t)=>Math.min(e?.titleSize??t,t*2),V0=e=>Math.max(10,e*1.2);function H0(e,t,n,r,i,a){let o=e.plotBox,s=o&&!o.inner?1:0;return Math.max(o?o.w*t-s*(i-8+a-V0(r)):t-i-a-n,1)}function U0(e){let t=e.groups[0]?.chartType,n=e.catAxis?.labelsAt??(e.catAxis?.crossesAt==="max"?"high":"low");return t!=="scatter"&&t!=="bubble"&&!e.outerCategories&&n==="high"!=(e.valAxis?.reversed===!0)}function W0(e){let t=e.valAxis?.labelsAt??(e.valAxis?.crossesAt==="max"?"high":"low");return e.groups.every(e=>!e.secondaryAxis&&!e.series[0]?.xValues)&&!e.dataTable&&t==="high"!=(e.catAxis?.reversed===!0)}var G0=e=>e.dataTable?e.catAxis?.reversed===!0:W0(e),K0=100,q0=12,J0=40;function Y0(e){let t=G1(e)?.categories.length??0;return e.groups.reduce((e,t)=>e+t.series.length,0)<=q0&&t<=J0&&e.groups.every(e=>e.series.every(e=>e.values.length<=t))&&e.valAxis?.crossBetween!=="midCat"&&!e.groups.every(e=>e.chartType==="area")&&!e.plotBox&&!e.catAxis?.dateUnit&&!e.outerCategories}var X0=(e,t,n)=>E1(e,t)*1.1+t*.5<=n;function Z0(e,t,n,r,i){let a=G1(e);return Y0(e)&&n.every((e,t)=>typeof a?.categories[t]!="number"||X0(e,r,i))&&t.every(t=>t.values.every(n=>n===null||X0($0(e,t,n),r,i)))}function Q0(e,t,n,r){return e.dataTable?Math.min(t.slice(0,q0).reduce((e,t,r)=>Math.max(e,E1(t.name??"Series "+(r+1),n)),0)+(e.dataTable.keys?n*1.6:0)+10,r*.3):0}var $0=(e,t,n)=>N_(n/(t.displayUnit??1),t.formatCode,e.date1904);function ev(e,t,n,r,{fs:i,fs2:a,catFs:o,tableFs:s,base:c},l,u,d){let f=z0(i,d),p=e=>B0(e,c)*1.6*M0(e),m=F0(e,!1,u,i),h=G1(e),g=h&&A0(e.catAxis)?h.categories.slice(0,200).map((t,n)=>K1(e,h,n)):[],_=e.outerCategories?.length??0;f.catW=Math.min(g.reduce((e,t)=>Math.max(e,E1(t,o)),0),t*.33);let v=l?e.valAxis:e.catAxis,y=l?e.catAxis:e.valAxis;if(f.catFar=U0(e),(l?f.catFar:W0(e))?f.right+=A0(y)?(l?f.catW:m)+8:0:f.left+=A0(y)?(l?f.catW+_*o*1.5:m)+8:0,f[!l&&W0(e)?"right":"left"]+=p(y),l&&A0(v)&&(f.right=Math.max(f.right,m/2+4)),l&&!e.plotBox&&(f.right=Math.max(f.right,Math.min(I0(e,c,t-f.left-r),t/4))),u&&(f.right+=(A0(e.valAxis2)?F0(e,!0,u,a)+8:0)+p(e.valAxis2)),l){let a=A0(v)?i*1.5:0;f.bottom+=a,f.catRoom=f.catW,f.catAim=f.catW;let o=e.groups.flatMap(e=>e.series),c=Q0(e,o,s,t),l=Math.max(f.left,c+4),u=H0(e,t,r,i,l,f.right)/Math.max(g.length,1),d=g.map(e=>m1(e,s,u-4)),p=s*(.35+d.reduce((e,t)=>Math.max(e,t.length),1)*1.15);e.dataTable&&g.length>0&&!f.catFar&&!d.some((e,t)=>e.some(e=>e.endsWith("\u2026"))&&!g[t]?.endsWith("\u2026"))&&Z0(e,o,g,s,u)&&p+o.length*s*1.5<=n/2&&(f.table={fs:s,nameW:c,rowH:s*1.5,under:e.catAxis?.reversed?0:a,headH:p},f.bottom+=p+o.length*s*1.5+4,f.axisLeft=f.left,f.left=l)}else if(A0(v)){let a=e.groups.flatMap(e=>e.series),s=Q0(e,a,o,t),c=f.left;f.left=Math.max(f.left,s+4);let l=H0(e,t,r,i,f.left,f.right)/Math.max(g.length,1);f.catRoom=e.dataTable?l-4:l*1.1;let u=g.filter((e,t)=>typeof h?.categories[t]!="number"),d=e=>{let t=u.map(t=>m1(t,o,f.catRoom,e)),n=t.map(e=>e.reduce((e,t)=>Math.max(e,E1(t,o)),0));return{wrapped:t,fits:!t.some((e,t)=>e.some(e=>e.endsWith("\u2026"))&&!u[t]?.endsWith("\u2026"))&&!n.some((e,t)=>(e+(n[t+1]??0))/2>l)}},p=d(f.catRoom),m=p.fits?p:d(l*.8);f.catAim=m.fits&&!p.fits?l*.8:f.catRoom;let{wrapped:v}=m.fits?m:p,y=g.filter((e,t)=>typeof h?.categories[t]=="number").reduce((e,t)=>Math.max(e,E1(t,o)*1.1),0),b=e.catAxis?.labelTurn,x=b===void 0||(b===90?y+8<=n*.4:y*.71+o<=n*.33&&y*.75<=f.left+l/2-2)?b:void 0,S=!m.fits||x!==void 0,C=v.reduce((e,t)=>Math.max(e,t.length),1);if(e.dataTable&&!S&&!f.catFar&&Z0(e,a,g,o,l)&&o*(.35+C*1.15+a.length*1.5)<=n/2?(f.table={fs:o,nameW:s,rowH:o*1.5},f.bottom+=a.length*o*1.5,f.axisLeft=c):f.left=c,S&&!e.catAxis?.dateUnit&&l>=o*1.1){f.catTurn=x??(l>=o*1.7?45:90);let r=(x?g:u).reduce((e,t)=>Math.max(e,E1(t,o)),0);if(f.catH=f.catTurn===45?Math.min(r*.71+o,n*.33):Math.min(r+8,n*.4),f.catTurn===45&&!e.plotBox){let e=(f.catFar?[...u].reverse():u).slice(0,8).reduce((e,t,n)=>Math.max(e,E1(t,o)*.75-(n+.5)*l),0),n=f.catFar?"right":"left";f[n]=Math.max(f[n],Math.min(e+4,t*.15))}}else f.catH=o*(.35+C*1.15);f[f.catFar?"top":"bottom"]+=f.catH+_*o*1.4}return f.bottom+=p(v),f}var tv=40,nv=8;function rv(e,t,n){let r=iv(e,t,n);if(!r.low&&!r.narrow)return r;let i={...e,titleSize:nv};if(r=iv(i,t,n,R0),(e.legend==="r"||e.legend==="l"?r.narrow:r.low)&&r.legend.wanted>0){let e=iv({...i,legend:"none"},t,n,R0);r={...e,legend:{...e.legend,wanted:r.legend.wanted}}}return r}function iv(e,t,n,r=L0){let i=e.groups[0],a=Math.min(Math.max(Math.min(t,n)/12,8),K0),o=Math.min(e.fontSize??13.33,a),s=e.groups.length===1&&i?.chartType==="bar",c=Math.min(e.dataTable?.fontSize??e.catAxis?.fontSize??o,a),l={fs:Math.min(e.valAxis?.fontSize??o,a),fs2:Math.min(e.valAxis2?.fontSize??o,a),catFs:s?Math.min(e.catAxis?.fontSize??o,a):c,tableFs:c,base:o},u=l.fs,d=N0(e,t,n,Math.min(e.titleSize??o*1.2,a*1.5)),{legend:f,h:p}=P0(e,t,n,d.h,Math.min(e.legendSize??o,a)),m=e.titleOver?0:d.h,[h,g]=e.legendOver?[0,0]:[f.w,p],_=e.groups.some(e=>e.secondaryAxis)&&e.groups.some(e=>!e.secondaryAxis),v=i!==void 0&&i.chartType!=="pie"&&i.chartType!=="doughnut"&&i.chartType!=="radar",y=v?ev(e,t,n,h,l,s,_,r):z0(u,r),b=s&&G0(e)&&A0(e.valAxis)?u*1.5:0,x=y.bottom-b,S=e.plotBox,C=S&&!S.inner?1:0,w=S?S.x*t+C*(y.left-8):Math.min(y.left+(e.legend==="l"?h:0),Math.max(t-3,0)),T=S?S.y*n+C*b:Math.min(r+m+b+y.top+(e.legend==="t"?g:0),Math.max(n-3,0)),E=H0(e,t,h,u,y.left,y.right),D=S?S.h*n-C*(b+x-8):n-r-m-b-y.top-x-g;return{low:!S&&D<tv,narrow:!S&&E<tv,crushed:!S&&(i?.chartType==="radar"?Math.min(E,D)/2-l.catFs*2.1<10:Math.min(E,D)<u*1.5),plot:{x:w,y:T,w:E,h:Math.max(D,1),fs:l.fs,fs2:l.fs2,catFs:l.catFs,base:o,catRoom:y.catRoom,catAim:y.catAim,catH:y.catH,catW:y.catW,catTurn:y.catTurn,catFar:y.catFar,...y.table&&{table:y.table}},left:y.axisLeft??y.left,right:y.right,title:d,legend:f,axes:v,horizontal:s,splitAxes:_}}var av=1e6;function ov(e){let{cv:t,slots:n,slot:r}=e,{chart:i,plot:a,parts:o}=t,s=i.dataTable,c=a.table;if(!s||!c)return;let{fs:l,nameW:u,rowH:d}=c,f=v1(t,s.fontFace,s.bold),p=s.lineColor??"#999",m=a.x-u,h=a.x+a.w,g=a.y+a.h+(c.under??0),_=g+(c.headH??a.catH),v=c.headH!==void 0,y=v?a.w/Math.max(n.count,1):r,b=t=>v?a.x+t*y:e.slotStart(t);for(let e=0;v&&e<n.count;e++){if(!r1(t))return;m1(n.label(e,av).join(" "),l,y-4).forEach((t,n)=>{o.push(D1(b(e)+y/2,g+l*(1+n*1.15),t,l,"middle",s.color,f))})}let x=0;for(let e of i.groups)for(let r of e.series){let a=_+x*d,c=a+d/2+l*.35;x++;let g=m0(i,e,r,x),v=s.keys?l*1.6:0;if(!r1(t))return;o.push((s.keys?C0(t,g,m+l*.6,c,l):"")+D1(m+v+4,c,_1(g.label,l,u-v-8),l,"start",s.color,f));for(let e=0;e<r.values.length;e++){let a=r.values[e],u=n.of(e);typeof a=="number"&&u!==void 0&&r1(t)&&o.push(D1(b(u)+y/2,c,$0(i,r,a),l,"middle",s.color,f))}s.rowLines&&o.push($(m,a,h,a,p))}let S=_+x*d;if(s.columnLines){for(let e=1;e<n.count;e++){let t=a.x+e*y;o.push($(t,g,t,S,p))}o.push($(a.x,g,a.x,S,p))}s.outline&&o.push(v?$(a.x,g,h,g,p):"",$(a.x,g,a.x,_,p),$(m,_,a.x,_,p),$(m,_,m,S,p),$(m,S,h,S,p),$(h,g,h,S,p))}var sv=4900;function cv(e,t,n){let{cv:r,points:i,slots:a}=e,{chart:o,plot:s,parts:c}=r,l=t.chartType==="area",u=Array.from({length:t.stacked?i:0},()=>0),d=t.percent?X_(t,i):void 0,f=Array.from({length:i},(e,t)=>t);o.catAxis?.dateUnit&&f.sort((e,t)=>(a.of(e)??1/0)-(a.of(t)??1/0));let p=l||t.stacked?"zero":o.blanks,m=[],h=[];for(let s of t.series){T(i);let c=a0(e,t,s,n),g=a1(o,s),_=[[]],v=[];for(let i of f){if(i>=s.values.length&&!t.stacked&&!l)continue;let f=s.values[i],m=typeof f=="number"?f:p==="zero"?0:void 0;if(m===void 0){p==="gap"&&_.push([]);continue}let y=a.of(i);if(y===void 0){typeof f=="number"&&n1(r,"chart-points-off-scale");continue}let b=d?m/(d[i]||1):m,x=t.stacked?u[i]+b:b,S=e.mid(y);if(n.scale.logBase!==void 0&&!(x>0)){n1(r,"chart-points-off-scale"),_.push([]);continue}t.stacked&&(v.push([S,n.px(u[i])]),u[i]=x);let C=n.px(x);if(_[_.length-1].push([S,C]),typeof f!="number"||!I_(n.scale,x)||y<0||y>=a.count)continue;let w=x1(s,i);w.marker&&!l&&r1(r)&&h.push(T1(w,S,C,g)),c&&L1(r,e.whiskers,s,i,"y",x,f,n.scale,n.px,S,!0);let T=U1(s,i);if(T&&r1(r)){let a=(C+n.px(t.stacked?x-b:n.base))/2;Q1(r,e.labels,T,J1(o,T,s,i,f),S,l&&!T.pos?a:C,l?"ctr":"r",w.marker&&!l?w1(w):0)}}if(l){let e=_.flat(),i=e[0],a=e[e.length-1];if(!i||!a||s.noFill&&!s.outline)continue;let o=n.px(n.base),c=t.stacked?[...v].reverse():[[a[0],o],[i[0],o]];if(!i1(r,e.length+c.length))continue;if(s.noFill&&e.length>sv){let t=[...e,...c,i];for(let e=0;e+1<t.length;e+=sv)m.push(Z.el("polyline",{points:Q_(t.slice(e,e+sv+1)),fill:"none",stroke:s.outline,"stroke-width":1}));continue}for(let n=0;n===0||n+2<e.length;n+=sv){let r=e.slice(n,n+sv+2),[i,a]=[r[0],r[r.length-1]];m.push(Z.el("polygon",{points:Q_(r)+" "+Q_(t.stacked?v.slice(n,n+sv+2).reverse():[[a[0],o],[i[0],o]]),fill:s.noFill?"none":g,...s.noFill?{stroke:s.outline,"stroke-width":1}:s.edge&&e.length<=sv&&{stroke:s.edge.color,"stroke-width":s.edge.width}}))}}else if(!s.noLine)for(let e of _)m.push(C1(r,s,g,e))}c.push(F1(s,m));for(let e of h)c.push(e)}function lv(e,t,n){let{hiLow:r,upDown:i}=t,a=e=>n.px(L_(n.scale,e)),o=(e,t,n,r)=>[e-t/2,Math.min(a(n),a(r)),t,Math.abs(a(n)-a(r))];for(let n=0;(r||i)&&n<e.points;n++){T(t.series.length);let a=e.slots.of(n),s=t.series.map(e=>e.values[n]).filter(e=>typeof e=="number");if(a===void 0||a<0||a>=e.slots.count||s.length===0||!r1(e.cv))continue;let c=e.mid(a);if(r){let[t,n]=[Math.min(...s),Math.max(...s)],[i,a,l,u]=o(c,r.width,t,n);e.cv.parts.push(A1(i,a,l,u,r.color))}let[l,u]=[t.series[0]?.values[n],t.series.at(-1)?.values[n]];if(i&&typeof l=="number"&&typeof u=="number"){let[t,n,r,a]=o(c,e.slot/(1+i.gapWidth/100),l,u),{fill:s,edge:d}=u>=l?i.up:i.down;e.cv.parts.push(A1(t,n,r,a,s,d?.color,d?.width))}}}function uv(e,t,n,r){let{chart:i,plot:a,parts:o}=e,s=a.fs,c=v1(e,i.valAxis?.fontFace,i.valAxis?.bold),l=!i.valAxis||i.valAxis.gridlines===!0,u=i.valAxis?.gridColor??"#ddd",d=k1(e,i.valAxis,t.scale.ticks.length,r?a.h:a.w),f=r?G0(i):W0(i),p=i.valAxis?.minorGridColor??"#eee";for(let e of!i.valAxis?.minorGridlines||p==="none"?[]:U_(t.scale,i.valAxis,r?a.w:a.h)){let n=t.px(e);o.push(r?$(n,a.y,n,a.y+a.h,p):$(a.x,n,a.x+a.w,n,p))}for(let p of t.scale.ticks){let m=t.px(p),h=W_(p,i.valAxis,n,i.date1904);r?(l&&o.push($(m,a.y,m,a.y+a.h,u,d)),A0(i.valAxis)&&o.push(O1(e,m,f?a.y-s*.5:a.y+a.h+s*1.25,h,s,i.valAxis?.color,c))):(l&&o.push($(a.x,m,a.x+a.w,m,u,d)),A0(i.valAxis)&&o.push(D1(f?a.x+a.w+6:a.x-6,m+s*.35,h,s,f?"start":"end",i.valAxis?.color,c)))}}function dv(e,t,n){let{chart:r,plot:i,parts:a}=e;for(let o of A0(r.valAxis2)?t.scale.ticks:[])a.push(D1(i.x+i.w+6,t.px(o)+i.fs2*.35,W_(o,r.valAxis2,n,r.date1904),i.fs2,"start",r.valAxis2?.color,v1(e,r.valAxis2?.fontFace,r.valAxis2?.bold)))}var fv=e=>e.chartType==="column"||e.chartType==="bar";function pv(e,t,n){let{chart:r,plot:i}=e,a=G1(r),o=t.reduce((e,t)=>t.series.reduce((e,t)=>Math.max(e,t.values.length),e),a?.categories.length??0);if(o===0)return;let s=r.catAxis?.dateUnit,c=(s&&a?e0(e,a,s):void 0)??$1(e,a,o),l=n?i.h:i.w,u=n?i.y:i.x,d=l/c.count,f=n!==(r.catAxis?.reversed===!0),p=r.valAxis?.crossBetween,m=c.count>1&&!t.some(fv)&&(p?p==="midCat":t.every(e=>e.chartType==="area")),h=e=>f?c.count-1-e:e;return{cv:e,horizontal:n,slots:c,points:o,slot:d,flipped:f,onMarks:m,slotStart:e=>u+d*h(e),mid:e=>m?u+l*h(e)/(c.count-1):u+d*(h(e)+.5),trends:[],whiskers:[],labels:[]}}function mv(e){let{chart:t,plot:n}=e.cv,r=e.slots.count,i=e.onMarks,a=Math.ceil(Math.max(t.catAxis?.tickMarkSkip??1,2*r/Math.max(e.horizontal?n.h:n.w,1),r/500)),o=[];for(let t=0;t<r;t+=a)o.push(i?e.mid(t):e.slotStart(t)+(e.flipped?e.slot:0));return i||o.push(e.slotStart(r-1)+(e.flipped?0:e.slot)),o}function hv(e,t,n,r){let{cv:i,horizontal:a}=e,{chart:o,plot:s,parts:c}=i,l=t.px(t.base),u=!a&&W0(o),d=a?l:s.x+(u?s.w:0),f=a&&G0(o),p=a?f?s.y:s.y+s.h:l,m=e=>e?.hidden?"none":e?.lineColor??"#999";c.push($(d,s.y,d,s.y+s.h,m(a?o.catAxis:o.valAxis))),r&&c.push($(s.x+s.w,s.y,s.x+s.w,s.y+s.h,m(o.valAxis2))),c.push($(s.x,p,s.x+s.w,p,m(a?o.valAxis:o.catAxis)));let h=(e,t,n,r)=>M1(e,t.scale.ticks.map(t.px),n,!a,r)+(e?.minorTickMarks?M1(e,U_(t.scale,e,a?s.w:s.h).map(t.px),n,!a,r,!0):""),g=s.catFar?-1:1,_=s.catFar?1:-1;c.push(a?h(o.valAxis,t,p,f?-1:1)+M1(o.catAxis,mv(e),d,!0,_):h(o.valAxis,t,d,u?1:-1)+M1(o.catAxis,mv(e),p,!1,g)),r&&c.push(h(o.valAxis2,n,s.x+s.w,1))}function gv(e,t){let{chart:n,plot:r,parts:i}=e,a=t.filter(e=>e.secondaryAxis),o=t.filter(e=>!e.secondaryAxis),s=o.length>0&&a.length>0,c=s?o:t,l=t.length===1&&t[0]?.chartType==="bar",u=n0(e,i0(e,c,n.valAxis,l),n.valAxis,l,n.catAxis?.crossesAt);uv(e,u,G_(c,n.valAxis),l);let d=u;s&&(d=n0(e,i0(e,a,n.valAxis2,!1),n.valAxis2,!1,void 0),dv(e,d,G_(a,n.valAxis2)));let f=pv(e,t,l);if(!f)return;A0(n.catAxis)&&(f0(f),ov(f));let p=t.reduce((e,t)=>e+(fv(t)?t.stacked?1:t.series.length:0),0),m=e=>e.chartType==="area"?0:fv(e)?1:2,h=t.map((e,t)=>({g:e,k:t})).sort((e,t)=>m(e.g)-m(t.g)||e.k-t.k),g=0;for(let{g:e}of h){let t=e.secondaryAxis&&s?d:u;fv(e)?(s0(f,e,t,p,g),g+=e.stacked?1:e.series.length):(lv(f,e,t),cv(f,e,t))}i.push(F1(r,f.trends));for(let e of f.whiskers)i.push(e);hv(f,u,d,s);for(let e of f.labels)i.push(e)}function _v(e,t,n,r,i,a){let o=(n,r)=>Q(e+r*Math.cos(n))+" "+Q(t+r*Math.sin(n)),s=a-i>2*Math.PI-.1,c=(e,t,n)=>" A"+Q(e)+" "+Q(e)+" 0 "+ +(a-i>Math.PI&&!s)+" "+n+" "+o(t,e),l=(e,t,n,r)=>(s?c(e,(2*t+n)/3,r)+c(e,(t+2*n)/3,r):"")+c(e,n,r);return n>0?"M"+o(i,r)+l(r,i,a,1)+" L"+o(a,n)+l(n,a,i,0)+" Z":"M"+Q(e)+" "+Q(t)+" L"+o(i,r)+l(r,i,a,1)+" Z"}function vv(e,t,n,r){let i=n=>"M "+Q(e-n)+" "+Q(t)+" a "+Q(n)+" "+Q(n)+" 0 1 0 "+Q(n*2)+" 0 a "+Q(n)+" "+Q(n)+" 0 1 0 "+Q(-n*2)+" 0";return i(r)+(n>0?" "+i(n):"")}function yv(e){return e.category&&e.percent&&!e.value&&!e.series&&!e.cells&&!e.size&&e.separator===void 0?{...e,separator:`
`}:e}var bv=200,xv=.72,Sv=.3;function Cv(e,t,n,r){let{chart:i,plot:a}=e,o={outside:[],tall:0,radius:1/0};if(!t)return o;T(t.values.length);let s=e=>typeof e=="number"?Math.abs(e):0,c=t.values.reduce((e,t)=>e+s(t),0),l=-Math.PI/2+(n.firstSliceAngle??0)*Math.PI/180;for(let e=0;c>0&&e<Math.min(t.values.length,bv);e++){let n=s(t.values[e])/c,u=Math.abs(Math.cos(l+n*Math.PI));l+=n*Math.PI*2;let d=U1(t,e);if(!d||n===0||d.pos!=="outEnd"&&d.pos!=="bestFit")continue;let f=Y1(d,a.base),p=J1(i,yv(d),t,e,t.values[e],n),m=p.reduce((e,t)=>Math.max(e,E1(t,f)),0),h=2*xv*(Math.min(a.w,a.h)/2-4-f*1.6)*Math.sin(Math.min(n*Math.PI,Math.PI/2));d.pos==="bestFit"&&m+4<=h||(o.outside[e]=!0,o.tall=Math.max(o.tall,f*(.45+1.15*p.length)),u>Sv&&(o.radius=Math.min(o.radius,((a.w/2-2-m)/u-f*.5)/(1+r(t,e)))))}return o}function wv(e,t){let{chart:n,plot:r,parts:i}=e,a=t.chartType==="doughnut",o=a?t.series:t.series.slice(0,1),s=r.x+r.w/2,c=r.y+r.h/2,l=(e,t)=>a?0:(e.pointExplosions?.[t]??e.explosion??0)/100,u=o.reduce((e,t)=>(t.pointExplosions??[]).reduce((e,t)=>Math.max(e,t),Math.max(e,t.explosion??0)),0),d=Cv(e,a?void 0:o[0],t,l),f=d.tall,p=Math.min(r.w,r.h),m=Math.max(Math.min(Math.max(p/2-4-f,p/4)/(1+(a?0:u/100)),Math.max(d.radius,p/5)),10),h=a?m*((t.holeSize??50)/100):0,g=(m-h)/Math.max(o.length,1),_=[],v=[];o.forEach((o,u)=>{T(o.values.length);let f=o.values.map(e=>typeof e=="number"?Math.abs(e):0),p=f.reduce((e,t)=>e+t,0);if(p<=0)return;let y=h+u*g,b=y+g,x=-Math.PI/2+(t.firstSliceAngle??0)*Math.PI/180;for(let t=0;t<f.length;t++){let u=f[t];if(u===0)continue;let h=u/p,g=x;x+=h*Math.PI*2;let S=o1(n,o,t),C=(g+x)/2,w=s+l(o,t)*m*Math.cos(C),E=c+l(o,t)*m*Math.sin(C);if(S!=="none"||o.outline){if(!r1(e))return;let n=o.pointEdges?.[t]??o.edge,r={stroke:S==="none"?o.outline:n?.color,"stroke-width":Q(n?.width??1)};i.push(h>=1-1e-9?Z.el("path",{"fill-rule":"evenodd",d:vv(s,c,y,b),fill:S,...S==="none"&&r}):Z.el("path",{d:_v(w,E,y,b,g,x),fill:S,...r}))}let D=U1(o,t);if(!D||!r1(e))continue;let O=Y1(D,r.base),k=d.outside[t]===!0||!a&&t>=bv&&D.pos==="outEnd",A=k?Math.cos(C)>Sv?"start":Math.cos(C)<-.3?"end":"middle":"middle",j=k?m+O*(A==="middle"?1.1:.5):y>0?(b+y)/2:b*(D.pos==="ctr"?.5:xv),M=J1(n,yv(D),o,t,o.values[t],h),N=k?O*.575*(M.length-+(A==="middle")):0,[P,F]=X1(e,M,w+j*Math.cos(C),E+(j+N)*Math.sin(C)+O*.35,O,A);if(k){let t=M.reduce((e,t)=>Math.max(e,E1(t,O)),0)*1.1,n=(A==="start"?P:A==="end"?P-t:P-t/2)+(D.shift?.x??0)*e.width,r=F-O*.35+(D.shift?.y??0)*e.height,i=M.length*O*1.15/2,a=[n-O*.25,r-i,n+t+O*.25,r+i];if(T(v.length),v.some(e=>a[0]<e[2]&&e[0]<a[2]&&a[1]<e[3]&&e[1]<a[3])){n1(e,"chart-labels-left-out",1);continue}v.push(a)}Z1(e,_,M,P,F,O,A,D)}});for(let e of _)i.push(e)}function Tv(e,t,n){let{chart:r,plot:i,parts:a}=e,{n:o,scale:s,cx:c,cy:l,R:u,at:d}=t,{fs:f,catFs:p}=i,m=G1(r),h=r.valAxis,g=v1(e,h?.fontFace,h?.bold),_=v1(e,r.catAxis?.fontFace,r.catAxis?.bold),v=h?.gridColor&&h.gridColor!=="none"?h.gridColor:N1;for(let t of s.ticks)t!==s.lo&&(!h||h.gridlines)&&i1(e,o)&&a.push(Z.el("polygon",{points:Q_(Array.from({length:o},(e,n)=>d(n,t))),fill:"none",stroke:v,"stroke-width":1}));for(let e of A0(h)?s.ticks:[])a.push(D1(c-4,d(0,e)[1]+f*.35,W_(e,h,n,r.date1904),f*.85,"end",h?.color,g));let y=j0(h);y&&a.push(D1(i.x+2,i.y+i.h-2,y,f*.85,"start",h?.color));for(let n=0;n<o;n+=t.every){a.push(Z.el("polyline",{points:Q_([[c,l],d(n,s.hi)]),stroke:v,"stroke-width":1}));let i=-Math.PI/2+2*Math.PI*n/o,f=t.names[n]??[],h=Math.cos(i);if(f.length>0){let t=c+(u+p*.5)*h,o=h>.3?"start":h<-.3?"end":"middle",s=o==="start"?e.width-t:o==="end"?t:2*Math.min(t,e.width-t),d=l+(u+p*(o==="middle"?1.3:.8))*Math.sin(i)+p*.35,g=(f.length-1)/2;f.forEach((e,i)=>{a.push(D1(t,d+(i-g)*p*1.15,typeof m?.categories[n]=="number"?e:_1(e,p,Math.max(s-2,p*2)),p,o,r.catAxis?.color,_))})}}}function Ev(e,t,n,{n:r,scale:i,at:a},o){let{chart:s,parts:c}=e,l=t.filled?"zero":s.blanks,u=a1(s,n),d=[[]],f=!1;for(let t=0;t<r;t++){let r=n.values[t],c=typeof r=="number"?r:l==="zero"?0:void 0,p=c!==void 0&&!I_(i,c);if(p&&n1(e,"chart-points-off-scale"),c===void 0||p){(l==="gap"||p)&&(d.push([]),f=!0);continue}let m=a(t,c);if(d[d.length-1].push(m),typeof r!="number")continue;n.marker&&r1(e)&&o.push(T1(n,m[0],m[1],u));let h=U1(n,t);h&&r1(e)&&Q1(e,o,h,J1(s,h,n,t,r),m[0],m[1])}let p={stroke:u,"stroke-width":Q(n.lineWidth??2.5),"stroke-linejoin":"round"};if(!f){c.push(Z.el("polygon",{points:Q_(d[0]),fill:t.filled?u:"none","fill-opacity":t.filled?.5:void 0,...p}));return}let m=d[0],h=d[d.length-1];m.length>0&&h.length>0&&h!==m&&h.push(m[0]);for(let e of d)e.length>1&&c.push(Z.el("polyline",{points:Q_(e),fill:"none",...p}))}function Dv(e,t){let{chart:n,plot:r,parts:i}=e,a=t.series.reduce((e,t)=>Math.max(e,t.values.length),G1(n)?.categories.length??0);if(a===0)return;let o=r.x+r.w/2,s=r.y+r.h/2,c=Math.max(1,Math.ceil(a/36)),l=G1(n),u=r.catFs,d=Math.min(r.w,r.h),f=[];for(let e=0;l&&A0(n.catAxis)&&e<a;e+=c)f[e]=[q1(n,l,e,40)];let p=e=>Math.abs(Math.cos(-Math.PI/2+2*Math.PI*e/a)),m=e=>p(e)>.3,h=e=>{let t=d/2-u*2.1;return e.forEach((e,n)=>{if(m(n)){let i=e.reduce((e,t)=>Math.max(e,E1(t,u)),0);t=Math.min(t,(r.w/2-i-2)/p(n)-u*.5)}}),t},g=h(f);if(g<d/3){let e=f;for(let t of[d/3,d*.29,d/4])if(f=e.map((e,n)=>{if(typeof l?.categories[n]=="number"||!m(n))return e;let i=r.w/2-(t+u*.5)*p(n)-2,a=m1(e[0],u,i);return a.length>1?a:e}),!f.some((t,n)=>t.some(e=>e.endsWith("\u2026"))&&!e[n]?.[0]?.endsWith("\u2026"))&&h(f)>=Math.min(t,h([]))-.5)break;g=h(f)}g=Math.max(g,d/4,10);let _=G_([t],n.valAxis),v=V_(q_([t]),n.valAxis,_,g/(r.fs*1.5)),y={n:a,scale:v,cx:o,cy:s,R:g,every:c,names:f,at:(e,t)=>{let n=-Math.PI/2+2*Math.PI*e/a,r=g*Math.max(0,Math.min(1,Z_(F_(v,t))));return[o+r*Math.cos(n),s+r*Math.sin(n)]}};Tv(e,y,_);let b=[];for(let n of t.series){if(T(a),!i1(e,a+1))break;Ev(e,t,n,y,b)}for(let e of b)i.push(e)}function Ov(e){let t=1/0,n=-1/0,r=1/0;for(let i of e){T(i?.length??0);for(let e of i??[])typeof e=="number"&&(t=Math.min(t,e),n=Math.max(n,e),e>0&&(r=Math.min(r,e)))}if(Number.isFinite(t))return n===t&&(n=t+1),{min:t>0&&t<n*5/6?0:t,max:n,minPositive:r}}function kv(e,t){let{chart:n,plot:r}=e,{fs:i,catFs:a}=r,o=Ov(t.series.map(e=>e.xValues)),s=Ov(t.series.map(e=>e.values));if(!o||!s)return;let c=n.catAxis,l=n.valAxis,u=t.series[0]?.categoryFormat,d=c?.sourceLinked&&u?u:c?.numFmt,f=G_([t],l),p=V_(o,c,d).ticks.reduce((e,t)=>Math.max(e,E1(W_(t,c,d,n.date1904),a)),0),m=V_(o,c,d,r.w/Math.max(p+a,a*3.2)),h=V_(s,l,f,r.h/(i*1.5)),g=(e,t,n)=>{let r=Z_(F_(e,n));return t?.reversed?1-r:r};return{xs:m,ys:h,xFmt:d,yFmt:f,xOf:e=>r.x+g(m,c,e)*r.w,yOf:e=>r.y+r.h-g(h,l,e)*r.h}}function Av(e,t){return t==="min"?e.lo:t==="max"?e.hi:L_(e,t??(e.logBase===void 0?0:e.lo))}function jv(e,t){return t?.labelsAt==="low"?e.lo:t?.labelsAt==="high"?e.hi:Av(e,t?.crossesAt)}function Mv(e,{xs:t,ys:n,xFmt:r,yFmt:i,xOf:a,yOf:o}){let{chart:s,plot:c,parts:l}=e,{fs:u,catFs:d}=c,f=s.catAxis,p=s.valAxis,m=v1(e,f?.fontFace,f?.bold),h=v1(e,p?.fontFace,p?.bold),g=a(jv(t,p)),_=o(jv(n,f));for(let e of!p?.minorGridlines||p.minorGridColor==="none"?[]:U_(n,p,c.h))l.push($(c.x,o(e),c.x+c.w,o(e),p?.minorGridColor??"#eee"));for(let e of!f?.minorGridlines||f.minorGridColor==="none"?[]:U_(t,f,c.w))l.push($(a(e),c.y,a(e),c.y+c.h,f?.minorGridColor??"#eee"));let v=k1(e,p,n.ticks.length,c.w),y=k1(e,f,t.ticks.length,c.h);for(let e of n.ticks)(!p||p.gridlines)&&l.push($(c.x,o(e),c.x+c.w,o(e),p?.gridColor??"#ddd",v)),A0(p)&&l.push(D1(g-6,o(e)+u*.35,W_(e,p,i,s.date1904),u,"end",p?.color,h));for(let n of t.ticks)f?.gridlines&&l.push($(a(n),c.y,a(n),c.y+c.h,f.gridColor??"#ddd",y)),A0(f)&&l.push(O1(e,a(n),_+d*1.25,W_(n,f,r,s.date1904),d,f?.color,m));if(!p?.hidden){let e=a(Av(t,p?.crossesAt));l.push($(e,c.y,e,c.y+c.h,p?.lineColor??"#999")),l.push(M1(p,n.ticks.map(o),e,!0,-1)),p?.minorTickMarks&&l.push(M1(p,U_(n,p,c.h).map(o),e,!0,-1,!0))}if(!f?.hidden){let e=o(Av(n,f?.crossesAt));l.push($(c.x,e,c.x+c.w,e,f?.lineColor??"#999")),l.push(M1(f,t.ticks.map(a),e,!1,1)),f?.minorTickMarks&&l.push(M1(f,U_(t,f,c.w).map(a),e,!1,1,!0))}}var Nv=(e,t)=>typeof t=="number"?e.showNegBubbles?Math.abs(t):t:void 0;function Pv(e,t,n,r,i,a,o,s){let[c,l]=a,u=r.sizes?Nv(n,r.sizes[i]):1;if(u===void 0&&n1(e,"chart-points-off-scale"),u===void 0||!(u>0)||!(o>0))return;let d=u/o,f=s*(n.bubbleByWidth?d:Math.sqrt(d)),p=r.pointColors?.[i]??(r.noFill?"none":a1(e.chart,r));(p!=="none"||r.outline)&&r1(e)&&t.under.push(Z.el("circle",{cx:Q(c),cy:Q(l),r:Q(f),fill:p,...p==="none"?{stroke:r.outline,"stroke-width":1}:{"fill-opacity":.85}}));let m=U1(r,i);m&&r1(e)&&Q1(e,t.over,m,J1(e.chart,m,r,i,r.values[i]),c,l,"r",f)}function Fv(e,t,n,r,{xs:i,ys:a,xOf:o,yOf:s},c,l){let{chart:u}=e,d=(e,t)=>e.logBase===void 0||t>0,f=a1(u,r),p=r.values.length;T(p+(r.sizes?.length??0));let m=[[]],h=[];for(let g=0;g<p;g++){let p=r.xValues?.[g],_=r.values[g];if(typeof p!="number"||typeof _!="number"){typeof _=="number"&&g>=(r.xValues?.length??0)&&n1(e,"chart-points-off-scale"),u.blanks!=="span"&&m.push([]);continue}if(!d(i,p)||!d(a,_)){n1(e,"chart-points-off-scale"),m.push([]);continue}h.push([p,_]);let v=o(p),y=s(_);if(m[m.length-1].push([v,y]),!I_(i,p)||!I_(a,_))continue;if(L1(e,t.whiskers,r,g,"y",_,_,a,s,v,!0),L1(e,t.whiskers,r,g,"x",p,p,i,o,y,!1),n.chartType==="bubble"){Pv(e,t,n,r,g,[v,y],c,l);continue}let b=x1(r,g);b.marker!==!1&&r1(e)&&t.over.push(T1(b,v,y,f));let x=U1(r,g);x&&r1(e)&&Q1(e,t.over,x,J1(u,x,r,g,_),v,y,"r")}let g=i.logBase===void 0&&a.logBase===void 0;r.trendlines&&!g&&n1(e,"chart-trendline-left-out",r.trendlines.length);for(let n of g?r.trendlines??[]:[])B1(e,t.trends,n,h,f,(e,t)=>[o(e),s(t)]);if(n.chartType==="scatter"&&!r.noLine)for(let n of m)t.under.push(C1(e,r,f,n))}function Iv(e,t){let{plot:n,parts:r}=e,i=kv(e,t);if(!i)return;Mv(e,i);let a=t.series.reduce((e,n)=>(n.sizes??[1]).reduce((e,n)=>Math.max(e,Nv(t,n)??0),e),0),o=Math.min(n.w,n.h)/8*((t.bubbleScale??100)/100),s={under:[],trends:[],whiskers:[],over:[]};for(let n of t.series)Fv(e,s,t,n,i,a,o);r.push(F1(n,[...s.under,...s.trends]));for(let e of s.whiskers)r.push(e);for(let e of s.over)r.push(e)}var Lv=2e4,Rv=e=>Number.isFinite(e)?Math.max(0,Math.min(Lv,e)):0;function zv(e){let t=Math.max(e-18,0);return Z.el("path",{d:"M"+Q(t+7)+" 3 L"+Q(t+14)+" 15 L"+Q(t)+" 15 Z",fill:"#fff",stroke:"#999","stroke-width":1,"stroke-linejoin":"round"})+Z.el("path",{d:"M"+Q(t+7)+" 7 L"+Q(t+7)+" 11",fill:"none",stroke:"#999","stroke-width":1})+Z.el("circle",{cx:Q(t+7),cy:13,r:.6,fill:"#999"})}var Bv=(e,t,n)=>v1(e,t,n!==!1);function Vv(e,t){let{chart:n,height:r,parts:i}=e,{plot:a,legend:o}=t,s=t.horizontal?n.valAxis:n.catAxis,c=t.horizontal?n.catAxis:n.valAxis,l=j0(s),u=B0(s,a.base);if(s?.title||l){let c=A0(s)?t.horizontal?a.fs*1.5:a.catH+(n.outerCategories?.length??0)*a.catFs*1.4:0,d=r-o.below-u*.6,f=s?.title&&l?u*1.6:0,p=n.plotBox?Math.min(a.y+a.h+c+u*1.1+f,d):d,m=a.x+a.w/2;l&&i.push(D1(m,p-f,l,u,"middle",s?.titleColor)),s?.title&&i.push(D1(m,p,s.title,u,"middle",s.titleColor,Bv(e,s.titleFace,s.titleBold)))}let d=(e,t,n,r)=>{let i=a.y+a.h/2;return D1(e,i,t,B0(n,a.base),"middle",n.titleColor,{transform:"rotate(-90 "+Q(e)+" "+Q(i)+")",...r})},f=(t,n,r)=>{let o=B0(t,a.base),s=n+(r>0?o*1.1+4:-o*.5);t?.title&&i.push(d(s,t.title,t,Bv(e,t.titleFace,t.titleBold)));let c=j0(t);t&&c&&i.push(d(s+(t.title?r*o*1.6:0),c,t))};!t.horizontal&&W0(n)?f(c,a.x+a.w+t.right,-1):f(c,a.x-t.left,1),t.splitAxes&&f(n.valAxis2,a.x+a.w+t.right,-1)}function Hv(e,t,n,r,i,a=e=>s(w(),"dashes",e),o=!0){let c=Rv(t),l=Rv(n),u=e,d=rv(u,c,l),f=u.dataTable!==void 0&&!d.plot.table;if(u.dataTable&&f){let e=u.dataTable.keys&&(u.legend??"none")==="none"?"b":u.legend,{dataTable:t,...n}=u;u={...n,...e&&{legend:e}},d=rv(u,c,l)}let p=[u.catAxis,u.valAxis,u.valAxis2],m=d.crushed&&(u.title!==void 0||p.some(e=>e&&(A0(e)||e.title!==void 0)));if(m){let[e,t,n]=p.map(e=>{let{title:t,...n}=e??{};return e&&{...n,labelsHidden:!0}}),{title:r,...i}=u;u={...i,...e&&{catAxis:e},...t&&{valAxis:t},...n&&{valAxis2:n}},d=rv(u,c,l)}let{plot:h,title:g,legend:_}=d,v=t1(u,c,l,h,a),y=v.parts;if(f&&n1(v,"chart-data-table-left-out"),m&&n1(v,"chart-labels-left-out"),_.wanted>_.shown&&n1(v,"chart-legend-cut",_.wanted-_.shown),u.background&&y.push(A1(0,0,c,l,u.background)),u.plotBackground&&d.axes&&y.push(A1(h.x,h.y,h.w,h.h,u.plotBackground)),u.border){let{color:e,width:t}=u.border;y.push(A1(t/2,t/2,c-t,l-t,"none",e,t))}if(u.plotBorder&&d.axes){let{color:e,width:t}=u.plotBorder;y.push(A1(h.x,h.y,h.w,h.h,"none",e,t))}let b=()=>{g.lines.forEach((e,t)=>{let n=(g.at?.y??0)+g.fs*(1.15+1.2*t);y.push(D1(g.at?.x??c/2,n,e,g.fs,g.at?"start":"middle",u.titleColor,Bv(v,u.titleFace,u.titleBold)))})};u.titleOver||b();let x=u.groups[0];switch(x?.chartType){case void 0:break;case"pie":case"doughnut":wv(v,x);break;case"scatter":case"bubble":Iv(v,x);break;case"radar":Dv(v,x);break;default:gv(v,u.groups)}d.axes&&Vv(v,d),u.titleOver&&b(),k0(v,_.entries,_.rows,_.w,_.fs,u.titleOver?0:g.h,_.box);let S=[...u.lost??[],...[...v.lost].map(([e,t])=>({code:e,detail:t}))];for(let e of S)i?.add(e.code,e.detail||void 0);return o&&S.length>0&&y.push(zv(c)),Z.el("svg",{xmlns:"http://www.w3.org/2000/svg",width:Q(c),height:Q(l),viewBox:"0 0 "+Q(c)+" "+Q(l),role:"img","aria-label":u.title?.replace(/\n/g," ")||void 0,fill:u.textColor,"font-family":u.fontFace?sh(u.fontFace,void 0):r||void 0,"font-weight":u.bold?700:void 0},y.join(""))}var Uv=new WeakMap;function Wv(e){let t=Uv.get(e);if(!t){let{d:n,fillD:r,strokeD:i,shades:a=[]}=e,o=new Map,s=e=>{let t=o.get(e)??wh(e);return o.set(e,t),t},c=a.length>0||r!==void 0?[r??n,i??n,...a.map(e=>e.d)]:[n],[l,u]=[0,0];for(let e of c){let{segments:t}=s(e);l=Math.max(l,t),u+=t}t={longest:l,together:u,stroked:s(i??n),whole:s(n),all:o},Uv.set(e,t)}return t}function Gv(e,t){let{m:n}=t,r=e.fill,i={fill:"none",defs:"",lost:""};if(!r)return i;switch(r.type){case"none":return i;case"solid":return{...i,fill:r.color};case"pattern":{if(r.lines.length===0||!Rg(t,[{kind:"pattern"}]))return t.sink.add("pattern-drawn-flat"),{...i,fill:r.blend};let e=r.lines.some(e=>e==="up"||e==="down"),a=G(r.pitch*(e?Math.SQRT2:1)),o=G(r.thick/2),[s,c]=[G(-a),G(2*a)],l=(e,t)=>[G(-2*a),s,0].map(n=>"M"+n+" "+e+" L"+G(n+3*a)+" "+t),u={h:"M0 "+o+" L"+a+" "+o,v:"M"+o+" 0 L"+o+" "+a,up:l(c,s),down:l(s,c)},d=Wg(t,"p"),f=n.el("pattern",{id:d,patternUnits:"userSpaceOnUse",width:a,height:a},n.el("rect",{width:a,height:a,fill:r.bg})+n.el("path",{d:r.lines.flatMap(e=>u[e]).join(" "),fill:"none",stroke:r.fg,"stroke-width":r.thick}));return{fill:"url(#"+d+")",defs:f,lost:""}}case"gradient":{if(!Rg(t,[{kind:"gradient"}]))return t.sink.add("gradient-drawn-flat"),{...i,fill:Um(r)};let e=Wg(t,"g"),a=r.stops.map(e=>n.el("stop",{offset:G(e.pos*100)+"%","stop-color":e.color})).join(""),o=(r.angleDeg-90)*Math.PI/180,s=Math.cos(o)/2,c=Math.sin(o)/2,l=r.focus?.x??.5,u=r.focus?.y??.5,d=r.radial?n.el("radialGradient",{id:e,cx:l,cy:u,r:G(Math.hypot(Math.max(l,1-l),Math.max(u,1-u)))},a):n.el("linearGradient",{id:e,x1:G(.5-s),y1:G(.5-c),x2:G(.5+s),y2:G(.5+c)},a);return{fill:"url(#"+e+")",defs:n.el("defs",{},d),lost:""}}case"image":{let[a,o]=[t.slidePaint,new Map(t.paid)],s=Rg(t,[{kind:"picture-pattern"}],[{kind:"pattern"}]);!s&&t.charging&&t.reasons.add("pictures-over-allowance",r.mediaPath);let c=s?gg(r.mediaPath,"image",t,t.box):void 0;if(!c)return[t.slidePaint,t.paid]=[a,o],{...i,lost:Xg("picture",{style:Jg},t)};let l=G(Math.max(e.w,1)),u=G(Math.max(e.h,1)),d=Wg(t,"p");r.tile&&(t.sink.add("tile-stretched"),t.marks.push("tile"));let f=n.el("pattern",{id:d,patternUnits:"userSpaceOnUse",width:l,height:u},n.el("image",{href:c,width:l,height:u,preserveAspectRatio:"none",style:Km(r.opacity)}));return{fill:"url(#"+d+")",defs:n.el("defs",{},f),lost:""}}}}function Kv(e,t,n){return Eh(Wv(t).all,()=>qv(e,t,n))}function qv(e,t,n){let{m:r}=n,i=t.open||t.fillD===""?{fill:"none",defs:"",lost:""}:Gv(e,n),a=e.line,o,s=i.defs;if(a){let e=Yv(a,a.head,n),r=Yv(a,a.tail,n);o={stroke:a.color,"stroke-width":G(a.width),"stroke-dasharray":Jv(a,Wv(t).stroked.length,n),"stroke-linecap":a.cap,"stroke-linejoin":a.join,"marker-start":e.ref,"marker-end":r.ref},s+=e.def+r.def}let c=e.fill?.type==="image"?Math.min(Math.max(e.fill.opacity??1,0),1):Number(/^rgba\(.*, ?([\d.]+)\)$/.exec(i.fill)?.[1]??1),l=i.fill==="none"?"":(t.shades??[]).map(e=>r.el("path",{d:e.d,fill:e.toward>0?"#ffffff":"#000000","fill-opacity":G(Math.abs(e.toward)*c)})).join(""),u=t.fillD!==void 0||l!=="",[d,f]=[t.fillD??t.d,t.strokeD??t.d],p=u?(d&&i.fill!=="none"?r.el("path",{d,fill:i.fill}):"")+l+(f&&o?r.el("path",{d:f,fill:"none",...o}):""):r.el("path",{d:t.d,fill:i.fill,...o}),m=G(Math.max(e.w,1)),h=G(Math.max(e.h,1));return i.lost+r.el("svg",{class:"geom",xmlns:qg,width:m,height:h,overflow:"visible",viewBox:"0 0 "+m+" "+h,style:e.softEdge?Ug(n,[["filter",eh(e.softEdge/2)]],[],"effect-not-drawn"):[]},s+p)}function Jv(e,t,n){if(!e.dashArray)return;let r=+!!e.cap,i=e.dashArray.map((t,n)=>G(Math.max(t+(n%2?r:-r),.01)*e.width)),a=i.reduce((e,t)=>e+t,0);if(a>0){if(!dg(n,"dashes",Math.ceil(t/a)*i.length/2,r>0))n.sink.add("dashes-drawn-solid"),n.marks.push("dashes");else return i.join(" ")}}function Yv(e,t,n){if(!t)return{ref:void 0,def:""};let{m:r}=n,i=Math.max(e.width,2),a=G(t.len*i),o=G(t.w*i),s=G(o/2),c=G(a/2),l=e.color,u=t.type==="oval"||t.type==="diamond",d="M0 0 L"+a+" "+s+" L0 "+o,f=t.type==="oval"?r.el("ellipse",{cx:c,cy:s,rx:c,ry:s,fill:l}):t.type==="diamond"?r.el("path",{d:"M0 "+s+" L"+c+" 0 L"+a+" "+s+" L"+c+" "+o+" Z",fill:l}):t.type==="arrow"?r.el("path",{d,fill:"none",stroke:l,"stroke-width":G(e.width),"stroke-linecap":"round"}):t.type==="stealth"?r.el("path",{d:d+" L"+G(a*.35)+" "+s+" Z",fill:l}):r.el("path",{d:d+" Z",fill:l}),p=Wg(n,"e");return{ref:"url(#"+p+")",def:r.el("defs",{},r.el("marker",{id:p,markerUnits:"userSpaceOnUse",overflow:"visible",markerWidth:a,markerHeight:o,refX:u?c:a,refY:s,orient:"auto-start-reverse"},f))}}var Xv=new WeakMap,Zv=e=>(vo(e)?.whole??0)>ph.outline;function Qv(e,t,n){return e.geometry?.kind==="svgPath"&&!Zv(e.geometry)?Eh(Wv(e.geometry).all,()=>$v(e,t,n)):$v(e,t,n)}function $v(e,t,n){let{m:r}=t,i=e.geometry,a=!1,o=[];if(i?.kind==="roundRect")o.push(["border-radius",X(i.radiusPx)],["overflow","hidden"]);else if(i?.kind==="ellipse")o.push(["border-radius","50%"],["overflow","hidden"]);else if(i?.kind==="svgPath"){let n=()=>[["clip-path","path('"+i.d+"')"]],r=Xv.get(i);!r&&!Zv(i)&&Xv.set(i,r=rg(n())),r&&Rg(t,r)?o.push(...n()):(a=!0,t.charging&&t.reasons.add("pictures-over-allowance",e.mediaPath))}let s=e.rasterPath!==void 0&&t.media.resolve(e.mediaPath,"image")?.partly===!0,{l:c=0,t:l=0,r:u=0,b:d=0}=e.crop??{},f=1/Math.max(1-c-u,.01),p=1/Math.max(1-l-d,.01),m={w:e.w*f,h:e.h*p},h=()=>gg(e.mediaPath,"image",t,m),g=a?void 0:(s?void 0:h())??(e.rasterPath?gg(e.rasterPath,"image",t,m):void 0)??(s?h():void 0);if(!g)return o_(e,Xg("picture",r_(e,[...t_(e),...o]),t),t);let _=i?.kind==="svgPath"&&e.line?{geometry:i,line:{...e.line,head:void 0,tail:void 0}}:void 0,v=_?[]:$g(e.line,t),y=Ug(t,Zm(e.shadow,e.glow),[],"effect-not-drawn"),b=e.softEdge?Ug(t,Qm(e.softEdge,e.w,e.h,i?.kind==="ellipse"),[],"effect-not-drawn"):[],x=[...t_(e),...v,...y,...o,...b],S=e.descr??"",C=Km(e.opacity),w;if(e.crop){let[e,t]=[100*f,100*p];w=r.el("img",{src:g,alt:S,style:[["position","absolute"],["width",G(e)+"%"],["height",G(t)+"%"],["left",G(-c*e)+"%"],["top",G(-l*t)+"%"],...C]}),x.push(["overflow","hidden"])}else w=r.el("img",{src:g,alt:S,style:[...Yg,["display","block"],...C]});let T=Zg(t),E=(i!==void 0||b.length>0)&&T!=="",D=r.el("div",n_(e,x),E?w:w+T),{x:O,y:k,w:A,h:j,rot:M,flipH:N,flipV:P,buildStep:F}=e,ee={x:O,y:k,w:A,h:j,rot:M,flipH:N,flipV:P,buildStep:F};return o_(e,D+(_&&b.length===0?n({kind:"text",..._,...ee},t):"")+(E?r.el("div",{class:"sh",style:t_(e)},T):""),t)}function ey(e,t){let{m:n}=t,r=n_(e,t_(e)),i=t.document&&e.mediaPath?gg(e.mediaPath,e.audioOnly?"audio":"video",t):void 0,a=e.posterPath&&!(i&&e.audioOnly)?gg(e.posterPath,"image",t):void 0;if(i){let o=e.audioOnly?n.el("audio",{controls:"",preload:"metadata",src:i,style:[["width","100%"]]},""):n.el("video",{controls:"",preload:"metadata",src:i,poster:a,style:[...Yg,["background","#000"]]},"");return o_(e,n.el("div",r,o+Zg(t)),t)}let o=e.audioOnly?"audio":"video",s;return a?(t.sink.add("media-not-played"),s=n.el("div",r,n.el("img",{src:a,alt:e.descr??"",style:[...Yg,["object-fit","cover"]]})+Zg(t))):s=Xg(o,r_(e,t_(e)),t),!e.audioOnly&&e.externalUrl?n.el("a",{href:e.externalUrl},s):o_(e,s,t)}var ty=200;function ny(e,t,n){let r=e.align===void 0||e.align==="left"||e.align==="justify",i=!t&&(e.indent??0)<0;if(!r||e.rtl||!(e.tabs!==void 0||i)||!e.runs.some(e=>e.text.includes("	"))||(e.tabs??[]).some(e=>!(e.pos<=n)))return!1;let a=0;for(let t of e.runs){let e=t.br?["",""]:t.text.split("	");for(let n=0;n<e.length;n++)if(a=(n===0?a:0)+e[n].length,!t.br&&n+1<e.length&&a>ty)return!1}return!0}function ry(e){return e.reduce((e,t)=>e+E1(t.caps?t.text.toUpperCase():t.text,t.fontSize??0)+t.text.length*Math.max(0,t.letterSpacing??0),0)}function iy(e){return .7*ry(e)}function ay(e,t,n){for(let r=0;r<e.length;r++){let i=e[r],a=i.br?-1:t(i.text);if(a>=0)return[[...e.slice(0,r),{...i,text:i.text.slice(0,a)}],[{...i,text:i.text.slice(a+ +!!n)},...e.slice(r+1)]]}}function oy(e,t,n,r){let{m:i}=n,a=e.marL??0,o=t?a:a+(e.indent??0),s=[...e.tabs??[],{pos:a,align:"l"}].sort((e,t)=>e.pos-t.pos),c=e=>e.br||e.slideNumber||e.text!=="",l=e=>e.filter(c).map(r).join(""),u=e.runs.filter(c);Dg(n,"runs",e.runs.length-u.length);let d="",f=o;for(let e=0;;){let t=e;for(;t<u.length&&!u[t]?.br;)t++;let o=u.slice(e,t),c=f;for(;;){T(o.length,n.budgets);let e=ay(o,e=>e.indexOf("	"),!0);if(!e)break;let[t,r]=e,a=c+iy(t),u=s.find(e=>e.pos>a+.01);if(!u)break;let f=u.pos-c,p=(e,t)=>i.el("span",{class:e,style:[["min-width",X(G(f))]]},t);if(c=u.pos,u.align==="l"){d+=p("tb",l(t)),o=r;continue}let[m,h]=ay(r,e=>e.indexOf("	"),!1)??[r,[]];if(u.align==="dec"){let e=ay(m,e=>e.search(/[.,](?=\d+[^\d.,]*$)/),!1);e&&(m=e[0],h=[...e[1],...h])}if(m.reduce((e,t)=>e+t.text.length,0)>ty)break;let g=ry(m);if(g>f-ry(t)||u.align==="ctr"&&g/2>n.lineWidth-u.pos)break;let _=l(t);d+=p("tb to",(_?i.el("span",{},_):"")+i.el("span",{class:u.align==="ctr"?"c":"r"},l(m))),o=h}d+=l(o);let p=u[t];if(!p)return d;d+=r(p),e=t+1,f=a}}var sy={left:["flex-start","flex-start"],center:["center","center"],right:["flex-end","flex-end"],justify:["flex-start","flex-end"]},cy={top:"flex-start",middle:"center",bottom:"flex-end"},ly=e=>/^transparent$|, 0\)$/.test(e?.color??"")&&e?.outline?.color||e?.color;function uy(e,t,n,r,i){let{m:a}=i,o=e.paragraphs.filter(e=>e.runs.some(e=>e.text));if(o.length===0||t<=0||n<=0)return"";let s=Math.min(n/o.length,Aa),c=o.map((e,n)=>{let r=e.runs.find(e=>e.text);if(!r)return"";let o=e.runs.map(e=>e.text).join(""),c=Ig(i,gy([{text:o,fontSize:s}],1/0)),l=a.text(o);return Lg(i,c),a.el("text",{x:0,y:G(s*(n+.78)),"font-size":G(s),textLength:G(t),lengthAdjust:"spacingAndGlyphs",fill:ly(r)??"#000","font-family":sh(r.fontFamily,i.defaultFont),"font-weight":r.bold?700:void 0,"font-style":r.italic?"italic":void 0},l)});return a.el("svg",{class:"geom",xmlns:qg,width:G(t),height:G(n),overflow:"visible",style:r?[["transform","scaleX(-1)"]]:[]},c.join(""))}function dy(e,t,n=[0,0,0,0],r=!1,i={w:1/0,h:1/0}){let a=r?[n[2],n[1],n[0],n[3]]:n,[o,s,c,l]=e.insets.map((e,t)=>e+a[t]);t.turned=e.vertical!==void 0,t.lineWidth=e.wrap?Math.max(0,e.vertical?i.h-s-l:i.w-o-c)/(e.columns?.count??1):1/0;let u=[["justify-content",cy[e.anchor]],["padding",X(s)+" "+X(c)+" "+X(l)+" "+X(o)]];e.wrap||u.push(["white-space","nowrap"]),e.vertical&&u.push(["writing-mode",e.vertical==="stack"||e.eastAsian==="right"?"vertical-lr":"vertical-rl"]),(e.vertical==="stack"||e.vertical==="stack-rtl")&&u.push(["text-orientation","upright"]);let d=[...r?["scaleX(-1)"]:[],...e.vertical==="ccw"?["rotate(180deg)"]:[]];d.length>0&&u.push(["transform",d.join(" ")]);let f=Ig(t,gy(yy(e).flatMap((e,t)=>t>0?[fy,...e]:e),e.paragraphs.reduce((e,n)=>Math.min(e,Sy(n,t.lineWidth)),t.lineWidth)));u.push(...Ug(t,$m(e.shadow),[],"effect-not-drawn")),t.box={w:t.box.w,h:t.box.h};let p=e.wrap&&!e.vertical?e.columns:void 0;if(p){let n=e.paragraphs.reduce((e,t)=>e+t.runs.reduce((e,t)=>e+t.text.length,1),0)*p.count,r=(i.w-o-c-p.gap*(p.count-1))/p.count,a=e.paragraphs.reduce((e,t)=>Math.max(e,wy(t.runs)),0),u=p.count*(i.h-s-l);!(r>=3*a)||!(Ty(e,r)<=2*u)||!wg(t,"columns",Math.ceil(Ty(e,0)/(i.h-s-l)))||t.slideColumnText+n>t.budgets.slideColumnText?(t.sink.add("columns-not-drawn"),t.marks.push("columns"),p=void 0):t.slideColumnText+=n}t.lineWidth=e.wrap?p?(i.w-o-c-p.gap*(p.count-1))/p.count:Math.max(0,e.vertical?i.h-s-l:i.w-o-c):1/0;let m,h=e.paragraphs.reduce((e,t)=>e+t.runs.reduce((e,t)=>e+t.text.length,1),0);e.autofit&&t.slideFits<t.budgets.slideAutofitBodies&&t.slideFitText+h<=t.budgets.slideAutofitText?(t.slideFits++,t.slideFitText+=h,m=p?"cols":1):e.autofit&&(t.sink.add("text-not-fitted"),t.marks.push("fit"));let g=Dy(e,t,p!==void 0),_=t.m.el("div",{class:"tx","data-autofit":m,style:u},p?t.m.el("div",{class:"cols",style:[["column-count",String(p.count)],["column-gap",X(p.gap)]]},g):g);return Lg(t,f),_}var fy={text:"",br:!0,fontSize:0},py=e=>e>=10&&e<=13||e===133||e===8232||e===8233,my=e=>Math.abs(e.fontSize??24)*.6+Math.max(0,e.letterSpacing??0);function hy(e,t){let[n,r]=[0,t];for(let t of e)n=Math.max(n,Math.abs(t.fontSize??24)*1.2),r=Math.max(r,my(t));let i=0,[a,o,s]=[0,0,0],c=()=>{let e=i>0?Math.max(1,Math.ceil(i/r)):0;a=Math.max(a,Math.min(i,r)),o+=Math.max(1,e),s+=e,i=0};for(let t of e){let e=my(t),n=0;for(let r=0;r<t.text.length;r++)py(t.text.charCodeAt(r))&&(i+=(r-n)*e,c(),n=r+1);i+=(t.text.length-n)*e,t.br&&c()}return c(),{w:a,h:n,lines:o,inked:s}}function gy(e,t){let{w:n,h:r,inked:i}=hy(e,t);return i>1?{w:n,h:r,times:i}:{w:n,h:r}}function _y(e,t){let{bullet:n}=e;if(!n||n.kind==="none"||n.hidden||e.runs.length===0)return;let r=e.runs.find(e=>e.text.length>0)?.fontSize;return{text:n.kind==="autoNum"?wo(n.numFmt,t??1):ky(n.char??"\u2022",n.font),fontSize:Math.min(n.sizePx??(n.sizeFraction??1)*(r??e.defaultFontSize??24),Aa)}}var vy=new WeakMap;function yy(e){let t=vy.get(e);if(!t){let n=Ey(e.paragraphs);t=e.paragraphs.map((e,t)=>{let r=_y(e,n[t]);return r?[r,...e.runs]:e.runs}),vy.set(e,t)}return t}function by(e){return yy(e).reduce((e,t)=>t.reduce((e,t)=>e+t.text.length,e+ +(t.length===0)),0)}function xy(e){return Math.max(0,e.marL??e.lvl*36)}function Sy(e,t){return Math.max(0,t-xy(e)-Math.max(0,e.indent??0))}function Cy(e,t){let n=e.wrap?t:1/0,r=yy(e);return{w:e.paragraphs.reduce((e,t,i)=>Math.max(e,hy(r[i]??[],Sy(t,n)).w+xy(t)),0),h:Ty(e,n)}}function wy(e){return e.reduce((e,t)=>Math.max(e,Math.abs(t.fontSize??24)),0)}function Ty(e,t){let n=0,r=yy(e);for(let[i,a]of e.paragraphs.entries()){let e=r[i]??[],o=Math.max(hy(e,Sy(a,t)).lines,hy(a.runs,Sy(a,t)).lines),s=e=>Math.max(0,a.lineHeight?.kind==="px"?a.lineHeight.value:e*(a.lineHeight?.value??1.2)),c=s(wy(a.runs)||(a.defaultFontSize??24));n+=o*c+Math.max(0,s(wy(e))-c)+Math.max(0,a.spaceBefore??0)+Math.max(0,a.spaceAfter??0)}return n}function Ey(e){let t=new Map;return e.map(e=>{for(let[n]of t)n>e.lvl&&t.delete(n);if(e.bullet?.kind!=="autoNum"){e.bullet===void 0&&t.delete(e.lvl);return}let n=t.get(e.lvl),r=n===void 0||n.fmt!==e.bullet.numFmt||n.startAt!==e.bullet.startAt?e.bullet.startAt??1:n.n+1;return t.set(e.lvl,{n:r,fmt:e.bullet.numFmt,startAt:e.bullet.startAt}),r})}function Dy(e,t,n=!1){let r=Ey(e.paragraphs),i=[],a=0;for(let[o,s]of e.paragraphs.entries()){let c=s;if(n&&s!==e.paragraphs.at(-1)){let{spaceAfter:e,...t}=s;c={...t,spaceBefore:(s.spaceBefore??0)+a},a=e??0}else n&&(c={...s,spaceBefore:(s.spaceBefore??0)+a});let l=t.lineWidth;t.lineWidth=Sy(c,l),i.push(Oy(c,r[o],t,e.wrap)),t.lineWidth=l}return i.join("")}function Oy(e,t,n,r){let{m:i}=n,a=r?[["white-space","pre-wrap"],["overflow-wrap","anywhere"]]:[["white-space","pre"],["align-self",sy[e.align??"justify"][+!!e.rtl]]];e.rtl&&a.push(["direction","rtl"]),e.align&&a.push(["text-align",e.align]),e.lineHeight&&a.push(["line-height",e.lineHeight.kind==="ratio"?String(e.lineHeight.value):X(e.lineHeight.value)]),e.spaceBefore&&a.push(["margin-top",X(e.spaceBefore)]),e.spaceAfter&&a.push(["margin-bottom",X(e.spaceAfter)]);let o=e.bullet!==void 0&&e.bullet.kind!=="none"&&!e.bullet.hidden?e.bullet:void 0,s=e.marL??(o&&e.lvl>0?e.lvl*36:0),c=e.indent??0;s&&a.push([e.rtl?"padding-right":"padding-left",X(s)]),c&&a.push(["text-indent",X(c)]);let l=e.defaultFontSize??24,u;for(let t of e.runs)t.fontSize!==void 0&&(u?.fontSize===void 0||t.fontSize<u.fontSize)&&(u=t);if(a.push(["font-size",X(u?.fontSize??l)],["font-family",sh(u?.fontFamily,n.defaultFont)]),e.runs.length===0){let e=Ig(n,{w:0,h:0}),t=i.text("\u00A0");return Lg(n,e),i.el("div",{class:"p",style:a},t)}let d="",f=_y(e,t);if(o&&f){let t=e.runs.find(e=>e.text.length>0),r=[["color",o.color??ly(t)??"#000"],["font-size",X(f.fontSize??l)]],a=o.font&&!ma(o.font)?ah(o.font):void 0;a?r.push(["font-family","'"+a+"', sans-serif"]):a===void 0&&t?.fontFamily&&r.push(["font-family",sh(t.fontFamily,n.defaultFont)]);let s=c<0?-c:o.kind==="autoNum"?27:24;r.push(["min-width",X(s)]);let u=Ig(n,gy([f],1/0));d=i.el("span",{class:"bu",style:r},i.text(f.text)),Lg(n,u)}e.tabSize!==void 0&&e.tabSize!==96&&e.runs.some(e=>e.text.includes("	"))&&a.push(["tab-size",X(e.tabSize)]);let p=e=>My(e,n,u?.fontSize);return i.el("div",{class:"p",style:a},d+(!n.turned&&ny(e,o!==void 0,n.lineWidth)?oy(e,o!==void 0,n,p):e.runs.map(p).join("")))}function ky(e,t){let n=ma(t);if(!n)return e;let r=ga(e,n,!0);return(r===e||r==="\u25AF")&&n!=="symbol"?"\u2022":r}var Ay=200,jy=/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303F\uFF01-\uFF60\uFFE0-\uFFE6]|\p{Extended_Pictographic}/gu;function My(e,t,n){let{m:r}=t;if(e.br)return e.fontSize===void 0||e.fontSize===n?r.el("br",{}):r.el("span",{style:[["font-family",sh(e.fontFamily,t.defaultFont)],["font-size",X(e.fontSize)]]},r.el("br",{}));let i=e.slideNumber&&t.slideNumber!==void 0?String(t.slideNumber):e.text,a=gy([{...e,text:i}],t.lineWidth),o=Ig(t,a),s,[c,l]=[0,i.length],u=[["font-family",sh(e.fontFamily,t.defaultFont)]];e.fontSize!==void 0&&!e.baseline&&u.push(["font-size",X(e.fontSize)]),e.bold&&u.push(["font-weight","700"]),e.italic&&u.push(["font-style","italic"]);let d=[];e.underline&&d.push("underline"),e.strike&&d.push("line-through"),d.length>0&&u.push(["text-decoration",d.join(" ")]);let f=ly(e);if(e.gradient){let n=i.length,r=e=>i[e]===" "||i[e]==="\u3000";for(;r(c);)c++;for(;l>c&&r(l-1);)l--;let a=n<=Ay?i.match(jy)?.length??0:n,[o,f]=[e.fontSize??24,Math.max(0,e.letterSpacing??0)],p=t.turned?1:e.caps||e.bold?.75:.6,m=l>c&&n<=Ay&&!/[\t-\r\u0085\u2028\u2029]/.test(i)&&(p*(n-a)+a)*o+n*f<=Math.min(t.lineWidth,t.turned?t.height:t.width)&&t.box.times===void 0;!m&&l>c&&t.sink.add("gradient-drawn-flat");let h=t.box;t.box={w:n*(o+f),h:h.h};let g=[["color",Um(e.gradient)]],_=m?Ug(t,[["background",Hm(e.gradient)],["-webkit-background-clip","text"],["background-clip","text"],["color","transparent"],["white-space","pre"]],g,"gradient-drawn-flat"):g;t.box=h,_!==g&&(e.highlight||d.length>0||l-c<n)&&(s=_),u.push(...s?g:_)}else f&&u.push(["color",f]);e.highlight&&u.push(["background-color",e.highlight]),e.letterSpacing&&u.push(["letter-spacing",X(e.letterSpacing)]),e.baseline&&u.push(["vertical-align",e.baseline==="super"?"super":"sub"],["line-height","0"],["font-size",e.fontSize===void 0?"0.65em":X(G(e.fontSize*.65))]),u.push(...Ug(t,$m(e.shadow,e.glow),[],"effect-not-drawn")),e.caps==="small"?u.push(["font-variant","small-caps"]):e.caps&&u.push(["text-transform","uppercase"]);let p=e=>{t.box={...a,w:a.w*e.length/i.length};let n=r.text(e);return t.box=a,n},m=r.el("span",{style:u},s?p(i.slice(0,c))+r.el("span",{style:s},p(i.slice(c,l)))+p(i.slice(l)):r.text(i));return Lg(t,o),e.link?r.el("a",{href:e.link.href},m):m}function Ny(e,t){let[n,r,i,a]=e.insets,o=e.body?e.vertical===void 0?Ty(e.body,Math.max(0,t-n-i)):Cy(e.body,1/0).w:0;return r+a+o}function Py(e,t){let{m:n}=t,r=(e,n,r)=>(T(r,t.budgets),e.slice(n,n+r).reduce((e,t)=>e+t,0)),i=e.colWidths.reduce((e,t)=>e+t,0)||e.w,a=e.colWidths.map(e=>n.el("col",{style:[["width",G(e/i*100)+"%"]]})).join(""),o=["border-top","border-right","border-bottom","border-left"],s=e.rows.map((t,n)=>t.reduce((t,n,i)=>n.merged||n.rowSpan>1?t:Math.max(t,Ny(n,r(e.colWidths,i,n.colSpan))),e.rowHeights[n]??0));e.rows.forEach((t,n)=>{t.forEach((t,i)=>{let a=t.rowSpan===1?0:Ny(t,r(e.colWidths,i,t.colSpan));a>r(s,n,t.rowSpan)&&s.fill(a,n,n+t.rowSpan)})});let c=(n,a,o)=>{let c=r(e.colWidths,a,o.colSpan),l=r(e.rowHeights,n,o.rowSpan)>0;return{w:c>0?c:Math.max(t.width,i)/e.colWidths.length*o.colSpan,h:Math.max(r(s,n,o.rowSpan),l?0:t.height/e.rows.length*o.rowSpan)}},l=zg(t,e.rows.flatMap((e,t)=>e.flatMap((e,n)=>{let r=e.borders.flatMap(e=>e&&e.dash!=="solid"?[e.width]:[]);return e.merged||r.length===0?[]:[[c(t,n,e),{kind:"dotted-border",width:Math.min(...r)}]]})));l||(t.sink.add("dashes-drawn-solid"),t.marks.push("dashes"));let u=[];for(let i=0;i<e.rows.length;i++){let a=e.rows[i],s=[];for(let u=0;u<a.length;u++){let d=a[u];if(d.merged)continue;let f=r(e.colWidths,u,d.colSpan),[p,m,h,g]=d.insets;t.lineWidth=Math.max(0,f-p-h),t.turned=d.vertical!==void 0;let _=Ig(t,c(i,u,d)),v=[["vertical-align",d.anchor]];e.rtl&&v.push(["direction","ltr"]),d.vertical&&v.push(["writing-mode",d.vertical==="cw"?"vertical-rl":"sideways-lr"]);let y=Qg(d.fill,t);y.lost&&t.marks.push("picture"),v.push(...y.css);let b=d.borders.flatMap((e,t)=>e?[[o[t],`${X(e.width)} ${l?e.dash:"solid"} ${e.color}`]]:[]);Rg(t,[],rg(b).filter(e=>e.kind==="dotted-border")),v.push(...b),v.push(["padding",X(m)+" "+X(h)+" "+X(g)+" "+X(p)]),s.push(n.el("td",{colspan:d.colSpan>1?d.colSpan:void 0,rowspan:d.rowSpan>1?d.rowSpan:void 0,style:v},d.body?Dy(d.body,t):"")),Lg(t,_)}let d=e.rowHeights[i];u.push(n.el("tr",{style:d?[["height",X(d)]]:[]},s.join("")))}let d=n.el("table",{style:[["border-collapse","collapse"],["table-layout","fixed"],["width",X(i)],...e.rtl?[["direction","rtl"]]:[]]},n.el("colgroup",{},a)+n.el("tbody",{},u.join("")));return o_(e,n.el("div",n_(e,t_(e)),d+Zg(t)),t)}var Fy=new WeakMap;function Iy(e){let t=Fy.get(e);if(t)return t;t={weight:1,runs:0,bodies:[]};let n=[];if(e.kind==="text")n.push(e.body);else if(e.kind==="group")t.weight+=e.children.length;else if(e.kind==="table"){t.weight+=e.rows.length+e.colWidths.length;for(let r of e.rows.flat())t.weight+=1,n.push(r.body)}for(let e of n)e&&(t.bodies.push(e),t.weight+=e.paragraphs.length,t.runs+=e.paragraphs.reduce((e,t)=>e+t.runs.length,0));return t.weight+=t.runs,Fy.set(e,t),t}function Ly(e){return e.letters??=e.bodies.reduce((e,t)=>e+by(t),0)}function Ry(e){return(e.kind==="text"||e.kind==="pic")&&e.geometry!==void 0&&e.geometry.kind!=="rect"}var zy=22;function By(e,t){if(e.kind!=="text"||e.geometry.kind!=="svgPath")return e;let{fillD:n,open:r,source:i}=e.geometry,{longest:a,together:o}=vo(e.geometry)??Wv(e.geometry);if(Tg(t,a,o+zy))return e;t.charging&&t.reasons.add("outline-over-allowance",i),t.sink.add("preset-as-rectangle",i);let{fill:s,...c}=e;return{...r||n===""?c:e,geometry:{kind:"rect"},outlineLost:!0}}function Vy(e,t){if(e.kind!=="text"||e.geometry.kind!=="svgPath"||!e.line)return e;let n=yg(t,e.line.width,Wv(e.geometry).stroked.segments);return n===e.line.width?e:(t.sink.add("line-drawn-thinner"),{...e,line:{...e.line,width:n}})}function Hy(e,t){let n=Iy(e);T(8*n.weight,t.budgets),Dg(t,"walked",n.weight),Eg(t,"runs",n.runs),Eg(t,"letters",Ly(n)),Dg(t,"held",Ly(n)),T(Ly(n),t.budgets);let r=Vy(By(e,t),t),i=t.askew;t.askew=i||(r.rot??0)!==0;let a=Ig(t,{...Gy(r),askew:t.askew||Ry(r)});t.marks=[];try{return Ky(r,t)}finally{Lg(t,a),t.askew=i}}var Uy=3;function Wy(e){let t=2*(e.line?.width??0);return{w:Math.max(Math.abs(e.w),t),h:Math.max(Math.abs(e.h),t)}}function Gy(e){if(e.kind!=="text"&&e.kind!=="pic")return e;let{w:t,h:n}=Wy(e);if(e.kind==="pic")return{w:t,h:n};if(e.geometry.kind==="svgPath"){let r=e.line,i=Rh(Wv(e.geometry).whole.reach,(r?.width??0)*(r?.head||r?.tail?Uy:1));[t,n]=[Math.max(t,i.w),Math.max(n,i.h)]}if(e.body){let[r,i,a,o]=e.body.insets,s=e.body.vertical!==void 0,c=Cy(e.body,Math.max(0,s?e.h-i-o:e.w-r-a)),[l,u]=s?[c.h,c.w]:[c.w,c.h];[t,n]=[Math.max(t,l+r+a),Math.max(n,u+i+o)]}return{w:t,h:n}}function Ky(e,t){switch(e.kind){case"text":return qy(e,t);case"pic":return Qv(e,t,Hy);case"video":return ey(e,t);case"table":return Py(e,t);case"chart":return Jy(e,t);case"group":return Yy(e,t);case"lost":return o_(e,Xg(e.what,r_(e,t_(e)),t),t)}}function qy(e,t){let n=t_(e);t.marks=e.outlineLost?["outline"]:[];let r="";if(e.geometry.kind==="svgPath")r=Kv(e,e.geometry,t),n.push(...Ug(t,th(e.shadow,e.glow),[],"effect-not-drawn"));else{let i=Qg(e.fill,t),{faint:a=[]}=i;r=i.lost;let o=e.fill!==void 0&&e.fill.type!=="none",s=e.geometry.kind==="roundRect"?[["border-radius",X(e.geometry.radiusPx)]]:e.geometry.kind==="ellipse"?[["border-radius","50%"]]:[],c=e.softEdge&&o?Ug(t,Qm(e.softEdge,e.w,e.h,e.geometry.kind==="ellipse"),[],"effect-not-drawn"):[];if(c.length+a.length>0?r+=t.m.el("div",{style:[...Jg,...i.css,...s,...c,...a]},""):n.push(...i.css),c.length===0&&n.push(...$g(e.line,t)),o&&c.length===0){let r=t.box;t.box={...Wy(e),askew:r.askew},n.push(...Ug(t,Zm(e.shadow,e.glow),[],"effect-not-drawn")),t.box=r}else n.push(...Ug(t,th(e.shadow,e.glow),[],"effect-not-drawn"));c.length===0&&n.push(...s)}let i=t.mirrored!==e_(e),a=e.body?e.body.warp?uy(e.body,e.w,e.h,i,t):dy(e.body,t,e.textRect,i,e):"";return o_(e,t.m.el("div",n_(e,n),r+Zg(t)+a),t)}function Jy(e,t){let{m:n}=t,r=n_(e,t_(e)),i;if(e.chart){let r=e.chart.groups.flatMap(e=>e.series),a=r.reduce((e,t)=>Math.max(e,t.values.length,t.categories.length,t.xValues?.length??0,t.sizes?.length??0),1),o=r.length*a;ug(t,o);let[s,c]=[t.slidePaint,t.slideDashes],l=new gr,u=Hv(e.chart,e.w,e.h,sh(void 0,t.defaultFont),l,e=>dg(t,"dashes",e));Hg(t,u)?(i=n.foreign(u,o),l.list().forEach(e=>t.sink.add(e.code,e.detail,e.count))):(t.budgets.dashes+=t.slideDashes-c,[t.slidePaint,t.slideDashes]=[s,c],t.charging&&t.reasons.add("chart-over-allowance"))}else if(e.fallbackImagePath){let r=gg(e.fallbackImagePath,"image",t,e);r&&(i=n.el("img",{src:r,alt:e.descr??"",style:Yg}))}return o_(e,i===void 0?Xg("chart",r_(e,t_(e)),t):n.el("div",r,i+Zg(t)),t)}function Yy(e,t){let n=t.mirrored;t.mirrored=n!==e_(e);let r=e.children.map(e=>Hy(e,t)).join("");return t.mirrored=n,o_(e,t.m.el("div",n_(e,t_(e)),r),t)}var Xy="data-s",Zy=new Set(["alt","aria-label","title"]),Qy=["data:image/","blob:"],$y="abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-",e2={elements:["animate","base","embed","fencedframe","form","frame","iframe","link","meta","object","portal","script","set","style","template","use","webview"],attributes:["attributionsrc","background","commandfor","formaction","interestfor","is","name","ping","popover","popovertarget","poster","srcdoc","srcset","xlink:href"]},t2=e=>e.split("#",1)[0]??"";function n2(e,t,n){let r=e.replace(/[\u0080-\uffff]/g,"\uFFFF").toLowerCase();if(["\\","image-set(","image(","src(","attr(","element("].some(e=>r.includes(e)))return!0;for(let i=r.indexOf("url("),a=-1;i>=0;i=a){a=r.indexOf("url(",i+4);let o=r[i+4]==='"',s=i+(o?5:4),[c="",l]=e.slice(s,a<0?void 0:a).split(o?'"':/[ \t\n\r\f)]/,2);if(l===void 0&&a>=0||!t.some(e=>r.startsWith(e,s))||!n(t2(c)))return!0}return!1}function r2(e,t,n,r){return Zy.has(t)||t==="href"&&e==="a"?!0:t==="src"||t==="href"?Qy.some(e=>n.startsWith(e))&&r(t2(n)):t==="id"?Array.from(n).every(e=>$y.includes(e)):t==="data-s"?!n2(n,Qy,r):!n2(n,["#"],()=>!0)}var i2=new Set(["width","height","min-height","tab-size","background","background-blend-mode","background-color","background-image","background-repeat","background-size","color","font-family","font-size","font-style","font-variant","font-weight","letter-spacing","text-emphasis","text-emphasis-position","text-shadow","text-transform"]);function a2(e,t,n,r){for(let i of[e,...Array.from(e.querySelectorAll(`[${Xy}]`))]){let a=i.getAttribute("data-s")??"";if(i.removeAttribute(Xy),"style"in i&&i.style instanceof r){i.style.cssText=a;for(let r of Array.from(i.style))(i===e?n:t).has(r)||i.style.removeProperty(r)}}}function o2(e,t,n,r=()=>!0){let i=new Set(e.elements),a=new Set(e.attributes).add(Xy);if(Array.from(a).some(e=>e.toLowerCase()==="style"))throw TypeError('lockFor: names.attributes lists "style", whose properties the lock cannot check. Take it off, have the converter write styles under STYLE_ATTRIBUTE, and call applyStyles on each unit.');for(let[e,t]of[["elements",i],["attributes",a]]){let n=Array.from(t).find(t=>{let n=t.toLowerCase();return e2[e].includes(n)||e==="attributes"&&n.startsWith("on")});if(n)throw TypeError(`lockFor: names.${e} lists "${n}", which the lock cannot make safe. Take it off the list. Why: "The lock" in the README of @meridian/ooxml-to-html.`)}function o({defaultView:e}){if(!e)throw Error("lockFor: the document that page() gave has no window (its defaultView is null). Have page() give the document that the units will be shown in: the page's own, or a frame's contentDocument.");return e}function s(e,t){return i.has(e)&&t.every(([t,n])=>a.has(t)&&r2(e,t,n,r))}function c(r){let i=t(),{DOMParser:a}=o(i),{body:c}=new a().parseFromString(r,"text/html"),l=c.firstElementChild;if(c.childElementCount===1&&l?.localName==="section"&&l.className===e.unit&&[l,...Array.from(l.querySelectorAll("*"))].every(e=>s(e.localName,Array.from(e.attributes,({name:e,value:t})=>[e,t]))))return n(l),i.importNode(l,!0)}function l(e){let{style:n}=t().createElement("div");for(let t of e)n.setProperty(t,"inherit");return new Set(Array.from(n))}let u=()=>l(e.properties),d,f;function p(n){d??=u(),f??=l(e.properties.filter(e=>i2.has(e))),a2(n,d,f,o(t()).CSSStyleDeclaration)}return{isKnown:s,parse:c,knownProperties:u,applyStyles:p}}var s2=t=>o2(t,()=>document,e),c2=1048576,l2=2e3,u2=5e3,d2=2*u2,f2=5e3,p2=768*c2,m2=15e3,h2={entries:4e3,xmlPartBytes:8*c2,mediaPartBytes:64*c2,totalBytes:256*c2};function g2(e){let{top:t,bottom:n}=e.getBoundingClientRect();return Math.abs((t+n-innerHeight)/2)}var _2=["scroll","wheel","keydown","pointerdown","click"];async function v2(e,t,r,i){let a=new Set,o=()=>void 0,s=new AbortController;for(let e of _2)window.addEventListener(e,({target:t})=>{(e!=="scroll"||t===document&&!n())&&(i.renew(e),o())},{capture:!0,passive:!0,signal:s.signal});let c=e=>{for(let{isIntersecting:n,target:r}of e)t.has(r)&&(r.classList.toggle("near",n),n?a.add(r):a.delete(r))},l=new IntersectionObserver(e=>{c(e),o()},{rootMargin:"100% 0px"});t.forEach((e,t)=>l.observe(t));try{for(;t.size>0;){await r(),c(l.takeRecords());let[n]=i.inOrder()?t.keys():[],s=a.size>0&&i.near()?Array.from(a).reduce((e,t)=>g2(t)<g2(e)?t:e):n;if(s===void 0){i.rests(),e.classList.toggle("resting",a.size>0),await new Promise(e=>{o=e}),e.classList.remove("resting");continue}a.delete(s),l.unobserve(s),s.classList.remove("near");let u=t.get(s);t.delete(s),u?.()}}finally{l.disconnect(),s.abort(),a.forEach(e=>e.classList.remove("near"))}}var y2=()=>performance.memory?.usedJSHeapSize??0;function b2(e){let t=0,n=performance.now();return()=>{let r=performance.now();return t+=Math.min(r-n,1e3),n=r,t>e||y2()>p2}}function x2(e){return e instanceof r?e.code==="stopped"?"too-big":e.code:"failed"}function S2(e){let t=[],n=[];return{url:(r,i)=>{let a=URL.createObjectURL(new Blob([r],{type:i})),o=new Image;return t.push(new Promise(t=>{o.addEventListener("load",()=>t()),o.addEventListener("error",()=>{e(),t()})})),o.src=a,n.push(a),a},tried:()=>Promise.all(t.map((e,t)=>e.then(()=>{URL.revokeObjectURL(n[t])})))}}function C2(e){let{root:n,began:r,units:i,failed:a,soFar:o,pictures:s,onward:c,atRest:l}=e,u=async e=>{let u=performance.now()-r,d=u+d2,f=-1,p=0,m=!1,h=()=>a()>=p,g=new Map(i.map(([t,n])=>[t,()=>{let t=performance.now();n(),p++,u+=Math.min(performance.now()-t,f2),!m&&performance.now()-r>u2&&!h()&&(m=!0,e(o()))}]));await v2(n,g,t(),{near:()=>!c&&u<=d,inOrder:()=>u<=d2||h()||u<=d&&!!c?.(u<=f),renew:e=>{d=u+d2,e==="click"&&(f=d)},rests:()=>l?.()}),await Promise.race([s.tried(),new Promise(e=>{setTimeout(e,l2)})]),e(o())};return new Promise(e=>{u(e).catch(()=>e("failed"))})}export{W as $,vu as A,a as At,ns as B,Kg as C,w as Ct,sh as D,s as Dt,Ih as E,b as Et,Fc as F,ma as G,no as H,zc as I,Di as J,Xi as K,Cs as L,$l as M,r as Mt,Mc as N,X as O,x as Ot,Pc as P,fi as Q,Ss as R,Bg as S,v as St,Oh as T,o as Tt,Da as U,ss as V,ga as W,oa as X,Si as Y,vi as Z,Ig as _,B as _t,S2 as a,wr as at,gg as b,R as bt,s2 as c,gr as ct,Jg as d,V as dt,G as et,Qg as f,U as ft,Gg as g,E as gt,ug as h,F as ht,C2 as i,Er as it,ou as j,S as jt,Bm as k,y as kt,Xy as l,_r as lt,Rg as m,z as mt,m2 as n,Wr as nt,x2 as o,Ur as ot,Zg as p,L as pt,xi as q,f2 as r,Tr as rt,b2 as s,Dr as st,h2 as t,Gr as tt,Hy as u,fr as ut,lg as v,pe as vt,ph as w,T as wt,sg as x,I as xt,Lg as y,H as yt,ds as z};