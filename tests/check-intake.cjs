'use strict';
const assert = require('node:assert/strict');
const intake = require('../src/intake.js');
const { createWorkspaceState } = require('../src/server.cjs');
const { localParseUtterance, extractOpenDevice } = require('../src/llm.cjs');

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

async function checkSpokenRequests() {
  const phrases = [
"Uh, my name is Sylvia, sorry I mean Sophia, and I need the scanner for two hours on Tuesday at 9 am.",
"Could I get the scanner for an hour and a half on Thursday at half past two in the afternoon?",
"I need the microscope on Friday at 2 pm for ninety minutes. The samples won't be ready until 1 pm. I need to be done by 4 pm.",
"Can I grab the HPLC next Tuesday at ten in the morning for an hour?",
"Book the scanner for 2 hours on Friday at 4 pm, actually 3 pm. Finish by 5 pm.",
"Show me three time options for the printer for an hour on Friday. I can't start until 10 am and I need to be done by noon.",
"Can you give me a couple of options for the microscope on Thursday for an hour?",
"Don't book the scanner on Tuesday at 10 am for an hour.",
"I'm Sophia. Can I use the scanner from 9 to 10 am on Tuesday?",
"Is the HPLC free next Tuesday at 9 am for an hour?",
"Could you pencil me in for the scanner on Tuesday at 9 am for 45 minutes?",
"Can I book the microscope on Wednesday around two for an hour?",
"I need the scanner on Tuesday at 9 am for 1 hour or maybe Wednesday at 2 pm instead.",
"I want to book the scanner on Tuesday at 10 am, actually make that Thursday at 2 pm for 1 hour.",
"Book the scanner on Tuesday at 10 am for one hour, but not before 11 am.",
"Show me some options for the scanner for one hour on Tuesday after 1 pm.",
"I need the scanner for 2 hours on Tuesday at 10 am. I can't make it before 11 am.",
"Hey LabPal, my name is Sophia and I need the scanner for an hour on Tuesday at 2 pm.",
"How about the day after tomorrow for an hour on the scanner?"
];
  async function exercise(index) {
    const agent = createWorkspaceState().getAgent('agent_1');
    const {consultation} = await agent.consult(phrases[index],{},[],m=>localParseUtterance(agent,m,{},[]));
    assert.equal(agent.profile.tasks.length,0);
    return {agent,...consultation};
  }
  for (const [i,device,day,from,hours] of [
    [0,'Scanner',1,'09:00',2], [1,'Scanner',3,'14:30',1.5], [2,'Microscope',4,'14:00',1.5],
    [3,'HPLC',6,'10:00',1], [4,'Scanner',4,'15:00',2], [8,'Scanner',1,'09:00',1],
    [13,'Scanner',3,'14:00',1], [17,'Scanner',1,'14:00',1]
  ]) {
    const result = await exercise(i);
    if ([0,8,17].includes(i)) assert.equal(result.agent.profile.name,'Sophia');
    assert.equal(result.proposal.items.length,1);
    const item = result.proposal.items[0];
    assert.deepEqual([item.device,item.day,item.from,item.hours],[device,day,from,hours],phrases[i]);
    if (i===2) assert.deepEqual([item.ready,item.by.time],[90,'16:00']);
  }
  for (const [i,slots] of [[5,[84,85,86]],[6,[60,69,78]],[15,[30,34,38]]]) {
    const result = await exercise(i);
    assert.deepEqual(result.proposal.choices.options,slots);
    assert.equal(result.proposal.choices.selected,null);
  }
  for (const [i,pattern] of [[7,/unchanged/],[9,/Tue W2.*no booking/],[10,/30-minute/],[11,/what time/i],
    [12,/single day/],[14,/limits/],[16,/limits/],[18,/weekdays/]]) {
    const result = await exercise(i);
    assert.equal(result.agent.pendingProposal,null,phrases[i]);
    assert.match(result.reply,pattern);
  }
  const team = createWorkspaceState();
  team.addMember('Pat');
  const owner = team.getAgent('agent_1'), peer = team.getAgent('agent_2');
  const draft = await owner.consult('I need the scanner on Tuesday at 10 am for 1 hour',{},[],m=>localParseUtterance(owner,m,{},[]));
  const id = draft.consultation.proposal.id;
  await owner.consult("Please don't book it",{},[],()=>assert.fail());
  owner.checkDraft(id);
  owner.confirmProposal();
  team.recompute(owner.id);
  team.addOutage({device:'Scanner',start:28,end:30},owner.id);
  const slots = team.buildClientState(owner.id).negotiation.finalSlots;
  for (const agent of [owner,peer]) {
    for (const [time,expected] of [['10 am',/unavailable/],['12 pm',/unavailable/],['1 pm',/no booking/]]) {
      const answer = await agent.consult('Is the scanner available on Tuesday at '+time+' for an hour?',slots,['Scanner'],()=>assert.fail());
      assert.match(answer.consultation.reply,expected);
      assert.equal(agent.pendingProposal,null);
    }
  }
  console.log('PASS: 19 conversational cases, open draft preservation, shared availability and downtime');
}

async function checkCorrections() {
  const cases = [
['Hey LabPal, my name is Sylvia, no, I mean Sophia, and I need the HPLC on Monday, sorry, Tuesday, actually Thursday at 10 am for one hour.'],
['I need the scanner on Tuesday at 9 am, no, 10 am, sorry 11 am for one hour.'],
['I need the scanner for one hour, actually two hours, sorry, three hours on Wednesday at noon.'],
["I don't need the scanner on Tuesday at 9 am for an hour."],
["I'm not asking you to book the scanner on Tuesday at 9 am for one hour."],
["I need the HPLC on Monday at 9 am for one hour and on Thursday next week at 10 am for one hour."],
['Can I use the microscope from 9:30 to 11 am next Monday?'],
["I'm Sophia and I need the HPLC on Tuesday at 2 pm for an hour."],
["My name's Sophia. Could you book the scanner for an hour on Tuesday at ten thirty in the morning?"],
["I need a scanner for two hours on Monday at three in the afternoon, no, at four in the afternoon."],
["I need the HPLC on Monday for an hour","actually Tuesday instead", "at 10 am"],
["I need the scanner for one hour on Tuesday at 10 am", "actually make that 11 am"],
["I need a scanner for Tuesday for two hours", "I can't start until 10 am, and I need to be done by 2 pm.", "Show me some options"],
["Show me three options for the scanner on Tuesday for 1 hour","not the first, the second one please"],
["I need the scanner Tuesday at 10 am for one hour.","actually I can't come before noon."],
["Could you book the HPLC for ninety minutes on Wednesday at 10:30 am?"],
["I need a scanner for one hour on Tuesday at 10 am", "don't cancel that", "What is my schedule?"],
["Can I use the HPLC on Tuesday from 9 to 11 am?"],
["Hello LabPal, my name is Sophia. I need to use the lab for the Membrane A experiment."],
["I need the scanner for an hour at 2 pm on Monday. Actually, scratch that. Make it Wednesday at 11 am."],
["I need the scanner on Tuesday at 9 am for one hour or two hours."],
["I need the scanner Friday at 9:15 am for an hour."],
["Can you tell me what you need from me to book the scanner?"],
["I need the scanner for an hour on Tuesday at 10 am. Actually make it 90 minutes."],
["Show me three options for the scanner on Tuesday for 1 hour", "the second one, actually I meant the first one"],
["Show me options for the scanner for 1 hour on Tuesday", "not Tuesday, Wednesday please"],
["I need the scanner on Monday at 10 am for one hour", "Can you make it half an hour later?"],
["Hi LabPal, this is Sophia. Could you give me some options for the HPLC on Tuesday for 2 hours?"],
["I need the scanner next Wednesday morning for an hour. Samples ready Tuesday at 3 pm this week."],
["I need the scanner on Tuesday at 11 am for 1 hour. Finish by 12 pm.", "Make it 12 pm instead."],
["Could I grab the HPLC for an hour at ten on Tuesday morning?"],
["I need the scanner on Monday at 9 am for an hour. I can't do Monday."],
["I need the scanner at 2 pm Tuesday for a couple of hours."],
["Show me some times for the scanner for an hour on Tuesday", "the 12:30 one please"],
];
  const expected = {
    0:[3,'10:00',1], 1:[1,'11:00',1], 2:[2,'12:00',3], 6:[5,'09:30',1.5],
    7:[1,'14:00',1], 8:[1,'10:30',1], 9:[0,'16:00',2], 10:[1,'10:00',1],
    11:[1,'11:00',1], 12:[1,undefined,2], 13:[1,'12:30',1], 14:[1,undefined,1],
    15:[2,'10:30',1.5], 16:[1,'10:00',1], 17:[1,'09:00',2], 19:[2,'11:00',1],
    23:[1,'10:00',1.5], 24:[1,'08:00',1], 25:[2,undefined,1], 26:[0,'10:30',1],
    27:[1,undefined,2], 29:[1,'11:00',1], 30:[1,'10:00',1], 32:[1,'14:00',2], 33:[1,'12:30',1]
  };
  for (const [i,turns] of cases.entries()) {
    const agent = createWorkspaceState().getAgent('agent_1');
    let last, old;
    for (const text of turns) {
      old = agent.pendingProposal?.id;
      last = (await agent.consult(text,{},[],m=>localParseUtterance(agent,m,{},[]),undefined,old)).consultation;
      assert.equal(agent.profile.tasks.length,0,text);
    }
    const draft = agent.pendingProposal;
    if ([0,7,8,18,27].includes(i)) assert.equal(agent.profile.name,'Sophia');
    if (!expected[i]) {
      assert.equal(draft,null,turns.join(' / '));
      assert.match(last.reply,/unchanged|which|choose|tell me|day|week/i);
      continue;
    }
    assert.equal(draft.items.length,1);
    const item = draft.items[0];
    assert.equal(item.device, /HPLC/i.test(turns[0]) ? 'HPLC' : i===6 ? 'Microscope' : 'Scanner');
    assert.deepEqual([item.day,item.from,item.hours],expected[i],turns.join(' / '));
    if (i===12) assert.deepEqual(draft.choices.options,[24,26,28]);
    if (i===14) assert.ok(draft.choices.options.every(n=>n>=28));
    if (i===29) { assert.equal(old,draft.id); assert.match(last.reply,/limits/); }
    if (i===11) {
      assert.throws(()=>agent.checkDraft(old),/no longer current/);
      agent.confirmProposal();
      assert.equal(agent.profile.tasks.length,1);
      assert.equal(agent.profile.tasks[0].preferred,26);
    }
  }
  console.log('PASS: 34 speech and context cases, including draft replacement and confirmation');
}

async function check() {
  await checkCorrections();
  await checkSpokenRequests();
  for (const phrase of ['Hey laptop!', 'Hi Lap Top', 'Hello, laptop.', 'Hi love pal','Hi, Love Pal!', 'Hey lap pal','Hello Lab Paul','HI LOVEPAL','Hi, LabPal', 'Hi lab-pal']) {
    const clean = intake.cleanSpeech(phrase);
    assert.ok(intake.isGreeting(clean), clean);
    assert.equal(intake.cleanSpeech(clean),clean);
  }
  for (const phrase of ['I love Pal', 'I need a laptop', 'Book Lab Paul on Monday', 'My name is Love Pal', 'Hi, I love palm trees']) {
    assert.equal(intake.cleanSpeech(phrase),phrase);
  }
  for (const start of ['Hey laptop, ', 'Laptop, ', 'Hi Lap Top ']) {
    assert.equal(intake.cleanSpeech(start + 'I need a laptop'), 'Hi LabPal, I need a laptop');
  }
  assert.equal(intake.cleanSpeech('Book a laptop for Tuesday'), 'Book a laptop for Tuesday');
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
