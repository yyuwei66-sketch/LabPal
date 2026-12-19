/* LabPal · Shared scheduling workspace */
'use strict';

(() => {
  const E = typeof LabEngine !== 'undefined' ? LabEngine : window.LabEngine;
  const A = typeof LabAgents !== 'undefined' ? LabAgents : window.LabAgents;
  const N = typeof LabNegotiate !== 'undefined' ? LabNegotiate : window.LabNegotiate;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const paths = {
    play:'M6 4L20 12L6 20Z',
    team:'M15 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM3 20v-1a6 5 0 0 1 6-5h4a6 5 0 0 1 6 5v1M18 5a3 3 0 0 1 0 6M21 14q2 1 2 5',
    exchange:'M3 8H20L16 4M21 16H4L8 20',
    arrow:'M4 12H20M14 6L20 12L14 18',
    panel:'M5 4H19Q21 4 21 6V18Q21 20 19 20H5Q3 20 3 18V6Q3 4 5 4ZM9 4V20',
    chat:'M20.5 11.5a8.5 8.5 0 0 1-8.7 8.5q-2 0-4-1L3 20.5l1.4-4.7A8.8 8.8 0 1 1 20.5 11.5ZM8.5 10h7M8.5 14H13',
    calendar:'M5 5H19Q21 5 21 7V19Q21 21 19 21H5Q3 21 3 19V7Q3 5 5 5ZM7 3V7M17 3V7M3 10H21M7 14H8M12 14H13M7 17H8',
    branches:'M8 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM21 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM14.5 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM5.5 8.5C5.5 14 12 10 12 15.5M18.5 8.5C18.5 14 12 10 12 15.5',
    plus:'M5 12H19M12 5V19', close:'M6 6L18 18M6 18L18 6',
    sun:'M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM12 2V4M12 20V22M2 12H4M20 12H22M5 5L6.5 6.5M17.5 17.5L19 19M5 19L6.5 17.5M17.5 6.5L19 5',
    settings:'M3 6H8M12 6H21M3 18H8M12 18H21M3 12H14M18 12H21M12 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM18 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM12 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
    edit:'M4 16L16 4Q17 3 18 4L20 6Q21 7 20 8L8 20L3 21ZM14 6L18 10',
    sound:'M3 9H7L12 5V19L7 15H3ZM16 9Q19 12 16 15M19 6Q25 12 19 18',
    mute:'M3 9H7L12 5V19L7 15H3ZM16 9L22 15M22 9L16 15',
    agenda:'M4 5H18Q20 5 20 7V19Q20 21 18 21H6Q4 21 4 19ZM8 3V7M16 3V7M8 12H16M8 16H13',
    mic:'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0ZM5.5 11A6.5 6.5 0 0 0 18.5 11M12 18V21',
    wave:'M3 10V14M7.5 6V18M12 3V21M16.5 8V16M21 10V14',
    phone:'M4 3H8L10 8L7.5 10.5Q9.5 14.5 13.5 16.5L16 14L21 16V20Q20 22 16 21Q5 18 3 7Q2.5 4 4 3Z',
    up:'M12 20V4M5 11L12 4L19 11', stop:'M6 6H18V18H6Z',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7V12L15.5 14',
    box:'M3 7L12 2L21 7V17L12 22L3 17ZM3 7L12 12L21 7M12 12V22M7.5 4.5L16.5 9.5',
    list:'M9 6H21M9 12H21M9 18H21M3 6H4M3 12H4M3 18H4'
  };
  const icon = key => `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
  for (const el of document.querySelectorAll('[data-icon]')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));

  let activeAgentId = 'agent_1';
  let planMode = 'after';
  let calScope = 'public';
  let calGroup = 'device';
  let selectedClashIdx = 0;
  let ttsEnabled = true;
  let useLocalFallback = false;
  let hasLiveServer = false;
  const localOrigin = ['127.0.0.1','localhost'].includes(location.hostname);
  let connectionLost = false;
  let reviewKey = '';
  const reviewHeaders = () => reviewKey ? {'X-LabPal-Review':reviewKey} : {'X-LabPal-Live':'start'};
  const invitation = new URLSearchParams(location.hash.slice(1)).get('review');
  if (invitation) history.replaceState(null,'',location.pathname+location.search);

  async function openReview(available) {
    if (!invitation) return;
    if (available) {
      const r = await fetch('/api/access',{method:'POST',headers:{'X-LabPal-Review':invitation},redirect:'error',signal:AbortSignal.timeout(10000)});
      if (r.ok) {
        reviewKey = invitation;
        hasLiveServer = true;
        $('accessStatus').textContent = 'Gemini · Review session';
        $('accessStatus').title = 'Messages and equipment names go to Google for interpretation. Use fictional data.';
        $('reviewNote').hidden = false;
        return;
      }
    }
    $('accessStatus').textContent = 'Review unavailable';
    $('reviewNote').textContent='This invitation is invalid or expired. Local scheduling still works. Use a current link for review access.';
    $('reviewNote').hidden=false;
  }

  let appState = null;
  let liveStatusNote = '';

  let visualMode = 'Idle';
  const freqData = new Uint8Array(64);
  let dictationBase = '';
  let originalDictation = '';
  function clearOriginal() {
    originalDictation = '';
    $('restoreDictation').hidden = true;
  }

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
    if (v.localService) s += 600;
    return s;
  }

  function refreshVoices(forceReselect = false) {
    if (!window.speechSynthesis) return;
    const raw = window.speechSynthesis.getVoices() || [];
    availableVoices = raw
      .filter(v => (v.lang || '').toLowerCase().startsWith('en'))
      .sort((a, b) => scoreVoice(b, voiceGender) - scoreVoice(a, voiceGender));
    if ((forceReselect || !availableVoices.some(v => v.voiceURI === selectedVoiceURI)) && availableVoices.length) {
      selectedVoiceURI = availableVoices[0].voiceURI;
    }
  }
  if (window.speechSynthesis) {
    refreshVoices();
    window.speechSynthesis.onvoiceschanged = () => refreshVoices(false);
  }

  /* ---------- Browser-side store (powers GitHub Pages static link & offline mode) ---------- */
  // Example inputs only. The normal workspace has no predefined members or devices.
  const competition = {
    members: [
      {name:'Sophia', portrait:'demo-sophia.png', deadline:'1 pm'},
      {name:'Alex', portrait:'demo-alex.png', deadline:'11 am'},
      {name:'Maya', portrait:'demo-maya.png', deadline:'10 am'}
    ],
    device: 'HPLC',
    maintenance: {day:1, from:11, to:12}
  };

  // Demo workspaces have their own agents and no browser persistence.
  function createBrowserStore(scenario = '') {
    let labStart = A.upcomingMondayIso();
    let labName = scenario ? `Demo · ${scenario}` : '';
    let agents = A.createAgents(scenario
      ? competition.members.slice(0,-1).map(({name},i) => A.createBlankProfile(i + 1, name))
      : A.emptyProfiles());
    let sharedDevices = [];
    let outages = [];
    let neg = null;
    let previousSlots = null;
    let sessionApiKey = '';
    if (!scenario) try { sessionApiKey = sessionStorage.getItem('labpal_or_key') || ''; } catch { /* ignore */ }
    let sessionModel = 'anthropic/claude-sonnet-5.5';

    function recompute(announceId = null, newOutages = []) {
      sharedDevices = A.collectDevices(agents.map(a => a.sharePacket()), outages, sharedDevices);
      for (const ag of agents) {
        if (ag.profile.labName && !labName) labName = ag.profile.labName;
      }
      let receipt = '';
      // Compare the published slots before the latest change, including form downtime.
      if (scenario && neg && agents.length >= competition.members.length && (announceId || newOutages.length))
        previousSlots = neg.finalSlots;
      neg = N.runNegotiation(agents, { outages, sharedDevices, startDate: labStart,
        announceId: announceId, newOutages, onReceipt:message => { receipt = message; } });
      return receipt;
    }
    recompute(null);

    // Tab-local recovery for static and hosted browser workspaces. Rebuild the
    // schedule from confirmed profiles. Never replay a write or hydrate a token.
    const recoveryId = 'labpal:tab:v1:'+location.pathname.replace(/index\.html$/,'');
    let restored = false;
    function saveTab(id, inputs = unsent) {
      if (scenario || !restored) return;
      try {
        const members = agents.map(a=>({
          profile:{...a.profile,credits:a.baseCredits,chat:a.profile.chat.slice(-80)},
          issued:[...a.issuedIds], draft:a.pendingProposal?.requestText || inputs.get(a.id) || ''
        }));
        sessionStorage.setItem(recoveryId,JSON.stringify({labStart,labName,sharedDevices,outages,id,members}));
        $('recoveryNote').textContent='This tab keeps a recovery copy of the team schedule and recent messages. Reset clears it.';
      } catch {
        try { sessionStorage.removeItem(recoveryId); } catch {}
        $('recoveryNote').textContent='Tab storage unavailable. Refreshing may clear this workspace.';
        $('recoveryAlert').textContent='Recovery is unavailable. Keep this tab open.';
        $('recoveryAlert').hidden=false;
      }
    }
    function restoreTab(id) {
      if (scenario || restored) return id;
      restored=true;
      try {
        const raw=sessionStorage.getItem(recoveryId);
        if (!raw) return id;
        const data=JSON.parse(raw);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(data.labStart) ||
            !Array.isArray(data.sharedDevices) || !data.sharedDevices.every(x=>typeof x==='string') ||
            !Array.isArray(data.outages) || !data.outages.every(o=>typeof o.device==='string' &&
              Number.isInteger(o.start) && Number.isInteger(o.end) && o.start>=0 && o.end<=E.horizon && o.end>o.start))
          throw Error('Invalid recovery copy');
        const next=A.prepareProfiles(data.members.map(m=>m.profile),data.labStart);
        for (const [i,ag] of next.agents.entries()) {
          const m=data.members[i];
          for (const old of m.issued) ag.issuedIds.add(old);
          if (typeof m.draft==='string' && m.draft) unsent.set(ag.id,m.draft);
        }
        agents=next.agents;
        labStart=data.labStart;
        labName=data.labName;
        sharedDevices=data.sharedDevices;
        outages=data.outages;
        recompute(null);
        $('recoveryAlert').textContent='Restored this tab’s schedule.'+(unsent.size?' Review unsent requests in each member’s message box.':'');
        $('recoveryAlert').hidden=false;
        return agents.some(a=>a.id===data.id) ? data.id : agents[0].id;
      } catch {
        agents=A.createAgents(A.emptyProfiles());
        labStart=A.upcomingMondayIso();
        labName=''; sharedDevices=[]; outages=[]; unsent.clear();
        recompute(null);
        $('recoveryAlert').textContent='Could not restore this tab. No requests were applied.';
        $('recoveryAlert').hidden=false;
        return id;
      }
    }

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

    const extractOpenDeviceBrowser = A.extractOpenDevice;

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

      for (const c of clauses) {
        const cl = c.text, l = cl.toLowerCase();
        const days = detectDaysInClause(cl);
        const hrsRange = A.detectHours(cl);
        if (hrsRange.clarify) return {items:[],clarify:hrsRange.clarify};
        const dev = extractOpenDeviceBrowser(cl, liveCat);

        if (/\b(class|classes|lecture|lectures|teach|teaching|ta\b|doctor|appointment|meeting|busy|unavailable|can't|cannot|no lab)\b/.test(l) && !dev) {
          if (!days.length || !hrsRange.from || !hrsRange.to) return {clarify:'Which day and time range should I block?',items:[]};
          const tDays = days;
          for (const d of tDays) items.push({ kind: 'unavailable', day: d, from: hrsRange.from, to: hrsRange.to, hard: true, private_reason: cl });
          descriptions.push(`mark ${tDays.map(d => A.DAY_NAMES[d]).join(', ')} (${hrsRange.from}–${hrsRange.to}) unavailable`);
          continue;
        }

        const durMatch = l.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h\b)/);
        const wantedHours = durMatch ? Number(durMatch[1]) : hrsRange.hours ?? null;
        if (hrsRange.hours && wantedHours !== hrsRange.hours)
          return {items:[],clarify:'The time range and duration differ. Which duration should I use?'};
        if (dev) {
          if (!liveCat.includes(dev)) liveCat.push(dev);
          const dlMatch = l.match(/\b(?:by|before|until|due|expires?|degrades?)\s+(?:on\s+)?(monday|mon|tuesday|tues?|wednesday|wed|thursday|thurs?|friday|fri)/);
          const dlDay = dlMatch ? (detectDaysInClause(dlMatch[1] + (/next week|week\s*2/.test(l) ? ' week 2' : ''))[0] ?? null) : null;
          const prefDay = days.find(d => d !== dlDay);
          const missing = LabIntake.missingBooking(cl, dev, wantedHours !== null, prefDay);
          if (missing) return missing;
          const hrs = wantedHours;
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

    function richLocalParse(ag, message, slots) {
      const text = A.normalizeIntake(message);
      const lower = text.toLowerCase();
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
      if (compound.clarify) return compound;
      if (compound.items.length >= 1) {
        return {
          intent: compound.items.some(x => x.kind === 'add_task') ? 'add_task' : 'add_constraint',
          items: compound.items,
          readback: `Draft: ${compound.descriptions.join('; ')}. Confirm to apply?`,
          confidence: 0.94
        };
      }

      if (/\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h\b)|\b(book|schedule|reserve|need|use|using)\b/.test(lower) && !dev) {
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
        }
      };
    }

    return {
      getState: id => snapshot(restoreTab(id)),
      get previousSlots() { return previousSlots; },
      clearDemoChat(id) {
        if (!scenario) throw Error('Not in demo mode.');
        const ag = agents.find(a => a.id === id);
        // The pending readback owns the confirmation controls. Keep it actionable.
        ag.profile.chat = ag.profile.chat.filter(m => ag.pendingProposal && m.proposalId === ag.pendingProposal.id);
        ag.scheduleContext = null;
        ag.followUpTask = null;
        return snapshot(id);
      },
      saveTab,
      negotiate: id => ({ spokenSummary: recompute(id), state: snapshot(id) }),
      // Stage the new agent separately: the two-person plan survives an invalid draft.
      async inviteLastMember() {
        if (!scenario || this.invitedId) throw Error('This request is already open.');
        const {name, deadline} = competition.members.at(-1);
        const member = new A.AuraAgent(A.createBlankProfile(agents.length+1, name));
        const slots = neg.finalSlots;
        await member.consult(demoRequest(deadline), slots, sharedDevices,
          message => richLocalParse(member, message, slots), undefined, undefined, labStart);
        checkDemoRequest(member.pendingProposal);
        agents.push(member);
        this.invitedId = member.id;
        this.openingDraft = member.pendingProposal.id;
        recompute(null);
        return snapshot(member.id);
      },
      addMember(name) {
        let nextNum = agents.length + 1;
        while (agents.some(a => a.id === `agent_${nextNum}`)) nextNum++;
        const newAg = new A.AuraAgent(A.createBlankProfile(nextNum, name));
        agents.push(newAg);
        recompute(null);
        return { state: snapshot(newAg.id) };
      },
      async consult(id, text, revisionOf, continuationOf, liveCall) {
        const ag = agents.find(a => a.id === id) || agents[0];
        const slots = neg.finalSlots;
        const { consultation } = await ag.consult(text, slots, sharedDevices,
          message => liveCall ? richLocalParse(ag, message, slots) : browserOpenRouterConsult(ag, message, slots),
          revisionOf, continuationOf, labStart);
        return { consultation, state: snapshot(ag.id) };
      },
      confirm(id, accept, proposalId) {
        const ag = agents.find(a => a.id === id) || agents[0];
        ag.checkDraft(proposalId);
        if (typeof accept !== 'boolean') throw Error('Please confirm or discard the draft.');
        if (accept) {
          const conf = ag.confirmProposal(sharedDevices);
          for (const d of conf.discoveredDevices || []) if (!sharedDevices.includes(d)) sharedDevices.push(d);
          if (conf.labName) labName = conf.labName;
          for (const out of conf.outageRequests || []) outages.push(out);
          const spokenSummary = recompute(ag.id, conf.outageRequests) || conf.applied.join(' ');
          return { accepted: true, spokenSummary, state: snapshot(ag.id) };
        }
        const d = ag.discardProposal();
        return { accepted: false, spokenSummary: d.reply, state: snapshot(ag.id) };
      },
      addOutage(id, device, day, fromSlot, toSlot) {
        const dev = A.canonicalizeDevice(device || sharedDevices[0] || 'Shared Equipment', sharedDevices);
        if (!sharedDevices.includes(dev)) sharedDevices.push(dev);
        outages.push({ device: dev, start: day * 20 + fromSlot, end: day * 20 + toSlot });
        const spokenSummary = recompute(id, [outages.at(-1)]);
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
        agents = next.agents;
        sharedDevices = next.devices;
        labName = profiles.find(p => p.labName)?.labName || 'Custom Workspace';
        outages = [];
        recompute(null);
        return { state: snapshot(id || agents[0].id) };
      },
      setApiKey(key, id) {
        if (scenario) throw Error('Exit demo to change the workspace key.');
        sessionApiKey = String(key || '').trim();
        try { sessionStorage.setItem('labpal_or_key', sessionApiKey); } catch { /* ignore */ }
        return { state: snapshot(id) };
      },
      reset() {
        if (scenario) throw Error('Use Reset demo instead.');
        try { sessionStorage.removeItem(recoveryId); } catch {}
        $('recoveryAlert').hidden=true;
        labStart = A.upcomingMondayIso();
        labName = '';
        agents = A.createAgents(A.emptyProfiles());
        sharedDevices = [];
        outages = [];
        recompute(null);
        return { state: snapshot(agents[0].id) };
      }
    };
  }
  const localStore = createBrowserStore();
  let demoStore = null;
  let regularWorkspace = null;

  function demoRequest(deadline) {
    return `I need the ${competition.device} for one hour on Tuesday at 9 am. Not before 9 am. Finish by Tuesday at ${deadline}.`;
  }

  function checkDemoRequest(draft) {
    if (draft?.items.length !== 1 || draft.items[0].kind !== 'add_task' || draft.items[0].device !== competition.device)
      throw Error('Demo request needs review. Please reset the demo.');
  }

  async function prepareDemo() {
    const store = createBrowserStore(competition.device);
    // The opening calendar is computed from two confirmed inputs, not preset slots.
    for (const [i,{deadline}] of competition.members.slice(0,-1).entries()) {
      const id = `agent_${i+1}`;
      const turn = await store.consult(id, demoRequest(deadline), undefined, undefined, true);
      const draft = turn.state.viewer.pendingProposal;
      checkDemoRequest(draft);
      store.confirm(id, true, draft.id);
    }
    return {store, state:store.getState('agent_1')};
  }

  /* ---------- API Communication ---------- */
  async function apiGetState(agentId = activeAgentId) {
    if (demoStore) return demoStore.getState(agentId);
    const isGithubPages = /\.github\.io$/i.test(location.hostname);
    if (!useLocalFallback && !isGithubPages && location.protocol.startsWith('http')) {
      try {
        const load = () => fetch('/api/state?agent='+encodeURIComponent(agentId), {
          cache:'no-store', signal:AbortSignal.timeout(localOrigin ? 7000 : 30000)
        });
        let r;
        // Only retry an initial read. Never replay a booking or billable call.
        if (!appState) {
          $('accessStatus').textContent='Connecting…';
          r = await load().catch(()=>null);
          if (!r || [502,503,504].includes(r.status)) {
            $('accessStatus').textContent='Reconnecting…';
            await new Promise(resolve=>setTimeout(resolve,900));
            r = await load();
          }
          $('accessStatus').textContent='Local scheduling';
        } else r = await load();
        const ct = r.headers.get('content-type') || '';
        if (r.ok && ct.includes('application/json')) {
          const state = await r.json();
          if (state.browserWorkspace) {
            useLocalFallback = true;
            await openReview(state.reviewAvailable);
            return localStore.getState(agentId);
          }
          hasLiveServer = !!state.localLive;
          if (hasLiveServer) $('accessStatus').textContent = 'Gemini Live available';
          return state;
        }
        throw Error('Workspace unavailable. Try again.');
      } catch (err) {
        if (appState) throw err;
        connectionLost = true;
        $('accessStatus').textContent = 'Server unavailable';
        $('connectionNotice').hidden = false;
        useLocalFallback = true;
      }
    } else {
      useLocalFallback = true;
    }
    return localStore.getState(agentId);
  }

  async function apiPost(path, body = {}) {
    if (!demoStore && !useLocalFallback && location.protocol.startsWith('http')) {
      // A failed write must not silently start a separate browser workspace.
      const r = await fetch(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
      if (!(r.headers.get('content-type') || '').includes('application/json')) throw Error('Unexpected server response.');
      const data = await r.json();
      if (!r.ok) throw Error(data.error || 'Request failed');
      return data;
    }
    const store = demoStore || localStore;
    if (path === '/api/member/add') return store.addMember(body.name);
    if (path === '/api/consult') return await store.consult(body.agentId, body.text, body.revisionOf, body.continuationOf, body.live);
    if (path === '/api/confirm') return store.confirm(body.agentId, body.accept, body.proposalId);
    if (path === '/api/outage') return store.addOutage(body.agentId, body.device, body.day, body.fromSlot, body.toSlot);
    if (path === '/api/memory/delete') return store.deleteMemory(body.agentId, body.kind, body.index);
    if (path === '/api/profiles') return store.setProfiles(body.profiles, body.agentId);
    if (path === '/api/apikey') return store.setApiKey(body.apiKey, body.agentId);
    if (path === '/api/negotiate') return store.negotiate(body.agentId);
    if (path === '/api/reset') return store.reset();
    return { state: store.getState(body.agentId) };
  }

  /* ---------- Voice call, dictation and readback ---------- */
  function voiceAvailable() {
    return appState && !document.hidden && !$('view-overview').hidden &&
      !document.querySelector('dialog[open]');
  }

  function keepText(text) {
    if (text) $('askInput').value = [$('askInput').value, text].filter(Boolean).join(' ');
  }

  function lastReply() {
    const chat = appState?.viewer.profile.chat;
    const last = chat?.at(-1);
    return last?.role === 'agent' && chat.some(m => m.role === 'user') ? last.text : '';
  }

  function outputError(message, preview = false) {
    const notice = $(preview ? 'testVoiceNotice' : 'voiceNotice');
    if (!notice) return;
    notice.hidden = !message;
    notice.textContent = message;
  }

  function voiceCloudActive() {
    return !demoStore && !useLocalFallback && appState?.llm?.connected && location.protocol.startsWith('http');
  }

  const live = LabLive.create({
    normalizeAddress: LabIntake.normalizeAddress,
    reconcile: (text,intent) => A.reconcileLive(text,intent,appState.devices),
    busy: () => busy,
    pauseFor: text => {
      const options = appState.viewer.pendingProposal?.choices?.options;
      if (!text || (options && (A.slotChoice(text,options) ?? -1) >= 0)) return 1900;
      return LabVoice.pauseFor(text);
    },
    render: () => voice.render(),
    audible: () => ttsEnabled,
    rememberKey: key => LabDeviceKey.save(key),
    error: message => outputError(message),
    context: () => ({name:appState.viewer.profile.name, devices:appState.devices}),
    consult: (message,valid) => submitConsultation(message, null, true, true,valid),
    async token(signal) {
      const r = await fetch('/api/live-token', {method:'POST',headers:reviewHeaders(),redirect:'error',signal});
      const data = await r.json();
      if (!r.ok || !data.token) throw Error('Session unavailable');
      return data.token;
    }
  });

  const voice = LabVoice.create({
    recognize: row => LabIntake.recognize(row, appState.viewer.profile.name),
    cleanSpeech: LabIntake.cleanSpeech,
    available: voiceAvailable,
    busy: () => busy,
    canSpeak: preview => preview ? !document.hidden && $('briefingDrawer').open : ttsEnabled && voiceAvailable(),
    outputError,
    cloudEnabled: voiceCloudActive,
    async cloudAudio(text, signal) {
      const r = await fetch('/api/tts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
        body: JSON.stringify({ text, agentId: activeAgentId, gender: voiceGender })
      });
      return r.status === 200 && r.headers.get('content-type')?.includes('audio') ? r.blob() : null;
    },
    utterance(text, retry) {
      refreshVoices();
      const u = new SpeechSynthesisUtterance(text);
      const chosen = retry
        ? availableVoices.find(v => v.localService && v.voiceURI !== selectedVoiceURI)
        : availableVoices.find(v => v.voiceURI === selectedVoiceURI) || availableVoices[0];
      if (chosen) u.voice = chosen;
      u.lang = chosen?.lang || 'en-US';
      const natural = chosen && /natural|neural|google/i.test(chosen.name);
      u.rate = natural ? 1.01 : 0.99;
      u.pitch = natural ? 1 : (voiceGender === 'male' ? 0.94 : 1.02);
      return u;
    },
    begin(mode) {
      liveStatusNote = '';
      clearOriginal();
      if (mode === 'dictation') dictationBase = $('askInput').value;
      renderChatFeed();
    },
    keep(mode, text, raw) {
      if (mode === 'call') keepText(text);
      if (mode === 'dictation' && raw !== text) {
        originalDictation = [dictationBase, raw].filter(Boolean).join(' ');
        $('restoreDictation').hidden = false;
      }
    },
    send: text => submitConsultation(text, null, true),
    error(message) {
      liveStatusNote = message;
      renderChatFeed();
    },
    render(mode, text, speaking, waiting, started) {
      if (live.active) {
        mode = 'call';
        speaking = started = live.speaking;
        text = live.caption;
      }
      const call = mode === 'call', dictating = mode === 'dictation';
      const mic = $('micBtn'), orb = $('orbStage'), input = $('askInput');
      mic.classList.toggle('recording', dictating);
      mic.title = dictating ? 'Stop dictation' : 'Dictate text';
      mic.setAttribute('aria-label', mic.title);
      mic.setAttribute('aria-pressed', String(dictating));
      mic.innerHTML = icon(dictating ? 'stop' : 'mic');
      orb.title = call ? 'End voice call' : 'Start browser call';
      orb.setAttribute('aria-label', orb.title);
      orb.setAttribute('aria-pressed', String(call));
      $('voiceEntry').hidden = !!mode;
      const replay = !live.active && !busy && !speaking && !dictating && !!lastReply();
      $('voiceReplay').hidden = !replay || call;
      $('callReplay').hidden = !replay || !call || !!text;
      $('voiceReplay').textContent = $('callReplay').textContent = ttsEnabled ? 'Replay reply' : 'Unmute & replay';
      $('voicePanel').hidden = !mode && !speaking;
      $('voiceStop').hidden = !mode;
      $('voiceStop').textContent = call ? 'End call' : 'Stop dictation';
      $('voiceInterrupt').hidden = !speaking;
      $('voiceSend').hidden = !call || speaking || (live.active && !live.canSend);
      $('voiceSend').disabled = busy || !LabVoice.canSend(text);
      $('voiceCue').textContent = live.active ? (!live.ready ? 'Connecting to Gemini Live…'
        : speaking ? 'Gemini Live · Talk to interrupt' : busy ? 'Gemini Live · Checking schedule'
        : live.waiting ? 'Still listening · Continue or send now'
        : live.canSend ? 'Gemini Live · Pause to send'
        : ttsEnabled ? 'Gemini Live · Listening' : 'Gemini Live · Sound off')
        : dictating ? 'Dictating · Stop to review before sending'
        : speaking && !started ? 'Preparing audio…'
        : speaking ? (call ? 'Speaking · Talk to interrupt' : 'LabPal is speaking')
        : call && !ttsEnabled ? 'Listening · Spoken replies off'
        : waiting ? 'Still listening · Continue when ready'
        : busy ? 'Thinking · You can keep talking'
        : text ? 'Listening · Pause to send' : 'Call active · Listening';
      const line = $('callTranscript');
      line.hidden = !call || !text;
      line.textContent = call ? text : '';
      line.scrollTop = line.scrollHeight;
      input.readOnly = dictating || live.active;
      mic.disabled = busy || live.active;
      $('sendBtn').disabled = busy || dictating || live.active;
      $('correctName').disabled = busy || dictating || live.active;
      if (dictating) {
        input.value = [dictationBase, text].filter(Boolean).join(' ');
        input.scrollLeft = input.scrollWidth;
      }
      if (speaking) setOrbMode(started ? 'Speaking' : 'Thinking');
      else if (mode && (!busy || text)) setOrbMode('Listening');
      else if (!busy) syncModeFromState();
    }
  });

  function exitVoice() {
    live.close();
    voice.close();
    if ($('liveDialog').open) $('liveDialog').close();
  }

  function bindVoiceCleanup() {
    document.addEventListener('visibilitychange', () => { if (document.hidden) exitVoice(); });
    window.addEventListener('pagehide', exitVoice);
    $('appearanceBtn').addEventListener('click', exitVoice, true);
    $('briefingBtn').addEventListener('click', exitVoice, true);
    $('closeDrawerBtn').addEventListener('click', exitVoice, true);
  }

  function setOrbMode(mode) {
    visualMode = mode;
    const chip = $('orbStateChip');
    chip.hidden = mode === 'Idle';
    chip.textContent = {Listening:'Listening', Thinking:'Thinking…', ReadBack:'Review draft',
      Negotiating:'Coordinating…', Speaking:'Speaking'}[mode] || '';
    $('askForm').classList.toggle('active', ['Listening','Speaking'].includes(mode));
  }

  function syncModeFromState() {
    if (!appState) return;
    if (appState.viewer.pendingProposal) setOrbMode('ReadBack');
    else setOrbMode('Idle');
  }

  // Successive tilted ellipses form the listening indicator. The mic changes its radius.
  function startCanvasEngine() {
    const canvas = $('orbCanvas');
    const ctx = canvas.getContext('2d');
    const still = matchMedia('(prefers-reduced-motion: reduce)');
    let last = -Infinity, level = 0, drawnFor = null;
    function frame(ms) {
      requestAnimationFrame(frame);
      if (!canvas.offsetWidth || ms - last < 40 || (still.matches && drawnFor === appState?.viewer.profile.id)) return;
      drawnFor = appState?.viewer.profile.id;
      last = ms;
      const analyser = live.active ? live.analyser : voice.speaking ? null : voice.analyser;
      if (analyser) analyser.getByteFrequencyData(freqData);
      const input = analyser ? freqData.reduce((a,b) => a+b,0) / (freqData.length * 145) : 0;
      level += (Math.min(1,input) - level) * .18;
      const t = still.matches ? 0 : ms / 1750;
      const pulse = visualMode === 'Speaking' ? .04 * Math.sin(t * 12) : .015 * Math.sin(t);
      ctx.setTransform(.5,0,0,.5,100,100);
      ctx.clearRect(-200,-200,400,400);
      const glow = ctx.createRadialGradient(0,0,0,0,0,195);
      glow.addColorStop(0,'#d5faff22');
      glow.addColorStop(.66,'#6a98ff33');
      glow.addColorStop(1,'#84bfff00');
      ctx.fillStyle = glow;
      ctx.fillRect(-200,-200,400,400);
      const ink = ctx.createLinearGradient(-92,-150,126,150);
      ink.addColorStop(0,'#77dbff');
      ink.addColorStop(.4,appState?.viewer.profile.theme?.accent || '#227cfc');
      ink.addColorStop(.75,appState?.viewer.profile.theme?.secondary || '#4844ec');
      ink.addColorStop(1,'#b293ff');
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.65;
      ctx.globalAlpha = .52;
      for (let i = 0; i < 92; i++) {
        const a = i * Math.PI * 2 / 92;
        const radius = 151 * (1 + pulse + level * .15 + .074 * Math.sin(3*a+t));
        ctx.beginPath();
        ctx.ellipse(12*Math.cos(2*a+t), 16*Math.sin(2*a+t), radius,
          93+36*Math.sin(2*a-t*.7), a+.25*Math.sin(t*.6), 0, Math.PI*2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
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
    document.querySelectorAll('[data-action],[data-times]').forEach(btn => { btn.disabled = value; });
    $('openInspector').disabled = value;
    $('addThirdRequest').disabled = value;
    $('startCall').disabled = value;
    for (const id of ['launchDemo','resetDemo','exitDemo','clearDemoChat','demoMaintenance']) $(id).disabled = value || !appState;
    $('geminiCall').disabled = value;
    voice.render();
  }

  function openEditor() {
    const draft = appState.viewer.pendingProposal;
    if (busy || !draft) return;
    exitVoice();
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

  async function submitConsultation(text, revisionOf, fromCall = false, liveCall = false, valid = () => true) {
    const clean = LabIntake.normalizeAddress(String(text || '').trim());
    if (!clean || busy || voice.mode === 'dictation') return;
    $('heroCard').classList.remove('expanded');
    if (!revisionOf) clearOriginal();
    voice.interrupt();
    const token = voice.epoch;
    const pending = appState.viewer.pendingProposal;
    const selecting = !revisionOf && (A.followUpIntent(clean) || A.slotChoice(clean,pending?.choices?.options) !== null);
    const continuationOf = fromCall || selecting ? pending?.id : undefined;
    setBusy(true);
    if (revisionOf) $('editStatus').textContent = 'Checking changes…';
    else if (!fromCall) $('askInput').value = '';
    setOrbMode('Thinking');
    liveStatusNote = 'Checking resources and constraints…';
    renderChatFeed();
    try {
      let message = clean;
      // A standalone paraphrase cannot see the agent's unfinished booking.
      const contextual = appState.viewer.awaitingDetails || selecting || (pending && !revisionOf)
        || LabIntake.planningHelp(clean) || LabIntake.outageMention(clean) || LabIntake.clockRange(clean)
        || LabIntake.schedulingGuard(clean) || LabIntake.availabilityQuestion(clean) || A.optionRequest(clean) || /^(?:m\d+_|[a-z])\d+[.!]?$/i.test(clean) || /\btomorrow\b/i.test(clean)
        || Object.keys(LabIntake.limits(A.normalizeIntake(LabIntake.spokenRequest(clean))).values).length > 0;
      if ((!demoStore || liveCall) && !contextual && !LabIntake.isGreeting(clean) && (reviewKey || (liveCall && hasLiveServer))) {
        const r = await fetch('/api/understand', {method:'POST',redirect:'error',
          headers:{...reviewHeaders(),'Content-Type':'application/json'},
          body:JSON.stringify({text:clean,devices:appState.devices}),signal:AbortSignal.timeout(19000)});
        if (!valid()) { liveStatusNote=''; renderChatFeed(); return; }
        if (!r.ok) {
          if (r.status===403 && reviewKey) {
            reviewKey=''; hasLiveServer=false;
            $('accessStatus').textContent='Review expired';
            throw Error('Review access expired. Reopen a valid invitation or use local scheduling. No change was made.');
          }
          throw Error(r.status===429 ? 'Review quota reached. No change was made.' : 'Gemini is unavailable. Please retry. No change was made.');
        }
        const output = await r.json();
        if (output.clarify) {
          liveStatusNote = output.clarify;
          if (!fromCall) $('askInput').value = clean;
          if (editor.open) $('editStatus').textContent = output.clarify;
          renderChatFeed();
          return output.clarify;
        }
        message = output.message;
        // Never lose a user-stated boundary, even if the model paraphrases it away.
        const limits = t => LabIntake.limits(A.normalizeIntake(t)).values;
        const before = limits(clean), after = limits(message);
        if (Object.keys(before).some(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]))) message = clean;
      }
      if (!valid()) { liveStatusNote=''; renderChatFeed(); return; }
      const res = await apiPost('/api/consult', { agentId: activeAgentId, text:message, today:LabIntake.localDate(), revisionOf, continuationOf, live:liveCall || !!reviewKey });
      liveStatusNote = '';
      appState = res.state;
      activeAgentId = appState.viewer.profile.id;
      if (revisionOf) {
        if (res.consultation.requiresConfirm) editor.close();
        else $('editStatus').textContent = 'No revised draft yet. ' + res.consultation.reply;
      }
      renderAll();
      if (liveCall) return res.consultation?.spokenReply || res.consultation?.reply;
      if (live.active && res.consultation?.reply) return live.receipt(res.consultation.reply);
      if (res.consultation?.reply && !editor.open) {
        voice.say(res.consultation.spokenReply || res.consultation.reply, token);
      }
    } catch (err) {
      syncModeFromState();
      liveStatusNote = 'Error: ' + err.message;
      if (revisionOf) $('editStatus').textContent = liveStatusNote;
      else if (fromCall) keepText(clean);
      else $('askInput').value = clean;
      renderChatFeed();
    } finally {
      setBusy(false);
      if (editor.open) editText.focus();
    }
  }

  async function handleConfirm(accept) {
    if (busy || !appState.viewer.pendingProposal) return;
    if (live.active) live.interrupt();
    else if (voice.mode === 'call') voice.interrupt();
    else exitVoice();
    const token = voice.epoch;
    const proposalId = appState.viewer.pendingProposal.id;
    setBusy(true);
    setOrbMode(accept ? 'Negotiating' : 'Idle');
    liveStatusNote = accept ? 'Coordinating with peer agents…' : 'Discarding draft…';
    renderChatFeed();
    try {
      const showResult = accept && demoStore?.openingDraft === proposalId;
      const res = await apiPost('/api/confirm', { agentId: activeAgentId, accept, proposalId });
      liveStatusNote = '';
      appState = res.state;
      activeAgentId = appState.viewer.profile.id;
      if (showResult) {
        demoStore.weekView = false;
        setView('calendar');
        $('view-calendar').scrollTop = 0;
      }
      renderAll();
      if (live.active && res.spokenSummary) live.receipt(res.spokenSummary);
      else if (res.spokenSummary) voice.say(res.spokenSummary, token);
    } catch (err) {
      syncModeFromState();
      liveStatusNote = 'Error: ' + err.message;
      renderChatFeed();
    } finally { setBusy(false); }
  }

  // Keep unsent text with its owner when a different member takes over.
  const unsent = new Map();
  function leaveMember(reset = false) {
    clearOriginal();
    outputError('');
    $('heroCard').classList.remove('expanded');
    if (reset) unsent.clear();
    else unsent.set(activeAgentId, $('askInput').value);
    $('askInput').value = '';
    liveStatusNote = '';
    $('briefingDrawer').close();
  }

  async function changeWorkspace(load, reset = false, restoreInputs = null, view = 'overview') {
    exitVoice();
    if (busy) return;
    setBusy(true);
    try {
      const next = await load();
      leaveMember(reset);
      if (restoreInputs) for (const [id, text] of restoreInputs) unsent.set(id, text);
      appState = next;
      activeAgentId = next.viewer.profile.id;
      $('askInput').value = unsent.get(activeAgentId) || '';
      if (reset) {
        selectedClashIdx = 0;
        planMode = 'after';
        calScope = 'public';
        calGroup = 'device';
        for (const [key, val] of Object.entries({planmode:planMode, calscope:calScope, calgroup:calGroup})) {
          document.querySelectorAll('[data-' + key + ']').forEach(btn => btn.classList.toggle('active', btn.dataset[key] === val));
        }
      }
      setView(view);
      renderAll();
    } catch (err) {
      liveStatusNote = 'Error: ' + err.message;
      if (reset) alert(liveStatusNote);
      renderChatFeed();
    } finally { setBusy(false); }
  }

  // A read-only view of this workspace. Protocol events are replayed, never sent here.
  const inspector = $('inspector');
  inspector.querySelector('.ix-logo').prepend(document.querySelector('.brand > svg').cloneNode(true));
  const inspectTabs = [...inspector.querySelectorAll('[data-inspect]')];
  const hues = ['#72dbb9','#bfa9fb','#ffbc64'];
  function agentMark(i) {
    const face = ['<circle cx="45" cy="50" r="36"/>',
      '<rect x="10" y="15" width="70" height="68" rx="19"/>',
      '<path d="M33 14Q45 1 57 14Q75 10 77 29Q94 40 81 56Q85 75 66 76Q55 92 42 81Q26 90 19 74Q1 70 9 53Q-1 36 15 29Q16 10 33 14Z"/>'][i%3];
    return `<svg class="ix-bot" aria-hidden="true" viewBox="0 0 90 90" stroke="#132f2c" stroke-width="3.4" fill="${hues[i%3]}">
      ${i%3===2?'':`<path d="M45 18V7"/><circle cx="45" cy="6" r="4"/>`}${face}
      <rect x="20" y="32" width="50" height="34" rx="16" fill="#fffdf7"/>
      <path d="M34 44v5m22-5v5m-16 4q5 7 10 0" stroke-linecap="round" fill="none"/></svg>`;
  }
  function ixPerson(directory, id) {
    const index = directory.findIndex(m => m.id === id);
    const person = directory[index];
    return { name:esc(agentLabel(person)), mark:agentMark(index), color:hues[index % hues.length] };
  }

  function ixCount(n, label) {
    return `${n} ${label}${n === 1 ? '' : 's'}`;
  }

  function systemMap(state) {
    const {directory, viewer, negotiation:n} = state;
    const pending = viewer.pendingProposal;
    const first = directory.slice(0,3);
    const team = first.map((m,i) => {
      const draft = pending && m.id === viewer.profile.id;
      const status = draft && !m.taskCount ? 'Draft' : `${m.taskCount} confirmed${draft ? ' + draft' : ''}`;
      return `<div class="ix-member" style="--step:${i}">${agentMark(i)}<div><b>${esc(agentLabel(m))}</b><small>${status}</small></div></div>`;
    }).join('');
    const wire = reverse => `<svg class="ix-wire" aria-hidden="true" viewBox="0 0 100 300" preserveAspectRatio="none">${first.map((m,i)=>{
      const y=150+((i+.5)/first.length-.5)*300;
      const path = reverse ? `M0 ${y} C48 ${y} 52 150 100 150` : `M0 150 C48 150 52 ${y} 100 ${y}`;
      if (reverse && !m.taskCount) return `<path class="ix-held" d="${path}"/>`;
      return `<path d="${path}"/><path class="ix-signal" d="${path}" stroke="${hues[i%3]}"/>`;
    }).join('')}</svg>`;
    const blocked=n.remainingClashesCount || n.auditErrors.length || n.missedDeadlines.length || state.publicCalendar.length<state.totalTasksCount;
    const wave = Array.from({length:21},(_,i)=>`<i style="height:${10+Math.round(Math.abs(Math.sin(i*.51)*Math.cos(i*.14))*50)}px;animation-delay:${i*43}ms"></i>`).join('');
    return `<div class="ix-intro"><div><h2>Who makes the decision?</h2>
      <p>${ixCount(state.totalTasksCount,'confirmed request')}${pending ? ` · ${esc(agentLabel(viewer.profile))}’s draft awaits approval` : ''}</p></div></div>
      <div class="ix-map">
        <div class="ix-stage"><div class="ix-wave" aria-hidden="true">${wave}</div><b>Voice or text</b><small>Gemini Live / text</small></div>
        <div class="ix-gate"><strong>${icon('edit')}</strong><b>Human approval</b></div>
        ${wire(false)}<div class="ix-team" role="group" aria-label="Personal agents">${team}${directory.length>3?`<small>+ ${directory.length-3} more agents</small>`:''}</div>${wire(true)}
        <div class="ix-stage"><div class="ix-core">${icon('branches')}</div><b>Coordinator</b><small>Checks constraints</small></div><div class="ix-arrow">${icon('arrow')}</div>
        <div class="ix-stage"><div class="ix-core${blocked?' ix-warn':''}">${icon(blocked?'exchange':'calendar')}</div><b>${blocked?'Review needed':'Team calendar'}</b><small>${blocked ? `${n.remainingClashesCount} unresolved · ${ixCount(n.auditErrors.length,'rule error')}` : ixCount(state.publicCalendar.length,'booking')}</small></div>
      </div>`;
  }

  // Use the recorded before/after pair, not the final calendar of a later round.
  function roundTimeline(sc, directory) {
    const times = sc.contenders.flatMap(c => [c.beforeStart,c.afterStart ?? c.beforeStart]);
    const first = Math.min(...times);
    const end = Math.max(...sc.contenders.map(c=>Math.max(c.beforeStart,c.afterStart ?? c.beforeStart)+c.duration));
    const sameDay = Math.floor(first/E.perDay)===Math.floor((end-1)/E.perDay);
    const width = end-first;
    const span = sameDay && width<=10 && sc.contenders.every(c=>c.duration/width>=.2);
    const pos = s => (s-first)*100/width;
    const ticks = [...new Set([...times,...sc.contenders.map(c=>(c.afterStart ?? c.beforeStart)+c.duration),end])].sort((x,y)=>x-y);
    const time = s => E.at(s-Math.floor(first/E.perDay)*E.perDay);
    const names = sc.contenders.map(c=>ixPerson(directory,c.agent));
    const lanes = sc.contenders.map((c,i)=>{
      const {mark,name,color}=names[i];
      const to=c.afterStart ?? c.beforeStart;
      const moved=to!==c.beforeStart;
      const label = `<div class="ix-who">${mark}<b>${name}</b></div>`;
      if (!span) return `${label}<div class="ix-fallback">${esc(A.formatSlot(c.beforeStart,c.duration))}${moved?` → ${esc(A.formatSlot(to,c.duration))}`:''}</div>`;
      const range = `${time(to)}–${time(to+c.duration)}`;
      return `${label}<div class="ix-lane" style="--paint:${color};--start:${pos(c.beforeStart)}%;--finish:${pos(to)}%;--length:${c.duration*100/width}%">
        ${moved?'<div class="ix-ghost" aria-hidden="true"></div>':''}<div class="ix-slot${moved?' ix-slide':''}"><span>${range}</span></div></div>`;
    }).join('');
    const axis = span?`<div class="ix-date">${esc(A.DAY_NAMES[Math.floor(first/E.perDay)])}</div><div class="ix-ruler">${ticks.map(x=>`<span style="left:${pos(x)}%">${time(x)}</span>`).join('')}</div>`:'';
    return `<div class="ix-chart${span?'':' ix-long'}">${axis}${lanes}</div>`;
  }

  function decisionTrace({negotiation:n,directory}) {
    const scenes = n.clashScenes || [];
    const sc = scenes[selectedClashIdx];
    if (!sc) return '<div class="ix-intro"><h2>No conflicts to review</h2></div>';
    const name = id => esc(agentLabel(directory.find(m=>m.id===id)));
    const choices = scenes.map((item,i)=>`<button data-round="${i}" aria-pressed="${i===selectedClashIdx}">${item.round ? `Round ${item.round}`:'Round limit'}${item.status==='unresolved'?' · Review':''}</button>`).join('');
    const events = n.rawLog.filter(m=>m.body.clash===sc.id);
    const track = events.map((e,i)=>`<span style="--step:${i}">${esc(e.type)}</span>`).join('<i aria-hidden="true"></i>');
    const offer = events.find(e=>e.type==='OFFER');
    const committed = sc.status==='committed' && offer && events.some(e=>e.type==='COMMIT');
    const slot = offer?.body.alternative;
    const title = committed ? `${name(sc.yielder)} moves to ${E.at(slot.start%E.perDay)}` : 'This overlap needs review';
    let why = sc.reasonCode==='ROUND_LIMIT' ? 'Round limit reached.' : 'Both requests need the same slot.';
    if (committed) why = sc.reasonCode==='ONLY_FEASIBLE' ? `${name(sc.winner)} has one feasible slot.` : esc(sc.whySummary);
    const heading = `<div class="ix-intro"><div><h2>${title}</h2><p>${esc(sc.device)} · ${why}</p></div><div class="ix-choices">${choices}</div></div>`;
    const flow = `<div class="ix-track" aria-label="Protocol events">${track || 'Round limit'}</div>`;
    if (!committed) return heading + flow + roundTimeline(sc,directory);
    const sameDay = label => label.startsWith(A.DAY_NAMES[Math.floor(slot.start/E.perDay)]+' · ');
    const options = (sc.alternativesRejected||[]).map(o=>{
      const label = sameDay(o.slotLabel) ? o.slotLabel.split(' · ')[1].split('–')[0] : o.slotLabel;
      return `<span title="${esc(o.reason)}">${esc(label)}</span>`;
    }).join('');
    return heading + flow + roundTimeline(sc,directory) + `<div class="ix-options"><b>${ixCount(sc.moveStats.feasible,'feasible start')}</b>
      <strong>${E.at(slot.start%E.perDay)} · Lowest cost</strong>${options}</div>`;
  }

  function creditLedger({negotiation:n,directory}) {
    const transfers = n.rawLog.filter(e=>e.type==='COMMIT' && e.body.deltaCredits>0);
    const groups = new Map();
    for (const event of transfers) {
      const from = event.body.winner;
      if (!groups.has(from)) groups.set(from,[]);
      groups.get(from).push(event);
    }
    const balance = id => {
      const {name,mark}=ixPerson(directory,id);
      const delta=n.creditDelta[id]||0, total=n.finalCredits[id];
      return `<div class="ix-balance">${mark}<div><b>${name}</b><div class="ix-tally"><span>${total-delta}</span> ${icon('arrow')} <strong>${total}</strong></div></div></div>`;
    };
    const flows = [...groups].map(([from,list])=>{
      const branches=list.map(({body,round},i)=>{
        const y=(i+.5)*100/list.length;
        const path=`M0 50 C36 50 34 ${y} 72 ${y} H100`;
        return `<div class="ix-payment" style="--step:${i};--receiver:${ixPerson(directory,body.yielder).color}">
          <svg class="ix-branch" aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none"><path d="${path}"/><path class="ix-pulse" d="${path}"/></svg>
          <div class="ix-transfer"><span>Round ${round}</span>${ixCount(body.deltaCredits,'credit')}${icon('arrow')}</div>
          ${balance(body.yielder)}</div>`;
      }).join('');
      return `<div class="ix-flow">${balance(from)}<div class="ix-payments">${branches}</div></div>`;
    }).join('');
    const rule = `<details class="ix-rule"><summary>Scoring rule</summary>
      <b>Priority = added cost + 0.25 × (credits − 10)</b>
      <p>When both agents can move and deadline priority ties, credits influence the decision. Each plan starts from base credits.</p></details>`;
    return `<div class="ix-intro"><div><h2>Fairness credits</h2><p>${ixCount(transfers.length,'transfer')} in this plan</p></div></div>
      <div class="ix-ledger">${flows || '<p>Balances unchanged.</p>'}</div>${rule}`;
  }

  function inspect(key) {
    const n = appState.negotiation;
    const content = {map:systemMap, trace:decisionTrace, credits:creditLedger};
    for (const tab of inspectTabs) tab.setAttribute('aria-pressed',String(key===tab.dataset.inspect));
    $('inspectorBody').innerHTML = content[key](appState);
    $('inspectorBody').scrollTop=0;
    $('inspectorNext').hidden = key==='credits';
    $('inspectorNext').textContent = key==='map' ? 'Trace decisions →' : 'See credit ledger →';
    $('inspectorNext').dataset.next = key==='map' ? 'trace' : 'credits';
    $('inspectSummary').textContent = key==='trace'
      ? `${ixCount(n.initialClashesCount,'initial conflict')} · ${ixCount(n.roundsUsed,'round')} · ${n.remainingClashesCount} unresolved`
      : `${appState.devices.join(' · ')} · ${ixCount(appState.directory.length,'agent')}`;
  }
  $('openInspector').onclick = () => {
    if (!appState || busy || !demoStore) return;
    exitVoice();
    const n = appState.negotiation;
    if (n.remainingClashesCount && n.clashScenes[selectedClashIdx]?.status!=='unresolved') {
      selectedClashIdx = Math.max(0,n.clashScenes.findIndex(c=>c.status==='unresolved'));
      renderNegotiationView(n);
    }
    inspect($('view-negotiation').hidden ? 'map' : 'trace');
    inspector.showModal();
  };
  for (const tab of inspectTabs) tab.onclick=()=>inspect(tab.dataset.inspect);
  $('inspectorNext').onclick=()=>inspect($('inspectorNext').dataset.next);
  $('inspectorBody').onclick=e=>{
    const btn=e.target.closest('[data-round]');
    if (!btn) return;
    selectedClashIdx=Number(btn.dataset.round);
    renderNegotiationView(appState.negotiation);
    inspect('trace');
    $('inspectorBody').querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
  };
  $('closeInspector').onclick=$('backToLab').onclick=()=>inspector.close();
  inspector.onclose=()=>{ if (!inspector.open) $('inspectorBody').replaceChildren(); };

  function startDemo() {
    if (!appState || busy) return;
    return changeWorkspace(async () => {
      const next = await prepareDemo();
      if (!demoStore) {
        const inputs = new Map(unsent);
        inputs.set(activeAgentId, $('askInput').value);
        if (useLocalFallback) localStore.saveTab(activeAgentId, inputs);
        regularWorkspace = {state:appState, inputs, alertHidden:$('recoveryAlert').hidden};
      }
      $('recoveryAlert').hidden = true;
      demoStore = next.store;
      $('view-calendar').scrollTop = 0;
      return next.state;
    }, true, null, 'calendar');
  }

  $('addThirdRequest').onclick = () => {
    if (!demoStore || demoStore.invitedId || busy) return;
    return changeWorkspace(async () => {
      const state = await demoStore.inviteLastMember();
      selectedClashIdx = 0;
      $('demoCast').innerHTML = competition.members.map(({name,deadline,portrait}) => `
        <div class="demo-person">
          <img src="${esc(portrait)}" width="63" height="65" alt="">
          <div><strong>${esc(name)}</strong> <span>by <b>${esc(deadline.toUpperCase())}</b></span></div>
        </div>`).join('');
      return state;
    });
  };
  $('toggleDemoWeek').onclick = () => {
    if (!demoStore || busy) return;
    demoStore.weekView = !demoStore.weekView;
    setView('calendar');
  };

  $('launchDemo').onclick = () => {
    if (!demoStore) startDemo();
  };
  $('resetDemo').onclick = () => {
    if (demoStore) startDemo();
  };
  $('exitDemo').onclick = () => {
    if (!demoStore || busy) return;
    const prior = regularWorkspace;
    return changeWorkspace(async () => {
      const state = prior.state;
      demoStore = regularWorkspace = null;
      $('recoveryAlert').hidden = prior.alertHidden;
      return state;
    }, true, prior.inputs);
  };
  // Same intake and manual confirmation as a typed report. No model, no scripted outcome.
  $('demoMaintenance').onclick = () => {
    if (!demoStore || busy || appState.viewer.pendingProposal) return;
    exitVoice();
    if ($('askInput').value.trim() && !confirm('Replace the unsent message with the maintenance report?')) return;
    setView('overview');
    const {day,from,to} = competition.maintenance;
    const dayName = ['Monday','Tuesday','Wednesday','Thursday','Friday'][day];
    return submitConsultation(`The ${competition.device} is under maintenance on ${dayName} from ${from}:00 to ${to}:00.`);
  };
  $('clearDemoChat').onclick = () => {
    if (!demoStore || busy) return;
    exitVoice();
    if (!confirm('Clear this demo member’s messages? Bookings and the current draft will stay.')) return;
    const input = $('askInput').value;
    leaveMember();
    $('askInput').value = input;
    appState = demoStore.clearDemoChat(activeAgentId);
    setView('overview');
    renderAll();
  };

  function switchStudent(agentId) {
    return changeWorkspace(() => apiGetState(agentId));
  }

  function addNewMember() {
    if (busy || !appState) return;
    exitVoice();
    $('memberName').value = '';
    $('memberDialog').showModal();
  }
  $('newMember').onclick = addNewMember;
  $('cancelMember').onclick = () => $('memberDialog').close();
  $('memberForm').onsubmit = e => {
    e.preventDefault();
    const name = $('memberName').value.trim();
    $('memberDialog').close();
    changeWorkspace(async () => (await apiPost('/api/member/add', {name})).state);
  };

  function renderWarnings() {
    const neg = appState.negotiation;
    const placed = appState.publicCalendar.length;
    const problems = A.scheduleIssues(neg);
    const warning = $('scheduleWarning');
    warning.textContent = [placed < appState.totalTasksCount ? (appState.totalTasksCount - placed) + ' unscheduled' : '', problems].filter(Boolean).join(' / ');
    warning.hidden = !warning.textContent;
  }

  function renderChatFeed() {
    if (!appState) return;
    const feed = $('chatFeed');
    const heroCard = $('heroCard');
    const viewer = appState.viewer;
    const prof = viewer.profile;
    const pending = viewer.pendingProposal;

    const hasConversation = prof.chat.some(m => m.role === 'user' || m.kind === 'report') || Boolean(liveStatusNote) || Boolean(pending);
    heroCard.classList.toggle('compact', hasConversation);
    feed.hidden = !hasConversation;
    const items = prof.chat.filter(m => m.kind !== 'greeting').map(m => {
      if (m.role === 'user') {
        return `<div class="msg-user">${esc(m.text)}</div>`;
      }
      const showConfirm = pending && m.proposalId === pending.id;
      const choices = showConfirm && pending.choices;
      const canSuggest = showConfirm && !choices && pending.items.length === 1 && pending.items[0].kind === 'add_task';
      const askTimes = '<button type="button" class="btn-ghost" data-times="Show time options">Find times</button>';
      return `
        <div class="msg-agent ${m.kind === 'report' ? 'schedule-report' : ''} ${showConfirm ? 'readback' : ''}">
          <span class="agent-dot"></span>
          <div class="agent-body">
            <div>${esc(choices ? choices.prompt : m.text)}</div>
            ${!pending && viewer.canSuggest && m === prof.chat.at(-1) ? `<div class="confirm-inline">${askTimes}</div>` : ''}
            ${choices ? `<div class="time-options" role="group" aria-label="Available start times">
              ${choices.options.map((slot,i) => `<button type="button" data-times="Option ${i+1}" aria-pressed="${choices.selected===i}">
                <span>${i+1}</span>${esc(A.formatSlot(slot,choices.duration))}</button>`).join('')}
              </div><small class="time-hint">${choices.selected === null ? 'Choose by number or start time. Your calendar is unchanged.' : 'Only confirmation sends this request to the other agents.'}</small>` : ''}
            ${showConfirm ? `
              <div class="confirm-inline">
                ${choices && choices.selected === null ? '' : '<button type="button" class="btn-accent" data-action="confirm-yes">Confirm &amp; coordinate</button>'}
                ${canSuggest ? askTimes : ''}
                <button type="button" class="btn-ghost" data-action="edit-request" aria-haspopup="dialog">Edit</button>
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
    // The replay and call controls resize the feed at the end of this turn.
    requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight; });
  }

  // Only directory cards and published bookings enter the shared network.
  function agentLabel(d) {
    const same = appState.directory.filter(m => m.name.toLowerCase() === d.name.toLowerCase());
    return same.length > 1 ? `${d.name} (${same.findIndex(m => m.id === d.id)+1})` : d.name;
  }

  function renderNetwork(prof, neg) {
    const team = appState.directory;
    const current = team.find(d => d.id === prof.id);
    const owner = agentLabel(current);
    const title = appState.labName;
    $('workspaceLabel').textContent = !title || title === 'New Shared Workspace' ? 'Team workspace' : title;
    $('heroSub').textContent = `${owner}’s agent`;
    $('agendaOwner').textContent = `${owner}’s schedule`;
    $('agendaBtn').title = `View ${owner}’s schedule`;
    $('agendaBtn').setAttribute('aria-label', $('agendaBtn').title);
    $('personalCal').textContent = owner;
    $('askInput').placeholder = `Message ${owner}’s agent…`;
    $('askInput').setAttribute('aria-label', $('askInput').placeholder);
    $('studentSwitcher').innerHTML = team.map(d => `
      <button class="stu-chip ${d.id === prof.id ? 'active' : ''}" data-student="${esc(d.id)}"
        aria-pressed="${d.id === prof.id}" title="Switch to ${esc(agentLabel(d))}’s agent">
        <span class="ava" style="--member:${esc(d.theme.accent)}">${esc(d.theme.initials)}</span>
        <span>${esc(agentLabel(d))}’s agent</span>
      </button>`).join('');
    const index = team.indexOf(current);
    const size = narrow.matches ? 3 : 5;
    const start = Math.max(0, Math.min(team.length-size, index-Math.floor(size/2)));
    const shown = team.slice(start, start+size);
    if (team.length === 1) shown.push(null);
    $('networkHint').textContent = team.length === 1 ? 'Each member has an agent. Together, they coordinate one team calendar.'
      : shown.length < team.length ? `Showing ${shown.length} of ${team.length} agents. Select any member in the sidebar.`
      : 'Choose an agent to plan for a member. Confirmed bookings go to the team calendar.';
    $('graph').style.setProperty('--count',shown.length);
    $('nodes').innerHTML = shown.map(d => {
      if (!d) return `<button class="add-node"><span class="node-plus">${icon('plus')}</span><strong>Add member</strong><small>Connect an agent</small></button>`;
      const selected = d.id === prof.id;
      const booked = appState.publicCalendar.filter(b => b.agent === d.id).length;
      const lines = Array.from({length:30},(_,i) => `<ellipse cx="40" cy="40" rx="${29+4*Math.sin(i*.42)}" ry="${17+6*Math.cos(i*.41)}" transform="rotate(${i*12} 40 40)" />`).join('');
      return `<button class="agent-choice" style="--member:${esc(d.theme.accent)}" data-student="${esc(d.id)}" aria-pressed="${selected}" title="Open ${esc(agentLabel(d))}’s agent">
        <span class="agent-art"><svg viewBox="0 0 80 80" aria-hidden="true">${lines}</svg><b>${esc(d.theme.initials)}</b></span>
        <strong>${esc(agentLabel(d))}’s agent</strong>
        <small>${selected ? 'Selected' : booked ? `${booked} booking${booked === 1 ? '' : 's'}` : 'No bookings'}</small>
      </button>`;
    }).join('');
    $('nodes').querySelector('.add-node')?.addEventListener('click',addNewMember);
    $('edges').innerHTML = shown.map((d,i) => {
      const x = 600*(i+.5)/shown.length;
      const path = `M${x} 2 C${x} 45 300 22 300 68`;
      return `<g stroke="${esc(d?.theme.accent || 'var(--sub)')}" opacity="${d ? 1 : .4}">
        <path d="${path}" ${d ? '' : 'stroke-dasharray="4 5"'} />
        <circle cx="${x}" cy="3" r="2.5" fill="var(--paper)"/></g>`;
    }).join('');
    const mine = neg.clashScenes.filter(sc => sc.contenders.some(c => c.agent === prof.id));
    const scene = mine.find(sc => sc.status === 'unresolved') || mine[0];
    const names = scene?.contenders.map(c => agentLabel(team.find(d => d.id === c.agent))).join(' ↔ ');
    $('teamUpdate').innerHTML = scene ? `<button data-view="negotiation" data-scene="${neg.clashScenes.indexOf(scene)}">${icon('exchange')}<span>${esc(names)} · ${esc(scene.device)}</span><b>${scene.status === 'unresolved' ? 'Review conflict' : 'View exchange'}</b>${icon('arrow')}</button>`
      : `<button data-view="calendar">${icon('calendar')} Team calendar ${icon('arrow')}</button>`;
    $('teamUpdate').hidden = !scene;
  }

  function renderAll() {
    $('outageReceipt').hidden = true;
    $('outageReceipt').textContent = '';
    if (!appState) return;
    const viewer = appState.viewer;
    const prof = viewer.profile;
    const neg = appState.negotiation;
    activeAgentId = prof.id;
    unsent.delete(activeAgentId);
    $('launchDemo').hidden = !!demoStore;
    $('launchDemo').disabled = busy;
    $('demoControls').hidden = !demoStore;
    const {day,from,to} = competition.maintenance;
    const start = day*E.perDay + (from-8)*2;
    const end = day*E.perDay + (to-8)*2;
    $('demoMaintenance').hidden = !demoStore || !!viewer.pendingProposal ||
      appState.totalTasksCount < competition.members.length ||
      appState.outages.some(o => o.device === competition.device && o.start < end && o.end > start);
    $('openInspector').hidden = !demoStore;
    $('demoBrief').hidden = !demoStore?.openingDraft || viewer.pendingProposal?.id !== demoStore.openingDraft;
    if (!demoStore?.openingDraft) $('demoCast').replaceChildren();
    $('resetWorkspaceBtn').hidden = !!demoStore;
    if (demoStore) {
      $('recoveryNote').textContent = 'Temporary demo. Exit or reload to return to your regular workspace.';
    } else if (useLocalFallback) localStore.saveTab(activeAgentId);
    else {
      $('recoveryNote').textContent='This workspace stays on the local server until you reset it or restart the server.';
      try { sessionStorage.setItem('labpal:viewer',activeAgentId); } catch {}
    }

    if (prof.theme?.accent) {
      document.documentElement.style.setProperty('--agent-accent', prof.theme.accent);
    }

    renderNetwork(prof, neg);

    voice.render();

    renderWarnings();
    renderChatFeed();
    renderOverviewRight(neg, prof, viewer.explanations);
    renderNegotiationView(neg);
    renderCalendarView(neg, prof, viewer.explanations);
    if ($('briefingDrawer').open) renderBriefingDrawer();
  }

  function renderOverviewRight(neg, prof, explanations) {
    const shortLabel = agentLabel(prof);
    $('agendaHeading').textContent = `${shortLabel}’s schedule`;
    $('overviewPlanToggle').hidden = prof.tasks.length === 0;

    if (!prof.tasks.length && !prof.unavailable.length) {
      $('agendaSub').textContent = 'No bookings yet';
      $('overviewAgendaList').innerHTML = '<p class="empty-line">Confirm a request to see it here.</p>';

      return;
    }

    const firstDate = appState.formattedDates?.[0] || appState.labStart;
    $('agendaSub').textContent = planMode === 'after'
      ? `From ${firstDate}`
      : `From ${firstDate} · Before coordination`;

    const slots = planMode === 'after' ? neg.finalSlots : neg.viewerSoloSlots;
    const blocks = prof.unavailable.map(b => ({start:b.day * 20 + b.start, duration:b.end - b.start, label:b.reason}));
    const sorted = [...prof.tasks.map(t => ({...t, start:slots[t.id]})), ...blocks]
      .sort((a, b) => (a.start ?? 999) - (b.start ?? 999));

    $('overviewAgendaList').innerHTML = sorted.map((t, i) => {
      const s = t.start;
      if (!t.id) return `<div class="tl-item"><span class="tl-dot"></span>
        <div class="tl-time">${esc(A.formatSlot(s,t.duration))}</div>
        <p class="tl-desc">Busy${t.label ? ' · ' + esc(t.label) : ''}</p></div>`;
      const soloS = neg.viewerSoloSlots[t.id];
      const moved = planMode === 'after' && s !== undefined && soloS !== undefined && s !== soloS;
      const reason = explanations[t.id] || '';
      const bounds = [t.ready!=null ? 'Earliest start '+A.formatSlot(t.ready) : '',
        t.hard && t.deadline!=null ? 'Finish by '+A.DAY_NAMES[Math.floor((t.deadline-1)/20)]+' '+E.at((t.deadline-1)%20+1) : '',
        t.deps.length ? 'After '+t.deps.join(', ') : ''].filter(Boolean).join(' · ');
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
            ${bounds ? `<br><small>${esc(bounds)}</small>` : ''}
            ${s != null && !appState.viewer.pendingProposal && !appState.viewer.awaitingDetails ? `<br><button type="button" class="btn-ghost" data-times="Show time options for ${esc(t.id)}">Find other times</button>` : ''}
            ${planMode === 'after' && reason ? `<br><small style="color:light-dark(#075985, #7dd3fc)">${esc(reason)}</small>` : ''}
          </p>
        </div>
      `;
    }).join('');

  }

  function renderNegotiationView(neg) {
    const active = appState.readyAgentsCount >= 2 || neg.initialClashesCount > 0 || appState.outages?.length > 0;
    $('negEmpty').hidden = active;
    $('negResults').hidden = !active;
    $('reportOutageBtn').hidden = !appState.devices.length;
    $('meetingStatsLine').textContent = active
      ? `${neg.initialClashesCount} initial conflict${neg.initialClashesCount === 1 ? '' : 's'} · ${neg.remainingClashesCount} unresolved · ${neg.roundsUsed} round${neg.roundsUsed === 1 ? '' : 's'}` : '';
    if (!active) {
      for (const id of ['meetingAvatars','clashTabs','clashSceneDetail','fullNegLog','exchange']) $(id).replaceChildren();
      return;
    }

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

    const memberName = id => agentLabel(appState.directory.find(d => d.id === id));
    const selected = scenes[selectedClashIdx];
    const review = selected?.status === 'unresolved';
    const events = selected ? neg.rawLog.filter(m => m.body.clash === selected.id) : [];
    const messages = events.filter(m => ['OFFER','ACCEPT'].includes(m.type));
    $('exchange').innerHTML = messages.map(m => {
      const from = appState.directory.find(d => d.id === m.from);
      const offer = m.type === 'OFFER';
      const slot = offer ? m.body.alternative : m.body;
      const when = A.formatSlot(slot.start,slot.end-slot.start);
      const original = offer ? m.body.release : null;
      const detail = original ? `${esc(A.formatSlot(original.start,original.end-original.start))} → ${esc(when)}` : esc(when);
      return `<article class="handoff ${offer ? 'proposed':'accepted'}" style="--sender:${esc(from.theme.accent)}">
        <small>${offer?'01 · PROPOSAL':'02 · ACCEPTANCE'}</small>
        <div><span class="ava" style="--member:${esc(from.theme.accent)}">${esc(from.theme.initials)}</span>
          <strong>${esc(memberName(m.from))}’s agent</strong> ${icon('arrow')} ${esc(memberName(m.to))}’s agent</div>
        <p>${offer ? 'Proposed moving ' + esc(memberName(m.to)) + '’s booking on ' + esc(selected.device)
          : 'Accepted the new time. It meets the booking constraints.'}</p><b>${detail}</b>
      </article>`;
    }).join('') || '<p class="empty-line">No offers exchanged for this plan.</p>';
    if (review) {
      $('exchange').innerHTML = `<div class="deal review">
        <small>${selected.round ? 'ROUND ' + selected.round + ' · ESCALATED' : 'ROUND LIMIT REACHED'}</small>
        <h4>No agreement on ${esc(selected.device)}</h4>
        <p>${selected.reasonCode === 'ESCALATED'
          ? 'Neither agent found an alternative that met the scheduling constraints.'
          : 'Negotiation ended before the agents could review this overlap.'}</p>
        <p>Check equipment availability or revise one request with its owner.</p>
        <button data-view="calendar">Open team calendar ${icon('arrow')}</button></div>`;
    } else if (events.some(m => m.type === 'COMMIT')) {
      $('exchange').insertAdjacentHTML('beforeend', `<div class="deal"><small>03 · TEAM CALENDAR</small>
        <h4>${esc(selected.device)} · Current plan</h4>
        ${neg.remainingClashesCount ? '<p class="warning">Other conflicts still need review.</p>' : ''}
        ${selected.contenders.map(c => `<p>${esc(memberName(c.agent))}<b>${esc(A.formatSlot(neg.finalSlots[c.task],c.duration))}</b></p>`).join('')}
        <button data-view="calendar">Open team calendar ${icon('arrow')}</button></div>`);
    }
    if (!scenes.length) {
      $('clashTabs').innerHTML = '';
      $('clashSceneDetail').innerHTML = `<p class="empty-line">${neg.remainingClashesCount ? 'Unresolved conflict. Review the requests or availability.' : appState.totalTasksCount ? 'The current requests fit without any overlaps.' : 'No overlapping bookings yet. This view shows each agent’s response when two members request the same equipment at the same time.'}</p>`;
    } else {
      $('clashTabs').innerHTML = scenes.map((sc, idx) => `
        <button type="button" class="clash-tab ${idx === selectedClashIdx ? 'active' : ''}" aria-pressed="${idx === selectedClashIdx}" data-clashidx="${idx}">
          <strong class="${sc.status === 'unresolved' ? 'warning' : 'agreed'}">${sc.status === 'unresolved' ? 'Needs review' : 'Agreed'} · ${sc.round ? 'Round ' + sc.round : 'Round limit'}</strong>
          ${esc(sc.device)} · ${esc(sc.contenders.map(c => memberName(c.agent)).join(' ↔ '))}
        </button>
      `).join('');

      const sc = selected;
      const slots = (key, title, color) => `<div class="scene-box">
        <h4>${title}</h4>
        ${sc.contenders.map(c => `<div class="bar-row">
          <span class="bar-time">${esc(A.formatSlot(c[key], c.duration))}</span>
          <strong>${esc(memberName(c.agent))}</strong> · ${esc(c.task)}
          <div class="bar-track"><div class="bar-fill" style="left:${(c[key] % 20) * 5}%;width:${c.duration * 5}%;background:${color}"></div></div>
        </div>`).join('')}
      </div>`;
      $('clashSceneDetail').innerHTML = slots('beforeStart',
        (review ? 'Still overlapping' : 'Before') + ' · ' + esc(sc.device) + ' · ' + esc(sc.overlapWindow), '#fb7185');
      if (!review) {
        const stats = sc.moveStats;
        let selection = '';
        if (stats?.feasible) {
          const alternatives = stats.feasible===1 ? 'Only one feasible start remained.' :
            'Of '+stats.feasible+' feasible start times, the agent chose the lowest-cost plan. Ties favor fewer changes, then an earlier start.';
          selection = '<p class="tl-desc">'+esc(alternatives)+' '+stats.shifted+' booking'+(stats.shifted===1?'':'s')+' moved in this plan.</p>';
        }
        $('clashSceneDetail').insertAdjacentHTML('beforeend',
          slots('afterStart', 'After round ' + sc.round, '#34d399') + `
          <div class="scene-box decision">
            <h4>Why the slot changed</h4>
            <p class="tl-desc">${esc(sc.whySummary)}</p>
            <p class="tl-desc">${esc(memberName(sc.winner))} kept the slot. ${esc(memberName(sc.yielder))} moved${sc.bid ? ' and received ' + sc.bid + ' credit' + (sc.bid === 1 ? '' : 's') : ''}.</p>
            ${selection}
            ${sc.alternativesRejected?.length ? `<details><summary>Other times considered</summary>
              ${sc.alternativesRejected.map(alt => `<p class="tl-desc">${esc(alt.slotLabel)} · ${esc(alt.reason)}</p>`).join('')}
            </details>` : ''}
          </div>`);
      }
    }

    if (!neg.timeline.length) {
      $('fullNegLog').innerHTML = '<p class="empty-line">Protocol transcript appears once bookings are submitted.</p>';
    } else {
      $('fullNegLog').innerHTML = neg.timeline.map(ev => `
        <div class="tl-item">
          <span class="tl-dot ${ev.type === 'COMMIT' || ev.type === 'PLAN' ? 'active' : ev.type === 'CLASH' ? 'clash' : 'offer'}"></span>
          <div class="tl-time">${ev.round ? 'Round ' + esc(ev.round) : 'Intake'} · ${esc(ev.type.toLowerCase())}</div>
          <p class="tl-desc">${esc(ev.summary)}</p>
        </div>
      `).join('');
    }
  }

  // Project the same public bookings as the full calendar. A modified workspace
  // with a different resource or day falls back to the regular week view.
  function renderDemoDay(isPersonal) {
    const panel = $('demoDay');
    const toggle = $('toggleDemoWeek');
    const invite = $('addThirdRequest');
    const day = competition.maintenance.day;
    const {publicCalendar, outages, negotiation:n, totalTasksCount} = appState;
    const onDay = b => b.device === competition.device && Math.floor(b.start/E.perDay) === day;
    const available = demoStore && publicCalendar.length && publicCalendar.every(onDay) && outages.every(onDay);
    const visible = available && !demoStore.weekView && !isPersonal;
    toggle.hidden = !available;
    toggle.textContent = visible ? 'Week view' : 'Day view';
    invite.hidden = !demoStore || !!demoStore.invitedId || isPersonal;
    panel.hidden = !visible;
    $('calendarTables').hidden = !!visible;
    $('utilization').hidden = !!visible || !publicCalendar.length;
    if (!visible) { panel.replaceChildren(); return; }

    const review = n.remainingClashesCount || n.auditErrors.length || n.missedDeadlines.length || publicCalendar.length < totalTasksCount;
    const rows = [...publicCalendar, ...outages].sort((a,b)=>a.start-b.start).map(b=>{
      const person = b.agent && appState.directory.find(m=>m.id===b.agent);
      const profile = person && competition.members.find(m=>m.name===person.name);
      const image = profile ? `<img src="${esc(profile.portrait)}" alt="" width="60" height="60">` : icon(person?'team':'clock');
      const from = b.start % E.perDay;
      const to = person ? from+b.duration : b.end-day*E.perDay;
      const old = demoStore.previousSlots?.[b.id];
      let change = '';
      if (person && !review) {
        if (!demoStore.previousSlots) change = 'Confirmed';
        else if (old == null) change = 'New request';
        else if (old !== b.start) change = `Was ${Math.floor(old/E.perDay)===day ? E.at(old%E.perDay) : esc(A.formatSlot(old))}`;
      }
      return `<li class="demo-run${person?'':' closed'}">
        <time datetime="${E.at(from)}">${E.at(from)}–${E.at(to)}</time><div>${image}<strong>${person?esc(agentLabel(person)):'Maintenance'}</strong></div><span>${change}</span></li>`;
    }).join('');
    panel.innerHTML = `<header><h3>${esc(competition.device)} · ${esc(appState.formattedDates[day])}</h3>
      <span class="${review?'warning':''}">${ixCount(publicCalendar.length,'booking')} · ${review?'Needs review':'No overlaps'}</span></header>
      <ol>${rows}</ol>`;
  }

  function renderCalendarView(neg, prof, explanations) {
    const isPersonal = calScope === 'personal';
    const shortLabel = agentLabel(prof);
    const dates = appState.formattedDates || appState.dayNames;

    const empty = !appState.totalTasksCount && !appState.outages?.length && !prof.unavailable.length;
    $('calTitle').textContent = isPersonal ? `${shortLabel}’s calendar` : 'Team calendar';
    $('calSubtitle').textContent = empty ? '' : `${dates[0]} – ${dates[9]}`;
    $('calControls').hidden = empty;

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

    if (isPersonal) {
      for (const b of prof.unavailable) items.push({
        label: 'Busy', sub: `${E.at(b.start)}–${E.at(b.end)}`, device:null, person:prof.id,
        start:b.day * 20 + b.start, accent:'var(--sub)'
      });
    }
    const showOutages = !empty && calGroup === 'device' && appState.outages?.length;
    const hasData = !!(items.length || showOutages);
    $('calEmpty').hidden = hasData;
    $('groupControls').hidden = empty;
    renderDemoDay(isPersonal);
    $('calSubtitle').hidden = !$('demoDay').hidden;
    if (!$('demoDay').hidden) $('calControls').hidden = true;
    const rows = calGroup === 'device'
      ? appState.devices.filter(d => items.some(it => it.device === d) || appState.outages?.some(o => o.device === d))
      : [...new Set(items.map(it => it.person))];

    if (calGroup === 'device' && isPersonal && prof.unavailable.length) rows.push(null);
    const weeks = [0, 5].filter(w => [...items, ...(showOutages ? appState.outages : [])]
      .some(it => it.start >= w * 20 && it.start < (w + 5) * 20));
    $('calendarTables').innerHTML = weeks.map(weekOffset => `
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
              <th scope="row">${esc(calGroup === 'device' ? rowKey ?? 'Personal time' : appState.directory.find(d => d.id === rowKey)?.name)}</th>
              ${[0, 1, 2, 3, 4].map(d => {
                const dayIdx = weekOffset + d;
                const cellBookings = items
                  .filter(it => (calGroup === 'device' ? it.device : it.person) === rowKey && Math.floor(it.start / 20) === dayIdx)
                  .sort((a, b) => a.start - b.start);
                const cellOutages = (appState.outages || [])
                  .filter(o => calGroup === 'device' && o.device === rowKey && Math.floor(o.start / 20) === dayIdx);
                return `<td>
                  ${cellOutages.map(o => `<div class="cal-chip" style="border-left-color:light-dark(#b71542, #fb7185);background:rgba(251,113,133,0.16)">Downtime<small>${E.at(o.start % 20)}–${E.at(o.end - dayIdx * 20)}</small></div>`).join('')}
                  ${cellBookings.map(it => `<div class="cal-chip" style="border-left-color:${esc(it.accent)}"><strong>${esc(it.label)}</strong><small>${esc(it.sub)}</small></div>`).join('')}
                </td>`;
              }).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    `).join('');

    if ($('utilization').hidden) {
      $('pressureHeatmap').replaceChildren();
      return;
    }
    const pmap = neg.pressureMap || {};
    $('pressureHeatmap').innerHTML = `
      <table class="heat-table">
        <thead>
          <tr>
            <th>Equipment</th>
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

  }

  function renderBriefingDrawer() {
    refreshVoices();
    const prof = appState.viewer.profile;
    const warn = appState.llm?.warning;
    $('drawerTitle').textContent = `${agentLabel(prof)} · Memory & settings`;
    $('drawerBody').innerHTML = `
      <div class="mem-section">
        <h3>Shared equipment</h3>
        <p class="sub-muted">Only equipment names are shared here.</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
          ${appState.devices.length
            ? appState.devices.map(d => `<span class="tag moved">${esc(d)}</span>`).join('')
            : '<span class="sub-muted">No equipment yet.</span>'}
        </div>
      </div>

      <div class="mem-section">
        <h3>Voice</h3>
        <div class="mini-toggle" style="margin-bottom:8px">
          <button type="button" class="tiny-btn ${voiceGender === 'male' ? 'active' : ''}" id="genderMaleBtn">Male Voice</button>
          <button type="button" class="tiny-btn ${voiceGender === 'female' ? 'active' : ''}" id="genderFemaleBtn">Female Voice</button>
        </div>
        <p class="sub-muted">
          ${voiceCloudActive()
            ? 'Automatic replies use cloud audio when available. Preview and replay use the browser voice below.'
            : 'Replies use your browser. LabPal prefers an installed English voice when available.'}
        </p>
        <select id="voiceSelect" class="drawer-select">
          ${availableVoices.map(v => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === selectedVoiceURI ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`).join('') || '<option value="">System default voice</option>'}
        </select>
        <div style="margin-top:8px">
          <button type="button" class="btn-ghost" id="testVoiceBtn">Test voice</button>
          <div class="sub-muted" role="status" id="testVoiceNotice" hidden></div>
        </div>
      </div>

      <div class="mem-section" ${demoStore ? 'hidden' : ''}>
        <h3>OpenRouter</h3>
        ${warn ? `<p style="color:light-dark(#a11237, #fda4af);font-size:12px;margin:0 0 6px">${esc(warn)}</p>` : `<p class="sub-muted">Status: ${esc(appState.llm?.provider)} (${esc(appState.llm?.model)})</p>`}
        <input id="apiKeyInput" type="password" class="drawer-input" placeholder="Paste standard sk-or-v1-... key from openrouter.ai/settings/keys">
        <div style="margin-top:8px">
          <button type="button" class="btn-accent" id="saveKeyBtn">Activate Key</button>
        </div>
      </div>

      <div class="mem-section">
        <h3>Personal notes</h3>
        ${prof.privateNotes.map((n, idx) => `
          <div class="mem-item">
            <span>${esc(n)}</span>
            <button type="button" class="del-mini" data-delkind="note" data-delidx="${idx}">Remove</button>
          </div>
        `).join('') || '<p class="sub-muted">No private notes stored.</p>'}
      </div>

      <div class="mem-section">
        <h3>Blocked time</h3>
        ${prof.unavailable.map((u, idx) => `
          <div class="mem-item">
            <span>${esc(A.DAY_NAMES[u.day])} ${E.at(u.start)}–${E.at(u.end)} · <em>${esc(u.reason)}</em></span>
            <button type="button" class="del-mini" data-delkind="unavailable" data-delidx="${idx}">Remove</button>
          </div>
        `).join('') || '<p class="sub-muted">All workspace hours open.</p>'}
      </div>

    `;

    const maleBtn = $('genderMaleBtn');
    const femBtn = $('genderFemaleBtn');
    if (maleBtn) maleBtn.onclick = () => { voiceGender = 'male'; refreshVoices(true); renderBriefingDrawer(); };
    if (femBtn) femBtn.onclick = () => { voiceGender = 'female'; refreshVoices(true); renderBriefingDrawer(); };
    const vSel = $('voiceSelect');
    if (vSel) vSel.onchange = () => { selectedVoiceURI = vSel.value; };
    const testBtn = $('testVoiceBtn');
    if (testBtn) testBtn.onclick = () => voice.say(`Hi ${A.memberLabel(prof.name)}, I am LabPal, your personal scheduling partner.`, voice.epoch, true);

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

  }

  /* ---------- View Switching & Dynamic Outage Modal ---------- */
  const narrow = matchMedia('(max-width: 760px)');
  function showSidebar(open) {
    document.body.classList.toggle('collapsed', !open);
    $('sidebar').inert = !open;
    document.querySelector('main').inert = narrow.matches && open;
  }
  function dismissMobile() { if (narrow.matches) showSidebar(false); }
  showSidebar(!narrow.matches);
  narrow.onchange = () => {
    showSidebar(!narrow.matches);
    if (appState) renderNetwork(appState.viewer.profile, appState.negotiation);
  };
  $('hideNetwork').onclick = () => {
    $('heroCard').classList.remove('expanded');
    renderChatFeed();
  };
  $('expand').onclick = () => showSidebar(true);
  $('collapse').onclick = $('scrim').onclick = () => showSidebar(false);
  $('sidebar').addEventListener('click', e => {
    if (e.target.closest('button')) dismissMobile();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') dismissMobile(); });
  $('addMemberBtn').onclick = addNewMember;
  $('askInput').onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !e.target.readOnly) {
      e.preventDefault();
      $('askForm').requestSubmit();
    }
  };
  for (const starter of document.querySelectorAll('[data-intent]')) {
    starter.onclick = () => {
      const input = $('askInput');
      if (input.readOnly || busy) return;
      if (!input.value.trim()) input.value = starter.dataset.intent === 'book' ? 'I need to book ' : 'I am unavailable ';
      input.focus();
      input.setSelectionRange(input.value.length,input.value.length);
    };
  }

  function setView(view) {
    if (view !== 'overview') exitVoice();
    if (view === 'calendar' && appState) {
      calScope = 'public';
      document.querySelectorAll('[data-calscope]').forEach(b => b.classList.toggle('active',b.dataset.calscope === calScope));
      renderCalendarView(appState.negotiation, appState.viewer.profile, appState.viewer.explanations);
    }
    for (const v of ['overview', 'negotiation', 'calendar']) {
      $('view-' + v).hidden = v !== view;
    }
    if (view === 'overview') renderChatFeed();
    document.querySelectorAll('nav [data-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === view);
      if (btn.dataset.view === view) btn.setAttribute('aria-current','page');
      else btn.removeAttribute('aria-current');
    });
  }

  function openOutageModal() {
    if (!appState?.devices?.length) {
      alert('Add equipment in the assistant first.');
      return;
    }
    $('outDevice').innerHTML = appState.devices.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    const dates = appState.formattedDates || A.DAY_NAMES;
    $('outDay').innerHTML = dates.map((d, i) => `<option value="${i}">${esc(d)}</option>`).join('');
    $('outDay').value = '0';
    const slotsHtml = Array.from({ length: 21 }, (_, i) => `<option value="${i}">${E.at(i)}</option>`).join('');
    $('outFrom').innerHTML = slotsHtml;
    $('outTo').innerHTML = slotsHtml;
    $('outFrom').value = '0';
    $('outTo').value = '2';
    $('outageDialog').showModal();
  }

  document.addEventListener('click', async ev => {
    const viewBtn = ev.target.closest('[data-view]');
    if (viewBtn) {
      if (viewBtn.dataset.scene !== undefined) {
        selectedClashIdx = Number(viewBtn.dataset.scene);
        renderNegotiationView(appState.negotiation);
      }
      if (viewBtn.dataset.view === 'overview') $('heroCard').classList.add('expanded');
      setView(viewBtn.dataset.view);
      return;
    }

    const stuBtn = ev.target.closest('[data-student]');
    if (stuBtn && !busy) {
      $('heroCard').classList.remove('expanded');
      if (stuBtn.dataset.student === activeAgentId) setView('overview');
      else await switchStudent(stuBtn.dataset.student);
      return;
    }

    const timeButton = ev.target.closest('[data-times]');
    if (timeButton) {
      if (busy || voice.mode === 'dictation') return;
      if ($('agenda').open) $('agenda').close();
      if (live.active) live.interrupt();
      await submitConsultation(timeButton.dataset.times,null,true);
      return;
    }

    const confirmAct = ev.target.closest('[data-action]');
    if (confirmAct) {
      if (confirmAct.dataset.action === 'edit-request') openEditor();
      else await handleConfirm(confirmAct.dataset.action === 'confirm-yes');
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
      renderNegotiationView(appState.negotiation);
      $('clashTabs').querySelector('.active')?.focus({ preventScroll: true });
      return;
    }

    const delBtn = ev.target.closest('[data-delkind]');
    if (delBtn) {
      if (busy || (delBtn.dataset.delkind === 'unavailable' && !confirm('Remove this busy period and recalculate the team schedule?'))) return;
      const res = await apiPost('/api/memory/delete', {
        agentId: activeAgentId,
        confirmed: delBtn.dataset.delkind === 'unavailable',
        kind: delBtn.dataset.delkind,
        index: Number(delBtn.dataset.delidx)
      });
      appState = res.state;
      renderAll();
      renderBriefingDrawer();
    }
  });

  bindVoiceCleanup();
  let useSavedKey = false;
  let savedKeyAvailable = false;
  function showKeyMode(saved, canStore) {
    useSavedKey = saved;
    $('liveKey').value = '';
    $('rememberKey').checked = false;
    $('liveKeyLabel').hidden = saved || hasLiveServer;
    $('liveKey').required = !saved && !hasLiveServer;
    $('rememberLabel').hidden = saved || hasLiveServer || !canStore;
    $('savedKeyActions').hidden = hasLiveServer || !savedKeyAvailable;
    $('changeKey').textContent = saved ? 'Use another key' : 'Use saved key';
    $('liveAccess').textContent = reviewKey ? 'This private invitation covers a limited number of calls.'
      : hasLiveServer ? 'Uses the Gemini key configured on this local server.'
      : saved ? 'Using the key saved in this browser. Anyone with access to this browser profile can use it.'
      : (location.protocol==='file:' ? 'This is a local file. Open the local server URL to use its configured key. ' : '')
        + 'Your key goes directly to Google for a single-use token. '
        + (canStore ? 'Only remember it on a personal computer. Other users of this browser profile can use it.'
          : 'Storage is unavailable. This call will use your key once.');
    if (!saved && !hasLiveServer) {
      const link = document.createElement('a');
      link.href = 'https://aistudio.google.com/apikey';
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Get a Gemini key';
      $('liveAccess').append(' ',link);
    }
  }
  $('geminiCall').onclick = async () => {
    if (busy || !voiceAvailable()) return;
    exitVoice();
    savedKeyAvailable = false;
    let canStore = !hasLiveServer && LabDeviceKey.available();
    if (canStore) {
      try { savedKeyAvailable = await LabDeviceKey.has(); }
      catch { canStore = false; }
    }
    if (busy || !voiceAvailable() || $('liveDialog').open) return;
    showKeyMode(savedKeyAvailable,canStore);
    $('liveDialog').showModal();
  };
  $('changeKey').onclick = () => {
    showKeyMode(!useSavedKey,true);
    if (!useSavedKey) $('liveKey').focus();
  };
  $('forgetKey').onclick = async () => {
    try {
      await LabDeviceKey.forget();
      savedKeyAvailable = false;
      showKeyMode(false,true);
      $('liveAccess').prepend('Saved key removed. ');
      $('liveKey').focus();
    } catch { $('liveAccess').textContent = 'Could not remove the key. Please try again.'; }
  };
  $('dismissRecovery').onclick = () => { $('recoveryAlert').hidden=true; };
  $('retryConnection').onclick = () => {
    if (appState && (appState.totalTasksCount || appState.viewer.pendingProposal || appState.directory.length>1) &&
        !confirm('Reconnect to the server workspace? Your offline schedule stays in this tab.')) return;
    if (invitation) history.replaceState(null,'',location.pathname+location.search+'#review='+encodeURIComponent(invitation));
    location.reload();
  };
  $('cancelLive').onclick = () => $('liveDialog').close();
  $('liveDialog').onclose = () => { $('liveKey').value = ''; };
  $('liveForm').onsubmit = event => {
    event.preventDefault();
    const key = hasLiveServer ? '' : useSavedKey ? LabDeviceKey.read : $('liveKey').value.trim();
    const remember = !hasLiveServer && !useSavedKey && $('rememberKey').checked;
    if (busy || (!key && !hasLiveServer)) return;
    $('liveKey').value = '';
    $('liveDialog').close();
    outputError('');
    if (voiceAvailable()) live.start(key,remember);
  };
  $('micBtn').onclick = () => voice.mode === 'dictation' ? voice.stopDictation() : voice.start('dictation');
  $('orbStage').onclick = () => live.active || voice.mode === 'call' ? exitVoice() : voice.start('call');
  $('startCall').onclick = () => voice.start('call');
  $('voiceSend').onclick = () => live.active ? live.sendTurn() : voice.sendTurn();
  $('voiceInterrupt').onclick = () => live.active ? live.interrupt() : voice.interrupt();
  $('voiceStop').onclick = () => {
    if (voice.mode === 'dictation') {
      voice.stopDictation();
      $('askInput').focus();
    } else exitVoice();
  };
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && (live.active || voice.mode || voice.speaking)) exitVoice();
  });

  $('briefingBtn').onclick = () => {
    renderBriefingDrawer();
    $('briefingDrawer').showModal();
  };
  $('closeDrawerBtn').onclick = () => $('briefingDrawer').close();
  $('briefingDrawer').onclose = exitVoice;
  $('agendaBtn').onclick = () => {
    exitVoice();
    $('agenda').showModal();
  };
  $('closeAgenda').onclick = () => $('agenda').close();

  function setSpokenReplies(enabled) {
    ttsEnabled = enabled;
    $('ttsToggle').setAttribute('aria-pressed', String(enabled));
    $('ttsToggle').title = enabled ? 'Spoken replies on' : 'Spoken replies off';
    $('ttsToggle').classList.toggle('muted', !ttsEnabled);
    $('ttsToggle').innerHTML = icon(ttsEnabled ? 'sound' : 'mute');
    if (!ttsEnabled) { voice.interrupt(); live.interrupt(); }
    outputError('');
    voice.render();
  }
  $('ttsToggle').onclick = () => setSpokenReplies(!ttsEnabled);
  $('voiceReplay').onclick = $('callReplay').onclick = () => {
    if (busy || !lastReply()) return;
    setSpokenReplies(true);
    voice.say(lastReply(), voice.epoch, false, true);
  };

  $('askForm').onsubmit = ev => {
    ev.preventDefault();
    submitConsultation($('askInput').value);
  };
  $('askInput').addEventListener('input', clearOriginal);
  $('restoreDictation').onclick = () => {
    $('askInput').value = originalDictation;
    clearOriginal();
    $('askInput').focus();
  };
  $('correctName').onclick = () => {
    exitVoice();
    clearOriginal();
    const input = $('askInput');
    const name = appState.viewer.profile.name;
    const intro = 'My name is ';
    const value = /^Member \d+$/i.test(name) ? '' : name;
    const rest = input.value.trim();
    input.value = intro + value + (rest ? ', ' + rest : '');
    input.focus();
    input.setSelectionRange(intro.length, intro.length + value.length);
  };

  function resetWorkspace() {
    if (busy || !confirm('Reset this workspace for all members? This clears requests, messages and schedules.')) return;
    return changeWorkspace(async () => (await apiPost('/api/reset', {agentId:activeAgentId,confirmed:true})).state, true);
  }

  $('resetWorkspaceBtn').onclick = resetWorkspace;

  $('reportOutageBtn').onclick = openOutageModal;
  $('cancelOutageBtn').onclick = () => $('outageDialog').close();
  $('outageForm').onsubmit = async ev => {
    ev.preventDefault();
    if (busy) return;
    const fromSlot = Number($('outFrom').value), toSlot = Number($('outTo').value);
    if (toSlot <= fromSlot) return alert('End time must be after the start time.');
    const start = Number($('outDay').value) * E.perDay + fromSlot;
    if (!confirm(`Mark ${$('outDevice').value} unavailable ${A.formatSlot(start,toSlot-fromSlot)} and recalculate the team schedule?`)) return;
    exitVoice();
    setBusy(true);
    setOrbMode('Negotiating');
    try {
      const res = await apiPost('/api/outage', {
        confirmed: true, agentId: activeAgentId, device: $('outDevice').value,
        day: Number($('outDay').value), fromSlot, toSlot
      });
      $('outageDialog').close();
      appState = res.state;
      renderAll();
      $('outageReceipt').textContent = res.spokenSummary;
      $('outageReceipt').hidden = !res.spokenSummary;

    } catch (err) {
      syncModeFromState();
      alert(err.message);
    } finally { setBusy(false); }
  };

  /* ---------- Bootstrap ---------- */
  (async () => {
    startCanvasEngine();
    try { activeAgentId = sessionStorage.getItem('labpal:viewer') || activeAgentId; } catch {}
    appState = await apiGetState(activeAgentId);
    activeAgentId = appState.viewer.profile.id;
    $('askInput').value = unsent.get(activeAgentId) || '';
    renderAll();
    window.addEventListener('pagehide', () => {
      if (demoStore || !useLocalFallback || !appState) return;
      unsent.set(activeAgentId,$('askInput').value);
      localStore.saveTab(activeAgentId);
    });
  })();
})();
