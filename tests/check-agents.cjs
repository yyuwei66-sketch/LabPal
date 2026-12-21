const assert = require('node:assert/strict');
const E = require('../src/engine.js');
const A = require('../src/agents.js');

const profiles = require('./fixtures.cjs').profiles();
const before = A.beforeNegotiation(profiles);

// 1. Every solo draft is valid for that student alone.
for (const [agent, d] of Object.entries(before.drafts)) {
  assert.deepEqual(d.errors, [], agent + ' solo draft has errors');
  assert.deepEqual(Object.keys(d.reasons), [], agent + ' solo draft left tasks unplaced');
}

// 2. The shared lab built from packets passes engine validation.
E.validate(A.labFromPackets(before.packets));

// 3. Privacy: no private text appears anywhere in what agents share.
const shared = JSON.stringify(before.packets);
for (const p of profiles) {
  for (const s of [...p.privateNotes, ...p.unavailable.map(u => u.reason), ...p.tasks.map(t => t.title), p.preferences.note, p.name, p.role])
    assert.ok(!shared.includes(s), 'Leaked private text: ' + s);
}

// 4. The test scenario contains the intended clashes.
const key = c => c.tasks.slice().sort().join('+');
assert.deepEqual(before.clashes.map(key).sort(), ['A1+W1', 'A3+W2', 'A4+N3', 'N2+W3']);

console.log('Packets are private, solo drafts are valid, and the merged plan has ' + before.clashes.length + ' clashes:');
for (const c of before.clashes)
  console.log('  ' + c.device.padEnd(20) + c.tasks.join(' vs ').padEnd(10) + ' day ' + (Math.floor(c.from / 20) + 1) + ' ' + E.at(c.from % 20) + '-' + E.at(c.to % 20 || 20));
