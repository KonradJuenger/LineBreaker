import type {LayoutReport} from '../core/layout-analysis';
import type {LineMeasurement} from '../shared/types';
import {previewScale} from './specimen';

export interface LineRailOptions {
  source:'Original'|'Result';
  visible:boolean;
  selectedLine?:number;
  inspect:(line:LineMeasurement)=>void;
}

const signed=(value:number)=>(value>0?'+':'')+String(Math.round(value*100)/100);
const scale=(value:number)=>Math.round(value*10000)/100+'%';

export function LineMetricsRail({lines,report,rail,baseline=0}:{lines:LineMeasurement[];report?:LayoutReport;rail:LineRailOptions;baseline?:number}){
  if(!rail.visible)return null;
  return <section className="line-metrics-rail" aria-label={rail.source+' line metrics'}>
    {lines.map((line,i)=>{
      const measurement=report?.lines[i];
      const fill=line.available>0?Math.round((measurement?.fit.fill??line.width/line.available)*100)+'%':'—';
      const chips:{kind:string;text:string;label:string}[]=[];
      if(line.tracking)chips.push({kind:'tracking',text:'T'+signed(line.tracking),label:'Tracking '+signed(line.tracking)+' thousandths of an em'});
      if(line.widthScale!==1)chips.push({kind:'width',text:'W'+scale(line.widthScale),label:'Glyph width '+scale(line.widthScale)});
      if(line.hyphen||line.breakKind==='literal hyphen')chips.push({kind:'hyphen',text:'H',label:'Hyphenated break'});
      if(measurement&&!measurement.final&&measurement.fit.zoneShortfall>.01){
        const distance=measurement.fit.zoneShortfall.toFixed(1)+' pt';
        chips.push({kind:'zone',text:'−'+measurement.fit.zoneShortfall.toFixed(1),label:distance+' short of Flatterzone'});
      }
      const description=['Line '+(i+1),fill+' fill',...chips.map(chip=>chip.label)];
      const findings=measurement?.findings.length??0;
      if(findings)description.push(findings+' '+(findings===1?'finding':'findings'));
      return <button key={line.begin} type="button" className="line-metric-row"
        style={{top:(baseline+line.y)*previewScale}} aria-pressed={rail.selectedLine===i}
        aria-label={'Inspect line '+(i+1)} aria-description={description.slice(1).join(', ')}
        title={description.join(' · ')} onClick={()=>rail.inspect(line)}>
        <span className="line-metric-number">{i+1}</span><span className="line-metric-fill">{fill}</span>
        {chips.map(chip=><span key={chip.kind} className="line-metric-chip" data-metric={chip.kind}>{chip.text}</span>)}
      </button>;
    })}
  </section>;
}
