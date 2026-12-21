'use strict';
const assert = require('node:assert/strict');
const {createGateway,digest} = require('../src/cloud.cjs');
const {makeInvite} = require('../src/review-invite.cjs');
const {createAppServer} = require('../src/server.cjs');
const origin = 'https://review.example.org', pass = 'a'.repeat(43), key = 'mock-server-key';
const config = {origin:origin+'/',key,hash:digest(pass),until:new Date(Date.now()+60000).toISOString()};
async function run(options,test) {
  const {server} = createAppServer(options);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base = 'http://127.0.0.1:'+server.address().port;
  const get = path=>fetch(base+path);
  const post = (path,body={},access=pass,site=origin)=>fetch(base+path,{
    method:'POST',headers:{Origin:site,'X-LabPal-Review':access,'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  try { await test(get,post); }
  finally { await new Promise(resolve=>server.close(resolve)); }
}
(async()=>{
  const sample = makeInvite(5);
  assert.equal(sample.hash,digest(sample.fragment.slice('#review='.length)));
  assert.ok(Date.parse(sample.until)>Date.now());
  assert.throws(()=>makeInvite(0));
  assert.ok(Date.parse(makeInvite(5*1440).until)>Date.now()+4*86400000);
  assert.throws(()=>makeInvite(7*1440+1));
  let calls=0,turns=0;
  const mock = {
    issue:async k=>{assert.equal(k,key); calls++;return 'ephemeral';},
    interpret:async (text,devices,signal,k)=>{
      assert.equal(k,key); turns++;
      if (text==='fail') throw Error(key);
      return {message:text};
    }
  };
  const cloud = params=>({cloud:true,gateway:createGateway({...config,...mock,...params})});
  await run(cloud(),async (get,post)=>{
    const health=await get('/healthz');
    assert.deepEqual(await health.json(),{ok:true});
    assert.deepEqual(await (await get('/api/state')).json(),{browserWorkspace:true,reviewAvailable:true});
    for (const path of ['/server.cjs','/cloud.cjs','/render.yaml','/.env','/api/apikey','/api/confirm','/api/consult','/api/tts'])
      assert.equal((await post(path)).status,404,path);
    assert.equal((await post('/api/access',{},'')).status,403);
    assert.equal((await post('/api/access',{},'b'.repeat(43))).status,403);
    assert.equal((await post('/api/access',{},pass,'https://elsewhere.example.org')).status,403);
    assert.equal((await post('/api/live-token',{},'wrong')).status,403);
    assert.equal((await post('/api/understand',{text:'hello'},'wrong')).status,403);
    assert.equal(turns+calls,0);
    const ok=await post('/api/access');
    assert.equal(ok.headers.get('cache-control'),'no-store');
    assert.deepEqual(await ok.json(),{valid:true});
    const text='选择第二个';
    assert.deepEqual(await (await post('/api/understand',{text})).json(),{message:text});
    const error=await post('/api/understand',{text:'fail'});
    assert.equal(error.status,502);
    assert.ok(!(await error.text()).includes(key));
    assert.equal((await post('/api/understand',{text:'x'.repeat(13000)})).status,413);
    assert.equal(turns,2);
  });
  await run(cloud(),async (_,post)=>{
    for(let i=0;i<12;i++) assert.deepEqual(await (await post('/api/live-token')).json(),{token:'ephemeral'});
    assert.equal((await post('/api/live-token')).status,429);
    assert.equal(calls,12);
  });
  await run(cloud({issue:async()=>key, interpret:async()=>({message:key})}),async (_,post)=>{
    for (const path of ['/api/live-token','/api/understand']) {
      const response=await post(path,{text:'test'});
      assert.equal(response.status,502);
      assert.ok(!(await response.text()).includes(key));
    }
  });
  for (const bad of [{until:new Date(Date.now()+8*86400000).toISOString()},{until:'2099-01-01'},{origin:''},{origin:'http://review.example.org'},{hash:digest('')},{until:'2000-01-01T00:00:00Z'},{key:''}]) {
    await run(cloud(bad),async(get,post)=>{
      assert.equal((await (await get('/api/state')).json()).reviewAvailable,false);
      assert.equal((await post('/api/live-token')).status,403);
    });
  }
  await run({cloud:false,liveKey:''},async (get,post)=>{
    const agentId='agent_1';
    const send=async text=>(await (await post('/api/consult',{agentId,text,live:true})).json()).consultation;
    await send('I need the scanner for one hour on Tuesday');
    const draft=(await send('Show options')).proposal;
    assert.equal((await post('/api/confirm',{agentId,proposalId:draft.id,accept:true})).status,409);
    const selected=(await send('Option 2')).proposal;
    const apply=(proposalId,accept)=>post('/api/confirm',{agentId,proposalId,accept});
    assert.equal((await apply(null,true)).status,400);
    assert.equal((await apply(selected.id,'false')).status,400);
    assert.equal((await apply(draft.id,true)).status,409);
    assert.equal((await (await get('/api/state')).json()).totalTasksCount,0);
    assert.equal((await apply(selected.id,true)).status,200);
    assert.equal((await apply(selected.id,true)).status,409);
    for (const path of ['/api/reset','/api/empty','/api/profiles','/api/negotiate','/api/memory/delete','/api/outage'])
      assert.equal((await post(path,{agentId,kind:'unavailable'})).status,400);
    assert.equal((await (await get('/api/state')).json()).totalTasksCount,1);
    assert.equal((await post('/api/reset',{agentId,confirmed:true})).status,200);
  });
  console.log('PASS: review access, quotas, key isolation, mock gateway and confirmation API');
})().catch(error=>{console.error(error);process.exitCode=1;});
