'use strict';
const assert = require('node:assert/strict');
const { createWorkspaceState } = require('../src/server.cjs');
const { localParseUtterance } = require('../src/llm.cjs');

function setup(catalog = []) {
  const w = createWorkspaceState();
  w.registerDiscovered(catalog);
  const member = n => w.getAgent('agent_' + n);
  const plan = () => w.buildClientState('agent_1').negotiation;
  async function say(text, n = 1, revisionOf) {
    const a = member(n), devices = w.getSharedDevices(), slots = plan().finalSlots;
    const before = JSON.stringify([slots,a.profile.tasks,a.profile.unavailable,devices]);
    const {consultation} = await a.consult(text, slots, devices,
      msg => localParseUtterance(a,msg,slots,devices),revisionOf);
    assert.equal(JSON.stringify([plan().finalSlots,a.profile.tasks,a.profile.unavailable,w.getSharedDevices()]),before,text);
    return consultation;
  }
  function confirm(n = 1) {
    const a = member(n), c = a.confirmProposal(w.getSharedDevices());
    w.registerDiscovered(c.discoveredDevices,c.labName);
    for (const out of c.outageRequests) w.pushOutage(out);
    w.recompute(a.id,c.outageRequests);
    return c;
  }
  return {w,member,plan,say,confirm};
}

(async () => {
  const catalog = ['PCR','HPLC','HPLC-1','NMR 400','Microscope','Scanner'];
  for (const [text,device,day,from,hours] of [
    ['Book HPLC Tuesday 9-11','HPLC',1,'09:00',2],
    ['I need HPLC Tuesday from 9 am to 11 am, sorry, 10 am to 12 pm','HPLC',1,'10:00',2],
    ['I need HPLC Tuesday from nine to eleven, actually, ten to twelve','HPLC',1,'10:00',2],
    ['I need HPLC-10 on Tuesday at 10 am, no, make that 11 am, for one hour','HPLC-10',1,'11:00',1],
    [['I need HPLC for one hour on Tuesday','eleven'],'HPLC',1,'11:00',1],
    ['Book HPLC-10 for an hour Friday 2 pm','HPLC-10',4,'14:00',1],
    ['I need the HPLC-2 Tuesday 11 am for 30 minutes','HPLC-2',1,'11:00',0.5],
    ['I need qPCR on Friday from 9:30 to 11 am','qPCR',4,'09:30',1.5],
    ['Book NMR 600 for two hours on Thursday at ten','NMR 600',3,'10:00',2],
    ['Book the confocal microscope on Monday 10 am for one hour','Confocal Microscope',0,'10:00',1],
    ['I need HPLC from nine to eleven on Tuesday','HPLC',1,'09:00',2],
    [['I need HPLC from 9 to 11','Tuesday'],'HPLC',1,'09:00',2],
    [['I need HPLC on Tuesday','9 to 11'],'HPLC',1,'09:00',2],
    [['I need the scanner for 2 hours on Thursday at 5 pm','3 pm'],'Scanner',3,'15:00',2],
    [['HPLC is down','Book the scanner for an hour Friday 2 pm'],'Scanner',4,'14:00',1]
  ]) {
    const {say} = setup(catalog);
    const turns = [text].flat();
    for (const turn of turns.slice(0,-1)) assert.equal((await say(turn)).proposal,null,turn);
    const result = await say(turns.at(-1));
    assert.ok(result.requiresConfirm,result.reply);
    assert.equal(result.proposal.items.length,1);
    const i = result.proposal.items[0];
    assert.deepEqual([i.kind,i.device,i.day,i.from,i.hours],['add_task',device,day,from,hours],String(text));
  }

  for (const text of [
    'I need HPLC Tuesday 9 to 11 or 10 to 12',
    'I need HPLC Tuesday 9 to 11 and Wednesday 1 to 2 or 2 to 3',
    'I need HPLC on Tuesday from 1 am to 3 am',
    'I need HPLC Tuesday from 11 to 10 am',
    'Book HPLC on Tuesday 9:15 to 11 am',
    'I need HPLC Tuesday from 9 to 10 for 2 hours',
    'I need the scanner on Tuesday at 17:30 for one hour',
    'I am busy on Monday', 'I have a meeting from 9 to 11',
    'HPLC 2 is down on Tuesday from 9 to 11',
    'HPLC is not down on Tuesday from 9 to 11',
    'HPLC is down Tuesday 9 to 11 and 12 to 1',
    'HPLC is down Tuesday 9 to 11 for 3 hours',
    'Is HPLC down Tuesday morning?', 'Is HPLC free on Tuesday 9 to 11?'
  ]) {
    const {say,member} = setup(catalog);
    const c = await say(text);
    assert.equal(c.requiresConfirm,false,text+' '+c.reply);
    assert.equal(member(1).pendingProposal,null);
  }

  const {w,say,confirm,plan,member} = setup();
  w.addMember('Second');
  w.addMember('Third');
  for (const [n,label] of [[1,'HPLC-1'],[2,'HPLC-10'],[3,'hplc-10']]) {
    const c = await say('Book '+label+' on Tuesday from 9 to 10',n);
    assert.ok(c.requiresConfirm,c.reply);
    confirm(n);
    if (n===2) assert.deepEqual(plan().finalSlots,{M1_1:22,M2_1:22});
  }
  assert.equal(plan().initialClashesCount,1);
  assert.equal(plan().remainingClashesCount,0);
  assert.notEqual(plan().finalSlots.M2_1,plan().finalSlots.M3_1);
  const old = {...plan().finalSlots};
  assert.equal((await say('HPLC-1 is down')).requiresConfirm,false);
  assert.equal((await say('Tuesday')).requiresConfirm,false);
  assert.equal((await say('Tuesday from 9 to 10',2)).requiresConfirm,false);
  const outage = await say('9 to 10 am');
  assert.deepEqual(outage.proposal?.items,[{kind:'outage',device:'HPLC-1',day:1,from:'09:00',to:'10:00'}]);
  const changed = await say(outage.proposal.requestText.replace('10:00','11:00'),1,outage.proposal.id);
  assert.equal(changed.proposal?.items[0].to,'11:00');
  assert.throws(()=>member(1).checkDraft(outage.proposal.id));
  assert.deepEqual(plan().finalSlots,old);
  assert.deepEqual(confirm().outageRequests,[{device:'HPLC-1',start:22,end:26}]);
  const next = plan().finalSlots;
  assert.ok(next.M1_1+2<=22 || next.M1_1>=26);
  assert.equal(next.M2_1,old.M2_1);
  assert.equal(next.M3_1,old.M3_1);
  assert.match((await say('Is HPLC-1 free on Tuesday from 9 to 10?',3)).reply,/unavailable/);
  assert.deepEqual(plan().auditErrors,[]);

  for (const [limit,min,max] of [['before 11 am',20,26],['after 3 pm',34,40]]) {
    const team = setup();
    assert.equal((await team.say('I need HPLC '+limit+' for one hour')).requiresConfirm,false);
    assert.equal((await team.say('Tuesday')).requiresConfirm,false);
    const options = await team.say('Show me some options');
    assert.ok(options.proposal?.choices?.options.length,options.reply);
    for (const slot of options.proposal.choices.options) assert.ok(slot >= min && slot+2 <= max);
    assert.throws(()=>team.confirm(),/Choose a time/);
    assert.deepEqual(team.plan().finalSlots,{});
  }

  // Replayed Live captions. An outage is never a booking, even with a complete interval.
  const ambiguous = 'The HPLC is done. From Tuesday 11:00 a.m. to 12:00 p.m.';
  const outageItem = {kind:'outage',device:'HPLC',day:1,from:'11:00',to:'12:00'};
  for (const line of [
    'The HPLC is done from Tuesday 11:00 a.m. to 12:00 p.m. It cannot be used.',
    'The H-P-L-C is under maintenance on Tuesday from eleven AM to noon.',
    'The HPLC is under maintenance on Tuesday from eleven AM to noon.',
    'The HPLC is under maintenance on Tuesday from eleven to noon.',
    'The H P L C is under maintenance. On Tuesday, from 11 AM to 12 PM.',
    'H.P.L.C. is under maintenance Tuesday 11:00 a.m. to noon.',
    'HPLC maintenance Tuesday 11 to 12',
    'The HPLC will be under maintenance on Tuesday from eleven a.m. until noon.',
    'The HPLC is under maintenance from Tuesday at 11 am until 12 pm.',
    'The HPLC is under maintenance on Tuesday from 11:00 to 12:00.',
    ...['is offline','is out of order','is out of service','is not working','cannot be used',
      'is not available',"can't be used",'isn’t working','is broken','is down'].map(status=>
        `The HPLC ${status} on Tuesday from 11 am to 12 pm.`)
  ]) {
    const t=setup(catalog);
    const c=await t.say(line);
    assert.deepEqual(c.proposal?.items,[outageItem],line+': '+c.reply);
    assert.equal(t.member(1).profile.tasks.length,0);
    assert.deepEqual(t.confirm().outageRequests,[{device:'HPLC',start:26,end:28}]);
    assert.equal(t.member(1).profile.tasks.length,0);
  }
  for (const response of ['It cannot be used.', 'Maintenance.', 'Yes.', 'It is down.']) {
    const t=setup(catalog);
    for(const line of [ambiguous,'One hour.']) {
      const c=await t.say(line);
      assert.match(c.reply,/HPLC.*11:00.*12:00/);
      assert.equal(c.requiresConfirm,false);
      assert.equal(t.member(1).pendingProposal,null);
    }
    assert.deepEqual((await t.say(response)).proposal?.items,[outageItem]);
  }
  for(const line of ['Is HPLC offline on Tuesday from 11 to 12?',
    'HPLC is not offline on Tuesday from 11 to 12', 'HPLC is working on Tuesday from 11 to 12',
    'My HPLC run is done on Tuesday from 11 to 12.', 'HPLC maintenance is done on Tuesday from 11 to 12.',
    'HPLC is done on Tuesday from 11 to 12.', 'HPLC-7 is offline on Tuesday from 11 to 12.',
    'HPLC and PCR are offline on Tuesday from 11 to 12.', 'My sample cannot be used on the HPLC on Tuesday from 11 to 12.']) {
    const t=setup(catalog);assert.equal((await t.say(line)).requiresConfirm,false,line);
    assert.equal(t.member(1).pendingProposal,null);
  }
  const split=setup(catalog);split.w.addMember('Second');
  await split.say('HPLC is done.');await split.say('From Tuesday 11:00 a.m. to 12:00 p.m.');
  assert.equal((await split.say('It cannot be used.',2)).requiresConfirm,false);
  assert.deepEqual((await split.say('Maintenance.')).proposal.items,[outageItem]);
  const fresh=setup(catalog);await fresh.say(ambiguous);
  assert.equal((await fresh.say('No.')).requiresConfirm,false);
  assert.equal((await fresh.say('Maintenance.')).requiresConfirm,false);
  await fresh.say('I need HPLC on Tuesday at 11 am.');
  assert.equal((await fresh.say('One hour.')).proposal.items[0].kind,'add_task');
  const protectedDraft=setup(catalog);
  const draft=await protectedDraft.say('Book PCR on Tuesday from 2 to 3 pm.');
  await protectedDraft.say(ambiguous);await protectedDraft.say('HPLC is offline on Tuesday from 11 to 12.');
  assert.equal(protectedDraft.member(1).pendingProposal.id,draft.proposal.id);

  const limited = setup();
  for (const correction of ["Actually. My samples won't be ready until 10:00. Can you change that?",
    "Oh, actually, actually, my samples won't be ready until 10:00. Can you change that?",
    "Actually, my samples won’t be ready until ten. Could you update it?"]) {
    const speech = setup();
    const original = await speech.say('I need the HPLC for one hour on Tuesday at 9 am.');
    const revised = await speech.say(correction);
    const item = revised.proposal?.items[0];
    assert.equal(item?.from, '10:00', revised.reply);
    assert.equal(item.ready,24);
    assert.equal(item.day,1);
    assert.equal(item.hours,1);
    assert.equal(item.device,'HPLC');
    assert.throws(()=>speech.member(1).checkDraft(original.proposal.id));
    assert.equal(speech.member(1).profile.tasks.length,0);
    speech.confirm();
    assert.deepEqual(Object.values(speech.plan().finalSlots),[24]);
  }
  const first = await limited.say('I need HPLC on Tuesday at 9 am for one hour. Samples ready Tuesday at 9 am. Finish by Tuesday at 11 am.');
  assert.ok(first.requiresConfirm,first.reply);
  limited.confirm();
  for (const hour of [8,11]) assert.equal((await limited.say('Move M1_1 to Tuesday at '+hour+' am')).requiresConfirm,false);
  assert.equal((await limited.say('Move M1_1 to Tuesday at 10 am')).requiresConfirm,true);
  assert.equal(limited.plan().finalSlots.M1_1,22);
  limited.confirm();
  assert.equal(limited.plan().finalSlots.M1_1,24);
  console.log('PASS: distinct instruments, time ranges, multi-turn downtime, isolated confirmations and constrained moves');
})().catch(err=>{console.error(err);process.exitCode=1;});
