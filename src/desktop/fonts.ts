import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { openSync } from 'fontkit';
import type { FontBinding } from '../shared/types';
export async function discoverFonts(wanted: string[], existing: FontBinding[]): Promise<FontBinding[]> {
  const missing=new Set(wanted.filter(name=>!existing.some(b=>b.postscript===name)));
  const found:FontBinding[]=[];
  const directories=[join(process.env.WINDIR??'C:/Windows','Fonts'),join(process.env.LOCALAPPDATA??'','Microsoft','Windows','Fonts')];
  for(const directory of directories) {
    let names:string[];try{names=await readdir(directory);}catch{continue;}
    for(const name of names) {
      if(!missing.size)return found;
      if(!/\.(ttf|otf|ttc)$/i.test(name))continue;
      try {
        const path=join(directory,name);if(!(await stat(path)).isFile())continue;
        const font=openSync(path);const faces='fonts'in font?font.fonts:[font];
        faces.forEach((face,index)=>{if(missing.delete(face.postscriptName))found.push({postscript:face.postscriptName,path,index});});
      }catch{/* An invalid or unsupported local font must not stop other font discovery. */}
    }
  }
  return found;
}
