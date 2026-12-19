import type {BoardProps,Panel} from '../core/types'
import {Panels} from '../ui/Panels'

/** Show the observed state as the input to the prediction. The shell handles
 * grading and exposes the original configuration under the disclosure control. */
export function HandEvidence({b,items,keys=[]}:{b:BoardProps;items:Panel[];keys?:string[]}){
  if(!b.manual||b.revealed||!items.length)return <Panels {...b}/>
  const cells=keys.flatMap(key=>{
    const f=b.lab.fields.find(v=>v.key===key)
    if(!f||f.when&&!f.when(b.params)||!b.params[key]?.trim())return []
    const raw=b.params[key],choice=f.options?.find(o=>typeof o!=='string'&&o[0]===raw)
    return [{text:Array.isArray(choice)?choice[1]:raw,sub:f.label,tone:'blue' as const}]
  })
  const given:Panel={title:'本题条件',kind:'grid',columns:Math.min(4,cells.length),cells}
  return <Panels {...b} frame={{...b.frame,givens:cells.length?[given,...items]:items}}/>
}
