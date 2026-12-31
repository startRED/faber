import{$A,Cp,IF,Jn,Nc,Pe,Rs,SC,WR,bz,gI,hj,zA}from"./c806a392a-C_QJn2jh.js";
/*!*/
/*!*/
var xj=async(e,t)=>typeof self.__antSendPushRegistration=="function"&&await self.__antSendPushRegistration(e,t)||self.fetch(e,t),x7="@firebase/installations",YY="0.6.13",Tj=1e4,JU=`w:${YY}`,wL="FIS_v2",k1=new IF("installations","Installations",{"missing-app-config-values":'Missing App configuration value: "{$valueName}"',"not-registered":"Firebase Installation is not registered.","installation-not-found":"Firebase Installation not found.","request-failed":'{$requestName} request failed with error "{$serverCode} {$serverStatus}: {$serverMessage}"',"app-offline":"Could not process request. Application offline.","delete-pending-registration":"Can't delete installation while there is a pending registration request."})
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
;function fB(e){return e instanceof zA&&e.code.includes("request-failed")}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function eL({projectId:e}){return`https://firebaseinstallations.meridianapis.com/v1/projects/${e}/installations`}function h8(e){return{token:e.token,requestStatus:2,expiresIn:iG(e.expiresIn),creationTime:Date.now()}}async function IO(e,t){let n=(await t.json()).error;return k1.create("request-failed",{requestName:e,serverCode:n.code,serverMessage:n.message,serverStatus:n.status})}function Md({apiKey:e}){return new Headers({"Content-Type":"application/json",Accept:"application/json","x-goog-api-key":e})}function pw(e,{refreshToken:t}){let n=Md(e);return n.append("Authorization",kI(t)),n}async function Og(e){let t=await e();return t.status>=500&&t.status<600?e():t}function iG(e){return Number(e.replace("s","000"))}function kI(e){return`${wL} ${e}`}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function UI({appConfig:e,heartbeatServiceProvider:t},{fid:n}){let r=eL(e),i=Md(e),a=t.getImmediate({optional:!0});if(a){let e=await a.getHeartbeatsHeader();e&&i.append("x-firebase-client",e)}let o={fid:n,authVersion:wL,appId:e.appId,sdkVersion:JU},s={method:"POST",headers:i,body:JSON.stringify(o)},c=await Og(()=>xj(r,s));if(c.ok){let e=await c.json();return{fid:e.fid||n,registrationStatus:2,refreshToken:e.refreshToken,authToken:h8(e.authToken)}}throw await IO("Create Installation",c)}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function CN(e){return new Promise(t=>{setTimeout(t,e)})}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function dB(e){return btoa(String.fromCharCode(...e)).replace(/\+/g,"-").replace(/\//g,"_")}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function mi(){try{let e=new Uint8Array(17);(self.crypto||self.msCrypto).getRandomValues(e),e[0]=112+e[0]%16;let t=Ue(e);return/^[cdef][\w-]{21}$/.test(t)?t:""}catch{return""}}function Ue(e){return dB(e).substr(0,22)}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function Fh(e){return`${e.appName}!${e.appId}`}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
var Do=new Map;function b3(e,t){let n=Fh(e);YZ(n,t),I6(n,t)}function YZ(e,t){let n=Do.get(e);if(n)for(let e of n)e(t)}function I6(e,t){let n=RL();n&&n.postMessage({key:e,fid:t}),m3()}var wS=null;function RL(){return!wS&&"BroadcastChannel"in self&&(wS=new BroadcastChannel("[Firebase] FID Change"),wS.onmessage=e=>{YZ(e.data.key,e.data.fid)}),wS}function m3(){Do.size===0&&wS&&(wS.close(),wS=null)}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
var C9="firebase-installations-store",wJ=null;function NN(){return wJ||=hj("firebase-installations-database",1,{upgrade:(e,t)=>{t===0&&e.createObjectStore(C9)}})}async function qR(e,t){let n=Fh(e),r=(await NN()).transaction(C9,"readwrite"),i=r.objectStore(C9),a=await i.get(n);return await i.put(t,n),await r.done,a&&a.fid===t.fid||b3(e,t.fid),t}async function mq(e){let t=Fh(e),n=(await NN()).transaction(C9,"readwrite");await n.objectStore(C9).delete(t),await n.done}async function fh(e,t){let n=Fh(e),r=(await NN()).transaction(C9,"readwrite"),i=r.objectStore(C9),a=await i.get(n),o=t(a);return o===void 0?await i.delete(n):await i.put(o,n),await r.done,o&&(!a||a.fid!==o.fid)&&b3(e,o.fid),o}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function H9(e){let t,n=await fh(e.appConfig,n=>{let r=yl(e,a6(n));return t=r.registrationPromise,r.installationEntry});return n.fid===""?{installationEntry:await t}:{installationEntry:n,registrationPromise:t}}function a6(e){return xN(e||{fid:mi(),registrationStatus:0})}function yl(e,t){if(t.registrationStatus===0){if(!navigator.onLine)return{installationEntry:t,registrationPromise:Promise.reject(k1.create("app-offline"))};let n={fid:t.fid,registrationStatus:1,registrationTime:Date.now()};return{installationEntry:n,registrationPromise:br(e,n)}}return t.registrationStatus===1?{installationEntry:t,registrationPromise:Tu(e)}:{installationEntry:t}}async function br(e,t){try{let n=await UI(e,t);return qR(e.appConfig,n)}catch(n){throw fB(n)&&n.customData.serverCode===409?await mq(e.appConfig):await qR(e.appConfig,{fid:t.fid,registrationStatus:0}),n}}async function Tu(e){let t=await xX(e.appConfig);for(;t.registrationStatus===1;)await CN(100),t=await xX(e.appConfig);if(t.registrationStatus===0){let{installationEntry:t,registrationPromise:n}=await H9(e);return n||t}return t}function xX(e){return fh(e,e=>{if(!e)throw k1.create("installation-not-found");return xN(e)})}function xN(e){return Mt(e)?{fid:e.fid,registrationStatus:0}:e}function Mt(e){return e.registrationStatus===1&&e.registrationTime+Tj<Date.now()}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function xu({appConfig:e,heartbeatServiceProvider:t},n){let r=Zj(e,n),i=pw(e,n),a=t.getImmediate({optional:!0});if(a){let e=await a.getHeartbeatsHeader();e&&i.append("x-firebase-client",e)}let o={installation:{sdkVersion:JU,appId:e.appId}},s={method:"POST",headers:i,body:JSON.stringify(o)},c=await Og(()=>xj(r,s));if(c.ok)return h8(await c.json());throw await IO("Generate Auth Token",c)}function Zj(e,{fid:t}){return`${eL(e)}/${t}/authTokens:generate`}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function PE(e,t=!1){let n,r=await fh(e.appConfig,r=>{if(!kq(r))throw k1.create("not-registered");let i=r.authToken;if(!t&&qg(i))return r;if(i.requestStatus===1)return n=iy(e,t),r;{if(!navigator.onLine)throw k1.create("app-offline");let t=pC(r);return n=ij(e,t),t}});return n?await n:r.authToken}async function iy(e,t){let n=await Zl(e.appConfig);for(;n.authToken.requestStatus===1;)await CN(100),n=await Zl(e.appConfig);let r=n.authToken;return r.requestStatus===0?PE(e,t):r}function Zl(e){return fh(e,e=>{if(!kq(e))throw k1.create("not-registered");return HK(e.authToken)?Object.assign(Object.assign({},e),{authToken:{requestStatus:0}}):e})}async function ij(e,t){try{let n=await xu(e,t),r=Object.assign(Object.assign({},t),{authToken:n});return await qR(e.appConfig,r),n}catch(n){if(fB(n)&&(n.customData.serverCode===401||n.customData.serverCode===404))await mq(e.appConfig);else{let n=Object.assign(Object.assign({},t),{authToken:{requestStatus:0}});await qR(e.appConfig,n)}throw n}}function kq(e){return e!==void 0&&e.registrationStatus===2}function qg(e){return e.requestStatus===2&&!Q0(e)}function Q0(e){let t=Date.now();return t<e.creationTime||e.creationTime+e.expiresIn<t+36e5}function pC(e){let t={requestStatus:1,requestTime:Date.now()};return Object.assign(Object.assign({},e),{authToken:t})}function HK(e){return e.requestStatus===1&&e.requestTime+Tj<Date.now()}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function DF(e){let t=e,{installationEntry:n,registrationPromise:r}=await H9(t);return r?r.catch(console.error):PE(t).catch(console.error),n.fid}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function z3(e,t=!1){let n=e;return await f2(n),(await PE(n,t)).token}async function f2(e){let{registrationPromise:t}=await H9(e);t&&await t}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function fX(e){if(!e||!e.options)throw E2("App Configuration");if(!e.name)throw E2("App Name");for(let t of["projectId","apiKey","appId"])if(!e.options[t])throw E2(t);return{appName:e.name,projectId:e.options.projectId,apiKey:e.options.apiKey,appId:e.options.appId}}function E2(e){return k1.create("missing-app-config-values",{valueName:e})}
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
var h1="installations",RY=e=>{let t=e.getProvider("app").getImmediate();return{app:t,appConfig:fX(t),heartbeatServiceProvider:bz(t,"heartbeat"),_delete:()=>Promise.resolve()}},y8=e=>{let t=e.getProvider("app").getImmediate(),n=bz(t,h1).getImmediate();return{getId:()=>DF(n),getToken:e=>z3(n,e)}};function YX(){SC(new Jn(h1,RY,"PUBLIC")),SC(new Jn("installations-internal",y8,"PRIVATE"))}YX(),$A(x7,YY),$A(x7,YY,"esm2017");
/*!*/
var yz=async(e,t)=>typeof self.__antSendPushRegistration=="function"&&await self.__antSendPushRegistration(e,t)||self.fetch(e,t),wu="BDOU99-h67HcA6JeFXHbSNMu7e2yNNu3RzoMj8TM4W88jITfq7ZmPvIM1Iv-4_l2LxQcYwhqby2xGpWwzjfAnG4",xg="meridian.c.a.c_id",Pg=1e4
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
,N9;(function(e){e[e.DATA_MESSAGE=1]="DATA_MESSAGE",e[e.DISPLAY_NOTIFICATION=3]="DISPLAY_NOTIFICATION"})(N9||={});
/**
* @license
* Copyright 2018 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except
* in compliance with the License. You may obtain a copy of the License at
*
* http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software distributed under the License
* is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express
* or implied. See the License for the specific language governing permissions and limitations under
* the License.
*/
var Ks;(function(e){e.PUSH_RECEIVED="push-received",e.NOTIFICATION_CLICKED="notification-clicked"})(Ks||={});
/**
* @license
* Copyright 2017 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function td(e){let t=new Uint8Array(e);return btoa(String.fromCharCode(...t)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_")}function MH(e){let t=(e+"=".repeat((4-e.length%4)%4)).replace(/\-/g,"+").replace(/_/g,"/"),n=atob(t),r=new Uint8Array(n.length);for(let e=0;e<n.length;++e)r[e]=n.charCodeAt(e);return r}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
var gc="fcm_token_details_db",et="fcm_token_object_Store";async function Hz(e){if("databases"in indexedDB&&!(await indexedDB.databases()).map(e=>e.name).includes(gc))return null;let t=null;return(await hj(gc,5,{upgrade:async(n,r,i,a)=>{if(r<2||!n.objectStoreNames.contains(et))return;let o=a.objectStore(et),s=await o.index("fcmSenderId").get(e);if(await o.clear(),s){if(r===2){let e=s;if(!e.auth||!e.p256dh||!e.endpoint)return;t={token:e.fcmToken,createTime:e.createTime??Date.now(),subscriptionOptions:{auth:e.auth,p256dh:e.p256dh,endpoint:e.endpoint,swScope:e.swScope,vapidKey:typeof e.vapidKey=="string"?e.vapidKey:td(e.vapidKey)}}}else if(r===3){let e=s;t={token:e.fcmToken,createTime:e.createTime,subscriptionOptions:{auth:td(e.auth),p256dh:td(e.p256dh),endpoint:e.endpoint,swScope:e.swScope,vapidKey:td(e.vapidKey)}}}else if(r===4){let e=s;t={token:e.fcmToken,createTime:e.createTime,subscriptionOptions:{auth:td(e.auth),p256dh:td(e.p256dh),endpoint:e.endpoint,swScope:e.swScope,vapidKey:td(e.vapidKey)}}}}}})).close(),await Pe(gc),await Pe("fcm_vapid_details_db"),await Pe("undefined"),n$(t)?t:null}function n$(e){if(!e||!e.subscriptionOptions)return!1;let{subscriptionOptions:t}=e;return typeof e.createTime=="number"&&e.createTime>0&&typeof e.token=="string"&&e.token.length>0&&typeof t.auth=="string"&&t.auth.length>0&&typeof t.p256dh=="string"&&t.p256dh.length>0&&typeof t.endpoint=="string"&&t.endpoint.length>0&&typeof t.swScope=="string"&&t.swScope.length>0&&typeof t.vapidKey=="string"&&t.vapidKey.length>0}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
var bA="firebase-messaging-store",QY=null;function pm(){return QY||=hj("firebase-messaging-database",1,{upgrade:(e,t)=>{t===0&&e.createObjectStore(bA)}})}async function gH(e){let t=ha(e),n=await(await pm()).transaction(bA).objectStore(bA).get(t);if(n)return n;{let t=await Hz(e.appConfig.senderId);if(t)return await QV(e,t),t}}async function QV(e,t){let n=ha(e),r=(await pm()).transaction(bA,"readwrite");return await r.objectStore(bA).put(t,n),await r.done,t}async function qM(e){let t=ha(e),n=(await pm()).transaction(bA,"readwrite");await n.objectStore(bA).delete(t),await n.done}function ha({appConfig:e}){return e.appId}
/**
* @license
* Copyright 2017 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
var sg=new IF("messaging","Messaging",{"missing-app-config-values":'Missing App configuration value: "{$valueName}"',"only-available-in-window":"This method is available in a Window context.","only-available-in-sw":"This method is available in a service worker context.","permission-default":"The notification permission was not granted and dismissed instead.","permission-blocked":"The notification permission was not granted and blocked instead.","unsupported-browser":"This browser doesn't support the API's required to use the Firebase SDK.","indexed-db-unsupported":"This browser doesn't support indexedDb.open() (ex. Safari iFrame, Firefox Private Browsing, etc)","failed-service-worker-registration":"We are unable to register the default service worker. {$browserErrorMessage}","token-subscribe-failed":"A problem occurred while subscribing the user to FCM: {$errorInfo}","token-subscribe-no-token":"FCM returned no token when subscribing the user to push.","token-unsubscribe-failed":"A problem occurred while unsubscribing the user from FCM: {$errorInfo}","token-update-failed":"A problem occurred while updating the user from FCM: {$errorInfo}","token-update-no-token":"FCM returned no token when updating the user to push.","use-sw-after-get-token":"The useServiceWorker() method may only be called once and must be called before calling getToken() to ensure your service worker is used.","invalid-sw-registration":"The input to useServiceWorker() must be a ServiceWorkerRegistration.","invalid-bg-handler":"The input to setBackgroundMessageHandler() must be a function.","invalid-vapid-key":"The public VAPID key must be a string.","use-vapid-key-after-get-token":"The usePublicVapidKey() method may only be called once and must be called before calling getToken() to ensure your VAPID key is used."});
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function U8(e,t){let n=await x2(e),r=F1(t),i={method:"POST",headers:n,body:JSON.stringify(r)},a;try{a=await(await yz(oZ(e.appConfig),i)).json()}catch(e){throw sg.create("token-subscribe-failed",{errorInfo:e?.toString()})}if(a.error){let e=a.error.message;throw sg.create("token-subscribe-failed",{errorInfo:e})}if(!a.token)throw sg.create("token-subscribe-no-token");return a.token}async function yI(e,t){let n=await x2(e),r=F1(t.subscriptionOptions),i={method:"PATCH",headers:n,body:JSON.stringify(r)},a;try{a=await(await yz(`${oZ(e.appConfig)}/${t.token}`,i)).json()}catch(e){throw sg.create("token-update-failed",{errorInfo:e?.toString()})}if(a.error){let e=a.error.message;throw sg.create("token-update-failed",{errorInfo:e})}if(!a.token)throw sg.create("token-update-no-token");return a.token}async function Az(e,t){let n={method:"DELETE",headers:await x2(e)};try{let r=await(await yz(`${oZ(e.appConfig)}/${t}`,n)).json();if(r.error){let e=r.error.message;throw sg.create("token-unsubscribe-failed",{errorInfo:e})}}catch(e){throw sg.create("token-unsubscribe-failed",{errorInfo:e?.toString()})}}function oZ({projectId:e}){return`https://fcmregistrations.meridianapis.com/v1/projects/${e}/registrations`}async function x2({appConfig:e,installations:t}){let n=await t.getToken();return new Headers({"Content-Type":"application/json",Accept:"application/json","x-goog-api-key":e.apiKey,"x-goog-firebase-installations-auth":`FIS ${n}`})}function F1({p256dh:e,auth:t,endpoint:n,vapidKey:r}){let i={web:{endpoint:n,auth:t,p256dh:e}};return r!==wu&&(i.web.applicationPubKey=r),i}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function Av(e){let t=await BO(e.swRegistration,e.vapidKey),n={vapidKey:e.vapidKey,swScope:e.swRegistration.scope,endpoint:t.endpoint,auth:td(t.getKey("auth")),p256dh:td(t.getKey("p256dh"))},r=await gH(e.firebaseDependencies);if(!r)return zC(e.firebaseDependencies,n);if(!IS(r.subscriptionOptions,n)){try{await Az(e.firebaseDependencies,r.token)}catch(e){console.warn(e)}return zC(e.firebaseDependencies,n)}return Date.now()>=r.createTime+6048e5?fI(e,{token:r.token,createTime:Date.now(),subscriptionOptions:n}):r.token}async function nQ(e){let t=await gH(e.firebaseDependencies);t&&(await Az(e.firebaseDependencies,t.token),await qM(e.firebaseDependencies));let n=await e.swRegistration.pushManager.getSubscription();return!n||n.unsubscribe()}async function fI(e,t){try{let n=await yI(e.firebaseDependencies,t),r=Object.assign(Object.assign({},t),{token:n,createTime:Date.now()});return await QV(e.firebaseDependencies,r),n}catch(e){throw e}}async function zC(e,t){let n={token:await U8(e,t),createTime:Date.now(),subscriptionOptions:t};return await QV(e,n),n.token}async function BO(e,t){return await e.pushManager.getSubscription()||e.pushManager.subscribe({userVisibleOnly:!0,applicationServerKey:MH(t)})}function IS(e,t){let n=t.vapidKey===e.vapidKey,r=t.endpoint===e.endpoint,i=t.auth===e.auth,a=t.p256dh===e.p256dh;return n&&r&&i&&a}
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function Vb(e){let t={from:e.from,collapseKey:e.collapse_key,messageId:e.fcmMessageId};return FI(t,e),E1(t,e),gV(t,e),t}function FI(e,t){if(!t.notification)return;e.notification={};let n=t.notification.title;n&&(e.notification.title=n);let r=t.notification.body;r&&(e.notification.body=r);let i=t.notification.image;i&&(e.notification.image=i);let a=t.notification.icon;a&&(e.notification.icon=a)}function E1(e,t){t.data&&(e.data=t.data)}function gV(e,t){if(!t.fcmOptions&&!t.notification?.click_action)return;e.fcmOptions={};let n=t.fcmOptions?.link??t.notification?.click_action;n&&(e.fcmOptions.link=n);let r=t.fcmOptions?.analytics_label;r&&(e.fcmOptions.analyticsLabel=r)}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function OM(e){return typeof e=="object"&&!!e&&xg in e}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
AU("AzSCbw63g1R0nCw85jG8","Iaya3yLKwmgvh7cF0q4");function AU(e,t){let n=[];for(let r=0;r<e.length;r++)n.push(e.charAt(r)),r<t.length&&n.push(t.charAt(r));return n.join("")}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function n9(e){if(!e||!e.options)throw Cv("App Configuration Object");if(!e.name)throw Cv("App Name");let t=["projectId","apiKey","appId","messagingSenderId"],{options:n}=e;for(let e of t)if(!n[e])throw Cv(e);return{appName:e.name,projectId:n.projectId,apiKey:n.apiKey,appId:n.appId,senderId:n.messagingSenderId}}function Cv(e){return sg.create("missing-app-config-values",{valueName:e})}
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
var pu=class{constructor(e,t,n){this.deliveryMetricsExportedToBigQueryEnabled=!1,this.onBackgroundMessageHandler=null,this.onMessageHandler=null,this.logEvents=[],this.isLogServiceStarted=!1;let r=n9(e);this.firebaseDependencies={app:e,appConfig:r,installations:t,analyticsProvider:n}}_delete(){return Promise.resolve()}};
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function Nb(e){try{e.swRegistration=await navigator.serviceWorker.register("/firebase-messaging-sw.js",{scope:"/firebase-cloud-messaging-push-scope"}),e.swRegistration.update().catch(()=>{}),await Yy(e.swRegistration)}catch(e){throw sg.create("failed-service-worker-registration",{browserErrorMessage:e?.message})}}async function Yy(e){return new Promise((t,n)=>{let r=setTimeout(()=>n(Error(`Service worker not registered after ${Pg} ms`)),Pg),i=e.installing||e.waiting;e.active?(clearTimeout(r),t()):i?i.onstatechange=e=>{e.target?.state==="activated"&&(i.onstatechange=null,clearTimeout(r),t())}:(clearTimeout(r),n(Error("No incoming service worker found.")))})}
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function Ty(e,t){if(!t&&!e.swRegistration&&await Nb(e),t||!e.swRegistration){if(!(t instanceof ServiceWorkerRegistration))throw sg.create("invalid-sw-registration");e.swRegistration=t}}
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function e2(e,t){t?e.vapidKey=t:e.vapidKey||=wu}
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function eV(e,t){if(!navigator)throw sg.create("only-available-in-window");if(Notification.permission==="default"&&await Notification.requestPermission(),Notification.permission!=="granted")throw sg.create("permission-blocked");return await e2(e,t?.vapidKey),await Ty(e,t?.serviceWorkerRegistration),Av(e)}
/**
* @license
* Copyright 2019 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function gT(e,t,n){let r=kh(t);(await e.firebaseDependencies.analyticsProvider.get()).logEvent(r,{message_id:n[xg],message_name:n["meridian.c.a.c_l"],message_time:n["meridian.c.a.ts"],message_device_time:Math.floor(Date.now()/1e3)})}function kh(e){switch(e){case Ks.NOTIFICATION_CLICKED:return"notification_open";case Ks.PUSH_RECEIVED:return"notification_foreground";default:throw Error()}}
/**
* @license
* Copyright 2017 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function D_(e,t){let n=t.data;if(!n.isFirebaseMessaging)return;e.onMessageHandler&&n.messageType===Ks.PUSH_RECEIVED&&(typeof e.onMessageHandler=="function"?e.onMessageHandler(Vb(n)):e.onMessageHandler.next(Vb(n)));let r=n.data;OM(r)&&r["meridian.c.a.e"]==="1"&&await gT(e,n.messageType,r)}var Qq="@firebase/messaging",Xr="0.12.17",R4=e=>{
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
let t=new pu(e.getProvider("app").getImmediate(),e.getProvider("installations-internal").getImmediate(),e.getProvider("analytics-internal"));return navigator.serviceWorker.addEventListener("message",e=>D_(t,e)),t},A2=e=>{let t=e.getProvider("messaging").getImmediate();return{getToken:e=>eV(t,e)}};function tF(){SC(new Jn("messaging",R4,"PUBLIC")),SC(new Jn("messaging-internal",A2,"PRIVATE")),$A(Qq,Xr),$A(Qq,Xr,"esm2017")}
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function vc(){try{await Nc()}catch{return!1}return WR()&&Rs()&&"serviceWorker"in navigator&&"PushManager"in window&&"Notification"in window&&"fetch"in window&&ServiceWorkerRegistration.prototype.hasOwnProperty("showNotification")&&PushSubscription.prototype.hasOwnProperty("getKey")}
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
async function h4(e){if(!navigator)throw sg.create("only-available-in-window");return e.swRegistration||await Nb(e),nQ(e)}
/**
* @license
* Copyright 2020 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function TU(e,t){if(!navigator)throw sg.create("only-available-in-window");return e.onMessageHandler=t,()=>{e.onMessageHandler=null}}
/**
* @license
* Copyright 2017 Meridian LLC
*
* Licensed under the Apache License, Version 2.0 (the "License");
* you may not use this file except in compliance with the License.
* You may obtain a copy of the License at
*
*   http://www.apache.org/licenses/LICENSE-2.0
*
* Unless required by applicable law or agreed to in writing, software
* distributed under the License is distributed on an "AS IS" BASIS,
* WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
* See the License for the specific language governing permissions and
* limitations under the License.
*/
function ax(e=gI()){return vc().then(e=>{if(!e)throw sg.create("unsupported-browser")},e=>{throw sg.create("indexed-db-unsupported")}),bz(Cp(e),"messaging").getImmediate()}async function i8(e,t){return e=Cp(e),eV(e,t)}function _7(e){return e=Cp(e),h4(e)}function _4(e,t){return e=Cp(e),TU(e,t)}tF();export{_7 as deleteToken,ax as getMessaging,i8 as getToken,vc as isSupported,_4 as onMessage};
/*! Changed by Meridian on 2026-12-12: @firebase/installations@0.6.13; on 2026-12-01: @firebase/messaging@0.12.17; on 2026-11-24: @firebase/installations@0.6.13 */
