import type {BoardProps} from '../core/types'
import {bin,num,one,metric,numQ,seq,trace,type Params} from './tools'
import {bitQuestion} from './rational'
import {BitRow,Values,Practice} from './BitBoard'

export const reflect=(x:number)=>x^(x>>1)
export function unreflect(g:number){
 let result=0
 for(let m=g;m;m>>>=1)result^=m
 return result
}
export function reflectedProbe(p:Params){
 const width=num(p.grayWidth,'反射格雷位宽',1,16),size=2**width
 const x=num(p.grayValue,'二进制序号',0,size-1)
 const point=(i:number)=>{
   const g=reflect(i),next=(i+1)%size,delta=g^reflect(next)
   const changed=31-Math.clz32(delta),distance=bin(delta,width).replaceAll('0','').length
   return {i,g,changed,next,distance}
 }
 const current=point(x),next=point(current.next)
 const base=x&~15
 const rows=seq(Math.min(size,16),i=>point(i+base))
 return {width,size,current,next,base,rows}
}
export function reflectedTrace(p:Params){
 const r=reflectedProbe(p),{width:w,current:a,next:b}=r
 const rule='最高位照抄，其余位等于本位和相邻高位的异或。'
 const reverse='从高到低做前缀异或，xᵢ = xᵢ₊₁ ⊕ gᵢ。'
 const hamming='数两个码字逐位异或后的 1。最后一个序号的后继按环回到 0。'
 return trace('5A',[
    one('二进制转反射格雷','x ⊕ (x >> 1) = '+bin(a.g,w),rule,[],
      [metric('序号',a.i),metric('右移一位',bin(a.i>>1,w)),metric('反射格雷',bin(a.g,w))],
      bitQuestion('写出 '+bin(a.i,w)+' 的 '+w+' 位反射格雷码。',bin(a.g,w),rule,'对齐右移一位的副本做异或。'),
      {state:{binary:bin(a.i,w),gray:bin(a.g,w)}}),
    one('相邻码字逆变换','从 '+bin(b.g,w)+' 解出 '+bin(unreflect(b.g),w)+'。',reverse,[],
      [metric('相邻格雷码',bin(b.g,w)),metric('二进制',bin(b.i,w)),metric('序号',b.i)],
      bitQuestion('把格雷码 '+bin(b.g,w)+' 还原为 '+w+' 位二进制。',bin(b.i,w),reverse,'每一位取从最高位到该位的累积异或。'),
      {parents:[0],state:{gray:bin(b.g,w),binary:bin(b.i,w)}}),
    one('相邻与环回','只翻转了 b'+a.changed+'。',hamming,[],
      [metric('序号',a.i+' → '+b.i),metric('异或',bin(a.g^b.g,w)),metric('汉明距离',a.distance)],
      numQ('格雷码 '+bin(a.g,w)+' 和 '+bin(b.g,w)+' 的汉明距离是多少？',a.distance,hamming),
      {parents:[0,1],state:{xor:bin(a.g^b.g,w)}})
 ],{data:r})
}
export function GrayBoard(b:BoardProps){
 const r=b.run.data as ReturnType<typeof reflectedProbe>,{current:a,next:c,width:w}=r
 const set=(v:number)=>b.patch({grayValue:String(v)},b.cursor)
 const hide=b.manual&&!b.revealed,inverse=b.cursor===1
 const value=inverse?c:a
 const edit=(v:number)=>set(inverse?(v+r.size-1)%r.size:v)
 const pair=(g:number)=>bin(g,w)
 const normal=(i:number)=>'x'+i+' ⊕ '+(i+1===w?'0':'x'+(i+1))+' = '+((value.g>>i)&1)+'。点该位可逆推二进制。'
 const prefix=(i:number)=>'g'+(w-1)+'…g'+i+' 逐位异或 = '+((value.i>>i)&1)
 return <div className="hw arithmetic">
   <div className="hw-row"><strong>二进制反射格雷 · {w} 位</strong><div className="hw-tools">
    <button onClick={()=>set((a.i+r.size-1)%r.size)}>前一码</button><button onClick={()=>set(c.i)}>后一码</button>
    <button onClick={()=>set(r.size-1)}>末码环回</button>
    <button onClick={()=>b.patch({mode:'digit',digit:String(a.i%10)},0)}>看个位的十进制表</button>
   </div></div>
   {b.cursor<2?<div>
    <BitRow label="x" value={pair(value.i)} hide={hide&&inverse} edit={k=>edit(value.i^(1<<k))} source={hide?undefined:prefix}/>
    {!inverse&&<BitRow label="x >> 1" value={pair(value.i>>1)} extension={1} note="高端补 0，与原位串对齐。"/>}
    <BitRow label="g" value={pair(value.g)} hide={hide&&!inverse} edit={k=>edit(unreflect(value.g^(1<<k)))} source={hide?undefined:normal}/>
   </div>:<div>
     <BitRow label="g₀" value={pair(a.g)}/>
     <BitRow label="g₁" value={pair(c.g)} old={hide?undefined:pair(a.g)}/>
     <BitRow label="异或" value={pair(a.g^c.g)} hide={hide} mark={[a.changed]}/>
   </div>}
   <div className="ar-clue">{hide?b.frame.rule:b.frame.reason+' '+b.frame.rule}</div>
   <Practice b={b}/>
   {!hide&&<><div className="hw-row"><strong>反射序列 · {r.base}…{r.base+r.rows.length-1} / {r.size} 个</strong>
    {r.size>16&&<div className="hw-tools"><button disabled={!r.base} onClick={()=>set(r.base-16)}>上 16 个</button>
      <button disabled={r.base+16>=r.size} onClick={()=>set(r.base+16)}>下 16 个</button></div>}</div>
    <div className="gray-grid">{r.rows.map(row=><button key={row.i} data-gray={row.i} title={'至 '+row.next+' 翻转 b'+row.changed}
      aria-pressed={a.i===row.i} onClick={()=>set(row.i)}>
      <small>{row.i}</small><code>{pair(row.i)}</code><code>{[...pair(row.g)].map((v,j)=><span className={w-j-1===row.changed?'gray-delta':''} key={j}>{v}</span>)}</code>
    </button>)}</div>
    <p>每格从上到下是序号、二进制和反射格雷。金色标出到后继要翻转的位。这里覆盖全部 {r.size} 个位型，课内两种数字格雷只取规定的十个码字。</p></>}
    <Values truth={inverse?'g = '+pair(value.g):'x = '+a.i} machine={inverse?'x = '+pair(value.i):'g = '+pair(a.g)} conceal={hide} note="最高位在左。点 x 或 g 的某一位，另一行同步重新计算。"/>
 </div>
}
