'use strict';
const assert = require('node:assert/strict');
const intake = require('./intake.js');
const { createWorkspaceState } = require('./server.cjs');
const { localParseUtterance, extractOpenDevice } = require('./llm.cjs');

const workspace = createWorkspaceState();
const member = workspace.getAgent('agent_1');
const transcript = 'play lepau my name is Sylvia and I want to talk to you about my schedule so I have to do the lap using the Labs instrument amongday 1:00 p.m. Tuesday p.m. and I also got a lot of sales to do on Wednesday so I am going to use the lab not a Wednesday but full-time on Thursday';

async function say(raw, revision) {
  const slots = workspace.buildClientState(member.id).negotiation.finalSlots;
  const catalog = workspace.getSharedDevices();
  const result = await member.consult(intake.cleanSpeech(raw), slots, catalog,
    text => localParseUtterance(member, text, slots, catalog), revision);
  return result.consultation;
}

async function checkPlanningHelp() {
  const greeting = 'Hello okay laptop we are going to schedule my experiment for the upcoming next week so what do you need from me right now';
  assert.equal(extractOpenDevice(greeting), null);
  assert.equal(extractOpenDevice('I need to book a scanner Tuesday afternoon'), 'Scanner');
  assert.equal(extractOpenDevice('I need the laptop for 2 hours'), 'Laptop');
  assert.equal(intake.cleanSpeech('I need a laptop'), 'I need a laptop');
  assert.match(intake.cleanSpeech(greeting), /^Hi LabPal,/);
  for (const text of [
    greeting,
    'I want to schedule an experiment next week. What information should I provide?',
    'Hey LabPal so what details do you need from us for the scanner on Monday',
    'I need help planning my experiment',
    'I need to schedule my experiment next week',
    'How do I book the scanner on Tuesday?',
  ]) {
    const parsed = localParseUtterance(member, text, {}, ['Scanner','Laptop']);
    assert.deepEqual(parsed.items, [], text);
    const reply = await say(text);
    assert.equal(reply.requiresConfirm, false, text);
    assert.match(reply.reply, /equipment|instrument/i);
    assert.equal(member.pendingProposal, null);
    assert.equal(member.profile.tasks.length, 0);
    assert.deepEqual(workspace.getSharedDevices(), []);
  }
  const help = await say(greeting);
  assert.match(help.reply, /next week/i);
  const follow = await say('I need the scanner for two hours on Tuesday afternoon');
  assert.equal(follow.proposal.items[0].device, 'Scanner');
  assert.equal(follow.proposal.items[0].day, 6);
  assert.equal(follow.proposal.items[0].from, '13:00');
  assert.equal((await say('What else do you need from me')).requiresConfirm, false);
  assert.deepEqual(member.pendingProposal, follow.proposal);
  member.discardProposal();
  await say(greeting);
  for (const detail of ['HPLC', 'two hours']) {
    assert.equal((await say(detail)).requiresConfirm, false);
  }
  const staged = await say('Thursday morning');
  assert.deepEqual(staged.proposal.items.map(t=>[t.device,t.day,t.hours]), [['HPLC',8,2]]);
  member.discardProposal();
}

async function checkIncompleteBooking() {
  const request = 'Hello Labpal, My name is Sylvia. I need to use the lab for the Membrane A experiment.';
  const ag = createWorkspaceState().getAgent('agent_1');
  const turn = async text => (await ag.consult(intake.cleanSpeech(text), {}, [],
    t => localParseUtterance(ag, t))).consultation;
  assert.equal(extractOpenDevice(request), null);
  assert.equal(localParseUtterance(ag, request).items.length, 0);
  const first = await turn(request);
  assert.equal(ag.profile.name, 'Sylvia');
  assert.match(first.reply, /Sylvia.+Membrane A/i);
  assert.match(first.reply, /instrument|equipment/i);
  assert.doesNotMatch(first.reply, /reserve|confirm|Mon(?:day)?\b|2h|08:00/i);
  assert.equal(first.requiresConfirm, false);
  assert.match((await turn('The scanner')).reply, /how long|how many hours/i);
  assert.match((await turn('Three hours')).reply, /day/i);
  assert.match((await turn('Thursday')).reply, /time/i);
  assert.equal(ag.pendingProposal, null);
  const draft = await turn('At 2 pm');
  assert.equal(draft.requiresConfirm, true);
  assert.match(draft.reply, /Membrane A/);
  assert.deepEqual(draft.proposal.items.map(t => [t.title, t.device, t.day, t.from, t.hours]),
    [['Membrane A experiment','Scanner',3,'14:00',3]]);
  assert.equal(ag.profile.tasks.length, 0);
  ag.confirmProposal();
  assert.equal(ag.profile.tasks[0].title, 'Membrane A experiment');
  for (const message of ['I need the scanner', 'Book the scanner for two hours',
    'Use the scanner on Friday afternoon', 'I need 2 hours on the scanner Tuesday',
    'I need to use the lab for 3 hours on Friday morning']) {
    const isolated = createWorkspaceState().getAgent('agent_1');
    const {consultation} = await isolated.consult(message, {}, [], t => localParseUtterance(isolated,t));
    assert.equal(consultation.requiresConfirm, false, message);
    assert.ok(consultation.reply.includes('?'), message);
    assert.equal(isolated.pendingProposal, null);
  }
}

async function check() {
  for (const phrase of ['Hi love pal','Hi, Love Pal!', 'Hey lap pal','Hello Lab Paul','HI LOVEPAL','Hi, LabPal', 'Hi lab-pal']) {
    const clean = intake.cleanSpeech(phrase);
    assert.ok(intake.isGreeting(clean), clean);
    assert.equal(intake.cleanSpeech(clean),clean);
  }
  for (const phrase of ['I love Pal', 'I need a laptop', 'Book Lab Paul on Monday', 'My name is Love Pal', 'Hi, I love palm trees']) {
    assert.equal(intake.cleanSpeech(phrase),phrase);
  }
  const greeter = createWorkspaceState().getAgent('agent_1');
  const greet = () => greeter.consult('Hi love pal',{},[],()=>assert.fail('Greeting should not require parsing'));
  assert.match((await greet()).consultation.reply,/Hi! I'm LabPal/);
  assert.equal(greeter.pendingProposal,null);
  const requestWithGreeting = 'Hey love pal, I need the HPLC for an hour on Tuesday at 9 am.';
  const result = await greeter.consult(requestWithGreeting,{},[],t=>localParseUtterance(greeter,t,{},[]));
  assert.equal(result.consultation.proposal.items[0].device,'HPLC');
  const draftId = greeter.pendingProposal.id;
  await greet();
  assert.equal(greeter.pendingProposal.id,draftId);
  await checkIncompleteBooking();
  await checkPlanningHelp();
  assert.equal(intake.cleanSpeech('um I I need two hours no three hours Monday sorry Tuesday at 1 pm I mean 2 pm'),
    'I need three hours Tuesday at 2 pm');
  assert.equal(intake.cleanSpeech('my name is Sylvia, sorry, I mean Sophia'), 'My name is Sophia');
  assert.equal(intake.cleanSpeech('my name is S O P H I A'), 'My name is Sophia');
  assert.equal(intake.introduction('I need a scanner Monday and my name is Sophia').rest, 'I need a scanner Monday');
  const plan = intake.schedule('I need the scanner for 2 hours on Monday at 1pm and Tuesday afternoon', null, [], s => s);
  assert.deepEqual(plan.items.map(t => [t.day, t.device, t.from]), [[0,'scanner','13:00'], [1,'scanner','13:00']]);
  assert.equal(intake.cleanSpeech('not Wednesday but all day on Thursday'), 'All day on Thursday, not Wednesday');
  assert.equal(intake.introduction('Do not call me Alex'), null);
  const row = ['my name is Sylvia','my name is Sophia'].map(transcript => ({transcript}));
  assert.equal(intake.recognize(row, 'Member 1'), row[0].transcript);
  assert.equal(intake.recognize(row, 'Sophia'), row[1].transcript);

  const initial = await say(transcript);
  assert.equal(member.profile.name, 'Sylvia');
  assert.match(initial.reply, /Monday at 13:00, Tuesday afternoon, Thursday all day\. Skip Wednesday/);
  assert.match(initial.reply, /which instrument.+how many hours/);
  assert.equal(member.pendingProposal, null);
  const corrected = await say('My name is Sophia, not Sylvia.');
  assert.equal(member.profile.name, 'Sophia');
  assert.doesNotMatch(corrected.reply, /Sylvia|Member 1/);
  assert.match(corrected.reply, /Monday at 13:00/);
  const first = await say('HPLC');
  assert.match(first.reply, /how many hours/);
  const draft = await say('two hours each');
  assert.match(draft.reply, /Sophia.+HPLC/);
  assert.deepEqual(draft.proposal.items.map(t=>[t.day, t.from, t.hours]), [[0,'13:00',2],[1,'13:00',2],[3,'08:00',10]]);
  assert.equal(member.profile.tasks.length, 0);
  const edited = await say(draft.proposal.requestText, draft.proposal.id);
  assert.deepEqual(edited.proposal.items, draft.proposal.items);
  member.confirmProposal();
  assert.deepEqual(workspace.recompute(member.id).split('\n'), [
    'HPLC: Mon W1 · 13:00–15:00.', 'HPLC: Tue W1 · 13:00–15:00.', 'HPLC: Thu W1 · 08:00–18:00.'
  ]);
  const query = await say('Can you tell me my schedule for Monday and Tuesday?');
  assert.match(query.reply, /Mon W1.+Tue W1/);
  assert.doesNotMatch(query.reply, /Thu W1/);
  assert.equal(member.pendingProposal, null);

  workspace.reset();
  const another = workspace.getAgent('agent_1');
  const text = intake.cleanSpeech('my name is Sophia and I want to talk about my schedule I need two hours on the scanner Monday at one pm and I have a meeting on Wednesday afternoon');
  const {consultation} = await another.consult(text, {}, [], t => localParseUtterance(another, t));
  assert.equal(another.profile.name, 'Sophia');
  assert.deepEqual(consultation.proposal.items.map(t => t.kind), ['add_task','unavailable']);
  assert.equal(consultation.proposal.items[0].from, '13:00');
  assert.equal(consultation.proposal.items[1].day, 2);
  assert.equal(another.profile.tasks.length, 0);
  console.log('Intake checks passed for speech repairs, name correction, missing details, revisions, schedule and busy time.');
}
check().catch(error => { console.error(error); process.exitCode = 1; });
