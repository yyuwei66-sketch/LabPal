'use strict';
const {at} = require('../src/agents.js');
const {days} = require('../src/engine.js');

  function profiles() {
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

  function workload(micro=false) {
    const devices=micro?['Imaging station','Optical microscope','Analysis desk']:['Preparation bench','Gas permeation rig','Analysis desk'];
    const people=['Alex Tan','Mira Lee','Sam Lim'].map((name,i)=>({name,skills:[...devices],windows:Array.from({length:days},(_,d)=>[d,i===2?2:0,i===1?16:20])}));
    const tasks=[];
    for(let i=0;i<8;i++){
      const sample=(micro?'Slide ':'Membrane ')+String.fromCharCode(65+i), prefix=String.fromCharCode(65+i),person=people[i%3].name;
      for(let j=0;j<3;j++)tasks.push({id:prefix+(j+1),sample,title:(micro?['Mount specimen','Capture images','Review images']:['Prepare sample','Measure gas permeation','Review measurements'])[j],device:devices[j],person,duration:[2,6,2][j],attendance:j===1?'edges':'full',deps:j?[prefix+j]:[]});
    }
    Object.assign(tasks[0],{fixed:0,done:true});Object.assign(tasks[1],{fixed:2,done:true});Object.assign(tasks[7],{fixed:67});
    tasks[15].ready=100;tasks[18].ready=120;tasks[21].ready=140;
    return {name:micro?'Microscopy lab':'Gas separation lab',start:'2026-12-07',now:8,devices,people,tasks,outages:[]};
  }

module.exports = {profiles, workload};
