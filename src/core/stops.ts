import type {Frame,Run} from './types'

export interface Stop {
  index:number
  frame:Frame
  tags:string[]
  brief:string
  search:string
}

function normalize(s:string){
 return s.normalize('NFKC').trim().toLowerCase()
   .replace(/\b([0-9a-f]{1,16})h\b/g,'0x$1')
   .replace(/\b0x0+([a-f\d]+)/g,'0x$1')
   .replace(/写入\s*(?=0x)/g,'写 ')
   .replace(/\$([0-9]+)/g,'r$1')
}

/** Only use observed transactions. Seeing a register among the sources does not mean it was written. */
export function collectStops(run:Run):Stop[]{
 let firstMiss=true
 return run.frames.map((frame,index)=>{
   const tags=new Set((frame.tags??[]).filter(Boolean))
   const keys=new Set<string>(),events=frame.events??[]
   for(const e of events){
     if(e.requestId)keys.add(e.requestId)
     if(e.phase!=='commit')continue
     for(const c of e.changes??[]){
        const reg=/^R(\d+)$/.exec(c.path)
        const mem=/^M(?:\[(0x[0-9A-F]+)\]|(0x[0-9A-F]+))$/i.exec(c.path)
        if(reg){
          tags.add('写 R'+reg[1])
          if(c.before!==c.after)tags.add('R'+reg[1]+' 变化')
        }
        if(mem)tags.add('写 '+(mem[1]??mem[2]))
     }
   }
   if(tags.has('miss')||tags.has('缓存缺失')||tags.has('首次 miss')){
      tags.add('miss')
      if(firstMiss)tags.add('首次 miss')
      else tags.delete('首次 miss')
      firstMiss=false
   }
   const fields=events.flatMap(e=>[e.id,e.kind,e.requestId,e.actor,...e.changes?.filter(c=>c.before!==c.after).map(c=>c.path)??[]])
   const brief=[...keys,...tags].join(' · ')||events.slice(0,2).map(e=>[e.actor,e.kind].filter(Boolean).join(' ')).join(' · ')
   return {index,frame,tags:[...tags],brief,search:normalize([frame.title,frame.label,...tags,...fields].join(' '))}
 })
}

/** Search by tokens or an exact model tick. Input is literal, never compiled as an expression. */
export function findStops(items:Stop[],query:string,after=-1,tag?:string){
 const raw=normalize(query)
 const ordinal=/^(第一次|首次|首个|最后一次|末次)\s*(.+)$/.exec(raw)
 const q=ordinal?ordinal[2]:raw
 const tick=/^@\s*(\d+(?:\.\d+)?)$/.exec(q)
 const stage=/^(i\d+)\s*[.· ]\s*(fi|id|ex|ma|wb)$/.exec(q)
 const terms=q.split(/\s+/).filter(Boolean)
 const named=q!==''&&!tag&&items.some(s=>s.tags.some(t=>normalize(t)===q))
 const result=items.filter(s=>{
   if(s.index<=after||tag&&!s.tags.includes(tag))return false
   if(tag)return true
   if(tick)return s.frame.tick===Number(tick[1])
   if(stage)return s.frame.events?.some(e=>e.actor?.toLowerCase()===stage[1]&&e.kind.slice(0,2).toLowerCase()===stage[2])??false
   if(named)return s.tags.some(t=>normalize(t)===q)
   if(/^(?:写\s*(?:0x[0-9a-f]+|r\d+)|r\d+\s*变化)$/.test(q)){
     return s.tags.some(h=>normalize(h).replace(/\s/g,'')===q.replace(/\s/g,''))
   }
   return terms.every(t=>{
     // R3 must not also select R30. Address comparisons ignore padding and accept 108H.
     if(/^(?:[rid]\d+|0x[0-9a-f]+)$/.test(t)){
       const parts=s.search.match(/[a-z0-9]+/g)
       return !!parts?.includes(t)
     }
     return s.search.includes(t)
   })
 })
 if(tag||!ordinal)return result
 return ordinal[1].startsWith('末')||ordinal[1].startsWith('最后')?result.slice(-1):result.slice(0,1)
}

export function commitIndex(frames:Frame[],cursor:number,direction:-1|1){
 for(let i=cursor+direction;i>=0&&i<frames.length;i+=direction){
   if(frames[i].tags?.includes('指令提交'))return i
 }
 return -1
}
