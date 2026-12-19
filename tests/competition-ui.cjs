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
      if (/^\/(?:[a-z-]+\.(?:css|js))?$/.test(u.pathname))
        return route.fulfill({path:path.resolve(u.pathname.slice(1) || 'index.html')});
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
    await page.waitForSelector('#demoBrief');
    assert.equal(await page.locator('[data-scenario]').count(), 0);
    assert.deepEqual(await page.locator('#demoCast span').allTextContents(),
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
    await page.goto(mobile ? pathToFileURL(path.resolve('index.html')).href : site);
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
    const agreed = await cal();
    assert.equal(agreed.length,3);
    for (const s of ['Sophia11:00','Alex10:00','Maya09:00']) assert(agreed.some(x=>x.includes(s)));
    await side('nav [data-view=negotiation]');
    assert.match(await page.innerText('#meetingStatsLine'), /3 initial conflicts · 0 unresolved · 2 rounds/);
    await page.click('[data-clashidx="1"]');
    assert.match(await page.innerText('#exchange'), /Sophia[\s\S]*11:00/);
    await inspect();
    assert.match(await body(), /3 initial conflicts/);
    assert.deepEqual(await page.locator('.ix-track span').allTextContents(), ['CLASH','OFFER','ACCEPT','COMMIT']);
    assert.match(await body(), /3 feasible starts/);
    assert.match(await body(), /11:30/);
    assert(await fits());
    await page.click('[data-round="0"]');
    assert.match(await body(), /1 feasible start/);
    await page.click('#inspectorNext');
    assert.deepEqual(await page.locator('.ix-ledger tbody td b').allTextContents(), ['11','11','8']);
    assert.equal(await page.locator('.ix-flows > div:not(:first-child)').count(), 2);
    assert(await fits());
    await openTab('map');
    assert.match(await body(),/3\s+confirmed requests/);
    await page.click('#backToLab');
    assert.deepEqual(await cal(), agreed);
    await member(1);
    await ask(`The ${device} is down on Tuesday from 11 am to 12 pm.`);
    assert.deepEqual(await cal(),agreed);
    await approve();
    assert((await cal()).some(x=>x.includes('Sophia12:00')));
    await ask('Why did you move my booking?');
    assert.match(await page.locator('.msg-agent').last().innerText(),/downtime/i);
    await ask(`The ${device} is down on Tuesday from 10 am to 11 am.`);
    await approve();
    await side('nav [data-view=negotiation]');
    assert.match(await page.innerText('#clashTabs'),/Needs review/);
    await inspect();
    assert.deepEqual(await page.locator('.ix-track span').allTextContents(), ['CLASH','ESCALATE']);
    await openTab('map');
    assert.match(await body(), /Review needed/);
    await page.click('#closeInspector');
    await side('#resetDemo');
    await page.waitForSelector('[data-action=confirm-yes]');
    assert.equal((await cal()).length,2);
    assert.equal(await page.locator('#studentSwitcher .stu-chip').count(),3);
    assert(!JSON.stringify(await page.evaluate(()=>Object.entries(sessionStorage))).includes('Maya'));
    assert(await page.isVisible('#demoBrief'));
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
