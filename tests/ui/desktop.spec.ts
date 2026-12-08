import {test,expect,_electron as electron} from '@playwright/test';
import type {Candidate} from '../../src/shared/types';

declare global {
  interface Window {
    liveFrames:Candidate[];
    searchStages:string[];
    searchLayout:{height:number;actionsTop:number;hasCounters:boolean}[];
  }
}

test('compares implicit variants beside the text and keeps locked paragraphs through changes',async({},testInfo)=>{
  const env=Object.fromEntries(Object.entries(process.env).filter((entry):entry is [string,string]=>entry[1]!==undefined&&entry[0]!=='ELECTRON_RUN_AS_NODE'));
  env.LINE_BREAKER_USER_DATA=testInfo.outputPath('profile');
  const app=await electron.launch({args:process.env.FLATTERWERK_EXECUTABLE?[]:['.'],executablePath:process.env.FLATTERWERK_EXECUTABLE,env});
  try{
    const page=await app.firstWindow();
    await page.setViewportSize({width:1440,height:950});
    const variants=page.getByRole('region',{name:'Variants',exact:true});
    const grid=variants.getByRole('table',{name:'Variants by allowed changes'});
    const preview=page.getByRole('region',{name:'Text preview'});
    const source=preview.getByRole('button',{name:'Show result'});
    const text=preview.getByRole('button',{name:'Text',exact:true});
    const analysis=preview.getByRole('button',{name:'Analysis',exact:true});
    const metrics=preview.getByRole('button',{name:'Line metrics',exact:true});
    const optimize=variants.getByRole('button',{name:'Optimize paragraph'});
    await expect(page.getByRole('heading',{name:'Line Breaker',exact:true})).toBeVisible();
    await expect(page.getByRole('banner')).toHaveCSS('background-color','rgb(255, 255, 255)');
    await expect(page.getByRole('group',{name:'Search mode'})).toHaveCount(0);
    await expect(page.getByRole('complementary')).toHaveCount(0);
    await expect(grid.locator('tbody')).toHaveCount(9);
    await expect(optimize).toBeDisabled();
    const [gridBounds,previewBounds]=await Promise.all([grid.boundingBox(),preview.boundingBox()]);
    expect(gridBounds!.x+gridBounds!.width).toBeLessThan(previewBounds!.x);
    expect(gridBounds!.y).toBeLessThan(200);
    const budget=variants.getByRole('group',{name:'Hyphens per paragraph'});
    expect((await budget.boundingBox())!.y).toBeLessThan(gridBounds!.y);

    await page.getByRole('button',{name:'Example text',exact:true}).click();
    const original=preview.getByRole('region',{name:'Original line metrics'});
    const paper=preview.locator('.paper');
    await expect(original.getByRole('button')).toHaveCount(26);
    await expect(source).toBeDisabled();
    await original.getByRole('button',{name:'Inspect line 1',exact:true}).click();
    await expect(preview.locator('.proof-dock > .proof-detail')).toContainText('Original · Line 1');
    await expect(preview.locator('.proof-dock > .proof-detail')).toContainText('zone shortfall');
    await metrics.click();
    await expect(original).toHaveCount(0);
    await metrics.click();
    await expect(original).toBeVisible();

    await preview.locator('.preview-scroll').evaluate(element=>{element.scrollTop=0;});
    const frame=await paper.boundingBox();
    await preview.getByRole('button',{name:'Block',exact:true}).click();
    await expect(preview.getByRole('img',{name:'Estimated word blocks'})).toBeVisible();
    expect(await paper.boundingBox()).toEqual(frame);
    await analysis.click();
    await expect(paper.locator('.proof-contour').first()).toHaveCSS('stroke','rgba(0, 0, 0, 0.533)');
    await expect(preview.locator('.proof-dock').locator('input, select')).toHaveCount(0);
    const notes=preview.getByRole('region',{name:'Typography findings'});
    expect(await notes.locator('li[data-issue]').count()).toBe(await paper.locator('[data-issue]').count());
    await text.click();
    await preview.locator('.preview-scroll').evaluate(element=>{element.scrollTop=0;});

    await variants.getByLabel('Rhythm',{exact:true}).selectOption('alternating');
    await variants.getByLabel('Flatterzone',{exact:true}).fill('20');
    await expect(variants.getByLabel('Flatterzone millimeters')).toHaveValue('26.1');
    await page.setViewportSize({width:1050,height:950});
    await page.evaluate(()=>{
      window.liveFrames=[];window.searchStages=[];
      window.flatterwerk.onProgress(update=>window.searchStages.push(update.stage));
      window.flatterwerk.onCandidates(([candidate])=>window.liveFrames.push(candidate));
      const panel=document.querySelector('.variant-panel')!;
      const row=document.querySelector('.variant-status')!;
      const actions=document.querySelector('.solution-actions')!;
      const sample=()=>{
        const actionsTop=actions.getBoundingClientRect().top-panel.getBoundingClientRect().top+panel.scrollTop;
        window.searchLayout.push({height:row.getBoundingClientRect().height,actionsTop,
          hasCounters:/\d+\/\d+ characters/.test(row.textContent??'')});
      };
      window.searchLayout=[];
      new MutationObserver(sample).observe(row,{attributes:true,childList:true,subtree:true,characterData:true});
      sample();
    });
    await optimize.click();
    const pausePreview=preview.getByRole('button',{name:'Pause preview'});
    await expect(pausePreview).toBeVisible();
    await expect(analysis).toHaveAttribute('aria-pressed','true');
    await pausePreview.click();
    const frozen=await paper.locator('.line').allTextContents();
    const liveCount=()=>page.evaluate(()=>window.liveFrames.length);
    const beforePause=await liveCount();
    await expect.poll(liveCount).toBeGreaterThan(beforePause);
    expect(await paper.locator('.line').allTextContents()).toEqual(frozen);
    await preview.getByRole('button',{name:'Resume preview'}).click();
    await expect(page.getByRole('status')).toContainText('estimated candidates',{timeout:60000});
    const searchLayout=await page.evaluate(()=>window.searchLayout);
    expect(searchLayout.some(sample=>sample.hasCounters)).toBe(true);
    const measurements=[...new Set(searchLayout.map(({height,actionsTop})=>JSON.stringify({height,actionsTop})))];
    expect(measurements,'Search status and actions should stay in place').toHaveLength(1);
    await page.setViewportSize({width:1440,height:950});
    await expect(text).toHaveAttribute('aria-pressed','true');
    await expect(preview.getByRole('region',{name:'Result line metrics'}).getByRole('button').first()).toBeVisible();
    const phases=await page.evaluate(()=>window.searchStages);
    expect(phases.some(phase=>phase.startsWith('Testing breakpoints'))).toBe(true);
    expect(phases.some(phase=>phase.startsWith('Fitting line typography'))).toBe(true);
    expect(phases).toContain('Preparing tracking refinements…');

    const groups=grid.locator('tbody');
    for(const group of await groups.all()){
      await expect(group.getByRole('cell')).toHaveCount(4);
      const scores=(await group.locator('.variant-score').allTextContents()).map(Number);
      expect(scores).toEqual([...scores].sort((a,b)=>a-b));
    }
    const choices=groups.first().getByRole('button',{name:/, cost /});
    await choices.first().click();
    const resultRail=preview.getByRole('region',{name:'Result line metrics'});
    await expect(resultRail.locator('[data-metric=depth], [data-metric=measure]')).toHaveCount(0);
    await grid.getByRole('button',{name:/^Flatterzone freedom, variant 1, cost /}).click();
    const depthChip=resultRail.locator('[data-metric=depth]').first();
    await expect(depthChip).toHaveText(/^F[\d.]+%$/);
    await grid.getByRole('button',{name:/^Tracking, variant 1, cost /}).click();
    await expect(depthChip).toHaveText(/^F[\d.]+%$/);
    const depth=await depthChip.textContent();
    await grid.getByRole('button',{name:'Refine Tracking, variant 1',exact:true}).click();
    await expect(depthChip).toHaveText(depth!);
    await choices.first().click();
    const paragraph=(number:number)=>paper.locator('.line[data-paragraph="'+number+'"]').evaluateAll(lines=>
      lines.map(line=>({text:line.textContent,transform:(line as HTMLElement).style.transform,tracking:getComputedStyle(line.firstElementChild!).letterSpacing})));
    const paragraphs=()=>Promise.all([0,1,2].map(paragraph));
    const originals=await paragraphs();
    let lockedIndex=-1;
    let alternative=1;
    for(;alternative<await choices.count();alternative++){
      await choices.nth(alternative).click();
      const current=await paragraphs();
      lockedIndex=current.findIndex((section,index)=>JSON.stringify(section)!==JSON.stringify(originals[index]));
      if(lockedIndex>=0)break;
    }
    expect(lockedIndex).toBeGreaterThanOrEqual(0);
    const initial=originals[lockedIndex];
    const changed=await paragraph(lockedIndex);
    await choices.first().click();
    const lock=preview.getByRole('button',{name:'Lock paragraph '+(lockedIndex+1),exact:true});
    await lock.hover();
    await expect(lock.locator('.paragraph-lock-icon')).toHaveCSS('opacity','1');
    await lock.locator('.paragraph-lock-icon').click();
    await expect(lock).toHaveAttribute('aria-pressed','true');
    const chosen=choices.nth(alternative);
    await chosen.click();
    expect(await paragraph(lockedIndex)).toEqual(initial);
    await expect(lock).toHaveAttribute('aria-pressed','true');
    await expect(preview.getByText('1 paragraph locked')).toBeVisible();
    const refine=groups.first().getByRole('button',{name:/^Refine Line breaks only/}).first();
    for(const stage of ['+','++','+++']){
      await refine.click();
      await expect(refine).toHaveText(stage);
      expect(await paragraph(lockedIndex)).toEqual(initial);
    }
    const detail=variants.locator('.result-details');
    await detail.locator('summary').first().click();
    await expect(detail).toContainText('Cost discounts');
    await expect(detail).toContainText('The permissions below apply to unlocked paragraphs.');
    await budget.getByRole('button',{name:'1',exact:true}).click();
    await expect(budget.getByRole('button',{name:'1',exact:true})).toHaveAttribute('aria-pressed','true');
    expect(await paragraph(lockedIndex)).toEqual(initial);

    await source.click();
    await expect(lock).toHaveCount(0);
    await source.click();
    await expect(lock).toHaveAttribute('aria-pressed','true');
    await lock.focus();
    await lock.press('Space');
    await expect(lock).toHaveAttribute('aria-pressed','false');
    await choices.nth(alternative).click();
    expect(await paragraph(lockedIndex)).toEqual(changed);

    await lock.click();
    await expect(lock).toHaveAttribute('aria-pressed','true');
    await optimize.click();
    await expect(pausePreview).toBeVisible();
    await expect(page.getByRole('status')).toContainText('estimated candidates',{timeout:60000});
    await expect(lock).toHaveAttribute('aria-pressed','true');
    expect(await paragraph(lockedIndex)).toEqual(changed);

    await page.setViewportSize({width:1050,height:700});
    await expect(variants).toBeVisible();
    await expect(grid.locator('tbody').last()).toBeInViewport();
    const spacing=await grid.locator('tbody tr').evaluateAll(elements=>elements.map((element,index)=>{
      const bounds=element.getBoundingClientRect();
      const next=elements[index+1]?.getBoundingClientRect();
      const cells=[...element.querySelectorAll('td')].map(cell=>cell.getBoundingClientRect().width);
      return {height:bounds.height,gap:next?next.top-bounds.bottom:null,cells};
    }));
    const heights=spacing.map(row=>row.height);
    const gaps=spacing.flatMap(row=>row.gap===null?[]:[row.gap]);
    expect(Math.max(...heights)-Math.min(...heights)).toBeLessThan(.1);
    expect(Math.max(...gaps)-Math.min(...gaps)).toBeLessThan(.1);
    for(const {cells} of spacing)expect(Math.max(...cells)-Math.min(...cells)).toBeLessThan(.1);
    expect(await grid.locator('.variant-score').evaluateAll(scores=>scores.every(score=>score.scrollWidth<=score.clientWidth))).toBe(true);
    await expect(preview).toBeVisible();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(await page.evaluate(()=>document.documentElement.clientWidth));
    await preview.locator('.preview-scroll').evaluate(element=>{element.scrollTop=0;});
    await page.screenshot({path:testInfo.outputPath('compact.png'),scale:'css'});
    await page.setViewportSize({width:390,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(await page.evaluate(()=>document.documentElement.clientWidth));
    await page.screenshot({path:testInfo.outputPath('narrow.png'),scale:'css'});
    await page.setViewportSize({width:1440,height:950});
    await page.screenshot({path:testInfo.outputPath('desktop.png'),scale:'css'});
    await optimize.click();
    await variants.getByRole('button',{name:'Cancel search'}).click();
    await expect(optimize).toBeEnabled();
    await expect(lock).toHaveAttribute('aria-pressed','true');
    expect(await paragraph(lockedIndex)).toEqual(changed);
    await page.getByRole('button',{name:'Example text',exact:true}).click();
    await expect(lock).toHaveCount(0);
    await expect(source).toBeDisabled();
  }finally{await app.close();}
});
