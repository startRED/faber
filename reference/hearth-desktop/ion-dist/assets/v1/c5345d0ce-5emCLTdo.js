import{eW}from"./c3526461d-CcBgp-ah.js";import{QL}from"./cc8498a90-BLO25UFW.js";import{XH}from"./ce5312527-Mv7Va3W_.js";import{Aj,ER,HS,LP,VP,gE,lk,nW,sF,sS,u7}from"./c7e72431d-CR_OrkJL.js";import{b1}from"./c57d1f915-CSo-QH2T.js";import{S4}from"./cb4105777-CsBWYpMj.js";import{o as Pq}from"./cc4b74920-DB-tQt9k.js";var G$=QL(()=>({domains:new Map,transitions:[]}),"createDefaultData"),Ic=G$(),aY={getDomains:QL(()=>Ic.domains,"getDomains"),getTransitions:QL(()=>Ic.transitions,"getTransitions"),setDomains:QL(e=>{if(e)for(let t of e){let e=t.domain,n=(t.items??[]).map(e=>({label:e.label}));Ic.domains.set(e,{name:e,items:n})}},"setDomains"),setTransitions:QL(e=>{e&&(Ic.transitions=e.filter(e=>e.from!==e.to||(XH.warn(`Cynefin: self-loop transition on domain "${e.from}" is not meaningful and will be skipped.`),!1)).map(e=>({from:e.from,to:e.to,label:e.label||void 0})))},"setTransitions"),getConfig:QL(()=>S4({...lk.cynefin,...LP().cynefin}),"getConfig"),clear:QL(()=>{gE(),Ic=G$()},"clear"),setAccTitle:sS,getAccTitle:u7,setDiagramTitle:VP,getDiagramTitle:nW,getAccDescription:sF,setAccDescription:ER},SP=QL(e=>{b1(e,aY),aY.setDomains(e.domains),aY.setTransitions(e.transitions)},"populate"),s5={parse:QL(async e=>{let t=await eW("cynefin",e);XH.debug(t),SP(t)},"parse")};function _D(e){let t=e+0x6d2b79f5|0;return t=Math.imul(t^t>>>15,t|1),t^=t+Math.imul(t^t>>>7,t|61),((t^t>>>14)>>>0)/4294967296}QL(_D,"seededRandom");function W4(e){let t=0;for(let n=0;n<e.length;n++){let r=e.charCodeAt(n);t=(t<<5)-t+r,t|=0}return t}QL(W4,"hashString");function TP(e,t){return typeof e=="number"&&Number.isFinite(e)&&e!==0?e:W4(t)}QL(TP,"resolveSeed");function Mc(e,t,n,r){let i=e/2,a=r??e*.015,o=t/7,s=[];for(let e=0;e<=7;e++){let t=_D(n+e*17)*a*2-a;s.push({x:i+t,y:e*o})}let c=`M${s[0].x},${s[0].y}`;for(let e=0;e<s.length-1;e++){let t=s[e],r=s[e+1],i=(t.y+r.y)/2,o=e%2==0?1:-1,l=a*1.5*o*_D(n+e*31+7),u=t.x+l,d=i,f=r.x-l;c+=` C${u},${d} ${f},${i} ${r.x},${r.y}`}return c}QL(Mc,"generateFoldPath");function CY(e,t,n,r){let i=t/2,a=r??t*.015,o=e/7,s=[];for(let e=0;e<=7;e++){let t=_D(n+e*23)*a*2-a;s.push({x:e*o,y:i+t})}let c=`M${s[0].x},${s[0].y}`;for(let e=0;e<s.length-1;e++){let t=s[e],r=s[e+1],i=(t.x+r.x)/2,o=e%2==0?1:-1,l=a*1.5*o*_D(n+e*37+11),u=i,d=t.y+l,f=i,p=r.y-l;c+=` C${u},${d} ${f},${p} ${r.x},${r.y}`}return c}QL(CY,"generateHorizontalBoundary");function r0(e,t){let n=e/2,r=t*.5,i=t,a=e*.03;return[`M${n},${r}`,`C${n+a},${r+(i-r)*.2}`,`${n-a*1.5},${r+(i-r)*.55}`,`${n+a*.5},${r+(i-r)*.75}`,`C${n-a},${r+(i-r)*.85}`,`${n+a*.3},${r+(i-r)*.95}`,`${n},${i}`].join(" ")}QL(r0,"generateCliffPath");function KU(e,t,n,r){return[`M${e-n},${t}`,`A${n},${r} 0 1,1 ${e+n},${t}`,`A${n},${r} 0 1,1 ${e-n},${t}`,"Z"].join(" ")}QL(KU,"generateConfusionPath");var Ww={complex:{model:"Probe \u2192 Sense \u2192 Respond",practice:"Emergent Practices"},complicated:{model:"Sense \u2192 Analyse \u2192 Respond",practice:"Good Practices"},clear:{model:"Sense \u2192 Categorise \u2192 Respond",practice:"Best Practices"},chaotic:{model:"Act \u2192 Sense \u2192 Respond",practice:"Novel Practices"},confusion:{model:"",practice:"Disorder"}},eT=QL((e,t)=>{let n=e/2,r=t/2;return{complex:{cx:n/2,cy:r/2,x:0,y:0,w:n,h:r},complicated:{cx:n+n/2,cy:r/2,x:n,y:0,w:n,h:r},chaotic:{cx:n/2,cy:r+r/2,x:0,y:r,w:n,h:r},clear:{cx:n+n/2,cy:r+r/2,x:n,y:r,w:n,h:r},confusion:{cx:n,cy:r,x:n*.7,y:r*.7,w:n*.6,h:r*.6}}},"getDomainLayouts"),FW=QL(()=>{let e=Aj(),t=LP();return S4(e,t.themeVariables).cynefin},"getCynefinDomainColors"),p4=3,jv={draw:QL((e,t,n,r)=>{let i=r.db,a=i.getDomains(),o=i.getTransitions(),s=i.getDiagramTitle(),c=i.getAccTitle(),l=i.getAccDescription(),u=i.getConfig(),d=FW();XH.debug("Rendering Cynefin diagram");let f=u.width,p=u.height,m=u.padding,h=u.showDomainDescriptions,g=u.boundaryAmplitude,_=f+m*2,v=p+m*2,y={complex:d.complexBg,complicated:d.complicatedBg,clear:d.clearBg,chaotic:d.chaoticBg,confusion:d.confusionBg},b=Pq(t);HS(b,v,_,u.useMaxWidth??!0),b.attr("viewBox",`0 0 ${_} ${v}`),c&&b.append("title").text(c),l&&b.append("desc").text(l);let x=b.append("g").attr("transform",`translate(${m}, ${m})`),S=eT(f,p),C=TP(u.seed,t),w=x.append("g").attr("class","cynefin-backgrounds"),T=["complex","complicated","chaotic","clear"];for(let e of T){let t=S[e];w.append("rect").attr("class","cynefinDomain").attr("x",t.x).attr("y",t.y).attr("width",t.w).attr("height",t.h).attr("fill",y[e]).attr("fill-opacity",.4).attr("stroke","none")}let E=x.append("g").attr("class","cynefin-boundaries");E.append("path").attr("class","cynefinBoundary").attr("d",Mc(f,p,C,g)).attr("fill","none"),E.append("path").attr("class","cynefinBoundary").attr("d",CY(f,p,C+100,g)).attr("fill","none"),E.append("path").attr("class","cynefinCliff").attr("d",r0(f,p)).attr("fill","none");let D=f*.15,O=p*.15;x.append("path").attr("class","cynefinConfusion").attr("d",KU(f/2,p/2,D,O)).attr("fill",y.confusion).attr("fill-opacity",.5);let k=x.append("g").attr("class","cynefin-labels");for(let e of T){let t=S[e];k.append("text").attr("class","cynefinDomainLabel").attr("x",t.cx).attr("y",h?t.cy-30:t.cy).attr("text-anchor","middle").attr("dominant-baseline","middle").text(e.charAt(0).toUpperCase()+e.slice(1))}if(k.append("text").attr("class","cynefinDomainLabel").attr("x",f/2).attr("y",h?p/2-10:p/2).attr("text-anchor","middle").attr("dominant-baseline","middle").text("Confusion"),h){let e=x.append("g").attr("class","cynefin-subtitles");for(let t of T){let n=S[t],r=Ww[t];e.append("text").attr("class","cynefinSubtitle").attr("x",n.cx).attr("y",n.cy-10).attr("text-anchor","middle").attr("dominant-baseline","middle").text(r.model),e.append("text").attr("class","cynefinSubtitle").attr("x",n.cx).attr("y",n.cy+5).attr("text-anchor","middle").attr("dominant-baseline","middle").text(r.practice)}e.append("text").attr("class","cynefinSubtitle").attr("x",f/2).attr("y",p/2+8).attr("text-anchor","middle").attr("dominant-baseline","middle").text(Ww.confusion.practice)}let A=x.append("g").attr("class","cynefin-items");for(let e of["complex","complicated","chaotic","clear","confusion"]){let t=a.get(e);if(!t||t.items.length===0)continue;let n=S[e],r=e==="confusion",i=t.items,o=0;r&&t.items.length>p4&&(o=t.items.length-p4,i=t.items.slice(0,p4));let s;if(r){let e=h?22:14;s=n.cy+e}else s=n.cy+(h?25:15);if([...i].forEach((t,r)=>{let i=s+r*30,a=A.append("g"),o=a.append("text").attr("class","cynefinItemText").attr("x",0).attr("y",13).attr("text-anchor","middle").attr("dominant-baseline","central").text(t.label),c=t.label.length*7,l=o.node();if(l&&typeof l.getBBox=="function"){let e=l.getBBox();e.width>0&&(c=e.width)}let u=c+20,d=n.cx-u/2;a.attr("transform",`translate(${d}, ${i})`),a.insert("rect","text").attr("class","cynefinItem").attr("x",0).attr("y",0).attr("width",u).attr("height",26).attr("rx",4).attr("ry",4).attr("fill",y[e]).attr("fill-opacity",.95),o.attr("x",u/2).attr("y",13)}),o>0){let t=s+i.length*30,r=`+${o} more`,a=A.append("g"),c=a.append("text").attr("class","cynefinItemText").attr("x",0).attr("y",13).attr("text-anchor","middle").attr("dominant-baseline","central").text(r),l=r.length*7,u=c.node();if(u&&typeof u.getBBox=="function"){let e=u.getBBox();e.width>0&&(l=e.width)}let d=l+20,f=n.cx-d/2;a.attr("transform",`translate(${f}, ${t})`),a.insert("rect","text").attr("class","cynefinItemOverflow").attr("x",0).attr("y",0).attr("width",d).attr("height",26).attr("rx",4).attr("ry",4).attr("fill",y[e]).attr("fill-opacity",.6),c.attr("x",d/2).attr("y",13)}}if(o.length>0){let e=b.select("defs").empty()?b.append("defs"):b.select("defs"),n=`cynefin-arrow-${t}`;e.append("marker").attr("id",n).attr("viewBox","0 0 10 10").attr("refX",9).attr("refY",5).attr("markerWidth",6).attr("markerHeight",6).attr("orient","auto-start-reverse").append("path").attr("d","M 0 0 L 10 5 L 0 10 z").attr("class","cynefinArrowHead");let r=x.append("g").attr("class","cynefin-arrows");o.forEach(e=>{let t=S[e.from],i=S[e.to];if(!t||!i)return;if(e.from===e.to){XH.warn(`Cynefin renderer: skipping self-loop on domain "${e.from}"`);return}let a=t.cx,o=t.cy,s=i.cx,c=i.cy,l=(a+s)/2,u=(o+c)/2,d=s-a,f=c-o,p=Math.sqrt(d*d+f*f),m=p*.15,h=-f/p,g=d/p,_=l+h*m,v=u+g*m;r.append("path").attr("class","cynefinArrowLine").attr("d",`M${a},${o} Q${_},${v} ${s},${c}`).attr("fill","none").attr("marker-end",`url(#${n})`),e.label&&r.append("text").attr("class","cynefinArrowLabel").attr("x",_).attr("y",v-6).attr("text-anchor","middle").attr("dominant-baseline","auto").text(e.label)})}s&&x.append("text").attr("class","cynefinTitle").attr("x",f/2).attr("y",-m/2).attr("text-anchor","middle").attr("dominant-baseline","middle").text(s)},"draw")},v9=QL(()=>{let e=Aj(),t=LP();return S4(e,t.themeVariables).cynefin},"getCynefinTheme"),yx={parser:s5,db:aY,renderer:jv,styles:QL(()=>{let e=v9();return`
	.cynefinDomain {
		stroke: none;
	}
	.cynefinDomainLabel {
		font-size: ${e.domainFontSize}px;
		font-weight: bold;
		fill: ${e.labelColor};
	}
	.cynefinSubtitle {
		font-size: ${e.itemFontSize-1}px;
		fill: ${e.textColor};
		font-style: italic;
	}
	.cynefinItem {
		fill-opacity: 0.95;
		stroke: ${e.boundaryColor};
		stroke-width: 1;
	}
	.cynefinItemText {
		font-size: ${e.itemFontSize}px;
		fill: ${e.textColor};
	}
	.cynefinItemOverflow {
		fill-opacity: 0.6;
		stroke: ${e.boundaryColor};
		stroke-width: 1;
		stroke-dasharray: 3 2;
	}
	.cynefinBoundary {
		stroke: ${e.boundaryColor};
		stroke-width: ${e.boundaryWidth};
		stroke-dasharray: 6 3;
	}
	.cynefinCliff {
		stroke: ${e.cliffColor};
		stroke-width: ${e.cliffWidth};
	}
	.cynefinConfusion {
		stroke: ${e.boundaryColor};
		stroke-width: 1.5;
		stroke-dasharray: 4 2;
	}
	.cynefinArrowLine {
		stroke: ${e.arrowColor};
		stroke-width: ${e.arrowWidth};
		fill: none;
	}
	.cynefinArrowHead {
		fill: ${e.arrowColor};
		stroke: none;
	}
	.cynefinArrowLabel {
		font-size: ${e.itemFontSize-1}px;
		fill: ${e.textColor};
	}
	.cynefinTitle {
		font-size: ${e.domainFontSize+2}px;
		font-weight: bold;
		fill: ${e.labelColor};
	}
	`},"styles"),...0};export{yx as diagram};