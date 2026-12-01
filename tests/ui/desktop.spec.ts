import { test, expect, _electron as electron } from '@playwright/test';
test('opens a study, searches real fonts, and exposes mechanical Flatterzone controls', async ({},testInfo) => {
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && entry[0] !== 'ELECTRON_RUN_AS_NODE'));
  env.LINE_BREAKER_USER_DATA=testInfo.outputPath('profile');
  const app = await electron.launch({ args: process.env.FLATTERWERK_EXECUTABLE ? [] : ['.'], executablePath: process.env.FLATTERWERK_EXECUTABLE, env });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('heading',{name:'Line Breaker',exact:true})).toBeVisible();
    await page.getByRole('button', { name: 'Example text', exact: true }).click();
    await expect(page.getByRole('img',{name:'Estimated text preview'})).toHaveCount(2);
    await page.getByLabel('Rhythm', { exact: true }).selectOption('alternating');
    await page.getByLabel('Flatterzone', { exact: true }).fill('20');
    await expect(page.getByLabel('Flatterzone millimeters')).toHaveValue('19');
    await page.evaluate(()=>{(window as any).intermediates=[];(window as any).searchStages=[];window.flatterwerk.onCandidates(c=>{(window as any).intermediates.push(c);});window.flatterwerk.onProgress(p=>{(window as any).searchStages.push(p.stage);});});
    await page.getByRole('button', { name: 'Optimize paragraph' }).click();
    await expect(page.getByRole('status')).toContainText('estimated candidates', { timeout: 60000 });
    await expect(page.getByRole('button', { name: 'Apply in Affinity' })).toBeDisabled();
    await expect(page.getByLabel('Updates per second',{exact:true})).toHaveValue('12');
    const previews=await page.evaluate(()=>(window as any).intermediates as import('../../src/shared/types').Candidate[][]);
    expect(previews.length).toBeGreaterThan(0);
    const sourceLength=(await page.locator('.sample-text').first().textContent())!.length;
    for(const [preview] of previews){
      expect(preview.status).toBe('estimated');
      expect(preview.options.rhythm).toBe('alternating');
      if(preview.partial)expect(preview.lines.at(-1)!.next).toBeLessThan(sourceLength);
      else expect(preview.lines.at(-1)?.next).toBe(sourceLength);
    }
    await expect(page.getByRole('img',{name:'Line lengths as a percentage of available width'})).toBeVisible();
    expect(await page.locator('.line-profile circle[data-line]').count()).toBe(await page.locator('.line-table tbody tr').count());
    const stages=await page.evaluate(()=>(window as any).searchStages as string[]);
    expect(stages).toContain('Preparing hyphenation…');expect(stages).toContain('Loading font measurements…');expect(stages.some(s=>s.includes('characters')&&s.includes('checks'))).toBe(true);
    await expect(page.getByRole('definition').filter({hasText:'—'})).toHaveCount(0);
    const measurements=await page.locator('.search-readout dd').allTextContents();
    expect(Number(measurements[2].replaceAll(',',''))).toBeGreaterThan(0);
    expect(Number(measurements[4].replaceAll(',',''))).toBeGreaterThan(0);
    expect(await page.locator('header').evaluate(el=>getComputedStyle(el).fontFamily)).toContain('Consolas');
    await expect(page.locator('.token-word').first()).toBeVisible();await expect(page.locator('.token-space').first()).toBeVisible();await page.screenshot({ path: 'test-results/desktop.png', fullPage: true });await page.getByRole('button',{name:'Word / space',exact:true}).click();await expect(page.locator('.token-word')).toHaveCount(0);await page.getByRole('button',{name:'Word / space',exact:true}).click();
    await page.getByLabel('Updates per second',{exact:true}).fill('0');
    await page.reload();
    await expect(page.getByLabel('Updates per second',{exact:true})).toHaveValue('0');
    await expect(page.getByRole('button',{name:'Optimize paragraph',exact:true})).toBeEnabled();
    await page.evaluate(()=>{(window as any).intermediates=[];window.flatterwerk.onCandidates(c=>{(window as any).intermediates.push(c);});});
    await page.getByRole('button',{name:'Optimize paragraph',exact:true}).click();
    await expect(page.getByRole('status')).toContainText('estimated candidates',{timeout:60000});
    expect(await page.evaluate(()=>(window as any).intermediates)).toHaveLength(0);
    await expect(page.getByRole('group',{name:'Candidates'}).getByRole('button').first()).toBeVisible();
    await page.getByRole('button',{name:'Optimize paragraph',exact:true}).click();
    await expect(page.getByRole('progressbar',{name:'Search in progress'})).toBeVisible();
    await page.getByRole('button',{name:'Cancel search',exact:true}).click();
    await expect(page.getByRole('button',{name:'Optimize paragraph',exact:true})).toBeEnabled();
    await expect(page.getByLabel('Rhythm',{exact:true})).toBeEnabled();
    await expect(page.getByRole('progressbar',{name:'Search in progress'})).toHaveCount(0);
    await page.setViewportSize({width:1050,height:700});await expect(page.getByRole('definition').first()).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
    await page.screenshot({path:'test-results/desktop-compact.png',fullPage:true});
  } finally { await app.close(); }
});
