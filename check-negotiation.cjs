'use strict';
const assert = require('node:assert/strict');
const A = require('./agents.js');
const N = require('./negotiate.js');
const LLM = require('./llm.cjs');
const { createWorkspaceState } = require('./server.cjs');

// 1. Unified AuraAgent class instantiated for all 3 students
const profiles = A.demoProfiles();
const agents = A.createAgents(profiles);
assert.equal(agents.length, 3);
for (const ag of agents) assert.ok(ag instanceof A.AuraAgent);

// 2. Envelope validator actively blocks free-text or unknown fields
assert.throws(() => N.validateEnvelope({
  v: 1, round: 1, id: 'm-bad', from: 'agent_A', to: 'agent_W', type: 'OFFER', ts: 1,
  body: { chatText: 'secret doctor appointment' }
}), /Forbidden body key/);

assert.throws(() => N.validateEnvelope({
  v: 1, round: 1, id: 'm-bad2', from: 'agent_A', to: 'agent_W', type: 'OFFER', ts: 1,
  body: { reasonCode: 'Because my supervisor is angry' }
}), /Invalid reasonCode/);

// 3. Initial negotiation: 4 clashes -> 0 clashes, 0 engine errors, 30 conserved credits
const neg = N.runNegotiation(agents);
assert.equal(neg.initialClashes.length, 4);
assert.equal(neg.remainingClashes.length, 0);
assert.deepEqual(neg.auditErrors, []);
assert.deepEqual(neg.missedDeadlines, []);
const creditSum = Object.values(neg.finalCredits).reduce((a, b) => a + b, 0);
assert.equal(creditSum, 30);

// 4. Zero private text in rawLog
const rawDump = JSON.stringify(neg.rawLog);
for (const p of profiles) {
  for (const secret of [...p.privateNotes, ...p.unavailable.map(u => u.reason), ...p.tasks.map(t => t.title), p.name]) {
    assert.ok(!rawDump.includes(secret), 'Private text leaked into Agent-to-Agent log: ' + secret);
  }
}

// 5. Partner Protocol (Human -> Agent ReadBack -> Confirm -> Renegotiation) & API Privacy Isolation
const store = createWorkspaceState();
const agA = store.getAgent('agent_A');
const utterance = 'I have a private doctor appointment Monday morning from 8 to 12.';
const parsed = LLM.localParseUtterance(agA, utterance, store.buildClientState('agent_A').negotiation.finalSlots);
const consult = agA.receiveConsultation(parsed, utterance);

assert.equal(consult.state, 'ReadBack');
assert.equal(consult.requiresConfirm, true);

// Before confirmation, Monday 08:00 booking has not moved yet, and Wei Jie sees zero private info
const weiViewBefore = JSON.stringify(store.buildClientState('agent_W'));
assert.ok(!weiViewBefore.toLowerCase().includes('doctor'), 'Private chat leaked to Wei Jie before confirm');

// Confirm ReadBack -> updates private memory & renegotiates
agA.confirmProposal();
store.recompute('agent_A');

const aishaStateAfter = store.buildClientState('agent_A');
assert.equal(aishaStateAfter.negotiation.remainingClashesCount, 0);
assert.deepEqual(aishaStateAfter.negotiation.auditErrors, []);
// A1 must no longer start on Monday morning (slots 0..7)
assert.ok(aishaStateAfter.negotiation.finalSlots.A1 >= 8, 'A1 respected new Monday 08:00-12:00 unavailable window');

// Wei Jie and public calendar still have ZERO trace of "doctor"
const weiStateAfter = store.buildClientState('agent_W');
assert.ok(!JSON.stringify(weiStateAfter.viewer).toLowerCase().includes('doctor'));
assert.ok(!JSON.stringify(weiStateAfter.publicCalendar).toLowerCase().includes('doctor'));
assert.ok(!JSON.stringify(weiStateAfter.negotiation.rawLog).toLowerCase().includes('doctor'));

// 6. Outage simulation -> automatic multi-agent renegotiation
const outageRes = store.addOutage({ device: 'HPLC', start: 20, end: 32 }, 'agent_W'); // Tue 08:00-14:00
assert.equal(outageRes.state.negotiation.remainingClashesCount, 0);
assert.deepEqual(outageRes.state.negotiation.auditErrors, []);

// 7. Frontend DOM ID & Browser Global Lexical Binding Verification
const fs = require('node:fs');
const html = fs.readFileSync('./index.html', 'utf8');
const js = fs.readFileSync('./app.js', 'utf8');
const ids = [...js.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]);
const missing = ids.filter(id => !html.includes(`id="${id}"`) && !js.includes(`id="${id}"`));
assert.deepEqual(missing, [], 'Missing DOM IDs in index.html: ' + missing.join(', '));
assert.ok(!html.includes('window-dots'), 'Fake macOS window dots removed');
assert.ok(!html.includes('Live Sync'), 'Confusing Live Sync badge removed');
assert.ok(!js.includes('const E = window.LabEngine;'), 'Lexical global bug fixed');

console.log('All AURA tests passed: unified AuraAgent, Partner ReadBack gate, strict protocol validator, 4->0 clashes, API privacy isolation, outage renegotiation, and', new Set(ids).size, 'DOM IDs verified.');
