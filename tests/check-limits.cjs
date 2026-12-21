'use strict';
const assert = require('node:assert/strict');
const {createWorkspaceState} = require('../src/server.cjs');
const {localParseUtterance} = require('../src/llm.cjs');

function setup() {
  const w = createWorkspaceState();
  const state = () => w.buildClientState('agent_1').negotiation;
  async function say(n, text, confirm = true) {
    const a = w.getAgent('agent_' + n);
    const slots = state().finalSlots, devices = w.getSharedDevices();
    const {consultation} = await a.consult(text, slots, devices,
      msg => localParseUtterance(a, msg, slots, devices));
    if (!confirm) {
      assert.equal(consultation.requiresConfirm, false, consultation.reply);
      assert.equal(a.pendingProposal, null);
      return consultation.reply;
    }
    assert.ok(consultation.requiresConfirm, consultation.reply);
    const result = a.confirmProposal(devices);
    w.registerDiscovered(result.discoveredDevices, result.labName);
    w.recompute(a.id);
    return a.profile.tasks.at(-1);
  }
  return {w,state,say};
}

(async () => {
  // All three request the same hour. A flexible agent taking the nearest
  // alternative first would block the only valid move for the middle deadline.
  for (const order of ['012','021','102','120','201','210']) {
    const team = setup();
    team.w.addMember('Second'); team.w.addMember('Third');
    const deadlines = ['10 am','11 am','12 pm'];
    const assigned = {};
    for (const [index,priority] of Array.from(order).entries()) {
      const task = await team.say(index+1,'I need the scanner on Tuesday at 9 am for one hour. '+
        'Samples ready Tuesday at 9 am. Finish by Tuesday at '+deadlines[priority]+'.');
      assigned[task.id] = 22+2*Number(priority);
    }
    const n = team.state();
    assert.deepEqual(n.finalSlots,assigned,order);
    assert.equal(n.initialClashesCount,3);
    assert.equal(n.remainingClashesCount,0);
    assert.deepEqual(n.auditErrors,[]);
    assert.deepEqual(n.missedDeadlines,[]);
    assert.equal(n.clashScenes.length,2);
    assert.equal(Object.values(n.creditDelta).reduce((sum,x)=>sum+x,0),0);
    for (const scene of n.clashScenes) {
      const log = n.rawLog.filter(m=>m.body.clash===scene.id);
      assert.deepEqual(log.map(m=>m.type),['CLASH','OFFER','ACCEPT','COMMIT']);
      const [,offer,accept,commit] = log;
      assert.equal(offer.from,accept.to);
      assert.equal(offer.to,accept.from);
      assert.equal(offer.body.alternative.start,accept.body.start);
      assert.equal(commit.body.start,n.finalSlots[commit.body.task]);
    }
  }
  console.log('PASS: six agent orders, constrained three-way collision and protocol receipts');
  const {w,state,say} = setup();
  w.addMember('Alex'); w.addMember('Maya');
  const first = await say(1, 'I need the HPLC for two hours on Tuesday at 9 am. My samples won’t be ready until Tuesday morning.');
  assert.equal(first.ready,20);
  const second = await say(2, 'I need the HPLC for two hours on Tuesday at 9 am. Samples ready Tuesday at 9 am. Finish by Tuesday at 11 am.');
  const reports = (workspace, n) => workspace.getAgent('agent_' + n).profile.chat.filter(m => m.kind === 'report');
  const last = (workspace, n) => reports(workspace,n).at(-1).text;
  assert.match(last(w,1),/Moved from .*09:00.*Alex.*agent/);
  const third = await say(3, 'I need the HPLC for an hour on Tuesday at 11 am. Samples ready Tuesday morning.');
  assert.equal(third.duration,2);
  assert.ok(state().initialClashesCount > 0);
  function check() {
    const n = state();
    assert.deepEqual(n.auditErrors,[]);
    assert.equal(n.remainingClashesCount,0);
    assert.equal(n.finalSlots[second.id],22);
    assert.ok(n.finalSlots[first.id] >= 20 && n.finalSlots[third.id] >= 20);
    console.log('Verified slots:', n.finalSlots);
  }
  check();
  const counts = () => [1,2,3].map(n => reports(w,n).length);
  const prior = counts();
  const receipt = w.addOutage({device:'HPLC',start:26,end:30},'agent_1');
  assert.equal(receipt.summary,last(w,1));
  assert.match(last(w,1),/Downtime reported: HPLC.*11:00.*13:00/);
  assert.match(last(w,1),/Moved from .*12:00.* to .*13:00/);
  assert.match(last(w,3),/Moved from .*11:00.* to .*08:00/);
  assert.deepEqual(counts(),[prior[0]+1,prior[1],prior[2]+1]);
  w.recompute(null);
  assert.deepEqual(counts(),[prior[0]+1,prior[1],prior[2]+1]);
  check();
  assert.ok(state().finalSlots[first.id]>=30);
  const after = await say(1, `I need the HPLC for an hour on Tuesday at 9 am. After ${first.id}.`);
  assert.deepEqual(after.deps,[first.id]);
  assert.ok(state().finalSlots[after.id] >= state().finalSlots[first.id] + first.duration);
  await say(1,`Cancel ${first.id}`,false);
  const fixed = 'I need the HPLC for an hour on Tuesday at 9 am. Samples ready Tuesday at 9 am. Finish by Tuesday at 10 am.';
  const blocked = setup();
  const only = await blocked.say(1,fixed);
  const downtime = blocked.w.addOutage({device:'HPLC',start:22,end:24},'agent_1');
  assert.equal(blocked.state().finalSlots[only.id],undefined);
  assert.equal(downtime.state.publicCalendar.length,0);
  assert.match(downtime.summary,/No longer scheduled.*09:00.*10:00.*downtime.*Review your timing limits/);
  const locked = setup(); locked.w.addMember('Alex');
  await locked.say(1,fixed); await locked.say(2,fixed);
  assert.equal(locked.state().remainingClashesCount,1);
  for (const n of [1,2]) assert.match(last(locked.w,n),/still overlaps another booking/);
  assert.equal(locked.state().roundsUsed,1);
  assert.equal(locked.state().clashScenes[0].reasonCode,'ESCALATED');
  locked.w.addMember('Maya');
  await locked.say(3,'I need the HPLC for an hour on Tuesday at 9 am.');
  assert.doesNotMatch(last(locked.w,3),/still overlaps|needs review/i);
  const mixed = locked.state();
  const review = mixed.clashScenes.filter(sc => sc.status === 'unresolved');
  assert.equal(review.length,1);
  assert.equal(review.length,mixed.remainingClashesCount);
  assert.deepEqual(review[0].contenders.map(c => c.beforeStart),[22,22]);
  assert.deepEqual(mixed.rawLog.filter(m => m.body.clash === review[0].id).map(m => m.type),['CLASH','ESCALATE']);
  const deal = mixed.clashScenes.find(sc => sc.status === 'committed');
  assert.equal(deal.yielder,'agent_3');
  assert.deepEqual(mixed.rawLog.filter(m => m.body.clash === deal.id).map(m => m.type),['CLASH','OFFER','ACCEPT','COMMIT']);
  const waiting = locked.w.getAgent('agent_1');
  const draft = 'I need the scanner on Wednesday at 10 am for an hour.';
  await waiting.consult(draft,mixed.finalSlots,['HPLC'],msg => localParseUtterance(waiting,msg,mixed.finalSlots,['HPLC']));
  const pending = waiting.pendingProposal;
  assert.ok(pending);
  const beforeCancel = reports(locked.w,2).length;
  await locked.say(2,'Cancel M2_1');
  assert.equal(reports(locked.w,2).length,beforeCancel+1);
  assert.match(last(locked.w,2),/cancel|removed/i);
  assert.match(last(locked.w,1),/issue is resolved/);
  assert.equal(waiting.pendingProposal,pending);
  assert.equal(waiting.profile.tasks.length,1);
  assert.equal(locked.state().remainingClashesCount,0);
  const stable = reports(locked.w,1).length;
  locked.w.recompute('agent_3');
  assert.equal(reports(locked.w,1).length,stable);
  const follow = setup(); follow.w.addMember('Alex');
  const booking = await follow.say(1,'I need the HPLC for an hour on Tuesday at 11 am. Samples ready Tuesday at 9 am. Finish by Tuesday at 3 pm.');
  await follow.say(2,'I need the HPLC for an hour on Tuesday at 10 am.');
  const me = follow.w.getAgent('agent_1');
  const askMove = async (text,continuation) => (await me.consult(text,follow.state().finalSlots,['HPLC'],
    () => assert.fail('Unexpected model call: '+text),undefined,continuation)).consultation;
  assert.match((await askMove('What changed while I was away?')).reply,/latest schedule update.*\nHPLC:.*11:00/);
  const earlier = await askMove('Can you find me an earlier slot?');
  assert.equal(earlier.proposal.items[0].from,'09:00');
  assert.equal(booking.preferred,26);
  assert.equal(follow.state().finalSlots[booking.id],26);
  assert.match((await askMove('Why did you move my booking?')).reply,/no recorded move/);
  assert.equal(me.pendingProposal.id,earlier.proposal.id);
  const lunch = await askMove('That’s too early. I can only come after lunch.',earlier.proposal.id);
  assert.equal(lunch.proposal.items[0].from,'13:00');
  assert.equal(booking.ready,22);
  assert.throws(()=>me.checkDraft(earlier.proposal.id));
  me.confirmProposal();follow.w.recompute(me.id);
  assert.equal(booking.ready,30);
  assert.equal(follow.state().finalSlots[booking.id],30);
  follow.w.recompute(null);
  assert.match((await askMove('Why was my booking moved?')).reply,/11:00.*13:00.*confirmed an after-lunch start/);
  assert.match((await askMove('Earlier please')).reply,/No earlier slot/);
  assert.equal(me.pendingProposal,null);
  await follow.say(1,'I need the scanner on Wednesday at 10 am for an hour.');
  assert.match((await askMove('Can you find me an earlier slot?')).reply,/Which booking/);
  assert.equal((await askMove('M1_2')).proposal.items[0].task,'M1_2');
  const proposed = me.pendingProposal.items[0];
  assert.equal(proposed.from,'09:30');
  follow.w.addOutage({device:me.profile.tasks[1].device,start:43,end:44},'agent_2');
  assert.throws(()=>me.confirmProposal(),/calendar changed/);
  assert.equal(follow.state().finalSlots.M1_2,44);
  me.discardProposal();
  assert.equal((await askMove('Move M1_2 earlier')).proposal.items[0].from,'08:30');
  me.discardProposal();
  const moved = w.getAgent('agent_1');
  const why = await moved.consult('Why did you move M1_1?',state().finalSlots,[],()=>assert.fail());
  assert.match(why.consultation.reply,/12:00.*13:00.*downtime/);
  const dependent = await moved.consult('Move '+after.id+' earlier',state().finalSlots,[],()=>assert.fail());
  assert.equal(dependent.consultation.requiresConfirm,false);
  const guard = waiting.pendingProposal;
  const protect = await waiting.consult('Can you find me an earlier slot?',locked.state().finalSlots,[],()=>assert.fail());
  assert.equal(protect.consultation.requiresConfirm,false);
  assert.equal(waiting.pendingProposal,guard);
  for (const [phrase,from] of [['half past nine',23],['nine thirty',23],["9 o'clock",22],['9 sharp',22],['two thirty',33]]) {
    const clock = setup();
    const t = await clock.say(1,'I need the HPLC for an hour on Tuesday at ' + phrase);
    assert.equal(t.preferred,from,phrase);
  }
  assert.equal((await setup().say(1,'I need the HPLC for 2 hrs on Tue at 1pm')).preferred,30);
  for (const phrase of ['quarter to ten','quarter past nine']) {
    const guard = setup();
    assert.match(await guard.say(1,'I need the HPLC for an hour on Tuesday at ' + phrase,false),/hour or half hour.*haven.t rounded/i);
  }
  const spoken = setup();
  const question = await spoken.say(1,"I need the scanner on Tuesday morning, but my samples won't be ready until ten. I also need to finish before lunch.",false);
  assert.match(question,/How long.*Tuesday.*10:00.*12:00/i);
  await spoken.say(1,'Three hours',false);
  const run = await spoken.say(1,'An hour and a half');
  assert.equal(run.ready,24);
  assert.equal(run.duration,3);
  assert.equal(run.deadline,28);
  assert.equal(spoken.state().finalSlots[run.id],24);
  const intake = require('../src/intake.js');
  assert.equal(intake.resolveTomorrow('tomorrow morning','2026-12-14','2026-12-16').text,'Thursday morning');
  assert.equal(intake.resolveTomorrow('tomorrow morning','2026-12-14','2026-12-20').text,'Monday morning next week');
  for (const today of ['2026-12-12','2026-12-18','2026-12-27']) assert.ok(intake.resolveTomorrow('tomorrow','2026-12-14',today).clarify);
  const relative = setup();
  const agent = relative.w.getAgent('agent_1');
  const ask = async (message, today) => (await agent.consult(message, {}, [], msg => localParseUtterance(agent,msg),
    undefined, undefined, '2026-12-14', today)).consultation;
  const tomorrow = "I need the HPLC tomorrow morning, but my samples won't be ready until ten. I also need to finish before lunch.";
  assert.match((await ask(tomorrow,'2026-12-18')).reply,/outside/);
  assert.match((await ask('Tuesday','2026-12-18')).reply,/Tuesday.*10:00.*12:00/);
  assert.match((await ask(tomorrow,'2026-12-16')).reply,/Thursday.*10:00.*12:00/);
  const proposal = await ask('90 minutes','2026-12-16');
  assert.equal(proposal.requiresConfirm,true);
  assert.equal(proposal.proposal.items[0].from,'10:00');
  assert.equal(proposal.proposal.items[0].day,3);
  assert.equal(agent.profile.tasks.length,0);
  const correction = setup();
  await correction.say(1,'I need the HPLC for an hour on Tuesday at 9 am. Samples ready Tuesday at 10 am.',false);
  const corrected = await correction.say(1,'10 am');
  assert.equal(corrected.device,'HPLC');
  assert.equal(corrected.duration,2);
  assert.equal(corrected.ready,24);
  assert.equal(correction.state().finalSlots[corrected.id],24);
  for (const limits of ['Samples ready Tuesday at 10 am. Finish by Tuesday at 10:30 am.', 'Samples ready Tuesday at 10 am.', 'Finish by Tuesday at 9:30 am.', 'After M1_99.']) {
    await setup().say(1,'I need the HPLC for an hour on Tuesday at 9 am. '+limits,false);
  }
  console.log('PASS: availability, deadline, dependency, outage, escalation and duration');
})().catch(e => {console.error(e); process.exitCode=1;});
