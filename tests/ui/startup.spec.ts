import {test,expect,_electron as electron} from '@playwright/test';
import {spawn} from 'node:child_process';

test('a second launch restores the existing window instead of opening shared storage twice',async({},testInfo)=>{
  const env=Object.fromEntries(Object.entries(process.env).filter((entry):entry is[string,string]=>entry[1]!==undefined&&entry[0]!=='ELECTRON_RUN_AS_NODE'&&entry[0]!=='FLATTERWERK_DEV_URL'));
  env.LINE_BREAKER_USER_DATA=testInfo.outputPath('profile');
  const args=process.env.FLATTERWERK_EXECUTABLE?[]:['.'];
  const started=Date.now();
  const app=await electron.launch({args,executablePath:process.env.FLATTERWERK_EXECUTABLE,env});
  try{
    const page=await app.firstWindow();
    await expect(page.getByRole('heading',{name:'Line Breaker',exact:true})).toBeVisible();
    console.log(`UI visible after ${Date.now()-started} ms`);
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].minimize());
    const executable=await app.evaluate(()=>process.execPath);
    const child=spawn(executable,args,{env,stdio:'ignore',windowsHide:false});
    const exit=await new Promise<number|null>((resolve,reject)=>{const timeout=setTimeout(()=>{child.kill();reject(new Error('Second instance did not exit.'));},10000);child.once('error',error=>{clearTimeout(timeout);reject(error);});child.once('exit',code=>{clearTimeout(timeout);resolve(code);});});
    expect(exit).toBe(0);
    await expect.poll(()=>app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isMinimized())).toBe(false);
    expect(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().length)).toBe(1);
  }finally{await app.close();}
});
