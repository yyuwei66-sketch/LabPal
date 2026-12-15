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

  function cleanSpeech(raw) {
    let s = String(raw).trim()
      .replace(/\b(?:um+|uh+|erm+)\b[ ,]*/gi, ' ')
      .replace(/\b(I (?:need|want|have)|my name is|I|the|and|on|to|for)(?:[\s,]+\1\b)+/gi, '$1')
      .replace(/^(?:hello|hi|hey|okay)(?:[ ,]+(?:okay|hey))?[ ,]+laptop[ ,]+(?=(?:I|we|let['’]s|can you|could you|what|how)\b)/i, 'Hello LabPal, ')
      .replace(/^(?:hey|hi|hello|play)\s+(?:lab\s*pal|lepau|lab paul)\b[ ,]*/i, 'Hi LabPal, ')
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
    for (const unit of [day, time, number + '\\s*(?:hours?|hrs?)', 'morning|afternoon']) {
      const pair = new RegExp('\\b(?:' + unit + ')\\b' + repair + '(?:on |at )?(' + unit + ')\\b', 'gi');
      s = s.replace(pair, '$1');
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
      .replace(/\b(my schedule|my timetable) so I\b/gi, '$1. I')
      .replace(/\b(pm|am|morning|afternoon) (?=(?:Monday|Tuesday|Wednesday|Thursday|Friday)\b)/gi, '$1, ')
      .replace(/\s+(?:and )?I also /g, '. I also ')
      .replace(new RegExp('\\bnot (' + day + ') but (all day |in the morning |in the afternoon )?on (' + day + ')\\b', 'gi'), '$2on $3, not $1')
      .replace(/\s+([,.!?])/g, '$1').trim();
    return s ? title(s) : '';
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
      const part = after.match(/^\s*,?\s*(?:(?:at|from|in the|for)\s+)?(all day|full[- ](?:day|time)|morning|afternoon|am\b|pm\b|\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\d{1,2}:\d{2})/i)?.[1]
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
    const asksForInputs = /\b(?:what|which)(?: else)?(?: (?:details|information|info|inputs?|data|things))? (?:do|would|will|did) you (?:need|require|want)\b/i.test(text)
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

  function resource(text, catalog, followUp) {
    const known = catalog.filter(d => !invalidResource(d) && text.toLowerCase().includes(d.toLowerCase()));
    if (known.length === 1) return known[0];
    // In "scanner for two hours on Monday", "on" introduces a date.
    // In "two hours on the scanner", it introduces the resource.
    const parts = text.split(/\b(?:use|using|book|reserve|need|hours? (?:on|with)|instrument is|equipment is)\s+/i);
    if (!followUp || parts.length > 1 && /^(?:i|we|please|i would like to)\s*$/i.test(parts[0])) parts.shift();
    return parts.reverse().map(resourceName).find(Boolean) || '';
  }

  function schedule(text, previous, catalog, canonicalize) {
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
    // Leave fully specified single requests to the standard parser, preserving
    // the user's exact wording for Edit and any additional constraints.
    if (!follow && !purpose && periods.length === 1 && periods[0].description && device && hours.length && !generic && !/\bmy (?:schedule|timetable)\b/i.test(text)) return null;
    if (!follow && !purpose && !generic && !device && !hours.length && !periods.length) return null;
    if (new Set(hours).size > 1 || catalog.filter(d => text.toLowerCase().includes(d.toLowerCase())).length > 1) return null;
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
    const skip = plan.periods.filter(w => w.excluded).map(label);
    const avoid = skip.length ? ' Skip ' + skip.join(', ') + '.' : '';
    const clarify = (question, context = plan) => ({context, intent:'chat', items:[], clarify:question, source:'local'});
    const goal = plan.purpose ? ' for the ' + plan.purpose : '';
    if (skip.length && !wanted.length) return clarify('I’ll leave ' + skip.join(', ') + ' out. Which days work for you?', plan);
    if (wanted.length < 2) {
      if (!plan.device) return clarify('Which instrument or shared space do you need' + goal + '?');
      if (plan.hours == null && !wanted[0]?.full && !/^all day$/i.test(hint)) return clarify('How long do you need the ' + plan.device + goal + '?');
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
    else if (!/\b(?:morning|afternoon|\d{1,2}:\d\d|\d{1,2}\s*(?:am|pm)|(?:from|at) \d{1,2})\b/i.test(text)) {
      clarify = 'What time would you like to start on the ' + device + '?';
    }
    return clarify ? {intent:'chat', items:[], clarify, source:'local'} : null;
  }

  return { cleanSpeech, introduction, recognize, schedule, windows, planningHelp, invalidResource, missingBooking };
})();
if (typeof module !== 'undefined') module.exports = LabIntake;
