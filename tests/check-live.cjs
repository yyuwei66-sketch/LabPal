'use strict';
// Test the real call controller with simulated time, microphone and socket.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {pauseFor} = require('../src/voice.js');
const timers = new Map(), sent = [], heard = [], errors = [];
let id=0, now=0, socket, stopped=0, trackStopped=false, release;
async function tick(ms) {
  const end=now+ms;
  for (;;) {
    const first=[...timers].sort((a,b)=>a[1].at-b[1].at)[0];
    if (!first || first[1].at>end) break;
    now=first[1].at;timers.delete(first[0]);
    first[1].fn();
    await new Promise(resolve=>setImmediate(resolve));
  }
  now=end;
  await new Promise(resolve=>setImmediate(resolve));
}
const node={connect(){},disconnect(){}};
class AudioContext {
  currentTime=0;
  async resume(){}
  async close(){}
  createMediaStreamSource(){return node;}
  createAnalyser(){return node;}
  createScriptProcessor(){return {...node};}
  createBuffer(){return {duration:0.1,getChannelData:()=>[]};}
  createBufferSource(){return {...node,start(){},stop(){stopped++;}};}
}
class Socket {
  constructor(){socket=this;this.readyState=1;}
  send(data){sent.push(JSON.parse(data));}
  close(){this.readyState=3;}
}
const track={stop(){trackStopped=true;}};
const api=vm.runInNewContext(fs.readFileSync(require.resolve('../src/live.js'),'utf8')+'\nLabLive',{
  AudioContext,AbortController,WebSocket:Socket,atob,btoa,
  navigator:{mediaDevices:{getUserMedia:async()=>({getAudioTracks:()=>[track],getTracks:()=>[track]})}},
  setTimeout(fn,ms){timers.set(++id,{fn,at:now+ms});return id;},clearTimeout(i){timers.delete(i);}
});
const live=api.create({
  token:async()=>'mock',render(){},context:()=>({}),audible:()=>true,error:m=>errors.push(m),
  pauseFor:text=>text ? pauseFor(text) : 1900,
  async consult(text,valid){
    if (text==='option two') await new Promise(resolve=>{release=resolve;});
    if (valid()) heard.push(text);
    return 'Draft only';
  }
});
const receive=data=>socket.onmessage({data:JSON.stringify(data)});
const speak=text=>receive({serverContent:{inputTranscription:{text}}});
const tool=id=>receive({toolCall:{functionCalls:[{name:'consult_labpal',id,args:{message:'wrong'}}]}});
const audio=()=>receive({serverContent:{modelTurn:{parts:[{inlineData:{mimeType:'audio/pcm',data:'AAA='}}]}}});
(async()=>{
  await live.start();socket.onopen();receive({setupComplete:{}});
  audio();assert.ok(!live.speaking);
  speak('I need the scanner for');tool('a');
  await tick(7000);
  assert.ok(live.waiting);
  assert.equal(heard.length,0);
  speak(' an hour');await tick(2100);
  assert.ok(live.canSend);
  live.sendTurn();live.sendTurn();await tick(0);
  assert.deepEqual(heard,['I need the scanner for an hour']);
  assert.equal(sent.at(-1).toolResponse.functionResponses[0].id,'a');
  audio();assert.ok(live.speaking);
  live.interrupt();audio();assert.equal(stopped,1);assert.ok(!live.speaking);
  speak('option two');live.sendTurn();await tick(0);
  tool('b');release();await tick(0);
  assert.equal(sent.at(-1).toolResponse.functionResponses[0].id,'b');
  tool('b');await tick(7000);assert.equal(heard.length,2);
  audio();speak('please wait');assert.equal(stopped,2);
  tool('c');
  live.receipt('Discarded');await tick(7000);assert.equal(heard.length,2);
  assert.equal(sent.at(-1).toolResponse.functionResponses[0].id,'c');
  speak('option two');live.sendTurn();await tick(0);
  const count=sent.length;
  live.close();release();await tick(5000);
  assert.equal(sent.length,count);assert.equal(heard.length,2);
  assert.ok(trackStopped && !live.active);assert.equal(timers.size,0);
  assert.deepEqual(errors,[]);
  // Drive the call controller through the actual scheduling interpreter, not a canned answer.
  const {createWorkspaceState}=require('../src/server.cjs');
  const {reconcileLive}=require('../src/agents.js');
  const team=createWorkspaceState();team.registerDiscovered(['HPLC']);
  const member=team.getAgent('agent_1');
  const replay=api.create({token:async()=>'mock',render(){},context:()=>({}),audible:()=>false,
    error:m=>errors.push(m),reconcile:(text,intent)=>reconcileLive(text,intent,['HPLC']),
    consult:async text=>(await member.consult(text,{},['HPLC'],()=>assert.fail('Unexpected booking fallback'))).consultation.reply});
  await replay.start();socket.onopen();receive({setupComplete:{}});
  speak('The HPLC is done.');speak('From Tuesday 11:00 a.m. to 12:00 p.m.');tool('out-1');
  replay.sendTurn();await tick(0);
  assert.equal(member.pendingProposal,null);
  assert.match(sent.at(-1).toolResponse.functionResponses[0].response.result,/unavailable.*11:00.*12:00/);
  speak('It cannot be used.');tool('out-2');replay.sendTurn();await tick(0);
  assert.equal(member.pendingProposal.items[0].kind,'outage');
  assert.equal(member.profile.tasks.length,0);
  assert.match(sent.at(-1).toolResponse.functionResponses[0].response.result,/mark HPLC unavailable/);
  replay.close();assert.deepEqual(errors,[]);
  console.log('PASS: Live pause, manual send, deduplication, interruption, late tool, downtime correction and cleanup');
})().catch(error=>{console.error(error);process.exitCode=1;});
