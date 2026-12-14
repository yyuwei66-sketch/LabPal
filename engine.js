/* Half-hour slots, ten working days, 08:00–18:00. All times are local. */
const LabEngine = (() => {
  const days = 10, perDay = 20, horizon = days * perDay;
  const overlap = (a,b,c,d) => a < d && c < b;
  const at = s => String(8 + Math.floor(s/2)).padStart(2,'0') + ':' + (s%2 ? '30':'00');
  function dates(lab) {
    const date = new Date(lab.start+'T12:00:00'), result = [];
    while (result.length < days) {
      if (![0,6].includes(date.getDay())) result.push(date.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short'}));
      date.setDate(date.getDate()+1);
    }
    return result;
  }
  function when(lab,s,duration) {
    return dates(lab)[Math.floor(s/perDay)]+' · '+at(s%perDay)+'–'+at(s%perDay+duration);
  }
  function presence(t,s) {
    return t.attendance==='edges' && t.duration>2 ? [[s,s+1],[s+t.duration-1,s+t.duration]] : [[s,s+t.duration]];
  }
  function validate(l) {
    const fail = msg => {throw Error(msg)};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.start)||isNaN(Date.parse(l.start))) fail('Enter a valid start date.');
    if(!Array.isArray(l.people)||!l.people.length||!Array.isArray(l.devices)||!l.devices.length||!Array.isArray(l.tasks)||!Array.isArray(l.outages)) fail('People, instruments, tasks and outages must be lists.');
    const unique = list => list.every(x=>typeof x==='string' && x.trim()) && new Set(list).size===list.length;
    if(!unique(l.devices)||!unique(l.people.map(p=>p.name))||!unique(l.tasks.map(t=>t.id))) fail('Names and task IDs must be unique and non-empty.');
    for(const p of l.people){
      if(!Array.isArray(p.skills)||p.skills.some(x=>!l.devices.includes(x))||!Array.isArray(p.windows)||p.windows.some(w=>!Array.isArray(w)||w.length!==3||w.some(n=>!Number.isInteger(n))||w[0]<0||w[0]>=days||w[1]<0||w[2]>perDay||w[1]>=w[2])) fail('Invalid qualifications or availability for '+p.name);
    }
    if(!Number.isInteger(l.now)||l.now<0||l.now>=horizon) fail('Invalid current slot.');
    for(const t of l.tasks){
      if(typeof t.title!=='string'||!t.title.trim()||typeof t.sample!=='string'||!t.sample.trim()||!l.devices.includes(t.device)||!l.people.some(p=>p.name===t.person)||!Number.isInteger(t.duration)||t.duration<1||t.duration>perDay||!['full','edges'].includes(t.attendance)||!Array.isArray(t.deps)||t.deps.some(id=>!l.tasks.some(v=>v.id===id))) fail('Invalid fields or dependency in '+t.id);
      if(Object.hasOwn(Object.prototype,t.id))fail('Reserved task ID.');
      if(t.ready!==undefined&&(!Number.isInteger(t.ready)||t.ready<0||t.ready>horizon))fail('Invalid earliest start for '+t.id);
      if(t.fixed!==undefined&&(!Number.isInteger(t.fixed)||t.fixed<(t.ready||0)||t.fixed+t.duration>horizon||Math.floor(t.fixed/perDay)!==Math.floor((t.fixed+t.duration-1)/perDay))) fail('Invalid fixed time for '+t.id);
      if(t.done && (t.fixed===undefined||t.fixed+t.duration>l.now)) fail('Completed steps require a historical fixed time.');
    }
    for(const o of l.outages) if(!l.devices.includes(o.device)||!Number.isInteger(o.start)||!Number.isInteger(o.end)||o.start<0||o.end>horizon||o.start>=o.end) fail('Invalid instrument outage.');
    const visited=new Set(),path=new Set();
    function visit(t){if(path.has(t.id))fail('Circular dependency at '+t.id);if(visited.has(t.id))return;path.add(t.id);t.deps.forEach(id=>visit(l.tasks.find(x=>x.id===id)));path.delete(t.id);visited.add(t.id)}
    l.tasks.forEach(visit);
  }
  function blocked(l,t,s,assigned) {
    const p=l.people.find(p=>p.name===t.person), day=Math.floor(s/perDay), end=s+t.duration;
    if (t.deadline !== undefined && end > t.deadline) return 'Hard deadline exceeded';
    if (!p.skills.includes(t.device)) return 'Assigned researcher lacks instrument clearance';
    if (l.outages.some(o=>o.device===t.device && overlap(s,end,o.start,o.end))) return 'Instrument unavailable';
    for(const [a,b] of presence(t,s)){
      for(let k=a;k<b;k++) if(!p.windows.some(w=>w[0]===day && w[1]<=k%perDay && w[2]>k%perDay))return 'Researcher unavailable';
    }
    for(const v of l.tasks){
      const j=assigned[v.id]; if(j===undefined||v.id===t.id)continue;
      if(t.device===v.device && overlap(s,end,j,j+v.duration))return 'Instrument already booked';
      if(v.person===t.person && presence(t,s).some(i=>presence(v,j).some(k=>overlap(...i,...k))))return 'Researcher already assigned';
    }
    return '';
  }
  function audit(l,assigned){
    const errors=[];
    for(const t of l.tasks){
      const s=assigned[t.id]; if(s===undefined){if(t.fixed!==undefined)errors.push(t.id+' lost its fixed booking');continue}
      const e=s+t.duration;
      if(!Number.isInteger(s)||s<0||e>horizon||Math.floor(s/perDay)!==Math.floor((e-1)/perDay)||(!t.done && t.fixed===undefined && s<l.now))errors.push(t.id+' outside the planning window');
      if(t.fixed!==undefined&&s!==t.fixed)errors.push(t.id+' moved a fixed booking');
      if(s<(t.ready||0))errors.push(t.id+' scheduled before sample availability');
      const reason=blocked(l,t,s,assigned); if(reason)errors.push(t.id+': '+reason);
      if(t.deps.some(id=>assigned[id]===undefined||assigned[id]+l.tasks.find(x=>x.id===id).duration>s))errors.push(t.id+': prerequisite unfinished');
    }
    return errors;
  }
  function schedule(l,previous={},affected=[]) {
    validate(l);
    const slots=Object.create(null),reasons=Object.create(null),moving=new Set(affected);
    for(const t of l.tasks)if(t.fixed!==undefined)slots[t.id]=t.fixed;
    // Keep unaffected chains at their previous times when the revised constraints allow.
    let pending=l.tasks.filter(t=>t.fixed===undefined);
    while(pending.length){
      const ready=pending.filter(t=>t.deps.every(id=>slots[id]!==undefined||reasons[id]));
      if(!ready.length)break;
      ready.sort((a,b)=>Number(moving.has(a.id)||previous[a.id]===undefined)-Number(moving.has(b.id)||previous[b.id]===undefined) || (previous[a.id]??horizon)-(previous[b.id]??horizon));
      const t=ready[0];pending=pending.filter(x=>x!==t);
      if(t.deps.some(id=>reasons[id])){reasons[t.id]='A prerequisite could not be scheduled';continue}
      const earliest=Math.max(l.now,t.ready||0,...t.deps.map(id=>slots[id]+l.tasks.find(x=>x.id===id).duration));
      const limit=Math.min(horizon,...l.tasks.filter(x=>x.fixed!==undefined&&x.deps.includes(t.id)).map(x=>x.fixed));
      const options=[...new Set([previous[t.id],...Array.from({length:horizon},(_,i)=>i)])];const failures=new Set();
      for(const s of options){
        if(s===undefined||s<earliest||s+t.duration>limit||s%perDay+t.duration>perDay)continue;
        const problem=blocked(l,t,s,slots);if(problem){failures.add(problem);continue}
        slots[t.id]=s;break;
      }
      if(slots[t.id]===undefined)reasons[t.id]=failures.size?[...failures].join(' / '):'No continuous window after prerequisites';
    }
    return {slots,reasons,errors:audit(l,slots)};
  }
  function repeat(l,id){
    const t=l.tasks.find(x=>x.id===id);
    if(!t?.done)throw Error('Choose a completed step.');
    const next=l.tasks.filter(x=>!x.done&&x.deps.includes(id));
    const copy={...t,id:id+'-R'+(l.tasks.filter(x=>x.id.startsWith(id+'-R')).length+1),title:'Repeat: '+t.title,done:false,deps:[id]};delete copy.fixed;
    l.tasks.push(copy);next.forEach(x=>x.deps=[...new Set([...x.deps,copy.id])]);
    return [copy.id,...next.map(x=>x.id)];
  }
  function demo(micro=false) {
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
  return {days,perDay,horizon,at,dates,when,schedule,audit,validate,repeat,demo};
})();
if(typeof module!=='undefined')module.exports=LabEngine;
