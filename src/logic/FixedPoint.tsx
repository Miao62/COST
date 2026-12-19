import type {BoardProps} from '../core/types'
import {hardware,trace,opt,input,toggle,preset,metric,question,numQ,yes,one,fmt,num,real,seq,hex,check,big,bin,carry,pseudo,type Params} from './tools'
import {BitRow,Practice,Values} from './BitBoard'
import {rawValue,rat,sub,decimal,pretty,fraction,readRatio,binaryScale,mag,pow2,ratioQuestion,bitQuestion,type Ratio} from './rational'
export const fixedDefaults={code:'twos',width:'8',frac:'0',mode:'bits',raw:'0x80',value:'-128',bias:'auto',method:'mod',symbols:'1',other:'1',round:'truncate',seed:'71'}
const names:[string,string][]=[['unsigned','无符号'],['sign','原码'],['ones','反码'],['twos','补码'],['offset','移码']]
const methods:[string,string][]=[['mod','按模'],['invert','取反加一'],['low','最低 1 左翻']]
export function fixedRange(width:number,code:string,bias=pow2(width-1)){
 const half=pow2(width-1),all=2n*half
 const min=code==='twos'?-half:code==='unsigned'?0n:code==='offset'?-bias:1n-half
 const max=code==='unsigned'?all-1n:code==='offset'?all-1n-bias:half-1n
 return {min,max,half,all}
}
export function decodeFixed(raw:bigint,width:number,code:string,bias=pow2(width-1)){
 const {half,all}=fixedRange(width,code,bias)
 check(raw>=0n&&raw<all,'位串超出位宽。')
 const negative=raw>=half
 const val=code==='offset'?raw-bias:!negative||code==='unsigned'?raw:code==='sign'?half-raw:code==='ones'?raw-all+1n:raw-all
 return {val,negativeZero:val===0n&&negative&&(code==='sign'||code==='ones')}
}
export function encodeFixed(v:bigint,width:number,code:string,bias=pow2(width-1),negZero=false){
 const {half,all,min,max}=fixedRange(width,code,bias)
 const neg=v<0n||v===0n&&negZero
 const output=code==='offset'?v+bias:!neg?v:code==='sign'?half-v:code==='ones'?all-1n+v:v
 return {raw:BigInt.asUintN(width,output),overflow:v<min||v>max}
}
export function fixedAnalysis(p:Params){
 const width=num(p.width,'总位数',2,64),f=num(p.frac,'低位小数',0,width-1)
 const bias=p.bias==='auto'?pow2(width-1):big(p.bias,'移码偏置')
 check(bias>=0n&&bias<pow2(width),'偏置应在 0…2^w−1 之间。')
 const {min,max,half,all}=fixedRange(width,p.code,bias)
 const decode=p.mode==='bits',typed=decode?rat(0):readRatio(p.value)
 const units=binaryScale(typed,f)
 const negativeZero=typed.n<0n||/^[−-]/.test(p.value.trim())&&!typed.n
 const truncated=units.n/units.d,tail=mag(units.n%units.d)
 const up=p.round==='nearest'&&(2n*tail>units.d||2n*tail===units.d&&!!(truncated&1n))
 const rounded=truncated+(up?units.n<0n?-1n:1n:0n)
 const encoded=encodeFixed(rounded,width,p.code,bias,negativeZero)
 const raw=decode?big(p.raw,'原始位串'):encoded.raw,overflow=!decode&&encoded.overflow
 const v=decodeFixed(raw,width,p.code,bias),unit=rawValue(v.val,f),truth=decode?unit:typed
 const negative=encodeFixed(-v.val,width,p.code,bias,!v.negativeZero&&v.val===0n)
 const material=(u:bigint,neg=false)=>neg&&u===0n?'−0':pretty(rawValue(u,f))
 const display=material(v.val,v.negativeZero)
 const represented=overflow?'超出范围':display
 const mod=(big(p.other,'反码加数'))
 check(mod>-half&&mod<half,'反码加数使用整数单位，范围 ±(2^(w−1)−1)。')
 const yc=encodeFixed(mod,width,'ones').raw
 const sum=raw+yc,carry=sum>=all?1n:0n
 const circulated=BigInt.asUintN(width,sum)+carry
 const extra=Number(p.symbols)-1,signExt=p.code==='unsigned'||p.code==='offset'?'0'.repeat(extra):bin(raw,width)[0].repeat(extra)
 const word=signExt+bin(raw,width)
 const scaled=decode?v.val:rounded,nearest=rawValue(scaled,f),error=overflow?undefined:sub(unit,truth)
 const absBits=bin(mag(v.val),width),lastOne=absBits.lastIndexOf('1')
 const invert=bin(~mag(v.val),width)
 const flipped=[...absBits].map((c,i)=>i<lastOne?c==='1'?'0':'1':c).join('')
 const steps=p.method==='mod'?[`μ = 2^${width} = ${all}`,`(−${mag(v.val)}) mod μ`,bin(-mag(v.val),width)]:p.method==='invert'?[absBits,invert+' + 1',bin(-mag(v.val),width)]:[absBits,'最低 1 的右侧与自身不动',flipped]
 return {width,f,bias,min,max,half,all,unit,truth,raw,overflow,encoded,negative,v,display,represented,material,word,scaled,error,nearest,other:mod,yc,carry,circulated,steps,extra,negativeZero}
}
type F=ReturnType<typeof fixedAnalysis>
export function lowBitsProblem(r:F){
 return {mode:'bits',raw:hex(r.raw,Math.ceil(r.width/4)),value:r.v.negativeZero?'-0':fraction(r.unit)}
}
function FixedBoard(b:BoardProps){
 const p=b.params,r=b.run.data as F,hide=b.manual&&!b.revealed
 const valueText=p.mode==='value'?p.value:r.v.negativeZero?'-0':fraction(r.truth)
 const keep=(code:string,mode:string)=>b.patch({mode,code,raw:hex(r.raw),value:valueText},0)
 const x=(z:bigint)=>25+550*Number((z-r.min)*1000000n/(r.max-r.min))/1e6
 const tickCount=Math.min(32,Number(r.all)),zero=x(0n)
 const point=r.overflow?r.scaled<r.min?25:575:x(r.v.val)
 const variant=()=>{const next=pseudo(Number(p.seed)),v=(BigInt(next())<<32n)|BigInt(next());b.patch({mode:'bits',raw:hex(BigInt.asUintN(r.width,v)),seed:String(next())},0)}
 const narrow=r.width>2&&r.f<r.width-1&&(p.mode==='value'||r.raw<r.half)&&(p.bias==='auto'||r.bias<r.half)&&mag(r.other)<r.half/2n
 const shorten=(s:string)=>s.length<=17?s:s.slice(0,8)+'…'+s.slice(-5)
 const rawView=!hide&&r.overflow
 return <div className="hw arithmetic">
  <div className="hw-row"><strong>Q　w = {r.width}　f = {r.f}</strong><div className="hw-tools"><button disabled={r.overflow||hide&&p.mode==='value'} aria-pressed={p.mode==='bits'} onClick={()=>keep(p.code,'bits')}>保留位串</button><button aria-pressed={p.mode==='value'} onClick={()=>keep(p.code,'value')}>保留真值</button><button onClick={variant}>同位宽换题</button></div></div>
  <div className="hw-row"><div className="hw-tools">
   <button disabled={!narrow} title="当前位型、偏置、小数位和反码加数均需适配新位宽" onClick={()=>b.patch({width:String(r.width-1)},0)}>w − 1</button>
   <button disabled={r.width===64} onClick={()=>b.patch({width:String(r.width+1)},0)}>w + 1</button>
   <button disabled={r.f===0} onClick={()=>b.patch({frac:String(r.f-1)},0)}>f − 1</button>
   <button disabled={r.f===r.width-1} onClick={()=>b.patch({frac:String(r.f+1)},0)}>f + 1</button>
   <button aria-pressed={r.extra===1} onClick={()=>b.patch({symbols:r.extra?'1':'2'},b.cursor)}>双符号扩展</button>
  </div><small>{p.mode==='value'?'输入真值 '+p.value:'输入位型 '+p.raw}</small></div>
  <BitRow label={rawView?'试算低位':'机器码'} value={rawView?bin(r.raw,r.width):r.word} extension={rawView?0:r.extra} point={r.f} hide={hide&&p.mode==='value'} edit={r.overflow?undefined:k=>{if(k<r.width)b.patch({mode:'bits',raw:hex(r.raw^pow2(k))})}} source={k=>r.overflow?'仅用于观察低位，不写入。':k>=r.width?'额外符号位，不改变数据宽度。':k===r.width-1?'当前解释的最高位。':'切换该位，保持格式不变。'}/>
  {rawView&&<div className="hw-row"><button onClick={()=>b.patch(lowBitsProblem(r),0)}>把低 {r.width} 位另作新题</button><small>新题从位串重新解码，原题保留在撤销历史中。</small></div>}
  <div className="fp-choices">{names.map(([key,label])=>{
    const v=decodeFixed(r.raw,r.width,key,r.bias),encoded=encodeFixed(r.scaled,r.width,key,r.bias,r.negativeZero)
    return <button key={key} aria-pressed={p.code===key} onClick={()=>keep(key,p.mode)}>{label}<code>{hide?'?':p.mode==='bits'?r.material(v.val,v.negativeZero):encoded.overflow?'越界':hex(encoded.raw,Math.ceil(r.width/4))}</code></button>
  })}</div>
  <svg viewBox="0 0 600 78" width="100%" role="img" aria-label="定点数轴" className="numberline">
    <path d="M25 41H575M25 34V48M575 34V48" stroke="#7298bd"/>
    {seq(tickCount,j=>{
      const z=r.min+BigInt(j)*(r.max-r.min)/BigInt(tickCount-1)
      return <circle key={j} cx={x(z)} cy="41" r="2.5" fill="#738ca7" onClick={()=>b.patch({mode:'value',value:fraction(rawValue(z,r.f))})}><title>{r.material(z)}</title></circle>
    })}
    <path d={`M${zero} 32V50`} stroke="#95c8f7"/>
    {!hide&&<><circle cx={point} cy={41} r={5.5} fill={r.overflow?'#ff9183':'#edc483'}/><text x={Math.max(95,Math.min(505,point))} y={22} textAnchor="middle" fill="#edc483"><title>{r.represented}</title>{shorten(r.represented)}</text></>}
    <g fill="#9ab5ce" fontSize={11} fontFamily="var(--mono)"><text x={25} y="65"><title>{r.material(r.min)}</title>{shorten(r.material(r.min))}</text><text x={575} y="65" textAnchor="end"><title>{r.material(r.max)}</title>{shorten(r.material(r.max))}</text><text x="300" y="65" textAnchor="middle">{p.code==='ones'||p.code==='sign'?'+0 / −0　':''}Δ = {r.f?'2^−'+r.f:'1'}</text></g>
  </svg>
  <div className="hw-row"><div className="hw-tools">{p.code==='ones'?<small>反码加数 {String(r.other)} 个最低单位 · {bin(r.yc,r.width)}</small>:methods.map(([k,label])=><button disabled={r.overflow||hide&&p.mode==='value'} aria-pressed={p.method===k} key={k} onClick={()=>b.patch({method:k},1)}>{label}</button>)}</div>
   <button disabled={r.overflow||hide} onClick={()=>b.patch({mode:'value',value:r.v.val===0n&&!r.v.negativeZero?'-0':fraction(rawValue(-r.v.val,r.f))},0)}>对当前机器数取反值</button></div>
  {!hide&&<div className="ar-clue">{r.overflow?'量化到 '+r.scaled+' 个最低单位，超出 ['+r.min+', '+r.max+']。拒绝写入。编码算式的低 '+r.width+' 位另解为 '+r.display+'，仅供观察。':b.cursor===2?r.negative.overflow?'相反数超出可写范围。':'相反数机器码 '+bin(r.negative.raw,r.width):p.code==='ones'?'循环进位　'+bin(r.raw,r.width)+' + '+bin(r.yc,r.width)+'　→　高位 '+r.carry+' 回卷到最低位　→　'+bin(r.circulated,r.width):'构造 −|X| 的补码　'+r.steps.join(' → ')}</div>}
  <Practice b={b}/>
  <Values truth={r.v.negativeZero&&!r.truth.n?'−0':pretty(r.truth)} machine={r.represented+(r.overflow?'':' · '+hex(r.raw,Math.ceil(r.width/4)))} conceal={hide} note={(r.error?'量化误差 '+fraction(r.error):'越界未写入，误差不适用')+'，步长 '+fraction(rawValue(1n,r.f))+'。移码偏置 '+r.bias+'。'+(r.all>32n?'数轴只抽取 32 个可表示点。':'')}/>
 </div>
}
export const fixedLab=hardware({
 id:'5B',unit:'步',model:'定点数轴、编码、负零与模运算',defaults:fixedDefaults,Board:FixedBoard,test:'tests/arithmetic.test.ts',
 fields:[opt('code','编码',names),opt('mode','切换规则',[['bits','保持位串'],['value','保持真值']]),input('width','数据总位数'),input('frac','小数位'),input('raw','机器码','可用 0x、H 或 0b 表示位型'),input('value','真值','十进制、精确分数或 0b0.101'),input('bias','移码偏置','auto 为 2^(w−1)'),opt('method','构造负数补码',methods),opt('symbols','符号位显示',['1','2']),input('other','循环进位加数 · 整数单位'),opt('round','量化',[['truncate','向零截断'],['nearest','最近偶']]),input('seed','种子')],
 quickPatch:(p,f)=>{
   if(f.mode&&f.mode!==p.mode&&Object.keys(f).length===1){const r=fixedAnalysis(p);return {...f,raw:hex(r.raw),value:r.v.negativeZero?'-0':fraction(r.truth)}}
   return f
 },
 topics:['原反补移码','定点量化','保持位型与数值','双零与极值','反码循环进位','符号扩展'],
 presets:[preset('80H 按原码解释',{code:'sign'}),preset('补码 −1',{frac:'7'}),preset('最小数取相反数',{},2),preset('8 位量化 1/10',{mode:'value',value:'1/10',frac:'7',round:'nearest'}),preset('反码回卷',{code:'ones',raw:'0xFE',other:'3'},1),preset('正侧越界',{mode:'value',value:'128'})],
 assumptions:['f 不超过 w−1。移码在缩放后的整数域加指定偏置。额外符号位只用于观察扩展，不增加数据位宽。数轴大范围只抽样部分节点。'],
 solve:p=>{
   const r=fixedAnalysis(p);num(p.seed,'种子',0,0xffffffff)
   const rule='先按编码解出整数，再乘 2^−f。补码按模 2^w，反码采用循环进位，原码和反码有两个零。'
   const metrics=[metric('真值',r.v.negativeZero&&!r.truth.n?'−0':pretty(r.truth)),metric('机器码',r.overflow?'越界':bin(r.raw,r.width)),metric('范围',r.material(r.min)+' … '+r.material(r.max)),metric('量化单位',r.f?'2^−'+r.f:'1')]
   const steps=[
    one('保持'+(p.mode==='bits'?'位串':'真值')+' · '+names.find(x=>x[0]===p.code)![1],r.overflow?'量化后超出编码范围，禁止写入。':r.v.negativeZero?'此位串代表负零。':rule,rule,[],metrics,r.overflow?yes('能合法写入吗？',false,rule,'量化后超界。'):r.v.negativeZero?question('该位型代表哪一个零？','-0',rule,'符号表示负。',['+0','-0']):ratioQuestion('这种解释下，机器数真值是多少？',r.unit,rule)),
    one('进位与编码',p.code==='ones'?'最高进位加回最低位。':'观察按模、取反加一或最低 1 左翻。',rule,[],metrics,bitQuestion(p.code==='ones'?'与反码 '+bin(r.yc,r.width)+' 相加，填写回卷进位后的反码。':'写出 −|机器数| 的低 w 位补码。',bin(p.code==='ones'?r.circulated:-mag(r.v.val),r.width),rule,p.code==='ones'?bin(r.raw,r.width)+' + '+bin(r.yc,r.width)+'，高位 '+r.carry+' 回卷到最低位。':r.steps.join(' → ')),{parents:[0]}),
    one('范围边界',r.negative.overflow?'取相反数会溢出，低位相同不代表数学结果仍是原数。':'相反数仍在当前范围。',rule,[],metrics,yes('当前位串的相反数能写回吗？',!r.negative.overflow,rule,'检查真值是否在左右边界之间。'),{parents:[1]})
   ]
   return trace('5B',r.overflow?steps.slice(0,1):steps,{data:r,transfers:r.overflow?[]:[carry('5D','保持位型，改看移位',{width:p.width,value:hex(r.raw),mode:'arithmetic',direction:'right',count:'1',encoding:'twos'},'把位串送入补码右移示例，带入总宽度。')]})
 }
})
