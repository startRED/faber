(function (exports, require, module, __filename, __dirname) { "use strict";try{(function(){var e=typeof window<"u"?window:typeof global<"u"?global:typeof globalThis<"u"?globalThis:{},t="Error\n      at x ("+__filename+":1:1)";t&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[t]="67143174-4133-451d-b19f-f6e52ba3b664",e._sentryDebugIdIdentifier="sentry-dbid-67143174-4133-451d-b19f-f6e52ba3b664")})()}catch{}const e=require("./index.chunk-f5nm5rfn.js"),t=require("./index.chunk-emuwrh3u.js"),n=require("./index.chunk-gega1c0m.js"),r=require("./index.chunk-gc2jtp3p.js"),i=require("./index.chunk-ot6wkjbx.js"),a=require("./index.chunk-jaegvrkf.js"),o=require("./index.chunk-k0z6ibtr.js"),s=require("./index.chunk-i6hiqmna.js"),c=require("./index.chunk-hxnnju41.js"),l=require("./index.chunk-mu78sddx.js"),u=require("./index.chunk-ejozjx9l.js"),d=require("./index.chunk-kmhtogdx.js");let f=require("electron"),p=require("node:fs/promises");p=e.a(p);let m=require("node:crypto");function h(e){let t=e.slice(e.indexOf(`
(function`)+1,e.lastIndexOf(";")).replaceAll(`\r
`,`
`);if(!t.startsWith("(function")||!t.endsWith("})"))throw Error("a .source.js file must hold one function expression");return t}var g=h(`
(function(t,e,r,o,n){"use strict";class BrowserError extends Error{constructor(t,e){super(t);if(e)this.errorClass=e}}Object.defineProperty(BrowserError.prototype,"name",{value:"BrowserError"});Object.defineProperty(BrowserError.prototype,"toJSON",{value:function(){return String(this)}});function failed(t){const e=new BrowserError(String(t&&t.text),t&&t.errorClass);if(t&&t.errorClass==="timeout")Object.defineProperty(e,"name",{value:"TimeoutError"});return e}const a="work inside an embedded frame by position: tab.screenshot(), then tab.click(x, y)";function unsupported(t,e){throw new BrowserError(t+" is not supported yet"+(e?"; "+e:""),"input_invalid")}function gone(t,e){throw new BrowserError(t+" is not part of this API: "+e,"input_invalid")}async function run(e,r){let o=await t(e,r);if(o&&o.isError&&o.errorClass==="needs_screenshot"&&e==="computer"&&r&&r.action!=="screenshot"){const n=await t("computer",{action:"screenshot",scale:.25,tabId:r.tabId,look:true});if(n)o=n.isError?n:await t(e,r)}if(!o||o.isError)throw failed(o);return String(o.text)}function leadingJson(t){const e=t.indexOf("\\n}");try{return JSON.parse(e===-1?t:t.slice(0,e+2))}catch(t){return undefined}}function oneLine(t){const e=t.indexOf("\\n}");const r=e===-1||leadingJson(t)===undefined?t:t.slice(e+2);const o=r.split("\\n").find(t=>t.trim()!=="")||"";return o.length>300?o.slice(0,300)+"\\u2026":o}const i=new WeakSet;function isInput(t){return typeof t==="object"&&t!==null&&i.has(t)}function show(t){if(typeof t==="string")return t;if(typeof t==="number")return String(t);if(t&&typeof t.then==="function")return"Promise { <pending> } (missing await?)";if(t instanceof Error)return String(t);if(t instanceof Tab||t instanceof Page||t instanceof Locator||isInput(t))return String(t);try{const e=JSON.stringify(t,(t,e)=>e instanceof Error?String(e):e instanceof Map||e instanceof Set?Array.from(e):e);return e===undefined?String(t):e}catch(e){return String(t)}}function bareSnapshotRef(t){if(/^e\\d+$/.test(t))throw new BrowserError('"'+t+'" is a ref from a snapshot: write page.locator("aria-ref='+t+'")',"input_invalid")}function escapeRegexForSelector(t){if(t.unicode||t.unicodeSets)return String(t);return String(t).replace(/(^|[^\\\\])(\\\\\\\\)*(["'\`])/g,"$1$2\\\\$3").replace(/>>/g,"\\\\>\\\\>")}function escapeForTextSelector(t,e){if(typeof t!=="string")return escapeRegexForSelector(t);return JSON.stringify(t)+(e?"s":"i")}function escapeForAttributeSelector(t,e){if(typeof t!=="string")return escapeRegexForSelector(t);return'"'+t.replace(/\\\\/g,"\\\\\\\\").replace(/["]/g,'\\\\"')+'"'+(e?"s":"i")}const byAttr=(t,e,r)=>"internal:attr=["+t+"="+escapeForAttributeSelector(e,r&&r.exact||false)+"]";function byRole(t,e){e=e||{};const r=[];for(const t of["checked","disabled","selected","expanded"])if(e[t]!==undefined)r.push([t,String(e[t])]);if(e.includeHidden!==undefined)r.push(["include-hidden",String(e.includeHidden)]);if(e.level!==undefined)r.push(["level",String(e.level)]);if(e.name!==undefined)r.push(["name",escapeForAttributeSelector(e.name,!!e.exact)]);if(e.pressed!==undefined)r.push(["pressed",String(e.pressed)]);return"internal:role="+t+r.map(t=>"["+t[0]+"="+t[1]+"]").join("")}const s={getByRole:byRole,getByText:(t,e)=>"internal:text="+escapeForTextSelector(t,!!(e&&e.exact)),getByLabel:(t,e)=>"internal:label="+escapeForTextSelector(t,!!(e&&e.exact)),getByPlaceholder:(t,e)=>byAttr("placeholder",t,e),getByAltText:(t,e)=>byAttr("alt",t,e),getByTitle:(t,e)=>byAttr("title",t,e),getByTestId:t=>"internal:testid=[data-testid="+escapeForAttributeSelector(t,true)+"]"};const c={"locator.dispatchEvent":"use click(), press() or fill()","page.dispatchEvent":"use click(), press() or fill() on a locator","page.waitForNavigation":"wait with page.waitForURL or page.waitForLoadState","page.$":"use page.locator(selector)","page.$$":"use page.locator(selector).all()","page.$eval":"use page.locator(selector).evaluate(fn)","page.$$eval":"use page.locator(selector).evaluateAll(fn)","page.evaluateHandle":"page.evaluate gives values, not handles","locator.evaluateHandle":"locator.evaluate gives values, not handles","locator.elementHandle":"act on the locator itself","locator.elementHandles":"use locator.all()","page.setInputFiles":"files cannot be attached in this build","locator.setInputFiles":"files cannot be attached in this build"};const l=new WeakMap;const selectorOf=(t,e)=>{const r=l.get(t);if(!r)throw new Error(e+": expected a Locator, such as page.locator('div'), not a selector string");return r.selector};const u=3e3;let f;const h=1e4;const p=4e4;const w=2500;let g;const given=t=>typeof t==="number"&&t>=0&&t<Infinity;const navigationTimeoutOf=t=>t&&given(t.timeout)?t.timeout:given(g)?g:given(f)?f:h;async function op(t,e,r,n){const a=await o({tabId:t._tabId,op:e,selector:r,arg:n||{},timeout:f});if(!a||a.isError)throw failed(a);return a.value===undefined?null:a.value}const timeoutOf=t=>t&&typeof t.timeout==="number"?{timeout:t.timeout}:{};const b={left:["left_click","double_click","triple_click"],right:["right_click"],middle:["left_click"]};async function heldKeys(t,e){if(!Array.isArray(e))throw new TypeError('modifiers is a list such as ["Shift"]');return e.length===0?{}:{modifiers:await op(t,"modifiers","",{names:e.map(String)})}}const y=new Map;const m=new Map;function frameIn(t){const e=/coordinate frame: (\\d+)x(\\d+)/.exec(t)||/^Screenshot size: (\\d+)x(\\d+)/.exec(t);return e?{w:+e[1],h:+e[2]}:undefined}async function cssToFrame(t){const e=await op(t,"view","",{});const r=e.slice(0,5).join("x");let o=y.get(t._tabId||"");if(!o||o.key!==r){const e=frameIn(await run("computer",t._args({action:"screenshot",scale:.25,look:true})));if(!e)throw new BrowserError("the browser did not say how large its picture is, so an element's place could not be turned into pixels","action_failed");o={key:r,w:e.w,h:e.h};y.set(t._tabId||"",o)}const n=e[4]||1;return{x:o.w*n/e[0],y:o.h*n/e[1],left:e[5]||0,top:e[6]||0,width:e[0]/n,height:e[1]/n,fw:o.w,fh:o.h}}function pictureIn(t){const e=/ - (\\d+)x(\\d+) pixels(?:, for a view of (\\d+)x(\\d+) CSS pixels)?/.exec(t);if(!e)throw new BrowserError("the browser did not say how large its picture is; try again","action_failed");return{w:+e[1],h:+e[2],vw:e[3]&&+e[3],vh:e[4]&&+e[4]}}async function pictureOfView(t,e,r){const o={action:"zoom",region:[0,0,1e5,1e5],view:"css"};if(e!==undefined)o.scale=e;if(r)o.look=true;return pictureIn(await run("computer",t._args(o)))}async function wholeView(t,e,r){const o=await pictureOfView(t,e,r);const n=t._tabId||"";const a=m.get(n);if(e===undefined||e===1)m.set(n,o);else if(a&&(!a.vw||a.vw!==o.vw||a.vh!==o.vh))m.delete(n);return o}async function pictureToFrame(t){const e=await cssToFrame(t);let r=m.get(t._tabId||"");const resized=(t,e)=>!(Math.abs(r.vw-t)<=20&&Math.abs(r.vh-e)<=20);if(!r)r=await wholeView(t,undefined,true);else if(r.vw&&resized(e.width,e.height)){const e=await pictureOfView(t,.1,true);if(resized(e.vw,e.vh))throw new BrowserError("the view has changed size since the last tab.screenshot(): take a new one and read the position from it","needs_screenshot")}return{fw:e.fw,fh:e.fh,pw:r.w,ph:r.h}}function point(t,e,r){if(typeof t!=="number"||typeof e!=="number"||!isFinite(t)||!isFinite(e))throw new TypeError("tab."+r+" takes positions as numbers, in pixels of a tab.screenshot(); to act on an element use a locator: tab.page.locator(...)");return[t,e]}async function inFrame(t,e){const r=await pictureToFrame(t);return e.map(t=>[Math.floor(t[0]*r.fw/r.pw),Math.floor(t[1]*r.fh/r.ph)])}function optionsOf(t,e,r){if(t===undefined)return{};if(typeof t!=="object"||t===null||Array.isArray(t))throw new TypeError(e+" takes its options as an object, such as { "+r[0]+": ... }");for(const o of Object.keys(t))if(r.indexOf(o)===-1)unsupported(e+" with "+o);return t}const shrinkOf=t=>{if(t!==undefined&&!(typeof t==="number"&&t>=.1&&t<=1))throw new TypeError("scale takes a number from 0.1 to 1");return t};const zoomTo=(t,e,r)=>run("computer",t._args(Object.assign({action:"zoom",region:[Math.floor(e[0]),Math.floor(e[1]),Math.ceil(e[2]),Math.ceil(e[3])]},r===undefined?{}:{scale:r})));async function dragBetween(t,e,r){const o=l.get(t).page;await e.scrollIntoViewIfNeeded();await t.scrollIntoViewIfNeeded();const n=[await t._op("boundingBox"),await e._op("boundingBox")];const a=await cssToFrame(o);const i=n.map(t=>{if(!t)throw new BrowserError(r+": an element is not visible","action_failed");const e=t.x+t.width/2-a.left;const o=t.y+t.height/2-a.top;if(e<0||o<0||e>=a.width||o>=a.height)throw new BrowserError(r+": the two elements are not on screen at the same time, and one drag cannot scroll on the way","action_failed");return[Math.round(e*a.x),Math.round(o*a.y)]});await run("computer",o._args({action:"left_click_drag",start_coordinate:i[0],coordinate:i[1]}))}function requestsIn(t){const e=[];for(const r of String(t).split("\\n")){const t=/^\\[([^\\]]+)\\] (\\S+) ((?:\\[[a-z -]+ redacted\\]|\\S)+)(?: \\u2192 (\\d+)(?: (.*?))?)?(?: \\[FAILED: ((?:(?! \\[FAILED: ).)*)\\])?$/.exec(r);if(t)e.push({id:t[1],method:t[2],url:t[3],status:t[4]===undefined?undefined:+t[4],statusText:t[5]||"",failure:t[6]})}return e}function urlTest(t,e){if(t instanceof RegExp)return e=>t.test(e);if(typeof t!=="string")throw new BrowserError(e+" takes a string pattern, a regular expression or a function","input_invalid");const r=new RegExp("^"+t.split("**").map(t=>t.split("*").map(t=>t.replace(/[.+?^$(){}|[\\]\\\\]/g,"\\\\$&")).join("[^/]*")).join(".*")+"$");return e=>e===t||r.test(e)}function asRequest(t,e){const r={url:()=>e.url,method:()=>e.method,failure:()=>e.failure===undefined?null:{errorText:e.failure},response:async()=>e.status===undefined?null:o};const o={url:()=>e.url,status:()=>e.status,statusText:()=>e.statusText,ok:()=>e.status>=200&&e.status<=299,request:()=>r,text:()=>run("read_network_requests",t._args({requestId:e.id})),json:async()=>JSON.parse(await o.text())};return Object.freeze({request:Object.freeze(r),response:Object.freeze(o)})}function urlParts(t){const e=/^([a-z][a-z0-9+.-]*:)(?:\\/\\/([^/?#]*))?([^?#]*)(\\?[^#]*)?(#.*)?$/i.exec(String(t))||[];const r=e[2]||"";const o=r.lastIndexOf(":");const n=e[4]||"";const a=n.slice(1).split("&").filter(Boolean).map(t=>{const e=t.indexOf("=");const d=t=>{try{return decodeURIComponent(t.replace(/\\+/g," "))}catch(e){return t}};return e===-1?[d(t),""]:[d(t.slice(0,e)),d(t.slice(e+1))]});const values=t=>a.filter(e=>e[0]===String(t)).map(t=>t[1]);return Object.freeze({href:String(t),protocol:e[1]||"",host:r,hostname:o>r.lastIndexOf("]")?r.slice(0,o):r,port:o>r.lastIndexOf("]")?r.slice(o+1):"",origin:e[1]&&r?e[1]+"//"+r:"null",pathname:e[3]||"",search:n,hash:e[5]||"",searchParams:Object.freeze({get:t=>{const e=values(t);return e.length?e[0]:null},has:t=>values(t).length>0,getAll:values}),toString(){return String(t)}})}const listRequests=async t=>requestsIn(await run("read_network_requests",t._args({limit:200})));async function waitForTraffic(t,e,r,o,n){const a=n?"response":"request";const i=typeof e==="function"?undefined:urlTest(e,o);const matches=async r=>i?i(r.url):!!await e(asRequest(t,r)[a]);const s=[r?r.timeout:undefined,f,u].find(t=>typeof t==="number"&&t>=0);if(s>p)throw new BrowserError(o+": a timeout of "+s+" ms is over the longest wait there is here, "+p+" ms (0 asks for that)","input_invalid");const c=Date.now()+(s===0?p:s);const key=t=>t.id+" "+t.url;const l=new Set((await listRequests(t)).filter(t=>!n||t.status!==undefined).map(key));for(;;){let r;for(const e of await listRequests(t)){if(l.has(key(e))||n&&e.status===undefined)continue;l.add(key(e));if(await matches(e)){r=e;break}}if(r)return asRequest(t,r)[a];if(Date.now()>=c)throw failed({text:o+": no "+(n?"response":"request")+" matching "+(i?String(e):"the function given")+" was recorded in time",errorClass:"timeout"});await op(t,"waitForTimeout","",{ms:250})}}class Locator{constructor(t,e,r){if(r){for(const t of Object.keys(r))if(["hasText","hasNotText","has","hasNot","visible"].indexOf(t)===-1)unsupported('locator option "'+t+'"');if(r.hasText)e+=" >> internal:has-text="+escapeForTextSelector(r.hasText,false);if(r.hasNotText)e+=" >> internal:has-not-text="+escapeForTextSelector(r.hasNotText,false);if(r.has)e+=" >> internal:has="+JSON.stringify(selectorOf(r.has,'option "has"'));if(r.hasNot)e+=" >> internal:has-not="+JSON.stringify(selectorOf(r.hasNot,'option "hasNot"'));if(r.visible!==undefined)e+=" >> visible="+(r.visible?"true":"false")}l.set(this,{page:t,selector:e})}_next(t,e){const r=l.get(this);return new Locator(r.page,t,e)}_op(t,e){const r=l.get(this);return op(r.page,t,r.selector,e)}locator(t,e){const r=l.get(this);if(t instanceof Locator)return this._next(r.selector+" >> internal:chain="+JSON.stringify(selectorOf(t,"locator")),e);if(typeof t!=="string")throw new Error("locator: expected a selector string or a Locator");bareSnapshotRef(t);return this._next(r.selector+" >> "+t,e)}first(){return this._next(l.get(this).selector+" >> nth=0")}last(){return this._next(l.get(this).selector+" >> nth=-1")}nth(t){return this._next(l.get(this).selector+" >> nth="+Number(t))}filter(t){return this._next(l.get(this).selector,t||{})}and(t){return this._next(l.get(this).selector+" >> internal:and="+JSON.stringify(selectorOf(t,"locator.and")))}or(t){return this._next(l.get(this).selector+" >> internal:or="+JSON.stringify(selectorOf(t,"locator.or")))}async all(){const t=await this._op("all");return Array.from({length:t},(t,e)=>this.nth(e))}frameLocator(){unsupported("frameLocator",a)}contentFrame(){unsupported("contentFrame",a)}count(){return this._op("count")}async getAttribute(t,e){return this._op("getAttribute",Object.assign({name:String(t)},timeoutOf(e)))}async waitFor(t){await this._op("waitFor",Object.assign({state:t&&t.state},timeoutOf(t)))}async click(t){if(t&&t.trial!==undefined)unsupported("click with trial");if(t&&t.position!==undefined)gone("locator.click's position","read the place off tab.screenshot() and use tab.click(x, y)");await this._op("click",Object.assign({button:t&&t.button,clickCount:t&&t.clickCount,modifiers:t&&t.modifiers,force:!!(t&&t.force)},timeoutOf(t)))}async dblclick(t){await this._op("dblclick",Object.assign({modifiers:t&&t.modifiers},timeoutOf(t)))}async hover(t){await this._op("hover",Object.assign({modifiers:t&&t.modifiers},timeoutOf(t)))}async screenshot(t){const e=optionsOf(t,"locator.screenshot",["scale","type","quality","timeout"]);let r=e.scale;if(r!==undefined&&r!=="device"&&r!=="css"&&!(typeof r==="number"&&r>=.1&&r<=1))throw new TypeError('scale takes "css", "device" or a number from 0.1 to 1');if(r==="css"){const t=(await op(l.get(this).page,"view","",{}))[2];r=t>1?Math.max(.1,1/t):undefined}if(r==="device")r=undefined;await this.scrollIntoViewIfNeeded();const o=await this._op("boundingBox");if(!o)throw new BrowserError("locator.screenshot: the element is not visible","action_failed");const n=l.get(this).page;const a=await cssToFrame(n);const i=o.x-a.left;const s=o.y-a.top;const c=[Math.max(0,i),Math.max(0,s),Math.min(i+o.width,a.width),Math.min(s+o.height,a.height)];if(c[2]<=c[0]||c[3]<=c[1])throw new BrowserError("locator.screenshot: the element is not on screen","action_failed");await zoomTo(n,[c[0]*a.x,c[1]*a.y,c[2]*a.x,c[3]*a.y],r);return new Uint8Array(0)}async dragTo(t){selectorOf(t,"dragTo");await dragBetween(this,t,"dragTo")}async fill(t,e){await this._op("fill",Object.assign({value:String(t)},timeoutOf(e)))}async press(t,e){await this._op("press",Object.assign({key:String(t)},timeoutOf(e)))}async pressSequentially(t,e){await this._op("pressSequentially",Object.assign({text:String(t)},timeoutOf(e)))}async type(t,e){await this._op("pressSequentially",Object.assign({text:String(t)},timeoutOf(e)))}async setChecked(t,e){await this._op("setChecked",Object.assign({checked:!!t},timeoutOf(e)))}selectOption(t,e){return this._op("selectOption",Object.assign({values:t},timeoutOf(e)))}evaluate(t,e){return this._op("evaluate",fnArg(t,e))}evaluateAll(t,e){return this._op("evaluateAll",fnArg(t,e))}uploadRef(t){return this._op("uploadRef",timeoutOf(t))}page(){return l.get(this).page}describe(){return this}toString(){return"locator("+JSON.stringify(l.get(this).selector)+")"}toJSON(){return this.toString()}}function fnArg(t,e,r){const o=typeof t==="function";if(!o&&typeof t!=="string")throw new Error((r||"evaluate")+": expected a function or a string of JavaScript");return{source:o?Function.prototype.toString.call(t):t,isFunction:o,arg:e===undefined?null:e}}for(const t of Object.keys(s)){Locator.prototype[t]=function(e,r){return this.locator(s[t](e,r))}}for(const t of["textContent","innerText","innerHTML","inputValue","isVisible","isHidden","isEnabled","isDisabled","isEditable","isChecked","allTextContents","allInnerTexts"]){Locator.prototype[t]=function(e){return this._op(t,timeoutOf(e))}}Locator.prototype.ariaSnapshot=async function(t){if(t&&typeof t==="object"&&"boxes"in t)gone("ariaSnapshot's boxes",'act on an element by its ref, page.locator("aria-ref=e5"), or read a place off tab.screenshot() and use tab.click(x, y)');return this._op("ariaSnapshot",Object.assign({mode:t&&t.mode,depth:t&&t.depth},timeoutOf(t)))};for(const t of["focus","blur","clear","check","uncheck","selectText","scrollIntoViewIfNeeded"]){Locator.prototype[t]=async function(e){await this._op(t,timeoutOf(e))}}for(const t of["tap","highlight","setInputFiles","dispatchEvent","evaluateHandle","elementHandle","elementHandles"]){Locator.prototype[t]=async function(){unsupported("locator."+t,c["locator."+t])}}Locator.prototype.boundingBox=async function(){gone("locator.boundingBox","act on the locator itself, or read a place off tab.screenshot() and use tab.click(x, y)")};const _=/^(?!\\/\\/)(\\.{0,2}\\/|[?#])/;class Page{constructor(t){this._tabId=undefined;this._closed=false;Object.defineProperty(this,"_tabId",{value:t===undefined||t===null?undefined:String(t),enumerable:false,writable:false,configurable:false});Object.defineProperty(this,"_closed",{value:false,enumerable:false,writable:true,configurable:false});const e=this;this.keyboard=Object.freeze({toJSON:()=>"Keyboard",toString:()=>"Keyboard",press:async t=>{await op(e,"keyboard.press","",{key:String(t)})},type:async t=>{await op(e,"keyboard.type","",{text:String(t)})},insertText:async t=>{await op(e,"keyboard.insertText","",{text:String(t)})},down:()=>unsupported("keyboard.down","use keyboard.press with a combination such as Shift+ArrowDown"),up:()=>unsupported("keyboard.up","use keyboard.press with a combination such as Shift+ArrowDown")});i.add(this.keyboard)}_args(t){return this._tabId===undefined?t:Object.assign({tabId:this._tabId},t)}toString(){return"Page("+(this._tabId===undefined?"the tab in front":"tab "+this._tabId)+")"}toJSON(){return this.toString()}locator(t,e){if(typeof t!=="string")throw new Error("locator: expected a selector string");bareSnapshotRef(t);return new Locator(this,t,e)}frameLocator(){unsupported("frameLocator",a)}async _go(t,e){const r=e?e.waitUntil:undefined;if(r!==undefined&&["load","domcontentloaded","networkidle","commit"].indexOf(r)===-1)throw new BrowserError("waitUntil: expected one of (load|domcontentloaded|networkidle|commit)","input_invalid");const o=!!e&&(r!==undefined||given(e.timeout));const n=navigationTimeoutOf(e);if(o&&n>p)throw new BrowserError("timeout: "+n+" ms is over the longest wait there is here, "+p+" ms (0 asks for that)","input_invalid");const a=Date.now();await t(o);if(o){if(r!=="commit")await this.waitForLoadState(r===undefined?"load":r,{timeout:n});return null}const i=Date.now()-a;if(i>=w){try{await this.waitForLoadState("domcontentloaded",{timeout:n>0?Math.max(1,Math.min(n,p)-i):n})}catch(t){if(!(t instanceof BrowserError))throw t}}return null}async _empty(){if(await this.isClosed())throw new BrowserError('This tab is closed, so goto("about:blank") has nothing to empty. browser.tabs.list() shows what is open',"tab_gone");await run("navigate",{tabId:await this._id(),url:"about:blank"});return null}async goto(t,e){let r=String(t);if(r==="about:blank")return this._empty();if(_.test(r))r=String(await op(this,"url","",{relative:r}));return this._go(t=>run("navigate",this._args(t?{url:r,settle:false}:{url:r})),e)}goBack(t){return this._go(t=>op(this,"goBack","",t?{ownWait:true}:{}),t)}goForward(t){return this._go(t=>op(this,"goForward","",t?{ownWait:true}:{}),t)}async reload(t){const e=String(await op(this,"url","",{forLoad:true}));if(!/^https?:\\/\\//i.test(e))throw new BrowserError("reload: the page gives an address that does not begin http:// or https://, so it was not loaded again; load the address you want with page.goto(url)","not_a_url");if(e.indexOf("#")===-1)return this.goto(e,t);return this._go(t=>run("navigate",this._args(t?{url:e,reload:true,settle:false}:{url:e,reload:true})),t)}async setViewportSize(t){if(t!==null&&(!t||typeof t.width!=="number"||typeof t.height!=="number"))throw new TypeError("setViewportSize takes { width, height }, or null to undo it");await run("resize_window",this._args(t===null?{preset:"desktop"}:{width:t.width,height:t.height}));y.delete(this._tabId||"");try{const t=await wholeView(this,undefined,true);e("A tab.screenshot() of this view is "+t.w+"x"+t.h+" pixels.")}catch(t){if(!(t instanceof BrowserError))throw t}}async viewportSize(){const t=await op(this,"view","",{});return{width:t[0],height:t[1]}}async dragAndDrop(t,e){await dragBetween(this.locator(t),this.locator(e),"dragAndDrop")}waitForRequest(t,e){return waitForTraffic(this,t,e,"waitForRequest",false)}waitForResponse(t,e){return waitForTraffic(this,t,e,"waitForResponse",true)}async requests(){const t=this;return(await listRequests(t)).map(e=>asRequest(t,e).request)}async consoleMessages(){const t=(await run("read_console_messages",this._args({limit:200}))).split("\\n");const e=/^\\((?:\\d+ earlier .* were dropped unread before this call .*|Showing the last \\d+ of \\d+ .*)\\)$/;for(let r=0;r<2&&t.length>2&&t[t.length-2]===""&&e.test(t[t.length-1]);r++)t.length-=2;const r=[];for(const e of t){const t=/^\\[(log|info|warn|warning|error|debug)\\] ([\\s\\S]*)$/.exec(e);if(t)r.push([t[1]==="warn"?"warning":t[1],[t[2]]]);else if(r.length>0)r[r.length-1][1].push(e)}return r.map(([t,e])=>{const r=e.join("\\n");return Object.freeze({type:()=>t,text:()=>r})})}async pageErrors(){return(await this.consoleMessages()).filter(t=>t.type()==="error"&&/^Uncaught/.test(t.text())).map(t=>new Error(t.text()))}url(){return op(this,"url","",{})}title(){return op(this,"title","",{})}content(){return op(this,"content","",{})}ariaSnapshot(t){return this.locator("body").ariaSnapshot(t)}evaluate(t,e){return op(this,"evaluate","",fnArg(t,e))}waitForFunction(t,e,r){return op(this,"waitForFunction","",Object.assign(fnArg(t,e,"waitForFunction"),timeoutOf(r)))}async waitForLoadState(t,e){await op(this,"waitForLoadState","",{state:t,timeout:navigationTimeoutOf(e)})}async waitForURL(t,e){const r=Date.now();const o=navigationTimeoutOf(e);if(typeof t==="function"){if(o>p)throw new BrowserError("waitForURL: a timeout of "+o+" ms is over the longest wait there is here, "+p+" ms (0 asks for that)","input_invalid");const e=r+(o>0?o:p);while(!await t(urlParts(await op(this,"url","",{timeout:Math.max(1,e-Date.now())})))){if(Date.now()>=e)throw failed({text:"waitForURL: timed out before the function given returned true for the page's address",errorClass:"timeout"});await op(this,"waitForTimeout","",{ms:250})}}else{const e=t instanceof RegExp?{kind:"regex",source:t.source,flags:t.flags}:{kind:"glob",glob:String(t)};await op(this,"waitForURL","",{url:e,timeout:o})}const n=e&&e.waitUntil;if(n==="commit")return;await this.waitForLoadState(n===undefined?"load":n,o>0?{timeout:Math.max(1,o-(Date.now()-r))}:{timeout:o})}async waitForSelector(t,e){await this.locator(t)._op("waitFor",Object.assign({state:e&&e.state,anyMatch:true},timeoutOf(e)));return null}async waitForTimeout(t){await op(this,"waitForTimeout","",{ms:Number(t),report:true})}setDefaultTimeout(t){f=Number(t)}setDefaultNavigationTimeout(t){g=Number(t)}async _id(){if(this._tabId!==undefined)return this._tabId;const t=leadingJson(await run("tabs_context",{}));const e=t&&Array.isArray(t.tabs)?t.tabs.find(t=>t.isActive===true):undefined;if(!e)throw new BrowserError('the browser is not open yet; open it with browser.tabs.create("https://...")');return String(e.tabId)}async bringToFront(){await run("tabs_select",{tabId:this._tabId??await this._id()})}async close(){await run("tabs_close",{tabId:this._tabId??await this._id()});this._closed=true}async isClosed(){if(this._closed)return true;if(this._tabId===undefined)return false;const t=leadingJson(await run("tabs_context",{}));return!(t&&Array.isArray(t.tabs)&&t.tabs.some(t=>String(t.tabId)===this._tabId))}context(){return S}}for(const t of Object.keys(s)){Page.prototype[t]=function(e,r){return this.locator(s[t](e,r))}}for(const t of["click","dblclick","hover","focus","check","uncheck","textContent","innerText","innerHTML","inputValue","isVisible","isHidden","isEnabled","isDisabled","isEditable","isChecked"]){Page.prototype[t]=function(e,r){return this.locator(e)[t](r)}}for(const t of["fill","press","type","selectOption","getAttribute","setChecked"]){Page.prototype[t]=function(e,r,o){return this.locator(e)[t](r,o)}}for(const t of["setContent","pdf","tap","waitForEvent","waitForNavigation","route","unroute","setExtraHTTPHeaders","emulateMedia","addInitScript","addScriptTag","addStyleTag","evaluateHandle","exposeFunction","exposeBinding","setInputFiles","dispatchEvent","pause","$","$$","$eval","$$eval"]){Page.prototype[t]=async function(){unsupported("page."+t,c["page."+t])}}const x="tab.click(x, y, { button, clickCount, modifiers }), tab.hover(x, y), tab.drag(fromX, fromY, toX, toY) and tab.scroll(x, y, direction, amount), which take pixels of a tab.screenshot()";Object.defineProperty(Page.prototype,"mouse",{get(){gone("page.mouse","use "+x)}});Page.prototype.screenshot=async function(){gone("page.screenshot","use tab.screenshot(), on the tab that has this page")};Page.prototype.mainFrame=function(){unsupported("page.mainFrame","use the page itself, which is the main frame")};for(const t of["frames","frame"]){Page.prototype[t]=function(){unsupported("page."+t,a)}}for(const t of["on","once","off"]){Page.prototype[t]=function(){unsupported("page."+t,"events are not delivered to scripts in this build")}}class Tab{constructor(t){if(t!==undefined&&t!==null)this.id=String(t);this.page=new Page(t);Object.freeze(this)}toString(){return"Tab("+(this.id===undefined?"the tab in front":this.id)+")"}toJSON(){return this.toString()}get tabId(){throw new BrowserError("tab.tabId is tab.id now","input_invalid")}get mouse(){gone("tab.mouse","use "+x)}async click(t,e,r){const o=point(t,e,"click");const n=optionsOf(r,"tab.click",["button","clickCount","modifiers"]);const a=n.button===undefined?"left":n.button;const i=n.clickCount===undefined?1:n.clickCount;const s=typeof a==="string"&&typeof i==="number"&&b[a]&&b[a][i-1];if(!s)throw new BrowserError('tab.click takes button "left" with clickCount 1, 2 or 3, or button "right" or "middle" with clickCount 1',"input_invalid");const c=n.modifiers===undefined||n.modifiers===null||n.modifiers.length===0?{}:await heldKeys(this.page,n.modifiers);await run("computer",this.page._args(Object.assign({action:s,coordinate:(await inFrame(this.page,[o]))[0]},a==="middle"?{button:"middle"}:{},c)))}async framePoint(t,e){return(await inFrame(this.page,[point(t,e,"framePoint")]))[0]}async hover(t,e){await run("computer",this.page._args({action:"hover",coordinate:(await inFrame(this.page,[point(t,e,"hover")]))[0]}))}async drag(t,e,r,o){const n=await inFrame(this.page,[point(t,e,"drag"),point(r,o,"drag")]);await run("computer",this.page._args({action:"left_click_drag",start_coordinate:n[0],coordinate:n[1]}))}async scroll(t,e,r,o){const n=point(t,e,"scroll");if(["up","down","left","right"].indexOf(r)===-1)throw new BrowserError('tab.scroll takes a direction: "up", "down", "left" or "right"',"input_invalid");if(o!==undefined&&!(typeof o==="number"&&o>=1&&o<=10))throw new BrowserError("tab.scroll takes an amount of 1 to 10 ticks","input_invalid");await run("computer",this.page._args(Object.assign({action:"scroll",coordinate:(await inFrame(this.page,[n]))[0],scroll_direction:r},o===undefined?{}:{scroll_amount:o})))}async screenshot(t){for(const e of["clip","region","zoom","zoomRegion"])if(t&&typeof t==="object"&&e in t)gone("tab.screenshot's "+e,"use tab.zoom([x0, y0, x1, y1]), in pixels of a tab.screenshot() of the whole view");const e=optionsOf(t,"tab.screenshot",["scale"]);const r=shrinkOf(e.scale);const o=await wholeView(this.page,r,false);return{width:Math.round(o.w/(r||1)),height:Math.round(o.h/(r||1))}}async zoom(t,e){if(!Array.isArray(t)||t.length!==4||t.some(t=>typeof t!=="number"||!isFinite(t))||t[0]<0||t[1]<0||t[2]<=t[0]||t[3]<=t[1])throw new TypeError("tab.zoom takes [x0, y0, x1, y1] in pixels of a tab.screenshot() of the whole view, from its top left corner, with x1 greater than x0 and y1 greater than y0");const r=optionsOf(e,"tab.zoom",["scale"]);const o=shrinkOf(r.scale);const n=await pictureToFrame(this.page);const a=pictureIn(await zoomTo(this.page,[t[0]*n.fw/n.pw,t[1]*n.fh/n.ph,t[2]*n.fw/n.pw,t[3]*n.fh/n.ph],o));return{width:a.w,height:a.h}}async close(){const t=oneLine(await run("tabs_close",{tabId:this.page._tabId??await this.page._id()}));this.page._closed=true;return t}}for(const t of Object.getOwnPropertyNames(Page.prototype).concat("keyboard")){const onPage=()=>{throw new BrowserError("tab."+t+" is on the tab's page: use tab.page."+t,"input_invalid")};if(t[0]!=="_"&&!(t in Tab.prototype))Object.defineProperty(Tab.prototype,t,t==="keyboard"?{get:onPage}:{value:onPage})}const v={async list(){const e=await t("tabs_context",{});if(!e||e.isError)throw failed(e);const r=leadingJson(String(e.text));if(!r||!Array.isArray(r.tabs))throw new BrowserError("tabs.list: the browser answered in a form this library cannot read");const o=e&&e.titles||{};return r.tabs.map(t=>{const e=String(t.tabId);return{id:e,url:String(t.origin||""),title:typeof o[e]==="string"?o[e]:"",active:t.isActive===true}})},get(t){if(typeof t!=="string")throw new BrowserError("tabs.get takes a tab's id, a string (TabInfo.id, Tab.id). For the tab in front, use await browser.tabs.getActive()","input_invalid");return new Tab(t)},async getActive(){const t=leadingJson(await run("tabs_context",{}));const e=t&&Array.isArray(t.tabs)?t.tabs.find(t=>t.isActive===true):undefined;return e?new Tab(String(e.tabId)):null},async close(t){if(typeof t!=="string")throw new BrowserError("tabs.close takes a tab's id, a string (TabInfo.id, Tab.id)","input_invalid");return new Tab(t).close()},async create(t,e){if(t!==undefined&&typeof t!=="string")throw new BrowserError('tabs.create takes the address as a string: browser.tabs.create("https://example.com")',"input_invalid");if(t==="about:blank")t=undefined;if(t&&_.test(t))throw new BrowserError("tabs.create takes a full address, such as https://example.com/a","input_invalid");for(const t of Object.keys(e||{}))if(t!=="active")unsupported("tabs.create with "+t);if(e&&e.active!==undefined&&typeof e.active!=="boolean")throw new BrowserError("tabs.create: active takes true or false","input_invalid");const r=!!(e&&e.active===true);let o;if(t&&r){try{const t=leadingJson(await run("tabs_context",{}));const e=t&&Array.isArray(t.tabs)&&t.tabs.find(t=>t.isActive===true);if(e)o=String(e.tabId)}catch(t){if(!(t instanceof BrowserError))throw t}}const n=await run("tabs_create",t?{foreground:r,url:String(t)}:{foreground:r});let a=leadingJson(n);if(a&&a.tabId!==undefined){const e=new Tab(a.tabId);if(t){try{await e.page.goto(t)}catch(t){if(t instanceof BrowserError&&(t.errorClass==="needs_request_access"||t.errorClass==="needs_site_attestation"||t.errorClass==="page_access_denied"||t.errorClass==="not_a_url")){for(const t of[o===undefined?null:["tabs_select",o],["tabs_close",String(a.tabId)]]){try{if(t)await run(t[0],{tabId:t[1]})}catch(t){if(!(t instanceof BrowserError))throw t}}}throw t}}return e}if(!/^No tab was created/.test(n))throw new BrowserError("tabs.create: the browser answered in a form this library cannot read");if(!t)throw new BrowserError('the browser is not open yet; open it with browser.tabs.create("https://...")');a=leadingJson(await run("navigate",{url:String(t)}));if(!a||a.tabId===undefined)throw new BrowserError("tabs.create: the browser opened but did not say which tab it used");return new Tab(a.tabId)},async switch(t){if(typeof t!=="string")throw new BrowserError("tabs.switch takes a tab's id, a string (TabInfo.id, Tab.id)","input_invalid");await run("tabs_select",{tabId:String(t)});return new Tab(t)}};async function printPage(t,r){const n="\\nThe call still gave you the tab. To read its page, use console.log(await tab.page.ariaSnapshot())";const a=["tab_gone","needs_site_attestation","page_access_denied","browser_disabled","not_available_here","pane_not_open"];const i=r?{isError:true,errorClass:"no_page_in_tab"}:await o({tabId:t.id,op:"ariaSnapshot",selector:"body",arg:{},timeout:f,print:true});if(i&&!i.isError){if(!i.value)e("The page in tab "+t.id+" is empty; it may still be loading."+n)}else if(i&&i.errorClass==="no_page_in_tab")e("Tab "+t.id+(r?" is blank: no page is loaded in it.":" has no web page to show: it is blank, shows a local file or generated content, or its last load failed.")+' Load a page with tab.page.goto("https://...")'+(r?"":', or open a new tab with browser.tabs.create("https://...")'));else e("No snapshot of tab "+t.id+": "+String(i&&i.text)+(i&&a.indexOf(i.errorClass)!==-1?"":n))}for(const t of["create","get","getActive"]){const r=v[t];v[t]=function(...o){const n=(async()=>{const n=r(...o);const a=t==="get"?n:await n;if(a===null)e('No tab is open, so getActive gave null. Open one with let tab = await browser.tabs.create("https://...").');else await printPage(a,t==="create"&&(!o[0]||o[0]==="about:blank"));return a})();for(const e of["id","page","click","close","drag","hover","screenshot","scroll","zoom"]){Object.defineProperty(n,e,{get(){throw new BrowserError("browser.tabs."+t+" returns a promise, which has no ."+e+". Put await before the call: let tab = await browser.tabs."+t+(t==="getActive"?"()":"(...)")+(t==="create"?". The first call may already have opened a tab: see console.log(await browser.tabs.list())":"")+(t==="get"&&e==="close"?". To close a tab by its id, use await browser.tabs.close(id)":""),"input_invalid")}})}return n}}const S=Object.freeze({async pages(){const t=leadingJson(await run("tabs_context",{}));if(!t||!Array.isArray(t.tabs))return[];return t.tabs.map(t=>new Page(t.tabId))},newPage(){unsupported("context.newPage",'open a tab with browser.tabs.create("https://...")')},newCDPSession(){unsupported("context.newCDPSession")}});const say=(...t)=>e(t.map(show).join(" "));const k=Object.freeze({log:say,info:say,warn:say,error:say,debug:say,table:say,dir:say});async function panel(t){const e=await n(t);if(!e||e.isError)throw failed(e);return e.value===true}return{browser:{tabs:v,help:()=>r,show:()=>panel("show"),hide:()=>panel("hide"),isVisible:()=>panel("state")},console:k,BrowserError,Tab,Page,Locator}});
`),_=4e3,v=4e3,y=1e4,b=6e3,x=2e5,S=1e6,C=864e5,w=4000064,T=268435456,E=1048576,D=/\r?\n|\r|\u2028|\u2029|\u0085|\v|\f/g;function O(e,t){if(e.length<=t)return e;let n=e.charCodeAt(t-1);return e.slice(0,n>=55296&&n<=56319?t-1:t)}var k=h(`
(function(){"use strict";const t={__proto__:null,ftp:"21",file:"",http:"80",https:"443",ws:"80",wss:"443"};const isSpecial=e=>e in t;const e=' "<>\`',s=' "#<>',n=s+"?^\`{}",r=n+"/:;=@[\\\\]|";const text=t=>String(t).replace(/[\\ud800-\\udbff](?![\\udc00-\\udfff])|(?<![\\ud800-\\udbff])[\\udc00-\\udfff]/g,"\\ufffd");const noBreaks=t=>t.replace(/[\\t\\n\\r]/g,"");const bad=t=>{throw new TypeError(t)};function encode(t,e){let s="";for(const n of t){const t=n.codePointAt(0);s+=t>126?encodeURIComponent(n):t<32||e.includes(n)?"%"+(t<16?"0":"")+t.toString(16).toUpperCase():n}return s}function ipv4(t){const e=t.split(".");if(e.length>1&&e[e.length-1]==="")e.pop();if(!/^(?:\\d+|0x[0-9a-f]*)$/.test(e[e.length-1]))return undefined;const s=e.map(t=>/^0x[0-9a-f]*$/.test(t)?parseInt(t.slice(2)||"0",16):/^0[0-7]*$/.test(t)?parseInt(t,8):/^[1-9]\\d*$/.test(t)?+t:NaN);const n=s.pop();if(s.length>3||!s.every(t=>t<=255)||!(n<256**(4-s.length)))bad("the host is not a valid IPv4 address");const r=s.reduce((t,e,s)=>t+e*256**(3-s),n);return[3,2,1,0].map(t=>Math.floor(r/256**t)%256).join(".")}function ipv6(t){const e=/^(.*:)(\\d+)\\.(\\d+)\\.(\\d+)\\.(\\d+)$/.exec(t);if(e){const s=e.slice(2);if(!s.every(t=>/^(?:0|[1-9]\\d*)$/.test(t)&&+t<=255))bad("the host is not a valid IPv6 address");t=e[1]+(s[0]*256+ +s[1]).toString(16)+":"+(s[2]*256+ +s[3]).toString(16)}const s=t.split("::").map(t=>t===""?[]:t.split(":"));const n=8-s.reduce((t,e)=>t+e.length,0);const r=s.length===1?s[0]:[...s[0],...Array(Math.max(n,0)).fill("0"),...s[1]];if(s.length>2||s.length===2&&n<1||r.length!==8||!r.every(t=>/^[0-9a-f]{1,4}$/i.test(t)))bad("the host is not a valid IPv6 address");const o=r.map(t=>parseInt(t,16).toString(16)).join(":");const a=(o.match(/\\b0(?::0)+\\b/g)||[]).reduce((t,e)=>e.length>t.length?e:t,"");return a===""?o:o.replace(new RegExp("(?:^|:)\\\\b"+a+"\\\\b(?::|$)"),"::")}const o=/[^\\0-\\x7f]/,a="a host name with letters outside ASCII is not supported here: write its xn-- form";function parseHost(t,e){if(t[0]==="[")return t.endsWith("]")?"["+ipv6(t.slice(1,-1))+"]":bad("the host starts with [ but does not end with ]");if(!e)return/[\\0\\t\\n\\r #/:<>?@[\\\\\\]^|]/.test(t)?bad("the host has a character that is not allowed"):encode(t,"");let s="%";try{s=decodeURIComponent(t).toLowerCase()}catch(t){}if(o.test(s))bad(a);if(s===""||/[\\0-\\x20#%/:<>?@[\\\\\\]^|\\x7f]/.test(s))bad("the host is empty or has a character that is not allowed");return ipv4(s)||s}const portOf=(e,s)=>+s>65535?bad("the port is over 65535"):String(+s)===t[e.scheme]?null:String(+s);function hostAndPort(t){const e=t.indexOf(":",t[0]==="["?t.indexOf("]")+1:0);return e===-1?[t]:[t.slice(0,e),t.slice(e+1)]}function authorityThenPath(t,e){const s=e.indexOf("/");let n=s===-1?e:e.slice(0,s);if(t.scheme==="file"){t.host=n===""?"":parseHost(n,true);if(t.host==="localhost")t.host=""}else{const e=n.lastIndexOf("@");if(e!==-1){const s=n.indexOf(":");t.username=encode(n.slice(0,s===-1||s>e?e:s),r);t.password=s===-1||s>e?"":encode(n.slice(s+1,e),r);n=n.slice(e+1)}const[s,o]=hostAndPort(n);if(s===""&&(e!==-1||o!==undefined||isSpecial(t.scheme)))bad("the host is missing");t.host=s===""?"":parseHost(s,isSpecial(t.scheme));if(o!==undefined&&!/^\\d*$/.test(o))bad("the port is not a number");t.port=o?portOf(t,o):null}addPath(t,s===-1?"":e.slice(s))}function addPath(t,e){if(e===""&&!isSpecial(t.scheme))return;const s=e.split("/");if(s.length>1&&s[0]==="")s.shift();s.forEach((e,r)=>{const o=e.replace(/%2e/gi,".");if(o==="..")t.path.pop();if(o!==".."&&o!==".")t.path.push(encode(e,n));else if(r===s.length-1)t.path.push("")})}const i="it has no scheme, such as https:";const encodeQuery=(t,e)=>encode(e,isSpecial(t.scheme)?s+"'":s);function parse(t,s){let n=t.length;while(n>0&&t[n-1]<=" ")n--;let[,r,o=null,a=null]=/^([^?#]*)(?:\\?([^#]*))?(?:#(.*))?$/s.exec(noBreaks(t.slice(0,n).replace(/^[\\0-\\x20]+/,"")));const c=/^([a-z][a-z0-9+.-]*):/i.exec(r);if(!c&&!s)bad(i);const h={scheme:c?c[1].toLowerCase():s.scheme,username:"",password:"",host:null,port:null,path:[],query:null,fragment:null};const l=isSpecial(h.scheme);if(c)r=r.slice(c[0].length);if(l)r=r.replace(/\\\\/g,"/");if(!c&&typeof s.path==="string"&&(r!==""||o!==null||a===null))bad("its base is an address like about:blank or mailto:, which cannot take a relative address");if(r.startsWith("//"))authorityThenPath(h,l&&h.scheme!=="file"?r.replace(/^\\/+/,""):r.slice(2));else if(!c||l&&s&&s.scheme===h.scheme){Object.assign(h,s,{path:typeof s.path==="string"?s.path:r.startsWith("/")?[]:s.path.slice(),fragment:null});if(r!==""){h.query=null;if(!r.startsWith("/"))h.path.pop();addPath(h,r)}}else if(h.scheme==="file"){h.host="";addPath(h,r)}else if(l)authorityThenPath(h,r.replace(/^\\/+/,""));else if(r.startsWith("/"))addPath(h,r);else h.path=encode(r,"").replace(/ $/,"%20");if(o!==null)h.query=encodeQuery(h,o);if(a!==null)h.fragment=encode(a,e);return h}const pathOf=t=>typeof t.path==="string"?t.path:t.path.map(t=>"/"+t).join("");const hostOf=t=>t.host===null?"":t.host+(t.port===null?"":":"+t.port);function write(t){const e=t.username||t.password?t.username+(t.password?":"+t.password:"")+"@":"";const s=t.host!==null?"//"+e+hostOf(t):typeof t.path!=="string"&&t.path.length>1&&t.path[0]===""?"/.":"";return t.scheme+":"+s+pathOf(t)+(t.query===null?"":"?"+t.query)+(t.fragment===null?"":"#"+t.fragment)}const decode=t=>t.replace(/\\+/g," ").replace(/(?:%[0-9a-f]{2})+/gi,t=>{const utf8=t=>{try{return decodeURIComponent(t)}catch(t){return undefined}};return utf8(t)??t.replace(/%[cd].(?:%[89ab].)?|%e.(?:%[89ab].){0,2}|%f.(?:%[89ab].){0,3}|%../gi,t=>utf8(t)??"\\ufffd")});const pairsIn=t=>t.split("&").filter(Boolean).map(t=>{const e=t.indexOf("=");return e===-1?[decode(t),""]:[decode(t.slice(0,e)),decode(t.slice(e+1))]});const formEncode=t=>encodeURIComponent(t).replace(/[!'()~]/g,t=>"%"+t.charCodeAt(0).toString(16).toUpperCase()).replace(/%20/g,"+");const c=new WeakMap;const h=new WeakMap;const held=(t,e)=>t.get(e)||bad("this was called on an object that is not a URL or a URLSearchParams");function changed(t){if(t.url)t.url.query=t.pairs.length?String(t.url.params):null}class URLSearchParams{constructor(t){let e;if(t===undefined)e=[];else if(t===null||typeof t!=="object"&&typeof t!=="function")e=pairsIn(text(t).replace(/^\\?/,""));else if(typeof t[Symbol.iterator]==="function")e=Array.from(t,t=>{const e=Array.from(t,text);return e.length===2?e:bad("each pair must be [name, value]")});else e=Object.keys(t).map(e=>[text(e),text(t[e])]);c.set(this,{pairs:e,url:undefined})}get size(){return held(c,this).pairs.length}append(t,e){const s=held(c,this);s.pairs.push([text(t),text(e)]);changed(s)}delete(t,e){const s=held(c,this);s.pairs=s.pairs.filter(s=>!(s[0]===text(t)&&(e===undefined||s[1]===text(e))));changed(s)}get(t){const e=held(c,this).pairs.find(e=>e[0]===text(t));return e?e[1]:null}getAll(t){return held(c,this).pairs.filter(e=>e[0]===text(t)).map(t=>t[1])}has(t,e){return held(c,this).pairs.some(s=>s[0]===text(t)&&(e===undefined||s[1]===text(e)))}set(t,e){const s=held(c,this),n=text(t),r=s.pairs.findIndex(t=>t[0]===n);s.pairs=s.pairs.filter((t,e)=>e<=r||t[0]!==n);s.pairs[r===-1?s.pairs.length:r]=[n,text(e)];changed(s)}sort(){const t=held(c,this);t.pairs.sort((t,e)=>t[0]<e[0]?-1:t[0]>e[0]?1:0);changed(t)}forEach(t,e){for(const s of this)t.call(e,s[1],s[0],this)}*entries(){const t=held(c,this);for(let e=0;e<t.pairs.length;e++)yield[t.pairs[e][0],t.pairs[e][1]]}*keys(){for(const t of this)yield t[0]}*values(){for(const t of this)yield t[1]}[Symbol.iterator](){return this.entries()}toString(){return held(c,this).pairs.map(t=>formEncode(t[0])+"="+formEncode(t[1])).join("&")}toJSON(){return this.toString()}}const quietly=t=>{try{t()}catch(t){if(t.message===a)throw t}};function parseFor(t,e,s){try{return parse(t,e)}catch(e){const n=e.message===i&&!s?", so it needs a base: new URL(address, base)":"";throw new TypeError("Invalid "+(s||"URL")+" "+JSON.stringify(t.slice(0,200))+": "+e.message+n)}}function load(t,e){Object.assign(t,e);c.get(t.params).pairs=pairsIn(t.query||"")}function setHost(t,e,s){if(typeof t.path==="string")return;const n=(isSpecial(t.scheme)?/^[^/?#\\\\]*/:/^[^/?#]*/).exec(noBreaks(text(e)))[0],[r,o]=hostAndPort(n);if(t.scheme==="file")return quietly(()=>{const e=n===""?"":parseHost(n,true);t.host=e==="localhost"?"":e});if(o!==undefined&&!s||r===""&&(o!==undefined||isSpecial(t.scheme)||t.username||t.password||t.port!==null))return;quietly(()=>{t.host=r===""?"":parseHost(r,isSpecial(t.scheme));setPort(t,o||"")})}function setPort(t,e){const s=/^\\d+/.exec(e);if(s)quietly(()=>{t.port=portOf(t,s[0])})}const noAuthority=t=>!t.host||t.scheme==="file";class URL{constructor(t,e){if(arguments.length===0)bad("URL needs an address: new URL(address, base)");const s=new URLSearchParams;const n={params:s};c.get(s).url=n;h.set(this,n);load(n,parseFor(text(t),e===undefined?undefined:parseFor(text(e),undefined,"base URL")))}static canParse(t,e){return URL.parse(t,e)!==null}static parse(t,e){try{return new URL(t,e)}catch(t){return null}}get href(){return write(held(h,this))}set href(t){load(held(h,this),parseFor(text(t)))}get origin(){const t=held(h,this);if(t.scheme==="blob"){const e=URL.parse(pathOf(t));return e&&/^https?:$/.test(e.protocol)?e.origin:"null"}return isSpecial(t.scheme)&&t.scheme!=="file"?t.scheme+"://"+hostOf(t):"null"}get protocol(){return held(h,this).scheme+":"}set protocol(e){const s=held(h,this),n=/^([a-z][a-z0-9+.-]*)(?::|$)/i.exec(noBreaks(text(e))),r=n&&n[1].toLowerCase();if(!n||isSpecial(r)!==isSpecial(s.scheme)||r==="file"&&(s.username||s.password||s.port!==null)||s.scheme==="file"&&s.host==="")return;s.scheme=r;if(s.port===t[r])s.port=null}get username(){return held(h,this).username}set username(t){const e=held(h,this);if(!noAuthority(e))e.username=encode(text(t),r)}get password(){return held(h,this).password}set password(t){const e=held(h,this);if(!noAuthority(e))e.password=encode(text(t),r)}get host(){return hostOf(held(h,this))}set host(t){setHost(held(h,this),t,true)}get hostname(){return held(h,this).host||""}set hostname(t){setHost(held(h,this),t,false)}get port(){return held(h,this).port||""}set port(t){const e=held(h,this);if(noAuthority(e))return;if(text(t)==="")e.port=null;else setPort(e,noBreaks(text(t)))}get pathname(){return pathOf(held(h,this))}set pathname(t){const e=held(h,this),s=noBreaks(text(t));if(typeof e.path==="string")return;e.path=s===""&&e.host===null?[""]:[];addPath(e,isSpecial(e.scheme)?s.replace(/\\\\/g,"/"):s)}get search(){return held(h,this).query?"?"+held(h,this).query:""}set search(t){const e=held(h,this),s=text(t);load(e,{query:s===""?null:encodeQuery(e,noBreaks(s.replace(/^\\?/,"")))})}get searchParams(){return held(h,this).params}get hash(){return held(h,this).fragment?"#"+held(h,this).fragment:""}set hash(t){const s=text(t);held(h,this).fragment=s===""?null:encode(noBreaks(s.replace(/^#/,"")),e)}toString(){return this.href}toJSON(){return this.href}}const l="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";const badCharacter=t=>{throw Object.assign(new Error(t),{name:"InvalidCharacterError"})};function btoa(t){const e=String(t);if(/[^\\0-\\xff]/.test(e))badCharacter("btoa takes characters up to U+00FF only; for other text use btoa(unescape(encodeURIComponent(text)))");let s="";for(let t=0;t<e.length;t+=3){const n=e.charCodeAt(t)<<16|e.charCodeAt(t+1)<<8|e.charCodeAt(t+2);s+=l[n>>18]+l[n>>12&63]+(t+1<e.length?l[n>>6&63]:"=")+(t+2<e.length?l[n&63]:"=")}return s}function atob(t){let e=String(t).replace(/[\\t\\n\\f\\r ]/g,"");if(e.length%4===0)e=e.replace(/==?$/,"");if(e.length%4===1||/[^A-Za-z0-9+/]/.test(e))badCharacter("atob takes base64 text");let s="",n=0,r=0;for(const t of e){r=(r<<6|l.indexOf(t))&4095;n+=6;if(n>=8)s+=String.fromCharCode(r>>(n-=8)&255)}return s}return{URL,URLSearchParams,btoa,atob}});
`),A="__browserCall",j=1e4,M=5e4,N=6400,P=["tool","pw","print","pane"];function F(e){return P.includes(e)}var ee="await __browserAfterProgram();",te=new Set(["browser","BrowserError","__browserAfterProgram",A,"setTimeout","clearTimeout","CuError"]),I=`(function(){const G=globalThis;const Err=G.Error,Str=G.String,O=G.Object;const stringify=G.JSON.stringify,min=G.Math.min,max=G.Math.max,apply=G.Reflect.apply;const slice=G.String.prototype.slice,codeAt=G.String.prototype.charCodeAt;const hostCall= ${A};function Q(op,a){const s=stringify({a:a===undefined?null:a});const parts=[op];let n=1;for(let i=0;i<s.length;){let end=min(s.length,i+ ${j});const c=apply(codeAt,s,[end-1]);if(end<s.length&&c>=0xd800&&c<=0xdbff)end-=1;O.defineProperty(parts,n++,{value:apply(slice,s,[i,end]),writable:true,enumerable:true,configurable:true});i=end;}if(n> 16)throw new Err(op+": the arguments are "+s.length+" characters as JSON; the limit is ${j*15}.");return apply(hostCall,undefined,parts);}let printed="";let printedChars=0;let late="";function fits(s){if(s.length<=20000)return true;let units=stringify(stringify(s)).length;for(let i=0;i<s.length&&units<= ${x*.75-100};i++){const c=apply(codeAt,s,[i]);if(c===0x2028||c===0x2029)units+=5;}return units<= ${x*.75-100};}let draining=null;async function drain(){await null;try{while(printed!==""){let n=printed.length;while(!fits(apply(slice,printed,[0,n])))n=n>>1;const sent=Q("print",apply(slice,printed,[0,n]));printed=apply(slice,printed,[n]);await sent;}}finally{draining=null;}}function flush(){if(draining!==null)return draining;if(printed==="")return undefined;if(!fits(printed))return(draining=drain());Q("print",printed);printed="";return undefined;}function print(t){const s=Str(t)+"\\n";let room=max(0, 50001 -printedChars);const c=apply(codeAt,s,[room-1]);if(c>=0xd800&&c<=0xdbff)room-=1;printedChars+=s.length;printed+=apply(slice,s,[0,room]);late+=apply(slice,s,[max(room,s.length- 25000)]);if(late.length> ${2*M})late=apply(slice,late,[-25000]);}async function call(tool,args){const sending=flush();if(sending!==undefined)await sending;const r=await Q("tool",{tool:Str(tool),args:args||{}});return r!==null&&typeof r==="object"&&"v"in r?r.v:r;}async function pw(request){const sending=flush();if(sending!==undefined)await sending;const r=await Q("pw",request);return r!==null&&typeof r==="object"&&"v"in r?r.v:r;}async function pane(want){const sending=flush();if(sending!==undefined)await sending;const r=await Q("pane",{want:Str(want)});return r!==null&&typeof r==="object"&&"v"in r?r.v:r;}for(const C of[O,G.Array,G.String,G.Number,G.Boolean,G.Date,G.Function,G.Promise,G.RegExp,G.Error,G.Map,G.Set]){const P=C.prototype,own=P.toJSON;O.defineProperty(P,"toJSON",{get:function(){return own;},set:function(v){if(this!==P)O.defineProperty(this,"toJSON",{value:v,writable:true,enumerable:true,configurable:true});},configurable:false,});}const lib=(__LIBRARY__)(call,print, __API_REFERENCE__,pw,pane);O.freeze(lib.browser.tabs);O.freeze(lib.browser);O.freeze(lib.Tab.prototype);O.freeze(lib.Page.prototype);O.freeze(lib.Locator.prototype);O.freeze(lib.BrowserError.prototype);O.freeze(G.Promise.prototype);const fixed={browser:lib.browser,console:lib.console,BrowserError:lib.BrowserError,__browserAfterProgram:function(){draining=null;printedChars=0;printed+=apply(slice,late,[-25000]);late="";return flush();}};for(const name of O.keys(fixed))O.defineProperty(G,name,{value:fixed[name],enumerable:name!=="__browserAfterProgram"});const web=(__URL_CLASSES__)();for(const name of O.keys(web))O.defineProperty(G,name,{value:web[name],writable:true,configurable:true});})();`;function L(e){return I.replace("__LIBRARY__",()=>g).replace("__URL_CLASSES__",()=>k).replace("__API_REFERENCE__",()=>JSON.stringify(e)).replace(/[\u2028\u2029]/g,e=>e==="\u2028"?"\\u2028":"\\u2029")}var ne="State the effect only, and accurately: no reasons, nothing about what you were asked or allowed to do, no passwords or other secrets.",R={budgetMs:15e4},re={...R,budgetMs:45e3},ie="Not done: this script's approval does not cover this page. Call request_access, then send only the steps left. If this comes again, the page embeds a site that asks each time: tell the person.",ae="If page.ariaSnapshot() then times out too, open the page's address in a new tab once, with browser.tabs.create(url).",z=e=>e==="bridge"?re:R,oe=e=>`browser_repl runs a JavaScript script that controls the built-in browser. Each call runs one script. Use console.log to print the data that you want to see. A call is stopped after ${z(e).budgetMs/1e3} seconds, and what it has printed by then is kept.

All calls use one context. Variables and functions from one call stay for the next call. A later call can declare a name again, with any keyword. If a script throws, runs out of time or is stopped while it waits, its variables stay, but a let, const or class whose declaration did not finish must be declared again before it is used. If the person stops a script during a calculation, browser_repl erases the context.

Scripts cannot use import, require, fetch or the DOM. Use the browser object to control the browser.

An uncaught error gives the result "Uncaught Name: message" and the line number.

On the first call of browser_repl, execute exactly one of the API calls shown below. Do not add anything to it: no pause, no second call, and no printing or trimming of your own. The result of that call also contains the full API, which you need before you write any other script. If a call succeeded and the full API is still not in your context, run console.log(browser.help()).

browser.tabs.create, browser.tabs.getActive and browser.tabs.get print the tab's ariaSnapshot by themselves, so you see the page without a console.log.

Open a tab, which waits for the page to load:
let tab = await browser.tabs.create("https://example.com");

Get the tab that is in front (null when no tab is open):
let tab = await browser.tabs.getActive();

Print the list of open tabs:
console.log(await browser.tabs.list());`,se='Tell what the script does. Use 5 to 10 simple words. Start with a verb, as in an instruction. Do not copy the script text, selectors or URLs. Example: "Open the T-rex costume product page". The person sees this text while the script runs and after it ends, but browser_repl does not run it. Do not include secrets.',B=`A few words saying what this script does on the page and to what, for example 'Sends the drafted reply to pat@example.com' or 'Opens the Filters menu'. Set it on every script. ${ne}`,ce=`End the script when you must read the page to decide what to do next, and always before a step that cannot be undone, such as submit, pay, send or delete. Enter in a form field can submit the form.

The browser keeps its sign-ins between chats, and they are the person's. Do not sign out, change credentials or act on an account beyond what the task needs. When you ask for access to a site, use scope "once". Use "site", which also holds in later chats, only if the task will keep using that site. Report what you found or did. Do not say what the person saw or missed: you cannot tell whether they were watching.`;function V(){return`Write JavaScript. You can use await at the top level. Write the script on more than one line, because an error message gives the line number. Do not use return at the top level. Use console.log to print the data that you want.

Declared names stay between calls. browser_repl erases them when the person stops a script during a calculation, or when the session ends.`}function le(e="local",n=!1,r){return{name:t.WK,description:oe(e),inputSchema:{type:"object",properties:{code:{type:"string",description:[V(),ce,r].filter(e=>e!==void 0).join(`

`)},description:{type:"string",description:n?B:se},attestation:{description:`${t.pjt.description} It covers every site that code names, so name only a site it is true for.`}},required:n?["code","description"]:["code"]},maxResultSizeChars:2*M+1e5}}var ue=e=>e==="navigate"||["tabs_context","tabs_create","tabs_select","tabs_close"].includes(e),de={navigate:["url","settle","reload","tabId"],resize_window:["width","height","preset","tabId"],read_console_messages:["limit","tabId"],read_network_requests:["limit","requestId","tabId"],tabs_context:[],tabs_create:["foreground","url"],tabs_select:["tabId"],tabs_close:["tabId"]},fe={screenshot:["scale","look"],zoom:["region","scale","view","look"],left_click:["coordinate","modifiers","button"],double_click:["coordinate","modifiers"],triple_click:["coordinate","modifiers"],right_click:["coordinate","modifiers"],hover:["coordinate"],left_click_drag:["start_coordinate","coordinate"],scroll:["coordinate","scroll_direction","scroll_amount"]},H={limit:e=>e===200,preset:e=>e==="desktop",scroll_amount:e=>typeof e=="number"&&e>=1&&e<=10,modifiers:e=>typeof e=="string"&&/^(alt|ctrl|meta|shift)(\+(alt|ctrl|meta|shift))*$/.test(e)};function pe(e,t){let n=e==="computer",[r,i]=n?[fe,t.action]:[de,e];if(typeof i!="string")return"computer without an action name";let a=n?`computer ${i}`:e;if(!Object.hasOwn(r,i))return`"${a}"`;let o=Object.keys(t),s=o.find(e=>!r[i].includes(e)&&(!n||e!=="action"&&e!=="tabId"));if(s!==void 0)return`"${s}" on ${a}`;let c=o.find(e=>Object.hasOwn(H,e)&&!H[e](t[e]));return c===void 0?void 0:`that value of "${c}" on ${a}`}var me=new Set(["needs_request_access","needs_site_attestation","page_access_denied","popup_blocked","browser_disabled","not_available_here","pane_not_open","ref_stale","page_loading","input_invalid","coordinate_out_of_bounds","needs_screenshot","navigation_failed","capture_timeout","capture_failed","empty_capture","cdp_timeout","tab_gone","no_page_in_tab","action_failed","not_a_url","page_moved_during_check","pane_state_reset"]),he=new Set(["navigate","computer","tabs_create"]);function ge(e){return e.content.map(e=>e.type==="text"?e.text:"").filter(e=>e.length>0).join(`
`)}function _e(e){let n=e.indexOf(`
}`);return t.sfn(n===-1?e:e.slice(0,n+2))}function U(e){let n=t.cGn(e._meta)?e._meta.errorClass:void 0;return typeof n=="string"?n:void 0}function ve(e){return!me.has(U(e)??"")}function W(e,t){return{content:[{type:"text",text:e}],isError:!0,_meta:{errorClass:t}}}function ye(e){for(let t of e.content)if(t.type==="text"){if(t.text.startsWith("[Text withheld: it could not be checked for sensitive values. Anything this tool did still happened.]"))return"This answer could not be checked for sensitive data, so none of it was kept. A read can be tried again. Anything this step did still happened, so check the page before you repeat an action.";if(t.text.includes(`
[cut off here: `))return"This answer is too long to check for sensitive data, so none of it was kept. Anything this step did still happened. Read less at a time; on a page, read one element."}}async function be(e,n,r,i,a=!0){let o=Date.now(),s=e=>i(e,o),c=await r();if(he.has(e)&&(c.isError===!0?e==="navigate":a)&&await s(typeof n.tabId=="string"?n.tabId:void 0),e==="navigate"&&c.isError!==!0){let e=ge(c),n=_e(e);if(t.cGn(n)&&n.navOk===!1){let t=e.indexOf(`
}`),n=t===-1?"":e.slice(t+2).trim();return W(n===""?"The page did not load.":n,"navigation_denied_or_failed")}}let l=c.isError===!0?void 0:ye(c);if(l===void 0)return c;let u=W(l,"action_failed");return u.content.push(...c.content.slice(1)),u}var xe=new Set(["parse","redeclaration","cancelled","deadline"]);function Se(e){return typeof e=="string"&&xe.has(e)}var G=class extends Error{constructor(e){super(e),this.name="SandboxError"}},K="The program's runtime replied in a form this tool does not understand, so the program was stopped. This was not caused by the program; running it again may work.",Ce=/^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u;function q(e,t=new Set){let n=/^redeclaration of '(.{1,60})'$/u.exec(e.message)??/^cannot define variable '(.{1,60})'$/u.exec(e.message);if(n&&Ce.test(n[1])&&(e.name==="SyntaxError"||e.name==="TypeError")){let r=e.kind==="redeclaration"?", so none of this program's calls were made":"";return t.has(n[1])?`'${n[1]}' is built in and cannot be declared or replaced${r}. Use a different name.`:`'${n[1]}' is already declared in this session, or is built in, and cannot be declared again here${r}. Use a different name.`}let r=/^(\S{1,60}) is not initialized$/u.exec(e.message);if(r&&Ce.test(r[1])&&r[1]!=="this"&&e.name==="ReferenceError")return`'${r[1]}' is a let, const or class used before its declaration ran. If an earlier program declared it at top level and ended (threw, or was stopped) before finishing that declaration, declare it again with let to give it a value, or use a new name. Top-level var and plain assignment never get stuck this way.`}var we=y+100,Te=100,Ee=7e5,De=250;function Oe(e,t){let n=typeof e=="string"?e:typeof e=="number"||typeof e=="boolean"?String(e):"";return n.length>t?`${O(n,t)}\u2026`:n}function ke(e,n){return t.hBn(Oe(e,n))}function Ae(e,n){return Oe(e,n).split(D).map(e=>t.hBn(e)).join(`
`)}function je(e){if(!t.cGn(e)||!Array.isArray(e.calls)||!Array.isArray(e.logs)||e.calls.length>6e3||Object.keys(e.calls).length!==e.calls.length||e.logs.length>200||Object.keys(e.logs).length!==e.logs.length)throw new G(K);let n=0,r=e=>{if(n+=e.length,n>Ee)throw new G(K);return e},i=Array.from(e.calls,e=>{if(!t.cGn(e)||typeof e.id!="number"||!Number.isSafeInteger(e.id)||e.id<0||typeof e.name!="string"||!Array.isArray(e.args)||e.args.length>Te||Object.keys(e.args).length!==e.args.length)throw new G(K);return{id:e.id,name:r(ke(e.name,60)),args:Array.from(e.args,e=>typeof e=="string"?r(O(e,we)):typeof e=="number"||typeof e=="boolean"||e===null?e:{unsupported:r(ke(t.cGn(e)?e.unsupported:void 0,20)||"object")}),line:typeof e.line=="number"&&Number.isInteger(e.line)?e.line:void 0}}),a=_,o=[];for(let t of Array.from(e.logs)){if(a<=0)break;let e=r(Ae(t,a));o.push(e),a-=e.length}let s={calls:i,logs:o,logDropped:e.logDropped===!0||o.length<e.logs.length};switch(e.state){case"blocked":return{...s,state:"blocked",...typeof e.wakeInMs=="number"&&e.wakeInMs>0?{wakeInMs:e.wakeInMs}:{}};case"done":return{...s,state:"done",returned:e.returned===!0?Ae(e.value,v):void 0};case"threw":{let n=t.cGn(e.error)?e.error:{};return{...s,state:"threw",error:{name:ke(n.name,80)||"Error",message:ke(n.message,500),line:typeof n.line=="number"&&Number.isInteger(n.line)?n.line:void 0,fromCall:n.fromCall===!0,...Se(n.kind)&&(n.kind==="cancelled"||n.kind==="deadline"||i.length===0&&e.logs.length===0&&e.logDropped!==!0)?{kind:n.kind}:{}}}}default:throw new G(K)}}function Me(e,t,n,r){let i,a,o=new Promise((e,o)=>{i=setTimeout(()=>o(n()),t),r&&(a=setInterval(()=>{let e=r();e!==void 0&&o(e)},De))});return e.catch(()=>void 0),Promise.race([e,o]).finally(()=>{clearTimeout(i),clearInterval(a)})}var Ne="alt-tool-runner",Pe="/usr/bin/sandbox-exec",Fe="";async function Ie(){let e=e=>t=>{let n=t.code;throw Error(`${e} is unusable (${typeof n=="string"?n:"unknown error"})`)};return await p.default.access(Pe,p.default.constants.X_OK).catch(e(Pe)),{binary:await(t=>p.default.realpath(t).catch(e(t)))(t.zD(Ne))}}function Le(e,t){return{cmd:Pe,args:["-p",Fe,"-D",`HELPER=${e.binary}`,e.binary,...t]}}var Re="The sandbox the program runs in failed to start. This was not caused by the program.",ze="The process running the program exited unexpectedly, so the program was stopped.",Be=`The program used more than ${T/1048576} MB of memory, so it was stopped.`,Ve="The user interrupted.",He="The process running the program had used up its CPU-time allowance, so the system ended it and the program with it. This is a limit on the process, not a fault in this program.",Ue=`The session's programs together used more than ${T/1048576} MB of memory (what earlier programs kept counts too), so the program was stopped.`,We="The app closed the session.",Ge="The sandbox's process exited while nothing was running in it.",Ke="Variables and functions from earlier programs are gone.",qe="The app asked the session for something out of turn (a program while one was running, or an answer when none was due); nothing was sent and the session is unchanged. This was not caused by the program.";3*S+64;var Je=2e3,Ye="The program ran for";function Xe(e){return`${Ye} ${Math.round(e/1e3)} s without finishing or awaiting one of this tool's functions, so it was stopped (an endless loop, a long timer of its own, or this tool call's time limit).`}var Ze=new Map([[We,"app"],[Ve,"stopped"],[Be,"memory"],[ze,"exited"],[Ge,"exited"],[He,"exited"]]),Qe=e=>Ze.get(e)??(e.startsWith(Ye)?"time_limit":"protocol"),$e=!1;async function et(e=[]){let n;try{n=await Ie()}catch(e){throw t.lVn.error("[alt-tool-runner] unavailable: %s",e instanceof Error?e.message:String(e)),new G(Re)}let r=Le(n,e),i=t.OAn(r).cmd!==r.cmd;if(f.app.isPackaged&&!i)throw t.lVn.error("[alt-tool-runner] unavailable: the disclaimer is missing"),new G(Re);let a="[alt-tool-runner] sandbox=enabled";return $e?t.lVn.debug(a):t.lVn.info(a),$e=!0,{...r,disclaimed:i}}var tt=new Set;t.tSn({name:"alt-tool-runner",beforeInstall:!0,fn:async()=>{for(let e of[...tt])e()}});function nt(){return{maxCallsPerStep:b,maxArgs:16,maxStringArgChars:y,maxStepArgChars:x,maxLogChars:_,maxLogLines:200,maxReturnChars:v,maxStepLineChars:S,memoryBytes:T,stackBytes:E}}function rt(e){return e.map(({id:e,value:t})=>({id:e,value:t===void 0?null:t}))}async function it(e,t,n){throw new G(Re)}function at(e,t,n){return async r=>{try{let i=Math.ceil(t()),a=Number.isFinite(i)?Math.min(C,Math.max(1e3,i)):1e3;return je(await Me(e.exchange({...r,stepMs:a}),a+Je,()=>new G(Xe(a)),n))}catch(t){throw e.dispose(),t instanceof G?t:new G(K)}}}function ot(e){return()=>e?.()===!0?new G(Ve):void 0}function st(e){return async({functionNames:n,stubs:r,stepTimeoutMs:i,isAborted:a})=>{let o=ot(a),s=await it(e,2,o),c=at(s,i,o),l=at(s,()=>0,void 0),u="start",d,f,p,m=(e,n=Qe(e))=>(f===void 0&&n!=="app"&&t.lVn.info("[alt-tool-runner] session ended: %s (exit code %s, signal %s)",n,s.exitStatus?.code,s.exitStatus?.signal),f??=n,d??=`${e===Be?Ue:e} ${Ke}`,u="ended",s.dispose(),new G(d));s.onGone(e=>{p=e,u!=="ended"&&u!=="pending"&&m(e===ze&&(u==="start"||u==="run")?Ge:e)});let h=async(e,n)=>{if(u==="ended")throw new G(d??ze);if(u!==e)throw t.lVn.error("[alt-tool-runner] a %s line was asked of a session runner while a %s line was due",n.type,u==="pending"?"reply to an earlier":u),new G(qe);u="pending";try{let t=await(n.type==="cancel"?l:c)(n),r=t.state==="threw"?t.error.kind:void 0;if(n.type==="cancel"){if(t.state!=="threw"||r!=="cancelled"||t.calls.length>0)throw new G(K)}else t.state==="threw"&&r!==void 0&&r!=="deadline"&&(r==="cancelled"||e==="resume")&&delete t.error.kind;return p===void 0?u=t.state==="blocked"?"resume":"run":m(p),t}catch(e){throw m(e instanceof G?e.message:K)}};return{run:e=>{let t=e.toWellFormed();return u==="start"?h("start",{type:"start",protocolVersion:2,program:t,functions:n,stubs:r,limits:nt()}):h("run",{type:"run",program:t})},resume:e=>h("resume",{type:"resume",results:rt(e)}),cancel:()=>h("resume",{type:"cancel"}),ended:()=>d,endCause:()=>f,dispose:()=>{m(We)}}}}var ct=st(()=>et(["--session"])),lt=`// What a browser_repl script can call. apiReference.ts shows the model this file with each doc comment as a trailing "//" on its
// line, so keep each brief, and members in alphabetical order. In a doc comment, write "*\\/" where the text needs "*/".
// The doc comments that are full sentences are the first sentence of Playwright's API documentation for that member (Copyright (c)
// Microsoft Corporation, Apache License 2.0); apps/desktop/scripts/playwright-first-sentences.mts writes them.
// A doc comment says what its member does. Directions for Hearth (when to call something, what to avoid) go in the instructions in apiReference.ts.
// A "type" alias of an object type with no documented member is on purpose: apiReference.ts prints it on one line, and an interface on three or more.

export declare const browser: Browser;
export interface Browser {
  /** this text */
  help(): string;
  /** closes the side panel if it shows the browser; tabs stay open and still work; resolves to false if it worked */
  hide(): Promise<boolean>;
  /** whether the side panel shows the browser to the person */
  isVisible(): Promise<boolean>;
  /** shows the browser in the side panel, over an artifact or file that is open there; takes no focus; with no tab open, shows the blank start page (tabs.list() stays empty); resolves to whether the browser is visible afterwards: false when this chat is not open in the desktop app, or when the panel shows a page that the person opened (show() does not replace it) */
  show(): Promise<boolean>;
  readonly tabs: Tabs;
}
export declare class BrowserError extends Error {
  /**
   * why. The ones you will meet:
   * "needs_request_access": the site is not allowed yet; use the request_access tool, then send only the steps that have not run; on a high-risk or private-network site one approval usually covers one script
   * "page_access_denied": refused; the message says why; retry only if it says to
   * "timeout": a wait ran out; e.name is then "TimeoutError"
   * "input_invalid": a bad argument, or a member or option that is not supported
   * "action_failed": the call failed, or its result was lost; a click, fill or other act may still have been carried out, so look at the page before repeating one
   * "js_execution_error": your evaluate or waitForFunction code threw
   * "page_moved_during_check": the page navigated while this ran; look again and retry
   * A page that fails to load is NOT thrown: it ends the script, and the result says "Stopped at line N: ..."
   */
  errorClass?: string;
}
/** the web's URL class, parsing only: it loads nothing and has no createObjectURL; tabs.create takes url.href, not the object; a host name with letters outside ASCII throws, so write its xn-- form */
export declare const URL: typeof globalThis.URL;
/** the web's URLSearchParams class */
export declare const URLSearchParams: typeof globalThis.URLSearchParams;
/** the web's base64 functions; there is no Buffer */
export declare const atob: (data: string) => string;
export declare const btoa: (data: string) => string;

export interface Size {
  height: number;
  width: number;
}

export interface Tabs {
  /** closes the tab with that id (TabInfo.id, Tab.id) and prints nothing */
  close(id: string): Promise<string>;
  /** opens a tab in the background, waits for the page to load and prints its ariaSnapshot; active: true brings it to the front; with no url, or "about:blank", the tab is empty; while the browser is closed only a web address opens it (otherwise it throws), and that first tab is in front */
  create(url?: string, options?: { active?: boolean }): Promise<Tab>;
  /** the tab with that id (TabInfo.id, Tab.id); prints its ariaSnapshot */
  get(id: string): Promise<Tab>;
  /** the tab that is in front; prints its ariaSnapshot; null when no tab is open */
  getActive(): Promise<Tab | null>;
  list(): Promise<TabInfo[]>;
  /** make it the current tab */
  switch(id: string): Promise<Tab>;
}
export interface TabInfo {
  active: boolean;
  id: string;
  /** the page's address (as url shows it) when it has no title, "" when the tab has no page; in a cloud session, known once the session has acted on the tab */
  title: string;
  url: string;
}

/** x, y and region are picture pixels: the pixels of a screenshot() of the whole view taken without scale, counted from its top left corner; a picture that follows the word Preview: was added by the browser at half size, so never read positions from it */
export interface Tab {
  /** one click of the left button unless options say otherwise; the right and middle buttons take clickCount 1 only */
  click(
    x: number,
    y: number,
    options?: {
      button?: "left" | "middle" | "right";
      clickCount?: 1 | 2 | 3;
      modifiers?: Modifier[];
    },
  ): Promise<void>;
  /** closes this tab; closing the last tab also closes the side panel, and opening the next tab may not reopen it: open that tab first, then call browser.show() if browser.isVisible() is false */
  close(): Promise<string>;
  /** presses the left button at the first point, moves to the second and lets go: one straight drag, no points in between */
  drag(fromX: number, fromY: number, toX: number, toY: number): Promise<void>;
  /** moves the mouse there without clicking */
  hover(x: number, y: number): Promise<void>;
  /** the tab's id, as tabs.list() gives it */
  readonly id: string;
  /** the Page for this tab */
  readonly page: Page;
  /** a picture of the view, which is shown to you; resolves to the size it has without scale */
  screenshot(options?: ScreenshotOptions): Promise<Size>;
  /** turns the wheel over that point: 3 ticks when amount is left out, 10 at most, about 100 pixels a tick */
  scroll(
    x: number,
    y: number,
    direction: "up" | "down" | "left" | "right",
    amount?: number,
  ): Promise<void>;
  /** a closer look: shows you the part [x0, y0, x1, y1] of the view at the display's own resolution; its pixels are not click positions; resolves to the picture's size */
  zoom(
    region: [number, number, number, number],
    options?: ScreenshotOptions,
  ): Promise<Size>;
}
export type ScreenshotOptions = {
  /** 0.1 to 1, shrinks the picture to save tokens (0.5 is half the width and height); positions are always pixels of the unshrunk picture, never of the shrunk one's own */
  scale?: number;
};

export type TextMatch = string | RegExp;
export type ExactOptions = { exact?: boolean };
/** ms: 3,000 by default, 10,000 for goto, goBack, goForward, reload, waitForURL and waitForLoadState. Few pages need more than 10,000. The limit is 40,000, and 0 means the limit. */
export type TimeoutOptions = { timeout?: number };
export type SnapshotOptions = {
  /** a whole number from 1; stops the tree at this level: the top lines are level 0, and a line at this level prints without its children but keeps its ref */
  depth?: number;
  mode?: "ai" | "default";
};
export type LoadState = "load" | "domcontentloaded" | "networkidle";
export type ElementState = "attached" | "detached" | "visible" | "hidden";
/** one option of a select: by its value, by its label, or by its place in the list from 0 */
export type OptionChoice = { index?: number; label?: string; value?: string };
export type NavOptions = TimeoutOptions & { waitUntil?: LoadState | "commit" };
export type PageFunction<T, R, A> =
  | string
  | ((target: T, arg: A) => R | Promise<R>);
/** describe an element; no call is made */
export interface LocatorBuilders {
  /** Allows locating elements by their alt text. */
  getByAltText(text: TextMatch, options?: ExactOptions): Locator;
  /** Allows locating input elements by the text of the associated <label> or aria-labelledby element, or by the aria-label attribute. */
  getByLabel(text: TextMatch, options?: ExactOptions): Locator;
  /** Allows locating input elements by the placeholder text. */
  getByPlaceholder(text: TextMatch, options?: ExactOptions): Locator;
  /** Allows locating elements by their ARIA role, ARIA attributes and accessible name. */
  getByRole(
    role: string,
    options?: ExactOptions & { name?: TextMatch },
  ): Locator;
  /** Locate element by the test id. */
  getByTestId(testId: string): Locator;
  /** Allows locating elements that contain given text. */
  getByText(text: TextMatch, options?: ExactOptions): Locator;
  /** Allows locating elements by their title attribute. */
  getByTitle(text: TextMatch, options?: ExactOptions): Locator;
  locator(selector: string): Locator;
}
export interface Page extends LocatorBuilders {
  /** the whole page's: page.locator("body").ariaSnapshot(options); see Locator.ariaSnapshot */
  ariaSnapshot(options?: TimeoutOptions & SnapshotOptions): Promise<string>;
  /** Brings page to front (activates tab). */
  bringToFront(): Promise<void>;
  /** runBeforeUnload is ignored */
  close(options?: { runBeforeUnload?: boolean }): Promise<void>;
  /** the last 200 in the browser's own record at the moment of the call, oldest first; nothing is delivered as it happens */
  consoleMessages(): Promise<ConsoleMessage[]>;
  /** the page's HTML */
  content(): Promise<string>;
  /** Get the browser context that the page belongs to. */
  context(): BrowserContext;
  /** one press at the middle of the first element, one move, one release at the middle of the second, as mouse events; both must be on screen at once; timeout is ignored */
  dragAndDrop(
    source: string,
    target: string,
    options?: TimeoutOptions,
  ): Promise<void>;
  /** run JS in the page; resolves to its result, copied by value */
  evaluate<R = unknown, A = unknown>(
    pageFunction: string | ((arg: A) => R | Promise<R>),
    arg?: A,
  ): Promise<R>;
  /** as goto */
  goBack(options?: NavOptions): Promise<void>;
  /** as goto */
  goForward(options?: NavOptions): Promise<void>;
  /** with waitUntil or timeout: waits for that state ("load" if only a timeout is given) and throws at the timeout, timed after the parse; "commit" still waits for that parse, 3 s at most. With neither: waits for the parse (10 s by default) and for loading to stop (3 s at most), and never throws for a slow page. An address that starts with / (not //), ./, ../, ? or # is read against the page's address (await it before a wait, not beside one in Promise.all), and throws if the tab has no web page or it names another site. "about:blank" empties the tab and ignores options: until the tab loads a page again, calls that read or act on the page throw (url() and title() too), and tabs.list() still gives its last site */
  goto(url: string, options?: NavOptions): Promise<void>;
  /** Indicates that the page has been closed. */
  isClosed(): Promise<boolean>;
  readonly keyboard: Keyboard;
  /** the messages recorded for uncaught exceptions */
  pageErrors(): Promise<Error[]>;
  /** loads the page's own address again, as goto(await url(), options) does, and throws unless that address is http(s) */
  reload(options?: NavOptions): Promise<void>;
  /** the last 200 to the page's own origin, each as recorded then: call again to see an answer that came later */
  requests(): Promise<Request[]>;
  /** ms; for goto, goBack, goForward, reload, waitForURL and waitForLoadState, where it wins over setDefaultTimeout */
  setDefaultNavigationTimeout(timeout: number): void;
  /** ms */
  setDefaultTimeout(timeout: number): void;
  /** emulates this size (drawn smaller when larger than the pane; under 768 wide the tab also poses as a touch phone); lasts across loads, but the app may clear it when your turn ends; null gives the tab the pane's own size back; prints the size a tab.screenshot() of the new view has */
  setViewportSize(viewportSize: Size | null): Promise<void>;
  /** Returns the page's title. */
  title(): Promise<string>;
  /** the address as the page itself states it (title() is the page's word too); tabs.list() gives the browser's own word for each tab's site: scheme and host, no path */
  url(): Promise<string>;
  /** the page's innerWidth and innerHeight */
  viewportSize(): Promise<Size | null>;
  /** runs JS in the page as evaluate does, again 250 ms after each try, until the result is truthy; resolves to that result, copied by value (true if it cannot be copied, like a function; an element comes as {} or true); code that throws ends the wait; no other call runs during this wait, so await the act that causes the change first, or put a locator's act beside it in Promise.all (the wait then starts after the act); options come third (pass null as arg); polling is ignored */
  waitForFunction<R = unknown, A = unknown>(
    pageFunction: string | ((arg: A) => R | Promise<R>),
    arg?: A,
    options?: TimeoutOptions & { polling?: number | "raf" },
  ): Promise<R>;
  /** "networkidle" means the tab has stopped loading; requests made afterwards are not tracked, so wait for late content with locator.waitFor() */
  waitForLoadState(state?: LoadState, options?: TimeoutOptions): Promise<void>;
  /** looks at the browser's record of this tab's requests four times a second; only a request that starts after this call counts, so start the wait before the act: Promise.all([page.waitForResponse("**\\/api/save*"), button.click()]); only requests to the page's own origin are shown (api.example.com from www.example.com is not), with secrets in the address masked */
  waitForRequest(
    url: TextMatch | ((request: Request) => boolean | Promise<boolean>),
    options?: TimeoutOptions,
  ): Promise<Request>;
  /** as waitForRequest, once the answer has come; a request already under way when the wait starts counts too */
  waitForResponse(
    url: TextMatch | ((response: Response) => boolean | Promise<boolean>),
    options?: TimeoutOptions,
  ): Promise<Response>;
  /** as locator.waitFor, but several matches never throw */
  waitForSelector(
    selector: string,
    options?: TimeoutOptions & { state?: ElementState },
  ): Promise<void>;
  /** fixed pause in ms; only for when the page offers nothing to wait for (prefer locator.waitFor, page.waitForURL, page.waitForResponse); 300 by default, 1,000 at most, then look again */
  waitForTimeout(timeout: number): Promise<void>;
  /** Waits for the main frame to navigate to the given URL. */
  waitForURL(
    url:
      | TextMatch
      | ((url: {
          hash: string;
          href: string;
          origin: string;
          pathname: string;
          search: string;
          searchParams: {
            get(name: string): string | null;
            has(name: string): boolean;
          };
        }) => boolean),
    options?: NavOptions,
  ): Promise<void>;
}
export interface BrowserContext {
  /** Returns all open pages in the context. */
  pages(): Promise<Page[]>;
}
export interface ConsoleMessage {
  /** The text of the console message. */
  text(): string;
  /** log, info, warning, error or debug */
  type(): string;
}
/** only these readers: no headers, post data or resource type */
export interface Request {
  failure(): { errorText: string } | null;
  /** Request's method (GET, POST, etc.) */
  method(): string;
  /** null until it is answered */
  response(): Promise<Response | null>;
  /** URL of the request. */
  url(): string;
}
/** only these readers */
export interface Response {
  /** JSON.parse of text(), so it throws on a body over 10,000 characters */
  json(): Promise<unknown>;
  /** Contains a boolean stating whether the response was successful (status in the range 200-299) or not. */
  ok(): boolean;
  /** Returns the matching Request object. */
  request(): Request;
  /** Contains the status code of the response (e.g., 200 for a success). */
  status(): number;
  /** Contains the status text of the response (e.g. usually an "OK" for a success). */
  statusText(): string;
  /** the first 10,000 characters of the body */
  text(): Promise<string>;
  /** Contains the URL of the response. */
  url(): string;
}
export type Modifier = "Alt" | "Control" | "ControlOrMeta" | "Meta" | "Shift";
export interface Keyboard {
  /** inserts the text in one go, with no key events */
  insertText(text: string): Promise<void>;
  /** a key or combo, e.g. "Control+A" */
  press(key: string): Promise<void>;
  /** as insertText */
  type(text: string): Promise<void>;
}
/** an action, a read or waitFor for "visible" uses the only visible one of several matches and says so; waitFor for "hidden" lasts until none shows; evaluate, screenshot, scroll or drag throws on them */
export interface Locator extends LocatorBuilders {
  /** When the locator points to a list of elements, this returns an array of locators, pointing to their respective elements. */
  all(): Promise<Locator[]>;
  /** Returns an array of node.innerText values for all matching nodes. */
  allInnerTexts(): Promise<string[]>;
  /** Returns an array of node.textContent values for all matching nodes. */
  allTextContents(): Promise<string[]>;
  /** Creates a locator that matches both this locator and the argument locator. */
  and(locator: Locator): Locator;
  /** accessibility tree, as YAML; with no mode the "ai" snapshot: each element you can act on carries [ref=eN], and page.locator("aria-ref=eN") finds it until it leaves the page or the page loads again, and, once you take another snapshot, only while its role and name are as shown; { mode: "default" } is the plain outline without refs */
  ariaSnapshot(options?: TimeoutOptions & SnapshotOptions): Promise<string>;
  /** Calls blur on the element. */
  blur(options?: TimeoutOptions): Promise<void>;
  /** Ensure that checkbox or radio element is checked. */
  check(options?: TimeoutOptions): Promise<void>;
  /** Clear the input field. */
  clear(options?: TimeoutOptions): Promise<void>;
  /** scrolls the element into view first; "the element is outside the viewport" means that scroll did not bring it on screen, so scrolling again will not help: look for the visible control */
  click(
    options?: TimeoutOptions & {
      /** "middle" throws */
      button?: "left" | "right" | "middle";
      /** left takes clickCount 1 to 3, right takes 1 */
      clickCount?: number;
      force?: boolean;
      /** keys held during the click, e.g. ["Shift"] */
      modifiers?: Modifier[];
    },
  ): Promise<void>;
  /** Returns the number of elements matching the locator. */
  count(): Promise<number>;
  /** Double-click an element. */
  dblclick(
    options?: TimeoutOptions & { modifiers?: Modifier[] },
  ): Promise<void>;
  /** as page.dragAndDrop, from this element to the target; timeout is ignored */
  dragTo(target: Locator, options?: TimeoutOptions): Promise<void>;
  /** with the element as first argument */
  evaluate<R = unknown, A = unknown>(
    pageFunction: PageFunction<any, R, A>,
    arg?: A,
  ): Promise<R>;
  /** with the array of all matches */
  evaluateAll<R = unknown, A = unknown>(
    pageFunction: PageFunction<any[], R, A>,
    arg?: A,
  ): Promise<R>;
  /** sets the value in one go, not key by key; after filling an autocomplete box, wait for its list, for example page.getByRole("option").first().waitFor(), before press("Enter"), which otherwise can submit the form */
  fill(value: string, options?: TimeoutOptions): Promise<void>;
  /** narrows the matches; visible: true keeps only the visible ones */
  filter(options: {
    has?: Locator;
    hasNot?: Locator;
    hasNotText?: TextMatch;
    hasText?: TextMatch;
    visible?: boolean;
  }): Locator;
  /** can be a hidden copy, as in a collapsed mobile menu; for an action or a read, leave first() off, or put filter({ visible: true }) before it */
  first(): Locator;
  /** Calls focus on the matching element. */
  focus(options?: TimeoutOptions): Promise<void>;
  /** Returns the matching element's attribute value. */
  getAttribute(name: string): Promise<string | null>;
  /** Hover over the matching element. */
  hover(options?: TimeoutOptions & { modifiers?: Modifier[] }): Promise<void>;
  /** Returns the element.innerHTML. */
  innerHTML(): Promise<string>;
  /** Returns the element.innerText. */
  innerText(): Promise<string>;
  /** Returns the value for the matching <input> or <textarea> or <select> element. */
  inputValue(): Promise<string>;
  /** Returns whether the element is checked. */
  isChecked(): Promise<boolean>;
  /** Returns whether the element is disabled, the opposite of enabled. */
  isDisabled(): Promise<boolean>;
  /** Returns whether the element is editable. */
  isEditable(): Promise<boolean>;
  /** Returns whether the element is enabled. */
  isEnabled(): Promise<boolean>;
  /** Returns whether the element is hidden, the opposite of visible. */
  isHidden(): Promise<boolean>;
  /** Returns whether the element is visible. */
  isVisible(): Promise<boolean>;
  /** Returns locator to the last matching element. */
  last(): Locator;
  /** Returns locator to the n-th matching element. */
  nth(index: number): Locator;
  /** Creates a locator matching all elements that match one or both of the two locators. */
  or(locator: Locator): Locator;
  /** Focuses the matching element and presses a combination of the keys. */
  press(key: string, options?: TimeoutOptions): Promise<void>;
  /** inserts the text in one go, with no key events, and ignores delay; for a key's own handlers use press(key), one key at a time */
  pressSequentially(
    text: string,
    options?: TimeoutOptions & { delay?: number },
  ): Promise<void>;
  /** scrolls the element into view and shows you the part that is on screen; the bytes are empty; scale also takes a number from 0.1 to 1 */
  screenshot(options?: {
    scale?: "css" | "device" | number;
  }): Promise<Uint8Array>;
  /** not needed before click or hover, which scroll the element into view first */
  scrollIntoViewIfNeeded(options?: TimeoutOptions): Promise<void>;
  /** a string is an option's value or its label; resolves to the selected values */
  selectOption(
    values: string | OptionChoice | (string | OptionChoice)[],
    options?: TimeoutOptions,
  ): Promise<string[]>;
  /** This method waits for actionability checks, then focuses the element and selects all its text content. */
  selectText(options?: TimeoutOptions): Promise<void>;
  /** Set the state of a checkbox or a radio element. */
  setChecked(checked: boolean, options?: TimeoutOptions): Promise<void>;
  /** Returns the node.textContent. */
  textContent(): Promise<string | null>;
  /** Ensure that checkbox or radio element is unchecked. */
  uncheck(options?: TimeoutOptions): Promise<void>;
  /** Returns when element specified by locator satisfies the state option. */
  waitFor(options?: TimeoutOptions & { state?: ElementState }): Promise<void>;
}
`,ut="\uFFFC",dt=RegExp(`^(?:${ut}(\\d+)${ut}\\s*)?(?:export )?`);function ft(e){let t=[],n=e.replace(/\/\*\*([\s\S]*?)\*\//g,(e,n)=>{let r=n.split(`
`).map(e=>e.replace(/^\s*\* ?/,"").trim());return t.push(r.filter(e=>e!=="").map(e=>e.replaceAll("*\\/","*/"))),`${ut}${t.length-1}${ut}`}).replace(/\/\*[\s\S]*?\*\/|^[ \t]*\/\/.*(?:\n|$)/gm,""),r="",i=(e,t)=>e===void 0?"":` // ${e.join(`\n${t}// `)}`,a=e=>e.replace(/\s+/g," ").trim().replace(/([(<[]) /g,"$1").replace(/,? ([)>\]])/g,"$1").replace(/(=>|[=:,?]) \| /g,"$1 ").replace(/([(<[])\| /g,"$1"),o=e=>{let n=dt.exec(e)?.[1],i=e.replace(dt,"");if(i.includes("//"))throw Error(`api.d.ts: in "${r}", a "//" comment shares a line with code; give it a line to itself`);return[n===void 0?void 0:t[Number(n)],i]},s=e=>/^(?:declare )?(?:interface|class)\b/.test(e.trimStart().replace(dt,""));function c(e,t){let n=[],r=0,i=0;for(let a=0;a<e.length;a++){let o=e[a];if(o==='"'){if(a=e.indexOf('"',a+1),a===-1)throw Error("api.d.ts: the double quotes do not pair up: there is an odd number of them")}else"({[".includes(o)?r++:")}]".includes(o)&&r--;r===0&&t(o,e.slice(i,a))&&(n.push(e.slice(i,a+1)),i=a+1)}if(r!==0||e.slice(i).trim()!=="")throw Error("api.d.ts: the brackets do not pair up, or the last declaration does not end with ';'");return n}function l(e,t){let n="",r=0,i=0;for(let a=0;a<e.length;a++)e[a]==="{"?(r===0&&(i=a),r++):e[a]==="}"?(r--,r===0&&(n+=u(e.slice(i+1,a),t,!1))):r===0&&(n+=e[a]);return n}function u(e,t,n,a){if(e.trim()==="")return"{}";let s=`${t}  `,u="",d=c(`${e.trim().replace(/;$/,"")};`,e=>e===";").map(e=>{let[t,n]=o(e.slice(0,-1).trim()),i=/^(?:readonly )?([\w$]+)/.exec(n)?.[1]??u;if(i.toLowerCase()<u.toLowerCase())throw Error(`api.d.ts: in "${r}", members must be in alphabetical order, but ${i} is written after ${u}`);return u=i,{doc:t,code:l(n,s)}});if(!n&&d.every(e=>e.doc===void 0&&!e.code.includes(`
`)))return`{ ${d.map(e=>e.code).join("; ")} }`;let f=d.map(e=>`${s}${e.code};${i(e.doc,s)}`);return`{${i(a,s)}\n${f.join(`
`)}\n${t}}`}let d=c(n,(e,t)=>e===";"||e==="}"&&s(t)).map((e,t)=>{let n=t>0&&/^\s*\n\s*\n/.test(e)?`
`:"";r=a(e).replace(dt,"").slice(0,40);let[c,d]=o(a(e));if(/\b(?:export|import)\b/.test(d))throw Error(`api.d.ts: "${r}" cannot be printed: it is an import (declare here what the model should see), or it lacks its closing ';' and runs into the next declaration (only an interface or a class may end without one)`);if(!s(d))return`${n}${l(d,"")}${i(c,"")}`;let f=d.indexOf("{");return`${n}${d.slice(0,f)}${u(d.slice(f+1,-1),"",!0,c)}`}).join(`
`),f=RegExp(`${ut}(\\d+)${ut}`).exec(d);if(f!==null)throw Error(`api.d.ts: the doc comment "${t[Number(f[1])][0]??""}" is not directly above a declaration or a member, so it cannot be shown`);return`${d}\n`}var pt=ft(lt),mt=`browser.tabs.create, browser.tabs.getActive and browser.tabs.get print the tab's ariaSnapshot by themselves. The snapshot shows the page as it is now, with a ref for each element that you can act on. Keep using the same tab variable in later scripts, because getting the tab again prints the whole page again. On any other page you have not seen, for example after goto, use console.log(await tab.page.ariaSnapshot()) first. After an action, call ariaSnapshot to see what has changed.

Use as few scripts as you can. Every script costs about 5 seconds before it starts, however short it is.

Put as much of the task into each script as you can decide now. Chain the steps you already know, check before each step that the page is the one you expect, and print one short line after each step so you can see how far it got.

Do not split work that one script can do:
- Do not send one script for each page, item or field. Loop over the list in one script.
- Do not go back over the same pages for something else. Take everything the task needs from a page while you are on it.
- Do not send a script only to read a page you have just acted on. Read it at the end of the script that acted.

A script is stopped at the time limit in browser_repl's description. If a loop may take longer, check Date.now() in it, end it about 10 seconds before the limit, and go on from there in the next script.

End the script when you must read the page to decide what to do next, and always before a step that cannot be undone, such as submit, pay, send or delete. Enter in a form field can submit the form.

Wait for what you need, not for time.

Do not pause after goto, tabs.create, click, fill, press, check or selectOption. Each waits for its element and, for a few seconds, for a page load it starts, so act again at once.

Do not start a script with a pause. Seconds have already passed since your last one.

When something comes later, wait for that thing:
- something appears: locator.waitFor()
- a loading indicator goes: locator.waitFor({ state: "hidden" })
- the address changes: page.waitForURL()
- a request finishes: page.waitForResponse(), started before the click
- any other condition you can test in the page: page.waitForFunction()
Give a wait only as long as the page can reasonably take. If it runs out, read the page to see why before you wait again.

waitForTimeout is a last resort, for when nothing on the page can tell you it is ready. Use 300ms by default, 1000 at most. Look, and repeat only if it is not ready. Do not call setTimeout.

Some jobs take longer than one script may run, such as a site scan or a report. Start the job in its own tab, carry on with the rest of the task, and read the result from that tab in a later script.

Locators, ariaSnapshot, innerText, textContent, innerHTML and content() do not reach inside an embedded frame. There, use tab.screenshot() and tab.click(x, y). The last four also leave out what is inside a shadow root, which locators and ariaSnapshot do reach when it is open.`,ht="{{api}}",gt=`${mt}

Call browser.show() only when the person asks to see the browser, or before you ask them to do something in it, such as sign in. Then tell them to do it in the Hearth desktop app.

The browser runs on the person's computer, not where your shell runs, so it cannot open files you wrote (file://) or servers you started on localhost.

{{api}}`;if(!gt.includes("{{api}}"))throw Error(`apiText.ts: API_TEXT_TEMPLATE lacks ${ht}`);function _t(e=gt){return r.it(e.includes("{{api}}")?e.trimEnd():gt,{api:pt},"built_in_browser_alt_tool_docs")}var vt=r.$.builtInBrowserAltToolDocs,yt=e=>r.nt(e,vt,"")||void 0;function bt(e){let[n,i]=[["this session's sections",yt(e)],["the sections kept from the last local start",yt(r.tt())]].find(([,e])=>e!==void 0)??["the compiled template",void 0],a=i!==void 0&&!i.includes("{{api}}");return t.lVn.info(`[browser-repl] API text from ${n}${a?`, which lacks ${ht}: using the compiled template`:""}`),_t(i)}function xt(e){if(e===void 0)return 0;let t=0;for(let n=0;n<e.length;n++){let r=e.charCodeAt(n);r<128?t+=1:r<2048?t+=2:r>=55296&&r<56320&&n+1<e.length&&(e.charCodeAt(n+1)&64512)==56320?(t+=4,n++):t+=3}return t}var St=3e6,Ct=e=>{try{return xt(JSON.stringify(e)??"")}catch{return 1/0}},wt=8e3,Tt=200,Et=250,Dt=`${A} is internal to ${t.WK}; call the browser API instead. Nothing from this line on ran.`;async function Ot(e){let n=e.now??Date.now,r=e.endsAt,i=e.program.split(`
`).length,a=e=>e!==void 0&&Number.isInteger(e)&&e>=1&&e<=i?e:void 0,o=[],s=!1,c=!1,l=!1,u=e=>({end:e,leftoverActed:c,closingFailed:l,logs:o,logDropped:s}),d=Math.round(e.limits.budgetMs/1e3),{session:f}=e,p=0,m=0,h,g=e=>{for(let t of e.logs){if(o.length>=Tt||p+t.length>wt){s=!0;break}o.push(t),p+=t.length}s||=e.logDropped},_=async(t,i)=>{let o=t.state==="threw"&&t.error.kind==="deadline",s=[],c=0,l,u=[...t.calls],f=new Set;for(let p of u){let g=i?void 0:a(p.line),_=p.args[0];if(l!==void 0&&_!=="print")continue;let v=p.args.slice(1),y;try{y=p.name==="__browserCall"&&typeof _=="string"&&F(_)&&v.length<=15&&v.every(e=>typeof e=="string"&&e.length<=1e4)?JSON.parse(v.join("")):void 0}catch{y=void 0}if(typeof _!="string"||!F(_)||typeof y!="object"||!y||!("a"in y)){l??={kind:"stopped",text:Dt,line:g};continue}let b=i||t.state!=="blocked";if(i&&_!=="print"){l??={kind:"stopped",text:Dt,line:g};continue}let x=e.kindOf(_,y.a);if(!f.has(p)&&(x==="wait"||x==="look"&&f.size>0)){f.add(p),u.push(p);continue}let S=_==="print";if(m+=1,!S&&e.isAborted?.()===!0){l={kind:"stopped",text:"The person stopped this call.",line:g};continue}if(!S&&(o||n()>=r())){l={kind:"stopped",text:`The call reached its ${d} s limit here.`,line:o?void 0:g};continue}let C=!S&&x==="act"?e.whyNotAct?.():void 0;if(C!==void 0){l={kind:"stopped",text:C,line:g};continue}let w=await e.answer({op:_,payload:y.a,line:g,terminal:b});"stop"in w?l??={kind:"stopped",text:w.stop,line:g}:(c+=Ct(w.value),c>St?l??={kind:"stopped",text:"This step's answers came to more than 3 MB in all, too much to hand back at once; await each call before making the next, or read less at a time.",line:g}:(kt(w.value)&&(h={line:g,text:String(w.value.text)}),s.push({id:p.id,value:{v:w.value??null}})))}return l??s.sort((e,t)=>e.id-t.id)};try{let i=await f.run(e.program),o,s;for(;o===void 0;){g(i);for(let e of i.calls)e.line=s=a(e.line)??s;let c=n()+(i.state==="blocked"?i.wakeInMs??0:0),u=await _(i,!1);for(;Array.isArray(u)&&n()<Math.min(c,r())&&e.isAborted?.()!==!0&&f.ended()===void 0;)await t.Zbn(Math.min(Et,c-n(),r()-n()));if(!Array.isArray(u))o=u;else if(i.state==="threw"&&i.error.kind==="deadline")o={kind:"stopped",text:`The call reached its ${d} s limit here.`,line:void 0};else if(i.state==="done")o={kind:"returned"};else if(i.state==="threw"){let{name:e,message:n}=i.error,r=m===0?i.error.kind:void 0,c=a(i.error.line)??(e==="BrowserError"||e==="TimeoutError"?(h?.text.startsWith(n.slice(0,30))===!0?h.line:void 0)??s:void 0);o=r==="parse"?{kind:"syntax",message:t.mBn(n,300),line:c}:{kind:"threw",name:e,message:n,line:c,hint:r==="redeclaration"||e==="ReferenceError"?q(i.error,te):void 0}}else e.isAborted?.()===!0?o={kind:"stopped",text:"The person stopped this call.",line:void 0}:n()>=r()?o={kind:"stopped",text:`The call reached its ${d} s limit here.`,line:void 0}:i=await f.resume(u);if(o!==void 0&&i.state==="blocked")try{g(await f.cancel())}catch{l=!0}}try{if(l)return u(o);e.programOver?.();let t=await f.run(e.epilogue);for(let e=0;e<12&&t.state==="blocked";e+=1){let e=await _(t,!0);c||=!Array.isArray(e),t=Array.isArray(e)?await f.resume(e):await f.cancel()}t.state==="blocked"?await f.cancel():c||=!Array.isArray(await _(t,!0)),l||=t.state!=="done"}catch{l=!0}return u(o)}catch(t){return t instanceof G?u({kind:"sandbox",text:t.message}):(f.dispose(),e.log.error("[browser-repl] run failed: %s",t instanceof Error?t.name:typeof t),u({kind:"sandbox",text:"The script could not continue because of an internal error in this app, not in the script; running it again may work."}))}}function kt(e){return typeof e=="object"&&!!e&&!Array.isArray(e)&&e.isError===!0}var At=3e3,jt=.5,Mt=`Preview:
`;async function Nt(e){let n=e=>e.content.flatMap(e=>e.type==="text"?[e.text]:[]),r=e=>e==="failed"||e.isError===!0?void 0:e.content.find(e=>e.type==="image"),i=e.now(),a=e.driver.call("computer",{action:"zoom",region:[0,0,1e5,1e5],tabId:e.tabId,scale:jt},{zoomAtDeviceScale:!0,zoomAtCssScale:!0,raisesNoCard:!0},!1).catch(()=>"failed");a.then(t=>{r(t)!==void 0&&e.now()-i<=3e3&&(e.memory.missed=!1)});let o=await t.ynn(Promise.race([a,e.stopped]),e.memory.missed?0:At,void 0);if(o===void 0&&(e.memory.missed||e.log.info("[browser-repl] the wait for the browser's own screenshot timed out: results will not wait for one again until a capture gives a picture in time"),e.memory.missed=!0),o===void 0||o==="cancelled"){e.memory.unanswered+=1,a.then(t=>{--e.memory.unanswered;let r=t==="failed"?[]:n(t).slice(1);r.length>0&&e.memory.late.push(r)});return}if(o==="failed")return;e.note(n(o).slice(1));let s=r(o);return s===void 0?void 0:{block:s,sensitiveMask:o._meta?.sensitiveMask}}var Pt=1e3,Ft=(e,t)=>t+Number((e.charCodeAt(t)&64512)==56320);function It(e,t,n,r){let i=0,a=!1;return e.map(e=>{let o=e.slice(0,Math.max(0,t-i)),s=e.slice(Math.max(0,n-i));return i+=e.length,a||o.length+s.length===e.length?o+s:(a=!0,o+r+s)})}function Lt(e,t,n){if(t<n.length)return e.map(()=>"");let r=e.join(""),i=t-n.length>>1,a=r.slice(0,i).lastIndexOf(`
`)+1,o=i-a>Pt,s=o?O(r,i-1).length:a,c=r.length-i,l=r.indexOf(`
`,c-1)+1||r.length;return It(e,s,l-c>Pt?Ft(r,c):l,o?`\n${n}`:n)}function Rt(e,t){let n=e.join(""),r=t>>1;return n.length<=t?[...e]:It(e,O(n,r).length,Ft(n,n.length-r),"")}var zt=3e3,Bt=1e4,Vt=[0,20,100,100,500],Ht=e=>Vt[Math.min(e,Vt.length-1)],Ut=4e4,Wt=1500,Gt=250,Kt="chrome-error://chromewebdata",qt=4e3,Jt=2e4,Yt=/^ref_\d+$/,Xt=`

(captured at origin `,J=class extends Error{text;errorClass;constructor(e,t){super(e),this.text=e,this.errorClass=t}},Y=class extends Error{text;errorClass;constructor(e,t){super(e),this.text=e,this.errorClass=t}};function Zt(e){return e instanceof Y?e.errorClass==="policy_check_pending":e instanceof J&&(e.errorClass==="page_moved_during_check"||e.errorClass==="page_loading"||e.errorClass==="action_failed"&&e.text.includes("navigated or was closed mid-evaluation"))}var Qt="the page was still loading",$t=e=>e.errorClass==="page_moved_during_check"||e.errorClass==="policy_check_pending"?e.text:Qt,en=(e,t,n)=>new J(`${e}: ${t}${n===void 0?".":`: ${n}`}`,"timeout"),tn=(e,t)=>(typeof e.origin=="string"?[e.origin]:Object.keys(e)).some(e=>e.includes(" redacted]"))?new J("This result was dropped: hiding sensitive text in it also hid which site it came from. Anything this step did to the page still happened. Repeating this will likely fail the same way.","action_failed"):new J(t,"page_moved_during_check"),nn=(e,t)=>new J(`${e} is not supported yet${t===void 0?"":`; ${t}`}`,"input_invalid");function rn(e){if(typeof e.selector=="string"&&/visible|:(near|above|below|left-of|right-of)\(/.test(e.selector))return!0;let n=t.cGn(e.arg)?e.arg:{};switch(e.op){case"ref":return n.pointer!==void 0&&n.pointer!==!1||Array.isArray(n.states)&&n.states.length>0;case"read":return["innerText","ariaSnapshot","boundingBox"].includes(String(n.what));case"allTexts":return n.what==="innerText";case"state":case"waitFor":return n.state==="visible"||n.state==="hidden";case"isVisible":case"isHidden":return!0;default:return!1}}var an=new Set(["count","allTexts","isVisible","isHidden","read","state","waitFor","waitForLoadState","ref"]),on=e=>an.has(e.op)&&t.cGn(e.arg)&&!["innerHTML","getAttribute","inputValue"].includes(String(e.arg.what))&&e.arg.pointer!==!0,sn=new Map([["fill","fill"],["selectOption","fill"],["focus","script"],["selectText","script"]]);function cn({source:e,isFunction:t,argJson:n,target:r},i){let a=t?`(${e})(${i}${n})`:`((v) => (typeof v === "function" ? v(${i}${n}) : v))((${e}))`;return r.kind==="look"?`await Promise.race([${a}, new Promise((r) => setTimeout(r, ${r.withinMs}))]).then((v) => { if (!v) return false; try { const s = JSON.stringify(v); return s === undefined || !JSON.parse(s) ? true : v; } catch (e) { return true; } })`:`await ${a}`}function ln(e){let n=e.lastIndexOf(Xt),r=n===-1?e:e.slice(0,n),i=n===-1?void 0:e.slice(n+22).replace(/\)\s*$/,"");try{let e=JSON.parse(r),n=typeof e=="string"?JSON.parse(e):void 0;return t.cGn(n)&&n.pw===1?{envelope:n,capturedAt:i}:void 0}catch{if(r.includes(" redacted]"))throw new J("Part of this answer was hidden as sensitive, and what is left cannot be read. Anything this step did still happened. Read a smaller part, or return numbers as text.","action_failed");return}}function un(e,t){let n=e.replace(/(^|\+) $/,"$1space").replace(/\bControlOrMeta\b/gi,t?"meta":"ctrl");if(/\s/.test(n))throw nn(`the key "${e.slice(0,40)}"`,"press one key or combination at a time");return n}function dn(e,t){try{return new URL(e,t)}catch{return null}}function X(e,t,n=Jt){if(typeof e!="string")throw new J(`${t} takes a string`,"input_invalid");if(e.length>n)throw new J(`${t} is ${e.length} characters; the limit is ${n}`,"input_invalid");return e}var fn={textContent:{what:"textContent"},innerText:{what:"innerText"},innerHTML:{what:"innerHTML"},inputValue:{what:"inputValue"},getAttribute:{what:"getAttribute",name:!0},boundingBox:{what:"boundingBox"},ariaSnapshot:{what:"ariaSnapshot"}},pn={isEnabled:["enabled",!0],isDisabled:["enabled",!1],isEditable:["editable",!0],isChecked:["checked",!0]},mn=new Set(["count","isVisible","isHidden","allTextContents","allInnerTexts","all","url","title","content","view","modifiers","uploadRef"]),hn=new Set(["waitFor","waitForLoadState","waitForURL","waitForTimeout"]);function Z(e){return Object.hasOwn(fn,e)||Object.hasOwn(pn,e)||mn.has(e)||hn.has(e)}function gn(e){return hn.has(e)}var _n={left:["left_click","double_click","triple_click"],right:["right_click"]},vn={Alt:"alt",Control:"ctrl",Meta:"meta",Shift:"shift"};function yn(e,t){if(e==null)return;if(!Array.isArray(e))throw new J('modifiers: expected a list such as ["Shift"]',"input_invalid");let n=e.map(e=>{let n=e==="ControlOrMeta"?t?"meta":"ctrl":Object.hasOwn(vn,String(e))?vn[String(e)]:void 0;if(n===void 0)throw new J("modifiers: expected Alt, Control, ControlOrMeta, Meta or Shift","input_invalid");return n});return n.length===0?void 0:n.join("+")}var bn=["ai","default","autoexpect","codegen"];function xn(e){if(e==null)return"ai";if(typeof e=="string"&&bn.includes(e))return e;throw new J(`mode: expected one of (${bn.join("|")})`,"input_invalid")}function Sn(e){let{depth:t}=e;if(t!=null&&(typeof t!="number"||!Number.isInteger(t)||t<1))throw new J("depth: expected a whole number, 1 or more","input_invalid");return typeof t=="number"?{depth:t}:{}}var Cn="this tab has never been shown, so it had no size, and the built-in browser could not get it ready just now. Run this again; if it fails the same way, set a size with page.setViewportSize({ width: 1280, height: 800 }), or ask the person to open the built-in browser.",wn="function () { var v = window.visualViewport || { scale: 1, width: innerWidth, height: innerHeight, offsetLeft: 0, offsetTop: 0 }, x = innerWidth - v.width * v.scale, y = innerHeight - v.height * v.scale; return [innerWidth, innerHeight, devicePixelRatio, location.origin, Math.max(1, Math.abs(x) < 2 || Math.abs(y) < 2 || (Math.abs(x - y) < 2 && x > 0 && x < 60) ? v.scale : innerWidth / v.width), v.offsetLeft, v.offsetTop]; }",Tn="find elements with locators (page.getByRole, getByText, locator), read them with textContent, innerText, getAttribute, inputValue, ariaSnapshot or count, and wait with locator.waitFor, page.waitForURL or page.waitForLoadState";function En(e,n,r,i){let a=t.cGn(r)?r:{},o=n===""?"page":`locator(${JSON.stringify(n.slice(0,100))})`,s=typeof a.value=="string"?a.value:a.text,c=typeof s=="string"?`(${s.length} characters)`:typeof a.key=="string"?`(${JSON.stringify(a.key.slice(0,30))})`:typeof a.url=="string"?`(${JSON.stringify(i(a.url).slice(0,100))})`:typeof a.ms=="number"?`(${a.ms})`:typeof a.state=="string"?`(${JSON.stringify(a.state.slice(0,20))})`:"()";return`${o}.${e.slice(0,30)}${c}`}async function Dn(e,n){try{return{value:await On(e,n)}}catch(e){return e instanceof Y?{stop:e.text,errorClass:e.errorClass}:e instanceof J?{failure:{text:e.text,errorClass:e.errorClass}}:{failure:{text:`This operation failed inside ${t.WK} itself (${e instanceof Error?e.name:typeof e}), not in your script; try it another way.`,errorClass:"action_failed"}}}}async function On(e,n){let{platform:r}=e,i=t.cGn(n)?n:{},a=X(i.op,"the operation",40),o=i.selector===void 0?"":X(i.selector,"a selector",qt),s=t.fGn(i.arg)?i.arg:{},c=typeof i.tabId=="string"&&i.tabId.length<=64?i.tabId:void 0,l=c===void 0?{}:{tabId:c},u=`${o===""?"page":"locator"}.${a}`,d=r.helperUnderLock?.(a,o,s),f=r.sparesCodeForm?.(a,o,s)===!0,p=()=>{let t=e.stopReason();if(t!==void 0)throw new Y(t);if(e.timeLeftMs()<=1500)throw new Y("The call reached its time limit here.")},m,h=(n=[s.timeout,i.timeout])=>{if(m!==void 0)return m;let r=n.find(e=>typeof e=="number"&&Number.isFinite(e)&&e>=0)??zt,a=r===0?Ut:r;if(a>Ut)throw new J(`A timeout of ${a} ms is over the longest wait there is here, ${Ut} ms (0 asks for that).`,"input_invalid");let o=Math.max(1,Math.floor(Math.min(a,e.timeLeftMs()-Wt)));return m={until:Date.now()+o,ms:o,out:o<a?`cut short after ${o} ms, when this ${t.WK} call's time was nearly up (the wait asked for ${a} ms)`:`Timeout ${o}ms exceeded`}},g=typeof s.timeout!="number"&&typeof i.timeout!="number",_=()=>{let t=7e3;return!g||e.timeLeftMs()-1500<t?!1:(g=!1,m={...h(),until:Date.now()+t,out:`Timeout ${Bt}ms exceeded (longer than usual, because a loading indicator or a toast covered the element)`},!0)},v=()=>Math.max(1,h().until-Date.now()),y=t=>{h().until=Math.min(t,Date.now()+e.timeLeftMs()-Wt)},b,x=!1,S=e.sites.get(c??""),C=t=>{b=t,e.sites.clear(),e.sites.set(c??"",t??"")},w=()=>{if(x&&!Z(a)&&(b??"")!==S)throw new J(`${u}: a page loaded while this waited, and the tab is not on the site that the script last loaded or read there, so nothing was sent. Wait for the page with page.waitForURL or read it, then try again.`,"page_moved_during_check");S=b??"",x=!0},T=!1,E=0,D=e=>Zt(e)&&(e.errorClass!=="page_moved_during_check"||++E<3),O=async(n,r,i=!1)=>{let{until:o,ms:s,out:l}=h();if(Date.now()>=o){if(!i||T)throw en(u,l,r);T=!0,y(Date.now()+Math.min(s,zt))}if(i&&!Z(a)&&a!=="waitForFunction"&&e.note([`Tab Context:\n- Note: a page loaded during ${u}, so any later try met the page that arrived; check where the tab is`]),i&&(x=!0,await t.ynn(e.driver.settle(c),v(),void 0)),await t.Zbn(Math.min(n,v())),T||=Date.now()>=h().until,e.timeLeftMs()<=1500)throw en(u,l,r)},k=async(t,n,i,o)=>{p();let s=await e.driver.call(t,{...n,...l},t==="javascript_tool"?{...i,scriptOp:a,...Z(a)&&{scriptOnlyLooks:!0}}:i,o),c=s.content.flatMap(e=>e.type==="text"?[e.text]:[]),u=c[0]??"";if(e.note(c.slice(1)),s.isError===!0){let e=U(s);if(t==="javascript_tool"&&e==="js_execution_error")throw new J(u.slice(0,600),"action_failed");let n=r.plainWords(e,u);throw ve(s)?new Y(n,e):new J(n,e??"unclassified")}return u},A=async n=>{let i=typeof n.timeout=="number"&&n.timeout>0,o=typeof n.ref=="string"||n.op==="pressed";!i&&!o&&h(n.op==="pageInfo"?[s.timeout]:[]);let c=!rn(n),l=!1,p=!1,m=typeof n.ref=="string"&&r.pointerFollowsScript?.()===!0?sn.get(n.op):void 0,g;for(let s=0;;){let b=Qt,x=Date.now(),S={...n,...i?{timeout:v()}:{},what:u,...c&&{anySize:c}},w=r.requestScript(S,p,m!==void 0),T=await k("javascript_tool",{action:"javascript_exec",text:w},{fromRepl:!0,...l&&{layOutUndrawnTab:!0},...(Z(a)||n.op==="pressed"||t.UFt(a))&&{pageLookOnly:!0},...on(n)&&{scriptOnlyReads:!0},...t.cGn(n.arg)&&typeof n.arg.value=="string"&&{typedText:n.arg.value},...f&&{sparesCodeForm:w},...m&&{takesPointer:e=>g=e},...d!==void 0&&{fixedHelper:{...d,text:w,lockedText:r.requestScript({...S,arg:{...n.arg,everyBox:!0}},p,m!==void 0)}}}).catch(e=>{if(e instanceof J&&e.text.startsWith("Laying the tab out first failed"))throw new J(`${u}: ${Cn}`,e.errorClass);if(o||!D(e))throw e;b=$t(e)});l=!1;let E=T===void 0?void 0:ln(T);if(E===void 0||o&&E.envelope.needsInstall===!0){if(o)throw new J("The page navigated while this ran. If this act started the load it was carried out; check the page before repeating it.","page_moved_during_check");await O(Ht(s++),b,!0),c=!rn(n),p=!0;continue}let{envelope:A,capturedAt:j}=E;if(i&&(A.needsInstall===!0&&!p||A.needsLayout===!0&&!c)&&y(h().until+Date.now()-x),A.needsLayout===!0&&!c)c=!0,l=!0;else if(A.needsInstall===!0&&!p)p=!0;else{if(j!==void 0&&(typeof A.origin!="string"||r.normalizeOrigin(A.origin)!==j))throw A.origin==="null"||A.origin===Kt?new J(`${r.plainWords("no_page_in_tab","")} If the page navigated while this ran, an act may have been carried out; check before you repeat it.`,"no_page_in_tab"):tn(A,"The page navigated while this ran; nothing was read from the new page, and an act may have been carried out there.");if(C(j),A.ok!==!0){let e=typeof A.name=="string"?A.name:"Error";if(e==="TimeoutError"&&A.coverPasses===!0&&_())continue;let t=String(A.message).slice(0,4e3);throw new J(e==="TimeoutError"?t.replace(/Timeout \d+ms exceeded/,()=>h().out):`${e==="Error"?"":`${e}: `}${t}`,e==="TimeoutError"?"timeout":"action_failed")}return(A.fellBack==="page"||A.fellBack==="role")&&e.note([`Tab Context:\n- Note: this page has no main element, so locator("main") read ${A.fellBack==="page"?"the whole page":"its role=main element"}`]),A.tookVisible===!0&&e.note([`Tab Context:\n- Note: ${u} matched several elements and used the only visible one`]),m&&g?.(m,A.at),A.value??null}}},j=async(e,t)=>{let n=await A({op:"ref",selector:o,arg:{states:e,pointer:t},timeout:v()});if(typeof n!="string"||!Yt.test(n))throw new J("Could not get hold of the element; try the call again.","action_failed");return t===!1&&w(),n},M=async(t,n,r={})=>{let i=await j(n,!1),a=Date.now(),o=await A({op:t,ref:i,arg:r,timeout:0});return await e.driver.settle(c,a),o},N=async(t,n,r=!1)=>{let i=(e,i)=>k("computer",{action:t,ref:e,...n!==void 0&&{modifiers:n}},r?void 0:{aimsAtFirstBox:!0,...d!==void 0&&{fixedHelper:{...d}}},i);if(r)return await i(await j([],!1)),null;for(let n=0,r=0;;n++){let a=await j(t==="hover"?["visible","stable"]:["visible","enabled","stable"],t!=="hover"||"hover"),o=Date.now(),s,l=null,u=!0;try{w(),await i(a,!1)}catch(e){if(u=!(e instanceof J&&e.errorClass==="cdp_timeout"&&Date.now()-o>=3e3),!(e instanceof J)||(e.errorClass==="ref_stale"?++r===3:e.errorClass!=="page_loading"||/double|triple/.test(t)))throw e;s=e}finally{u&&(l=await A({op:"pressed",arg:{},timeout:0}).catch(e=>{if(e instanceof Y&&!Zt(e))throw e;return null}))}if(s?.errorClass==="page_loading")await O(Ht(n),Qt,!0);else if(s!==void 0||typeof l=="string")await O(Ht(n),s?.text??String(l));else return await e.driver.settle(c,o),null}},P=async()=>{for(let e=0;;e++){let t=await j([],!1);try{return await k("computer",{action:"scroll_to",ref:t},{scrollRefViaDom:!0}),null}catch(e){if(!(e instanceof J)||e.errorClass!=="action_failed"||!e.text.startsWith("the element is not rendered"))throw e}await O(Ht(e))}},F=!1,ee=async()=>{let e=await A({op:"state",selector:o,arg:{state:"checked",nullIfGone:F},timeout:v()});if(e===null)throw new J(`${u}: the click was made, but the page then replaced the element, so whether it is now checked is not known. Look at the page before you click again.`,"action_failed");return e===!0},te=async e=>{if(await ee()===e)return null;if(F=!0,await N("left_click"),m=void 0,T=!1,await ee()!==e)throw new J("Clicking the checkbox did not change its state","action_failed");return null},I=async(e,t=!1)=>(e===""?t&&await k("computer",{action:"key",text:"Delete"}):await k("computer",{action:"type",text:e}),null),L=async(e,t=X(s.source,"the page function",Jt),n=s.isFunction===!0,i=JSON.stringify(s.arg??null))=>{let o=a.startsWith("evaluate")&&r.pointerFollowsScript?.()===!0,c,l=r.evaluateScript({source:t,isFunction:n,argJson:i,target:e},o),u=ln(await k("javascript_tool",{action:"javascript_exec",text:l},{fromRepl:!0,...a==="view"&&{pageLookOnly:!0,scriptOnlyReads:!0},...a==="view"&&f&&{sparesCodeForm:l},...o&&{takesPointer:e=>c=e}}));if(u===void 0)throw new J("The page navigated while this ran; its value was lost.","page_moved_during_check");let{envelope:d,capturedAt:p}=u;if(p!==void 0&&(typeof d.origin!="string"||r.normalizeOrigin(d.origin)!==p))throw tn(d,"The page navigated while this ran; its value was dropped, and your code may have run on the new page.");if(C(p),d.ok!==!0)throw new J(`${String(d.name)}: ${String(d.message).slice(0,4e3)}`,"js_execution_error");return c?.("script",d.at),d.value??null},ne=async(...e)=>{h([]);for(let t=0;;t++){try{return await L(...e)}catch(t){if(e[0].kind!=="page"||!Zt(t)||t.errorClass!=="page_loading"&&!(t instanceof Y))throw t}await O(Ht(t),Qt,!0),Z(a)||(await ie(),w())}},R=async(...t)=>{let n=Date.now(),r=await ne(...t);return await e.driver.settle(c,n),r},re=async()=>{let t;for(;;){let n=!1,r;try{n=await L({kind:"look",withinMs:v()})}catch(t){if(!D(t))throw t;r=$t(t),e.note([`Tab Context:\n- Note: the page loaded again during ${u}, so your code may also have run on the new page`])}finally{t!==void 0&&b!==void 0&&b!==t&&e.note([`Tab Context:\n- Note: the tab moved from ${t} to ${b} during ${u}, so your code ran on both and its result may come from the new one`]),t=b??t}if(n)return n;await O(Gt,r,r!==void 0)}},ie=async()=>{let e=await A({op:"pageInfo",selector:"",arg:{},timeout:0});return t.cGn(e)?e:{}};if(Object.hasOwn(fn,a)){let e=fn[a];return A({op:"read",selector:o,arg:{what:e.what,...e.name===!0?{name:X(s.name,"the attribute name",200)}:{},...a==="ariaSnapshot"?{mode:xn(s.mode),...Sn(s)}:{}},timeout:v()})}if(Object.hasOwn(pn,a)){let[e,t]=pn[a];return await A({op:"state",selector:o,arg:{state:e},timeout:v()})===t}switch(a){case"count":case"isVisible":case"isHidden":return A({op:a,selector:o,arg:{},timeout:0});case"allTextContents":case"allInnerTexts":return A({op:"allTexts",selector:o,arg:{what:a==="allInnerTexts"?"innerText":"textContent"},timeout:0});case"all":{let e=await A({op:"count",selector:o,arg:{},timeout:0});return typeof e=="number"?e:0}case"waitFor":{let e=s.state===void 0?"visible":X(s.state,"state",20);if(!["attached","detached","visible","hidden"].includes(e))throw new J("state: expected one of (attached|detached|visible|hidden)","input_invalid");return A({op:"waitFor",selector:o,arg:{state:e,...s.anyMatch===!0&&{anyMatch:!0}},timeout:v()})}case"click":{let e=s.button===void 0?"left":X(s.button,"button",10),t=typeof s.clickCount=="number"?s.clickCount:1,n=Object.hasOwn(_n,e)?_n[e][t-1]:void 0;if(n===void 0)throw nn(`click with button "${e}" and clickCount ${t}`);return N(n,yn(s.modifiers,r.isMac),s.force===!0)}case"dblclick":return N("double_click",yn(s.modifiers,r.isMac));case"hover":return N("hover",yn(s.modifiers,r.isMac));case"modifiers":return yn(s.names,r.isMac)??"";case"scrollIntoViewIfNeeded":return P();case"focus":return M("focus",[]);case"blur":return M("blur",[]);case"selectText":return M("selectText",["visible"]);case"fill":case"clear":{let e=a==="clear"?"":X(s.value,"fill's value");return await M("fill",["visible","enabled","editable"],{value:e})==="needsinput"?I(e,!0):null}case"press":return await M("focus",[]),await k("computer",{action:"key",text:un(X(s.key,"the key",60),r.isMac)}),null;case"pressSequentially":return await M("focus",[]),I(X(s.text,"the text"));case"check":return te(!0);case"uncheck":return te(!1);case"setChecked":return te(s.checked===!0);case"selectOption":return M("selectOption",["visible","enabled"],{options:(Array.isArray(s.values)?s.values:[s.values]).map(e=>{if(typeof e=="string")return{valueOrLabel:X(e,"an option",1e3)};if(!t.cGn(e))throw new J("an option takes a string, or an object with value, label or index","input_invalid");let n={};if(e.value!==void 0&&(n.value=X(e.value,"an option's value",1e3)),e.label!==void 0&&(n.label=X(e.label,"an option's label",1e3)),e.index!==void 0){if(typeof e.index!="number"||!Number.isInteger(e.index)||e.index<0)throw new J("an option's index takes a whole number from 0","input_invalid");n.index=e.index}if(Object.keys(n).length===0)throw new J("an option takes a string, or an object with value, label or index","input_invalid");return n})});case"keyboard.press":return await k("computer",{action:"key",text:un(X(s.key,"the key",60),r.isMac)}),null;case"keyboard.type":case"keyboard.insertText":return I(X(s.text,"the text"));case"goBack":return e.sites.clear(),await k("navigate",{url:"back"},void 0,s.ownWait!==!0),null;case"goForward":return e.sites.clear(),await k("navigate",{url:"forward"},void 0,s.ownWait!==!0),null;case"url":{let{url:e,cut:t}=await ie();if(s.relative===void 0&&(s.forLoad!==!0||t!==!0))return e??"";let n=t!==!0&&typeof e=="string"&&/^https?:/i.test(e)&&(b===void 0||r.normalizeOrigin(e)===b)?dn(X(s.relative,"the address"),e):null;if(n===null||n.origin!==dn(String(e))?.origin)throw new J("page.goto: could not read this address as one on the tab's own site; give the full address, such as https://example.com/a","input_invalid");return n.href}case"title":return(await ie()).title??"";case"content":return A({op:"content",selector:"",arg:{},timeout:0});case"waitForLoadState":{let t=s.state===void 0?"load":X(s.state,"state",20);if(!["load","domcontentloaded","networkidle"].includes(t))throw new J("state: expected one of (load|domcontentloaded|networkidle)","input_invalid");let n=await A({op:"waitForLoadState",selector:"",arg:{state:t},timeout:v()});return t==="networkidle"&&await e.driver.settle(l.tabId),n}case"waitForURL":{let e=t.cGn(s.url)?s.url:{};return A({op:"waitForURL",selector:"",arg:{url:e.kind==="regex"?{kind:"regex",source:X(e.source,"the pattern",2e3),flags:X(e.flags??"","the flags",10)}:{kind:"glob",glob:X(e.glob,"the address pattern",4e3)}},timeout:v()})}case"waitForTimeout":{p();let n=typeof s.ms=="number"&&s.ms>0?s.ms:0,i=Math.max(0,e.timeLeftMs()-Wt),a=Date.now(),o=t.Zbn(Math.min(n,i));if(r.pauses!==void 0&&s.report===!0&&n>=r.pauses.shortestMs&&n<=i)return e.paused(n,await r.pauses.watch({tabId:c,ms:n,slept:o,startedAt:a,stopped:()=>!!e.stopReason()})),null;if(await o,n>i)throw new Y("The call reached its time limit here.");return null}case"view":return ne({kind:"page"},wn,!0,"null");case"uploadRef":return j([],!1);case"evaluate":return R(o===""?{kind:"page"}:{kind:"ref",ref:await j([],!1)});case"evaluateAll":return await A({op:"count",selector:o,arg:{},timeout:0}),w(),R({kind:"all",selector:o});case"waitForFunction":return re();case"evaluateHandle":case"$eval":case"$$eval":throw nn(u,`page.evaluate and locator.evaluate give values, not handles; or ${Tn}`);case"dispatchEvent":throw nn(u,"use click(), press() or fill()");default:throw nn(u)}}var kn={script_error:[[/^(SyntaxError: redeclaration|TypeError: cannot define)/,"name_clash"],[/^ReferenceError: \S+ is not initialized/,"not_initialized"],[/^ReferenceError/,"undefined_name"],[/^BrowserError: (No tab is open|the browser is not open)/,"no_tab"],[/^BrowserError: .* is (not supported|not part of this API|on the tab's page)/,"call_not_offered"],[/^TypeError: .*not a function/,"not_a_function"],[/^TypeError: cannot read property/,"empty_value"],[/^SyntaxError/,"runtime_syntax"]],wait_timeout:[[/exceeded: no element matches/,"no_match"],[/exceeded: element is (not visible|hidden)/,"hidden"],[/exceeded: element is visible/,"still_visible"],[/exceeded: element is not (enabled|editable)/,"disabled"],[/intercepts pointer events|is outside the viewport/,"covered"],[/^TimeoutError: (page\.)?waitForURL/,"address"],[/exceeded: the (document is|page was still loading)/,"load"]],action_failed:[[/^BrowserError: strict mode violation/,"several_matches"],[/names nothing on this page now|not attached to the DOM/,"stale_ref"],[/navigated or was closed mid-evaluation/,"page_changed"],[/^BrowserError: Could not open a new tab/,"tab_limit"],[/^BrowserError: ((Node|Element) is not an? |Not a checkbox|Input of type|Cannot type text|did not find some options)/,"wrong_element"]]};function An(e,t){if(Object.hasOwn(kn,e))return kn[e].find(([e])=>e.test(t))?.[1]??"other"}var jn=e=>e.kind==="text"&&e.page===!0,Mn=e=>e.kind==="text"&&!jn(e),Nn=`[snapshot cut here]
`,Pn=`[pauses cut here]
`,Fn=`[output cut here]
`,In=`[snapshot left out]
`,Ln="[a picture taken here was left out of a failed call's result]",Rn=`(nothing was printed; use console.log to see a value)
`,zn=20;function Q(e,t){return{content:[{type:"text",text:e}],isError:!0,_meta:{errorClass:t}}}function Bn(e,t){return`${e} ${t}${e===1?"":"s"}`}function Vn(e,n){return(e.length>n?`${O(e,n)}\u2026`:e).split(D).map(e=>t.hBn(e)).join(`
`).toWellFormed()}var Hn=new Set(["TypeError","RangeError","ReferenceError","URIError","InternalError","AggregateError"]);function Un(e,t){return e.kind==="stopped"||e.kind==="threw"&&(e.name==="BrowserError"||e.name==="TimeoutError")?t.findLast(t=>t.why!==void 0&&t.line===e.line):void 0}var Wn=new Set(["needs_request_access","needs_site_attestation","page_access_denied","browser_disabled","not_available_here","pane_not_open"]);function Gn(e,t,n){let r=Un(e,t)?.errorClass;return e.kind==="sandbox"||e.kind==="stopped"&&n!=="script_timeout"&&(n!==void 0||r!=="site_not_named")||r==="user_declined"||r==="navigation_denied_or_failed"||e.kind==="threw"&&Wn.has(r)}function Kn(e,t,n){if(e.kind==="stopped"&&n!==void 0)return n;let r=n==="script_timeout"?n:"wait_timeout";if(t?.errorClass!==void 0)return t.errorClass==="timeout"?r:t.errorClass;let i;switch(e.kind){case"threw":i=e.name==="TimeoutError"?r:t===void 0?"script_error":"unclassified";break;case"syntax":i="script_error";break;case"stopped":i=t===void 0?"script_error":"unclassified";break;case"sandbox":i=n??"sandbox_failed"}return i}function qn(e,t,n){if(t!==void 0)return t==="user_declined"?n===t?"stop":"card":e.kind==="syntax"?"syntax":An(t,e.kind==="threw"?`${e.name}: ${e.message}`:"")}var Jn=e=>M-Yn-e,Yn=8,Xn=1e4,Zn=`so that the result fits ${M.toLocaleString("en-US")} characters.`,Qn=`warning: printed output was cut in the middle, ${Zn} The missing lines were printed and their actions still ran. Print less, or one part of the page.`,$n=e=>`warning: an automatic page snapshot was cut in the middle, ${Zn}${e?" None of the script's own lines were cut.":""} To see the rest, print one part of the page.`,er=`warning: the list of pauses was cut in the middle, ${Zn} The missing pauses ran but are not listed.`;function tr(e,t,n){let r=e.map(e=>({kept:e.text.length,cut:e.cut===!0})),i=-t;for(let e of r)i+=e.kept+(e.cut?n:0);for(let e of r.toReversed()){if(i<=0)break;i+=e.cut?0:n,e.cut=!0;let t=Math.min(i,e.kept);e.kept-=t,i-=t}return r}function nr(e,t,n,r){let i=e.filter(jn),a=e=>e.reduce((e,t)=>e+t.length+1,0),o=0,s=t.length;for(let t of e)s+=t.kind==="text"?t.text.length:0,o+=t.kind==="text"&&!jn(t)?t.text.length:0;if(s<=Math.max(0,n)&&!i.some(e=>e.cut))return{fitted:e,pauses:t,warnings:[]};let c=r&&o>0,l=e=>i.length>0?[$n(e)]:[],u=o+t.length>Math.max(0,n-a(l(c)))&&t!==""?[er]:[],d=o>Math.max(0,n-a([...l(c),...u])),f=[...d?[Qn]:[],...l(c&&!d),...u],p=Math.max(0,n-a(f)),m=e.filter(Mn).map(e=>e.text),h=d?Lt(m,p,Fn):m,g=0,_=Math.max(0,p-o-t.length),v=tr(i,_,20),y=0,b=!1,x=e.map(e=>{let t=jn(e)?v[y++]:void 0;if(e.kind!=="text"||t?.cut===!1)return b=!1,_-=t===void 0?0:t.kept,e;if(t===void 0)return b=!1,{kind:"text",text:h[g++]};let[n]=Lt([e.text],t.kept+20,Nn),r=n.length<=20,i=r?b||20>_?"":In:n;return b=r,_-=i.length,{kind:"text",text:i}}),[S]=u.length>0?Lt([t],Math.max(0,p-o),Pn):[t];return{fitted:x,pauses:S,warnings:f}}function rr(e,n){let{end:r}=e,a=[],o=(e,t="at")=>e===void 0?"":`\n    ${t} line ${e}`,s=Un(r,n.actions),c=s?.errorClass==="needs_site_attestation"&&r.kind==="threw"&&s.why?.startsWith(r.message.slice(0,40))?s.why:void 0;switch(r.kind){case"threw":a.push(`Uncaught ${t.mBn(`${r.name}: ${c??r.message}`,2e3)}${o(r.line,Hn.has(r.name)?"on or after":"at")}`),r.hint!==void 0&&a.push(r.hint);break;case"stopped":a.push(`Stopped${r.line===void 0?"":` at line ${r.line}`}: ${t.mBn(r.text,2e3)}`);break;case"syntax":a.push(`SyntaxError: ${r.message}; nothing ran${o(r.line)}`);break;case"sandbox":a.push(t.mBn(r.text,2e3))}let l=Gn(r,n.actions,n.stoppedBy),u=e=>{a.push(`warning: ${e}`)},d=n.actions.filter(e=>e.why!==void 0),f=d.filter(e=>e!==s),p=Kn(r,s,n.stoppedBy),m=qn(r,p,n.stoppedBy);for(let e of f.slice(0,zn))e.retried!==!0&&u(`${e.line===void 0?"":`line ${e.line}: `}${e.text} failed${e.why===void 0||e.why===""?".":`: ${e.why}`}`);let h=f.length-zn;h>0&&u(`${Bn(h,"more action")} failed and ${h===1?"was":"were"} caught.`);let g=n.actions.length-d.length;r.kind!=="returned"&&g>0&&u(`${Bn(g,"action")} ran before the script ended and keep${g===1?"s its effect":" their effects"}.`);let _=a.length;e.logDropped&&u("console output was cut.");let v=n.output.filter(e=>e.kind==="image").length;l&&v>0&&u(`${Bn(v,"picture")} taken but left out, since a failed call's result cannot carry ${v===1?"it":"them"}; take a new screenshot if you need to see the page.`);for(let e of n.notices)u(e.replace(/^(Note|Hint): /,""));for(let[e,t]of a.entries())a[e]=n.asSent(t);let y=n.asSent(e.logs.join(`
`)),b=n.asSent(n.pauses),x=n.output.map(e=>e.kind==="text"?{...e,text:n.asSent(e.text)}:e),S=!l&&r.kind!=="returned"&&v>0?`The script did not finish: ${t.mBn(a[0].split(`
`)[0],200)}\n`:"",C=r.kind==="returned"&&y.trim()===""&&x.every(e=>e.kind==="text"&&e.text.trim()===""),w=(l?v*63:n.apiChars+v*N)+(y===""?0:y.length+1)+S.length+(C?54:0)+a.join(`
`).length+1,T=e=>!l&&(e?.sensitiveMask==="whole"||x.some(e=>e.kind==="image"&&e.sensitiveMask==="whole"))?[`warning: ${i.m("whole").trim()}`]:[],E=t=>nr(x,b,Math.max(S===""?0:Xn,Jn(n.addedLaterChars+w+(t===void 0?0:N+Mt.length)+T(t).reduce((e,t)=>e+t.length+1,0))),r.kind!=="sandbox"&&!e.closingFailed&&!e.leftoverActed),D=E(n.hostShot),O=n.hostShot;if(O!==void 0&&D.warnings.length>0){let e=E(void 0);e.warnings.length===0&&(D=e,O=void 0)}a.push(...T(O)),a.splice(_,0,...D.warnings),D.pauses!==""&&a.unshift(D.pauses.trimEnd());let k=[],A=e=>{e.trim()!==""&&k.push({type:"text",text:`${Vn(e.trimEnd(),2*M)}\n`})},j=[],P=S;for(let e of D.fitted)e.kind==="text"?P+=e.text:l?P+=`${P===""||P.endsWith(`
`)?"":`
`}${Ln}\n`:(A(P),P="",k.push(e.block),j.push(e.sensitiveMask));A(P),A(y),C&&D.warnings.length===0&&k.push({type:"text",text:Rn}),O!==void 0&&(k.push({type:"text",text:Mt},O.block),j.push(O.sensitiveMask)),a.length>0&&k.push({type:"text",text:`${a.join(`
`)}\n`.toWellFormed()});let F=t.zFt(...j);return{content:k,isError:l,_meta:{...p!==void 0&&{errorClass:p},...m!==void 0&&{failReason:m},stepsRun:n.actions.length,stepsFailed:d.length,...F&&{sensitiveMask:F}}}}var ir='The middle button is not available on this computer yet. Use the left button; tab.click(x, y, { modifiers: ["Control"] }) holds a key down during it.',ar="This is the full API, shown once in a session; console.log(browser.help()) prints it again.",or=e=>`${ar}\n\n${e.trimEnd()}\n\nEnd of the API. What the script printed:\n`,sr="The script ended before a whole-page ariaSnapshot that it had started was read, so that page was not printed. browser.tabs.create, getActive and get start one by themselves. If the call had no await, make the call again with await. After create, the new tab is already open, so do not create it again: browser.tabs.list() gives its id, for browser.tabs.get(id). The promise that the call returned will never settle, so do not await it.",cr=600,lr=20,ur=(e,n)=>t.mBn(e.split(`
`)[0],n==="needs_site_attestation"?2*cr:n==="cdp_timeout"||n==="page_access_denied"?cr:200),dr=new Set(["tabs_context","read_console_messages","read_network_requests"]),fr=(e,n)=>typeof e=="string"&&(dr.has(e)||e==="computer"&&t.cGn(n)&&(n.action==="zoom"||n.action==="screenshot")),pr=new Set(["timeout","cdp_timeout","capture_timeout","capture_failed","empty_capture"]),mr="This script ran in a new sandbox: nothing that earlier browser_repl scripts declared exists in it.",hr=new WeakSet,gr=1e3;function _r(e){let n=e===void 0||e.isError===!0?void 0:_e(ge(e));if(!t.cGn(n)||!Array.isArray(n.tabs))return;let r=n.tabs.filter(t.cGn).map(e=>`${JSON.stringify(String(e.tabId))} ${String(e.origin||"no page")}${e.isActive===!0?" (in front)":""}`);return r.length===0?'No tab is open. Open one with let tab = await browser.tabs.create("https://...").':`Get a tab again with let tab = await browser.tabs.get(id). Open tabs: ${r.join(", ")}.`}var vr="The built-in browser is not on screen, so its pages are not being drawn, and some pages pause until they are shown. If this keeps failing, show it with browser.show().",yr=(e,t)=>e==="computer"&&t.action==="left_click"&&t.button==="middle";function br(e,n){let r=[e==="computer"&&n.action==="zoom"&&n.view==="css"?"screenshot":yr(e,n)?"middle_click":typeof n.action=="string"?n.action:e];for(let e of["coordinate","url"]){let i=n[e];if(i!==void 0){let e;try{e=typeof i=="string"?t.BG(i):JSON.stringify(i)}catch{e="(a value that cannot be shown)"}r.push(e);break}}return typeof n.tabId=="string"&&r.push(`(tab ${n.tabId})`),t.mBn(r.join(" "),200)}var xr="The call reached its time limit here.",Sr=32,Cr=200;function wr(e){let n=[];for(let r of e.slice(-1)){let e=r.trim();if(e.startsWith("Tab Context:"))for(let r of e.split(`
`)){let e=/^\s*\u2022 tabId (\S{1,64}): "(.*)" \("[^"]*"\)$/.exec(r);e!==null&&n.push([e[1],t.mBn(e[2],Cr)])}}return n}function Tr(e,t){let n=[];for(let r of e){let e=r.trim();if(e.startsWith("Tab Context:"))for(let r of e.split(`
`))/^- (Note|Viewport|Hint):/.test(r)&&n.push(t.noteWords?.(r.slice(2))??r.slice(2));else/^Tab \S+ (shows a local file and cannot navigate|may be in use by |is no longer open, so )/.test(e)&&n.push(e)}return n}var Er=()=>void 0;function Dr(e,t,n=Date.now,r){let i=t,a=r===void 0,o,s=0,c=()=>!1,l=c,u,d="none",f=0,p=Promise.resolve();return{apiShown:!1,get apiText(){return i},titles:new Map,sites:new Map,hostShot:{late:[],unanswered:0,missed:!1},acquire:async(t,c)=>{if(s=t,l=c,o!==void 0&&o.ended()===void 0)return{session:o,lost:void 0};if(!a){a=!0;try{i=r?.()??i}catch{}}let p=o?.ended()??u;u=p,d=o?.endCause()??d,o?.dispose(),o=void 0;let m=f,h=await e({functionNames:[A],stubs:{},stepTimeoutMs:()=>Math.max(1,s-n()),isAborted:()=>l()}),g=m===f?await h.run(L(i)):void 0;if(m!==f||g?.state!=="done")throw h.dispose(),Error("the library did not load");return u=void 0,o=h,{session:o,lost:p,startedAfter:d}},moveDeadline:e=>{s=e},callOver:()=>{l=c},inTurn:e=>{let t=p.then(e);return p=t.then(Er,Er),t},dispose:e=>{f+=1,o?.dispose(),d=o?.endCause()??(e===void 0?d:"app"),o=void 0,u=e}}}function Or(e){let n=e.now??Date.now,{platform:r,state:i}=e,a=()=>i()==="on",o=!1,s=()=>{let e=i();return o||=e==="off",e==="on"?void 0:e==="off"?`${t.WK} was turned off while the script ran.`:`The app began re-reading its settings while the script ran, so ${t.WK} could not go on. What earlier scripts kept is still there; run the remaining steps in a new call in a few seconds.`},c=e.asSent??(e=>e),{driver:l,keeper:u}=e,d=u.titles,f=e=>{for(let[t,n]of wr(e))d.delete(t),d.set(t,n),d.size>Sr&&d.delete(d.keys().next().value??t)};return async(p,m)=>{o=!1;let h=i(),g=e.keeperGivenUp?.()===!0;if(h==="undecided"&&!g)return Q(`${t.WK} could not run just now: the app is re-reading its settings, which usually takes a few seconds. Nothing was run, and nothing was cleared. Run the same call again in a few seconds; ${e.ifStillUnreadable??"if it keeps saying this, the app cannot reach its settings (it may be offline), and a new session has the individual browser tools instead."}`,"not_available_here");if(h==="off")return u.dispose(),e.onTurnedOff?.(),Q(`${t.WK} has been turned off for this app; nothing was run. ${e.whenTheOthersReturn??"The individual browser tools return in a new session."}`,"not_available_here");let _=p.code;if(typeof _!="string")return Q(`${t.WK} needs a "code" string: the script. Nothing was run.`,"input_invalid");let v=p.description;if(e.descriptionRequired===!0&&(typeof v!="string"||v.trim()===""))return Q(`${t.WK} needs a non-blank "description" string: a few words saying what the script does on the page and to what. Nothing was run. Call ${t.WK} again with the same code and a description. ${ne}`,"input_invalid");let y=()=>m?.aborted===!0||e.isAborted?.()===!0,b=new Promise(e=>{m?.addEventListener("abort",()=>e("cancelled"),{once:!0})});if(y())return Q(`${t.WK} was cancelled before this script's turn came; nothing was run.`,"user_declined");if(g)return Q("The app closed this session's sandbox before this script's turn came: nothing was run, and what earlier scripts declared is cleared. Run it again to start fresh.","sandbox_failed");let x=[],S=[];u.sites.delete("");let C="",T=[],E=()=>T.map(e=>e.kind==="text"?e.text:"").join(""),D=1/0,O={show:!1,hide:!1},k=!1,A=e=>{let n=t.mBn(e,cr);!S.includes(n)&&S.length<lr&&S.push(n)},j,N,P,F=[],te=!1,I=e=>{f(e);for(let t of Tr(e,r))A(t)},L=(e,t)=>{N=e,j=t?j:e},R=()=>void 0,re=new Promise(e=>{R=()=>e("out of time")}),ie=e=>({stop:`${e==="cancelled"?"This call was cancelled":"The call reached its time limit"} while that action was still running; it may yet take effect.`}),ae=async e=>{let i=t.cGn(e.payload)?e.payload:{},a=typeof i.tool=="string"?i.tool:"",o=t.fGn(i.args)?{...i.args}:{},c=Object.keys(i).find(e=>e!=="tool"&&e!=="args"),f=c===void 0?pe(a,o):`"${c}" beside tool and args`;if(f!==void 0)return k=!0,r.log.warn("[browser-repl] refused a tool call"),{stop:`${t.mBn(f,80)} is not something the browser API sends, so this call was refused. Use only the browser object's documented methods (console.log(browser.help()) prints them); if this script did, an earlier script changed the library: run it again.`};let p=s();if(p!==void 0)return{stop:p};let m=a==="tabs_create"?r.newTabs?.siteOf(o.url):void 0;a==="tabs_create"&&delete o.url;let h=br(a,o);if(typeof m=="string"&&l.siteCheck!==void 0){let t=await l.siteCheck(m).catch(()=>"undecided");if(y())return x.push({line:e.line,text:h,why:""}),{stop:"This call was cancelled before the new tab was opened."};if(n()>=D)return{stop:xr};if(t!=="allowed"&&t!=="undecided"){let n=t==="blocked"?"page_access_denied":t==="needs-attestation"?"needs_site_attestation":"needs_request_access",i=r.plainWords(n,r.newTabs?.refusalOf(n,m)??"");return x.push({line:e.line,text:br(a,{...o,url:m}),why:ur(i,n),errorClass:n}),{value:{text:i,isError:!0,errorClass:n}}}}let g=a==="computer"&&o.action==="zoom"&&o.view==="css",_=a==="computer"&&o.look===!0,v=yr(a,o);if(v&&!r.hasMiddleButton)return x.push({line:e.line,text:h,why:ir,errorClass:"not_available_here"}),{value:{text:ir,isError:!0,errorClass:"not_available_here"}};a==="computer"&&(delete o.view,delete o.look,delete o.button);let C=a!=="navigate"||o.settle!==!1,w=a==="navigate"&&o.reload===!0;a==="navigate"&&(delete o.settle,delete o.reload);let E=typeof o.tabId=="string"&&o.tabId!==""?o.tabId:void 0,O=fr(a,o);(a==="navigate"||!O&&a.startsWith("tabs_"))&&u.sites.clear(),O||(P=void 0,a==="tabs_close"&&(j=j===E?void 0:j,N=N===E?void 0:N));let M=F.length,ee=!1,ne=()=>{ee=!0;for(let e of F.splice(M))e()},R=await Promise.race([l.call(a,o,a==="computer"&&O?{zoomAtDeviceScale:o.action==="zoom",zoomAtCssScale:g,shownToHearth:g&&!_&&(e=>ee||te?e():void F.push(e))}:v?{clickWithMiddleButton:!0}:a==="navigate"&&o.url==="about:blank"?{loadsBlankPage:!0}:w?{reloadsPage:!0}:void 0,C&&!O),b,re]);if(R==="cancelled"||R==="out of time")return ne(),x.push({line:e.line,text:h,why:""}),ie(R);let ae=R.content.flatMap(e=>e.type==="text"?[e.text]:[]),z=ae[0]??"";if(R.isError===!0){ne(),I(ae.slice(1));let t=r.plainWords(U(R),z);return x.push({line:e.line,text:h,why:ur(t,U(R)),errorClass:U(R)}),E!==void 0&&U(R)==="site_not_named"&&L(E,O),ve(R)?{stop:t}:{value:{text:t,isError:!0,errorClass:U(R)??"unclassified"}}}let oe=x.at(-1);_&&oe?.errorClass==="needs_screenshot"&&(oe.retried=!0),x.push({line:e.line,text:h});let se=a==="navigate"?r.normalizeOrigin(String(o.url)):null;se!==null&&u.sites.set(E??"",se),E!==void 0&&!ue(a)&&L(E,O);let B=a==="tabs_context"?z.indexOf(`
}`):-1,ce=B===-1?"":z.slice(B+2).trim();if(/\bhidden\b/i.test(ce)&&A(ce),a==="resize_window"){let e=S.filter(e=>!e.startsWith("Viewport: emulating"));S.splice(0,S.length,...e)}I(ae.slice(1));for(let e of R.content)e.type==="image"&&!_&&(T.push({kind:"image",block:e,sensitiveMask:R._meta?.sensitiveMask}),P=g&&(o.scale??1)===1?E:void 0);let V=a==="tabs_create"&&/"tabId":\s*"([^"]+)"/.exec(z);if(V&&await r.tabOpened?.(V[1],()=>y()||n()>=D-1500).catch(()=>void 0),a!=="tabs_context")return{value:{text:a==="tabs_close"?z.replace("`preview_start`","browser.tabs.create(url)"):z,isError:!1}};let le=Object.fromEntries(d);for(let[e,n]of Object.entries(await l.tabTitles?.().catch(()=>void 0)??{}))le[e]=t.mBn(n,Cr);return{value:{text:z,isError:!1,titles:le}}},z=async e=>{let i=t.cGn(e.payload)?e.payload:{},a=t.mBn(En(typeof i.op=="string"?i.op:"",typeof i.selector=="string"?i.selector:"",i.arg,t.BG),200),o=(t,n)=>{x.push({line:e.line,text:a,why:ur(t,n),errorClass:n})};if(e.terminal&&i.op==="ariaSnapshot"&&i.selector==="body")return S.includes(sr)||S.push(sr),{value:null};let c=typeof i.op=="string"?i.op:"";if((!Z(c)||gn(c))&&(P=void 0),c==="waitForURL"&&t.cGn(i.arg)){let{url:e}=i.arg;r.noteAddressAwaited?.(t.cGn(e)?String(e.glob??e.source):"",typeof i.tabId=="string"?i.tabId:void 0)}let d=await Promise.race([Dn({driver:{...l,call:async(e,t,n,r)=>{let i=await l.call(e,t,n,r);return typeof t.tabId!="string"||t.tabId===""||ue(e)||i.isError===!0&&U(i)!=="site_not_named"||L(t.tabId,Z(c)),i}},platform:r,sites:u.sites,note:I,paused:(t,n)=>{if(!y()){let i=r.pauses?.line(e.line,t,n);i!==void 0&&([C]=Rt([`${C}${i}\n`],M))}},timeLeftMs:()=>D-n(),stopReason:()=>s()??(y()?"The person stopped this call.":void 0)},i),b,re]);if(d==="cancelled"||d==="out of time")return o(""),ie(d);if("stop"in d)return o(d.stop,d.errorClass),{stop:d.stop};if("failure"in d)return o(d.failure.text,d.failure.errorClass),{value:{text:d.failure.text,isError:!0,errorClass:d.failure.errorClass}};if(x.push({line:e.line,text:a}),i.print===!0&&i.op==="ariaSnapshot"&&i.selector==="body"){let e=typeof d.value=="string"?d.value:"";if(e!==""){T.push({kind:"text",text:`${e}\n`,page:!0});let t=T.filter(jn);for(let[e,n]of tr(t,M,0).entries())[t[e].text]=Rt([t[e].text],n.kept),t[e].cut=n.cut;for(let e=T.length-1;e>0;--e)[T[e],T[e-1]].every(e=>jn(e)&&!e.text)&&T.splice(e,1)}return{value:{value:e!=="",isError:!1}}}return{value:{value:d.value,isError:!1}}},oe=async e=>{let n=t.cGn(e.payload)?e.payload.want:void 0;if(n!=="show"&&n!=="hide"&&n!=="state")return{stop:"Not an operation."};let i=s();if(i!==void 0)return{stop:i};let a={value:{text:r.plainWords("browser_disabled",""),isError:!0,errorClass:"browser_disabled"}},o=e=>e===void 0?a:{value:{value:e,isError:!1}};if(l.paneShown===void 0||l.showPane===void 0)return a;if(n==="state")return o(await l.paneShown());let c=`browser.${n}()`;if(O[n])return A(`${c}: only the first ${n}() in one ${t.WK} call acts. This one only returned whether the browser is visible.`),o(await l.paneShown());O[n]=!0;let u=await Promise.race([l.showPane(n==="show"),b]);return u==="cancelled"?(x.push({line:e.line,text:c,why:""}),ie(u)):u===void 0?(x.push({line:e.line,text:c,why:r.plainWords("browser_disabled",""),errorClass:"browser_disabled"}),a):(x.push({line:e.line,text:c}),u!==(n==="show")&&S.length<lr&&S.push(n==="show"?`${c}: the side panel does not show the browser. Possible causes: this chat is not open in the desktop app, the side panel shows a page that the person opened, or the panel is still opening; check later with browser.isVisible().`:`${c}: the side panel still shows the browser. It might close later; browser.isVisible() tells whether it has.`),{value:{value:u,isError:!1}})},se=async e=>{switch(e.op){case"tool":return ae(e);case"pw":return z(e);case"pane":return oe(e);case"print":{let t=typeof e.payload=="string"?e.payload:"",n=T.at(-1);n!==void 0&&Mn(n)?n.text+=t:t!==""&&T.push({kind:"text",text:t});let r=T.filter(Mn);for(let[e,t]of Rt(r.map(e=>e.text),M).entries())r[e].text=t,t===""&&T.splice(T.indexOf(r[e]),1);return{value:null}}default:return{stop:"Not an operation."}}};if(xt(_)>2000032)return Q(`Not run: this script is too long to send to the sandbox (${_.length.toLocaleString("en-US")} characters; one line to it holds about ${(w/2).toLocaleString("en-US")} bytes of script).`,"input_invalid");let B=Math.max(1e3,Math.min(e.limits.budgetMs,(e.endBy??1/0)-n()));D=n()+B;let ce,V;try{V=await u.acquire(n()+B,()=>y()&&(ce===void 0||n()-ce>2e3))}catch(e){return u.callOver(),Q(`${t.WK} could not start its sandbox${e instanceof G?`: ${e.message}`:"."} Nothing was run; running it again may work.`,"sandbox_failed")}let le=e.sandboxPerCall!==!0&&!hr.has(V.session);V.lost===void 0?le&&S.push(mr):S.push(`Before this script ran: ${V.lost}`),hr.add(V.session);for(let e of u.hostShot.late.splice(0))I(e);let de=()=>{l.waitsForPerson?.()===!0&&(D=n()+B,u.moveDeadline(D));let e=D-n();e<=0?R():fe=setTimeout(de,Math.min(e,Wt))},fe=l.waitsForPerson&&setTimeout(de,1500),H=await Ot({session:V.session,program:_,epilogue:ee,log:r.log,answer:se,kindOf:(e,n)=>{let{op:r,tool:i,args:a,want:o}=t.cGn(n)?n:{};return e==="pw"&&typeof r=="string"?gn(r)||r==="waitForFunction"?"wait":Z(r)?"look":"act":e==="pane"?o==="state"?"look in order":"act":e!=="tool"||!fr(i,a)?"act":i==="read_network_requests"?"look in order":"look"},limits:{...e.limits,budgetMs:B},endsAt:()=>D,whyNotAct:()=>l.whyNotAct?.(),isAborted:y,programOver:()=>{ce=n()},now:n}).finally(()=>u.callOver()),me=o||i()==="off";if(clearTimeout(fe),H.leftoverActed?(u.dispose("Something an earlier script left behind tried to act after a script had ended, so what scripts had declared was cleared."),S.push("Something an earlier script left behind tried to act after this script ended; it was refused, and what scripts declared is cleared. The next call starts fresh.")):k?(u.dispose("A script made a call the browser API never makes, so what scripts had declared was cleared."),S.push("What scripts declared is cleared, with any change a script made to the library or to a built-in. The next call starts fresh.")):H.closingFailed?(u.dispose("The sandbox failed after a script had ended, so what scripts had declared was cleared."),S.push("The sandbox failed after this script had ended; the result above is the script's own, and what scripts declared is cleared. The next call starts fresh.")):me&&(u.dispose(),S.push(`${t.WK} was turned off while this ran; what scripts declared is cleared.`)),me&&e.onTurnedOff?.(),x.some(e=>pr.has(e.errorClass))&&await l.paneShown?.().catch(()=>void 0)===!1&&S.push(vr),le&&H.end.kind==="threw"&&H.end.name==="ReferenceError"&&!y()&&!me&&a()&&D-n()>gr+1500){let e=_r(await t.ynn(l.call("tabs_context",{},{raisesNoCard:!0},!1).catch(()=>void 0),gr,void 0));e!==void 0&&A(e)}let he=j??N,_e=he!==void 0&&he!==P&&!Gn(H.end,x,void 0)&&e.takesOwnShots()&&!y()&&!me&&a()&&D-n()>4500,W=_e&&u.hostShot.unanswered===0;_e&&!W&&r.log.info("[browser-repl] no screenshot added: an earlier capture has not answered yet");let ye=W&&he!==void 0?await Nt({driver:l,log:r.log,tabId:he,now:n,stopped:b,note:I,memory:u.hostShot}):void 0;S.push(...r.closingNotes());let be=y()?void 0:ye,xe=!u.apiShown&&!y()&&H.end.kind!=="stopped",Se=xe&&!E().includes(u.apiText),K=c(or(u.apiText)),Ce=()=>rr(H,{actions:x,notices:S,pauses:C,output:T,hostShot:be,apiChars:Se?K.length:0,addedLaterChars:r.addedLaterChars??0,asSent:c,stoppedBy:y()?"user_declined":me||!a()?"not_available_here":n()>=D-1500?"script_timeout":void 0}),q=Ce();xe&&!Se&&!ge(q).includes(Vn(c(u.apiText).trimEnd(),1/0))&&(Se=!0,q=Ce());let we=be!==void 0&&q.content.includes(be.block);if(W&&r.log.info("[browser-repl] own screenshot %s",we?"added":"not added"),_e&&(q._meta={...q._meta,resultPictureAdded:we}),V.startedAfter!==void 0&&(q._meta={...q._meta,newSandboxAfter:V.startedAfter}),xe&&q.isError!==!0&&!y()&&(u.apiShown=!0,Se&&q.content.unshift({type:"text",text:K})),q.isError===!0||y()){te=!0;for(let e of F)e()}return q}}var kr={isUnderTest:!1,sdkLanguage:"javascript",frameSeq:0,testIdAttributeName:"data-testid",stableRafCount:1,browserName:"chromium",shouldPrependErrorPrefix:!1,isUtilityWorld:!1,customEngines:[]},Ar=h(`
(function(injected){"use strict";const w=injected.window;const doc=injected.document;const{closest,matches}=doc.createElement("p");const DELAYS=[0,20,100,100,500];const BLOCKED="[value redacted]";const FRAME_VISIBLE=true;const now=()=>w.performance.now();const sleep=(ms)=>new Promise((r)=>w.setTimeout(r,ms));class PwError extends Error{constructor(name,message){super(message);this.pwName=name;}}const MARK=Symbol.for("hearth.sensitiveField");function isSensitive(el){if(!el||!el.getAttribute)return false;if(el[MARK])return true;const type=(el.getAttribute("type")||"").toLowerCase();if(type==="password"||type==="hidden")return true;const ac=(el.getAttribute("autocomplete")||"").toLowerCase();return["current-password","new-password","one-time-code","cc-number","cc-csc","cc-exp","cc-exp-month","cc-exp-year"].some((k)=>ac.indexOf(k)!==-1);}function maskedCopy(el){const copy=doc.implementation.createHTMLDocument("").importNode(el,true);const fieldsOf=(root)=>[root].concat(Array.from(root.querySelectorAll?root.querySelectorAll("input, textarea, select"):[]));const from=fieldsOf(el),fields=fieldsOf(copy);for(let i=0;i<fields.length;i++){const f=fields[i];if(!isSensitive(f)&&!(from[i]&&from[i][MARK]))continue;const tag=String(f.tagName).toUpperCase();for(const a of VALUE_ATTRS)if(f.hasAttribute&&f.hasAttribute(a))f.setAttribute(a,BLOCKED);if(tag==="TEXTAREA")f.textContent=BLOCKED;if(tag==="SELECT")f.textContent="";}return copy;}function inSensitiveSelect(el){const within=el&&el.closest?closest.call(el,"select"):null;return within!==null&&within!==el&&isSensitive(within);}function textOf(el,what){if(inSensitiveSelect(el))return BLOCKED;const tag=String(el.tagName).toUpperCase();const held=(tag==="TEXTAREA"||tag==="SELECT"?[el]:[]).concat(Array.from(el.querySelectorAll?el.querySelectorAll("textarea, select"):[])).filter((a)=>isSensitive(a));if(held.length===0)return what==="innerText"?el.innerText:el.textContent;if(what==="innerText"&&held[0]!==el&&el.getClientRects().length!==0&&held.every((h)=>String(h.tagName).toUpperCase()==="SELECT"&&h.getRootNode().activeElement!==h)){const was=held.map((h)=>[h,h.hasAttribute("style"),h.style.getPropertyValue("display"),h.style.getPropertyPriority("display")]);try{for(const h of held)h.style.setProperty("display","none","important");return el.innerText;}finally{for(const[h,hadStyle,value,priority]of was){try{if(value)h.style.setProperty("display",value,priority);else h.style.removeProperty("display");if(!hadStyle&&h.hasAttribute("style"))h.removeAttribute("style");}catch(e){}}}}return maskedCopy(el).textContent;}const previewNode=injected.previewNode.bind(injected);injected.previewNode=(node)=>{const ofSensitiveSelect=node&&node.nodeType===1&&inSensitiveSelect(node);if(node&&node.nodeType===1&&(isSensitive(node)||ofSensitiveSelect)){const copy=node.cloneNode(false);for(const a of VALUE_ATTRS)if(copy.hasAttribute(a))copy.setAttribute(a,BLOCKED);if(ofSensitiveSelect)for(const a of LABEL_ATTRS.concat("selected"))copy.removeAttribute(a);return previewNode(copy);}return previewNode(node);};const expectHitTarget=injected.expectHitTarget.bind(injected);injected.expectHitTarget=(point,el)=>{const r=expectHitTarget(point,el);if(r==="done"||!el.isConnected||!matches.call(el,"input[type=checkbox i],input[type=radio i]"))return r;const hit=el.getRootNode().elementFromPoint(point.x,point.y);const taker=hit&&!hit.shadowRoot&&closest.call(hit,"label,a,button,input,select,textarea,details,iframe,embed,object,audio,video,[onclick],[tabindex],[role=button],[role=link],[role=checkbox],[role=switch],[role=tab],[role=menuitem],[role=option]");return taker&&Array.from(el.labels).indexOf(taker)!==-1?"done":r;};function describe(selector){try{return injected.utils.asLocator("javascript",selector);}catch(e){return"locator("+JSON.stringify(selector)+")";}}const STALE_REF=/^aria-ref=\\w+$/;const AI_SNAPSHOT="await page.ariaSnapshot()";const staleRef=(selector)=>selector.slice(9)+" names nothing on this page now: the element is gone or has changed, or the page loaded again. Take a new snapshot with "+AI_SNAPSHOT+" and use its refs.";const maskedError=(first,query)=>{try{masked(query);}catch(e){if(e)return e;}const name=String((first&&first.name)||"");return new PwError(/^[A-Za-z]{1,40}Error$/.test(name)?name:"Error","the query failed and then succeeded when run again, so the page changed in between; try again");};const all=(selector)=>{const parsed=injected.parseSelector(selector);try{return injected.querySelectorAll(parsed,doc);}catch(e){throw maskedError(e,()=>injected.querySelectorAll(parsed,doc));}};const severalMatch=(parsed,els)=>{const shown=els.filter((el)=>injected.utils.isElementVisible(el)).length;const e=masked(()=>injected.strictModeViolationError(parsed,els));const said=shown===0?", none visible":shown===els.length?", all visible":", "+shown+" visible ("+(shown===1?"use .filter({ visible: true })":".filter({ visible: true }) keeps those "+shown)+")";const text=String(e.message),end=text.indexOf("\\n");const head=end===-1?text:text.slice(0,end);if(/ elements:$/.test(head))e.message=head.slice(0,-1)+said+":"+text.slice(head.length);return e;};const takesVisible=(q)=>!/^locator\\.(evaluate|scrollIntoViewIfNeeded|boundingBox|uploadRef)$/.test(q.what);function onlyVisible(q,parsed,els){const shown=q&&w.innerWidth>0&&w.innerHeight>0?els.filter((el)=>injected.utils.isElementVisible(el)):[];if(shown.length!==1)throw severalMatch(parsed,els);const el=shown[0];Object.defineProperty(q,"tookVisible",{value:true,configurable:true});return el;}const one=(selector,q)=>{const parsed=injected.parseSelector(selector);try{return injected.querySelector(parsed,doc,true);}catch(e){if(!/^strict mode violation/.test(String(e&&e.message)))throw maskedError(e,()=>injected.querySelector(parsed,doc,true));return onlyVisible(q,parsed,injected.querySelectorAll(parsed,doc));}};async function until(q,attempt){if(!Object.prototype.hasOwnProperty.call(q,"deadline"))Object.defineProperty(q,"deadline",{value:now()+q.timeout});const deadline=q.deadline;let last="";for(let i=0;;i++){const r=await attempt((note)=>{last=note;});if(r!==undefined)return r;const wait=DELAYS[Math.min(i,DELAYS.length-1)];if(now()+wait>=deadline){if(typeof last==="function")last=last();throw new PwError("TimeoutError",q.what+": Timeout "+q.timeout+"ms exceeded"+(last?": "+last:".")+(q.selector?"\\n  waiting for "+describe(q.selector):""));}await sleep(wait);}}async function isStable(el){const a=el.getBoundingClientRect();await sleep(32);if(!el.isConnected)return"error:notconnected";const b=el.getBoundingClientRect();return a.x===b.x&&a.y===b.y&&a.width===b.width&&a.height===b.height;}const FIRST=" >> nth=0";function visibleTwins(selector){if(selector.slice(-FIRST.length)!==FIRST)return"";let n=0;try{n=all(selector.slice(0,-FIRST.length)).filter((e)=>injected.utils.isElementVisible(e)).length;}catch(e){return"";}return n?"; "+n+" other match"+(n===1?" is":"es are")+" visible: put .filter({ visible: true }) before taking the first":"";}const isMain=(selector)=>selector==="main"||selector==="css=main";const LANDMARK_ROLES=["main","banner","navigation","complementary","contentinfo","search","region","form","article"];function insteadOfMain(){const seen=[];for(const el of doc.querySelectorAll("header,nav,aside,footer,search,article,"+LANDMARK_ROLES.map((r)=>"[role="+r+"]").join(","))){const role=String(el.getAttribute("role")||"").toLowerCase();const name=LANDMARK_ROLES.indexOf(role)!==-1?"[role="+role+"]":String(el.localName);if(seen.indexOf(name)===-1&&seen.length<6)seen.push(name);}return"; this page has no main element"+(seen.length?" (it has: "+seen.join(", ")+")":"");}const nameOf=(el)=>(inSensitiveSelect(el)?BLOCKED:injected.utils.getElementAccessibleNameText(el,false));const NAMED_ROLES=["button","link","tab","menuitem","checkbox","radio","option","textbox","combobox","heading"];function nearMisses(selector){const parts=injected.parseSelector(selector).parts;while(parts.length>1&&/^(nth|visible)$/.test(parts[parts.length-1].name))parts.pop();const last=parts.pop(),giveUpAt=now()+200;const find=(s)=>injected.querySelectorAll({parts:parts.concat(injected.parseSelector(s).parts)},doc);const words=String(last.body).toLowerCase().match(/[\\p{L}\\p{N}]{3,}/gu)||[];const named=(intro,els)=>{const names=Array.from(new Set(els.slice(0,300).map(nameOf).filter((n)=>n&&(n.length<=30||!/\\p{Nd}{3}/u.test(n)))));const near=(n)=>words.some((word)=>n.toLowerCase().includes(word));let said="";for(const n of names.filter(near).concat(names.filter((n)=>!near(n))).slice(0,5)){const next=said+(said?", ":"")+JSON.stringify(n.length>30?n.slice(0,29)+"\u2026":n);if(next.length>100)break;said=next;}return said?"; "+intro+" "+said:"";};if(last.name==="internal:label")return named("fields here are named",find("input,textarea,select >> visible=true"));const role=last.name==="internal:role"&&/^([a-z]+).*?(\\[name=.*?)(\\[pressed=\\w+\\])?$/s.exec(last.body);if(!role)return"";words.splice(0,words.indexOf("name")+1);const others=NAMED_ROLES.filter((r)=>r!==role[1]&&now()<giveUpAt&&find("internal:role="+r+role[2]).length!==0);return others.length?"; an element with that name has the role "+others.join(" or "):named("elements with that role are named",find("internal:role="+role[1]));}const insteadOf=(selector)=>{try{return isMain(selector)?insteadOfMain():masked(()=>nearMisses(selector));}catch(e){return"";}};const noMatchYet=()=>"no element matches yet"+(doc.readyState==="loading"?"; the page is still loading":"");const rootForBody=(q)=>(q.selector==="body"&&q.arg.what==="ariaSnapshot"&&doc.readyState!=="loading"?doc.documentElement:null);function ready(q,states){return until(q,async(note)=>{delete q.tookVisible;const el=one(q.selector,takesVisible(q)?q:undefined)||rootForBody(q);if(!el&&STALE_REF.test(q.selector))throw new PwError("Error",staleRef(q.selector));if(!el){note(()=>noMatchYet()+insteadOf(q.selector));return undefined;}const rest=states.filter((s)=>s!=="stable");const r=rest.length?await injected.checkElementStates(el,rest,FRAME_VISIBLE):undefined;if(r==="error:notconnected"){note("element was detached");return undefined;}if(r&&r.missingState){note("element is not "+r.missingState+(r.missingState==="visible"?visibleTwins(q.selector):""));return undefined;}if(states.length!==rest.length){const s=await isStable(el);if(s!==true){note(s===false?"element is not stable":"element was detached");return undefined;}}return el;});}function mint(el){if(!w.__hearthElementMap)w.__hearthElementMap={};if(!w.__hearthElementReverseMap)w.__hearthElementReverseMap=new WeakMap();if(!w.__hearthRefCounter)w.__hearthRefCounter=0;let ref=w.__hearthElementReverseMap.get(el);const held=ref&&w.__hearthElementMap[ref];if(!held||typeof held.deref!=="function"||held.deref()!==el){ref="ref_"+ ++w.__hearthRefCounter;w.__hearthElementMap[ref]=new WeakRef(el);w.__hearthElementReverseMap.set(el,ref);}return ref;}let watching;function watchPress(el,kind){if(watching)watching.stop();const made=injected.setupHitTargetInterceptor(el,kind,undefined,false);if(!made||typeof made.stop!=="function"){watching=undefined;return;}const mine=(watching=made);w.setTimeout(()=>{if(watching===mine){mine.stop();watching=undefined;}},3000);}const pressBox= __PRESS_BOX__;const coveredBy=(el,q)=>coveredAt(el,pressBox(el,false),q)&&coveredAt(el,pressBox(el,true),q);const LOADING="progress,[role=progressbar],[aria-busy=true],[class*=loading i],[class*=spinner i],[class*=skeleton i],[class*=loader i]:not([class*=uploader i],[class*=downloader i])";const NOTICE="[role=status],[class*=toast i],[class*=snackbar i]";function passes(hit,el){const around=new Set();for(let n=el;n&&!around.has(n);n=n.parentElement||(n.parentNode instanceof w.ShadowRoot&&n.parentNode.host))around.add(n);if(!hit||around.has(hit))return false;const marked=closest.call(hit,LOADING+","+NOTICE);if(marked&&!around.has(marked))return true;return Array.from(hit.querySelectorAll(LOADING)).some((n)=>injected.utils.isElementVisible(n));}function coveredAt(el,r,q){delete q.coverPasses;const vw=r.vw,vh=r.vh;if(!(r.right>0&&r.left<=vw-1&&r.bottom>0&&r.top<=vh-1)){const noSize=vw>0&&vh>0?"":": no size; call page.setViewportSize()";return"the element is outside the viewport after scrolling to it (box "+Math.round(r.width)+"x"+Math.round(r.height)+" at x="+Math.round(r.x)+", y="+Math.round(r.y)+"; viewport "+vw+"x"+vh+noSize+")";}const x=Math.round(Math.max(0,Math.min(r.x+r.width/ 2,vw-1)));const y=Math.round(Math.max(0,Math.min(r.y+r.height/ 2,vh-1)));const hit=injected.expectHitTarget({x,y},el);if(hit!=="done"&&passes(el.getRootNode().elementFromPoint(x,y),el))Object.defineProperty(q,"coverPasses",{value:true,configurable:true});return hit==="done"?undefined:((hit&&hit.hitTargetDescription)||"another element")+" intercepts pointer events";}const VALUE_ATTRS=["value","aria-valuenow","aria-valuetext"];const LABEL_ATTRS=["label","aria-label","aria-description","title","alt","aria-selected"];const OPTION_ATTRS=VALUE_ATTRS.concat(LABEL_ATTRS);const NO_TEXT=[["firstChild",null],["textContent",""]];const holdsText=(f)=>String(f.tagName).toUpperCase()==="TEXTAREA"||(String(f.tagName).toUpperCase()==="INPUT"&&["button","submit","reset","image","checkbox","radio","file"].indexOf(f.type)===-1);function masked(fn,everyBox){const fields=injected.querySelectorAll(injected.parseSelector("input,textarea,select"),doc).filter((f)=>isSensitive(f)||(everyBox===true&&holdsText(f)));const boxes=fields.length?injected.querySelectorAll(injected.parseSelector("[role*=textbox i],[role*=searchbox i]"),doc):[];const undo=[];const answer=(node,name,value)=>{const had=Object.getOwnPropertyDescriptor(node,name);try{Object.defineProperty(node,name,{get:()=>value,set:()=>{},configurable:true});}catch(e){return false;}undo.push(()=>{if(had)Object.defineProperty(node,name,had);else delete node[name];});return true;};const leaveOut=(node)=>{const hadHidden=node.getAttribute("aria-hidden"),hadStyle=node.hasAttribute("style");const was=[node.style.getPropertyValue("display"),node.style.getPropertyPriority("display")];node.setAttribute("aria-hidden","true");node.style.setProperty("display","none","important");undo.push(()=>{if(hadHidden===null)node.removeAttribute("aria-hidden");else node.setAttribute("aria-hidden",hadHidden);if(was[0])node.style.setProperty("display",was[0],was[1]);else node.style.removeProperty("display");if(!hadStyle&&node.hasAttribute("style"))node.removeAttribute("style");});};try{for(const f of fields){const tag=String(f.tagName).toUpperCase(),real=f.getAttribute;let ok=answer(f,"value",BLOCKED);ok=answer(f,"getAttribute",function(name){return VALUE_ATTRS.indexOf(String(name).toLowerCase())===-1?real.call(f,name):BLOCKED;})&&ok;if(tag==="TEXTAREA"||tag==="SELECT")for(const[name,value]of NO_TEXT)ok=answer(f,name,value)&&ok;if(tag==="TEXTAREA"||tag==="SELECT")for(const box of boxes)if(box!==f&&w.Node.prototype.contains.call(box,f))ok=answer(box,"textContent",BLOCKED)&&ok;if(tag==="SELECT"){ok=answer(f,"selectedOptions",[])&&ok;for(const o of Array.from(f.querySelectorAll("*"))){const own=o.getAttribute;ok=answer(o,"selected",false)&&ok;for(const[name,value]of NO_TEXT)ok=answer(o,name,value)&&ok;ok=answer(o,"getAttribute",(name)=>{const value=own.call(o,name);return value!==null&&OPTION_ATTRS.indexOf(String(name).toLowerCase())!==-1?"":value;})&&ok;}}if(!ok)leaveOut(f);}return fn();}finally{for(const u of undo.reverse()){try{u();}catch(e){}}}}const refOwners=new Map();let latestRefs=new Set();let everyBoxNow=false;const stillAsShown=(el,shown)=>shown.role==="iframe"||masked(()=>(injected.utils.getAriaRole(el)||"generic")===shown.role&&injected.utils.normalizeWhiteSpace(injected.utils.getElementAccessibleNameText(el,false))===shown.name,shown.everyBox||everyBoxNow);const everyRef={info:{get(ref){const shown=refOwners.get(ref),el=shown&&shown.element.deref();return el&&el._ariaRef&&el._ariaRef.ref===ref&&(latestRefs.has(ref)||stillAsShown(el,shown))?{element:el}:undefined;}}};function snapshot(el,arg){if(inSensitiveSelect(el))return BLOCKED;const options=arg.mode&&arg.mode!=="default"?{mode:arg.mode}:{};if(arg.depth!==undefined)options.depth=arg.depth;const text=masked(()=>injected.ariaSnapshot(el,options),arg.everyBox);const{info}=injected._lastAriaSnapshotForQuery;latestRefs=new Set(info.keys());for(const[ref,{element}]of info)if(!refOwners.has(ref))refOwners.set(ref,{element:new WeakRef(element),role:element._ariaRef.role,name:element._ariaRef.name,everyBox:arg.everyBox});injected._lastAriaSnapshotForQuery=everyRef;return text;}function read(el,what,name,arg){switch(what){case"innerText":if(el.namespaceURI!=="http://www.w3.org/1999/xhtml")throw new PwError("Error","Node is not an HTMLElement");return textOf(el,"innerText");case"textContent":return textOf(el,"textContent");case"innerHTML":return inSensitiveSelect(el)?BLOCKED:maskedCopy(el).innerHTML;case"getAttribute":if(VALUE_ATTRS.indexOf(String(name).toLowerCase())!==-1&&isSensitive(el))return BLOCKED;if(inSensitiveSelect(el)&&["selected","aria-selected"].indexOf(String(name).toLowerCase())!==-1)return BLOCKED;if(inSensitiveSelect(el)&&OPTION_ATTRS.indexOf(String(name).toLowerCase())!==-1)return el.hasAttribute(String(name))?BLOCKED:null;return el.getAttribute(String(name));case"inputValue":{const e=injected.retarget(el,"follow-label");if(!e||(e.nodeName!=="INPUT"&&e.nodeName!=="TEXTAREA"&&e.nodeName!=="SELECT")){throw new PwError("Error","Node is not an <input>, <textarea> or <select> element");}return isSensitive(e)?BLOCKED:e.value;}case"boundingBox":{const r=el.getBoundingClientRect();return r.width||r.height||el.getClientRects().length?{x:r.x,y:r.y,width:r.width,height:r.height}:null;}case"ariaSnapshot":return snapshot(el,arg);default:throw new PwError("Error","unknown read "+what);}}function urlMatches(url,m){if(m.kind==="regex")return new RegExp(m.source,m.flags).test(url);try{if(new w.URL(m.glob).href===url)return true;}catch(e){}let re="^";let inGroup=false;for(let i=0;i<m.glob.length;i++){const c=m.glob[i];if(c==="\\\\"&&i+1<m.glob.length){re+="\\\\"+m.glob[++i];continue;}if(c==="*"){const stars=m.glob[i+1]==="*";if(stars)i++;re+=stars?".*":"[^/]*";continue;}if(c==="?"){re+=".";continue;}if(c==="{"){inGroup=true;re+="(";continue;}if(c==="}"){inGroup=false;re+=")";continue;}if(c===","&&inGroup){re+="|";continue;}re+=/[\\\\^$.+()|\\[\\]]/.test(c)?"\\\\"+c:c;}return new RegExp(re+"$").test(url);}const FRAMES=["IFRAME","FRAME","OBJECT","EMBED"];function held(ref){const entry=w.__hearthElementMap&&w.__hearthElementMap[ref];const el=entry&&typeof entry.deref==="function"?entry.deref():undefined;if(!el||!el.isConnected)throw new PwError("Error","Element is not attached to the DOM");return el;}async function still(el,states){const r=await injected.checkElementStates(el,states,FRAME_VISIBLE);if(r==="error:notconnected")throw new PwError("Error","Element is not attached to the DOM");if(r&&r.missingState)throw new PwError("Error","Element is not "+r.missingState);}function refuseParentLoop(el){const seen=new Set();for(let n=el;n&&n.isContentEditable;n=n.parentElement){if(seen.has(n))throw new PwError("Error","this page hides the parent of the editable element, so its text can't be selected");seen.add(n);}}const SET_FORMS={date:"yyyy-mm-dd",time:"hh:mm, 24-hour","datetime-local":"yyyy-mm-ddThh:mm",month:"yyyy-mm",week:"yyyy-Www",color:"#rrggbb",range:"a number that its min, max and step allow"};function setValue(input,type,value){const set=Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,"value").set;const was=input.value,want=(type==="color"?value.toLowerCase():value).trim();input.focus();set.call(input,want);if(input.value!==want){set.call(input,was);throw new PwError("Error","Malformed value: a "+type+" field takes "+SET_FORMS[type]);}input.dispatchEvent(new w.Event("input",{bubbles:true,composed:true}));input.dispatchEvent(new w.Event("change",{bubbles:true}));return"done";}const OPS={count:(q)=>all(q.selector).length,allTexts:(q)=>all(q.selector).map((e)=>textOf(e,q.arg.what==="innerText"?"innerText":"textContent")||""),isVisible:(q)=>{const el=one(q.selector,q);return!!el&&injected.elementState(el,"visible",FRAME_VISIBLE).matches;},isHidden:(q)=>{const el=one(q.selector,q);return!el||!injected.elementState(el,"visible",FRAME_VISIBLE).matches;},async read(q){let el;try{el=await ready(q,[]);}catch(e){const falls=isMain(q.selector)&&(q.arg.what==="ariaSnapshot"||q.arg.what==="innerText")&&e&&e.pwName==="TimeoutError"&&all(q.selector).length===0;if(!falls)throw e;el=doc.querySelector("[role=main]");Object.defineProperty(q,"fellBack",{value:el?"role":"page",configurable:true});if(!el)el=doc.body||(doc.readyState==="loading"?null:doc.documentElement);if(!el)throw e;}return read(el,q.arg.what,q.arg.name,q.arg);},async state(q){if(q.arg.nullIfGone&&STALE_REF.test(q.selector)&&!one(q.selector))return null;const s=injected.elementState(await ready(q,[]),q.arg.state,FRAME_VISIBLE);if(s.received==="error:notconnected")throw new PwError("Error","Element is not attached to the DOM");return s.matches;},waitFor(q){const state=q.arg.state;return until(q,async(note)=>{let els=all(q.selector);if(state==="hidden"||q.arg.anyMatch===true)els=[els.find((e)=>injected.utils.isElementVisible(e))||els[0]];else if(els.length>1)els=[onlyVisible(state==="visible"?q:undefined,injected.parseSelector(q.selector),els)];const visible=els[0]?injected.utils.isElementVisible(els[0]):false;note(els[0]?"element is "+(visible?"visible":"hidden"+(state==="visible"?visibleTwins(q.selector):"")):()=>noMatchYet()+insteadOf(q.selector));const done=state==="attached"?!!els[0]:state==="detached"?!els[0]:state==="visible"?visible:!visible;return done?null:undefined;});},async ref(q){const el=await ready(q,q.arg.states||[]);if(q.what==="locator.uploadRef"&&!(String(el.tagName).toUpperCase()==="INPUT"&&el.type==="file"))throw new PwError("Error","locator.uploadRef: this element is not a file input. Call uploadRef on the page's <input type=\\"file\\">, which may be hidden: tab.page.locator('input[type=file]').uploadRef()");if(q.arg.asShown===true){const shown=refOwners.get(q.selector.slice(9));if(!shown||!stillAsShown(el,shown))throw new PwError("Error",staleRef(q.selector));}if(!q.arg.pointer)return mint(el);return until(q,async(note)=>{if(!el.isConnected)throw new PwError("Error","Element is not attached to the DOM");const cover=coveredBy(el,q);if(cover!==undefined){note(cover);return undefined;}if(q.arg.pointer!=="hover")watchPress(el,"mouse");return mint(el);});},pressed(){const saw=watching?watching.stop():"done";watching=undefined;return saw==="done"?null:((saw&&saw.hitTargetDescription)||"another element")+" intercepts pointer events";},async focus(q){const el=held(q.ref);if(FRAMES.indexOf(el.nodeName)!==-1)throw new PwError("Error","focus on a frame element is not supported yet");const r=injected.focusNode(el,false);if(r!=="done")throw new PwError("Error",String(r));let active=doc.activeElement;while(active&&active.shadowRoot&&active.shadowRoot.activeElement)active=active.shadowRoot.activeElement;if(active&&FRAMES.indexOf(active.nodeName)!==-1)throw new PwError("Error","Focus is inside a frame, which this build does not reach");return null;},blur(q){injected.blurNode(held(q.ref));return null;},async selectText(q){const el=held(q.ref);await still(el,["visible"]);refuseParentLoop(injected.retarget(el,"follow-label"));const r=injected.selectText(el);if(r!=="done")throw new PwError("Error",String(r));return null;},async fill(q){const el=held(q.ref);await still(el,["visible","enabled","editable"]);const target=injected.retarget(el,"follow-label")||el;const type=target instanceof w.HTMLInputElement?String(target.type):"";if(Object.prototype.hasOwnProperty.call(SET_FORMS,type))return setValue(target,type,q.arg.value);refuseParentLoop(target);const r=injected.fill(el,q.arg.value);if(r==="error:notconnected")throw new PwError("Error","Element is not attached to the DOM");if(r!=="done"&&r!=="needsinput")throw new PwError("Error",String(r));if(r==="needsinput"&&FRAMES.indexOf(target.nodeName)!==-1)throw new PwError("Error","fill on a frame element is not supported yet");return r;},async selectOption(q){const el=held(q.ref);await still(el,["visible","enabled"]);const r=injected.selectOptions(el,q.arg.options);if(typeof r==="string")throw new PwError("Error",r==="error:notconnected"?"Element is not attached to the DOM":r==="error:optionsnotfound"?"did not find some options":r);return isSensitive(injected.retarget(el,"follow-label")||el)?r.map(()=>BLOCKED):r;},pageInfo:()=>({url:w.location.href,title:doc.title,readyState:doc.readyState}),content:()=>(doc.doctype?new w.XMLSerializer().serializeToString(doc.doctype):"")+(doc.documentElement?maskedCopy(doc.documentElement).outerHTML:""),waitForLoadState(q){const want=q.arg.state==="domcontentloaded"?["interactive","complete"]:["complete"];return until(q,async(note)=>{note("the document is "+doc.readyState);return want.indexOf(doc.readyState)!==-1?null:undefined;});},waitForURL(q){return until(q,async(note)=>{note("the page is at "+w.location.origin+w.location.pathname);return urlMatches(w.location.href,q.arg.url)?null:undefined;});},};run.all=all;return run;async function run(q){let out;delete q.fellBack;delete q.tookVisible;delete q.coverPasses;everyBoxNow=!!q.arg&&(q.arg.everyBox===true||q.arg.asShown===true);try{const op=Object.prototype.hasOwnProperty.call(OPS,q.op)?OPS[q.op]:undefined;if(!op)throw new PwError("Error","unknown operation");const value=await op(q);out={pw:1,ok:true,origin:w.location.origin,value:value===undefined?null:value};if(Object.prototype.hasOwnProperty.call(q,"fellBack")&&(q.fellBack==="role"||q.fellBack==="page"))out.fellBack=q.fellBack;if(Object.prototype.hasOwnProperty.call(q,"tookVisible"))out.tookVisible=q.tookVisible;}catch(e){out={pw:1,ok:false,origin:w.location.origin,name:String((e&&e.pwName)||(e&&e.name)||"Error"),message:String((e&&e.message)||e)};if(Object.prototype.hasOwnProperty.call(q,"coverPasses"))out.coverPasses=true;}try{return JSON.stringify(out);}catch(e){return JSON.stringify({pw:1,ok:false,name:"Error",message:"the result could not be serialised"});}}});
`).replace("__PRESS_BOX__",()=>t.AV),jr=`
var __commonJS = obj => {
  let required = false;
  let result;
  return function __require() {
    if (!required) {
      required = true;
      let fn;
      for (const name in obj) { fn = obj[name]; break; }
      const module = { exports: {} };
      fn(module.exports, module);
      result = module.exports;
    }
    return result;
  }
};
var __export = (target, all) => {for (var name in all) target[name] = all[name];};
var __toESM = mod => ({ ...mod, 'default': mod });
var __toCommonJS = mod => ({ ...mod, __esModule: true });


// packages/injected/src/injectedScript.ts
var injectedScript_exports = {};
__export(injectedScript_exports, {
  InjectedScript: () => InjectedScript
});
module.exports = __toCommonJS(injectedScript_exports);

// packages/isomorphic/ariaSnapshot.ts
function hasPointerCursor(ariaNode) {
  return ariaNode.box.cursor === "pointer";
}
function parseAriaSnapshot(yaml, text, options = {}) {
  var _a;
  const lineCounter = new yaml.LineCounter();
  const parseOptions = {
    keepSourceTokens: true,
    lineCounter,
    ...options
  };
  const yamlDoc = yaml.parseDocument(text, parseOptions);
  const errors = [];
  const convertRange = (range) => {
    return [lineCounter.linePos(range[0]), lineCounter.linePos(range[1])];
  };
  const addError = (error) => {
    errors.push({
      message: error.message,
      range: [lineCounter.linePos(error.pos[0]), lineCounter.linePos(error.pos[1])]
    });
  };
  const convertSeq = (container, seq) => {
    for (const item of seq.items) {
      const itemIsString = item instanceof yaml.Scalar && typeof item.value === "string";
      if (itemIsString) {
        const childNode = KeyParser.parse(item, parseOptions, errors);
        if (childNode) {
          container.children = container.children || [];
          container.children.push(childNode);
        }
        continue;
      }
      const itemIsMap = item instanceof yaml.YAMLMap;
      if (itemIsMap) {
        convertMap(container, item);
        continue;
      }
      errors.push({
        message: "Sequence items should be strings or maps",
        range: convertRange(item.range || seq.range)
      });
    }
  };
  const convertMap = (container, map) => {
    var _a2;
    for (const entry of map.items) {
      container.children = container.children || [];
      const keyIsString = entry.key instanceof yaml.Scalar && typeof entry.key.value === "string";
      if (!keyIsString) {
        errors.push({
          message: "Only string keys are supported",
          range: convertRange(entry.key.range || map.range)
        });
        continue;
      }
      const key = entry.key;
      const value = entry.value;
      if (key.value === "text") {
        const valueIsString = value instanceof yaml.Scalar && typeof value.value === "string";
        if (!valueIsString) {
          errors.push({
            message: "Text value should be a string",
            range: convertRange(entry.value.range || map.range)
          });
          continue;
        }
        container.children.push({
          kind: "text",
          text: textValue(value.value)
        });
        continue;
      }
      if (key.value === "/children") {
        const valueIsString = value instanceof yaml.Scalar && typeof value.value === "string";
        if (!valueIsString || value.value !== "contain" && value.value !== "equal" && value.value !== "deep-equal") {
          errors.push({
            message: 'Strict value should be "contain", "equal" or "deep-equal"',
            range: convertRange(entry.value.range || map.range)
          });
          continue;
        }
        container.containerMode = value.value;
        continue;
      }
      if (key.value.startsWith("/")) {
        const valueIsString = value instanceof yaml.Scalar && typeof value.value === "string";
        if (!valueIsString) {
          errors.push({
            message: "Property value should be a string",
            range: convertRange(entry.value.range || map.range)
          });
          continue;
        }
        container.props = (_a2 = container.props) != null ? _a2 : {};
        container.props[key.value.slice(1)] = textValue(value.value);
        continue;
      }
      const childNode = KeyParser.parse(key, parseOptions, errors);
      if (!childNode)
        continue;
      const valueIsScalar = value instanceof yaml.Scalar;
      if (valueIsScalar) {
        const type = typeof value.value;
        if (type !== "string" && type !== "number" && type !== "boolean") {
          errors.push({
            message: "Node value should be a string or a sequence",
            range: convertRange(entry.value.range || map.range)
          });
          continue;
        }
        container.children.push({
          ...childNode,
          children: [{
            kind: "text",
            text: textValue(String(value.value))
          }]
        });
        continue;
      }
      const valueIsSequence = value instanceof yaml.YAMLSeq;
      if (valueIsSequence) {
        container.children.push(childNode);
        convertSeq(childNode, value);
        continue;
      }
      errors.push({
        message: "Map values should be strings or sequences",
        range: convertRange(entry.value.range || map.range)
      });
    }
  };
  const fragment = { kind: "role", role: "fragment" };
  yamlDoc.errors.forEach(addError);
  if (errors.length)
    return { errors, fragment };
  if (!(yamlDoc.contents instanceof yaml.YAMLSeq)) {
    errors.push({
      message: 'Aria snapshot must be a YAML sequence, elements starting with " -"',
      range: yamlDoc.contents ? convertRange(yamlDoc.contents.range) : [{ line: 0, col: 0 }, { line: 0, col: 0 }]
    });
  }
  if (errors.length)
    return { errors, fragment };
  convertSeq(fragment, yamlDoc.contents);
  if (errors.length)
    return { errors, fragment: emptyFragment };
  if (((_a = fragment.children) == null ? void 0 : _a.length) === 1 && (!fragment.containerMode || fragment.containerMode === "contain"))
    return { fragment: fragment.children[0], errors: [] };
  return { fragment, errors: [] };
}
var emptyFragment = { kind: "role", role: "fragment" };
function normalizeWhitespace(text) {
  return text.replace(/[\\u200b\\u00ad]/g, "").replace(/[\\r\\n\\s\\t]+/g, " ").trim();
}
function textValue(value) {
  return {
    raw: value,
    normalized: normalizeWhitespace(value)
  };
}
var KeyParser = class _KeyParser {
  static parse(text, options, errors) {
    try {
      return new _KeyParser(text.value)._parse();
    } catch (e) {
      if (e instanceof ParserError) {
        const message = options.prettyErrors === false ? e.message : e.message + ":\\n\\n" + text.value + "\\n" + " ".repeat(e.pos) + "^\\n";
        errors.push({
          message,
          range: [options.lineCounter.linePos(text.range[0]), options.lineCounter.linePos(text.range[0] + e.pos)]
        });
        return null;
      }
      throw e;
    }
  }
  constructor(input) {
    this._input = input;
    this._pos = 0;
    this._length = input.length;
  }
  _peek() {
    return this._input[this._pos] || "";
  }
  _next() {
    if (this._pos < this._length)
      return this._input[this._pos++];
    return null;
  }
  _eof() {
    return this._pos >= this._length;
  }
  _isWhitespace() {
    return !this._eof() && /\\s/.test(this._peek());
  }
  _skipWhitespace() {
    while (this._isWhitespace())
      this._pos++;
  }
  _readIdentifier(type) {
    if (this._eof())
      this._throwError(\`Unexpected end of input when expecting \${type}\`);
    const start = this._pos;
    while (!this._eof() && /[a-zA-Z]/.test(this._peek()))
      this._pos++;
    return this._input.slice(start, this._pos);
  }
  _readString() {
    let result = "";
    let escaped = false;
    while (!this._eof()) {
      const ch = this._next();
      if (escaped) {
        result += ch;
        escaped = false;
      } else if (ch === "\\\\") {
        escaped = true;
      } else if (ch === '"') {
        return result;
      } else {
        result += ch;
      }
    }
    this._throwError("Unterminated string");
  }
  _throwError(message, offset = 0) {
    throw new ParserError(message, offset || this._pos);
  }
  _readRegex() {
    let result = "";
    let escaped = false;
    let insideClass = false;
    while (!this._eof()) {
      const ch = this._next();
      if (escaped) {
        result += ch;
        escaped = false;
      } else if (ch === "\\\\") {
        escaped = true;
        result += ch;
      } else if (ch === "/" && !insideClass) {
        return { pattern: result };
      } else if (ch === "[") {
        insideClass = true;
        result += ch;
      } else if (ch === "]" && insideClass) {
        result += ch;
        insideClass = false;
      } else {
        result += ch;
      }
    }
    this._throwError("Unterminated regex");
  }
  _readStringOrRegex() {
    const ch = this._peek();
    if (ch === '"') {
      this._next();
      return normalizeWhitespace(this._readString());
    }
    if (ch === "/") {
      this._next();
      return this._readRegex();
    }
    return null;
  }
  _readAttributes(result) {
    let errorPos = this._pos;
    while (true) {
      this._skipWhitespace();
      if (this._peek() === "[") {
        this._next();
        this._skipWhitespace();
        errorPos = this._pos;
        const flagName = this._readIdentifier("attribute");
        this._skipWhitespace();
        let flagValue = "";
        if (this._peek() === "=") {
          this._next();
          this._skipWhitespace();
          errorPos = this._pos;
          while (this._peek() !== "]" && !this._isWhitespace() && !this._eof())
            flagValue += this._next();
        }
        this._skipWhitespace();
        if (this._peek() !== "]")
          this._throwError("Expected ]");
        this._next();
        this._applyAttribute(result, flagName, flagValue || "true", errorPos);
      } else {
        break;
      }
    }
  }
  _parse() {
    this._skipWhitespace();
    const role = this._readIdentifier("role");
    this._skipWhitespace();
    const name = this._readStringOrRegex() || "";
    const result = { kind: "role", role, name };
    this._readAttributes(result);
    this._skipWhitespace();
    if (!this._eof())
      this._throwError("Unexpected input");
    return result;
  }
  _applyAttribute(node, key, value, errorPos) {
    if (key === "checked") {
      this._assert(value === "true" || value === "false" || value === "mixed", 'Value of "checked" attribute must be a boolean or "mixed"', errorPos);
      node.checked = value === "true" ? true : value === "false" ? false : "mixed";
      return;
    }
    if (key === "disabled") {
      this._assert(value === "true" || value === "false", 'Value of "disabled" attribute must be a boolean', errorPos);
      node.disabled = value === "true";
      return;
    }
    if (key === "expanded") {
      this._assert(value === "true" || value === "false", 'Value of "expanded" attribute must be a boolean', errorPos);
      node.expanded = value === "true";
      return;
    }
    if (key === "active") {
      this._assert(value === "true" || value === "false", 'Value of "active" attribute must be a boolean', errorPos);
      node.active = value === "true";
      return;
    }
    if (key === "invalid") {
      this._assert(value === "true" || value === "false" || value === "grammar" || value === "spelling", 'Value of "invalid" attribute must be a boolean, "grammar" or "spelling"', errorPos);
      node.invalid = value === "true" ? true : value === "false" ? false : value;
      return;
    }
    if (key === "level") {
      this._assert(!isNaN(Number(value)), 'Value of "level" attribute must be a number', errorPos);
      node.level = Number(value);
      return;
    }
    if (key === "pressed") {
      this._assert(value === "true" || value === "false" || value === "mixed", 'Value of "pressed" attribute must be a boolean or "mixed"', errorPos);
      node.pressed = value === "true" ? true : value === "false" ? false : "mixed";
      return;
    }
    if (key === "selected") {
      this._assert(value === "true" || value === "false", 'Value of "selected" attribute must be a boolean', errorPos);
      node.selected = value === "true";
      return;
    }
    this._assert(false, \`Unsupported attribute [\${key}]\`, errorPos);
  }
  _assert(value, message, valuePos) {
    if (!value)
      this._throwError(message || "Assertion error", valuePos);
  }
};
var ParserError = class extends Error {
  constructor(message, pos) {
    super(message);
    this.pos = pos;
  }
};
function findNewNode(from, to) {
  var _a, _b;
  function fillMap(root, map, position) {
    let size = 1;
    let childPosition = position + size;
    for (const child of root.children || []) {
      if (typeof child === "string") {
        size++;
        childPosition++;
      } else {
        size += fillMap(child, map, childPosition);
        childPosition += size;
      }
    }
    if (!["none", "presentation", "fragment", "iframe", "generic"].includes(root.role) && root.name) {
      let byRole = map.get(root.role);
      if (!byRole) {
        byRole = /* @__PURE__ */ new Map();
        map.set(root.role, byRole);
      }
      const existing = byRole.get(root.name);
      const sizeAndPosition = size * 100 - position;
      if (!existing || existing.sizeAndPosition < sizeAndPosition)
        byRole.set(root.name, { node: root, sizeAndPosition });
    }
    return size;
  }
  const fromMap = /* @__PURE__ */ new Map();
  if (from)
    fillMap(from, fromMap, 0);
  const toMap = /* @__PURE__ */ new Map();
  fillMap(to, toMap, 0);
  const result = [];
  for (const [role, byRole] of toMap) {
    for (const [name, byName] of byRole) {
      const inFrom = (_a = fromMap.get(role)) == null ? void 0 : _a.get(name);
      if (!inFrom)
        result.push(byName);
    }
  }
  result.sort((a, b) => b.sizeAndPosition - a.sizeAndPosition);
  return (_b = result[0]) == null ? void 0 : _b.node;
}

// packages/isomorphic/stringUtils.ts
function escapeWithQuotes(text, char = "'") {
  const stringified = JSON.stringify(text);
  const escapedText = stringified.substring(1, stringified.length - 1).replace(/\\\\"/g, '"');
  if (char === "'")
    return char + escapedText.replace(/[']/g, "\\\\'") + char;
  if (char === '"')
    return char + escapedText.replace(/["]/g, '\\\\"') + char;
  if (char === "\`")
    return char + escapedText.replace(/[\`]/g, "\\\\\`") + char;
  throw new Error("Invalid escape char");
}
function toTitleCase(name) {
  return name.charAt(0).toUpperCase() + name.substring(1);
}
function toSnakeCase(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/([A-Z])([A-Z][a-z])/g, "$1_$2").toLowerCase();
}
function quoteCSSAttributeValue(text) {
  return \`"\${text.replace(/["\\\\]/g, (char) => "\\\\" + char)}"\`;
}
var normalizedWhitespaceCache;
function cacheNormalizedWhitespaces() {
  normalizedWhitespaceCache = /* @__PURE__ */ new Map();
}
function normalizeWhiteSpace(text) {
  let result = normalizedWhitespaceCache == null ? void 0 : normalizedWhitespaceCache.get(text);
  if (result === void 0) {
    result = text.replace(/[\\u200b\\u00ad]/g, "").trim().replace(/\\s+/g, " ");
    normalizedWhitespaceCache == null ? void 0 : normalizedWhitespaceCache.set(text, result);
  }
  return result;
}
function normalizeEscapedRegexQuotes(source) {
  return source.replace(/(^|[^\\\\])(\\\\\\\\)*\\\\(['"\`])/g, "$1$2$3");
}
function escapeRegexForSelector(re) {
  if (re.unicode || re.unicodeSets)
    return String(re);
  return String(re).replace(/(^|[^\\\\])(\\\\\\\\)*(["'\`])/g, "$1$2\\\\$3").replace(/>>/g, "\\\\>\\\\>");
}
function escapeForTextSelector(text, exact) {
  if (typeof text !== "string")
    return escapeRegexForSelector(text);
  return \`\${JSON.stringify(text)}\${exact ? "s" : "i"}\`;
}
function escapeForAttributeSelector(value, exact) {
  if (typeof value !== "string")
    return escapeRegexForSelector(value);
  return \`"\${value.replace(/\\\\/g, "\\\\\\\\").replace(/["]/g, '\\\\"')}"\${exact ? "s" : "i"}\`;
}
function trimString(input, cap, suffix = "") {
  if (input.length <= cap)
    return input;
  const chars = [...input];
  if (chars.length > cap)
    return chars.slice(0, cap - suffix.length).join("") + suffix;
  return chars.join("");
}
function trimStringWithEllipsis(input, cap) {
  return trimString(input, cap, "\\u2026");
}
function truncateDataUrl(url) {
  if (!url.startsWith("data:"))
    return url;
  const comma = url.indexOf(",");
  if (comma === -1)
    return url;
  return url.slice(0, comma + 1) + "\\u2026";
}
function escapeRegExp(s) {
  return s.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");
}
function longestCommonSubstring(s1, s2) {
  const n = s1.length;
  const m = s2.length;
  let maxLen = 0;
  let endingIndex = 0;
  const dp = Array(n + 1).fill(null).map(() => Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      if (s1[i - 1] === s2[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
        if (dp[i][j] > maxLen) {
          maxLen = dp[i][j];
          endingIndex = i;
        }
      }
    }
  }
  return s1.slice(endingIndex - maxLen, endingIndex);
}
var ansiRegex = new RegExp("([\\\\u001B\\\\u009B][[\\\\]()#?]*(?:(?:(?:[a-zA-Z\\\\d]*(?:;[-a-zA-Z\\\\d\\\\/#&.:=?%@~_]*)*)?\\\\u0007)|(?:(?:\\\\d{0,4}(?:;\\\\d{0,4})*)?[\\\\dA-PR-TZcf-ntqry=><~])))", "g");

// packages/isomorphic/yaml.ts
function yamlEscapeKeyIfNeeded(str) {
  if (!yamlStringNeedsQuotes(str))
    return str;
  return \`'\` + str.replace(/'/g, \`''\`) + \`'\`;
}
function yamlEscapeValueIfNeeded(str) {
  if (!yamlStringNeedsQuotes(str))
    return str;
  return '"' + str.replace(/[\\\\"\\x00-\\x1f\\x7f-\\x9f]/g, (c) => {
    switch (c) {
      case "\\\\":
        return "\\\\\\\\";
      case '"':
        return '\\\\"';
      case "\\b":
        return "\\\\b";
      case "\\f":
        return "\\\\f";
      case "\\n":
        return "\\\\n";
      case "\\r":
        return "\\\\r";
      case "	":
        return "\\\\t";
      default:
        const code = c.charCodeAt(0);
        return "\\\\x" + code.toString(16).padStart(2, "0");
    }
  }) + '"';
}
function yamlStringNeedsQuotes(str) {
  if (str.length === 0)
    return true;
  if (/^\\s|\\s$/.test(str))
    return true;
  if (/[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f-\\x9f]/.test(str))
    return true;
  if (/^-/.test(str))
    return true;
  if (/[\\n:](\\s|$)/.test(str))
    return true;
  if (/\\s#/.test(str))
    return true;
  if (/[\\n\\r]/.test(str))
    return true;
  if (/^[&*\\],?!>|@"'#%]/.test(str))
    return true;
  if (/[{}\`]/.test(str))
    return true;
  if (/^\\[/.test(str))
    return true;
  if (!isNaN(Number(str)) || ["y", "n", "yes", "no", "true", "false", "on", "off", "null", "~"].includes(str.toLowerCase()))
    return true;
  if (/^[-+]?\\.(inf|nan)$/i.test(str))
    return true;
  return false;
}

// packages/isomorphic/ariaSnapshotRenderer.ts
function renderAriaSnapshotAsYaml(snapshot, options = {}) {
  const lines = [];
  const includeText = options.convertStringsToRegex ? textContributesInfo : () => true;
  const renderString = options.convertStringsToRegex ? convertToBestGuessRegex : (str) => str;
  const visitText = (text, depth) => {
    const escaped = yamlEscapeValueIfNeeded(renderString(text));
    if (escaped)
      lines.push(indent(depth) + "- text: " + escaped);
  };
  const createKey = (node) => {
    let key = node.role;
    if (node.name && node.name.length <= 900) {
      const name = renderString(node.name);
      if (name) {
        const isRegex = options.convertStringsToRegex && name !== node.name;
        key += " " + (isRegex ? name : JSON.stringify(name));
      }
    }
    if (node.checked === "mixed")
      key += \` [checked=mixed]\`;
    if (node.checked === true)
      key += \` [checked]\`;
    if (node.disabled)
      key += \` [disabled]\`;
    if (node.expanded)
      key += \` [expanded]\`;
    if (node.active)
      key += \` [active]\`;
    if (node.invalid === "grammar" || node.invalid === "spelling")
      key += \` [invalid=\${node.invalid}]\`;
    if (node.invalid === true)
      key += \` [invalid]\`;
    if (node.level)
      key += \` [level=\${node.level}]\`;
    if (node.pressed === "mixed")
      key += \` [pressed=mixed]\`;
    if (node.pressed === true)
      key += \` [pressed]\`;
    if (node.selected === true)
      key += \` [selected]\`;
    if (node.ariaHidden)
      key += \` [aria-hidden]\`;
    if (node.ref) {
      key += \` [ref=\${node.ref}]\`;
      if (node.cursor === "pointer")
        key += " [cursor=pointer]";
    }
    if (node.box)
      key += \` [box=\${node.box.x},\${node.box.y},\${node.box.width},\${node.box.height}]\`;
    return key;
  };
  const visit = (node, depth) => {
    var _a, _b;
    if (node.role === "text") {
      visitText(node.text || "", depth);
      return;
    }
    (_a = options.lineToNode) == null ? void 0 : _a.set(lines.length, node);
    const escapedKey = indent(depth) + "- " + yamlEscapeKeyIfNeeded(createKey(node));
    const props = [];
    if (node.url !== void 0)
      props.push(["url", node.url]);
    if (node.placeholder !== void 0)
      props.push(["placeholder", node.placeholder]);
    if (node.text === void 0 && !props.length && !((_b = node.children) == null ? void 0 : _b.length)) {
      lines.push(escapedKey);
    } else if (node.text !== void 0 && !props.length) {
      if (includeText(node, node.text))
        lines.push(escapedKey + ": " + yamlEscapeValueIfNeeded(renderString(node.text)));
      else
        lines.push(escapedKey);
    } else {
      lines.push(escapedKey + ":");
      for (const [name, value] of props)
        lines.push(indent(depth + 1) + "- /" + name + ": " + yamlEscapeValueIfNeeded(value));
      if (node.text !== void 0) {
        visitText(includeText(node, node.text) ? node.text : "", depth + 1);
      } else {
        for (const child of node.children || []) {
          if (typeof child === "string")
            visitText(includeText(node, child) ? child : "", depth + 1);
          else
            visit(child, depth + 1);
        }
      }
    }
  };
  for (const node of snapshot)
    visit(node, 0);
  return lines.join("\\n");
}
function indent(depth) {
  return "  ".repeat(depth);
}
function convertToBestGuessRegex(text) {
  const dynamicContent = [
    // 550e8400-e29b-41d4-a716-446655440000
    { regex: /\\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\\b/, replacement: "[0-9a-fA-F-]+" },
    // 2mb
    { regex: /\\b[\\d,.]+[bkmBKM]+\\b/, replacement: "[\\\\d,.]+[bkmBKM]+" },
    // 2ms, 20s
    { regex: /\\b\\d+[hmsp]+\\b/, replacement: "\\\\d+[hmsp]+" },
    { regex: /\\b[\\d,.]+[hmsp]+\\b/, replacement: "[\\\\d,.]+[hmsp]+" },
    // Do not replace single digits with regex by default.
    // 2+ digits: [Issue 22, 22.3, 2.33, 2,333]
    { regex: /\\b\\d+,\\d+\\b/, replacement: "\\\\d+,\\\\d+" },
    { regex: /\\b\\d+\\.\\d{2,}\\b/, replacement: "\\\\d+\\\\.\\\\d+" },
    { regex: /\\b\\d{2,}\\.\\d+\\b/, replacement: "\\\\d+\\\\.\\\\d+" },
    { regex: /\\b\\d{2,}\\b/, replacement: "\\\\d+" }
  ];
  let pattern = "";
  let lastIndex = 0;
  const combinedRegex = new RegExp(dynamicContent.map((r) => "(" + r.regex.source + ")").join("|"), "g");
  text.replace(combinedRegex, (match, ...args) => {
    const offset = args[args.length - 2];
    const groups = args.slice(0, -2);
    pattern += escapeRegExp(text.slice(lastIndex, offset));
    for (let i = 0; i < groups.length; i++) {
      if (groups[i]) {
        const { replacement } = dynamicContent[i];
        pattern += replacement;
        break;
      }
    }
    lastIndex = offset + match.length;
    return match;
  });
  if (!pattern)
    return text;
  pattern += escapeRegExp(text.slice(lastIndex));
  return String(new RegExp(pattern));
}
function textContributesInfo(node, text) {
  if (!text.length)
    return false;
  if (!node.name)
    return true;
  const substr = text.length <= 200 && node.name.length <= 200 ? longestCommonSubstring(text, node.name) : "";
  let filtered = text;
  while (substr && filtered.includes(substr))
    filtered = filtered.replace(substr, "");
  return filtered.trim().length / text.length > 0.1;
}

// packages/isomorphic/cssTokenizer.ts
var between = function(num, first, last) {
  return num >= first && num <= last;
};
function digit(code) {
  return between(code, 48, 57);
}
function hexdigit(code) {
  return digit(code) || between(code, 65, 70) || between(code, 97, 102);
}
function uppercaseletter(code) {
  return between(code, 65, 90);
}
function lowercaseletter(code) {
  return between(code, 97, 122);
}
function letter(code) {
  return uppercaseletter(code) || lowercaseletter(code);
}
function nonascii(code) {
  return code >= 128;
}
function namestartchar(code) {
  return letter(code) || nonascii(code) || code === 95;
}
function namechar(code) {
  return namestartchar(code) || digit(code) || code === 45;
}
function nonprintable(code) {
  return between(code, 0, 8) || code === 11 || between(code, 14, 31) || code === 127;
}
function newline(code) {
  return code === 10;
}
function whitespace(code) {
  return newline(code) || code === 9 || code === 32;
}
var maximumallowedcodepoint = 1114111;
var InvalidCharacterError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidCharacterError";
  }
};
function preprocess(str) {
  const codepoints = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code === 13 && str.charCodeAt(i + 1) === 10) {
      code = 10;
      i++;
    }
    if (code === 13 || code === 12)
      code = 10;
    if (code === 0)
      code = 65533;
    if (between(code, 55296, 56319) && between(str.charCodeAt(i + 1), 56320, 57343)) {
      const lead = code - 55296;
      const trail = str.charCodeAt(i + 1) - 56320;
      code = Math.pow(2, 16) + lead * Math.pow(2, 10) + trail;
      i++;
    }
    codepoints.push(code);
  }
  return codepoints;
}
function stringFromCode(code) {
  if (code <= 65535)
    return String.fromCharCode(code);
  code -= Math.pow(2, 16);
  const lead = Math.floor(code / Math.pow(2, 10)) + 55296;
  const trail = code % Math.pow(2, 10) + 56320;
  return String.fromCharCode(lead) + String.fromCharCode(trail);
}
function tokenize(str1) {
  const str = preprocess(str1);
  let i = -1;
  const tokens = [];
  let code;
  let line = 0;
  let column = 0;
  let lastLineLength = 0;
  const incrLineno = function() {
    line += 1;
    lastLineLength = column;
    column = 0;
  };
  const locStart = { line, column };
  const codepoint = function(i2) {
    if (i2 >= str.length)
      return -1;
    return str[i2];
  };
  const next = function(num) {
    if (num === void 0)
      num = 1;
    if (num > 3)
      throw "Spec Error: no more than three codepoints of lookahead.";
    return codepoint(i + num);
  };
  const consume = function(num) {
    if (num === void 0)
      num = 1;
    i += num;
    code = codepoint(i);
    if (newline(code))
      incrLineno();
    else
      column += num;
    return true;
  };
  const reconsume = function() {
    i -= 1;
    if (newline(code)) {
      line -= 1;
      column = lastLineLength;
    } else {
      column -= 1;
    }
    locStart.line = line;
    locStart.column = column;
    return true;
  };
  const eof = function(codepoint2) {
    if (codepoint2 === void 0)
      codepoint2 = code;
    return codepoint2 === -1;
  };
  const donothing = function() {
  };
  const parseerror = function() {
  };
  const consumeAToken = function() {
    consumeComments();
    consume();
    if (whitespace(code)) {
      while (whitespace(next()))
        consume();
      return new WhitespaceToken();
    } else if (code === 34) {
      return consumeAStringToken();
    } else if (code === 35) {
      if (namechar(next()) || areAValidEscape(next(1), next(2))) {
        const token = new HashToken("");
        if (wouldStartAnIdentifier(next(1), next(2), next(3)))
          token.type = "id";
        token.value = consumeAName();
        return token;
      } else {
        return new DelimToken(code);
      }
    } else if (code === 36) {
      if (next() === 61) {
        consume();
        return new SuffixMatchToken();
      } else {
        return new DelimToken(code);
      }
    } else if (code === 39) {
      return consumeAStringToken();
    } else if (code === 40) {
      return new OpenParenToken();
    } else if (code === 41) {
      return new CloseParenToken();
    } else if (code === 42) {
      if (next() === 61) {
        consume();
        return new SubstringMatchToken();
      } else {
        return new DelimToken(code);
      }
    } else if (code === 43) {
      if (startsWithANumber()) {
        reconsume();
        return consumeANumericToken();
      } else {
        return new DelimToken(code);
      }
    } else if (code === 44) {
      return new CommaToken();
    } else if (code === 45) {
      if (startsWithANumber()) {
        reconsume();
        return consumeANumericToken();
      } else if (next(1) === 45 && next(2) === 62) {
        consume(2);
        return new CDCToken();
      } else if (startsWithAnIdentifier()) {
        reconsume();
        return consumeAnIdentlikeToken();
      } else {
        return new DelimToken(code);
      }
    } else if (code === 46) {
      if (startsWithANumber()) {
        reconsume();
        return consumeANumericToken();
      } else {
        return new DelimToken(code);
      }
    } else if (code === 58) {
      return new ColonToken();
    } else if (code === 59) {
      return new SemicolonToken();
    } else if (code === 60) {
      if (next(1) === 33 && next(2) === 45 && next(3) === 45) {
        consume(3);
        return new CDOToken();
      } else {
        return new DelimToken(code);
      }
    } else if (code === 64) {
      if (wouldStartAnIdentifier(next(1), next(2), next(3)))
        return new AtKeywordToken(consumeAName());
      else
        return new DelimToken(code);
    } else if (code === 91) {
      return new OpenSquareToken();
    } else if (code === 92) {
      if (startsWithAValidEscape()) {
        reconsume();
        return consumeAnIdentlikeToken();
      } else {
        parseerror();
        return new DelimToken(code);
      }
    } else if (code === 93) {
      return new CloseSquareToken();
    } else if (code === 94) {
      if (next() === 61) {
        consume();
        return new PrefixMatchToken();
      } else {
        return new DelimToken(code);
      }
    } else if (code === 123) {
      return new OpenCurlyToken();
    } else if (code === 124) {
      if (next() === 61) {
        consume();
        return new DashMatchToken();
      } else if (next() === 124) {
        consume();
        return new ColumnToken();
      } else {
        return new DelimToken(code);
      }
    } else if (code === 125) {
      return new CloseCurlyToken();
    } else if (code === 126) {
      if (next() === 61) {
        consume();
        return new IncludeMatchToken();
      } else {
        return new DelimToken(code);
      }
    } else if (digit(code)) {
      reconsume();
      return consumeANumericToken();
    } else if (namestartchar(code)) {
      reconsume();
      return consumeAnIdentlikeToken();
    } else if (eof()) {
      return new EOFToken();
    } else {
      return new DelimToken(code);
    }
  };
  const consumeComments = function() {
    while (next(1) === 47 && next(2) === 42) {
      consume(2);
      while (true) {
        consume();
        if (code === 42 && next() === 47) {
          consume();
          break;
        } else if (eof()) {
          parseerror();
          return;
        }
      }
    }
  };
  const consumeANumericToken = function() {
    const num = consumeANumber();
    if (wouldStartAnIdentifier(next(1), next(2), next(3))) {
      const token = new DimensionToken();
      token.value = num.value;
      token.repr = num.repr;
      token.type = num.type;
      token.unit = consumeAName();
      return token;
    } else if (next() === 37) {
      consume();
      const token = new PercentageToken();
      token.value = num.value;
      token.repr = num.repr;
      return token;
    } else {
      const token = new NumberToken();
      token.value = num.value;
      token.repr = num.repr;
      token.type = num.type;
      return token;
    }
  };
  const consumeAnIdentlikeToken = function() {
    const str2 = consumeAName();
    if (str2.toLowerCase() === "url" && next() === 40) {
      consume();
      while (whitespace(next(1)) && whitespace(next(2)))
        consume();
      if (next() === 34 || next() === 39)
        return new FunctionToken(str2);
      else if (whitespace(next()) && (next(2) === 34 || next(2) === 39))
        return new FunctionToken(str2);
      else
        return consumeAURLToken();
    } else if (next() === 40) {
      consume();
      return new FunctionToken(str2);
    } else {
      return new IdentToken(str2);
    }
  };
  const consumeAStringToken = function(endingCodePoint) {
    if (endingCodePoint === void 0)
      endingCodePoint = code;
    let string = "";
    while (consume()) {
      if (code === endingCodePoint || eof()) {
        return new StringToken(string);
      } else if (newline(code)) {
        parseerror();
        reconsume();
        return new BadStringToken();
      } else if (code === 92) {
        if (eof(next()))
          donothing();
        else if (newline(next()))
          consume();
        else
          string += stringFromCode(consumeEscape());
      } else {
        string += stringFromCode(code);
      }
    }
    throw new Error("Internal error");
  };
  const consumeAURLToken = function() {
    const token = new URLToken("");
    while (whitespace(next()))
      consume();
    if (eof(next()))
      return token;
    while (consume()) {
      if (code === 41 || eof()) {
        return token;
      } else if (whitespace(code)) {
        while (whitespace(next()))
          consume();
        if (next() === 41 || eof(next())) {
          consume();
          return token;
        } else {
          consumeTheRemnantsOfABadURL();
          return new BadURLToken();
        }
      } else if (code === 34 || code === 39 || code === 40 || nonprintable(code)) {
        parseerror();
        consumeTheRemnantsOfABadURL();
        return new BadURLToken();
      } else if (code === 92) {
        if (startsWithAValidEscape()) {
          token.value += stringFromCode(consumeEscape());
        } else {
          parseerror();
          consumeTheRemnantsOfABadURL();
          return new BadURLToken();
        }
      } else {
        token.value += stringFromCode(code);
      }
    }
    throw new Error("Internal error");
  };
  const consumeEscape = function() {
    consume();
    if (hexdigit(code)) {
      const digits = [code];
      for (let total = 0; total < 5; total++) {
        if (hexdigit(next())) {
          consume();
          digits.push(code);
        } else {
          break;
        }
      }
      if (whitespace(next()))
        consume();
      let value = parseInt(digits.map(function(x) {
        return String.fromCharCode(x);
      }).join(""), 16);
      if (value > maximumallowedcodepoint)
        value = 65533;
      return value;
    } else if (eof()) {
      return 65533;
    } else {
      return code;
    }
  };
  const areAValidEscape = function(c1, c2) {
    if (c1 !== 92)
      return false;
    if (newline(c2))
      return false;
    return true;
  };
  const startsWithAValidEscape = function() {
    return areAValidEscape(code, next());
  };
  const wouldStartAnIdentifier = function(c1, c2, c3) {
    if (c1 === 45)
      return namestartchar(c2) || c2 === 45 || areAValidEscape(c2, c3);
    else if (namestartchar(c1))
      return true;
    else if (c1 === 92)
      return areAValidEscape(c1, c2);
    else
      return false;
  };
  const startsWithAnIdentifier = function() {
    return wouldStartAnIdentifier(code, next(1), next(2));
  };
  const wouldStartANumber = function(c1, c2, c3) {
    if (c1 === 43 || c1 === 45) {
      if (digit(c2))
        return true;
      if (c2 === 46 && digit(c3))
        return true;
      return false;
    } else if (c1 === 46) {
      if (digit(c2))
        return true;
      return false;
    } else if (digit(c1)) {
      return true;
    } else {
      return false;
    }
  };
  const startsWithANumber = function() {
    return wouldStartANumber(code, next(1), next(2));
  };
  const consumeAName = function() {
    let result = "";
    while (consume()) {
      if (namechar(code)) {
        result += stringFromCode(code);
      } else if (startsWithAValidEscape()) {
        result += stringFromCode(consumeEscape());
      } else {
        reconsume();
        return result;
      }
    }
    throw new Error("Internal parse error");
  };
  const consumeANumber = function() {
    let repr = "";
    let type = "integer";
    if (next() === 43 || next() === 45) {
      consume();
      repr += stringFromCode(code);
    }
    while (digit(next())) {
      consume();
      repr += stringFromCode(code);
    }
    if (next(1) === 46 && digit(next(2))) {
      consume();
      repr += stringFromCode(code);
      consume();
      repr += stringFromCode(code);
      type = "number";
      while (digit(next())) {
        consume();
        repr += stringFromCode(code);
      }
    }
    const c1 = next(1);
    const c2 = next(2);
    const c3 = next(3);
    if ((c1 === 69 || c1 === 101) && digit(c2)) {
      consume();
      repr += stringFromCode(code);
      consume();
      repr += stringFromCode(code);
      type = "number";
      while (digit(next())) {
        consume();
        repr += stringFromCode(code);
      }
    } else if ((c1 === 69 || c1 === 101) && (c2 === 43 || c2 === 45) && digit(c3)) {
      consume();
      repr += stringFromCode(code);
      consume();
      repr += stringFromCode(code);
      consume();
      repr += stringFromCode(code);
      type = "number";
      while (digit(next())) {
        consume();
        repr += stringFromCode(code);
      }
    }
    const value = convertAStringToANumber(repr);
    return { type, value, repr };
  };
  const convertAStringToANumber = function(string) {
    return +string;
  };
  const consumeTheRemnantsOfABadURL = function() {
    while (consume()) {
      if (code === 41 || eof()) {
        return;
      } else if (startsWithAValidEscape()) {
        consumeEscape();
        donothing();
      } else {
        donothing();
      }
    }
  };
  let iterationCount = 0;
  while (!eof(next())) {
    tokens.push(consumeAToken());
    iterationCount++;
    if (iterationCount > str.length * 2)
      throw new Error("I'm infinite-looping!");
  }
  return tokens;
}
var CSSParserToken = class {
  constructor() {
    this.tokenType = "";
  }
  toJSON() {
    return { token: this.tokenType };
  }
  toString() {
    return this.tokenType;
  }
  toSource() {
    return "" + this;
  }
};
var BadStringToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "BADSTRING";
  }
};
var BadURLToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "BADURL";
  }
};
var WhitespaceToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "WHITESPACE";
  }
  toString() {
    return "WS";
  }
  toSource() {
    return " ";
  }
};
var CDOToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "CDO";
  }
  toSource() {
    return "<!--";
  }
};
var CDCToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "CDC";
  }
  toSource() {
    return "-->";
  }
};
var ColonToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = ":";
  }
};
var SemicolonToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = ";";
  }
};
var CommaToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = ",";
  }
};
var GroupingToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.value = "";
    this.mirror = "";
  }
};
var OpenCurlyToken = class extends GroupingToken {
  constructor() {
    super();
    this.tokenType = "{";
    this.value = "{";
    this.mirror = "}";
  }
};
var CloseCurlyToken = class extends GroupingToken {
  constructor() {
    super();
    this.tokenType = "}";
    this.value = "}";
    this.mirror = "{";
  }
};
var OpenSquareToken = class extends GroupingToken {
  constructor() {
    super();
    this.tokenType = "[";
    this.value = "[";
    this.mirror = "]";
  }
};
var CloseSquareToken = class extends GroupingToken {
  constructor() {
    super();
    this.tokenType = "]";
    this.value = "]";
    this.mirror = "[";
  }
};
var OpenParenToken = class extends GroupingToken {
  constructor() {
    super();
    this.tokenType = "(";
    this.value = "(";
    this.mirror = ")";
  }
};
var CloseParenToken = class extends GroupingToken {
  constructor() {
    super();
    this.tokenType = ")";
    this.value = ")";
    this.mirror = "(";
  }
};
var IncludeMatchToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "~=";
  }
};
var DashMatchToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "|=";
  }
};
var PrefixMatchToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "^=";
  }
};
var SuffixMatchToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "$=";
  }
};
var SubstringMatchToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "*=";
  }
};
var ColumnToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "||";
  }
};
var EOFToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.tokenType = "EOF";
  }
  toSource() {
    return "";
  }
};
var DelimToken = class extends CSSParserToken {
  constructor(code) {
    super();
    this.tokenType = "DELIM";
    this.value = "";
    this.value = stringFromCode(code);
  }
  toString() {
    return "DELIM(" + this.value + ")";
  }
  toJSON() {
    const json = this.constructor.prototype.constructor.prototype.toJSON.call(this);
    json.value = this.value;
    return json;
  }
  toSource() {
    if (this.value === "\\\\")
      return "\\\\\\n";
    else
      return this.value;
  }
};
var StringValuedToken = class extends CSSParserToken {
  constructor() {
    super(...arguments);
    this.value = "";
  }
  ASCIIMatch(str) {
    return this.value.toLowerCase() === str.toLowerCase();
  }
  toJSON() {
    const json = this.constructor.prototype.constructor.prototype.toJSON.call(this);
    json.value = this.value;
    return json;
  }
};
var IdentToken = class extends StringValuedToken {
  constructor(val) {
    super();
    this.tokenType = "IDENT";
    this.value = val;
  }
  toString() {
    return "IDENT(" + this.value + ")";
  }
  toSource() {
    return escapeIdent(this.value);
  }
};
var FunctionToken = class extends StringValuedToken {
  constructor(val) {
    super();
    this.tokenType = "FUNCTION";
    this.value = val;
    this.mirror = ")";
  }
  toString() {
    return "FUNCTION(" + this.value + ")";
  }
  toSource() {
    return escapeIdent(this.value) + "(";
  }
};
var AtKeywordToken = class extends StringValuedToken {
  constructor(val) {
    super();
    this.tokenType = "AT-KEYWORD";
    this.value = val;
  }
  toString() {
    return "AT(" + this.value + ")";
  }
  toSource() {
    return "@" + escapeIdent(this.value);
  }
};
var HashToken = class extends StringValuedToken {
  constructor(val) {
    super();
    this.tokenType = "HASH";
    this.value = val;
    this.type = "unrestricted";
  }
  toString() {
    return "HASH(" + this.value + ")";
  }
  toJSON() {
    const json = this.constructor.prototype.constructor.prototype.toJSON.call(this);
    json.value = this.value;
    json.type = this.type;
    return json;
  }
  toSource() {
    if (this.type === "id")
      return "#" + escapeIdent(this.value);
    else
      return "#" + escapeHash(this.value);
  }
};
var StringToken = class extends StringValuedToken {
  constructor(val) {
    super();
    this.tokenType = "STRING";
    this.value = val;
  }
  toString() {
    return '"' + escapeString(this.value) + '"';
  }
};
var URLToken = class extends StringValuedToken {
  constructor(val) {
    super();
    this.tokenType = "URL";
    this.value = val;
  }
  toString() {
    return "URL(" + this.value + ")";
  }
  toSource() {
    return 'url("' + escapeString(this.value) + '")';
  }
};
var NumberToken = class extends CSSParserToken {
  constructor() {
    super();
    this.tokenType = "NUMBER";
    this.type = "integer";
    this.repr = "";
  }
  toString() {
    if (this.type === "integer")
      return "INT(" + this.value + ")";
    return "NUMBER(" + this.value + ")";
  }
  toJSON() {
    const json = super.toJSON();
    json.value = this.value;
    json.type = this.type;
    json.repr = this.repr;
    return json;
  }
  toSource() {
    return this.repr;
  }
};
var PercentageToken = class extends CSSParserToken {
  constructor() {
    super();
    this.tokenType = "PERCENTAGE";
    this.repr = "";
  }
  toString() {
    return "PERCENTAGE(" + this.value + ")";
  }
  toJSON() {
    const json = this.constructor.prototype.constructor.prototype.toJSON.call(this);
    json.value = this.value;
    json.repr = this.repr;
    return json;
  }
  toSource() {
    return this.repr + "%";
  }
};
var DimensionToken = class extends CSSParserToken {
  constructor() {
    super();
    this.tokenType = "DIMENSION";
    this.type = "integer";
    this.repr = "";
    this.unit = "";
  }
  toString() {
    return "DIM(" + this.value + "," + this.unit + ")";
  }
  toJSON() {
    const json = this.constructor.prototype.constructor.prototype.toJSON.call(this);
    json.value = this.value;
    json.type = this.type;
    json.repr = this.repr;
    json.unit = this.unit;
    return json;
  }
  toSource() {
    const source = this.repr;
    let unit = escapeIdent(this.unit);
    if (unit[0].toLowerCase() === "e" && (unit[1] === "-" || between(unit.charCodeAt(1), 48, 57))) {
      unit = "\\\\65 " + unit.slice(1, unit.length);
    }
    return source + unit;
  }
};
function escapeIdent(string) {
  string = "" + string;
  let result = "";
  const firstcode = string.charCodeAt(0);
  for (let i = 0; i < string.length; i++) {
    const code = string.charCodeAt(i);
    if (code === 0)
      throw new InvalidCharacterError("Invalid character: the input contains U+0000.");
    if (between(code, 1, 31) || code === 127 || i === 0 && between(code, 48, 57) || i === 1 && between(code, 48, 57) && firstcode === 45)
      result += "\\\\" + code.toString(16) + " ";
    else if (code >= 128 || code === 45 || code === 95 || between(code, 48, 57) || between(code, 65, 90) || between(code, 97, 122))
      result += string[i];
    else
      result += "\\\\" + string[i];
  }
  return result;
}
function escapeHash(string) {
  string = "" + string;
  let result = "";
  for (let i = 0; i < string.length; i++) {
    const code = string.charCodeAt(i);
    if (code === 0)
      throw new InvalidCharacterError("Invalid character: the input contains U+0000.");
    if (code >= 128 || code === 45 || code === 95 || between(code, 48, 57) || between(code, 65, 90) || between(code, 97, 122))
      result += string[i];
    else
      result += "\\\\" + code.toString(16) + " ";
  }
  return result;
}
function escapeString(string) {
  string = "" + string;
  let result = "";
  for (let i = 0; i < string.length; i++) {
    const code = string.charCodeAt(i);
    if (code === 0)
      throw new InvalidCharacterError("Invalid character: the input contains U+0000.");
    if (between(code, 1, 31) || code === 127)
      result += "\\\\" + code.toString(16) + " ";
    else if (code === 34 || code === 92)
      result += "\\\\" + string[i];
    else
      result += string[i];
  }
  return result;
}

// packages/isomorphic/cssParser.ts
var InvalidSelectorError = class extends Error {
};
function parseCSS(selector, customNames) {
  let tokens;
  try {
    tokens = tokenize(selector);
    if (!(tokens[tokens.length - 1] instanceof EOFToken))
      tokens.push(new EOFToken());
  } catch (e) {
    const newMessage = e.message + \` while parsing css selector "\${selector}". Did you mean to CSS.escape it?\`;
    const index = (e.stack || "").indexOf(e.message);
    if (index !== -1)
      e.stack = e.stack.substring(0, index) + newMessage + e.stack.substring(index + e.message.length);
    e.message = newMessage;
    throw e;
  }
  const unsupportedToken = tokens.find((token) => {
    return token instanceof AtKeywordToken || token instanceof BadStringToken || token instanceof BadURLToken || token instanceof ColumnToken || token instanceof CDOToken || token instanceof CDCToken || token instanceof SemicolonToken || // TODO: Consider using these for something, e.g. to escape complex strings.
    // For example :xpath{ (//div/bar[@attr="foo"])[2]/baz }
    // Or this way :xpath( {complex-xpath-goes-here("hello")} )
    token instanceof OpenCurlyToken || token instanceof CloseCurlyToken || // TODO: Consider treating these as strings?
    token instanceof URLToken || token instanceof PercentageToken;
  });
  if (unsupportedToken)
    throw new InvalidSelectorError(\`Unsupported token "\${unsupportedToken.toSource()}" while parsing css selector "\${selector}". Did you mean to CSS.escape it?\`);
  let pos = 0;
  const names = /* @__PURE__ */ new Set();
  function unexpected() {
    return new InvalidSelectorError(\`Unexpected token "\${tokens[pos].toSource()}" while parsing css selector "\${selector}". Did you mean to CSS.escape it?\`);
  }
  function skipWhitespace() {
    while (tokens[pos] instanceof WhitespaceToken)
      pos++;
  }
  function isIdent(p = pos) {
    return tokens[p] instanceof IdentToken;
  }
  function isString(p = pos) {
    return tokens[p] instanceof StringToken;
  }
  function isNumber(p = pos) {
    return tokens[p] instanceof NumberToken;
  }
  function isComma(p = pos) {
    return tokens[p] instanceof CommaToken;
  }
  function isOpenParen(p = pos) {
    return tokens[p] instanceof OpenParenToken;
  }
  function isCloseParen(p = pos) {
    return tokens[p] instanceof CloseParenToken;
  }
  function isFunction(p = pos) {
    return tokens[p] instanceof FunctionToken;
  }
  function isStar(p = pos) {
    return tokens[p] instanceof DelimToken && tokens[p].value === "*";
  }
  function isEOF(p = pos) {
    return tokens[p] instanceof EOFToken;
  }
  function isClauseCombinator(p = pos) {
    return tokens[p] instanceof DelimToken && [">", "+", "~"].includes(tokens[p].value);
  }
  function isSelectorClauseEnd(p = pos) {
    return isComma(p) || isCloseParen(p) || isEOF(p) || isClauseCombinator(p) || tokens[p] instanceof WhitespaceToken;
  }
  function consumeFunctionArguments() {
    const result2 = [consumeArgument()];
    while (true) {
      skipWhitespace();
      if (!isComma())
        break;
      pos++;
      result2.push(consumeArgument());
    }
    return result2;
  }
  function consumeArgument() {
    skipWhitespace();
    if (isNumber())
      return tokens[pos++].value;
    if (isString())
      return tokens[pos++].value;
    return consumeComplexSelector();
  }
  function consumeComplexSelector() {
    const result2 = { simples: [] };
    skipWhitespace();
    if (isClauseCombinator()) {
      result2.simples.push({ selector: { functions: [{ name: "scope", args: [] }] }, combinator: "" });
    } else {
      result2.simples.push({ selector: consumeSimpleSelector(), combinator: "" });
    }
    while (true) {
      skipWhitespace();
      if (isClauseCombinator()) {
        result2.simples[result2.simples.length - 1].combinator = tokens[pos++].value;
        skipWhitespace();
      } else if (isSelectorClauseEnd()) {
        break;
      }
      result2.simples.push({ combinator: "", selector: consumeSimpleSelector() });
    }
    return result2;
  }
  function consumeSimpleSelector() {
    let rawCSSString = "";
    const functions = [];
    while (!isSelectorClauseEnd()) {
      if (isIdent() || isStar()) {
        rawCSSString += tokens[pos++].toSource();
      } else if (tokens[pos] instanceof HashToken) {
        rawCSSString += tokens[pos++].toSource();
      } else if (tokens[pos] instanceof DelimToken && tokens[pos].value === ".") {
        pos++;
        if (isIdent())
          rawCSSString += "." + tokens[pos++].toSource();
        else
          throw unexpected();
      } else if (tokens[pos] instanceof ColonToken) {
        pos++;
        if (isIdent()) {
          if (!customNames.has(tokens[pos].value.toLowerCase())) {
            rawCSSString += ":" + tokens[pos++].toSource();
          } else {
            const name = tokens[pos++].value.toLowerCase();
            functions.push({ name, args: [] });
            names.add(name);
          }
        } else if (isFunction()) {
          const name = tokens[pos++].value.toLowerCase();
          if (!customNames.has(name)) {
            rawCSSString += \`:\${name}(\${consumeBuiltinFunctionArguments()})\`;
          } else {
            functions.push({ name, args: consumeFunctionArguments() });
            names.add(name);
          }
          skipWhitespace();
          if (!isCloseParen())
            throw unexpected();
          pos++;
        } else {
          throw unexpected();
        }
      } else if (tokens[pos] instanceof OpenSquareToken) {
        rawCSSString += "[";
        pos++;
        while (!(tokens[pos] instanceof CloseSquareToken) && !isEOF())
          rawCSSString += tokens[pos++].toSource();
        if (!(tokens[pos] instanceof CloseSquareToken))
          throw unexpected();
        rawCSSString += "]";
        pos++;
      } else {
        throw unexpected();
      }
    }
    if (!rawCSSString && !functions.length)
      throw unexpected();
    return { css: rawCSSString || void 0, functions };
  }
  function consumeBuiltinFunctionArguments() {
    let s = "";
    let balance = 1;
    while (!isEOF()) {
      if (isOpenParen() || isFunction())
        balance++;
      if (isCloseParen())
        balance--;
      if (!balance)
        break;
      s += tokens[pos++].toSource();
    }
    return s;
  }
  const result = consumeFunctionArguments();
  if (!isEOF())
    throw unexpected();
  if (result.some((arg) => typeof arg !== "object" || !("simples" in arg)))
    throw new InvalidSelectorError(\`Error while parsing css selector "\${selector}". Did you mean to CSS.escape it?\`);
  return { selector: result, names: Array.from(names) };
}

// packages/isomorphic/selectorParser.ts
var kNestedSelectorNames = /* @__PURE__ */ new Set(["internal:has", "internal:has-not", "internal:and", "internal:or", "internal:chain", "left-of", "right-of", "above", "below", "near"]);
var kNestedSelectorNamesWithDistance = /* @__PURE__ */ new Set(["left-of", "right-of", "above", "below", "near"]);
var customCSSNames = /* @__PURE__ */ new Set(["not", "is", "where", "has", "scope", "light", "visible", "text", "text-matches", "text-is", "has-text", "above", "below", "right-of", "left-of", "near", "nth-match"]);
function parseSelector(selector) {
  var _a;
  const parsedStrings = parseSelectorString(selector);
  const parts = [];
  for (const part of parsedStrings.parts) {
    if (part.name === "css" || part.name === "css:light") {
      if (part.name === "css:light")
        part.body = ":light(" + part.body + ")";
      const parsedCSS = parseCSS(part.body, customCSSNames);
      parts.push({
        name: "css",
        body: parsedCSS.selector,
        source: part.body
      });
      continue;
    }
    if (kNestedSelectorNames.has(part.name)) {
      let innerSelector;
      let distance;
      try {
        const unescaped = JSON.parse("[" + part.body + "]");
        if (!Array.isArray(unescaped) || unescaped.length < 1 || unescaped.length > 2 || typeof unescaped[0] !== "string")
          throw new InvalidSelectorError(\`Malformed selector: \${part.name}=\` + part.body);
        innerSelector = unescaped[0];
        if (unescaped.length === 2) {
          if (typeof unescaped[1] !== "number" || !kNestedSelectorNamesWithDistance.has(part.name))
            throw new InvalidSelectorError(\`Malformed selector: \${part.name}=\` + part.body);
          distance = unescaped[1];
        }
      } catch (e) {
        throw new InvalidSelectorError(\`Malformed selector: \${part.name}=\` + part.body);
      }
      const nested = { name: part.name, source: part.body, body: { parsed: parseSelector(innerSelector), distance } };
      const lastFrame = [...nested.body.parsed.parts].reverse().find((part2) => part2.name === "internal:control" && part2.body === "enter-frame");
      const lastFrameIndex = lastFrame ? nested.body.parsed.parts.indexOf(lastFrame) : -1;
      const outerParts = ((_a = parts[0]) == null ? void 0 : _a.name) === "internal:control" && parts[0].body === "any-frame" ? parts.slice(1) : parts;
      if (lastFrameIndex !== -1 && selectorPartsEqual(nested.body.parsed.parts.slice(0, lastFrameIndex + 1), outerParts.slice(0, lastFrameIndex + 1))) {
        nested.body.parsed.parts.splice(0, lastFrameIndex + 1);
        if (nested.body.parsed.capture !== void 0) {
          if (nested.body.parsed.capture <= lastFrameIndex)
            throw new InvalidSelectorError(\`Can not capture the selector before diving into the frame. Only use * after the last frame has been selected\`);
          nested.body.parsed.capture -= lastFrameIndex + 1;
        }
      }
      parts.push(nested);
      continue;
    }
    parts.push({ ...part, source: part.body });
  }
  if (kNestedSelectorNames.has(parts[0].name))
    throw new InvalidSelectorError(\`"\${parts[0].name}" selector cannot be first\`);
  return {
    capture: parsedStrings.capture,
    parts
  };
}
function selectorPartsEqual(list1, list2) {
  return stringifySelector({ parts: list1 }) === stringifySelector({ parts: list2 });
}
function stringifySelector(selector, forceEngineName) {
  if (typeof selector === "string")
    return selector;
  return selector.parts.map((p, i) => {
    let includeEngine = true;
    if (!forceEngineName && i !== selector.capture) {
      if (p.name === "css")
        includeEngine = false;
      else if (p.name === "xpath" && (p.source.startsWith("//") || p.source.startsWith("..")))
        includeEngine = false;
    }
    const prefix = includeEngine ? p.name + "=" : "";
    return \`\${i === selector.capture ? "*" : ""}\${prefix}\${p.source}\`;
  }).join(" >> ");
}
function visitAllSelectorParts(selector, visitor) {
  const visit = (selector2, nested) => {
    for (const part of selector2.parts) {
      visitor(part, nested);
      if (kNestedSelectorNames.has(part.name))
        visit(part.body.parsed, true);
    }
  };
  visit(selector, false);
}
function parseSelectorString(selector) {
  let index = 0;
  let quote;
  let start = 0;
  const result = { parts: [] };
  const append = () => {
    const part = selector.substring(start, index).trim();
    const eqIndex = part.indexOf("=");
    let name;
    let body;
    if (eqIndex !== -1 && part.substring(0, eqIndex).trim().match(/^[a-zA-Z_0-9-+:*]+$/)) {
      name = part.substring(0, eqIndex).trim();
      body = part.substring(eqIndex + 1);
    } else if (part.length > 1 && part[0] === '"' && part[part.length - 1] === '"') {
      name = "text";
      body = part;
    } else if (part.length > 1 && part[0] === "'" && part[part.length - 1] === "'") {
      name = "text";
      body = part;
    } else if (/^\\(*\\/\\//.test(part) || part.startsWith("..")) {
      name = "xpath";
      body = part;
    } else {
      name = "css";
      body = part;
    }
    let capture = false;
    if (name[0] === "*") {
      capture = true;
      name = name.substring(1);
    }
    result.parts.push({ name, body });
    if (capture) {
      if (result.capture !== void 0)
        throw new InvalidSelectorError(\`Only one of the selectors can capture using * modifier\`);
      result.capture = result.parts.length - 1;
    }
  };
  if (!selector.includes(">>")) {
    index = selector.length;
    append();
    return result;
  }
  const shouldIgnoreTextSelectorQuote = () => {
    const prefix = selector.substring(start, index);
    const match = prefix.match(/^\\s*text\\s*=(.*)$/);
    return !!match && !!match[1];
  };
  while (index < selector.length) {
    const c = selector[index];
    if (c === "\\\\" && index + 1 < selector.length) {
      index += 2;
    } else if (c === quote) {
      quote = void 0;
      index++;
    } else if (!quote && (c === '"' || c === "'" || c === "\`") && !shouldIgnoreTextSelectorQuote()) {
      quote = c;
      index++;
    } else if (!quote && c === ">" && selector[index + 1] === ">") {
      append();
      index += 2;
      start = index;
    } else {
      index++;
    }
  }
  append();
  return result;
}
function parseAttributeSelector(selector, allowUnquotedStrings) {
  let wp = 0;
  let EOL = selector.length === 0;
  const next = () => selector[wp] || "";
  const eat1 = () => {
    const result2 = next();
    ++wp;
    EOL = wp >= selector.length;
    return result2;
  };
  const syntaxError = (stage) => {
    if (EOL)
      throw new InvalidSelectorError(\`Unexpected end of selector while parsing selector \\\`\${selector}\\\`\`);
    throw new InvalidSelectorError(\`Error while parsing selector \\\`\${selector}\\\` - unexpected symbol "\${next()}" at position \${wp}\` + (stage ? " during " + stage : ""));
  };
  function skipSpaces() {
    while (!EOL && /\\s/.test(next()))
      eat1();
  }
  function isCSSNameChar(char) {
    return char >= "\\x80" || char >= "0" && char <= "9" || char >= "A" && char <= "Z" || char >= "a" && char <= "z" || char >= "0" && char <= "9" || char === "_" || char === "-";
  }
  function readIdentifier() {
    let result2 = "";
    skipSpaces();
    while (!EOL && isCSSNameChar(next()))
      result2 += eat1();
    return result2;
  }
  function readQuotedString(quote) {
    let result2 = eat1();
    if (result2 !== quote)
      syntaxError("parsing quoted string");
    while (!EOL && next() !== quote) {
      if (next() === "\\\\")
        eat1();
      result2 += eat1();
    }
    if (next() !== quote)
      syntaxError("parsing quoted string");
    result2 += eat1();
    return result2;
  }
  function readRegularExpression() {
    if (eat1() !== "/")
      syntaxError("parsing regular expression");
    let source = "";
    let inClass = false;
    while (!EOL) {
      if (next() === "\\\\") {
        source += eat1();
        if (EOL)
          syntaxError("parsing regular expression");
      } else if (inClass && next() === "]") {
        inClass = false;
      } else if (!inClass && next() === "[") {
        inClass = true;
      } else if (!inClass && next() === "/") {
        break;
      }
      source += eat1();
    }
    if (eat1() !== "/")
      syntaxError("parsing regular expression");
    let flags = "";
    while (!EOL && next().match(/[dgimsuvy]/))
      flags += eat1();
    try {
      return new RegExp(source, flags);
    } catch (e) {
      throw new InvalidSelectorError(\`Error while parsing selector \\\`\${selector}\\\`: \${e.message}\`);
    }
  }
  function readAttributeToken() {
    let token = "";
    skipSpaces();
    if (next() === \`'\` || next() === \`"\`)
      token = readQuotedString(next()).slice(1, -1);
    else
      token = readIdentifier();
    if (!token)
      syntaxError("parsing property path");
    return token;
  }
  function readOperator() {
    skipSpaces();
    let op = "";
    if (!EOL)
      op += eat1();
    if (!EOL && op !== "=")
      op += eat1();
    if (!["=", "*=", "^=", "$=", "|=", "~="].includes(op))
      syntaxError("parsing operator");
    return op;
  }
  function readAttribute() {
    eat1();
    const jsonPath = [];
    jsonPath.push(readAttributeToken());
    skipSpaces();
    while (next() === ".") {
      eat1();
      jsonPath.push(readAttributeToken());
      skipSpaces();
    }
    if (next() === "]") {
      eat1();
      return { name: jsonPath.join("."), jsonPath, op: "<truthy>", value: null, caseSensitive: false };
    }
    const operator = readOperator();
    let value = void 0;
    let caseSensitive = true;
    skipSpaces();
    if (next() === "/") {
      if (operator !== "=")
        throw new InvalidSelectorError(\`Error while parsing selector \\\`\${selector}\\\` - cannot use \${operator} in attribute with regular expression\`);
      value = readRegularExpression();
    } else if (next() === \`'\` || next() === \`"\`) {
      value = readQuotedString(next()).slice(1, -1);
      skipSpaces();
      if (next() === "i" || next() === "I") {
        caseSensitive = false;
        eat1();
      } else if (next() === "s" || next() === "S") {
        caseSensitive = true;
        eat1();
      }
    } else {
      value = "";
      while (!EOL && (isCSSNameChar(next()) || next() === "+" || next() === "."))
        value += eat1();
      if (value === "true") {
        value = true;
      } else if (value === "false") {
        value = false;
      } else {
        if (!allowUnquotedStrings) {
          value = +value;
          if (Number.isNaN(value))
            syntaxError("parsing attribute value");
        }
      }
    }
    skipSpaces();
    if (next() !== "]")
      syntaxError("parsing attribute value");
    eat1();
    if (operator !== "=" && typeof value !== "string")
      throw new InvalidSelectorError(\`Error while parsing selector \\\`\${selector}\\\` - cannot use \${operator} in attribute with non-string matching value - \${value}\`);
    return { name: jsonPath.join("."), jsonPath, op: operator, value, caseSensitive };
  }
  const result = {
    name: "",
    attributes: []
  };
  result.name = readIdentifier();
  skipSpaces();
  while (next() === "[") {
    result.attributes.push(readAttribute());
    skipSpaces();
  }
  if (!EOL)
    syntaxError(void 0);
  if (!result.name && !result.attributes.length)
    throw new InvalidSelectorError(\`Error while parsing selector \\\`\${selector}\\\` - selector cannot be empty\`);
  return result;
}

// packages/isomorphic/locatorGenerators.ts
function asLocator(lang, selector, isFrameLocator = false) {
  return asLocators(lang, selector, isFrameLocator, 1)[0];
}
function asLocators(lang, selector, isFrameLocator = false, maxOutputSize = 20, preferredQuote) {
  try {
    return innerAsLocators(new generators[lang](preferredQuote), parseSelector(selector), isFrameLocator, maxOutputSize);
  } catch (e) {
    return [selector];
  }
}
function innerAsLocators(factory, parsed, isFrameLocator = false, maxOutputSize = 20) {
  const parts = [...parsed.parts];
  const tokens = [];
  let nextBase = isFrameLocator ? "frame-locator" : "page";
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    const base = nextBase;
    nextBase = "locator";
    if (part.name === "internal:describe")
      continue;
    if (part.name === "nth") {
      if (part.body === "0")
        tokens.push([factory.generateLocator(base, "first", ""), factory.generateLocator(base, "nth", "0")]);
      else if (part.body === "-1")
        tokens.push([factory.generateLocator(base, "last", ""), factory.generateLocator(base, "nth", "-1")]);
      else
        tokens.push([factory.generateLocator(base, "nth", part.body)]);
      continue;
    }
    if (part.name === "visible") {
      const tokenList = [];
      if (part.body === "true")
        tokenList.push(factory.generateLocator(base, "visible", ""));
      tokenList.push(factory.generateLocator(base, "filter-visible", part.body), factory.generateLocator(base, "default", \`visible=\${part.body}\`));
      tokens.push(tokenList);
      continue;
    }
    if (part.name === "internal:text") {
      const { exact, text } = detectExact(part.body);
      tokens.push([factory.generateLocator(base, "text", text, { exact })]);
      continue;
    }
    if (part.name === "internal:has-text") {
      const { exact, text } = detectExact(part.body);
      if (!exact) {
        tokens.push([factory.generateLocator(base, "has-text", text, { exact })]);
        continue;
      }
    }
    if (part.name === "internal:has-not-text") {
      const { exact, text } = detectExact(part.body);
      if (!exact) {
        tokens.push([factory.generateLocator(base, "has-not-text", text, { exact })]);
        continue;
      }
    }
    if (part.name === "internal:has") {
      const inners = innerAsLocators(factory, part.body.parsed, false, maxOutputSize);
      tokens.push(inners.map((inner) => factory.generateLocator(base, "has", inner)));
      continue;
    }
    if (part.name === "internal:has-not") {
      const inners = innerAsLocators(factory, part.body.parsed, false, maxOutputSize);
      tokens.push(inners.map((inner) => factory.generateLocator(base, "hasNot", inner)));
      continue;
    }
    if (part.name === "internal:and") {
      const inners = innerAsLocators(factory, part.body.parsed, false, maxOutputSize);
      tokens.push(inners.map((inner) => factory.generateLocator(base, "and", inner)));
      continue;
    }
    if (part.name === "internal:or") {
      const inners = innerAsLocators(factory, part.body.parsed, false, maxOutputSize);
      tokens.push(inners.map((inner) => factory.generateLocator(base, "or", inner)));
      continue;
    }
    if (part.name === "internal:chain") {
      const inners = innerAsLocators(factory, part.body.parsed, false, maxOutputSize);
      tokens.push(inners.map((inner) => factory.generateLocator(base, "chain", inner)));
      continue;
    }
    if (part.name === "internal:label") {
      const { exact, text } = detectExact(part.body);
      tokens.push([factory.generateLocator(base, "label", text, { exact })]);
      continue;
    }
    if (part.name === "internal:role") {
      const attrSelector = parseAttributeSelector(part.body, true);
      const options = { attrs: [] };
      for (const attr of attrSelector.attributes) {
        if (attr.name === "name" || attr.name === "description") {
          if (typeof attr.value === "string") {
            if (options.exact !== void 0 && options.exact !== attr.caseSensitive)
              throw new Error(\`Conflicting exactness in internal:role selector: \${stringifySelector({ parts: [part] })}\`);
            options.exact = attr.caseSensitive;
          }
          options[attr.name] = attr.value;
        } else {
          if (attr.name === "level" && typeof attr.value === "string")
            attr.value = +attr.value;
          options.attrs.push({ name: attr.name === "include-hidden" ? "includeHidden" : attr.name, value: attr.value });
        }
      }
      tokens.push([factory.generateLocator(base, "role", attrSelector.name, options)]);
      continue;
    }
    if (part.name === "internal:testid") {
      const attrSelector = parseAttributeSelector(part.body, true);
      const { value } = attrSelector.attributes[0];
      tokens.push([factory.generateLocator(base, "test-id", value)]);
      continue;
    }
    if (part.name === "internal:attr") {
      const attrSelector = parseAttributeSelector(part.body, true);
      const { name, value, caseSensitive } = attrSelector.attributes[0];
      const text = value;
      const exact = !!caseSensitive;
      if (name === "placeholder") {
        tokens.push([factory.generateLocator(base, "placeholder", text, { exact })]);
        continue;
      }
      if (name === "alt") {
        tokens.push([factory.generateLocator(base, "alt", text, { exact })]);
        continue;
      }
      if (name === "title") {
        tokens.push([factory.generateLocator(base, "title", text, { exact })]);
        continue;
      }
    }
    if (part.name === "internal:control" && part.body === "any-frame") {
      tokens.push([factory.generateLocator(base, "any-frame", "")]);
      nextBase = "frame-locator";
      continue;
    }
    if (part.name === "internal:control" && part.body === "enter-frame") {
      const lastTokens = tokens[tokens.length - 1];
      const lastPart = parts[index - 1];
      const transformed = lastTokens.map((token) => factory.chainLocators([token, factory.generateLocator(base, "frame", "")]));
      if (["xpath", "css"].includes(lastPart.name)) {
        transformed.push(
          factory.generateLocator(base, "frame-locator", stringifySelector({ parts: [lastPart] })),
          factory.generateLocator(base, "frame-locator", stringifySelector({ parts: [lastPart] }, true))
        );
      }
      lastTokens.splice(0, lastTokens.length, ...transformed);
      nextBase = "frame-locator";
      continue;
    }
    const nextPart = parts[index + 1];
    const selectorPart = stringifySelector({ parts: [part] });
    const locatorPart = factory.generateLocator(base, "default", selectorPart);
    if (nextPart && ["internal:has-text", "internal:has-not-text"].includes(nextPart.name)) {
      const { exact, text } = detectExact(nextPart.body);
      if (!exact) {
        const nextLocatorPart = factory.generateLocator("locator", nextPart.name === "internal:has-text" ? "has-text" : "has-not-text", text, { exact });
        const options = {};
        if (nextPart.name === "internal:has-text")
          options.hasText = text;
        else
          options.hasNotText = text;
        const combinedPart = factory.generateLocator(base, "default", selectorPart, options);
        tokens.push([factory.chainLocators([locatorPart, nextLocatorPart]), combinedPart]);
        index++;
        continue;
      }
    }
    let locatorPartWithEngine;
    if (["xpath", "css"].includes(part.name)) {
      const selectorPart2 = stringifySelector(
        { parts: [part] },
        /* forceEngineName */
        true
      );
      locatorPartWithEngine = factory.generateLocator(base, "default", selectorPart2);
    }
    tokens.push([locatorPart, locatorPartWithEngine].filter(Boolean));
  }
  return combineTokens(factory, tokens, maxOutputSize);
}
function combineTokens(factory, tokens, maxOutputSize) {
  const currentTokens = tokens.map(() => "");
  const result = [];
  const visit = (index) => {
    if (index === tokens.length) {
      result.push(factory.chainLocators(currentTokens));
      return result.length < maxOutputSize;
    }
    for (const taken of tokens[index]) {
      currentTokens[index] = taken;
      if (!visit(index + 1))
        return false;
    }
    return true;
  };
  visit(0);
  return result;
}
function detectExact(text) {
  let exact = false;
  const match = text.match(/^\\/(.*)\\/([dgimsuvy]*)$/);
  if (match)
    return { text: new RegExp(match[1], match[2]) };
  if (text.endsWith('"')) {
    text = JSON.parse(text);
    exact = true;
  } else if (text.endsWith('"s')) {
    text = JSON.parse(text.substring(0, text.length - 1));
    exact = true;
  } else if (text.endsWith('"i')) {
    text = JSON.parse(text.substring(0, text.length - 1));
    exact = false;
  }
  return { exact, text };
}
var JavaScriptLocatorFactory = class {
  constructor(preferredQuote) {
    this.preferredQuote = preferredQuote;
  }
  generateLocator(base, kind, body, options = {}) {
    switch (kind) {
      case "default":
        if (options.hasText !== void 0)
          return \`locator(\${this.quote(body)}, { hasText: \${this.toHasText(options.hasText)} })\`;
        if (options.hasNotText !== void 0)
          return \`locator(\${this.quote(body)}, { hasNotText: \${this.toHasText(options.hasNotText)} })\`;
        return \`locator(\${this.quote(body)})\`;
      case "frame-locator":
        return \`frameLocator(\${this.quote(body)})\`;
      case "frame":
        return \`contentFrame()\`;
      case "any-frame":
        return \`frameLocator()\`;
      case "nth":
        return \`nth(\${body})\`;
      case "first":
        return \`first()\`;
      case "last":
        return \`last()\`;
      case "visible":
        return \`visible()\`;
      case "filter-visible":
        return \`filter({ visible: \${body === "true" ? "true" : "false"} })\`;
      case "role":
        const attrs = [];
        if (isRegExp(options.name))
          attrs.push(\`name: \${this.regexToSourceString(options.name)}\`);
        else if (typeof options.name === "string")
          attrs.push(\`name: \${this.quote(options.name)}\`);
        if (isRegExp(options.description))
          attrs.push(\`description: \${this.regexToSourceString(options.description)}\`);
        else if (typeof options.description === "string")
          attrs.push(\`description: \${this.quote(options.description)}\`);
        if (options.exact && (typeof options.name === "string" || typeof options.description === "string"))
          attrs.push(\`exact: true\`);
        for (const { name, value } of options.attrs)
          attrs.push(\`\${name}: \${typeof value === "string" ? this.quote(value) : value}\`);
        const attrString = attrs.length ? \`, { \${attrs.join(", ")} }\` : "";
        return \`getByRole(\${this.quote(body)}\${attrString})\`;
      case "has-text":
        return \`filter({ hasText: \${this.toHasText(body)} })\`;
      case "has-not-text":
        return \`filter({ hasNotText: \${this.toHasText(body)} })\`;
      case "has":
        return \`filter({ has: \${body} })\`;
      case "hasNot":
        return \`filter({ hasNot: \${body} })\`;
      case "and":
        return \`and(\${body})\`;
      case "or":
        return \`or(\${body})\`;
      case "chain":
        return \`locator(\${body})\`;
      case "test-id":
        return \`getByTestId(\${this.toTestIdValue(body)})\`;
      case "text":
        return this.toCallWithExact("getByText", body, !!options.exact);
      case "alt":
        return this.toCallWithExact("getByAltText", body, !!options.exact);
      case "placeholder":
        return this.toCallWithExact("getByPlaceholder", body, !!options.exact);
      case "label":
        return this.toCallWithExact("getByLabel", body, !!options.exact);
      case "title":
        return this.toCallWithExact("getByTitle", body, !!options.exact);
      default:
        throw new Error("Unknown selector kind " + kind);
    }
  }
  chainLocators(locators) {
    return locators.join(".");
  }
  regexToSourceString(re) {
    return normalizeEscapedRegexQuotes(String(re));
  }
  toCallWithExact(method, body, exact) {
    if (isRegExp(body))
      return \`\${method}(\${this.regexToSourceString(body)})\`;
    return exact ? \`\${method}(\${this.quote(body)}, { exact: true })\` : \`\${method}(\${this.quote(body)})\`;
  }
  toHasText(body) {
    if (isRegExp(body))
      return this.regexToSourceString(body);
    return this.quote(body);
  }
  toTestIdValue(value) {
    if (isRegExp(value))
      return this.regexToSourceString(value);
    return this.quote(value);
  }
  quote(text) {
    var _a;
    return escapeWithQuotes(text, (_a = this.preferredQuote) != null ? _a : "'");
  }
};
var PythonLocatorFactory = class {
  generateLocator(base, kind, body, options = {}) {
    switch (kind) {
      case "default":
        if (options.hasText !== void 0)
          return \`locator(\${this.quote(body)}, has_text=\${this.toHasText(options.hasText)})\`;
        if (options.hasNotText !== void 0)
          return \`locator(\${this.quote(body)}, has_not_text=\${this.toHasText(options.hasNotText)})\`;
        return \`locator(\${this.quote(body)})\`;
      case "frame-locator":
        return \`frame_locator(\${this.quote(body)})\`;
      case "frame":
        return \`content_frame\`;
      case "any-frame":
        return \`frame_locator()\`;
      case "nth":
        return \`nth(\${body})\`;
      case "first":
        return \`first\`;
      case "last":
        return \`last\`;
      case "visible":
        return \`visible\`;
      case "filter-visible":
        return \`filter(visible=\${body === "true" ? "True" : "False"})\`;
      case "role":
        const attrs = [];
        if (isRegExp(options.name))
          attrs.push(\`name=\${this.regexToString(options.name)}\`);
        else if (typeof options.name === "string")
          attrs.push(\`name=\${this.quote(options.name)}\`);
        if (isRegExp(options.description))
          attrs.push(\`description=\${this.regexToString(options.description)}\`);
        else if (typeof options.description === "string")
          attrs.push(\`description=\${this.quote(options.description)}\`);
        if (options.exact && (typeof options.name === "string" || typeof options.description === "string"))
          attrs.push(\`exact=True\`);
        for (const { name, value } of options.attrs) {
          let valueString = typeof value === "string" ? this.quote(value) : value;
          if (typeof value === "boolean")
            valueString = value ? "True" : "False";
          attrs.push(\`\${toSnakeCase(name)}=\${valueString}\`);
        }
        const attrString = attrs.length ? \`, \${attrs.join(", ")}\` : "";
        return \`get_by_role(\${this.quote(body)}\${attrString})\`;
      case "has-text":
        return \`filter(has_text=\${this.toHasText(body)})\`;
      case "has-not-text":
        return \`filter(has_not_text=\${this.toHasText(body)})\`;
      case "has":
        return \`filter(has=\${body})\`;
      case "hasNot":
        return \`filter(has_not=\${body})\`;
      case "and":
        return \`and_(\${body})\`;
      case "or":
        return \`or_(\${body})\`;
      case "chain":
        return \`locator(\${body})\`;
      case "test-id":
        return \`get_by_test_id(\${this.toTestIdValue(body)})\`;
      case "text":
        return this.toCallWithExact("get_by_text", body, !!options.exact);
      case "alt":
        return this.toCallWithExact("get_by_alt_text", body, !!options.exact);
      case "placeholder":
        return this.toCallWithExact("get_by_placeholder", body, !!options.exact);
      case "label":
        return this.toCallWithExact("get_by_label", body, !!options.exact);
      case "title":
        return this.toCallWithExact("get_by_title", body, !!options.exact);
      default:
        throw new Error("Unknown selector kind " + kind);
    }
  }
  chainLocators(locators) {
    return locators.join(".");
  }
  regexToString(body) {
    const suffix = regexFlagsSuffix(body, "re", regexFlagNames.python);
    return \`re.compile(r"\${normalizeEscapedRegexQuotes(body.source).replace(/\\\\\\//, "/").replace(/"/g, '\\\\"')}"\${suffix})\`;
  }
  toCallWithExact(method, body, exact) {
    if (isRegExp(body))
      return \`\${method}(\${this.regexToString(body)})\`;
    if (exact)
      return \`\${method}(\${this.quote(body)}, exact=True)\`;
    return \`\${method}(\${this.quote(body)})\`;
  }
  toHasText(body) {
    if (isRegExp(body))
      return this.regexToString(body);
    return \`\${this.quote(body)}\`;
  }
  toTestIdValue(value) {
    if (isRegExp(value))
      return this.regexToString(value);
    return this.quote(value);
  }
  quote(text) {
    return escapeWithQuotes(text, '"');
  }
};
var JavaLocatorFactory = class {
  generateLocator(base, kind, body, options = {}) {
    let clazz;
    switch (base) {
      case "page":
        clazz = "Page";
        break;
      case "frame-locator":
        clazz = "FrameLocator";
        break;
      case "locator":
        clazz = "Locator";
        break;
    }
    switch (kind) {
      case "default":
        if (options.hasText !== void 0)
          return \`locator(\${this.quote(body)}, new \${clazz}.LocatorOptions().setHasText(\${this.toHasText(options.hasText)}))\`;
        if (options.hasNotText !== void 0)
          return \`locator(\${this.quote(body)}, new \${clazz}.LocatorOptions().setHasNotText(\${this.toHasText(options.hasNotText)}))\`;
        return \`locator(\${this.quote(body)})\`;
      case "frame-locator":
        return \`frameLocator(\${this.quote(body)})\`;
      case "frame":
        return \`contentFrame()\`;
      case "any-frame":
        return \`frameLocator()\`;
      case "nth":
        return \`nth(\${body})\`;
      case "first":
        return \`first()\`;
      case "last":
        return \`last()\`;
      case "visible":
        return \`visible()\`;
      case "filter-visible":
        return \`filter(new \${clazz}.FilterOptions().setVisible(\${body === "true" ? "true" : "false"}))\`;
      case "role":
        const attrs = [];
        if (isRegExp(options.name))
          attrs.push(\`.setName(\${this.regexToString(options.name)})\`);
        else if (typeof options.name === "string")
          attrs.push(\`.setName(\${this.quote(options.name)})\`);
        if (isRegExp(options.description))
          attrs.push(\`.setDescription(\${this.regexToString(options.description)})\`);
        else if (typeof options.description === "string")
          attrs.push(\`.setDescription(\${this.quote(options.description)})\`);
        if (options.exact && (typeof options.name === "string" || typeof options.description === "string"))
          attrs.push(\`.setExact(true)\`);
        for (const { name, value } of options.attrs)
          attrs.push(\`.set\${toTitleCase(name)}(\${typeof value === "string" ? this.quote(value) : value})\`);
        const attrString = attrs.length ? \`, new \${clazz}.GetByRoleOptions()\${attrs.join("")}\` : "";
        return \`getByRole(AriaRole.\${toSnakeCase(body).toUpperCase()}\${attrString})\`;
      case "has-text":
        return \`filter(new \${clazz}.FilterOptions().setHasText(\${this.toHasText(body)}))\`;
      case "has-not-text":
        return \`filter(new \${clazz}.FilterOptions().setHasNotText(\${this.toHasText(body)}))\`;
      case "has":
        return \`filter(new \${clazz}.FilterOptions().setHas(\${body}))\`;
      case "hasNot":
        return \`filter(new \${clazz}.FilterOptions().setHasNot(\${body}))\`;
      case "and":
        return \`and(\${body})\`;
      case "or":
        return \`or(\${body})\`;
      case "chain":
        return \`locator(\${body})\`;
      case "test-id":
        return \`getByTestId(\${this.toTestIdValue(body)})\`;
      case "text":
        return this.toCallWithExact(clazz, "getByText", body, !!options.exact);
      case "alt":
        return this.toCallWithExact(clazz, "getByAltText", body, !!options.exact);
      case "placeholder":
        return this.toCallWithExact(clazz, "getByPlaceholder", body, !!options.exact);
      case "label":
        return this.toCallWithExact(clazz, "getByLabel", body, !!options.exact);
      case "title":
        return this.toCallWithExact(clazz, "getByTitle", body, !!options.exact);
      default:
        throw new Error("Unknown selector kind " + kind);
    }
  }
  chainLocators(locators) {
    return locators.join(".");
  }
  regexToString(body) {
    const suffix = regexFlagsSuffix(body, "Pattern", regexFlagNames.java);
    return \`Pattern.compile(\${this.quote(normalizeEscapedRegexQuotes(body.source))}\${suffix})\`;
  }
  toCallWithExact(clazz, method, body, exact) {
    if (isRegExp(body))
      return \`\${method}(\${this.regexToString(body)})\`;
    if (exact)
      return \`\${method}(\${this.quote(body)}, new \${clazz}.\${toTitleCase(method)}Options().setExact(true))\`;
    return \`\${method}(\${this.quote(body)})\`;
  }
  toHasText(body) {
    if (isRegExp(body))
      return this.regexToString(body);
    return this.quote(body);
  }
  toTestIdValue(value) {
    if (isRegExp(value))
      return this.regexToString(value);
    return this.quote(value);
  }
  quote(text) {
    return escapeWithQuotes(text, '"');
  }
};
var CSharpLocatorFactory = class {
  generateLocator(base, kind, body, options = {}) {
    switch (kind) {
      case "default":
        if (options.hasText !== void 0)
          return \`Locator(\${this.quote(body)}, new() { \${this.toHasText(options.hasText)} })\`;
        if (options.hasNotText !== void 0)
          return \`Locator(\${this.quote(body)}, new() { \${this.toHasNotText(options.hasNotText)} })\`;
        return \`Locator(\${this.quote(body)})\`;
      case "frame-locator":
        return \`FrameLocator(\${this.quote(body)})\`;
      case "frame":
        return \`ContentFrame\`;
      case "any-frame":
        return \`FrameLocator()\`;
      case "nth":
        return \`Nth(\${body})\`;
      case "first":
        return \`First\`;
      case "last":
        return \`Last\`;
      case "visible":
        return \`Visible\`;
      case "filter-visible":
        return \`Filter(new() { Visible = \${body === "true" ? "true" : "false"} })\`;
      case "role":
        const attrs = [];
        if (isRegExp(options.name))
          attrs.push(\`NameRegex = \${this.regexToString(options.name)}\`);
        else if (typeof options.name === "string")
          attrs.push(\`Name = \${this.quote(options.name)}\`);
        if (isRegExp(options.description))
          attrs.push(\`DescriptionRegex = \${this.regexToString(options.description)}\`);
        else if (typeof options.description === "string")
          attrs.push(\`Description = \${this.quote(options.description)}\`);
        if (options.exact && (typeof options.name === "string" || typeof options.description === "string"))
          attrs.push(\`Exact = true\`);
        for (const { name, value } of options.attrs)
          attrs.push(\`\${toTitleCase(name)} = \${typeof value === "string" ? this.quote(value) : value}\`);
        const attrString = attrs.length ? \`, new() { \${attrs.join(", ")} }\` : "";
        return \`GetByRole(AriaRole.\${toTitleCase(body)}\${attrString})\`;
      case "has-text":
        return \`Filter(new() { \${this.toHasText(body)} })\`;
      case "has-not-text":
        return \`Filter(new() { \${this.toHasNotText(body)} })\`;
      case "has":
        return \`Filter(new() { Has = \${body} })\`;
      case "hasNot":
        return \`Filter(new() { HasNot = \${body} })\`;
      case "and":
        return \`And(\${body})\`;
      case "or":
        return \`Or(\${body})\`;
      case "chain":
        return \`Locator(\${body})\`;
      case "test-id":
        return \`GetByTestId(\${this.toTestIdValue(body)})\`;
      case "text":
        return this.toCallWithExact("GetByText", body, !!options.exact);
      case "alt":
        return this.toCallWithExact("GetByAltText", body, !!options.exact);
      case "placeholder":
        return this.toCallWithExact("GetByPlaceholder", body, !!options.exact);
      case "label":
        return this.toCallWithExact("GetByLabel", body, !!options.exact);
      case "title":
        return this.toCallWithExact("GetByTitle", body, !!options.exact);
      default:
        throw new Error("Unknown selector kind " + kind);
    }
  }
  chainLocators(locators) {
    return locators.join(".");
  }
  regexToString(body) {
    const suffix = regexFlagsSuffix(body, "RegexOptions", regexFlagNames.csharp);
    return \`new Regex(\${this.quote(normalizeEscapedRegexQuotes(body.source))}\${suffix})\`;
  }
  toCallWithExact(method, body, exact) {
    if (isRegExp(body))
      return \`\${method}(\${this.regexToString(body)})\`;
    if (exact)
      return \`\${method}(\${this.quote(body)}, new() { Exact = true })\`;
    return \`\${method}(\${this.quote(body)})\`;
  }
  toHasText(body) {
    if (isRegExp(body))
      return \`HasTextRegex = \${this.regexToString(body)}\`;
    return \`HasText = \${this.quote(body)}\`;
  }
  toTestIdValue(value) {
    if (isRegExp(value))
      return this.regexToString(value);
    return this.quote(value);
  }
  toHasNotText(body) {
    if (isRegExp(body))
      return \`HasNotTextRegex = \${this.regexToString(body)}\`;
    return \`HasNotText = \${this.quote(body)}\`;
  }
  quote(text) {
    return escapeWithQuotes(text, '"');
  }
};
var JsonlLocatorFactory = class {
  generateLocator(base, kind, body, options = {}) {
    return JSON.stringify({
      kind,
      body,
      options
    });
  }
  chainLocators(locators) {
    const objects = locators.map((l) => JSON.parse(l));
    for (let i = 0; i < objects.length - 1; ++i) {
      let tail = objects[i];
      while (tail.next)
        tail = tail.next;
      tail.next = objects[i + 1];
    }
    return JSON.stringify(objects[0]);
  }
};
var generators = {
  javascript: JavaScriptLocatorFactory,
  python: PythonLocatorFactory,
  java: JavaLocatorFactory,
  csharp: CSharpLocatorFactory,
  jsonl: JsonlLocatorFactory
};
var regexFlagNames = {
  python: { i: "IGNORECASE", m: "MULTILINE", s: "DOTALL" },
  java: { i: "CASE_INSENSITIVE", m: "MULTILINE", s: "DOTALL" },
  csharp: { i: "IgnoreCase", m: "Multiline", s: "Singleline" }
};
function regexFlagsSuffix(body, flagsEnum, names) {
  const flags = [...body.flags].filter((flag) => flag in names).map((flag) => \`\${flagsEnum}.\${names[flag]}\`);
  return flags.length ? \`, \${flags.join(" | ")}\` : "";
}
function isRegExp(obj) {
  return obj instanceof RegExp;
}

// packages/isomorphic/locatorUtils.ts
function getByAttributeTextSelector(attrName, text, options) {
  return \`internal:attr=[\${attrName}=\${escapeForAttributeSelector(text, (options == null ? void 0 : options.exact) || false)}]\`;
}
function splitTestIdAttributeNames(testIdAttributeName) {
  return testIdAttributeName.split(",");
}
function encodeTestIdAttributeName(testIdAttributeName) {
  return testIdAttributeName.includes(",") ? JSON.stringify(testIdAttributeName) : testIdAttributeName;
}
function getByTestIdSelector(testIdAttributeName, testId) {
  return \`internal:testid=[\${encodeTestIdAttributeName(testIdAttributeName)}=\${escapeForAttributeSelector(testId, true)}]\`;
}
function getByLabelSelector(text, options) {
  return "internal:label=" + escapeForTextSelector(text, !!(options == null ? void 0 : options.exact));
}
function getByAltTextSelector(text, options) {
  return getByAttributeTextSelector("alt", text, options);
}
function getByTitleSelector(text, options) {
  return getByAttributeTextSelector("title", text, options);
}
function getByPlaceholderSelector(text, options) {
  return getByAttributeTextSelector("placeholder", text, options);
}
function getByTextSelector(text, options) {
  return "internal:text=" + escapeForTextSelector(text, !!(options == null ? void 0 : options.exact));
}
function getByRoleSelector(role, options = {}) {
  const props = [];
  if (options.checked !== void 0)
    props.push(["checked", String(options.checked)]);
  if (options.disabled !== void 0)
    props.push(["disabled", String(options.disabled)]);
  if (options.selected !== void 0)
    props.push(["selected", String(options.selected)]);
  if (options.expanded !== void 0)
    props.push(["expanded", String(options.expanded)]);
  if (options.includeHidden !== void 0)
    props.push(["include-hidden", String(options.includeHidden)]);
  if (options.level !== void 0)
    props.push(["level", String(options.level)]);
  if (options.name !== void 0)
    props.push(["name", escapeForAttributeSelector(options.name, !!options.exact)]);
  if (options.description !== void 0)
    props.push(["description", escapeForAttributeSelector(options.description, !!options.exact)]);
  if (options.pressed !== void 0)
    props.push(["pressed", String(options.pressed)]);
  return \`internal:role=\${role}\${props.map(([n, v]) => \`[\${n}=\${v}]\`).join("")}\`;
}

// packages/injected/src/ariaSnapshotDistiller.ts
function distillAriaSnapshot(snapshot, options) {
  runPlugins(snapshot, options.mode === "ai" ? aiPlugins : normalizePlugins, options);
}
function runPlugins(snapshot, plugins, options) {
  var _a, _b;
  const ctx = { snapshot, depth: -1, maxDepth: options.depth, ancestors: [], pendingContentRefs: /* @__PURE__ */ new Set() };
  const traverse = (node, depth) => {
    const children = [];
    const visitChild = (child) => {
      var _a2, _b2;
      if (typeof child === "string") {
        children.push(child);
        return;
      }
      ctx.depth = depth + 1;
      for (const plugin of plugins) {
        const result = (_a2 = plugin.enter) == null ? void 0 : _a2.call(plugin, child, ctx);
        if (result === "remove")
          return;
        if (result === "unwrap") {
          child.children.forEach(visitChild);
          return;
        }
      }
      traverse(child, depth + 1);
      ctx.depth = depth + 1;
      for (const plugin of plugins) {
        const result = (_b2 = plugin.exit) == null ? void 0 : _b2.call(plugin, child, ctx);
        if (result === "remove")
          return;
        if (result === "unwrap") {
          children.push(...child.children);
          return;
        }
      }
      children.push(child);
    };
    ctx.ancestors.push(node);
    node.children.forEach(visitChild);
    ctx.ancestors.pop();
    node.children = children;
  };
  for (const plugin of plugins)
    (_a = plugin.enter) == null ? void 0 : _a.call(plugin, snapshot.root, ctx);
  traverse(snapshot.root, -1);
  ctx.depth = -1;
  for (const plugin of plugins)
    (_b = plugin.exit) == null ? void 0 : _b.call(plugin, snapshot.root, ctx);
}
function isLeafGeneric(node) {
  return node.role === "generic" && node.children.every((child) => typeof child === "string");
}
function isClickTargetRoot(node, ctx) {
  return !!node.ref && hasPointerCursor(node) && !ctx.ancestors.some((ancestor) => !!ancestor.ref && hasPointerCursor(ancestor));
}
var mergeStringChildren = {
  name: "mergeStringChildren",
  exit(node) {
    const children = [];
    const buffer = [];
    const flush = () => {
      if (!buffer.length)
        return;
      const text = normalizeWhiteSpace(buffer.join(""));
      if (text)
        children.push(text);
      buffer.length = 0;
    };
    for (const child of node.children) {
      if (typeof child === "string") {
        buffer.push(child);
      } else {
        flush();
        children.push(child);
      }
    }
    flush();
    node.children = children;
    if (node.children.length === 1 && node.children[0] === node.name)
      node.children = [];
  }
};
var unwrapSingleChildGenerics = {
  name: "unwrapSingleChildGenerics",
  exit(node, ctx) {
    if (node.role !== "generic" || node.name || node.children.length > 1 || !node.children.every((child) => typeof child !== "string" && !!child.ref))
      return;
    if (!node.children.length && isClickTargetRoot(node, ctx))
      return;
    return "unwrap";
  }
};
var removeNamelessImages = {
  name: "removeNamelessImages",
  exit(node, ctx) {
    if (node.role === "img" && !node.name && !node.children.length && !isClickTargetRoot(node, ctx))
      return "remove";
  }
};
var rolesWithIdentifyingNames = /* @__PURE__ */ new Set([
  "alertdialog",
  "dialog",
  "banner",
  "complementary",
  "contentinfo",
  "form",
  "main",
  "navigation",
  "region",
  "search",
  "application",
  "document",
  "figure",
  "group",
  "grid",
  "listbox",
  "menu",
  "menubar",
  "radiogroup",
  "tablist",
  "tabpanel",
  "toolbar",
  "tree",
  "treegrid",
  "table",
  "columnheader",
  "rowheader"
]);
var removeRedundantNames = {
  name: "removeRedundantNames",
  enter(node, ctx) {
    var _a;
    if (!node.ref)
      return;
    for (const ref of ((_a = ctx.snapshot.info.get(node.ref)) == null ? void 0 : _a.nameFromContentRefs) || [])
      ctx.pendingContentRefs.add(ref);
    const beyondDepth = !!ctx.maxDepth && ctx.depth > ctx.maxDepth;
    if (!beyondDepth && !isLeafGeneric(node))
      ctx.pendingContentRefs.delete(node.ref);
  },
  exit(node, ctx) {
    var _a;
    if (!node.ref)
      return;
    const nameFromContentRefs = (_a = ctx.snapshot.info.get(node.ref)) == null ? void 0 : _a.nameFromContentRefs;
    if (!(nameFromContentRefs == null ? void 0 : nameFromContentRefs.length))
      return;
    if (!rolesWithIdentifyingNames.has(node.role) && nameFromContentRefs.every((ref) => !ctx.pendingContentRefs.has(ref))) {
      node.name = "";
    } else {
      for (const ref of nameFromContentRefs)
        ctx.pendingContentRefs.delete(ref);
    }
  }
};
var removeNameRepeatingChild = {
  name: "removeNameRepeatingChild",
  exit(node, ctx) {
    const parent = ctx.ancestors[ctx.ancestors.length - 1];
    if (!(parent == null ? void 0 : parent.name) || node.role !== "generic" || node.active || Object.keys(node.props).length)
      return;
    const singleTextChild = node.children.length === 1 && typeof node.children[0] === "string" ? node.children[0] : void 0;
    const text = node.name ? node.children.length ? void 0 : node.name : singleTextChild;
    if (text && text === parent.name) {
      if (node.ref)
        ctx.pendingContentRefs.add(node.ref);
      return "remove";
    }
  }
};
var inlineTextIntoGeneric = {
  name: "inlineTextIntoGeneric",
  exit(node) {
    if (node.role !== "generic" || Object.keys(node.props).length || node.children.length !== 1)
      return;
    const child = node.children[0];
    if (typeof child === "string")
      return;
    if (child.role !== "generic" || child.name || child.active || Object.keys(child.props).length)
      return;
    if (child.children.length === 1 && typeof child.children[0] === "string")
      node.children = [child.children[0]];
  }
};
var normalizePlugins = [
  mergeStringChildren,
  unwrapSingleChildGenerics
];
var aiPlugins = [
  mergeStringChildren,
  removeNamelessImages,
  removeRedundantNames,
  inlineTextIntoGeneric,
  removeNameRepeatingChild,
  unwrapSingleChildGenerics
];

// packages/injected/src/domUtils.ts
var globalOptions = {};
function setGlobalOptions(options) {
  globalOptions = options;
}
function isInsideScope(scope, element) {
  while (element) {
    if (scope.contains(element))
      return true;
    element = enclosingShadowHost(element);
  }
  return false;
}
function parentElementOrShadowHost(element) {
  if (element.parentElement)
    return element.parentElement;
  if (!element.parentNode)
    return;
  if (element.parentNode.nodeType === 11 && element.parentNode.host)
    return element.parentNode.host;
}
function isElementInert(element) {
  for (let e = element; e; e = parentElementOrShadowHost(e)) {
    if (e.hasAttribute("inert"))
      return true;
  }
  return false;
}
function enclosingShadowRootOrDocument(element) {
  let node = element;
  while (node.parentNode)
    node = node.parentNode;
  if (node.nodeType === 11 || node.nodeType === 9)
    return node;
}
function enclosingShadowHost(element) {
  while (element.parentElement)
    element = element.parentElement;
  return parentElementOrShadowHost(element);
}
function closestCrossShadow(element, css, scope) {
  while (element) {
    const closest = element.closest(css);
    if (scope && closest !== scope && (closest == null ? void 0 : closest.contains(scope)))
      return;
    if (closest)
      return closest;
    element = enclosingShadowHost(element);
  }
}
function getElementComputedStyle(element, pseudo) {
  const cache = pseudo === "::before" ? cacheStyleBefore : pseudo === "::after" ? cacheStyleAfter : cacheStyle;
  if (cache && cache.has(element))
    return cache.get(element);
  const style = element.ownerDocument && element.ownerDocument.defaultView ? element.ownerDocument.defaultView.getComputedStyle(element, pseudo) : void 0;
  cache == null ? void 0 : cache.set(element, style);
  return style;
}
function isElementStyleVisibilityVisible(element, style) {
  const cached = cacheStyleVisibility == null ? void 0 : cacheStyleVisibility.get(element);
  if (cached !== void 0)
    return cached;
  const result = computeElementStyleVisibilityVisible(element, style);
  cacheStyleVisibility == null ? void 0 : cacheStyleVisibility.set(element, result);
  return result;
}
function computeElementStyleVisibilityVisible(element, style) {
  style = style != null ? style : getElementComputedStyle(element);
  if (!style)
    return true;
  if (!element.checkVisibility() && !isWebKitListBoxOptionVisible(element, style))
    return false;
  if (style.visibility !== "visible")
    return false;
  return true;
}
function isListBoxSelect(select) {
  return select.multiple || select.size > 1;
}
function isWebKitListBoxOptionVisible(element, style) {
  var _a;
  if (globalOptions.browserNameForWorkarounds !== "webkit" || element.nodeName !== "OPTION" || style.display === "none")
    return false;
  const select = element.closest("select");
  if (!select || !isListBoxSelect(select))
    return false;
  for (let e = element.parentElement; e && e !== select; e = e.parentElement) {
    if (((_a = getElementComputedStyle(e)) == null ? void 0 : _a.display) === "none")
      return false;
  }
  return isElementStyleVisibilityVisible(select);
}
function computeBox(element) {
  const style = getElementComputedStyle(element);
  if (!style)
    return { visible: true, inline: false };
  const cursor = style.cursor;
  if (style.display === "contents") {
    for (let child = element.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 1 && isElementVisible(child))
        return { visible: true, inline: false, cursor };
      if (child.nodeType === 3 && isVisibleTextNode(child))
        return { visible: true, inline: true, cursor };
    }
    return { visible: false, inline: false, cursor };
  }
  if (!isElementStyleVisibilityVisible(element, style))
    return { cursor, visible: false, inline: false };
  const rect = element.getBoundingClientRect();
  return { cursor, visible: rect.width > 0 && rect.height > 0, inline: style.display === "inline" };
}
function isElementVisible(element) {
  return computeBox(element).visible;
}
var kTextNodeRange = /* @__PURE__ */ Symbol("playwrightTextNodeRange");
function isVisibleTextNode(node) {
  var _a;
  const document = node.ownerDocument;
  const range = (_a = document[kTextNodeRange]) != null ? _a : document[kTextNodeRange] = document.createRange();
  range.selectNode(node);
  const rect = range.getBoundingClientRect();
  const result = rect.width > 0 && rect.height > 0;
  range.setStart(document, 0);
  range.collapse(true);
  return result;
}
function elementSafeTagName(element) {
  const tagName = element.tagName;
  if (typeof tagName === "string") {
    const firstCharCode = tagName.charCodeAt(0);
    if (firstCharCode >= 97 && firstCharCode <= 122)
      return tagName.toUpperCase();
    return tagName;
  }
  if (element instanceof HTMLFormElement)
    return "FORM";
  return element.tagName.toUpperCase();
}
var cacheStyle;
var cacheStyleBefore;
var cacheStyleAfter;
var cacheStyleVisibility;
var cachesCounter = 0;
function beginDOMCaches() {
  ++cachesCounter;
  cacheStyle != null ? cacheStyle : cacheStyle = /* @__PURE__ */ new Map();
  cacheStyleBefore != null ? cacheStyleBefore : cacheStyleBefore = /* @__PURE__ */ new Map();
  cacheStyleAfter != null ? cacheStyleAfter : cacheStyleAfter = /* @__PURE__ */ new Map();
  cacheStyleVisibility != null ? cacheStyleVisibility : cacheStyleVisibility = /* @__PURE__ */ new Map();
}
function endDOMCaches() {
  if (!--cachesCounter) {
    cacheStyle = void 0;
    cacheStyleBefore = void 0;
    cacheStyleAfter = void 0;
    cacheStyleVisibility = void 0;
  }
}

// packages/injected/src/roleUtils.ts
function hasExplicitAccessibleName(e) {
  return e.hasAttribute("aria-label") || e.hasAttribute("aria-labelledby");
}
var kAncestorPreventingLandmark = "article:not([role]), aside:not([role]), main:not([role]), nav:not([role]), section:not([role]), [role=article], [role=complementary], [role=main], [role=navigation], [role=region]";
var kGlobalAriaAttributes = [
  ["aria-atomic", void 0],
  ["aria-busy", void 0],
  ["aria-controls", void 0],
  ["aria-current", void 0],
  ["aria-describedby", void 0],
  ["aria-details", void 0],
  // Global use deprecated in ARIA 1.2
  // ['aria-disabled', undefined],
  ["aria-dropeffect", void 0],
  // Global use deprecated in ARIA 1.2
  // ['aria-errormessage', undefined],
  ["aria-flowto", void 0],
  ["aria-grabbed", void 0],
  // Global use deprecated in ARIA 1.2
  // ['aria-haspopup', undefined],
  ["aria-hidden", void 0],
  // Global use deprecated in ARIA 1.2
  // ['aria-invalid', undefined],
  ["aria-keyshortcuts", void 0],
  ["aria-label", ["caption", "code", "deletion", "emphasis", "generic", "insertion", "paragraph", "presentation", "strong", "subscript", "superscript"]],
  ["aria-labelledby", ["caption", "code", "deletion", "emphasis", "generic", "insertion", "paragraph", "presentation", "strong", "subscript", "superscript"]],
  ["aria-live", void 0],
  ["aria-owns", void 0],
  ["aria-relevant", void 0],
  ["aria-roledescription", ["generic"]]
];
function hasGlobalAriaAttribute(element, forRole) {
  return kGlobalAriaAttributes.some(([attr, prohibited]) => {
    return !(prohibited == null ? void 0 : prohibited.includes(forRole || "")) && element.hasAttribute(attr);
  });
}
function hasTabIndex(element) {
  return !Number.isNaN(Number(String(element.getAttribute("tabindex"))));
}
function isFocusable(element) {
  return !isNativelyDisabled(element) && (isNativelyFocusable(element) || hasTabIndex(element));
}
function isNativelyFocusable(element) {
  const tagName = elementSafeTagName(element);
  if (["BUTTON", "DETAILS", "SELECT", "TEXTAREA"].includes(tagName))
    return true;
  if (tagName === "A" || tagName === "AREA")
    return element.hasAttribute("href");
  if (tagName === "INPUT")
    return !element.hidden;
  return false;
}
var kImplicitRoleByTagName = {
  "A": (e) => {
    return e.hasAttribute("href") ? "link" : null;
  },
  "AREA": (e) => {
    return e.hasAttribute("href") ? "link" : null;
  },
  "ARTICLE": () => "article",
  "ASIDE": () => "complementary",
  "BLOCKQUOTE": () => "blockquote",
  "BUTTON": () => "button",
  "CAPTION": () => "caption",
  "CODE": () => "code",
  "DATALIST": () => "listbox",
  "DD": () => "definition",
  "DEL": () => "deletion",
  "DETAILS": () => "group",
  "DFN": () => "term",
  "DIALOG": () => "dialog",
  "DT": () => "term",
  "EM": () => "emphasis",
  "FIELDSET": () => "group",
  "FIGURE": () => "figure",
  "FOOTER": (e) => closestCrossShadow(e, kAncestorPreventingLandmark) ? null : "contentinfo",
  "FORM": (e) => hasExplicitAccessibleName(e) ? "form" : null,
  "H1": () => "heading",
  "H2": () => "heading",
  "H3": () => "heading",
  "H4": () => "heading",
  "H5": () => "heading",
  "H6": () => "heading",
  "HEADER": (e) => closestCrossShadow(e, kAncestorPreventingLandmark) ? null : "banner",
  "HR": () => "separator",
  "HTML": () => "document",
  "IMG": (e) => e.getAttribute("alt") === "" && !e.getAttribute("title") && !hasGlobalAriaAttribute(e) && !hasTabIndex(e) ? "presentation" : "img",
  "INPUT": (e) => {
    const type = e.type.toLowerCase();
    if (["email", "search", "tel", "text", "url", ""].includes(type)) {
      const list = getIdRefs(e, e.getAttribute("list"))[0];
      if (list && elementSafeTagName(list) === "DATALIST")
        return "combobox";
      return type === "search" ? "searchbox" : "textbox";
    }
    if (type === "hidden")
      return null;
    if (type === "file")
      return "button";
    return inputTypeToRole[type] || "textbox";
  },
  "INS": () => "insertion",
  "LI": () => "listitem",
  "MAIN": () => "main",
  "MARK": () => "mark",
  "MATH": () => "math",
  "MENU": () => "list",
  "METER": () => "meter",
  "NAV": () => "navigation",
  "OL": () => "list",
  "OPTGROUP": () => "group",
  "OPTION": () => "option",
  "OUTPUT": () => "status",
  "P": () => "paragraph",
  "PROGRESS": () => "progressbar",
  "SEARCH": () => "search",
  "SECTION": (e) => hasExplicitAccessibleName(e) ? "region" : null,
  "SELECT": (e) => isListBoxSelect(e) ? "listbox" : "combobox",
  "STRONG": () => "strong",
  "SUB": () => "subscript",
  "SUP": () => "superscript",
  // For <svg> we default to Chrome behavior:
  // - Chrome reports 'img'.
  // - Firefox reports 'diagram' that is not in official ARIA spec yet.
  // - Safari reports 'no role', but still computes accessible name.
  "SVG": () => "img",
  "TABLE": () => "table",
  "TBODY": () => "rowgroup",
  "TD": (e) => {
    const table = closestCrossShadow(e, "table");
    const role = table ? getExplicitAriaRole(table) : "";
    return role === "grid" || role === "treegrid" ? "gridcell" : "cell";
  },
  "TEXTAREA": () => "textbox",
  "TFOOT": () => "rowgroup",
  "TH": (e) => {
    const scope = e.getAttribute("scope");
    if (scope === "col" || scope === "colgroup")
      return "columnheader";
    if (scope === "row" || scope === "rowgroup")
      return "rowheader";
    const nextSibling = e.nextElementSibling;
    const prevSibling = e.previousElementSibling;
    const row = !!e.parentElement && elementSafeTagName(e.parentElement) === "TR" ? e.parentElement : void 0;
    if (!nextSibling && !prevSibling) {
      if (row) {
        const table = closestCrossShadow(row, "table");
        if (table && table.rows.length <= 1)
          return null;
      }
      return "columnheader";
    }
    if (isHeaderCell(nextSibling) && isHeaderCell(prevSibling))
      return "columnheader";
    if (isNonEmptyDataCell(nextSibling) || isNonEmptyDataCell(prevSibling))
      return "rowheader";
    return "columnheader";
  },
  "THEAD": () => "rowgroup",
  "TIME": () => "time",
  "TR": () => "row",
  "UL": () => "list"
};
function isHeaderCell(element) {
  return !!element && elementSafeTagName(element) === "TH";
}
function isNonEmptyDataCell(element) {
  var _a;
  if (!element || elementSafeTagName(element) !== "TD")
    return false;
  return !!(((_a = element.textContent) == null ? void 0 : _a.trim()) || element.children.length > 0);
}
var kPresentationInheritanceParents = {
  "DD": ["DL", "DIV"],
  "DIV": ["DL"],
  "DT": ["DL", "DIV"],
  "LI": ["OL", "UL"],
  "TBODY": ["TABLE"],
  "TD": ["TR"],
  "TFOOT": ["TABLE"],
  "TH": ["TR"],
  "THEAD": ["TABLE"],
  "TR": ["THEAD", "TBODY", "TFOOT", "TABLE"]
};
function getImplicitAriaRole(element) {
  var _a;
  const implicitRole = ((_a = kImplicitRoleByTagName[elementSafeTagName(element)]) == null ? void 0 : _a.call(kImplicitRoleByTagName, element)) || "";
  if (!implicitRole)
    return null;
  let ancestor = element;
  while (ancestor) {
    const parent = parentElementOrShadowHost(ancestor);
    const parents = kPresentationInheritanceParents[elementSafeTagName(ancestor)];
    if (!parents || !parent || !parents.includes(elementSafeTagName(parent)))
      break;
    const parentExplicitRole = getExplicitAriaRole(parent);
    if ((parentExplicitRole === "none" || parentExplicitRole === "presentation") && !hasPresentationConflictResolution(parent, parentExplicitRole))
      return parentExplicitRole;
    ancestor = parent;
  }
  return implicitRole;
}
var validRoles = [
  "alert",
  "alertdialog",
  "application",
  "article",
  "banner",
  "blockquote",
  "button",
  "caption",
  "cell",
  "checkbox",
  "code",
  "columnheader",
  "combobox",
  "complementary",
  "contentinfo",
  "definition",
  "deletion",
  "dialog",
  "directory",
  "document",
  "emphasis",
  "feed",
  "figure",
  "form",
  "generic",
  "grid",
  "gridcell",
  "group",
  "heading",
  "img",
  "insertion",
  "link",
  "list",
  "listbox",
  "listitem",
  "log",
  "main",
  "mark",
  "marquee",
  "math",
  "meter",
  "menu",
  "menubar",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "navigation",
  "none",
  "note",
  "option",
  "paragraph",
  "presentation",
  "progressbar",
  "radio",
  "radiogroup",
  "region",
  "row",
  "rowgroup",
  "rowheader",
  "scrollbar",
  "search",
  "searchbox",
  "separator",
  "slider",
  "spinbutton",
  "status",
  "strong",
  "subscript",
  "superscript",
  "switch",
  "tab",
  "table",
  "tablist",
  "tabpanel",
  "term",
  "textbox",
  "time",
  "timer",
  "toolbar",
  "tooltip",
  "tree",
  "treegrid",
  "treeitem"
];
function getExplicitAriaRole(element) {
  const roles = (element.getAttribute("role") || "").toLowerCase().split(" ").map((role) => role.trim());
  return roles.find((role) => validRoles.includes(role)) || null;
}
function hasPresentationConflictResolution(element, role) {
  return hasGlobalAriaAttribute(element, role) || isFocusable(element);
}
function getAriaRole(element) {
  const cached = cacheAriaRole == null ? void 0 : cacheAriaRole.get(element);
  if (cached !== void 0)
    return cached;
  const role = computeAriaRole(element);
  cacheAriaRole == null ? void 0 : cacheAriaRole.set(element, role);
  return role;
}
function computeAriaRole(element) {
  const explicitRole = getExplicitAriaRole(element);
  if (!explicitRole)
    return getImplicitAriaRole(element);
  if (explicitRole === "none" || explicitRole === "presentation") {
    const implicitRole = getImplicitAriaRole(element);
    if (hasPresentationConflictResolution(element, implicitRole))
      return implicitRole;
  }
  return explicitRole;
}
function getAriaBoolean(attr) {
  return attr === null ? void 0 : attr.toLowerCase() === "true";
}
function isElementIgnoredForAria(element) {
  return ["STYLE", "SCRIPT", "NOSCRIPT", "TEMPLATE"].includes(elementSafeTagName(element));
}
function isElementHiddenForAria(element) {
  if (isElementIgnoredForAria(element))
    return true;
  const style = getElementComputedStyle(element);
  const isSlot = element.nodeName === "SLOT";
  if ((style == null ? void 0 : style.display) === "contents" && !isSlot) {
    for (let child = element.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 1 && !isElementHiddenForAria(child))
        return false;
      if (child.nodeType === 3 && isVisibleTextNode(child))
        return false;
    }
    return true;
  }
  const isOptionInsideSelect = element.nodeName === "OPTION" && !!element.closest("select");
  if (!isOptionInsideSelect && !isSlot && !isElementStyleVisibilityVisible(element, style))
    return true;
  return belongsToDisplayNoneOrAriaHiddenOrNonSlotted(element);
}
function belongsToDisplayNoneOrAriaHiddenOrNonSlotted(element) {
  let hidden = cacheIsHidden == null ? void 0 : cacheIsHidden.get(element);
  if (hidden === void 0) {
    hidden = false;
    if (element.parentElement && element.parentElement.shadowRoot && !element.assignedSlot)
      hidden = true;
    if (!hidden) {
      const style = getElementComputedStyle(element);
      hidden = !style || style.display === "none" || getAriaBoolean(element.getAttribute("aria-hidden")) === true;
    }
    if (!hidden) {
      const parent = parentElementOrShadowHost(element);
      if (parent)
        hidden = belongsToDisplayNoneOrAriaHiddenOrNonSlotted(parent);
    }
    cacheIsHidden == null ? void 0 : cacheIsHidden.set(element, hidden);
  }
  return hidden;
}
function isTextNodeNotRendered(text) {
  const parent = text.parentElement;
  if (!parent)
    return false;
  if (parent.shadowRoot && !text.assignedSlot)
    return true;
  if (elementSafeTagName(parent) === "DETAILS" && !parent.open)
    return true;
  return false;
}
function getIdRefs(element, ref) {
  if (!ref)
    return [];
  const root = enclosingShadowRootOrDocument(element);
  if (!root)
    return [];
  try {
    const ids = ref.split(/[ \\t\\n\\f\\r]+/).filter((id) => !!id);
    const result = [];
    for (const id of ids) {
      const firstElement = root.querySelector("#" + CSS.escape(id));
      if (firstElement && !result.includes(firstElement))
        result.push(firstElement);
    }
    return result;
  } catch (e) {
    return [];
  }
}
function trimFlatString(s) {
  return s.trim();
}
function asFlatString(s) {
  return s.split("\\xA0").map((chunk) => chunk.replace(/\\r\\n/g, "\\n").replace(/[\\u200b\\u00ad]/g, "").replace(/\\s\\s*/g, " ")).join("\\xA0").trim();
}
function queryInAriaOwned(element, selector) {
  const result = [...element.querySelectorAll(selector)];
  for (const owned of getIdRefs(element, element.getAttribute("aria-owns"))) {
    if (owned.matches(selector))
      result.push(owned);
    result.push(...owned.querySelectorAll(selector));
  }
  return result;
}
function getCSSContent(element, pseudo) {
  const cache = pseudo === "::before" ? cachePseudoContentBefore : pseudo === "::after" ? cachePseudoContentAfter : cachePseudoContent;
  if (cache == null ? void 0 : cache.has(element))
    return cache == null ? void 0 : cache.get(element);
  const style = getElementComputedStyle(element, pseudo);
  let content;
  if (style) {
    const contentValue = style.content;
    if (contentValue && contentValue !== "none" && contentValue !== "normal") {
      if (style.display !== "none" && style.visibility !== "hidden") {
        content = parseCSSContentPropertyAsString(element, contentValue, !!pseudo);
      }
    }
  }
  if (pseudo && content !== void 0) {
    const display = (style == null ? void 0 : style.display) || "inline";
    if (display !== "inline")
      content = " " + content + " ";
  }
  if (cache)
    cache.set(element, content);
  return content;
}
function parseCSSContentPropertyAsString(element, content, isPseudo) {
  if (!content || content === "none" || content === "normal") {
    return;
  }
  try {
    let tokens = tokenize(content).filter((token) => !(token instanceof WhitespaceToken));
    const delimIndex = tokens.findIndex((token) => token instanceof DelimToken && token.value === "/");
    if (delimIndex !== -1) {
      tokens = tokens.slice(delimIndex + 1);
    } else if (!isPseudo) {
      return;
    }
    const accumulated = [];
    let index = 0;
    while (index < tokens.length) {
      if (tokens[index] instanceof StringToken) {
        accumulated.push(tokens[index].value);
        index++;
      } else if (index + 2 < tokens.length && tokens[index] instanceof FunctionToken && tokens[index].value === "attr" && tokens[index + 1] instanceof IdentToken && tokens[index + 2] instanceof CloseParenToken) {
        const attrName = tokens[index + 1].value;
        accumulated.push(element.getAttribute(attrName) || "");
        index += 3;
      } else {
        return;
      }
    }
    return accumulated.join("");
  } catch {
  }
}
function getAriaLabelledByElements(element) {
  const refs = element.ariaLabelledByElements || getIdRefs(element, element.getAttribute("aria-labelledby"));
  return (refs == null ? void 0 : refs.length) ? [...refs] : null;
}
function allowsNameFromContent(role, targetDescendant) {
  const alwaysAllowsNameFromContent = ["button", "cell", "checkbox", "columnheader", "gridcell", "heading", "link", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "radio", "row", "rowheader", "switch", "tab", "tooltip", "treeitem"].includes(role);
  const descendantAllowsNameFromContent = targetDescendant && ["", "caption", "code", "contentinfo", "definition", "deletion", "emphasis", "insertion", "list", "listitem", "mark", "none", "paragraph", "presentation", "region", "row", "rowgroup", "section", "strong", "subscript", "superscript", "table", "term", "time"].includes(role);
  return alwaysAllowsNameFromContent || descendantAllowsNameFromContent;
}
function computeAccessibleNameComposite(element, includeHidden, collectElements) {
  const elementProhibitsNaming = ["caption", "code", "definition", "deletion", "emphasis", "generic", "insertion", "mark", "paragraph", "presentation", "strong", "subscript", "suggestion", "superscript", "term", "time"].includes(getAriaRole(element) || "");
  if (elementProhibitsNaming)
    return { ...emptyCompositeString(), derivedFromContent: false };
  const outDerivedFromContent = { value: false };
  const result = getTextAlternativeInternal(element, {
    includeHidden,
    collectElements,
    outDerivedFromContent,
    visitedElements: /* @__PURE__ */ new Set(),
    embeddedInTargetElement: "self"
  });
  return { text: asFlatString(result.text), elements: result.elements, derivedFromContent: outDerivedFromContent.value };
}
function getElementAccessibleName(element, includeHidden) {
  const cache = includeHidden ? cacheAccessibleNameHidden : cacheAccessibleName;
  let accessibleName = cache == null ? void 0 : cache.get(element);
  if (accessibleName === void 0) {
    accessibleName = computeAccessibleNameComposite(
      element,
      includeHidden,
      true
      /* collectElements */
    );
    cache == null ? void 0 : cache.set(element, accessibleName);
  }
  return accessibleName;
}
function getElementAccessibleNameText(element, includeHidden) {
  var _a;
  const composite = (_a = includeHidden ? cacheAccessibleNameHidden : cacheAccessibleName) == null ? void 0 : _a.get(element);
  if (composite !== void 0)
    return composite.text;
  const cache = includeHidden ? cacheAccessibleNameTextHidden : cacheAccessibleNameText;
  let text = cache == null ? void 0 : cache.get(element);
  if (text === void 0) {
    text = computeAccessibleNameComposite(
      element,
      includeHidden,
      false
      /* collectElements */
    ).text;
    cache == null ? void 0 : cache.set(element, text);
  }
  return text;
}
function getElementAccessibleDescription(element, includeHidden) {
  const cache = includeHidden ? cacheAccessibleDescriptionHidden : cacheAccessibleDescription;
  let accessibleDescription = cache == null ? void 0 : cache.get(element);
  if (accessibleDescription === void 0) {
    accessibleDescription = { text: "", derivedFromContent: false };
    if (element.hasAttribute("aria-describedby")) {
      const describedBy = getIdRefs(element, element.getAttribute("aria-describedby"));
      accessibleDescription.text = asFlatString(describedBy.map((ref) => getTextAlternativeInternal(ref, {
        includeHidden,
        visitedElements: /* @__PURE__ */ new Set(),
        embeddedInDescribedBy: { element: ref, hidden: isElementHiddenForAria(ref) }
      }).text).join(" "));
      accessibleDescription.derivedFromContent = describedBy.some((ref) => ref === element || element.contains(ref));
    } else if (element.hasAttribute("aria-description")) {
      accessibleDescription.text = asFlatString(element.getAttribute("aria-description") || "");
    } else {
      accessibleDescription.text = asFlatString(element.getAttribute("title") || "");
    }
    cache == null ? void 0 : cache.set(element, accessibleDescription);
  }
  return accessibleDescription;
}
var kAriaInvalidRoles = [
  "application",
  "checkbox",
  "columnheader",
  "combobox",
  "gridcell",
  "listbox",
  "radiogroup",
  "rowheader",
  "searchbox",
  "slider",
  "spinbutton",
  "switch",
  "textbox",
  "tree"
];
function getAriaInvalid(element) {
  var _a;
  const ariaInvalid = (_a = element.getAttribute("aria-invalid")) == null ? void 0 : _a.toLowerCase();
  if (!ariaInvalid || ariaInvalid.trim() === "" || ariaInvalid === "false")
    return "false";
  if (ariaInvalid === "true" || ariaInvalid === "grammar" || ariaInvalid === "spelling")
    return ariaInvalid;
  return "true";
}
function getValidityInvalid(element) {
  if ("validity" in element) {
    const validity = element.validity;
    return (validity == null ? void 0 : validity.valid) === false;
  }
  return false;
}
function getElementAccessibleErrorMessage(element) {
  const cache = cacheAccessibleErrorMessage;
  let accessibleErrorMessage = cacheAccessibleErrorMessage == null ? void 0 : cacheAccessibleErrorMessage.get(element);
  if (accessibleErrorMessage === void 0) {
    accessibleErrorMessage = "";
    const isAriaInvalid = getAriaInvalid(element) !== "false";
    const isValidityInvalid = getValidityInvalid(element);
    if (isAriaInvalid || isValidityInvalid) {
      const errorMessageId = element.getAttribute("aria-errormessage");
      const errorMessages = getIdRefs(element, errorMessageId);
      const parts = errorMessages.map((errorMessage) => asFlatString(
        getTextAlternativeInternal(errorMessage, {
          visitedElements: /* @__PURE__ */ new Set(),
          embeddedInDescribedBy: { element: errorMessage, hidden: isElementHiddenForAria(errorMessage) }
        }).text
      ));
      accessibleErrorMessage = parts.join(" ").trim();
    }
    cache == null ? void 0 : cache.set(element, accessibleErrorMessage);
  }
  return accessibleErrorMessage;
}
function insideTargetElement(options) {
  return options.embeddedInTargetElement === "self" || options.embeddedInTargetElement === "descendant";
}
function getTextAlternativeInternal(element, options) {
  var _a;
  if (options.visitedElements.has(element))
    return emptyCompositeString();
  const childOptions = {
    ...options,
    embeddedInTargetElement: options.embeddedInTargetElement === "self" ? "descendant" : options.embeddedInTargetElement
  };
  if (!options.includeHidden) {
    if (isElementIgnoredForAria(element) || !isEmbeddedInHiddenReferenceTraversal(options) && isElementHiddenForAria(element)) {
      options.visitedElements.add(element);
      return emptyCompositeString();
    }
  }
  const labelledBy = getAriaLabelledByElements(element);
  if (!options.embeddedInLabelledBy) {
    const accessibleName = joinCompositeString((labelledBy || []).map((ref) => getTextAlternativeInternal(ref, {
      ...options,
      embeddedInLabelledBy: { element: ref, hidden: isElementHiddenForAria(ref) },
      embeddedInDescribedBy: void 0,
      embeddedInTargetElement: void 0,
      embeddedInLabel: void 0,
      embeddedInNativeTextAlternative: void 0
    })), " ", options.collectElements);
    if (accessibleName.text) {
      if (options.outDerivedFromContent && insideTargetElement(options) && (labelledBy || []).some((ref) => ref === element || element.contains(ref)))
        options.outDerivedFromContent.value = true;
      return accessibleName;
    }
  }
  const role = getAriaRole(element) || "";
  const tagName = elementSafeTagName(element);
  if (!!options.embeddedInLabel || !!options.embeddedInLabelledBy || options.embeddedInTargetElement === "descendant") {
    const isOwnLabel = [...element.labels || []].includes(element);
    const isOwnLabelledBy = (labelledBy || []).includes(element);
    if (!isOwnLabel && !isOwnLabelledBy) {
      if (role === "textbox" || role === "searchbox") {
        options.visitedElements.add(element);
        if (tagName === "INPUT" || tagName === "TEXTAREA")
          return compositeString(element.value, element, options.collectElements);
        return compositeString(element.textContent, element, options.collectElements);
      }
      if (["combobox", "listbox"].includes(role)) {
        options.visitedElements.add(element);
        let selectedOptions;
        if (tagName === "SELECT") {
          selectedOptions = [...element.selectedOptions];
          if (!selectedOptions.length && element.options.length)
            selectedOptions.push(element.options[0]);
        } else {
          const listbox = role === "combobox" ? queryInAriaOwned(element, "*").find((e) => getAriaRole(e) === "listbox") : element;
          selectedOptions = listbox ? queryInAriaOwned(listbox, '[aria-selected="true" i]').filter((e) => getAriaRole(e) === "option") : [];
        }
        if (!selectedOptions.length && tagName === "INPUT") {
          return compositeString(element.value, element, options.collectElements);
        }
        return joinCompositeString(selectedOptions.map((option) => getTextAlternativeInternal(option, childOptions)), " ", options.collectElements);
      }
      if (["progressbar", "scrollbar", "slider", "spinbutton", "meter"].includes(role)) {
        options.visitedElements.add(element);
        if (element.hasAttribute("aria-valuetext"))
          return compositeString(element.getAttribute("aria-valuetext"), element, options.collectElements);
        if (element.hasAttribute("aria-valuenow"))
          return compositeString(element.getAttribute("aria-valuenow"), element, options.collectElements);
        return compositeString(element.getAttribute("value"), element, options.collectElements);
      }
      if (["menu"].includes(role)) {
        options.visitedElements.add(element);
        return emptyCompositeString();
      }
    }
  }
  const ariaLabel = element.getAttribute("aria-label") || "";
  if (trimFlatString(ariaLabel)) {
    options.visitedElements.add(element);
    return compositeString(ariaLabel, element, options.collectElements);
  }
  if (!["presentation", "none"].includes(role)) {
    if (tagName === "INPUT" && ["button", "submit", "reset"].includes(element.type)) {
      options.visitedElements.add(element);
      const value = element.value || "";
      if (trimFlatString(value))
        return compositeString(value, element, options.collectElements);
      if (element.type === "submit")
        return compositeString("Submit", element, options.collectElements);
      if (element.type === "reset")
        return compositeString("Reset", element, options.collectElements);
      const title = element.getAttribute("title") || "";
      return compositeString(title, element, options.collectElements);
    }
    if (tagName === "INPUT" && element.type === "file") {
      options.visitedElements.add(element);
      const labels = element.labels || [];
      if (labels.length && !options.embeddedInLabelledBy)
        return getAccessibleNameFromAssociatedLabels(labels, options);
      return compositeString("Choose File", element, options.collectElements);
    }
    if (tagName === "INPUT" && element.type === "image") {
      options.visitedElements.add(element);
      const labels = element.labels || [];
      if (labels.length && !options.embeddedInLabelledBy)
        return getAccessibleNameFromAssociatedLabels(labels, options);
      const alt = element.getAttribute("alt") || "";
      if (trimFlatString(alt))
        return compositeString(alt, element, options.collectElements);
      const title = element.getAttribute("title") || "";
      if (trimFlatString(title))
        return compositeString(title, element, options.collectElements);
      return compositeString("Submit", element, options.collectElements);
    }
    if (!labelledBy && tagName === "BUTTON") {
      options.visitedElements.add(element);
      const labels = element.labels || [];
      if (labels.length)
        return getAccessibleNameFromAssociatedLabels(labels, options);
    }
    if (!labelledBy && tagName === "OUTPUT") {
      options.visitedElements.add(element);
      const labels = element.labels || [];
      if (labels.length)
        return getAccessibleNameFromAssociatedLabels(labels, options);
      return compositeString(element.getAttribute("title") || "", element, options.collectElements);
    }
    if (!labelledBy && (tagName === "TEXTAREA" || tagName === "SELECT" || tagName === "INPUT" || tagName === "METER" || tagName === "PROGRESS")) {
      options.visitedElements.add(element);
      const labels = element.labels || [];
      if (labels.length)
        return getAccessibleNameFromAssociatedLabels(labels, options);
      const usePlaceholder = tagName === "INPUT" && ["text", "password", "number", "search", "tel", "email", "url"].includes(element.type) || tagName === "TEXTAREA";
      const placeholder = element.getAttribute("placeholder") || "";
      const title = element.getAttribute("title") || "";
      if (!usePlaceholder || title)
        return compositeString(title, element, options.collectElements);
      return compositeString(placeholder, element, options.collectElements);
    }
    if (!labelledBy && tagName === "FIELDSET") {
      options.visitedElements.add(element);
      for (let child = element.firstElementChild; child; child = child.nextElementSibling) {
        if (elementSafeTagName(child) === "LEGEND") {
          return getTextAlternativeInternal(child, {
            ...childOptions,
            embeddedInNativeTextAlternative: { element: child, hidden: isElementHiddenForAria(child) }
          });
        }
      }
      const title = element.getAttribute("title") || "";
      return compositeString(title, element, options.collectElements);
    }
    if (!labelledBy && tagName === "FIGURE") {
      options.visitedElements.add(element);
      for (let child = element.firstElementChild; child; child = child.nextElementSibling) {
        if (elementSafeTagName(child) === "FIGCAPTION") {
          return getTextAlternativeInternal(child, {
            ...childOptions,
            embeddedInNativeTextAlternative: { element: child, hidden: isElementHiddenForAria(child) }
          });
        }
      }
      const title = element.getAttribute("title") || "";
      return compositeString(title, element, options.collectElements);
    }
    if (tagName === "IMG") {
      options.visitedElements.add(element);
      const alt = element.getAttribute("alt") || "";
      if (trimFlatString(alt))
        return compositeString(alt, element, options.collectElements);
      const title = element.getAttribute("title") || "";
      return compositeString(title, element, options.collectElements);
    }
    if (tagName === "TABLE") {
      options.visitedElements.add(element);
      for (let child = element.firstElementChild; child; child = child.nextElementSibling) {
        if (elementSafeTagName(child) === "CAPTION") {
          return getTextAlternativeInternal(child, {
            ...childOptions,
            embeddedInNativeTextAlternative: { element: child, hidden: isElementHiddenForAria(child) }
          });
        }
      }
      const summary = element.getAttribute("summary") || "";
      if (summary)
        return compositeString(summary, element, options.collectElements);
    }
    if (tagName === "AREA") {
      options.visitedElements.add(element);
      const alt = element.getAttribute("alt") || "";
      if (trimFlatString(alt))
        return compositeString(alt, element, options.collectElements);
      const title = element.getAttribute("title") || "";
      return compositeString(title, element, options.collectElements);
    }
    if (tagName === "SVG" || element.ownerSVGElement) {
      options.visitedElements.add(element);
      for (let child = element.firstElementChild; child; child = child.nextElementSibling) {
        if (elementSafeTagName(child) === "TITLE" && child.ownerSVGElement) {
          return getTextAlternativeInternal(child, {
            ...childOptions,
            embeddedInLabelledBy: { element: child, hidden: isElementHiddenForAria(child) }
          });
        }
      }
    }
    if (element.ownerSVGElement && tagName === "A") {
      const title = element.getAttribute("xlink:title") || "";
      if (trimFlatString(title)) {
        options.visitedElements.add(element);
        return compositeString(title, element, options.collectElements);
      }
    }
  }
  const shouldNameFromContentForSummary = tagName === "SUMMARY" && !["presentation", "none"].includes(role);
  if (allowsNameFromContent(role, options.embeddedInTargetElement === "descendant") || shouldNameFromContentForSummary || !!options.embeddedInLabelledBy || !!options.embeddedInDescribedBy || !!options.embeddedInLabel || !!options.embeddedInNativeTextAlternative) {
    options.visitedElements.add(element);
    const accessibleName = innerAccumulatedElementText(element, childOptions);
    const maybeTrimmedAccessibleName = options.embeddedInTargetElement === "self" ? trimFlatString(accessibleName.text) : accessibleName.text;
    if (maybeTrimmedAccessibleName) {
      if (options.outDerivedFromContent && insideTargetElement(options) && trimFlatString(accessibleName.text))
        options.outDerivedFromContent.value = true;
      if (trimFlatString(accessibleName.text))
        (_a = accessibleName.elements) == null ? void 0 : _a.add(element);
      return accessibleName;
    }
  }
  if (!["presentation", "none"].includes(role) || tagName === "IFRAME" || tagName === "FRAME") {
    options.visitedElements.add(element);
    const title = element.getAttribute("title") || "";
    if (trimFlatString(title))
      return compositeString(title, element, options.collectElements);
  }
  options.visitedElements.add(element);
  return emptyCompositeString();
}
function isEmbeddedInHiddenReferenceTraversal(options) {
  var _a, _b, _c, _d;
  return !!((_a = options.embeddedInLabelledBy) == null ? void 0 : _a.hidden) || !!((_b = options.embeddedInDescribedBy) == null ? void 0 : _b.hidden) || !!((_c = options.embeddedInNativeTextAlternative) == null ? void 0 : _c.hidden) || !!((_d = options.embeddedInLabel) == null ? void 0 : _d.hidden);
}
function innerAccumulatedElementText(element, options) {
  const tokens = [];
  const skipNotRenderedText = !options.includeHidden && !isEmbeddedInHiddenReferenceTraversal(options);
  const elements = options.collectElements ? /* @__PURE__ */ new Set() : void 0;
  const visit = (node, skipSlotted) => {
    var _a;
    if (skipSlotted && node.assignedSlot)
      return;
    if (node.nodeType === 1) {
      const display = ((_a = getElementComputedStyle(node)) == null ? void 0 : _a.display) || "inline";
      const childComposite = getTextAlternativeInternal(node, options);
      let token = childComposite.text;
      for (const contributor of childComposite.elements || [])
        elements == null ? void 0 : elements.add(contributor);
      if (display !== "inline" || node.nodeName === "BR")
        token = " " + token + " ";
      tokens.push(token);
    } else if (node.nodeType === 3) {
      if (skipNotRenderedText && isTextNodeNotRendered(node))
        return;
      tokens.push(node.textContent || "");
    }
  };
  tokens.push(getCSSContent(element, "::before") || "");
  const content = getCSSContent(element);
  if (content !== void 0) {
    tokens.push(content);
  } else {
    const assignedNodes = element.nodeName === "SLOT" ? element.assignedNodes() : [];
    if (assignedNodes.length) {
      for (const child of assignedNodes)
        visit(child, false);
    } else {
      for (let child = element.firstChild; child; child = child.nextSibling)
        visit(child, true);
      if (element.shadowRoot) {
        for (let child = element.shadowRoot.firstChild; child; child = child.nextSibling)
          visit(child, true);
      }
      for (const owned of getIdRefs(element, element.getAttribute("aria-owns")))
        visit(owned, true);
    }
  }
  tokens.push(getCSSContent(element, "::after") || "");
  return { text: tokens.join(""), elements };
}
var kAriaSelectedRoles = ["gridcell", "option", "row", "tab", "rowheader", "columnheader", "treeitem"];
function getAriaSelected(element) {
  if (elementSafeTagName(element) === "OPTION")
    return element.selected;
  if (kAriaSelectedRoles.includes(getAriaRole(element) || ""))
    return getAriaBoolean(element.getAttribute("aria-selected")) === true;
  return false;
}
var kAriaCheckedRoles = ["checkbox", "menuitemcheckbox", "option", "radio", "switch", "menuitemradio", "treeitem"];
function getAriaChecked(element) {
  const result = getChecked(element, true);
  return result === "error" ? false : result;
}
function getCheckedAllowMixed(element) {
  return getChecked(element, true);
}
function getCheckedWithoutMixed(element) {
  const result = getChecked(element, false);
  return result;
}
function getChecked(element, allowMixed) {
  var _a;
  const tagName = elementSafeTagName(element);
  if (allowMixed && tagName === "INPUT" && element.indeterminate)
    return "mixed";
  if (tagName === "INPUT" && ["checkbox", "radio"].includes(element.type))
    return element.checked;
  if (kAriaCheckedRoles.includes(getAriaRole(element) || "")) {
    const checked = (_a = element.getAttribute("aria-checked")) == null ? void 0 : _a.toLowerCase();
    if (checked === "true")
      return true;
    if (allowMixed && checked === "mixed")
      return "mixed";
    return false;
  }
  return "error";
}
var kAriaReadonlyRoles = ["checkbox", "combobox", "grid", "gridcell", "listbox", "radiogroup", "slider", "spinbutton", "textbox", "columnheader", "rowheader", "searchbox", "switch", "treegrid"];
function getReadonly(element) {
  const tagName = elementSafeTagName(element);
  if (["INPUT", "TEXTAREA", "SELECT"].includes(tagName))
    return element.hasAttribute("readonly");
  if (kAriaReadonlyRoles.includes(getAriaRole(element) || ""))
    return getAriaBoolean(element.getAttribute("aria-readonly")) === true;
  if (element.isContentEditable)
    return false;
  return "error";
}
var kAriaPressedRoles = ["button"];
function getAriaPressed(element) {
  var _a;
  if (kAriaPressedRoles.includes(getAriaRole(element) || "")) {
    const pressed = (_a = element.getAttribute("aria-pressed")) == null ? void 0 : _a.toLowerCase();
    if (pressed === "true")
      return true;
    if (pressed === "mixed")
      return "mixed";
  }
  return false;
}
var kAriaExpandedRoles = ["application", "button", "checkbox", "combobox", "gridcell", "link", "listbox", "menuitem", "row", "rowheader", "tab", "treeitem", "columnheader", "menuitemcheckbox", "menuitemradio", "rowheader", "switch"];
function getAriaExpanded(element) {
  if (elementSafeTagName(element) === "DETAILS")
    return element.open;
  if (kAriaExpandedRoles.includes(getAriaRole(element) || ""))
    return getAriaBoolean(element.getAttribute("aria-expanded"));
  return void 0;
}
var kAriaLevelRoles = ["heading", "listitem", "row", "treeitem"];
function getAriaLevel(element) {
  const native = { "H1": 1, "H2": 2, "H3": 3, "H4": 4, "H5": 5, "H6": 6 }[elementSafeTagName(element)];
  if (native)
    return native;
  if (kAriaLevelRoles.includes(getAriaRole(element) || "")) {
    const attr = element.getAttribute("aria-level");
    const value = attr === null ? Number.NaN : Number(attr);
    if (Number.isInteger(value) && value >= 1)
      return value;
  }
  return 0;
}
var kAriaDisabledRoles = ["application", "button", "composite", "gridcell", "group", "input", "link", "menuitem", "scrollbar", "separator", "tab", "checkbox", "columnheader", "combobox", "grid", "listbox", "menu", "menubar", "menuitemcheckbox", "menuitemradio", "option", "radio", "radiogroup", "row", "rowheader", "searchbox", "select", "slider", "spinbutton", "switch", "tablist", "textbox", "toolbar", "tree", "treegrid", "treeitem"];
function getAriaDisabled(element) {
  return isNativelyDisabled(element) || hasExplicitAriaDisabled(element);
}
function isNativelyDisabled(element) {
  const isNativeFormControl = ["BUTTON", "INPUT", "SELECT", "TEXTAREA", "OPTION", "OPTGROUP"].includes(elementSafeTagName(element));
  return isNativeFormControl && (element.hasAttribute("disabled") || belongsToDisabledOptGroup(element) || belongsToDisabledFieldSet(element));
}
function belongsToDisabledOptGroup(element) {
  return elementSafeTagName(element) === "OPTION" && !!element.closest("OPTGROUP[DISABLED]");
}
function belongsToDisabledFieldSet(element) {
  const fieldSetElement = element == null ? void 0 : element.closest("FIELDSET[DISABLED]");
  if (!fieldSetElement)
    return false;
  const legendElement = fieldSetElement.querySelector(":scope > LEGEND");
  return !legendElement || !legendElement.contains(element);
}
function hasExplicitAriaDisabled(element) {
  if (!kAriaDisabledRoles.includes(getAriaRole(element) || ""))
    return false;
  return hasAriaDisabledInChain(element);
}
function hasAriaDisabledInChain(element) {
  let result = cacheAriaDisabled == null ? void 0 : cacheAriaDisabled.get(element);
  if (result === void 0) {
    const attribute = (element.getAttribute("aria-disabled") || "").toLowerCase();
    if (attribute === "true") {
      result = true;
    } else if (attribute === "false") {
      result = false;
    } else {
      const parent = parentElementOrShadowHost(element);
      result = parent ? hasAriaDisabledInChain(parent) : false;
    }
    cacheAriaDisabled == null ? void 0 : cacheAriaDisabled.set(element, result);
  }
  return result;
}
function getAccessibleNameFromAssociatedLabels(labels, options) {
  return joinCompositeString([...labels].map((label) => getTextAlternativeInternal(label, {
    ...options,
    embeddedInLabel: { element: label, hidden: isElementHiddenForAria(label) },
    embeddedInNativeTextAlternative: void 0,
    embeddedInLabelledBy: void 0,
    embeddedInDescribedBy: void 0,
    embeddedInTargetElement: void 0
  })).filter((accessibleName) => !!accessibleName.text), " ", options.collectElements);
}
function receivesPointerEvents(element) {
  const cache = cachePointerEvents;
  let e = element;
  let result;
  const parents = [];
  for (; e; e = parentElementOrShadowHost(e)) {
    const cached = cache.get(e);
    if (cached !== void 0) {
      result = cached;
      break;
    }
    parents.push(e);
    const style = getElementComputedStyle(e);
    if (!style) {
      result = true;
      break;
    }
    const value = style.pointerEvents;
    if (value) {
      result = value !== "none";
      break;
    }
  }
  if (result === void 0)
    result = true;
  for (const parent of parents)
    cache.set(parent, result);
  return result;
}
var cacheAccessibleName;
var cacheAccessibleNameHidden;
var cacheAccessibleNameText;
var cacheAccessibleNameTextHidden;
var cacheAccessibleDescription;
var cacheAccessibleDescriptionHidden;
var cacheAccessibleErrorMessage;
var cacheIsHidden;
var cachePseudoContent;
var cachePseudoContentBefore;
var cachePseudoContentAfter;
var cachePointerEvents;
var cacheAriaRole;
var cacheAriaDisabled;
var cachesCounter2 = 0;
function beginAriaCaches() {
  beginDOMCaches();
  ++cachesCounter2;
  cacheAriaRole != null ? cacheAriaRole : cacheAriaRole = /* @__PURE__ */ new Map();
  cacheAriaDisabled != null ? cacheAriaDisabled : cacheAriaDisabled = /* @__PURE__ */ new Map();
  cacheAccessibleName != null ? cacheAccessibleName : cacheAccessibleName = /* @__PURE__ */ new Map();
  cacheAccessibleNameHidden != null ? cacheAccessibleNameHidden : cacheAccessibleNameHidden = /* @__PURE__ */ new Map();
  cacheAccessibleNameText != null ? cacheAccessibleNameText : cacheAccessibleNameText = /* @__PURE__ */ new Map();
  cacheAccessibleNameTextHidden != null ? cacheAccessibleNameTextHidden : cacheAccessibleNameTextHidden = /* @__PURE__ */ new Map();
  cacheAccessibleDescription != null ? cacheAccessibleDescription : cacheAccessibleDescription = /* @__PURE__ */ new Map();
  cacheAccessibleDescriptionHidden != null ? cacheAccessibleDescriptionHidden : cacheAccessibleDescriptionHidden = /* @__PURE__ */ new Map();
  cacheAccessibleErrorMessage != null ? cacheAccessibleErrorMessage : cacheAccessibleErrorMessage = /* @__PURE__ */ new Map();
  cacheIsHidden != null ? cacheIsHidden : cacheIsHidden = /* @__PURE__ */ new Map();
  cachePseudoContent != null ? cachePseudoContent : cachePseudoContent = /* @__PURE__ */ new Map();
  cachePseudoContentBefore != null ? cachePseudoContentBefore : cachePseudoContentBefore = /* @__PURE__ */ new Map();
  cachePseudoContentAfter != null ? cachePseudoContentAfter : cachePseudoContentAfter = /* @__PURE__ */ new Map();
  cachePointerEvents != null ? cachePointerEvents : cachePointerEvents = /* @__PURE__ */ new Map();
}
function endAriaCaches() {
  if (!--cachesCounter2) {
    cacheAccessibleName = void 0;
    cacheAccessibleNameHidden = void 0;
    cacheAccessibleNameText = void 0;
    cacheAccessibleNameTextHidden = void 0;
    cacheAccessibleDescription = void 0;
    cacheAccessibleDescriptionHidden = void 0;
    cacheAccessibleErrorMessage = void 0;
    cacheIsHidden = void 0;
    cachePseudoContent = void 0;
    cachePseudoContentBefore = void 0;
    cachePseudoContentAfter = void 0;
    cachePointerEvents = void 0;
    cacheAriaRole = void 0;
    cacheAriaDisabled = void 0;
  }
  endDOMCaches();
}
var inputTypeToRole = {
  "button": "button",
  "checkbox": "checkbox",
  "image": "button",
  "number": "spinbutton",
  "radio": "radio",
  "range": "slider",
  "reset": "button",
  "submit": "button"
};
function emptyCompositeString() {
  return { text: "" };
}
function compositeString(text, element, collectElements) {
  const elements = text && collectElements ? /* @__PURE__ */ new Set([element]) : void 0;
  return { text: text || "", elements };
}
function joinCompositeString(parts, separator, collectElements) {
  let elements;
  if (collectElements) {
    elements = /* @__PURE__ */ new Set();
    for (const part of parts) {
      for (const element of part.elements || [])
        elements.add(element);
    }
  }
  return { text: parts.map((part) => part.text).join(separator), elements };
}

// packages/injected/src/ariaSnapshot.ts
var lastRef = 0;
function toInternalOptions(options) {
  const renderBoxes = options.boxes;
  if (options.mode === "ai") {
    return {
      visibility: "ariaOrVisible",
      refs: "interactable",
      refPrefix: options.refPrefix,
      includeGenericRole: true,
      renderActive: !options.doNotRenderActive,
      renderCursorPointer: true,
      renderBoxes
    };
  }
  if (options.mode === "autoexpect") {
    return { visibility: "ariaAndVisible", refs: "none", renderBoxes };
  }
  return { visibility: "aria", refs: "none", renderBoxes };
}
function generateAriaTree(rootElement, publicOptions) {
  const options = toInternalOptions(publicOptions);
  const visited = /* @__PURE__ */ new Set();
  const nameSourceElements = /* @__PURE__ */ new Map();
  const snapshot = {
    root: { role: "fragment", name: "", children: [], props: {}, box: computeBox(rootElement), receivesPointerEvents: true },
    info: /* @__PURE__ */ new Map(),
    refs: /* @__PURE__ */ new Map(),
    iframeRefs: []
  };
  setAriaNodeElement(snapshot.root, rootElement);
  const visit = (ariaNode, node, parentElementVisible) => {
    var _a;
    if (visited.has(node))
      return;
    visited.add(node);
    if (node.nodeType === Node.TEXT_NODE && node.nodeValue) {
      if (!parentElementVisible)
        return;
      if (isTextNodeNotRendered(node))
        return;
      const text = node.nodeValue;
      if (ariaNode.role !== "textbox" && text)
        ariaNode.children.push(node.nodeValue || "");
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE)
      return;
    const element = node;
    const isElementVisibleForAria = !isElementHiddenForAria(element);
    let visible = isElementVisibleForAria;
    if (options.visibility === "ariaOrVisible")
      visible = isElementVisibleForAria || isElementVisible(element);
    if (options.visibility === "ariaAndVisible")
      visible = isElementVisibleForAria && isElementVisible(element);
    if (options.visibility === "aria" && !visible)
      return;
    const ariaChildren = [];
    if (element.hasAttribute("aria-owns")) {
      const ids = element.getAttribute("aria-owns").split(/\\s+/);
      for (const id of ids) {
        const ownedElement = rootElement.ownerDocument.getElementById(id);
        if (ownedElement)
          ariaChildren.push(ownedElement);
      }
    }
    const childAriaNode = visible ? toAriaNode(element, options, nameSourceElements) : null;
    if (childAriaNode && ((_a = element.getAttribute("aria-hidden")) == null ? void 0 : _a.toLowerCase()) === "true")
      childAriaNode.props["aria-hidden"] = "true";
    let elementInfo;
    if (childAriaNode) {
      if (childAriaNode.ref) {
        elementInfo = { element, nameFromContentRefs: [] };
        snapshot.info.set(childAriaNode.ref, elementInfo);
        snapshot.refs.set(element, childAriaNode.ref);
        if (childAriaNode.role === "iframe")
          snapshot.iframeRefs.push(childAriaNode.ref);
      }
      ariaNode.children.push(childAriaNode);
    }
    processElement(childAriaNode || ariaNode, element, ariaChildren, visible);
    if (elementInfo) {
      for (const contributor of nameSourceElements.get(childAriaNode) || []) {
        const ref = snapshot.refs.get(contributor);
        if (ref && ref !== childAriaNode.ref)
          elementInfo.nameFromContentRefs.push(ref);
      }
    }
  };
  function processElement(ariaNode, element, ariaChildren, parentElementVisible) {
    var _a;
    const display = ((_a = getElementComputedStyle(element)) == null ? void 0 : _a.display) || "inline";
    const treatAsBlock = display !== "inline" || element.nodeName === "BR" ? " " : "";
    if (treatAsBlock)
      ariaNode.children.push(treatAsBlock);
    ariaNode.children.push(getCSSContent(element, "::before") || "");
    const assignedNodes = element.nodeName === "SLOT" ? element.assignedNodes() : [];
    if (assignedNodes.length) {
      for (const child of assignedNodes)
        visit(ariaNode, child, parentElementVisible);
    } else {
      for (let child = element.firstChild; child; child = child.nextSibling) {
        if (!child.assignedSlot)
          visit(ariaNode, child, parentElementVisible);
      }
      if (element.shadowRoot) {
        for (let child = element.shadowRoot.firstChild; child; child = child.nextSibling)
          visit(ariaNode, child, parentElementVisible);
      }
    }
    for (const child of ariaChildren)
      visit(ariaNode, child, parentElementVisible);
    ariaNode.children.push(getCSSContent(element, "::after") || "");
    if (treatAsBlock)
      ariaNode.children.push(treatAsBlock);
    if (ariaNode.children.length === 1 && ariaNode.name === ariaNode.children[0])
      ariaNode.children = [];
    if (ariaNode.role === "link" && element.hasAttribute("href")) {
      const href = element.getAttribute("href");
      ariaNode.props["url"] = truncateDataUrl(href);
    }
    if (ariaNode.role === "textbox" && element.hasAttribute("placeholder") && element.getAttribute("placeholder") !== ariaNode.name) {
      const placeholder = element.getAttribute("placeholder");
      ariaNode.props["placeholder"] = placeholder;
    }
  }
  beginAriaCaches();
  try {
    visit(snapshot.root, rootElement, true);
  } finally {
    endAriaCaches();
  }
  distillAriaSnapshot(snapshot, publicOptions);
  return snapshot;
}
function computeAriaRef(ariaNode, options) {
  var _a;
  if (options.refs === "none")
    return;
  if (options.refs === "interactable" && (!ariaNode.box.visible || !ariaNode.receivesPointerEvents))
    return;
  const element = ariaNodeElement(ariaNode);
  let ariaRef = element._ariaRef;
  if (!ariaRef || ariaRef.role !== ariaNode.role || ariaRef.name !== ariaNode.name) {
    ariaRef = { role: ariaNode.role, name: ariaNode.name, ref: ((_a = options.refPrefix) != null ? _a : "") + "e" + ++lastRef };
    element._ariaRef = ariaRef;
  }
  ariaNode.ref = ariaRef.ref;
}
function toAriaNode(element, options, nameSourceElements) {
  var _a;
  const active = element.ownerDocument.activeElement === element && element.ownerDocument.hasFocus();
  if (element.nodeName === "IFRAME" || element.nodeName === "FRAME") {
    const ariaNode = {
      role: "iframe",
      name: "",
      children: [],
      props: {},
      box: computeBox(element),
      receivesPointerEvents: true,
      active
    };
    setAriaNodeElement(ariaNode, element);
    computeAriaRef(ariaNode, options);
    return ariaNode;
  }
  const defaultRole = options.includeGenericRole ? "generic" : null;
  const role = (_a = getAriaRole(element)) != null ? _a : defaultRole;
  if (!role || role === "presentation" || role === "none")
    return null;
  const name = getElementAccessibleName(element, false);
  const receivesPointerEvents2 = receivesPointerEvents(element);
  const box = computeBox(element);
  if (role === "generic" && box.inline && element.childNodes.length === 1 && element.childNodes[0].nodeType === Node.TEXT_NODE)
    return null;
  const result = {
    role,
    name: normalizeWhiteSpace(name.text),
    children: [],
    props: {},
    box,
    receivesPointerEvents: receivesPointerEvents2,
    active
  };
  setAriaNodeElement(result, element);
  nameSourceElements.set(result, name.elements);
  computeAriaRef(result, options);
  if (kAriaCheckedRoles.includes(role))
    result.checked = getAriaChecked(element);
  if (kAriaDisabledRoles.includes(role))
    result.disabled = getAriaDisabled(element);
  if (kAriaExpandedRoles.includes(role))
    result.expanded = getAriaExpanded(element);
  if (kAriaInvalidRoles.includes(role)) {
    const invalid = getAriaInvalid(element);
    result.invalid = invalid === "false" ? false : invalid === "true" ? true : invalid;
  }
  if (kAriaLevelRoles.includes(role))
    result.level = getAriaLevel(element);
  if (kAriaPressedRoles.includes(role))
    result.pressed = getAriaPressed(element);
  if (kAriaSelectedRoles.includes(role))
    result.selected = getAriaSelected(element);
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    if (element.type !== "checkbox" && element.type !== "radio" && element.type !== "file")
      result.children = [element.value];
  }
  return result;
}
function matchesStringOrRegex(text, template) {
  if (!template)
    return true;
  if (!text)
    return false;
  if (typeof template === "string")
    return text === template;
  return !!text.match(new RegExp(template.pattern));
}
function matchesTextValue(text, template) {
  if (!(template == null ? void 0 : template.normalized))
    return true;
  if (!text)
    return false;
  if (text === template.normalized)
    return true;
  if (text === template.raw)
    return true;
  const regex = cachedRegex(template);
  if (regex)
    return !!text.match(regex);
  return false;
}
var cachedRegexSymbol = /* @__PURE__ */ Symbol("cachedRegex");
function cachedRegex(template) {
  if (template[cachedRegexSymbol] !== void 0)
    return template[cachedRegexSymbol];
  const { raw } = template;
  const canBeRegex = raw.startsWith("/") && raw.endsWith("/") && raw.length > 1;
  let regex;
  try {
    regex = canBeRegex ? new RegExp(raw.slice(1, -1)) : null;
  } catch (e) {
    regex = null;
  }
  template[cachedRegexSymbol] = regex;
  return regex;
}
function matchesExpectAriaTemplate(rootElement, template) {
  const snapshot = generateAriaTree(rootElement, { mode: "default" });
  const matches = matchesNodeDeep(snapshot.root, template, false, false);
  const { json } = renderAriaTreeAsJSON(snapshot, { mode: "default" });
  return {
    matches,
    received: {
      raw: renderAriaSnapshotAsYaml(json),
      regex: renderAriaSnapshotAsYaml(json, { convertStringsToRegex: true })
    }
  };
}
function getAllElementsMatchingExpectAriaTemplate(rootElement, template) {
  const root = generateAriaTree(rootElement, { mode: "default" }).root;
  const matches = matchesNodeDeep(root, template, true, false);
  return matches.map((n) => ariaNodeElement(n));
}
function matchesNode(node, template, isDeepEqual) {
  var _a;
  if (typeof node === "string" && template.kind === "text")
    return matchesTextValue(node, template.text);
  if (node === null || typeof node !== "object" || template.kind !== "role")
    return false;
  if (template.role !== "fragment" && template.role !== node.role)
    return false;
  if (template.checked !== void 0 && template.checked !== node.checked)
    return false;
  if (template.disabled !== void 0 && template.disabled !== node.disabled)
    return false;
  if (template.expanded !== void 0 && template.expanded !== node.expanded)
    return false;
  if (template.invalid !== void 0 && template.invalid !== node.invalid)
    return false;
  if (template.level !== void 0 && template.level !== node.level)
    return false;
  if (template.pressed !== void 0 && template.pressed !== node.pressed)
    return false;
  if (template.selected !== void 0 && template.selected !== node.selected)
    return false;
  if (!matchesStringOrRegex(node.name, template.name))
    return false;
  if (!matchesTextValue(node.props.url, (_a = template.props) == null ? void 0 : _a.url))
    return false;
  if (template.containerMode === "contain")
    return containsList(node.children || [], template.children || []);
  if (template.containerMode === "equal")
    return listEqual(node.children || [], template.children || [], false);
  if (template.containerMode === "deep-equal" || isDeepEqual)
    return listEqual(node.children || [], template.children || [], true);
  return containsList(node.children || [], template.children || []);
}
function listEqual(children, template, isDeepEqual) {
  if (template.length !== children.length)
    return false;
  for (let i = 0; i < template.length; ++i) {
    if (!matchesNode(children[i], template[i], isDeepEqual))
      return false;
  }
  return true;
}
function containsList(children, template) {
  if (template.length > children.length)
    return false;
  const cc = children.slice();
  const tt = template.slice();
  for (const t of tt) {
    let c = cc.shift();
    while (c) {
      if (matchesNode(c, t, false))
        break;
      c = cc.shift();
    }
    if (!c)
      return false;
  }
  return true;
}
function matchesNodeDeep(root, template, collectAll, isDeepEqual) {
  const results = [];
  const visit = (node, parent) => {
    if (matchesNode(node, template, isDeepEqual)) {
      const result = typeof node === "string" ? parent : node;
      if (result)
        results.push(result);
      return !collectAll;
    }
    if (typeof node === "string")
      return false;
    for (const child of node.children || []) {
      if (visit(child, node))
        return true;
    }
    return false;
  };
  visit(root, null);
  return results;
}
function renderAriaTreeAsJSON(ariaSnapshot, publicOptions) {
  const options = toInternalOptions(publicOptions);
  const iframeDepths = {};
  const visit = (ariaNode, depth, renderCursorPointer) => {
    if (ariaNode.role === "iframe" && ariaNode.ref)
      iframeDepths[ariaNode.ref] = depth;
    const node = { role: ariaNode.role };
    if (ariaNode.name)
      node.name = ariaNode.name;
    if (ariaNode.checked === "mixed" || ariaNode.checked === true)
      node.checked = ariaNode.checked;
    if (ariaNode.disabled)
      node.disabled = true;
    if (ariaNode.expanded)
      node.expanded = true;
    if (ariaNode.active && options.renderActive)
      node.active = true;
    if (ariaNode.invalid)
      node.invalid = ariaNode.invalid;
    if (ariaNode.level)
      node.level = ariaNode.level;
    if (ariaNode.pressed === "mixed" || ariaNode.pressed === true)
      node.pressed = ariaNode.pressed;
    if (ariaNode.selected === true)
      node.selected = true;
    if (ariaNode.ref) {
      node.ref = ariaNode.ref;
      if (renderCursorPointer && hasPointerCursor(ariaNode))
        node.cursor = "pointer";
    }
    if (options.renderBoxes) {
      const element = ariaNodeElement(ariaNode);
      if (element) {
        const r = element.getBoundingClientRect();
        node.box = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
      }
    }
    if (ariaNode.props.url !== void 0)
      node.url = ariaNode.props.url;
    if (ariaNode.props.placeholder !== void 0)
      node.placeholder = ariaNode.props.placeholder;
    if (ariaNode.props["aria-hidden"] !== void 0)
      node.ariaHidden = true;
    const singleTextChild = ariaNode.children.length === 1 && typeof ariaNode.children[0] === "string" ? ariaNode.children[0] : void 0;
    const isAtDepthLimit = !!publicOptions.depth && depth === publicOptions.depth;
    if (singleTextChild !== void 0) {
      node.text = singleTextChild;
    } else if (!isAtDepthLimit && ariaNode.children.length) {
      const inCursorPointer = !!ariaNode.ref && renderCursorPointer && hasPointerCursor(ariaNode);
      node.children = ariaNode.children.map((child) => {
        if (typeof child === "string")
          return child;
        return visit(child, depth + 1, renderCursorPointer && !inCursorPointer);
      });
    }
    return node;
  };
  const json = [];
  const nodesToRender = ariaSnapshot.root.role === "fragment" ? ariaSnapshot.root.children : [ariaSnapshot.root];
  for (const nodeToRender of nodesToRender) {
    if (typeof nodeToRender === "string")
      json.push({ role: "text", text: nodeToRender });
    else
      json.push(visit(nodeToRender, 0, !!options.renderCursorPointer));
  }
  return { json, iframeDepths };
}
var elementSymbol = /* @__PURE__ */ Symbol("element");
function ariaNodeElement(ariaNode) {
  return ariaNode[elementSymbol];
}
function setAriaNodeElement(ariaNode, element) {
  ariaNode[elementSymbol] = element;
}
function findNewElement(from, to) {
  const node = findNewNode(from, to);
  return node ? ariaNodeElement(node) : void 0;
}

// packages/injected/src/highlight.css?inline
var highlight_default = ":host{font-size:13px;font-family:system-ui,Ubuntu,Droid Sans,sans-serif;color:#333;color-scheme:light}svg{position:absolute;height:0}x-pw-tooltip{backdrop-filter:blur(5px);background-color:#fff;border-radius:6px;box-shadow:0 .5rem 1.2rem #0000004d;display:none;font-size:12.8px;font-weight:400;left:0;line-height:1.5;max-width:600px;position:absolute;top:0;padding:0;flex-direction:column;overflow:hidden}x-pw-tooltip-line{display:flex;max-width:600px;padding:6px;user-select:none;cursor:pointer}x-pw-tooltip-footer{display:flex;max-width:600px;padding:6px;user-select:none;color:#777}x-pw-dialog{background-color:#fff;pointer-events:auto;border-radius:6px;box-shadow:0 .5rem 1.2rem #0000004d;display:flex;flex-direction:column;position:absolute;z-index:10;font-size:13px}x-pw-dialog:not(.autosize){width:400px;height:150px}x-pw-dialog-body{display:flex;flex-direction:column;flex:auto}x-pw-dialog-body label{margin:5px 8px;display:flex;flex-direction:row;align-items:center}x-pw-highlight{position:absolute;top:0;left:0;width:0;height:0}x-pw-action-point{position:absolute;width:20px;height:20px;background:red;border-radius:10px;margin:-10px 0 0 -10px;z-index:2}x-pw-screencast-highlight,x-pw-screencast-point,x-pw-title{animation:pw-fade-out var(--pw-fade-duration) ease-out var(--pw-fade-delay, 0ms) forwards}x-pw-screencast-highlight,x-pw-screencast-point{position:absolute;pointer-events:none}x-pw-screencast-highlight{z-index:1}x-pw-screencast-point{width:0;height:0;overflow:visible;translate:-50% -50%;z-index:2}x-pw-action-cursor{position:absolute;width:14px;height:21px;pointer-events:none;z-index:4;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.35))}x-pw-action-cursor svg{width:100%;height:100%;position:static;overflow:visible}x-pw-title{position:absolute;backdrop-filter:blur(5px);background-color:#00000080;color:#fff;border-radius:6px;padding:6px;font-size:24px;line-height:1.4;white-space:nowrap;user-select:none;z-index:3}x-pw-user-overlays,x-pw-user-overlay{position:absolute;inset:0}@keyframes pw-fade-out{0%{opacity:1}to{opacity:0}}x-pw-separator{height:1px;margin:6px 9px;background:#949494e5}x-pw-tool-gripper{height:28px;width:24px;margin:2px 0;cursor:grab}x-pw-tool-gripper:active{cursor:grabbing}x-pw-tool-gripper>x-div{width:16px;height:16px;margin:6px 4px;clip-path:url(#icon-gripper);background-color:#555}x-pw-tools-list>label{display:flex;align-items:center;margin:0 10px;user-select:none}x-pw-tools-list{display:flex;width:100%;border-bottom:1px solid #dddddd}x-pw-tool-item{pointer-events:auto;height:28px;width:28px;border-radius:3px}x-pw-tool-item:not(.disabled){cursor:pointer}x-pw-tool-item:not(.disabled):hover{background-color:#dbdbdb}x-pw-tool-item.toggled{background-color:#8acae480}x-pw-tool-item.toggled:not(.disabled):hover{background-color:#8acae4c4}x-pw-tool-item>x-div{width:16px;height:16px;margin:6px;background-color:#3a3a3a}x-pw-tool-item.disabled>x-div{background-color:#61616180;cursor:default}x-pw-tool-item.record.toggled{background-color:transparent}x-pw-tool-item.record.toggled:not(.disabled):hover{background-color:#dbdbdb}x-pw-tool-item.record.toggled>x-div{background-color:#a1260d}x-pw-tool-item.record.disabled.toggled>x-div{opacity:.8}x-pw-tool-item.accept>x-div{background-color:#388a34}x-pw-tool-item.record>x-div{clip-path:url(#icon-circle-large-filled)}x-pw-tool-item.record.toggled>x-div{clip-path:url(#icon-stop-circle)}x-pw-tool-item.pick-locator>x-div{clip-path:url(#icon-inspect)}x-pw-tool-item.text>x-div{clip-path:url(#icon-whole-word)}x-pw-tool-item.visibility>x-div{clip-path:url(#icon-eye)}x-pw-tool-item.value>x-div{clip-path:url(#icon-symbol-constant)}x-pw-tool-item.snapshot>x-div{clip-path:url(#icon-gist)}x-pw-tool-item.accept>x-div{clip-path:url(#icon-check)}x-pw-tool-item.cancel>x-div{clip-path:url(#icon-close)}x-pw-tool-item.succeeded>x-div{clip-path:url(#icon-pass);background-color:#388a34!important}x-pw-overlay{position:absolute;top:0;max-width:min-content;z-index:2147483647;background:transparent;pointer-events:auto}x-pw-overlay x-pw-tools-list{background-color:#fffd;box-shadow:#0000001a 0 5px 5px;border-radius:3px;border-bottom:none}x-pw-overlay x-pw-tool-item{margin:2px}textarea.text-editor{font-family:system-ui,Ubuntu,Droid Sans,sans-serif;flex:auto;border:none;margin:6px 10px;color:#333;outline:1px solid transparent!important;resize:none;padding:0;font-size:13px}textarea.text-editor.does-not-match{outline:1px solid red!important}x-div{display:block}x-spacer{flex:auto}*{box-sizing:border-box}*[hidden]{display:none!important}x-locator-editor{flex:none;width:100%;height:60px;padding:4px;border-bottom:1px solid #dddddd;outline:1px solid transparent}x-locator-editor.does-not-match{outline:1px solid red}.CodeMirror{width:100%!important;height:100%!important}x-pw-action-list{flex:auto;display:flex;flex-direction:column;user-select:none}x-pw-action-item{padding:6px 10px;cursor:pointer;overflow:hidden}x-pw-action-item:hover{background-color:#f2f2f2}x-pw-action-item:last-child{border-bottom-left-radius:6px;border-bottom-right-radius:6px}\\n";

// packages/injected/src/highlight.ts
var Highlight = class {
  constructor(injectedScript) {
    this._renderedEntries = [];
    this._screencastDecorations = [];
    this._userOverlays = /* @__PURE__ */ new Map();
    this._userOverlayHidden = false;
    this._language = "javascript";
    this._elementHighlights = [];
    this._injectedScript = injectedScript;
    const document = injectedScript.document;
    this._isUnderTest = injectedScript.isUnderTest;
    this._glassPaneElement = document.createElement("x-pw-glass");
    this._glassPaneElement.setAttribute("popover", "manual");
    this._glassPaneElement.style.inset = "0";
    this._glassPaneElement.style.width = "100%";
    this._glassPaneElement.style.height = "100%";
    this._glassPaneElement.style.maxWidth = "none";
    this._glassPaneElement.style.maxHeight = "none";
    this._glassPaneElement.style.padding = "0";
    this._glassPaneElement.style.margin = "0";
    this._glassPaneElement.style.border = "none";
    this._glassPaneElement.style.overflow = "visible";
    this._glassPaneElement.style.pointerEvents = "none";
    this._glassPaneElement.style.display = "flex";
    this._glassPaneElement.style.backgroundColor = "transparent";
    this._actionCursorElement = document.createElement("x-pw-action-cursor");
    this._actionCursorElement.style.visibility = "hidden";
    this._actionCursorElement.appendChild(this._createCursorSvg(document));
    this._titleElement = document.createElement("x-pw-title");
    this._titleElement.setAttribute("hidden", "true");
    this._userOverlayContainer = document.createElement("x-pw-user-overlays");
    this._userOverlayContainer.setAttribute("hidden", "true");
    this._glassPaneShadow = this._glassPaneElement.attachShadow({ mode: this._isUnderTest ? "open" : "closed" });
    if (typeof this._glassPaneShadow.adoptedStyleSheets.push === "function") {
      const sheet = new this._injectedScript.window.CSSStyleSheet();
      sheet.replaceSync(highlight_default);
      this._glassPaneShadow.adoptedStyleSheets.push(sheet);
    } else {
      const styleElement = this._injectedScript.document.createElement("style");
      styleElement.textContent = highlight_default;
      this._glassPaneShadow.appendChild(styleElement);
    }
    this._glassPaneShadow.appendChild(this._actionCursorElement);
    this._glassPaneShadow.appendChild(this._titleElement);
    this._glassPaneShadow.appendChild(this._userOverlayContainer);
  }
  install() {
    if (!this._injectedScript.document.documentElement)
      return;
    if (!this._injectedScript.document.documentElement.contains(this._glassPaneElement) || this._glassPaneElement.nextElementSibling)
      this._injectedScript.document.documentElement.appendChild(this._glassPaneElement);
    this._bringToFront();
  }
  _bringToFront() {
    this._glassPaneElement.hidePopover();
    this._glassPaneElement.showPopover();
  }
  setLanguage(language) {
    this._language = language;
  }
  setElementHighlights(highlights) {
    const hadHighlights = this._elementHighlights.length > 0;
    this._elementHighlights = highlights;
    if (this._elementHighlights.length) {
      this._ensureElementHighlightRaf();
    } else if (hadHighlights) {
      if (this._rafRequest) {
        this._injectedScript.utils.builtins.cancelAnimationFrame(this._rafRequest);
        this._rafRequest = void 0;
      }
      this.clearHighlight();
    }
  }
  _ensureElementHighlightRaf() {
    if (this._rafRequest)
      return;
    const tick = () => {
      const entries = [];
      const glassPanes = [...this._injectedScript.document.querySelectorAll("x-pw-glass")];
      for (const { selector, cssStyle } of this._elementHighlights) {
        let elements = [];
        try {
          elements = this._injectedScript.querySelectorAll(selector, this._injectedScript.document.documentElement);
        } catch {
        }
        elements = elements.filter((element) => !glassPanes.some((pane) => this._injectedScript.utils.isInsideScope(pane, element)));
        const locator = selector.parts.some((part) => part.name === "aria-template") ? void 0 : asLocator(this._language, stringifySelector(selector));
        const color = elements.length > 1 ? "#f6b26b7f" : "#6fa8dc7f";
        for (let i = 0; i < elements.length; ++i) {
          const suffix = elements.length > 1 ? \` [\${i + 1} of \${elements.length}]\` : "";
          entries.push({ element: elements[i], color, tooltipText: locator === void 0 ? void 0 : locator + suffix, cssStyle });
        }
      }
      this.updateHighlight(entries);
      this._rafRequest = this._injectedScript.utils.builtins.requestAnimationFrame(tick);
    };
    this._rafRequest = this._injectedScript.utils.builtins.requestAnimationFrame(tick);
  }
  uninstall() {
    if (this._rafRequest) {
      this._injectedScript.utils.builtins.cancelAnimationFrame(this._rafRequest);
      this._rafRequest = void 0;
    }
    this._elementHighlights = [];
    this._clearUserOverlayTimer();
    this._glassPaneElement.remove();
  }
  showActionPoint(x, y) {
    if (!this._actionPointElement) {
      this._actionPointElement = this._injectedScript.document.createElement("x-pw-action-point");
      this._glassPaneShadow.appendChild(this._actionPointElement);
    }
    this._actionPointElement.style.top = y + "px";
    this._actionPointElement.style.left = x + "px";
    this._actionPointElement.hidden = false;
  }
  hideActionPoint() {
    if (this._actionPointElement)
      this._actionPointElement.hidden = true;
  }
  showScreencastHighlight(box, style, fadeDuration) {
    const element = this._createScreencastDecoration("x-pw-screencast-highlight", style, fadeDuration);
    element.style.left = box.x + "px";
    element.style.top = box.y + "px";
    element.style.width = box.width + "px";
    element.style.height = box.height + "px";
  }
  showScreencastPoint(x, y, style, fadeDuration) {
    const element = this._createScreencastDecoration("x-pw-screencast-point", style, fadeDuration);
    element.style.left = x + "px";
    element.style.top = y + "px";
  }
  hideScreencastDecorations() {
    for (const element of this._screencastDecorations)
      element.remove();
    this._screencastDecorations = [];
  }
  _createScreencastDecoration(name, style, fadeDuration) {
    const element = this._injectedScript.document.createElement(name);
    element.style.cssText = style;
    if (fadeDuration)
      element.style.setProperty("--pw-fade-duration", fadeDuration + "ms");
    this._glassPaneShadow.appendChild(element);
    this._screencastDecorations.push(element);
    return element;
  }
  moveActionCursor(x, y, fadeDuration) {
    var _a;
    const element = this._actionCursorElement;
    const from = element.getBoundingClientRect();
    const wasVisible = element.style.visibility === "visible";
    (_a = this._actionCursorAnimation) == null ? void 0 : _a.cancel();
    this._actionCursorAnimation = void 0;
    element.style.left = x + "px";
    element.style.top = y + "px";
    element.style.visibility = "visible";
    const dx = from.left - x;
    const dy = from.top - y;
    if (!wasVisible || !fadeDuration || Math.hypot(dx, dy) < 1)
      return;
    const duration = Math.max(80, Math.min(fadeDuration * 0.6, 400));
    this._actionCursorAnimation = element.animate(cursorPathKeyframes(dx, dy, x + y + dx + dy), { duration, easing: "cubic-bezier(0.5, 0, 0.3, 1)" });
  }
  restoreActionCursor(x, y) {
    if (this._actionCursorElement.style.visibility !== "visible")
      this.moveActionCursor(x, y);
  }
  hideActionCursor() {
    this._actionCursorElement.style.visibility = "hidden";
  }
  _createCursorSvg(document) {
    const svgNs = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNs, "svg");
    svg.setAttribute("viewBox", "0 0 12 18");
    const path = document.createElementNS(svgNs, "path");
    path.setAttribute("d", "M0 0 L0 15.8 L3.9 12.4 L6.6 18.6 L8.9 17.6 L6.2 11.4 L11.2 11.4 Z");
    path.setAttribute("fill", "black");
    path.setAttribute("stroke", "white");
    path.setAttribute("stroke-width", "1.6");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("paint-order", "stroke");
    svg.appendChild(path);
    return svg;
  }
  showActionTitle(text, fadeDuration, position, style) {
    this._titleElement.textContent = text;
    this._titleElement.hidden = false;
    this._titleElement.style.cssText = style != null ? style : "";
    if (fadeDuration) {
      const fadeTime = fadeDuration / 4;
      this._titleElement.style.setProperty("--pw-fade-duration", fadeTime + "ms");
      this._titleElement.style.setProperty("--pw-fade-delay", fadeDuration - fadeTime + "ms");
    }
    switch (position) {
      case "top-left":
        this._titleElement.style.top = "6px";
        this._titleElement.style.left = "6px";
        break;
      case "top":
        this._titleElement.style.top = "6px";
        this._titleElement.style.left = "50%";
        this._titleElement.style.transform = "translateX(-50%)";
        break;
      case "bottom-left":
        this._titleElement.style.bottom = "6px";
        this._titleElement.style.left = "6px";
        break;
      case "bottom":
        this._titleElement.style.bottom = "6px";
        this._titleElement.style.left = "50%";
        this._titleElement.style.transform = "translateX(-50%)";
        break;
      case "bottom-right":
        this._titleElement.style.bottom = "6px";
        this._titleElement.style.right = "6px";
        break;
      case "top-right":
      default:
        this._titleElement.style.top = "6px";
        this._titleElement.style.right = "6px";
        break;
    }
  }
  hideActionTitle() {
    this._titleElement.hidden = true;
  }
  addUserOverlay(id, html) {
    const element = this._injectedScript.document.createElement("div");
    element.className = "x-pw-user-overlay";
    element.innerHTML = html;
    for (const script of element.querySelectorAll("script"))
      script.remove();
    for (const el of element.querySelectorAll("*")) {
      for (const attr of [...el.attributes]) {
        if (attr.name.startsWith("on"))
          el.removeAttribute(attr.name);
      }
    }
    this._userOverlays.set(id, element);
    this._userOverlayContainer.appendChild(element);
    this._userOverlayContainer.hidden = this._userOverlayHidden;
    this._ensureUserOverlayTimer();
    return id;
  }
  getUserOverlay(id) {
    return this._userOverlays.get(id);
  }
  removeUserOverlay(id) {
    const element = this._userOverlays.get(id);
    if (element) {
      element.remove();
      this._userOverlays.delete(id);
    }
    if (this._userOverlays.size === 0) {
      this._userOverlayContainer.hidden = true;
      this._clearUserOverlayTimer();
    }
  }
  // Elements that enter the top layer later paint above the glass pane, so keep re-promoting it while overlays are showing.
  _ensureUserOverlayTimer() {
    if (this._userOverlayTimer !== void 0)
      return;
    const tick = () => {
      this.install();
      this._userOverlayTimer = this._injectedScript.utils.builtins.setTimeout(tick, 500);
    };
    this._userOverlayTimer = this._injectedScript.utils.builtins.setTimeout(tick, 500);
  }
  _clearUserOverlayTimer() {
    if (this._userOverlayTimer === void 0)
      return;
    this._injectedScript.utils.builtins.clearTimeout(this._userOverlayTimer);
    this._userOverlayTimer = void 0;
  }
  setUserOverlaysVisible(visible) {
    this._userOverlayHidden = !visible;
    this._userOverlayContainer.hidden = !visible || this._userOverlays.size === 0;
  }
  clearHighlight() {
    var _a, _b;
    for (const entry of this._renderedEntries) {
      (_a = entry.highlightElement) == null ? void 0 : _a.remove();
      (_b = entry.tooltipElement) == null ? void 0 : _b.remove();
    }
    this._renderedEntries = [];
  }
  addMaskedElements(elements, color) {
    const existingEntries = this._renderedEntries.map((e) => ({ element: e.targetElement, color: e.color }));
    const newEntries = elements.map((element) => ({ element, color }));
    this.updateHighlight([...existingEntries, ...newEntries]);
  }
  updateHighlight(entries) {
    if (this._highlightIsUpToDate(entries))
      return;
    this.clearHighlight();
    for (const entry of entries) {
      const highlightElement = this._createHighlightElement();
      this._glassPaneShadow.appendChild(highlightElement);
      let tooltipElement;
      if (entry.tooltipText) {
        tooltipElement = this._injectedScript.document.createElement("x-pw-tooltip");
        this._glassPaneShadow.appendChild(tooltipElement);
        tooltipElement.style.top = "0";
        tooltipElement.style.left = "0";
        tooltipElement.style.display = "flex";
        const lineElement = this._injectedScript.document.createElement("x-pw-tooltip-line");
        lineElement.textContent = entry.tooltipText;
        tooltipElement.appendChild(lineElement);
      }
      this._renderedEntries.push({ targetElement: entry.element, box: toDOMRect(entry.box), color: entry.color, cssStyle: entry.cssStyle, tooltipElement, highlightElement });
    }
    for (const entry of this._renderedEntries) {
      if (!entry.box && !entry.targetElement)
        continue;
      entry.box = entry.box || entry.targetElement.getBoundingClientRect();
      if (!entry.tooltipElement)
        continue;
      const { anchorLeft, anchorTop } = this.tooltipPosition(entry.box, entry.tooltipElement);
      entry.tooltipTop = anchorTop;
      entry.tooltipLeft = anchorLeft;
    }
    for (const entry of this._renderedEntries) {
      if (entry.tooltipElement) {
        entry.tooltipElement.style.top = entry.tooltipTop + "px";
        entry.tooltipElement.style.left = entry.tooltipLeft + "px";
      }
      const box = entry.box;
      entry.highlightElement.style.backgroundColor = entry.color;
      entry.highlightElement.style.left = box.x + "px";
      entry.highlightElement.style.top = box.y + "px";
      entry.highlightElement.style.width = box.width + "px";
      entry.highlightElement.style.height = box.height + "px";
      entry.highlightElement.style.display = "block";
      if (entry.cssStyle)
        entry.highlightElement.style.cssText += ";" + entry.cssStyle;
      if (this._isUnderTest)
        console.error("Highlight box for test: " + JSON.stringify({ x: box.x, y: box.y, width: box.width, height: box.height }));
    }
  }
  firstBox() {
    var _a;
    return (_a = this._renderedEntries[0]) == null ? void 0 : _a.box;
  }
  firstTooltipBox() {
    const entry = this._renderedEntries[0];
    if (!entry || !entry.tooltipElement || entry.tooltipLeft === void 0 || entry.tooltipTop === void 0)
      return;
    return {
      x: entry.tooltipLeft,
      y: entry.tooltipTop,
      left: entry.tooltipLeft,
      top: entry.tooltipTop,
      width: entry.tooltipElement.offsetWidth,
      height: entry.tooltipElement.offsetHeight,
      bottom: entry.tooltipTop + entry.tooltipElement.offsetHeight,
      right: entry.tooltipLeft + entry.tooltipElement.offsetWidth,
      toJSON: () => {
      }
    };
  }
  // Note: there is a copy of this method in dialog.tsx. Please fix bugs in both places.
  tooltipPosition(box, tooltipElement) {
    const tooltipWidth = tooltipElement.offsetWidth;
    const tooltipHeight = tooltipElement.offsetHeight;
    const totalWidth = this._glassPaneElement.offsetWidth;
    const totalHeight = this._glassPaneElement.offsetHeight;
    let anchorLeft = Math.max(5, box.left);
    if (anchorLeft + tooltipWidth > totalWidth - 5)
      anchorLeft = totalWidth - tooltipWidth - 5;
    let anchorTop = Math.max(0, box.bottom) + 5;
    if (anchorTop + tooltipHeight > totalHeight - 5) {
      if (Math.max(0, box.top) > tooltipHeight + 5) {
        anchorTop = Math.max(0, box.top) - tooltipHeight - 5;
      } else {
        anchorTop = totalHeight - 5 - tooltipHeight;
      }
    }
    return { anchorLeft, anchorTop };
  }
  _highlightIsUpToDate(entries) {
    if (entries.length !== this._renderedEntries.length)
      return false;
    for (let i = 0; i < this._renderedEntries.length; ++i) {
      if (entries[i].element !== this._renderedEntries[i].targetElement)
        return false;
      if (entries[i].color !== this._renderedEntries[i].color)
        return false;
      if (entries[i].cssStyle !== this._renderedEntries[i].cssStyle)
        return false;
      const oldBox = this._renderedEntries[i].box;
      if (!oldBox)
        return false;
      const box = entries[i].box ? toDOMRect(entries[i].box) : entries[i].element.getBoundingClientRect();
      if (box.top !== oldBox.top || box.right !== oldBox.right || box.bottom !== oldBox.bottom || box.left !== oldBox.left)
        return false;
    }
    return true;
  }
  _createHighlightElement() {
    return this._injectedScript.document.createElement("x-pw-highlight");
  }
  appendChild(element) {
    this._glassPaneShadow.appendChild(element);
  }
  onGlassPaneClick(handler) {
    this._glassPaneElement.style.pointerEvents = "auto";
    this._glassPaneElement.style.backgroundColor = "rgba(0, 0, 0, 0.3)";
    this._glassPaneElement.addEventListener("click", handler);
  }
  offGlassPaneClick(handler) {
    this._glassPaneElement.style.pointerEvents = "none";
    this._glassPaneElement.style.backgroundColor = "transparent";
    this._glassPaneElement.removeEventListener("click", handler);
  }
};
function cursorPathKeyframes(dx, dy, seed) {
  const random = (salt) => {
    const value = Math.sin(seed * 12.9898 + salt * 78.233) * 43758.5453;
    return value - Math.floor(value);
  };
  const distance = Math.hypot(dx, dy);
  const normalX = -dy / distance;
  const normalY = dx / distance;
  const side = random(1) < 0.5 ? -1 : 1;
  const startBow = side * distance * (0.03 + 0.03 * random(2));
  const endBow = side * distance * (0.01 + 0.02 * random(3));
  const c1x = dx * 2 / 3 + normalX * startBow;
  const c1y = dy * 2 / 3 + normalY * startBow;
  const c2x = dx / 3 + normalX * endBow;
  const c2y = dy / 3 + normalY * endBow;
  const keyframes = [];
  const steps = 30;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const px = u * u * u * dx + 3 * u * u * t * c1x + 3 * u * t * t * c2x;
    const py = u * u * u * dy + 3 * u * u * t * c1y + 3 * u * t * t * c2y;
    keyframes.push({ transform: \`translate(\${px}px, \${py}px)\` });
  }
  return keyframes;
}
function toDOMRect(box) {
  if (!box)
    return void 0;
  return new DOMRect(box.x, box.y, box.width, box.height);
}

// packages/injected/src/layoutSelectorUtils.ts
function boxRightOf(box1, box2, maxDistance) {
  const distance = box1.left - box2.right;
  if (distance < 0 || maxDistance !== void 0 && distance > maxDistance)
    return;
  return distance + Math.max(box2.bottom - box1.bottom, 0) + Math.max(box1.top - box2.top, 0);
}
function boxLeftOf(box1, box2, maxDistance) {
  const distance = box2.left - box1.right;
  if (distance < 0 || maxDistance !== void 0 && distance > maxDistance)
    return;
  return distance + Math.max(box2.bottom - box1.bottom, 0) + Math.max(box1.top - box2.top, 0);
}
function boxAbove(box1, box2, maxDistance) {
  const distance = box2.top - box1.bottom;
  if (distance < 0 || maxDistance !== void 0 && distance > maxDistance)
    return;
  return distance + Math.max(box1.left - box2.left, 0) + Math.max(box2.right - box1.right, 0);
}
function boxBelow(box1, box2, maxDistance) {
  const distance = box1.top - box2.bottom;
  if (distance < 0 || maxDistance !== void 0 && distance > maxDistance)
    return;
  return distance + Math.max(box1.left - box2.left, 0) + Math.max(box2.right - box1.right, 0);
}
function boxNear(box1, box2, maxDistance) {
  const kThreshold = maxDistance === void 0 ? 50 : maxDistance;
  let score = 0;
  if (box1.left - box2.right >= 0)
    score += box1.left - box2.right;
  if (box2.left - box1.right >= 0)
    score += box2.left - box1.right;
  if (box2.top - box1.bottom >= 0)
    score += box2.top - box1.bottom;
  if (box1.top - box2.bottom >= 0)
    score += box1.top - box2.bottom;
  return score > kThreshold ? void 0 : score;
}
var kLayoutSelectorNames = ["left-of", "right-of", "above", "below", "near"];
function layoutSelectorScore(name, element, inner, maxDistance) {
  const box = element.getBoundingClientRect();
  const scorer = { "left-of": boxLeftOf, "right-of": boxRightOf, "above": boxAbove, "below": boxBelow, "near": boxNear }[name];
  let bestScore;
  for (const e of inner) {
    if (e === element)
      continue;
    const score = scorer(box, e.getBoundingClientRect(), maxDistance);
    if (score === void 0)
      continue;
    if (bestScore === void 0 || score < bestScore)
      bestScore = score;
  }
  return bestScore;
}

// packages/injected/src/selectorUtils.ts
function matchesAttributePart(value, attr) {
  const objValue = typeof value === "string" && !attr.caseSensitive ? value.toUpperCase() : value;
  const attrValue = typeof attr.value === "string" && !attr.caseSensitive ? attr.value.toUpperCase() : attr.value;
  if (attr.op === "<truthy>")
    return !!objValue;
  if (attr.op === "=") {
    if (attrValue instanceof RegExp) {
      attrValue.lastIndex = 0;
      return typeof objValue === "string" && !!objValue.match(attrValue);
    }
    return objValue === attrValue;
  }
  if (typeof objValue !== "string" || typeof attrValue !== "string")
    return false;
  if (attr.op === "*=")
    return objValue.includes(attrValue);
  if (attr.op === "^=")
    return objValue.startsWith(attrValue);
  if (attr.op === "$=")
    return objValue.endsWith(attrValue);
  if (attr.op === "|=")
    return objValue === attrValue || objValue.startsWith(attrValue + "-");
  if (attr.op === "~=")
    return objValue.split(" ").includes(attrValue);
  return false;
}
function shouldSkipForTextMatching(element) {
  const document = element.ownerDocument;
  return element.nodeName === "SCRIPT" || element.nodeName === "NOSCRIPT" || element.nodeName === "STYLE" || document.head && document.head.contains(element);
}
function elementText(cache, root) {
  let value = cache.get(root);
  if (value === void 0) {
    value = { full: "", normalized: "", immediate: [] };
    if (!shouldSkipForTextMatching(root)) {
      let currentImmediate = "";
      if (root instanceof HTMLInputElement && (root.type === "submit" || root.type === "button" || root.type === "reset")) {
        value = { full: root.value, normalized: normalizeWhiteSpace(root.value), immediate: [root.value] };
      } else {
        for (let child = root.firstChild; child; child = child.nextSibling) {
          if (child.nodeType === Node.TEXT_NODE) {
            value.full += child.nodeValue || "";
            currentImmediate += child.nodeValue || "";
          } else if (child.nodeType === Node.COMMENT_NODE) {
            continue;
          } else {
            if (currentImmediate)
              value.immediate.push(currentImmediate);
            currentImmediate = "";
            if (child.nodeType === Node.ELEMENT_NODE)
              value.full += elementText(cache, child).full;
          }
        }
        if (currentImmediate)
          value.immediate.push(currentImmediate);
        if (root.shadowRoot)
          value.full += elementText(cache, root.shadowRoot).full;
        if (value.full)
          value.normalized = normalizeWhiteSpace(value.full);
      }
    }
    cache.set(root, value);
  }
  return value;
}
function elementMatchesText(cache, element, matcher) {
  if (shouldSkipForTextMatching(element))
    return "none";
  if (!matcher(elementText(cache, element)))
    return "none";
  for (let child = element.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === Node.ELEMENT_NODE && matcher(elementText(cache, child)))
      return "selfAndChildren";
  }
  if (element.shadowRoot && matcher(elementText(cache, element.shadowRoot)))
    return "selfAndChildren";
  return "self";
}
function getElementLabels(textCache, element, options) {
  let labels = getAriaLabelledByElements(element);
  if (labels) {
    if (options == null ? void 0 : options.skipRefsInsideElement)
      labels = labels.filter((label) => label !== element && !element.contains(label));
    return labels.map((label) => elementText(textCache, label));
  }
  const ariaLabel = element.getAttribute("aria-label");
  if (ariaLabel !== null && !!ariaLabel.trim())
    return [{ full: ariaLabel, normalized: normalizeWhiteSpace(ariaLabel), immediate: [ariaLabel] }];
  const isNonHiddenInput = element.nodeName === "INPUT" && element.type !== "hidden";
  if (["BUTTON", "METER", "OUTPUT", "PROGRESS", "SELECT", "TEXTAREA"].includes(element.nodeName) || isNonHiddenInput) {
    const labels2 = element.labels;
    if (labels2)
      return [...labels2].map((label) => elementText(textCache, label));
  }
  return [];
}

// packages/injected/src/roleSelectorEngine.ts
var kSupportedAttributes = ["selected", "checked", "pressed", "expanded", "level", "disabled", "name", "description", "include-hidden"];
kSupportedAttributes.sort();
function validateSupportedRole(attr, roles, role) {
  if (!roles.includes(role))
    throw new Error(\`"\${attr}" attribute is only supported for roles: \${roles.slice().sort().map((role2) => \`"\${role2}"\`).join(", ")}\`);
}
function validateSupportedValues(attr, values) {
  if (attr.op !== "<truthy>" && !values.includes(attr.value))
    throw new Error(\`"\${attr.name}" must be one of \${values.map((v) => JSON.stringify(v)).join(", ")}\`);
}
function validateSupportedOp(attr, ops) {
  if (!ops.includes(attr.op))
    throw new Error(\`"\${attr.name}" does not support "\${attr.op}" matcher\`);
}
function validateAttributes(attrs, role) {
  const options = { role };
  for (const attr of attrs) {
    switch (attr.name) {
      case "checked": {
        validateSupportedRole(attr.name, kAriaCheckedRoles, role);
        validateSupportedValues(attr, [true, false, "mixed"]);
        validateSupportedOp(attr, ["<truthy>", "="]);
        options.checked = attr.op === "<truthy>" ? true : attr.value;
        break;
      }
      case "pressed": {
        validateSupportedRole(attr.name, kAriaPressedRoles, role);
        validateSupportedValues(attr, [true, false, "mixed"]);
        validateSupportedOp(attr, ["<truthy>", "="]);
        options.pressed = attr.op === "<truthy>" ? true : attr.value;
        break;
      }
      case "selected": {
        validateSupportedRole(attr.name, kAriaSelectedRoles, role);
        validateSupportedValues(attr, [true, false]);
        validateSupportedOp(attr, ["<truthy>", "="]);
        options.selected = attr.op === "<truthy>" ? true : attr.value;
        break;
      }
      case "expanded": {
        validateSupportedRole(attr.name, kAriaExpandedRoles, role);
        validateSupportedValues(attr, [true, false]);
        validateSupportedOp(attr, ["<truthy>", "="]);
        options.expanded = attr.op === "<truthy>" ? true : attr.value;
        break;
      }
      case "level": {
        validateSupportedRole(attr.name, kAriaLevelRoles, role);
        if (typeof attr.value === "string")
          attr.value = +attr.value;
        if (attr.op !== "=" || typeof attr.value !== "number" || Number.isNaN(attr.value))
          throw new Error(\`"level" attribute must be compared to a number\`);
        options.level = attr.value;
        break;
      }
      case "disabled": {
        validateSupportedValues(attr, [true, false]);
        validateSupportedOp(attr, ["<truthy>", "="]);
        options.disabled = attr.op === "<truthy>" ? true : attr.value;
        break;
      }
      case "name": {
        if (attr.op === "<truthy>")
          throw new Error(\`"name" attribute must have a value\`);
        if (typeof attr.value !== "string" && !(attr.value instanceof RegExp))
          throw new Error(\`"name" attribute must be a string or a regular expression\`);
        options.name = attr.value;
        options.nameOp = attr.op;
        options.nameExact = attr.caseSensitive;
        break;
      }
      case "description": {
        if (attr.op === "<truthy>")
          throw new Error(\`"description" attribute must have a value\`);
        if (typeof attr.value !== "string" && !(attr.value instanceof RegExp))
          throw new Error(\`"description" attribute must be a string or a regular expression\`);
        options.description = attr.value;
        options.descriptionOp = attr.op;
        options.descriptionExact = attr.caseSensitive;
        break;
      }
      case "include-hidden": {
        validateSupportedValues(attr, [true, false]);
        validateSupportedOp(attr, ["<truthy>", "="]);
        options.includeHidden = attr.op === "<truthy>" ? true : attr.value;
        break;
      }
      default: {
        throw new Error(\`Unknown attribute "\${attr.name}", must be one of \${kSupportedAttributes.map((a) => \`"\${a}"\`).join(", ")}.\`);
      }
    }
  }
  return options;
}
function queryRole(scope, options, internal) {
  const result = [];
  const match = (element) => {
    if (getAriaRole(element) !== options.role)
      return;
    if (options.selected !== void 0 && getAriaSelected(element) !== options.selected)
      return;
    if (options.checked !== void 0 && getAriaChecked(element) !== options.checked)
      return;
    if (options.pressed !== void 0 && getAriaPressed(element) !== options.pressed)
      return;
    if (options.expanded !== void 0 && getAriaExpanded(element) !== options.expanded)
      return;
    if (options.level !== void 0 && getAriaLevel(element) !== options.level)
      return;
    if (options.disabled !== void 0 && getAriaDisabled(element) !== options.disabled)
      return;
    if (!options.includeHidden) {
      const isHidden = isElementHiddenForAria(element);
      if (isHidden)
        return;
    }
    if (options.name !== void 0) {
      const accessibleName = normalizeWhiteSpace(getElementAccessibleNameText(element, !!options.includeHidden));
      if (typeof options.name === "string")
        options.name = normalizeWhiteSpace(options.name);
      if (internal && !options.nameExact && options.nameOp === "=")
        options.nameOp = "*=";
      if (!matchesAttributePart(accessibleName, { name: "", jsonPath: [], op: options.nameOp || "=", value: options.name, caseSensitive: !!options.nameExact }))
        return;
    }
    if (options.description !== void 0) {
      const accessibleDescription = normalizeWhiteSpace(getElementAccessibleDescription(element, !!options.includeHidden).text);
      if (typeof options.description === "string")
        options.description = normalizeWhiteSpace(options.description);
      if (internal && !options.descriptionExact && options.descriptionOp === "=")
        options.descriptionOp = "*=";
      if (!matchesAttributePart(accessibleDescription, { name: "", jsonPath: [], op: options.descriptionOp || "=", value: options.description, caseSensitive: !!options.descriptionExact }))
        return;
    }
    result.push(element);
  };
  const query = (root) => {
    const shadows = [];
    if (root.shadowRoot)
      shadows.push(root.shadowRoot);
    for (const element of root.querySelectorAll("*")) {
      match(element);
      if (element.shadowRoot)
        shadows.push(element.shadowRoot);
    }
    shadows.forEach(query);
  };
  query(scope);
  return result;
}
function createRoleEngine(internal) {
  return {
    queryAll: (scope, selector) => {
      const parsed = parseAttributeSelector(selector, true);
      const role = parsed.name.toLowerCase();
      if (!role)
        throw new Error(\`Role must not be empty\`);
      const options = validateAttributes(parsed.attributes, role);
      beginAriaCaches();
      try {
        return queryRole(scope, options, internal);
      } finally {
        endAriaCaches();
      }
    }
  };
}

// packages/injected/src/selectorEvaluator.ts
var SelectorEvaluatorImpl = class {
  constructor() {
    this._retainCacheCounter = 0;
    this._cacheText = /* @__PURE__ */ new Map();
    this._cacheQueryCSS = /* @__PURE__ */ new Map();
    this._cacheMatches = /* @__PURE__ */ new Map();
    this._cacheQuery = /* @__PURE__ */ new Map();
    this._cacheMatchesSimple = /* @__PURE__ */ new Map();
    this._cacheMatchesParents = /* @__PURE__ */ new Map();
    this._cacheCallMatches = /* @__PURE__ */ new Map();
    this._cacheCallQuery = /* @__PURE__ */ new Map();
    this._cacheQuerySimple = /* @__PURE__ */ new Map();
    this._engines = /* @__PURE__ */ new Map();
    this._engines.set("not", notEngine);
    this._engines.set("is", isEngine);
    this._engines.set("where", isEngine);
    this._engines.set("has", hasEngine);
    this._engines.set("scope", scopeEngine);
    this._engines.set("light", lightEngine);
    this._engines.set("visible", visibleEngine);
    this._engines.set("text", textEngine);
    this._engines.set("text-is", textIsEngine);
    this._engines.set("text-matches", textMatchesEngine);
    this._engines.set("has-text", hasTextEngine);
    this._engines.set("right-of", createLayoutEngine("right-of"));
    this._engines.set("left-of", createLayoutEngine("left-of"));
    this._engines.set("above", createLayoutEngine("above"));
    this._engines.set("below", createLayoutEngine("below"));
    this._engines.set("near", createLayoutEngine("near"));
    this._engines.set("nth-match", nthMatchEngine);
    const allNames = [...this._engines.keys()];
    allNames.sort();
    const parserNames = [...customCSSNames];
    parserNames.sort();
    if (allNames.join("|") !== parserNames.join("|"))
      throw new Error(\`Please keep customCSSNames in sync with evaluator engines: \${allNames.join("|")} vs \${parserNames.join("|")}\`);
  }
  begin() {
    ++this._retainCacheCounter;
  }
  end() {
    --this._retainCacheCounter;
    if (!this._retainCacheCounter) {
      this._cacheQueryCSS.clear();
      this._cacheMatches.clear();
      this._cacheQuery.clear();
      this._cacheMatchesSimple.clear();
      this._cacheMatchesParents.clear();
      this._cacheCallMatches.clear();
      this._cacheCallQuery.clear();
      this._cacheQuerySimple.clear();
      this._cacheText.clear();
    }
  }
  _cached(cache, main, rest, cb) {
    if (!cache.has(main))
      cache.set(main, []);
    const entries = cache.get(main);
    const entry = entries.find((e) => rest.every((value, index) => e.rest[index] === value));
    if (entry)
      return entry.result;
    const result = cb();
    entries.push({ rest, result });
    return result;
  }
  _checkSelector(s) {
    const wellFormed = typeof s === "object" && s && (Array.isArray(s) || "simples" in s && s.simples.length);
    if (!wellFormed)
      throw new Error(\`Malformed selector "\${s}"\`);
    return s;
  }
  matches(element, s, context) {
    const selector = this._checkSelector(s);
    this.begin();
    try {
      return this._cached(this._cacheMatches, element, [selector, context.scope, context.pierceShadow, context.originalScope], () => {
        if (Array.isArray(selector))
          return this._matchesEngine(isEngine, element, selector, context);
        if (this._hasScopeClause(selector))
          context = this._expandContextForScopeMatching(context);
        if (!this._matchesSimple(element, selector.simples[selector.simples.length - 1].selector, context))
          return false;
        return this._matchesParents(element, selector, selector.simples.length - 2, context);
      });
    } finally {
      this.end();
    }
  }
  query(context, s) {
    const selector = this._checkSelector(s);
    this.begin();
    try {
      return this._cached(this._cacheQuery, selector, [context.scope, context.pierceShadow, context.originalScope], () => {
        if (Array.isArray(selector))
          return this._queryEngine(isEngine, context, selector);
        if (this._hasScopeClause(selector))
          context = this._expandContextForScopeMatching(context);
        const previousScoreMap = this._scoreMap;
        this._scoreMap = /* @__PURE__ */ new Map();
        let elements = this._querySimple(context, selector.simples[selector.simples.length - 1].selector);
        elements = elements.filter((element) => this._matchesParents(element, selector, selector.simples.length - 2, context));
        if (this._scoreMap.size) {
          elements.sort((a, b) => {
            const aScore = this._scoreMap.get(a);
            const bScore = this._scoreMap.get(b);
            if (aScore === bScore)
              return 0;
            if (aScore === void 0)
              return 1;
            if (bScore === void 0)
              return -1;
            return aScore - bScore;
          });
        }
        this._scoreMap = previousScoreMap;
        return elements;
      });
    } finally {
      this.end();
    }
  }
  _markScore(element, score) {
    if (this._scoreMap)
      this._scoreMap.set(element, score);
  }
  _hasScopeClause(selector) {
    return selector.simples.some((simple) => simple.selector.functions.some((f) => f.name === "scope"));
  }
  _expandContextForScopeMatching(context) {
    if (context.scope.nodeType !== 1)
      return context;
    const scope = parentElementOrShadowHost(context.scope);
    if (!scope)
      return context;
    return { ...context, scope, originalScope: context.originalScope || context.scope };
  }
  _matchesSimple(element, simple, context) {
    return this._cached(this._cacheMatchesSimple, element, [simple, context.scope, context.pierceShadow, context.originalScope], () => {
      if (element === context.scope)
        return false;
      if (simple.css && !this._matchesCSS(element, simple.css))
        return false;
      for (const func of simple.functions) {
        if (!this._matchesEngine(this._getEngine(func.name), element, func.args, context))
          return false;
      }
      return true;
    });
  }
  _querySimple(context, simple) {
    if (!simple.functions.length)
      return this._queryCSS(context, simple.css || "*");
    return this._cached(this._cacheQuerySimple, simple, [context.scope, context.pierceShadow, context.originalScope], () => {
      let css = simple.css;
      const funcs = simple.functions;
      if (css === "*" && funcs.length)
        css = void 0;
      let elements;
      let firstIndex = -1;
      if (css !== void 0) {
        elements = this._queryCSS(context, css);
      } else {
        firstIndex = funcs.findIndex((func) => this._getEngine(func.name).query !== void 0);
        if (firstIndex === -1)
          firstIndex = 0;
        elements = this._queryEngine(this._getEngine(funcs[firstIndex].name), context, funcs[firstIndex].args);
      }
      for (let i = 0; i < funcs.length; i++) {
        if (i === firstIndex)
          continue;
        const engine = this._getEngine(funcs[i].name);
        if (engine.matches !== void 0)
          elements = elements.filter((e) => this._matchesEngine(engine, e, funcs[i].args, context));
      }
      for (let i = 0; i < funcs.length; i++) {
        if (i === firstIndex)
          continue;
        const engine = this._getEngine(funcs[i].name);
        if (engine.matches === void 0)
          elements = elements.filter((e) => this._matchesEngine(engine, e, funcs[i].args, context));
      }
      return elements;
    });
  }
  _matchesParents(element, complex, index, context) {
    if (index < 0)
      return true;
    return this._cached(this._cacheMatchesParents, element, [complex, index, context.scope, context.pierceShadow, context.originalScope], () => {
      const { selector: simple, combinator } = complex.simples[index];
      if (combinator === ">") {
        const parent = parentElementOrShadowHostInContext(element, context);
        if (!parent || !this._matchesSimple(parent, simple, context))
          return false;
        return this._matchesParents(parent, complex, index - 1, context);
      }
      if (combinator === "+") {
        const previousSibling = previousSiblingInContext(element, context);
        if (!previousSibling || !this._matchesSimple(previousSibling, simple, context))
          return false;
        return this._matchesParents(previousSibling, complex, index - 1, context);
      }
      if (combinator === "") {
        let parent = parentElementOrShadowHostInContext(element, context);
        while (parent) {
          if (this._matchesSimple(parent, simple, context)) {
            if (this._matchesParents(parent, complex, index - 1, context))
              return true;
            if (complex.simples[index - 1].combinator === "")
              break;
          }
          parent = parentElementOrShadowHostInContext(parent, context);
        }
        return false;
      }
      if (combinator === "~") {
        let previousSibling = previousSiblingInContext(element, context);
        while (previousSibling) {
          if (this._matchesSimple(previousSibling, simple, context)) {
            if (this._matchesParents(previousSibling, complex, index - 1, context))
              return true;
            if (complex.simples[index - 1].combinator === "~")
              break;
          }
          previousSibling = previousSiblingInContext(previousSibling, context);
        }
        return false;
      }
      if (combinator === ">=") {
        let parent = element;
        while (parent) {
          if (this._matchesSimple(parent, simple, context)) {
            if (this._matchesParents(parent, complex, index - 1, context))
              return true;
            if (complex.simples[index - 1].combinator === "")
              break;
          }
          parent = parentElementOrShadowHostInContext(parent, context);
        }
        return false;
      }
      throw new Error(\`Unsupported combinator "\${combinator}"\`);
    });
  }
  _matchesEngine(engine, element, args, context) {
    if (engine.matches)
      return this._callMatches(engine, element, args, context);
    if (engine.query)
      return this._callQuery(engine, args, context).includes(element);
    throw new Error(\`Selector engine should implement "matches" or "query"\`);
  }
  _queryEngine(engine, context, args) {
    if (engine.query)
      return this._callQuery(engine, args, context);
    if (engine.matches)
      return this._queryCSS(context, "*").filter((element) => this._callMatches(engine, element, args, context));
    throw new Error(\`Selector engine should implement "matches" or "query"\`);
  }
  _callMatches(engine, element, args, context) {
    return this._cached(this._cacheCallMatches, element, [engine, context.scope, context.pierceShadow, context.originalScope, ...args], () => {
      return engine.matches(element, args, context, this);
    });
  }
  _callQuery(engine, args, context) {
    return this._cached(this._cacheCallQuery, engine, [context.scope, context.pierceShadow, context.originalScope, ...args], () => {
      return engine.query(context, args, this);
    });
  }
  _matchesCSS(element, css) {
    return element.matches(css);
  }
  _queryCSS(context, css) {
    return this._cached(this._cacheQueryCSS, css, [context.scope, context.pierceShadow, context.originalScope], () => {
      let result = [];
      function query(root) {
        result = result.concat([...root.querySelectorAll(css)]);
        if (!context.pierceShadow)
          return;
        if (root.shadowRoot)
          query(root.shadowRoot);
        for (const element of root.querySelectorAll("*")) {
          if (element.shadowRoot)
            query(element.shadowRoot);
        }
      }
      query(context.scope);
      return result;
    });
  }
  _getEngine(name) {
    const engine = this._engines.get(name);
    if (!engine)
      throw new Error(\`Unknown selector engine "\${name}"\`);
    return engine;
  }
};
var isEngine = {
  matches(element, args, context, evaluator) {
    if (args.length === 0)
      throw new Error(\`"is" engine expects non-empty selector list\`);
    return args.some((selector) => evaluator.matches(element, selector, context));
  },
  query(context, args, evaluator) {
    if (args.length === 0)
      throw new Error(\`"is" engine expects non-empty selector list\`);
    let elements = [];
    for (const arg of args)
      elements = elements.concat(evaluator.query(context, arg));
    return args.length === 1 ? elements : sortInDOMOrder(elements);
  }
};
var hasEngine = {
  matches(element, args, context, evaluator) {
    if (args.length === 0)
      throw new Error(\`"has" engine expects non-empty selector list\`);
    return evaluator.query({ ...context, scope: element }, args).length > 0;
  }
  // TODO: we can implement efficient "query" by matching "args" and returning
  // all parents/descendants, just have to be careful with the ":scope" matching.
};
var scopeEngine = {
  matches(element, args, context, evaluator) {
    if (args.length !== 0)
      throw new Error(\`"scope" engine expects no arguments\`);
    const actualScope = context.originalScope || context.scope;
    if (actualScope.nodeType === 9)
      return element === actualScope.documentElement;
    return element === actualScope;
  },
  query(context, args, evaluator) {
    if (args.length !== 0)
      throw new Error(\`"scope" engine expects no arguments\`);
    const actualScope = context.originalScope || context.scope;
    if (actualScope.nodeType === 9) {
      const root = actualScope.documentElement;
      return root ? [root] : [];
    }
    if (actualScope.nodeType === 1)
      return [actualScope];
    return [];
  }
};
var notEngine = {
  matches(element, args, context, evaluator) {
    if (args.length === 0)
      throw new Error(\`"not" engine expects non-empty selector list\`);
    return !evaluator.matches(element, args, context);
  }
};
var lightEngine = {
  query(context, args, evaluator) {
    return evaluator.query({ ...context, pierceShadow: false }, args);
  },
  matches(element, args, context, evaluator) {
    return evaluator.matches(element, args, { ...context, pierceShadow: false });
  }
};
var visibleEngine = {
  matches(element, args, context, evaluator) {
    if (args.length)
      throw new Error(\`"visible" engine expects no arguments\`);
    return isElementVisible(element);
  }
};
var textEngine = {
  matches(element, args, context, evaluator) {
    if (args.length !== 1 || typeof args[0] !== "string")
      throw new Error(\`"text" engine expects a single string\`);
    const text = normalizeWhiteSpace(args[0]).toLowerCase();
    const matcher = (elementText2) => elementText2.normalized.toLowerCase().includes(text);
    return elementMatchesText(evaluator._cacheText, element, matcher) === "self";
  }
};
var textIsEngine = {
  matches(element, args, context, evaluator) {
    if (args.length !== 1 || typeof args[0] !== "string")
      throw new Error(\`"text-is" engine expects a single string\`);
    const text = normalizeWhiteSpace(args[0]);
    const matcher = (elementText2) => {
      if (!text && !elementText2.immediate.length)
        return true;
      return elementText2.immediate.some((s) => normalizeWhiteSpace(s) === text);
    };
    return elementMatchesText(evaluator._cacheText, element, matcher) !== "none";
  }
};
var textMatchesEngine = {
  matches(element, args, context, evaluator) {
    if (args.length === 0 || typeof args[0] !== "string" || args.length > 2 || args.length === 2 && typeof args[1] !== "string")
      throw new Error(\`"text-matches" engine expects a regexp body and optional regexp flags\`);
    const re = new RegExp(args[0], args.length === 2 ? args[1] : void 0);
    const matcher = (elementText2) => {
      re.lastIndex = 0;
      return re.test(elementText2.full);
    };
    return elementMatchesText(evaluator._cacheText, element, matcher) === "self";
  }
};
var hasTextEngine = {
  matches(element, args, context, evaluator) {
    if (args.length !== 1 || typeof args[0] !== "string")
      throw new Error(\`"has-text" engine expects a single string\`);
    if (shouldSkipForTextMatching(element))
      return false;
    const text = normalizeWhiteSpace(args[0]).toLowerCase();
    const matcher = (elementText2) => elementText2.normalized.toLowerCase().includes(text);
    return matcher(elementText(evaluator._cacheText, element));
  }
};
function createLayoutEngine(name) {
  return {
    matches(element, args, context, evaluator) {
      const maxDistance = args.length && typeof args[args.length - 1] === "number" ? args[args.length - 1] : void 0;
      const queryArgs = maxDistance === void 0 ? args : args.slice(0, args.length - 1);
      if (args.length < 1 + (maxDistance === void 0 ? 0 : 1))
        throw new Error(\`"\${name}" engine expects a selector list and optional maximum distance in pixels\`);
      const inner = evaluator.query(context, queryArgs);
      const score = layoutSelectorScore(name, element, inner, maxDistance);
      if (score === void 0)
        return false;
      evaluator._markScore(element, score);
      return true;
    }
  };
}
var nthMatchEngine = {
  query(context, args, evaluator) {
    let index = args[args.length - 1];
    if (args.length < 2)
      throw new Error(\`"nth-match" engine expects non-empty selector list and an index argument\`);
    if (typeof index !== "number" || index < 1)
      throw new Error(\`"nth-match" engine expects a one-based index as the last argument\`);
    const elements = isEngine.query(context, args.slice(0, args.length - 1), evaluator);
    index--;
    return index < elements.length ? [elements[index]] : [];
  }
};
function parentElementOrShadowHostInContext(element, context) {
  if (element === context.scope)
    return;
  if (!context.pierceShadow)
    return element.parentElement || void 0;
  return parentElementOrShadowHost(element);
}
function previousSiblingInContext(element, context) {
  if (element === context.scope)
    return;
  return element.previousElementSibling || void 0;
}
function sortInDOMOrder(elements) {
  const elementToEntry = /* @__PURE__ */ new Map();
  const roots = [];
  const result = [];
  function append(element) {
    let entry = elementToEntry.get(element);
    if (entry)
      return entry;
    const parent = parentElementOrShadowHost(element);
    if (parent) {
      const parentEntry = append(parent);
      parentEntry.children.push(element);
    } else {
      roots.push(element);
    }
    entry = { children: [], taken: false };
    elementToEntry.set(element, entry);
    return entry;
  }
  for (const e of elements)
    append(e).taken = true;
  function visit(element) {
    const entry = elementToEntry.get(element);
    if (entry.taken)
      result.push(element);
    if (entry.children.length > 1) {
      const set = new Set(entry.children);
      entry.children = [];
      let child = element.firstElementChild;
      while (child && entry.children.length < set.size) {
        if (set.has(child))
          entry.children.push(child);
        child = child.nextElementSibling;
      }
      child = element.shadowRoot ? element.shadowRoot.firstElementChild : null;
      while (child && entry.children.length < set.size) {
        if (set.has(child))
          entry.children.push(child);
        child = child.nextElementSibling;
      }
    }
    entry.children.forEach(visit);
  }
  roots.forEach(visit);
  return result;
}

// packages/injected/src/selectorGenerator.ts
var kTextScoreRange = 10;
var kExactPenalty = kTextScoreRange / 2;
var kTestIdScore = 1;
var kOtherTestIdScore = 2;
var kIframeByAttributeScore = 10;
var kBeginPenalizedScore = 50;
var kRoleWithNameScore = 100;
var kPlaceholderScore = 120;
var kLabelScore = 140;
var kAltTextScore = 160;
var kTextScore = 180;
var kTitleScore = 200;
var kTextScoreRegex = 250;
var kPlaceholderScoreExact = kPlaceholderScore + kExactPenalty;
var kLabelScoreExact = kLabelScore + kExactPenalty;
var kRoleWithNameScoreExact = kRoleWithNameScore + kExactPenalty;
var kAltTextScoreExact = kAltTextScore + kExactPenalty;
var kTextScoreExact = kTextScore + kExactPenalty;
var kTitleScoreExact = kTitleScore + kExactPenalty;
var kEndPenalizedScore = 300;
var kCSSIdScore = 500;
var kRoleWithoutNameScore = 510;
var kCSSInputTypeNameScore = 520;
var kCSSTagNameScore = 530;
var kNthScore = 1e4;
var kCSSFallbackScore = 1e7;
var kScoreThresholdForTextExpect = 1e3;
function generateSelector(injectedScript, targetElement, options) {
  var _a;
  injectedScript._evaluator.begin();
  const cache = { allowText: /* @__PURE__ */ new Map(), disallowText: /* @__PURE__ */ new Map() };
  beginAriaCaches();
  beginDOMCaches();
  try {
    let targetTokens;
    if (options.forTextExpect) {
      targetTokens = cssFallback(injectedScript, targetElement.ownerDocument.documentElement, options);
      for (let element = targetElement; element; element = parentElementOrShadowHost(element)) {
        const tokens = generateSelectorFor(cache, injectedScript, element, { ...options, noText: true });
        if (!tokens)
          continue;
        const score = combineScores(tokens);
        if (score <= kScoreThresholdForTextExpect) {
          targetTokens = tokens;
          break;
        }
      }
    } else {
      if (!targetElement.matches("input,textarea,select") && !targetElement.isContentEditable) {
        const interactiveParent = closestCrossShadow(targetElement, "button,select,input,[role=button],[role=checkbox],[role=radio],a,[role=link]", options.root);
        if (interactiveParent && isElementVisible(interactiveParent))
          targetElement = interactiveParent;
      }
      targetTokens = generateSelectorFor(cache, injectedScript, targetElement, options) || cssFallback(injectedScript, targetElement, options);
    }
    const selector = joinTokens(targetTokens);
    const parsedSelector = injectedScript.parseSelector(selector);
    return {
      selector,
      elements: injectedScript.querySelectorAll(parsedSelector, (_a = options.root) != null ? _a : targetElement.ownerDocument)
    };
  } finally {
    endDOMCaches();
    endAriaCaches();
    injectedScript._evaluator.end();
  }
}
function generateSelectorFor(cache, injectedScript, targetElement, options) {
  var _a;
  if (options.root && !isInsideScope(options.root, targetElement))
    throw new Error(\`Target element must belong to the root's subtree\`);
  if (targetElement === options.root)
    return [{ engine: "css", selector: ":scope", score: 1 }];
  if (targetElement.ownerDocument.documentElement === targetElement)
    return [{ engine: "css", selector: "html", score: 1 }];
  let result = null;
  const updateResult = (candidate) => {
    if (!result || combineScores(candidate) < combineScores(result))
      result = candidate;
  };
  const candidates = [];
  for (const candidate of buildTextCandidates(injectedScript, targetElement, !options.isRecursive, options))
    candidates.push({ candidate, isTextCandidate: true });
  for (const token of buildNoTextCandidates(injectedScript, targetElement, options)) {
    if (options.omitInternalEngines && token.engine.startsWith("internal:"))
      continue;
    candidates.push({ candidate: [token], isTextCandidate: false });
  }
  candidates.sort((a, b) => combineScores(a.candidate) - combineScores(b.candidate));
  for (const { candidate, isTextCandidate } of candidates) {
    const elements = injectedScript.querySelectorAll(injectedScript.parseSelector(joinTokens(candidate)), (_a = options.root) != null ? _a : targetElement.ownerDocument);
    if (!elements.includes(targetElement)) {
      continue;
    }
    if (elements.length === 1) {
      updateResult(candidate);
      break;
    }
    const index = elements.indexOf(targetElement);
    if (index > 5) {
      continue;
    }
    updateResult([...candidate, { engine: "nth", selector: String(index), score: kNthScore }]);
    if (options.isRecursive) {
      continue;
    }
    for (let parent = parentElementOrShadowHost(targetElement); parent && parent !== options.root; parent = parentElementOrShadowHost(parent)) {
      const filtered = elements.filter((e) => isInsideScope(parent, e) && e !== parent);
      const newIndex = filtered.indexOf(targetElement);
      if (filtered.length > 5 || newIndex === -1 || newIndex === index && filtered.length > 1) {
        continue;
      }
      const inParent = filtered.length === 1 ? candidate : [...candidate, { engine: "nth", selector: String(newIndex), score: kNthScore }];
      const idealSelectorForParent = { engine: "", selector: "", score: 1 };
      if (result && combineScores([idealSelectorForParent, ...inParent]) >= combineScores(result)) {
        continue;
      }
      const noText = !!options.noText || isTextCandidate;
      const cacheMap = noText ? cache.disallowText : cache.allowText;
      let parentTokens = cacheMap.get(parent);
      if (parentTokens === void 0) {
        parentTokens = generateSelectorFor(cache, injectedScript, parent, { ...options, isRecursive: true, noText }) || cssFallback(injectedScript, parent, options);
        cacheMap.set(parent, parentTokens);
      }
      if (!parentTokens)
        continue;
      updateResult([...parentTokens, ...inParent]);
    }
  }
  return result;
}
function buildNoTextCandidates(injectedScript, element, options) {
  const candidates = [];
  const testIdAttributeNames = splitTestIdAttributeNames(options.testIdAttributeName);
  {
    for (const attr of ["data-testid", "data-test-id", "data-test"]) {
      if (!testIdAttributeNames.includes(attr) && element.getAttribute(attr))
        candidates.push({ engine: "css", selector: \`[\${attr}=\${quoteCSSAttributeValue(element.getAttribute(attr))}]\`, score: kOtherTestIdScore });
    }
    const idAttr = element.getAttribute("id");
    if (idAttr && !isGuidLike(idAttr))
      candidates.push({ engine: "css", selector: makeSelectorForId(idAttr), score: kCSSIdScore });
    candidates.push({ engine: "css", selector: escapeNodeName(element), score: kCSSTagNameScore });
  }
  if (element.nodeName === "IFRAME" || element.nodeName === "FRAME") {
    for (const attribute of ["name", "title"]) {
      if (element.getAttribute(attribute))
        candidates.push({ engine: "css", selector: \`\${escapeNodeName(element)}[\${attribute}=\${quoteCSSAttributeValue(element.getAttribute(attribute))}]\`, score: kIframeByAttributeScore });
    }
    for (const testIdAttr of testIdAttributeNames) {
      if (element.getAttribute(testIdAttr))
        candidates.push({ engine: "css", selector: \`[\${testIdAttr}=\${quoteCSSAttributeValue(element.getAttribute(testIdAttr))}]\`, score: kTestIdScore });
    }
    penalizeScoreForLength([candidates]);
    return candidates;
  }
  for (const testIdAttr of testIdAttributeNames) {
    if (element.getAttribute(testIdAttr))
      candidates.push({ engine: "internal:testid", selector: \`[\${testIdAttr}=\${escapeForAttributeSelector(element.getAttribute(testIdAttr), true)}]\`, score: kTestIdScore });
  }
  if (element.nodeName === "INPUT" || element.nodeName === "TEXTAREA") {
    const input = element;
    if (input.placeholder) {
      candidates.push({ engine: "internal:attr", selector: \`[placeholder=\${escapeForAttributeSelector(input.placeholder, true)}]\`, score: kPlaceholderScoreExact });
      for (const alternative of suitableTextAlternatives(input.placeholder))
        candidates.push({ engine: "internal:attr", selector: \`[placeholder=\${escapeForAttributeSelector(alternative.text, false)}]\`, score: kPlaceholderScore - alternative.scoreBonus });
    }
  }
  const labels = getElementLabels(injectedScript._evaluator._cacheText, element, { skipRefsInsideElement: options.noText });
  for (const label of labels) {
    const labelText = label.normalized;
    candidates.push({ engine: "internal:label", selector: escapeForTextSelector(labelText, true), score: kLabelScoreExact });
    for (const alternative of suitableTextAlternatives(labelText))
      candidates.push({ engine: "internal:label", selector: escapeForTextSelector(alternative.text, false), score: kLabelScore - alternative.scoreBonus });
  }
  const ariaRole = getAriaRole(element);
  if (ariaRole && !["none", "presentation"].includes(ariaRole))
    candidates.push({ engine: "internal:role", selector: ariaRole, score: kRoleWithoutNameScore });
  if (element.getAttribute("name") && ["BUTTON", "FORM", "FIELDSET", "FRAME", "IFRAME", "INPUT", "KEYGEN", "OBJECT", "OUTPUT", "SELECT", "TEXTAREA", "MAP", "META", "PARAM"].includes(element.nodeName))
    candidates.push({ engine: "css", selector: \`\${escapeNodeName(element)}[name=\${quoteCSSAttributeValue(element.getAttribute("name"))}]\`, score: kCSSInputTypeNameScore });
  if (["INPUT", "TEXTAREA"].includes(element.nodeName) && element.getAttribute("type") !== "hidden") {
    if (element.getAttribute("type"))
      candidates.push({ engine: "css", selector: \`\${escapeNodeName(element)}[type=\${quoteCSSAttributeValue(element.getAttribute("type"))}]\`, score: kCSSInputTypeNameScore });
  }
  if (["INPUT", "TEXTAREA", "SELECT"].includes(element.nodeName) && element.getAttribute("type") !== "hidden")
    candidates.push({ engine: "css", selector: escapeNodeName(element), score: kCSSInputTypeNameScore + 1 });
  penalizeScoreForLength([candidates]);
  return candidates;
}
function buildTextCandidates(injectedScript, element, isTargetNode, options) {
  if (element.nodeName === "SELECT")
    return [];
  const candidates = [];
  if (!options.noText) {
    const title = element.getAttribute("title");
    if (title) {
      candidates.push([{ engine: "internal:attr", selector: \`[title=\${escapeForAttributeSelector(title, true)}]\`, score: kTitleScoreExact }]);
      for (const alternative of suitableTextAlternatives(title))
        candidates.push([{ engine: "internal:attr", selector: \`[title=\${escapeForAttributeSelector(alternative.text, false)}]\`, score: kTitleScore - alternative.scoreBonus }]);
    }
    const alt = element.getAttribute("alt");
    if (alt && ["APPLET", "AREA", "IMG", "INPUT"].includes(element.nodeName)) {
      candidates.push([{ engine: "internal:attr", selector: \`[alt=\${escapeForAttributeSelector(alt, true)}]\`, score: kAltTextScoreExact }]);
      for (const alternative of suitableTextAlternatives(alt))
        candidates.push([{ engine: "internal:attr", selector: \`[alt=\${escapeForAttributeSelector(alternative.text, false)}]\`, score: kAltTextScore - alternative.scoreBonus }]);
    }
  }
  const text = options.noText ? "" : elementText(injectedScript._evaluator._cacheText, element).normalized;
  const textAlternatives = text ? suitableTextAlternatives(text) : [];
  if (text) {
    if (isTargetNode) {
      if (text.length <= 80)
        candidates.push([{ engine: "internal:text", selector: escapeForTextSelector(text, true), score: kTextScoreExact }]);
      for (const alternative of textAlternatives)
        candidates.push([{ engine: "internal:text", selector: escapeForTextSelector(alternative.text, false), score: kTextScore - alternative.scoreBonus }]);
    }
    const cssToken = { engine: "css", selector: escapeNodeName(element), score: kCSSTagNameScore };
    for (const alternative of textAlternatives)
      candidates.push([cssToken, { engine: "internal:has-text", selector: escapeForTextSelector(alternative.text, false), score: kTextScore - alternative.scoreBonus }]);
    if (isTargetNode && text.length <= 80) {
      const re = new RegExp("^" + escapeRegExp(text) + "$");
      candidates.push([cssToken, { engine: "internal:has-text", selector: escapeForTextSelector(re, false), score: kTextScoreRegex }]);
    }
  }
  const ariaRole = getAriaRole(element);
  if (ariaRole && !["none", "presentation"].includes(ariaRole)) {
    const accessibleName = getElementAccessibleName(element, false);
    const ariaName = options.noText && accessibleName.derivedFromContent ? "" : accessibleName.text;
    const accessibleDescription = getElementAccessibleDescription(element, false);
    const ariaDescription = options.noText && accessibleDescription.derivedFromContent ? "" : accessibleDescription.text;
    if (ariaName && !ariaName.match(/^\\p{Co}+$/u)) {
      const roleToken = { engine: "internal:role", selector: \`\${ariaRole}[name=\${escapeForAttributeSelector(ariaName, true)}]\`, score: kRoleWithNameScoreExact };
      candidates.push([roleToken]);
      for (const alternative of suitableTextAlternatives(ariaName))
        candidates.push([{ engine: "internal:role", selector: \`\${ariaRole}[name=\${escapeForAttributeSelector(alternative.text, false)}]\`, score: kRoleWithNameScore - alternative.scoreBonus }]);
      if (ariaDescription) {
        candidates.push([{ engine: "internal:role", selector: \`\${ariaRole}[name=\${escapeForAttributeSelector(ariaName, true)}][description=\${escapeForAttributeSelector(ariaDescription, true)}]\`, score: kRoleWithNameScoreExact + 1 }]);
        for (const alternative of suitableTextAlternatives(ariaName))
          candidates.push([{ engine: "internal:role", selector: \`\${ariaRole}[name=\${escapeForAttributeSelector(alternative.text, false)}][description=\${escapeForAttributeSelector(ariaDescription, false)}]\`, score: kRoleWithNameScore - alternative.scoreBonus + 1 }]);
      }
    } else {
      const roleToken = { engine: "internal:role", selector: \`\${ariaRole}\`, score: kRoleWithoutNameScore };
      if (ariaDescription)
        candidates.push([{ engine: "internal:role", selector: \`\${ariaRole}[description=\${escapeForAttributeSelector(ariaDescription, true)}]\`, score: kRoleWithoutNameScore + 1 }]);
      for (const alternative of textAlternatives)
        candidates.push([roleToken, { engine: "internal:has-text", selector: escapeForTextSelector(alternative.text, false), score: kTextScore - alternative.scoreBonus }]);
      if (!options.noText && isTargetNode && text.length <= 80) {
        const re = new RegExp("^" + escapeRegExp(text) + "$");
        candidates.push([roleToken, { engine: "internal:has-text", selector: escapeForTextSelector(re, false), score: kTextScoreRegex }]);
      }
    }
  }
  penalizeScoreForLength(candidates);
  return candidates;
}
function makeSelectorForId(id) {
  return /^[a-zA-Z][a-zA-Z0-9\\-\\_]+$/.test(id) ? "#" + id : \`[id=\${quoteCSSAttributeValue(id)}]\`;
}
function cssFallback(injectedScript, targetElement, options) {
  var _a;
  const root = (_a = options.root) != null ? _a : targetElement.ownerDocument;
  const tokens = [];
  function uniqueCSSSelector(prefix) {
    const path = tokens.slice();
    if (prefix)
      path.unshift(prefix);
    const selector = path.join(" > ");
    const parsedSelector = injectedScript.parseSelector(selector);
    const node = injectedScript.querySelector(parsedSelector, root, false);
    return node === targetElement ? selector : void 0;
  }
  function makeStrict(selector) {
    const token = { engine: "css", selector, score: kCSSFallbackScore };
    const parsedSelector = injectedScript.parseSelector(selector);
    const elements = injectedScript.querySelectorAll(parsedSelector, root);
    if (elements.length === 1)
      return [token];
    const nth = { engine: "nth", selector: String(elements.indexOf(targetElement)), score: kNthScore };
    return [token, nth];
  }
  for (let element = targetElement; element && element !== root; element = parentElementOrShadowHost(element)) {
    let bestTokenForLevel = "";
    if (element.id) {
      const token = makeSelectorForId(element.id);
      const selector = uniqueCSSSelector(token);
      if (selector)
        return makeStrict(selector);
      bestTokenForLevel = token;
    }
    const parent = element.parentNode;
    const classes = [...element.classList].map(escapeClassName);
    for (let i = 0; i < classes.length; ++i) {
      const token = "." + classes.slice(0, i + 1).join(".");
      const selector = uniqueCSSSelector(token);
      if (selector)
        return makeStrict(selector);
      if (!bestTokenForLevel && parent) {
        const sameClassSiblings = parent.querySelectorAll(token);
        if (sameClassSiblings.length === 1)
          bestTokenForLevel = token;
      }
    }
    if (parent) {
      const siblings = [...parent.children];
      const nodeName = element.nodeName;
      const sameTagSiblings = siblings.filter((sibling) => sibling.nodeName === nodeName);
      const token = sameTagSiblings.indexOf(element) === 0 ? escapeNodeName(element) : \`\${escapeNodeName(element)}:nth-child(\${1 + siblings.indexOf(element)})\`;
      const selector = uniqueCSSSelector(token);
      if (selector)
        return makeStrict(selector);
      if (!bestTokenForLevel)
        bestTokenForLevel = token;
    } else if (!bestTokenForLevel) {
      bestTokenForLevel = escapeNodeName(element);
    }
    tokens.unshift(bestTokenForLevel);
  }
  return makeStrict(tokens.join(" > "));
}
function penalizeScoreForLength(groups) {
  for (const group of groups) {
    for (const token of group) {
      if (token.score > kBeginPenalizedScore && token.score < kEndPenalizedScore)
        token.score += Math.min(kTextScoreRange, token.selector.length / 10 | 0);
    }
  }
}
function joinTokens(tokens) {
  const parts = [];
  let lastEngine = "";
  for (const { engine, selector } of tokens) {
    if (parts.length && (lastEngine !== "css" || engine !== "css" || selector.startsWith(":nth-match(")))
      parts.push(">>");
    lastEngine = engine;
    if (engine === "css")
      parts.push(selector);
    else
      parts.push(\`\${engine}=\${selector}\`);
  }
  return parts.join(" ");
}
function combineScores(tokens) {
  let score = 0;
  for (let i = 0; i < tokens.length; i++)
    score += tokens[i].score * (tokens.length - i);
  return score;
}
function isGuidLike(id) {
  let lastCharacterType;
  let transitionCount = 0;
  for (let i = 0; i < id.length; ++i) {
    const c = id[i];
    let characterType;
    if (c === "-" || c === "_")
      continue;
    if (c >= "a" && c <= "z")
      characterType = "lower";
    else if (c >= "A" && c <= "Z")
      characterType = "upper";
    else if (c >= "0" && c <= "9")
      characterType = "digit";
    else
      characterType = "other";
    if (characterType === "lower" && lastCharacterType === "upper") {
      lastCharacterType = characterType;
      continue;
    }
    if (lastCharacterType && lastCharacterType !== characterType)
      ++transitionCount;
    lastCharacterType = characterType;
  }
  return transitionCount >= id.length / 4;
}
function trimWordBoundary(text, maxLength) {
  if (text.length <= maxLength)
    return text;
  text = text.substring(0, maxLength);
  const match = text.match(/^(.*)\\b(.+?)$/);
  if (!match)
    return "";
  return match[1].trimEnd();
}
function suitableTextAlternatives(text) {
  let result = [];
  {
    const match = text.match(/^([\\d.,]+)[^.,\\w]/);
    const leadingNumberLength = match ? match[1].length : 0;
    if (leadingNumberLength) {
      const alt = trimWordBoundary(text.substring(leadingNumberLength).trimStart(), 80);
      result.push({ text: alt, scoreBonus: alt.length <= 30 ? 2 : 1 });
    }
  }
  {
    const match = text.match(/[^.,\\w]([\\d.,]+)$/);
    const trailingNumberLength = match ? match[1].length : 0;
    if (trailingNumberLength) {
      const alt = trimWordBoundary(text.substring(0, text.length - trailingNumberLength).trimEnd(), 80);
      result.push({ text: alt, scoreBonus: alt.length <= 30 ? 2 : 1 });
    }
  }
  if (text.length <= 30) {
    result.push({ text, scoreBonus: 0 });
  } else {
    result.push({ text: trimWordBoundary(text, 80), scoreBonus: 0 });
    result.push({ text: trimWordBoundary(text, 30), scoreBonus: 1 });
  }
  result = result.filter((r) => r.text);
  if (!result.length)
    result.push({ text: text.substring(0, 80), scoreBonus: 0 });
  return result;
}
function escapeNodeName(node) {
  return node.nodeName.toLocaleLowerCase().replace(/[:\\.]/g, (char) => "\\\\" + char);
}
function escapeClassName(className) {
  let result = "";
  for (let i = 0; i < className.length; i++)
    result += cssEscapeCharacter(className, i);
  return result;
}
function cssEscapeCharacter(s, i) {
  const c = s.charCodeAt(i);
  if (c === 0)
    return "\\uFFFD";
  if (c >= 1 && c <= 31 || c >= 48 && c <= 57 && (i === 0 || i === 1 && s.charCodeAt(0) === 45))
    return "\\\\" + c.toString(16) + " ";
  if (i === 0 && c === 45 && s.length === 1)
    return "\\\\" + s.charAt(i);
  if (c >= 128 || c === 45 || c === 95 || c >= 48 && c <= 57 || c >= 65 && c <= 90 || c >= 97 && c <= 122)
    return s.charAt(i);
  return "\\\\" + s.charAt(i);
}

// packages/injected/src/xpathSelectorEngine.ts
var XPathEngine = {
  queryAll(root, selector) {
    if (selector.startsWith("/") && root.nodeType !== Node.DOCUMENT_NODE)
      selector = "." + selector;
    const result = [];
    const document = root.ownerDocument || root;
    if (!document)
      return result;
    const it = document.evaluate(selector, root, null, XPathResult.ORDERED_NODE_ITERATOR_TYPE);
    for (let node = it.iterateNext(); node; node = it.iterateNext()) {
      if (node.nodeType === Node.ELEMENT_NODE)
        result.push(node);
    }
    return result;
  }
};

// packages/injected/src/consoleApi.ts
var selectorSymbol = /* @__PURE__ */ Symbol("selector");
selectorSymbol;
var _Locator = class _Locator {
  constructor(injectedScript, selector, options) {
    if (options == null ? void 0 : options.hasText)
      selector += \` >> internal:has-text=\${escapeForTextSelector(options.hasText, false)}\`;
    if (options == null ? void 0 : options.hasNotText)
      selector += \` >> internal:has-not-text=\${escapeForTextSelector(options.hasNotText, false)}\`;
    if (options == null ? void 0 : options.has)
      selector += \` >> internal:has=\` + JSON.stringify(options.has[selectorSymbol]);
    if (options == null ? void 0 : options.hasNot)
      selector += \` >> internal:has-not=\` + JSON.stringify(options.hasNot[selectorSymbol]);
    if ((options == null ? void 0 : options.visible) !== void 0)
      selector += \` >> visible=\${options.visible ? "true" : "false"}\`;
    this[selectorSymbol] = selector;
    if (selector) {
      const parsed = injectedScript.parseSelector(selector);
      this.element = injectedScript.querySelector(parsed, injectedScript.document, false);
      this.elements = injectedScript.querySelectorAll(parsed, injectedScript.document);
    }
    const selectorBase = selector;
    const self = this;
    self.locator = (selector2, options2) => {
      return new _Locator(injectedScript, selectorBase ? selectorBase + " >> " + selector2 : selector2, options2);
    };
    self.getByTestId = (testId) => self.locator(getByTestIdSelector(injectedScript.testIdAttributeNameForStrictErrorAndConsoleCodegen(), testId));
    self.getByAltText = (text, options2) => self.locator(getByAltTextSelector(text, options2));
    self.getByLabel = (text, options2) => self.locator(getByLabelSelector(text, options2));
    self.getByPlaceholder = (text, options2) => self.locator(getByPlaceholderSelector(text, options2));
    self.getByText = (text, options2) => self.locator(getByTextSelector(text, options2));
    self.getByTitle = (text, options2) => self.locator(getByTitleSelector(text, options2));
    self.getByRole = (role, options2 = {}) => self.locator(getByRoleSelector(role, options2));
    self.filter = (options2) => new _Locator(injectedScript, selector, options2);
    self.visible = () => new _Locator(injectedScript, selector, { visible: true });
    self.first = () => self.locator("nth=0");
    self.last = () => self.locator("nth=-1");
    self.nth = (index) => self.locator(\`nth=\${index}\`);
    self.and = (locator) => new _Locator(injectedScript, selectorBase + \` >> internal:and=\` + JSON.stringify(locator[selectorSymbol]));
    self.or = (locator) => new _Locator(injectedScript, selectorBase + \` >> internal:or=\` + JSON.stringify(locator[selectorSymbol]));
  }
};
var Locator = _Locator;
var ConsoleAPI = class {
  constructor(injectedScript) {
    this._injectedScript = injectedScript;
  }
  install() {
    if (this._injectedScript.window.playwright)
      return;
    this._injectedScript.window.playwright = {
      $: (selector, strict) => this._querySelector(selector, !!strict),
      $$: (selector) => this._querySelectorAll(selector),
      inspect: (selector) => this._inspect(selector),
      selector: (element) => this._selector(element),
      generateLocator: (element, language) => this._generateLocator(element, language),
      ariaSnapshot: (element, options) => {
        return this._injectedScript.ariaSnapshot(element || this._injectedScript.document.body, options || { mode: "default" });
      },
      resume: () => this._resume(),
      ...new Locator(this._injectedScript, "")
    };
    delete this._injectedScript.window.playwright.filter;
    delete this._injectedScript.window.playwright.visible;
    delete this._injectedScript.window.playwright.first;
    delete this._injectedScript.window.playwright.last;
    delete this._injectedScript.window.playwright.nth;
    delete this._injectedScript.window.playwright.and;
    delete this._injectedScript.window.playwright.or;
  }
  _querySelector(selector, strict) {
    if (typeof selector !== "string")
      throw new Error(\`Usage: playwright.query('Playwright >> selector').\`);
    const parsed = this._injectedScript.parseSelector(selector);
    return this._injectedScript.querySelector(parsed, this._injectedScript.document, strict);
  }
  _querySelectorAll(selector) {
    if (typeof selector !== "string")
      throw new Error(\`Usage: playwright.$$('Playwright >> selector').\`);
    const parsed = this._injectedScript.parseSelector(selector);
    return this._injectedScript.querySelectorAll(parsed, this._injectedScript.document);
  }
  _inspect(selector) {
    if (typeof selector !== "string")
      throw new Error(\`Usage: playwright.inspect('Playwright >> selector').\`);
    this._injectedScript.window.inspect(this._querySelector(selector, false));
  }
  _selector(element) {
    if (!(element instanceof Element))
      throw new Error(\`Usage: playwright.selector(element).\`);
    return this._injectedScript.generateSelectorSimple(element);
  }
  _generateLocator(element, language) {
    if (!(element instanceof Element))
      throw new Error(\`Usage: playwright.locator(element).\`);
    const selector = this._injectedScript.generateSelectorSimple(element);
    return asLocator(language || "javascript", selector);
  }
  _resume() {
    if (!this._injectedScript.window.__pw_resume)
      return false;
    this._injectedScript.window.__pw_resume().catch(() => {
    });
  }
};

// packages/isomorphic/utilityScriptSerializers.ts
var kFunctionBindingPrefix = "__pw_fn_";
var kBindingsControllerProperty = "__playwright__binding__controller__";
function isRegExp2(obj) {
  try {
    return obj instanceof RegExp || Object.prototype.toString.call(obj) === "[object RegExp]";
  } catch (error) {
    return false;
  }
}
function isDate(obj) {
  try {
    return obj instanceof Date || Object.prototype.toString.call(obj) === "[object Date]";
  } catch (error) {
    return false;
  }
}
function isURL(obj) {
  try {
    return obj instanceof URL || Object.prototype.toString.call(obj) === "[object URL]";
  } catch (error) {
    return false;
  }
}
function isError(obj) {
  var _a;
  try {
    return obj instanceof Error || obj && ((_a = Object.getPrototypeOf(obj)) == null ? void 0 : _a.name) === "Error";
  } catch (error) {
    return false;
  }
}
function isTypedArray(obj, constructor) {
  try {
    return obj instanceof constructor || Object.prototype.toString.call(obj) === \`[object \${constructor.name}]\`;
  } catch (error) {
    return false;
  }
}
function isArrayBuffer(obj) {
  try {
    return obj instanceof ArrayBuffer || Object.prototype.toString.call(obj) === "[object ArrayBuffer]";
  } catch (error) {
    return false;
  }
}
function isMap(obj) {
  try {
    return obj instanceof Map || Object.prototype.toString.call(obj) === "[object Map]";
  } catch (error) {
    return false;
  }
}
function isSet(obj) {
  try {
    return obj instanceof Set || Object.prototype.toString.call(obj) === "[object Set]";
  } catch (error) {
    return false;
  }
}
var typedArrayConstructors = {
  i8: Int8Array,
  ui8: Uint8Array,
  ui8c: Uint8ClampedArray,
  i16: Int16Array,
  ui16: Uint16Array,
  i32: Int32Array,
  ui32: Uint32Array,
  // TODO: add Float16Array once it's in baseline
  f32: Float32Array,
  f64: Float64Array,
  bi64: BigInt64Array,
  bui64: BigUint64Array
};
function typedArrayToBase64(array) {
  if ("toBase64" in array)
    return array.toBase64();
  const binary = Array.from(new Uint8Array(array.buffer, array.byteOffset, array.byteLength)).map((b) => String.fromCharCode(b)).join("");
  return btoa(binary);
}
function base64ToTypedArray(base64, TypedArrayConstructor) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++)
    bytes[i] = binary.charCodeAt(i);
  return new TypedArrayConstructor(bytes.buffer);
}
function parseEvaluationResultValue(value, handles = [], refs = /* @__PURE__ */ new Map()) {
  if (Object.is(value, void 0))
    return void 0;
  if (typeof value === "object" && value) {
    if ("ref" in value)
      return refs.get(value.ref);
    if ("v" in value) {
      if (value.v === "undefined")
        return void 0;
      if (value.v === "null")
        return null;
      if (value.v === "NaN")
        return NaN;
      if (value.v === "Infinity")
        return Infinity;
      if (value.v === "-Infinity")
        return -Infinity;
      if (value.v === "-0")
        return -0;
      return void 0;
    }
    if ("d" in value) {
      return new Date(value.d);
    }
    if ("u" in value)
      return new URL(value.u);
    if ("bi" in value)
      return BigInt(value.bi);
    if ("e" in value) {
      const error = new Error(value.e.m);
      error.name = value.e.n;
      error.stack = value.e.s;
      return error;
    }
    if ("r" in value)
      return new RegExp(value.r.p, value.r.f);
    if ("a" in value) {
      const result = [];
      refs.set(value.id, result);
      for (const a of value.a)
        result.push(parseEvaluationResultValue(a, handles, refs));
      return result;
    }
    if ("o" in value) {
      const result = {};
      refs.set(value.id, result);
      for (const { k, v } of value.o) {
        if (k === "__proto__")
          continue;
        result[k] = parseEvaluationResultValue(v, handles, refs);
      }
      return result;
    }
    if ("m" in value) {
      const result = /* @__PURE__ */ new Map();
      refs.set(value.id, result);
      for (const { k, v } of value.m)
        result.set(parseEvaluationResultValue(k, handles, refs), parseEvaluationResultValue(v, handles, refs));
      return result;
    }
    if ("s" in value) {
      const result = /* @__PURE__ */ new Set();
      refs.set(value.id, result);
      for (const item of value.s)
        result.add(parseEvaluationResultValue(item, handles, refs));
      return result;
    }
    if ("h" in value)
      return handles[value.h];
    if ("fn" in value) {
      const name = value.fn;
      return (...args) => globalThis[kBindingsControllerProperty].callBinding(name, ...args);
    }
    if ("ta" in value)
      return base64ToTypedArray(value.ta.b, typedArrayConstructors[value.ta.k]);
    if ("ab" in value)
      return base64ToTypedArray(value.ab.b, Uint8Array).buffer;
  }
  return value;
}
function serializeAsCallArgument(value, handleSerializer, options = {}) {
  return serialize(value, handleSerializer, { visited: /* @__PURE__ */ new Map(), lastId: 0, extendedSerialization: options.extendedSerialization });
}
function serialize(value, handleSerializer, visitorInfo) {
  if (value && typeof value === "object") {
    if (typeof globalThis.Window === "function" && value instanceof globalThis.Window)
      return "ref: <Window>";
    if (typeof globalThis.Document === "function" && value instanceof globalThis.Document)
      return "ref: <Document>";
    if (typeof globalThis.Node === "function" && value instanceof globalThis.Node)
      return "ref: <Node>";
  }
  return innerSerialize(value, handleSerializer, visitorInfo);
}
function innerSerialize(value, handleSerializer, visitorInfo) {
  var _a;
  const result = handleSerializer(value);
  if ("fallThrough" in result)
    value = result.fallThrough;
  else
    return result;
  if (typeof value === "symbol")
    return { v: "undefined" };
  if (Object.is(value, void 0))
    return { v: "undefined" };
  if (Object.is(value, null))
    return { v: "null" };
  if (Object.is(value, NaN))
    return { v: "NaN" };
  if (Object.is(value, Infinity))
    return { v: "Infinity" };
  if (Object.is(value, -Infinity))
    return { v: "-Infinity" };
  if (Object.is(value, -0))
    return { v: "-0" };
  if (typeof value === "boolean")
    return value;
  if (typeof value === "number")
    return value;
  if (typeof value === "string")
    return value;
  if (typeof value === "bigint")
    return { bi: value.toString() };
  if (isError(value)) {
    let stack;
    if ((_a = value.stack) == null ? void 0 : _a.startsWith(value.name + ": " + value.message)) {
      stack = value.stack;
    } else {
      stack = \`\${value.name}: \${value.message}
\${value.stack}\`;
    }
    return { e: { n: value.name, m: value.message, s: stack } };
  }
  if (isDate(value))
    return { d: value.toJSON() };
  if (isURL(value))
    return { u: value.toJSON() };
  if (isRegExp2(value))
    return { r: { p: value.source, f: value.flags } };
  for (const [k, ctor] of Object.entries(typedArrayConstructors)) {
    if (isTypedArray(value, ctor))
      return { ta: { b: typedArrayToBase64(value), k } };
  }
  if (isArrayBuffer(value))
    return { ab: { b: typedArrayToBase64(new Uint8Array(value)) } };
  const id = visitorInfo.visited.get(value);
  if (id)
    return { ref: id };
  if (visitorInfo.extendedSerialization) {
    if (isMap(value)) {
      const m = [];
      const id2 = ++visitorInfo.lastId;
      visitorInfo.visited.set(value, id2);
      const iterator = value.entries();
      const next = (/* @__PURE__ */ new Map()).entries().next;
      while (true) {
        const entry = next.call(iterator);
        if (entry.done)
          break;
        m.push({ k: serialize(entry.value[0], handleSerializer, visitorInfo), v: serialize(entry.value[1], handleSerializer, visitorInfo) });
      }
      return { m, id: id2 };
    }
    if (isSet(value)) {
      const s = [];
      const id2 = ++visitorInfo.lastId;
      visitorInfo.visited.set(value, id2);
      const iterator = value.values();
      const next = (/* @__PURE__ */ new Set()).values().next;
      while (true) {
        const entry = next.call(iterator);
        if (entry.done)
          break;
        s.push(serialize(entry.value, handleSerializer, visitorInfo));
      }
      return { s, id: id2 };
    }
  }
  if (Array.isArray(value)) {
    const a = [];
    const id2 = ++visitorInfo.lastId;
    visitorInfo.visited.set(value, id2);
    for (let i = 0; i < value.length; ++i)
      a.push(serialize(value[i], handleSerializer, visitorInfo));
    return { a, id: id2 };
  }
  if (typeof value === "object") {
    const o = [];
    const id2 = ++visitorInfo.lastId;
    visitorInfo.visited.set(value, id2);
    for (const name of Object.keys(value)) {
      let item;
      try {
        item = value[name];
      } catch (e) {
        continue;
      }
      if (name === "toJSON" && typeof item === "function")
        o.push({ k: name, v: { o: [], id: 0 } });
      else
        o.push({ k: name, v: serialize(item, handleSerializer, visitorInfo) });
    }
    let jsonWrapper;
    try {
      if (o.length === 0 && value.toJSON && typeof value.toJSON === "function")
        jsonWrapper = { value: value.toJSON() };
    } catch (e) {
    }
    if (jsonWrapper)
      return innerSerialize(jsonWrapper.value, handleSerializer, visitorInfo);
    return { o, id: id2 };
  }
  if (typeof value === "function" && value.name.startsWith(kFunctionBindingPrefix))
    return { fn: value.name };
}

// packages/injected/src/utilityScript.ts
var UtilityScript = class {
  constructor(global, isUnderTest) {
    var _a, _b, _c, _d, _e, _f, _g, _h;
    this.global = global;
    this.isUnderTest = isUnderTest;
    if (global.__pwClock) {
      this.builtins = global.__pwClock.builtins;
    } else {
      this.builtins = {
        setTimeout: (_a = global.setTimeout) == null ? void 0 : _a.bind(global),
        clearTimeout: (_b = global.clearTimeout) == null ? void 0 : _b.bind(global),
        setInterval: (_c = global.setInterval) == null ? void 0 : _c.bind(global),
        clearInterval: (_d = global.clearInterval) == null ? void 0 : _d.bind(global),
        requestAnimationFrame: (_e = global.requestAnimationFrame) == null ? void 0 : _e.bind(global),
        cancelAnimationFrame: (_f = global.cancelAnimationFrame) == null ? void 0 : _f.bind(global),
        requestIdleCallback: (_g = global.requestIdleCallback) == null ? void 0 : _g.bind(global),
        cancelIdleCallback: (_h = global.cancelIdleCallback) == null ? void 0 : _h.bind(global),
        performance: global.performance,
        Intl: global.Intl,
        Date: global.Date,
        AbortSignal: global.AbortSignal,
        Temporal: global.Temporal
      };
    }
    if (this.isUnderTest)
      global.builtins = this.builtins;
  }
  evaluate(isFunction, returnByValue, expression, argCount, ...argsAndHandles) {
    const args = argsAndHandles.slice(0, argCount);
    const handles = argsAndHandles.slice(argCount);
    const parameters = [];
    for (let i = 0; i < args.length; i++)
      parameters[i] = parseEvaluationResultValue(args[i], handles);
    let result = this.global.eval(expression);
    if (isFunction === true) {
      result = result(...parameters);
    } else if (isFunction === false) {
      result = result;
    } else {
      if (typeof result === "function")
        result = result(...parameters);
    }
    if (isThenable(result)) {
      return (async () => {
        const value = await result;
        return returnByValue ? this._jsonValueNoThrow(value) : value;
      })();
    }
    return returnByValue ? this._jsonValueNoThrow(result) : result;
  }
  jsonValue(returnByValue, value) {
    if (value === void 0)
      return void 0;
    return serializeAsCallArgument(value, (value2) => ({ fallThrough: value2 }));
  }
  _jsonValueNoThrow(value) {
    try {
      return this.jsonValue(true, value);
    } catch (e) {
      return void 0;
    }
  }
};
function isThenable(value) {
  return value && typeof value === "object" && typeof value.then === "function";
}

// packages/injected/src/injectedScript.ts
var InjectedScript = class {
  constructor(window, options) {
    this._testIdAttributeNameForStrictErrorAndConsoleCodegen = "data-testid";
    // Recorder must use any external dependencies through InjectedScript.
    // Otherwise it will end up with a copy of all modules it uses, and any
    // module-level globals will be duplicated, which leads to subtle bugs.
    this.utils = {
      asLocator,
      cacheNormalizedWhitespaces,
      elementText,
      getAriaRole,
      getElementAccessibleNameText,
      getElementAccessibleDescription,
      isElementVisible,
      isInsideScope,
      normalizeWhiteSpace,
      parseAriaSnapshot,
      generateAriaTree,
      findNewElement,
      // Builtins protect injected code from clock emulation.
      builtins: null
    };
    this.window = window;
    this.document = window.document;
    this.isUnderTest = options.isUnderTest;
    this.utils.builtins = new UtilityScript(window, options.isUnderTest).builtins;
    this._sdkLanguage = options.sdkLanguage;
    this._frameSeq = options.frameSeq;
    this._testIdAttributeNameForStrictErrorAndConsoleCodegen = options.testIdAttributeName;
    this._evaluator = new SelectorEvaluatorImpl();
    this.consoleApi = new ConsoleAPI(this);
    this.onGlobalListenersRemoved = /* @__PURE__ */ new Set();
    this._autoClosingTags = /* @__PURE__ */ new Set(["AREA", "BASE", "BR", "COL", "COMMAND", "EMBED", "HR", "IMG", "INPUT", "KEYGEN", "LINK", "MENUITEM", "META", "PARAM", "SOURCE", "TRACK", "WBR"]);
    this._booleanAttributes = /* @__PURE__ */ new Set(["checked", "selected", "disabled", "readonly", "multiple"]);
    this._eventTypes = /* @__PURE__ */ new Map([
      ["auxclick", "mouse"],
      ["click", "mouse"],
      ["dblclick", "mouse"],
      ["mousedown", "mouse"],
      ["mouseeenter", "mouse"],
      ["mouseleave", "mouse"],
      ["mousemove", "mouse"],
      ["mouseout", "mouse"],
      ["mouseover", "mouse"],
      ["mouseup", "mouse"],
      ["mouseleave", "mouse"],
      ["mousewheel", "mouse"],
      ["keydown", "keyboard"],
      ["keyup", "keyboard"],
      ["keypress", "keyboard"],
      ["textInput", "keyboard"],
      ["touchstart", "touch"],
      ["touchmove", "touch"],
      ["touchend", "touch"],
      ["touchcancel", "touch"],
      ["pointerover", "pointer"],
      ["pointerout", "pointer"],
      ["pointerenter", "pointer"],
      ["pointerleave", "pointer"],
      ["pointerdown", "pointer"],
      ["pointerup", "pointer"],
      ["pointermove", "pointer"],
      ["pointercancel", "pointer"],
      ["gotpointercapture", "pointer"],
      ["lostpointercapture", "pointer"],
      ["focus", "focus"],
      ["blur", "focus"],
      ["drag", "drag"],
      ["dragstart", "drag"],
      ["dragend", "drag"],
      ["dragover", "drag"],
      ["dragenter", "drag"],
      ["dragleave", "drag"],
      ["dragexit", "drag"],
      ["drop", "drag"],
      ["wheel", "wheel"],
      ["deviceorientation", "deviceorientation"],
      ["deviceorientationabsolute", "deviceorientation"],
      ["devicemotion", "devicemotion"]
    ]);
    this._hoverHitTargetInterceptorEvents = /* @__PURE__ */ new Set(["mousemove"]);
    this._tapHitTargetInterceptorEvents = /* @__PURE__ */ new Set(["pointerdown", "pointerup", "touchstart", "touchend", "touchcancel"]);
    this._mouseHitTargetInterceptorEvents = /* @__PURE__ */ new Set(["mousedown", "mouseup", "pointerdown", "pointerup", "click", "auxclick", "dblclick", "contextmenu"]);
    this._allHitTargetInterceptorEvents = /* @__PURE__ */ new Set([...this._hoverHitTargetInterceptorEvents, ...this._tapHitTargetInterceptorEvents, ...this._mouseHitTargetInterceptorEvents]);
    this._engines = /* @__PURE__ */ new Map();
    this._engines.set("xpath", XPathEngine);
    this._engines.set("xpath:light", XPathEngine);
    this._engines.set("role", createRoleEngine(false));
    this._engines.set("text", this._createTextEngine(true, false));
    this._engines.set("text:light", this._createTextEngine(false, false));
    this._engines.set("id", this._createAttributeEngine("id", true));
    this._engines.set("id:light", this._createAttributeEngine("id", false));
    this._engines.set("data-testid", this._createAttributeEngine("data-testid", true));
    this._engines.set("data-testid:light", this._createAttributeEngine("data-testid", false));
    this._engines.set("data-test-id", this._createAttributeEngine("data-test-id", true));
    this._engines.set("data-test-id:light", this._createAttributeEngine("data-test-id", false));
    this._engines.set("data-test", this._createAttributeEngine("data-test", true));
    this._engines.set("data-test:light", this._createAttributeEngine("data-test", false));
    this._engines.set("css", this._createCSSEngine());
    this._engines.set("nth", { queryAll: () => [] });
    this._engines.set("visible", this._createVisibleEngine());
    this._engines.set("internal:control", this._createControlEngine());
    this._engines.set("internal:has", this._createHasEngine());
    this._engines.set("internal:has-not", this._createHasNotEngine());
    this._engines.set("internal:and", { queryAll: () => [] });
    this._engines.set("internal:or", { queryAll: () => [] });
    this._engines.set("internal:chain", this._createInternalChainEngine());
    this._engines.set("internal:label", this._createInternalLabelEngine());
    this._engines.set("internal:text", this._createTextEngine(true, true));
    this._engines.set("internal:has-text", this._createInternalHasTextEngine());
    this._engines.set("internal:has-not-text", this._createInternalHasNotTextEngine());
    this._engines.set("internal:attr", this._createNamedAttributeEngine());
    this._engines.set("internal:testid", this._createTestIdEngine());
    this._engines.set("internal:role", createRoleEngine(true));
    this._engines.set("internal:describe", this._createDescribeEngine());
    this._engines.set("aria-ref", this._createAriaRefEngine());
    this._engines.set("aria-template", this._createAriaTemplateEngine());
    for (const { name, source } of options.customEngines)
      this._engines.set(name, this.eval(source));
    this._stableRafCount = options.stableRafCount;
    this._browserName = options.browserName;
    this._shouldPrependErrorPrefix = !!options.shouldPrependErrorPrefix;
    this._isUtilityWorld = !!options.isUtilityWorld;
    setGlobalOptions({ browserNameForWorkarounds: options.browserName });
    this._setupGlobalListenersRemovalDetection();
    this._setupHitTargetInterceptors();
    if (this.isUnderTest)
      this.window.__injectedScript = this;
  }
  eval(expression) {
    return this.window.eval(expression);
  }
  testIdAttributeNameForStrictErrorAndConsoleCodegen() {
    return this._testIdAttributeNameForStrictErrorAndConsoleCodegen;
  }
  parseSelector(selector) {
    const result = parseSelector(selector);
    visitAllSelectorParts(result, (part) => {
      if (!this._engines.has(part.name))
        throw this.createStacklessError(\`Unknown engine "\${part.name}" while parsing selector \${selector}\`);
    });
    return result;
  }
  generateSelector(targetElement, options) {
    return generateSelector(this, targetElement, options);
  }
  generateSelectorSimple(targetElement, options) {
    return generateSelector(this, targetElement, { ...options, testIdAttributeName: this._testIdAttributeNameForStrictErrorAndConsoleCodegen }).selector;
  }
  querySelector(selector, root, strict) {
    const result = this.querySelectorAll(selector, root);
    if (strict && result.length > 1)
      throw this.strictModeViolationError(selector, result);
    this.checkDeprecatedSelectorUsage(selector, result);
    return result[0];
  }
  _queryNth(elements, part) {
    const list = [...elements];
    let nth = +part.body;
    if (nth === -1)
      nth = list.length - 1;
    return new Set(list.slice(nth, nth + 1));
  }
  _queryLayoutSelector(elements, part, originalRoot) {
    const name = part.name;
    const body = part.body;
    const result = [];
    const inner = this.querySelectorAll(body.parsed, originalRoot);
    for (const element of elements) {
      const score = layoutSelectorScore(name, element, inner, body.distance);
      if (score !== void 0)
        result.push({ element, score });
    }
    result.sort((a, b) => a.score - b.score);
    return new Set(result.map((r) => r.element));
  }
  ariaSnapshot(node, options) {
    const { json } = this.ariaSnapshotJSON(node, options);
    return renderAriaSnapshotAsYaml(json, { convertStringsToRegex: options.mode === "codegen" });
  }
  ariaSnapshotJSON(node, options) {
    if (node.nodeType !== Node.ELEMENT_NODE)
      throw this.createStacklessError("Can only capture aria snapshot of Element nodes.");
    options = { ...options, refPrefix: this._frameSeq && options.mode === "ai" ? "f" + this._frameSeq : "" };
    const ariaSnapshot = generateAriaTree(node, options);
    const rendered = renderAriaTreeAsJSON(ariaSnapshot, options);
    this._lastAriaSnapshotForQuery = ariaSnapshot;
    return { json: rendered.json, iframeRefs: ariaSnapshot.iframeRefs, iframeDepths: rendered.iframeDepths };
  }
  ariaSnapshotForRecorder() {
    const tree = generateAriaTree(this.document.body, { mode: "ai" });
    const { json } = renderAriaTreeAsJSON(tree, { mode: "ai" });
    return { ariaSnapshot: renderAriaSnapshotAsYaml(json), refs: tree.refs };
  }
  ariaSnapshotForExpectFailure(element, options) {
    const { json } = renderAriaTreeAsJSON(generateAriaTree(element, options), options);
    return renderAriaSnapshotAsYaml(json);
  }
  documentContent(includeShadow) {
    let content = "";
    if (this.document.doctype)
      content = new XMLSerializer().serializeToString(this.document.doctype);
    const root = this.document.documentElement;
    if (!root)
      return content;
    if (!includeShadow)
      return content + root.outerHTML;
    const shadowRoots = [];
    const collectShadowRoots = (node) => {
      for (const element of node.querySelectorAll("*")) {
        if (element.shadowRoot) {
          shadowRoots.push(element.shadowRoot);
          collectShadowRoots(element.shadowRoot);
        }
      }
    };
    collectShadowRoots(this.document);
    const emptyRoot = root.cloneNode(false).outerHTML;
    const endTagIndex = emptyRoot.lastIndexOf("</");
    return content + emptyRoot.slice(0, endTagIndex) + root.getHTML({ shadowRoots }) + emptyRoot.slice(endTagIndex);
  }
  getAllElementsMatchingExpectAriaTemplate(document, template) {
    return getAllElementsMatchingExpectAriaTemplate(document.documentElement, template);
  }
  querySelectorAll(selector, root) {
    if (selector.capture !== void 0) {
      if (selector.parts.some((part) => part.name === "nth"))
        throw this.createStacklessError(\`Can't query n-th element in a request with the capture.\`);
      const withHas = { parts: selector.parts.slice(0, selector.capture + 1) };
      if (selector.capture < selector.parts.length - 1) {
        const parsed = { parts: selector.parts.slice(selector.capture + 1) };
        const has = { name: "internal:has", body: { parsed }, source: stringifySelector(parsed) };
        withHas.parts.push(has);
      }
      return this.querySelectorAll(withHas, root);
    }
    if (!root["querySelectorAll"])
      throw this.createStacklessError("Node is not queryable.");
    if (selector.capture !== void 0) {
      throw this.createStacklessError("Internal error: there should not be a capture in the selector.");
    }
    if (root.nodeType === 11 && selector.parts.length === 1 && selector.parts[0].name === "css" && selector.parts[0].source === ":scope")
      return [root];
    this._evaluator.begin();
    try {
      let roots = /* @__PURE__ */ new Set([root]);
      for (const part of selector.parts) {
        if (part.name === "nth") {
          roots = this._queryNth(roots, part);
        } else if (part.name === "internal:and") {
          const andElements = this.querySelectorAll(part.body.parsed, root);
          roots = new Set(andElements.filter((e) => roots.has(e)));
        } else if (part.name === "internal:or") {
          const orElements = this.querySelectorAll(part.body.parsed, root);
          roots = new Set(sortInDOMOrder(/* @__PURE__ */ new Set([...roots, ...orElements])));
        } else if (kLayoutSelectorNames.includes(part.name)) {
          roots = this._queryLayoutSelector(roots, part, root);
        } else {
          const next = /* @__PURE__ */ new Set();
          for (const root2 of roots) {
            const all = this._queryEngineAll(part, root2);
            for (const one of all)
              next.add(one);
          }
          roots = next;
        }
      }
      return [...roots];
    } finally {
      this._evaluator.end();
    }
  }
  _queryEngineAll(part, root) {
    const result = this._engines.get(part.name).queryAll(root, part.body);
    for (const element of result) {
      if (!("nodeName" in element))
        throw this.createStacklessError(\`Expected a Node but got \${Object.prototype.toString.call(element)}\`);
    }
    return result;
  }
  _createAttributeEngine(attribute, shadow) {
    const toCSS = (selector) => {
      const css = \`[\${attribute}=\${JSON.stringify(selector)}]\`;
      return [{ simples: [{ selector: { css, functions: [] }, combinator: "" }] }];
    };
    return {
      queryAll: (root, selector) => {
        return this._evaluator.query({ scope: root, pierceShadow: shadow }, toCSS(selector));
      }
    };
  }
  _createCSSEngine() {
    return {
      queryAll: (root, body) => {
        return this._evaluator.query({ scope: root, pierceShadow: true }, body);
      }
    };
  }
  _createTextEngine(shadow, internal) {
    const queryAll = (root, selector) => {
      const { matcher, kind } = createTextMatcher(selector, internal);
      const result = [];
      let lastDidNotMatchSelf = null;
      const appendElement = (element) => {
        if (kind === "lax" && lastDidNotMatchSelf && lastDidNotMatchSelf.contains(element))
          return false;
        const matches = elementMatchesText(this._evaluator._cacheText, element, matcher);
        if (matches === "none")
          lastDidNotMatchSelf = element;
        if (matches === "self" || matches === "selfAndChildren" && kind === "strict" && !internal)
          result.push(element);
      };
      if (root.nodeType === Node.ELEMENT_NODE)
        appendElement(root);
      const elements = this._evaluator._queryCSS({ scope: root, pierceShadow: shadow }, "*");
      for (const element of elements)
        appendElement(element);
      return result;
    };
    return { queryAll };
  }
  _createInternalHasTextEngine() {
    return {
      queryAll: (root, selector) => {
        if (root.nodeType !== 1)
          return [];
        const element = root;
        const text = elementText(this._evaluator._cacheText, element);
        const { matcher } = createTextMatcher(selector, true);
        return matcher(text) ? [element] : [];
      }
    };
  }
  _createInternalHasNotTextEngine() {
    return {
      queryAll: (root, selector) => {
        if (root.nodeType !== 1)
          return [];
        const element = root;
        const text = elementText(this._evaluator._cacheText, element);
        const { matcher } = createTextMatcher(selector, true);
        return matcher(text) ? [] : [element];
      }
    };
  }
  _createInternalLabelEngine() {
    return {
      queryAll: (root, selector) => {
        const { matcher } = createTextMatcher(selector, true);
        const allElements = this._evaluator._queryCSS({ scope: root, pierceShadow: true }, "*");
        return allElements.filter((element) => {
          return getElementLabels(this._evaluator._cacheText, element).some((label) => matcher(label));
        });
      }
    };
  }
  _createNamedAttributeEngine() {
    const queryAll = (root, selector) => {
      const parsed = parseAttributeSelector(selector, true);
      if (parsed.name || parsed.attributes.length !== 1)
        throw new Error("Malformed attribute selector: " + selector);
      const { name } = parsed.attributes[0];
      const matcher = createAttributeMatcher(parsed.attributes[0]);
      const elements = this._evaluator._queryCSS({ scope: root, pierceShadow: true }, \`[\${name}]\`);
      return elements.filter((e) => matcher(e.getAttribute(name)));
    };
    return { queryAll };
  }
  _createTestIdEngine() {
    const queryAll = (root, selector) => {
      const parsed = parseAttributeSelector(selector, true);
      if (parsed.name || parsed.attributes.length !== 1)
        throw new Error("Malformed test id selector: " + selector);
      const names = splitTestIdAttributeNames(parsed.attributes[0].name);
      const matcher = createAttributeMatcher(parsed.attributes[0]);
      const cssQuery = names.map((n) => \`[\${n}]\`).join(",");
      const elements = this._evaluator._queryCSS({ scope: root, pierceShadow: true }, cssQuery);
      return elements.filter((e) => names.some((n) => {
        const actual = e.getAttribute(n);
        return actual !== null && matcher(actual);
      }));
    };
    return { queryAll };
  }
  _createDescribeEngine() {
    const queryAll = (root) => {
      if (root.nodeType !== 1)
        return [];
      return [root];
    };
    return { queryAll };
  }
  _createControlEngine() {
    return {
      queryAll(root, body) {
        if (body === "enter-frame")
          return [];
        if (body === "any-frame")
          return [];
        if (body === "return-empty")
          return [];
        if (body === "component") {
          if (root.nodeType !== 1)
            return [];
          return [root.childElementCount === 1 ? root.firstElementChild : root];
        }
        throw new Error(\`Internal error, unknown internal:control selector \${body}\`);
      }
    };
  }
  _createHasEngine() {
    const queryAll = (root, body) => {
      if (root.nodeType !== 1)
        return [];
      const has = !!this.querySelector(body.parsed, root, false);
      return has ? [root] : [];
    };
    return { queryAll };
  }
  _createHasNotEngine() {
    const queryAll = (root, body) => {
      if (root.nodeType !== 1)
        return [];
      const has = !!this.querySelector(body.parsed, root, false);
      return has ? [] : [root];
    };
    return { queryAll };
  }
  _createVisibleEngine() {
    const queryAll = (root, body) => {
      if (root.nodeType !== 1)
        return [];
      const visible = body === "true";
      return isElementVisible(root) === visible ? [root] : [];
    };
    return { queryAll };
  }
  _createInternalChainEngine() {
    const queryAll = (root, body) => {
      return this.querySelectorAll(body.parsed, root);
    };
    return { queryAll };
  }
  extend(source, params) {
    const constrFunction = this.window.eval(\`
    (() => {
      const module = {};
      \${source}
      return module.exports.default();
    })()\`);
    return new constrFunction(this, params);
  }
  async viewportRatio(element) {
    return await new Promise((resolve) => {
      const observer = new IntersectionObserver((entries) => {
        resolve(entries[0].intersectionRatio);
        observer.disconnect();
      });
      observer.observe(element);
      this.utils.builtins.requestAnimationFrame(() => {
      });
    });
  }
  getElementBorderWidth(node) {
    if (node.nodeType !== Node.ELEMENT_NODE || !node.ownerDocument || !node.ownerDocument.defaultView)
      return { left: 0, top: 0 };
    const style = node.ownerDocument.defaultView.getComputedStyle(node);
    return { left: parseInt(style.borderLeftWidth || "", 10), top: parseInt(style.borderTopWidth || "", 10) };
  }
  describeIFrameStyle(iframe) {
    if (!iframe.ownerDocument || !iframe.ownerDocument.defaultView)
      return "error:notconnected";
    const defaultView = iframe.ownerDocument.defaultView;
    for (let e = iframe; e; e = parentElementOrShadowHost(e)) {
      if (defaultView.getComputedStyle(e).transform !== "none")
        return "transformed";
    }
    const iframeStyle = defaultView.getComputedStyle(iframe);
    return {
      left: parseInt(iframeStyle.borderLeftWidth || "", 10) + parseInt(iframeStyle.paddingLeft || "", 10),
      top: parseInt(iframeStyle.borderTopWidth || "", 10) + parseInt(iframeStyle.paddingTop || "", 10)
    };
  }
  retarget(node, behavior) {
    let element = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
    if (!element)
      return null;
    if (behavior === "none")
      return element;
    if (!element.matches("input, textarea, select") && !element.isContentEditable) {
      if (behavior === "button-link")
        element = element.closest("button, [role=button], a, [role=link]") || element;
      else
        element = element.closest("button, [role=button], [role=checkbox], [role=radio]") || element;
    }
    if (behavior === "follow-label") {
      if (!element.matches("a, input, textarea, button, select, option, optgroup, [role=link], [role=button], [role=checkbox], [role=radio]") && !element.isContentEditable) {
        const enclosingLabel = element.closest("label");
        if (enclosingLabel && enclosingLabel.control)
          element = enclosingLabel.control;
      }
    }
    return element;
  }
  async checkElementStates(node, states, frameVisible) {
    if (states.includes("stable")) {
      const stableResult = await this._checkElementIsStable(node);
      if (stableResult === false)
        return { missingState: "stable" };
      if (stableResult === "error:notconnected")
        return "error:notconnected";
    }
    for (const state of states) {
      if (state !== "stable") {
        const result = this.elementState(node, state, frameVisible);
        if (result.received === "error:notconnected")
          return "error:notconnected";
        if (!result.matches)
          return { missingState: state };
      }
    }
  }
  async _checkElementIsStable(node) {
    const continuePolling = /* @__PURE__ */ Symbol("continuePolling");
    let lastRect;
    let stableRafCounter = 0;
    let lastTime = 0;
    const check = () => {
      const element = this.retarget(node, "no-follow-label");
      if (!element)
        return "error:notconnected";
      const time = this.utils.builtins.performance.now();
      if (this._stableRafCount > 1 && time - lastTime < 15)
        return continuePolling;
      lastTime = time;
      const clientRect = element.getBoundingClientRect();
      const rect = { x: clientRect.top, y: clientRect.left, width: clientRect.width, height: clientRect.height };
      if (lastRect) {
        const samePosition = rect.x === lastRect.x && rect.y === lastRect.y && rect.width === lastRect.width && rect.height === lastRect.height;
        if (!samePosition)
          return false;
        if (++stableRafCounter >= this._stableRafCount)
          return true;
      }
      lastRect = rect;
      return continuePolling;
    };
    let fulfill;
    let reject;
    const result = new Promise((f, r) => {
      fulfill = f;
      reject = r;
    });
    const raf = () => {
      try {
        const success = check();
        if (success !== continuePolling)
          fulfill(success);
        else
          this.utils.builtins.requestAnimationFrame(raf);
      } catch (e) {
        reject(e);
      }
    };
    this.utils.builtins.requestAnimationFrame(raf);
    return result;
  }
  _createAriaRefEngine() {
    const queryAll = (root, selector) => {
      var _a, _b;
      const result = (_b = (_a = this._lastAriaSnapshotForQuery) == null ? void 0 : _a.info) == null ? void 0 : _b.get(selector);
      return result && result.element.isConnected ? [result.element] : [];
    };
    return { queryAll };
  }
  _createAriaTemplateEngine() {
    const queryAll = (root, body) => {
      const template = JSON.parse(body);
      const rootElement = root.nodeType === 9 ? root.documentElement : root;
      if (!rootElement)
        return [];
      return getAllElementsMatchingExpectAriaTemplate(rootElement, template);
    };
    return { queryAll };
  }
  elementState(node, state, frameVisible) {
    const element = this.retarget(node, ["visible", "hidden"].includes(state) ? "none" : "follow-label");
    if (!element || !element.isConnected) {
      if (state === "hidden")
        return { matches: true, received: "hidden" };
      return { matches: false, received: "error:notconnected" };
    }
    if (state === "visible" || state === "hidden") {
      const visible = !!frameVisible && isElementVisible(element);
      return {
        matches: state === "visible" ? visible : !visible,
        received: visible ? "visible" : "hidden"
      };
    }
    if (state === "disabled" || state === "enabled") {
      const disabled = getAriaDisabled(element);
      return {
        matches: state === "disabled" ? disabled : !disabled,
        received: disabled ? "disabled" : "enabled"
      };
    }
    if (state === "non-inert") {
      const inert = isElementInert(element);
      return {
        matches: !inert,
        received: inert ? "inert" : "non-inert"
      };
    }
    if (state === "editable") {
      const disabled = getAriaDisabled(element);
      const readonly = getReadonly(element);
      if (readonly === "error")
        throw this.createStacklessError("Element is not an <input>, <textarea>, <select> or [contenteditable] and does not have a role allowing [aria-readonly]");
      return {
        matches: !disabled && !readonly,
        received: disabled ? "disabled" : readonly ? "readOnly" : "editable"
      };
    }
    if (state === "checked" || state === "unchecked") {
      const need = state === "checked";
      const checked = getCheckedWithoutMixed(element);
      if (checked === "error")
        throw this.createStacklessError("Not a checkbox or radio button");
      const isRadio = element.nodeName === "INPUT" && element.type === "radio";
      return {
        matches: need === checked,
        received: checked ? "checked" : "unchecked",
        isRadio
      };
    }
    if (state === "indeterminate") {
      const checked = getCheckedAllowMixed(element);
      if (checked === "error")
        throw this.createStacklessError("Not a checkbox or radio button");
      return {
        matches: checked === "mixed",
        received: checked === true ? "checked" : checked === false ? "unchecked" : "mixed"
      };
    }
    throw this.createStacklessError(\`Unexpected element state "\${state}"\`);
  }
  selectOptions(node, optionsToSelect) {
    const element = this.retarget(node, "follow-label");
    if (!element)
      return "error:notconnected";
    if (element.nodeName.toLowerCase() !== "select")
      throw this.createStacklessError("Element is not a <select> element");
    const select = element;
    const options = [...select.options];
    const selectedOptions = [];
    let remainingOptionsToSelect = optionsToSelect.slice();
    for (let index = 0; index < options.length; index++) {
      const option = options[index];
      const normalizedOptionLabel = normalizeWhiteSpace(option.label);
      const filter = (optionToSelect) => {
        if (optionToSelect instanceof Node)
          return option === optionToSelect;
        const matchesLabel = (label) => label === option.label || normalizeWhiteSpace(label) === normalizedOptionLabel;
        let matches = true;
        if (optionToSelect.valueOrLabel !== void 0)
          matches = matches && (optionToSelect.valueOrLabel === option.value || matchesLabel(optionToSelect.valueOrLabel));
        if (optionToSelect.value !== void 0)
          matches = matches && optionToSelect.value === option.value;
        if (optionToSelect.label !== void 0)
          matches = matches && matchesLabel(optionToSelect.label);
        if (optionToSelect.index !== void 0)
          matches = matches && optionToSelect.index === index;
        return matches;
      };
      if (!remainingOptionsToSelect.some(filter))
        continue;
      if (!this.elementState(option, "enabled").matches)
        return "error:optionnotenabled";
      selectedOptions.push(option);
      if (select.multiple) {
        remainingOptionsToSelect = remainingOptionsToSelect.filter((o) => !filter(o));
      } else {
        remainingOptionsToSelect = [];
        break;
      }
    }
    if (remainingOptionsToSelect.length)
      return "error:optionsnotfound";
    select.value = void 0;
    selectedOptions.forEach((option) => option.selected = true);
    select.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return selectedOptions.map((option) => option.value);
  }
  fill(node, value) {
    const element = this.retarget(node, "follow-label");
    if (!element)
      return "error:notconnected";
    if (element.nodeName.toLowerCase() === "input") {
      const input = element;
      const type = input.type.toLowerCase();
      const kInputTypesToSetValue = /* @__PURE__ */ new Set(["color", "date", "time", "datetime-local", "month", "range", "week"]);
      const kInputTypesToTypeInto = /* @__PURE__ */ new Set(["", "email", "number", "password", "search", "tel", "text", "url"]);
      if (!kInputTypesToTypeInto.has(type) && !kInputTypesToSetValue.has(type))
        throw this.createStacklessError(\`Input of type "\${type}" cannot be filled\`);
      if (type === "number") {
        value = value.trim();
        if (isNaN(Number(value)))
          throw this.createStacklessError("Cannot type text into input[type=number]");
      }
      if (kInputTypesToSetValue.has(type)) {
        value = value.trim();
        input.focus();
        input.value = value;
        element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        return "done";
      }
    } else if (element.nodeName.toLowerCase() === "textarea") {
    } else if (!element.isContentEditable) {
      throw this.createStacklessError("Element is not an <input>, <textarea> or [contenteditable] element");
    }
    this.selectText(element);
    return "needsinput";
  }
  selectText(node) {
    var _a;
    const element = this.retarget(node, "follow-label");
    if (!element)
      return "error:notconnected";
    if (element.nodeName.toLowerCase() === "input") {
      const input = element;
      input.select();
      input.focus();
      return "done";
    }
    if (element.nodeName.toLowerCase() === "textarea") {
      const textarea = element;
      textarea.selectionStart = 0;
      textarea.selectionEnd = textarea.value.length;
      textarea.focus();
      return "done";
    }
    let focusTarget = element;
    while (focusTarget.isContentEditable && ((_a = focusTarget.parentElement) == null ? void 0 : _a.isContentEditable))
      focusTarget = focusTarget.parentElement;
    focusTarget.focus();
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(element);
    const selection = element.ownerDocument.defaultView.getSelection();
    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
    return "done";
  }
  _activelyFocused(node) {
    const activeElement = node.getRootNode().activeElement;
    const isFocused = activeElement === node && !!node.ownerDocument && node.ownerDocument.hasFocus();
    return { activeElement, isFocused };
  }
  focusNode(node, resetSelectionIfNotFocused) {
    if (!node.isConnected)
      return "error:notconnected";
    if (node.nodeType !== Node.ELEMENT_NODE)
      throw this.createStacklessError("Node is not an element");
    const { activeElement, isFocused: wasFocused } = this._activelyFocused(node);
    if (node.isContentEditable && !wasFocused && activeElement && activeElement.blur) {
      activeElement.blur();
    }
    node.focus();
    node.focus();
    if (resetSelectionIfNotFocused && !wasFocused && node.nodeName.toLowerCase() === "input") {
      try {
        const input = node;
        input.setSelectionRange(0, 0);
      } catch (e) {
      }
    }
    return "done";
  }
  blurNode(node) {
    if (!node.isConnected)
      return "error:notconnected";
    if (node.nodeType !== Node.ELEMENT_NODE)
      throw this.createStacklessError("Node is not an element");
    node.blur();
    return "done";
  }
  setInputFiles(node, payloads) {
    if (node.nodeType !== Node.ELEMENT_NODE)
      return "Node is not of type HTMLElement";
    const element = node;
    if (element.nodeName !== "INPUT")
      return "Not an <input> element";
    const input = element;
    const type = (input.getAttribute("type") || "").toLowerCase();
    if (type !== "file")
      return "Not an input[type=file] element";
    const files = payloads.map((file) => {
      const bytes = Uint8Array.from(atob(file.buffer), (c) => c.charCodeAt(0));
      return new File([bytes], file.name, { type: file.mimeType, lastModified: file.lastModifiedMs });
    });
    const dt = new DataTransfer();
    for (const file of files)
      dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }
  expectHitTarget(hitPoint, targetElement) {
    var _a;
    const roots = [];
    let parentElement = targetElement;
    while (parentElement) {
      const root = enclosingShadowRootOrDocument(parentElement);
      if (!root)
        break;
      roots.push(root);
      if (root.nodeType === 9)
        break;
      parentElement = root.host;
    }
    let hitElement;
    for (let index = roots.length - 1; index >= 0; index--) {
      const root = roots[index];
      const elements = root.elementsFromPoint(hitPoint.x, hitPoint.y);
      const singleElement = root.elementFromPoint(hitPoint.x, hitPoint.y);
      if (singleElement && elements[0] && parentElementOrShadowHost(singleElement) === elements[0]) {
        const style = this.window.getComputedStyle(singleElement);
        if ((style == null ? void 0 : style.display) === "contents") {
          elements.unshift(singleElement);
        }
      }
      if (elements[0] && elements[1] === singleElement && roots.slice(index).some((r) => r.host === elements[0]))
        elements.shift();
      const innerElement = elements[0];
      if (!innerElement)
        break;
      hitElement = innerElement;
      if (index && innerElement !== roots[index - 1].host)
        break;
    }
    const hitParents = [];
    while (hitElement && hitElement !== targetElement) {
      hitParents.push(hitElement);
      hitElement = (_a = hitElement.assignedSlot) != null ? _a : parentElementOrShadowHost(hitElement);
    }
    if (hitElement === targetElement)
      return "done";
    const hitTargetDescription = this.previewNode(hitParents[0] || this.document.documentElement);
    let rootHitTargetDescription;
    let element = targetElement;
    while (element) {
      const index = hitParents.indexOf(element);
      if (index !== -1) {
        if (index > 1)
          rootHitTargetDescription = this.previewNode(hitParents[index - 1]);
        break;
      }
      element = parentElementOrShadowHost(element);
    }
    if (rootHitTargetDescription)
      return { hitTargetDescription: \`\${hitTargetDescription} from \${rootHitTargetDescription} subtree\` };
    return { hitTargetDescription };
  }
  // Life of a pointer action, for example click.
  //
  // 0. Retry items 1 and 2 while action fails due to navigation or element being detached.
  //   1. Resolve selector to an element.
  //   2. Retry the following steps until the element is detached or frame navigates away.
  //     2a. Wait for the element to be stable (not moving), visible and enabled.
  //     2b. Scroll element into view. Scrolling alternates between:
  //         - Built-in protocol scrolling.
  //         - Anchoring to the top/left, bottom/right and center/center.
  //         This is to scroll elements from under sticky headers/footers.
  //     2c. Click point is calculated, either based on explicitly specified position,
  //         or some visible point of the element based on protocol content quads.
  //     2d. Click point relative to page viewport is converted relative to the target iframe
  //         for the next hit-point check.
  //     2e. (injected) Hit target at the click point must be a descendant of the target element.
  //         This prevents mis-clicking in edge cases like <iframe> overlaying the target.
  //     2f. (injected) Events specific for click (or some other action type) are intercepted on
  //         the Window with capture:true. See 2i for details.
  //         Note: this step is skipped for drag&drop (see inline comments for the reason).
  //     2g. Necessary keyboard modifiers are pressed.
  //     2h. Click event is issued (mousemove + mousedown + mouseup).
  //     2i. (injected) For each event, we check that hit target at the event point
  //         is a descendant of the target element.
  //         This guarantees no race between issuing the event and handling it in the page,
  //         for example due to layout shift.
  //         When hit target check fails, we block all future events in the page.
  //     2j. Keyboard modifiers are restored.
  //     2k. (injected) Event interceptor is removed.
  //     2l. All navigations triggered between 2g-2k are awaited to be either committed or canceled.
  //     2m. If failed, wait for increasing amount of time before the next retry.
  setupHitTargetInterceptor(node, action, hitPoint, blockAllEvents) {
    const element = this.retarget(node, "button-link");
    if (!element || !element.isConnected)
      return "error:notconnected";
    if (hitPoint) {
      const preliminaryResult = this.expectHitTarget(hitPoint, element);
      if (preliminaryResult !== "done")
        return preliminaryResult.hitTargetDescription;
    }
    if (action === "drag")
      return { stop: () => "done" };
    const events = {
      "hover": this._hoverHitTargetInterceptorEvents,
      "tap": this._tapHitTargetInterceptorEvents,
      "mouse": this._mouseHitTargetInterceptorEvents
    }[action];
    let result;
    let listener = (event) => {
      if (!events.has(event.type))
        return;
      if (!event.isTrusted && !event.__pwTrustedSynthetic)
        return;
      const point = !!this.window.TouchEvent && event instanceof this.window.TouchEvent ? event.touches[0] : event;
      if (result === void 0 && point)
        result = this.expectHitTarget({ x: point.clientX, y: point.clientY }, element);
      if (blockAllEvents || result !== "done" && result !== void 0) {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
      }
    };
    const stop = () => {
      if (this._hitTargetInterceptor === listener)
        this._hitTargetInterceptor = void 0;
      listener = void 0;
      return result || "done";
    };
    this._hitTargetInterceptor = listener;
    return { stop };
  }
  dispatchEvent(node, type, eventInitObj) {
    var _a, _b, _c, _d, _e;
    let event;
    const eventInit = { bubbles: true, cancelable: true, composed: true, ...eventInitObj };
    switch (this._eventTypes.get(type)) {
      case "mouse":
        event = new MouseEvent(type, eventInit);
        break;
      case "keyboard":
        event = new KeyboardEvent(type, eventInit);
        break;
      case "touch": {
        if (this._browserName === "webkit") {
          const createTouch = (t) => {
            var _a2, _b2, _c2;
            if (t instanceof Touch)
              return t;
            let pageX = t.pageX;
            if (pageX === void 0 && t.clientX !== void 0)
              pageX = t.clientX + (((_a2 = this.document.scrollingElement) == null ? void 0 : _a2.scrollLeft) || 0);
            let pageY = t.pageY;
            if (pageY === void 0 && t.clientY !== void 0)
              pageY = t.clientY + (((_b2 = this.document.scrollingElement) == null ? void 0 : _b2.scrollTop) || 0);
            return this.document.createTouch(this.window, (_c2 = t.target) != null ? _c2 : node, t.identifier, pageX, pageY, t.screenX, t.screenY, t.radiusX, t.radiusY, t.rotationAngle, t.force);
          };
          const createTouchList = (touches) => {
            if (touches instanceof TouchList || !touches)
              return touches;
            return this.document.createTouchList(...touches.map(createTouch));
          };
          (_a = eventInit.target) != null ? _a : eventInit.target = node;
          eventInit.touches = createTouchList(eventInit.touches);
          eventInit.targetTouches = createTouchList(eventInit.targetTouches);
          eventInit.changedTouches = createTouchList(eventInit.changedTouches);
          event = new TouchEvent(type, eventInit);
        } else {
          (_b = eventInit.target) != null ? _b : eventInit.target = node;
          eventInit.touches = (_c = eventInit.touches) == null ? void 0 : _c.map((t) => {
            var _a2;
            return t instanceof Touch ? t : new Touch({ ...t, target: (_a2 = t.target) != null ? _a2 : node });
          });
          eventInit.targetTouches = (_d = eventInit.targetTouches) == null ? void 0 : _d.map((t) => {
            var _a2;
            return t instanceof Touch ? t : new Touch({ ...t, target: (_a2 = t.target) != null ? _a2 : node });
          });
          eventInit.changedTouches = (_e = eventInit.changedTouches) == null ? void 0 : _e.map((t) => {
            var _a2;
            return t instanceof Touch ? t : new Touch({ ...t, target: (_a2 = t.target) != null ? _a2 : node });
          });
          event = new TouchEvent(type, eventInit);
        }
        break;
      }
      case "pointer":
        event = new PointerEvent(type, eventInit);
        break;
      case "focus":
        event = new FocusEvent(type, eventInit);
        break;
      case "drag":
        event = new DragEvent(type, eventInit);
        break;
      case "wheel":
        event = new WheelEvent(type, eventInit);
        break;
      case "deviceorientation":
        try {
          event = new DeviceOrientationEvent(type, eventInit);
        } catch {
          const { bubbles, cancelable, alpha, beta, gamma, absolute } = eventInit;
          event = this.document.createEvent("DeviceOrientationEvent");
          event.initDeviceOrientationEvent(type, bubbles, cancelable, alpha, beta, gamma, absolute);
        }
        break;
      case "devicemotion":
        try {
          event = new DeviceMotionEvent(type, eventInit);
        } catch {
          const { bubbles, cancelable, acceleration, accelerationIncludingGravity, rotationRate, interval } = eventInit;
          event = this.document.createEvent("DeviceMotionEvent");
          event.initDeviceMotionEvent(type, bubbles, cancelable, acceleration, accelerationIncludingGravity, rotationRate, interval);
        }
        break;
      default:
        event = new Event(type, eventInit);
        break;
    }
    node.dispatchEvent(event);
  }
  previewNode(node) {
    if (node.nodeType === Node.TEXT_NODE)
      return oneLine(\`#text=\${node.nodeValue || ""}\`);
    if (node.nodeType !== Node.ELEMENT_NODE)
      return oneLine(\`<\${node.nodeName.toLowerCase()} />\`);
    const element = node;
    const attrs = [];
    for (let i = 0; i < element.attributes.length; i++) {
      const { name, value } = element.attributes[i];
      if (name === "style")
        continue;
      if (!value && this._booleanAttributes.has(name))
        attrs.push(\` \${name}\`);
      else
        attrs.push(\` \${name}="\${value}"\`);
    }
    attrs.sort((a, b) => a.length - b.length);
    const attrText = trimStringWithEllipsis(attrs.join(""), 500);
    if (this._autoClosingTags.has(element.nodeName))
      return oneLine(\`<\${element.nodeName.toLowerCase()}\${attrText}/>\`);
    const children = element.childNodes;
    let onlyText = false;
    if (children.length <= 5) {
      onlyText = true;
      for (let i = 0; i < children.length; i++)
        onlyText = onlyText && children[i].nodeType === Node.TEXT_NODE;
    }
    const text = onlyText ? element.textContent || "" : children.length ? "\\u2026" : "";
    return oneLine(\`<\${element.nodeName.toLowerCase()}\${attrText}>\${trimStringWithEllipsis(text, 50)}</\${element.nodeName.toLowerCase()}>\`);
  }
  _generateSelectors(elements) {
    this._evaluator.begin();
    beginAriaCaches();
    beginDOMCaches();
    try {
      const maxElements = this._isUtilityWorld && this._browserName === "firefox" ? 2 : 10;
      const infos = elements.slice(0, maxElements).map((m) => ({
        preview: this.previewNode(m),
        selector: this.generateSelectorSimple(m)
      }));
      return infos.map((info, i) => \`\${i + 1}) \${info.preview} aka \${asLocator(this._sdkLanguage, info.selector)}\`);
    } finally {
      endDOMCaches();
      endAriaCaches();
      this._evaluator.end();
    }
  }
  strictModeViolationError(selector, matches) {
    const lines = this._generateSelectors(matches).map((line) => \`
    \` + line);
    if (lines.length < matches.length)
      lines.push("\\n    ...");
    return this.createStacklessError(\`strict mode violation: \${asLocator(this._sdkLanguage, stringifySelector(selector))} resolved to \${matches.length} elements:\${lines.join("")}
\`);
  }
  checkDeprecatedSelectorUsage(selector, matches) {
    const kDeprecatedSelectors = /* @__PURE__ */ new Set([
      "_react",
      "_vue",
      "xpath:light",
      "text:light",
      "id:light",
      "data-testid:light",
      "data-test-id:light",
      "data-test:light"
    ]);
    if (!matches.length)
      return;
    const deperecated = selector.parts.find((part) => kDeprecatedSelectors.has(part.name));
    if (!deperecated)
      return;
    const lines = this._generateSelectors(matches).map((line) => \`
    \` + line);
    if (lines.length < matches.length)
      lines.push("\\n    ...");
    throw this.createStacklessError(\`"\${deperecated.name}" selector is not supported: \${asLocator(this._sdkLanguage, stringifySelector(selector))} resolved to \${matches.length} element\${matches.length === 1 ? "" : "s"}:\${lines.join("")}
\`);
  }
  createStacklessError(message) {
    const error = this._shouldPrependErrorPrefix ? new Error("Error: " + message) : new Error(message);
    if (this._browserName === "firefox") {
      error.stack = "";
      return error;
    }
    delete error.stack;
    return error;
  }
  createHighlight() {
    return new Highlight(this);
  }
  addMaskedElements(elements, color) {
    const highlight = this._ensureHighlight();
    highlight.addMaskedElements(elements, color);
  }
  _ensureHighlight() {
    if (!this._highlight)
      this._highlight = new Highlight(this);
    this._highlight.install();
    return this._highlight;
  }
  setHighlights(highlights) {
    if (!highlights.length && !this._highlight)
      return;
    const highlight = this._ensureHighlight();
    highlight.setElementHighlights(highlights);
  }
  setScreencastAnnotation(annotation) {
    var _a, _b, _c, _d;
    const highlight = this._ensureHighlight();
    highlight.hideScreencastDecorations();
    if (!annotation) {
      highlight.hideActionTitle();
      return;
    }
    const fadeDuration = (_a = annotation.duration) != null ? _a : 500;
    if (annotation.box && ((_b = annotation.style) == null ? void 0 : _b.highlight))
      highlight.showScreencastHighlight(annotation.box, annotation.style.highlight, fadeDuration);
    if (annotation.point) {
      if (annotation.cursor !== "none") {
        if (annotation.lastCursorPoint)
          highlight.restoreActionCursor(annotation.lastCursorPoint.x, annotation.lastCursorPoint.y);
        highlight.moveActionCursor(annotation.point.x, annotation.point.y, fadeDuration);
      }
      if ((_c = annotation.style) == null ? void 0 : _c.point)
        highlight.showScreencastPoint(annotation.point.x, annotation.point.y, annotation.style.point, fadeDuration);
    }
    if (annotation.actionTitle)
      highlight.showActionTitle(annotation.actionTitle, fadeDuration, annotation.position, (_d = annotation.style) == null ? void 0 : _d.title);
  }
  restoreScreencastCursor(point) {
    this._ensureHighlight().restoreActionCursor(point.x, point.y);
  }
  hideScreencastCursor() {
    var _a;
    (_a = this._highlight) == null ? void 0 : _a.hideActionCursor();
  }
  addUserOverlay(id, html) {
    const highlight = this._ensureHighlight();
    highlight.addUserOverlay(id, html);
  }
  getUserOverlay(id) {
    const highlight = this._ensureHighlight();
    return highlight.getUserOverlay(id);
  }
  removeUserOverlay(id) {
    const highlight = this._ensureHighlight();
    highlight.removeUserOverlay(id);
  }
  setUserOverlaysVisible(visible) {
    const highlight = this._ensureHighlight();
    highlight.setUserOverlaysVisible(visible);
  }
  hideHighlight() {
    if (this._highlight) {
      this._highlight.uninstall();
      delete this._highlight;
    }
  }
  markTargetElements(markedElements) {
    const resetEvent = new CustomEvent("__playwright_reset_targets__", {
      bubbles: true,
      cancelable: true,
      composed: true
    });
    this.document.dispatchEvent(resetEvent);
    const markEvent = new CustomEvent("__playwright_mark_target__", {
      bubbles: true,
      cancelable: true,
      composed: true
    });
    for (const element of markedElements)
      element.dispatchEvent(markEvent);
  }
  _setupGlobalListenersRemovalDetection() {
    const customEventName = "__playwright_global_listeners_check__";
    let seenEvent = false;
    const handleCustomEvent = () => seenEvent = true;
    this.window.addEventListener(customEventName, handleCustomEvent);
    new MutationObserver((entries) => {
      const newDocumentElement = entries.some((entry) => Array.from(entry.addedNodes).includes(this.document.documentElement));
      if (!newDocumentElement)
        return;
      seenEvent = false;
      this.window.dispatchEvent(new CustomEvent(customEventName));
      if (seenEvent)
        return;
      this.window.addEventListener(customEventName, handleCustomEvent);
      for (const callback of this.onGlobalListenersRemoved)
        callback();
    }).observe(this.document, { childList: true });
  }
  _setupHitTargetInterceptors() {
    const listener = (event) => {
      var _a;
      return (_a = this._hitTargetInterceptor) == null ? void 0 : _a.call(this, event);
    };
    const addHitTargetInterceptorListeners = () => {
      for (const event of this._allHitTargetInterceptorEvents)
        this.window.addEventListener(event, listener, { capture: true, passive: false });
    };
    addHitTargetInterceptorListeners();
    this.onGlobalListenersRemoved.add(addHitTargetInterceptorListeners);
  }
  async expect(element, options, elements, frameVisible) {
    const isArray = options.expression === "to.have.count" || options.expression.endsWith(".array");
    const core = isArray ? this.expectArray(elements, options) : await this.expectSingleElement(element, options, frameVisible);
    const ariaSnapshot = core.matches !== options.isNot ? void 0 : this._ariaSnapshotForExpect(element, options, frameVisible);
    if (core.received === void 0 && ariaSnapshot === void 0)
      return { matches: core.matches };
    return { matches: core.matches, received: { value: core.received, ariaSnapshot } };
  }
  _ariaSnapshotForExpect(element, options, frameVisible) {
    const expression = options.expression;
    if (expression === "to.have.count" || expression.endsWith(".array") || expression === "to.match.aria")
      return void 0;
    if (frameVisible && isElementVisible(element) && expression !== "to.have.title" && expression !== "to.have.url") {
      const isContainment = expression === "to.have.text";
      return this.ariaSnapshotForExpectFailure(element, { mode: "default", depth: isContainment ? void 0 : 1 });
    }
    if (!this.document.body)
      return void 0;
    return this.ariaSnapshotForExpectFailure(this.document.body, { mode: "default" });
  }
  async expectSingleElement(element, options, frameVisible) {
    var _a, _b;
    const expression = options.expression;
    {
      if (expression === "to.have.title") {
        const received = this.document.title;
        return { received, matches: new ExpectedTextMatcher(options.expectedText[0]).matches(received) };
      }
      if (expression === "to.have.url") {
        const received = this.document.location.href;
        return { received, matches: new ExpectedTextMatcher(options.expectedText[0]).matches(received) };
      }
    }
    {
      let result;
      if (expression === "to.have.attribute") {
        const hasAttribute = element.hasAttribute(options.expressionArg);
        result = {
          matches: hasAttribute,
          received: hasAttribute ? "attribute present" : "attribute not present"
        };
      } else if (expression === "to.be.checked") {
        const { checked, indeterminate } = options.expectedValue;
        if (indeterminate) {
          if (checked !== void 0)
            throw this.createStacklessError("Can't assert indeterminate and checked at the same time");
          result = this.elementState(element, "indeterminate");
        } else {
          result = this.elementState(element, checked === false ? "unchecked" : "checked");
        }
      } else if (expression === "to.be.disabled") {
        result = this.elementState(element, "disabled");
      } else if (expression === "to.be.editable") {
        result = this.elementState(element, "editable");
      } else if (expression === "to.be.readonly") {
        result = this.elementState(element, "editable");
        result.matches = !result.matches;
      } else if (expression === "to.be.empty") {
        if (element.nodeName === "INPUT" || element.nodeName === "TEXTAREA") {
          const value = element.value;
          result = { matches: !value, received: value ? "notEmpty" : "empty" };
        } else {
          const text = (_a = element.textContent) == null ? void 0 : _a.trim();
          result = { matches: !text, received: text ? "notEmpty" : "empty" };
        }
      } else if (expression === "to.be.enabled") {
        result = this.elementState(element, "enabled");
      } else if (expression === "to.be.focused") {
        const focused = this._activelyFocused(element).isFocused;
        result = {
          matches: focused,
          received: focused ? "focused" : "inactive"
        };
      } else if (expression === "to.be.hidden") {
        result = this.elementState(element, "hidden", frameVisible);
      } else if (expression === "to.be.visible") {
        result = this.elementState(element, "visible", frameVisible);
      } else if (expression === "to.be.attached") {
        result = {
          matches: true,
          received: "attached"
        };
      } else if (expression === "to.be.detached") {
        result = {
          matches: false,
          received: "attached"
        };
      }
      if (result) {
        if (result.received === "error:notconnected")
          throw this.createStacklessError("Element is not connected");
        return result;
      }
    }
    {
      if (expression === "to.have.property") {
        let target = element;
        const properties = options.expressionArg.split(".");
        for (let i = 0; i < properties.length - 1; i++) {
          if (typeof target !== "object" || !(properties[i] in target))
            return { received: void 0, matches: false };
          target = target[properties[i]];
        }
        const received = target[properties[properties.length - 1]];
        const matches = deepEquals(received, options.expectedValue);
        return { received, matches };
      }
    }
    {
      if (expression === "to.be.in.viewport") {
        const ratio = await this.viewportRatio(element);
        return { received: \`viewport ratio \${ratio}\`, matches: ratio > 0 && ratio > ((_b = options.expectedNumber) != null ? _b : 0) - 1e-9 };
      }
    }
    {
      if (expression === "to.have.values") {
        element = this.retarget(element, "follow-label");
        if (element.nodeName !== "SELECT" || !element.multiple)
          throw this.createStacklessError("Not a select element with a multiple attribute");
        const received = [...element.selectedOptions].map((o) => o.value);
        if (received.length !== options.expectedText.length)
          return { received, matches: false };
        return { received, matches: received.map((r, i) => new ExpectedTextMatcher(options.expectedText[i]).matches(r)).every(Boolean) };
      }
    }
    {
      if (expression === "to.match.aria") {
        const result = matchesExpectAriaTemplate(element, options.expectedValue);
        return {
          received: result.received,
          matches: !!result.matches.length
        };
      }
    }
    {
      let received;
      if (expression === "to.have.attribute.value") {
        const value = element.getAttribute(options.expressionArg);
        if (value === null)
          return { received: null, matches: false };
        received = value;
      } else if (["to.have.class", "to.contain.class"].includes(expression)) {
        if (!options.expectedText)
          throw this.createStacklessError("Expected text is not provided for " + expression);
        return {
          received: element.classList.toString(),
          matches: new ExpectedTextMatcher(options.expectedText[0]).matchesClassList(
            this,
            element.classList,
            /* partial */
            expression === "to.contain.class"
          )
        };
      } else if (expression === "to.have.css") {
        received = this.window.getComputedStyle(element, options.pseudo ? \`::\${options.pseudo}\` : void 0).getPropertyValue(options.expressionArg);
      } else if (expression === "to.have.id") {
        received = element.id;
      } else if (expression === "to.have.text") {
        received = options.useInnerText ? element.innerText : elementText(/* @__PURE__ */ new Map(), element).full;
      } else if (expression === "to.have.accessible.name") {
        received = getElementAccessibleNameText(
          element,
          false
          /* includeHidden */
        );
      } else if (expression === "to.have.accessible.description") {
        received = getElementAccessibleDescription(
          element,
          false
          /* includeHidden */
        ).text;
      } else if (expression === "to.have.accessible.error.message") {
        received = getElementAccessibleErrorMessage(element);
      } else if (expression === "to.have.role") {
        received = getAriaRole(element) || "";
      } else if (expression === "to.have.value") {
        element = this.retarget(element, "follow-label");
        if (element.nodeName !== "INPUT" && element.nodeName !== "TEXTAREA" && element.nodeName !== "SELECT")
          throw this.createStacklessError("Not an input element");
        received = element.value;
      }
      if (received !== void 0 && options.expectedText) {
        const matcher = new ExpectedTextMatcher(options.expectedText[0]);
        return { received, matches: matcher.matches(received) };
      }
    }
    throw this.createStacklessError("Unknown expect matcher: " + expression);
  }
  expectArray(elements, options) {
    const expression = options.expression;
    if (expression === "to.have.count") {
      const received2 = elements.length;
      const matches2 = received2 === options.expectedNumber;
      return { received: received2, matches: matches2 };
    }
    if (!options.expectedText)
      throw this.createStacklessError("Expected text is not provided for " + expression);
    if (["to.have.class.array", "to.contain.class.array"].includes(expression)) {
      const receivedClassLists = elements.map((e) => e.classList);
      const received2 = receivedClassLists.map(String);
      if (receivedClassLists.length !== options.expectedText.length)
        return { received: received2, matches: false };
      const matches2 = this._matchSequentially(
        options.expectedText,
        receivedClassLists,
        (matcher, r) => matcher.matchesClassList(
          this,
          r,
          /* partial */
          expression === "to.contain.class.array"
        )
      );
      return {
        received: received2,
        matches: matches2
      };
    }
    if (!["to.contain.text.array", "to.have.text.array"].includes(expression))
      throw this.createStacklessError("Unknown expect matcher: " + expression);
    const received = elements.map((e) => options.useInnerText ? e.innerText : elementText(/* @__PURE__ */ new Map(), e).full);
    const lengthShouldMatch = expression !== "to.contain.text.array";
    const matchesLength = received.length === options.expectedText.length || !lengthShouldMatch;
    if (!matchesLength)
      return { received, matches: false };
    const matches = this._matchSequentially(options.expectedText, received, (matcher, r) => matcher.matches(r));
    return { received, matches };
  }
  _matchSequentially(expectedText, received, matchFn) {
    const matchers = expectedText.map((e) => new ExpectedTextMatcher(e));
    let mIndex = 0;
    let rIndex = 0;
    while (mIndex < matchers.length && rIndex < received.length) {
      if (matchFn(matchers[mIndex], received[rIndex]))
        ++mIndex;
      ++rIndex;
    }
    return mIndex === matchers.length;
  }
};
function oneLine(s) {
  return s.replace(/\\n/g, "\\u21B5").replace(/\\t/g, "\\u21C6");
}
function createAttributeMatcher(part) {
  const { value, caseSensitive } = part;
  if (value instanceof RegExp) {
    return (s) => {
      value.lastIndex = 0;
      return !!s.match(value);
    };
  }
  if (caseSensitive)
    return (s) => s === value;
  const lowerCaseValue = value.toLowerCase();
  return (s) => s.toLowerCase().includes(lowerCaseValue);
}
function cssUnquote(s) {
  s = s.substring(1, s.length - 1);
  if (!s.includes("\\\\"))
    return s;
  const r = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === "\\\\" && i + 1 < s.length)
      i++;
    r.push(s[i++]);
  }
  return r.join("");
}
function createTextMatcher(selector, internal) {
  if (selector[0] === "/" && selector.lastIndexOf("/") > 0) {
    const lastSlash = selector.lastIndexOf("/");
    const re = new RegExp(selector.substring(1, lastSlash), selector.substring(lastSlash + 1));
    const matcher = (elementText2) => {
      re.lastIndex = 0;
      return re.test(elementText2.full);
    };
    return { matcher, kind: "regex" };
  }
  const unquote = internal ? JSON.parse.bind(JSON) : cssUnquote;
  let strict = false;
  if (selector.length > 1 && selector[0] === '"' && selector[selector.length - 1] === '"') {
    selector = unquote(selector);
    strict = true;
  } else if (internal && selector.length > 1 && selector[0] === '"' && selector[selector.length - 2] === '"' && selector[selector.length - 1] === "i") {
    selector = unquote(selector.substring(0, selector.length - 1));
    strict = false;
  } else if (internal && selector.length > 1 && selector[0] === '"' && selector[selector.length - 2] === '"' && selector[selector.length - 1] === "s") {
    selector = unquote(selector.substring(0, selector.length - 1));
    strict = true;
  } else if (selector.length > 1 && selector[0] === "'" && selector[selector.length - 1] === "'") {
    selector = unquote(selector);
    strict = true;
  }
  selector = normalizeWhiteSpace(selector);
  if (strict) {
    if (internal)
      return { kind: "strict", matcher: (elementText2) => elementText2.normalized === selector };
    const strictTextNodeMatcher = (elementText2) => {
      if (!selector && !elementText2.immediate.length)
        return true;
      return elementText2.immediate.some((s) => normalizeWhiteSpace(s) === selector);
    };
    return { matcher: strictTextNodeMatcher, kind: "strict" };
  }
  selector = selector.toLowerCase();
  return { kind: "lax", matcher: (elementText2) => elementText2.normalized.toLowerCase().includes(selector) };
}
var ExpectedTextMatcher = class {
  constructor(expected) {
    this._normalizeWhiteSpace = expected.normalizeWhiteSpace;
    this._ignoreCase = expected.ignoreCase;
    this._string = expected.matchSubstring ? void 0 : this.normalize(expected.string);
    this._substring = expected.matchSubstring ? this.normalize(expected.string) : void 0;
    if (expected.regexSource) {
      const flags = new Set((expected.regexFlags || "").split(""));
      if (expected.ignoreCase === false)
        flags.delete("i");
      if (expected.ignoreCase === true)
        flags.add("i");
      this._regex = new RegExp(expected.regexSource, [...flags].join(""));
    }
  }
  matches(text) {
    if (!this._regex)
      text = this.normalize(text);
    if (this._string !== void 0)
      return text === this._string;
    if (this._substring !== void 0)
      return text.includes(this._substring);
    if (this._regex) {
      this._regex.lastIndex = 0;
      return !!this._regex.test(text);
    }
    return false;
  }
  matchesClassList(injectedScript, classList, partial) {
    if (partial) {
      if (this._regex)
        throw injectedScript.createStacklessError("Partial matching does not support regular expressions. Please provide a string value.");
      return this._string.split(/\\s+/g).filter(Boolean).every((className) => classList.contains(className));
    }
    return this.matches(classList.toString());
  }
  normalize(s) {
    if (!s)
      return s;
    if (this._normalizeWhiteSpace)
      s = normalizeWhiteSpace(s);
    if (this._ignoreCase)
      s = s.toLocaleLowerCase();
    return s;
  }
};
function deepEquals(a, b) {
  if (a === b)
    return true;
  if (a && b && typeof a === "object" && typeof b === "object") {
    if (a.constructor !== b.constructor)
      return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length)
        return false;
      for (let i = 0; i < a.length; ++i) {
        if (!deepEquals(a[i], b[i]))
          return false;
      }
      return true;
    }
    if (a instanceof RegExp)
      return a.source === b.source && a.flags === b.flags;
    if (a.valueOf !== Object.prototype.valueOf)
      return a.valueOf() === b.valueOf();
    if (a.toString !== Object.prototype.toString)
      return a.toString() === b.toString();
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length)
      return false;
    for (let i = 0; i < keys.length; ++i) {
      if (!b.hasOwnProperty(keys[i]))
        return false;
    }
    for (const key of keys) {
      if (!deepEquals(a[key], b[key]))
        return false;
    }
    return true;
  }
  if (typeof a === "number" && typeof b === "number")
    return isNaN(a) && isNaN(b);
  return false;
}
`,Mr=`_${(0,m.randomBytes)(12).toString("hex")}`,Nr=`if (typeof window[name] !== "function") { const make = function () { const module = {}; ${jr}
lastRef = Math.floor(Math.random() * 90_000);
return new (module.exports.InjectedScript())(window, ${JSON.stringify(kr)}); }; Object.defineProperty(window, name, { value: (${Ar})(make()), configurable: true }); }`;function Pr(e,n=!1,r=!1){let i=r?`const said = await run(q); try { return JSON.stringify({ ...JSON.parse(said), at: (${t.wV})(window.__hearthElementMap[q.ref].deref()) }); } catch (e) { return said; }`:"return await run(q);";return`const q = ${JSON.stringify(e)};
(async () => { if (q.anySize !== true && (innerWidth === 0 || innerHeight === 0)) return JSON.stringify({ pw: 1, needsLayout: true }); const name = ${JSON.stringify(Mr)}; ${n?Nr:""} const run = window[name]; if (typeof run !== "function") return JSON.stringify({ pw: 1, needsInstall: true }); ${i} })()`}u.t(e=>`{${Pr({op:"ref",what:"locator.ref",selector:`aria-ref=${e}`,arg:{states:[],pointer:!1,asShown:!0},timeout:500,anySize:!0})}}`);function Fr(e,n=!1){let{target:r}=e,i=JSON.stringify(Mr),a=cn(e,r.kind==="page"||r.kind==="look"?"":r.kind==="ref"?`((window.__hearthElementMap || {})[${JSON.stringify(r.ref)}] || { deref() {} }).deref(), `:`window[${i}].all(${JSON.stringify(r.selector)}), `),[o,s,c]=n?["__w(); ",", at: __w.end()",` finally { __w.end(); } function __w() { let at; const saw = (e) => { try { if (!e.isTrusted && !at) at = (${t.wV})(e.composedPath()[0]); } catch (e) {} }; try { addEventListener("click", saw, true); } catch (e) {} __w.end = () => { try { removeEventListener("click", saw, true); } catch (e) {} return at; }; }`]:["","",""];return`const q = {"op":"${r.kind==="look"?"waitForFunction":"evaluate"}"};
(async () => { const origin = window.location.origin; ${o}try { const value = ${a}; const out = JSON.stringify({ pw: 1, ok: true, origin, value: value === undefined ? null : value${s} }); return out === undefined ? JSON.stringify({ pw: 1, ok: true, origin, value: null }) : out; } catch (e) { return JSON.stringify({ pw: 1, ok: false, origin, name: String((e && e.name) || "Error"), message: String((e && e.message) || e) }); }${c} })()`}var Ir=new Map([["computer","tab"],["find","page.getByText()"],["get_page_text",'page.locator("body").innerText()'],["navigate","page.goto(url)"],["read_console_messages","page.consoleMessages()"],["read_page","page.ariaSnapshot()"],["tabs_close","browser.tabs.close(id)"],["tabs_context","browser.tabs.list()"],["tabs_create","browser.tabs.create(url)"]]);function Lr(e){return e.replaceAll(t.fFt,"page.setViewportSize(null)").replaceAll(t.oFt,"Other calls, such as tab.screenshot() and page.keyboard, work here.").replace(/`[a-z_]+`|\b[a-z]+(?:_[a-z]+)+\b/g,e=>Ir.get(e.replaceAll("`",""))??e)}function Rr(e,t){return Lr(zr(e,t))}function zr(e,n){if(n==="Not done: this script's approval does not cover this page. Call request_access, then send only the steps left. If this comes again, the page embeds a site that asks each time: tell the person.")return n;let r=n.includes("ask the user to bring Hearth's window to the front")?` If this repeats, ${t.UB}.`:"";switch(e){case"needs_request_access":return`${/ to use ((?:https?:\/\/)?(?:[a-z0-9._-]+|\[[0-9a-f:.]+\])(?::\d+)?) yet\./i.exec(n)?.[1]??"This site"} isn't allowed yet. Use the request_access tool for it, then send only the steps that have not run: what was already clicked or typed took effect.`;case"needs_screenshot":return"Nothing was sent: you have not been shown this tab as it is now (it loaded a different site or changed size, or its last picture was left out of a result). Take tab.screenshot(), check the position in it, then try again. An all-grey picture does not count: then use locator.click(), which needs no picture.";case"coordinate_out_of_bounds":return"That position is outside the page's view. tab.click, hover, drag, scroll and zoom take pixels of a tab.screenshot() of the whole view taken without scale, from its top left corner; that call resolves to its width and height.";case"pane_not_open":return`The built-in browser isn't open. Open it with browser.tabs.create("https://..."); if that is refused the same way, this call can no longer open it, so run the rest in a new browser_repl call.`;case"browser_disabled":case"not_available_here":return"The built-in browser isn't available in this session.";case"pane_state_reset":return"The built-in browser was reset while this ran. Look at the page again, then retry.";case"tab_gone":return"That tab has been closed, or has no page yet. See what is open with browser.tabs.list().";case"no_page_in_tab":return"This tab has no web page to act on: its last load failed, or it is blank or shows a local file or generated content. The request_access tool will not help here. Load a page with tab.page.goto(url).";case"ref_stale":return n.includes("is disabled, so no click was sent.")?`The element ${t.uFt}`:n.includes("which would take the click, so none was sent.")?`The element is covered by another one, ${t.lFt}`:"The element is gone from the page, or is hidden or off screen where a click cannot reach it. Find it again, or open what shows it first.";case"page_loading":return"The page was loading. Wait with page.waitForLoadState(), look at the page, then try again.";case"cdp_timeout":{if(/^[\w ]+ failed/.test(n))return n;let e=n.includes("The script was not sent to the page")||n.includes("Nothing was sent to the page")||n.includes("before the script was sent"),t=!e&&/^javascript_tool\b|already been sent to the page/.test(n);return`The browser did not answer in time. ${e?"Nothing was sent to the page, so it is safe to try again. ":t?"What was sent may still take effect, and a button or key may be left down, so look at the page before you repeat it. ":""}The page may be stuck or not being drawn${t?", or your own page code did not finish":""}.${r} ${ae}`}case"capture_timeout":case"capture_failed":case"empty_capture":return/^(screenshot|zoom)\b/.test(n)?`The picture could not be taken: the page may be loading, or not being drawn. Read it with page.ariaSnapshot().${r}`:n;default:return n}}function Br(e){let r=(n,r)=>{let i=t.GW(e.context.sessionId,void 0);return i===void 0?Promise.resolve():s.s(i,e.context.sessionId,n,r)},i=new Map,a=r=>{let a=e.def.tools.find(e=>e.name===r);return a!==void 0&&!i.has(r)&&i.set(r,t.jKn(n.ot(a.inputSchema))),i.get(r)},c=async()=>{let n=e.context.sessionId;if(n===void 0||e.context.hasBrowserPane!==!0||!t.TLt())return;let[r,i]=await Promise.all([Promise.resolve().then(()=>require("./index.chunk-emuwrh3u.js")).then(e=>e.RN),Promise.resolve().then(()=>require("./index.chunk-emuwrh3u.js")).then(e=>e.QPt)]),a=i.getSessionPreviewId(n);return{shown:()=>r.isSessionPaneShown(a),ask:e=>r.requestSessionPaneVisibility(a,e),activity:e=>r.previewTabActivity(a,e??r.getActivePreviewTabId(a))}};return{settle:r,activity:async e=>null,waitsForPerson:()=>(t.jVt.getStore()?.waits??0)>0,whyNotAct:()=>t.jVt.getStore()?.messageWaits?.()?"the user had sent a message, so this step and the rest did not run. Go on with what is left, unless that message says otherwise.":void 0,paneShown:async()=>(await c())?.shown(),showPane:async e=>{let t=await c();return t===void 0?void 0:o.f(e,t.ask,t.shown)},siteCheck:async n=>{let r=e.context.sessionId;if(r===void 0||e.context.hasBrowserPane!==!0||!t.TLt())return"undecided";let[i,a,o,s]=await Promise.all([Promise.resolve().then(()=>require("./index.chunk-emuwrh3u.js")).then(e=>e.pAt),Promise.resolve().then(()=>require("./index.chunk-emuwrh3u.js")).then(e=>e.RN),Promise.resolve().then(()=>require("./index.chunk-emuwrh3u.js")).then(e=>e.QPt),Promise.resolve().then(()=>require("./index.chunk-emuwrh3u.js")).then(e=>e.ULt)]),c=o.getSessionPreviewId(r);await s.loadPreviewManagedPolicy();let l=a.isCoworkGoverned(c);return l&&s.isExternalNavigationDisabledByManagedPolicy()?"blocked":t.kIt("read",()=>i.peekPreviewOriginPermission(n,{serverId:c,cowork:l}))},tabTitles:async()=>{let n={},r=e.context.sessionId;if(r===void 0)return n;let[{allPreviewTabSummaries:i,getModelFacingPageForTab:a},o,{lockedTabReadRefusal:s}]=await Promise.all([Promise.resolve().then(()=>require("./index.chunk-emuwrh3u.js")).then(e=>e.RN),Promise.resolve().then(()=>require("./index.chunk-emuwrh3u.js")).then(e=>e.QPt),Promise.resolve().then(()=>require("./index.chunk-emuwrh3u.js")).then(e=>e.LH)]),c=o.getSessionPreviewId(r);return t.uG(c)===null&&await Promise.all(i(c).map(async e=>{await s(c,e.tabId)===null&&t.uG(c)===null&&t.pG(c,e.tabId)===null&&(n[e.tabId]=t.LFt(a(c,e.tabId)?.title))})),n},call:async(n,i,o,s)=>{if(e.context.hasBrowserPane!==!0||!t.TLt())return W("The built-in browser is not available in this session.","browser_disabled");let c=a(n)?.safeParse(i);if(c!==void 0&&!c.success){let[e]=c.error.issues;return W(`${n}: ${e===void 0?"the arguments are not as declared":`${e.path.join(".")}: ${e.message}`}`,"input_invalid")}let l=c===void 0?i:c.data,u=()=>e.def.handleToolCall(n,l,e.context,e.vmPathContext());return be(n,l,()=>t.mK({...o,fromScript:!0},u),r,s)}}}async function Vr(e,t){let n=Date.now()+2e3,r=e?{}:{tab:null},i=()=>new Promise(e=>setTimeout(e,10)),a=e?.then(e=>r.tab=e,()=>r.tab=null);for(await Promise.race([a,i()]);r.tab!==null&&!r.tab?.recording()&&Date.now()<n&&!t();)await i()}function Hr(e){if(typeof e!="string")return;let n=e.trim(),r=t.UPt(n);return t.qNt(n)!==null||"error"in r?void 0:r.url}function Ur(e,n){return e==="page_access_denied"?c.rt(n,!0):e==="needs_site_attestation"?t.xjt(n,"load"):` to use ${t.Gkt(n)??""} yet.`}function Wr(e){return{log:t.lVn,isMac:!1,hasMiddleButton:!1,plainWords:Rr,noteWords:e=>Lr(e.replace(t.aFt,"page.goto or browser.tabs.create")),normalizeOrigin:t.sAt,requestScript:Pr,evaluateScript:Fr,pointerFollowsScript:t.JG,helperUnderLock:t.NCt,sparesCodeForm:t.RCt,newTabs:{siteOf:Hr,refusalOf:Ur},noteAddressAwaited:t.wB,closingNotes:()=>[...t.AB(),...t.bjt()],addedLaterChars:2*t.xdn.length,tabOpened:(t,n)=>Vr(e.activity?.(t),n),pauses:void 0}}function Gr(e,t,n){return Dr(e,_t(),t,n)}function Kr(e){let{keeper:n}=e,r=Or({...e,platform:Wr(e.driver),state:e.state??t.g2t,takesOwnShots:()=>e.takesOwnShots===!0&&t.h2t()});return function(i,a){let o=e.stops?.(),s={...typeof i.description=="string"&&{reason:t.mBn(i.description,200)},approvedBy:e.approvedBy?.()??[],stopped:()=>a?.aborted===!0||e.isAborted?.()===!0||e.stops?.()!==o},c=()=>t.vjt(t.Cjt(t.gjt(i.attestation)?String(i.code):""),()=>r(i,a));return t.kB(String(i.code),()=>{let e=Promise.withResolvers();return t.MVt(e.promise),n.inTurn(()=>(e.resolve(),t.gLt(s,c)))},e=>s.stopped()||e._meta?.errorClass==="script_timeout")}}var qr=3e3,$=new Map,Jr=new Set,Yr=new Map,Xr="The app had closed this session's sandbox, so what scripts had declared was cleared.",Zr="Not run: the app's connection closed before this script started. Run it again.";function Qr(e){let t=$.get(e);return t===void 0&&(t=Gr(ct,void 0,()=>bt()),Jr.delete(e)&&t.dispose(Xr),$.set(e,t)),t}var $r={has:e=>$.has(e),end:e=>{let t=$.get(e);t!==void 0&&(t.dispose(),$.delete(e),Jr.add(e))},endInUse:()=>{for(let[{keptStateKey:e},t]of Yr)$.get(e)===t&&$r.end(e)},endAll:()=>{for(let e of $.values())e.dispose();$.clear(),Jr.clear()}},ei=`The pictures were left out of this result: together they were too large for the device bridge even after recompression. Take fewer, or smaller ones: tab.screenshot({ scale: 0.5 }).
`,ti=!1,ni=/^Open(?:ed|ing) .*\(tabId ([^\s)]+)\)/,ri="browser_repl is not available in this chat now, and further calls of it will also be refused. The person's computer is re-announcing its tools, listing the individual browser tools in place of browser_repl, which can take a few minutes to reach this chat; if they have not been listed after that, the built-in browser is unavailable here.",ii="A browser_repl call a minute or more from now may run; if it is refused again, the built-in browser is unavailable here for now.",ai="if it keeps saying this, the app on the person's computer cannot load its settings, and the built-in browser is unavailable here until it can.",oi=new Map;function si(e){return e==="request_access"||e==="file_upload"||a.v(e)}function ci(e){return typeof e.handleToolCall=="function"}var li=2e3,ui;async function di(){let e,n="its library did not load";try{if(e=await ct({functionNames:[A],stubs:{},stepTimeoutMs:()=>li,isAborted:()=>!1}),(await e.run(L(_t()))).state==="done")return!0}catch(e){n=e instanceof G?e.message:"unexpected error"}finally{e?.dispose()}return t.lVn.warn("[pane-alt-tool] the script runner did not start on this computer (%s); serving the individual browser tools instead of %s until the app restarts",n,t.WK),!1}a.S(t.WK),exports.BRIDGE_CLIENT_PLUGIN_HOOKS=l.BRIDGE_CLIENT_PLUGIN_HOOKS,exports.OVERSIZED_PICTURES_STEER=ei,exports.administratorRuleVerdict=l.administratorRuleVerdict,exports.administratorRulesNameBrowserTools=l.administratorRulesNameBrowserTools,exports.applyPaneAltTool=async function(e,n={}){let r=e.find(e=>e.serverName===t.Sdn);if(r===void 0||!ci(r))return t.lVn.warn("[browser-repl] no built-in browser server to host the tool on; serving the normal tools"),e.map(e=>e===r?{...e,paneToolMode:"fallback_no_server"}:e);let i=r.tools.map(e=>e.name).filter(e=>!si(e)),o=t.p2t(),s=t.gdn()?.pressHold,c=!1,u={serverName:r.serverName,paneToolMode:"repl",...r.instructions!==void 0&&{instructions:r.instructions},tools:[{...le("local",o),alwaysLoad:r.tools.every(e=>e.alwaysLoad===!0)},...r.tools.filter(e=>si(e.name)).map(e=>({...e,...e.name==="request_access"&&{inputSchema:t.JIt},...e.name==="file_upload"&&a.a,...e.name===s?.toolDef.name&&s.besideScript}))],isEnabled:r.isEnabled,disposeSession:(e,t)=>{c=!0;try{r.disposeSession?.(e)}finally{try{t!==!0&&oi.get(e)?.dispose()}finally{t!==!0&&oi.delete(e),d.t(e)}}},createToolHandler:e=>{let a=oi.get(e.sessionId)??Gr(n.createSession??ct,void 0,()=>bt(e.getSpSectionPrompts?.()));oi.set(e.sessionId,a);let s={current:void 0},u=()=>e.hostLoopMode===!0&&e.cliUntrustedOrViaLauncher?.()===!1,f=Kr({driver:Br({def:r,context:e,vmPathContext:()=>s.current}),limits:R,keeper:a,descriptionRequired:o,isAborted:()=>c||e.isAborted?.()===!0,onTurnedOff:()=>d.t(e.sessionId),takesOwnShots:!0,approvedBy:()=>u()?["action","load"]:[],stops:()=>e.deliberateStops?.()});return async(n,o,c,p,m,h)=>{if(n==="browser_repl"){let t=await l.scriptRefusedByAdministratorRules(i,!1,()=>"The individual browser tools return in a new session.",e.sessionId);return t===void 0?(s.current=p,f(o,h)):(t.ruleRead&&(d.t(e.sessionId),await a.inTurn(()=>Promise.resolve(a.dispose()))),t.result)}if(si(n)){let e=await r.handleToolCall(n,o,c,p,m,h);return n==="request_access"&&e.isError!==!0&&u()?{...e,content:[...e.content,t.KIt]}:e}return Promise.resolve(t.rkt(`Unknown tool: ${n}`))}}};return e.map(e=>e===r?u:e)},exports.bridgeAltTool=function(e,n){let r={toolName:t.WK,scriptArg:"code",refusals:{timeUp:"Not done: this tool call's time is up. Run the remaining steps in a new call.",notCallable:e=>`${e} cannot be called from a script.`,noPaneOpen:"Not run, and it will not run later by itself: this call needed the person's review, and while no page is open in the built-in browser for this session such a call is refused without being shown to them. Do not retry yet, and do not call request_access for this: it does not open the browser. Ask the person to open any page in the built-in browser and to tell you when it is open, then run the script again; they may then be asked to approve it.",mayNotOpenPane:"Not done: the built-in browser is not open, and this call may no longer open it. Run the remaining steps in a new browser_repl call.",approvalUsed:ie,firstPageNotLoaded:"The built-in browser opened, but the page has not loaded: it may be slow, unreachable or a download. Before you open it again, look at the tab with let tab = await browser.tabs.getActive().",stillRunning:`The call's time ran out while this step was still running. It may yet take effect, so look at the page before you repeat it. ${ae}`},run:async(r,i)=>{let a=Qr(i.keptStateKey),s=!1;i.appliesServedPlugins&&l.countServedPluginsFromNowOn();let c=await l.scriptRefusedByAdministratorRules(e,!0,()=>(s=t.c4t(),s?ri:ii));if(c!==void 0){let e=$.get(i.keptStateKey);return c.ruleRead&&e!==void 0&&await e.inTurn(()=>Promise.resolve(e.dispose())),s&&n?.(),c.result}return Kr({driver:{settle:(e,t)=>i.settle(e,t),activity:async e=>null,paneShown:()=>Promise.resolve(i.paneShown()),showPane:e=>o.f(e,e=>i.requestPaneShown(e),()=>i.paneShown()),siteCheck:e=>i.siteCheck(e),call:(e,n,r,a)=>be(e,n,async()=>{let a=await t.mK({...r,fromScript:!0,...r!==void 0&&i.imageMaxPx!==void 0&&{imageMaxPx:i.imageMaxPx}},()=>i.call(e,n));if(a.isError===!0||e!=="navigate")return a;let o=ge(a),s=ni.exec(o)?.[1];return s===void 0?a:t.skt(`${JSON.stringify({tabId:s,navOk:!0},null,2)}\n${o}`)},(e,t)=>i.settle(e,t),a)},keeper:a,limits:re,asSent:t.wdn,takesOwnShots:!0,approvedBy:()=>["action"],isAborted:()=>i.isAborted(),keeperGivenUp:()=>$.get(i.keptStateKey)!==a,endBy:i.deadlineAt-qr,whenTheOthersReturn:t.c4t()?ri:ii,ifStillUnreadable:ai,descriptionRequired:ti&&t.p2t()})(r,i.signal)}};return{...r,run:(e,n)=>t.ZI()?Promise.resolve(t.rkt(Zr)):(Yr.set(n,Qr(n.keptStateKey)),r.run(e,n).finally(()=>Yr.delete(n)))}},exports.bridgeToolDef=function(e){return ti=t.p2t(),le("bridge",ti,e)},exports.keptSandboxes=$r,exports.noteAdministratorPluginHooks=l.noteAdministratorPluginHooks,exports.runnerStarts=function(){return ui??=di()};
//# sourceMappingURL=index.chunk-k3kmz9d4.js.map
}).apply(this,arguments);