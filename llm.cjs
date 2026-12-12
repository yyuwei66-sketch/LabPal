/* LabPal Partner LLM & Speech Bridge
   - OpenRouter Chat Completions (anthropic/claude-sonnet-5.5 with fallback)
   - OpenRouter Official Audio Speech TTS (/api/v1/audio/speech, male neural voices)
   - Rich contextual lab-advisor local engine when offline or awaiting standard key
   Privacy guarantee: Each call receives ONLY the active student's private state. */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const E = require('./engine.js');
const A = require('./agents.js');

const CANDIDATE_MODELS = [
  process.env.OPENROUTER_MODEL,
  'anthropic/claude-sonnet-5.5',
  'anthropic/claude-sonnet-4.5',
  'anthropic/claude-3.5-sonnet',
  'qwen/qwen-2.5-72b-instruct'
].filter(Boolean);

const TTS_MODELS = [
  process.env.OPENROUTER_TTS_MODEL,
  'openai/gpt-4o-mini-tts',
  'openai/tts-1'
].filter(Boolean);

let cachedKey = null;
let keyChecked = false;
let activeModel = CANDIDATE_MODELS[0];
let lastAuthError = null;
let authProbeStarted = false;

function resolveApiKey() {
  if (keyChecked) return cachedKey;
  keyChecked = true;

  if (process.env.OPENROUTER_API_KEY && process.env.OPENROUTER_API_KEY.trim()) {
    cachedKey = process.env.OPENROUTER_API_KEY.trim();
    return cachedKey;
  }

  try {
    const envPath = path.join(__dirname, '.env');
    if (fs.existsSync(envPath)) {
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const m = line.match(/^\s*OPENROUTER_API_KEY\s*=\s*['"]?([^'"\s]+)['"]?/);
        if (m && m[1]) {
          cachedKey = m[1].trim();
          return cachedKey;
        }
      }
    }
  } catch { /* ignore */ }

  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', "[System.Environment]::GetEnvironmentVariable('OPENROUTER_API_KEY','User')"],
        { encoding: 'utf8', timeout: 3000, windowsHide: true }
      ).trim();
      if (out) {
        cachedKey = out;
        return cachedKey;
      }
    } catch { /* ignore */ }
  }

  return null;
}

/* Proactively check once whether the OpenRouter key is a Management/Provisioning key */
async function probeOpenRouterKey() {
  const key = resolveApiKey();
  if (!key) return;
  try {
    const res = await fetch('https://openrouter.ai/api/v1/auth/key', {
      headers: { 'Authorization': `Bearer ${key}` },
      signal: AbortSignal.timeout(5000)
    });
    if (res.status === 401) {
      lastAuthError = 'OpenRouter rejected the current key (HTTP 401). Paste a valid API key from openrouter.ai/settings/keys.';
      return;
    }
    if (res.ok) {
      const info = await res.json().catch(() => null);
      if (info?.data?.is_management_key || info?.data?.is_provisioning_key) {
        lastAuthError = 'Current key is an OpenRouter Provisioning/Management key (cannot run LLM chat). Create a standard key at openrouter.ai/settings/keys and paste it in Memory.';
      } else {
        lastAuthError = null;
      }
    }
  } catch { /* offline or sandboxed: ignore */ }
}

function setRuntimeApiKey(newKey) {
  const clean = String(newKey || '').trim();
  if (!clean) throw Error('API key cannot be empty.');
  cachedKey = clean;
  keyChecked = true;
  lastAuthError = null;
  probeOpenRouterKey();
  return getLlmStatus();
}

function getLlmStatus() {
  const key = resolveApiKey();
  if (key && !authProbeStarted) {
    authProbeStarted = true;
    probeOpenRouterKey();
  }
  if (!key) {
    return { connected: false, provider: 'Local Advisor', model: 'No API key set', warning: 'Paste an OpenRouter API key in Memory to unlock Claude Sonnet 5.5.' };
  }
  if (lastAuthError) {
    return { connected: false, provider: 'Local Advisor', model: activeModel, warning: lastAuthError };
  }
  return { connected: true, provider: 'OpenRouter', model: activeModel, warning: null };
}

/* ---------- Rich Contextual Local Advisor & Parser ---------- */
function detectDay(text) {
  const lower = text.toLowerCase();
  const week2 = /next week|week\s*2/.test(lower) ? 5 : 0;
  if (/\bmonday|\bmon\b|day\s*1\b/.test(lower)) return 0 + week2;
  if (/\btuesday|\btue(?:s)?\b|day\s*2\b/.test(lower)) return 1 + week2;
  if (/\bwednesday|\bwed\b|once the\b|day\s*3\b/.test(lower)) return 2 + week2;
  if (/\bthursday|\bthu(?:r|rs)?\b|day\s*4\b/.test(lower)) return 3 + week2;
  if (/\bfriday|\bfri\b|day\s*5\b/.test(lower)) return 4 + week2;
  return null;
}

function detectHours(text) {
  const lower = text.toLowerCase();
  const range = lower.match(/(\d{1,2})(?::(00|30))?\s*(?:am|pm)?\s*(?:to|until|-|–)\s*(\d{1,2})(?::(00|30))?\s*(?:am|pm)?/);
  if (range) {
    let h1 = Number(range[1]), h2 = Number(range[3]);
    if (h1 >= 1 && h1 <= 6) h1 += 12;
    if (h2 >= 1 && h2 <= 6) h2 += 12;
    if (h2 <= h1 && h2 < 12) h2 += 12;
    return {
      from: `${String(Math.max(8, Math.min(17, h1))).padStart(2, '0')}:${range[2] || '00'}`,
      to: `${String(Math.max(9, Math.min(18, h2))).padStart(2, '0')}:${range[4] || '00'}`
    };
  }
  if (/morning/.test(lower) && !/afternoon/.test(lower)) return { from: '08:00', to: '12:00' };
  if (/afternoon/.test(lower) && !/morning/.test(lower)) return { from: '13:00', to: '18:00' };
  if (/all day|whole day/.test(lower)) return { from: '08:00', to: '18:00' };
  const single = lower.match(/(?:at|from|after|by)\s*(\d{1,2})(?::(00|30))?\s*(am|pm)?/);
  if (single) {
    let h = Number(single[1]);
    if (single[3] === 'pm' && h < 12) h += 12;
    if (!single[3] && h >= 1 && h <= 6) h += 12;
    h = Math.max(8, Math.min(17, h));
    return { from: `${String(h).padStart(2, '0')}:${single[2] || '00'}`, to: `${String(Math.min(18, h + 2)).padStart(2, '0')}:00` };
  }
  return { from: '08:00', to: '12:00' };
}

function detectDevice(text) {
  const lower = text.toLowerCase();
  if (/hplc|chromatograph|purity/.test(lower)) return 'HPLC';
  if (/fume\s*hood|hood|synth/.test(lower)) return 'Fume hood';
  if (/rotary|rotavap|evap|solvent/.test(lower)) return 'Rotary evaporator';
  if (/uv|vis|absorb|spectro/.test(lower)) return 'UV-Vis spectrometer';
  if (/nmr|nuclear/.test(lower)) return 'NMR';
  return null;
}

function describeChainContext(task, profile, currentSlots) {
  const parts = [];
  if (task.deps?.length) {
    const dep = profile.tasks.find(x => x.id === task.deps[0]);
    if (dep && currentSlots[dep.id] !== undefined) {
      parts.push(`following ${dep.title} (${A.formatSlot(currentSlots[dep.id], dep.duration)})`);
    }
  }
  const next = profile.tasks.find(x => x.deps?.includes(task.id));
  if (next && currentSlots[next.id] !== undefined) {
    parts.push(`which keeps you on track for ${next.title} (${A.formatSlot(currentSlots[next.id], next.duration)})`);
  } else if (task.deadline !== undefined) {
    parts.push(`finishing comfortably ahead of your ${A.formatSlot(task.deadline)} ${task.hard ? 'hard ' : ''}deadline`);
  }
  return parts.join(', ');
}

function localParseUtterance(agent, userText, currentSlots = {}) {
  const text = String(userText || '').trim();
  const lower = text.toLowerCase();
  const priv = agent.getPrivateState();
  const p = priv.profile;
  const first = p.name.split(' ')[0];
  const day = detectDay(text);
  const hours = detectHours(text);
  const dev = detectDevice(text);
  const taskMatch = p.tasks.find(t => lower.includes(t.id.toLowerCase()))
    || (dev ? p.tasks.find(t => t.device === dev) : null);

  // 1. Detailed Advisory Answers for Questions (specific day, movement reasons, or full week)
  const looksLikeQuestion =
    /\?$/.test(lower) ||
    /^(what|when|why|how|which|where|who|show|tell|check|list|give|explain)\b/.test(lower) ||
    /\b(want to know|what i have|what do i have|do i have|my schedule|my timetable|am i free|what's on|whats on|plan for)\b/.test(lower);

  if (looksLikeQuestion && !/\b(can i move|can we move|please move|swap|block|cancel|redo|repeat)\b/.test(lower)) {
    if (/\b(why|reason|moved|shifted|clash|credit)\b/.test(lower)) {
      const movedTask = taskMatch
        || p.tasks.find(x => (priv.explanations[x.id] || '').toLowerCase().includes('credit') || (priv.explanations[x.id] || '').toLowerCase().includes('shifted'))
        || p.tasks[0];
      const reason = priv.explanations[movedTask.id] || 'It stayed in your first-choice slot with zero conflicts.';
      const chain = describeChainContext(movedTask, p, currentSlots);
      return {
        intent: 'ask', items: [],
        readback: `Here is what happened with ${movedTask.title} (${movedTask.id}), ${first}: it is booked on the ${movedTask.device} for ${A.formatSlot(currentSlots[movedTask.id], movedTask.duration)}. ${reason}${chain ? `, ${chain}` : ''}. You currently hold ${p.credits} fairness credits—if that timing feels inconvenient, tell me which day you prefer and I can reopen negotiation for that slot.`,
        confidence: 0.95, clarify: null, source: 'local'
      };
    }

    if (day !== null) {
      const dayLabel = A.DAY_NAMES[day];
      const dayTasks = p.tasks
        .filter(t => currentSlots[t.id] !== undefined && Math.floor(currentSlots[t.id] / 20) === day)
        .sort((a, b) => currentSlots[a.id] - currentSlots[b.id]);
      const dayBlocks = p.unavailable.filter(u => u.day === day);

      const sentences = [`Looking at your ${dayLabel} plan, ${first}:`];
      if (dayBlocks.length) {
        sentences.push(`Your personal calendar blocks out ${dayBlocks.map(u => `${E.at(u.start)} to ${E.at(u.end)} for ${u.reason}`).join(' and ')}, so I kept all shared instruments clear during those hours.`);
      } else {
        sentences.push('You have no classes or personal blocks recorded on that day.');
      }

      if (dayTasks.length) {
        for (const t of dayTasks) {
          const s = currentSlots[t.id] % 20;
          const period = s < 8 ? 'In the morning' : 'In the afternoon';
          const chain = describeChainContext(t, p, currentSlots);
          const attend = t.attendance === 'edges' ? ' (you only need to attend the first and last 30 minutes)' : '';
          sentences.push(`${period}, you have ${t.title} (${t.id}) on the ${t.device} from ${E.at(s)} to ${E.at(s + t.duration)}${attend}${chain ? `, ${chain}` : ''}.`);
        }
      } else {
        sentences.push('You have no lab instrument runs scheduled on that day, giving you an open window for data analysis, sample prep, or moving an experiment here if needed.');
      }
      sentences.push('Would you like to adjust anything on this day or check another part of your week?');

      return {
        intent: 'ask', items: [],
        readback: sentences.join(' '),
        confidence: 0.96, clarify: null, source: 'local'
      };
    }

    const upcoming = p.tasks
      .filter(t => currentSlots[t.id] !== undefined)
      .sort((a, b) => currentSlots[a.id] - currentSlots[b.id]);
    if (!upcoming.length) {
      return { intent: 'ask', items: [], readback: `You currently have no lab runs booked, ${first}. Tell me which instrument and how many hours you need and I will draft a plan.`, confidence: 0.94, clarify: null, source: 'local' };
    }
    const walkthrough = upcoming.map(t => `${t.title} on ${t.device} (${A.formatSlot(currentSlots[t.id], t.duration)})`).join('; then ');
    return {
      intent: 'ask', items: [],
      readback: `Here is your complete negotiated workflow, ${first}: you start with ${walkthrough}. Every prerequisite and hard deadline in your chain is satisfied with zero instrument clashes across the lab, and your fairness balance stands at ${p.credits} credits. Ask me about any specific day or tell me if you need to shift a run.`,
      confidence: 0.95, clarify: null, source: 'local'
    };
  }

  // 2. Instrument outage / breakdown
  if (/\b(outage|broken|down|maintenance|block)\b/.test(lower) && dev) {
    const d = day ?? 1;
    return {
      intent: 'outage',
      items: [{ kind: 'outage', device: dev, day: d, from: hours.from, to: hours.to }],
      readback: `I will log an equipment outage on the ${dev} for ${A.DAY_NAMES[d]} from ${hours.from} to ${hours.to}. Once you confirm, I will convene the three student agents immediately to relocate any overlapping runs while preserving everyone's prerequisites and hard deadlines. Ready to trigger renegotiation?`,
      confidence: 0.93, clarify: null, source: 'local'
    };
  }

  // 3. Repeat / failed experiment
  if (/\b(repeat|redo|failed|again)\b/.test(lower)) {
    const target = taskMatch || p.tasks[0];
    const d = day ?? 1;
    return {
      intent: 'repeat',
      items: [{ kind: 'repeat', task: target.id, device: target.device, day: d, from: hours.from, private_reason: text }],
      readback: `Sorry that run gave you trouble, ${first}. I have drafted a ${target.duration / 2}-hour repeat of ${target.title} (${target.id}) on the ${target.device}, targeting ${A.DAY_NAMES[d]} around ${hours.from} while keeping the reason strictly private in your notes. Confirm below and I will negotiate the new slot with the other agents.`,
      confidence: 0.91, clarify: null, source: 'local'
    };
  }

  // 4. Deadline / sample expiry
  if (/\b(expire|expires|degrade|degrades|deadline|must finish|must be done|due)\b/.test(lower)) {
    const target = taskMatch || p.tasks[p.tasks.length - 1];
    const d = day ?? 2;
    return {
      intent: 'add_constraint',
      items: [{ kind: 'deadline', task: target.id, by: { day: d, time: '18:00' }, hard: true, private_reason: text }],
      readback: `Understood—I am marking a hard deadline on ${target.title} (${target.id}) so it must finish no later than ${A.DAY_NAMES[d]} at 18:00. Your personal context stays private on your device; other agents will only see a verified priority bid on the ${target.device}. Confirm so I can lock this in at the negotiation table?`,
      confidence: 0.94, clarify: null, source: 'local'
    };
  }

  // 5. Unavailability (class, doctor, meeting, busy)
  if (/\b(class|lecture|teach|doctor|appointment|meeting|busy|unavailable|can't|cannot|no lab)\b/.test(lower)) {
    const d = day ?? 1;
    const conflictCount = p.tasks.filter(t => {
      const s = currentSlots[t.id];
      return s !== undefined && Math.floor(s / 20) === d;
    }).length;
    const impact = conflictCount
      ? `That overlaps with ${conflictCount} step on your current ${A.DAY_NAMES[d]} plan, so I will automatically relocate it during renegotiation.`
      : `Your current ${A.DAY_NAMES[d]} lab bookings are already clear of that window, and locking it prevents future trades from placing work there.`;
    return {
      intent: 'add_constraint',
      items: [{ kind: 'unavailable', day: d, from: hours.from, to: hours.to, hard: true, private_reason: text }],
      readback: `I will block ${A.DAY_NAMES[d]} from ${hours.from} to ${hours.to} as unavailable in your private profile—only the busy window is shared, never why you are away. ${impact} Confirm to apply and sync with the lab?`,
      confidence: 0.94, clarify: null, source: 'local'
    };
  }

  // 6. Objection / move specific booking
  if (/\b(move|instead|swap|shift|change to)\b/.test(lower)) {
    const target = taskMatch || p.tasks[0];
    const d = day ?? 3;
    return {
      intent: 'object',
      items: [{ kind: 'object', task: target.id, day: d, from: hours.from, private_reason: text }],
      readback: `Sure thing—I can reopen ${target.title} (${target.id}) on the ${target.device} and bid for ${A.DAY_NAMES[d]} starting around ${hours.from}, adjusting any downstream steps in your sequence if needed. You have ${p.credits} fairness credits available if another agent is holding that window. Confirm to start the trade?`,
      confidence: 0.91, clarify: null, source: 'local'
    };
  }

  // 7. Soft preference
  if (/\b(prefer|rather|avoid|hate|don't like|no early|not before|finish by)\b/.test(lower)) {
    const noBefore = /before\s*(\d{1,2})/.exec(lower)?.[1];
    const finishBy = /(?:finish|done|leave)\s*(?:by|before)\s*(\d{1,2})/.exec(lower)?.[1];
    return {
      intent: 'preference',
      items: [{
        kind: 'preference',
        noBefore: noBefore ? `${String(Number(noBefore)).padStart(2, '0')}:00` : '10:00',
        finishBy: finishBy ? `${String(Number(finishBy) < 8 ? Number(finishBy) + 12 : Number(finishBy)).padStart(2, '0')}:00` : undefined,
        private_reason: text
      }],
      readback: `I have recorded that as a soft timing preference in your private profile (${text}). During multi-agent rounds I will steer your runs away from those hours and only trade them if a peer agent compensates you with fairness credits. Confirm to re-optimize your schedule?`,
      confidence: 0.9, clarify: null, source: 'local'
    };
  }

  // 8. Add new experiment task
  if (/\b(need|book|add|schedule|run)\b/.test(lower) && (dev || /\bhours?\b/.test(lower))) {
    const chosenDev = dev || p.skills[0] || 'Fume hood';
    const durMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h\b)/);
    const hrs = durMatch ? Number(durMatch[1]) : 2;
    const d = day ?? 2;
    return {
      intent: 'add_task',
      items: [{ kind: 'add_task', device: chosenDev, hours: hrs, day: d, from: hours.from, title: `${chosenDev} run`, hard: /urgent|must/.test(lower), private_reason: text }],
      readback: `I have prepared a new ${hrs}-hour booking on the ${chosenDev}, targeting ${A.DAY_NAMES[d]} around ${hours.from}. Once you confirm, I will check instrument capacity against the other researchers' agents and negotiate the closest clash-free slot. Ready to submit?`,
      confidence: 0.92, clarify: null, source: 'local'
    };
  }

  return {
    intent: 'chat',
    items: [],
    readback: `Hi ${first}! I am right here tracking your ${p.tasks.length} chemistry lab steps and ${p.credits} fairness credits. You can ask me for a full breakdown of any day (for example, "What do I have on Wednesday?"), ask why a booking moved, or tell me about a new class, sample deadline, or repeat run.`,
    confidence: 0.9, clarify: null, source: 'local'
  };
}

/* ---------- OpenRouter Claude Sonnet 5.5 Consultation ---------- */
function buildSystemPrompt(agent, currentSlots = {}) {
  const priv = agent.getPrivateState();
  const p = priv.profile;
  const scheduleSummary = p.tasks.map(t => ({
    id: t.id,
    title: t.title,
    device: t.device,
    durationHours: t.duration / 2,
    attendance: t.attendance === 'edges' ? 'first & last 30 min only' : 'full attendance',
    dependencies: t.deps,
    currentSlot: A.formatSlot(currentSlots[t.id], t.duration),
    deadline: t.deadline !== undefined ? A.formatSlot(t.deadline) : null,
    hard: t.hard,
    flexibility: t.flexibility,
    negotiationNote: priv.explanations[t.id] || ''
  }));

  return `You are LabPal, the thoughtful, sharp, and supportive personal AI lab-scheduling partner for ${p.name} (${p.role}) at Xiamen University Malaysia's chemistry lab.
VOICE & QUALITY GUIDELINES:
- Speak naturally like a knowledgeable senior research colleague—never give dry 1-line robotic fragments.
- In "readback", provide a rich, helpful 3-to-5 sentence conversational response (plain text, no markdown asterisks so it sounds great when spoken aloud).
- When answering questions about ${p.name.split(' ')[0]}'s schedule: walk clearly through morning vs. afternoon blocks, explain how steps connect in sequence (prerequisites, sample stability, deadlines, edge-only attendance), mention fairness credit context if a slot shifted during negotiation, and point out free windows or smart suggestions.
- When extracting a schedule change or constraint: clearly explain what will change, how it affects ${p.name.split(' ')[0]}'s workflow chain or credit strategy in the multi-agent roundtable, reassure that personal reasons stay private, and ask to confirm.

PRIVACY RULE: You ONLY know ${p.name}'s private memory below. Never invent other students' private secrets. Any private_reason you record is stripped before multi-agent negotiation.

PLANNING CALENDAR (2 weeks, 08:00-18:00 each day):
Day indices: 0=Mon W1 (14 Dec), 1=Tue W1 (15 Dec), 2=Wed W1 (16 Dec), 3=Thu W1 (17 Dec), 4=Fri W1 (18 Dec), 5=Mon W2 (21 Dec), 6=Tue W2 (22 Dec), 7=Wed W2 (23 Dec), 8=Thu W2 (24 Dec), 9=Fri W2 (25 Dec).
Valid instruments: ${JSON.stringify(A.DEVICES)}

${p.name.toUpperCase()}'S CURRENT PRIVATE MEMORY:
- Cleared skills: ${JSON.stringify(p.skills)}
- Fairness credits: ${p.credits}
- Preferences: ${JSON.stringify(p.preferences)}
- Unavailable blocks: ${JSON.stringify(p.unavailable)}
- Private notes: ${JSON.stringify(p.privateNotes)}
- Scheduled tasks: ${JSON.stringify(scheduleSummary)}

Respond with ONLY a raw JSON object (no markdown fences) matching this exact Partner Protocol schema:
{
  "intent": "add_constraint" | "add_task" | "preference" | "repeat" | "cancel" | "object" | "outage" | "ask" | "chat",
  "items": [
    // Empty array [] for "ask" or "chat".
    // unavailable: { "kind": "unavailable", "day": 0..9, "from": "HH:MM", "to": "HH:MM", "hard": true, "private_reason": "..." }
    // deadline:    { "kind": "deadline", "task": "taskId", "by": { "day": 0..9, "time": "HH:MM" }, "hard": true, "private_reason": "..." }
    // preference:  { "kind": "preference", "noBefore": "HH:MM"|null, "finishBy": "HH:MM"|null, "private_reason": "..." }
    // add_task:    { "kind": "add_task", "title": "...", "device": "exact instrument name", "hours": 1..8, "day": 0..9, "from": "HH:MM", "hard": false, "private_reason": "..." }
    // repeat:      { "kind": "repeat", "task": "taskId", "day": 0..9, "from": "HH:MM", "private_reason": "..." }
    // object:      { "kind": "object", "task": "taskId", "day": 0..9, "from": "HH:MM", "private_reason": "..." }
    // cancel:      { "kind": "cancel", "task": "taskId", "private_reason": "..." }
    // outage:      { "kind": "outage", "device": "exact instrument name", "day": 0..9, "from": "HH:MM", "to": "HH:MM" }
  ],
  "readback": "Rich, natural 3-to-5 sentence spoken response without markdown symbols.",
  "confidence": 0.95,
  "clarify": null
}`;
}

function extractJsonObject(raw) {
  const cleaned = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try { return JSON.parse(cleaned); }
  catch {
    const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) return JSON.parse(cleaned.slice(start, end + 1));
    throw Error('Model response did not contain valid JSON');
  }
}

async function consultPartner(agent, userText, currentSlots = {}) {
  const apiKey = resolveApiKey();
  if (!apiKey || lastAuthError) return localParseUtterance(agent, userText, currentSlots);

  const priv = agent.getPrivateState();
  const recentChat = priv.profile.chat.slice(-8).map(m => ({
    role: m.role === 'user' ? 'user' : 'assistant',
    content: m.text
  }));

  const messages = [
    { role: 'system', content: buildSystemPrompt(agent, currentSlots) },
    ...recentChat,
    { role: 'user', content: String(userText || '').trim() }
  ];

  const modelsToTry = [activeModel, ...CANDIDATE_MODELS.filter(m => m !== activeModel)];

  for (const modelSlug of modelsToTry) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'http://localhost:3000',
          'X-Title': 'LabPal Multi-Agent Scheduler'
        },
        body: JSON.stringify({ model: modelSlug, temperature: 0.35, max_tokens: 900, messages }),
        signal: AbortSignal.timeout(20000)
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (res.status === 401) {
          lastAuthError = 'Current OpenRouter key is a Provisioning/Management key. Paste a standard API key from openrouter.ai/settings/keys in Memory.';
          const fb = localParseUtterance(agent, userText, currentSlots);
          fb.fallbackNote = lastAuthError;
          return fb;
        }
        if ((res.status === 400 || res.status === 404) && /model/i.test(errBody)) continue;
        throw Error(`OpenRouter HTTP ${res.status}`);
      }

      const data = await res.json();
      const content = data?.choices?.[0]?.message?.content;
      if (!content) throw Error('Empty completion from OpenRouter');
      const parsed = extractJsonObject(content);
      activeModel = modelSlug;
      lastAuthError = null;
      return {
        intent: parsed.intent || 'chat',
        items: Array.isArray(parsed.items) ? parsed.items : [],
        readback: parsed.readback || 'Updated. Ready to confirm?',
        confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.92,
        clarify: parsed.clarify || null,
        source: `openrouter:${modelSlug}`
      };
    } catch (err) {
      if (modelSlug === modelsToTry[modelsToTry.length - 1]) {
        const fb = localParseUtterance(agent, userText, currentSlots);
        fb.fallbackNote = err.message;
        return fb;
      }
    }
  }
  return localParseUtterance(agent, userText, currentSlots);
}

/* Official OpenRouter Audio Speech API — defaults to warm male neural voices */
async function synthesizeSpeech(text, agentId = 'agent_A', gender = 'male') {
  const apiKey = resolveApiKey();
  if (!apiKey || lastAuthError) return null;
  const maleVoices = { agent_A: 'onyx', agent_W: 'echo', agent_N: 'ash' };
  const femaleVoices = { agent_A: 'nova', agent_W: 'alloy', agent_N: 'shimmer' };
  const map = gender === 'female' ? femaleVoices : maleVoices;
  const voice = map[agentId] || (gender === 'female' ? 'nova' : 'onyx');

  for (const model of TTS_MODELS) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/audio/speech', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'http://localhost:3000',
          'X-Title': 'LabPal'
        },
        body: JSON.stringify({
          model,
          input: String(text || '').slice(0, 900),
          voice,
          response_format: 'mp3'
        }),
        signal: AbortSignal.timeout(14000)
      });
      if (!res.ok) continue;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('audio')) continue;
      return Buffer.from(await res.arrayBuffer());
    } catch { /* fall through */ }
  }
  return null;
}

module.exports = { getLlmStatus, setRuntimeApiKey, consultPartner, synthesizeSpeech, localParseUtterance };
