import{QL}from"./cc8498a90-BLO25UFW.js";import{cW}from"./ce5312527-Mv7Va3W_.js";import{ER,HS,Pc,VP,gE,nW,sF,sS,u7}from"./c7e72431d-CR_OrkJL.js";import{Jg}from"./c2a6d07ee--DpCm77O.js";import{cq}from"./c26ae3b21-FnjBmG0S.js";import{HH,Ks,ds,xL}from"./cd2668c7a-BJ_UU7cX.js";var s5=(function(){var e=QL(function(e,t,n,r){for(n||={},r=e.length;r--;n[e[r]]=t);return n},"o"),t=[6,8,10,11,12,14,16,17,18],n=[1,9],r=[1,10],i=[1,11],a=[1,12],o=[1,13],s=[1,14],c={trace:QL(function(){},"trace"),yy:{},symbols_:{error:2,start:3,journey:4,document:5,EOF:6,line:7,SPACE:8,statement:9,NEWLINE:10,title:11,acc_title:12,acc_title_value:13,acc_descr:14,acc_descr_value:15,acc_descr_multiline_value:16,section:17,taskName:18,taskData:19,$accept:0,$end:1},terminals_:{2:"error",4:"journey",6:"EOF",8:"SPACE",10:"NEWLINE",11:"title",12:"acc_title",13:"acc_title_value",14:"acc_descr",15:"acc_descr_value",16:"acc_descr_multiline_value",17:"section",18:"taskName",19:"taskData"},productions_:[0,[3,3],[5,0],[5,2],[7,2],[7,1],[7,1],[7,1],[9,1],[9,2],[9,2],[9,1],[9,1],[9,2]],performAction:QL(function(e,t,n,r,i,a,o){var s=a.length-1;switch(i){case 1:return a[s-1];case 2:this.$=[];break;case 3:a[s-1].push(a[s]),this.$=a[s-1];break;case 4:case 5:this.$=a[s];break;case 6:case 7:this.$=[];break;case 8:r.setDiagramTitle(a[s].substr(6)),this.$=a[s].substr(6);break;case 9:this.$=a[s].trim(),r.setAccTitle(this.$);break;case 10:case 11:this.$=a[s].trim(),r.setAccDescription(this.$);break;case 12:r.addSection(a[s].substr(8)),this.$=a[s].substr(8);break;case 13:r.addTask(a[s-1],a[s]),this.$="task"}},"anonymous"),table:[{3:1,4:[1,2]},{1:[3]},e(t,[2,2],{5:3}),{6:[1,4],7:5,8:[1,6],9:7,10:[1,8],11:n,12:r,14:i,16:a,17:o,18:s},e(t,[2,7],{1:[2,1]}),e(t,[2,3]),{9:15,11:n,12:r,14:i,16:a,17:o,18:s},e(t,[2,5]),e(t,[2,6]),e(t,[2,8]),{13:[1,16]},{15:[1,17]},e(t,[2,11]),e(t,[2,12]),{19:[1,18]},e(t,[2,4]),e(t,[2,9]),e(t,[2,10]),e(t,[2,13])],defaultActions:{},parseError:QL(function(e,t){if(t.recoverable)this.trace(e);else{var n=Error(e);throw n.hash=t,n}},"parseError"),parse:QL(function(e){var t=this,n=[0],r=[],i=[null],a=[],o=this.table,s="",c=0,l=0,u=0,d=2,f=1,p=a.slice.call(arguments,1),m=Object.create(this.lexer),h={yy:{}};for(var g in this.yy)Object.prototype.hasOwnProperty.call(this.yy,g)&&(h.yy[g]=this.yy[g]);m.setInput(e,h.yy),h.yy.lexer=m,h.yy.parser=this,m.yylloc===void 0&&(m.yylloc={});var _=m.yylloc;a.push(_);var v=m.options&&m.options.ranges;this.parseError=typeof h.yy.parseError=="function"?h.yy.parseError:Object.getPrototypeOf(this).parseError;function y(e){n.length-=2*e,i.length-=e,a.length-=e}QL(y,"popStack");function b(){var e=r.pop()||m.lex()||f;return typeof e!="number"&&(e instanceof Array&&(r=e,e=r.pop()),e=t.symbols_[e]||e),e}QL(b,"lex");for(var x,S,C,w,T,E={},D,O,k,A;;){if(C=n[n.length-1],this.defaultActions[C]?w=this.defaultActions[C]:(x??=b(),w=o[C]&&o[C][x]),w===void 0||!w.length||!w[0]){var j="";for(D in A=[],o[C])this.terminals_[D]&&D>d&&A.push("'"+this.terminals_[D]+"'");j=m.showPosition?"Parse error on line "+(c+1)+`:
`+m.showPosition()+`
Expecting `+A.join(", ")+", got '"+(this.terminals_[x]||x)+"'":"Parse error on line "+(c+1)+": Unexpected "+(x==f?"end of input":"'"+(this.terminals_[x]||x)+"'"),this.parseError(j,{text:m.match,token:this.terminals_[x]||x,line:m.yylineno,loc:_,expected:A})}if(w[0]instanceof Array&&w.length>1)throw Error("Parse Error: multiple actions possible at state: "+C+", token: "+x);switch(w[0]){case 1:n.push(x),i.push(m.yytext),a.push(m.yylloc),n.push(w[1]),x=null,S?(x=S,S=null):(l=m.yyleng,s=m.yytext,c=m.yylineno,_=m.yylloc,u>0&&u--);break;case 2:if(O=this.productions_[w[1]][1],E.$=i[i.length-O],E._$={first_line:a[a.length-(O||1)].first_line,last_line:a[a.length-1].last_line,first_column:a[a.length-(O||1)].first_column,last_column:a[a.length-1].last_column},v&&(E._$.range=[a[a.length-(O||1)].range[0],a[a.length-1].range[1]]),T=this.performAction.apply(E,[s,l,c,h.yy,w[1],i,a].concat(p)),T!==void 0)return T;O&&(n=n.slice(0,-1*O*2),i=i.slice(0,-1*O),a=a.slice(0,-1*O)),n.push(this.productions_[w[1]][0]),i.push(E.$),a.push(E._$),k=o[n[n.length-2]][n[n.length-1]],n.push(k);break;case 3:return!0}}return!0},"parse")};c.lexer=(function(){return{EOF:1,parseError:QL(function(e,t){if(this.yy.parser)this.yy.parser.parseError(e,t);else throw Error(e)},"parseError"),setInput:QL(function(e,t){return this.yy=t||this.yy||{},this._input=e,this._more=this._backtrack=this.done=!1,this.yylineno=this.yyleng=0,this.yytext=this.matched=this.match="",this.conditionStack=["INITIAL"],this.yylloc={first_line:1,first_column:0,last_line:1,last_column:0},this.options.ranges&&(this.yylloc.range=[0,0]),this.offset=0,this},"setInput"),input:QL(function(){var e=this._input[0];return this.yytext+=e,this.yyleng++,this.offset++,this.match+=e,this.matched+=e,e.match(/(?:\r\n?|\n).*/g)?(this.yylineno++,this.yylloc.last_line++):this.yylloc.last_column++,this.options.ranges&&this.yylloc.range[1]++,this._input=this._input.slice(1),e},"input"),unput:QL(function(e){var t=e.length,n=e.split(/(?:\r\n?|\n)/g);this._input=e+this._input,this.yytext=this.yytext.substr(0,this.yytext.length-t),this.offset-=t;var r=this.match.split(/(?:\r\n?|\n)/g);this.match=this.match.substr(0,this.match.length-1),this.matched=this.matched.substr(0,this.matched.length-1),n.length-1&&(this.yylineno-=n.length-1);var i=this.yylloc.range;return this.yylloc={first_line:this.yylloc.first_line,last_line:this.yylineno+1,first_column:this.yylloc.first_column,last_column:n?(n.length===r.length?this.yylloc.first_column:0)+r[r.length-n.length].length-n[0].length:this.yylloc.first_column-t},this.options.ranges&&(this.yylloc.range=[i[0],i[0]+this.yyleng-t]),this.yyleng=this.yytext.length,this},"unput"),more:QL(function(){return this._more=!0,this},"more"),reject:QL(function(){if(this.options.backtrack_lexer)this._backtrack=!0;else return this.parseError("Lexical error on line "+(this.yylineno+1)+`. You can only invoke reject() in the lexer when the lexer is of the backtracking persuasion (options.backtrack_lexer = true).
`+this.showPosition(),{text:"",token:null,line:this.yylineno});return this},"reject"),less:QL(function(e){this.unput(this.match.slice(e))},"less"),pastInput:QL(function(){var e=this.matched.substr(0,this.matched.length-this.match.length);return(e.length>20?"...":"")+e.substr(-20).replace(/\n/g,"")},"pastInput"),upcomingInput:QL(function(){var e=this.match;return e.length<20&&(e+=this._input.substr(0,20-e.length)),(e.substr(0,20)+(e.length>20?"...":"")).replace(/\n/g,"")},"upcomingInput"),showPosition:QL(function(){var e=this.pastInput(),t=Array(e.length+1).join("-");return e+this.upcomingInput()+`
`+t+"^"},"showPosition"),test_match:QL(function(e,t){var n,r,i;if(this.options.backtrack_lexer&&(i={yylineno:this.yylineno,yylloc:{first_line:this.yylloc.first_line,last_line:this.last_line,first_column:this.yylloc.first_column,last_column:this.yylloc.last_column},yytext:this.yytext,match:this.match,matches:this.matches,matched:this.matched,yyleng:this.yyleng,offset:this.offset,_more:this._more,_input:this._input,yy:this.yy,conditionStack:this.conditionStack.slice(0),done:this.done},this.options.ranges&&(i.yylloc.range=this.yylloc.range.slice(0))),r=e[0].match(/(?:\r\n?|\n).*/g),r&&(this.yylineno+=r.length),this.yylloc={first_line:this.yylloc.last_line,last_line:this.yylineno+1,first_column:this.yylloc.last_column,last_column:r?r[r.length-1].length-r[r.length-1].match(/\r?\n?/)[0].length:this.yylloc.last_column+e[0].length},this.yytext+=e[0],this.match+=e[0],this.matches=e,this.yyleng=this.yytext.length,this.options.ranges&&(this.yylloc.range=[this.offset,this.offset+=this.yyleng]),this._more=!1,this._backtrack=!1,this._input=this._input.slice(e[0].length),this.matched+=e[0],n=this.performAction.call(this,this.yy,this,t,this.conditionStack[this.conditionStack.length-1]),this.done&&this._input&&(this.done=!1),n)return n;if(this._backtrack){for(var a in i)this[a]=i[a];return!1}return!1},"test_match"),next:QL(function(){if(this.done)return this.EOF;this._input||(this.done=!0);var e,t,n,r;this._more||(this.yytext="",this.match="");for(var i=this._currentRules(),a=0;a<i.length;a++)if(n=this._input.match(this.rules[i[a]]),n&&(!t||n[0].length>t[0].length)){if(t=n,r=a,this.options.backtrack_lexer){if(e=this.test_match(n,i[a]),e!==!1)return e;if(this._backtrack){t=!1;continue}return!1}if(!this.options.flex)break}return t?(e=this.test_match(t,i[r]),e!==!1&&e):this._input===""?this.EOF:this.parseError("Lexical error on line "+(this.yylineno+1)+`. Unrecognized text.
`+this.showPosition(),{text:"",token:null,line:this.yylineno})},"next"),lex:QL(function(){return this.next()||this.lex()},"lex"),begin:QL(function(e){this.conditionStack.push(e)},"begin"),popState:QL(function(){return this.conditionStack.length-1>0?this.conditionStack.pop():this.conditionStack[0]},"popState"),_currentRules:QL(function(){return this.conditionStack.length&&this.conditionStack[this.conditionStack.length-1]?this.conditions[this.conditionStack[this.conditionStack.length-1]].rules:this.conditions.INITIAL.rules},"_currentRules"),topState:QL(function(e){return e=this.conditionStack.length-1-Math.abs(e||0),e>=0?this.conditionStack[e]:"INITIAL"},"topState"),pushState:QL(function(e){this.begin(e)},"pushState"),stateStackSize:QL(function(){return this.conditionStack.length},"stateStackSize"),options:{"case-insensitive":!0},performAction:QL(function(e,t,n,r){switch(n){case 0:case 1:break;case 2:return 10;case 3:case 4:break;case 5:return 4;case 6:return 11;case 7:return this.begin("acc_title"),12;case 8:return this.popState(),"acc_title_value";case 9:return this.begin("acc_descr"),14;case 10:return this.popState(),"acc_descr_value";case 11:this.begin("acc_descr_multiline");break;case 12:this.popState();break;case 13:return"acc_descr_multiline_value";case 14:return 17;case 15:return 18;case 16:return 19;case 17:return":";case 18:return 6;case 19:return"INVALID"}},"anonymous"),rules:[/^(?:%(?!\{)[^\n]*)/i,/^(?:[^\}]%%[^\n]*)/i,/^(?:[\n]+)/i,/^(?:\s+)/i,/^(?:#[^\n]*)/i,/^(?:journey\b)/i,/^(?:title\s[^#\n;]+)/i,/^(?:accTitle\s*:\s*)/i,/^(?:(?!\n||)*[^\n]*)/i,/^(?:accDescr\s*:\s*)/i,/^(?:(?!\n||)*[^\n]*)/i,/^(?:accDescr\s*\{\s*)/i,/^(?:[\}])/i,/^(?:[^\}]*)/i,/^(?:section\s[^#:\n;]+)/i,/^(?:[^#:\n;]+)/i,/^(?::[^#\n;]+)/i,/^(?::)/i,/^(?:$)/i,/^(?:.)/i],conditions:{acc_descr_multiline:{rules:[12,13],inclusive:!1},acc_descr:{rules:[10],inclusive:!1},acc_title:{rules:[8],inclusive:!1},INITIAL:{rules:[0,1,2,3,4,5,6,7,9,11,14,15,16,17,18,19],inclusive:!0}}}})();function l(){this.yy={}}return QL(l,"Parser"),l.prototype=c,c.Parser=l,new l})();s5.parser=s5;var IL=s5,SM="",HV=[],jS=[],ui=[],jG=QL(function(){HV.length=0,jS.length=0,SM="",ui.length=0,gE()},"clear"),IM=QL(function(e){SM=e,HV.push(e)},"addSection"),lR=QL(function(){return HV},"getSections"),LC=QL(function(){let e=be(),t=0;for(;!e&&t<100;)e=be(),t++;return jS.push(...ui),jS},"getTasks"),MM=QL(function(){let e=[];return jS.forEach(t=>{t.people&&e.push(...t.people)}),[...new Set(e)].sort()},"updateActors"),sp=QL(function(e,t){let n=t.substr(1).split(":"),r=0,i=[];n.length===1?(r=Number(n[0]),i=[]):(r=Number(n[0]),i=n[1].split(","));let a=i.map(e=>e.trim()),o={section:SM,type:SM,people:a,task:e,score:r};ui.push(o)},"addTask"),A$=QL(function(e){let t={section:SM,type:SM,description:e,task:e,classes:[]};jS.push(t)},"addTaskOrg"),be=QL(function(){let e=QL(function(e){return ui[e].processed},"compileTask"),t=!0;for(let[n,r]of ui.entries())e(n),t&&=r.processed;return t},"compileTasks"),Wx={getConfig:QL(()=>Pc().journey,"getConfig"),clear:jG,setDiagramTitle:VP,getDiagramTitle:nW,setAccTitle:sS,getAccTitle:u7,setAccDescription:ER,getAccDescription:sF,addSection:IM,getSections:lR,getTasks:LC,addTask:sp,addTaskOrg:A$,getActors:QL(function(){return MM()},"getActors")},Ko=QL(e=>`.label {
    font-family: ${e.fontFamily};
    color: ${e.textColor};
  }
  .mouth {
    stroke: #666;
  }

  line {
    stroke: ${e.textColor}
  }

  .legend {
    fill: ${e.textColor};
    font-family: ${e.fontFamily};
  }

  .label text {
    fill: #333;
  }
  .label {
    color: ${e.textColor}
  }

  .face {
    ${e.faceColor?`fill: ${e.faceColor}`:"fill: #FFF8DC"};
    stroke: #999;
  }

  .node rect,
  .node circle,
  .node ellipse,
  .node polygon,
  .node path {
    fill: ${e.mainBkg};
    stroke: ${e.nodeBorder};
    stroke-width: 1px;
  }

  .node .label {
    text-align: center;
  }
  .node.clickable {
    cursor: pointer;
  }

  .arrowheadPath {
    fill: ${e.arrowheadColor};
  }

  .edgePaths .path {
    stroke: ${e.lineColor};
    stroke-width: 1.5px;
  }

  .flowchart-link {
    stroke: ${e.lineColor};
    fill: none;
  }

  .edgeLabel {
    background-color: ${e.edgeLabelBackground};
    rect {
      opacity: 0.5;
    }
    text-align: center;
  }

  .cluster rect {
  }

  .cluster text {
    fill: ${e.titleColor};
  }

  div.mermaidTooltip {
    position: absolute;
    text-align: center;
    max-width: 200px;
    padding: 2px;
    font-family: ${e.fontFamily};
    font-size: 12px;
    background: ${e.tertiaryColor};
    border: 1px solid ${e.border2};
    border-radius: 2px;
    pointer-events: none;
    z-index: 100;
  }

  .task-type-0, .section-type-0  {
    ${e.fillType0?`fill: ${e.fillType0}`:""};
  }
  .task-type-1, .section-type-1  {
    ${e.fillType0?`fill: ${e.fillType1}`:""};
  }
  .task-type-2, .section-type-2  {
    ${e.fillType0?`fill: ${e.fillType2}`:""};
  }
  .task-type-3, .section-type-3  {
    ${e.fillType0?`fill: ${e.fillType3}`:""};
  }
  .task-type-4, .section-type-4  {
    ${e.fillType0?`fill: ${e.fillType4}`:""};
  }
  .task-type-5, .section-type-5  {
    ${e.fillType0?`fill: ${e.fillType5}`:""};
  }
  .task-type-6, .section-type-6  {
    ${e.fillType0?`fill: ${e.fillType6}`:""};
  }
  .task-type-7, .section-type-7  {
    ${e.fillType0?`fill: ${e.fillType7}`:""};
  }

  .actor-0 {
    ${e.actor0?`fill: ${e.actor0}`:""};
  }
  .actor-1 {
    ${e.actor1?`fill: ${e.actor1}`:""};
  }
  .actor-2 {
    ${e.actor2?`fill: ${e.actor2}`:""};
  }
  .actor-3 {
    ${e.actor3?`fill: ${e.actor3}`:""};
  }
  .actor-4 {
    ${e.actor4?`fill: ${e.actor4}`:""};
  }
  .actor-5 {
    ${e.actor5?`fill: ${e.actor5}`:""};
  }
  ${cq()}
`,"getStyles"),Yi=QL(function(e,t){return Ks(e,t)},"drawRect"),Gy=QL(function(e,t){let n=e.append("circle").attr("cx",t.cx).attr("cy",t.cy).attr("class","face").attr("r",15).attr("stroke-width",2).attr("overflow","visible"),r=e.append("g");r.append("circle").attr("cx",t.cx-5).attr("cy",t.cy-5).attr("r",1.5).attr("stroke-width",2).attr("fill","#666").attr("stroke","#666"),r.append("circle").attr("cx",t.cx+5).attr("cy",t.cy-5).attr("r",1.5).attr("stroke-width",2).attr("fill","#666").attr("stroke","#666");function i(e){let n=Jg().startAngle(Math.PI/2).endAngle(Math.PI/2*3).innerRadius(7.5).outerRadius(15/2.2);e.append("path").attr("class","mouth").attr("d",n).attr("transform","translate("+t.cx+","+(t.cy+2)+")")}QL(i,"smile");function a(e){let n=Jg().startAngle(3*Math.PI/2).endAngle(Math.PI/2*5).innerRadius(7.5).outerRadius(15/2.2);e.append("path").attr("class","mouth").attr("d",n).attr("transform","translate("+t.cx+","+(t.cy+7)+")")}QL(a,"sad");function o(e){e.append("line").attr("class","mouth").attr("stroke",2).attr("x1",t.cx-5).attr("y1",t.cy+7).attr("x2",t.cx+5).attr("y2",t.cy+7).attr("class","mouth").attr("stroke-width","1px").attr("stroke","#666")}return QL(o,"ambivalent"),t.score>3?i(r):t.score<3?a(r):o(r),n},"drawFace"),Wh=QL(function(e,t){let n=e.append("circle");return n.attr("cx",t.cx),n.attr("cy",t.cy),n.attr("class","actor-"+t.pos),n.attr("fill",t.fill),n.attr("stroke",t.stroke),n.attr("r",t.r),n.class!==void 0&&n.attr("class",n.class),t.title!==void 0&&n.append("title").text(t.title),n},"drawCircle"),Ig=QL(function(e,t){return ds(e,t)},"drawText"),Rn=QL(function(e,t){function n(e,t,n,r,i){return e+","+t+" "+(e+n)+","+t+" "+(e+n)+","+(t+r-i)+" "+(e+n-i*1.2)+","+(t+r)+" "+e+","+(t+r)}QL(n,"genPoints");let r=e.append("polygon");r.attr("points",n(t.x,t.y,50,20,7)),r.attr("class","labelBox"),t.y+=t.labelMargin,t.x+=.5*t.labelMargin,Ig(e,t)},"drawLabel"),r$=QL(function(e,t,n){let r=e.append("g"),i=HH();i.x=t.x,i.y=t.y,i.fill=t.fill,i.width=n.width*t.taskCount+n.diagramMarginX*(t.taskCount-1),i.height=n.height,i.class="journey-section section-type-"+t.num,i.rx=3,i.ry=3,Yi(r,i),tx(n)(t.text,r,i.x,i.y,i.width,i.height,{class:"journey-section section-type-"+t.num},n,t.colour)},"drawSection"),AH=-1,XP=QL(function(e,t,n,r){let i=t.x+n.width/2,a=e.append("g");AH++,a.append("line").attr("id",r+"-task"+AH).attr("x1",i).attr("y1",t.y).attr("x2",i).attr("y2",450).attr("class","task-line").attr("stroke-width","1px").attr("stroke-dasharray","4 2").attr("stroke","#666"),Gy(a,{cx:i,cy:300+(5-t.score)*30,score:t.score});let o=HH();o.x=t.x,o.y=t.y,o.fill=t.fill,o.width=n.width,o.height=n.height,o.class="task task-type-"+t.num,o.rx=3,o.ry=3,Yi(a,o);let s=t.x+14;t.people.forEach(e=>{let n=t.actors[e].color,r={cx:s,cy:t.y,r:7,fill:n,stroke:"#000",title:e,pos:t.actors[e].position};Wh(a,r),s+=10}),tx(n)(t.task,a,o.x,o.y,o.width,o.height,{class:"task"},n,t.colour)},"drawTask"),OU=QL(function(e,t){xL(e,t)},"drawBackgroundRect"),tx=(function(){function e(e,n,r,i,a,o,s,c){t(n.append("text").attr("x",r+a/2).attr("y",i+o/2+5).style("font-color",c).style("text-anchor","middle").text(e),s)}QL(e,"byText");function n(e,n,r,i,a,o,s,c,l){let{taskFontSize:u,taskFontFamily:d}=c,f=e.split(/<br\s*\/?>/gi);for(let e=0;e<f.length;e++){let c=e*u-u*(f.length-1)/2,p=n.append("text").attr("x",r+a/2).attr("y",i).attr("fill",l).style("text-anchor","middle").style("font-size",u).style("font-family",d);p.append("tspan").attr("x",r+a/2).attr("dy",c).text(f[e]),p.attr("y",i+o/2).attr("dominant-baseline","central").attr("alignment-baseline","central"),t(p,s)}}QL(n,"byTspan");function r(e,r,i,a,o,s,c,l){let u=r.append("switch"),d=u.append("foreignObject").attr("x",i).attr("y",a).attr("width",o).attr("height",s).attr("position","fixed").append("xhtml:div").style("display","table").style("height","100%").style("width","100%");d.append("div").attr("class","label").style("display","table-cell").style("text-align","center").style("vertical-align","middle").text(e),n(e,u,i,a,o,s,c,l),t(d,c)}QL(r,"byFo");function t(e,t){for(let n in t)n in t&&e.attr(n,t[n])}return QL(t,"_setTextAttrs"),function(t){return t.textPlacement==="fo"?r:t.textPlacement==="old"?e:n}})(),Wz={drawRect:Yi,drawCircle:Wh,drawSection:r$,drawText:Ig,drawLabel:Rn,drawTask:XP,drawBackgroundRect:OU,initGraphics:QL(function(e,t){AH=-1,e.append("defs").append("marker").attr("id",t+"-arrowhead").attr("refX",5).attr("refY",2).attr("markerWidth",6).attr("markerHeight",4).attr("orient","auto").append("path").attr("d","M 0,0 V 4 L6,2 Z")},"initGraphics")},IN=QL(function(e){Object.keys(e).forEach(function(t){Kq[t]=e[t]})},"setConf"),VC={},_d=0;function yF(e){let t=Pc().journey,n=t.maxLabelWidth;_d=0;let r=60;Object.keys(VC).forEach(i=>{let a=VC[i].color,o={cx:20,cy:r,r:7,fill:a,stroke:"#000",pos:VC[i].position};Wz.drawCircle(e,o);let s=e.append("text").attr("visibility","hidden").text(i),c=s.node().getBoundingClientRect().width;s.remove();let l=[];if(c<=n)l=[i];else{let t=i.split(" "),r="";s=e.append("text").attr("visibility","hidden"),t.forEach(e=>{let t=r?`${r} ${e}`:e;if(s.text(t),s.node().getBoundingClientRect().width>n){if(r&&l.push(r),r=e,s.text(e),s.node().getBoundingClientRect().width>n){let t="";for(let r of e)t+=r,s.text(t+"-"),s.node().getBoundingClientRect().width>n&&(l.push(t.slice(0,-1)+"-"),t=r);r=t}}else r=t}),r&&l.push(r),s.remove()}l.forEach((n,i)=>{let a={x:40,y:r+7+i*20,fill:"#666",text:n,textMargin:t.boxTextMargin??5},o=Wz.drawText(e,a).node().getBoundingClientRect().width;o>_d&&o>t.leftMargin-o&&(_d=o)}),r+=Math.max(20,l.length*20)})}QL(yF,"drawActorLegend");var Kq=Pc().journey,mZ=0,Nd=QL(function(e,t,n,r){let i=Pc(),a=i.journey.titleColor,o=i.journey.titleFontSize,s=i.journey.titleFontFamily,c=i.securityLevel,l;c==="sandbox"&&(l=cW("#i"+t));let u=cW(c==="sandbox"?l.nodes()[0].contentDocument.body:"body");mU.init();let d=u.select("#"+t);Wz.initGraphics(d,t);let f=r.db.getTasks(),p=r.db.getDiagramTitle(),m=r.db.getActors();for(let e in VC)delete VC[e];let h=0;m.forEach(e=>{VC[e]={color:Kq.actorColours[h%Kq.actorColours.length],position:h},h++}),yF(d),mZ=Kq.leftMargin+_d,mU.insert(0,0,mZ,Object.keys(VC).length*50),Uh(d,f,0,t);let g=mU.getBounds();p&&d.append("text").text(p).attr("x",mZ).attr("font-size",o).attr("font-weight","bold").attr("y",25).attr("fill",a).attr("font-family",s);let _=g.stopy-g.starty+2*Kq.diagramMarginY,v=mZ+g.stopx+2*Kq.diagramMarginX;HS(d,_,v,Kq.useMaxWidth),d.append("line").attr("x1",mZ).attr("y1",Kq.height*4).attr("x2",v-mZ-4).attr("y2",Kq.height*4).attr("stroke-width",4).attr("stroke","black").attr("marker-end","url(#"+t+"-arrowhead)");let y=p?70:0;d.attr("viewBox",`${g.startx} -25 ${v} ${_+y}`),d.attr("preserveAspectRatio","xMinYMin meet"),d.attr("height",_+y+25)},"draw"),mU={data:{startx:void 0,stopx:void 0,starty:void 0,stopy:void 0,...0},verticalPos:0,sequenceItems:[],init:QL(function(){this.sequenceItems=[],this.data={startx:void 0,stopx:void 0,starty:void 0,stopy:void 0},this.verticalPos=0},"init"),updateVal:QL(function(e,t,n,r){e[t]=e[t]===void 0?n:r(n,e[t])},"updateVal"),updateBounds:QL(function(e,t,n,r){let i=Pc().journey,a=this,o=0;function s(s){return QL(function(c){o++;let l=a.sequenceItems.length-o+1;a.updateVal(c,"starty",t-l*i.boxMargin,Math.min),a.updateVal(c,"stopy",r+l*i.boxMargin,Math.max),a.updateVal(mU.data,"startx",e-l*i.boxMargin,Math.min),a.updateVal(mU.data,"stopx",n+l*i.boxMargin,Math.max),s!=="activation"&&(a.updateVal(c,"startx",e-l*i.boxMargin,Math.min),a.updateVal(c,"stopx",n+l*i.boxMargin,Math.max),a.updateVal(mU.data,"starty",t-l*i.boxMargin,Math.min),a.updateVal(mU.data,"stopy",r+l*i.boxMargin,Math.max))},"updateItemBounds")}QL(s,"updateFn"),this.sequenceItems.forEach(s())},"updateBounds"),insert:QL(function(e,t,n,r){let i=Math.min(e,n),a=Math.max(e,n),o=Math.min(t,r),s=Math.max(t,r);this.updateVal(mU.data,"startx",i,Math.min),this.updateVal(mU.data,"starty",o,Math.min),this.updateVal(mU.data,"stopx",a,Math.max),this.updateVal(mU.data,"stopy",s,Math.max),this.updateBounds(i,o,a,s)},"insert"),bumpVerticalPos:QL(function(e){this.verticalPos+=e,this.data.stopy=this.verticalPos},"bumpVerticalPos"),getVerticalPos:QL(function(){return this.verticalPos},"getVerticalPos"),getBounds:QL(function(){return this.data},"getBounds")},MG=Kq.sectionFills,Yb=Kq.sectionColours,Uh=QL(function(e,t,n,r){let i=Pc().journey,a="",o=n+(i.height*2+i.diagramMarginY),s=0,c="#CCC",l="black",u=0;for(let[n,d]of t.entries()){if(a!==d.section){c=MG[s%MG.length],u=s%MG.length,l=Yb[s%Yb.length];let r=0,o=d.section;for(let e=n;e<t.length&&t[e].section==o;e++)r+=1;let f={x:n*i.taskMargin+n*i.width+mZ,y:50,text:d.section,fill:c,num:u,colour:l,taskCount:r};Wz.drawSection(e,f,i),a=d.section,s++}let f=d.people.reduce((e,t)=>(VC[t]&&(e[t]=VC[t]),e),{});d.x=n*i.taskMargin+n*i.width+mZ,d.y=o,d.width=i.diagramMarginX,d.height=i.diagramMarginY,d.colour=l,d.fill=c,d.num=u,d.actors=f,Wz.drawTask(e,d,i,r),mU.insert(d.x,d.y,d.x+d.width+i.taskMargin,450)}},"drawTasks"),rg={setConf:IN,draw:Nd},yx={parser:IL,db:Wx,renderer:rg,styles:Ko,init:QL(e=>{rg.setConf(e.journey),Wx.clear()},"init")};export{yx as diagram};