import{IV,dw}from"./shared-1-BzFBF8-5.js";import{YS,iO,pB}from"./cca2848de-Un6ikCa1.js";import{Nz}from"./shared-0-CZC98JTC.js";function Zw(e){return i5(e.replace(/\r\n/g,`
`))}function i5(e){return dw(e).replace(Nz(),e=>e===`
`||e==="	"?e:IV(e)).replace(/\p{Zs}|\u2800/gu,e=>e===" "?e:IV(e))}function fK(e,t,n){let r=t.headerStart,i=r+t.header.length;e[r-1]==="\r"&&e[r]===`
`&&(r+=1),e[i-1]==="\r"&&e[i]===`
`&&--i,i=Math.max(r,i);let a=e.slice(r,i).split(/(\r\n|[\n\r])/).map((e,t)=>t%2==0?n(e).replace(/^([ \t]*)-(?=--)/,"$1\\x2d"):e==="\r"?`${n(e)}\n`:n(e)).join("");return{start:r,text:a,end:i}}function k0(e,t=Zw,n=Zw){let r=YS(e)??pB(e)??iO(e);if(!r)return t(e);let i=fK(e,r,n),a=t(e.slice(0,i.start));return a+(a.endsWith(`
`)||i.text===""||i.text.startsWith(`
`)?"":`
`)+i.text+t(e.slice(i.end))}export{Zw,fK,i5,k0};