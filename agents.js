/* LabPal Unified Agent Architecture (Domain-Agnostic)
   - Starts with zero pre-configured instruments, lab domain, or fixed member names.
   - Dynamically registers shared instruments & member identity concluded by the LLM.
   - Enforces the Human-to-Agent Partner Protocol (ReadBack gate) and Privacy Filter.
   - Retains demoProfiles() for 1-click competition clash demonstration. */
const LabAgents = (() => {
  const E = typeof LabEngine !== 'undefined' ? LabEngine : require('./engine.js');
  const at = (day, hh, mm = 0) => day * 20 + (hh - 8) * 2 + Math.round(mm / 30);

  // Kept only for backward-compatible demoProfiles() & check-agents.cjs tests
  const DEVICES = ['Fume hood', 'Rotary evaporator', 'HPLC', 'UV-Vis spectrometer', 'NMR'];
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
      if (exNorm && targetNorm && (exNorm === targetNorm || (exNorm.length >= 3 && targetNorm.includes(exNorm)) || (targetNorm.length >= 3 && exNorm.includes(targetNorm)))) {
        return existing;
      }
    }

    // 3. Brand-new instrument: preserve standard uppercase acronyms, title-case general words
    const ACRONYMS = new Set(['hplc', 'nmr', 'pcr', 'qpcr', 'gc-ms', 'lc-ms', 'xrd', 'sem', 'tem', 'ftir', 'uv-vis', 'gpu', 'tpu', 'cnc', 'afm', 'epr', 'icp-ms', 'dsc', 'tga', '3d']);
    const formatted = cleaned.split(' ').map(word => {
      const low = word.toLowerCase();
      if (ACRONYMS.has(low)) return low === 'uv-vis' ? 'UV-Vis' : low.toUpperCase();
      if (/^[A-Z0-9-]{2,}$/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    }).join(' ');
    return formatted;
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
  function createBlankProfile(index = 1) {
    const palette = MEMBER_THEMES[(index - 1) % MEMBER_THEMES.length];
    const name = `Member ${index}`;
    return {
      id: `agent_${index}`,
      name,
      role: 'Researcher',
      labName: '',
      credits: 10,
      theme: { accent: palette.accent, secondary: palette.secondary, initials: `M${index}` },
      skills: [], // dynamically populated as LLM concludes instruments
      privateNotes: [],
      chat: [
        {
          role: 'agent',
          text: `Hi! Nothing is pre-set yet. Tell me your name or lab (optional), which shared equipment or resources you need, how long each step takes, and any busy hours or deadlines—I will conclude your setup and coordinate your schedule.`,
          ts: Date.now(),
          kind: 'greeting'
        }
      ],
      unavailable: [],
      preferences: { noBefore: null, finishBy: null, note: 'Flexible hours' },
      tasks: []
    };
  }

  /* Default general startup: starts with Member 1 blank (team grows via "+ Member", instruments via LLM) */
  function emptyProfiles() {
    return [createBlankProfile(1)];
  }

  /* Optional 1-click 3-student clash demonstration preset */
  function demoProfiles() {
    return [
      {
        id: 'agent_A', name: 'Aisha Rahman', role: 'PhD, year 3', labName: 'Shared Chemistry Lab', credits: 10,
        theme: { accent: '#2dd4bf', secondary: '#38bdf8', initials: 'AR' },
        skills: ['Fume hood', 'Rotary evaporator', 'HPLC', 'NMR'],
        privateNotes: ['Supervisor wants thesis chapter 3 data before the 19th.', 'Feels burnt out, prefers to finish by 17:00.'],
        chat: [
          { role: 'agent', text: 'Hi Aisha. I have your 4 chapter-3 synthesis and characterization runs loaded. Tell me if anything changes this week.', ts: 1765674000000, kind: 'greeting' }
        ],
        unavailable: [
          { day: 2, start: 12, end: 20, reason: 'Teaching assistant for first-year lab' },
          { day: 7, start: 12, end: 20, reason: 'Teaching assistant for first-year lab' }
        ],
        preferences: { noBefore: null, finishBy: 18, note: 'Prefers to finish before 17:00' },
        tasks: [
          { id: 'A1', title: 'Synthesis of ligand batch 3', device: 'Fume hood', duration: 8, attendance: 'full', deps: [], preferred: at(0, 8), flexibility: 0.6, hard: false },
          { id: 'A2', title: 'Solvent removal', device: 'Rotary evaporator', duration: 4, attendance: 'full', deps: ['A1'], preferred: at(0, 12), flexibility: 0.7, hard: false },
          { id: 'A3', title: 'HPLC purity run for chapter 3', device: 'HPLC', duration: 12, attendance: 'edges', deps: ['A2'], preferred: at(1, 8), deadline: at(4, 18), flexibility: 0.4, hard: true },
          { id: 'A4', title: 'NMR confirmation', device: 'NMR', duration: 2, attendance: 'full', deps: ['A3'], preferred: at(3, 13), flexibility: 0.5, hard: false }
        ]
      },
      {
        id: 'agent_W', name: 'Chen Wei Jie', role: 'Master\'s, year 1', labName: 'Shared Chemistry Lab', credits: 10,
        theme: { accent: '#a78bfa', secondary: '#c084fc', initials: 'CW' },
        skills: ['Fume hood', 'HPLC', 'UV-Vis spectrometer'],
        privateNotes: ['Catalyst sample degrades about 48 hours after preparation.', 'Already failed this prep once last month.'],
        chat: [
          { role: 'agent', text: 'Hi Wei Jie. I prioritized your Pd catalyst HPLC run before Wednesday evening so the sample stays fresh.', ts: 1765674000000, kind: 'greeting' }
        ],
        unavailable: [
          { day: 1, start: 12, end: 20, reason: 'Coursework class, Advanced Kinetics' },
          { day: 6, start: 12, end: 20, reason: 'Coursework class, Advanced Kinetics' }
        ],
        preferences: { noBefore: null, finishBy: 20, note: 'Wants everything early in the week' },
        tasks: [
          { id: 'W1', title: 'Prepare Pd catalyst sample', device: 'Fume hood', duration: 6, attendance: 'full', deps: [], preferred: at(0, 8), flexibility: 0.5, hard: false },
          { id: 'W2', title: 'HPLC activity test', device: 'HPLC', duration: 8, attendance: 'edges', deps: ['W1'], preferred: at(1, 8), deadline: at(2, 18), flexibility: 0.2, hard: true },
          { id: 'W3', title: 'UV-Vis absorbance check', device: 'UV-Vis spectrometer', duration: 2, attendance: 'full', deps: ['W2'], preferred: at(2, 14), flexibility: 0.8, hard: false }
        ]
      },
      {
        id: 'agent_N', name: 'Nurul Huda', role: 'Undergraduate, final-year project', labName: 'Shared Chemistry Lab', credits: 10,
        theme: { accent: '#fbbf24', secondary: '#fb7185', initials: 'NH' },
        skills: ['Fume hood', 'UV-Vis spectrometer', 'NMR'],
        privateNotes: ['Has lectures every weekday morning except Friday.', 'Part-time job on Thursday evenings.'],
        chat: [
          { role: 'agent', text: 'Hi Nurul. All morning lecture blocks are protected, and your isolated compound NMR is targeted before Friday.', ts: 1765674000000, kind: 'greeting' }
        ],
        unavailable: [0, 1, 2, 3, 5, 6, 7, 8].map(day => ({ day, start: 0, end: 8, reason: 'Lectures' })),
        preferences: { noBefore: 8, finishBy: 18, note: 'Afternoons only, Mon-Thu' },
        tasks: [
          { id: 'N1', title: 'Plant extract preparation', device: 'Fume hood', duration: 4, attendance: 'full', deps: [], preferred: at(1, 12), flexibility: 0.7, hard: false },
          { id: 'N2', title: 'UV-Vis of extract', device: 'UV-Vis spectrometer', duration: 4, attendance: 'full', deps: ['N1'], preferred: at(2, 13), flexibility: 0.6, hard: false },
          { id: 'N3', title: 'NMR of isolated compound', device: 'NMR', duration: 2, attendance: 'full', deps: ['N2'], preferred: at(3, 13), deadline: at(4, 18), flexibility: 0.3, hard: true }
        ]
      }
    ];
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
        deps: [...t.deps], preferred: t.preferred, deadline: t.deadline,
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
    const derived = explicitDevices ? [...explicitDevices] : collectDevices(packets, outages);
    // Only fall back to DEVICES if callers like check-agents.cjs pass packets expecting non-empty validation
    const devices = derived.length ? derived : [...DEVICES];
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
        deadline: r.hard ? r.deadline : undefined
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

  function beforeNegotiation(profiles = demoProfiles(), outages = []) {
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
  class AuraAgent {
    constructor(profile) {
      this.profile = clone(profile);
      this.baseCredits = this.profile.credits ?? 10;
      // A cancelled ID may still appear in the member's chat history.
      this.issuedIds = new Set(this.profile.tasks.map(task => task.id));
      this.state = 'Idle';
      this.pendingProposal = null;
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
        pendingProposal: clone(this.pendingProposal),
        explanations: clone(this.explanations)
      };
    }

    sharePacket() {
      const pkt = sharePacket(this.profile);
      pkt.credits = this.baseCredits;
      return pkt;
    }

    receiveConsultation(parsed, userUtterance, revisionOf) {
      if (revisionOf && revisionOf !== this.pendingProposal?.id) {
        throw Error('This draft has changed. Review the current request.');
      }
      const nowTs = Date.now();
      if (userUtterance && String(userUtterance).trim()) {
        this.profile.chat.push({ role: 'user', text: String(userUtterance).trim(), ts: nowTs });
      }
      const intent = parsed.intent || 'chat';
      const items = Array.isArray(parsed.items) ? parsed.items : [];
      if (items.some(item => !item || typeof item.kind !== 'string')) throw Error('Incomplete draft. Please try again.');
      const invalidTime = items.some(item => item.kind === 'add_task' && item.hours != null &&
        (!Number.isInteger(item.hours * 2) || item.hours < 0.5 || item.hours > 10));
      const invalidRange = items.some(item => ['outage', 'unavailable'].includes(item.kind) &&
        parseHalfHour(item.to ?? item.end, item.kind === 'outage' ? 20 : 8) <= parseHalfHour(item.from ?? item.start, 0));
      const changes = items.filter(item => ['cancel', 'object', 'repeat', 'deadline'].includes(item.kind));
      if (changes.some(item => !this._findTargetTask(item))) {
        parsed = { clarify: 'Specify one existing task ID from your schedule.' };
      } else if (invalidRange) {
        parsed = { clarify: 'End time must be after the start time.' };
      } else if (invalidTime) {
        parsed = { clarify: 'Use half-hour increments between 0.5 and 10 hours per session.' };
      }
      const readback = parsed.readback || parsed.clarify || 'Tell me what shared equipment, durations, or constraints you have.';

      if (parsed.clarify || !items.length || intent === 'ask' || intent === 'chat') {
        this.state = this.pendingProposal ? 'ReadBack' : 'Idle';
        const reply = parsed.clarify || readback;
        this.profile.chat.push({ role: 'agent', text: reply, ts: nowTs + 1, kind: intent, source: parsed.source || 'llm' });
        return { state: this.state, requiresConfirm: false, reply, proposal: null };
      }

      this.pendingProposal = {
        id: 'prop-' + nowTs + '-' + this.profile.chat.length,
        requestText: String(userUtterance || '').trim(),
        intent,
        items: clone(items),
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
      return { state: this.state, requiresConfirm: true, reply: readback, proposal: clone(this.pendingProposal) };
    }

    /* Confirm ReadBack -> update private memory & register newly concluded devices into `sharedCatalog` */
    checkDraft(id) {
      if (!this.pendingProposal || (id && id !== this.pendingProposal.id)) {
        throw Error('This draft is no longer current. Review the latest request.');
      }
    }

    confirmProposal(sharedCatalog = []) {
      if (!this.pendingProposal) {
        return { applied: [], state: this.state, outageRequests: [], discoveredDevices: [], labName: '' };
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
      if (!this.profile.tasks.length) {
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
        const dSlot = parseHalfHour(item.by?.time ?? item.to ?? '18:00', 20);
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
        const start = day * 20 + parseHalfHour(item.from ?? '08:00', 0);
        const end = day * 20 + parseHalfHour(item.to ?? '18:00', 20);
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
      return { best: candidates[0] || null, candidates: candidates.slice(0, 4) };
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
      const movedLines = [];

      for (const t of this.profile.tasks) {
        const before = soloSlots[t.id];
        const after = finalSlots[t.id];
        if (after === undefined) {
          this.explanations[t.id] = 'Could not fit within available windows and deadlines — review required.';
        } else if (before !== after) {
          const note = taskNotes[t.id] || 'Shifted during coordination.';
          this.explanations[t.id] = note;
          movedLines.push(`${t.title} moved to ${formatSlot(after, t.duration)} (${note})`);
        } else {
          this.explanations[t.id] = taskNotes[t.id] || (after === t.preferred ? 'Scheduled at your preferred time.' : 'Scheduled in an available time slot.');
        }
      }

      this.state = this.pendingProposal ? 'ReadBack' : 'Idle';
      if (announceInChat && this.profile.tasks.length) {
        const creditText = creditDelta > 0 ? `You earned +${creditDelta} fairness credit${creditDelta > 1 ? 's' : ''}.`
          : creditDelta < 0 ? `Spent ${Math.abs(creditDelta)} fairness credit${Math.abs(creditDelta) > 1 ? 's' : ''} to lock priority slots.`
          : 'Your credit balance stayed neutral.';
        const count = this.profile.tasks.filter(t => finalSlots[t.id] !== undefined).length;
        const issues = scheduleIssues(result);
        const summary = [
          count + ' of ' + this.profile.tasks.length + ' steps placed.',
          ...movedLines,
          count < this.profile.tasks.length ? 'Review unscheduled steps.' : '',
          issues ? 'Needs review: ' + issues + '.' : '',
          creditText
        ].filter(Boolean).join(' ');
        this.profile.chat.push({ role: 'agent', text: summary, ts: Date.now(), kind: 'report' });
        return summary;
      }
      return '';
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

  function detectHours(text) {
    const lower = text.toLowerCase();
    const range = lower.match(/(\d{1,2})(?::(00|30))?\s*(?:am|pm)?\s*(?:to|until|-|–)\s*(\d{1,2})(?::(00|30))?\s*(?:am|pm)?/);
    if (range) {
      let h1 = Number(range[1]), h2 = Number(range[3]);
      if (h1 >= 1 && h1 <= 6) h1 += 12;
      if (h2 >= 1 && h2 <= 6) h2 += 12;
      return {
        from: `${String(Math.max(8, Math.min(17, h1))).padStart(2, '0')}:${range[2] || '00'}`,
        to: `${String(Math.max(8, Math.min(18, h2))).padStart(2, '0')}:${range[4] || '00'}`
      };
    }
    if (/morning/.test(lower) && !/afternoon/.test(lower)) return { from: '08:00', to: '12:00' };
    if (/afternoon/.test(lower) && !/morning/.test(lower)) return { from: '13:00', to: '18:00' };
    if (/all day|whole day/.test(lower)) return { from: '08:00', to: '18:00' };
    const single = lower.match(/\b(?:at|from|after|by)\s*(\d{1,2})(?::(00|30))?\s*(am|pm)?/);
    if (single) {
      let h = Number(single[1]);
      if (single[3] === 'pm' && h < 12) h += 12;
      if (!single[3] && h >= 1 && h <= 6) h += 12;
      h = Math.max(8, Math.min(17, h));
      return { from: `${String(h).padStart(2, '0')}:${single[2] || '00'}`, to: `${String(Math.min(18, h + 2)).padStart(2, '0')}:00` };
    }
    return { from: '08:00', to: '12:00' };
  }

  // Read the destination independently of any old date or time in the request.
  function changeDestination(text, target, action, currentSlots) {
    let dest = text.split(/\binstead of\b/)[0];
    // W1 and W2 are also task IDs in the built-in demo.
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
    // Calendar labels such as "Wed W2" are dates, even when a demo task has the ID W2.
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
    if (!ids.length && profile.tasks.some(t => t.device !== target.device && lower.includes(t.device.toLowerCase()))) {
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
    DEVICES, DAY_NAMES, at, upcomingMondayIso, canonicalizeDevice, collectDevices,
    detectHours, localChange, prepareProfiles, memberLabel, scheduleIssues, formatSlot, createBlankProfile, emptyProfiles, demoProfiles, freeWindows, sharePacket,
    labFromPackets, soloDraft, findClashes, deadlineMisses, beforeNegotiation,
    AuraAgent, createAgents
  };
})();
if (typeof module !== 'undefined') module.exports = LabAgents;
