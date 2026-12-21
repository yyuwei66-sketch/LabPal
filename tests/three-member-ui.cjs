'use strict';
// Offline Edge regression. Uses only the static app in an isolated profile.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({channel:'msedge',headless:true,args:['--disable-background-networking']});
  const errors = [];
  const page = await browser.newPage({viewport:{width:1450,height:960},colorScheme:'light',permissions:[]});
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(4500);
  const calendar = () => page.locator('#calendarTables .cal-chip').allTextContents();
  const nav = view => page.click('nav [data-view='+view+']');
  const say = async text => {
    await page.fill('#askInput',text);
    await page.click('#sendBtn');
  };
  const switchTo = n => page.click('#studentSwitcher [data-student=agent_'+n+']');
  const confirm = () => page.click('[data-action=confirm-yes]');
  const shot = name => process.argv[2] && page.screenshot({path:path.resolve(process.argv[2],name+'.png'),fullPage:true,animations:'disabled'});
  try {
    await page.route(/^(http|ws)/,route=>route.abort());
    await page.goto(pathToFileURL(path.resolve(__dirname,'../src/index.html')).href);
    await page.click('#ttsToggle');
    await say('My name is Sophia');
    for (const name of ['Alex','Maya']) {
      await page.click('#newMember');
      await page.fill('#memberName',name);
      await page.click('#memberForm button[type=submit]');
    }
    assert.equal(await page.locator('#studentSwitcher .stu-chip').count(),3);
    for (const [i,limit] of ['1 pm','11 am','10 am'].entries()) {
      await switchTo(i+1);
      const previous = await calendar();
      assert.equal(previous.length,i);
      await say('I need the HPLC for one hour on Tuesday at 9 am. Samples ready Tuesday at 9 am. Finish by Tuesday at '+limit+'.');
      await page.locator('[data-action=confirm-yes]').waitFor();
      assert.deepEqual(await calendar(),previous);
      await confirm();
      console.log('Confirmed',i+1,await calendar());
    }
    await nav('negotiation');
    assert.equal(await page.locator('#clashTabs .clash-tab').count(),2);
    for (const index of [0,1]) {
      await page.click('[data-clashidx="'+index+'"]');
      console.log(await page.innerText('#exchange'));
      assert.equal(await page.locator('#exchange .proposed').count(),1);
      assert.equal(await page.locator('#exchange .accepted').count(),1);
      assert.equal(await page.locator('#exchange .deal.review').count(),0);
    }
    await shot('LabPal-negotiation');
    await nav('calendar');
    const plan = await calendar();
    assert.equal(plan.length,3);
    for(const [i,range] of ['11:00–12:00','10:00–11:00','09:00–10:00'].entries()) {
      assert.ok(plan.some(row=>row.includes('M'+(i+1)+'_1') && row.includes(range)));
    }
    await shot('LabPal-calendar');
    await switchTo(1);
    await say('What changed while I was away?');
    assert.match(await page.innerText('#chatFeed'),/11:00–12:00/);
    await say('Show later options for M1_1');
    await page.locator('.time-options').waitFor();
    await say('I will take the latest one');
    assert.deepEqual(await calendar(),plan);
    await switchTo(2);
    assert.equal(await page.locator('.time-options').count(),0);
    assert.doesNotMatch(await page.innerText('#chatFeed'),/I will take the latest/);
    await switchTo(1);
    await page.click('[data-action=discard-request]');
    assert.deepEqual(await calendar(),plan);
    await say('Show later options for M1_1');
    assert.equal(await page.locator('.time-options button').count(),2);
    await page.click('[data-times="Option 2"]');
    assert.deepEqual(await calendar(),plan);
    await confirm();
    const changed = await calendar();
    assert.ok(changed.some(row=>row.includes('M1_1') && row.includes('12:00–13:00')));
    assert.deepEqual(changed.filter(s=>!s.includes('M1_1')),plan.filter(s=>!s.includes('M1_1')));
    await say('HPLC is down');
    assert.equal(await page.locator('[data-action=confirm-yes]').count(),0);
    await switchTo(2);
    await say('Tuesday from 12 to 1 pm');
    assert.equal(await page.locator('[data-action=confirm-yes]').count(),0);
    await switchTo(1);
    await say('Tuesday from 12 to 1 pm');
    await page.locator('[data-action=confirm-yes]').waitFor();
    assert.match(await page.innerText('#chatFeed'),/mark HPLC unavailable on Tue W1 from 12:00 to 13:00/);
    assert.deepEqual(await calendar(),changed);
    await page.click('[data-action=discard-request]');
    await say('Book HPLC-2 Friday 2 pm for one hour');
    await page.locator('[data-action=confirm-yes]').waitFor();
    assert.match(await page.innerText('#chatFeed'),/HPLC-2.*Fri W1 14:00/);
    await page.click('[data-action=discard-request]');
    assert.deepEqual(await calendar(),changed);
    assert.deepEqual(errors,[]);
    console.log('PASS: full three-member flow, two exchanges, owner isolation, discard and reschedule',changed);
  } catch (err) {
    console.error('Browser errors',errors,'Current chat:',(await page.innerText('#chatFeed')).slice(-750));
    throw err;
  } finally { await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
