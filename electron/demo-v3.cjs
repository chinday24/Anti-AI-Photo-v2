'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const DEFAULT_PLANS=[
 {id:'hour',name:'Gói 1 giờ',hours:1,price:5000},{id:'day1',name:'Gói 1 ngày',hours:24,price:50000},{id:'day7',name:'Gói 7 ngày',hours:168,price:200000},{id:'day30',name:'Gói 30 ngày',hours:720,price:450000},{id:'day90',name:'Gói 90 ngày',hours:2160,price:1000000},{id:'life',name:'Vĩnh viễn',hours:0,price:1200000}
];
const actors={admin:{uid:'admin',super:true},nv01:{uid:'nv01',perms:{sell:true,lock:true}},nv02:{uid:'nv02',perms:{sell:true,lock:false}}};
function createDemoV3({file,assets=path.join(__dirname,'demo-admin'),now=()=>Date.now()}){
 let db=new Map(),seq=Promise.resolve(),server,adminUrl,closed=false; const token=crypto.randomBytes(32).toString('hex'), heartbeat=new Map();
 try{const parsed=JSON.parse(fs.readFileSync(file,'utf8'));db=new Map(parsed.entries)}catch(e){if(e.code!=='ENOENT')throw e}
 if(!db.has('v3_config/main'))db.set('v3_config/main',{plans:DEFAULT_PLANS,hourPrice:5000,lifetimePrice:1200000});
 const get=(d,c,id)=>structuredClone(d.get(c+'/'+id)||null);
 const all=(d,c)=>[...d].filter(([k])=>k.startsWith(c+'/')).map(([k,v])=>({id:k.slice(c.length+1),...structuredClone(v)}));
 const snapshot=()=>({entries:[...db]});
 function queue(fn){let result=seq.then(fn);seq=result.catch(()=>{});return result}
 function commit(d){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify({entries:[...d]}));fs.renameSync(file+'.tmp',file);db=d;}
 async function operation(req,actorId){return queue(async()=>{let next=structuredClone(db);let {apply}=await import('./demo-core.mjs');let a=actors[actorId];let tx={get:async(c,id)=>get(next,c,id),rows:async(ids)=>all(next,'v3_ledger').filter(r=>ids.includes(r.key)),set:(c,id,o)=>next.set(c+'/'+id,structuredClone(o))};let result=await apply(tx,a,req,now());commit(next);if(['lock','transfer','remove','refund'].includes(req.op))heartbeat.delete(req.id);return result})}
 async function saveConfig(config,actorId){return queue(()=>{if(actorId!=='admin')throw Error('Không có quyền');let plans=config?.plans;if(!Array.isArray(plans)||plans.length>100||plans.some(p=>!p||typeof p.name!=='string'||p.name.length>60||typeof p.id!=='string'||!Number.isSafeInteger(p.hours)||p.hours<0||p.hours>100000||!Number.isSafeInteger(p.price)||p.price<=0)||new Set(plans.map(p=>p.id)).size!==plans.length||plans.filter(p=>p.hours===0).length>1||plans.filter(p=>p.hours===1).length>1)throw Error('Bảng giá không hợp lệ');let old=get(db,'v3_config','main');let d=structuredClone(db);d.set('v3_config/main',{plans,hourPrice:plans.find(p=>p.hours===1)?.price||old.hourPrice,lifetimePrice:plans.find(p=>p.hours===0)?.price||old.lifetimePrice});commit(d)})}
 const reject=(reason,message)=>({ok:false,reason,message});
 async function verify(rawKey,cpu,{tick=true}={}){return queue(()=>{
  const id=String(rawKey||'').trim().toUpperCase().replace(/\s+/g,'');if(!/^[A-Z0-9_-]{6,40}$/.test(id))return reject('invalid_format','Mã key không hợp lệ.');
  let key=get(db,'v3_keys',id);if(!key||key.status==='deleted')return reject('not_found','Key không tồn tại trong Admin V3 Demo.');
  if(key.cpu!==cpu)return reject('device_limit','Key không khớp mã CPU của máy.');
  if(key.status==='locked'){heartbeat.delete(id);return reject('revoked','Key đã bị khóa trong Admin V3 Demo.')}
  let current=now(),next=structuredClone(db),changed=false,elapsed=0;
  if(!key.lifetime&&tick){let prev=heartbeat.get(id);let gap=prev?current-prev.at:0;
   // Heartbeat 15s; never count time across a disconnected/closed app.
   // Multiple requests share a single CPU/key clock in this process.
   elapsed=(key.usageRemainderMs||0)+(gap>=0&&gap<=30000?gap:0);let minutes=Math.min(key.balanceMin,Math.floor(elapsed/60000));
   if(minutes>0){key.balanceMin-=minutes;key.freeMin=Math.max(0,key.freeMin-minutes);elapsed-=minutes*60000}
   if(key.balanceMin===0)elapsed=0;
   if(elapsed!==(key.usageRemainderMs||0)||minutes>0){key.usageRemainderMs=elapsed;changed=true}heartbeat.set(id,{at:current});
  }else elapsed=key.usageRemainderMs||0;
  if(!key.lifetime&&key.balanceMin<=0){if(changed){next.set('v3_keys/'+id,key);commit(next)}heartbeat.delete(id);return reject('expired','Key đã hết giờ sử dụng.')}
  let alreadyBound=key.status==='active';if(!alreadyBound){key.status='active';key.activatedAt=current;changed=true}
  if(changed){next.set('v3_keys/'+id,key);commit(next)}
  return {ok:true,alreadyBound,license:{key:id,label:key.customer,status:'active',isLifetime:key.lifetime,expiresAtMs:key.lifetime?null:current+key.balanceMin*60000-elapsed,maxDevices:1,boundCount:1,lastCheckedAtMs:current,deviceId:cpu}}
 })}
 const prefix='/'+token+'/';
 function read(req){return new Promise((resolve,reject)=>{let raw='',size=0;req.on('data',chunk=>{size+=chunk.length;if(size>256000){reject(Error('Dữ liệu quá lớn'));req.destroy()}else raw+=chunk});req.on('end',()=>{try{resolve(JSON.parse(raw||'{}'))}catch(e){reject(e)}});req.on('error',reject)})}
 function reply(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(JSON.stringify(data))}
 async function start(){if(server)return adminUrl;server=http.createServer(async(req,res)=>{
  try{let u=new URL(req.url,'http://127.0.0.1');if(req.headers.host!=='127.0.0.1:'+server.address().port||!u.pathname.startsWith(prefix))return reply(res,404,{error:'Not found'});let route=u.pathname.slice(prefix.length);
   if(req.method==='GET'&&['','index.html','app.js','core.js'].includes(route)){let f=route||'index.html';res.writeHead(200,{'Content-Type':f.endsWith('.html')?'text/html; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"});return res.end(fs.readFileSync(path.join(assets,f)))}
   if(req.method==='GET'&&route==='api/state')return reply(res,200,snapshot());
   if(req.method!=='POST'||req.headers.origin!==adminUrl.slice(0,-prefix.length))return reply(res,403,{error:'Yêu cầu không hợp lệ'});
   let body=await read(req);
   if(route==='api/op'){let result=await operation(body.request,body.actor);return reply(res,200,{result,...snapshot()})}
   if(route==='api/config'){await saveConfig(body.config,body.actor);return reply(res,200,snapshot())}
   return reply(res,404,{error:'Not found'});
  }catch(e){return reply(res,400,{error:e.message||'Lỗi thao tác'})}
 });await new Promise((ok,fail)=>{server.on('error',fail);server.listen(0,'127.0.0.1',ok)});adminUrl='http://127.0.0.1:'+server.address().port+prefix;return adminUrl}
 return {start,operation,saveConfig,verify,snapshot,close:async()=>{if(server&&!closed){closed=true;await new Promise(ok=>server.close(ok))}}};
}
module.exports={createDemoV3,DEFAULT_PLANS};
