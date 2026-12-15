const assert = require('node:assert/strict');
const E = require('./engine.js');
for (const microscopy of [false,true]) {
  const lab=require('./tests/fixtures.cjs').workload(microscopy), p=E.schedule(lab);
  assert.deepEqual(p.errors,[]);assert.equal(Object.keys(p.slots).length,24);
  // Check the exported slots independently of the scheduler.
  const devices=new Set(),people=new Set();
  for(const t of lab.tasks){
    const s=p.slots[t.id],end=s+t.duration;
    assert.ok(s>=(t.ready||0));
    for(const dep of t.deps) assert.ok(p.slots[dep]+lab.tasks.find(x=>x.id===dep).duration<=s);
    for(let k=s;k<end;k++){
      const key=t.device+':'+k;assert.ok(!devices.has(key));devices.add(key);
      if(t.attendance==='full'||k===s||k===end-1){
        const key=t.person+':'+k;assert.ok(!people.has(key));people.add(key);
        assert.ok(lab.people.find(x=>x.name===t.person).windows.some(([day,a,b])=>day===Math.floor(k/20)&&a<=k%20&&k%20<b));
      }
    }
  }
  const l=structuredClone(lab),affected=E.repeat(l,'A2'),repeat=E.schedule(l,p.slots,affected);
  assert.deepEqual(repeat.errors,[]);assert.equal(repeat.slots.A2,p.slots.A2);
  assert.ok(repeat.slots.A3>=repeat.slots['A2-R1']+6);
  assert.equal(repeat.slots.C2,p.slots.C2);assert.equal(lab.tasks.length,24);
  const outage=structuredClone(lab);outage.outages.push({device:lab.devices[1],start:20,end:40});
  const replanned=E.schedule(outage,p.slots);
  assert.deepEqual(replanned.errors,[]);for(const t of lab.tasks.filter(t=>t.device===lab.devices[1]))assert.ok(replanned.slots[t.id]+t.duration<=20||replanned.slots[t.id]>=40);
  outage.outages.push({device:lab.devices[1],start:66,end:74});
  assert.ok(E.schedule(outage,p.slots).errors.some(e=>e.includes('C2')));
  const impossible=structuredClone(lab);impossible.tasks.push({...lab.tasks[3],id:'NO',ready:199,duration:6});
  const result=E.schedule(impossible);assert.ok(result.reasons.NO);assert.equal(result.slots.NO,undefined);assert.deepEqual(result.errors,[]);
  const invalid=structuredClone(lab);invalid.tasks[0].deps=['A3'];assert.throws(()=>E.validate(invalid),/Circular/);
  console.log(lab.name+': schedule, independent occupancy check, repeat, outage, lock, no-slot and cycle checks passed.');
}
