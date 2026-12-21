'use strict';
// Opt in explicitly. Only synthetic audio and fictional requests go to Google.
if (process.env.LABPAL_LIVE_TEST !== 'yes') throw Error('Set LABPAL_LIVE_TEST=yes to allow a billed test.');
const {chromium} = require('playwright');
const {createAppServer} = require('../src/server.cjs');
const {createGateway,digest} = require('../src/cloud.cjs');
const assert = require('node:assert/strict');
const secret = require('node:crypto').randomBytes(32).toString('base64url');
async function test() {
  const [audio,selection] = process.argv.slice(2);
  assert.ok(audio && require('node:fs').existsSync(audio));
  if (selection) assert.ok(require('node:fs').existsSync(selection));
  let origin,handler,liveRequests=0,textRequests=0;
  const reviewOrigin='https://labpal.test';
  const {server}=createAppServer({cloud:true,gateway:(...args)=>handler(...args)});
  let browser;
  try {
    await new Promise(done=>server.listen(0,'127.0.0.1',done));
    origin='http://127.0.0.1:'+server.address().port;
    const gateway=createGateway({origin:reviewOrigin,hash:digest(secret),until:new Date(Date.now()+120000).toISOString()});
    handler=(req,res,path,reply)=>{
      if ((path==='/api/live-token' && ++liveRequests>1) || (path==='/api/understand' && ++textRequests>1))
        return reply(res,429,{error:'Test budget reached'});
      return gateway(req,res,path,reply);
    };
    browser=await chromium.launch({channel:'msedge',headless:true,args:[
      '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+audio+'%noloop','--autoplay-policy=no-user-gesture-required'
    ]});
    const page=await browser.newPage();
    // Present a secure origin to the browser and gateway, serving the full
    // application from loopback. No public review service is involved.
    await page.route(reviewOrigin+'/**',async route=>{
      const req=route.request(),url=new URL(req.url());
      const result=await fetch(origin+url.pathname+url.search,{
        method:req.method(),body:req.postDataBuffer(),
        headers:Object.fromEntries(Object.entries(req.headers()).filter(([name])=>
          ['content-type','origin','x-labpal-review'].includes(name)))
      });
      await route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:Buffer.from(await result.arrayBuffer())});
    });
    page.setDefaultTimeout(12000);
    let audioCount=0,tools=0,reply=false,understood=0;
    const faults=[];
    let heard='',said='',packets=0;
    const frames=new Set();
    page.on('pageerror',e=>faults.push(e.name));
    page.on('response',r=>{if(r.url().endsWith('/api/understand') && r.ok())understood++;if(r.url().startsWith(reviewOrigin+'/api/'))console.log(new URL(r.url()).pathname,r.status())});
    page.on('websocket',ws=>{
      ws.on('framereceived',({payload})=>{
        let frame;
        try { frame=JSON.parse(payload.toString()); }catch{return;}
        for (const key of Object.keys(frame)) frames.add(key);
        heard += frame.serverContent?.inputTranscription?.text || '';
        said += frame.serverContent?.outputTranscription?.text || '';
        if(frame.error)console.log('Live error',frame.error.code,frame.error.status);
        if (frame.setupComplete)console.log('Live setup accepted');
        if (frame.toolCall) {
          tools++;
          console.log('Audio interpretation',frame.toolCall.functionCalls?.map(f=>String(f.args?.message).slice(0,160)));
        }
        if (frame.serverContent?.modelTurn?.parts?.some(p=>p.inlineData?.data))audioCount++;
      });
      ws.on('framesent',({payload})=>{if(/toolResponse|LabPal receipt:/.test(payload.toString()) && !payload.toString().includes('"setup"'))reply=true;if(payload.toString().includes('realtimeInput'))packets++;});
    });
    await page.addInitScript(()=>{
      const start = AudioBufferSourceNode.prototype.start;
      window.playbacks=0;
      AudioBufferSourceNode.prototype.start=function(...args){window.playbacks++;return start.apply(this,args)};
    });
    // Optional two-turn test. Feed synthetic speech on demand so the second
    // utterance interrupts real assistant playback regardless of network latency.
    if (selection) await page.addInitScript(()=>{
      const ctx=new AudioContext();
      const dest=ctx.createMediaStreamDestination();
      navigator.mediaDevices.getUserMedia=async()=>{await ctx.resume();return dest.stream;};
      const start=AudioBufferSourceNode.prototype.start;
      const stop=AudioBufferSourceNode.prototype.stop;
      window.stops=0;
      AudioBufferSourceNode.prototype.stop=function(...args){
        if(this.context!==ctx)window.stops++;
        return stop.apply(this,args);
      };
      window.feedAudio=async data=>{
        const src=ctx.createBufferSource();
        src.buffer=await ctx.decodeAudioData(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer);
        src.connect(dest);
        start.call(src);
        window.playbacks--;
      };
    });
    await page.goto(reviewOrigin+'/#review='+secret);
    await page.waitForSelector('#reviewNote');
    await page.click('#geminiCall');
    assert.equal(await page.isVisible('#liveKey'),false);
    await page.click('#liveForm button[type=submit]');
    let firstPlayed=0,stage=0;
    const play=path=>page.evaluate(data=>window.feedAudio(data),require('node:fs').readFileSync(path,'base64'));
    for (let i=0;i<136;i++) {
      if (selection && frames.has('setupComplete') && !stage) {stage=1;await play(audio);}
      if (selection && stage===1 && await page.isVisible('.time-options') && await page.isVisible('#voiceInterrupt')) {
        assert.equal(await page.locator('[data-action=confirm-yes]').count(),0);
        firstPlayed=await page.evaluate(()=>window.playbacks);
        stage=2;
        await play(selection);
      }
      await page.waitForTimeout(250);
      if(selection){
        if (stage===1 && reply && await page.isVisible('.msg-agent') && !await page.isVisible('.time-options')) break;
        if (await page.isVisible('#voiceNotice') || (stage===2 && await page.isVisible('[data-times="Option 2"][aria-pressed=true]') &&
          await page.evaluate(()=>window.playbacks)>firstPlayed)) break;
        continue;
      }
      if (await page.isVisible('#voiceNotice') || (reply && await page.evaluate(()=>window.playbacks)>2 && await page.isVisible('[data-action=confirm-yes]'))) break;
    }
    const notice=await page.innerText('#voiceNotice');
    const played=await page.evaluate(()=>window.playbacks);
    const chat=await page.innerText('#chatFeed');
    console.log({frames:[...frames],heard:heard.slice(0,250),said:said.slice(0,250),packets,tools,audioCount,played,reply,faults,notice:notice.slice(0,125),chat:chat.slice(0,300)});
    assert.ok(reply && played && !faults.length);
    if(selection){
      const stopped=await page.evaluate(()=>window.stops);
      console.log({stage,stopped,firstPlayed,understood});
      assert.equal(stage,2);
      assert.ok(stopped>0);
      assert.ok(played>firstPlayed);
      assert.equal(await page.getAttribute('[data-times="Option 2"]','aria-pressed'),'true');
      assert.equal(await page.locator('.msg-user').count(),2);
      assert.match(chat,/scanner/i);
    }else{
      assert.equal(understood,1);
      assert.match(chat,/HPLC/i);
    }
    assert.match(chat,/Tue/i);
    assert.equal(await page.locator('.cal-chip').count(),0);
    await page.click('nav [data-view=negotiation]');
    const stopped = await page.evaluate(()=>window.playbacks);
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(()=>window.playbacks),stopped);
    await page.click('nav [data-view=overview]');
    assert.equal(await page.isVisible('#voicePanel'),false);
    await page.click('#ttsToggle');
    await page.click('[data-action=confirm-yes]');
    await page.click('nav [data-view=calendar]');
    await page.waitForSelector('.cal-chip');
    assert.match(await page.innerText('#calendarTables'),selection ? /12:30–13:30/ : /09:00–10:00/);
    console.log('PASS synthetic microphone → Live → interpretation → audio playback → stop → manual confirmation');
  } finally {await browser?.close();server.closeAllConnections();server.close()}
}
test().catch(e=>{console.error(e.name, e.code||'',e.stack?.split('\n').find(line=>line.includes('live-smoke.cjs:'))?.match(/live-smoke\.cjs:\d+/)?.[0], 'Live test did not complete');process.exitCode=1});
