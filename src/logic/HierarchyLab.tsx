import {hardware,trace,opt,input,toggle,preset,metric,question,numQ,yes,one,fmt,num,real,power,seq,pseudo,hex,check,numbers,split,bin,carry,type Params} from './tools'
import type {BoardProps} from '../core/types'

export const hierarchyDefaults={style:'loop',count:'32',span:'128',start:'0',stride:'8',loop:'6',seed:'25',inclusive:'1',writeEvery:'0',power:'0',cache:'8',page:'32',frames:'2',line:'8',cost:'1 4 50 5000',refs:''}
interface LevelStep{
 addr:number;write:boolean;origin:string;path:string[];value:number;reuse:number;distance:number;time:number;total:number;recent:number;near:number
 registers:number[];cache:[number,number[]][];ram:[number,number[]][];disk:[number,number][];heat:number[];off:boolean;hits:number
}
export function hierarchy(p:Params){
 const count=num(p.count,'流长',1,512),span=power(num(p.span,'地址空间 B',16,4096)),start=num(p.start,'首地址',0,span-1)
 const stride=num(p.stride,'步长',0,1e5),loop=num(p.loop,'循环范围',1,span),cacheSize=num(p.cache,'Cache 行数',1,32),line=power(num(p.line,'行长',1,64))
 const page=power(num(p.page,'页长',1,256)),pageCount=num(p.frames,'驻留页数',1,32)
 check(page>=line&&page<=span&&pageCount*page<=span&&cacheSize*line<=span,'要求行长 ≤ 页长 ≤ 地址空间，Cache 和驻留页的字节数均不可超过地址空间。')
 const costs=split(p.cost).map((v,i)=>real(v,'第 '+(i+1)+' 级访问时间 ns',0,1e8))
 check(costs.length===4,'请依次填写寄存器、Cache、内存与辅存的四个时间。')
 const rand=pseudo(num(p.seed,'种子',0,0xffffffff)),writeEvery=num(p.writeEvery,'每几次写入',0,512)
 const raw=p.style==='custom'?split(p.refs):[]
 check(p.style!=='custom'||raw.length>0&&raw.length<=512,'自拟访问需要 1…512 个字节地址。')
 const stream=raw.length?raw.map((s,i)=>{
   const m=/^([RW])?((?:0x)?[\da-f]+H?)(?:=(\w+))?$/i.exec(s)
   check(m,'访问 '+(i+1)+' 请写成 R0x10 或 W0x10=8。')
   const write=m[1]?.toUpperCase()==='W'
   check(write||!m[3],'读请求不能指定写入值。')
   return {addr:num(m[2],'地址',0,span-1),write,value:num(m[3]??'0','字节值',0,255)}
 }):seq(count,i=>({addr:(start+(p.style==='seq'?i:p.style==='loop'?i%loop:p.style==='stride'?i*stride:Math.floor(rand()/2**32*span)))%span,write:writeEvery>0&&(i+1)%writeEvery===0,value:(i+97)%256}))
 const disk=new Map<number,number>(),ram=new Map<number,number[]>(),cache=new Map<number,number[]>()
 const last=new Map<number,number>(),heat=seq(span,()=>0)
 let reg=-1,rv=0,total=0,recent=0,near=0,hits=0
 const store=(m:Map<number,number[]>,key:number,data:number[])=>{m.delete(key);m.set(key,data)}
 const states:LevelStep[]=[]
 function save(addr:number,write:boolean,origin:string,value:number,path:string[],time:number,reuse:number,distance:number,off=false){
    states.push({addr,write,origin,value,path,time,reuse,distance,total,near,recent,hits,off,registers:reg<0?[]:[reg,rv],cache:[...cache],ram:[...ram],disk:[...disk],heat:heat.slice()})
 }
 stream.forEach(({addr,write,value},i)=>{
   const base=addr-addr%line,frame=addr-addr%page,previous=last.get(addr),reuse=previous==null?-1:i-previous
   const distance=previous==null?-1:new Set(stream.slice(previous+1,i).map(x=>x.addr)).size
   const path:string[]=[]
   const hit=reg===addr&&!write,willRead=cache.has(base)
   if(reuse>0&&reuse<=8)recent++
   if(i>0&&Math.abs(stream[i-1].addr-addr)<line&&stream[i-1].addr!==addr)near++
   last.set(addr,i);heat[addr]++
   let origin='寄存器',time=costs[0]
   if(!hit){
     time+=costs[1];origin='Cache'
     if(!willRead||write){
       time+=costs[2];origin='主存'
       if(!ram.has(frame)){
         time+=costs[3];origin='辅存'
         if(ram.size===pageCount){
           const [old,values]=[...ram][0]
           ram.delete(old)
           let changed=false
           for(const [j,x] of values.entries())if(x!==(disk.get(old+j)??(old+j)%256)){disk.set(old+j,x);changed=true}
           if(changed){time+=costs[3];path.push('脏页写回 '+hex(old))}
           if(p.inclusive==='1')for(const a of cache.keys())if(a>=old&&a<old+page){cache.delete(a);path.push('失效 '+hex(a))}
           path.push('换出页 '+hex(old))
         }
         ram.set(frame,seq(page,j=>disk.get(frame+j)??(frame+j)%256))
         path.push('从辅存调入页 '+hex(frame))
       }
       const pg=ram.get(frame)!.slice()
       if(write){pg[addr-frame]=value;path.push('写直达主存 '+hex(value))}
       store(ram,frame,pg)
       const data=pg.slice(base-frame,base-frame+line)
       if(!cache.has(base)&&cache.size===cacheSize){
         const old=[...cache.keys()][0]
         cache.delete(old);path.push('替换行 '+hex(old))
       }
       store(cache,base,data)
       path.push('本行 '+hex(base)+'…'+hex(base+line-1))
     }else {hits++;store(cache,base,cache.get(base)!);path.push('行命中 '+hex(base))}
     reg=addr;rv=cache.get(base)![addr-base]
   }else path.push('寄存器复用')
   total+=time
   save(addr,write,origin,rv,path,time,reuse,distance)
 })
 if(p.power==='1'){
   const addr=reg
   reg=-1;cache.clear();ram.clear()
   save(addr,false,'断电',disk.get(addr)??addr%256,['未写回的主存内容消失，保留辅存。'],0,-1,-1,true)
 }
 return {stream,states,span,line,page,cacheSize,pageCount,costs}
}
type Hierarchy=ReturnType<typeof hierarchy>
const layers=['寄存器','Cache','主存','辅存']
function HierarchyBoard({frame,run,params:p,cursor,manual,revealed,select,focus,patch}:BoardProps){
 const model=run.data as Hierarchy,hide=manual&&!revealed,s=frame.data as LevelStep
 const [pin,layer]=focus.split('|')
 const a=pin.startsWith('mem:')?Math.max(0,Math.min(model.span-1,Number(pin.slice(4))||0)):s.addr
 const view=hide?model.states[cursor-1]:s
 const cache=view?.cache.find(([q])=>q===a-a%model.line)?.[1],mem=view?.ram.find(([q])=>q===a-a%model.page)?.[1]
 const h=view?.heat??seq(model.span,()=>0),max=Math.max(...h,1),offset=Math.floor(a/128)*128
 const values=[view?.registers[0]===a?view.registers[1]:undefined,cache?.[a%model.line],mem?.[a%model.page],new Map(view?.disk).get(a)??a%256]
 const latest=values.find(x=>x!=null)
 const expand=layer?Number(layer):-1
 const focusAt=(x:number)=>select('mem:'+x+(expand>=0?'|'+expand:''))
 const blocks=[view?.registers.length?[[view.registers[0],[view.registers[1]]] as [number,number[]]]:[],view?.cache??[],view?.ram??[],[[a-a%model.page,seq(model.page,j=>new Map(view?.disk).get(a-a%model.page+j)??(a-a%model.page+j)%256)] as [number,number[]]]]
 const term=[1,model.line,model.page,model.page]
 function nest(i:number):React.ReactNode{
   const v=values[i]
   return <div className={'hier-lvl '+(i<2?'fast':'slow')} key={i}>
     <button onClick={()=>select(pin+(expand===i?'':'|'+i))} aria-pressed={!hide&&layers[i]===s.origin}>
      <b>{layers[i]}</b><small>{term[i]} B</small><code>{v==null?'—':hex(v)}</code><small>{v==null?'无副本':v===latest?'一致':'旧值'}</small><code>{model.costs[i]} ns</code>
     </button>
     {i>0&&nest(i-1)}
   </div>
 }
 return <div className="hw">
   <div className="hw-row"><strong>{s.write?'写':'读'} {hex(s.addr)}　·　探测 {hex(a)}</strong><div className="hw-tools">
     <button onClick={()=>select('')}>跟随访问</button><button aria-pressed={p.inclusive==='1'} onClick={()=>patch({inclusive:p.inclusive==='1'?'0':'1'})}>包容</button>
     <button aria-pressed={p.power==='1'} onClick={()=>patch({power:p.power==='1'?'0':'1'},model.stream.length)}>断电</button>
   </div></div>
   <div className="hier-split">
     <div>{nest(3)}</div>
     <div><div className="hw-row"><strong>访问热度　{hex(offset)} 起</strong><small>峰值 {Math.max(...h)}</small></div>
       <div className="heat-cells">{h.slice(offset,offset+128).map((v,j)=><button key={j} aria-label={hex(offset+j)+' · '+v+' 次'} title={hex(offset+j)+' · '+v+' 次'} style={{background:'rgba(99,166,230,'+(.08+.68*v/max)+')'}} aria-pressed={a===offset+j} onClick={()=>focusAt(offset+j)}>{v||'·'}</button>)}</div>
       <div className="hw-row"><small>近 8 步再用 {view?.recent??0} 次　邻近字节 {view?.near??0} 次</small>{model.span>128&&<div className="hw-tools"><button onClick={()=>focusAt(Math.max(0,offset-128))}>←</button><button onClick={()=>focusAt(Math.min(model.span-1,offset+128))}>→</button></div>}</div>
     </div>
   </div>
   {expand>=0&&expand<=3?<div className="hw-tools"><strong>{layers[expand]}　低地址在左</strong>{blocks[expand].length?blocks[expand].map(([base,nums])=><div key={base} className="hw-tools"><code>{hex(base)}</code>{nums.map((v,j)=><button key={j} aria-pressed={a===base+j} onClick={()=>focusAt(base+j)}>{hex(v).slice(2)}</button>)}</div>):'空'}</div>:<p>点一层展开该层内容。Cache 和主存间换行以节省时间，主存和辅存间换页以扩充可用容量。包容开关决定换出页时是否清掉关联行。</p>}
   {!hide&&<div className="wr-report">{s.path.join(' → ')}　·　{fmt(s.time)} ns</div>}
   <p>RAM / ROM 对照读写属性。SAM 顺序、DAM 直接、RAM 随机描述定位方式。CAM 按内容比较。辅存初值为地址低字节。</p>
 </div>
}
export const hierarchyLab=hardware({
 id:'3A',unit:'次',cursor:7,defaults:hierarchyDefaults,Board:HierarchyBoard,model:'多级副本、LRU 和写直达',topics:['时间与空间局部性','重用距离','包容性','断电','存储分类'],
 fields:[opt('style','地址流',[['seq','顺序'],['loop','短循环'],['stride','跨步'],['random','随机'],['custom','自拟']]),input('count','访问次数'),input('refs','自拟读写','如 R0x10 W0x20=9 R0x20'),input('start','首地址'),input('span','地址空间 B'),input('stride','步长 B'),input('loop','循环长度 B'),input('seed','确定种子'),input('writeEvery','每几次改写 · 0 仅读'),input('line','行大小 B'),input('cache','行数'),input('page','页大小 B'),input('frames','驻留页数'),input('cost','各层时间 ns'),toggle('inclusive','包容性'),toggle('power','末步断电')],
 presets:[preset('顺序扫',{style:'seq'}),preset('跳行访问',{style:'stride',stride:'32'}),preset('固定随机种子',{style:'random'}),preset('非包容保留行',{style:'custom',refs:'0 32 64 0',inclusive:'0'},3),preset('断电丢失未回写值',{style:'custom',refs:'W0=0xAA R0',power:'1'},2)],
 assumptions:['寄存器保存最近一字节，缓存全相联，Cache 和内存采用 LRU。写操作更新缓存和主存，脏页仅换出时回写。时间取顺次查找的演示预算。重用距离为间隔内的不同字节数。'],
 solve:p=>{
  const r=hierarchy(p)
  const transfers=[carry('3I','取地址流拆解映射',{refs:r.stream.map(s=>(s.write?'W':'R')+hex(s.addr)+(s.write?'='+s.value:'')).join(' '),line:p.line,capacity:String(r.line*2**Math.floor(Math.log2(r.cacheSize))),ways:String(2**Math.floor(Math.log2(r.cacheSize))),addressBits:'16',initial:seq(r.span,i=>hex(i)+'='+(i%256)).join(' ')},'按原始请求传递，独立 Cache 不经过寄存器。若行数非二次幂，向下取最接近的二次幂。')]
  return trace('3A',r.states.map((s,i)=>one(s.origin+' · '+hex(s.addr),s.path.join('。'),'同址在近 8 步内再次出现，计为近期复用。相邻两次地址差非零且小于行长计为邻近访问。',[ ],[metric('当前值',hex(s.value)),metric('本次耗时',fmt(s.time),'ns'),metric('重用间隔',s.reuse===-1?'首次':s.reuse),metric('重用距离',s.distance<0?'—':s.distance)],s.off?numQ('断电后辅存保留的字节是多少？',s.value,'只保留发生过回写的值。'):question('本次最深要访问哪一级？',s.origin,'从上一次保留的副本往下找。',s.path.join('。'),layers),{label:s.origin,data:s,state:{addr:s.addr,reg:s.registers,cache:s.cache.map(x=>x[0]),ram:s.ram.map(x=>x[0]),origin:s.origin,total:s.total,off:s.off},parents:[i-1]})),{data:r,transfers})
 }
})
