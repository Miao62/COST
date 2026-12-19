import type {BoardProps,Field} from '../core/types'
import {hardware,trace,opt,input,preset,metric,question,numQ,yes,one,fmt,num,hex,check,bin,carry,pseudo,seq,type Params,type Moment,type Question} from './tools'
import {Practice,Values} from './BitBoard'
import {BoundaryPicker,boundaryVariant} from './FloatBoundaries'
import {add,sub,log2floor,binaryScale,rat,readRatio,abs,mag,pow2,decimal,pretty,fraction,exactDyadic,bitQuestion,ratioQuestion,type Ratio} from './rational'
import {classes,format,readIEEE,adjacent,modes,standards,wordHex,quantize,type Word} from './float'
import {arrangements,courseFormat,teachDefaults,unpackCourse,quantizeCourse,courseBoundaries,adjacentCourse,type CF,type CWord} from './teachingFloat'

export const floatDefaults={...teachDefaults,size:'32',value:'100.25',mode:'value',round:'even',seed:'96'}
export const devices:[string,string][]=[['course','课内'],...standards]
export const classroomFields:Field[]=[
 opt('layout','阶、尾格式',arrangements),opt('base','尾数基数',['2','4','8','16']),input('total','总位数','包含阶码、尾数的一位符号和全部小数位。'),input('eBits','有效阶码位数','包括阶符或偏置位，不含额外扩展。'),
 input('bias','移码偏置','auto 取 2^(阶宽−1)。'),opt('extension','运算时额外符号位',['0','1','2'])
].map(f=>({...f,when:(p:Params)=>p.size==='course'&&(f.key!=='bias'||p.layout!=='twos')}))
export function wordQuestion(prompt:string,word:string,rule:string):Question{
 const q=question(prompt,word,rule,rule+'　'+word)
 const clean=(s:string)=>s.trim().replace(/\s|_/g,'').replace(/^0x/i,'').replace(/H$/i,'').toUpperCase()
 q.check=s=>clean(word)===clean(s)||'从符号、阶码到小数域每四位分组，并保留最高的零。'
 return q
}
export function safeRatioQuestion(text:string,x:Ratio,rule:string){
 if(fraction(x).length<=240)return ratioQuestion(text,x,rule)
 return numQ('该数绝对值的二进制最高有效位所在指数是多少？',log2floor(x),'将绝对值写成 1.F × 2^E。')
}
export function floatFormatRun(p:Params){
 const manualBits=p.mode==='bits'
 if(p.size==='course'){
   const c=courseFormat(p)
   const value=manualBits?undefined:readRatio(p.value)
   const result=value?quantizeCourse(c,value,p.round,/^[−-]/.test(p.value.trim())):undefined
   const word=value?result!.out:unpackCourse(c,p.value)
   const truth=value??word!.ratio,lower=word?adjacentCourse(word,-1):undefined,higher=word?adjacentCourse(word,1):undefined
   const bounds=courseBoundaries(c),status=!word?'上溢':result?.underflow?'下溢归零':!word.m?'机器零':word.normalized?'规格化':'未规格化'
   return {c,word,truth,lower,higher,result,bounds,status,style:'course' as const}
 }
 const f=format(p.size),v=readIEEE(f,p.value,manualBits,p.round),w=v.word
 const status=classes[w.cls]
 return {f,word:w,truth:v.input,lower:adjacent(w,-1),higher:adjacent(w,1),result:v.rounded,status,style:'ieee' as const}
}
type FormatRun=ReturnType<typeof floatFormatRun>
export const aboutIEEE='先看阶域是否全零、全一。正规数最高位为 1，非正规数为 0 且真阶为 1−bias。80 位单列 J。'
/** 切格式按真值重编码，显式输入或翻位得到的位型先按旧宽度解码。 */
export function convertFormat(p:Params,patch:Params):Params{
 if(patch.value!==undefined||!patch.size&&!patch.mode&&!patch.eBits)return patch
 if(patch.size===p.size&&Object.keys(patch).length===1)return patch
 const r=floatFormatRun(p),w=r.word
 if(!patch.size&&patch.mode==='bits'){
   check(w,'当前格式上溢，无法切换至位型。')
   return {...patch,value:w.hex}
 }
 const bits=p.mode==='bits'||r.style==='ieee'&&!r.result
 if(!bits)return patch
 if(w?.ratio)return {...patch,mode:'value',value:exactDyadic(w.ratio,w.negative)}
 check((patch.size??p.size)!=='course','课内格式只表示有限值，请先选一个有限数。')
 check(r.style==='ieee'&&r.word.cls!=='unsupported','非标准位型无法按数值转换。请先调整整数位。')
 return {...patch,mode:'value',value:r.word.cls==='infinity'?r.word.negative?'-inf':'inf':'NaN'}
}
function run(p:Params){
 const r=floatFormatRun(p),w=r.word,steps:Moment[]=[]
 const pushes=(title:string,reason:string,rule:string,q:Question,state:Record<string,string|number>)=>{
   const i=steps.length
   steps.push(one(title,reason,rule,[],[metric('分类',r.status),metric('位型',w?.hex??'不可写入'),metric('表示值',w?.display??'上溢'),metric('邻接 ↑',r.higher?.hex??'—')],q,{parents:[i-1],state,phase:i===2?'commit':'eval'}))
 }
 if(r.style==='ieee'){
    const {word:x,f}=r
    const counts=`1 + ${f.eBits} + ${f.jBits?'1 + ':''}${f.fBits} = ${f.width}`
    pushes('切分字段',counts+'，偏置 '+f.bias+'。',aboutIEEE,bitQuestion('填写阶码原字段。',x.expo,aboutIEEE,'去掉符号后读 '+f.eBits+' 位。'),{sign:x.signBit,e:x.expo,f:x.frac})
    const rule=x.cls==='quiet'||x.cls==='signaling'?'NaN 与自身比较也不相等。':x.cls==='zero'?'+0 和 −0 位型不同，数值比较相等。':aboutIEEE
    pushes('判别类别',x.notation+'。'+rule,rule,question('这个位型属于哪类？',r.status,aboutIEEE,rule,Object.values(classes)),{type:r.status,E:x.exponent,integer:x.integer})
    const q=x.finite?manualValueQuestion(p,x):yes('该位型代表有限实数吗？',false,rule,rule)
    pushes('重建数值',x.notation,rule,q,{output:x.display,hex:x.hex})
    const adj='负数向正方向移动时，通常减小幅值位串。跨越零时跳过数值上重复的另一个零。'
    const up=r.higher
    pushes('数轴与 ULP',x.ulp?'在本阶改变一位的量为 2^'+(x.exponent-f.fBits)+'。':rule,adj,up?wordQuestion('向正方向相邻数的十六进制位型？',up.hex,adj):yes('存在更大的相邻数吗？',false,adj,rule),{low:r.lower?.hex??'—',high:up?.hex??'—'})
 }else{
    const {word:x,c,bounds:limits}=r
    const norm=c.signed?'正数尾数首组不能全零，负数首组不能全一。二进制时符号和首数位不同。':'原码首个基数位非零，最高 '+c.k+' 位至少有一个 1。'
    const why=`基数 ${c.base}，调一阶移 ${c.k} 位。阶码 ${c.eBits} 位，尾数符号 1 位，小数 ${c.f} 位。`
    pushes('分配位宽',why,'总位数不计运算扩展。',numQ('能留下多少个二进制小数位？',c.f,why,'bit'),{f:c.f,e:c.eBits,base:c.base})
    pushes('规格化',x?x.notation:r.status,norm,x?yes('当前尾数满足非零规格化条件吗？',x.normalized,norm,r.status):yes('该真值可写入当前格式吗？',false,norm,r.status),{status:r.status,exp:x?.exp??'—'})
    pushes('阶码与尾数',x?x.expCode+' ｜ '+x.frac:r.status,why,x?p.mode==='bits'?safeRatioQuestion('解码后的准确数值？',x.ratio,why):wordQuestion('写出整个机器数的十六进制位型。',x.hex,why):numQ('当前最大真阶是多少？',c.max,why),{hex:x?.hex??'不可写入'})
    pushes('范围与精度','正规正数 '+limits.near.display+' … '+limits.far.display+'。','正侧最小值 R^(Emin−1)，最大值 (1−2^−f) × R^Emax。',yes('正侧数值范围能跨过 10⁻³⁸ 到 10³⁸ 两端吗？',limits.cover,why,'分别检验正侧最小值和最大值。'),{lo:limits.near.display,hi:limits.far.display,digits:limits.digits})
 }
 num(p.seed,'种子',0,0xffffffff)
 const t=w&&(r.style==='ieee'&&r.word.cls!=='unsupported'||r.style==='course')?[carry('5L','送作浮点四则的 X',{...Object.fromEntries(Object.keys(teachDefaults).map(k=>[k,p[k]])),size:p.size,a:r.style==='course'?exactDyadic(r.word!.ratio,w.negative):w.hex,b:r.style==='course'&&r.c.max<1?exactDyadic(r.bounds.near.ratio):'1',op:'add',round:'even'},r.style==='course'?'传入该位型的有限真值，5L 先按最近偶规格化，过小的非规格化输入会归零。':'传入完整 IEEE 位型，保持负零和非正规数。')]:[]
 return trace('5K',steps,{data:r,transfers:t})
}
function manualValueQuestion(p:Params,w:Word){
 return p.mode==='bits'?w.cls==='zero'?question('含符号的零写成什么？',w.negative?'-0':'+0',aboutIEEE,w.display,['+0','-0']):safeRatioQuestion('该位型的精确真值是多少？',w.ratio!,aboutIEEE):wordQuestion('请写出十六进制位型。',w.hex,aboutIEEE)
}
function Arrangement({b,r}:{b:BoardProps;r:FormatRun}){
 const w=r.word,hidden=b.manual&&!b.revealed&&(b.params.mode==='value'||b.cursor===0)
 if(b.manual&&!b.revealed&&r.style==='course'&&b.cursor===0)return <p>总位数 {r.c.total}，有效阶宽 {r.c.eBits}，尾数符号占 1 位。运算扩展位不计入格式。</p>
 if(!w)return <div className="ar-clue">没有可以写入的有限位型。调大阶宽或更改偏置。</div>
 const total=w.bits.length,c=r.style==='course'?r.c:undefined,f=r.style==='ieee'?r.f:undefined
 const chunks:[string,string,string][]=c?[[c.offset?'阶移':'阶补',w.bits.slice(0,c.eBits),'e'],['符号',w.bits[c.eBits],'s'],[c.signed?'尾补':'尾原',w.bits.slice(c.eBits+1),'f']]:[['符号',w.bits[0],'s'],['阶码 E',w.bits.slice(1,1+f!.eBits),'e'],...(f!.jBits?[[ 'J',w.bits[f!.eBits+1],'j'] as [string,string,string]]:[]),['小数 F',w.bits.slice(-f!.fBits),'f']]
 let before=0
 const flip=(i:number)=>b.patch({mode:'bits',value:wordHex(w.raw^pow2(i),total)})
 return <div className="float-bits">{chunks.map(([name,bits,key])=>{
    const at=before;before+=bits.length
    return <div className={'float-field '+key} key={key} style={{flex:bits.length,minWidth:Math.max(48,bits.length*21)}}>
      <small>{name}　{bits.length}</small>
      <div>{[...bits].map((v,i)=>{
       const bit=total-at-i-1
       return <button key={i} disabled={hidden} title={!hidden?name+' · bit '+bit+'，点击翻转':'手算中'} aria-label={name+' 第 '+bit+' 位'} onClick={()=>flip(bit)}><span>{bit}</span>{hidden?'?':v}</button>
      })}</div>
    </div>
 })}</div>
}
function Budget({b,c}:{b:BoardProps;c:CF}){
 const upper=Math.min(c.total-1-Math.max(2,c.k),15-Math.log2(c.k)),lower=Math.max(2,c.total-65)
 return <div className="float-budget">
   <label>有效阶码 <b>{c.eBits}</b></label>
   <input aria-label="分配阶码与尾数" type="range" min={lower} max={Math.max(upper,c.eBits)} value={c.eBits} onChange={e=>b.patch({eBits:e.target.value,bias:'auto'},0)}/>
   <label>尾数 <b>1 + {c.f}</b></label><small>总位数 {c.total}</small>
 </div>
}
function FormatBoard(b:BoardProps){
 const r=b.run.data as FormatRun,p=b.params,w=r.word,hide=b.manual&&!b.revealed
 const flip=(size:string)=>b.patch({size},0)
 const variant=()=>b.patch(boundaryVariant(p),0)
 const c=r.style==='course'?r.c:undefined
 const jump=(x:CWord|Word)=>b.patch({mode:'bits',value:x.hex},1)
 const exact=r.truth?r.truth.d&(r.truth.d-1n)?pretty(r.truth):exactDyadic(r.truth):w?.display
 const negativeZero=r.truth&&!r.truth.n&&w?.negative
 const units=r.style==='course'?r.word?.step:r.word.ulp
 return <div className="hw arithmetic float-format">
   <div className="hw-row">
     <div className="hw-tools">{devices.map(([s,name])=><button key={s} aria-pressed={s===p.size} onClick={()=>flip(s)}>{name}</button>)}</div>
     <div className="hw-tools"><strong>{c?'R = '+c.base+'　ΔE = 1 → '+c.k+' bit':'IEEE '+p.size}</strong><button onClick={variant}>同位宽换题</button></div>
   </div>
   {r.style==='course'&&<><div className="hw-row"><div className="hw-tools">{arrangements.map(([value,name])=><button key={value} aria-pressed={p.layout===value} onClick={()=>b.patch({layout:value})}>{name}</button>)}</div>
     <div className="hw-tools">{['2','4','8','16'].map(v=><button key={v} aria-pressed={v===p.base} onClick={()=>b.patch({base:v})}>R {v}</button>)}</div></div>
      {(!hide||b.cursor!==0)&&<Budget b={b} c={r.c}/>}</>}
    <BoundaryPicker b={b} facts={r.result}/>
   <Arrangement b={b} r={r}/>
   {!hide&&<div className="ar-clue"><strong>{r.status}</strong><code>{w?.notation??'阶码越界'}</code></div>}
   {r.style==='ieee'?!hide&&<p>{r.word.ef===0?'E = 0　真阶使用 1 − '+r.f.bias:r.word.ef===r.f.expMask?'E 全一　检查 F 区分无穷和 NaN':'E = '+r.word.ef+'　真阶 = '+r.word.ef+' − '+r.f.bias+' = '+r.word.exponent}　{r.f.jBits?'J 单列，未规格化的非典型位型不参与算术。':'正规隐含 1，非正规隐含 0。'}{r.word.cls==='quiet'||r.word.cls==='signaling'?'NaN 与自身也不相等。':'负数区朝右走时，位串不按无符号升序排列。'}</p>:!hide&&<p>有效阶码 {r.c.eBits} 位，运算再扩展 {r.c.extension} 位。{r.c.offset?'偏置 '+r.c.bias+'，先减偏置再运算。':'阶补，阶符复制到扩展位。'} 扩展阶码 {w?bin((w as CWord).exp,r.c.eBits+r.c.extension):'—'}　尾数 {w?(r.c.signed?w.bits[r.c.eBits].repeat(r.c.extension):'')+(w as CWord).frac:'—'}</p>}
   {!hide&&<><div className="float-neighbors">{[r.lower,w,r.higher].map((x,i)=><button disabled={!x} key={i} onClick={()=>x&&jump(x)} aria-pressed={i===1}>
    <small>{['← 较小的相邻数','当前位型','较大的相邻数 →'][i]}</small><code>{x?.hex??'—'}</code><span>{x?.display}</span>
   </button>)}</div>
   <p>本阶 ULP　{units?pretty(units):'无有限间隔'}　{w?.ratio&&r.higher?.ratio?'往右间隔 '+pretty(sub(r.higher.ratio,w.ratio)):''}　{w?.ratio&&r.lower?.ratio?'往左间隔 '+pretty(sub(w.ratio,r.lower.ratio)):''}</p></>}
   {r.style==='course'&&!hide&&<><div className="float-domains">
     <span>上溢</span><button onClick={()=>jump(r.bounds.farNeg)}>{r.bounds.farNeg.display}</button><button onClick={()=>jump(r.bounds.nearNeg)}>{r.bounds.nearNeg.display}</button><span>下溢</span><button onClick={()=>b.patch({mode:'value',value:'0'})}>0</button><span>下溢</span><button onClick={()=>jump(r.bounds.near)}>{r.bounds.near.display}</button><button onClick={()=>jump(r.bounds.far)}>{r.bounds.far.display}</button><span>上溢</span>
    </div>
    <p>数轴分区示意，非等距。{r.bounds.cover?'已覆盖':'尚未覆盖'} 10⁻³⁸…10³⁸。最少 {r.c.f-r.c.k+1} 个有效二进制位，约 {r.bounds.digits} 位十进制有效数。试着拖动阶码边界。</p></>}
   <Practice b={b}/>
    <Values truth={negativeZero?'−0':exact} machine={w?w.display+' · '+w.hex:r.status} conceal={hide} note={w?.ratio&&r.truth?'量化误差 '+pretty(sub(w.ratio,r.truth))+'。点击位型可翻转单独一位，点击相邻数可沿数轴走一步。':r.style==='course'?'上溢拒绝写入，无有限机器数可比较。':'特殊值没有有限误差。'}/>
 </div>
}
export const formatLab=hardware({
 id:'5K',model:'课内规格化与 IEEE 位级量化',test:'tests/float.test.ts',unit:'步',defaults:floatDefaults,Board:FormatBoard,
 topics:['阶移尾原、阶移尾补、阶补尾补','基数与位宽预算','float32 / 64 / 80','非正规、NaN、负零与无穷','相邻数与 ULP'],
 fields:[opt('size','浮点格式',devices),input('value','数值或位串','0.1、2^-149、C1C90000H、0x80000000。二进制位串请选择按位型读取。'),opt('mode','输入解释',[['value','输入数值'],['bits','输入位型']]),opt('round','数值写入',modes),...classroomFields,input('seed','种子',undefined,true)],
 quickPatch:convertFormat,
 presets:[preset('反解 C1C90000H',{value:'C1C90000H',mode:'bits'},2),preset('最大非正规数',{value:'007FFFFFH',mode:'bits'},3),preset('负零',{value:'80000000H',mode:'bits'},1),preset('无穷',{value:'7F800000H',mode:'bits'},1),preset('NaN 不等于自身',{value:'7FC00001H',mode:'bits'},1),preset('双精度的 0.1',{size:'64',value:'0.1'},2),preset('显式整数位',{size:'80',value:'1'},1),preset('课内 · 32 位预算',{size:'course',layout:'offset-sign'},3),preset('补码尾数 −1/2',{size:'course',value:'-0.5',total:'13'},1),preset('十六进制基数',{size:'course',base:'16',layout:'offset-twos'},1),preset('阶码下溢',{size:'course',total:'12',eBits:'4',value:'2^-20'},1)],
 assumptions:['课内采用正规数和机器零，下溢归零。相邻数按数值严格增减，在零点跳过相等的异号零，阶码切分时偏置重置为 auto。','切换格式先读取原数值，随后按目标舍入。无穷与 NaN 限 IEEE，换宽后 NaN 按静默型重建。','IEEE 80 为 1/15/1/63，J 显式。标出伪非正规编码及不支持的整数位，不模拟 x87 状态字。'],
 solve:run
})
