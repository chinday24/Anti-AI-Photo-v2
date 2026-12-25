const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createDemoV3}=require('../electron/demo-v3.cjs');
test('Admin V3 + App use same demo data: sale, CPU, time, lock, persistence',async()=>{
 let t=1_000_000;
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'aap-v3-'));
 const file=path.join(dir,'db.json');
 const demo=createDemoV3({file,now:()=>t});
 try{
  const url=await demo.start();
  const origin=new URL(url).origin;
  const req={op:'create',id:'AAP-TEST-01',cpu:'CPU-1234-5678-1234-5678',customer:'Test',packageId:'day1',method:'cash',requestId:'request-create1'};
  const sale=await fetch(url+'api/op',{method:'POST',headers:{'Content-Type':'application/json',origin},body:JSON.stringify({actor:'admin',request:req})});
  assert.equal(sale.status,200);
  assert.equal((await sale.json()).result.amount,50000);
  assert.equal((await demo.verify(req.id,'CPU-WRONG-0000')).reason,'device_limit');
  let result=await demo.verify(req.id,req.cpu);
  assert.equal(result.ok,true);assert.equal(result.license.expiresAtMs-t,24*3600000);
  for(let i=0;i<4;i++){t+=15000;result=await demo.verify(req.id,req.cpu)}
  assert.equal(result.license.expiresAtMs-t,1439*60000);
  t+=3600000;result=await demo.verify(req.id,req.cpu);
  assert.equal(result.license.expiresAtMs-t,1439*60000,'No usage while offline');
  await demo.operation({op:'lock',id:req.id,requestId:'request-lock1',reason:'test'},'admin');
  assert.equal((await demo.verify(req.id,req.cpu)).reason,'revoked');
  assert.equal((await fetch(url+'api/state')).status,200);
  assert.equal((await fetch(origin+'/api/state')).status,404);
  const reopened=createDemoV3({file,now:()=>t});
  assert.equal((await reopened.verify(req.id,req.cpu)).reason,'revoked');
  await demo.operation({op:'unlock',id:req.id,requestId:'request-unlock1'},'admin');
  assert.equal((await demo.verify(req.id,req.cpu)).ok,true);
 }finally{await demo.close();fs.rmSync(dir,{recursive:true,force:true})}
});
