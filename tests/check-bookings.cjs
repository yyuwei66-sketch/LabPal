'use strict';
const assert = require('node:assert/strict');
const A = require('../src/agents.js');
const N = require('../src/negotiate.js');
const { localParseUtterance } = require('../src/llm.cjs');

const [member] = A.createAgents();
const devices = ['Scanner'];
const schedule = () => N.runNegotiation([member], { commitToAgents: false }).finalSlots;
const parse = text => localParseUtterance(member, text, schedule(), devices);
function propose(text, revisionOf) {
  const before = structuredClone(member.profile.tasks);
  const result = member.receiveConsultation(parse(text), text, revisionOf);
  assert.deepEqual(member.profile.tasks, before, 'Draft changed a confirmed booking');
  return result;
}
function confirm(draft) {
  assert.ok(draft.requiresConfirm, draft.reply);
  member.checkDraft(draft.proposal.id);
  member.confirmProposal(devices);
  assert.throws(() => member.checkDraft(draft.proposal.id), /no longer current/);
}
function reject(text) {
  const draft = propose(text);
  assert.equal(draft.requiresConfirm, false, text);
  assert.ok(draft.reply);
}

confirm(propose('I need 2 hours on the scanner Monday morning.'));
const draft = propose('Change my scanner booking from Monday to Wednesday 14:30');
assert.deepEqual(draft.proposal.items, [{ kind: 'object', task: 'M1_1', day: 2, from: '14:30' }]);
assert.equal(propose('Move M1_1 to Friday at 9:15', draft.proposal.id).requiresConfirm, false);
assert.deepEqual(member.pendingProposal, draft.proposal);
const revised = propose('Move M1_1 to Wednesday 3 pm instead of Monday', draft.proposal.id);
assert.throws(() => member.checkDraft(draft.proposal.id), /no longer current/);
assert.throws(() => propose('Cancel M1_1', draft.proposal.id), /draft has changed/);
assert.deepEqual(schedule(), { M1_1: 0 });
confirm(revised);
assert.deepEqual(schedule(), { M1_1: 54 });
assert.equal(member.profile.tasks[0].duration, 4);

for (const text of [
  'Move M1_1 to Friday at 5 pm', 'Move M1_1 to Friday at 7 am',
  'Move M1_1 to Friday 10:15', 'Move M1_1 to Saturday',
  'What happens if I cancel scanner?', 'Cancel scanner M1_9', 'Cancel M1_1 and M1_9', 'Do not cancel scanner'
]) reject(text);
assert.deepEqual(schedule(), { M1_1: 54 });
assert.equal(parse('Move M1_1 to next week Monday').items[0].day, 5);
assert.equal(parse('Move M1_1 to Friday').items[0].from, '15:00');
assert.equal(parse('Move M1_1 from 10 am to 3 pm on Friday').items[0].from, '15:00');
assert.equal(parse('Move M1_1 from Monday to next Wednesday 2pm').items[0].day, 7);
assert.equal(parse('Move M1_1 to Wed W2 at 3 pm').items[0].day, 7);
const secondMember = A.createAgents(require('./fixtures.cjs').profiles())[1];
const moveW2 = localParseUtterance(secondMember, 'Move W2 to Friday morning').items[0];
assert.equal(moveW2.task, 'W2');
assert.equal(moveW2.day, 4);
assert.equal(parse('Scanner maintenance Thursday morning').items[0].kind, 'outage');
confirm(propose('Repeat M1_1 Thursday morning'));
assert.deepEqual(schedule(), { M1_1: 54, M1_2: 60 });
assert.deepEqual(member.profile.tasks[1].deps, ['M1_1']);
reject('Cancel scanner');
reject('Cancel M1_1 and M1_2');
reject('Move scanner to Friday');
for (const item of [{kind:'cancel'}, {kind:'cancel',device:'Scanner'}, {kind:'cancel',task:'M2_1'}]) {
  const result = member.receiveConsultation({ intent: 'cancel', items: [item] }, 'Cancel');
  assert.equal(result.requiresConfirm, false);
}
propose('Cancel M1_2');
member.discardProposal();
assert.deepEqual(schedule(), { M1_1: 54, M1_2: 60 });
confirm(propose('Cancel M1_2'));
confirm(propose('Repeat M1_1 Friday morning'));
reject('Cancel M1_2');
assert.deepEqual(schedule(), { M1_1: 54, M1_3: 80 });
confirm(propose('Cancel M1_3'));
confirm(propose('Set the deadline for M1_1 to Thursday at 10:30 am'));
assert.equal(member.profile.tasks[0].deadline, 65);
confirm(propose('Cancel M1_1'));
assert.deepEqual(schedule(), {});
assert.equal(member.profile.tasks.length, 0);
console.log('Booking checks passed for draft revisions, time changes, repeat, cancellation, stale IDs and deadlines.');
