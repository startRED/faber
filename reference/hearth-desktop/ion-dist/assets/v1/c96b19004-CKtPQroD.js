import{eW}from"./c3526461d-CcBgp-ah.js";import{QL}from"./cc8498a90-BLO25UFW.js";import{XH}from"./ce5312527-Mv7Va3W_.js";import{ER,HS,Pc,VP,gE,lk,nW,sF,sS,u7}from"./c7e72431d-CR_OrkJL.js";import{Mp}from"./cfa761c0c-BIltOu5z.js";import{Jg,jE}from"./c2a6d07ee--DpCm77O.js";import{b1}from"./c57d1f915-CSo-QH2T.js";import{S4,vW}from"./cb4105777-CsBWYpMj.js";import{o as Pq}from"./cc4b74920-DB-tQt9k.js";var l8=lk.pie,Ib={sections:new Map,showData:!1,config:l8},HV=Ib.sections,lC=Ib.showData,W0=structuredClone(l8),aY={getConfig:QL(()=>structuredClone(W0),"getConfig"),clear:QL(()=>{HV=new Map,lC=Ib.showData,gE()},"clear"),setDiagramTitle:VP,getDiagramTitle:nW,setAccTitle:sS,getAccTitle:u7,setAccDescription:ER,getAccDescription:sF,addSection:QL(({label:e,value:t})=>{if(t<0)throw Error(`"${e}" has invalid value: ${t}. Negative values are not allowed in pie charts. All slice values must be >= 0.`);HV.has(e)||(HV.set(e,t),XH.debug(`added new section: ${e}, with value: ${t}`))},"addSection"),getSections:QL(()=>HV,"getSections"),setShowData:QL(e=>{lC=e},"setShowData"),getShowData:QL(()=>lC,"getShowData")},KM=QL((e,t)=>{b1(e,t),t.setShowData(e.showData),e.sections.map(t.addSection)},"populateDb"),s5={parse:QL(async e=>{let t=await eW("pie",e);XH.debug(t),KM(t,aY)},"parse")},t8=QL(e=>`
  .pieCircle{
    stroke: ${e.pieStrokeColor};
    stroke-width : ${e.pieStrokeWidth};
    opacity : ${e.pieOpacity};
  }
  .pieCircle.highlighted{
    scale: 1.05;
    opacity: 1;
  }
  .pieCircle.highlightedOnHover:hover{
    transition-duration: 250ms;
    scale: 1.05;
    opacity: 1;
  }
  .pieOuterCircle{
    stroke: ${e.pieOuterStrokeColor};
    stroke-width: ${e.pieOuterStrokeWidth};
    fill: none;
  }
  .pieTitleText {
    text-anchor: middle;
    font-size: ${e.pieTitleTextSize};
    fill: ${e.pieTitleTextColor};
    font-family: ${e.fontFamily};
  }
  .slice {
    font-family: ${e.fontFamily};
    fill: ${e.pieSectionTextColor};
    font-size:${e.pieSectionTextSize};
    // fill: white;
  }
  .legend text {
    fill: ${e.pieLegendTextColor};
    font-family: ${e.fontFamily};
    font-size: ${e.pieLegendTextSize};
  }
`,"getStyles"),BF=QL(e=>{let t=[...e.values()].reduce((e,t)=>e+t,0),n=[...e.entries()].map(([e,t])=>({label:e,value:t})).filter(e=>e.value/t*100>=1);return jE().value(e=>e.value).sort(null)(n)},"createPieArcs"),yx={parser:s5,db:aY,renderer:{draw:QL((e,t,n,r)=>{XH.debug(`rendering pie chart
`+e);let i=r.db,a=Pc(),o=S4(i.getConfig(),a.pie),s=Pq(t),c=s.append("g");c.attr("transform","translate(225,225)");let{themeVariables:l}=a,[u]=vW(l.pieOuterStrokeWidth);u??=2;let d=o.legendPosition,f=o.textPosition,p=o.donutHole>0&&o.donutHole<=.9?o.donutHole:0,m=Jg().innerRadius(p*185).outerRadius(185),h=Jg().innerRadius(185*f).outerRadius(185*f),g=c.append("g");g.append("circle").attr("cx",0).attr("cy",0).attr("r",185+u/2).attr("class","pieOuterCircle");let _=i.getSections(),v=BF(_),y=[l.pie1,l.pie2,l.pie3,l.pie4,l.pie5,l.pie6,l.pie7,l.pie8,l.pie9,l.pie10,l.pie11,l.pie12],b=0;_.forEach(e=>{b+=e});let x=v.filter(e=>(e.data.value/b*100).toFixed(0)!=="0"),S=Mp(y).domain([..._.keys()]);g.selectAll("mySlices").data(x).enter().append("path").attr("d",m).attr("fill",e=>S(e.data.label)).attr("class",e=>{let t="pieCircle";return o.highlightSlice==="hover"?t+=" highlightedOnHover":o.highlightSlice===e.data.label&&(t+=" highlighted"),t}),g.selectAll("mySlices").data(x).enter().append("text").text(e=>(e.data.value/b*100).toFixed(0)+"%").attr("transform",e=>"translate("+h.centroid(e)+")").style("text-anchor","middle").attr("class","slice");let C=c.append("text").text(i.getDiagramTitle()).attr("x",0).attr("y",-200).attr("class","pieTitleText"),w=[..._.entries()].map(([e,t])=>({label:e,value:t})),T=c.selectAll(".legend").data(w).enter().append("g").attr("class","legend");T.append("rect").attr("width",18).attr("height",18).style("fill",e=>S(e.label)).style("stroke",e=>S(e.label)),T.append("text").attr("x",22).attr("y",14).text(e=>i.getShowData()?`${e.label} [${e.value}]`:e.label);let E=Math.max(...T.selectAll("text").nodes().map(e=>e?.getBoundingClientRect().width??0)),D=450,O=490,k=w.length*22;switch(d){case"center":T.attr("transform",(e,t)=>{let n=22*w.length/2,r=-E/2-22,i=t*22-n;return"translate("+r+","+i+")"});break;case"top":D+=k,T.attr("transform",(e,t)=>`translate(${-E/2-22}, ${t*22-185})`),g.attr("transform",()=>`translate(0, ${k+22})`);break;case"bottom":D+=k,T.attr("transform",(e,t)=>{let n=-E/2-22,r=t*22- -207;return"translate("+n+","+r+")"});break;case"left":O+=22+E,T.attr("transform",(e,t)=>{let n=22*w.length/2;return"translate(-207,"+(t*22-n)+")"}),g.attr("transform",()=>`translate(${E+18+4}, 0)`);break;default:O+=22+E,T.attr("transform",(e,t)=>{let n=22*w.length/2;return"translate(216,"+(t*22-n)+")"})}let A=C.node()?.getBoundingClientRect().width??0,j=225-A/2,M=225+A/2,N=Math.min(0,j),P=Math.max(O,M)-N;s.attr("viewBox",`${N} 0 ${P} ${D}`),HS(s,D,P,o.useMaxWidth)},"draw")},styles:t8,...0};export{yx as diagram};