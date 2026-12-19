import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {categories,examples} from './structure'

export function StructureBoard(props:BoardProps) {
  const {params:p,patch,cursor,seek,manual}=props
  const [feedback,setFeedback]=useState('')
  const [source,setSource]=useState(false)
  if(p.scenario==='categories'){
    const positions=p.assignment.split(',')
    const classify=(op:number,category:number,ok:boolean,reason:string,params?:Record<string,string>,to?:number)=>{
      setFeedback(reason)
      if(props.record)props.record(examples[op].name+' → '+categories[category],ok,reason,params,to)
      else if(params)patch(params,to)
    }
    const place=(op:number,category:number)=>{
      if(!examples[op])return
      if(examples[op].category!==category){
        classify(op,category,false,`${examples[op].name} 与“${categories[category]}”不匹配。${examples[op].reason}`)
        return
      }
      const updated=positions.map((v,i)=>i===op?String(category):v)
      const next=updated.findIndex(v=>!v)
      classify(op,category,true,next===-1?'六项均已匹配。':examples[op].reason,{assignment:updated.join(',')},next===-1?op:next)
    }
    return <div className="or-board" data-testid="categories">
      <div className="or-line or-wide"><span>选择或拖动操作，将它送到相应的系统服务。</span>
        <button onClick={()=>{patch({assignment:',,,,,'},0);setFeedback('')}}>重新分类</button>
      </div>
      <div className="or-lane">{examples.map((v,i)=>
        <button key={v.name} data-classify={i} draggable aria-pressed={i===cursor} onClick={()=>seek(i)} onDragStart={e=>{seek(i);e.dataTransfer.setData('application/x-cost-op',String(i))}}>
          {positions[i]?'✓ ':''}{v.name}
        </button>)}</div>
      <div className="or-split" style={{marginTop:16}}>
        {categories.map((v,i)=><button key={i} data-group={i} style={{minHeight:70,flexDirection:'column'}} onClick={()=>place(cursor,i)}
          onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const op=e.dataTransfer.getData('application/x-cost-op');if(op!=='')place(Number(op),i)}}>
          <span>{v}</span>
          <span className="or-focus">{examples.find((_,k)=>positions[k]===String(i))?.name??'＋'}</span>
        </button>)}
      </div>
      <div role="status" className="or-hint">{feedback||examples[cursor].name+' 主要操作什么对象？'}</div>
    </div>
  }
  if(p.kind==='layer'){
    return <div className="or-board" data-testid="layer-board">
      <div className="or-line">
        <button draggable aria-pressed={source} onDragStart={e=>{setSource(true);e.dataTransfer.setData('application/x-cost-layer','device')}} onClick={()=>setSource(!source)}>块设备层</button>
        <span className="or-help">选择源层后尝试反向调用，或直接拖动。</span>
        <button onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();patch({reverse:'1'},1);setSource(false)}} onClick={()=>{if(source){patch({reverse:'1'},1);setSource(false)}}}>上层接口</button>
        <button onClick={()=>{setSource(false);patch({reverse:'0'},0)}}>恢复分层</button>
      </div>
      <div className="or-ledger">
        <svg viewBox="0 0 540 115" style={{minWidth:325,maxHeight:168}} aria-label="分层调用与反向依赖">
          {['应用','接口','文件','块设备'].map((v,i)=><g key={i}>
            <rect x={10+i*135} y={10} width="108" height="38" rx={4} fill={i?'#2e2743':'#192f4a'} stroke={i===cursor?'#e1bd7f':'#425575'}/>
            <text x={64+i*135} y={34} textAnchor="middle">{v}</text>
            {i>0&&<path d={`M${i*135-17} 29 h27 m-6 -5 l6 5 -6 5`} fill="none" stroke="#b5a4eb" strokeWidth={1.5}/>}
          </g>)}
          {p.reverse==='1'&&<g>
            <path d="M469 48 V75 H199 V48 M193 54 L199 48 L205 54" stroke="#e88d83" strokeWidth={1.7} fill="none" strokeDasharray="4 3"/>
            <text x="330" y="97" textAnchor="middle" style={{fill:'#f7a395'}}>逆向依赖 · 拒绝建立</text>
          </g>}
        </svg>
      </div>
      <Panels {...props}/>
    </div>
  }
  return <Panels {...props}/>
}
