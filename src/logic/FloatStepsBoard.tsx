import type {BoardProps} from '../core/types'
import {hardware,opt,input,preset,pseudo,bin,type Params} from './tools'
import {Practice,Values,WorkTable} from './BitBoard'
import {modes,operations,symbols} from './float'
import {devices,classroomFields} from './FloatFormat'
import {coursePair,courseProduct,courseQuotient,operationDefaults,stepRun,type MathRun} from './floatSteps'
import {fraction,sub,pretty} from './rational'
import {exactDyadic} from './rational'
import {format,readIEEE} from './float'

export function convertOperation(p:Params,edit:Params):Params{
 if(!edit.size||p.size===edit.size||p.size==='course')return edit
 const next={...edit}
 for(const k of ['a','b']){
   if(edit[k]!==undefined)continue
   const parsed=readIEEE(format(p.size),p[k])
   if(parsed.rounded)continue
   const w=parsed.word
   if(w.ratio){next[k]=exactDyadic(w.ratio,w.negative);continue}
   if(edit.size==='course')throw Error('课内格式只接受有限数，请先修改操作数 '+(k==='a'?'X':'Y')+'。')
   if(w.cls==='unsupported')throw Error('显式整数位不合法，请先改用标准位型。')
   next[k]=w.cls==='infinity'?(w.negative?'-inf':'inf'):'NaN'
 }
 return next
}

function FloatStepsBoard(b:BoardProps){
 const r=b.run.data as MathRun,p=b.params,hidden=b.manual&&!b.revealed
 const current=r.steps[b.cursor],q=r.kind==='course'?r.calc.q:r.calc.rounded
 const variant=()=>{
   const rand=pseudo(Number(p.seed)),n1=rand()%255+1,n2=rand()%255+1
   b.patch({a:n1+'/256',b:(rand()%2?'-':'')+n2+'/256',seed:String(rand())},0)
 }
 const course=r.kind==='course'
 const toIEEE=()=>b.patch({size:'32',round:'even'},0)
 const y=(n:number)=>b.patch({b:n===1?'2^-24':n+'×2^-24'},Math.min(6,b.cursor))
 const gate=hidden||b.manual&&b.cursor<r.steps.length-1
 const exact=r.calc.exact
 const written=r.calc.out?.ratio
 const note=exact&&written?'实际误差 '+pretty(sub(written,exact))+'　·　'+r.condition+'　·　输入按所选格式写入后作精确运算。':r.condition
 return <div className="hw arithmetic float-steps">
   <div className="hw-row">
     <div className="hw-tools">{operations.map(([key,name])=><button key={key} aria-pressed={p.op===key} onClick={()=>b.patch({op:key},0)}>{name}</button>)}<button onClick={variant}>同位宽换题</button></div>
     {course?<div className="hw-tools"><span>对阶保护位</span>{['0','1','2','3'].map(v=><button key={v} aria-pressed={p.guard===v} onClick={()=>b.patch({guard:v})}>{v}</button>)}<button onClick={toIEEE}>转单精度</button></div>:
      <div className="hw-tools">{p.op==='add'&&p.a==='1'&&p.size==='32'&&<><button aria-pressed={p.b==='2^-24'} onClick={()=>y(1)}>½ ULP</button><button aria-pressed={p.b==='3×2^-24'} onClick={()=>y(3)}>1½ ULP</button></>}<button onClick={()=>b.patch(coursePair,0)}>课内对阶</button></div>}
   </div>
   <div className="float-operands">{[r.a,r.b].map((m,i)=><div key={i}>
     <small>{i?'Y':'X'}　{p[i?'b':'a']}　·　{i?r.bw:r.aw}</small>
     <div><code>E {i?r.eb:r.ea}</code><code>{m}</code></div>
   </div>)}<b>{symbols[p.op]}</b></div>
   <div className="float-track" data-current={b.cursor}>
     <div><small>阶码轨</small><code>{hidden?'?':current.exponent}</code></div>
     <div><small>尾数轨</small><code>{hidden?'?':current.mantissa}</code></div>
     {!hidden&&current.aux&&<p>{current.aux}</p>}
   </div>
   {!hidden&&q&&(!b.manual||b.cursor>=r.steps.findIndex(s=>['提取 G R S','保留有限尾数'].includes(s.name)))&&<div className="hw-row">
    <div className="hw-tools float-grs">{[['LSB',q.lsb],['G',q.g],['R',q.r],['S',q.s]].map(([name,v],i)=><button key={name} aria-pressed={v===1} title={['保留下来的末位','紧邻保留位的第一位','再向右一位','其余低位按位或'][i]} onClick={()=>b.seek(Math.max(0,r.steps.findIndex(x=>['提取 G R S','保留有限尾数'].includes(x.name))))}>{name} <b>{v}</b></button>)}</div>
    <code>{q.incr?'尾数幅值 + 1':'保留原幅值'}</code>
   </div>}
   {!gate&&r.kind==='ieee'&&<div className="float-rounds">{r.results.map(z=><button key={z.key} data-round={z.key} onClick={()=>b.patch({round:z.key})} aria-pressed={r.calc.mode===z.key}><small>{z.name}</small><code>{z.out.hex}</code></button>)}</div>}
    <Values truth={r.truth} machine={r.value+' · '+r.output} conceal={gate} note={note}/>
   <Practice b={b}/>
   <WorkTable b={b} cols={['阶码轨','尾数轨']} label={i=>r.steps[i].name} cells={i=>[r.steps[i].exponent,r.steps[i].mantissa]}/>
    {!gate&&r.lesson.note&&<div className="ar-clue" data-mantissa-lesson>{r.lesson.note}</div>}
    {!gate&&<div className="hw-tools">{r.links.map((t,i)=><button key={i} onClick={()=>b.transfer(t)}>{t.label} ↗</button>)}</div>}
 </div>
}
export const floatArithmeticLab=hardware({
 quickPatch:convertOperation,
 id:'5L',unit:'步',model:'精确有理中间态与阶尾双轨浮点运算',test:'tests/float.test.ts',defaults:operationDefaults,cursor:6,manualCursor:0,Board:FloatStepsBoard,
 topics:['判零、对阶与丢失量','尾数乘除与阶码修偏','左右规与二次规格化','GRS 与四种 IEEE 舍入','非正规与异常处理'],
 fields:[input('a','操作数 X','数、分数、科学记数、二进制小数、2^-24。IEEE 也接受 0x 位型、NaN、±∞。'),input('b','操作数 Y'),opt('size','格式',devices),opt('op','运算',operations),opt('round','舍入',[['example','课内示例'],...modes]),{...input('guard','课内对阶保护位'),when:p=>p.size==='course'},...classroomFields,input('seed','种子',undefined,true)],
 presets:[preset('平分点 · 奇末位',{b:'3×2^-24'},6),preset('完全抵消',{b:'-1'},3),preset('最大数乘二',{a:'7F7FFFFFH',b:'2',op:'mul'},6),preset('最小非正规除二',{a:'2^-149',b:'2',op:'div'},5),preset('除以负零',{a:'3',b:'-0',op:'div'},1),preset('0 除 0',{a:'0',b:'0',op:'div'},1),
   preset('扩展格式 · 拆出整数商',{size:'80',a:'3FFFFFFFFFFFFFFFFFFFH',b:'3FFF8000000000000001H',op:'div'},3),
  preset('加法 · 课内对阶',coursePair,3),preset('减法 · 课内对阶',{...coursePair,op:'sub'},6),preset('取消保护位',{...coursePair,guard:'0'},3),preset('乘法 · 保留四位',courseProduct,5),preset('除法 · 截取四位',courseQuotient,5),preset('双精度的 1/10',{size:'64',a:'1',b:'10',op:'div'},5),preset('扩展格式',{size:'80',a:'1',b:'2^-64'},5)],
 assumptions:['课内示例用一位额外对阶保护位来复算。加、减、乘按 0 舍 1 入，原码除法截取。保护位数是据课内结果明确列出的假设，可以调整。','IEEE 操作数先按最近偶转入目标格式，再对精确结果选择舍入。课内示例选项在 IEEE 使用最近偶。NaN 输出规范化为正静默 NaN，不保留载荷。','尾数 A/Q 传递是独立的定点示范。IEEE 传入整数位加小数域，以 0.1… 为输入尺度，阶码需另补。'],
 solve:stepRun
})
