'use strict';
// Opt in explicitly. Only synthetic audio and fictional requests go to Google.
if (process.env.LABPAL_LIVE_TEST !== 'yes') throw Error('Set LABPAL_LIVE_TEST=yes to allow a billed test.');
const {chromium} = require('playwright');
const {createAppServer} = require('../server.cjs');
const {createGateway,digest} = require('../cloud.cjs');
const assert = require('node:assert/strict');
const secret = require('node:crypto').randomBytes(32).toString('hex');
async function test() {
  const audio = process.argv[2];
  assert.ok(audio && require('node:fs').existsSync(audio));
  let origin,handler;
  const {server}=createAppServer({cloud:true,gateway:(...args)=>handler(...args)});
  let browser;
  try {
    await new Promise(done=>server.listen(0,'127.0.0.1',done));
    origin='http://127.0.0.1:'+server.address().port;
    handler=createGateway({origin,hash:digest(secret),until:new Date(Date.now()+120000).toISOString()});
    browser=await chromium.launch({channel:'msedge',headless:true,args:[
      '--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-audio-capture='+audio+'%noloop','--autoplay-policy=no-user-gesture-required'
    ]});
    const page=await browser.newPage();
    page.setDefaultTimeout(12000);
    let audioCount=0,tools=0,reply=false,understood=0;
    const faults=[];
    let heard='',said='',packets=0;
    const frames=new Set();
    page.on('pageerror',e=>faults.push(e.name));
    page.on('response',r=>{if(r.url().endsWith('/api/understand') && r.ok())understood++;if(r.url().startsWith(origin+'/api/'))console.log(new URL(r.url()).pathname,r.status())});
    page.on('websocket',ws=>{
      ws.on('framereceived',({payload})=>{
        let frame;
        try { frame=JSON.parse(payload.toString()); }catch{return;}
        for (const key of Object.keys(frame)) frames.add(key);
        heard += frame.serverContent?.inputTranscription?.text || '';
        said += frame.serverContent?.outputTranscription?.text || '';
        if (frame.setupComplete)console.log('Live setup accepted');
        if (frame.toolCall)tools++;
        if (frame.serverContent?.modelTurn?.parts?.some(p=>p.inlineData?.data))audioCount++;
      });
      ws.on('framesent',({payload})=>{if(/toolResponse|LabPal receipt:/.test(payload.toString()))reply=true;if(payload.toString().includes('realtimeInput'))packets++;});
    });
    await page.addInitScript(()=>{
      const start = AudioBufferSourceNode.prototype.start;
      window.playbacks=0;
      AudioBufferSourceNode.prototype.start=function(...args){window.playbacks++;return start.apply(this,args)};
    });
    await page.goto(origin+'/#review='+secret);
    await page.waitForSelector('#reviewNote');
    await page.click('#geminiCall');
    assert.equal(await page.isVisible('#liveKey'),false);
    await page.click('#liveForm button[type=submit]');
    for (let i=0;i<136;i++) {
      await page.waitForTimeout(250);
      if (await page.isVisible('#voiceNotice') || (reply && await page.evaluate(()=>window.playbacks)>2 && await page.isVisible('[data-action=confirm-yes]'))) break;
    }
    const notice=await page.innerText('#voiceNotice');
    const played=await page.evaluate(()=>window.playbacks);
    const chat=await page.innerText('#chatFeed');
    console.log({frames:[...frames],heard:heard.slice(0,250),said:said.slice(0,250),packets,tools,audioCount,played,reply,faults,notice:notice.slice(0,125),chat:chat.slice(0,300)});
    assert.ok(understood===1 && reply && played && !faults.length);
    assert.match(chat,/HPLC/i);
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
    assert.match(await page.innerText('#calendarTables'),/09:00–10:00/);
    console.log('PASS synthetic microphone → Live → interpretation → audio playback → stop → manual confirmation');
  } finally {await browser?.close();server.closeAllConnections();server.close()}
}
test().catch(e=>{console.error(e.name, e.code||'', 'Live test did not complete');process.exitCode=1});
