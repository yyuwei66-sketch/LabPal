/* LabPal Backend Server (zero external npm dependencies, domain-agnostic).
   - Starts with 1 blank member ("Member 1") and an empty Public Equipment Catalog ([]).
   - Dynamically grows members ("+ Member") and shared instruments as the LLM concludes them. */
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const E = require('./engine.js');
const A = require('./agents.js');
const N = require('./negotiate.js');
const LLM = require('./llm.cjs');
const Live = require('./live.js');
const { geminiKey } = require('./local-key.cjs');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg'
};

function createWorkspaceState(initialProfiles = A.emptyProfiles()) {
  let agents = A.createAgents(initialProfiles);
  let outages = [];
  let labStart = A.upcomingMondayIso();
  let labName = initialProfiles.find(p => p.labName)?.labName || '';
  // Dynamic Public Equipment Catalog — starts 100% empty [] unless initialProfiles already contain tasks/skills!
  let sharedDevices = A.collectDevices(agents.map(a => a.sharePacket()), outages);
  let negotiation = N.runNegotiation(agents, { outages, sharedDevices, startDate: labStart, commitToAgents: true, announceInChat: false });

  function getAgent(agentId) {
    return agents.find(a => a.id === agentId) || agents[0];
  }

  function syncSharedCatalog() {
    sharedDevices = A.collectDevices(agents.map(a => a.sharePacket()), outages, sharedDevices);
    for (const ag of agents) {
      if (ag.profile.labName && !labName) labName = ag.profile.labName;
    }
  }

  function recompute(announceForAgentId = null, newOutages = []) {
    syncSharedCatalog();
    let receipt = '';
    negotiation = N.runNegotiation(agents, { outages, sharedDevices, startDate: labStart,
      announceId: announceForAgentId, newOutages, onReceipt:message => { receipt = message; } });
    return receipt;
  }

  recompute(null);

  function buildClientState(viewerId) {
    const viewer = getAgent(viewerId);
    const viewerState = viewer.getPrivateState();
    const directory = agents.map(a => a.getDirectoryCard());
    const nameById = Object.fromEntries(directory.map(d => [d.id, d.name]));
    const colorById = Object.fromEntries(directory.map(d => [d.id, d.theme.accent]));

    const publicCalendar = [];
    for (const ag of agents) {
      const pkt = ag.sharePacket();
      for (const r of pkt.requests) {
        const start = negotiation.finalSlots[r.id];
        if (start === undefined) continue;
        publicCalendar.push({
          id: r.id,
          agent: ag.id,
          ownerName: nameById[ag.id],
          accent: colorById[ag.id],
          device: r.device,
          start,
          duration: r.duration,
          attendance: r.attendance,
          whenLabel: A.formatSlot(start, r.duration)
        });
      }
    }
    publicCalendar.sort((a, b) => a.start - b.start);

    const currentProfilesSnapshot = agents.map(a => a.getPrivateState().profile);
    const totalTasksCount = currentProfilesSnapshot.reduce((sum, p) => sum + p.tasks.length, 0);
    const readyAgentsCount = currentProfilesSnapshot.filter(p => p.tasks.length > 0).length;

    // 4-step workflow stage: 1=Intake, 2=LLM Concludes Resources, 3=Multi-Agent Negotiation, 4=Optimal Timetable
    let workflowStage = 1;
    if (viewerState.pendingProposal) workflowStage = 2;
    else if (totalTasksCount > 0 && readyAgentsCount >= 2 && negotiation.initialClashesCount > 0) workflowStage = 4;
    else if (totalTasksCount > 0 && readyAgentsCount >= 2) workflowStage = 4;
    else if (totalTasksCount > 0) workflowStage = 3;

    const formattedDates = E.dates({ start: labStart });

    return {
      labStart,
      labName: labName || 'New Shared Workspace',
      formattedDates,
      totalTasksCount,
      readyAgentsCount,
      workflowStage,
      devices: [...sharedDevices], // empty [] until LLM concludes equipment!
      dayNames: A.DAY_NAMES,
      llm: LLM.getLlmStatus(),
      directory,
      viewer: viewerState,
      outages,
      publicCalendar,
      negotiation: {
        beforeSlots: negotiation.beforeSlots,
        finalSlots: negotiation.finalSlots,
        viewerSoloSlots: negotiation.soloSlotsByAgent[viewer.id] || {},
        initialClashesCount: negotiation.initialClashes.length,
        remainingClashesCount: negotiation.remainingClashes.length,
        auditErrors: negotiation.auditErrors,
        missedDeadlines: negotiation.missedDeadlines,
        roundsUsed: negotiation.roundsUsed,
        elapsedMs: negotiation.elapsedMs,
        finalCredits: negotiation.finalCredits,
        creditDelta: negotiation.creditDelta,
        clashScenes: negotiation.clashScenes,
        timeline: negotiation.timeline,
        rawLog: negotiation.rawLog,
        pressureMap: negotiation.pressureMap
      }
    };
  }

  return {
    getAgent,
    getSharedDevices: () => [...sharedDevices],
    getLabStart: () => labStart,
    getLabName: () => labName,
    recompute,
    buildClientState,
    registerDiscovered(devices = [], concludedLab = '') {
      for (const d of devices) {
        if (d && !sharedDevices.includes(d)) sharedDevices.push(d);
      }
      if (concludedLab) labName = concludedLab;
    },
    addMember(name) {
      let nextNum = agents.length + 1;
      while (agents.some(a => a.id === `agent_${nextNum}`)) nextNum++;
      const newAg = new A.AuraAgent(A.createBlankProfile(nextNum, name));
      agents.push(newAg);
      recompute(null);
      return buildClientState(newAg.id);
    },
    pushOutage(outage) {
      if (outage.device && !sharedDevices.includes(outage.device)) sharedDevices.push(outage.device);
      outages.push(outage);
    },
    addOutage(outage, viewerId) {
      if (outage.device && !sharedDevices.includes(outage.device)) sharedDevices.push(outage.device);
      outages.push(outage);
      const summary = recompute(viewerId, [outage]);
      return { summary, state: buildClientState(viewerId) };
    },
    deleteMemoryItem(agentId, kind, index) {
      const ag = getAgent(agentId);
      if (kind === 'note' && index >= 0 && index < ag.profile.privateNotes.length) {
        ag.profile.privateNotes.splice(index, 1);
      } else if (kind === 'unavailable' && index >= 0 && index < ag.profile.unavailable.length) {
        ag.profile.unavailable.splice(index, 1);
      }
      const summary = recompute(agentId);
      return { summary, state: buildClientState(agentId) };
    },
    replaceProfiles(newProfiles, viewerId) {
      const next = A.prepareProfiles(newProfiles, labStart);
      agents = next.agents;
      sharedDevices = next.devices;
      labName = newProfiles.find(p => p.labName)?.labName || 'Custom Workspace';
      outages = [];
      recompute(null);
      return buildClientState(viewerId || agents[0].id);
    },
    reset(viewerId) {
      labStart = A.upcomingMondayIso();
      labName = '';
      agents = A.createAgents(A.emptyProfiles());
      sharedDevices = [];
      outages = [];
      recompute(null);
      return buildClientState(agents[0].id);
    }
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 512_000) {
        reject(Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); }
      catch { reject(Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(payload));
}

function isHosted() {
  return process.env.LABPAL_CLOUD === 'true' || process.env.RENDER === 'true' ||
    Boolean(process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_PUBLIC_DOMAIN);
}

function createAppServer({ liveKey, issueToken = Live.issueToken, cloud = isHosted(), gateway } = {}) {
  if (cloud) gateway ||= require('./cloud.cjs').createGateway();
  const store = createWorkspaceState();
  const getLiveKey = () => liveKey ?? geminiKey();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      res.setHeader('Referrer-Policy','no-referrer');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com https://openrouter.ai; media-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'");
      if (url.pathname === '/healthz' && req.method === 'GET') return sendJson(res,200,{ok:true});
      if (cloud && url.pathname.startsWith('/api/')) return await gateway(req,res,url.pathname,sendJson);
      // Keep the server key on this machine. Do not expose a token issuer to
      // external origins or hosted copies of the static app.
      const local = req.socket.remoteAddress === '127.0.0.1' &&
        /^(?:localhost|127\.0\.0\.1):\d+$/.test(req.headers.host);
      if (url.pathname === '/api/understand' && req.method === 'POST') {
        if (!local || req.headers.origin !== 'http://' + req.headers.host || req.headers['x-labpal-live'] !== 'start') return sendJson(res,403,{error:'Local access only'});
        const {text,devices} = await readJsonBody(req);
        if (typeof text !== 'string' || text.length>3000) return sendJson(res,400,{error:'Invalid request'});
        try { return sendJson(res,200,await require('./cloud.cjs').understand(text,devices)); }
        catch { return sendJson(res,502,{error:'Model unavailable. No changes made.'}); }
      }
      if (url.pathname === '/api/live-token' && req.method === 'POST') {
        if (!local || req.headers.origin !== 'http://' + req.headers.host || req.headers['x-labpal-live'] !== 'start') {
          return sendJson(res,403,{error:'Local Gemini Live access unavailable.'});
        }
        const key = getLiveKey();
        if (!key) return sendJson(res,403,{error:'Gemini Live is not configured.'});
        try {
          const token = await issueToken(key, AbortSignal.timeout(10000));
          return sendJson(res,200,{token});
        } catch { return sendJson(res,502,{error:'Could not create a Gemini Live session.'}); }
      }

      if (url.pathname === '/api/state' && req.method === 'GET') {
        const viewerId = url.searchParams.get('agent') || '';
        return sendJson(res, 200, {...store.buildClientState(viewerId), localLive:local && !!getLiveKey()});
      }

      if (url.pathname === '/api/member/add' && req.method === 'POST') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { state: store.addMember(body.name) });
      }

      if (url.pathname === '/api/consult' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const ag = store.getAgent(body.agentId);
        const text = String(body.text || '').trim();
        if (!text) return sendJson(res, 400, { error: 'Enter or speak a message first.' });

        const currentState = store.buildClientState(ag.id);
        const slots = currentState.negotiation.finalSlots;
        const catalog = store.getSharedDevices();
        const { consultation, parsedSource } = await ag.consult(text, slots, catalog,
          message => body.live === true ? LLM.localParseUtterance(ag, message, slots, catalog)
            : LLM.consultPartner(ag, message, slots, catalog, store.getLabName()),
          body.revisionOf, body.continuationOf, store.getLabStart(),
          typeof body.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : undefined);
        return sendJson(res, 200, {
          consultation,
          parsedSource,
          state: store.buildClientState(ag.id)
        });
      }

      if (url.pathname === '/api/confirm' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const ag = store.getAgent(body.agentId);
        if (typeof body.accept !== 'boolean' || !body.proposalId || body.agentId !== ag.id)
          return sendJson(res,400,{error:'Confirm or discard the current draft for this member.'});
        if (body.proposalId !== ag.pendingProposal?.id)
          return sendJson(res,409,{error:'This draft is no longer current. Review the latest request.'});
        if (body.accept && ag.pendingProposal.choices?.selected === null)
          return sendJson(res,409,{error:'Choose a time before confirming.'});
        ag.checkDraft(body.proposalId);
        if (body.accept) {
          const confirmed = ag.confirmProposal(store.getSharedDevices());
          store.registerDiscovered(confirmed.discoveredDevices, confirmed.labName);
          for (const out of confirmed.outageRequests || []) {
            store.pushOutage(out);
          }
          const spokenSummary = store.recompute(ag.id, confirmed.outageRequests) || confirmed.applied.join(' ');
          return sendJson(res, 200, {
            accepted: true,
            applied: confirmed.applied,
            spokenSummary,
            state: store.buildClientState(ag.id)
          });
        } else {
          const discarded = ag.discardProposal();
          return sendJson(res, 200, {
            accepted: false,
            spokenSummary: discarded.reply,
            state: store.buildClientState(ag.id)
          });
        }
      }

      if (url.pathname === '/api/negotiate' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (body.confirmed !== true) return sendJson(res,400,{error:'Confirm the schedule change first.'});
        const ag = store.getAgent(body.agentId);
        const spokenSummary = store.recompute(ag.id);
        return sendJson(res, 200, { spokenSummary, state: store.buildClientState(ag.id) });
      }

      if (url.pathname === '/api/outage' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (body.confirmed !== true) return sendJson(res,400,{error:'Confirm the schedule change first.'});
        const ag = store.getAgent(body.agentId);
        const catalog = store.getSharedDevices();
        const device = A.canonicalizeDevice(body.device || catalog[0] || 'Shared Equipment', catalog);
        const { day, fromSlot, toSlot } = body;
        if (![day, fromSlot, toSlot].every(Number.isInteger) || day < 0 || day > 9 ||
            fromSlot < 0 || toSlot > 20 || toSlot <= fromSlot) {
          return sendJson(res, 400, { error: 'Invalid outage day or time range.' });
        }
        const outage = { device, start: day * 20 + fromSlot, end: day * 20 + toSlot };
        const result = store.addOutage(outage, ag.id);
        return sendJson(res, 200, { spokenSummary: result.summary, state: result.state });
      }

      if (url.pathname === '/api/memory/delete' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (body.kind === 'unavailable' && body.confirmed !== true) return sendJson(res,400,{error:'Confirm the schedule change first.'});
        const result = store.deleteMemoryItem(body.agentId, body.kind, Number(body.index));
        return sendJson(res, 200, result);
      }

      if (url.pathname === '/api/profiles' && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (body.confirmed !== true) return sendJson(res,400,{error:'Confirm the schedule change first.'});
        const nextState = store.replaceProfiles(body.profiles, body.agentId);
        return sendJson(res, 200, { state: nextState });
      }

      if (url.pathname === '/api/apikey' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const status = LLM.setRuntimeApiKey(body.apiKey);
        return sendJson(res, 200, { llm: status, state: store.buildClientState(body.agentId || '') });
      }

      if (url.pathname === '/api/tts' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const mp3 = await LLM.synthesizeSpeech(body.text, body.agentId, body.gender || 'male');
        if (!mp3) {
          res.writeHead(204);
          return res.end();
        }
        res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' });
        return res.end(mp3);
      }

      if ((url.pathname === '/api/reset' || url.pathname === '/api/empty') && req.method === 'POST') {
        const body = await readJsonBody(req);
        if (body.confirmed !== true) return sendJson(res,400,{error:'Confirm the schedule change first.'});
        return sendJson(res, 200, { state: store.reset(body.agentId) });
      }

      const rel = url.pathname === '/' ? '/index.html' : url.pathname;
      if (!['/index.html', '/style.css', '/appearance.js', '/app.js', '/agents.js', '/engine.js',
        '/intake.js', '/negotiate.js', '/live.js', '/key-store.js', '/voice.js',
        '/demo-sophia.png', '/demo-alex.png', '/demo-maya.png'].includes(rel)) {
        return sendJson(res, 404, {error: 'Not found'});
      }
      const safePath = path.normalize(path.join(__dirname, rel));
      if (!safePath.startsWith(__dirname) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not found');
      }
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      fs.createReadStream(safePath).pipe(res);
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Server error' });
    }
  });

  return { server, store };
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const { server } = createAppServer();
  const llm = isHosted() ? null : LLM.getLlmStatus();
  server.listen(port, isHosted() ? '0.0.0.0' : '127.0.0.1', () => {
    const address = 'http://127.0.0.1:' + server.address().port + '/';
    if (isHosted()) return console.log('LabPal review service ready.');
    console.log('LabPal server running at ' + address);
    console.log('Gemini Live key ' + (geminiKey() ? 'configured' : 'not configured'));
    if (process.platform === 'win32' && process.argv.includes('--open')) {
      const explorer = path.join(process.env.SystemRoot, 'explorer.exe');
      require('node:child_process').execFile(explorer, [address], {windowsHide:true}, () => {});
    }
    console.log(`Partner engine: ${llm.provider} (${llm.model})`);
  });
}

module.exports = { createAppServer, createWorkspaceState };
