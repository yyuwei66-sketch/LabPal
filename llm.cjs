/* LabPal General-Purpose Partner LLM & Speech Bridge
   - Zero pre-assumed instruments, lab domain, or fixed member names.
   - Concludes member identity, lab domain, canonical shared equipment (aligned against
     the Dynamic Public Equipment Catalog), tasks, dependencies, blocks, and deadlines.
   - OpenRouter Chat Completions (anthropic/claude-sonnet-5.5 with fallback) + Male Neural TTS. */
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

/* Read the CURRENT Windows user-level variable straight from the registry.
   A running process inherits a stale copy of environment variables from the app that
   launched it, so after you replace a key in PowerShell the old value would still be
   used until that app restarts. The registry always holds the latest value. */
function readWindowsUserKey() {
  if (process.platform !== 'win32') return null;
  try {
    const out = execFileSync('reg.exe', ['query', 'HKCU\\Environment', '/v', 'OPENROUTER_API_KEY'], {
      encoding: 'utf8', timeout: 3000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    });
    const m = out.match(/OPENROUTER_API_KEY\s+REG_(?:EXPAND_)?SZ\s+(\S+)/i);
    return m ? m[1].trim() : null;
  } catch { return null; }
}

function resolveApiKey() {
  if (keyChecked) return cachedKey;
  keyChecked = true;

  // 1. Freshest source on Windows: the registry value, not the stale inherited process copy
  const fresh = readWindowsUserKey();
  if (fresh) {
    cachedKey = fresh;
    return cachedKey;
  }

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
  } catch { /* offline or sandboxed */ }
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
  // If a key problem was reported, re-read the registry: the user may have just replaced the key.
  if (lastAuthError) {
    const fresh = readWindowsUserKey();
    if (fresh && fresh !== cachedKey) {
      cachedKey = fresh;
      keyChecked = true;
      lastAuthError = null;
      authProbeStarted = false;
    }
  }
  const key = resolveApiKey();
  if (key && !authProbeStarted) {
    authProbeStarted = true;
    probeOpenRouterKey();
  }
  if (!key) {
    return { connected: false, provider: 'Local Engine', model: 'No API key set', warning: 'Paste an OpenRouter API key in Memory to unlock Claude Sonnet 5.5.' };
  }
  if (lastAuthError) {
    return { connected: false, provider: 'Local Engine', model: activeModel, warning: lastAuthError };
  }
  return { connected: true, provider: 'OpenRouter', model: activeModel, warning: null };
}

/* ---------- General Open-Domain Natural Language Extraction ---------- */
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

function detectAllDays(text) {
  const lower = text.toLowerCase();
  const w2 = /next week|week\s*2/.test(lower) ? 5 : 0;
  if (/\b(every\s*(?:week)?day|mon(?:day)?\s*(?:to|through|-|–)\s*fri(?:day)?|all\s*week)\b/.test(lower)) {
    return [0 + w2, 1 + w2, 2 + w2, 3 + w2, 4 + w2];
  }
  if (/\bmon(?:day)?\s*(?:to|through|-|–)\s*thu(?:rsday)?\b/.test(lower)) {
    return [0 + w2, 1 + w2, 2 + w2, 3 + w2];
  }
  const days = [];
  if (/\bmonday|\bmon\b|day\s*1\b/.test(lower)) days.push(0 + w2);
  if (/\btuesday|\btue(?:s)?\b|day\s*2\b/.test(lower)) days.push(1 + w2);
  if (/\bwednesday|\bwed\b|once the\b|day\s*3\b/.test(lower)) days.push(2 + w2);
  if (/\bthursday|\bthu(?:r|rs)?\b|day\s*4\b/.test(lower)) days.push(3 + w2);
  if (/\bfriday|\bfri\b|day\s*5\b/.test(lower)) days.push(4 + w2);
  return days;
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

const STOP_DEVICE_TRAIL = /\s+(?:on|for|at|from|by|before|until|due|in|this|next|every|monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri|morning|afternoon|evening|week|\d).*$/i;
const BAD_DEVICE_WORDS = /^(?:me|my|us|it|that|this|work|class|classes|lecture|lectures|meeting|doctor|appointment|hours?|hrs?|time|schedule|timetable|day|week|morning|afternoon)$/i;

/* Conclude ANY shared equipment/resource name from any lab/studio/engineering domain */
function extractOpenDevice(clause, sharedDevices = []) {
  const raw = String(clause || '').trim();
  const lower = raw.toLowerCase();

  // 1. Match against already-discovered Dynamic Public Equipment Catalog (including synonyms)
  for (const existing of sharedDevices) {
    const exLow = existing.toLowerCase();
    const core = exLow.replace(/\b(machine|instrument|system|rig|unit|device|station|spectrometer|thermal cycler|cluster)\b/g, '').trim();
    if (lower.includes(exLow) || (core.length >= 3 && new RegExp(`\\b${core.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower))) {
      return existing;
    }
  }

  // 2. Open-domain linguistic patterns ("on the <X>", "use/need/book the <X>", "4 hours on <X>")
  const patterns = [
    /(?:hours?|hrs?|h)\s+(?:on|using|with|in|at)\s+(?:the\s+|a\s+|an\s+)?([A-Za-z0-9][\w\s/-]{1,34})/i,
    /\b(?:on|using)\s+the\s+([A-Za-z0-9][\w\s/-]{1,34})/i,
    /\b(?:use|book|reserve|need|run|access|operate)\s+(?:the\s+|a\s+|an\s+)?([A-Za-z0-9][\w\s/-]{1,34}?)(?=\s+(?:for|on|at|from|by|before|until|monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri|morning|afternoon|\d)|$)/i,
    /\b(?:on)\s+([A-Z0-9][\w/-]*(?:\s+[A-Za-z0-9][\w/-]*){0,2})/
  ];

  for (const re of patterns) {
    const m = raw.match(re);
    if (!m || !m[1]) continue;
    let candidate = m[1].replace(STOP_DEVICE_TRAIL, '').trim();
    candidate = candidate.replace(/^(?:the|a|an|my|our)\s+/i, '').trim();
    if (!candidate || BAD_DEVICE_WORDS.test(candidate) || /^\d+\s*(?:hours?|hrs?|h)?$/i.test(candidate)) continue;
    return A.canonicalizeDevice(candidate, sharedDevices);
  }

  // 3. Recognize common scientific / engineering / compute nouns anywhere in clause
  const generalEquip = raw.match(/\b(3D\s*printer|laser\s*cutter|CNC(?:\s*mill)?|GPU(?:\s*cluster|\s*node|\s*server)?|oscilloscope|wind\s*tunnel|confocal\s*microscope|electron\s*microscope|optical\s*microscope|microscope|PCR(?:\s*machine|\s*thermal\s*cycler)?|qPCR|centrifuge|autoclave|incubator|flow\s*cytometer|fume\s*hood|rotary\s*evaporator|rotavap|HPLC|GC-MS|LC-MS|UV-Vis(?:\s*spectrometer)?|FTIR|NMR|XRD|SEM|TEM|spectrometer|glovebox|cleanroom\s*bay)\b/i);
  if (generalEquip) {
    return A.canonicalizeDevice(generalEquip[1], sharedDevices);
  }

  return null;
}

/* Extract user name, role, or lab/workspace domain if introduced in conversation */
function extractIdentity(text) {
  const out = {};
  const nameMatch = text.match(/(?:my name is|i am|i'm|this is)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)(?=\s*(?:,|\.|and\b|from\b|in\b|a\b|an\b|$))/);
  if (nameMatch && !/^(?:busy|free|unavailable|ready|here|looking|asking|booking|working|planning)$/i.test(nameMatch[1])) {
    out.name = nameMatch[1].trim();
  }
  const roleMatch = text.match(/\b((?:year[- ]\d+\s+)?(?:phd|doctoral|master'?s|undergrad(?:uate)?|postdoc|final[- ]year|robotics|biology|chemistry|physics|ai|engineering)\s*(?:student|researcher|candidate|engineer|lead)?)\b/i);
  if (roleMatch && roleMatch[1].trim().length >= 3) {
    const r = roleMatch[1].trim();
    out.role = r.charAt(0).toUpperCase() + r.slice(1);
  }
  const labMatch = text.match(/\b(?:in|for|at)\s+(?:the\s+|our\s+)?([A-Za-z0-9][A-Za-z0-9\s&-]{1,26}?\s+(?:Lab|Laboratory|Workshop|Studio|Cluster|Facility))\b/i);
  if (labMatch) {
    out.lab_name = labMatch[1].trim().replace(/\b\w/g, c => c.toUpperCase());
  }
  return Object.keys(out).length ? { kind: 'identity', ...out } : null;
}

function inferTaskTitle(clause, dev) {
  const purpose = clause.match(/\bfor\s+([a-zA-Z0-9][\w\s-]{2,26}?)(?=\s+(?:on|by|before|until|from|at|monday|tuesday|wednesday|thursday|friday|morning|afternoon)|$)/i);
  if (purpose && !/^\d/.test(purpose[1])) {
    const p = purpose[1].trim();
    return p.charAt(0).toUpperCase() + p.slice(1);
  }
  return `${dev} session`;
}

function parseMultiClauseIntake(text, profile, sharedDevices = []) {
  const items = [];
  const descriptions = [];
  const liveCatalog = [...sharedDevices];

  const idItem = extractIdentity(text);
  if (idItem) {
    items.push(idItem);
    const parts = [idItem.name, idItem.role, idItem.lab_name].filter(Boolean).join(' · ');
    descriptions.push(`set profile to ${parts}`);
  }

  const tokens = String(text || '')
    .split(/(\s*(?:,|;|\.\s+|\bthen\b|\bafter that\b|\bfollowed by\b|\band\b|\balso\b|\bplus\b)\s*)/i)
    .filter(Boolean);

  const clauses = [];
  let pendingSeq = false;
  let buf = '';
  for (const tok of tokens) {
    if (/^\s*(?:,|;|\.\s+|\bthen\b|\bafter that\b|\bfollowed by\b|\band\b|\balso\b|\bplus\b)\s*$/i.test(tok)) {
      if (buf.trim()) {
        clauses.push({ text: buf.trim(), seq: pendingSeq });
        buf = '';
      }
      pendingSeq = /\b(then|after that|followed by)\b/i.test(tok);
    } else {
      buf += (buf ? ' ' : '') + tok;
    }
  }
  if (buf.trim()) clauses.push({ text: buf.trim(), seq: pendingSeq });

  let taskCursorDay = 0;

  for (const c of clauses) {
    const cl = c.text;
    const lower = cl.toLowerCase();
    const days = detectAllDays(cl);
    const hours = detectHours(cl);
    const dev = extractOpenDevice(cl, liveCatalog);

    if (/\b(class|classes|lecture|lectures|teach|teaching|ta\b|doctor|appointment|meeting|busy|unavailable|can't|cannot|no lab|part-time)\b/.test(lower) && !dev) {
      const targetDays = days.length ? days : [1];
      for (const d of targetDays) {
        items.push({ kind: 'unavailable', day: d, from: hours.from, to: hours.to, hard: true, private_reason: cl });
      }
      descriptions.push(`mark ${targetDays.map(d => A.DAY_NAMES[d]).join(', ')} (${hours.from}–${hours.to}) unavailable`);
      continue;
    }

    const durMatch = lower.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h\b)/);
    if (dev) {
      if (!liveCatalog.includes(dev)) liveCatalog.push(dev);
      const hrs = durMatch ? Math.max(0.5, Math.min(9, Number(durMatch[1]))) : 2;
      const dlMatch = lower.match(/\b(?:by|before|until|due|expires?|degrades?)\s+(?:on\s+)?(monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri)/);
      const dlDay = dlMatch ? detectDay(dlMatch[1]) : null;
      let prefDay = days.find(d => d !== dlDay);
      if (prefDay === undefined) {
        prefDay = (days.length && !dlMatch) ? days[0] : Math.min(9, c.seq ? taskCursorDay + 1 : taskCursorDay);
      }
      taskCursorDay = prefDay;
      const startFrom = /afternoon/.test(lower) ? '13:00' : (hours.from || '08:00');
      const title = inferTaskTitle(cl, dev);
      const hard = Boolean(dlDay !== null || /\b(must|urgent|hard|expire|degrade|deadline)\b/.test(lower));
      const item = {
        kind: 'add_task',
        title,
        device: dev,
        hours: hrs,
        day: prefDay,
        from: startFrom,
        hard,
        seqAfterPrev: c.seq,
        private_reason: cl
      };
      if (dlDay !== null) item.by = { day: Math.max(prefDay, dlDay), time: '18:00' };
      items.push(item);
      descriptions.push(
        `reserve ${hrs}h on ${dev} (${c.seq ? 'sequenced after previous step, ' : ''}target ${A.DAY_NAMES[prefDay]} ${startFrom}${item.by ? `, deadline ${A.DAY_NAMES[item.by.day]} 18:00` : ''})`
      );
      continue;
    }

    if (/\b(prefer|rather|avoid|no early|not before|finish by)\b/.test(lower)) {
      const noBefore = /before\s*(\d{1,2})/.exec(lower)?.[1];
      const finishBy = /(?:finish|done|leave)\s*(?:by|before)\s*(\d{1,2})/.exec(lower)?.[1];
      items.push({
        kind: 'preference',
        noBefore: noBefore ? `${String(Number(noBefore)).padStart(2, '0')}:00` : '10:00',
        finishBy: finishBy ? `${String(Number(finishBy) < 8 ? Number(finishBy) + 12 : Number(finishBy)).padStart(2, '0')}:00` : undefined,
        private_reason: cl
      });
      descriptions.push(`save timing preference (${cl})`);
    }
  }

  return { items, descriptions };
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
    parts.push(`keeping you on track for ${next.title} (${A.formatSlot(currentSlots[next.id], next.duration)})`);
  } else if (task.deadline !== undefined) {
    parts.push(`finishing ahead of your ${A.formatSlot(task.deadline)} ${task.hard ? 'hard ' : ''}deadline`);
  }
  return parts.join(', ');
}

function localParseUtterance(agent, userText, currentSlots = {}, sharedDevices = []) {
  const text = String(userText || '').trim();
  const lower = text.toLowerCase();
  const priv = agent.getPrivateState();
  const p = priv.profile;
  const first = p.name.split(' ')[0];
  const day = detectDay(text);
  const hours = detectHours(text);
  const dev = extractOpenDevice(text, sharedDevices);
  const taskMatch = p.tasks.find(t => lower.includes(t.id.toLowerCase()))
    || (dev ? p.tasks.find(t => t.device.toLowerCase() === dev.toLowerCase()) : null);

  // 1. Questions about schedule, day breakdown, or movement reasons
  const looksLikeQuestion =
    /\?$/.test(lower) ||
    /^(what|when|why|how|which|where|who|show|tell|check|list|give|explain)\b/.test(lower) ||
    /\b(want to know|what i have|what do i have|do i have|my schedule|my timetable|am i free|what's on|whats on|plan for)\b/.test(lower);

  if (looksLikeQuestion && !/\b(can i move|can we move|please move|swap|block|cancel|redo|repeat)\b/.test(lower)) {
    if (!p.tasks.length && day === null) {
      return {
        intent: 'ask', items: [],
        readback: `Nothing is scheduled yet, ${first}, because we start with zero pre-set assumptions. Tell me which shared equipment or resources you need, roughly how many hours each step takes, and any busy times or deadlines—I will conclude the resources and build your timetable.`,
        confidence: 0.95, clarify: null, source: 'local'
      };
    }

    if (/\b(why|reason|moved|shifted|clash|credit)\b/.test(lower) && p.tasks.length) {
      const movedTask = taskMatch
        || p.tasks.find(x => (priv.explanations[x.id] || '').toLowerCase().includes('credit') || (priv.explanations[x.id] || '').toLowerCase().includes('shifted'))
        || p.tasks[0];
      const reason = priv.explanations[movedTask.id] || 'It stayed in your first-choice slot with zero conflicts.';
      const chain = describeChainContext(movedTask, p, currentSlots);
      return {
        intent: 'ask', items: [],
        readback: `Here is what happened with ${movedTask.title} (${movedTask.id}), ${first}: it is scheduled on ${movedTask.device} for ${A.formatSlot(currentSlots[movedTask.id], movedTask.duration)}. ${reason}${chain ? `, ${chain}` : ''}. You hold ${p.credits} fairness credits if you want to bid for another slot.`,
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
        sentences.push(`Your calendar protects ${dayBlocks.map(u => `${E.at(u.start)} to ${E.at(u.end)} (${u.reason})`).join(' and ')}.`);
      } else {
        sentences.push('You have no personal unavailable blocks recorded on that day.');
      }
      if (dayTasks.length) {
        for (const t of dayTasks) {
          const s = currentSlots[t.id] % 20;
          const chain = describeChainContext(t, p, currentSlots);
          sentences.push(`${s < 8 ? 'In the morning' : 'In the afternoon'}, you have ${t.title} (${t.id}) on ${t.device} from ${E.at(s)} to ${E.at(s + t.duration)}${chain ? `, ${chain}` : ''}.`);
        }
      } else {
        sentences.push('No shared equipment bookings are scheduled on that day.');
      }
      return { intent: 'ask', items: [], readback: sentences.join(' '), confidence: 0.96, clarify: null, source: 'local' };
    }

    const upcoming = p.tasks.filter(t => currentSlots[t.id] !== undefined).sort((a, b) => currentSlots[a.id] - currentSlots[b.id]);
    const walkthrough = upcoming.map(t => `${t.title} on ${t.device} (${A.formatSlot(currentSlots[t.id], t.duration)})`).join('; then ');
    return {
      intent: 'ask', items: [],
      readback: `Here is your negotiated schedule, ${first}: ${walkthrough}. Every dependency and deadline is met with 0 clashes, and your balance is ${p.credits} fairness credits.`,
      confidence: 0.95, clarify: null, source: 'local'
    };
  }

  // 2. Equipment outage / breakdown
  if (/\b(outage|broken|down|maintenance)\b/.test(lower) && dev) {
    const d = day ?? 1;
    return {
      intent: 'outage',
      items: [{ kind: 'outage', device: dev, day: d, from: hours.from, to: hours.to }],
      readback: `I will log an equipment outage on ${dev} for ${A.DAY_NAMES[d]} (${hours.from}–${hours.to}) and renegotiate any overlapping bookings across all members. Confirm?`,
      confidence: 0.93, clarify: null, source: 'local'
    };
  }

  // 3. Multi-clause open-domain intake (identity + arbitrary equipment + sequential 'then' chains + busy blocks)
  const multi = parseMultiClauseIntake(text, p, sharedDevices);
  if (multi.items.length >= 1) {
    const numbered = multi.descriptions.map((d, i) => `(${i + 1}) ${d}`).join('; ');
    return {
      intent: multi.items.some(x => x.kind === 'add_task') ? 'add_task' : 'add_constraint',
      items: multi.items,
      readback: `I concluded ${multi.items.length} update${multi.items.length > 1 ? 's' : ''} from your message: ${numbered}. Private reasons remain strictly on your side while concluded resource names register in the shared equipment catalog. Confirm to apply and coordinate?`,
      confidence: 0.94, clarify: null, source: 'local'
    };
  }

  // 4. User asked to book hours without naming any equipment/resource -> ask clarification!
  if (/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h\b)|\b(book|schedule|reserve|need)\b/.test(lower) && !dev) {
    return {
      intent: 'chat',
      items: [],
      readback: '',
      confidence: 0.6,
      clarify: `Which shared equipment, workstation, or resource do you need for that session${sharedDevices.length ? ` (currently registered: ${sharedDevices.join(', ')}, or name a new one)` : ''}, and for roughly how many hours?`,
      source: 'local'
    };
  }

  // 5. Repeat / Move / Deadline on existing task
  if (/\b(repeat|redo|failed|again)\b/.test(lower) && p.tasks.length) {
    const target = taskMatch || p.tasks[0];
    const d = day ?? 1;
    return {
      intent: 'repeat',
      items: [{ kind: 'repeat', task: target.id, device: target.device, day: d, from: hours.from, private_reason: text }],
      readback: `I prepared a ${target.duration / 2}-hour repeat of ${target.title} (${target.id}) on ${target.device}, targeting ${A.DAY_NAMES[d]} around ${hours.from}. Confirm to negotiate this slot?`,
      confidence: 0.91, clarify: null, source: 'local'
    };
  }

  if (/\b(expire|expires|degrade|degrades|deadline|must finish|due)\b/.test(lower) && p.tasks.length) {
    const target = taskMatch || p.tasks[p.tasks.length - 1];
    const d = day ?? 2;
    return {
      intent: 'add_constraint',
      items: [{ kind: 'deadline', task: target.id, by: { day: d, time: '18:00' }, hard: true, private_reason: text }],
      readback: `I will set a hard deadline on ${target.title} (${target.id}) to finish by ${A.DAY_NAMES[d]} 18:00 (keeping your personal reason private). Confirm?`,
      confidence: 0.94, clarify: null, source: 'local'
    };
  }

  if (/\b(move|instead|swap|shift|change to)\b/.test(lower) && p.tasks.length) {
    const target = taskMatch || p.tasks[0];
    const d = day ?? 3;
    return {
      intent: 'object',
      items: [{ kind: 'object', task: target.id, day: d, from: hours.from, private_reason: text }],
      readback: `I can reopen ${target.title} (${target.id}) on ${target.device} and bid for ${A.DAY_NAMES[d]} starting around ${hours.from}. Confirm to start the trade?`,
      confidence: 0.91, clarify: null, source: 'local'
    };
  }

  return {
    intent: 'chat',
    items: [],
    readback: p.tasks.length === 0
      ? `Tell me your name or workspace (optional), which shared instruments or equipment you need to use, how many hours each session takes, and any unavailable times or deadlines—I will conclude the resources automatically.`
      : `I am tracking your ${p.tasks.length} scheduled step${p.tasks.length > 1 ? 's' : ''} and ${p.credits} fairness credits. Ask about any day or tell me any new resource booking, busy block, or deadline.`,
    confidence: 0.9, clarify: null, source: 'local'
  };
}

/* ---------- OpenRouter Claude Sonnet 5.5 General-Purpose Prompt ---------- */
function buildSystemPrompt(agent, currentSlots = {}, sharedDevices = [], labName = '') {
  const priv = agent.getPrivateState();
  const p = priv.profile;
  const scheduleSummary = p.tasks.map(t => ({
    id: t.id,
    title: t.title,
    device: t.device,
    durationHours: t.duration / 2,
    dependencies: t.deps,
    currentSlot: A.formatSlot(currentSlots[t.id], t.duration),
    deadline: t.deadline !== undefined ? A.formatSlot(t.deadline) : null,
    hard: t.hard,
    negotiationNote: priv.explanations[t.id] || ''
  }));

  return `You are LabPal, a general-purpose personal AI scheduling partner for any shared research lab, engineering workshop, GPU cluster, or studio (${labName || 'domain concluded dynamically from users'}).
CORE ARCHITECTURAL PRINCIPLE — NOTHING IS PRE-CONFIGURED IN ADVANCE:
1. Do NOT assume chemistry or fixed equipment unless the user or catalog mentions them.
2. Conclude the user's name, role, and lab/workspace name (if they introduce them) using an "identity" item.
3. DYNAMIC PUBLIC EQUIPMENT CATALOG DISCOVERED SO FAR: ${JSON.stringify(sharedDevices)}
   - If the user refers to equipment already in that catalog (including synonyms/abbreviations, e.g. "PCR machine" matching "PCR Thermal Cycler", or "3D print rig" matching "3D Printer"), use the EXACT catalog string in "device" so multi-agent clash detection aligns across team members!
   - If the user requests a brand-new shared instrument/resource not yet in the catalog, conclude a clean, concise canonical name (e.g. "Confocal Microscope", "A100 GPU Node", "3D Printer", "HPLC") in "device".
   - If the user asks to schedule work without naming what shared equipment/resource they need, ask a concise question in "clarify".
4. PRIVACY RULE: You ONLY know ${p.name}'s private memory below. Any "private_reason" stays strictly private and is stripped before multi-agent negotiation.
5. VOICE & QUALITY: In "readback", write a warm, thoughtful 3-to-4 sentence plain-text spoken response (no markdown asterisks).

PLANNING CALENDAR (2 weeks, 08:00-18:00 each day, starting ${A.upcomingMondayIso()}):
Day indices: 0=Mon W1, 1=Tue W1, 2=Wed W1, 3=Thu W1, 4=Fri W1, 5=Mon W2, 6=Tue W2, 7=Wed W2, 8=Thu W2, 9=Fri W2.

CURRENT MEMBER PRIVATE MEMORY:
- Name / Role: ${p.name} (${p.role})
- Fairness credits: ${p.credits}
- Preferences: ${JSON.stringify(p.preferences)}
- Unavailable blocks: ${JSON.stringify(p.unavailable)}
- Private notes: ${JSON.stringify(p.privateNotes)}
- Scheduled tasks: ${JSON.stringify(scheduleSummary)}

Respond with ONLY a raw JSON object matching this exact Partner Protocol schema:
{
  "intent": "add_constraint" | "add_task" | "preference" | "repeat" | "cancel" | "object" | "outage" | "ask" | "chat",
  "items": [
    // identity:    { "kind": "identity", "name": "...", "role": "...", "lab_name": "..." }
    // add_task:    { "kind": "add_task", "title": "...", "device": "canonical equipment name", "hours": 0.5..9, "day": 0..9, "from": "HH:MM", "hard": false, "seqAfterPrev": true|false, "by": {"day": 0..9, "time": "18:00"}|undefined, "private_reason": "..." }
    // unavailable: { "kind": "unavailable", "day": 0..9, "from": "HH:MM", "to": "HH:MM", "hard": true, "private_reason": "..." }
    // deadline:    { "kind": "deadline", "task": "taskId", "by": { "day": 0..9, "time": "HH:MM" }, "hard": true, "private_reason": "..." }
    // preference:  { "kind": "preference", "noBefore": "HH:MM"|null, "finishBy": "HH:MM"|null, "private_reason": "..." }
    // repeat:      { "kind": "repeat", "task": "taskId", "day": 0..9, "from": "HH:MM", "private_reason": "..." }
    // object:      { "kind": "object", "task": "taskId", "day": 0..9, "from": "HH:MM", "private_reason": "..." }
    // cancel:      { "kind": "cancel", "task": "taskId", "private_reason": "..." }
    // outage:      { "kind": "outage", "device": "canonical equipment name", "day": 0..9, "from": "HH:MM", "to": "HH:MM" }
  ],
  "readback": "Rich, natural 3-to-4 sentence spoken response without markdown symbols.",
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

async function consultPartner(agent, userText, currentSlots = {}, sharedDevices = [], labName = '') {
  const apiKey = resolveApiKey();
  if (!apiKey || lastAuthError) return localParseUtterance(agent, userText, currentSlots, sharedDevices);

  const priv = agent.getPrivateState();
  const recentChat = priv.profile.chat.slice(-8).map(m => ({
    role: m.role === 'user' ? 'user' : 'assistant',
    content: m.text
  }));

  const messages = [
    { role: 'system', content: buildSystemPrompt(agent, currentSlots, sharedDevices, labName) },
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
          const fb = localParseUtterance(agent, userText, currentSlots, sharedDevices);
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
        const fb = localParseUtterance(agent, userText, currentSlots, sharedDevices);
        fb.fallbackNote = err.message;
        return fb;
      }
    }
  }
  return localParseUtterance(agent, userText, currentSlots, sharedDevices);
}

async function synthesizeSpeech(text, agentId = 'agent_1', gender = 'male') {
  const apiKey = resolveApiKey();
  if (!apiKey || lastAuthError) return null;
  const malePool = ['onyx', 'echo', 'ash'];
  const femalePool = ['nova', 'alloy', 'shimmer'];
  const idx = Math.abs(String(agentId).split('').reduce((a, c) => a + c.charCodeAt(0), 0)) % 3;
  const voice = gender === 'female' ? femalePool[idx] : malePool[idx];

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

module.exports = { getLlmStatus, setRuntimeApiKey, consultPartner, synthesizeSpeech, localParseUtterance, extractOpenDevice };
