'use strict';
const assert = require('node:assert/strict');
const {createWorkspaceState} = require('../src/server.cjs');
const {localParseUtterance} = require('../src/llm.cjs');
const {slotChoice,reconcileLive} = require('../src/agents.js');

(async () => {
  const caption = 'Show me three time options for the scanner four. 1:00 on Tuesday.';
  const intent = 'Show me time options for scanner for 1 hour on Tuesday.';
  assert.equal(reconcileLive(caption,intent),'Show me three time options for the scanner for 1 hour on Tuesday.');
  assert.equal(reconcileLive(caption,intent,['Scanner Four']),caption);
  assert.equal(reconcileLive(caption,'I need the scanner for 2 hours.'),caption);
  assert.equal(reconcileLive(caption,undefined),caption);
  const w = createWorkspaceState();
  w.addMember('Blair');
  const a = w.getAgent('agent_1'), b = w.getAgent('agent_2');
  const slots = () => w.buildClientState(a.id).negotiation.finalSlots;
  const consult = async (agent,text,allowParse=false,continuation) => {
    const before = structuredClone(slots());
    const {consultation} = await agent.consult(text,slots(),w.getSharedDevices(),
      m=>allowParse ? localParseUtterance(agent,m,slots(),w.getSharedDevices()) : assert.fail('Unexpected parser: '+text),
      undefined,continuation);
    assert.deepEqual(slots(),before);
    return consultation;
  };
  function confirm(agent) {
    const result = agent.confirmProposal(w.getSharedDevices());
    w.registerDiscovered(result.discoveredDevices,result.labName);
    w.recompute(agent.id);
  }
  const ask = (text,...args) => consult(a,text,...args);
  assert.match((await ask(caption)).reply,/time or a duration/);
  assert.equal(a.pendingProposal,null);
  assert.equal(a.scheduleContext,null);
  await ask('I need the scanner for one hour on Tuesday');
  assert.ok(a.getPrivateState().canSuggest);
  const draft = (await ask('Show time options')).proposal;
  assert.equal(draft.choices.selected,null);
  assert.equal(draft.choices.options.length,3);
  assert.equal(a.issuedIds.size,0);
  assert.equal(a.sharePacket().requests.length,0);
  assert.equal(b.pendingProposal,null);
  assert.throws(()=>confirm(a),/Choose a time/);
  const selection = await ask("I'll take the second one",false,draft.id);
  assert.equal(selection.proposal.choices.selected,1);
  assert.throws(()=>a.checkDraft(draft.id));
  assert.throws(()=>a.checkDraft());
  for (const q of ['not the second','option 4','first or second','yes','confirm','17:30']) {
    assert.equal((await ask(q)).proposal,null);
    assert.equal(a.pendingProposal.id,selection.proposal.id);
  }
  for (const [q,n] of [['第二个',1],['option one, actually the third one',2],['the earliest',0],['last',2],['option three',2],['12:30 p.m.',1],['the first one',0]]) {
    assert.equal((await ask(q)).proposal.choices.selected,n,q);
    assert.equal(a.profile.tasks.length,0);
  }
  await consult(b,'Book the scanner on Tuesday at 8 am for one hour',true);
  confirm(b);
  assert.throws(()=>confirm(a),/calendar changed/);
  assert.match((await ask('Option 1')).reply,/calendar changed/);
  assert.equal(a.profile.tasks.length,0);
  await ask('Show other times');
  assert.equal(a.pendingProposal.choices.options[0],22);
  await ask('the latest');
  confirm(a);
  assert.equal(slots().M1_1,38);
  const before = structuredClone(a.profile.tasks);
  const alt = await ask('Show earlier options for M1_1');
  assert.deepEqual(alt.proposal.choices.options,[37,36,35]);
  assert.throws(()=>confirm(a),/Choose a time/);
  assert.equal(slotChoice('the earliest',alt.proposal.choices.options),2);
  await ask('Pick option 2');
  assert.deepEqual(a.profile.tasks,before);
  confirm(a);
  assert.equal(slots().M1_1,36);
  const focused = await ask('Show time options for M1_1');
  assert.ok(!focused.proposal.choices.options.includes(36));
  a.discardProposal();
  await ask('I need the printer for one hour on Thursday at 10 am. Samples ready Thursday at 9 am. Finish by Thursday at 11 am.',true);
  const bounded = await ask('Show options');
  assert.deepEqual(bounded.proposal.choices.options,[62,63,64]);
  await ask('Option 2');
  confirm(a);
  assert.equal(slots().M1_2,63);
  assert.equal(a.profile.tasks[1].deadline,66);
  assert.equal(a.profile.tasks[1].ready,62);
  assert.match((await ask('Show options')).reply,/Which booking/);
  const second = await ask('M1_2');
  assert.deepEqual(second.proposal.choices.options,[62,64]);
  w.addOutage({device:a.profile.tasks[1].device,start:62,end:63},b.id);
  assert.match((await ask('option one')).reply,/calendar changed/);
  assert.equal(slots().M1_2,63);
  a.discardProposal();
  const direct = await ask('Show me three time options for the scanner for an hour on Tuesday. Samples ready Tuesday at 10 am. Finish by Tuesday at 1 pm.');
  assert.deepEqual(direct.proposal.choices.options,[24,26,28]);
  assert.equal((await ask('Hey LabPal, pick option one')).proposal.choices.selected,0);
  assert.equal(a.profile.tasks.length,2);
  console.log('PASS: private suggestions, selections, constraints, stale options and explicit confirmation');
})().catch(error=>{console.error(error);process.exitCode=1;});
