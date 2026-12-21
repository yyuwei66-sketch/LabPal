'use strict';

// Shared by live captions, dictation and the browser / server intake paths.
const LabIntake = (() => {
  const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
  const day = '(?:' + days.join('|') + ')';
  const number = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d+(?:\\.\\d+)?)';
  const time = number + '(?::\\d{2})?\\s*(?:am|pm)';
  const repair = '[, .–—-]+(?:(?:no|sorry|actually|I mean|I meant|make that|rather|correction)[, .–—-]+)+';
  const nameWord = "[\\p{L}][\\p{L}'’-]*";
  const intro = '(?:my name is|my name[’\\x27]s|call me)';
  const title = s => s[0].toUpperCase() + s.slice(1);

  // Correct the assistant's name only when it is being addressed. Keep the
  // original audio transcript intact for Restore and incremental captions.
  function normalizeAddress(text) {
    // A greeting or a comma before a request distinguishes an address from equipment.
    text = text.replace(/^\s*(?:(?:hi|hello|hey|okay|ok)[\s,!.]+(?:(?:okay|hey)[\s,]+)?lap[ -]?top\b(?=\s*(?:[,.!?]|$|(?:I|we|can you|could you|please|book|schedule|what|how|let['’]s|my name)\b))|lap[ -]?top(?=,\s*(?:I|we|can you|could you|please|book|schedule)\b))/i, 'Hi LabPal');
    return text.replace(/^\s*(?:(?:hi|hello|hey|okay|ok|play)[\s,!.]+(?:(?:okay|hey)[\s,]+)?|(?=(?:lab|love)[ -]*pal(?:[,.!?]|$)))(?:(?:lab|lap|love|lov|lav)[ -]*(?:pal|paul|pall)|lepau)\b[\s,]*/i,
      (match, offset, input) => /^[.!?]|^$/.test(input.slice(match.length)) ? 'Hi LabPal' : 'Hi LabPal, ');
  }
  const isGreeting = text => /^Hi LabPal[,.!?\s]*$/i.test(text);

  // Spoken clock phrases become explicit times. Quarter hours stay explicit
  // so the scheduling guard can ask for a half-hour start instead of rounding.
  const clockNumber = '(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|\\d{1,2})';
  const clockValue = w => Number(w) || ['','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'].indexOf(w.toLowerCase());
  const clockMeridian = h => h === 12 || (h >= 1 && h <= 5) ? 'pm' : 'am';
  function spokenClockWords(s) {
    const shown = (h, m, mer) => h + ':' + String(m).padStart(2, '0') + ' ' + mer;
    return s
      .replace(new RegExp('\\b(half past|quarter past|quarter to)\\s+(' + clockNumber + ')\\b(?!\\s+in the (?:morning|afternoon))(\\s*[ap]\\.?m\\.?(?![a-z]))?', 'gi'),
        (_, kind, word, mer) => {
          let h = clockValue(word), m = /half/i.test(kind) ? 30 : /past/i.test(kind) ? 15 : 45;
          if (/to/i.test(kind)) h = h === 1 ? 12 : h - 1;
          return mer ? h + ':' + String(m).padStart(2, '0') + mer : shown(h, m, clockMeridian(h));
        })
      .replace(new RegExp('\\b(' + clockNumber + ')\\s+(?:o[\'’]clock|sharp)\\b(\\s*[ap]\\.?m\\.?(?![a-z]))?', 'gi'),
        (_, word, mer) => mer ? clockValue(word) + ':00' + mer : shown(clockValue(word), 0, clockMeridian(clockValue(word))))
      .replace(new RegExp('\\b(at|from) (' + clockNumber + ') thirty\\b(?!\\s*(?:[ap]\\.?m|in the))', 'gi'),
        (_, lead, word) => lead + ' ' + shown(clockValue(word), 30, clockMeridian(clockValue(word))));
  }
  const fullDay = {mon:'Monday', tue:'Tuesday', tues:'Tuesday', wed:'Wednesday', thu:'Thursday', thur:'Thursday', thurs:'Thursday', fri:'Friday'};
  const spokenDays = s => s.replace(/\b(mon|tues?|wed|thu(?:rs?)?|fri)\b\.?(?=\s+(?:at|on|from|morning|afternoon|\d)|[\s,.!?]|$)/gi, (_, d) => fullDay[d.toLowerCase()]);

  function cleanSpeech(raw) {
    let s = String(raw).trim()
      .replace(/\b(?:um+|uh+|erm+)\b[ ,]*/gi, ' ')
      .replace(/\b(I (?:need|want|have)|my name is|I|the|and|on|to|for)(?:[\s,]+\1\b)+/gi, '$1')
      .replace(/^(?:hello|hi|hey|okay)(?:[ ,]+(?:okay|hey))?[ ,]+laptop[ ,]+(?=(?:I|we|let['’]s|can you|could you|what|how)\b)/i, 'Hello LabPal, ');
    s = spokenClockWords(spokenDays(normalizeAddress(s)))
      .replace(/\b(?:do the lap|in the lap)\b(?= (?:using|on|at|with|for))/gi, m => m.slice(0,-1) + 'b')
      .replace(/\blab(?:['’]?s)? (instrument|equipment)\b/gi, 'lab $1')
      .replace(/\b(?:I have to|I need to) do the lab using\b/gi, 'I need to use')
      .replace(/\bamongday\b(?=\s+(?:\d|morning|afternoon|at))/gi, 'on Monday')
      .replace(/\b([ap])\.\s*m\./gi, '$1m')
      .replace(/\bfull[- ]time (?=on (?:Monday|Tuesday|Wednesday|Thursday|Friday)\b)/gi, 'all day ')
      .replace(/\bnot (?:a |on )?(?=(?:Monday|Tuesday|Wednesday|Thursday|Friday)\b)/gi, 'not ')
      .replace(/\s+/g, ' ').trim();
    // Replace only matched pairs of the same kind. Do not erase an exclusion
    // ("not Wednesday") or guess a different name from its sound.
    // Resolve a correction of the entire interval before replacing single
    // times. Otherwise the old end can be paired with the new start.
    const edge = clockNumber + '(?::\\d{2})?(?:\\s*(?:am|pm))?';
    const interval = edge + '\\s*(?:to|until|[-–])\\s*' + edge;
    const correctedRange = new RegExp('(?<![\\w:.+-])'+interval+'\\b'+repair+'(?:from )?('+interval+')\\b','gi');
    while (correctedRange.test(s)) {
      correctedRange.lastIndex = 0;
      s = s.replace(correctedRange,'$1');
    }
    for (const unit of [day, time, number + '\\s*(?:hours?|hrs?)', 'morning|afternoon']) {
      const pair = new RegExp('\\b(?:' + unit + ')\\b' + repair + '(?:on |at )?(' + unit + ')\\b', 'gi');
      // A second repair may refer to the value that survived the first.
      let before;
      do { before = s; s = s.replace(pair, '$1'); } while (before !== s);
    }
    s = s.replace(new RegExp('\\b' + number + repair + '(' + number + ')\\s+(hours?|hrs?)\\b', 'gi'), '$1 $2')
      .replace(new RegExp('\\b(' + intro + ') ' + nameWord + repair + '(?:' + intro + ' )?(' + nameWord + ')(?=[,.!?]| (?:and|I|not)\\b|$)', 'giu'), '$1 $2')
      .replace(/\b(my name is|call me)\s+(?:[\p{L}'’-]+[,. ]+spelled\s+)?((?:[a-z][ -]){2,}[a-z])\b/giu,
        (_, lead, letters) => lead + ' ' + title(letters.replace(/[ -]/g, '').toLowerCase()))
      .replace(new RegExp('\\b(' + intro + ') (' + nameWord + ')', 'giu'), (_, lead, name) => lead + ' ' + title(name))
      .replace(new RegExp('\\b(' + day + ')\\b', 'gi'), m => title(m.toLowerCase()))
      .replace(/\b([MTWF][a-z]+day) (am|pm)\b/gi, (_, d, m) => d + (m.toLowerCase() === 'pm' ? ' afternoon' : ' morning'))
      .replace(/\bi\b/g, 'I')
      .replace(/\b(my name is [\p{L}'’-]+) (?:and )?(?=I (?:need|want|have|would|am)\b)/giu, '$1. ')
      .replace(/\b(am|pm|[0-9]:[03]0),\s+for (?=(?:one|two|three|four|five|six|seven|eight|nine|ten|an?|\d+(?:\.\d+)?) (?:hours?|minutes?)\b)/gi,'$1 for ')
      .replace(/\b(my schedule|my timetable) so I\b/gi, '$1. I')
      .replace(/\b(pm|am|morning|afternoon) (?=(?:Monday|Tuesday|Wednesday|Thursday|Friday)\b)/gi, '$1, ')
      .replace(/\s+(?:and )?I also /g, '. I also ')
      .replace(new RegExp('\\bnot (' + day + ') but (all day |in the morning |in the afternoon )?on (' + day + ')\\b', 'gi'), '$2on $3, not $1')
      .replace(/\s+([,.!?])/g, '$1').trim();
    return s ? title(s) : '';
  }

  // Run before cloud normalization as well as local parsing. A model must
  // never turn a refusal or an unresolved choice into a booking.
  function availabilityQuestion(text) {
    return text.match(/^(?:is|will)\s+(?:the\s+)?(.{1,60}?)\s+(?:be\s+)?(?:available|free)\s+(.+?)\s*[?.!]*$/i);
  }

  // Both local parsers use the same interval. An explicit AM/PM takes
  // precedence over the lab-hours convention for an unqualified "1 to 3".
  const rangePattern = /(?<![\w:.+-])(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:to|until|[-–])\s*(\d{1,2})(?::(\d{2}))?(?:\s*(am|pm))?\b(?![:\d-]|\s*(?:hours?|hrs?|minutes?|mins?)\b)/i;

  function clockRange(text) {
    const m = text.match(rangePattern);
    if (!m) return null;
    const value = (h,min,mer) => {
      if (mer && (+h<1 || +h>12) || ![0,30].includes(Number(min||0))) return NaN;
      const hour = mer ? +h%12 + (/pm/i.test(mer)?12:0)
        : +h>=1 && +h<=6 && !h.startsWith('0') ? +h+12 : +h;
      return hour + Number(min||0)/60;
    };
    const start=value(m[1],m[2],m[3]), end=value(m[4],m[5],m[6]);
    if (!(start>=8 && start<end && end<=18))
      return {clarify:'Please give a start and a later end within 08:00 to 18:00, in half-hour steps.'};
    return {from:clock(start),to:clock(end),hours:end-start};
  }

  // Route status reports before a bare time range can be interpreted as a booking.
  // "Done" is not proof of downtime. The agent must resolve that ambiguity.
  const doneStatus = /\b(?:is|was|will be)\s+done\b/i;
  const workingStatus = /\b(?:is|was|will be) (?:working|operational|back online|usable|fixed)\b/i;
  const unusable = /\b(?:(?:cannot|can not|can['’]t) be used|(?:is |will be |was )?not (?:working|operational|available|usable)|(?:isn['’]t|wasn['’]t) (?:working|operational|available|usable)|out of order|offline)\b/i;
  function outageMention(text) {
    if (doneStatus.test(text) || workingStatus.test(text) || unusable.test(text)) return true;
    return /\b(?:outage|broken|(?<!write )(?<!note )down|maintenance|downtime|out of service)\b/i.test(text) ||
      /\b(?:is|will be|was|mark .{1,50} as) unavailable\b/i.test(text) && !/\b(?:I|he|she|they|we|samples?)\b/i.test(text);
  }

  function schedulingGuard(text) {
    text = cleanSpeech(text);
    if (/\b\d{1,2}:(?!00|30)\d{2}\b|\b\d{1,2}:(?!00|30)\d{2}[ap]m\b/i.test(text))
      return 'Please choose a time on the hour or half hour. I haven’t rounded your time.';
    if (!/\b(?:move|change|reschedule|shift)\b/i.test(text)) {
      const range = clockRange(text);
      if (range?.clarify) return range.clarify;
      const multiple = range && rangePattern.test(text.replace(rangePattern,''));
      if (multiple && /\bor\b/i.test(text)) return 'Which of those time ranges should I use?';
    }
    if (/\b(?:not asking (?:you )?to|(?:don['’]t|do not|no longer) need|not looking to|not planning to)\b/i.test(text))
      return 'I left the calendar and any open draft unchanged. What would you like to do instead?';
    if (/\b(?:hours?|minutes?|hrs?|mins?)\s+or\s+(?:maybe )?\w+\s+(?:hours?|minutes?|hrs?|mins?)\b|(?:\d+|one|two|three|four)\s+or\s+\w+\s+(?:hours?|minutes?)\b/i.test(text))
      return 'Which single duration should I use?';
    if (new RegExp('\\b('+day+')\\b.*\\b(?:can[’\\x27]t|cannot|can no longer) (?:do|make|come on) \\1\\b','i').test(text))
      return 'That day sounds unavailable. Which day would work instead?';
    if (/\b(?:this week|week 1)\b/i.test(text) && /\b(?:next week|week 2|next \w+day)\b/i.test(text)
        || /\b\w+day\b.*\b\w+day (?:next week|week 2)\b/i.test(text) && !/\b(?:next week|week 2)\b.*\b\w+day\b/i.test(text))
      return 'Please clarify which week each date belongs to. Let’s plan one week at a time.';
    if (/\b(?:do not|don['’]t|never|please avoid|no need to|not going to|don['’]t want to|do not want to)\s+(?:actually |please )?(?:book|reserve|schedule|cancel|move|change|repeat|reschedule|use)\b/i.test(text))
      return 'I left the calendar and any open draft unchanged. What would you like to do instead?';
    if (/\bor\b/i.test(text) && /\b(?:book|reserve|need|use|schedule|move)\b/i.test(text) &&
        (windows(text).length > 1 || (text.match(/\b\d{1,2}(?::\d\d)?\s*(?:am|pm)\b/gi)||[]).length > 1))
      return 'Which single day and start time should I use? You can also ask for time options on one day.';
    if (/\b(?:book|reserve|need|use|grab|get|pencil me in|schedule|options|slots)\b/i.test(text) &&
        /\b\d+\s*(?:minutes?|mins?)\b/i.test(text) && [...text.matchAll(/\b(\d+)\s*(?:minutes?|mins?)\b/gi)].some(m=>Number(m[1])%30!==0))
      return 'How long should the session be? Please use 30-minute increments.';
    return null;
  }

  function spokenRequest(raw) {
    // Keep the final corrected day/time pair together. Correcting the day
    // alone must not fabricate a second session.
    const atTime = '(?:at\\s+)?(?:'+time+'|\\d{1,2}:\\d{2})';
    const corrected = new RegExp('\\b'+day+'\\s+'+atTime+repair+'(?:on )?('+day+'\\s+'+atTime+')\\b','gi');
    const hours = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
    const spokenClock = new RegExp('(?<!:)\\b(half past )?('+hours.slice(1).join('|')+'|\\d{1,2})\\s+(?:in the (morning|afternoon)|(am|pm))\\b','gi');
    const phrase = cleanSpeech(raw)
      .replace(/\b(eight|nine|ten|eleven)\s+(?:to|until)\s+(?:noon|midday)\b/gi,
        (_,start)=>clockValue(start)+' am to 12 pm')
      .replace(new RegExp('\\bfrom ('+clockNumber+') (to|until) ('+clockNumber+')\\b(?!:|\\s+(?:hours?|minutes?))','gi'),
        (_,a,sep,b)=>'from '+clockValue(a)+' '+sep+' '+clockValue(b))
      .replace(new RegExp('\\bat ('+clockNumber+')\\b(?=\\s+(?:on|for|next|this|'+day+')\\b|[,.!?]?$)','gi'),
        (match,n)=>{ const h=clockValue(n); return h>=8 && h<=12 ? 'at '+h+':00' : match; })
      .replace(/\ba couple of hours\b/gi,'2 hours')
      .replace(/\bat (\w+) on (\w+day) (morning|afternoon)\b/gi,'on $2 at $1 in the $3')
      .replace(new RegExp('\\b('+hours.slice(1).join('|')+'|\\d{1,2}) thirty(?: in the (morning|afternoon)| (am|pm))\\b','gi'),
        (_,h,period,ap)=>(Number(h)||hours.indexOf(h.toLowerCase()))+':30 '+(ap || (period.toLowerCase()==='morning'?'am':'pm')))
      .replace(corrected,'$1')
      .replace(spokenClock,(_,half,h,period,ap)=>{
        const n=Number(h)||hours.indexOf(h.toLowerCase());
        return n+(half?':30':'')+' '+(ap || (period.toLowerCase()==='morning'?'am':'pm'));
      })
      .replace(/\bI (?:can['’]t|cannot) start until\b/gi,'not before');
    // Bind an explicit final replacement to the only matching field.
    let request = cleanSpeech(phrase);
    const fix = request.match(/[.,]\s*(?:actually[,. ]+)?(?:scratch that[,. ]+)?make (?:it|that) (.+?)[.?!]*$/i);
    if (fix) {
      const lead = request.slice(0,fix.index);
      const duration = '(?:an?|ninety|thirty|sixty|'+number+')\\s+(?:hours?|minutes?)';
      const dateTime = '(?:'+day+'\\s+'+atTime+'|'+atTime+' on '+day+')';
      for (const field of [duration,dateTime,time,day]) {
        const re = new RegExp('\\b'+field+'\\b','gi');
        if (new RegExp('^'+field+'$','i').test(fix[1]) && lead.match(re)?.length===1) {
          request = lead.replace(re,fix[1]);
          break;
        }
      }
    }
    return request
      .replace(/^(?:hey |hi )?labpal[,!.\s]+(?=(?:can|could|would|please|show|give|book|i need)\b)/i,'')
      .replace(/^(?:please )?(?:(?:can|could|may|would) (?:i|we) (?:get|grab|have|use|reserve|book)|(?:can|could|would) you (?:pencil me in for|book|reserve))\s+/i,'I need ')
      .replace(/\bI (?:can['’]t|cannot) (?:make it|come|start) before\b/gi,'not before')
      .replace(/\bnext (Monday|Tuesday|Wednesday|Thursday|Friday)\b(?! next week)/gi,'$1 next week')
      .replace(/^(I need .+)\?$/i,'$1');
  }

  function introduction(text) {
    const re = new RegExp('\\b' + intro + '\\s+(' + nameWord + ')(?:\\s+((?!(?:And|But|For|My|From|In|On|Then|Monday|Tuesday|Wednesday|Thursday|Friday)\\b)[A-Z][a-z]+))?(?=[\\s,.!?]|$)', 'gu');
    const normalized = text.replace(new RegExp('\\b' + intro + '\\b', 'gi'), m => m.toLowerCase());
    const match = [...normalized.matchAll(re)].at(-1);
    if (!match || /\b(?:if|whether|said|say|think|thought|guess|don't|do not|never|not)\s*$/i.test(text.slice(0, match.index)) ||
        isCalendarWord(match[1]) || /^(?:not|actually|sorry|a|the|on|at|when|later|back|tomorrow|please|maybe|what|is)$/i.test(match[1])) return null;
    const name = title(match[1]) + (match[2] ? ' ' + match[2] : '');
    const before = text.slice(0, match.index);
    const preserve = /\b(?:schedule|timetable|hours?|need|book|use|busy|meeting|class|reserve|cancel|move)\b/i.test(before);
    const suffix = text.slice(match.index + match[0].length).replace(/^[, .!]*(?:not (?!\w+day\b)[\p{L}'’-]+[, .!]*)?(?:and |so )?/iu, '').trim();
    const rest = preserve ? [before.replace(/(?:\band\b|[,.!\s])+$/i, ''), suffix].filter(Boolean).join('. ') : suffix;
    return { name, rest };
  }

  function recognize(row, currentName) {
    const best = row[0].transcript.trim();
    if (!currentName || /^Member \d+$/i.test(currentName) || row.length < 2) return best;
    const first = introduction(best);
    if (!first || /\b(?:not|sorry|actually|correction)\b/i.test(best)) return best;
    for (const alt of Array.from(row).slice(1)) {
      const other = introduction(alt.transcript);
      if (other?.name.toLowerCase() === currentName.toLowerCase() && other.rest === first.rest) {
        return best.replace(new RegExp('\\b(' + intro + '\\s+)' + first.name + '\\b', 'i'), '$1' + currentName);
      }
    }
    return best;
  }

  const weekDay = new RegExp('\\b' + day + '\\b', 'gi');
  const hoursPattern = /\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/gi;
  const clock = n => String(Math.floor(n)).padStart(2, '0') + (n % 1 ? ':30' : ':00');
  const label = w => days[w.day % 5] + (w.day >= 5 ? ' next week' : '');

  // Each weekday gets its own local time expression. An exclusion wins over
  // a repeated mention; a single start time is not a session duration.
  function windows(text) {
    const mentions = [...text.matchAll(weekDay)];
    const result = new Map();
    for (const [i, match] of mentions.entries()) {
      const key = days.findIndex(d => d.toLowerCase() === match[0].toLowerCase()) + (/\b(?:next week|week 2)\b/i.test(text) ? 5 : 0);
      const before = text.slice(0, match.index);
      const after = text.slice(match.index + match[0].length, mentions[i + 1]?.index);
      const excluded = /\b(?:not|except|avoid|skip|busy|unavailable|meeting|classes?|no lab|can't|cannot)(?: (?:on|a|for))?\s*$/i.test(before)
        || /^\s*(?:is |I'm |I am )?(?:busy|unavailable|off|blocked|I have (?:a )?(?:meeting|class))\b/i.test(after);
      if (result.get(key)?.excluded) continue;
      const w = {day:key, excluded, start:8, end:18, description:''};
      result.set(key, w);
      const part = after.replace(/^\s*(?:next week|week [12])\b/i,'').match(/^\s*,?\s*(?:(?:at|from|in the|for)\s+)?(all day|full[- ](?:day|time)|morning|afternoon|am\b|pm\b|\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\d{1,2}:\d{2})/i)?.[1]
        || before.match(/\b(all day|full[- ](?:day|time)|morning|afternoon|\d{1,2}(?::\d{2})?\s*(?:am|pm))\s+on\s*$/i)?.[1];
      if (!part) continue;
      if (/^(?:all|full)/i.test(part)) {
        w.full = true;
        w.description = ' all day';
      } else if (/^(?:morning|am)$/i.test(part)) {
        w.description = ' morning';
        w.end = 12;
      } else if (/^(?:afternoon|pm)$/i.test(part)) {
        w.description = ' afternoon';
        w.start = 13;
      } else {
        const [, h, m, meridian] = part.match(/^(\d+)(?::(\d+))?\s*(am|pm)?/i);
        w.start = (meridian ? Number(h) % 12 + (/pm/i.test(meridian) ? 12 : 0) : Number(h)) + Number(m || 0) / 60;
        if (meridian && (+h > 12 || +h < 1) || +m >= 60 || w.start < 8 || w.start >= 18 || !Number.isInteger(w.start * 2)) w.invalid = true;
        w.description = ' at ' + (w.invalid ? part : clock(w.start));
      }
    }
    return [...result.values()].sort((a,b) => a.day - b.day);
  }

  // Transcripts often have a greeting, a goal and then a question, with
  // neither a sentence boundary nor a question mark.
  function planningHelp(text) {
    const asksForInputs = /\bwhat (?:else )?you (?:need|require) from (?:me|us)\b/i.test(text) || /\b(?:what|which)(?: else)?(?: (?:details|information|info|inputs?|data|things))? (?:do|would|will|did) you (?:need|require|want)\b/i.test(text)
      || /\bwhat(?: else)?(?: (?:details|information|info|inputs?|data))? (?:(?:should|can|must|shall) (?:I|we)|do (?:I|we) need to) (?:provide|share|send|tell|give|enter|prepare)\b/i.test(text)
      || /\b(?:what (?:information|details|inputs?) (?:are|is) (?:required|needed)|how (?:do|can|should) (?:I|we) (?:book|schedule|plan|reserve|get started))\b/i.test(text);
    const generalGoal = /\b(?:plan(?:ning)?|schedul(?:e|ing)|book(?:ing)?|organize|arrange) (?:an? |the |my |our )?(?:experiments?|lab work|lab time|sessions?|week)\b/i.test(text)
      || /\b(?:need|want) help (?:with |to )?(?:planning|scheduling|booking|getting started)\b/i.test(text);
    if (!asksForInputs && (!generalGoal || /\b(?:using|use|with the|hours?|hrs?|deadline|busy|meeting|class|unavailable|on the|cancel|move|repeat)\b/i.test(text))) return null;
    const week = /\b(?:next week|week\s*2)\b/i.test(text) ? 'next week' : '';
    const readback = 'To plan your experiment' + (week ? ' next week' : '') +
      ', tell me which equipment you need, how long each session takes, and your preferred days and times. Include any busy times or deadlines. Which instrument should we start with?';
    return {intent:'ask', items:[], readback, source:'local', planningWeek:week};
  }

  function invalidResource(value) {
    return !value || isCalendarWord(value)
      || /^(?:(?:the |my |our )?(?:lab|laboratory|facility|workspace|equipment|instrument|room|space)|.*\bexperiments?)$/i.test(value)
      || /^(?:from|for|to|about|with|by|at|on|in|you|me|us|we|I|help|details|information|someone|something|anything|please|right now|how|what|which|when|where|why)\b/i.test(value)
      || /^(?:an? |the |my |our )?(?:experiments?|lab work|lab time|plans?|sessions?|schedule|timetable|time slots?)$/i.test(value);
  }

  function resourceName(tail) {
    const value = tail.replace(/^(?:I(?:'ll| will)? (?:need|use)|it(?:'s| is)|that would be|I'll be using)\s+/i, '').replace(/^(?:the |an? |my |our )/i,'')
      .split(/\s+(?:on|for|from|at|each|every|and|next|this|not|except|all day|morning|afternoon|monday|tuesday|wednesday|thursday|friday|\d+ hours?)\b|[,.;!?]/i)[0].trim();
    if (invalidResource(value) || /^(?:\d+\s*(?:am|pm)\b|morning|afternoon|tomorrow|next week|it takes|it will take|about|around|yes|no|not sure|any time|anytime)\b/i.test(value)
        || /^(?:lab(?:oratory)?(?:'s)?\s*)?(?:instrument[s]?|equipment|device|resource|time|work|session|space|all day)?$/i.test(value)
        || /^(?:\d+(?:\.\d+)?(?:\s*(?:hours?|hrs?|h)\b|$)|I |please |to\b|a |yes\b|no\b|it\b|that\b|my |what |can |how |thanks|hello\b|hi\b|ok(?:ay)?\b)/i.test(value)
        || value.length > 40 || value.split(/\s+/).length > 4) return '';
    return value;
  }

  // Short catalog names must not absorb a different model, numbered unit or
  // word (PCR / qPCR, HPLC-1 / HPLC-10). Prefer an explicit name in the request.
  function mentionsDevice(text, name) {
    const escaped = name.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
    return new RegExp('(?:^|[^\\w-])' + escaped + '(?![\\w-]|\\s+\\d+\\b(?![:.]|\\s*(?:am|pm|h|hrs?|hours?|mins?|minutes?)\\b))','i').test(text);
  }

  function namedDevices(text,catalog) {
    const found = catalog.filter(d => !invalidResource(d) && mentionsDevice(text,d));
    return found.filter(d => !found.some(other => other !== d && mentionsDevice(other,d) && other.length>d.length));
  }

  function resource(text, catalog, followUp) {
    // In "scanner for two hours on Monday", "on" introduces a date.
    // In "two hours on the scanner", it introduces the resource.
    const parts = text.split(/\b(?:use|using|book|reserve|need|hours? (?:on|with)|instrument is|equipment is)\s+/i);
    if (!followUp || parts.length > 1 && /^(?:i|we|please|i would like to)\s*$/i.test(parts[0])) parts.shift();
    const candidate = parts.reverse().map(resourceName).find(Boolean);
    if (candidate) return candidate;
    const known = namedDevices(text,catalog);
    return known.length===1 ? known[0] : '';
  }

  function localDate(now = new Date()) {
    return [now.getFullYear(), String(now.getMonth()+1).padStart(2,'0'), String(now.getDate()).padStart(2,'0')].join('-');
  }

  function resolveTomorrow(text, start, today = localDate()) {
    if (!/\btomorrow\b/i.test(text)) return {text};
    // Compare calendar dates, not elapsed local hours across a DST change.
    const offset = (Date.parse(today) - Date.parse(start)) / 86400000 + 1;
    if (/\b(?:next week|week [12]|day after tomorrow|Monday|Tuesday|Wednesday|Thursday|Friday)\b/i.test(text))
      return {clarify:'Please use explicit weekdays and week numbers instead of mixing dates with tomorrow.'};
    if (!Number.isInteger(offset) || offset < 0 || offset >= 12 || offset % 7 >= 5)
      return {retryDay:true, clarify:'Tomorrow is outside the available weekdays. The calendar starts on ' + start + '. Which weekday in the two-week calendar should I use?'};
    return {text:text.replace(/\btomorrow\b/gi, days[offset % 7]) + (offset >= 7 ? ' next week' : '')};
  }

  // Strip boundaries before finding preferred dates so they cannot create bookings.
  function limits(raw, previous = {}, periods = []) {
    const values = {...previous};
    let text = raw, clarify;
    const weekday = '(?:Monday|Tuesday|Wednesday|Thursday|Friday)';
    const date = '((?:next week |next )?' + weekday + '(?: next week| week [12])?)';
    const timeOfDay = '(morning|afternoon|noon|midday|\\d{1,2}:\\d\\d(?:\\s*[ap]m)?|\\d{1,2}\\s*[ap]m)';
    const ready = "(?:(?:my |the |our )?(?:(?:samples?|specimens?|materials?|results?)\\s+)(?:(?:won['’]t|will not|will|is|are|isn['’]t|aren['’]t|can only|can|should|not|only|be|get)\\s+)*(?:ready|available|arrive|arrives)(?:\\s+(?:only|not|until|on|from|after|before|by))*|(?:I (?:can only start|can['’]t start until|cannot start until)|not before|no earlier than|earliest start(?: is)?|start no earlier than))";
    const due = '(?:(?:I |it |the run )?(?:also )?(?:(?:must|has to|needs? to|have to) )?(?:be )?(?:finish(?:ed)?|end|done|complete|due) (?:by|before)|(?:hard )?deadline(?: is| of| on| by|:)?|by|before(?= (?:lunch|noon|12:00)))';
    text = text.replace(/\b(by|before) lunch(?:time)?\b/gi,'$1 12:00')
      .replace(/\b(until|ready at|before|by|after|from) (eight|nine|ten|eleven|twelve|[89]|1[012])\b(?![:.]\d|\s*(?:am|pm|hours?|minutes?))/gi,
        (_,prefix,h) => prefix + ' ' + (Number(h) || 8 + ['eight','nine','ten','eleven','twelve'].indexOf(h.toLowerCase())) + ':00');
    function take(kind, prefix) {
      const p = new RegExp('\\b'+prefix+'\\s+(?:on )?(?:'+date+'(?:[, ]+(?:at |in the )?'+timeOfDay+')?|(?:at )?'+timeOfDay+'(?: on)? '+date+')\\b','gi');
      text = text.replace(p,(phrase,firstDay,lastTime,firstTime,lastDay) => {
        const dayText = firstDay || lastDay;
        const d = days.findIndex(x => dayText.toLowerCase().includes(x.toLowerCase())) +
          (/next|week 2/i.test(dayText) || (/\bnext week\b/i.test(raw) && !/week 1/i.test(dayText)) ? 5 : 0);
        const part = (lastTime || firstTime || '').toLowerCase();
        let h = kind === 'ready' ? 8 : 18;
        if (part === 'morning') h = kind === 'ready' ? 8 : 12;
        else if (part === 'afternoon') h = kind === 'ready' ? 13 : 18;
        else if (part === 'noon' || part === 'midday') h = 12;
        else if (part) {
          const [,hour,min,ap] = part.match(/^(\d+)(?::(\d+))?\s*([ap]m)?/);
          if (ap && (+hour > 12 || +hour < 1) || +min >= 60) clarify = 'Please check the time for this constraint.';
          h = (ap ? +hour%12 + (ap === 'pm' ? 12 : 0) : +hour) + Number(min||0)/60;
        }
        if (h<8 || h>18 || !Number.isInteger(h*2)) clarify = 'Use half-hour boundaries from 08:00 to 18:00.';
        const slot = d*20 + (h-8)*2;
        if (values[kind] != null && values[kind] !== slot) clarify = 'Which single availability time and deadline should I use?';
        values[kind] = slot;
        return ' ';
      });
    }
    take('ready',ready);
    take('deadline',due);
    // Bind a time-only boundary only to a single, unambiguous booking day.
    const dates = windows(text);
    const anchors = (dates.length ? dates : periods).filter(w => !w.excluded);
    if (!anchors.length && !dates.length && new RegExp('\\b(?:before|after) '+timeOfDay+'\\b','i').test(text) &&
        !/\b(?:busy|meeting|class|unavailable|samples?|specimens?|materials?)\b/i.test(text)) {
      return {values, text, clarify:'Which weekday does this time limit apply to?', undated:raw};
    }
    if (anchors.length === 1) {
      // "Tuesday before 11 am" limits the end, not the preferred start.
      // Keep the weekday in the request when inserting the anchored limit.
      for (const [kind,prefix] of [['ready','(?:'+ready+'|after)'],['deadline','(?:'+due+'|before)']]) {
        const implicit = new RegExp('\\b(' + prefix + ')\\s+(?:at )?' + timeOfDay + '\\b','gi');
        text = text.replace(implicit, (_,lead,time) => lead + ' ' + label(anchors[0]) + ' at ' + time);
        take(kind,prefix);
      }
    }
    text = text.replace(/\b(?:after|depends on|following)\s+(?:task\s+)?(M\d+_\d+)\b/ig, (_,id)=>{
      values.deps = [...new Set([...(values.deps || []),id.toUpperCase()])];
      return ' ';
    });
    if (/\b(?:samples?|specimens?|materials?)\b[^.!?]{0,60}\b(?:ready|available|arrive)\b|\b(?:earliest start|not before|no earlier than|cannot start|can't start|depends on|after task)\b/i.test(text))
      clarify = 'When can the run start? Please specify a weekday and time, or a prerequisite booking ID.';
    if (/\b(?:deadline|(?:finish|done|complete|end) (?:by|before)|before 12:00)\b/i.test(text))
      clarify = 'Which weekday and time is the deadline?';
    return {values, text:text.replace(/\s+/g,' ').replace(/(?:[,.; ]|\band|\bbut)+$/gi,'').trim(),clarify};
  }

  // Keep each range paired with its own day and resource. Inherit only a
  // missing resource on a dated continuation, or a single established day.
  function intervals(text,catalog,canonicalize) {
    const ranges = [...text.matchAll(new RegExp(rangePattern.source,'gi'))];
    if (ranges.length<2 || !/\b(?:book|reserve|need|use|using)\b/i.test(text) ||
        /\b(?:busy|meeting|unavailable|class|move|repeat|cancel|reschedule|deadline|maintenance)\b/i.test(text)) return null;
    const ask = {items:[],clarify:'Please give the instrument, weekday and one time range for each step. I haven’t created a partial draft.'};
    const parts = text.split(/\s*(?:[,;.]?\s*(?:\band then\b|\bthen\b|\band\b|[,;]|\.(?=\s)))\s*/i);
    if (parts.length!==ranges.length || /\b(?:not|except|avoid|or|before|after|instead|hours?|minutes?)\b/i.test(text)) return ask;
    const items = [], descriptions = [];
    for (const [i,part] of parts.entries()) {
      const interval = part.match(rangePattern), range = clockRange(part);
      if (!range?.hours) return ask;
      const dates = windows(part);
      if (dates.length>1 || dates[0]?.excluded) return ask;
      const dayIndex = dates[0]?.day ?? items.at(-1)?.day;
      if (dayIndex==null) return ask;
      const base = part.replace(interval[0],' ').replace(/\b(?:on|from|at|next week|this week|week [12]|monday|tuesday|wednesday|thursday|friday)\b/gi,' ')
        .replace(/^(?:\s*(?:i |we )?(?:also )?(?:need to use|need|use|using|book|reserve)\b\s*)/i,'')
        .replace(/[.!?]+$/,'').replace(/\s+/g,' ').trim();
      const device = base ? resourceName(base) : items.at(-1)?.device;
      if (!device || namedDevices(part,catalog).length>1) return ask;
      const name = canonicalize(device,catalog);
      const then = i>0 && /\bthen\b/i.test(text.slice(ranges[i-1].index+ranges[i-1][0].length,ranges[i].index));
      if (then && (dayIndex<items.at(-1).day || dayIndex===items.at(-1).day && range.from<clockRange(parts[i-1]).to))
        return {items:[],clarify:'The next step starts before the previous one ends. What time should it start?'};
      items.push({kind:'add_task',day:dayIndex,device:name,from:range.from,hours:range.hours,seqAfterPrev:then});
      descriptions.push((then?'then ':'')+name+' on '+label({day:dayIndex})+' '+range.from+'–'+range.to);
    }
    return {intent:'add_task',items,source:'local',readback:'Draft: '+descriptions.join('; ')+'. Confirm to coordinate all steps?'};
  }

  function schedule(text, previous, catalog, canonicalize, bounds = {}) {
    // A single explicit interval supplies both length and start, including
    // when the day or instrument is supplied in a later turn.
    const range = clockRange(text);
    if (range?.hours && !text.match(hoursPattern) &&
        !/\b(?:and|or|busy|unavailable|meeting|maintenance|outage|after|before|by|move|change|cancel|repeat|reschedule)\b/i.test(text)) {
      const interval = text.match(rangePattern);
      const lead = text.slice(0, interval.index).replace(/\b(?:from|at)\s*$/i,'');
      const rest = text.slice(interval.index + interval[0].length);
      if (!rangePattern.test(rest)) text = lead + 'at ' + range.from + ' for ' + range.hours + ' hours' + rest;
    }
    const purpose = text.match(/\b(?:for|run|do|schedule|plan|start|conduct|perform)\s+(?:(?:the|my|our|an?)\s+)?([\w-]+(?: [\w-]+){0,5} experiment)\b/i)?.[1];
    const details = purpose ? text.replace(purpose, '').trim() : text;
    const week = /\b(?:this week|week 1)\b/i.test(text) ? '' :
      /\b(?:next week|week 2)\b/i.test(text) ? 'next week' : previous?.week;
    let periods = windows(week ? details + ' ' + week : details);
    const follow = previous && (!periods.length || !previous.periods.length || previous.periods.some(w => !w.description))
      && !/\b(?:schedule|cancel|move|repeat|change|show|why|what|when|busy|meeting|class|forget|instead)\b|\?/i.test(text);
    const hours = [...text.matchAll(hoursPattern)].map(m => +m[1]);
    const generic = /\b(?:lab (?:instrument|equipment)|use the lab|in the lab|instrument|equipment)\b/i.test(text);
    const request = /\b(?:use|using|need|reserve|book|available|availability|work in|planning|plan my|talk .*my schedule|tell you .*my schedule|my schedule is)\b/i.test(text)
      || /^(?:Monday|Tuesday|Wednesday|Thursday|Friday)\b/i.test(text);
    if (!follow && !request && !purpose) return null;
    if (/^(?:what|when|why|how|which|where|who|show|tell me|list|explain)\b/i.test(text)) return null;
    if (/\b(?:repeat|reschedule|cancel|move|instead|by|deadline|before|after|then|through|until|weekend|saturday|sunday|next (?:monday|tuesday|wednesday|thursday|friday))\b|\d\s*(?:am|pm)?\s*(?:to|[-–])\s*\d/i.test(text)) return null;
    if (/\b(?:meeting|class|appointment|lecture|teach|teaching|outage|maintenance|busy|unavailable)\b/i.test(text)) return null;
    if (/(?:\band|,)\s+(?:I\s+)?(?:also\s+)?(?:need|use|book|reserve|\d+\s+hours?\s+on)\b/i.test(text)) return null;
    if (/\band (?:the |a |an )/i.test(text) && periods.length > 1) return null;
    const device = resource(details, catalog, follow && !previous.device);
    const timeHint = details.match(/\b(?:morning|afternoon|all day|\d{1,2}(?::\d{2})?\s*(?:am|pm)|\d{1,2}:\d{2})\b/i)?.[0];
    if (follow && !device && !hours.length && !periods.length && !timeHint && !purpose) return null;
    if (periods.some(w=>w.invalid)) return {clarify:'Please choose a start between 08:00 and 17:30 on a half-hour boundary.'};
    if (periods.length===1 && periods[0].description && !periods[0].full && hours.length===1 &&
        periods[0].start+hours[0]>periods[0].end && !follow) {
      const w = periods[0];
      return {clarify:'The full session must fit before '+clock(w.end)+' on '+label(w)+'. What earlier start or shorter duration works?',
        context:{week,device:device ? canonicalize(device,catalog) : '',periods,hours:hours[0],purpose}};
    }
    // Leave fully specified single requests to the standard parser, preserving
    // the user's exact wording for Edit and any additional constraints.
    if (!follow && !purpose && periods.length === 1 && periods[0].description && device && hours.length && !generic && !(Object.keys(bounds).length && /morning|afternoon/.test(periods[0].description)) && !/\bmy (?:schedule|timetable)\b/i.test(text)) return null;
    if (!follow && !purpose && !generic && !device && !hours.length && !periods.length) return null;
    if (new Set(hours).size > 1 || namedDevices(text,catalog).length > 1) return null;
    if (follow && !periods.length) periods = previous.periods;
    const hint = timeHint || (follow && previous.timeHint);
    if (hint && periods.length === 1 && (!periods[0].description || (timeHint && periods === previous?.periods))) {
      const w = periods[0];
      periods = windows(days[w.day % 5] + ' ' + hint + (w.day >= 5 ? ' next week' : ''));
    }
    const plan = {
      week,
      periods,
      timeHint: !periods.length ? hint : undefined,
      purpose: purpose || (follow && previous.purpose) || '',
      device: device ? canonicalize(device, catalog) : follow ? previous.device : '',
      hours: hours[0] ?? (follow ? previous.hours : null)
    };
    const wanted = plan.periods.filter(w => !w.excluded);
    const window = wanted.length === 1 && wanted[0];
    let timeRange = '';
    if (window && /morning|afternoon/.test(window.description) && (bounds.ready != null || bounds.deadline != null)) {
      const base = window.day * 20;
      const start = Math.max(window.start, 8 + ((bounds.ready ?? 0) - base) / 2);
      const end = Math.min(window.end, 8 + ((bounds.deadline ?? 200) - base) / 2);
      if (start >= end) return {intent:'chat', items:[], source:'local', clarify:'That time window does not fit your limits. Please specify a different day or time.'};
      const narrowed = {...window, start, end, description:' at ' + clock(start)};
      wanted[0] = narrowed;
      timeRange = ' on ' + label(window) + ' between ' + clock(start) + ' and ' + clock(end);
    }
    const skip = plan.periods.filter(w => w.excluded).map(label);
    const avoid = skip.length ? ' Skip ' + skip.join(', ') + '.' : '';
    const clarify = (question, context = plan) => ({context, intent:'chat', items:[], clarify:question, source:'local'});
    const goal = plan.purpose ? (/^(?:my|our|the|an?)\s/i.test(plan.purpose) ? ' for ' : ' for the ') + plan.purpose : '';
    if (skip.length && !wanted.length) return clarify('I’ll leave ' + skip.join(', ') + ' out. Which days work for you?', plan);
    if (wanted.length < 2) {
      if (!plan.device) return clarify('Which instrument or shared space do you need' + goal + '?');
      if (plan.hours == null && !wanted[0]?.full && !/^all day$/i.test(hint)) return clarify('How long do you need the ' + plan.device + goal + timeRange + '?');
      if (!wanted.length) return clarify('Which day' + (hint ? '' : ' and time') + (week ? ' next week' : '') + ' would you prefer' + goal + '?');
    }
    const summary = 'Your preferred times' + (plan.device ? ' for ' + plan.device : '') + ' are ' + wanted.map(w => label(w) + w.description).join(', ') + '.' + avoid;
    if (wanted.some(w => w.invalid)) return clarify(summary + ' Please restate the times in half-hour steps between 08:00 and 18:00.', null);
    const missing = [];
    if (!plan.device) missing.push('which instrument you need');
    const timed = wanted.filter(w => !w.full);
    if (plan.hours == null && timed.length) missing.push('how many hours you need on ' + timed.map(label).join(' and '));
    const untimed = timed.filter(w => !w.description);
    if (untimed.length) missing.push('what time to start on ' + untimed.map(label).join(' and '));
    if (missing.length) return clarify(summary + ' Could you tell me ' + missing.join(' and ') + '?');
    const items = [];
    for (const w of wanted) {
      const duration = w.full ? 10 : plan.hours;
      if (!Number.isInteger(duration * 2) || duration <= 0 || w.start + duration > w.end)
        return clarify(summary + ' How long should the session be? It must fit before ' + clock(w.end) + ' on ' + label(w) + ' in half-hour steps.');
      items.push({kind:'add_task', device:plan.device, day:w.day, from:clock(w.start), hours:duration});
      if (plan.purpose) items.at(-1).title = plan.purpose;
    }
    const times = items.map((item,i) => label(wanted[i]) + ' ' + item.from + '–' + clock(wanted[i].start + item.hours));
    const editable = 'I need the ' + plan.device + goal + (timed.length ? ' for ' + plan.hours + ' hours each' : '') + ' on ' +
      wanted.map(w => label(w) + w.description).join(', ') + (skip.length ? ', not ' + skip.join(', not ') : '');
    return {intent:'add_task', items, requestText:editable, source:'local',
      readback:'Draft: ' + plan.device + goal + ' on ' + times.join(', ') + '.' + avoid + ' Confirm to coordinate these times?'};
  }

  function isCalendarWord(text) {
    return /^(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|next week|week \d|lab instrument|equipment|not|my plan)\b/i.test(text);
  }

  function missingBooking(text, device, duration, weekday) {
    let clarify;
    if (invalidResource(device)) clarify = 'Which instrument or shared space do you need?';
    else if (!duration) clarify = 'How long do you need the ' + device + '?';
    else if (!Number.isInteger(weekday)) clarify = 'Which day should I plan for the ' + device + '?';
    else if (!clockRange(text)?.hours && !/\b(?:morning|afternoon|\d{1,2}:\d\d|\d{1,2}\s*(?:am|pm)|(?:from|at) \d{1,2})\b/i.test(text)) {
      clarify = 'What time would you like to start on the ' + device + '?';
    }
    return clarify ? {intent:'chat', items:[], clarify, source:'local'} : null;
  }

  return { intervals, outageMention, doneStatus, workingStatus, unusable, clockRange, mentionsDevice, namedDevices, spokenRequest, schedulingGuard, availabilityQuestion, normalizeAddress, isGreeting, localDate, resolveTomorrow, limits, cleanSpeech, introduction, recognize, schedule, windows, planningHelp, invalidResource, missingBooking };
})();
if (typeof module !== 'undefined') module.exports = LabIntake;
