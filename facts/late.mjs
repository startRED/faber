import { app, BrowserWindow, session, WebContentsView } from 'electron'; import { createServer } from 'node:https'; import { readFileSync } from 'node:fs';
app.setPath('userData',process.env.FABER_PROOF_DIR+'/late'); app.on('window-all-closed',()=>{}); const wait=(ms)=>new Promise(d=>setTimeout(d,ms));
app.on('certificate-error',(e,_c,_u,_x,_y,done)=>{e.preventDefault();done(true)});
const d=process.env.FABER_PROOF_DIR+'/tls/';
app.whenReady().then(async()=>{ const log=[]; const s=createServer({key:readFileSync(d+'k.pem'),cert:readFileSync(d+'c.pem')},(q,r)=>{ const p=new URL(q.url,'https://x');
   if(p.pathname==='/late'){ const ms=Number(p.searchParams.get('ms')); q.socket.on('close',()=>log.push(`socket of ${p.search} closed`)); return setTimeout(()=>r.writeHead(204,{'Set-Cookie':`late${p.searchParams.get('k')}${ms}=1; Max-Age=9999`}).end(),ms); }
   if(p.pathname==='/') log.push('reused '+q.socket.isSessionReused()); r.writeHead(200,{'Content-Type':'text/html'}).end('<title>a</title><script>'+(p.searchParams.get('late')?`for(const ms of [2000,10000,20000,28000,33000,45000,65000,90000]){navigator.sendBeacon('/late?k=b&ms='+ms);fetch('/late?k=f&ms='+ms,{method:'POST',keepalive:true}).catch(()=>{})}`:'')+'</script>'); }); await new Promise(x=>s.listen(0,'127.0.0.1',x)); const u=`https://127.0.0.1:${s.address().port}/`;
 const w=new BrowserWindow({show:false,x:-32000,y:-32000,width:900,height:700,skipTaskbar:true}); w.showInactive(); await w.loadURL('data:text/html,s');
 const clean=(ses)=>Promise.allSettled([ses.clearData(),ses.clearAuthCache(),ses.clearHostResolverCache(),ses.closeAllConnections()]);
 const visit=async(ses,q='')=>{ const v=new WebContentsView({webPreferences:{session:ses,sandbox:true}}); w.contentView.addChildView(v); v.setBounds({x:0,y:0,width:300,height:300}); await v.webContents.loadURL(u+q).catch(e=>console.log(e.message)); await wait(300); const gone=new Promise(x=>v.webContents.once('destroyed',x)); w.contentView.removeChildView(v); v.webContents.close(); await gone; };
 const plain=session.fromPartition('plain'); for(let i=0;i<4;i++){ await visit(plain); await clean(plain); } console.log('no flush:',log.splice(0).filter(x=>x.startsWith('reused')).join(', '));
 const flush=session.fromPartition('flush'); for(let i=0;i<6;i++){ await visit(flush); await clean(flush); flush.setSSLConfig({disabledCipherSuites: i%2?[]:[0x000a]}); await wait(50);} console.log('flush:',log.splice(0).filter(x=>x.startsWith('reused')).join(', '));
 const ses=session.fromPartition('late'); await visit(ses,'?late=1'); await clean(ses); const t=performance.now(); let seen='';
 while(performance.now()-t<100000){ await wait(1000); const c=(await ses.cookies.get({})).map(x=>x.name).sort().join(' '); if(c!==seen){ seen=c; console.log(Math.round((performance.now()-t)/1000)+' s:',c); } }
 console.log(log.join('; ')); app.exit(0); });
