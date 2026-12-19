import type {Frame,Metric,Run} from './types'
import type {JointResult} from '../joint/read'
import type {CopyResult} from '../joint/copy'
import type {PipeRun} from '../cpu/pipeline'

export type ReadingTarget=number|'total'
export interface TotalReading {
  name:string;value:number;unit:string;parts:[string,number][];note?:string;at:number;description:string
}

/** Same data for the summary strip and its drill-down. Completion of A can precede B. */
export function totalReading(id:string,run:Run):TotalReading|undefined{
  const last=run.frames.length-1
  if(id==='OS-A'){
    const r=run.data as JointResult
    const at=run.frames.findIndex(f=>f.tick===r.finish)
    return {name:'A 返回耗时',value:r.finish,unit:'ms',parts:[['运行',r.cpuA],['阻塞',r.blocked],['就绪',r.wait]],
      at,description:'从 A 发出请求算到返回，分别累计占用 CPU、等设备和等 CPU 的时间。B 随后继续运行的时间不计入。'}
  }
  if(id==='CO-6F'){
    const r=run.data as PipeRun,s=r.stats
    return {name:r.truncated?'已运行':r.state.trap?'异常入口':'流水线排空',value:r.frames.length,unit:'拍',
      parts:[['基础',r.frames.length-s.stalls-s.blocked],['停顿',s.stalls],['缺失',s.blocked]],at:last,
      description:'从取第一条指令算起。基础拍为观测总拍数扣掉停顿和缺失等待后的余数。停在异常或预算上限时只统计已走的拍。'}
  }
  if(id==='OS-02.1'){
    const r=run.data as CopyResult
    return {name:'系统调用',value:r.calls.length,unit:'次',
      parts:[['读',r.reads],['写',r.writes],['开/关',r.calls.length-r.reads-r.writes]],at:last,
      note:'共 '+r.transitions+' 次用户态与内核态转换',description:'每次调用分别记录进入和返回。短写重试和返回 0 的文件尾读取也占一次调用。'}
  }
}

export interface ReadingSpan { start:number; end:number; metric:Metric }
/**
 * A history of observations, never a reconstructed cause. No lookahead. Gaps,
 * different units or a new object break a run. Duplicate labels require the
 * same position. A transition is located at its earliest observed sample.
 */
export function readingHistory(frames:Frame[],cursor:number,index:number){
  const current=frames[cursor]?.metrics,match=current?.[index]
  const spans:ReadingSpan[]=[]
  if(!match)return spans
  const same=(m:Metric)=>m.label===match.label&&(m.unit??'')===(match.unit??'')&&m.focus===match.focus
  const ambiguous=current!.filter(same).length>1
  for(let i=cursor;i>=0;i--){
    const ms=frames[i].metrics
    if(!ms?.length)continue
    const candidates=ms.filter(same)
    const sample=ambiguous||candidates.length>1?ms[index]:candidates[0]
    if(!sample||!same(sample))continue
    const prior=spans.at(-1)
    if(prior&&prior.start===i+1&&String(sample.value)===String(prior.metric.value)){
      prior.start=i;prior.metric=sample
    }else spans.push({start:i,end:i,metric:sample})
  }
  return spans
}
