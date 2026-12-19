import type {BoardProps,Params} from '../core/types'
import {num,pseudo} from './tools'
import {courseFormat} from './teachingFloat'
import {format,modes} from './float'

/** Represent tiny half-steps within the accepted binary exponent domain. */
function literal(n:bigint,e:number,neg:boolean){
 let mant=String(n)
 if(e < -32832){
   const places=-32832-e,digits=String(n*5n**BigInt(places)).padStart(places+1,'0')
   mant=digits.slice(0,-places)+'.'+digits.slice(-places)
   e=-32832
 }
 return (neg?'-':'')+mant+'*2^'+e
}
export function boundaryCases(p:Params,negative=false){
 const ieee=p.size==='course'?undefined:format(p.size)
 const c=ieee?undefined:courseFormat(p)
 const f=c?.f??ieee!.fBits,even=c?c.limit+(c.limit&1n):ieee!.hidden
 const anchor=c?Math.max(c.min+1,Math.min(c.max-1,0))*c.k:0
 const near=c?c.limit+BigInt(negative&&c.signed):1n
 const far=c?c.full-1n+BigInt(negative&&c.signed):2n*ieee!.hidden-1n
 const small=c?c.min*c.k:ieee!.minE,large=c?c.max*c.k:ieee!.maxE
 const row=(key:string,label:string,n:bigint,e:number,note:string)=>({key,label,n,e,note,value:literal(n,e,negative)})
 return [
   row('below','¼ ULP',4n*even+1n,anchor-f-2,'把保留末位后的第 2 位设为 1，观察不同的舍入方向。'),
   row('even','½ ULP · 偶末位',2n*even+1n,anchor-f-1,'平分点，原保留末位为偶。'),
   row('above','¾ ULP',4n*even+3n,anchor-f-2,'跨过平分点，比较朝零和最近偶。'),
   row('odd','½ ULP · 奇末位',2n*even+3n,anchor-f-1,'平分点，原保留末位为奇。'),
   row('tiny',c?'最小幅值的一半':'最小非正规的一半',near,small-f-1,c?'课内下溢归零，无非正规过渡区。':'在有符号零和最小非正规数之间。'),
   row('normal',c?'最小规格化幅值':'非正规与正规中点',c?near:2n*ieee!.hidden-1n,small-f-Number(!c),c?'核对该符号一侧离零最近的规格化位型。':'末位为奇的最大非正规数与最小正规数的中点。'),
   row('max','最大有限幅值',far,large-f,'本符号一侧绝对值最大的有限规格化数。'),
   row('overflow',c?'超过阶码上界':'上溢平分点',c?c.full+BigInt(negative&&c.signed?c.base:0):2n*far+1n,large-f-Number(!c),c?'比较有效阶宽与扩展位，超界时拒绝写入。':'最大有限幅值再加本阶半个 ULP，观察进位后阶码与方向。')
 ]
}
export function boundaryVariant(p:Params):Params{
 const next=pseudo(num(p.seed,'种子',0,0xffffffff))
 const rows=boundaryCases(p,!!(next()>>>31)),i=next()>>>29
 const item=rows[i].value===p.value?rows[(i+1)%rows.length]:rows[i]
 return {value:item.value,mode:'value',seed:String(next())}
}
type Facts={lsb:number;g:number;r:number;s:number;incr:boolean;overflow:boolean;underflow:boolean}
export function BoundaryPicker({b,facts}:{b:BoardProps;facts?:Facts}){
 const p=b.params,hide=b.manual&&!b.revealed
 const negative=/^[−-]/.test(p.value.trim())
 const rows=boundaryCases(p,negative),matched=rows.find(x=>x.value===p.value&&p.mode==='value')
 const choose=(value:string)=>{if(value)b.patch({mode:'value',value},0)}
 return <div className="float-boundaries">
  <div className="hw-row">
    <div className="hw-tools"><small>输入</small><code>{p.value}</code>
      {matched&&<button onClick={()=>choose(negative?p.value.slice(1):'-'+p.value)}>切换符号</button>}
    </div>
    <label>边界题　<select aria-label="舍入边界试验" value={matched?.value??''} onChange={e=>choose(e.target.value)}>
      <option value="" disabled>按当前精度构造</option>
      {rows.map(x=><option key={x.key} value={x.value}>{x.label}</option>)}
    </select></label>
  </div>
  {facts&&<div className="hw-row">
    <div className="hw-tools">{modes.map(([key,name])=><button key={key} aria-pressed={p.round===key} onClick={()=>b.patch({round:key},b.cursor)}>{name}</button>)}</div>
    {!hide&&<code>LSB {facts.lsb}　G {facts.g} R {facts.r} S {facts.s}　{facts.incr?'幅值进 1':'幅值不进位'}</code>}
  </div>}
  {!hide&&(matched||facts?.overflow||facts?.underflow)&&<p>{matched?.note} {facts?.overflow?'发生上溢。':facts?.underflow?'发生下溢。':''}</p>}
 </div>
}
