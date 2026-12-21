'use strict';

// A recognizer can end many times during one call. Only a completed turn
// may send a message. Dictation never sends one.
const LabVoice = (() => {
  const clean = text => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const join = (...parts) => parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

  function canSend(text) {
    return !!text && !/^(?:and|um+|uh+|erm+|because|but|then|so|let me think)$/.test(clean(text));
  }

  function pauseFor(text) {
    const words = clean(text);
    if (/\b(?:sorry|actually|no|i mean|make that|correction)$/.test(words)) return Infinity;
    if (!words || /(?:^|\s)(and|but|because|then|also|or|so|to|at|on|from|the|for|by|with|my|is|need|want|um+|uh+|erm+|let me think|hold on|one moment)$/.test(words)) return Infinity;
    if (/^(?:and |then )?(?:i|i would|i would like|i need|can i|could i|could you|can you|my name|let me|i want to)$/.test(words)) return Infinity;
    if (/^(?:hi |hello )?(?:my name is|i am|i m|this is) \S+(?: \S+)?$/.test(words)) return 6500;
    if (/\b(?:and|then|because|but) i$/.test(words) || /\b(?:need|want) (?:a|an|\d+)$/.test(words)) return Infinity;
    return words.split(' ').length < 4 ? 4800 : 3000;
  }

  function create(ui) {
    let session = null;
    let playback = null;
    let epoch = 0;
    let lastEcho = '';
    let echoUntil = 0;
    const rawText = s => join(s.final, s.partial);
    const transcript = s => ui.cleanSpeech ? ui.cleanSpeech(rawText(s)) : rawText(s);
    const current = s => session === s;
    const playing = p => playback === p;
    const now = () => performance.now();

    function render() {
      ui.render(session?.mode, session ? transcript(session) : '', !!playback, session?.waiting, playback?.started);
    }

    function releaseAudio(p) {
      if (p.audio) {
        p.audio.onended = p.audio.onerror = null;
        p.audio.pause();
        p.audio = null;
      }
      if (p.url) URL.revokeObjectURL(p.url);
      p.url = null;
    }

    function releaseSpeech(p, cancel) {
      clearTimeout(p.timeout);
      if (!p.utterance) return;
      p.utterance.onstart = p.utterance.onend = p.utterance.onerror = null;
      p.utterance = null;
      if (cancel) window.speechSynthesis?.cancel();
    }

    function finish(p, cancel = false) {
      if (!playing(p)) return;
      playback = null;
      if (p.started) {
        lastEcho = clean(p.text);
        echoUntil = now() + 1100;
      }
      p.controller.abort();
      releaseAudio(p);
      releaseSpeech(p, cancel);
      render();
    }

    function interrupt() {
      epoch++; // Also invalidate replies that are still being prepared.
      if (playback) finish(playback, true);
    }

    function started(p) {
      clearTimeout(p.timeout);
      p.started = true;
      render();
      // Some engines never deliver an end event.
      p.timeout = setTimeout(() => unavailable(p), Math.max(30000, p.text.length * 200));
    }

    function unavailable(p, reason) {
      if (!playing(p)) return;
      finish(p, true);
      ui.outputError(reason === 'not-allowed'
        ? 'Playback blocked. Click to try again or allow sound for this page.'
        : 'Could not play speech. Check your browser sound or try another voice in Memory.', p.preview);
    }

    function browserSpeech(p, retry = false) {
      if (!playing(p)) return;
      clearTimeout(p.timeout);
      releaseAudio(p);
      if (!window.speechSynthesis) return unavailable(p);
      const failed = reason => {
        if (!playing(p)) return;
        if (retry || p.started || reason === 'not-allowed') return unavailable(p, reason);
        releaseSpeech(p, true);
        p.timeout = setTimeout(() => browserSpeech(p, true), 80);
      };
      try {
        const u = p.utterance = ui.utterance(p.text, retry);
        const valid = () => playing(p) && p.utterance === u;
        u.onstart = () => { if (valid()) started(p); };
        u.onend = () => { if (valid()) finish(p); };
        u.onerror = e => { if (valid()) failed(e?.error); };
        p.timeout = setTimeout(() => failed('timeout'), 4000);
        if (window.speechSynthesis.paused) window.speechSynthesis.resume();
        window.speechSynthesis.speak(u);
      } catch { failed(); }
    }

    async function say(text, token = epoch, preview = false, localOnly = false) {
      if (!text || token !== epoch || !ui.canSpeak(preview) || session?.mode === 'dictation') return;
      interrupt();
      const p = playback = { text, preview, started: false, controller: new AbortController() };
      ui.outputError?.('', preview);
      render();
      if (localOnly || preview || !ui.cloudEnabled()) return browserSpeech(p);
      // Bound both the network request and audio startup. A late result must
      // never replace a fallback or speak over a new turn.
      p.timeout = setTimeout(() => {
        p.controller.abort();
        browserSpeech(p);
      }, 6000);
      try {
        const blob = await ui.cloudAudio(text, p.controller.signal);
        if (!playing(p) || p.controller.signal.aborted) return;
        if (!blob) return browserSpeech(p);
        p.url = URL.createObjectURL(blob);
        const audio = p.audio = new Audio(p.url);
        audio.onended = () => finish(p);
        audio.onerror = () => p.started ? unavailable(p) : browserSpeech(p);
        await audio.play();
        if (playing(p) && p.audio === audio) started(p);
      } catch {
        if (playing(p) && !p.controller.signal.aborted && !p.utterance) browserSpeech(p);
      }
    }

    function detach(s) {
      clearTimeout(s.restart);
      const rec = s.rec;
      s.rec = null;
      if (!rec) return;
      rec.onresult = rec.onend = rec.onerror = rec.onspeechstart = rec.onspeechend = null;
      try { rec.abort(); } catch { /* browser already released the recognizer */ }
    }

    function stopInput() {
      const s = session;
      session = null;
      if (s) {
        clearTimeout(s.timer);
        clearTimeout(s.stopTimeout);
        clearInterval(s.meter);
        detach(s);
        s.stream?.getTracks().forEach(track => track.stop());
        s.context?.close().catch(() => {});
        ui.keep(s.mode, transcript(s), rawText(s));
      }
      render();
    }

    function close() {
      interrupt();
      stopInput();
    }

    function fail(s, error) {
      if (!current(s)) return;
      // A failed recognition restart must not cancel an incoming answer.
      stopInput();
      ui.error(error === 'not-allowed' || error === 'service-not-allowed'
        ? 'Microphone access denied. Check site permissions or type your message.'
        : 'Voice input stopped. Check your microphone and connection, or type instead.');
    }

    // Use an echo-cancelled microphone stream for local activity and the orb.
    // Recognition results still handle interruption if audio analysis is unavailable.
    async function monitor(s) {
      try {
        if (!navigator.mediaDevices?.getUserMedia) return;
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        });
        if (!current(s)) { stream.getTracks().forEach(track => track.stop()); return; }
        s.stream = stream;
        const ctx = s.context = new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') await ctx.resume();
        if (!current(s)) return;
        const meter = s.analyser = ctx.createAnalyser();
        meter.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(meter);
        const buffer = new Float32Array(meter.fftSize);
        let floor = 0.006, loud = 0;
        s.meter = setInterval(() => {
          if (!current(s)) return;
          meter.getFloatTimeDomainData(buffer);
          let sum = 0;
          for (const value of buffer) sum += value * value;
          const rms = Math.sqrt(sum / buffer.length);
          if (rms > Math.max(0.023, floor * 3.5)) {
            loud++;
            if (loud >= 3) s.activity = now();
            // Speakers can trigger the meter. Only new recognized words
            // distinguish an interruption from LabPal's own audio.
          } else {
            loud = 0;
            floor = floor * 0.95 + rms * 0.05;
          }
        }, 40);
      } catch { /* Audio analysis is optional. Speech recognition has its own error path. */ }
    }

    function submit(s, manual) {
      if (!current(s) || s.mode !== 'call' || ui.busy()) return;
      const text = transcript(s);
      if (!text || (!manual && s.partial)) return;
      if (!canSend(text)) {
        s.waiting = true;
        render();
        return;
      }
      clearTimeout(s.timer);
      s.final = s.partial = '';
      s.waiting = false;
      // A late final result for a manually submitted interim must not send twice.
      if (manual) {
        detach(s);
        scheduleRestart(s);
      }
      interrupt();
      render();
      ui.send(text);
    }

    function scheduleTurn(s) {
      clearTimeout(s.timer);
      if (s.mode !== 'call' || !transcript(s)) return;
      const delay = s.partial ? Infinity : pauseFor(s.final);
      const check = () => {
        if (!current(s)) return;
        const remaining = (Number.isFinite(delay) ? delay : 7500) - (now() - s.activity);
        if (remaining > 0 || ui.busy() || s.inSpeech) {
          s.timer = setTimeout(check, Math.max(200, remaining));
        } else if (!Number.isFinite(delay)) {
          s.waiting = true; // Show a quiet hint. Never read a greeting over a fragment.
          render();
        } else submit(s, false);
      };
      s.timer = setTimeout(check, Number.isFinite(delay) ? delay : 7500);
    }

    function scheduleRestart(s) {
      clearTimeout(s.restart);
      s.restart = setTimeout(() => { if (current(s)) listen(s); }, 180);
    }

    function listen(s) {
      let rec;
      try { rec = s.rec = new s.Recognizer(); }
      catch { fail(s); return; }
      const valid = () => current(s) && s.rec === rec;
      const started = now();
      let received = false;
      rec.lang = 'en-US';
      rec.maxAlternatives = 4;
      rec.interimResults = true;
      rec.continuous = true;
      rec.onspeechstart = () => {
        if (!valid()) return;
        s.activity = now();
        s.inSpeech = true;
      };
      rec.onspeechend = () => {
        if (!valid()) return;
        s.activity = now();
        s.inSpeech = false;
      };
      rec.onresult = event => {
        if (!valid()) return;
        let final = '', partial = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const row = event.results[i];
          const words = ui.recognize ? ui.recognize(row) : row[0].transcript.trim();
          const echo = playback ? clean(playback.text) : now() < echoUntil ? lastEcho : '';
          if (s.mode === 'call' && echo && (' ' + echo + ' ').includes(' ' + clean(words) + ' ')) continue;
          if (row.isFinal) final = join(final, words);
          else partial = join(partial, words);
        }
        if (!final && !partial) return;
        received = true;
        s.failures = 0;
        interrupt();
        s.activity = now();
        s.final = join(s.final, final);
        s.partial = partial;
        s.waiting = false;
        if (final && !partial) s.inSpeech = false;
        render();
        scheduleTurn(s);
      };
      rec.onerror = ev => {
        if (!valid()) return;
        if (s.stopping) { close(); return; }
        if (ev?.error !== 'no-speech') fail(s, ev?.error);
      };
      rec.onend = () => {
        if (!valid()) return;
        s.rec = null;
        s.inSpeech = false;
        if (s.stopping) { close(); return; }
        if (!received && now() - started < 1000 && ++s.failures >= 4) { fail(s); return; }
        if (s.partial) {
          s.final = rawText(s);
          s.partial = '';
          // Preserve an unfinished segment for the next recognizer or manual send.
          clearTimeout(s.timer);
          s.waiting = true;
          render();
        }
        scheduleRestart(s);
      };
      try { rec.start(); } catch { fail(s); }
    }

    function start(mode) {
      if (session) close();
      if (!ui.available() || ui.busy()) return;
      interrupt();
      const Recognizer = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!Recognizer) { ui.error('Voice input is unavailable here. Type your message instead.'); return; }
      const s = session = { Recognizer, mode, final: '', partial: '', failures: 0, activity: now() };
      ui.begin(mode);
      render();
      listen(s);
      if (current(s)) monitor(s);
    }

    function stopDictation() {
      const s = session;
      if (!s?.rec || s.stopping) { close(); return; }
      s.stopping = true;
      s.stopTimeout = setTimeout(() => { if (current(s)) close(); }, 800);
      try { s.rec.stop(); } catch { close(); }
    }

    return {
      start, close, interrupt, say, render, stopDictation,
      sendTurn() { if (session) submit(session, true); },
      get mode() { return session?.mode; },
      get epoch() { return epoch; },
      get speaking() { return !!playback; },
      get analyser() { return session?.analyser; }
    };
  }
  return { create, pauseFor, canSend };
})();
if (typeof module !== 'undefined') module.exports = LabVoice;
