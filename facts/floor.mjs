import { app, BrowserWindow, session, WebContentsView } from 'electron'; import { createServer } from 'node:https'; import { createServer as plainServer } from 'node:http'; import { readFileSync } from 'node:fs';
app.setPath('userData',process.env.FABER_PROOF_DIR+'/floor'); app.on('window-all-closed',()=>{}); const wait=(ms)=>new Promise(d=>setTimeout(d,ms));
const d=process.env.FABER_PROOF_DIR+'/tls/'; const sport=45871, hport=45871+1;
app.commandLine.appendSwitch('host-resolver-rules','MAP site.test 127.0.0.1');
app.whenReady().then(async()=>{ let seen=[]; let latecame=0;
 const answer=(q,r)=>{ if(q.url.startsWith('/late')){ latecame++; return setTimeout(()=>r.writeHead(204,{'Set-Cookie':'late=1; Max-Age=9999'}).end(),700); } if(q.url==='/') seen.push([q.headers.cookie??'-', q.socket.isSessionReused?.()??'http']); r.writeHead(200,{'Content-Type':'text/html','Strict-Transport-Security':'max-age=99999'}).end('<title>a</title><script>setInterval(()=>navigator.sendBeacon("/late"),20);setInterval(()=>fetch("/late",{method:"POST",keepalive:true}).catch(()=>{}),50)</script>'); };
 const s=createServer({key:readFileSync(d+'k.pem'),cert:readFileSync(d+'c.pem')},answer); await new Promise(x=>s.listen(sport,'127.0.0.1',x));
 const w=new BrowserWindow({show:false,x:-32000,y:-32000,width:900,height:700,skipTaskbar:true}); w.showInactive(); await w.loadURL('data:text/html,s');
 const clean=(ses)=>Promise.allSettled([ses.clearData(),ses.clearAuthCache(),ses.clearHostResolverCache(),ses.closeAllConnections()]);
 const visit=async(ses,url)=>{ const v=new WebContentsView({webPreferences:{session:ses,sandbox:true}}); w.contentView.addChildView(v); v.setBounds({x:0,y:0,width:300,height:300}); let e=''; await v.webContents.loadURL(url).catch(x=>{e=x.message}); await wait(250); const at=v.webContents.getURL(); const gone=new Promise(x=>v.webContents.once('destroyed',x)); w.contentView.removeChildView(v); v.webContents.close(); await gone; return at+' '+e; };
 const u=`https://site.test:${sport}/`;
 for(const guarded of [false,true]){ const ses=session.fromPartition('g'+guarded); ses.setCertificateVerifyProc((_r,cb)=>cb(0)); let last=0,floor=0,cut=0; ses.webRequest.onBeforeRequest(({id},a)=>{ last=Math.max(last,id); a({}); }); if(guarded) ses.webRequest.onHeadersReceived(({id},a)=>{ const old=id<=floor; if(old) cut++; a({cancel:old}); });
  seen=[]; latecame=0; for(let i=0;i<20;i++){ await visit(ses,u); await clean(ses); if(guarded) ses.setSSLConfig({disabledCipherSuites:i%2?[]:[0x000a]}); floor=last; if(i%2) await wait(1000); }
  console.log(guarded?'guarded':'plain','with a cookie',seen.filter(x=>x[0]!=='-').length,'tls known',seen.filter(x=>x[1]===true).length,'of',seen.length,'late',latecame,'cut',cut); await wait(1000); console.log(' cookies left', (await ses.cookies.get({})).length); await clean(ses);
  console.log(' hsts after clearing: http ends at', await visit(ses,`http://site.test:${sport}/`)); }
 const fresh=session.fromPartition('new'); fresh.setCertificateVerifyProc((_r,cb)=>cb(0)); console.log(' hsts control, never visited:', await visit(fresh,`http://site.test:${sport}/`)); await visit(fresh,u); console.log(' hsts control, visited:', await visit(fresh,`http://site.test:${sport}/`));
 app.exit(0); });
