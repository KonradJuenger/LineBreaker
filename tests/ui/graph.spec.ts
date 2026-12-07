import {test,expect,_electron as electron,type Locator} from '@playwright/test';

test('switches graph layouts and restores prepared language levels',async({},testInfo)=>{
  const env=Object.fromEntries(Object.entries(process.env).filter((entry):entry is [string,string]=>entry[1]!==undefined&&entry[0]!=='ELECTRON_RUN_AS_NODE'));
  env.LINE_BREAKER_USER_DATA=testInfo.outputPath('profile');
  const app=await electron.launch({args:['.'],env});
  try{
    const page=await app.firstWindow();
    await page.setViewportSize({width:1440,height:950});
    const region=page.getByRole('region',{name:'Variants',exact:true});
    const graph=page.getByRole('region',{name:'Variant graph'});
    const preview=page.getByRole('region',{name:'Text preview'});
    const field=graph.locator('.graph-field');
    const crosses=field.locator('canvas.graph-crosses');
    const gridImage=()=>crosses.evaluate((element:HTMLCanvasElement)=>element.toDataURL());
    const markers=graph.locator('.graph-marker');
    const zoom=graph.getByRole('group',{name:'Graph zoom'});
    const selectedMarker=graph.locator('.graph-marker[aria-pressed=true]');
    const popup=graph.locator('.graph-popup');
    async function expectCenteredSelection(){
      await expect(zoom.getByRole('button',{name:'Reset graph zoom'})).toHaveText('400%');
      await expect(selectedMarker).toBeVisible();
      await expect.poll(async()=>{
        const [marker,plot]=await Promise.all([selectedMarker.boundingBox(),field.boundingBox()]);
        if(!marker||!plot)return Infinity;
        return Math.hypot(marker.x+marker.width/2-plot.x-plot.width/2,marker.y+marker.height/2-plot.y-plot.height/2);
      }).toBeLessThan(1);
    }
    async function dragMarker(marker:Locator){
      const before=await gridImage();
      const {x,y,width,height}=(await marker.locator('.graph-glyph').boundingBox())!;
      await page.mouse.move(x+width/2,y+height/2);
      await page.mouse.down();
      await page.mouse.move(x+width/2-36,y+height/2-24,{steps:4});
      await page.mouse.up();
      await expect.poll(gridImage).not.toBe(before);
    }
    const optimize=region.getByRole('button',{name:'Optimize paragraph'});
    await region.getByRole('button',{name:'Grid',exact:true}).click();
    await page.getByRole('button',{name:'Example text',exact:true}).click();
    await region.getByRole('button',{name:'0 Off',exact:true}).click();
    await optimize.click();
    await expect(optimize).toBeEnabled({timeout:60_000});
    const gridPane=(await region.boundingBox())!.width;
    await preview.getByRole('button',{name:'Analysis',exact:true}).click();
    await preview.getByRole('button',{name:'Show result'}).click();
    await region.getByRole('button',{name:'Graph',exact:true}).click();
    await expectCenteredSelection();
    await expect(popup).toContainText('Base layout');
    await expect(selectedMarker.locator('.graph-score')).toBeVisible();
    expect((await selectedMarker.locator('.graph-glyph').boundingBox())!.width).toBeCloseTo(15,1);
    expect(await markers.evaluateAll(elements=>{
      const bounds=elements.map(element=>element.getBoundingClientRect());
      return bounds.every((rect,i)=>bounds.slice(i+1).every(other=>
        rect.right<=other.left+.1||other.right<=rect.left+.1||rect.bottom<=other.top+.1||other.bottom<=rect.top+.1));
    })).toBe(true);
    await page.locator('.workspace').screenshot({path:testInfo.outputPath('graph-focused.png')});
    await dragMarker(selectedMarker);
    await expect(preview.getByRole('button',{name:'Analysis',exact:true})).toHaveAttribute('aria-pressed','true');
    await zoom.getByRole('button',{name:'Reset graph zoom'}).click();
    await expect(graph.locator('.graph-anchor').first()).toBeVisible();
    await expect(field).toHaveCSS('background-color','rgb(255, 255, 255)');
    const axisLabel=graph.locator('.graph-axis-caption');
    await expect(axisLabel).toHaveText('Reading cost →');
    await expect(field.locator('.graph-y').first()).toHaveText(/^\d+\.\d{2}$/);
    await expect(field.locator('.graph-y').first()).toHaveCSS('background-color','rgb(211, 246, 255)');
    await expect(field.locator('.graph-x .graph-number').first()).toHaveCSS('background-color','rgb(211, 246, 255)');
    expect((await region.boundingBox())!.width).toBeGreaterThan(gridPane+100);
    expect((await field.boundingBox())!.height).toBeGreaterThan(312);
    await graph.getByRole('button',{name:'Changes used',exact:true}).click();
    await expect(axisLabel).toHaveText('Changes used');
    await expect(markers.first()).toBeVisible();
    await expect(field.locator('.graph-score')).toHaveCount(0);
    expect((await markers.first().locator('.graph-glyph').boundingBox())!.width).toBeCloseTo(15,1);
    await expect(field.locator('.graph-frontier')).toHaveCSS('stroke-dasharray','4px, 3px');
    expect(await field.locator('.graph-leader').evaluateAll(lines=>{
      const anchors=lines.map(line=>line.getAttribute('x1')+':'+line.getAttribute('y1'));
      return anchors.length>new Set(anchors).size;
    })).toBe(true);
    const refinementIndex=await markers.evaluateAll(elements=>elements.findIndex(element=>{
      if(!element.getAttribute('aria-label')?.includes('+++'))return false;
      const {x,y,width,height}=element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(x+width/2,y+height/2));
    }));
    expect(refinementIndex).toBeGreaterThanOrEqual(0);
    const refine=markers.nth(refinementIndex);
    await expect(refine).toBeVisible();
    await dragMarker(refine);
    await expect(selectedMarker).toHaveAttribute('aria-label',/Base layout/);
    await zoom.getByRole('button',{name:'Reset graph zoom'}).click();
    await refine.hover();
    await expect(popup).toContainText('+++ refinement');
    await expect(popup).toContainText(/Visual \d+\.\d{2} · Reading \d+\.\d{2}/);
    await expect(refine).toHaveAttribute('aria-pressed','false');
    await graph.locator('.graph-toolbar').hover();
    await expect(popup).toContainText('Base layout');
    await refine.click();
    await expect(preview.getByRole('button',{name:'Show result'})).toHaveAttribute('aria-pressed','true');
    await expect(preview.getByRole('button',{name:'Text',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(refine).toHaveAttribute('aria-pressed','true');
    await graph.locator('.graph-toolbar').hover();
    await expect(popup).toContainText('+++ refinement');
    await expect(refine).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
    expect((await refine.locator('.graph-glyph').boundingBox())!.width).toBeCloseTo(15,1);
    await expect(graph.getByText(/discretionary hyphens · peak tracking/)).toBeVisible();
    await page.locator('.workspace').screenshot({path:testInfo.outputPath('graph-desktop.png')});
    await page.keyboard.press('ArrowRight');
    const keyboardMarker=graph.locator('.graph-marker:focus');
    await expect(keyboardMarker).toBeFocused();
    const keyboardName=(await keyboardMarker.getAttribute('aria-label'))!.split(', ')[0];
    await expect(popup.locator('strong')).toHaveText(keyboardName);
    await page.keyboard.press('Escape');
    await expect(popup).toBeHidden();
    await zoom.getByRole('button',{name:'Zoom in'}).click();
    await expect(zoom.getByRole('button',{name:'Reset graph zoom'})).toHaveText('125%');
    await expect(field.locator('.graph-score')).toHaveCount(0);
    const before=await gridImage();
    const bounds=(await field.boundingBox())!;
    const [startX,startY]=await field.evaluate(element=>{
      const {x,y,width,height}=element.getBoundingClientRect();
      for(let cursorY=y+55;cursorY<y+height-55;cursorY+=5){
        for(let cursorX=x+55;cursorX<x+width-55;cursorX+=5){
          const hit=document.elementFromPoint(cursorX,cursorY);
          if(hit&&element.contains(hit)&&!hit.closest('button'))return [cursorX,cursorY];
        }
      }
      throw new Error('No background position for graph pan');
    });
    await page.mouse.move(startX,startY);
    await page.mouse.down();
    await page.mouse.move(startX+48,startY+26);
    await page.mouse.up();
    if(await gridImage()===before){
      await page.mouse.move(startX,startY);
      await page.mouse.down();
      await page.mouse.move(startX-48,startY-26);
      await page.mouse.up();
    }
    await expect.poll(gridImage).not.toBe(before);
    await page.mouse.move(startX,startY);
    await page.mouse.down();
    await page.mouse.move(bounds.x+bounds.width+80,startY+24,{steps:10});
    await page.mouse.up();
    expect(await page.evaluate(()=>window.getSelection()?.toString())).toBe('');
    await zoom.getByRole('button',{name:'Reset graph zoom'}).click();
    await expect(zoom.getByRole('button',{name:'Reset graph zoom'})).toHaveText('100%');
    const widthBefore=await page.evaluate(()=>innerWidth);
    await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
    await page.keyboard.down('Control');
    try{await page.mouse.wheel(0,-25);}finally{await page.keyboard.up('Control');}
    const zoomPercent=async()=>parseInt((await zoom.getByRole('button',{name:'Reset graph zoom'}).textContent())!,10);
    await expect.poll(zoomPercent).toBeGreaterThan(100);
    const increasedZoom=await zoomPercent();
    await page.keyboard.down('Control');
    try{await page.mouse.wheel(0,12);}finally{await page.keyboard.up('Control');}
    await expect.poll(zoomPercent).toBeLessThan(increasedZoom);
    expect(await page.evaluate(()=>innerWidth)).toBe(widthBefore);
    await zoom.getByRole('button',{name:'Reset graph zoom'}).click();
    const client=await page.context().newCDPSession(page);
    try{
      await client.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
      const {x,y,width,height}=(await field.boundingBox())!;
      const center={x:x+width/2,y:y+height*.60};
      const points=(d:number)=>[{x:center.x-d,y:center.y,id:1},{x:center.x+d,y:center.y,id:2}];
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(30)});
      await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(60)});
      await expect.poll(async()=>Math.abs(await zoomPercent()-200)).toBeLessThan(5);
      await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(66)});
      await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await expect.poll(async()=>Math.abs(await zoomPercent()-220)).toBeLessThan(5);
    }finally{
      await client.send('Emulation.setTouchEmulationEnabled',{enabled:false});
      await client.detach();
    }
    await zoom.getByRole('button',{name:'Reset graph zoom'}).click();
    await region.getByRole('button',{name:'Grid',exact:true}).click();
    await expect(region.getByText(/\+\+\+ details/)).toBeVisible();
    await region.getByRole('button',{name:'Graph',exact:true}).click();
    await expectCenteredSelection();
    await expect(selectedMarker).toHaveAttribute('aria-label',/\+\+\+/);
    await region.getByRole('button',{name:'Grid',exact:true}).click();
    await region.getByRole('button',{name:'2 Strong',exact:true}).click();
    await expect(region.getByRole('button',{name:'2 Strong',exact:true})).toHaveAttribute('aria-pressed','true',{timeout:60_000});
    await region.getByRole('button',{name:'Graph',exact:true}).click();
    await zoom.getByRole('button',{name:'Reset graph zoom'}).click();
    await expect(markers.first()).toBeVisible();
    expect(await markers.count()).toBeGreaterThan(100);
    await graph.screenshot({path:testInfo.outputPath('graph-100.png')});
    const overview=(await field.boundingBox())!;
    const active=(await selectedMarker.boundingBox())!;
    await field.dispatchEvent('wheel',{ctrlKey:true,cancelable:true,deltaY:-48,
      clientX:active.x+active.width/2,clientY:active.y+active.height/2});
    await expect.poll(zoomPercent).toBe(178);
    await expect(selectedMarker).toBeVisible();
    await expect(field.locator('.graph-score').first()).toBeVisible();
    expect((await field.boundingBox())!.height).toBe(overview.height);
    await graph.screenshot({path:testInfo.outputPath('graph-178.png')});
    await zoom.getByRole('button',{name:'Zoom out'}).click();
    await expect.poll(zoomPercent).toBe(150);
    await expect(field.locator('.graph-score').first()).toBeVisible();
    await expect(field.locator('.graph-marker-meta').filter({hasText:/\+/}).first()).toBeVisible();
    expect(await field.locator('.graph-score').count()).toBeLessThan(await markers.count());
    await graph.screenshot({path:testInfo.outputPath('graph-150.png')});
    await zoom.getByRole('button',{name:'Zoom in'}).click();
    await zoom.getByRole('button',{name:'Zoom in'}).click();
    await expect.poll(zoomPercent).toBe(300);
    await expect(markers.first().locator('.graph-score')).toBeVisible();
    await graph.screenshot({path:testInfo.outputPath('graph-300.png')});
    await region.getByRole('button',{name:'Grid',exact:true}).click();
    await region.getByRole('button',{name:'0 Off',exact:true}).click();
    await expect(region.getByRole('status')).toContainText('Restored language level 0');
    await region.getByRole('button',{name:'Graph',exact:true}).click();
    await page.setViewportSize({width:740,height:900});
    await expectCenteredSelection();
    await expect(popup).toBeVisible();
    const [popupBox,plotBox]=await Promise.all([popup.boundingBox(),field.boundingBox()]);
    expect(popupBox!.x+popupBox!.width).toBeLessThanOrEqual(plotBox!.x+plotBox!.width+1);
    expect(await graph.evaluate(element=>element.scrollWidth<=element.clientWidth+1)).toBe(true);
    await graph.screenshot({path:testInfo.outputPath('graph-compact.png')});
    await markers.first().click();
    await expect.poll(()=>preview.evaluate(element=>{
      const top=element.getBoundingClientRect().top;
      const expected=Math.max(0,innerHeight-(document.documentElement.scrollHeight-scrollY-top));
      return top<innerHeight/2&&Math.abs(top-expected)<3;
    })).toBe(true);
  }finally{await app.close();}
});

test('draws one-device-pixel crosses at 160% display scaling',async({},testInfo)=>{
  const env=Object.fromEntries(Object.entries(process.env).filter((entry):entry is [string,string]=>entry[1]!==undefined&&entry[0]!=='ELECTRON_RUN_AS_NODE'));
  env.LINE_BREAKER_USER_DATA=testInfo.outputPath('profile');
  const app=await electron.launch({args:['.'],env});
  try{
    const page=await app.firstWindow();
    const client=await page.context().newCDPSession(page);
    await client.send('Emulation.setDeviceMetricsOverride',{width:1440,height:950,deviceScaleFactor:1.6,mobile:false});
    await expect.poll(()=>page.evaluate(()=>devicePixelRatio)).toBeCloseTo(1.6);
    await page.getByRole('button',{name:'Graph',exact:true}).click();
    const crosses=page.locator('canvas.graph-crosses');
    await expect.poll(()=>crosses.evaluate((element:HTMLCanvasElement)=>element.width)).toBeGreaterThan(0);
    const screenshot=await crosses.screenshot({path:testInfo.outputPath('graph-crosses-160.png'),scale:'device'});
    const arms=await app.evaluate(({nativeImage},encoded)=>{
      const image=nativeImage.createFromBuffer(Buffer.from(encoded,'base64'));
      const {width}=image.getSize();
      const bitmap=image.toBitmap();
      const rows=Array(17).fill(0) as number[];
      const columns=Array(17).fill(0) as number[];
      // The first cross is centered near (29,29) device pixels at 100% graph zoom.
      for(let y=21;y<38;y++)for(let x=21;x<38;x++){
        if(bitmap[(y*width+x)*4]>32)continue;
        rows[y-21]++;
        columns[x-21]++;
      }
      return {horizontal:rows.filter(count=>count>1),vertical:columns.filter(count=>count>1)};
    },screenshot.toString('base64'));
    expect(arms).toEqual({horizontal:[11],vertical:[11]});
  }finally{await app.close();}
});
