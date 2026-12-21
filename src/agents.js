/* LabPal Unified Agent Architecture (Domain-Agnostic)
   - Starts with zero pre-configured instruments, lab domain, or fixed member names.
   - Dynamically registers shared instruments & member identity concluded by the LLM.
   - Enforces the Human-to-Agent Partner Protocol (ReadBack gate) and Privacy Filter. */
const LabAgents = (() => {
  const E = typeof LabEngine !== 'undefined' ? LabEngine : require('./engine.js');
  const intake = typeof LabIntake !== 'undefined' ? LabIntake : require('./intake.js');
  const at = (day, hh, mm = 0) => day * 20 + (hh - 8) * 2 + Math.round(mm / 30);

  const DAY_NAMES = ['Mon W1', 'Tue W1', 'Wed W1', 'Thu W1', 'Fri W1', 'Mon W2', 'Tue W2', 'Wed W2', 'Thu W2', 'Fri W2'];
  const MEMBER_THEMES = [
    { accent: '#2dd4bf', secondary: '#38bdf8' },
    { accent: '#a78bfa', secondary: '#c084fc' },
    { accent: '#fbbf24', secondary: '#fb7185' },
    { accent: '#38bdf8', secondary: '#818cf8' },
    { accent: '#fb7185', secondary: '#f472b6' },
    { accent: '#34d399', secondary: '#2dd4bf' }
  ];

  const clone = x => JSON.parse(JSON.stringify(x));

  function upcomingMondayIso() {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    const dow = d.getDay(); // 0=Sun, 1=Mon...
    const diff = dow === 1 ? 0 : dow === 0 ? 1 : 8 - dow;
    d.setDate(d.getDate() + diff);
    return d.toISOString().slice(0, 10);
  }

  function initialsOf(name, fallback = 'M1') {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return fallback;
    if (/^member\s+\d+$/i.test(name)) return 'M' + parts[1];
    return parts.slice(0, 2).map(w => w[0].toUpperCase()).join('');
  }

  /* Canonicalize an LLM-concluded equipment name against the Dynamic Public Equipment Catalog
     so synonyms across members (e.g. "PCR machine" vs "PCR Thermal Cycler") map to one resource. */
  function canonicalizeDevice(rawName, existingCatalog = []) {
    let cleaned = String(rawName || '').trim()
      .replace(/^(?:the|a|an|our|shared|lab)\s+/i, '')
      .replace(/\s+/g, ' ');
    if (!cleaned) return null;

    const norm = s => s.toLowerCase()
      .replace(/\b(machine|instrument|system|rig|unit|device|station|apparatus|equipment|thermal cycler|spectrometer|cluster|server|node)\b/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .split(/\s+/)
      .map(w => w.length >= 5 ? w.replace(/(?:ing|ers?|ors?|ies|y)$/, '').replace(/t$/, m => m) : w)
      .map(w => w.replace(/tt$/, 't').replace(/nn$/, 'n').replace(/pp$/, 'p'))
      .join(' ')
      .trim();
    const targetNorm = norm(cleaned) || cleaned.toLowerCase();

    // 1. Exact case-insensitive match in catalog
    for (const existing of existingCatalog) {
      if (existing.toLowerCase() === cleaned.toLowerCase()) return existing;
    }
    // 2. Normalized core-term match (e.g. "PCR machine" <-> "PCR", "3D print rig" <-> "3D Printer")
    for (const existing of existingCatalog) {
      const exNorm = norm(existing);
      if (exNorm && targetNorm && exNorm === targetNorm) {
        return existing;
      }
    }

    // 3. Brand-new instrument: preserve standard uppercase acronyms, title-case general words
    const ACRONYMS = new Set(['hplc', 'nmr', 'pcr', 'qpcr', 'gc-ms', 'lc-ms', 'xrd', 'sem', 'tem', 'ftir', 'uv-vis', 'gpu', 'tpu', 'cnc', 'afm', 'epr', 'icp-ms', 'dsc', 'tga', '3d']);
    const formatted = cleaned.split(' ').map(word => {
      const low = word.toLowerCase();
      if (low === 'qpcr') return 'qPCR';
      if (ACRONYMS.has(low)) return low === 'uv-vis' ? 'UV-Vis' : low.toUpperCase();
      if (/^[A-Z0-9-]{2,}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    }).join(' ');
    return formatted;
  }

  const STOP_DEVICE_TRAIL = /\s+(?:on|for|at|from|by|before|until|due|in|this|next|every|monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri|morning|afternoon|evening|week|\d).*$/i;
  const BAD_DEVICE_WORDS = /^(?:me|my|us|it|that|this|work|class|classes|lecture|lectures|meeting|doctor|appointment|hours?|hrs?|time|schedule|timetable|day|week|morning|afternoon)$/i;

  /* Conclude ANY shared equipment/resource name from any lab/studio/engineering domain */
  function extractOpenDevice(clause, sharedDevices = []) {
    const raw = String(clause || '').trim().replace(/\bneed\s+to\s+(?=book\b|reserve\b|use\b|access\b|operate\b)/gi, '');
    if (intake.planningHelp(raw)) return null;
    // Identify explicit numbered units before testing catalog names or aliases.
    const unit = raw.match(/\b(?:use|book|reserve|need|using|on)\s+(?:(?:the|a|an)\s+)?([a-z0-9][\w-]*(?:\s+[a-z][\w-]*){0,2}\s+\d+)(?=\s+(?:for|on|at|from|by|Monday|Tuesday|Wednesday|Thursday|Friday)\b|[.,!?]|$)/i);
    if (unit && !intake.invalidResource(unit[1]) && /[a-z]/i.test(unit[1]) && !/\b(?:at|day|week|hours?|from|on|for)\b/i.test(unit[1]))
      return canonicalizeDevice(unit[1], sharedDevices);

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
      if (intake.invalidResource(candidate) || BAD_DEVICE_WORDS.test(candidate) || /^\d+\s*(?:hours?|hrs?|h)?$/i.test(candidate)) continue;
      return canonicalizeDevice(candidate, sharedDevices);
    }

    // 3. Bare labelled resources such as "Experiment1" or "HPLC-2" (not task IDs like W1)
    const bare = raw.match(/(?:^|[\s,;])([A-Z][A-Za-z0-9_-]*\d[A-Za-z0-9_-]*)\b/);
    if (bare && !/^(?:w|m)\d+(?:_\d+)?$/i.test(bare[1])) {
      const candidate = bare[1].replace(/^(?:the|a|an|my|our)\s+/i, '').trim();
      if (!intake.invalidResource(candidate) && !BAD_DEVICE_WORDS.test(candidate)) return canonicalizeDevice(candidate, sharedDevices);
    }

    const known = intake.namedDevices(raw,sharedDevices);
    if (known.length === 1) return known[0];

    // 4. Recognize common scientific / engineering / compute nouns anywhere in clause
    const generalEquip = raw.match(/\b(3D\s*printer|laser\s*cutter|CNC(?:\s*mill)?|GPU(?:\s*cluster|\s*node|\s*server)?|oscilloscope|wind\s*tunnel|confocal\s*microscope|electron\s*microscope|optical\s*microscope|microscope|PCR(?:\s*machine|\s*thermal\s*cycler)?|qPCR|centrifuge|autoclave|incubator|flow\s*cytometer|fume\s*hood|rotary\s*evaporator|rotavap|HPLC|GC-MS|LC-MS|UV-Vis(?:\s*spectrometer)?|FTIR|NMR|XRD|SEM|TEM|spectrometer|glovebox|cleanroom\s*bay)\b/i);
    if (generalEquip) {
      return canonicalizeDevice(generalEquip[1], sharedDevices);
    }

    return null;
  }

  function formatSlot(slot, duration = 0) {
    if (slot === undefined || slot === null) return 'Unscheduled';
    const day = Math.floor(slot / E.perDay);
    const s = slot % E.perDay;
    const dayLabel = DAY_NAMES[day] || ('Day ' + (day + 1));
    return duration > 0
      ? `${dayLabel} · ${E.at(s)}–${E.at(s + duration)}`
      : `${dayLabel} · ${E.at(s)}`;
  }

  /* Create a 100% blank, domain-agnostic member profile */
  function createBlankProfile(index = 1, displayName = '') {
    const palette = MEMBER_THEMES[(index - 1) % MEMBER_THEMES.length];
    const name = (typeof displayName === 'string' && displayName.trim().replace(/\s+/g, ' ').slice(0,48)) || `Member ${index}`;
    return {
      id: `agent_${index}`,
      name,
      role: 'Researcher',
      labName: '',
      credits: 10,
      theme: { accent: palette.accent, secondary: palette.secondary, initials: initialsOf(name) },
      skills: [], // dynamically populated as LLM concludes instruments
      privateNotes: [],
      chat: [],
      unavailable: [],
      preferences: { noBefore: null, finishBy: null, note: 'Flexible hours' },
      tasks: []
    };
  }

  /* Default general startup: starts with Member 1 blank (team grows via "+ Member", instruments via LLM) */
  function emptyProfiles() {
    return [createBlankProfile(1)];
  }

  /* ---------- Privacy filter: only scheduling geometry leaves the agent ---------- */
  function freeWindows(profile) {
    const windows = [];
    for (let day = 0; day < E.days; day++) {
      const blocks = profile.unavailable.filter(b => b.day === day).sort((a, b) => a.start - b.start);
      let cursor = 0;
      for (const b of blocks) {
        if (b.start > cursor) windows.push([day, cursor, Math.min(E.perDay, b.start)]);
        cursor = Math.max(cursor, b.end);
      }
      if (cursor < E.perDay) windows.push([day, cursor, E.perDay]);
    }
    return windows;
  }

  function sharePacket(profile) {
    const usedDevices = [...new Set([...(profile.skills || []), ...profile.tasks.map(t => t.device)])];
    return {
      agent: profile.id,
      skills: usedDevices,
      windows: freeWindows(profile),
      requests: profile.tasks.map(t => ({
        id: t.id, device: t.device, duration: t.duration, attendance: t.attendance,
        deps: [...t.deps], preferred: t.preferred, ready: t.ready, deadline: t.deadline,
        flexibility: t.flexibility, hard: !!t.hard
      })),
      credits: profile.credits
    };
  }

  /* Derive the active equipment catalog strictly from packets & outages (no hardcoded fallback unless empty legacy call) */
  function collectDevices(packets, outages = [], catalog = []) {
    const set = new Set(catalog);
    for (const p of packets) {
      for (const s of p.skills || []) if (s) set.add(s);
      for (const r of p.requests || []) if (r.device) set.add(r.device);
    }
    for (const o of outages || []) if (o.device) set.add(o.device);
    return [...set];
  }

  function labFromPackets(packets, start = upcomingMondayIso(), outages = [], explicitDevices = null) {
    const devices = explicitDevices ? [...explicitDevices] : collectDevices(packets, outages);
    return {
      name: 'Shared workspace',
      start,
      now: 0,
      devices,
      outages: clone(outages),
      people: packets.map(p => ({
        name: p.agent,
        skills: [...new Set([...(p.skills || []), ...p.requests.map(r => r.device)])].filter(d => devices.includes(d)),
        windows: p.windows
      })),
      tasks: packets.flatMap(p => p.requests.map(r => ({
        id: r.id, sample: p.agent, title: r.id, device: r.device, person: p.agent,
        duration: r.duration, attendance: r.attendance, deps: r.deps,
        ready: r.ready, deadline: r.hard ? r.deadline : undefined
      })))
    };
  }

  function soloDraft(packet, outages = [], explicitDevices = null) {
    if (!packet.requests.length) {
      return { slots: Object.create(null), reasons: Object.create(null), errors: [] };
    }
    const devs = collectDevices([packet], outages, explicitDevices || []);
    const lab = labFromPackets([packet], upcomingMondayIso(), outages, devs);
    const preferred = Object.fromEntries(packet.requests.map(r => [r.id, r.preferred]));
    return E.schedule(lab, preferred);
  }

  function findClashes(packets, slots) {
    const owner = {}, reqs = {};
    for (const p of packets) for (const r of p.requests) { owner[r.id] = p.agent; reqs[r.id] = r; }
    const ids = Object.keys(slots).filter(id => slots[id] !== undefined), clashes = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const a = reqs[ids[i]], b = reqs[ids[j]];
      if (!a || !b || owner[a.id] === owner[b.id] || a.device !== b.device) continue;
      const sa = slots[a.id], sb = slots[b.id];
      if (sa < sb + b.duration && sb < sa + a.duration) {
        clashes.push({
          device: a.device,
          tasks: [a.id, b.id],
          agents: [owner[a.id], owner[b.id]],
          from: Math.max(sa, sb),
          to: Math.min(sa + a.duration, sb + b.duration)
        });
      }
    }
    return clashes;
  }

  function deadlineMisses(packets, slots) {
    return packets.flatMap(p =>
      p.requests
        .filter(r => r.deadline !== undefined && (slots[r.id] === undefined || slots[r.id] + r.duration > r.deadline))
        .map(r => r.id)
    );
  }

  function beforeNegotiation(profiles = emptyProfiles(), outages = []) {
    const packets = profiles.map(sharePacket);
    const drafts = Object.fromEntries(packets.map(p => [p.agent, soloDraft(p, outages)]));
    const slots = Object.assign({}, ...Object.values(drafts).map(d => d.slots));
    return { packets, drafts, slots, clashes: findClashes(packets, slots), misses: deadlineMisses(packets, slots) };
  }

  function parseHalfHour(hhmm, fallback = 0) {
    if (typeof hhmm === 'number' && Number.isInteger(hhmm)) return Math.max(0, Math.min(20, hhmm));
    const m = String(hhmm || '').match(/^(\d{1,2})(?::(\d{2}))?$/);
    if (!m) return fallback;
    const h = Number(m[1]), min = Number(m[2] || 0);
    return Math.max(0, Math.min(20, (h - 8) * 2 + (min >= 30 ? 1 : 0)));
  }

  /* ---------- Unified Personal Agent Class ---------- */
  // Resolve only a complete selection. Alternatives, negations and unknown
  // times must never be converted to an ordinal by a language model.
  function slotChoice(text, options = []) {
    const contrast = options.length && text.match(/^not (?:the )?(first|second|third)(?: one)?[, ]+(?:but )?(?:the )?(first|second|third)(?: one)?(?: please)?[.!]?$/i);
    if (contrast) return contrast[1] === contrast[2] ? -1 : slotChoice(contrast[2],options);
    const correction = options.length && text.length < 180 && text.match(/^(.+?)\s*[,–—-]?\s+(?:sorry|actually(?: i meant)?|i meant?|make that|no i meant)[,\s]+(.+)$/i);
    if (correction) {
      const previous = slotChoice(correction[1],options);
      if (previous !== null) return slotChoice(correction[2],options) ?? -1;
    }
    const q = text.toLowerCase().trim().replace(/^hi labpal[,\s]+/,'').replace(/[.?!。！？，,]+$/, '').replace(/\s+/g,' ')
      .replace(/\b([ap])\.m\.?/g,'$1m').replace(/,? please$/, '')
      .replace(/^(?:(?:actually|wait|okay|sorry)[, ]+)+/, '')
      .replace(/^(?:please |i(?:'|’)ll |i will |i would like |i(?:'|’)d like |let(?:'|’)s |can i |can we )+/, '')
      .replace(/^(?:choose|pick|take|have|go with|use|select|prefer|i prefer|i want|make it|book|try) /,'')
      .replace(/^(?:the |at )+/,'').replace(/ (?:instead|works for me)$/, '')
      .replace(/^(first|second|third|last|earliest|latest|1st|2nd|3rd) (?:one|option|slot|time)$/, '$1');
    const rank = q.match(/^(?:(?:option|choice|slot|number|plan) (?:number )?)?#?(1st|2nd|3rd|first|second|third|one|two|three|\d+)$/);
    if (rank) {
      const n = ({first:1,one:1,second:2,two:2,third:3,three:3})[rank[1]] ?? parseInt(rank[1],10);
      return n > 0 && n <= options.length ? n - 1 : -1;
    }
    const cn = q.match(/^(?:我)?(?:选|选择|要|就选)?第?([一二三123])(?:个|项|种|个方案|方案)$/);
    if (cn) return slotChoice('option ' + ('一二三'.indexOf(cn[1])+1 || cn[1]),options);
    if (q === 'last') return options.length-1;
    if (/^(earliest|latest|最早的?|最晚的?)$/.test(q)) {
      const target = /earliest|早/.test(q) ? Math.min(...options) : Math.max(...options);
      return options.indexOf(target);
    }
    const time = q.replace(/ (?:one|slot)$/,'').match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
    if (time && (time[2] || time[3])) {
      const h = Number(time[1]), m = Number(time[2] || 0);
      if ((time[3] && (!h || h>12)) || ![0,30].includes(m)) return -1;
      const hour = time[3] ? h%12 + (time[3]==='pm'?12:0) : h;
      return options.findIndex(slot => slot%E.perDay === (hour-8)*2 + m/30);
    }
    if (/^(?:yes|confirm|yes confirm|confirm it)$/.test(q) ||
        options.length && /\b(?:option|first|second|third|earliest|latest|either)\b|第.+个|^\d/.test(q)) return -1;
    return null;
  }

  function canSuggest(plan) {
    const days = plan?.periods?.filter(w=>!w.excluded);
    return !!plan?.device && plan.hours > 0 && plan.hours <= 10 && Number.isInteger(plan.hours*2)
      && days?.length === 1 && !days[0].description;
  }

  function optionRequest(text) {
    const tail = text.match(/^(.+?)[.,!? ]+(?:(?:can|could|would) you |please )?(?:show|give|find|suggest|list)(?: me)? (?:some |three |3 |a few )?(?:available |free |time )?(?:times|time options|options|slots)(?: please)?[.?!]*$/i);
    if (tail && /\b(?:need|use|book|reserve|hours?|minutes?)\b/i.test(tail[1])) return tail[1];
    const match = text.match(/^(?:(?:can|could|would) you |please )?(?:show|give|find|suggest|list)(?: me)? (?:some |three |3 |a couple of |a few )?(?:available |free )?(?:time )?(?:options|slots|times) for (.+)$/i);
    if (!match || !/\b(?:hours?|hrs?|minutes?|mins?|monday|tuesday|wednesday|thursday|friday)\b/i.test(match[1])) return null;
    return 'I need ' + match[1].replace(/[?!.]+$/,'')
      .replace(/\bafter (?=\d{1,2}(?::\d{2})?\s*(?:am|pm)\b)/i,'not before ');
  }

  // Live's captioner can punctuate a spoken duration as a clock time
  // after a pause. Use the model's audio interpretation only to corroborate
  // the same number and unit. Keep all other captioned constraints intact.
  const ambiguousDuration = /\s+(?:for|four|4)[.,]?\s+(\d{1,2}):(00|30)\b(?!\s*[ap]\.?m\b)/i;
  function reconcileLive(text, interpretation, catalog = []) {
    if (!optionRequest(text)) return text;
    const match = text.match(ambiguousDuration);
    if (!match) return text;
    const hours = Number(match[1]) + Number(match[2])/60;
    const interpreted = normalizeIntake(interpretation).match(/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)\b/ig) || [];
    const knownNumberedDevice = catalog.some(d => /\b(?:four|4)$/i.test(d) && text.toLowerCase().includes(d.toLowerCase()));
    if (!knownNumberedDevice && hours>0 && hours<=10 && interpreted.length===1 && parseFloat(interpreted[0])===hours)
      return text.replace(ambiguousDuration,' for '+hours+(hours===1?' hour':' hours'));
    return text;
  }

  function followUpIntent(text) {
    const q = text.toLowerCase().trim().replace(/^hi labpal[,\s]+/,'').replace(/[.?!]+$/, '').replace(/\s+/g,' ');
    if (/^(?:what(?:'s|’s| has)? changed(?: while i was away| since i left| in my schedule)?|any (?:updates|changes)(?: to my schedule)?|catch me up)$/.test(q)) return 'recap';
    if (/^(?:why|(?:can you )?explain why)\b/.test(q) && /\b(?:mov(?:e|ed)|rescheduled?|shift(?:ed)?|changed?)\b/.test(q)) return 'why';
    if (/^(?:that(?:'s|’s| is) too early[.,]? )?(?:i (?:can only|can) (?:come|start|make it) |only |how about |what about )?after lunch(?: instead)?$/.test(q)) return 'lunch';
    if (/\b(?:not|don't|never|cancel|before|after|tomorrow|at|by|hours?|minutes?|monday|tuesday|wednesday|thursday|friday)\b/.test(q)) return null;
    const multi = q.match(/^(?:(?:can|could|would) you |please )?(?:(?:show|give|find|suggest|offer|list)(?: me)? |what |are there )?(?:some |any |the |three |3 )?(?:(earlier|later|other|alternative|available|free) )?(?:time )?(?:options|slots|times|alternatives)(?: are available| do i have)?(?: for (?:my |the )?[\w -]+)?(?: please)?$/);
    if (multi || /^(?:还有哪些时间|其他时间|推荐时间|看看其他时间)[？。]?$/.test(q))
      return ['earlier','later'].includes(multi?.[1]) ? multi[1]+'Options' : 'options';
    if (/^(?:(?:can|could|would) you |please |is there )?(?:find |get |move |make |try |suggest )?(?:me |it |my booking |my appointment |(?:m\d+_|[a-z])\d+ )?(?:an? |something |any |a bit )?(?:earlier|later)(?: (?:slot|time|one))?(?: for (?:my |the )?[\w -]+)?(?: please)?$/.test(q)) return /\bearlier\b/.test(q) ? 'earlier' : 'later';
    return null;
  }

  class AuraAgent {
    constructor(profile) {
      this.profile = clone(profile);
      this.baseCredits = this.profile.credits ?? 10;
      // A cancelled ID may still appear in the member's chat history.
      this.issuedIds = new Set(this.profile.tasks.map(task => task.id));
      this.state = 'Idle';
      this.pendingProposal = null;
      this.scheduleContext = null;
      this.explanations = {};
    }

    get id() { return this.profile.id; }

    getDirectoryCard() {
      const theme = clone(this.profile.theme || { accent: '#2dd4bf', secondary: '#38bdf8', initials: initialsOf(this.profile.name) });
      theme.initials = initialsOf(this.profile.name, theme.initials);
      return {
        id: this.profile.id,
        name: this.profile.name,
        role: this.profile.role,
        labName: this.profile.labName || '',
        credits: this.profile.credits,
        theme,
        taskCount: this.profile.tasks.length
      };
    }

    getPrivateState() {
      return {
        profile: clone(this.profile),
        state: this.state,
        awaitingDetails: !!this.scheduleContext,
        canSuggest: canSuggest(this.scheduleContext),
        pendingProposal: clone(this.pendingProposal),
        explanations: clone(this.explanations)
      };
    }

    sharePacket() {
      const pkt = sharePacket(this.profile);
      pkt.credits = this.baseCredits;
      return pkt;
    }

    _moveFits(t, next, slots, lab) {
      if (!t || !Number.isInteger(next) || (t.deadline != null && next + t.duration > t.deadline)) return false;
      const errors = E.audit(lab,{...slots,[t.id]:next});
      return !errors.some(e => e.startsWith(t.id + ' ') || e.startsWith(t.id + ':') ||
        this.profile.tasks.some(other => other.deps.includes(t.id) && e === other.id + ': prerequisite unfinished'));
    }

    // Use a private copy so testing a new run cannot consume an ID, register
    // equipment or alter any agent's plan.
    _slotSearch(item, slots, catalog) {
      let agent = this, task;
      if (item.kind === 'add_task') {
        agent = new AuraAgent(this.profile);
        agent.issuedIds = new Set(this.issuedIds);
        const added = agent._applyItem(item, agent.profile.tasks.at(-1)?.id, catalog);
        task = agent.profile.tasks.find(t => t.id === added.newTaskId);
      } else task = this._findTargetTask(item);
      const lab = labFromPackets([agent.sharePacket()], upcomingMondayIso(), this.occupied || []);
      const fits = slot => (!item.relativeMove || slots[item.task] === item.original)
        && agent._moveFits(task,slot,slots,lab);
      return {task,fits};
    }

    _timeOptions(item, slots, catalog, intent, anchor, chooseFirst = false, exact = null) {
      const {task:t,fits} = this._slotSearch(item, slots, catalog);
      const base = item.day * E.perDay;
      const earliest = Math.max(base, t.ready ?? 0, item.afterLunch ? base+10 : 0);
      const end = Math.min(base + E.perDay, t.deadline ?? E.horizon);
      const available = [];
      for (let n = earliest; n+t.duration <= end; n++) {
        if (exact != null && n !== exact) continue;
        if (intent === 'earlier' && n >= anchor || intent === 'later' && n <= anchor) continue;
        if (n === item.original && intent !== 'lunch' || !fits(n)) continue;
        available.push(n);
      }
      if (!available.length && exact != null) return {intent:'ask',items:[],source:'local',
        readback:'That time is unavailable or outside your limits. Your draft is unchanged. Would you like other time options?'};
      if (!available.length) return {intent:'ask',items:[],source:'local',readback:
        'No ' + (intent === 'lunch' ? 'after-lunch' : intent === 'options' ? 'available' : intent) + ' slot fits on ' + DAY_NAMES[item.day] +
        ' within your limits and current availability.' + (this.pendingProposal ? ' Your previous draft is still open.' : '') + ' Your calendar is unchanged.'};
      if (intent === 'earlier') available.reverse();
      // Spread open-ended choices across the day. Directional requests keep
      // the nearest valid recommendation first.
      const options = intent==='options' && available.length>3
        ? [available[0],available[Math.floor(available.length/2)],available.at(-1)] : available.slice(0,3);
      const details = [t.device + (item.task ? ' ('+t.id+') · '+formatSlot(item.original,t.duration) : ''),
        item.title && item.title !== t.device && item.title !== t.device+' session' ? item.title : '', item.hours ? item.hours+'h' : '',
        item.afterLunch || t.ready != null ? 'earliest start '+formatSlot(earliest) : '',
        t.deadline != null ? 'finish by '+DAY_NAMES[Math.floor((t.deadline-1)/20)]+' '+E.at((t.deadline-1)%20+1) : '',
        t.deps.length ? 'after '+t.deps.join(', ') : ''].filter(Boolean).join(' · ');
      return this._optionDraft(item,{options,details,duration:t.duration},chooseFirst ? 0 : null,true);
    }

    _optionDraft(item, {options,details,duration}, selected, listAll = false) {
      const next = {...item};
      if (selected !== null) next.from = E.at(options[selected]%E.perDay);
      else delete next.from;
      const when = d => ['Monday','Tuesday','Wednesday','Thursday','Friday'][d%5] + (d>=5?' next week':'');
      const day = when(item.day);
      const requestText = item.task ? 'Move '+item.task+' to '+day+(next.from?' at '+next.from:'') :
        'I need the '+item.device+(item.title?' for the '+item.title:'')+' for '+item.hours+' hours on '+day+(next.from?' at '+next.from:'')+
        (item.ready!=null?'. Samples ready '+when(Math.floor(item.ready/20))+' at '+E.at(item.ready%20):'')+
        (item.by?'. Finish by '+when(item.by.day)+' at '+item.by.time:'')+
        (item.deps||[]).map(id=>'. After '+id).join('');
      const prompt = selected === null ? 'Choose a time for ' + details + '.'
        : 'Draft: ' + details + ' → ' + formatSlot(options[selected],duration) + '. Confirm to coordinate?';
      const list = options.map((n,i) => (i+1)+'. '+formatSlot(n,duration)).join('\n');
      return {intent:next.kind, requestText, items:[next], source:'local', readback:listAll ? prompt+'\n'+list : prompt,
        choices:{options,selected,duration,details,prompt}};
    }

    // Only a complete correction to one unconfirmed booking may replace it.
    // Reuse the option search to check the revised draft against the live calendar.
    _reviseTime(text, slots, catalog) {
      const draft = this.pendingProposal;
      if (draft?.items.length !== 1 || draft.items[0].kind !== 'add_task') return null;
      const item = clone(draft.items[0]);
      const q = normalizeIntake(intake.spokenRequest(text))
        .replace(/[,.!? ]+(?:can|could|would) you (?:please )?(?:change|update|adjust|move|revise|reschedule) (?:it|that|this|the draft)(?: please)?[.!? ]*$/i,'')
        .replace(/^(?:(?:oh|actually|wait|let['’]s|sorry|please|can you|could you|i meant?|make (?:that|it))[,!.? ]+)+/i,'')
        .replace(/(?: instead| please|[.!?])+$/gi,'');
      const day = q.match(/^(?:not (\w+day)[, ]+(?:but )?)?(?:on )?((?:Monday|Tuesday|Wednesday|Thursday|Friday)(?: next week| this week)?)(?: at (.+))?$/i);
      const length = q.match(/^(?:for )?(\d+(?:\.\d+)?)\s*(?:hours?|hrs?)(?: (later|earlier))?$/i);
      const clock = (day?.[3] || q).match(/^(?:at )?(\d{1,2})(?::(00|30))?\s*(am|pm)?$/i);
      const ask = readback => ({intent:'ask',items:[],source:'local',readback});
      const invalid = () => ask('Please check the day, time and duration. Your current draft is unchanged.');
      let offset = item.from == null ? null : parseHalfHour(item.from);
      if (day) {
        if (day[1] && intake.windows(day[1])[0]?.day !== item.day%5 || day[3] && !clock) return invalid();
        item.day = intake.windows(day[2])[0].day + (item.day>=5 && !/week/i.test(day[2]) ? 5 : 0);
      }
      if (clock) {
        if (!day && draft.choices && slotChoice(text,draft.choices.options) !== null &&
            !(draft.choices.selected !== null && /\bmake (?:that|it)\b/i.test(text))) return null;
        if (!clock[2] && !clock[3]) return day ? invalid() : null;
        const w = intake.windows('Monday at '+clock[0].replace(/^at /i,''))[0];
        if (w.invalid || !w.description) return invalid();
        offset = (w.start-8)*2;
      } else if (length) {
        const n = Number(length[1]);
        if (!Number.isInteger(n*2) || n<=0 || n>10) return invalid();
        if (!length[2]) item.hours = n;
        else if (offset == null) return ask('Which start time should I shift? Please choose an option first.');
        else offset += n * (/later/i.test(length[2]) ? 2 : -2);
      } else if (!day) {
        const bounds = intake.limits(q,{},[{day:item.day}]);
        if (bounds.clarify) return ask(bounds.clarify);
        const {ready,deadline,deps} = bounds.values;
        if (bounds.text || ready == null && deadline == null && !deps) return null;
        if (ready != null) item.ready = Math.max(item.ready ?? 0,ready);
        if (deadline != null && (!item.by || deadline <= item.by.day*20+parseHalfHour(item.by.time))) {
          if (deadline<=0) return invalid();
          item.by = {day:Math.floor((deadline-1)/20),time:E.at((deadline-1)%20+1)};
          item.hard = true;
        }
        if (deps) item.deps = [...new Set([...(item.deps||[]),...deps])];
        // Keep a later preference. For a delayed sample, propose the first feasible
        // start on the draft day and require a new confirmation.
        if (ready != null && offset != null && /\b(?:samples?|specimens?|materials?)\b/i.test(q)) {
          const preferred = item.day * E.perDay + offset;
          if (preferred < item.ready)
            return this._timeOptions(item,slots,catalog,'options',undefined,true);
        } else offset = null;
      }
      if (offset != null && (offset<0 || offset+item.hours*2>E.perDay)) return invalid();
      return this._timeOptions(item,slots,catalog,'options',undefined,offset!=null,
        offset==null ? null : item.day*E.perDay+offset);
    }

    _openTimes(plan, slots, catalog) {
      const {device,periods,hours,purpose,limits={}} = plan;
      const day = periods.find(w=>!w.excluded).day;
      const item = {kind:'add_task',device,day,hours,title:purpose,ready:limits.ready,deps:limits.deps};
      if (limits.deadline != null) {
        item.by = {day:Math.floor((limits.deadline-1)/20),time:E.at((limits.deadline-1)%20+1)};
        item.hard = true;
      }
      return this._timeOptions(item,slots,catalog,'options');
    }

    _followUp(intent, text, slots, catalog) {
      const reply = readback => ({intent:'ask',source:'local',items:[],readback});
      const tasks = this.profile.tasks;
      if (intent === 'recap') {
        const report = this.profile.chat.findLast(m => m.kind === 'report' && !/^Your (?:booking )?times are unchanged/.test(m.text));
        return reply(report ? 'Your latest schedule update:\n' + report.text : 'No schedule updates yet.');
      }
      const draft = this.pendingProposal;
      const multi = /options$/i.test(intent);
      if (multi && intent !== 'options') intent = intent.replace('Options','');
      if (multi && draft?.items.length === 1 && draft.items[0].kind === 'add_task') {
        const item = draft.items[0];
        if (/\bfor\b/i.test(text) && !text.toLowerCase().includes(item.device.toLowerCase()))
          return reply('Please finish your current request first. I kept it unchanged.');
        if (!item.from && intent !== 'options') return reply('Choose a starting time first.');
        return this._timeOptions(item,slots,catalog,intent,item.day*E.perDay+parseHalfHour(item.from,0));
      }
      if (multi && !draft && this.scheduleContext) {
        if (intent !== 'options' || !canSuggest(this.scheduleContext)) return reply(this.scheduleContext.prompt);
        return this._openTimes(this.scheduleContext,slots,catalog);
      }
      if (!tasks.length) return reply('You have no confirmed bookings yet.');
      const prior = draft?.items.length === 1 && draft.items[0].relativeMove ? draft.items[0] : null;
      const ids = text.toLowerCase().match(/\b(?:m\d+_|[a-z])\d+\b/g) || [];
      const resource = text.toLowerCase().match(/\bfor (?:my |the )?(.+?)(?: please)?[.!?]*$/)?.[1];
      const mentioned = intake.namedDevices(text,tasks.map(t=>t.device));
      const named = tasks.filter(t => resource ? t.device.toLowerCase() === resource : mentioned.includes(t.device));
      const focus = prior?.task || this.followUpTask;
      const choices = ids.length ? tasks.filter(t => ids.includes(t.id.toLowerCase()))
        : resource || named.length ? named : focus ? tasks.filter(t => t.id === focus) : tasks;
      if (choices.length !== 1 || ids.length > 1) {
        this.chooseFor = intent;
        return reply('Which booking? Reply with one ID:\n' + tasks.map(t => t.id + ' · ' + t.device + ' · ' + formatSlot(slots[t.id],t.duration)).join('\n'));
      }
      const t = choices[0], start = slots[t.id], label = t.device + ' (' + t.id + ')';
      this.chooseFor = null;
      this.followUpTask = t.id;
      if (intent === 'why') {
        const row = this.lastPlan?.get(t.id);
        return reply(label + ': ' + (row?.issue ? formatSlot(start,t.duration) + '. ' + row.issue
          : row?.movement || (formatSlot(start,t.duration) + '. I have no recorded move for this booking.')));
      }
      if ((draft && (!prior || prior.task !== t.id)) || this.scheduleContext?.prompt)
        return reply('Please finish your current request first. I kept it unchanged.');
      if (start == null) return reply(label + ' is unscheduled. Please specify a new day and time.');
      const day = Math.floor(start / E.perDay);
      const anchor = prior?.from ? prior.day * E.perDay + parseHalfHour(prior.from) : start;
      if (prior && prior.original !== start) return reply('Your booking changed. Discard the old draft and ask again.');
      const item = {kind:'object',task:t.id,day,relativeMove:true,original:start,afterLunch:intent==='lunch' || !!prior?.afterLunch};
      return this._timeOptions(item,slots,catalog,intent,anchor,!multi);
    }

    _availability([,name,period],catalog,slots,labStart,today) {
      const device = canonicalizeDevice(name,catalog);
      const relative = intake.resolveTomorrow(normalizeIntake(intake.spokenRequest(period)),labStart,today);
      if (relative.clarify) return relative.clarify;
      const text = relative.text;
      const dates = intake.windows(text);
      const range = intake.clockRange(text);
      const hours = text.match(/\bfor (\d+(?:\.\d+)?) (?:hours?|hrs?)\b/i);
      if (range && hours && range.hours !== +hours[1]) return 'The time range and duration differ. Which should I check?';
      const at = detectHours(text);
      if (dates.length!==1 || dates[0].excluded || !at.from || !range && !hours ||
          /\b(?:or|except|before|after|not)\b/i.test(text))
        return 'Which weekday, exact start time and duration should I check for '+device+'?';
      const offset=parseHalfHour(at.from), duration=(range?.hours ?? +hours[1])*2;
      if (!Number.isInteger(duration) || duration<1 || offset+duration>E.perDay)
        return 'Please use half-hour steps between 08:00 and 18:00.';
      const start=dates[0].day*E.perDay+offset;
      const overlaps=(dev,s,end)=>dev===device && s<start+duration && start<end;
      const blocked = this.occupied?.some(o=>overlaps(o.device,o.start,o.end)) ||
        this.profile.tasks.some(t=>overlaps(t.device,slots[t.id],slots[t.id]+t.duration));
      return device+' · '+formatSlot(start,duration)+(blocked
        ? ' is unavailable on the team calendar.'
        : ' has no booking or downtime on the team calendar. No time has been reserved.');
    }

    // Handle the same conversational turn in the static app and Node server.
    // Introductions belong to this member. Only confirmed drafts change bookings.
    async consult(text, slots, catalog, parse, revisionOf, continuationOf, labStart = upcomingMondayIso(), today) {
      text = intake.normalizeAddress(text);
      if (!revisionOf && intake.isGreeting(text)) {
        const next = this.scheduleContext?.prompt || (this.pendingProposal
          ? 'Your draft is still ready to review.' : 'What would you like to schedule?');
        const greeting = {intent:'chat', items:[], source:'local', readback:"Hi! I'm LabPal. " + next};
        return {consultation:this.receiveConsultation(greeting, text, null, continuationOf), parsedSource:'local'};
      }
      const availability = intake.availabilityQuestion(text);
      const guard = intake.schedulingGuard(text) || (availability && this._availability(availability,catalog,slots,labStart,today));
      if (guard) {
        const parsed = {intent:'ask',source:'local',items:[],readback:guard};
        return {consultation:this.receiveConsultation(parsed,text,revisionOf,continuationOf),parsedSource:'local'};
      }
      const cleaned = intake.cleanSpeech(text);
      const intro = !revisionOf && intake.introduction(cleaned.replace(/^(?:Hi LabPal[,!. ]+)?(?:I['’]m|[Tt]his is) ([A-Z][a-z]+)(?:[,.] | and )(?=(?:I need|[Cc]an |[Cc]ould |I want|[Ss]how )\b)/,'My name is $1. '));
      const requestOptions = !revisionOf && optionRequest(intro?.rest || cleaned);
      const change = !revisionOf && this._reviseTime(text,slots,catalog);
      if (change) {
        if (continuationOf) this.checkDraft(continuationOf);
        return {consultation:this.receiveConsultation(change,text,this.pendingProposal.id),parsedSource:'local'};
      }
      const follow = followUpIntent(text) || (this.chooseFor && /^(?:m\d+_|[a-z])\d+[.!]?$/i.test(text.trim()) && this.chooseFor);
      const draft = this.pendingProposal;
      const selection = !revisionOf && !follow && (draft?.choices || !this.scheduleContext) ? slotChoice(text,draft?.choices?.options) : null;
      if (selection !== null) {
        if (continuationOf) this.checkDraft(continuationOf);
        const choices = draft?.choices;
        const reply = readback => ({intent:'ask',items:[],source:'local',readback});
        let parsed;
        if (!choices) parsed = reply(draft ? 'Use Confirm & coordinate to apply your draft, or ask for time options.' : 'Ask for time options for a booking first.');
        else if (selection < 0) parsed = reply('Please choose one of the listed times by number or start time. Only Confirm & coordinate applies a draft.');
        else if (!this._slotSearch(draft.items[0],slots,catalog).fits(choices.options[selection]))
          parsed = reply('The calendar changed. Ask for new options before confirming.');
        else parsed = this._optionDraft(draft.items[0],choices,selection);
        return {consultation:this.receiveConsultation(parsed,text,draft?.id),parsedSource:'local'};
      }
      if (follow) {
        if (revisionOf || continuationOf) this.checkDraft(revisionOf || continuationOf);
        const parsed = this._followUp(follow,text,slots,catalog);
        if (parsed.choices) this.scheduleContext = null;
        // A correction replaces only a relative move for the same booking.
        return {consultation:this.receiveConsultation(parsed,text,revisionOf || continuationOf), parsedSource:'local'};
      }
      this.chooseFor = null;
      this.followUpTask = null;
      const simple = intro && (!intro.rest || /^(?:I|my|what|when|can|could|show|tell|please|how|book|schedule|need|here|let|want|Monday|Tuesday|Wednesday|Thursday|Friday)\b/i.test(intro.rest));
      const body = requestOptions || (simple ? intro.rest : text);
      let previous = revisionOf ? null : this.scheduleContext;
      let requestText = normalizeIntake(/\b(?:move|cancel|repeat|reschedule|change|delete)\b/i.test(body) ? intake.cleanSpeech(body) : intake.spokenRequest(body));
      if (previous) requestText = requestText.replace(/^(?:actually|sorry|make it)[, ]+(\w+day(?: next week)?)(?: instead)?[.!]?$/i,'$1');
      if (canSuggest(previous) && /^(?:at )?(?:[89]|1[0-7]|eight|nine|ten|eleven|twelve)[.!]?$/i.test(requestText)) {
        const hour = requestText.replace(/^at /i,'').replace(/[.!]$/,'').toLowerCase();
        requestText = (Number(hour) || 8 + ['eight','nine','ten','eleven','twelve'].indexOf(hour)) + ':00';
      }
      const dayReply = (previous?.retryDay || previous?.undated) && requestText.match(/^(?:on )?(Monday|Tuesday|Wednesday|Thursday|Friday)( next week)?[.!]?$/i);
      if (dayReply && previous.undated) requestText = previous.undated.replace(/[.!?]+$/,'') + ' on ' + dayReply[1] + (dayReply[2] || '');
      else if (dayReply) requestText = previous.retryDay.replace(/\btomorrow\b/gi, dayReply[1]) + (dayReply[2] || '');
      const relative = intake.resolveTomorrow(requestText, labStart, today);
      const normalized = relative.text ?? requestText;
      if (previous?.limits && /\b(?:book|reserve|use|need) (?:the |a |an )?[a-z]/i.test(normalized) && intake.windows(normalized).length)
        previous = null;
      const outage = !relative.clarify && outageRequest(normalized,catalog,previous?.outage);
      if (previous?.outage) previous = null;
      if (outage) {
        const consultation = this.receiveConsultation(outage,text,revisionOf,continuationOf || (!revisionOf && draft?.id));
        if (!revisionOf && !draft)
          this.scheduleContext = outage.details ? {periods:[],outage:outage.details,prompt:outage.readback} : null;
        return {consultation,parsedSource:'local'};
      }
      const first = memberLabel(simple ? intro.name : this.profile.name);
      const booking = previous || /\b(book|reserve|need|using|use|hours?|hrs?|planning|experiment)\b/i.test(normalized);
      const edit = /\b(move|cancel|repeat|reschedule|change|delete)\b/i.test(normalized);
      const constraints = booking && !edit && !relative.clarify ? intake.limits(normalized, previous?.limits, previous?.periods) : {text:normalized,values:{}};
      const core = constraints.text;
      let parsed;
      if (requestOptions && ambiguousDuration.test(body))
        parsed = {clarify:'I heard a number that could be a time or a duration. Please repeat the equipment, the duration in hours and the day.'};
      else if (relative.clarify) parsed = {clarify:relative.clarify,
        context:relative.retryDay && booking && !edit ? {periods:[], retryDay:requestText} : null};
      else if (constraints.clarify) parsed = {clarify:constraints.clarify,
        context:constraints.undated ? {periods:[],undated:constraints.undated} : null};
      else if (!core && previous && Object.keys(constraints.values).length)
        parsed = {context:{...previous}, clarify:'I have your time limits. What start time works, or should I show options?'};
      else if (simple && !body) {
        parsed = { intent:'chat', items:[], readback:'I’ll call you ' + intro.name + '. ' +
          (previous?.prompt || (this.pendingProposal ? 'Your draft is still ready to review.' : 'What would you like to schedule?')) };
      } else {
        parsed = intake.planningHelp(core) || intake.intervals(core,catalog,canonicalizeDevice) ||
          intake.schedule(core, previous, catalog, canonicalizeDevice, constraints.values);
        if (!parsed && /\b(?:my schedule|my timetable)\b/i.test(body) &&
            !/\b(?:need|use|using|book|reserve|busy|meeting|class|cancel|move|repeat|why|change|deadline|add|block|reschedule|remove|delete)\b/i.test(body)) {
          const requested = intake.windows(normalized);
          if (requested.length !== 1 || simple) {
            const entries = this.profile.tasks.map(t => ({slot:slots[t.id], text:t.device + ' ' + formatSlot(slots[t.id], t.duration)}));
            for (const u of this.profile.unavailable) entries.push({slot:u.day * 20 + u.start, text:'Busy ' + formatSlot(u.day * 20 + u.start, u.end - u.start)});
            const lines = entries.filter(e => !requested.length || requested.some(w => !w.excluded && w.day === Math.floor(e.slot / 20)))
              .sort((a,b) => (a.slot ?? Infinity) - (b.slot ?? Infinity)).map(e => e.text);
            parsed = {intent:'ask', items:[], readback: lines.length ? 'Your schedule: ' + lines.join('; ') + '.'
              : 'Nothing is scheduled' + (requested.length ? ' on those days' : ' yet') + '. Which equipment, days and session lengths would you like?'};
          }
        }
        if (!parsed && requestOptions) parsed = {clarify:'Which equipment, day and duration should I check? Leave the start time open.'};
        if (!parsed) {
          const request = /\b(?:I (?:need|have|want to (?:use|book))|book|reserve|busy|unavailable)\b/i.test(body)
            ? core.replace(/\bmy (?:schedule|timetable)\b/gi, 'my plan') : core;
          parsed = await parse(request);
        }
      }
      if (revisionOf || continuationOf) this.checkDraft(revisionOf || continuationOf);
      if (Object.keys(constraints.values).length) {
        if (parsed.context) parsed.context.limits = constraints.values;
        const requests = parsed.items?.filter(item => item.kind === 'add_task') || [];
        if (!parsed.clarify && requests.length !== 1) {
          parsed = {clarify:'Please specify one booking with its equipment, start, duration and time limits.'};
        } else if (requests.length === 1) {
          const item = requests[0];
          const {ready,deadline,deps} = constraints.values;
          const notes = [];
          if (ready != null) {
            item.ready = ready;
            notes.push('earliest start ' + formatSlot(ready));
          }
          if (deadline != null) {
            item.by = {day:Math.floor((deadline-1)/20),time:E.at((deadline-1)%20+1)};
            item.hard = true;
            notes.push('finish by ' + DAY_NAMES[item.by.day] + ' ' + item.by.time);
          }
          if (deps?.length) {item.deps = deps;notes.push('after ' + deps.join(', '));}
          const desc = notes.join(' · ');
          parsed.readback = (parsed.readback || 'Review request.').replace(/\s*Confirm.*$/i,'') + ' Required: ' + desc + '. Confirm to apply?';
          if (previous?.limits) {
            const phrases = [];
            const days = ['Monday','Tuesday','Wednesday','Thursday','Friday'];
            const stamp = (d,t) => days[d%5] + (d>=5?' next week':'') + ' at ' + t;
            if (ready != null) phrases.push('Samples ready '+stamp(Math.floor(ready/20),E.at(ready%20)));
            if (deadline != null) phrases.push('Finish by '+stamp(item.by.day,item.by.time));
            if (deps) phrases.push(...deps.map(id=>'After '+id));
            parsed.requestText = [parsed.requestText || core,...phrases].join('. ');
          } else parsed.requestText = dayReply || /\btomorrow\b/i.test(body) ? normalized : text;
          // A preferred start can move during negotiation, but never ask the
          // member to confirm a time that already violates their own limits.
          const start = item.day * E.perDay + parseHalfHour(item.from);
          const tooEarly = ready != null && start < ready;
          const tooLate = deadline != null && start + item.hours * 2 > deadline;
          if (tooEarly || tooLate) {
            const day = ['Monday','Tuesday','Wednesday','Thursday','Friday'][item.day % 5] + (item.day >= 5 ? ' next week' : '');
            const fits = Array.from({length:E.days}, (_,d) => d * E.perDay).some(s =>
              Math.max(s, ready ?? 0) + item.hours * 2 <= Math.min(s + E.perDay, deadline ?? E.horizon));
            parsed = fits ? {
              clarify:'That time conflicts with your limits: ' + desc + '. What start time would work for ' + item.device + '?',
              context:{periods:intake.windows(day), week:item.day >= 5 ? 'next week' : '',
                device:item.device, hours:item.hours, limits:constraints.values}
            } : {clarify:'This session cannot fit within those limits. Please revise the duration or time limits.'};
          }
        }
      }
      if (requestOptions && !draft && canSuggest(parsed.context)) parsed = this._openTimes(parsed.context,slots,catalog);
      const prompt = parsed.clarify;
      if (!/^Member \d+$/i.test(first) && ((simple && body) || parsed.context !== undefined || parsed.requestText)) {
        const field = parsed.clarify ? 'clarify' : 'readback';
        if (parsed[field]) parsed[field] = first + ', ' + parsed[field].replace(/^Your |^Nothing |^Please |^Choose |^Which |^How |^What |^To plan |^Draft:/, word =>
          word === 'Draft:' ? 'here’s the draft:' : word.toLowerCase());
      }
      const consultation = this.receiveConsultation(parsed, text, revisionOf,
        continuationOf || (!revisionOf && draft?.choices ? draft.id : undefined));
      if (simple) {
        this.profile.name = intro.name;
        if (this.profile.theme) this.profile.theme.initials = initialsOf(intro.name);
      }
      if (!revisionOf && body && !(draft?.choices && !consultation.proposal)) {
        if (parsed.planningWeek !== undefined) {
          // Asking for instructions must not overwrite a draft or partial answers.
          if (!this.pendingProposal && !previous?.periods.length) {
            this.scheduleContext = { periods:[], week:parsed.planningWeek || previous?.week, prompt:parsed.readback };
          }
        } else this.scheduleContext = parsed.context ? {...parsed.context, prompt} : null;
      }
      return { consultation, parsedSource:parsed.source };
    }

    receiveConsultation(parsed, userUtterance, revisionOf, continuationOf) {
      const previous = continuationOf ? this.pendingProposal : null;
      const expected = revisionOf || continuationOf;
      if (expected && expected !== this.pendingProposal?.id) {
        throw Error('This draft has changed. Review the current request.');
      }
      const nowTs = Date.now();
      if (userUtterance && String(userUtterance).trim()) {
        this.profile.chat.push({ role: 'user', text: String(userUtterance).trim(), ts: nowTs });
      }
      const intent = parsed.intent || 'chat';
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      if (items.some(item => !item || typeof item.kind !== 'string')) throw Error('Incomplete draft. Please try again.');
      const boundary = item => item.by && item.by.day*20 + parseHalfHour(item.by.time);
      const invalidLimits = items.some(item => item.kind === 'add_task' && (
        (item.ready != null && (!Number.isInteger(item.ready) || item.ready < 0 || item.ready >= E.horizon)) ||
        (item.by && (!Number.isInteger(item.by.day) || item.by.day < 0 || item.by.day >= E.days || !/^(?:0[89]|1[0-7]):(?:00|30)$|^18:00$/.test(item.by.time))) ||
        (item.deps && (!Array.isArray(item.deps) || item.deps.some(id => !this.profile.tasks.some(t=>t.id===id)))) ||
        (item.by && item.hard && !Array.from({length:E.days},(_,d) => d*20).some(s =>
          Math.max(s,item.ready||0) + item.hours*2 <= Math.min(s+20,boundary(item))))
      ));
      const invalidBooking = items.some(item => item.kind==='add_task' &&
        (!item.device || !Number.isInteger(item.day) || item.day<0 || item.day>=E.days || item.hours==null ||
         !(parsed.choices && parsed.choices.selected===null) &&
          (!/^(?:0?[89]|1[0-7]):(?:00|30)$/.test(item.from) || parseHalfHour(item.from)+2*item.hours>E.perDay)));
      const invalidTime = items.some(item => item.kind === 'add_task' && item.hours != null &&
        (!Number.isInteger(item.hours * 2) || item.hours < 0.5 || item.hours > 10));
      const validDay = d => Number.isInteger(d) && d>=0 && d<E.days;
      const validTime = time => /^(?:0?[89]|1[0-7]):(?:00|30)$|^18:00$/.test(time);
      const incompleteBlock = items.some(i=>['outage','unavailable'].includes(i.kind) &&
        (!validDay(i.day) || (i.kind==='outage' && !i.device) || !validTime(i.from ?? i.start) || !validTime(i.to ?? i.end)));
      const invalidRange = items.some(item => ['outage', 'unavailable'].includes(item.kind) &&
        parseHalfHour(item.to ?? item.end, item.kind === 'outage' ? 20 : 8) <= parseHalfHour(item.from ?? item.start, 0));
      const changes = items.filter(item => ['cancel', 'object', 'repeat', 'deadline'].includes(item.kind));
      const invalidChange = changes.some(item=>{
        const task = this._findTargetTask(item);
        if (!task || item.kind==='cancel') return false;
        if (item.kind==='deadline') return !validDay(item.by?.day) || !validTime(item.by.time) ||
          !Array.from({length:E.days},(_,d)=>d*E.perDay).some(s=>
            Math.max(s,task.ready ?? 0)+task.duration<=Math.min(s+E.perDay,boundary(item)));
        if (item.relativeMove && parsed.choices?.selected===null) return false;
        if (!validDay(item.day) || !validTime(item.from)) return true;
        const offset=parseHalfHour(item.from), start=item.day*E.perDay+offset;
        return offset+task.duration>E.perDay || start<(task.ready ?? 0) ||
          (item.kind==='object' && task.deadline!=null && start+task.duration>task.deadline);
      });
      if (invalidChange) {
        parsed = {clarify:'That change would not fit the session, sample readiness or deadline. Please check the weekday and time. Your booking is unchanged.'};
      } else if (invalidLimits) {
        parsed = {clarify:'I cannot fit this run within those limits. Check the prerequisite ID, earliest start, duration and deadline.'};
      } else if (changes.some(item => item.kind === 'cancel' && this.profile.tasks.some(t => t.deps.includes(this._findTargetTask(item)?.id)))) {
        parsed = {clarify:'Another booking depends on this step. Cancel the dependent booking first.'};
      } else if (changes.some(item => !this._findTargetTask(item))) {
        parsed = { clarify: 'Specify one existing task ID from your schedule.' };
      } else if (incompleteBlock) {
        parsed = {clarify:'Please include a weekday and a full time range between 08:00 and 18:00.'};
      } else if (invalidRange) {
        parsed = { clarify: 'End time must be after the start time.' };
      } else if (invalidBooking) {
        parsed = {clarify:'Please specify equipment, weekday, start and duration. The full session must fit between 08:00 and 18:00.'};
      } else if (invalidTime) {
        parsed = { clarify: 'Use half-hour increments between 0.5 and 10 hours per session.' };
      }
      let requestText = String(parsed.requestText || userUtterance || '').trim();
      let readback = parsed.readback || parsed.clarify || 'Tell me what shared equipment, durations, or constraints you have.';
      let draftItems = items;
      let spokenReply;
      // A second spoken turn can add information, but never replace a draft
      // or silently turn a correction into another booking.
      if (previous && !parsed.clarify && items.length && intent !== 'ask' && intent !== 'chat') {
        const all = [...previous.items, ...items];
        const additive = !previous.choices && all.every(item => ['identity','add_task','unavailable'].includes(item.kind));
        const sameKind = items.some(item => previous.items.some(old => old.kind === item.kind));
        const explicit = /^(?:and|also|then|plus|another)\b/i.test(requestText);
        if (!additive || (sameKind && !explicit) || all.filter(item => item.kind === 'identity').length > 1) {
          parsed = { clarify: 'I kept your current draft. Use Edit to change it, or confirm or discard it first.' };
        } else {
          const strip = text => text.replace(/^Draft:\s*/i, '').replace(/(^|;\s*)\(\d+\)\s*/g, '$1')
            .replace(/\s*Confirm to apply\?\s*$/i, '').trim();
          draftItems = all;
          spokenReply = 'Added to your draft. ' + strip(readback) + ' Review the full draft before confirming.';
          readback = 'Draft: ' + strip(previous.readback) + ' ' + strip(readback) + ' Confirm to apply?';
          requestText = previous.requestText + (explicit ? ' ' : ' and ') + requestText;
        }
      }

      if (parsed.clarify || !items.length || intent === 'ask' || intent === 'chat') {
        this.state = this.pendingProposal ? 'ReadBack' : 'Idle';
        const reply = parsed.clarify || readback;
        this.profile.chat.push({ role: 'agent', text: reply, ts: nowTs + 1, kind: intent, source: parsed.source || 'llm' });
        return { state: this.state, requiresConfirm: false, reply, proposal: null };
      }

      this.pendingProposal = {
        id: 'prop-' + this.id + '-' + nowTs + '-' + this.profile.chat.length,
        requestText,
        intent,
        items: clone(draftItems),
        ...(parsed.choices ? {choices:clone(parsed.choices)} : {}),
        readback,
        confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.9,
        source: parsed.source || 'llm'
      };
      this.state = 'ReadBack';
      this.profile.chat.push({
        role: 'agent',
        text: readback,
        ts: nowTs + 1,
        kind: 'readback',
        proposalId: this.pendingProposal.id,
        source: parsed.source || 'llm'
      });
      return { state: this.state, requiresConfirm: true, reply: readback, spokenReply, proposal: clone(this.pendingProposal) };
    }

    /* Confirm ReadBack -> update private memory & register newly concluded devices into `sharedCatalog` */
    checkDraft(id) {
      if (!this.pendingProposal || id !== this.pendingProposal.id) {
        throw Error('This draft is no longer current. Review the latest request.');
      }
    }

    confirmProposal(sharedCatalog = []) {
      if (!this.pendingProposal) {
        return { applied: [], state: this.state, outageRequests: [], discoveredDevices: [], labName: '' };
      }
      // Another member or an outage may have changed the calendar since readback.
      const {choices,items} = this.pendingProposal;
      if (choices && choices.selected === null) throw Error('Choose a time before confirming.');
      const move = items.find(i => i.relativeMove);
      if (choices || move) {
        const slots = Object.fromEntries([...(this.lastPlan || [])].map(([id,row]) => [id,row.slot]));
        const item = move || items[0], next = item.day * E.perDay + parseHalfHour(item.from);
        if ((choices && choices.options[choices.selected] !== next) || !this._slotSearch(item,slots,sharedCatalog).fits(next))
          throw Error('The calendar changed. Discard this draft and ask for a new time.');
      }
      const applied = [];
      const outageRequests = [];
      const discoveredDevices = [];
      let concludedLabName = '';
      let lastAddedTaskId = this.profile.tasks.length
        ? this.profile.tasks[this.profile.tasks.length - 1].id
        : null;

      for (const item of this.pendingProposal.items) {
        const res = this._applyItem(item, lastAddedTaskId, [...sharedCatalog, ...discoveredDevices]);
        if (res.newTaskId) lastAddedTaskId = res.newTaskId;
        if (res.device && !sharedCatalog.includes(res.device) && !discoveredDevices.includes(res.device)) {
          discoveredDevices.push(res.device);
        }
        if (res.labName) concludedLabName = res.labName;
        if (res.summary) applied.push(res.summary);
        if (res.outage) outageRequests.push(res.outage);
      }
      if (!this.profile.tasks.length && !outageRequests.length) {
        this.profile.chat.push({ role: 'agent', text: applied.join(' ') || 'No changes applied.', ts: Date.now(), kind: 'report' });
      }
      this.pendingProposal = null;
      this.state = 'Negotiating';
      return { applied, state: this.state, outageRequests, discoveredDevices, labName: concludedLabName };
    }

    discardProposal() {
      this.pendingProposal = null;
      this.state = 'Idle';
      const msg = 'No problem — I discarded that draft. Tell me how you want it adjusted.';
      this.profile.chat.push({ role: 'agent', text: msg, ts: Date.now(), kind: 'discard' });
      return { state: this.state, reply: msg };
    }

    _findTargetTask(item) {
      if (item.task) {
        const exact = this.profile.tasks.find(t => t.id.toLowerCase() === String(item.task).toLowerCase());
        return exact || null;
      }
      const field = item.device ? 'device' : item.title ? 'title' : null;
      if (!field) return null;
      const key = String(item[field]).trim().toLowerCase();
      const matches = this.profile.tasks.filter(t => t[field].toLowerCase() === key);
      return matches.length === 1 ? matches[0] : null;
    }

    _applyItem(item, prevTaskId = null, catalog = []) {
      const p = this.profile;
      const day = Number.isInteger(item.day) ? Math.max(0, Math.min(9, item.day)) : 0;

      if (item.kind === 'identity') {
        if (item.name && String(item.name).trim()) {
          p.name = String(item.name).trim();
          p.theme = p.theme || { accent: '#2dd4bf', secondary: '#38bdf8' };
          p.theme.initials = initialsOf(p.name);
        }
        if (item.role && String(item.role).trim()) p.role = String(item.role).trim();
        if (item.lab_name && String(item.lab_name).trim()) p.labName = String(item.lab_name).trim();
        return {
          labName: p.labName,
          summary: `Updated profile identity (${p.name}${p.role ? ` · ${p.role}` : ''})`
        };
      }

      if (item.kind === 'unavailable') {
        const start = parseHalfHour(item.from ?? item.start, 0);
        const end = parseHalfHour(item.to ?? item.end, 8);
        if (end <= start) return { summary: 'No busy time added. Check the time range.' };
        const reason = item.private_reason || 'Personal commitment';
        p.unavailable.push({ day, start, end, reason });
        if (item.private_reason && !p.privateNotes.includes(item.private_reason)) {
          p.privateNotes.push(item.private_reason);
        }
        return { summary: `Blocked ${DAY_NAMES[day]} ${E.at(start)}–${E.at(end)} (reason kept private)` };
      }

      if (item.kind === 'deadline') {
        const t = this._findTargetTask(item);
        if (!t) return { summary: 'No matching task found for deadline' };
        const dDay = Number.isInteger(item.by?.day) ? Math.max(0, Math.min(9, item.by.day)) : day;
        const dSlot = parseHalfHour(item.by?.time ?? item.to ?? item.end, 20);
        t.deadline = dDay * 20 + dSlot;
        t.hard = item.hard !== false;
        if (t.hard) t.flexibility = Math.min(t.flexibility ?? 0.4, 0.25);
        if (item.private_reason && !p.privateNotes.includes(item.private_reason)) {
          p.privateNotes.push(item.private_reason);
        }
        return { summary: `Set ${t.hard ? 'hard' : 'target'} deadline on ${t.id} (${t.title}) by ${DAY_NAMES[dDay]} ${E.at(dSlot)}` };
      }

      if (item.kind === 'preference') {
        if (item.noBefore !== undefined && item.noBefore !== null) p.preferences.noBefore = parseHalfHour(item.noBefore, 4);
        if (item.finishBy !== undefined && item.finishBy !== null) p.preferences.finishBy = parseHalfHour(item.finishBy, 18);
        if (item.private_reason || item.note) p.preferences.note = item.private_reason || item.note;
        if (item.task || item.device) {
          const t = this._findTargetTask(item);
          if (t && item.day !== undefined) {
            t.preferred = day * 20 + parseHalfHour(item.from ?? '09:00', 2);
          }
        }
        return { summary: `Updated personal timing preference (${p.preferences.note})` };
      }

      if (item.kind === 'object') {
        const t = this._findTargetTask(item);
        if (!t) return { summary: 'No matching task found to reschedule' };
        const prefStart = parseHalfHour(item.from ?? '13:00', 10);
        t.preferred = day * 20 + Math.min(20 - t.duration, prefStart);
        if (item.relativeMove) {
          if (item.afterLunch) t.ready = Math.max(t.ready ?? 0, day * E.perDay + 10);
          this.confirmedMove = {task:t.id, afterLunch:item.afterLunch};
        }
        t.flexibility = Math.max(0.15, (t.flexibility ?? 0.5) - 0.25);
        return { summary: `Requested moving ${t.id} (${t.title}) toward ${formatSlot(t.preferred, t.duration)}` };
      }

      if (item.kind === 'add_task' || item.kind === 'repeat') {
        const rawPrefix = p.id.replace('agent_', '');
        const prefix = /^[A-Za-z]/.test(rawPrefix) ? rawPrefix : 'M' + rawPrefix + '_';
        let idx = this.issuedIds.size + 1;
        while (this.issuedIds.has(prefix + idx)) idx++;
        const base = item.kind === 'repeat' ? this._findTargetTask(item) : null;
        if (item.kind === 'repeat' && !base) return { summary: 'No matching task found to repeat' };

        // Conclude device dynamically from LLM/user input — NO hardcoded chemistry fallback!
        const device = canonicalizeDevice(item.device || base?.device || item.title || 'Shared Workstation', catalog) || 'Shared Workstation';
        if (!p.skills.includes(device)) p.skills.push(device);

        const durHours = Number(item.hours) || (base ? base.duration / 2 : 2);
        const duration = Math.max(1, Math.min(20, Math.round(durHours * 2)));
        const prefSlot = day * 20 + Math.min(20 - duration, parseHalfHour(item.from ?? '09:00', 2));

        const explicitDeps = Array.isArray(item.deps)
          ? item.deps.filter(id => p.tasks.some(x => x.id === id))
          : [];
        const autoChainDeps = (!explicitDeps.length && item.seqAfterPrev && prevTaskId && p.tasks.some(x => x.id === prevTaskId))
          ? [prevTaskId]
          : explicitDeps;

        const newTask = {
          id: prefix + idx,
          title: item.title || (base ? `Repeat: ${base.title}` : `${device} session`),
          device,
          duration,
          attendance: item.attendance === 'edges' || base?.attendance === 'edges' ? 'edges' : 'full',
          deps: base ? [base.id] : autoChainDeps,
          ready: item.ready ?? base?.ready,
          preferred: prefSlot,
          flexibility: item.hard ? 0.25 : 0.55,
          hard: !!item.hard
        };
        if (item.by) {
          const dDay = Number.isInteger(item.by.day) ? Math.max(0, Math.min(9, item.by.day)) : Math.min(9, day + 2);
          newTask.deadline = dDay * 20 + parseHalfHour(item.by.time ?? '18:00', 20);
        }
        this.issuedIds.add(newTask.id);
        p.tasks.push(newTask);
        if (item.private_reason && !p.privateNotes.includes(item.private_reason)) p.privateNotes.push(item.private_reason);
        return {
          newTaskId: newTask.id,
          device,
          summary: `Added ${newTask.id} (${newTask.title}, ${duration / 2}h on ${device}${newTask.deps.length ? ` after ${newTask.deps.join(',')}` : ''})`
        };
      }

      if (item.kind === 'cancel') {
        const t = this._findTargetTask(item);
        if (!t) return { summary: 'No matching task found to cancel' };
        p.tasks = p.tasks.filter(x => x.id !== t.id);
        for (const other of p.tasks) other.deps = other.deps.filter(d => d !== t.id);
        return { summary: `Cancelled ${t.id} (${t.title})` };
      }

      if (item.kind === 'outage') {
        const device = canonicalizeDevice(item.device || catalog[0] || 'Shared Equipment', catalog);
        const start = day * 20 + parseHalfHour(item.from ?? item.start, 0);
        const end = day * 20 + parseHalfHour(item.to ?? item.end, 20);
        if (end <= start) return { summary: 'No outage added. Check the time range.' };
        return {
          device,
          summary: `Reported outage on ${device} (${formatSlot(start, end - start)})`,
          outage: { device, start, end }
        };
      }

      return { summary: 'Updated personal profile' };
    }

    /* ---------- Agent-to-Agent Private Evaluation Functions ---------- */
    scoreAssignment(mySlots) {
      let cost = 0;
      const prefs = this.profile.preferences || {};
      for (const t of this.profile.tasks) {
        const s = mySlots[t.id];
        if (s === undefined) return Infinity;
        const end = s + t.duration;
        if (t.deadline !== undefined && end > t.deadline) {
          if (t.hard) return Infinity;
          cost += 45 + (end - t.deadline) * 2;
        }
        const preferred = t.preferred ?? s;
        const stiffness = 1.35 - (t.flexibility ?? 0.5);
        cost += (Math.abs(s - preferred) / 2) * stiffness;
        const tod = s % E.perDay;
        if (prefs.noBefore !== null && prefs.noBefore !== undefined && tod < prefs.noBefore) cost += 5;
        if (prefs.finishBy !== null && prefs.finishBy !== undefined && tod + t.duration > prefs.finishBy) cost += 4;
      }
      return Math.round(cost * 100) / 100;
    }

    planChain(forcedMap = {}, occupiedOutages = []) {
      const packet = this.sharePacket();
      if (!packet.requests.length) return { slots: {}, cost: 0 };
      const devs = collectDevices([packet], occupiedOutages);
      const lab = labFromPackets([packet], upcomingMondayIso(), occupiedOutages, devs);
      for (const [tid, fixedSlot] of Object.entries(forcedMap)) {
        const task = lab.tasks.find(x => x.id === tid);
        if (task) task.fixed = fixedSlot;
      }
      try {
        const preferred = Object.fromEntries(packet.requests.map(r => [r.id, r.preferred]));
        const plan = E.schedule(lab, preferred);
        if (plan.errors.length || Object.keys(plan.reasons).length) return null;
        const cost = this.scoreAssignment(plan.slots);
        if (!Number.isFinite(cost)) return null;
        return { slots: plan.slots, cost };
      } catch {
        return null;
      }
    }

    findAlternatives(taskId, currentMySlots, blockedOutages = []) {
      const target = this.profile.tasks.find(t => t.id === taskId);
      if (!target) return { best: null, candidates: [] };
      const baseCost = this.scoreAssignment(currentMySlots);
      const candidates = [];

      for (let s = 0; s <= E.horizon - target.duration; s++) {
        if ((s % E.perDay) + target.duration > E.perDay) continue;
        if (s < (target.ready || 0)) continue;
        if (target.hard && target.deadline !== undefined && s + target.duration > target.deadline) continue;
        if (blockedOutages.some(o => o.device === target.device && s < o.end && o.start < s + target.duration)) continue;

        const forced = { [taskId]: s };
        for (const t of this.profile.tasks) {
          if (t.id !== taskId && !this._dependsOn(t.id, taskId) && !this._dependsOn(taskId, t.id) && currentMySlots[t.id] !== undefined) {
            const cur = currentMySlots[t.id];
            const hitsBlock = blockedOutages.some(o => o.device === t.device && cur < o.end && o.start < cur + t.duration);
            if (!hitsBlock) forced[t.id] = cur;
          }
        }

        let res = this.planChain(forced, blockedOutages);
        if (!res) res = this.planChain({ [taskId]: s }, blockedOutages);
        if (!res) continue;

        const movedTasks = this.profile.tasks.filter(t => res.slots[t.id] !== currentMySlots[t.id]).map(t => t.id);
        candidates.push({
          slot: s,
          slots: res.slots,
          cost: res.cost,
          deltaCost: Math.max(0, Math.round((res.cost - (Number.isFinite(baseCost) ? baseCost : 0)) * 100) / 100),
          movedCount: movedTasks.length,
          movedTasks
        });
      }

      candidates.sort((a, b) => a.cost - b.cost || a.movedCount - b.movedCount || a.slot - b.slot);
      return { best: candidates[0] || null, candidates: candidates.slice(0, 4), feasibleCount:candidates.length };
    }

    _dependsOn(taskA, taskB, seen = new Set()) {
      if (seen.has(taskA)) return false;
      seen.add(taskA);
      const t = this.profile.tasks.find(x => x.id === taskA);
      if (!t) return false;
      return t.deps.includes(taskB) || t.deps.some(d => this._dependsOn(d, taskB, seen));
    }

    recordOutcome(soloSlots, finalSlots, creditDelta, taskNotes = {}, announceInChat = false, result = {}) {
      this.profile.credits = this.baseCredits + creditDelta;
      this.explanations = {};
      // Compare with this member's last published plan, never another agent's draft.
      const previous = this.lastPlan || new Map();
      const current = new Map();
      const lines = [];
      const own = new Set(this.profile.tasks.map(t => t.id));
      this.occupied = [...(result.outages || []), ...(result.bookings || []).filter(b => !own.has(b.id))];
      const newOutages = result.newOutages || [];
      const overlaps = (o, device, slot, duration) => slot != null && o.device === device && slot < o.end && slot + duration > o.start;
      for (const t of this.profile.tasks) {
        const old = previous.get(t.id);
        const slot = finalSlots[t.id];
        const when = formatSlot(slot, t.duration);
        const clash = result.remainingClashes?.find(c => c.tasks.includes(t.id));
        const invalid = result.auditErrors?.some(e => e.startsWith(t.id + ':') || e.startsWith(t.id + ' '));
        const issue = slot == null ? 'I couldn’t find a slot. Review your timing limits.'
          : clash ? 'This time still overlaps another booking. Review the conflict before using this slot.'
          : result.missedDeadlines?.includes(t.id) ? 'This time misses your deadline. Please review it.'
          : invalid ? 'A scheduling rule is not satisfied. Please review this time.' : '';
        current.set(t.id, {slot, duration:t.duration, device:t.device, issue});
        const changed = !old || old.slot !== slot || old.duration !== t.duration || old.device !== t.device || old.issue !== issue;
        const blocked = old && newOutages.find(o => overlaps(o, old.device, old.slot, old.duration));
        const scene = result.clashScenes?.findLast(sc => sc.yieldTask === t.id && sc.contenders.some(c => c.task === t.id && c.afterStart === slot));
        const peer = scene?.contenders.find(c => c.task === scene.winTask)?.name;
        const occupied = old && old.slot !== slot && result.bookings?.some(b =>
          b.id !== t.id && overlaps(b,old.device,old.slot,old.duration));
        const requested = this.confirmedMove?.task === t.id && slot === t.preferred;
        const reason = blocked ? 'Your previous slot overlaps reported downtime.'
          : requested ? (this.confirmedMove.afterLunch ? 'You confirmed an after-lunch start, no earlier than ' + formatSlot(t.ready) + '.'
            : 'You confirmed this new time.')
          : occupied && old.slot !== t.preferred ? 'Another booking now overlaps your previous time.'
          : scene && peer ? 'I coordinated with ' + peer + '’s agent to avoid a scheduling conflict.'
          : occupied ? 'Another booking now overlaps your previous time.'
          : result.outages?.some(o => overlaps(o,t.device,t.preferred,t.duration)) ? 'Equipment downtime overlaps your preferred time.'
          : taskNotes[t.id]?.startsWith('Won contested') ? 'Your agent kept this time during negotiation.'
          : taskNotes[t.id] || (slot === t.preferred ? 'Scheduled at your preferred time.' : 'Scheduled in an available time slot.');
        this.explanations[t.id] = issue || reason;
        const row = current.get(t.id);
        const before = old ? old.slot : t.preferred;
        row.movement = before != null && slot != null && before !== slot
          ? (old ? 'Moved from ' : 'Requested ') + formatSlot(before,old?.duration ?? t.duration) + ' → ' + when + '. ' + reason
          : old && old.slot === slot ? old.movement : null;
        if (!changed || (!announceInChat && !(old && result.notifyChanges))) continue;
        const from = old ? old.slot : t.preferred;
        let detail;
        if (slot == null) detail = old?.slot != null ? 'No longer scheduled at ' + formatSlot(old.slot,old.duration) + '.' : 'Unscheduled.';
        else if (old && (old.duration !== t.duration || old.device !== t.device)) detail = 'Updated from ' + old.device + ' ' + formatSlot(old.slot,old.duration) + ' to ' + when + '.';
        else if (from != null && from !== slot) detail = (old ? 'Moved from ' : 'Requested ') + formatSlot(from,old?.duration ?? t.duration) + (old ? ' to ' : '; now ') + when + '.';
        else if (old && old.slot == null) detail = 'Now scheduled for ' + when + '.';
        else detail = when + '.';
        if (old?.issue && !issue) detail += ' The scheduling issue is resolved.';
        const explanation = blocked || occupied || (!issue && (scene || taskNotes[t.id] || from !== slot)) ? reason : '';
        lines.push([t.device + ':',detail,explanation,issue].filter(Boolean).join(' '));
      }
      if (lines.length || announceInChat) this.followUpTask = null;
      this.confirmedMove = null;
      this.lastPlan = current;
      this.state = this.pendingProposal ? 'ReadBack' : 'Idle';
      if (announceInChat && current.size) {
        for (const [id, old] of previous) if (!current.has(id)) lines.push('Removed ' + old.device + ' (' + id + ') from your schedule.');
      }
      if (newOutages.length && (lines.length || announceInChat)) {
        if (!lines.length) lines.push('Your bookings are unchanged.');
        lines.unshift('Downtime reported: ' + newOutages.map(o => o.device + ' ' + formatSlot(o.start,o.end-o.start)).join('; ') + '.');
      }
      if (!lines.length && announceInChat && current.size) {
        const review = [...current.values()].some(row => row.issue);
        lines.push(review ? 'Your times are unchanged. Some bookings still need review.' : 'Your booking times are unchanged.');
      }
      if (!lines.length) return '';
      const summary = lines.join('\n');
      this.profile.chat.push({role:'agent', text:summary, ts:Date.now(), kind:'report'});
      return summary;
    }
  }

  function memberLabel(name) {
    return /^Member\s+\d+$/i.test(name) ? name : name.split(' ')[0];
  }

  function scheduleIssues(result) {
    const problems = [
      [result.remainingClashesCount ?? result.remainingClashes?.length, 'unresolved conflicts'],
      [result.auditErrors?.length, 'rule violations'],
      [result.missedDeadlines?.length, 'missed deadlines']
    ];
    return problems.filter(([count]) => count).map(([count, label]) => label + ': ' + count).join(', ');
  }

  // Interpret common English dictation variants without changing the editable transcript.
  function normalizeIntake(message) {
    const digits = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
    return String(message || '').trim()
      .replace(/\bh[\s.-]*p[\s.-]*l[\s.-]*c\b/gi,'HPLC')
      .replace(/\b(?:an?|one|1) hour and (?:a )?half\b/gi,'1.5 hours')
      .replace(/\b(?:half (?:an? )?hour|thirty minutes|30 minutes)\b/gi,'0.5 hours')
      .replace(/\b(?:an? hour|sixty minutes|60 minutes)\b/gi,'1 hour')
      .replace(/\b(?:ninety|90) minutes\b/gi,'1.5 hours')
      .replace(/\b(?:noon|midday)\b/gi,'12:00')
      .replace(/\b(my name is\s+)([a-z])([a-z]+)\b/gi, (_, intro, initial, rest) => intro + initial.toUpperCase() + rest)
      .replace(/\b(my name is\s+[a-z]+)\s+(?=i\s+(?:need|want|have|would)\b)/gi, '$1, ')
      .replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\d+)\s+and a half hours?\b/gi,
        (_, n) => (Number.isNaN(Number(n)) ? digits.indexOf(n.toLowerCase()) : Number(n)) + 0.5 + ' hours')
      .replace(/\b(?:half an hour|half hour|thirty minutes|30 minutes)\b/gi, '0.5 hours')
      .replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?=\s*(?:hours?|hrs?|am|pm|a\.m\.|p\.m\.))/gi,
        n => String(digits.indexOf(n.toLowerCase())))
      .replace(/(\d)\s*([ap])\.m\./gi, '$1 $2m');
  }

  function detectHours(text) {
    const lower = text.toLowerCase();
    const range = intake.clockRange(lower);
    if (range) return range;
    const named = lower.match(/\b(?:at|from|after|by)\s+(\d{1,2})(?::(00|30))?\s*(am|pm)?\b/)
      || lower.match(/\b(\d{1,2})(?::(00|30))?\s*(am|pm)\b/)
      || lower.match(/\b(\d{1,2}):(00|30)\b/);
    if (named) {
      const [,h,min,mer] = named;
      if (mer && (+h<1 || +h>12)) return {clarify:'Please give a valid start time.'};
      const hour = mer ? +h%12+(mer==='pm'?12:0) : +h>=1 && +h<=6 && !h.startsWith('0') ? +h+12 : +h;
      if (hour<8 || hour>=18) return {clarify:'Please choose a start between 08:00 and 17:30.'};
      return {from:String(hour).padStart(2,'0')+':'+(min||'00')};
    }
    if (/morning/.test(lower) && !/afternoon/.test(lower)) return { from: '08:00', to: '12:00' };
    if (/afternoon/.test(lower) && !/morning/.test(lower)) return { from: '13:00', to: '18:00' };
    if (/all day|whole day/.test(lower)) return { from: '08:00', to: '18:00' };
    return {};
  }

  // Downtime affects the entire team. Never infer a default weekday, device
  // or two-hour block from a partial report.
  function outageRequest(text, catalog, previous) {
    // Only a short date/time answer continues an outage. New requests must
    // never inherit a previous instruction to block shared equipment.
    const ask = (readback,details) => ({intent:'ask',source:'local',items:[],readback,details});
    const answer = text.replace(/[.! ]+$/,'').trim().replace(/^(?:yes|actually|sorry|I meant|I mean)[,.! ]+/i,'');
    const timing = /^(?:(?:monday|tuesday|wednesday|thursday|friday|this|next|week|on|from|to|until|at|morning|afternoon|all day|am|pm|for|hours?|hrs?)|[\d:.,!\s–-])+$/i.test(text);
    const corrected = previous?.ambiguous && /^(?:yes|maintenance|downtime|down|(?:it |the (?:machine|instrument) )?(?:(?:is |will be )?(?:down|offline|unavailable|under maintenance|out of (?:service|order)|not working)|(?:cannot|can not|can['’]t) be used))$/i.test(answer);
    if (previous?.ambiguous && /^(?:no|never mind|nevermind|cancel|finished|it is done|it['’]s done|the run is done)$/i.test(answer))
      return ask('Understood. The team calendar is unchanged.');
    const follow = previous && (timing || corrected);
    if (!follow && !intake.outageMention(text)) return null;
    // Normalize only explicit descriptions of unavailability, preserving all
    // other negatives, personal statements and questions for the guard below.
    const unavailable = intake.unusable.test(text);
    const status = text.replace(intake.unusable,'down');
    if (intake.workingStatus.test(text)) return ask('The schedule is unchanged. Are you asking about availability or reporting downtime?');
    if (/^(?:is|was|will|what|why|when|how|which|show|check|are|has|can|could|would|should|did|does)\b|\b(?:not|never|no longer|don['’]t|isn['’]t|cancel|remove|avoid|if|unless|book|reserve|use|might|maybe|possibly)\b|\?/i.test(status)
        || (unavailable && /\b(?:I|we|he|she|they|my|our|samples?|experiment|results?|file|data)\b/i.test(text)))
      return ask('I left the team calendar unchanged. You can check equipment availability for a specific day and time.');
    const known = intake.namedDevices(text,catalog);
    const dates = intake.windows(status.replace(/\bunavailable\b/gi,'down'));
    const device = follow ? previous.device : catalog.length ? known[0] : extractOpenDevice(text,catalog);
    if (!device || known.length>1 || (catalog.length && !catalog.includes(device)))
      return ask('Which instrument needs maintenance? Please give its exact name, weekday and time range.');
    // A completion statement is not a request to reserve the device.
    const done = intake.doneStatus.test(text);
    if (done && !unavailable && /\b(?:maintenance|repair|service) (?:is|was) done\b/i.test(text))
      return ask('The schedule is unchanged. Do you want to report downtime?');
    const ambiguous = follow ? previous.ambiguous && !corrected : done && !unavailable && !intake.outageMention(text.replace(intake.doneStatus,''));
    if (ambiguous && !follow && /\b(?:run|experiment|session|samples?|analysis|task|job|by|finished)\b/i.test(text))
      return ask('I left the calendar unchanged. Are you reporting equipment downtime?');
    const day = dates.length===1 && !dates[0].excluded ? dates[0].day :
      !dates.length && follow ? previous.day : undefined;
    const range = detectHours(text);
    if (range.clarify) return ask(range.clarify,{device,day,ambiguous});
    if (dates.length>1 || dates.some(d=>d.excluded) || /\b(?:or|except|and)\b/i.test(text))
      return ask('Please give one weekday and one time range for '+device+'.',{device,ambiguous});
    let {from,to} = follow && !range.from ? previous : range;
    const duration = text.match(/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/i);
    if (from && duration) {
      const end = parseHalfHour(from) + 2 * Number(duration[1]);
      if (!Number.isInteger(end) || end>E.perDay || end<=parseHalfHour(from) || (to && end!==parseHalfHour(to)))
        return ask('Please check the duration and give a single time range between 08:00 and 18:00.',{device,day,ambiguous});
      to = E.at(end);
    }
    if (ambiguous) {
      const when = day!=null && from && to ? ` on ${DAY_NAMES[day]} from ${from} to ${to}` : '';
      return ask(`Did you mean ${device} is unavailable${when}? Say “maintenance” for downtime, or “no” to stop.`,
        {device,day,from,to,ambiguous:true});
    }
    if (day==null || !from || !to) {
      const missing = day==null ? (from && to ? 'weekday' : 'weekday and time range') : 'time range';
      return ask('Which '+missing+' should I block for '+device+'?'+(to ? '' : ' Please include both start and end.'),{device,day,from,to});
    }
    const date = ['Monday','Tuesday','Wednesday','Thursday','Friday'][day%5] + (day>=5 ? ' next week' : '');
    return {intent:'outage',source:'local',items:[{kind:'outage',device,day,from,to}],
      requestText:follow ? device+' is down on '+date+' from '+from+' to '+to : text,
      readback:'Draft: mark '+device+' unavailable on '+DAY_NAMES[day]+' from '+from+' to '+to+'. Confirm to recalculate the team schedule?'};
  }

  // Read the destination independently of any old date or time in the request.
  function changeDestination(text, target, action, currentSlots) {
    let dest = text.split(/\binstead of\b/)[0];
    // W1 and W2 are also task IDs.
    if (/^w[12]$/i.test(target.id)) dest = dest.replace(/\bw[12]\b/, '');
    const to = dest.match(/\b(?:to|for)\s+(?=(?:next\s+(?:week\s+(?:on\s+)?)?)?(?:mon|tue|wed|thu|fri|sat|sun))/);
    if (to) dest = dest.slice(to.index + to[0].length);
    // Keep the weekday in "Friday from 10 am to 3 pm" but drop the old time.
    dest = dest.replace(/\bfrom\s+\d{1,2}(?::\d+)?\s*(?:am|pm)?\s+to\s+(?=\d)/, 'at ');
    const weekdays = [...dest.matchAll(/\b(mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?)\b/g)];
    if (weekdays.length !== 1 || /\b(?:sat(?:urday)?|sun(?:day)?)\b/.test(dest)) {
      return { clarify: 'Include one target weekday, Monday through Friday, with the task ID.' };
    }
    const weekday = ['mon','tue','wed','thu','fri'].indexOf(weekdays[0][0].slice(0, 3));
    const week2 = /\b(?:next week|week\s*2)\b/.test(dest) || /\bnext\s+$/.test(dest.slice(0, weekdays[0].index));
    const day = weekday + (week2 ? 5 : 0);
    const deadline = action === 'deadline';
    const original = currentSlots[target.id] ?? target.preferred ?? 0;
    let slot = deadline ? 20 : original % 20;
    if (/\bmorning\b/.test(dest)) slot = deadline ? 8 : 0;
    if (/\bafternoon\b/.test(dest)) slot = deadline ? 20 : 10;
    const time = dest.match(/\b(?:at|by|from|to|before)\s+(\d{1,2})(?::(\d+))?\s*(am|pm)?\b/)
      || dest.match(/\b(\d{1,2})(?::(\d+))?\s*(am|pm)\b/)
      || dest.match(/\b(\d{1,2}):(\d+)\b/);
    if (time) {
      let h = Number(time[1]);
      const minutes = Number(time[2] || 0);
      if (time[3] && (h > 12 || h < 1)) return { clarify: 'Use a valid time such as 3 pm or 15:00.' };
      if (time[3]) h = h % 12 + (time[3] === 'pm' ? 12 : 0);
      else if (h >= 1 && h <= 6 && !time[1].startsWith('0')) h += 12;
      if (minutes !== 0 && minutes !== 30) return { clarify: 'Choose a whole or half hour, such as 10:00 or 10:30.' };
      slot = (h - 8) * 2 + minutes / 30;
    }
    if (slot < 0 || slot + (deadline ? 0 : target.duration) > 20) {
      return { clarify: 'Choose a time that fits within 08:00 to 18:00, including the full session.' };
    }
    return { day, time: E.at(slot) };
  }

  // Match changes before generic intake so "move the scanner" cannot add a booking.
  function localChange(profile, text, device, currentSlots = {}) {
    // Calendar labels such as "Wed W2" are dates, even when a task has the ID W2.
    const lower = text.toLowerCase().replace(/\b((?:mon|tue|wed|thu|fri)[a-z]*)\s+w([12])\b/g, '$1 week $2');
    const clarify = message => ({ intent: 'chat', items: [], clarify: message, source: 'local' });
    if (/^(?:what|when|why|how|which|where|who|show|list|explain)\b/.test(lower)) {
      if (/\b(cancel|delete|remove|repeat|redo|move|reschedule|change)\b/.test(lower)) {
        return { intent: 'ask', items: [], source: 'local',
          readback: 'A change only takes effect after you confirm the draft. Moving keeps the task ID, repeating creates a new ID, and cancelling removes the selected booking.' };
      }
      return null;
    }
    const words = lower.split(/[^a-z0-9_-]+/);
    const ids = profile.tasks.filter(t => words.includes(t.id.toLowerCase()));
    const action = /\b(cancel|delete|remove)\b/.test(lower) ? 'cancel'
      : /\b(repeat|redo|again)\b/.test(lower) ? 'repeat'
      : /\b(deadline|due|must finish)\b/.test(lower) && (ids.length || !/\b(book|need|reserve|schedule|hours?|hrs?)\b/.test(lower)) ? 'deadline'
      : /\b(move|reschedule|shift|change|instead)\b/.test(lower) ? 'object' : null;
    if (!action) return null;
    if (/\b(?:do not|don['\u2019]t|never|not)\b/.test(lower)) {
      return clarify('No change proposed. Specify the action you want to take.');
    }
    const matches = ids.length ? ids : profile.tasks.filter(t => device && t.device.toLowerCase() === device.toLowerCase());
    const unknownId = words.some(w => /^(?:m\d+_|[a-z])\d+$/.test(w) &&
      !ids.some(t => t.id.toLowerCase() === w));
    if (matches.length !== 1 || unknownId) return clarify('Specify one existing task ID from your schedule.');
    const target = matches[0];
    if (!ids.length && intake.namedDevices(lower,profile.tasks.map(t=>t.device)).some(name=>name!==target.device)) {
      return clarify('Specify one existing task ID from your schedule.');
    }
    const item = { kind: action, task: target.id };
    let when = '';
    if (action !== 'cancel') {
      const dest = changeDestination(lower, target, action, currentSlots);
      if (dest.clarify) return clarify(dest.clarify);
      if (action === 'deadline') {
        item.by = dest;
        item.hard = true;
      } else {
        item.day = dest.day;
        item.from = dest.time;
      }
      when = ` on ${DAY_NAMES[dest.day]} at ${dest.time}`;
    }
    const label = { cancel: 'Cancel', repeat: 'Repeat', object: 'Move', deadline: 'Set a hard deadline for' }[action];
    return { intent: action === 'deadline' ? 'add_constraint' : action, items: [item], source: 'local',
      readback: `${label} ${target.id} (${target.device})${when}? Confirm to apply.` };
  }

  function prepareProfiles(profiles, labStart) {
    if (!Array.isArray(profiles) || !profiles.length) throw Error('Provide at least one member profile.');
    const ids = new Set();
    for (const p of profiles) {
      if (!p || typeof p.id !== 'string' || !p.id.trim() || ids.has(p.id) ||
          typeof p.name !== 'string' || !p.name.trim() || !p.theme || !p.preferences || !Array.isArray(p.skills) ||
          ![p.chat, p.tasks, p.privateNotes, p.unavailable].every(Array.isArray)) {
        throw Error('Use unique member IDs and the member profile template.');
      }
      ids.add(p.id);
    }
    const agents = createAgents(profiles);
    const packets = agents.map(a => a.sharePacket());
    const devices = collectDevices(packets);
    if (devices.length || profiles.some(p => p.tasks.length)) {
      E.validate(labFromPackets(packets, labStart, [], devices));
      for (const packet of packets) if (packet.requests.length) E.validate(labFromPackets([packet], labStart));
    }
    return { agents, devices };
  }

  function createAgents(profiles = emptyProfiles()) {
    return profiles.map(p => new AuraAgent(p));
  }

  return {
    DAY_NAMES, at, upcomingMondayIso, canonicalizeDevice, extractOpenDevice, collectDevices,
    outageRequest, normalizeIntake, followUpIntent, slotChoice, optionRequest, reconcileLive, detectHours, localChange, prepareProfiles, memberLabel, scheduleIssues, formatSlot, createBlankProfile, emptyProfiles, freeWindows, sharePacket,
    labFromPackets, soloDraft, findClashes, deadlineMisses, beforeNegotiation,
    AuraAgent, createAgents
  };
})();
if (typeof module !== 'undefined') module.exports = LabAgents;
