import { test, expect, _electron as electron } from '@playwright/test';
import { AffinityClient } from '../../src/desktop/affinity-client';
import { resolve } from 'node:path';
import { fixtureSource } from '../affinity-fixture';
test.skip(process.env.FLATTERWERK_LIVE!=='1','Requires a running Affinity MCP server.');
test('capture → native preview → optimize → verify → apply works without an AI host',async({},testInfo)=>{
  const control=new AffinityClient(resolve('scripts/affinity-mcp-bridge.mjs'));
  let documentId='';
  let app:Awaited<ReturnType<typeof electron.launch>>|undefined;
  try{
    await control.connect();documentId=(await control.execute<{id:string}>(fixtureSource,{font:'Georgia-Bold'})).id;
    const env=Object.fromEntries(Object.entries(process.env).filter((entry):entry is[string,string]=>entry[1]!==undefined&&entry[0]!=='ELECTRON_RUN_AS_NODE'));
    env.LINE_BREAKER_USER_DATA=testInfo.outputPath('profile');
    app=await electron.launch({args:process.env.FLATTERWERK_EXECUTABLE?[]:['.'],executablePath:process.env.FLATTERWERK_EXECUTABLE,env});
    const page=await app.firstWindow();
    const external:string[]=[];
    page.on('request',request=>{if(/^https?:/.test(request.url())&&!/^http:\/\/(127\.0\.0\.1|\[::1\]|localhost)/.test(request.url()))external.push(request.url());});
    await page.getByRole('button',{name:'Capture selection',exact:true}).click();
    await expect(page.getByRole('status')).toHaveText('Selection captured',{timeout:45000});
    await expect(page.locator('.connection')).toHaveText('Affinity connected');
    await expect(page.getByRole('img',{name:'Affinity-rendered text preview'})).toHaveCount(1);
    const sourceToggle=page.getByRole('group',{name:'View controls'}).getByRole('button',{name:'Show result',exact:true});
    await expect(sourceToggle).toHaveAttribute('aria-pressed','false');
    await expect(page.getByRole('region',{name:'Original line metrics'}).getByRole('button',{name:'Inspect line 1',exact:true})).toBeVisible();
    await page.getByLabel('Rhythm',{exact:true}).selectOption('alternating');
    await page.getByLabel('Flatterzone',{exact:true}).fill('20');
    await page.evaluate(()=>{
      (window as any).searchPreviews=[];
      (window as any).stages=[];
      window.flatterwerk.onCandidates(c=>{(window as any).searchPreviews.push(c[0]?.status);});
      window.flatterwerk.onProgress(p=>{(window as any).stages.push(p.stage);});
    });
    const stages=()=>page.evaluate(()=>(window as any).stages as string[]);
    const verificationCount=async()=>(await stages()).filter(stage=>stage==='Verifying in Affinity…').length;
    const variants=page.getByRole('group',{name:'Candidates'}).getByRole('button',{name:/^Variant /});
    const apply=page.getByRole('button',{name:'Apply in Affinity',exact:true});
    const verify=page.getByRole('button',{name:'Verify in Affinity',exact:true});
    const status=page.getByRole('status');
    async function tryVariants(action:typeof verify, terminal:RegExp, success:RegExp){
      const failures:string[]=[];
      for(let index=0;;index++){
        if(index>=await variants.count()){
          const more=page.getByRole('button',{name:'More variants',exact:true});
          if(!await more.count())throw new Error('No Affinity variant passed verification. '+failures.join(' | '));
          await more.click();
        }
        await variants.nth(index).click();
        const before=await verificationCount();
        await action.click();
        await expect(status).toHaveText(terminal,{timeout:30000});
        expect(await verificationCount()).toBe(before+1);
        const message=await status.innerText();
        if(success.test(message))return;
        failures.push(message);
        await expect(apply).toBeDisabled();
      }
    }
    await page.getByRole('button',{name:'Optimize paragraph',exact:true}).click();
    await expect(status).toContainText('estimated candidates',{timeout:60000});
    await expect(page.locator('.river-count')).toHaveText(/Space rivers\s+\d+/);
    await expect(verify).toBeEnabled();
    await expect(apply).toBeEnabled();
    await expect(page.getByRole('img',{name:'Estimated text preview'})).toHaveCount(1);
    const estimatedWord=page.getByRole('img',{name:'Estimated text preview'}).locator('[data-word]').first();
    await expect(estimatedWord).toHaveCSS('font-weight','700');
    await expect(estimatedWord).toHaveCSS('font-family','Georgia');
    const blockMode=page.getByRole('button',{name:'Block',exact:true});
    await blockMode.click();
    const estimatedBlockHeight=await page.locator('.token-block').first().evaluate(element=>parseFloat(getComputedStyle(element,'::after').height));
    await sourceToggle.click();
    const nativeBlock=page.getByRole('img',{name:'Affinity word blocks'});
    await expect(nativeBlock).toHaveAttribute('data-rendered','true');
    const nativeBlockHeight=await nativeBlock.evaluate(element=>{
      const canvas=element as HTMLCanvasElement;
      const pixels=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data;
      let first=-1,last=-1;
      for(let y=0;y<canvas.height;y++){
        let filled=false;
        for(let x=0;x<canvas.width;x++)if(pixels[(y*canvas.width+x)*4+3]>127){filled=true;break;}
        if(filled){if(first<0)first=y;last=y;}
        else if(first>=0)break;
      }
      return (last-first+1)*canvas.getBoundingClientRect().height/canvas.height;
    });
    expect(Math.abs(nativeBlockHeight-estimatedBlockHeight)).toBeLessThan(1.5);
    await sourceToggle.click();
    await blockMode.click();
    expect(await verificationCount()).toBe(0);
    const previews=await page.evaluate(()=>(window as any).searchPreviews as string[]);
    expect(previews.length).toBeGreaterThan(0);
    expect(previews.every(preview=>preview==='estimated')).toBe(true);
    await tryVariants(verify,/Variant verified|Try another variant/,/^Variant verified$/);
    await expect(variants.filter({hasText:'Verified'})).toHaveCount(1);
    expect(await page.getByRole('alert').allTextContents()).toEqual([]);
    const canvas=page.getByRole('img',{name:'Affinity-rendered text preview'}).first();
    await expect(canvas).toHaveAttribute('data-rendered','true');
    const darkFraction=await canvas.evaluate(element=>{
      const c=element as HTMLCanvasElement;const data=c.getContext('2d')!.getImageData(0,0,c.width,c.height).data;
      let dark=0;for(let i=0;i<data.length;i+=4)if(data[i]<100&&data[i+3]>200)dark++;
      return dark/(c.width*c.height);
    });
    expect(darkFraction).toBeGreaterThan(.005);expect(darkFraction).toBeLessThan(.5);
    await page.screenshot({path:'test-results/affinity-connected.png',fullPage:true});
    const analysis=page.getByRole('button',{name:'Analysis',exact:true});
    const nativeGeometry=()=>page.locator('.native-paper, .native-paper canvas:not(.word-blocks)').evaluateAll(elements=>
      elements.map(element=>element.getBoundingClientRect().toJSON()));
    const originalGeometry=await nativeGeometry();
    await sourceToggle.click();
    await expect(canvas).toHaveAttribute('data-rendered','true');
    expect(await nativeGeometry()).toEqual(originalGeometry);
    await sourceToggle.click();
    await expect(canvas).toHaveAttribute('data-rendered','true');
    expect(await nativeGeometry()).toEqual(originalGeometry);
    await page.getByRole('button',{name:'Block',exact:true}).click();
    await expect(page.getByRole('img',{name:'Affinity-rendered text preview'})).toHaveCount(0);
    expect(await nativeGeometry()).toEqual(originalGeometry);
    const blocks=page.getByRole('img',{name:'Affinity word blocks'});
    await expect(blocks).toHaveCount(1);
    for(const block of await blocks.all()){
      await expect(block).toHaveAttribute('data-rendered','true');
      expect(await block.evaluate(element=>{
        const c=element as HTMLCanvasElement;
        const pixels=c.getContext('2d')!.getImageData(0,0,c.width,c.height).data;
        let filled=0;
        for(let i=0;i<pixels.length;i+=4){
          if(!pixels[i+3])continue;
          if(pixels[i]||pixels[i+1]||pixels[i+2])return 0;
          if(pixels[i+3]===255)filled++;
        }
        return filled;
      })).toBeGreaterThan(50);
    }
    await page.screenshot({path:testInfo.outputPath('block.png'),fullPage:true});
    await analysis.click();
    await expect(page.getByRole('img',{name:'Affinity-rendered text preview'})).toHaveCount(1);
    expect(await nativeGeometry()).toEqual(originalGeometry);
    await expect(page.locator('.analysis-notes')).toHaveCount(1);
    await expect(page.locator('.analysis-marks [data-issue]').first()).toBeAttached();
    await expect(page.getByRole('region',{name:'Result line metrics'}).getByRole('button').first()).toBeVisible();
    await page.screenshot({path:testInfo.outputPath('analysis.png'),fullPage:true});
    await analysis.click();
    await expect(canvas).toBeVisible();
    const checked=await verificationCount();
    await apply.click();
    await expect(status).toContainText('Applied',{timeout:30000});
    expect(await verificationCount()).toBe(checked);
    await expect(page.getByLabel('Rhythm',{exact:true})).toBeEnabled();
    await expect(page.getByRole('button',{name:'Optimize paragraph',exact:true})).toBeEnabled();
    await page.getByLabel('Flatterzone',{exact:true}).fill('15');
    await page.getByRole('button',{name:'Optimize paragraph',exact:true}).click();
    await expect(status).toContainText('estimated candidates',{timeout:60000});
    expect(await verificationCount()).toBe(checked);
    await tryVariants(apply,/Applied|Try another variant/,/^Applied/);
    expect(external).toEqual([]);
    await page.getByRole('button',{name:'Reset line breaks',exact:true}).click();
    await expect(page.getByRole('status')).toContainText('Line breaks reset',{timeout:30000});
    await expect(page.getByRole('button',{name:'Optimize paragraph',exact:true})).toBeEnabled();
    await expect(page.getByRole('group',{name:'Candidates'}).getByRole('button')).toHaveCount(0);
    await page.screenshot({path:'test-results/line-breaks-reset.png',fullPage:true});
    await page.getByRole('button',{name:'Reset settings',exact:true}).click();
    await expect(page.getByLabel('Rhythm',{exact:true})).toHaveValue('natural');
    await page.getByText('Hyphenation',{exact:true}).click();
    await expect(page.getByLabel('Language',{exact:true})).toHaveValue('auto');
    await expect(page.getByLabel('Language',{exact:true}).locator('option:checked')).toContainText('English');
    await control.execute(fixtureSource,{undo:documentId});
    await control.execute(fixtureSource,{undo:documentId});
    await control.execute(fixtureSource,{undo:documentId});
  }finally{
    if(app)await app.close();
    if(documentId)await control.execute(fixtureSource,{close:documentId});
    control.close();
  }
});
