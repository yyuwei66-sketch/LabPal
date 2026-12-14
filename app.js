/* LabPal · Multi-Agent Lab Scheduling Frontend
   - Morphing Central Orb (Full Hero <-> Compact Live Chat Avatar)
   - Live Audio-Vibrating Typing Blanket (#barWaveCanvas)
   - Cloud Neural TTS (/api/tts) + Ranked Browser Natural Voice Engine */
'use strict';

(() => {
  const E = typeof LabEngine !== 'undefined' ? LabEngine : window.LabEngine;
  const A = typeof LabAgents !== 'undefined' ? LabAgents : window.LabAgents;
  const N = typeof LabNegotiate !== 'undefined' ? LabNegotiate : window.LabNegotiate;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let activeAgentId = 'agent_A';
  let logMode = 'plain';
  let planMode = 'after';
  let calScope = 'personal';
  let calGroup = 'device';
  let selectedClashIdx = 0;
  let ttsEnabled = true;
  let useLocalFallback = false;
  let appState = null;
  let liveStatusNote = '';
  let manualFullOrb = false; // lets user toggle back to big orb even during a chat

  // Orb & audio state: 'Idle' | 'Listening' | 'Thinking' | 'Speaking' | 'ReadBack' | 'Negotiating'
  let visualMode = 'Idle';
  let audioCtx = null;
  let analyser = null;
  let micStream = null;
  let ttsAudioEl = null;
  let freqData = new Uint8Array(64);
  let recognition = null;
  let isRecording = false;
  let syntheticEnergy = 0;

  // Ranked browser voices — defaults to natural MALE voice
  let availableVoices = [];
  let selectedVoiceURI = '';
  let voiceGender = 'male'; // 'male' | 'female'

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
      // Prefer warmer OneCore/Neural male voices over older SAPI David when available
      if (/andrew|brian|guy|ryan|christopher|eric|mark|george|daniel|google uk english male/i.test(name)) s += 45;
    } else {
      if (isFemale) s += 140;
      if (isMale) s -= 140;
    }

    if (/natural|neural/i.test(name)) s += 120; // Microsoft Edge Online (Natural) Azure Neural voices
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
    window.speechSynthesis.onvoiceschanged = refreshVoices;
  }

  /* ---------- Browser-side store (powers GitHub Pages static link & file:// offline mode) ---------- */
  const localStore = (() => {
    let agents = A.createAgents(A.demoProfiles());
    let outages = [];
    let neg = null;
    let sessionApiKey = '';
    try { sessionApiKey = sessionStorage.getItem('labpal_or_key') || ''; } catch { /* ignore */ }
    let sessionModel = 'anthropic/claude-sonnet-5.5';

    function recompute(announceId = null) {
      neg = N.runNegotiation(agents, { outages, commitToAgents: false });
      let spoken = '';
      for (const ag of agents) {
        const notes = {};
        for (const sc of neg.clashScenes) {
          if (sc.yielder === ag.id) {
            const winnerName = agents.find(x => x.id === sc.winner)?.getDirectoryCard().name.split(' ')[0] || sc.winner;
            notes[sc.yieldTask] = `${winnerName}'s agent won ${sc.device} (${sc.reasonCode.replace(/_/g, ' ').toLowerCase()}; +${sc.bid} credit${sc.bid !== 1 ? 's' : ''})`;
          } else if (sc.winner === ag.id) {
            notes[sc.winTask] = `Secured contested ${sc.device} slot (${sc.bid ? `-${sc.bid} credit${sc.bid !== 1 ? 's' : ''}` : 'priority held'})`;
          }
        }
        const msg = ag.recordOutcome(neg.soloSlotsByAgent[ag.id], neg.finalSlots, neg.creditDelta[ag.id] || 0, notes, ag.id === announceId);
        if (ag.id === announceId) spoken = msg;
      }
      return spoken;
    }
    recompute(null);

    function richLocalParse(ag, text, slots) {
      const lower = String(text || '').trim().toLowerCase();
      const priv = ag.getPrivateState();
      const p = priv.profile;
      const first = p.name.split(' ')[0];
      const w2 = /next week|week\s*2/.test(lower) ? 5 : 0;
      const dayIdx = /\bmon/.test(lower) ? 0 + w2 : /\btue/.test(lower) ? 1 + w2 : /\bwed|once the/.test(lower) ? 2 + w2 : /\bthu/.test(lower) ? 3 + w2 : /\bfri/.test(lower) ? 4 + w2 : null;
      const from = /afternoon/.test(lower) && !/morning/.test(lower) ? '13:00' : '08:00';
      const to = /afternoon/.test(lower) && !/morning/.test(lower) ? '18:00' : '12:00';
      const dev = A.DEVICES.find(d => lower.includes(d.split(' ')[0].toLowerCase())) || null;
      const task = p.tasks.find(t => lower.includes(t.id.toLowerCase())) || (dev ? p.tasks.find(t => t.device === dev) : null) || p.tasks[0];

      const isQuestion = /\?$/.test(lower) || /^(what|when|why|how|which|where|who|show|tell|check|list|explain)\b/.test(lower) || /\b(want to know|what i have|what do i have|do i have|schedule|timetable|plan for)\b/.test(lower);
      if (isQuestion && !/\b(can i move|please move|swap|block|cancel|redo|repeat)\b/.test(lower)) {
        if (/\b(why|reason|moved|shifted|clash|credit)\b/.test(lower)) {
          const mt = p.tasks.find(x => (priv.explanations[x.id] || '').toLowerCase().includes('credit')) || task;
          return {
            intent: 'ask', items: [],
            readback: `Here is the breakdown for ${mt.title} (${mt.id}), ${first}: it is scheduled on the ${mt.device} for ${A.formatSlot(slots[mt.id], mt.duration)}. ${priv.explanations[mt.id] || 'It stayed in your preferred slot.'} You currently hold ${p.credits} fairness credits if you ever want to bid for another day.`,
            confidence: 0.95
          };
        }
        if (dayIdx !== null) {
          const dayBlocks = p.unavailable.filter(u => u.day === dayIdx);
          const runs = p.tasks.filter(t => slots[t.id] !== undefined && Math.floor(slots[t.id] / 20) === dayIdx).sort((a, b) => slots[a.id] - slots[b.id]);
          const blockTxt = dayBlocks.length ? `Your calendar protects ${dayBlocks.map(u => `${E.at(u.start)}–${E.at(u.end)} (${u.reason})`).join(' and ')}.` : 'You have no classes or personal blocks on that day.';
          const runTxt = runs.length
            ? runs.map(t => `You have ${t.title} (${t.id}) on the ${t.device} from ${E.at(slots[t.id] % 20)} to ${E.at((slots[t.id] % 20) + t.duration)}.`).join(' ')
            : 'No shared instrument runs are booked on that day, leaving it open for prep or data analysis.';
          return { intent: 'ask', items: [], readback: `Looking at ${A.DAY_NAMES[dayIdx]}, ${first}: ${blockTxt} ${runTxt} Tell me if you want to shift anything here.`, confidence: 0.95 };
        }
        const all = p.tasks.filter(t => slots[t.id] !== undefined).sort((a, b) => slots[a.id] - slots[b.id]);
        return {
          intent: 'ask', items: [],
          readback: `Here is your complete negotiated plan, ${first}: ${all.map(t => `${t.title} on ${t.device} (${A.formatSlot(slots[t.id], t.duration)})`).join('; then ')}. All prerequisites and deadlines pass with 0 clashes across the lab, and you hold ${p.credits} fairness credits.`,
          confidence: 0.95
        };
      }

      if (/\b(outage|broken|down|maintenance|block)\b/.test(lower) && dev) {
        const d = dayIdx ?? 1;
        return {
          intent: 'outage',
          items: [{ kind: 'outage', device: dev, day: d, from, to }],
          readback: `I will report an equipment outage on the ${dev} (${A.DAY_NAMES[d]} ${from}–${to}) and convene all three agents to relocate overlapping bookings around it. Confirm to trigger renegotiation?`,
          confidence: 0.93
        };
      }
      if (/expire|deadline|degrade|must finish|due/.test(lower)) {
        const d = dayIdx ?? 2;
        return {
          intent: 'add_constraint',
          items: [{ kind: 'deadline', task: task.id, by: { day: d, time: '18:00' }, hard: true, private_reason: text }],
          readback: `Understood—I am setting a hard deadline on ${task.title} (${task.id}) to finish by ${A.DAY_NAMES[d]} 18:00 while keeping your reason private on your device. Confirm so I can bid priority at the roundtable?`,
          confidence: 0.93
        };
      }
      if (/\b(class|lecture|teach|doctor|appointment|meeting|busy|unavailable|can't|cannot|no lab)\b/.test(lower)) {
        const d = dayIdx ?? 1;
        return {
          intent: 'add_constraint',
          items: [{ kind: 'unavailable', day: d, from, to, hard: true, private_reason: text }],
          readback: `I will block ${A.DAY_NAMES[d]} ${from}–${to} as unavailable in your private memory (only the busy hours are shared, never why you are away) and relocate any affected run. Confirm?`,
          confidence: 0.94
        };
      }
      if (/\b(move|instead|swap|shift)\b/.test(lower)) {
        const d = dayIdx ?? 3;
        return {
          intent: 'object',
          items: [{ kind: 'object', task: task.id, day: d, from, private_reason: text }],
          readback: `Sure—I can reopen ${task.title} (${task.id}) and negotiate with peer agents for ${A.DAY_NAMES[d]} around ${from} using your ${p.credits} fairness credits if needed. Confirm?`,
          confidence: 0.91
        };
      }
      return {
        intent: 'chat', items: [],
        readback: `Hi ${first}! I am tracking your ${p.tasks.length} chemistry lab steps and ${p.credits} fairness credits. Ask me what you have on any day, why a slot moved, or tell me about a class, sample deadline, or instrument change.`,
        confidence: 0.9
      };
    }

    async function browserOpenRouterConsult(ag, text, slots) {
      if (!sessionApiKey) return richLocalParse(ag, text, slots);
      const p = ag.getPrivateState().profile;
      const sys = `You are LabPal, the thoughtful personal AI lab-scheduling partner for ${p.name} (${p.role}) at XMUM chemistry lab. Day indices 0=Mon W1..4=Fri W1, 5=Mon W2..9=Fri W2 (08:00-18:00). Instruments: ${JSON.stringify(A.DEVICES)}. Tasks: ${JSON.stringify(p.tasks.map(t => ({ id: t.id, title: t.title, device: t.device, slot: A.formatSlot(slots[t.id], t.duration) })))}. Unavailable: ${JSON.stringify(p.unavailable)}. Credits: ${p.credits}. Reply ONLY with raw JSON: {"intent":"add_constraint"|"add_task"|"preference"|"repeat"|"cancel"|"object"|"outage"|"ask"|"chat","items":[],"readback":"Rich 3-4 sentence spoken response without markdown asterisks","confidence":0.95,"clarify":null}`;
      const models = [sessionModel, 'anthropic/claude-sonnet-4.5', 'anthropic/claude-3.5-sonnet', 'qwen/qwen-2.5-72b-instruct'];
      for (const m of models) {
        try {
          const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${sessionApiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: m, temperature: 0.35, max_tokens: 750, messages: [{ role: 'system', content: sys }, { role: 'user', content: text }] })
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
      return {
        labStart: '2026-12-14',
        devices: A.DEVICES,
        dayNames: A.DAY_NAMES,
        llm: sessionApiKey
          ? { connected: true, provider: 'OpenRouter (Browser)', model: sessionModel, warning: null }
          : { connected: false, provider: 'Static Demo Advisor', model: 'Built-in Engine', warning: null },
        directory,
        viewer: viewer.getPrivateState(),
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
        baselines: N.compareBaselines(agents.map(a => a.getPrivateState().profile), outages)
      };
    }

    return {
      getState: id => snapshot(id),
      async consult(id, text) {
        const ag = agents.find(a => a.id === id) || agents[0];
        const parsed = await browserOpenRouterConsult(ag, text, neg.finalSlots);
        const consultation = ag.receiveConsultation(parsed, text);
        return { consultation, state: snapshot(ag.id) };
      },
      confirm(id, accept) {
        const ag = agents.find(a => a.id === id) || agents[0];
        if (accept) {
          const conf = ag.confirmProposal();
          for (const out of conf.outageRequests || []) outages.push(out);
          const spokenSummary = recompute(ag.id);
          return { accepted: true, spokenSummary, state: snapshot(ag.id) };
        }
        const d = ag.discardProposal();
        return { accepted: false, spokenSummary: d.reply, state: snapshot(ag.id) };
      },
      addOutage(id, device, day, fromSlot, toSlot) {
        outages.push({ device, start: day * 20 + fromSlot, end: day * 20 + toSlot });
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
        agents = A.createAgents(profiles);
        outages = [];
        recompute(null);
        return { state: snapshot(id) };
      },
      setApiKey(key, id) {
        sessionApiKey = String(key || '').trim();
        try { sessionStorage.setItem('labpal_or_key', sessionApiKey); } catch { /* ignore */ }
        return { state: snapshot(id) };
      },
      reset(id) {
        agents = A.createAgents(A.demoProfiles());
        outages = [];
        recompute(null);
        return { state: snapshot(id) };
      }
    };
  })();

  /* ---------- API Communication (Local Node Server OR Static GitHub Pages) ---------- */
  async function apiGetState(agentId = activeAgentId) {
    const isGithubPages = /\.github\.io$/i.test(location.hostname);
    if (!useLocalFallback && !isGithubPages && location.protocol.startsWith('http')) {
      try {
        const r = await fetch(`/api/state?agent=${encodeURIComponent(agentId)}`);
        const ct = r.headers.get('content-type') || '';
        if (r.ok && ct.includes('application/json')) return await r.json();
        useLocalFallback = true;
      } catch { useLocalFallback = true; }
    } else {
      useLocalFallback = true;
    }
    return localStore.getState(agentId);
  }

  async function apiPost(path, body) {
    if (!useLocalFallback && location.protocol.startsWith('http')) {
      try {
        const r = await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        const ct = r.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = await r.json();
          if (!r.ok) throw Error(data.error || 'Request failed');
          return data;
        }
        useLocalFallback = true;
      } catch (err) {
        if (!useLocalFallback && /Failed to fetch|NetworkError/i.test(err.message)) {
          useLocalFallback = true;
        } else if (!useLocalFallback) {
          throw err;
        }
      }
    }
    if (path === '/api/consult') return await localStore.consult(body.agentId, body.text);
    if (path === '/api/confirm') return localStore.confirm(body.agentId, body.accept);
    if (path === '/api/outage') return localStore.addOutage(body.agentId, body.device, body.day, body.fromSlot, body.toSlot);
    if (path === '/api/memory/delete') return localStore.deleteMemory(body.agentId, body.kind, body.index);
    if (path === '/api/profiles') return localStore.setProfiles(body.profiles, body.agentId);
    if (path === '/api/apikey') return localStore.setApiKey(body.apiKey, body.agentId);
    if (path === '/api/reset' || path === '/api/negotiate') return localStore.reset(body.agentId);
    return { state: localStore.getState(body.agentId) };
  }

  /* ---------- Upgraded Voice Synthesis (Cloud Neural TTS -> Best Natural Browser Voice) ---------- */
  async function speak(text) {
    if (!ttsEnabled || !text) return;
    stopSpeaking();

    // 1. Try Server Cloud Neural TTS (/api/tts) when OpenRouter inference key is active
    if (!useLocalFallback && appState?.llm?.connected && location.protocol.startsWith('http')) {
      try {
        const r = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, agentId: activeAgentId, gender: voiceGender })
        });
        if (r.status === 200 && (r.headers.get('content-type') || '').includes('audio')) {
          const blob = await r.blob();
          const url = URL.createObjectURL(blob);
          ttsAudioEl = new Audio(url);
          audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
          if (audioCtx.state === 'suspended') await audioCtx.resume();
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
      } catch { /* fall through to ranked browser voice */ }
    }

    // 2. Ranked Browser Natural Voice Fallback
    if (!window.speechSynthesis) return;
    try {
      refreshVoices();
      const u = new SpeechSynthesisUtterance(text);
      const chosen = availableVoices.find(v => v.voiceURI === selectedVoiceURI) || availableVoices[0];
      if (chosen) u.voice = chosen;
      // Gentle natural cadence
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
    if (ttsAudioEl) {
      try { ttsAudioEl.pause(); } catch { /* ignore */ }
      ttsAudioEl = null;
    }
    if (window.speechSynthesis) {
      try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    }
    syntheticEnergy = 0;
  }

  /* ---------- Microphone Web Audio Analyser + Web Speech Recognition ---------- */
  async function startMicAnalyser() {
    try {
      if (!navigator.mediaDevices?.getUserMedia) return;
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') await audioCtx.resume();
      const source = audioCtx.createMediaStreamSource(micStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      freqData = new Uint8Array(analyser.frequencyBinCount);
    } catch { /* microphone optional */ }
  }

  function stopMicAnalyser() {
    if (micStream) {
      micStream.getTracks().forEach(t => t.stop());
      micStream = null;
    }
    analyser = null;
  }

  function toggleVoiceInput() {
    stopSpeaking();
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (isRecording) {
      isRecording = false;
      if (recognition) try { recognition.stop(); } catch { /* ignore */ }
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
    startMicAnalyser();

    recognition = new SR();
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
      if (combined) {
        $('askInput').value = combined;
      }
    };

    recognition.onerror = () => {
      isRecording = false;
      stopMicAnalyser();
      updateRecordingButtons(false);
      liveStatusNote = '';
      syncModeFromState();
      renderChatFeed();
    };

    recognition.onend = () => {
      const captured = ($('askInput').value || finalTranscript).trim();
      isRecording = false;
      stopMicAnalyser();
      updateRecordingButtons(false);
      liveStatusNote = '';
      if (captured) {
        submitConsultation(captured);
      } else {
        syncModeFromState();
        renderChatFeed();
      }
    };

    recognition.start();
  }

  function updateRecordingButtons(rec) {
    $('consultBtn').classList.toggle('recording', rec);
    $('micBtn').classList.toggle('recording', rec);
    $('consultLabel').textContent = rec ? 'Stop Mic' : 'Voice Talk';
  }

  function setOrbMode(mode) {
    visualMode = mode;
    const chip = $('orbStateChip');
    chip.className = 'state-chip';
    if (mode === 'Listening') {
      chip.classList.add('listening');
      chip.textContent = 'Listening · Voice Active';
    } else if (mode === 'Thinking') {
      chip.textContent = 'Thinking…';
    } else if (mode === 'ReadBack') {
      chip.classList.add('readback');
      chip.textContent = 'Read-Back · Confirm Below';
    } else if (mode === 'Negotiating') {
      chip.textContent = 'Negotiating…';
    } else if (mode === 'Speaking') {
      chip.textContent = 'LabPal Speaking…';
    } else {
      chip.textContent = 'Idle · Ready';
    }

    // Pulse & vibrate the typing blanket whenever voice/thinking/speaking is active!
    const askBar = $('askForm');
    if (askBar) {
      const active = mode === 'Listening' || mode === 'Speaking' || mode === 'Thinking' || mode === 'Negotiating';
      askBar.classList.toggle('vibrating', active);
    }
  }

  function syncModeFromState() {
    if (!appState) return;
    if (appState.viewer.pendingProposal) setOrbMode('ReadBack');
    else setOrbMode('Idle');
  }

  /* ---------- 60fps Canvas Engine: Central Orb + Hero Wave + Typing Blanket Wave ---------- */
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

      // 1. Central Orb (scales down seamlessly via CSS when .col-center.compact is active!)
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

      // 2. Hero Waveform (visible in Full Orb mode)
      drawWave(wctx, waveCanvas.width, waveCanvas.height, r1, g1, b1, r2, g2, b2, 1.0);

      // 3. Typing Blanket Live Waveform (vibrates right inside the typing bar!)
      drawWave(bctx, barCanvas.width, barCanvas.height, r1, g1, b1, r2, g2, b2, 0.85);

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  /* ---------- Actions ---------- */
  async function submitConsultation(text) {
    const clean = String(text || '').trim();
    if (!clean) return;
    manualFullOrb = false; // auto-shrink orb into compact chat header so dialogue has full space!
    $('askInput').value = '';
    setOrbMode('Thinking');
    liveStatusNote = 'Thinking…';
    renderAll();

    try {
      const res = await apiPost('/api/consult', { agentId: activeAgentId, text: clean });
      liveStatusNote = '';
      appState = res.state;
      renderAll();
      if (res.consultation?.reply) speak(res.consultation.reply);
    } catch (err) {
      setOrbMode('Idle');
      liveStatusNote = 'Error: ' + err.message;
      renderChatFeed();
    }
  }

  async function handleConfirm(accept) {
    setOrbMode(accept ? 'Negotiating' : 'Idle');
    liveStatusNote = accept
      ? 'Sanitizing constraints and negotiating with peer agents…'
      : 'Discarding draft…';
    renderChatFeed();

    try {
      const res = await apiPost('/api/confirm', { agentId: activeAgentId, accept });
      if (accept) await new Promise(r => setTimeout(r, 380));
      liveStatusNote = '';
      appState = res.state;
      renderAll();
      if (res.spokenSummary) speak(res.spokenSummary);
    } catch (err) {
      setOrbMode('Idle');
      liveStatusNote = 'Error: ' + err.message;
      renderChatFeed();
    }
  }

  async function switchStudent(agentId) {
    stopSpeaking();
    activeAgentId = agentId;
    liveStatusNote = '';
    manualFullOrb = false;
    appState = await apiGetState(agentId);
    renderAll();
  }

  /* ---------- Rendering ---------- */
  function renderChatFeed() {
    if (!appState) return;
    const feed = $('chatFeed');
    const heroCard = $('heroCard');
    const toggleBtn = $('toggleOrbSizeBtn');
    const viewer = appState.viewer;
    const prof = viewer.profile;
    const pending = viewer.pendingProposal;

    // Has the user started an active conversation beyond the initial greeting?
    const hasConversation = prof.chat.some(m => m.role === 'user') || Boolean(liveStatusNote) || Boolean(pending);
    const isCompact = hasConversation && !manualFullOrb;

    heroCard.classList.toggle('compact', isCompact);
    toggleBtn.hidden = !hasConversation;
    toggleBtn.textContent = isCompact ? '⤢ Full Orb' : '⤡ Compact Chat';

    if (!isCompact && !hasConversation) {
      const greeting = prof.chat[prof.chat.length - 1]?.text || 'Ask LabPal about your schedule or state a lab constraint.';
      feed.innerHTML = `<p class="hero-greeting">${esc(greeting)}</p>`;
      return;
    }

    const items = prof.chat.map((m, idx) => {
      if (m.role === 'user') {
        return `<div class="msg-user">${esc(m.text)}</div>`;
      }
      const isLast = idx === prof.chat.length - 1;
      const showConfirm = pending && (m.proposalId === pending.id || isLast);
      return `
        <div class="msg-agent ${showConfirm ? 'readback' : ''}">
          <span class="agent-dot"></span>
          <div class="agent-body">
            <div>${esc(m.text)}</div>
            ${showConfirm ? `
              <div class="confirm-inline">
                <button type="button" class="btn-accent" data-action="confirm-yes">✓ Confirm &amp; Negotiate</button>
                <button type="button" class="btn-ghost" data-action="confirm-no">✎ Edit</button>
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
    const first = prof.name.split(' ')[0];

    if (prof.theme?.accent) {
      document.documentElement.style.setProperty('--agent-accent', prof.theme.accent);
    }

    const llmLabel = appState.llm?.connected
      ? appState.llm.model.split('/').pop()
      : appState.llm?.provider || 'Local Engine';
    $('partnerSubtitle').textContent = `${first}'s AI Partner · ${llmLabel}`;

    $('studentSwitcher').innerHTML = appState.directory.map(d => `
      <button type="button" class="stu-chip ${d.id === prof.id ? 'active' : ''}" data-student="${esc(d.id)}" title="${esc(d.name)} (${esc(d.role)})">
        <span class="ava" style="background:${esc(d.theme.accent)}">${esc(d.theme.initials)}</span>
        <span>${esc(d.name.split(' ')[0])}</span>
      </button>
    `).join('');

    $('heroSub').textContent = `${prof.name} (${prof.role})`;
    const notice = $('keyNoticeBtn');
    if (appState.llm?.warning) {
      notice.hidden = false;
      notice.textContent = '🔑 Claude 5.5 inactive (Provisioning key detected) — click here to paste a standard OpenRouter API key for full AI quality.';
    } else {
      notice.hidden = true;
    }
    if (viewer.pendingProposal) {
      setOrbMode('ReadBack');
    } else if (visualMode === 'ReadBack' || visualMode === 'Thinking' || visualMode === 'Negotiating') {
      setOrbMode('Idle');
    }

    renderChatFeed();
    renderOverviewLeft(neg, prof);
    renderOverviewRight(neg, prof, viewer.explanations);
    renderNegotiationView(neg);
    renderCalendarView(neg, prof, viewer.explanations);
    if (!$('briefingDrawer').hidden) renderBriefingDrawer();
  }

  function renderOverviewLeft(neg, prof) {
    $('negSessionLabel').textContent = `XMUM Chemistry Lab · ${neg.roundsUsed} rounds`;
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
    const first = prof.name.split(' ')[0];
    $('agendaHeading').textContent = `${first}'s Schedule`;
    $('agendaSub').textContent = planMode === 'after'
      ? 'Week of 14 Dec · Optimal Negotiated Plan'
      : 'Week of 14 Dec · Uncoordinated Solo Plan';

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
            ${t.hard ? '<span class="tag hard">Hard deadline</span>' : ''}
          </div>
          <p class="tl-desc">
            <strong style="color:light-dark(#172539, #f1f5f9)">${esc(t.title)}</strong> · ${esc(t.device)}
            ${planMode === 'after' && reason ? `<br><small style="color:light-dark(#075985, #7dd3fc)">${esc(reason)}</small>` : ''}
          </p>
        </div>
      `;
    }).join('');

    const next = sorted.find(t => neg.finalSlots[t.id] !== undefined);
    $('nextUpPill').innerHTML = next
      ? `<span>Next: <strong>${esc(next.title)}</strong></span><span>${esc(A.formatSlot(neg.finalSlots[next.id]))}</span>`
      : '<span>No scheduled bookings</span>';
  }

  function renderNegotiationView(neg) {
    $('meetingStatsLine').textContent =
      `Clashes ${neg.initialClashesCount} → ${neg.remainingClashesCount} · ${neg.roundsUsed} rounds · ${neg.elapsedMs} ms · ${neg.auditErrors.length} engine.js rule errors`;

    $('meetingAvatars').innerHTML = appState.directory.map(d => {
      const delta = neg.creditDelta[d.id] || 0;
      const sign = delta > 0 ? `+${delta}` : String(delta);
      return `
        <div class="agent-node">
          <div class="node-orb" style="background:${esc(d.theme.accent)}">${esc(d.theme.initials)}</div>
          <div class="node-meta">
            <strong>${esc(d.name.split(' ')[0])}'s Agent</strong>
            <span>${d.credits} credits (${sign})</span>
          </div>
        </div>
      `;
    }).join('');

    const scenes = neg.clashScenes || [];
    if (selectedClashIdx >= scenes.length) selectedClashIdx = 0;

    if (!scenes.length) {
      $('clashTabs').innerHTML = '';
      $('clashSceneDetail').innerHTML = '<p class="sub-muted">Zero clashes existed between the solo drafts.</p>';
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
          <h4>After Negotiation · Clash-Free Resolution</h4>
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
          <h4>Why &amp; How It Was Settled (Sanitized — Zero Private Leaks)</h4>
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

    if (logMode === 'raw') {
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
    $('calTitle').textContent = isPersonal
      ? `${prof.name.split(' ')[0]}'s Two-Week Timetable`
      : 'Public Shared Lab Calendar (Sanitized)';
    $('calSubtitle').textContent = isPersonal
      ? 'Shows your private experiment titles and personal movement reasons'
      : 'Shows only instrument occupancy & booking IDs — private titles and reasons remain hidden';

    const items = isPersonal
      ? prof.tasks.filter(t => neg.finalSlots[t.id] !== undefined).map(t => ({
          id: t.id,
          label: t.title,
          sub: `${E.at(neg.finalSlots[t.id] % 20)}–${E.at((neg.finalSlots[t.id] % 20) + t.duration)} · ${explanations[t.id] || ''}`,
          device: t.device,
          person: prof.name,
          start: neg.finalSlots[t.id],
          accent: prof.theme?.accent || '#38bdf8'
        }))
      : appState.publicCalendar.map(b => ({
          id: b.id,
          label: `${b.id} · ${b.ownerName.split(' ')[0]}`,
          sub: `${E.at(b.start % 20)}–${E.at((b.start % 20) + b.duration)}`,
          device: b.device,
          person: b.ownerName,
          start: b.start,
          accent: b.accent
        }));

    const rows = calGroup === 'device'
      ? appState.devices
      : (isPersonal ? [prof.name] : appState.directory.map(d => d.name));

    $('calendarTables').innerHTML = [0, 5].map(weekOffset => `
      <table class="week-table">
        <thead>
          <tr>
            <th>Week ${weekOffset ? 2 : 1}</th>
            ${appState.dayNames.slice(weekOffset, weekOffset + 5).map(d => `<th>${esc(d)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${rows.map(rowKey => `
            <tr>
              <th scope="row">${esc(rowKey)}</th>
              ${[0, 1, 2, 3, 4].map(d => {
                const dayIdx = weekOffset + d;
                const cellBookings = items
                  .filter(it => (calGroup === 'device' ? it.device : it.person) === rowKey && Math.floor(it.start / 20) === dayIdx)
                  .sort((a, b) => a.start - b.start);
                const cellOutages = (appState.outages || [])
                  .filter(o => calGroup === 'device' && o.device === rowKey && Math.floor(o.start / 20) === dayIdx);
                return `<td>
                  ${cellOutages.map(o => `<div class="cal-chip" style="border-left-color:light-dark(#b71542, #fb7185);background:rgba(251,113,133,0.16)">⚠️ Outage<small>${E.at(o.start % 20)}–${E.at(o.end % 20)}</small></div>`).join('')}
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
            <th>Instrument</th>
            ${appState.dayNames.slice(0, 5).map(d => `<th>${esc(d.replace(' W1', ''))}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${appState.devices.map(dev => `
            <tr>
              <td>${esc(dev)}</td>
              ${(pmap[dev] || []).slice(0, 5).map(pct => {
                const bg = pct >= 55 ? 'rgba(251,113,133,0.34)' : pct >= 25 ? 'rgba(251,191,36,0.24)' : pct > 0 ? 'rgba(52,211,153,0.2)' : 'rgba(255,255,255,0.03)';
                return `<td class="heat-cell" style="background:${bg}">${pct}%</td>`;
              }).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    const b = appState.baselines;
    if (b) {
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
    $('drawerTitle').textContent = `${prof.name} · Memory & Voice`;
    $('drawerBody').innerHTML = `
      <div class="mem-section">
        <h3>🎙️ Voice Gender &amp; Speaker Quality</h3>
        <div class="mini-toggle" style="margin-bottom:8px">
          <button type="button" class="tiny-btn ${voiceGender === 'male' ? 'active' : ''}" id="genderMaleBtn">Male Voice</button>
          <button type="button" class="tiny-btn ${voiceGender === 'female' ? 'active' : ''}" id="genderFemaleBtn">Female Voice</button>
        </div>
        <p class="sub-muted">
          ${appState.llm?.connected
            ? 'OpenRouter Neural Male TTS (onyx / echo / ash) is active.'
            : 'For realistic free male neural voices (Andrew / Brian / Guy Natural), open http://localhost:3000 in Microsoft Edge, or activate a standard OpenRouter key below.'}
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
        `).join('') || '<p class="sub-muted">All lab hours open.</p>'}
      </div>

      <details class="mem-section">
        <summary style="cursor:pointer;font-weight:600;color:light-dark(#075985, #7dd3fc)">Swap in Real XMUM Lab Profiles (JSON)</summary>
        <p class="sub-muted">Paste or edit the 3 student profiles when your lab partners send their real dataset.</p>
        <textarea id="profilesJsonInput" class="json-area"></textarea>
        <div style="margin-top:8px;display:flex;gap:8px">
          <button type="button" class="btn-accent" id="applyProfilesBtn">Load Profiles &amp; Negotiate</button>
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
    if (testBtn) testBtn.onclick = () => speak(`Hi ${prof.name.split(' ')[0]}, I am LabPal, your personal lab scheduling partner.`);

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
    if (area) area.value = JSON.stringify(A.demoProfiles(), null, 2);
    const applyBtn = $('applyProfilesBtn');
    if (applyBtn) {
      applyBtn.onclick = async () => {
        try {
          const parsed = JSON.parse(area.value);
          const res = await apiPost('/api/profiles', { profiles: parsed, agentId: activeAgentId });
          appState = res.state;
          renderAll();
          $('briefingDrawer').hidden = true;
        } catch (err) {
          alert('Profile JSON error: ' + err.message);
        }
      };
    }
  }

  /* ---------- View Switching & Event Delegation ---------- */
  function setView(view) {
    for (const v of ['overview', 'negotiation', 'calendar']) {
      $('view-' + v).hidden = v !== view;
    }
    document.querySelectorAll('[data-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
  }

  function initOutageModal() {
    $('outDevice').innerHTML = A.DEVICES.map(d => `<option value="${esc(d)}">${esc(d)}</option>`).join('');
    $('outDevice').value = 'HPLC';
    $('outDay').innerHTML = A.DAY_NAMES.map((d, i) => `<option value="${i}">${esc(d)}</option>`).join('');
    $('outDay').value = '1';
    const slotsHtml = Array.from({ length: 21 }, (_, i) => `<option value="${i}">${E.at(i)}</option>`).join('');
    $('outFrom').innerHTML = slotsHtml;
    $('outTo').innerHTML = slotsHtml;
    $('outFrom').value = '0';
    $('outTo').value = '10';
  }

  document.addEventListener('click', async ev => {
    const viewBtn = ev.target.closest('[data-view]');
    if (viewBtn) { setView(viewBtn.dataset.view); return; }

    const stuBtn = ev.target.closest('[data-student]');
    if (stuBtn) { await switchStudent(stuBtn.dataset.student); return; }

    const confirmAct = ev.target.closest('[data-action]');
    if (confirmAct) {
      await handleConfirm(confirmAct.dataset.action === 'confirm-yes');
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

  $('consultBtn').onclick = toggleVoiceInput;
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

  $('rerunNegBtn').onclick = async () => {
    setOrbMode('Negotiating');
    const res = await apiPost('/api/negotiate', { agentId: activeAgentId });
    appState = res.state;
    renderAll();
  };

  $('resetDemoBtn').onclick = async () => {
    manualFullOrb = false;
    const res = await apiPost('/api/reset', { agentId: activeAgentId });
    appState = res.state;
    renderAll();
  };

  $('simOutageBtn').onclick = () => $('outageDialog').showModal();
  $('cancelOutageBtn').onclick = () => $('outageDialog').close();
  $('outageForm').onsubmit = async ev => {
    ev.preventDefault();
    $('outageDialog').close();
    setOrbMode('Negotiating');
    const res = await apiPost('/api/outage', {
      agentId: activeAgentId,
      device: $('outDevice').value,
      day: Number($('outDay').value),
      fromSlot: Number($('outFrom').value),
      toSlot: Number($('outTo').value)
    });
    appState = res.state;
    renderAll();
    if (res.spokenSummary) speak(res.spokenSummary);
  };

  /* ---------- Bootstrap ---------- */
  (async () => {
    initOutageModal();
    startCanvasEngine();
    appState = await apiGetState(activeAgentId);
    renderAll();
  })();
})();
