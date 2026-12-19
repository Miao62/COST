import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {scenes,occurrence,type DiagnosticInfo} from './diagnosis'

function Scene({b,info}:{b:BoardProps;info:DiagnosticInfo}) {
  const [evidence,choose]=useState(-1)
  const panels=b.frame.panels??[]
  const show=!b.manual||b.revealed
  const last=panels.length-1
  const visible=panels.filter((_,i)=>i!==last||!info.comparison||show)
  const selected=evidence<visible.length?evidence:-1
  const comparison=info.comparison&&show
  const mode=selected<0?(comparison?'changed':'all'):String(selected)
  // Keep panel indices stable for the evidence filters. A new intervention
  // starts a separate run and may have more steps than the original case.
  const q=b.frame.question
  const projected=show||!q?visible:visible.map((v,i)=>i?v:{
    kind:'grid' as const,title:q.prompt,columns:3,
    cells:q.options?.map(o=>{
      const [answer,label]=typeof o==='string'?[o,o]:o
      return {text:label,id:'evidence-'+answer,answer,tone:'blue' as const}
    })
  })
  return <div className="or-diagnostic" data-or-evidence={mode}>
    <div className="or-board">
      <div className="or-lane">
        {Object.entries(scenes).map(([key,name])=><button key={key} aria-pressed={info.scene===key} onClick={()=>{
          if(key===info.scene)return
          b.patch({scene:key,intervention:'none'},occurrence(key,'none',b.params))
        }}>{name.split('·')[0].trim()}</button>)}
        <span className="or-help">可随时改选现场。</span>
      </div>
      <div className="or-line">
        <span>取证</span>
        <button aria-pressed={selected<0} onClick={()=>choose(-1)}>全部</button>
        {visible.slice(1).map((v,i)=><button key={i} aria-pressed={selected===i+1} onClick={()=>choose(selected===i+1?-1:i+1)}>
          {v.title?.split(' · ')[0]??('证据 '+(i+1))}
        </button>)}
      </div>
    </div>
    <Panels {...b} manual={b.manual&&!show} frame={{...b.frame,question:undefined,panels:projected}}/>
  </div>
}

export function DiagnosisBoard(b:BoardProps){
  const info=b.run.data as DiagnosticInfo
  return <Scene key={info.scene+'-'+info.intervention} b={b} info={info}/>
}
