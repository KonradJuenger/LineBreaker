import {test,expect,_electron as electron} from '@playwright/test';
import type {DocumentSnapshot,LineMeasurement} from '../../src/shared/types';

test('shows separate linked boxes at their own widths and exposes the flow option above the variants',async({},testInfo)=>{
  const env=Object.fromEntries(Object.entries(process.env).filter((entry):entry is[string,string]=>entry[1]!==undefined&&entry[0]!=='ELECTRON_RUN_AS_NODE'&&entry[0]!=='FLATTERWERK_DEV_URL'));
  env.LINE_BREAKER_USER_DATA=testInfo.outputPath('profile');
  const app=await electron.launch({args:['.'],env});
  try{
    const page=await app.firstWindow();
    await page.getByRole('button',{name:'Example text',exact:true}).click();
    const study=await page.evaluate(async()=>(await window.flatterwerk.state()).snapshot!);
    const first='First linked text frame.',second='A narrower linked frame.';
    const text=first+'\n'+second;
    const linked:DocumentSnapshot={...study,text,frame:{width:270,height:234},
      glyphs:[{...study.glyphs[0],end:6,tracking:-10},
        {...study.glyphs[0],begin:6,end:first.length+1},
        {...study.glyphs[0],begin:first.length+1,end:text.length,tracking:-10,scaleX:.95}],
      paragraphs:[0,1].map(i=>({begin:i?first.length+1:0,end:i?text.length:first.length+1,left:0,right:0,first:0,leading:15,before:0,after:0})),
      selection:{begin:0,end:text.length},
      frames:[{nodeId:'first',top:0,width:270,height:90,begin:0},{nodeId:'second',top:114,width:180,height:120,begin:first.length+1}],
      originalLines:[first,second].map((str,i):LineMeasurement=>({begin:i?first.length+1:0,end:i?text.length:first.length,next:i?text.length:first.length+1,
        text:str,width:135,available:i?180:270,x:0,y:i?114:0,height:15,paragraph:i,final:true,hyphen:false,tracking:0,widthScale:1}))};
    await app.evaluate(({ipcMain},snapshot)=>{ipcMain.removeHandler('capture');ipcMain.handle('capture',()=>snapshot);},linked);
    await page.getByRole('button',{name:'Capture selection',exact:true}).click();
    const boxes=page.locator('.linked-frame-outline');
    await expect(boxes).toHaveCount(2);
    const a=await boxes.nth(0).boundingBox(),b=await boxes.nth(1).boundingBox();
    expect(b!.width/a!.width).toBeCloseTo(2/3);
    expect(b!.y).toBeGreaterThan(a!.y+a!.height);
    await expect(page.getByText(second,{exact:true})).toBeVisible();
    const metrics=page.getByRole('region',{name:'Original line metrics'});
    const mixed=metrics.getByRole('button',{name:'Inspect line 1',exact:true});
    const uniform=metrics.getByRole('button',{name:'Inspect line 2',exact:true});
    await expect(mixed.getByText('T mix',{exact:true})).toBeVisible();
    await expect(mixed).toHaveAttribute('aria-description',/Tracking -10 to 0 thousandths of an em/);
    await expect(uniform.getByText('T-10',{exact:true})).toBeVisible();
    await expect(uniform.getByText('W95%',{exact:true})).toBeVisible();
    const flow=page.getByRole('group',{name:'Search settings'}).getByLabel('Allow text to move between linked frames',{exact:true});
    await expect(flow).not.toBeChecked();
    await flow.check();
    await expect(flow).toBeChecked();
    await expect(page.getByRole('slider',{name:'Flatterzone in preview',exact:true})).toHaveCount(2);
    await page.screenshot({path:testInfo.outputPath('linked-frames.png')});
    await uniform.click();
    const typography=page.locator('.proof-detail section').filter({has:page.getByRole('heading',{name:'Typography',exact:true})});
    await expect(typography.locator('dd')).toHaveText(['-10','95']);
  }finally{await app.close();}
});
