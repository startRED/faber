import{TR,VV}from"./shared-160-NwZrjp6M.js";import{MI,wD}from"./shared-1-BzFBF8-5.js";import{NW}from"./shared-21-D_O7kA_7.js";import{Df,HQ,_t,_w,ev,pq,vl}from"./c698f0e3d-DW_H2r-I.js";import"./c1108bc2e-C9wKAdTT.js";import{BM}from"./c60ea2d4f-Le4HyCPh.js";import{$N,Bw,Zi,k2,lA}from"./c02979482-B2Zb6EvF.js";import{Ci,zX}from"./c75d3cf71-DnOEXthI.js";function TX(e){let t=[];return e.forEach((n,r)=>{let i=[],a=new Map;for(let o of n){let n=o.label.trim().replace(/\s+/g," "),s=a.get(n)??0;a.set(n,s+1);let c=`${s} ${n}`,l=t.findIndex(e=>e.key===c);if(l===-1){let t=e.map((e,t)=>t===r?o:void 0);i.push({key:c,label:o.label,cells:t})}else t[l].cells[r]=o,t.splice(l,0,...i),i=[]}t.push(...i)}),t}var wV=TR(()=>/(?<=\])[\p{C}\p{DI}]*(?=\()|(?<=<)(?=ant[A-Z])/gu);function Hp(e){return e?.replace(/!?\[([^[\]]*)\]\(<?(?:https?:|mailto:|\/\/|www\.)(?:[^()]|\([^()]*\))*\)/gi,"$1").replace(wV()," ")}function Wm(e){return e.replace(/^[ \t]+/gm,"")}function t4(e,t){return t==="html"?Wm(Ci(e).map((e,t)=>t%3==2&&!/```|~~~|<\/?ant/.test(e)?`\`${e}\``:_t(e)).join("")):e}function Mz(e,t,n){let r=t.replace(/[^\w+#-][^]*/,"");if(n!=="html"){let t=wD(e);return`${t}${r}\n${e}\n${t}`}return/```|~~~|<\/?ant/.test(e)?Wm(_t(e)):`~~~${r||"text"}\n${e}\n~~~`}function Pi({title:e,description:t=""},n,r){if(r==="speech"||vl(e)==="")return Df(n(e),n(t));let[i,...a]=zX(t.replace(/\r\n?/g,`
`)).map(e=>"code"in e?Mz(e.code,e.info,r):t4(e.lines,r)),o=i.includes(`
`)?[HQ(n(e)),i]:[Df(n(e),i.trimStart())];return ev([...o,...a],`
`)}function V5(e,t){let n=`${t+1}. `;return n+e.replace(/\n(?!\n)/g,`\n${" ".repeat(n.length)}`)}function KR({days:e},t,n){return e.map((r,i)=>{let a=r.stops.map(e=>`- ${ev([t(e.time),Df(t(e.name),t(e.blurb))]," \u00B7 ")}`),o=vl(r.day_label)||n.formatMessage({defaultMessage:"Day {dayNumber}",id:"+H+e7xI8E8"},{dayNumber:i+1}),s=e.length>1?HQ(t(o)):"";return ev([s,a.join(`
`)],`

`)}).join(`

`)}function iH({products:e},t,n){let r=e=>{let n=t(Hp(e));return t===vl?n.replace(/(\\*)\|/g,"$1$1\\|"):n},i=e=>`| ${e.join(" | ")} |`,a=e=>typeof e=="string"?e:e===void 0?"\u2013":e?n.formatMessage({defaultMessage:"Yes",id:"a5msuh5ORp"}):n.formatMessage({defaultMessage:"No",id:"oUWADlOjJt"}),o=TX(e.map(e=>e.attributes)).map(({label:e,cells:t})=>i([r(e),...t.map(e=>r(a(e?.value)))]));return[i(["",...e.map(e=>ev([r(e.name),r(e.price)]," \u00B7 "))]),i(["---",...e.map(()=>"---")]),...o].join(`
`)}function v3(e,t){let n=t==="speech"?null:VV(e);if(n===null)return"";let{username:r,password:i,hostname:a}=new URL(n);if(r!==""||i!==""||a.includes(":"))return"";let o=n.replace(/[[\]]/g,encodeURIComponent);return t==="html"?`<${o}>`:o}function eD(e,t,n,r){let i=e=>{let r=Hp(NW(e,1/0));return t(n==="speech"?pq(r):r)};return e.filter(({name:e})=>i(e)!=="").map(({name:e,price:t,blurb:a,url:o})=>{let s=ev([i(t),i(a)],". ");return ev([Df(i(e),s),v3(o,n)],r)})}function A$({toolName:e,result:t},n,r,i){switch(e){case MI.StepCardDisplayV0:return Zi(t)?.steps.map(e=>Pi(e,n,i)).map(V5).join(`
`);case MI.ItineraryDisplayV0:{let e=$N(t);return e?KR(e,n,r):void 0}case MI.ComparisonCardDisplayV0:{let e=lA(t);return e?iH(e,n,r):void 0}case MI.PlacesListDisplayV0:return Bw(t)?.places.map(e=>_w(n,e.name,e.description,e.tips)).join(`
`);case MI.FeaturedCardDisplayV0:{let e=k2(t);return e?eD(e.products,n,i,`
`).join(`

`):void 0}case MI.ProductCarouselDisplayV0:{let e=k2(t);return e?eD(e.products,n,i,`
  `).map(e=>`- ${e}`).join(`
`):void 0}case MI.FiguresCardDisplayV0:{let e=BM(t);if(!e)return;let r=[...e.figures.map(e=>_w(n,e.label,e.value)),...e.rows.map(e=>_w(n,e.label,e.value,[e.detail??""]))];return ev([HQ(n(e.title)),r.join(`
`)],`

`)}default:return}}export{A$ as cardMarkdown};