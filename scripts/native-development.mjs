// Development harness for the exact client used by the desktop app.
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
await build({entryPoints:['src/desktop/affinity-client.ts'],outfile:'dist/affinity-client.cjs',platform:'node',format:'cjs',bundle:true});
const { AffinityClient }=createRequire(import.meta.url)('../dist/affinity-client.cjs');
const client=new AffinityClient(resolve('scripts/affinity-mcp-bridge.mjs'));
try {
  const source=await readFile('affinity/operations.js','utf8');
  const environment=await client.execute(source,{kind:'environment'});
  if(process.argv[2]==='environment'){console.log(JSON.stringify(environment,null,2));}
  else {
    await mkdir(join(environment.desktop,'Line Breaker'),{recursive:true});
    const input=process.argv[2]==='--input'?JSON.parse(await readFile(process.argv[3],'utf8')):{kind:'capture',path:join(environment.desktop,'Line Breaker','development-baseline.pdf')};
    const result=await client.execute(source,input);
    await mkdir('.flatterwerk',{recursive:true});
    await writeFile('.flatterwerk/native-result.json',JSON.stringify(result,null,2));
    console.log(JSON.stringify(result,null,2));
  }
} finally {client.close();}
