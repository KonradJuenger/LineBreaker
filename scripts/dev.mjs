import { spawn } from 'node:child_process';
import { context } from 'esbuild';
import { createServer } from 'vite';
import electron from 'electron';
const server = await createServer({ root: 'src/ui', base: './', server: { host: '127.0.0.1' } });
await server.listen();
const url=server.resolvedUrls.local[0];
let child=null,restarting=false,stopping=false,buildContext;
async function shutdown(){if(stopping)return;stopping=true;if(child?.connected)child.send('flatterwerk:restart');await server.close();await buildContext?.dispose();}
function launch(){
  if(stopping)return;
  const env={...process.env,FLATTERWERK_DEV_URL:url};delete env.ELECTRON_RUN_AS_NODE;
  child=spawn(electron,['.'],{stdio:['ignore','inherit','inherit','ipc'],env,windowsHide:false});
  console.log(`Line Breaker development: ${url} (PID ${child.pid})`);
  child.once('exit',async()=>{child=null;if(restarting&&!stopping){restarting=false;launch();}else{await shutdown();process.exit();}});
}
buildContext=await context({
  entryPoints:['src/desktop/main.ts','src/desktop/preload.ts','src/desktop/worker.ts'],outdir:'dist',outExtension:{'.js':'.cjs'},bundle:true,platform:'node',format:'cjs',packages:'external',sourcemap:true,
  plugins:[{name:'restart-desktop',setup(build){build.onEnd(result=>{
    if(result.errors.length||stopping)return;
    if(!child)launch();else if(!restarting){restarting=true;console.log('Backend changed; restarting after the current operation finishes.');child.send('flatterwerk:restart');}
  });}}],
});
await buildContext.watch();
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{void shutdown();});
