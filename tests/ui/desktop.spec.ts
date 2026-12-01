import { test, expect, _electron as electron } from '@playwright/test';
test('opens a study, searches real fonts, and exposes mechanical Flatterzone controls', async ({},testInfo) => {
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined && entry[0] !== 'ELECTRON_RUN_AS_NODE'));
  env.LINE_BREAKER_USER_DATA=testInfo.outputPath('profile');
  const app = await electron.launch({ args: process.env.FLATTERWERK_EXECUTABLE ? [] : ['.'], executablePath: process.env.FLATTERWERK_EXECUTABLE, env });
  try {
    const page = await app.firstWindow();
    await expect(page.getByRole('heading',{name:'Line Breaker',exact:true})).toBeVisible();
    await page.getByRole('button', { name: 'Open study', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'A study in rhythm' })).toBeVisible();
    await page.getByLabel('Rhythm', { exact: true }).selectOption('alternating');
    await page.getByLabel('Flatterzone', { exact: true }).fill('20');
    await expect(page.getByLabel('Flatterzone millimeters')).toHaveValue('19');
    await page.evaluate(()=>{(window as any).intermediates=[];(window as any).searchStages=[];window.flatterwerk.onCandidates(c=>{(window as any).intermediates.push(c);});window.flatterwerk.onProgress(p=>{(window as any).searchStages.push(p.stage);});});
    await page.getByRole('button', { name: 'Optimize paragraph' }).click();
    await expect(page.getByRole('status')).toContainText('estimated candidates', { timeout: 60000 });
    await expect(page.getByRole('button', { name: 'Apply in Affinity' })).toBeDisabled();
    await expect(page.getByLabel('Updates per second',{exact:true})).toHaveValue('2');
    const previews=await page.evaluate(()=>(window as any).intermediates);
    expect(previews.length).toBeGreaterThan(0);expect(previews[0][0].status).toBe('estimated');expect(previews[0][0].options.rhythm).toBe('alternating');
    const stages=await page.evaluate(()=>(window as any).searchStages as string[]);
    expect(stages).toContain('Preparing hyphenation…');expect(stages).toContain('Loading font measurements…');expect(stages.some(s=>s.includes('characters')&&s.includes('checks'))).toBe(true);
    await page.screenshot({ path: 'test-results/desktop.png', fullPage: true });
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
    await page.getByRole('button',{name:'Cancel search',exact:true}).click();
    await expect(page.getByRole('button',{name:'Optimize paragraph',exact:true})).toBeEnabled();
    await expect(page.getByLabel('Rhythm',{exact:true})).toBeEnabled();
  } finally { await app.close(); }
});
