'use strict';
// Run from the project root with Playwright and Edge. No external traffic or model calls.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');

async function exercise(browser, mobile) {
  const page = await browser.newPage({
    viewport:mobile ? {width:390,height:844} : {width:1366,height:768},
    colorScheme:mobile ? 'dark' : 'light', permissions:[]
  });
  const errors = [];
  page.setDefaultTimeout(4500);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', async d => {
    if (d.type() !== 'confirm' || !d.message().includes('Clear this demo')) errors.push(d.message());
    await d.accept();
  });
  const site = 'https://labpal.example/';
  await page.route(/^(http|ws)/, async route => {
    const req = route.request(), u = new URL(req.url());
    if (req.url().startsWith(site) && req.method() === 'GET') {
      if (u.pathname === '/api/state') return route.fulfill({json:{browserWorkspace:true,reviewAvailable:false}});
      if (/^\/(?:[a-z-]+\.(?:css|js)|demo-(?:sophia|alex|maya)\.png)?$/.test(u.pathname))
        return route.fulfill({path:path.resolve(__dirname,'../src',u.pathname.slice(1) || 'index.html')});
    }
    errors.push(req.method()+' '+u.pathname);
    await route.abort();
  });
  const side = async selector => {
    if (mobile && await page.isVisible('#expand')) await page.click('#expand');
    await page.click(selector);
  };
  const member = n => side(`#studentSwitcher [data-student=agent_${n}]`);
  const cal = () => page.locator('#calendarTables .cal-chip').allTextContents();
  const approve = () => page.click('[data-action=confirm-yes]');
  const ask = async text => {
    await page.fill('#askInput', text);
    await page.click('#sendBtn');
    await page.waitForSelector('#sendBtn:enabled');
  };
  const fit = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  const device = 'HPLC';
  const start = async () => {
    await side('#launchDemo');
    assert(await fit());
    await page.waitForSelector('#demoDay');
    assert.equal(await page.locator('#studentSwitcher .stu-chip').count(),2);
    assert.equal(await page.locator('[data-action=confirm-yes]').count(),0);
    assert.doesNotMatch(await page.innerText('body'), /Maya/);
    assert.match(await page.innerText('#demoDay'), /2 bookings · No overlaps/);
    assert.deepEqual(await page.locator('#demoDay li strong').allTextContents(),['Alex','Sophia']);
    assert.deepEqual(await page.locator('#demoDay time').allTextContents(),['09:00–10:00','10:00–11:00']);
    assert.deepEqual(await page.locator('#demoDay li span').allTextContents(), ['Confirmed','Confirmed']);
    const previous = await cal();
    await page.click('#toggleDemoWeek');
    assert(await page.isVisible('#calendarTables'));
    await page.click('#toggleDemoWeek');
    await page.click('#addThirdRequest');
    assert.deepEqual(await cal(),previous);
    assert.equal(await page.locator('#studentSwitcher .stu-chip').count(),3);
    assert(await page.isHidden('#addThirdRequest'));
    await page.waitForSelector('#demoBrief');
    assert.equal(await page.locator('[data-scenario]').count(), 0);
    const portraits = page.locator('#demoCast img');
    assert.deepEqual(await portraits.evaluateAll(images=>images.map(img=>img.getAttribute('src'))),
      ['demo-sophia.png','demo-alex.png','demo-maya.png']);
    await portraits.evaluateAll(images=>Promise.all(images.map(img=>img.decode())));
    assert.deepEqual(await page.locator('.demo-person > div').allTextContents(),
      ['Sophia by 1 PM','Alex by 11 AM','Maya by 10 AM']);
    await page.waitForSelector('[data-action=confirm-yes]');
    assert.equal(await page.innerText('#workspaceLabel'), 'Demo · '+device);
    assert.match(await page.innerText('#heroSub'), /Maya/);
    assert.equal((await cal()).length, 2);
    assert(!(await cal()).some(s=>s.includes('Maya')));
    assert(!(await page.innerText('#chatFeed')).includes('Scanner'));
    assert.equal(await page.inputValue('#askInput'),'');
    assert(await fit());
  };
  try {
    await page.goto(mobile ? pathToFileURL(path.resolve(__dirname,'../src/index.html')).href : site);
    await page.waitForSelector('#launchDemo:enabled',{state:'attached'});
    await page.click('#ttsToggle');
    await ask('Book the scanner on Monday from 9 to 10');
    await approve();
    const normal = await cal();
    assert.equal(normal.length,1);
    await ask('Book the scanner on Friday from 2 to 3 pm');
    await page.waitForSelector('[data-action=confirm-yes]');
    const chat = await page.innerText('#chatFeed');
    await page.fill('#askInput','Unsaved regular text');
    await start();
    const inspect = () => page.click('#openInspector');
    const body = () => page.innerText('#inspectorBody');
    const openTab = id => page.click(`[data-inspect=${id}]`);
    const fits = () => page.locator('#inspectorBody').evaluate(e=>e.scrollWidth <= e.clientWidth + 1);
    await inspect();
    assert.match(await body(), /2\s+confirmed requests/);
    assert.match(await body(), /Maya’s draft/);
    assert.doesNotMatch(await body(), /Scanner|Unsaved regular/);
    assert(await fits());
    await page.keyboard.press('Escape');
    await side('#clearDemoChat');
    assert.equal(await page.locator('#chatFeed .msg-user').count(),0);
    await approve();
    assert(await page.isHidden('#demoBrief'));
    assert(await page.isVisible('#demoDay'));
    assert.deepEqual(await page.locator('#demoDay li strong').allTextContents(),['Maya','Alex','Sophia']);
    assert.deepEqual(await page.locator('#demoDay li span').allTextContents(),['New request','Was 09:00','Was 10:00']);
    assert.match(await page.innerText('#demoDay'), /3 bookings · No overlaps/);
    const agreed = await cal();
    assert.equal(agreed.length,3);
    for (const s of ['Sophia11:00','Alex10:00','Maya09:00']) assert(agreed.some(x=>x.includes(s)));
    await side('nav [data-view=negotiation]');
    assert.match(await page.innerText('#meetingStatsLine'), /3 initial conflicts · 0 unresolved · 2 rounds/);
    await page.click('[data-clashidx="1"]');
    assert.match(await page.innerText('#exchange'), /Sophia[\s\S]*11:00/);
    await inspect();
    assert.match(await page.innerText('#inspectSummary'), /3 initial conflicts · 2 rounds · 0 unresolved/);
    assert.deepEqual(await page.locator('.ix-track span').allTextContents(), ['CLASH','OFFER','ACCEPT','COMMIT']);
    assert.match(await body(), /3 feasible starts/);
    assert.match(await body(), /11:30/);
    assert.match(await page.innerText('.ix-slide'), /11:00–12:00/);
    assert.equal(await page.locator('.ix-ghost').count(), 1);
    const tick = page.locator('.ix-ruler span').last();
    assert.equal(await tick.innerText(),'12:00');
    assert(await tick.evaluate(el=>el.offsetHeight<=el.parentElement.clientHeight+1));
    assert(await fits());
    await page.click('[data-round="0"]');
    assert.match(await body(), /1 feasible start/);
    await page.click('#inspectorNext');
    assert.deepEqual(await page.locator('.ix-tally strong').allTextContents(), ['8','11','11']);
    assert.deepEqual(await page.locator('.ix-balance b').allTextContents(), ['Maya','Alex','Sophia']);
    assert.equal(await page.locator('.ix-transfer').count(), 2);
    assert(await page.isHidden('.ix-rule b'));
    await page.click('.ix-rule summary');
    assert.match(await page.innerText('.ix-rule b'), /0.25/);
    assert(await fits());
    await openTab('map');
    assert.match(await body(),/3\s+confirmed requests/);
    await page.click('#backToLab');
    assert.deepEqual(await cal(), agreed);
    await member(1);
    const discard=()=>page.click('[data-action=discard-request]');
    const verifyMaintenance=async()=>{
      assert.match(await page.innerText('.readback'),/mark HPLC unavailable.*11:00.*12:00/);
      assert.deepEqual(await cal(),agreed);
    };
    await ask('The HPLC is done. From Tuesday 11:00 a.m. to 12:00 p.m.');
    await ask('One hour.');
    assert.equal(await page.locator('[data-action=confirm-yes]').count(),0);
    await ask('It cannot be used.');
    await verifyMaintenance();await discard();
    await ask('The HPLC is done from Tuesday 11:00 a.m. to 12:00 p.m. It cannot be used.');
    await verifyMaintenance();await discard();
    await ask('The HPLC is under maintenance on Tuesday from eleven AM to noon.');
    await verifyMaintenance();await discard();
    await side('#demoMaintenance');
    await verifyMaintenance();
    assert(await page.isHidden('#demoMaintenance'));
    assert.deepEqual(await cal(),agreed);
    await approve();
    assert((await cal()).some(x=>x.includes('Sophia12:00')));
    assert.deepEqual(await page.locator('#demoDay li span').allTextContents(),['','','','Was 11:00']);
    assert(await page.isHidden('#demoMaintenance'));
    for(const fixed of ['Maya09:00','Alex10:00']) assert((await cal()).some(x=>x.includes(fixed)));
    await inspect();
    await openTab('trace');
    await page.click('[data-round="1"]');
    assert.match(await page.innerText('.ix-slide'), /12:00–13:00/);
    assert.match(await page.innerText('.ix-options'), /1 feasible start/);
    await page.click('#closeInspector');
    await ask('Why did you move my booking?');
    assert.match(await page.locator('.msg-agent').last().innerText(),/downtime/i);
    await ask(`The ${device} is down on Tuesday from 10 am to 11 am.`);
    await approve();
    await side('nav [data-view=negotiation]');
    assert.match(await page.innerText('#clashTabs'),/Needs review/);
    await inspect();
    assert.deepEqual(await page.locator('.ix-track span').allTextContents(), ['CLASH','ESCALATE']);
    assert.equal(await page.locator('.ix-slide').count(), 0);
    await openTab('map');
    assert.match(await body(), /Review needed/);
    await page.click('#closeInspector');
    await side('nav [data-view=calendar]');
    assert.match(await page.innerText('#demoDay'), /Needs review/);
    await side('#resetDemo');
    await page.waitForSelector('#addThirdRequest');
    assert.equal((await cal()).length,2);
    assert.equal(await page.locator('#studentSwitcher .stu-chip').count(),2);
    assert(!JSON.stringify(await page.evaluate(()=>Object.entries(sessionStorage))).includes('Maya'));
    assert(await page.isHidden('#demoBrief'));
    assert.doesNotMatch(await page.innerText('body'), /Maya/);
    await side('#exitDemo');
    assert(await page.isHidden('#demoBrief'));
    assert(await page.isHidden('#openInspector'));
    assert.equal(await page.innerText('#chatFeed'),chat);
    assert.deepEqual(await cal(),normal);
    assert.equal(await page.inputValue('#askInput'),'Unsaved regular text');
    console.log('PASS:',device,mobile?'mobile dark':'desktop hosted', 'draft, negotiation, downtime, explanation, escalation, reset and exit');
    await approve();
    assert.equal((await cal()).length,2);
    await start();
    await page.reload();
    await page.waitForSelector('#launchDemo:enabled',{state:'attached'});
    assert.equal((await cal()).length,2);
    assert.equal(await page.locator('#studentSwitcher .stu-chip').count(),1);
    assert.deepEqual(errors,[]);
  } catch (e) {
    console.error('Browser errors:',errors, (await page.innerText('body')).slice(0,500));
    throw e;
  } finally { await page.close(); }
}
(async () => {
  const browser = await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
  try { for (const mobile of [false,true]) await exercise(browser,mobile); }
  finally { await browser.close(); }
})().catch(err=>{ console.error(err);process.exitCode=1; });
