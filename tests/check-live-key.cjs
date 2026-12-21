'use strict';
// Simulate a Windows user setting without reading or modifying any actual key.
const assert = require('node:assert/strict');
const child = require('node:child_process');
const exec = child.execFileSync;
const inherited = process.env.GEMINI_API_KEY;
let saved = '';
child.execFileSync = (_path, args) => {
  assert.equal(args.at(-1), 'GEMINI_API_KEY');
  if (!saved) throw Error('Missing setting');
  return '    GEMINI_API_KEY    REG_SZ    ' + saved;
};
const keys = require('../src/local-key.cjs');
child.execFileSync = exec;
const llm = require('../src/llm.cjs');
llm.getLlmStatus = () => ({ connected:false });
let calls = 0;
const { server } = require('../src/server.cjs').createAppServer({
  issueToken: async key => {
    assert.equal(key, saved || process.env.GEMINI_API_KEY);
    calls++;
    return 'single-use-test-token';
  }
});

async function run() {
  delete process.env.GEMINI_API_KEY;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const state = async () => (await fetch(base + '/api/state')).json();
  const token = origin => fetch(base + '/api/live-token', {
    method:'POST', headers:{Origin:origin,'X-LabPal-Live':'start'}
  });
  assert.equal((await state()).localLive, false);
  assert.equal((await token(base)).status, 403);
  process.env.GEMINI_API_KEY = 'fake-inherited-value';
  assert.equal(keys.geminiKey(), process.env.GEMINI_API_KEY);
  if (process.platform === 'win32') {
    saved = 'fake-windows-value';
    assert.equal(keys.geminiKey(), saved);
  }
  const data = await state();
  assert.equal(data.localLive, true);
  assert.doesNotMatch(JSON.stringify(data), /fake-(windows|inherited)-value/);
  assert.equal((await token('https://example.org')).status, 403);
  const response = await token(base);
  assert.deepEqual(await response.json(), {token:'single-use-test-token'});
  assert.equal(calls,1);
  console.log('Passed local key detection, Windows override, browser isolation and token issuance.');
}
run().catch(e => { console.error(e); process.exitCode=1; }).finally(() => {
  server.close();
  if (inherited === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = inherited;
});
