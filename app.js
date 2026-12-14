/* LabPal · General-Purpose Multi-Agent Scheduling Frontend
   - Starts with 1 blank member ("Member 1") and 0 pre-configured instruments ([]).
   - LLM concludes member identity, domain, shared equipment catalog, tasks & rules.
   - Displays live 4-step workflow bar and builds Calendar/Heatmap strictly from concluded resources. */
'use strict';

(() => {
  const E = typeof LabEngine !== 'undefined' ? LabEngine : window.LabEngine;
  const A = typeof LabAgents !== 'undefined' ? LabAgents : window.LabAgents;
  const N = typeof LabNegotiate !== 'undefined' ? LabNegotiate : window.LabNegotiate;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let activeAgentId = 'agent_1';
  let logMode = 'plain';
  let planMode = 'after';
  let calScope = 'personal';
  let calGroup = 'device';
  let selectedClashIdx = 0;
  let ttsEnabled = true;
  let useLocalFallback = false;
  let appState = null;
  let liveStatusNote = '';
  let manualFullOrb = false;

  let visualMode = 'Idle';
  let audioCtx = null;
  let analyser = null;
  let micStream = null;
  let ttsAudioEl = null;
  let freqData = new Uint8Array(64);
  let recognition = null;
  let isRecording = false;
  let syntheticEnergy = 0;

  let availableVoices = [];
  let selectedVoiceURI = '';
  let voiceGender = 'male';

  const MALE_VOICE_RE = /\b(andrew|brian|guy|ryan|christopher|eric|roger|steffan|thomas|william|liam|connor|male|mark|george|james|richard|sean|daniel|alex|oliver|fred|david)\b/i;
  const FEMALE_VOICE_RE = /\b(ava|aria|jenny|sonia|libby|maisie|michelle|ana|emma|female|zira|hazel|susan|samantha|karen|moira|serena|tessa|victoria)\b/i;

  function scoreVoice(v, preferredGender = voiceGender) {
    const name = (v.name || '');
    const lang = (v.lang || '').toLowerCase();
    if (!lang.startsWith('en')) return -200;
    let s = 0;
    const isMale = MALE_VOICE_RE.test(name);
    const isFemale = FEMALE_VOICE_RE.test(name);
    if (preferredGender === 'male') {
      if (isMale) s += 140;
      if (isFemale) s -= 140;
      if (/andrew|brian|guy|ryan|christopher|eric|mark|george|daniel|google uk english male/i.test(name)) s += 45;
    } else {
      if (isFemale) s += 140;
      if (isMale) s -= 140;
    }
    if (/natural|neural/i.test(name)) s += 120;
    if (/google/i.test(name)) s += 65;
    if (!v.localService) s += 20;
    return s;
  }

  function refreshVoices(forceReselect = false) {
    if (!window.speechSynthesis) return;
    const raw = window.speechSynthesis.getVoices() || [];
    availableVoices = raw
      .filter(v => (v.lang || '').toLowerCase().startsWith('en'))
      .sort((a, b) => scoreVoice(b, voiceGender) - scoreVoice(a, voiceGender));
    if ((forceReselect || !selectedVoiceURI) && availableVoices.length) {
      selectedVoiceURI = availableVoices[0].voiceURI;
    }
  }
  if (window.speechSynthesis) {
    refreshVoices();
    window.speechSynthesis.onvoiceschanged = () => refreshVoices(false);
  }

  /* ---------- Browser-side store (powers GitHub Pages static link & offline mode) ---------- */
  const localStore = (() => {
    let isDemoPreset = false;
    let labStart = A.upcomingMondayIso();
    let labName = '';
    let agents = A.createAgents(A.emptyProfiles());
    let sharedDevices = [];
    let outages = [];
    let neg = null;
    let sessionApiKey = '';
    try { sessionApiKey = sessionStorage.getItem('labpal_or_key') || ''; } catch { /* ignore */ }
    let sessionModel = 'anthropic/claude-sonnet-5.5';

    function recompute(announceId = null) {
      sharedDevices = A.collectDevices(agents.map(a => a.sharePacket()), outages, sharedDevices);
      for (const ag of agents) {
        if (ag.profile.labName && !labName) labName = ag.profile.labName;
      }
      neg = N.runNegotiation(agents, { outages, sharedDevices, startDate: labStart, commitToAgents: false });
      let spoken = '';
      for (const ag of agents) {
        const notes = {};
        for (const sc of neg.clashScenes) {
          if (sc.yielder === ag.id) {
            const winnerName = A.memberLabel(agents.find(x => x.id === sc.winner)?.profile.name || sc.winner);
            notes[sc.yieldTask] = `${winnerName}'s agent won ${sc.device} (${sc.reasonCode.replace(/_/g, ' ').toLowerCase()}; +${sc.bid} credit${sc.bid !== 1 ? 's' : ''})`;
          } else if (sc.winner === ag.id) {
            notes[sc.winTask] = `Secured contested ${sc.device} slot (${sc.bid ? `-${sc.bid} credit${sc.bid !== 1 ? 's' : ''}` : 'priority held'})`;
          }
        }
        const msg = ag.recordOutcome(neg.soloSlotsByAgent[ag.id], neg.finalSlots, neg.creditDelta[ag.id] || 0, notes, ag.id === announceId, neg);
        if (ag.id === announceId) spoken = msg;
      }
      return spoken;
    }
    recompute(null);

    function detectDaysInClause(str) {
      const l = str.toLowerCase();
      const w2 = /next week|week\s*2/.test(l) ? 5 : 0;
      if (/\b(every\s*(?:week)?day|mon(?:day)?\s*(?:to|through|-|–)\s*fri(?:day)?|all\s*week)\b/.test(l)) return [0 + w2, 1 + w2, 2 + w2, 3 + w2, 4 + w2];
      if (/\bmon(?:day)?\s*(?:to|through|-|–)\s*thu(?:rsday)?\b/.test(l)) return [0 + w2, 1 + w2, 2 + w2, 3 + w2];
      const out = [];
      if (/\bmon/.test(l)) out.push(0 + w2);
      if (/\btue/.test(l)) out.push(1 + w2);
      if (/\bwed/.test(l)) out.push(2 + w2);
      if (/\bthu/.test(l)) out.push(3 + w2);
      if (/\bfri/.test(l)) out.push(4 + w2);
      return out;
    }

    const STOP_TRAIL = /\s+(?:on|for|at|from|by|before|until|due|in|this|next|every|monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri|morning|afternoon|evening|week|\d).*$/i;
    const BAD_WORDS = /^(?:me|my|us|it|that|this|work|class|classes|lecture|lectures|meeting|doctor|appointment|hours?|hrs?|time|schedule|timetable|day|week|morning|afternoon)$/i;

    function extractOpenDeviceBrowser(clause, catalog) {
      const raw = String(clause || '').trim();
      const low = raw.toLowerCase();
      for (const ex of catalog) {
        const exLow = ex.toLowerCase();
        const core = exLow.replace(/\b(machine|instrument|system|rig|unit|device|station|spectrometer|thermal cycler|cluster)\b/g, '').trim();
        if (low.includes(exLow) || (core.length >= 3 && new RegExp(`\\b${core.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(low))) return ex;
      }
      const patterns = [
        /(?:hours?|hrs?|h)\s+(?:on|using|with|in|at)\s+(?:the\s+|a\s+|an\s+)?([A-Za-z0-9][\w\s/-]{1,34})/i,
        /\b(?:on|using)\s+the\s+([A-Za-z0-9][\w\s/-]{1,34})/i,
        /\b(?:use|book|reserve|need|run|access|operate)\s+(?:the\s+|a\s+|an\s+)?([A-Za-z0-9][\w\s/-]{1,34}?)(?=\s+(?:for|on|at|from|by|before|until|monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri|morning|afternoon|\d)|$)/i,
        /\b(?:on)\s+([A-Z0-9][\w/-]*(?:\s+[A-Za-z0-9][\w/-]*){0,2})/
      ];
      for (const re of patterns) {
        const m = raw.match(re);
        if (!m || !m[1]) continue;
        let cand = m[1].replace(STOP_TRAIL, '').replace(/^(?:the|a|an|my|our)\s+/i, '').trim();
        if (!cand || BAD_WORDS.test(cand) || /^\d+\s*(?:hours?|hrs?|h)?$/i.test(cand)) continue;
        return A.canonicalizeDevice(cand, catalog);
      }
      const gen = raw.match(/\b(3D\s*printer|laser\s*cutter|CNC(?:\s*mill)?|GPU(?:\s*cluster|\s*node|\s*server)?|oscilloscope|wind\s*tunnel|confocal\s*microscope|electron\s*microscope|microscope|PCR(?:\s*machine|\s*thermal\s*cycler)?|qPCR|centrifuge|autoclave|incubator|fume\s*hood|rotary\s*evaporator|rotavap|HPLC|GC-MS|LC-MS|UV-Vis(?:\s*spectrometer)?|FTIR|NMR|XRD|SEM|TEM|spectrometer|glovebox)\b/i);
      return gen ? A.canonicalizeDevice(gen[1], catalog) : null;
    }

    function extractIdentityBrowser(text) {
      const out = {};
      const nm = text.match(/(?:[Mm]y name is|[Ii] am|[Ii]'m|[Tt]his is)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)(?=\s*(?:,|\.|and\b|from\b|in\b|a\b|an\b|$))/);
      if (nm && !/^(?:busy|free|unavailable|ready|here|looking|asking|booking|working|planning)$/i.test(nm[1])) out.name = nm[1].trim();
      const rm = text.match(/\b((?:year[- ]\d+\s+)?(?:phd|doctoral|master'?s|undergrad(?:uate)?|postdoc|final[- ]year|robotics|biology|chemistry|physics|ai|engineering)\s*(?:student|researcher|candidate|engineer|lead)?)\b/i);
      if (rm && rm[1].trim().length >= 3) out.role = rm[1].trim().replace(/^./, c => c.toUpperCase());
      const lm = text.match(/\b(?:in|for|at)\s+(?:the\s+|our\s+)?([A-Za-z0-9][A-Za-z0-9\s&-]{1,26}?\s+(?:Lab|Laboratory|Workshop|Studio|Cluster|Facility))\b/i);
      if (lm) out.lab_name = lm[1].trim().replace(/\b\w/g, c => c.toUpperCase());
      return Object.keys(out).length ? { kind: 'identity', ...out } : null;
    }

    function parseCompoundIntake(text) {
      const items = [], descriptions = [];
      const liveCat = [...sharedDevices];
      const idItem = extractIdentityBrowser(text);
      if (idItem) {
        items.push(idItem);
        descriptions.push(`set profile to ${[idItem.name, idItem.role, idItem.lab_name].filter(Boolean).join(' · ')}`);
      }
      const tokens = String(text || '').split(/(\s*(?:,|;|\.\s+|\bthen\b|\bafter that\b|\bfollowed by\b|\band\b|\balso\b|\bplus\b)\s*)/i).filter(Boolean);
      const clauses = [];
      let seq = false, buf = '';
      for (const tok of tokens) {
        if (/^\s*(?:,|;|\.\s+|\bthen\b|\bafter that\b|\bfollowed by\b|\band\b|\balso\b|\bplus\b)\s*$/i.test(tok)) {
          if (buf.trim()) { clauses.push({ text: buf.trim(), seq }); buf = ''; }
          seq = /\b(then|after that|followed by)\b/i.test(tok);
        } else {
          buf += (buf ? ' ' : '') + tok;
        }
      }
      if (buf.trim()) clauses.push({ text: buf.trim(), seq });

      let cursorDay = 0;
      for (const c of clauses) {
        const cl = c.text, l = cl.toLowerCase();
        const days = detectDaysInClause(cl);
        const hrsRange = A.detectHours(cl);
        const dev = extractOpenDeviceBrowser(cl, liveCat);

        if (/\b(class|classes|lecture|lectures|teach|teaching|ta\b|doctor|appointment|meeting|busy|unavailable|can't|cannot|no lab)\b/.test(l) && !dev) {
          const tDays = days.length ? days : [1];
          for (const d of tDays) items.push({ kind: 'unavailable', day: d, from: hrsRange.from, to: hrsRange.to, hard: true, private_reason: cl });
          descriptions.push(`mark ${tDays.map(d => A.DAY_NAMES[d]).join(', ')} (${hrsRange.from}–${hrsRange.to}) unavailable`);
          continue;
        }

        const durMatch = l.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h\b)/);
        if (dev) {
          if (!liveCat.includes(dev)) liveCat.push(dev);
          const hrs = durMatch ? Number(durMatch[1]) : 2;
          const dlMatch = l.match(/\b(?:by|before|until|due|expires?|degrades?)\s+(?:on\s+)?(monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri)/);
          const dlDay = dlMatch ? (detectDaysInClause(dlMatch[1] + (/next week|week\s*2/.test(l) ? ' week 2' : ''))[0] ?? null) : null;
          let prefDay = days.find(d => d !== dlDay);
          if (prefDay === undefined) prefDay = (days.length && !dlMatch) ? days[0] : Math.min(9, c.seq ? cursorDay + 1 : cursorDay);
          cursorDay = prefDay;
          const purpose = cl.match(/\bfor\s+([a-zA-Z0-9][\w\s-]{2,24}?)(?=\s+(?:on|by|before|until|from|at|monday|tuesday|wednesday|thursday|friday|morning|afternoon)|$)/i);
          const title = (purpose && !/^\d/.test(purpose[1])) ? purpose[1].trim().replace(/^./, x => x.toUpperCase()) : `${dev} session`;
          const hard = Boolean(dlDay !== null || /\b(must|urgent|hard|expire|degrade|deadline)\b/.test(l));
          const item = { kind: 'add_task', title, device: dev, hours: hrs, day: prefDay, from: hrsRange.from, hard, seqAfterPrev: c.seq, private_reason: cl };
          if (dlDay !== null) item.by = { day: dlDay, time: '18:00' };
          items.push(item);
          descriptions.push(`reserve ${hrs}h on ${dev} (${c.seq ? 'after previous step, ' : ''}target ${A.DAY_NAMES[prefDay]} ${hrsRange.from}${item.by ? `, deadline ${A.DAY_NAMES[item.by.day]} 18:00` : ''})`);
        }
      }
      return { items, descriptions };
    }

    function richLocalParse(ag, text, slots) {
      const lower = String(text || '').trim().toLowerCase();
      const priv = ag.getPrivateState();
      const p = priv.profile;
      const first = A.memberLabel(p.name);
      const days = detectDaysInClause(text);
      const dayIdx = days.length ? days[0] : null;
      const dev = extractOpenDeviceBrowser(text, sharedDevices);
      const task = p.tasks.find(t => lower.includes(t.id.toLowerCase())) || (dev ? p.tasks.find(t => t.device === dev) : null) || p.tasks[0];

      const change = A.localChange(p, text, dev, slots);
      if (change) return change;
      const isQuestion = /\?$/.test(lower) || /^(what|when|why|how|which|where|who|show|tell|check|list|explain)\b/.test(lower) || /\b(want to know|what i have|what do i have|do i have|my schedule|my timetable|plan for)\b/.test(lower);
      if (isQuestion && !/^(?:can|could|will) (?:i|you|we) (?:book|reserve|schedule|use)\b/.test(lower) && !/\b(can i move|please move|swap|block|cancel|redo|repeat)\b/.test(lower)) {
        if (!p.tasks.length && dayIdx === null) {
          return {
            intent: 'ask', items: [],
            readback: `Nothing is scheduled yet, ${first}, because we start with zero pre-set assumptions. Tell me which shared equipment or resources you need, how many hours each session takes, and any busy times or deadlines.`,
            confidence: 0.95
          };
        }
        if (/\b(why|reason|moved|shifted|clash|credit)\b/.test(lower) && task) {
          const mt = task;
          return {
            intent: 'ask', items: [],
            readback: `Here is the breakdown for ${mt.title} (${mt.id}), ${first}: ${mt.device} — ${A.formatSlot(slots[mt.id], mt.duration)}. ${priv.explanations[mt.id] || 'No reason was recorded.'} You hold ${p.credits} fairness credits.`,
            confidence: 0.95
          };
        }
        if (dayIdx !== null) {
          const dayBlocks = p.unavailable.filter(u => u.day === dayIdx);
          const runs = p.tasks.filter(t => slots[t.id] !== undefined && Math.floor(slots[t.id] / 20) === dayIdx).sort((a, b) => slots[a.id] - slots[b.id]);
          const blockTxt = dayBlocks.length ? `Your calendar protects ${dayBlocks.map(u => `${E.at(u.start)}–${E.at(u.end)} (${u.reason})`).join(' and ')}.` : 'You have no personal unavailable blocks on that day.';
          const runTxt = runs.length
            ? runs.map(t => `You have ${t.title} (${t.id}) on ${t.device} from ${E.at(slots[t.id] % 20)} to ${E.at((slots[t.id] % 20) + t.duration)}.`).join(' ')
            : 'No shared equipment runs are scheduled on that day.';
          return { intent: 'ask', items: [], readback: `Looking at ${A.DAY_NAMES[dayIdx]}, ${first}: ${blockTxt} ${runTxt}`, confidence: 0.95 };
        }
        const all = [...p.tasks].sort((a, b) => (slots[a.id] ?? Infinity) - (slots[b.id] ?? Infinity));
        return {
          intent: 'ask', items: [],
          readback: `Here is your negotiated schedule, ${first}: ${all.map(t => `${t.title} on ${t.device} (${A.formatSlot(slots[t.id], t.duration)})`).join('; then ')}. ${A.scheduleIssues(neg) || 'No current conflicts reported'}. You hold ${p.credits} fairness credits.`,
          confidence: 0.95
        };
      }

      const compound = parseCompoundIntake(text);
      if (compound.items.length >= 1) {
        return {
          intent: compound.items.some(x => x.kind === 'add_task') ? 'add_task' : 'add_constraint',
          items: compound.items,
          readback: `Draft: ${compound.descriptions.join('; ')}. Confirm to apply?`,
          confidence: 0.94
        };
      }

      if (/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h\b)|\b(book|schedule|reserve|need)\b/.test(lower) && !dev) {
        return {
          intent: 'chat', items: [], readback: '', confidence: 0.6,
          clarify: `Which shared instrument, workstation, or resource do you need${sharedDevices.length ? ` (registered so far: ${sharedDevices.join(', ')}, or name a new one)` : ''}, and for roughly how many hours?`
        };
      }

      return {
        intent: 'chat', items: [],
        readback: p.tasks.length === 0
          ? 'Tell me your name or workspace (optional), which shared instruments or equipment you need, how many hours each session takes, and any busy times or deadlines—I will conclude the resources automatically.'
          : `I am tracking your ${p.tasks.length} requested step${p.tasks.length > 1 ? 's' : ''} and ${p.credits} fairness credits. Ask about any day or tell me any new resource booking or constraint.`,
        confidence: 0.9
      };
    }

    async function browserOpenRouterConsult(ag, text, slots) {
      if (!sessionApiKey) return richLocalParse(ag, text, slots);
      const p = ag.getPrivateState().profile;
      const sys = `You are LabPal, a general-purpose personal AI scheduling partner for any shared lab, workshop, GPU cluster, or studio. NOTHING IS KNOWN IN ADVANCE: do NOT assume chemistry unless mentioned. Conclude user identity ("kind":"identity","name","role","lab_name") if introduced. Dynamic Public Equipment Catalog discovered so far: ${JSON.stringify(sharedDevices)} (reuse exact string if user refers to an existing catalog item or synonym; otherwise conclude a clean canonical equipment name in "device"; if user asks to book work without naming equipment, ask in "clarify"). Day indices 0=Mon W1..9=Fri W2 (08:00-18:00). Current tasks: ${JSON.stringify(p.tasks.map(t => ({ id: t.id, title: t.title, device: t.device, slot: A.formatSlot(slots[t.id], t.duration) })))}. Unavailable: ${JSON.stringify(p.unavailable)}. Credits: ${p.credits}. Reply ONLY with raw JSON: {"intent":"add_constraint"|"add_task"|"preference"|"repeat"|"cancel"|"object"|"outage"|"ask"|"chat","items":[],"readback":"Rich 3-4 sentence spoken response without markdown asterisks","confidence":0.95,"clarify":null}`;
      const models = [sessionModel, 'anthropic/claude-sonnet-4.5', 'anthropic/claude-3.5-sonnet', 'qwen/qwen-2.5-72b-instruct'];
      for (const m of models) {
        try {
          const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${sessionApiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: m, temperature: 0.35, max_tokens: 850, messages: [{ role: 'system', content: sys }, { role: 'user', content: text }] })
          });
          if (!r.ok) {
            if (r.status === 401) break;
            continue;
          }
          const data = await r.json();
          const raw = String(data?.choices?.[0]?.message?.content || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
          const parsed = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
          sessionModel = m;
          return parsed;
        } catch { /* next */ }
      }
      return richLocalParse(ag, text, slots);
    }

    function snapshot(viewerId) {
      const viewer = agents.find(a => a.id === viewerId) || agents[0];
      const viewerState = viewer.getPrivateState();
      const directory = agents.map(a => a.getDirectoryCard());
      const nameById = Object.fromEntries(directory.map(d => [d.id, d.name]));
      const colorById = Object.fromEntries(directory.map(d => [d.id, d.theme.accent]));
      const publicCalendar = agents.flatMap(ag =>
        ag.sharePacket().requests
          .filter(r => neg.finalSlots[r.id] !== undefined)
          .map(r => ({
            id: r.id, agent: ag.id, ownerName: nameById[ag.id], accent: colorById[ag.id],
            device: r.device, start: neg.finalSlots[r.id], duration: r.duration,
            attendance: r.attendance, whenLabel: A.formatSlot(neg.finalSlots[r.id], r.duration)
          }))
      );
      const profSnap = agents.map(a => a.getPrivateState().profile);
      const totalTasksCount = profSnap.reduce((sum, p) => sum + p.tasks.length, 0);
      const readyAgentsCount = profSnap.filter(p => p.tasks.length > 0).length;

      let workflowStage = 1;
      if (viewerState.pendingProposal) workflowStage = 2;
      else if (totalTasksCount > 0 && readyAgentsCount >= 2) workflowStage = 4;
      else if (totalTasksCount > 0) workflowStage = 3;

      return {
        labStart,
        labName: labName || 'New Shared Workspace',
        formattedDates: E.dates({ start: labStart }),
        isDemoPreset,
        totalTasksCount,
        readyAgentsCount,
        workflowStage,
        devices: [...sharedDevices],
        dayNames: A.DAY_NAMES,
        llm: sessionApiKey
          ? { connected: true, provider: 'OpenRouter (Browser)', model: sessionModel, warning: null }
          : { connected: false, provider: 'Local Engine', model: 'Static Mode', warning: null },
        directory,
        viewer: viewerState,
        outages,
        publicCalendar,
        negotiation: {
          beforeSlots: neg.beforeSlots,
          finalSlots: neg.finalSlots,
          viewerSoloSlots: neg.soloSlotsByAgent[viewer.id] || {},
          initialClashesCount: neg.initialClashes.length,
          remainingClashesCount: neg.remainingClashes.length,
          auditErrors: neg.auditErrors,
          missedDeadlines: neg.missedDeadlines,
          roundsUsed: neg.roundsUsed,
          elapsedMs: neg.elapsedMs,
          finalCredits: neg.finalCredits,
          creditDelta: neg.creditDelta,
          clashScenes: neg.clashScenes,
          timeline: neg.timeline,
          rawLog: neg.rawLog,
          pressureMap: neg.pressureMap
        },
        baselines: N.compareBaselines(profSnap, outages, sharedDevices)
      };
    }

    return {
      getState: id => snapshot(id),
      negotiate: id => ({ spokenSummary: recompute(id), state: snapshot(id) }),
      addMember() {
        let nextNum = agents.length + 1;
        while (agents.some(a => a.id === `agent_${nextNum}`)) nextNum++;
        const newAg = new A.AuraAgent(A.createBlankProfile(nextNum));
        agents.push(newAg);
        recompute(null);
        return { state: snapshot(newAg.id) };
      },
      async consult(id, text, revisionOf) {
        const ag = agents.find(a => a.id === id) || agents[0];
        const parsed = await browserOpenRouterConsult(ag, text, neg.finalSlots);
        const consultation = ag.receiveConsultation(parsed, text, revisionOf);
        return { consultation, state: snapshot(ag.id) };
      },
      confirm(id, accept, proposalId) {
        const ag = agents.find(a => a.id === id) || agents[0];
        ag.checkDraft(proposalId);
        if (accept) {
          const conf = ag.confirmProposal(sharedDevices);
          for (const d of conf.discoveredDevices || []) if (!sharedDevices.includes(d)) sharedDevices.push(d);
          if (conf.labName) labName = conf.labName;
          for (const out of conf.outageRequests || []) outages.push(out);
          const spokenSummary = recompute(ag.id);
          return { accepted: true, spokenSummary, state: snapshot(ag.id) };
        }
        const d = ag.discardProposal();
        return { accepted: false, spokenSummary: d.reply, state: snapshot(ag.id) };
      },
      addOutage(id, device, day, fromSlot, toSlot) {
        const dev = A.canonicalizeDevice(device || sharedDevices[0] || 'Shared Equipment', sharedDevices);
        if (!sharedDevices.includes(dev)) sharedDevices.push(dev);
        outages.push({ device: dev, start: day * 20 + fromSlot, end: day * 20 + toSlot });
        const spokenSummary = recompute(id);
        return { spokenSummary, state: snapshot(id) };
      },
      deleteMemory(id, kind, idx) {
        const ag = agents.find(a => a.id === id) || agents[0];
        if (kind === 'note') ag.profile.privateNotes.splice(idx, 1);
        if (kind === 'unavailable') ag.profile.unavailable.splice(idx, 1);
        recompute(id);
        return { state: snapshot(id) };
      },
      setProfiles(profiles, id) {
        const next = A.prepareProfiles(profiles, labStart);
        isDemoPreset = false;
        agents = next.agents;
        sharedDevices = next.devices;
        labName = profiles.find(p => p.labName)?.labName || 'Custom Workspace';
        outages = [];
        recompute(null);
        return { state: snapshot(id || agents[0].id) };
      },
      loadPreset(id) {
        isDemoPreset = true;
        labStart = '2026-12-14';
        labName = 'Shared Chemistry Lab';
        agents = A.createAgents(A.demoProfiles());
        sharedDevices = [...A.DEVICES];
        outages = [];
        recompute(null);
        return { state: snapshot(id && agents.some(a => a.id === id) ? id : 'agent_A') };
      },
      setApiKey(key, id) {
        sessionApiKey = String(key || '').trim();
        try { sessionStorage.setItem('labpal_or_key', sessionApiKey); } catch { /* ignore */ }
        return { state: snapshot(id) };
      },
      reset() {
        isDemoPreset = false;
        labStart = A.upcomingMondayIso();
        labName = '';
        agents = A.createAgents(A.emptyProfiles());
        sharedDevices = [];
        outages = [];
        recompute(null);
        return { state: snapshot(agents[0].id) };
      }
    };
  })();

  /* ---------- API Communication ---------- */
  async function apiGetState(agentId = activeAgentId) {
    const isGithubPages = /\.github\.io$/i.test(location.hostname);
    if (!useLocalFallback && !isGithubPages && location.protocol.startsWith('http')) {
      try {
        const r = await fetch(`/api/state?agent=${encodeURIComponent(agentId)}`);
        const ct = r.headers.get('content-type') || '';
        if (r.ok && ct.includes('application/json')) return await r.json();
        if (appState) throw Error('Workspace unavailable. Try again.');
        useLocalFallback = true;
      } catch (err) {
        if (appState) throw err;
        useLocalFallback = true;
      }
    } else {
      useLocalFallback = true;
    }
    return localStore.getState(agentId);
  }

  async function apiPost(path, body = {}) {
    if (!useLocalFallback && location.protocol.startsWith('http')) {
      // A failed write must not silently start a separate browser workspace.
      const r = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
      if (!(r.headers.get('content-type') || '').includes('application/json')) throw Error('Unexpected server response.');
      const data = await r.json();
      if (!r.ok) throw Error(data.error || 'Request failed');
      return data;
    }
    if (path === '/api/member/add') return localStore.addMember();
    if (path === '/api/consult') return await localStore.consult(body.agentId, body.text, body.revisionOf);
    if (path === '/api/confirm') return localStore.confirm(body.agentId, body.accept, body.proposalId);
    if (path === '/api/outage') return localStore.addOutage(body.agentId, body.device, body.day, body.fromSlot, body.toSlot);
    if (path === '/api/memory/delete') return localStore.deleteMemory(body.agentId, body.kind, body.index);
    if (path === '/api/profiles') return localStore.setProfiles(body.profiles, body.agentId);
    if (path === '/api/preset') return localStore.loadPreset(body.agentId);
    if (path === '/api/apikey') return localStore.setApiKey(body.apiKey, body.agentId);
    if (path === '/api/negotiate') return localStore.negotiate(body.agentId);
    if (path === '/api/reset') return localStore.reset();
    return { state: localStore.getState(body.agentId) };
  }

  /* ---------- Voice Synthesis ---------- */
  let speechGeneration = 0;
  async function speak(text) {
    if (!ttsEnabled || !text) return;
    stopSpeaking();
    const generation = speechGeneration;

    if (!useLocalFallback && appState?.llm?.connected && location.protocol.startsWith('http')) {
      try {
        const r = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, agentId: activeAgentId, gender: voiceGender })
        });
        if (r.status === 200 && (r.headers.get('content-type') || '').includes('audio')) {
          const blob = await r.blob();
          if (generation !== speechGeneration) return;
          const url = URL.createObjectURL(blob);
          ttsAudioEl = new Audio(url);
          audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
          if (audioCtx.state === 'suspended') await audioCtx.resume();
          if (generation !== speechGeneration) return;
          const src = audioCtx.createMediaElementSource(ttsAudioEl);
          analyser = audioCtx.createAnalyser();
          analyser.fftSize = 128;
          src.connect(analyser);
          analyser.connect(audioCtx.destination);
          freqData = new Uint8Array(analyser.frequencyBinCount);

          if (visualMode !== 'ReadBack' && visualMode !== 'Listening') setOrbMode('Speaking');
          syntheticEnergy = 0.65;
          ttsAudioEl.onended = () => {
            URL.revokeObjectURL(url);
            analyser = null;
            ttsAudioEl = null;
            syntheticEnergy = 0;
            syncModeFromState();
          };
          await ttsAudioEl.play();
          return;
        }
      } catch { /* fall through */ }
    }

    if (generation !== speechGeneration || !window.speechSynthesis) return;
    try {
      refreshVoices();
      const u = new SpeechSynthesisUtterance(text);
      const chosen = availableVoices.find(v => v.voiceURI === selectedVoiceURI) || availableVoices[0];
      if (chosen) u.voice = chosen;
      const isNatural = chosen && /natural|neural|google/i.test(chosen.name);
      u.rate = isNatural ? 1.01 : 0.99;
      u.pitch = isNatural ? 1.0 : (voiceGender === 'male' ? 0.94 : 1.02);
      u.onstart = () => {
        if (visualMode !== 'ReadBack' && visualMode !== 'Listening') setOrbMode('Speaking');
        syntheticEnergy = 0.6;
      };
      u.onend = () => {
        syntheticEnergy = 0;
        syncModeFromState();
      };
      u.onerror = () => {
        syntheticEnergy = 0;
        syncModeFromState();
      };
      window.speechSynthesis.speak(u);
    } catch { /* ignore */ }
  }

  function stopSpeaking() {
    speechGeneration++;
    if (ttsAudioEl) {
      try { ttsAudioEl.pause(); } catch { /* ignore */ }
      ttsAudioEl = null;
    }
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    syntheticEnergy = 0;
  }

  /* ---------- Microphone & Speech Recognition ---------- */
  async function startMicAnalyser(session) {
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (recognition !== session || !isRecording) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      micStream = stream;
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') await audioCtx.resume();
      const source = audioCtx.createMediaStreamSource(micStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      freqData = new Uint8Array(analyser.frequencyBinCount);
    } catch { /* optional */ }
  }

  function stopMicAnalyser() {
    if (micStream) {
      micStream.getTracks().forEach(t => t.stop());
      micStream = null;
    }
    analyser = null;
  }

  function cancelRecording() {
    if (recognition) {
      recognition.onresult = recognition.onend = recognition.onerror = null;
      try { recognition.abort(); } catch { /* already stopped */ }
      recognition = null;
    }
    isRecording = false;
    stopMicAnalyser();
    updateRecordingButtons(false);
  }

  function toggleVoiceInput() {
    if (busy || editor.open) return;
    stopSpeaking();
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (isRecording) {
      if (recognition) try { recognition.stop(); } catch { cancelRecording(); }
      stopMicAnalyser();
      updateRecordingButtons(false);
      liveStatusNote = '';
      syncModeFromState();
      renderChatFeed();
      return;
    }

    if (!SR) {
      liveStatusNote = 'Speech recognition is unavailable here — type your message below.';
      renderChatFeed();
      $('askInput').focus();
      return;
    }

    isRecording = true;
    updateRecordingButtons(true);
    setOrbMode('Listening');
    liveStatusNote = 'Listening…';
    renderChatFeed();
    recognition = new SR();
    startMicAnalyser(recognition);
    const previous = $('askInput').value;
    recognition.lang = 'en-US';
    recognition.interimResults = true;
    recognition.continuous = false;

    let finalTranscript = '';
    recognition.onresult = ev => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const chunk = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) finalTranscript += chunk;
        else interim += chunk;
      }
      const combined = (finalTranscript || interim).trim();
      if (combined) $('askInput').value = [previous, combined].filter(Boolean).join(' ');
    };

    recognition.onerror = () => {
      cancelRecording();
      $('askInput').value = previous;
      liveStatusNote = 'Voice input failed. Try again or type your message.';
      syncModeFromState();
      renderChatFeed();
    };

    recognition.onend = () => {
      const captured = finalTranscript ? [previous, finalTranscript].filter(Boolean).join(' ').trim() : '';
      recognition = null;
      if (!captured) $('askInput').value = previous;
      isRecording = false;
      stopMicAnalyser();
      updateRecordingButtons(false);
      liveStatusNote = '';
      if (captured) submitConsultation(captured);
      else {
        syncModeFromState();
        renderChatFeed();
      }
    };

    try { recognition.start(); } catch { recognition.onerror(); }
  }

  function updateRecordingButtons(rec) {
    $('micBtn').classList.toggle('recording', rec);
  }

  function setOrbMode(mode) {
    visualMode = mode;
    const chip = $('orbStateChip');
    chip.className = 'state-chip';
    if (mode === 'Idle') {
      chip.hidden = true;
      chip.textContent = '';
    } else {
      chip.hidden = false;
      if (mode === 'Listening') {
        chip.classList.add('listening');
        chip.textContent = 'Listening…';
      } else if (mode === 'Thinking') {
        chip.textContent = 'Concluding Resources & Constraints…';
      } else if (mode === 'ReadBack') {
        chip.classList.add('readback');
        chip.textContent = 'Confirm Below';
      } else if (mode === 'Negotiating') {
        chip.textContent = 'Negotiating…';
      } else if (mode === 'Speaking') {
        chip.textContent = 'LabPal Speaking…';
      }
    }

    const askBar = $('askForm');
    if (askBar) {
      const active = mode === 'Listening' || mode === 'Speaking' || mode === 'Thinking' || mode === 'Negotiating';
      askBar.classList.toggle('vibrating', active);
    }
    renderWorkflowBar();
  }

  function syncModeFromState() {
    if (!appState) return;
    if (appState.viewer.pendingProposal) setOrbMode('ReadBack');
    else setOrbMode('Idle');
  }

  /* ---------- 60fps Canvas Engine ---------- */
  function startCanvasEngine() {
    const orbCanvas = $('orbCanvas');
    const waveCanvas = $('waveCanvas');
    const barCanvas = $('barWaveCanvas');
    const octx = orbCanvas.getContext('2d');
    const wctx = waveCanvas.getContext('2d');
    const bctx = barCanvas.getContext('2d');
    let t = 0;
    let smoothLevel = 0.08;

    function hexToRgb(hex) {
      const n = parseInt((hex || '#38bdf8').replace('#', ''), 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }

    function drawWave(ctx, W, H, r1, g1, b1, r2, g2, b2, ampScale) {
      const midY = H / 2;
      ctx.clearRect(0, 0, W, H);
      for (let w = 0; w < 3; w++) {
        ctx.beginPath();
        for (let x = 0; x <= W; x += 4) {
          const norm = x / W;
          const envelope = Math.sin(norm * Math.PI);
          let audioMod = 0;
          if (analyser) {
            const idx = Math.min(freqData.length - 1, Math.floor(norm * freqData.length));
            audioMod = (freqData[idx] / 255) * 14 * ampScale;
          }
          const waveAmp = (2 + smoothLevel * 18 * ampScale + audioMod) * envelope * (1 - w * 0.22);
          const y = midY + Math.sin(norm * (12 + w * 4) - t * (3.4 + w)) * waveAmp;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = w === 0
          ? `rgba(${r1},${g1},${b1},0.85)`
          : w === 1
            ? `rgba(${r2},${g2},${b2},0.65)`
            : 'rgba(244,114,182,0.45)';
        ctx.lineWidth = w === 0 ? 1.9 : 1.2;
        ctx.stroke();
      }
    }

    function frame() {
      t += 0.028;
      let targetLevel = 0.08;
      if (analyser) {
        analyser.getByteFrequencyData(freqData);
        let sum = 0;
        for (let i = 0; i < freqData.length; i++) sum += freqData[i];
        targetLevel = Math.min(1, (sum / (freqData.length * 135)) + 0.1);
      } else if (visualMode === 'Listening') {
        targetLevel = 0.42 + 0.26 * Math.sin(t * 4.3) * Math.cos(t * 2.6);
      } else if (visualMode === 'Speaking' || syntheticEnergy > 0) {
        targetLevel = 0.38 + 0.26 * Math.abs(Math.sin(t * 3.9));
      } else if (visualMode === 'Thinking') {
        targetLevel = 0.28 + 0.14 * Math.sin(t * 7);
      } else if (visualMode === 'Negotiating') {
        targetLevel = 0.45 + 0.22 * Math.sin(t * 5.2);
      } else if (visualMode === 'ReadBack') {
        targetLevel = 0.16 + 0.06 * Math.sin(t * 2.2);
      } else {
        targetLevel = 0.08 + 0.03 * Math.sin(t * 1.5);
      }
      smoothLevel += (targetLevel - smoothLevel) * 0.18;

      const theme = appState?.viewer?.profile?.theme || { accent: '#2dd4bf', secondary: '#a78bfa' };
      const [r1, g1, b1] = hexToRgb(document.documentElement.style.getPropertyValue("--chosen-accent") || theme.accent);
      const [r2, g2, b2] = hexToRgb(theme.secondary || '#a78bfa');

      const W = orbCanvas.width, H = orbCanvas.height;
      const cx = W / 2, cy = H / 2;
      octx.clearRect(0, 0, W, H);

      const halo = octx.createRadialGradient(cx, cy, 18, cx, cy, 128);
      halo.addColorStop(0, `rgba(${r1},${g1},${b1},${0.18 + smoothLevel * 0.24})`);
      halo.addColorStop(0.55, `rgba(${r2},${g2},${b2},${0.12 + smoothLevel * 0.16})`);
      halo.addColorStop(1, 'rgba(0,0,0,0)');
      octx.fillStyle = halo;
      octx.beginPath();
      octx.arc(cx, cy, 130, 0, Math.PI * 2);
      octx.fill();

      for (let k = 0; k < 2; k++) {
        octx.save();
        octx.translate(cx, cy);
        octx.rotate((k === 0 ? 0.42 : -0.55) + t * (k === 0 ? 0.16 : -0.12));
        octx.scale(1, 0.38);
        octx.beginPath();
        octx.arc(0, 0, 108 + smoothLevel * 15, 0, Math.PI * 2);
        octx.strokeStyle = k === 0 ? `rgba(${r1},${g1},${b1},0.3)` : `rgba(${r2},${g2},${b2},0.26)`;
        octx.lineWidth = 1.3;
        octx.stroke();
        octx.restore();
      }

      const baseRadius = visualMode === 'Thinking' ? 58 : 66;
      const speedMult = visualMode === 'Thinking' ? 2.1 : visualMode === 'Listening' ? 1.6 : 1.05;

      for (let layer = 0; layer < 5; layer++) {
        const phase = t * speedMult * (0.8 + layer * 0.19) + layer * 1.25;
        const amp = (4 + smoothLevel * 22) * (1 + (layer % 2) * 0.25);
        const freqA = 3 + (layer % 3);
        const freqB = 5 + ((layer + 1) % 3);

        octx.beginPath();
        const steps = 110;
        for (let i = 0; i <= steps; i++) {
          const ang = (i / steps) * Math.PI * 2;
          let binBoost = 0;
          if (analyser) {
            const bin = Math.floor(((i % 30) / 30) * (freqData.length - 1));
            binBoost = (freqData[bin] / 255) * 13;
          }
          const r = baseRadius
            + Math.sin(ang * freqA + phase) * amp * 0.65
            + Math.cos(ang * freqB - phase * 1.2) * amp * 0.45
            + binBoost;
          const x = cx + Math.cos(ang) * r;
          const y = cy + Math.sin(ang) * r;
          if (i === 0) octx.moveTo(x, y);
          else octx.lineTo(x, y);
        }
        octx.closePath();
        const mix = layer / 4;
        const rr = Math.round(r1 * (1 - mix) + r2 * mix);
        const gg = Math.round(g1 * (1 - mix) + g2 * mix);
        const bb = Math.round(b1 * (1 - mix) + b2 * mix);
        octx.strokeStyle = `rgba(${rr},${gg},${bb},${0.5 + smoothLevel * 0.4})`;
        octx.lineWidth = layer === 0 || layer === 4 ? 2.4 : 1.5;
        octx.shadowColor = `rgba(${rr},${gg},${bb},0.75)`;
        octx.shadowBlur = 12 + smoothLevel * 15;
        octx.stroke();
      }
      octx.shadowBlur = 0;

      drawWave(wctx, waveCanvas.width, waveCanvas.height, r1, g1, b1, r2, g2, b2, 1.0);
      drawWave(bctx, barCanvas.width, barCanvas.height, r1, g1, b1, r2, g2, b2, 0.85);
      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  /* ---------- Actions ---------- */
  const editor = $('editDialog');
  const editText = $('editRequest');
  let busy = false;

  function setBusy(value) {
    busy = value;
    for (const id of ['askInput', 'sendBtn', 'micBtn', 'reviewEdit', 'cancelEdit', 'editRequest']) {
      $(id).disabled = value;
    }
    document.querySelectorAll('[data-action]').forEach(btn => { btn.disabled = value; });
  }

  function openEditor() {
    const draft = appState.viewer.pendingProposal;
    if (busy || !draft) return;
    stopSpeaking();
    cancelRecording();
    editText.value = draft.requestText;
    editor.dataset.proposal = draft.id;
    $('editStatus').textContent = 'Review the updated draft before confirming.';
    editor.showModal();
    editText.focus();
  }

  editor.oncancel = ev => { if (busy) ev.preventDefault(); };
  $('cancelEdit').onclick = () => editor.close();
  editor.onclose = () => { if (!editor.open) editText.value = ''; };
  $('editForm').onsubmit = ev => {
    ev.preventDefault();
    if (!editText.value.trim()) {
      $('editStatus').textContent = 'Enter your request first.';
      return;
    }
    submitConsultation(editText.value, editor.dataset.proposal);
  };

  async function submitConsultation(text, revisionOf) {
    const clean = String(text || '').trim();
    if (!clean || busy || isRecording) return;
    stopSpeaking();
    manualFullOrb = false;
    setBusy(true);
    if (revisionOf) $('editStatus').textContent = 'Checking changes…';
    else $('askInput').value = '';
    setOrbMode('Thinking');
    liveStatusNote = 'Checking resources and constraints…';
    renderChatFeed();
    try {
      const res = await apiPost('/api/consult', { agentId: activeAgentId, text: clean, revisionOf });
      liveStatusNote = '';
      appState = res.state;
      activeAgentId = appState.viewer.profile.id;
      if (revisionOf) {
        if (res.consultation.requiresConfirm) editor.close();
        else $('editStatus').textContent = 'No revised draft yet. ' + res.consultation.reply;
      }
      renderAll();
      if (res.consultation?.reply && !editor.open) speak(res.consultation.reply);
    } catch (err) {
      syncModeFromState();
      liveStatusNote = 'Error: ' + err.message;
      if (revisionOf) $('editStatus').textContent = liveStatusNote;
      else $('askInput').value = clean;
      renderChatFeed();
    } finally {
      setBusy(false);
      if (editor.open) editText.focus();
    }
  }

  async function handleConfirm(accept) {
    if (busy || !appState.viewer.pendingProposal) return;
    stopSpeaking();
    cancelRecording();
    const proposalId = appState.viewer.pendingProposal.id;
    setBusy(true);
    setOrbMode(accept ? 'Negotiating' : 'Idle');
    liveStatusNote = accept ? 'Coordinating with peer agents…' : 'Discarding draft…';
    renderChatFeed();
    try {
      const res = await apiPost('/api/confirm', { agentId: activeAgentId, accept, proposalId });
      liveStatusNote = '';
      appState = res.state;
      activeAgentId = appState.viewer.profile.id;
      renderAll();
      if (res.spokenSummary) speak(res.spokenSummary);
    } catch (err) {
      syncModeFromState();
      liveStatusNote = 'Error: ' + err.message;
      renderChatFeed();
    } finally { setBusy(false); }
  }

  // Keep unsent text with its owner when a different member takes over.
  const unsent = new Map();
  function leaveMember(reset = false) {
    stopSpeaking();
    cancelRecording();
    if (reset) unsent.clear();
    else unsent.set(activeAgentId, $('askInput').value);
    $('askInput').value = '';
    liveStatusNote = '';
    manualFullOrb = false;
    $('briefingDrawer').hidden = true;
  }

  async function changeWorkspace(load, reset = false) {
    if (busy) return;
    setBusy(true);
    try {
      const next = await load();
      leaveMember(reset);
      appState = next;
      activeAgentId = next.viewer.profile.id;
      $('askInput').value = unsent.get(activeAgentId) || '';
      if (reset) {
        selectedClashIdx = 0;
        planMode = 'after';
        calScope = 'personal';
        calGroup = 'device';
        logMode = 'plain';
        for (const [key, val] of Object.entries({planmode:planMode, calscope:calScope, calgroup:calGroup, logmode:logMode})) {
          document.querySelectorAll('[data-' + key + ']').forEach(btn => btn.classList.toggle('active', btn.dataset[key] === val));
        }
        setView('overview');
      }
      renderAll();
    } catch (err) {
      liveStatusNote = 'Error: ' + err.message;
      if (reset) alert(liveStatusNote);
      renderChatFeed();
    } finally { setBusy(false); }
  }

  function switchStudent(agentId) {
    return changeWorkspace(() => apiGetState(agentId));
  }

  function addNewMember() {
    return changeWorkspace(async () => (await apiPost('/api/member/add', {})).state);
  }

  function renderWorkflowBar() {
    const bar = $('workflowBar');
    if (!bar || !appState) return;
    const devCount = appState.devices.length;
    const memCount = appState.directory.length;
    const readyCount = appState.readyAgentsCount || 0;
    const neg = appState.negotiation;

    let activeStep = appState.workflowStage || 1;
    if (visualMode === 'Listening') activeStep = 1;
    else if (visualMode === 'Thinking' || visualMode === 'ReadBack') activeStep = 2;
    else if (visualMode === 'Negotiating') activeStep = 3;

    const placed = appState.publicCalendar.length;
    const problems = A.scheduleIssues(neg);
    const warning = $('scheduleWarning');
    warning.textContent = [placed < appState.totalTasksCount ? (appState.totalTasksCount - placed) + ' unscheduled' : '', problems].filter(Boolean).join(' / ');
    warning.hidden = !warning.textContent;
    const steps = [
      { n: 1, title: 'Voice / Chat Intake', meta: `${memCount} member${memCount > 1 ? 's' : ''}` },
      { n: 2, title: 'Review Request', meta: `${devCount} equipment` },
      { n: 3, title: 'Multi-Agent Negotiation', meta: readyCount >= 2 ? `${neg.initialClashesCount} → ${neg.remainingClashesCount} clashes` : `${readyCount} submitted` },
      { n: 4, title: warning.hidden ? 'Timetable' : 'Needs review', meta: appState.totalTasksCount ? `${placed}/${appState.totalTasksCount} scheduled` : 'Pending' }
    ];

    bar.innerHTML = steps.map((s, idx) => {
      const cls = s.n === activeStep ? 'active' : s.n < activeStep ? 'done' : '';
      return `
        <div class="wf-step ${cls}">
          <span class="wf-num">${s.n < activeStep ? '✓' : s.n}</span>
          <span>${esc(s.title)}</span>
          <span class="wf-meta">${esc(s.meta)}</span>
        </div>
        ${idx < steps.length - 1 ? '<span class="wf-arrow">→</span>' : ''}
      `;
    }).join('');
  }

  function renderChatFeed() {
    if (!appState) return;
    const feed = $('chatFeed');
    const heroCard = $('heroCard');
    const toggleBtn = $('toggleOrbSizeBtn');
    const viewer = appState.viewer;
    const prof = viewer.profile;
    const pending = viewer.pendingProposal;

    const hasConversation = prof.chat.some(m => m.role === 'user') || Boolean(liveStatusNote) || Boolean(pending);
    const isCompact = hasConversation && !manualFullOrb;

    heroCard.classList.toggle('compact', isCompact);
    toggleBtn.hidden = !hasConversation;
    toggleBtn.textContent = isCompact ? '⤢ Full Orb' : '⤡ Compact Chat';

    if (!isCompact && !hasConversation) {
      const greeting = prof.chat[prof.chat.length - 1]?.text || 'Tell LabPal what shared equipment, hours, busy times, and deadlines you have.';
      feed.innerHTML = `
        <div class="intake-Wrap">
          <p class="hero-greeting">${esc(greeting)}</p>
        </div>
      `;
      feed.scrollTop = 0;
      return;
    }

    const items = prof.chat.map((m, idx) => {
      if (m.role === 'user') {
        return `<div class="msg-user">${esc(m.text)}</div>`;
      }
      const showConfirm = pending && m.proposalId === pending.id;
      return `
        <div class="msg-agent ${showConfirm ? 'readback' : ''}">
          <span class="agent-dot"></span>
          <div class="agent-body">
            <div>${esc(m.text)}</div>
            ${showConfirm ? `
              <div class="confirm-inline">
                <button type="button" class="btn-accent" data-action="confirm-yes">✓ Confirm &amp; Coordinate</button>
                <button type="button" class="btn-ghost" data-action="edit-request" aria-haspopup="dialog">✎ Edit</button>
                <button type="button" class="btn-ghost" data-action="discard-request">Discard</button>
              </div>
            ` : ''}
          </div>
        </div>
      `;
    });

    if (liveStatusNote) {
      items.push(`
        <div class="msg-agent">
          <span class="agent-dot"></span>
          <div class="agent-body" style="color:light-dark(#485a70, #94a3b8)">${esc(liveStatusNote)}</div>
        </div>
      `);
    }

    feed.innerHTML = items.join('');
    feed.scrollTop = feed.scrollHeight;
  }

  function renderAll() {
    if (!appState) return;
    const viewer = appState.viewer;
    const prof = viewer.profile;
    const neg = appState.negotiation;
    activeAgentId = prof.id;

    if (prof.theme?.accent) {
      document.documentElement.style.setProperty('--agent-accent', prof.theme.accent);
    }

    const llmLabel = appState.llm?.connected
      ? appState.llm.model.split('/').pop()
      : appState.llm?.provider || 'Local Engine';
    $('partnerSubtitle').textContent = `${prof.name}'s AI Partner · ${llmLabel}`;

    const modeBtn = $('modePresetBtn');
    if (modeBtn) {
      const hasContent = hasWorkspaceContent();
      modeBtn.textContent = hasContent ? '↺ Start Empty' : '⚡ Load Demo Preset';
      modeBtn.title = hasContent
        ? 'Reset to 1 blank member and 0 pre-set instruments'
        : 'Load 3-researcher clash demo preset';
    }

    $('studentSwitcher').innerHTML =
      appState.directory.map(d => {
        const shortLabel = /^Member\s+\d+$/i.test(d.name) ? d.name : d.name.split(' ')[0];
        return `
          <button type="button" class="stu-chip ${d.id === prof.id ? 'active' : ''}" data-student="${esc(d.id)}" title="${esc(d.name)} (${esc(d.role)})">
            <span class="ava" style="background:${esc(d.theme.accent)}">${esc(d.theme.initials)}</span>
            <span>${esc(shortLabel)}</span>
          </button>
        `;
      }).join('') +
      `<button type="button" class="add-mem-chip" id="addMemberBtn" title="Add another team member with an isolated AI agent">+ Member</button>`;

    const addBtn = $('addMemberBtn');
    if (addBtn) addBtn.onclick = addNewMember;

    $('heroSub').textContent = `${prof.name} (${prof.role})`;
    const notice = $('keyNoticeBtn');
    if (appState.llm?.warning) {
      notice.hidden = false;
      notice.textContent = '🔑 Claude 5.5 inactive (Provisioning key detected) — click here to paste a standard OpenRouter API key for full LLM conclusion.';
    } else {
      notice.hidden = true;
    }

    if (viewer.pendingProposal) {
      setOrbMode('ReadBack');
    } else if (visualMode === 'ReadBack' || visualMode === 'Thinking' || visualMode === 'Negotiating') {
      setOrbMode('Idle');
    }

    renderWorkflowBar();
    renderChatFeed();
    renderOverviewLeft(neg, prof);
    renderOverviewRight(neg, prof, viewer.explanations);
    renderNegotiationView(neg);
    renderCalendarView(neg, prof, viewer.explanations);
    if (!$('briefingDrawer').hidden) renderBriefingDrawer();
  }

  function renderOverviewLeft(neg, prof) {
    const totalTasks = appState.totalTasksCount ?? appState.publicCalendar.length;
    const readyAgents = appState.readyAgentsCount ?? 0;
    const memTotal = appState.directory.length;
    $('overviewLogToggle').hidden = totalTasks === 0;

    if (totalTasks === 0) {
      $('negSessionLabel').textContent = 'Waiting for schedule requests';
      $('overviewNegFooter').innerHTML = `<span>0 resources concluded</span><span>${prof.credits} credits</span>`;
      $('overviewNegList').innerHTML = '<p class="empty-line">No active negotiations yet.</p>';
      return;
    }

    $('negSessionLabel').textContent = `${appState.labName} · ${readyAgents}/${memTotal} active · ${neg.roundsUsed} rounds`;
    const delta = neg.creditDelta[prof.id] || 0;
    const deltaStr = delta > 0 ? `+${delta}` : String(delta);
    $('overviewNegFooter').innerHTML = `
      <span>Clashes: <strong>${neg.initialClashesCount} → ${neg.remainingClashesCount}</strong></span>
      <span>Credits: <strong>${prof.credits}</strong> (${deltaStr})</span>
    `;

    if (logMode === 'raw') {
      $('overviewNegList').innerHTML = [...neg.rawLog].reverse().slice(0, 12)
        .map(env => `<pre class="raw-pre">${esc(JSON.stringify(env, null, 2))}</pre>`).join('');
      return;
    }

    const items = [...neg.timeline].reverse();
    $('overviewNegList').innerHTML = items.map((ev, idx) => {
      const dotClass = idx === 0 ? 'active' : ev.type === 'CLASH' ? 'clash' : ev.type === 'OFFER' ? 'offer' : '';
      return `
        <div class="tl-item">
          <span class="tl-dot ${dotClass}"></span>
          <div class="tl-time">${esc(ev.time)} <span class="tag">${esc(ev.type)}</span></div>
          <p class="tl-desc">${esc(ev.summary)}</p>
        </div>
      `;
    }).join('');
  }

  function renderOverviewRight(neg, prof, explanations) {
    const shortLabel = /^Member\s+\d+$/i.test(prof.name) ? prof.name : A.memberLabel(prof.name);
    $('agendaHeading').textContent = `${shortLabel}'s Schedule`;
    $('overviewPlanToggle').hidden = prof.tasks.length === 0;

    if (!prof.tasks.length) {
      $('agendaSub').textContent = 'No bookings yet';
      $('overviewAgendaList').innerHTML = '<p class="empty-line">No scheduled steps yet.</p>';
      $('nextUpPill').innerHTML = '<span>No upcoming steps</span>';
      return;
    }

    const firstDate = appState.formattedDates?.[0] || appState.labStart;
    $('agendaSub').textContent = planMode === 'after'
      ? `From ${firstDate} · Coordinated Plan`
      : `From ${firstDate} · Uncoordinated Solo Plan`;

    const slots = planMode === 'after' ? neg.finalSlots : neg.viewerSoloSlots;
    const sorted = [...prof.tasks].sort((a, b) => (slots[a.id] ?? 999) - (slots[b.id] ?? 999));

    $('overviewAgendaList').innerHTML = sorted.map((t, i) => {
      const s = slots[t.id];
      const soloS = neg.viewerSoloSlots[t.id];
      const moved = planMode === 'after' && s !== undefined && soloS !== undefined && s !== soloS;
      const reason = explanations[t.id] || '';
      return `
        <div class="tl-item">
          <span class="tl-dot ${i === 0 ? 'active' : moved ? 'offer' : ''}"></span>
          <div class="tl-time">
            <span>${esc(A.formatSlot(s, t.duration))}</span>
            ${moved ? '<span class="tag moved">Moved</span>' : ''}
            ${t.hard && t.deadline != null ? '<span class="tag hard">Hard deadline</span>' : ''}
          </div>
          <p class="tl-desc">
            <strong style="color:light-dark(#172539, #f1f5f9)">${esc(t.title)}</strong> · ${esc(t.device)} · ${esc(t.id)}
            ${planMode === 'after' && reason ? `<br><small style="color:light-dark(#075985, #7dd3fc)">${esc(reason)}</small>` : ''}
          </p>
        </div>
      `;
    }).join('');

    const next = sorted.find(t => slots[t.id] !== undefined);
    $('nextUpPill').innerHTML = next
      ? `<span>Next: <strong>${esc(next.title)}</strong></span><span>${esc(A.formatSlot(slots[next.id], next.duration))}</span>`
      : '<span>No scheduled bookings</span>';
  }

  function renderNegotiationView(neg) {
    $('meetingStatsLine').textContent = appState.totalTasksCount
      ? `${appState.devices.length} concluded resource${appState.devices.length !== 1 ? 's' : ''} · Clashes ${neg.initialClashesCount} → ${neg.remainingClashesCount} · ${neg.roundsUsed} rounds · ${neg.auditErrors.length} rule errors`
      : '0 resources concluded yet — talk to LabPal in Overview or click Load Demo Preset';

    $('meetingAvatars').innerHTML = appState.directory.map(d => {
      const delta = neg.creditDelta[d.id] || 0;
      const sign = delta > 0 ? `+${delta}` : String(delta);
      const shortLabel = /^Member\s+\d+$/i.test(d.name) ? d.name : d.name.split(' ')[0];
      return `
        <div class="agent-node">
          <div class="node-orb" style="background:${esc(d.theme.accent)}">${esc(d.theme.initials)}</div>
          <div class="node-meta">
            <strong>${esc(shortLabel)}'s Agent</strong>
            <span>${d.credits} credits (${sign})</span>
          </div>
        </div>
      `;
    }).join('');

    const scenes = neg.clashScenes || [];
    if (selectedClashIdx >= scenes.length) selectedClashIdx = 0;

    if (!scenes.length) {
      $('clashTabs').innerHTML = '';
      $('clashSceneDetail').innerHTML = `<p class="empty-line">${neg.remainingClashesCount ? 'Unresolved conflict. Review the requests or availability.' : appState.totalTasksCount ? 'Zero clashes between current member requests.' : 'No clashes yet — submit overlapping equipment requests across 2+ members to inspect clash resolution.'}</p>`;
    } else {
      $('clashTabs').innerHTML = scenes.map((sc, idx) => `
        <button type="button" class="clash-tab ${idx === selectedClashIdx ? 'active' : ''}" data-clashidx="${idx}">
          ${esc(sc.device)} · ${esc(sc.contenders.map(c => c.task).join(' vs '))}
        </button>
      `).join('');

      const sc = scenes[selectedClashIdx];
      const dayBase = Math.floor(sc.overlapFrom / 20) * 20;
      const barStyle = (start, dur, color) => {
        const sameDay = Math.floor(start / 20) === Math.floor(dayBase / 20);
        const leftPct = sameDay ? ((start % 20) / 20) * 100 : 4;
        const widthPct = Math.max(16, (dur / 20) * 100);
        return `left:${Math.min(82, leftPct)}%;width:${Math.min(100 - leftPct, widthPct)}%;background:${color}`;
      };

      $('clashSceneDetail').innerHTML = `
        <div class="scene-box">
          <h4>Before Negotiation · Overlap on ${esc(sc.device)} (${esc(sc.overlapWindow)})</h4>
          ${sc.contenders.map(c => `
            <div class="bar-row">
              <span><strong>${esc(c.name)}</strong> [${esc(c.task)}]</span>
              <div class="bar-track">
                <div class="bar-fill" style="${barStyle(c.beforeStart, c.duration, '#fb7185')}">
                  ${esc(A.formatSlot(c.beforeStart, c.duration))}
                </div>
              </div>
            </div>
          `).join('')}
        </div>

        <div class="scene-box">
          <h4>After Negotiation · Revised Slots</h4>
          ${sc.contenders.map(c => `
            <div class="bar-row">
              <span><strong>${esc(c.name)}</strong> [${esc(c.task)}]</span>
              <div class="bar-track">
                <div class="bar-fill" style="${barStyle(c.afterStart, c.duration, '#34d399')}">
                  ${esc(A.formatSlot(c.afterStart, c.duration))}
                </div>
              </div>
            </div>
          `).join('')}
        </div>

        <div class="scene-box">
          <h4>Why the slot changed</h4>
          <p class="tl-desc"><strong style="color:light-dark(#142438, #fff)">Why:</strong> ${esc(sc.whySummary)}</p>
          <p class="tl-desc"><strong style="color:light-dark(#00684b, #34d399)">Chosen deal:</strong> ${esc(sc.resolutionSummary)}</p>
          ${sc.alternativesRejected?.length ? `
            <p class="tl-desc"><strong style="color:light-dark(#485a70, #94a3b8)">Alternatives rejected:</strong>
              ${sc.alternativesRejected.map(a => `${esc(a.slotLabel)} (${esc(a.reason)})`).join(' · ')}
            </p>
          ` : ''}
        </div>
      `;
    }

    if (!neg.timeline.length) {
      $('fullNegLog').innerHTML = '<p class="empty-line">Protocol transcript appears once bookings are submitted.</p>';
    } else if (logMode === 'raw') {
      $('fullNegLog').innerHTML = neg.rawLog
        .map(env => `<pre class="raw-pre">${esc(JSON.stringify(env, null, 2))}</pre>`).join('');
    } else {
      $('fullNegLog').innerHTML = neg.timeline.map(ev => `
        <div class="tl-item">
          <span class="tl-dot ${ev.type === 'COMMIT' || ev.type === 'PLAN' ? 'active' : ev.type === 'CLASH' ? 'clash' : 'offer'}"></span>
          <div class="tl-time">Round ${ev.round} · ${esc(ev.time)} <span class="tag">${esc(ev.type)}</span> <small style="color:light-dark(#56667c, #64748b)">${esc(ev.from)} → ${esc(ev.to)}</small></div>
          <p class="tl-desc">${esc(ev.summary)}</p>
        </div>
      `).join('');
    }
  }

  function renderCalendarView(neg, prof, explanations) {
    const isPersonal = calScope === 'personal';
    const shortLabel = /^Member\s+\d+$/i.test(prof.name) ? prof.name : A.memberLabel(prof.name);
    const dates = appState.formattedDates || appState.dayNames;

    $('calTitle').textContent = isPersonal
      ? `${shortLabel}'s Two-Week Timetable`
      : `Public Shared Calendar · ${appState.labName}`;
    $('calSubtitle').textContent = appState.devices.length
      ? `${dates[0]} – ${dates[9]} · Concluded resources: ${appState.devices.join(', ')}`
      : 'No pre-configured equipment — rows generate dynamically as the LLM concludes shared resources';

    $('calControls').hidden = appState.devices.length === 0 && appState.totalTasksCount === 0;

    if (!appState.devices.length) {
      $('calendarTables').innerHTML = '<p class="empty-line">No shared instruments or equipment concluded yet. Talk to LabPal in Overview first.</p>';
      $('pressureHeatmap').innerHTML = '<p class="empty-line">Resource utilization rows appear dynamically once equipment is concluded.</p>';
      $('benchmarkTable').innerHTML = '<p class="empty-line">Benchmarks compute automatically once bookings exist.</p>';
      return;
    }

    const items = isPersonal
      ? prof.tasks.filter(t => neg.finalSlots[t.id] !== undefined).map(t => ({
          id: t.id,
          label: t.title,
          sub: `${E.at(neg.finalSlots[t.id] % 20)}–${E.at((neg.finalSlots[t.id] % 20) + t.duration)} · ${explanations[t.id] || ''}`,
          device: t.device,
          person: prof.id,
          start: neg.finalSlots[t.id],
          accent: prof.theme?.accent || '#38bdf8'
        }))
      : appState.publicCalendar.map(b => ({
          id: b.id,
          label: `${b.id} · ${A.memberLabel(b.ownerName)}`,
          sub: `${E.at(b.start % 20)}–${E.at((b.start % 20) + b.duration)}`,
          device: b.device,
          person: b.agent,
          start: b.start,
          accent: b.accent
        }));

    const rows = calGroup === 'device'
      ? appState.devices
      : (isPersonal ? [prof.id] : appState.directory.map(d => d.id));

    $('calendarTables').innerHTML = [0, 5].map(weekOffset => `
      <table class="week-table">
        <thead>
          <tr>
            <th>Week ${weekOffset ? 2 : 1}</th>
            ${dates.slice(weekOffset, weekOffset + 5).map(d => `<th>${esc(d)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${rows.map(rowKey => `
            <tr>
              <th scope="row">${esc(calGroup === 'device' ? rowKey : appState.directory.find(d => d.id === rowKey)?.name)}</th>
              ${[0, 1, 2, 3, 4].map(d => {
                const dayIdx = weekOffset + d;
                const cellBookings = items
                  .filter(it => (calGroup === 'device' ? it.device : it.person) === rowKey && Math.floor(it.start / 20) === dayIdx)
                  .sort((a, b) => a.start - b.start);
                const cellOutages = (appState.outages || [])
                  .filter(o => calGroup === 'device' && o.device === rowKey && Math.floor(o.start / 20) === dayIdx);
                return `<td>
                  ${cellOutages.map(o => `<div class="cal-chip" style="border-left-color:light-dark(#b71542, #fb7185);background:rgba(251,113,133,0.16)">⚠️ Outage<small>${E.at(o.start % 20)}–${E.at(o.end - dayIdx * 20)}</small></div>`).join('')}
                  ${cellBookings.map(it => `<div class="cal-chip" style="border-left-color:${esc(it.accent)}"><strong>${esc(it.label)}</strong><small>${esc(it.sub)}</small></div>`).join('')}
                </td>`;
              }).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    `).join('');

    const pmap = neg.pressureMap || {};
    $('pressureHeatmap').innerHTML = `
      <table class="heat-table">
        <thead>
          <tr>
            <th>Concluded Resource</th>
            ${dates.slice(0, 5).map(d => `<th>${esc(d)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${appState.devices.map(dev => `
            <tr>
              <td>${esc(dev)}</td>
              ${(pmap[dev] || [0, 0, 0, 0, 0]).slice(0, 5).map(pct => {
                const bg = pct >= 55 ? 'rgba(251,113,133,0.34)' : pct >= 25 ? 'rgba(251,191,36,0.24)' : pct > 0 ? 'rgba(52,211,153,0.2)' : 'rgba(255,255,255,0.03)';
                return `<td class="heat-cell" style="background:${bg}">${pct}%</td>`;
              }).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    const b = appState.baselines;
    if (!b) {
      $('benchmarkTable').innerHTML = '<p class="empty-line">Benchmarks compute automatically once bookings exist.</p>';
    } else {
      const list = [b.uncoordinated, b.fcfs, b.centralGreedy, b.auraNegotiation];
      $('benchmarkTable').innerHTML = `
        <table class="bench-table">
          <thead>
            <tr><th>Method</th><th>Clashes</th><th>Deadline Misses</th><th>Avg Disruption ↓</th><th>Privacy</th></tr>
          </thead>
          <tbody>
            ${list.map(row => {
              const highlight = row.label.startsWith('LabPal');
              return `<tr style="${highlight ? 'background:rgba(52,211,153,0.12);font-weight:600' : ''}">
                <td>${esc(row.label)}</td>
                <td>${row.clashes}</td>
                <td>${row.deadlineMisses}</td>
                <td>${row.avgDisruptionCost}</td>
                <td>${row.privacyPreserved ? '✓ Isolated' : '✕ Central'}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      `;
    }
  }

  function renderBriefingDrawer() {
    refreshVoices();
    const prof = appState.viewer.profile;
    const warn = appState.llm?.warning;
    $('drawerTitle').textContent = `${prof.name} · Memory & Settings`;
    $('drawerBody').innerHTML = `
      <div class="mem-section">
        <h3>🧭 Dynamic Public Equipment Catalog</h3>
        <p class="sub-muted">Concluded automatically from member conversations (shared names only, zero private reasons):</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
          ${appState.devices.length
            ? appState.devices.map(d => `<span class="tag moved">${esc(d)}</span>`).join('')
            : '<span class="sub-muted">Empty ([]) — awaiting LLM intake</span>'}
        </div>
      </div>

      <div class="mem-section">
        <h3>🎙️ Voice Gender &amp; Speaker Quality</h3>
        <div class="mini-toggle" style="margin-bottom:8px">
          <button type="button" class="tiny-btn ${voiceGender === 'male' ? 'active' : ''}" id="genderMaleBtn">Male Voice</button>
          <button type="button" class="tiny-btn ${voiceGender === 'female' ? 'active' : ''}" id="genderFemaleBtn">Female Voice</button>
        </div>
        <p class="sub-muted">
          ${appState.llm?.connected
            ? 'OpenRouter Neural Male TTS (onyx / echo / ash) is active.'
            : 'For realistic free male neural voices (Andrew / Brian / Guy Natural), open this link in Microsoft Edge, or activate a standard OpenRouter key below.'}
        </p>
        <select id="voiceSelect" class="drawer-select">
          ${availableVoices.map(v => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === selectedVoiceURI ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`).join('') || '<option value="">System default male voice</option>'}
        </select>
        <div style="margin-top:8px">
          <button type="button" class="btn-ghost" id="testVoiceBtn">🔊 Test Selected Voice</button>
        </div>
      </div>

      <div class="mem-section">
        <h3>🔑 OpenRouter Inference Key</h3>
        ${warn ? `<p style="color:light-dark(#a11237, #fda4af);font-size:12px;margin:0 0 6px">${esc(warn)}</p>` : `<p class="sub-muted">Status: ${esc(appState.llm?.provider)} (${esc(appState.llm?.model)})</p>`}
        <input id="apiKeyInput" type="password" class="drawer-input" placeholder="Paste standard sk-or-v1-... key from openrouter.ai/settings/keys">
        <div style="margin-top:8px">
          <button type="button" class="btn-accent" id="saveKeyBtn">Activate Key</button>
        </div>
      </div>

      <div class="mem-section">
        <h3>Private Context Notes (Never Shared)</h3>
        ${prof.privateNotes.map((n, idx) => `
          <div class="mem-item">
            <span>🔒 ${esc(n)}</span>
            <button type="button" class="del-mini" data-delkind="note" data-delidx="${idx}">Remove</button>
          </div>
        `).join('') || '<p class="sub-muted">No private notes stored.</p>'}
      </div>

      <div class="mem-section">
        <h3>Protected Unavailable Windows</h3>
        ${prof.unavailable.map((u, idx) => `
          <div class="mem-item">
            <span>${esc(A.DAY_NAMES[u.day])} ${E.at(u.start)}–${E.at(u.end)} · <em>${esc(u.reason)}</em></span>
            <button type="button" class="del-mini" data-delkind="unavailable" data-delidx="${idx}">Remove</button>
          </div>
        `).join('') || '<p class="sub-muted">All workspace hours open.</p>'}
      </div>

      <details class="mem-section">
        <summary style="cursor:pointer;font-weight:600;color: light-dark(#075985, #7dd3fc)">Import Custom Workspace Scenario (JSON)</summary>
        <p class="sub-muted">Paste any custom multi-member dataset (any lab domain or equipment list).</p>
        <textarea id="profilesJsonInput" class="json-area"></textarea>
        <div style="margin-top:8px;display:flex;gap:8px">
          <button type="button" class="btn-accent" id="applyProfilesBtn">Load Scenario &amp; Coordinate</button>
        </div>
      </details>
    `;

    const maleBtn = $('genderMaleBtn');
    const femBtn = $('genderFemaleBtn');
    if (maleBtn) maleBtn.onclick = () => { voiceGender = 'male'; refreshVoices(true); renderBriefingDrawer(); };
    if (femBtn) femBtn.onclick = () => { voiceGender = 'female'; refreshVoices(true); renderBriefingDrawer(); };
    const vSel = $('voiceSelect');
    if (vSel) vSel.onchange = () => { selectedVoiceURI = vSel.value; };
    const testBtn = $('testVoiceBtn');
    if (testBtn) testBtn.onclick = () => speak(`Hi ${A.memberLabel(prof.name)}, I am LabPal, your personal scheduling partner.`);

    const saveKeyBtn = $('saveKeyBtn');
    if (saveKeyBtn) {
      saveKeyBtn.onclick = async () => {
        const val = $('apiKeyInput').value.trim();
        if (!val) return;
        try {
          const res = await apiPost('/api/apikey', { apiKey: val, agentId: activeAgentId });
          appState = res.state;
          renderAll();
          renderBriefingDrawer();
        } catch (err) {
          alert(err.message);
        }
      };
    }

    const area = $('profilesJsonInput');
    if (area) area.value = JSON.stringify(appState.directory.length > 1 || appState.totalTasksCount > 0 ? A.demoProfiles() : A.emptyProfiles(), null, 2);
    const applyBtn = $('applyProfilesBtn');
    if (applyBtn) {
      applyBtn.onclick = async () => {
        try {
          const parsed = JSON.parse(area.value);
          await replaceWorkspace('/api/profiles', { profiles: parsed });
        } catch (err) {
          alert('Profile JSON error: ' + err.message);
        }
      };
    }
  }

  /* ---------- View Switching & Dynamic Outage Modal ---------- */
  function setView(view) {
    for (const v of ['overview', 'negotiation', 'calendar']) {
      $('view-' + v).hidden = v !== view;
    }
    document.querySelectorAll('[data-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
  }

  function openOutageModal() {
    if (!appState?.devices?.length) {
      alert('No shared equipment has been concluded yet. Have a member describe their tasks to LabPal first (or click Load Demo Preset).');
      return;
    }
    $('outDevice').innerHTML = appState.devices.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    const dates = appState.formattedDates || A.DAY_NAMES;
    $('outDay').innerHTML = dates.map((d, i) => `<option value="${i}">${esc(d)}</option>`).join('');
    $('outDay').value = '1';
    const slotsHtml = Array.from({ length: 21 }, (_, i) => `<option value="${i}">${E.at(i)}</option>`).join('');
    $('outFrom').innerHTML = slotsHtml;
    $('outTo').innerHTML = slotsHtml;
    $('outFrom').value = '0';
    $('outTo').value = '10';
    $('outageDialog').showModal();
  }

  document.addEventListener('click', async ev => {
    const viewBtn = ev.target.closest('[data-view]');
    if (viewBtn) { setView(viewBtn.dataset.view); return; }

    const stuBtn = ev.target.closest('[data-student]');
    if (stuBtn) { await switchStudent(stuBtn.dataset.student); return; }

    const confirmAct = ev.target.closest('[data-action]');
    if (confirmAct) {
      if (confirmAct.dataset.action === 'edit-request') openEditor();
      else await handleConfirm(confirmAct.dataset.action === 'confirm-yes');
      return;
    }

    const logBtn = ev.target.closest('[data-logmode]');
    if (logBtn) {
      logMode = logBtn.dataset.logmode;
      document.querySelectorAll('[data-logmode]').forEach(b => b.classList.toggle('active', b.dataset.logmode === logMode));
      renderAll();
      return;
    }

    const planBtn = ev.target.closest('[data-planmode]');
    if (planBtn) {
      planMode = planBtn.dataset.planmode;
      document.querySelectorAll('[data-planmode]').forEach(b => b.classList.toggle('active', b.dataset.planmode === planMode));
      renderAll();
      return;
    }

    const scopeBtn = ev.target.closest('[data-calscope]');
    if (scopeBtn) {
      calScope = scopeBtn.dataset.calscope;
      document.querySelectorAll('[data-calscope]').forEach(b => b.classList.toggle('active', b.dataset.calscope === calScope));
      renderAll();
      return;
    }

    const grpBtn = ev.target.closest('[data-calgroup]');
    if (grpBtn) {
      calGroup = grpBtn.dataset.calgroup;
      document.querySelectorAll('[data-calgroup]').forEach(b => b.classList.toggle('active', b.dataset.calgroup === calGroup));
      renderAll();
      return;
    }

    const clashBtn = ev.target.closest('[data-clashidx]');
    if (clashBtn) {
      selectedClashIdx = Number(clashBtn.dataset.clashidx);
      renderAll();
      return;
    }

    const delBtn = ev.target.closest('[data-delkind]');
    if (delBtn) {
      const res = await apiPost('/api/memory/delete', {
        agentId: activeAgentId,
        kind: delBtn.dataset.delkind,
        index: Number(delBtn.dataset.delidx)
      });
      appState = res.state;
      renderAll();
      renderBriefingDrawer();
    }
  });

  $('toggleOrbSizeBtn').onclick = () => {
    manualFullOrb = !manualFullOrb;
    renderChatFeed();
  };
  $('keyNoticeBtn').onclick = () => {
    $('briefingDrawer').hidden = false;
    renderBriefingDrawer();
  };

  $('micBtn').onclick = toggleVoiceInput;
  $('orbStage').onclick = toggleVoiceInput;

  $('briefingBtn').onclick = () => {
    $('briefingDrawer').hidden = !$('briefingDrawer').hidden;
    if (!$('briefingDrawer').hidden) renderBriefingDrawer();
  };
  $('closeDrawerBtn').onclick = () => { $('briefingDrawer').hidden = true; };

  $('ttsToggle').onclick = () => {
    ttsEnabled = !ttsEnabled;
    $('ttsToggle').classList.toggle('muted', !ttsEnabled);
    $('ttsToggle').textContent = ttsEnabled ? '🔊' : '🔇';
    if (!ttsEnabled) stopSpeaking();
  };

  $('askForm').onsubmit = ev => {
    ev.preventDefault();
    submitConsultation($('askInput').value);
  };

  function hasWorkspaceContent() {
    return appState.totalTasksCount > 0 || appState.directory.length > 1 || appState.devices.length > 0 ||
      !!appState.viewer.pendingProposal || appState.viewer.profile.chat.some(m => m.role === 'user');
  }

  function replaceWorkspace(endpoint, body = {}) {
    if (busy || ((hasWorkspaceContent() || $('askInput').value.trim()) &&
        !confirm('Replace this workspace? Current requests and drafts will be lost.'))) return;
    return changeWorkspace(async () => (await apiPost(endpoint, { ...body, agentId: activeAgentId })).state, true);
  }

  $('modePresetBtn').onclick = () => replaceWorkspace(
    hasWorkspaceContent() ? '/api/reset' : '/api/preset'
  );
  $('loadPresetNegBtn').onclick = () => replaceWorkspace('/api/preset');
  $('resetDemoBtn').onclick = () => replaceWorkspace('/api/reset');

  $('simOutageBtn').onclick = openOutageModal;
  $('cancelOutageBtn').onclick = () => $('outageDialog').close();
  $('outageForm').onsubmit = async ev => {
    ev.preventDefault();
    if (busy) return;
    const fromSlot = Number($('outFrom').value), toSlot = Number($('outTo').value);
    if (toSlot <= fromSlot) return alert('End time must be after the start time.');
    cancelRecording();
    stopSpeaking();
    setBusy(true);
    setOrbMode('Negotiating');
    try {
      const res = await apiPost('/api/outage', {
        agentId: activeAgentId, device: $('outDevice').value,
        day: Number($('outDay').value), fromSlot, toSlot
      });
      $('outageDialog').close();
      appState = res.state;
      renderAll();
      if (res.spokenSummary) speak(res.spokenSummary);
    } catch (err) {
      syncModeFromState();
      alert(err.message);
    } finally { setBusy(false); }
  };

  /* ---------- Bootstrap ---------- */
  (async () => {
    startCanvasEngine();
    appState = await apiGetState(activeAgentId);
    activeAgentId = appState.viewer.profile.id;
    renderAll();
  })();
})();
