'use strict';
// Exercise turn handling without a microphone, network or real-time sleeps.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const A = require('../src/agents.js');
const { localParseUtterance } = require('../src/llm.cjs');

let now = 0, timerId = 0, rec, spoken, view, pending = false;
const timers = new Map(), sent = [], kept = [], errors = [], warnings = [];
function tick(ms) {
  const end = now + ms;
  while (true) {
    const first = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
    if (!first || first[1].at > end) break;
    now = first[1].at;
    timers.delete(first[0]);
    first[1].fn();
  }
  now = end;
}
class Recognition {
  start() { rec = this; assert.equal(this.continuous, true); }
  abort() { this.aborted = true; }
  stop() { this.onend(); }
  result(...chunks) {
    const results = chunks.map(([transcript, isFinal = true]) => Object.assign([{transcript}], {isFinal}));
    this.onresult({resultIndex: 0, results});
  }
}
const env = {
  module: {}, navigator: {}, AbortController, performance: { now: () => now },
  window: { SpeechRecognition: Recognition, speechSynthesis: {
    speak(u) { spoken = u; }, cancel() { spoken = null; }
  } },
  setTimeout(fn, ms) { timers.set(++timerId, {fn, at: now + ms}); return timerId; },
  clearTimeout(id) { timers.delete(id); }, clearInterval() {}
};
vm.runInNewContext(fs.readFileSync(require.resolve('../src/voice.js'), 'utf8'), env);
const voice = env.module.exports.create({
  begin() {}, available: () => true, busy: () => pending, cloudEnabled: () => false,
  utterance: (text, retry) => ({text, retry}), canSpeak: () => true, error: e => errors.push(e),
  outputError: e => { if (e) warnings.push(e); },
  render(mode, text, speaking, waiting) { view = {mode, text, speaking, waiting}; },
  keep(mode, text) { kept.push([mode, text]); }, send(text) { sent.push(text); }
});

voice.start('dictation');
rec.result(['my name is Sylvia'], ['and', false]);
assert.equal(view.text, 'my name is Sylvia and');
rec.result(['and']);
rec.onend();
tick(15000);
rec.result(['I need four hours', false]);
voice.stopDictation();
assert.deepEqual(sent, []);
assert.deepEqual(kept.pop(), ['dictation', 'my name is Sylvia and I need four hours']);

voice.start('call');
rec.result(['my name is sylvia']);
rec.onend();
tick(4000);
rec.result(['and']);
tick(12000);
assert(view.waiting);
assert.deepEqual(sent, []);
rec.result(['I need four hours on the scanner Monday morning.']);
tick(2999);
assert.equal(sent.length, 0);
tick(1);
assert.deepEqual(sent, ['my name is sylvia and I need four hours on the scanner Monday morning.']);
const member = A.createAgents()[0];
const draft = member.receiveConsultation(localParseUtterance(member, sent[0]), sent[0]);
assert.equal(draft.proposal.items[0].name, 'Sylvia');
assert.equal(draft.proposal.items[1].hours, 4);
assert.equal(member.profile.tasks.length, 0);

voice.say('Your draft is ready');
const staleEnd = spoken.onend;
rec.result(['Your draft is ready']);
assert(view.speaking);
rec.result(['and I have a meeting Wednesday morning']);
assert(!view.speaking);
staleEnd();
assert.equal(view.mode, 'call');
pending = true;
tick(4000);
assert.equal(sent.length, 1);
pending = false;
tick(250);
assert.equal(sent.length, 2);
const extended = member.receiveConsultation(localParseUtterance(member, sent[1]), sent[1], null, draft.proposal.id);
assert.equal(extended.proposal.items.length, 3);
assert.equal(member.profile.tasks.length, 0);
assert.throws(() => member.checkDraft(draft.proposal.id));
member.confirmProposal();
assert.equal(member.profile.name, 'Sylvia');
assert.equal(member.profile.tasks[0].duration, 8);
assert.equal(member.profile.unavailable[0].day, 2);

rec.result(['I need help', false]);
const late = rec.onend;
voice.sendTurn();
late();
tick(5000);
assert.equal(sent.length, 3);
const token = voice.epoch;
rec.result(['unfinished words'], ['and', false]);
voice.close();
assert(rec.aborted);
assert.deepEqual(kept.pop(), ['call', 'unfinished words and']);
voice.say('obsolete', token);
tick(10000);
assert(!voice.speaking);
assert.equal(sent.length, 3);
voice.start('call');
rec.onerror({error:'not-allowed'});
assert.equal(errors.length, 1);
assert.equal(voice.mode, undefined);
assert.equal(timers.size, 0);

voice.start('call');
voice.say('Here is your schedule.');
spoken.onstart();
rec.onerror({error:'network'});
assert.equal(voice.mode, undefined);
assert(voice.speaking, 'A recognition failure should not mute a reply');
spoken.onend();
assert(!voice.speaking);
voice.say('Retry once.');
const previousEnd = spoken.onend;
spoken.onerror({error:'voice-unavailable'});
tick(100);
assert(spoken.retry);
previousEnd();
assert(voice.speaking);
spoken.onstart();
spoken.onend();
assert.equal(warnings.length, 0);
voice.say('Startup never arrived.');
tick(8200);
assert.equal(warnings.length, 1);
assert(!voice.speaking);
voice.say('Blocked by the browser.');
spoken.onerror({error:'not-allowed'});
assert.match(warnings.at(-1), /blocked/i);
voice.say('Cancel a pending retry.');
spoken.onerror({error:'network'});
voice.close();
tick(5000);
assert(!voice.speaking);
assert(!spoken);
assert.equal(timers.size, 0);
console.log('Voice checks passed: dictation, pauses, calls, interruption, continuity, playback recovery and cleanup.');
