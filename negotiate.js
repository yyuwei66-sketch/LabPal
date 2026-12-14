/* LabPal Negotiation Engine & Agent-to-Agent Protocol Referee.
   Enforces strict no-free-text JSON envelopes, multi-round credit bidding,
   engine.js hard rule verification, Clash Explorer scenes, and baseline metrics. */
const LabNegotiate = (() => {
  const E = typeof LabEngine !== 'undefined' ? LabEngine : require('./engine.js');
  const A = typeof LabAgents !== 'undefined' ? LabAgents : require('./agents.js');

  const ALLOWED_TYPES = new Set([
    'JOIN', 'CLAIM', 'CLASH', 'OFFER', 'COUNTER', 'ACCEPT', 'DECLINE',
    'YIELD', 'COMMIT', 'PLAN', 'REOPEN', 'ESCALATE'
  ]);
  const ALLOWED_ENVELOPE_KEYS = new Set(['v', 'round', 'id', 'from', 'to', 'type', 'ts', 'body']);
  const ALLOWED_REASON_CODES = new Set([
    'ONLY_FEASIBLE', 'PRIORITY_SCORE', 'TIE_BREAK', 'HARD_DEADLINE', 'HIGHER_BID', 'HIGHER_FLEXIBILITY', 'LOWER_DISRUPTION', 'OUTAGE_SHIFT'
  ]);
  const ALLOWED_BODY_KEYS = new Set([
    'agent', 'skills', 'windows', 'requests', 'credits', 'slots', 'clash',
    'device', 'tasks', 'agents', 'from', 'to', 'release', 'alternative',
    'bid', 'task', 'start', 'end', 'winner', 'yielder', 'deltaCredits',
    'reasonCode', 'movedTasks', 'outages'
  ]);
  const ALLOWED_REQ_KEYS = new Set([
    'id', 'device', 'duration', 'attendance', 'deps', 'preferred', 'deadline', 'flexibility', 'hard'
  ]);

  /* Strict schema validator: rejects any unknown or free-text field so private data cannot leak */
  function validateEnvelope(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) throw Error('Envelope must be an object');
    for (const k of Object.keys(msg)) {
      if (!ALLOWED_ENVELOPE_KEYS.has(k)) throw Error('Forbidden envelope key: ' + k);
    }
    if (msg.v !== 1 || !ALLOWED_TYPES.has(msg.type)) throw Error('Invalid protocol version or message type');
    if (typeof msg.from !== 'string' || typeof msg.to !== 'string') throw Error('Invalid sender/recipient');
    if (!msg.body || typeof msg.body !== 'object' || Array.isArray(msg.body)) throw Error('Envelope body required');

    for (const k of Object.keys(msg.body)) {
      if (!ALLOWED_BODY_KEYS.has(k)) throw Error('Forbidden body key (potential privacy leak): ' + k);
    }
    if (msg.body.reasonCode !== undefined && !ALLOWED_REASON_CODES.has(msg.body.reasonCode)) {
      throw Error('Invalid reasonCode (free text prohibited): ' + msg.body.reasonCode);
    }
    if (Array.isArray(msg.body.requests)) {
      for (const r of msg.body.requests) {
        for (const rk of Object.keys(r)) {
          if (!ALLOWED_REQ_KEYS.has(rk)) throw Error('Forbidden request key: ' + rk);
        }
      }
    }
    for (const sub of ['release', 'alternative']) {
      if (msg.body[sub]) {
        for (const sk of Object.keys(msg.body[sub])) {
          if (!['task', 'device', 'start', 'end'].includes(sk)) throw Error('Forbidden nested key: ' + sk);
        }
      }
    }
    return msg;
  }

  function reasonLabel(code, bid, peerLabel) {
    switch (code) {
      case 'ONLY_FEASIBLE':
        return `No alternative slot was found for ${peerLabel}`;
      case 'PRIORITY_SCORE':
        return `${peerLabel} had priority based on rescheduling cost and credits`;
      case 'TIE_BREAK':
        return 'Tied requests were settled by processing order';
      case 'HARD_DEADLINE':
        return `${peerLabel} has hard-deadline priority${bid ? ` (+${bid} credit${bid > 1 ? 's' : ''})` : ''}`;
      case 'HIGHER_FLEXIBILITY':
        return `Your step had higher timing flexibility${bid ? ` (+${bid} credit${bid > 1 ? 's' : ''} earned)` : ''}`;
      case 'HIGHER_BID':
        return `${peerLabel} placed a higher priority bid (${bid} credit${bid > 1 ? 's' : ''} transferred)`;
      case 'OUTAGE_SHIFT':
        return 'Shifted around a reported instrument outage';
      default:
        return `Minimized total downstream schedule changes${bid ? ` (+${bid} credit${bid > 1 ? 's' : ''})` : ''}`;
    }
  }

  function clockStr(baseMs, offsetSec) {
    const d = new Date(baseMs + offsetSec * 1000);
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  /* Compute 5-day Week-1 + 5-day Week-2 equipment pressure heatmap strictly over dynamically concluded devices */
  function buildPressureMap(sharedLab, slots, activeDevices = null) {
    const devList = activeDevices || sharedLab?.devices || [];
    const grid = {};
    for (const dev of devList) {
      grid[dev] = Array.from({ length: E.days }, () => 0);
    }
    if (!sharedLab || !devList.length) return grid;
    for (const t of sharedLab.tasks) {
      const s = slots[t.id];
      if (s === undefined) continue;
      const day = Math.floor(s / E.perDay);
      if (grid[t.device] && day >= 0 && day < E.days) {
        grid[t.device][day] = Math.min(100, Math.round(((grid[t.device][day] / 100) * E.perDay + t.duration) / E.perDay * 100));
      }
    }
    for (const o of sharedLab.outages || []) {
      for (let k = o.start; k < o.end; k++) {
        const day = Math.floor(k / E.perDay);
        if (grid[o.device] && day >= 0 && day < E.days) {
          grid[o.device][day] = Math.min(100, grid[o.device][day] + 5);
        }
      }
    }
    return grid;
  }

  /* Run the full multi-agent negotiation protocol over an array of AuraAgent instances */
  function runNegotiation(agents, options = {}) {
    const startedAt = Date.now();
    const outages = options.outages ? JSON.parse(JSON.stringify(options.outages)) : [];
    const rawLog = [];
    const timeline = [];
    const clashScenes = [];
    let msgSeq = 1;
    let stepSec = 0;

    const agentMap = Object.fromEntries(agents.map(ag => [ag.id, ag]));
    const shortName = id => A.memberLabel(agentMap[id]?.profile.name || id);

    function emit(round, from, to, type, body, summary) {
      const env = validateEnvelope({
        v: 1,
        round,
        id: 'm-' + String(msgSeq++).padStart(4, '0'),
        from,
        to,
        type,
        ts: Math.floor((startedAt + stepSec * 1000) / 1000),
        body
      });
      rawLog.push(env);
      if (summary) {
        timeline.push({
          id: env.id,
          round,
          time: clockStr(startedAt, stepSec),
          from,
          to,
          type,
          summary
        });
      }
      stepSec += 2;
      return env;
    }

    // Round 0: JOIN + CLAIM from each isolated personal agent
    const packets = [];
    const soloSlotsByAgent = {};
    const currentSlots = {};
    const creditDelta = Object.fromEntries(agents.map(a => [a.id, 0]));
    const liveCredits = Object.fromEntries(agents.map(a => [a.id, a.baseCredits]));
    const taskNotes = Object.fromEntries(agents.map(a => [a.id, {}]));

    for (const ag of agents) {
      const pkt = ag.sharePacket();
      packets.push(pkt);
      emit(0, ag.id, 'coordinator', 'JOIN', {
        agent: pkt.agent, skills: pkt.skills, windows: pkt.windows, requests: pkt.requests, credits: pkt.credits
      }, `${shortName(ag.id)}'s agent joined session (${pkt.requests.length} lab requests, ${pkt.credits} credits)`);

      const draft = A.soloDraft(pkt, outages);
      soloSlotsByAgent[ag.id] = { ...draft.slots };
      Object.assign(currentSlots, draft.slots);
      emit(0, ag.id, 'coordinator', 'CLAIM', { agent: pkt.agent, slots: { ...draft.slots } }, null);
    }

    const beforeSlots = { ...currentSlots };
    const initialClashes = A.findClashes(packets, beforeSlots);
    const reqLookup = {};
    const ownerLookup = {};
    for (const p of packets) {
      for (const r of p.requests) {
        reqLookup[r.id] = r;
        ownerLookup[r.id] = p.agent;
      }
    }

    if (initialClashes.length) {
      timeline.push({
        id: 'sys-detect',
        round: 0,
        time: clockStr(startedAt, stepSec++),
        from: 'coordinator',
        to: 'all',
        type: 'CLASH',
        summary: `Detected ${initialClashes.length} instrument clash${initialClashes.length > 1 ? 'es' : ''} across merged drafts`
      });
    }

    // Rounds 1..6: Pairwise negotiation & chain-aware resolution
    const MAX_ROUNDS = 6;
    let roundsUsed = 0;
    let clashCounter = 1;
    const escalated = [];

    for (let round = 1; round <= MAX_ROUNDS; round++) {
      const clashes = A.findClashes(packets, currentSlots);
      if (!clashes.length) break;
      roundsUsed = round;

      // Resolve one clash at a time and re-check downstream effects cleanly
      const c = clashes.find(candidate => !escalated.some(blocked =>
        blocked.tasks[0] === candidate.tasks[0] && blocked.tasks[1] === candidate.tasks[1]));
      if (!c) break;
      const clashId = 'c-' + (clashCounter++);
      const [tX, tY] = c.tasks;
      const [idX, idY] = c.agents;
      const agX = agentMap[idX], agY = agentMap[idY];
      const reqX = reqLookup[tX], reqY = reqLookup[tY];
      const beforeX = currentSlots[tX], beforeY = currentSlots[tY];

      emit(round, 'coordinator', `${idX},${idY}`, 'CLASH', {
        clash: clashId, device: c.device, tasks: [tX, tY], agents: [idX, idY], from: c.from, to: c.to
      }, `Clash on ${c.device} (${A.formatSlot(c.from, c.to - c.from)}): ${shortName(idX)} [${tX}] vs ${shortName(idY)} [${tY}]`);

      const mySlotsFor = agentId => Object.fromEntries(
        packets.find(p => p.agent === agentId).requests.map(r => [r.id, currentSlots[r.id]])
      );
      const blocksExcluding = agentId => [
        ...outages,
        ...Object.entries(currentSlots)
          .filter(([tid, s]) => s !== undefined && ownerLookup[tid] !== agentId)
          .map(([tid, s]) => ({ device: reqLookup[tid].device, start: s, end: s + reqLookup[tid].duration }))
      ];

      const altResX = agX.findAlternatives(tX, mySlotsFor(idX), blocksExcluding(idX));
      const altResY = agY.findAlternatives(tY, mySlotsFor(idY), blocksExcluding(idY));
      const altX = altResX.best, altY = altResY.best;

      if (!altX && !altY) {
        emit(round, 'coordinator', 'professor', 'ESCALATE', {
          clash: clashId, device: c.device, tasks: [tX, tY], agents: [idX, idY]
        }, `Deadlock on ${c.device} (${tX} vs ${tY}) — flagged for manual review`);
        escalated.push(c);
        continue;
      }

      // Apply protocol priority rules: 1) Hard deadline urgency, 2) Bid/disruption cost, 3) Flexibility, 4) Fewer shifts
      let winnerId, yielderId, winTask, yieldTask, chosenAlt, runnerUps, reasonCode;
      const urgX = reqX.hard && reqX.deadline != null ? (1000 - reqX.deadline) : 0;
      const urgY = reqY.hard && reqY.deadline != null ? (1000 - reqY.deadline) : 0;

      if (!altY && altX) {
        winnerId = idY; yielderId = idX; winTask = tY; yieldTask = tX;
        chosenAlt = altX; runnerUps = altResX.candidates.slice(1); reasonCode = 'ONLY_FEASIBLE';
      } else if (!altX && altY) {
        winnerId = idX; yielderId = idY; winTask = tX; yieldTask = tY;
        chosenAlt = altY; runnerUps = altResY.candidates.slice(1); reasonCode = 'ONLY_FEASIBLE';
      } else if (urgX !== urgY) {
        const xWins = urgX > urgY;
        winnerId = xWins ? idX : idY; yielderId = xWins ? idY : idX;
        winTask = xWins ? tX : tY; yieldTask = xWins ? tY : tX;
        chosenAlt = xWins ? altY : altX;
        runnerUps = (xWins ? altResY : altResX).candidates.slice(1);
        reasonCode = 'HARD_DEADLINE';
      } else {
        const scoreX = altX.deltaCost + (liveCredits[idX] - 10) * 0.25;
        const scoreY = altY.deltaCost + (liveCredits[idY] - 10) * 0.25;
        let xWins;
        if (Math.abs(scoreX - scoreY) > 0.35) {
          xWins = scoreX > scoreY;
          reasonCode = 'PRIORITY_SCORE';
        } else if ((reqX.flexibility ?? 0.5) !== (reqY.flexibility ?? 0.5)) {
          xWins = (reqX.flexibility ?? 0.5) < (reqY.flexibility ?? 0.5);
          reasonCode = 'HIGHER_FLEXIBILITY';
        } else {
          xWins = altX.movedCount >= altY.movedCount;
          reasonCode = altX.movedCount === altY.movedCount ? 'TIE_BREAK' : 'LOWER_DISRUPTION';
        }
        winnerId = xWins ? idX : idY; yielderId = xWins ? idY : idX;
        winTask = xWins ? tX : tY; yieldTask = xWins ? tY : tX;
        chosenAlt = xWins ? altY : altX;
        runnerUps = (xWins ? altResY : altResX).candidates.slice(1);
      }

      const rawBid = (reasonCode === 'HARD_DEADLINE' && urgX > 0 && urgY > 0) ? 2 : 1;
      const bid = Math.min(rawBid, Math.max(0, liveCredits[winnerId] - 1));
      const yieldDur = reqLookup[yieldTask].duration;
      const oldYieldStart = currentSlots[yieldTask];

      emit(round, winnerId, yielderId, 'OFFER', {
        clash: clashId,
        release: { task: yieldTask, device: c.device, start: oldYieldStart, end: oldYieldStart + yieldDur },
        alternative: { task: yieldTask, device: c.device, start: chosenAlt.slot, end: chosenAlt.slot + yieldDur },
        bid,
        reasonCode
      }, `${shortName(winnerId)}'s agent proposed moving ${yieldTask} to ${A.formatSlot(chosenAlt.slot, yieldDur)} (+${bid} credit${bid !== 1 ? 's' : ''})`);

      emit(round, yielderId, winnerId, 'ACCEPT', {
        clash: clashId,
        task: yieldTask,
        start: chosenAlt.slot,
        end: chosenAlt.slot + yieldDur,
        bid
      }, `${shortName(yielderId)}'s agent accepted (${A.formatSlot(chosenAlt.slot, yieldDur)} meets all personal constraints)`);

      // Apply the yielder's chain-valid slots and verify with engine.js
      for (const [tid, newSlot] of Object.entries(chosenAlt.slots)) {
        const prevSlot = currentSlots[tid];
        currentSlots[tid] = newSlot;
        if (prevSlot !== newSlot) {
          taskNotes[yielderId][tid] = tid === yieldTask
            ? reasonLabel(reasonCode, bid, `${shortName(winnerId)}'s agent`)
            : `Shifted to stay in sequence after ${yieldTask}`;
        }
      }
      taskNotes[winnerId][winTask] = `Won contested ${c.device} slot (${bid ? `spent ${bid} credit${bid > 1 ? 's' : ''}` : 'priority held'})`;

      liveCredits[winnerId] -= bid;
      liveCredits[yielderId] += bid;
      creditDelta[winnerId] -= bid;
      creditDelta[yielderId] += bid;

      emit(round, 'coordinator', 'all', 'COMMIT', {
        clash: clashId,
        winner: winnerId,
        yielder: yielderId,
        task: yieldTask,
        start: chosenAlt.slot,
        end: chosenAlt.slot + yieldDur,
        deltaCredits: bid,
        reasonCode,
        movedTasks: chosenAlt.movedTasks
      }, `Committed: ${shortName(winnerId)} keeps ${winTask}; ${shortName(yielderId)}'s ${yieldTask} → ${A.formatSlot(chosenAlt.slot, yieldDur)}`);

      clashScenes.push({
        id: clashId,
        round,
        device: c.device,
        overlapWindow: A.formatSlot(c.from, c.to - c.from),
        overlapFrom: c.from,
        overlapTo: c.to,
        contenders: [
          { agent: idX, name: shortName(idX), task: tX, beforeStart: beforeX, duration: reqX.duration, afterStart: currentSlots[tX], hard: reqX.hard, flexibility: reqX.flexibility },
          { agent: idY, name: shortName(idY), task: tY, beforeStart: beforeY, duration: reqY.duration, afterStart: currentSlots[tY], hard: reqY.hard, flexibility: reqY.flexibility }
        ],
        winner: winnerId,
        yielder: yielderId,
        winTask,
        yieldTask,
        bid,
        reasonCode,
        whySummary: reasonCode === 'HIGHER_FLEXIBILITY'
          ? `${shortName(yielderId)} had more flexibility in timing.`
          : reasonLabel(reasonCode, 0, shortName(winnerId)) + '.',
        resolutionSummary: `${shortName(yielderId)}'s ${yieldTask} moved to ${A.formatSlot(chosenAlt.slot, yieldDur)} in exchange for +${bid} fairness credit${bid !== 1 ? 's' : ''}.`,
        alternativesRejected: runnerUps.slice(0, 2).map(alt => ({
          slotLabel: A.formatSlot(alt.slot, yieldDur),
          reason: `Higher personal schedule displacement (+${alt.deltaCost} cost, ${alt.movedCount} step${alt.movedCount > 1 ? 's' : ''} shifted)`
        }))
      });
    }

    // Final hard rule verification through engine.js using ONLY dynamically concluded devices
    const dynamicDevices = A.collectDevices(packets, outages, options.sharedDevices || []);
    const totalRequests = packets.reduce((sum, p) => sum + p.requests.length, 0);
    let auditErrors = [];
    let sharedLab = null;
    if (totalRequests > 0 && dynamicDevices.length > 0) {
      sharedLab = A.labFromPackets(packets, options.startDate || A.upcomingMondayIso(), outages, dynamicDevices);
      auditErrors = E.audit(sharedLab, currentSlots);
    }
    const remainingClashes = A.findClashes(packets, currentSlots);
    const missedDeadlines = A.deadlineMisses(packets, currentSlots);

    for (const ag of agents) {
      const personalSlots = Object.fromEntries(
        packets.find(p => p.agent === ag.id).requests.map(r => [r.id, currentSlots[r.id]])
      );
      emit(roundsUsed + 1, 'coordinator', ag.id, 'PLAN', {
        agent: ag.id,
        slots: personalSlots,
        credits: liveCredits[ag.id]
      }, null);

      if (options.commitToAgents !== false) {
        ag.recordOutcome(soloSlotsByAgent[ag.id], currentSlots, creditDelta[ag.id], taskNotes[ag.id], !!options.announceInChat, { remainingClashes, auditErrors, missedDeadlines });
      }
    }

    const elapsedMs = Date.now() - startedAt;
    timeline.push({
      id: 'sys-done',
      round: roundsUsed,
      time: clockStr(startedAt, stepSec),
      from: 'coordinator',
      to: 'all',
      type: 'PLAN',
      summary: `Schedule check: ${initialClashes.length} → ${remainingClashes.length} clashes · ${auditErrors.length} rule errors · ${elapsedMs} ms`
    });

    return {
      beforeSlots,
      finalSlots: { ...currentSlots },
      soloSlotsByAgent,
      initialClashes,
      remainingClashes,
      auditErrors,
      missedDeadlines,
      escalated,
      roundsUsed,
      elapsedMs,
      creditDelta,
      finalCredits: liveCredits,
      clashScenes,
      timeline: totalRequests > 0 ? timeline : [],
      rawLog: totalRequests > 0 ? rawLog : [],
      devices: dynamicDevices,
      pressureMap: buildPressureMap(sharedLab, currentSlots, dynamicDevices)
    };
  }

  /* Compare 4 methods dynamically on whatever equipment & tasks the LLM concluded */
  function compareBaselines(profiles = A.demoProfiles(), outages = [], sharedDevices = []) {
    const packets = profiles.map(A.sharePacket);
    const totalRequests = packets.reduce((sum, p) => sum + p.requests.length, 0);
    const dynamicDevices = A.collectDevices(packets, outages, sharedDevices);
    if (!totalRequests || !dynamicDevices.length) return null;
    const sharedLab = A.labFromPackets(packets, A.upcomingMondayIso(), outages, dynamicDevices);

    // 1. Uncoordinated solo drafts
    const solo = A.beforeNegotiation(profiles, outages);

    // 2. First-Come-First-Served (Student A locks all, then W, then N)
    const fcfsSlots = {};
    const fcfsBlocks = [...outages];
    for (const p of packets) {
      const draft = A.soloDraft(p, fcfsBlocks);
      Object.assign(fcfsSlots, draft.slots);
      for (const r of p.requests) {
        if (draft.slots[r.id] !== undefined) {
          fcfsBlocks.push({ device: r.device, start: draft.slots[r.id], end: draft.slots[r.id] + r.duration });
        }
      }
    }

    // 3. Central Greedy (existing engine.js without private preferences or credits)
    const central = E.schedule(sharedLab);

    // 4. AURA Multi-Agent Negotiation
    const auraAgents = A.createAgents(profiles);
    const aura = runNegotiation(auraAgents, { outages, commitToAgents: true });

    function avgPreferenceCost(slots) {
      const fresh = A.createAgents(profiles);
      let total = 0;
      for (const ag of fresh) {
        const c = ag.scoreAssignment(slots);
        total += Number.isFinite(c) ? c : 60;
      }
      return Math.round((total / fresh.length) * 10) / 10;
    }

    return {
      uncoordinated: {
        label: 'Uncoordinated requests',
        clashes: solo.clashes.length,
        deadlineMisses: solo.misses.length,
        avgDisruptionCost: 0,
        privacyPreserved: true
      },
      fcfs: {
        label: 'First-come, first-served',
        clashes: A.findClashes(packets, fcfsSlots).length,
        deadlineMisses: A.deadlineMisses(packets, fcfsSlots).length,
        avgDisruptionCost: avgPreferenceCost(fcfsSlots),
        privacyPreserved: true
      },
      centralGreedy: {
        label: 'Central greedy scheduler',
        clashes: A.findClashes(packets, central.slots).length,
        deadlineMisses: A.deadlineMisses(packets, central.slots).length,
        avgDisruptionCost: avgPreferenceCost(central.slots),
        privacyPreserved: false
      },
      auraNegotiation: {
        label: 'LabPal negotiating agents',
        clashes: aura.remainingClashes.length,
        deadlineMisses: aura.missedDeadlines.length,
        avgDisruptionCost: avgPreferenceCost(aura.finalSlots),
        privacyPreserved: true,
        rounds: aura.roundsUsed
      }
    };
  }

  return { validateEnvelope, runNegotiation, buildPressureMap, compareBaselines };
})();
if (typeof module !== 'undefined') module.exports = LabNegotiate;
