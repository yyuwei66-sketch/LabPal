'use strict';
const assert = require('node:assert/strict');
const A = require('../src/agents.js');
const N = require('../src/negotiate.js');
const LLM = require('../src/llm.cjs');
const { createWorkspaceState } = require('../src/server.cjs');

// 1. Unified AuraAgent class
const testProfiles = require('./fixtures.cjs').profiles();
const testAgents = A.createAgents(testProfiles);
assert.equal(testAgents.length, 3);
for (const ag of testAgents) assert.ok(ag instanceof A.AuraAgent);

// 2. Strict Agent-to-Agent Envelope Validator blocks free-text leaks
assert.throws(() => N.validateEnvelope({
  v: 1, round: 1, id: 'm-bad', from: 'agent_A', to: 'agent_W', type: 'OFFER', ts: 1,
  body: { chatText: 'secret doctor appointment' }
}), /Forbidden body key/);

assert.throws(() => N.validateEnvelope({
  v: 1, round: 1, id: 'm-bad2', from: 'agent_A', to: 'agent_W', type: 'OFFER', ts: 1,
  body: { reasonCode: 'Because my supervisor is angry' }
}), /Invalid reasonCode/);

// 3. ZERO ADVANCE DOMAIN LEAKAGE ON BLANK STARTUP
const blankStore = createWorkspaceState();
const initialState = blankStore.buildClientState('agent_1');
assert.deepEqual(initialState.devices, [], 'Zero pre-configured instruments on startup');
assert.equal(initialState.directory.length, 1, 'Starts with 1 generic blank member');
assert.equal(initialState.directory[0].name, 'Member 1');
assert.equal(initialState.totalTasksCount, 0);
assert.equal(blankStore.loadPreset, undefined);
assert.deepEqual(A.labFromPackets([]).devices, []);
assert.deepEqual(initialState.negotiation.pressureMap, {});
const blankJson = JSON.stringify(initialState);
for (const forbidden of ['Fume hood', 'Rotary evaporator', 'HPLC', 'UV-Vis', 'NMR', 'Aisha', 'Wei Jie', 'Nurul', 'XMUM']) {
  assert.ok(!blankJson.includes(forbidden), 'Advance domain concept leaked before intake: ' + forbidden);
}

// 4. OPEN-DOMAIN DISCOVERY (Robotics Lab: 3D Printer & Laser Cutter + Synonym Alignment + Clash Resolution!)
const ag1 = blankStore.getAgent('agent_1');
const msg1 = 'Hi, my name is Leo in the Robotics Lab. I need 4 hours on the 3D Printer Monday morning for chassis printing, then 3 hours on the Laser Cutter Tuesday morning by Friday, and I have class Wednesday afternoon.';
const parsed1 = LLM.localParseUtterance(ag1, msg1, {}, blankStore.getSharedDevices());
const consult1 = ag1.receiveConsultation(parsed1, msg1);
assert.equal(consult1.state, 'ReadBack');
const conf1 = ag1.confirmProposal(blankStore.getSharedDevices());
blankStore.registerDiscovered(conf1.discoveredDevices, conf1.labName);
blankStore.recompute('agent_1');

const afterMember1 = blankStore.buildClientState('agent_1');
assert.equal(afterMember1.viewer.profile.name, 'Leo', 'Concluded Member 1 name dynamically');
assert.equal(afterMember1.labName, 'Robotics Lab', 'Concluded workspace name dynamically');
assert.deepEqual(afterMember1.devices, ['3D Printer', 'Laser Cutter'], 'Concluded non-chemistry equipment dynamically');
assert.equal(afterMember1.viewer.profile.tasks.length, 2);
assert.deepEqual(afterMember1.viewer.profile.tasks[1].deps, ['M1_1'], 'Sequential "then" linked M1_2 -> M1_1');

// Add Member 2 dynamically ("+ Member") who uses a synonym ("3D printing machine") overlapping Monday morning!
const addedState = blankStore.addMember();
assert.equal(addedState.directory.length, 2);
const ag2 = blankStore.getAgent('agent_2');
const msg2 = 'My name is Maya, a PhD student. I need 3 hours on the 3D printing machine Monday morning before Tuesday, and I have a meeting Tuesday afternoon.';
const parsed2 = LLM.localParseUtterance(ag2, msg2, addedState.negotiation.finalSlots, blankStore.getSharedDevices());
ag2.receiveConsultation(parsed2, msg2);
const conf2 = ag2.confirmProposal(blankStore.getSharedDevices());
blankStore.registerDiscovered(conf2.discoveredDevices, conf2.labName);
blankStore.recompute('agent_2');

const afterMember2 = blankStore.buildClientState('agent_1');
assert.deepEqual(afterMember2.devices, ['3D Printer', 'Laser Cutter'], 'Synonym "3D printing machine" aligned to "3D Printer"');
assert.equal(afterMember2.negotiation.initialClashesCount, 1, 'Detected clash on dynamically concluded 3D Printer');
assert.equal(afterMember2.negotiation.remainingClashesCount, 0, 'Negotiated 3D Printer clash to 0');
assert.deepEqual(afterMember2.negotiation.auditErrors, []);
assert.ok(!JSON.stringify(blankStore.buildClientState('agent_2').viewer).toLowerCase().includes('class'), 'Leo private class block never leaked to Maya');

// 5. Privacy Isolation + Outage Renegotiation
const store = createWorkspaceState(testProfiles);
const agA = store.getAgent('agent_A');
const utterance = 'I have a private doctor appointment Monday morning from 8 to 12.';
const parsed = LLM.localParseUtterance(agA, utterance, store.buildClientState('agent_A').negotiation.finalSlots, store.getSharedDevices());
const consult = agA.receiveConsultation(parsed, utterance);
assert.equal(consult.state, 'ReadBack');

const weiViewBefore = JSON.stringify(store.buildClientState('agent_W'));
assert.ok(!weiViewBefore.toLowerCase().includes('doctor'));

agA.confirmProposal(store.getSharedDevices());
store.recompute('agent_A');

const aishaStateAfter = store.buildClientState('agent_A');
assert.equal(aishaStateAfter.negotiation.remainingClashesCount, 0);
assert.deepEqual(aishaStateAfter.negotiation.auditErrors, []);
assert.ok(aishaStateAfter.negotiation.finalSlots.A1 >= 8);

const weiStateAfter = store.buildClientState('agent_W');
assert.ok(!JSON.stringify(weiStateAfter.viewer).toLowerCase().includes('doctor'));
assert.ok(!JSON.stringify(weiStateAfter.publicCalendar).toLowerCase().includes('doctor'));
assert.ok(!JSON.stringify(weiStateAfter.negotiation.rawLog).toLowerCase().includes('doctor'));

const outageRes = store.addOutage({ device: 'HPLC', start: 20, end: 32 }, 'agent_W');
assert.equal(outageRes.state.negotiation.remainingClashesCount, 0);
assert.deepEqual(outageRes.state.negotiation.auditErrors, []);

// 6. Frontend DOM ID & Zero Hardcoded Equipment in index.html Verification
const fs = require('node:fs');
const html = fs.readFileSync(require.resolve('../src/index.html'), 'utf8');
const js = fs.readFileSync(require.resolve('../src/app.js'), 'utf8');
assert.doesNotMatch(html + js, /load demo preset|\/api\/preset|demoProfiles|benchmarkTable/i);
assert.equal(A.emptyProfiles()[0].chat.length, 0);
assert.ok(outageRes.state.negotiation.timeline.every(event => event.time <= Date.now()));
const ids = [...js.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]);
const missing = ids.filter(id => !html.includes(`id="${id}"`) && !js.includes(`id="${id}"`));
assert.deepEqual(missing, [], 'Missing DOM IDs: ' + missing.join(', '));
for (const chem of ['Fume hood', 'Rotary evaporator', 'HPLC', 'UV-Vis', 'NMR', 'XMUM']) {
  assert.ok(!html.includes(chem), 'index.html still contains pre-assumed domain string: ' + chem);
}

console.log('All LabPal domain-agnostic tests passed: 0 advance leaks, dynamic equipment & identity conclusion, synonym alignment, clash negotiation, privacy isolation, and', new Set(ids).size, 'DOM IDs verified.');
