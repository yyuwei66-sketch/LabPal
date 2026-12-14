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
  let isDemoPreset = JSON.stringify(initialProfiles) === JSON.stringify(A.demoProfiles());
  let agents = A.createAgents(initialProfiles);
  let outages = [];
  let labStart = isDemoPreset ? '2026-12-14' : A.upcomingMondayIso();
  let labName = isDemoPreset ? 'Shared Chemistry Lab' : '';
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

  function recompute(announceForAgentId = null) {
    syncSharedCatalog();
    negotiation = N.runNegotiation(agents, { outages, sharedDevices, startDate: labStart, commitToAgents: false });
    let spokenSummary = '';
    for (const ag of agents) {
      const announce = ag.id === announceForAgentId;
      const notes = {};
      for (const sc of negotiation.clashScenes) {
        if (sc.yielder === ag.id) {
          const winnerName = agents.find(x => x.id === sc.winner)?.getDirectoryCard().name.split(' ')[0] || sc.winner;
          notes[sc.yieldTask] = `${winnerName}'s agent won ${sc.device} (${sc.reasonCode.replace(/_/g, ' ').toLowerCase()}; +${sc.bid} credit${sc.bid !== 1 ? 's' : ''})`;
        } else if (sc.winner === ag.id) {
          notes[sc.winTask] = `Secured contested ${sc.device} slot (${sc.bid ? `-${sc.bid} credit${sc.bid !== 1 ? 's' : ''}` : 'priority held'})`;
        }
      }
      const msg = ag.recordOutcome(
        negotiation.soloSlotsByAgent[ag.id],
        negotiation.finalSlots,
        negotiation.creditDelta[ag.id] || 0,
        notes,
        announce
      );
      if (announce) spokenSummary = msg;
    }
    return spokenSummary;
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
      isDemoPreset,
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
      },
      baselines: N.compareBaselines(currentProfilesSnapshot, outages, sharedDevices)
    };
  }

  return {
    getAgent,
    getSharedDevices: () => [...sharedDevices],
    getLabName: () => labName,
    recompute,
    buildClientState,
    registerDiscovered(devices = [], concludedLab = '') {
      for (const d of devices) {
        if (d && !sharedDevices.includes(d)) sharedDevices.push(d);
      }
      if (concludedLab) labName = concludedLab;
    },
    addMember() {
      let nextNum = agents.length + 1;
      while (agents.some(a => a.id === `agent_${nextNum}`)) nextNum++;
      const newAg = new A.AuraAgent(A.createBlankProfile(nextNum));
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
      const summary = recompute(viewerId);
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
      if (!Array.isArray(newProfiles) || newProfiles.length < 1) {
        throw Error('Provide an array of at least 1 member profile.');
      }
      const testAgents = A.createAgents(newProfiles);
      const testDevs = A.collectDevices(testAgents.map(a => a.sharePacket()));
      if (testDevs.length) {
        E.validate(A.labFromPackets(testAgents.map(a => a.sharePacket()), labStart, [], testDevs));
      }
      isDemoPreset = false;
      agents = testAgents;
      sharedDevices = testDevs;
      labName = newProfiles.find(p => p.labName)?.labName || 'Custom Workspace';
      outages = [];
      recompute(null);
      return buildClientState(viewerId || agents[0].id);
    },
    loadPreset(viewerId) {
      isDemoPreset = true;
      labStart = '2026-12-14';
      labName = 'Shared Chemistry Lab';
      agents = A.createAgents(A.demoProfiles());
      sharedDevices = [...A.DEVICES];
      outages = [];
      recompute(null);
      return buildClientState(viewerId && agents.some(a => a.id === viewerId) ? viewerId : 'agent_A');
    },
    reset(viewerId) {
      isDemoPreset = false;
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

function createAppServer() {
  const store = createWorkspaceState();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');

      if (url.pathname === '/api/state' && req.method === 'GET') {
        const viewerId = url.searchParams.get('agent') || '';
        return sendJson(res, 200, store.buildClientState(viewerId));
      }

      if (url.pathname === '/api/member/add' && req.method === 'POST') {
        return sendJson(res, 200, { state: store.addMember() });
      }

      if (url.pathname === '/api/consult' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const ag = store.getAgent(body.agentId);
        const text = String(body.text || '').trim();
        if (!text) return sendJson(res, 400, { error: 'Enter or speak a message first.' });

        const currentState = store.buildClientState(ag.id);
        const parsed = await LLM.consultPartner(
          ag,
          text,
          currentState.negotiation.finalSlots,
          store.getSharedDevices(),
          store.getLabName()
        );
        const consultation = ag.receiveConsultation(parsed, text);
        return sendJson(res, 200, {
          consultation,
          parsedSource: parsed.source,
          state: store.buildClientState(ag.id)
        });
      }

      if (url.pathname === '/api/confirm' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const ag = store.getAgent(body.agentId);
        if (body.accept) {
          const confirmed = ag.confirmProposal(store.getSharedDevices());
          store.registerDiscovered(confirmed.discoveredDevices, confirmed.labName);
          for (const out of confirmed.outageRequests || []) {
            store.pushOutage(out);
          }
          const spokenSummary = store.recompute(ag.id);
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
        const ag = store.getAgent(body.agentId);
        const spokenSummary = store.recompute(ag.id);
        return sendJson(res, 200, { spokenSummary, state: store.buildClientState(ag.id) });
      }

      if (url.pathname === '/api/outage' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const ag = store.getAgent(body.agentId);
        const catalog = store.getSharedDevices();
        const device = A.canonicalizeDevice(body.device || catalog[0] || 'Shared Equipment', catalog);
        const day = Math.max(0, Math.min(9, Number(body.day) || 1));
        const fromSlot = Math.max(0, Math.min(18, Number(body.fromSlot) || 0));
        const toSlot = Math.max(fromSlot + 2, Math.min(20, Number(body.toSlot) || 12));
        const outage = { device, start: day * 20 + fromSlot, end: day * 20 + toSlot };
        const result = store.addOutage(outage, ag.id);
        return sendJson(res, 200, { spokenSummary: result.summary, state: result.state });
      }

      if (url.pathname === '/api/memory/delete' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = store.deleteMemoryItem(body.agentId, body.kind, Number(body.index));
        return sendJson(res, 200, result);
      }

      if (url.pathname === '/api/profiles' && req.method === 'POST') {
        const body = await readJsonBody(req);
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

      if (url.pathname === '/api/preset' && req.method === 'POST') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { state: store.loadPreset(body.agentId) });
      }

      if ((url.pathname === '/api/reset' || url.pathname === '/api/empty') && req.method === 'POST') {
        const body = await readJsonBody(req);
        return sendJson(res, 200, { state: store.reset(body.agentId) });
      }

      let rel = url.pathname === '/' ? '/index.html' : url.pathname;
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
  const llm = LLM.getLlmStatus();
  server.listen(port, '127.0.0.1', () => {
    console.log(`LabPal server running at http://localhost:${port}`);
    console.log(`Partner engine: ${llm.provider} (${llm.model})`);
  });
}

module.exports = { createAppServer, createWorkspaceState };
