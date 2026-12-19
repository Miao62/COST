import {bin,carry,check,fmt,hex,metric,num,numQ,one,opt,input,preset,question,seq,stable,trace,yes,type Params,type Transfer,type Question} from './tools'
import {H1setup,firstMismatch,writeText} from '../cpu/machine'
import {runPipeline,stages,type PipeFrame,type PipeConfig} from '../cpu/pipeline'
import {runSingle} from '../cpu/single'
import {minClock} from '../cpu/performance'
import {interpret} from '../cpu/reference'
import {fraction,rat,readRatio,ratioQuestion,sub} from './rational'

export const costDefaults={mode:'fast',ex:'60',extra:'6',added:'153',upgrade:'full',budget:'course',conclusion:'',proof:''}
export const experiments:[string,string][]=[['fast','改 EX'],['bypass','禁旁路'],['cold','冷启动'],['single','单周期'],['threshold','反求周期'],['challenge','预算挑战']]
export const upgrades:[string,string][]=[['full','完整旁路'],['load','仅载入旁路'],['store','仅 ALU 和写数据旁路'],['dual','新增取指端口'],['line','预置首行缓冲'],['ex','EX 减半']]
export const budgets:Record<string,number[]>={course:[1,4,160],small:[1,2,48],tiny:[0,2,32]}
export const price:Record<string,number[]>={full:[0,4,64],load:[0,2,32],store:[0,2,32],dual:[1,0,0],line:[0,1,160],ex:[0,0,0]}
export const budgetNames=['端口','比较器','存储位']
const flag=(x?:boolean)=>x===false?'0':'1'
export type RecordRow={label:string;cause:string;signature:string;slot:string;effects:string;busy:boolean;commit:string;mem:number;stages:string[]}
const base={ex:120,overhead:20,extra:6,forward:true,cold:false,singlePort:false,storeForward:true,loadForward:true,aluForward:true,single:false}
type Machine=typeof base
function slotText(f:PipeFrame){
 return f.slots.map((s,i)=>s?.valid?(s.hold?'留':'I')+s.iid:i===2&&f.bubble?'泡':'·')
}
function routeLabel(m:Machine){
 if(m.single)return '单周期'
 const network=!m.forward?'无旁路':!m.loadForward?'ALU 旁路':!m.storeForward?'载入旁路':'完整旁路'
 return [network,m.cold?'冷':'热',m.singlePort?'单端口':'双端口'].join(' · ')
}
function executeDesign(machine:Machine){
 const m=machine
 const ref=interpret(H1setup)
 const sections=[200,100,m.ex,200,80]
 const single=m.single?runSingle(H1setup):undefined,pipe=m.single?undefined:runPipeline({...H1setup,...m})
 const model=single??pipe!
 const checkCommit=firstMismatch(ref.commits,model.commits)
 check(!model.truncated&&checkCommit<0,'架构提交与独立顺序解释器不符，首个偏差 I'+(checkCommit+1))
 const timing=minClock({cpq:30,mem:200,rf:100,alu:m.ex,mux:30,setup:20,ctrl:60,ext:15,adder:90,dataMem:200,branch:10},false)
 const longest=Math.max(...sections),critical=m.single?timing.critical.join('/'):stages.filter((_,i)=>sections[i]===longest).join(' / ')
 const period=m.single?timing.cycle:longest+m.overhead
 const clocks=model.frames.length,duration=clocks*period
 const rows:RecordRow[]=single?single.frames.map((x,i)=>{
    const name='I'+(i+1)+' '+x.instruction.name
    return {label:name,cause:x.writes.map(writeText).join('，'),signature:stable([name,x.writes]),slot:name,
       effects:stable(x.writes),busy:false,commit:'I'+x.commit.iid,mem:x.mem[0x108],stages:[name]}
 }):pipe!.frames.map(x=>{
    const names=slotText(x)
    const write=x.writes.map(writeText).join('，')
    const links=x.bypasses.map(y=>'I'+y.producer+' → I'+y.consumer+' · '+y.to)
    const cause=[x.hazard,write,...links,x.conflict&&!x.hazard?'端口冲突':''].filter(Boolean).join('　')
    const label=x.wait?'缺失':x.paused?'保持':x.conflict?'争用':x.bubble?'气泡':x.commit?'交'+x.commit.iid:links.length?'旁路':'推进'
    return {label,cause:cause||'指令向下一级推进。',signature:stable([names,x.hazard,x.wait,x.bypasses,x.conflict]),slot:names.join(' '),
      effects:stable(x.writes),busy:!!(x.paused||x.wait||x.conflict),commit:x.commit?'I'+x.commit.iid:'—',mem:x.mem[0x108],stages:names}
 })
 const write=pipe?.stats.writeAt??(single?.frames.findIndex(x=>x.writes.some(w=>w.kind==='mem'))??-1)+1
 const stats=pipe?.stats
 const record={machine,clocks,period,duration,commits:model.commits.map(x=>[x.cycle,x.pc,x.writes.map(writeText)]),writeAt:write,value:model.state.mem[0x108]}
 return {m,sections,period,critical,longest,clocks,duration,stats,rows,write,record,name:routeLabel(m),commits:model.commits.length}
}
export type Design=ReturnType<typeof executeDesign>
function designLinks(d:Design,tag:string,at:number){
 const m=d.m,t:Transfer[]=[]
 if(m.single)t.push(carry('6C',tag+' · 展开单周期关键路',{timing:'course',alu:String(m.ex)},'H1 不变，显示形成 '+d.period+' ps 的实际路径。'))
 else{
   const params={forward:flag(m.forward),aluForward:flag(m.aluForward),storeForward:flag(m.storeForward),loadForward:flag(m.loadForward),cold:flag(m.cold),extra:String(m.extra),singlePort:flag(m.singlePort)}
   t.push(carry('6F',tag+' · 回看 H1 第 '+Math.max(1,at)+' 拍',params,'保留结构、冷缺失和每次等待，仅传递按拍规则。','H1',Math.max(0,at-1)))
   const direct=!m.singlePort&&(!m.cold||m.extra===6)&&m.storeForward&&m.loadForward&&m.aluForward
   t.push(carry('6G',tag+' · 查看吞吐率',{source:direct?'h1':'estimate',stages:d.sections.join(' '),overhead:String(m.overhead),extra:String(d.clocks-d.commits-4),count:String(d.commits),forward:params.forward,cold:params.cold},direct?'五段延时和 H1 拍数逐拍重算。':'按实测净增拍数转为解析估算，保留此输入的总时间。','时延',2))
 }
 return t
}
export function compareCosts(p:Params){
 const ex=num(p.ex,'新的 EX 延时',1,100000),extra=num(p.extra,'缺失额外拍数',0,128),added=num(p.added,'旁路附加组合延迟',0,100000)
 const a={...base},b={...base}
 const budget=budgets[p.budget],cost=price[p.upgrade]
 check(budget&&cost,'没有选定预算或改造。')
 let difference=''
 if(p.mode==='fast'){b.ex=ex;difference='EX 由 '+a.ex+' 改到 '+ex+' ps'}
 if(p.mode==='bypass'){b.forward=false;difference='仅禁止数据旁路'}
 if(p.mode==='cold'){b.cold=true;b.extra=extra;difference='首行冷缺失，净等 '+extra+' 拍'}
 if(p.mode==='single'){b.single=true;difference='五级流水改为单周期组织'}
 if(p.mode==='threshold'){a.forward=false;b.ex+=added;difference='增加旁路网络，EX 多 '+added+' ps'}
 if(p.mode==='challenge'){
    Object.assign(a,{singlePort:true,cold:true,forward:false})
    Object.assign(b,a)
    difference=upgrades.find(x=>x[0]===p.upgrade)![1]
    if(['load','store','full'].includes(p.upgrade)){
       b.forward=true;b.loadForward=p.upgrade!=='store'
       b.aluForward=b.storeForward=p.upgrade!=='load'
    }
    if(p.upgrade==='dual')b.singlePort=false
    if(p.upgrade==='line')b.cold=false
    if(p.upgrade==='ex')b.ex=60
 }
 const A=executeDesign(a),B=executeDesign(b)
 const count=Math.max(A.clocks,B.clocks)
 const timing=A.m.single!==B.m.single||A.m.ex!==B.m.ex
 const firstAction=seq(count,i=>i).find(i=>A.rows[i]?.signature!==B.rows[i]?.signature)
 const firstWrite=seq(count,i=>i).find(i=>A.rows[i]?.effects!==B.rows[i]?.effects)
 const equivalent=!timing&&firstAction==null&&firstWrite==null
 const first=timing||firstAction==null?0:firstAction+1
 if(equivalent)difference='两组时钟预算和逐拍记录相同'
 const traceLink=Math.min(first,B.clocks)
 const outcome=A.duration===B.duration?'一样快':A.duration<B.duration?'A 更快':'B 更快'
 const margin=A.duration-B.duration,limit=rat(A.duration,B.clocks)
 const over=cost.flatMap((x,i)=>x>budget[i]?[budgetNames[i]+'多用 '+(x-budget[i])]:[])
 const accepted=!over.length&&margin>0
 const stamp=stable([p.budget,p.upgrade,A.record,B.record])
 const valid=p.proof===stamp&&p.conclusion.trim()!==''
 check(p.conclusion.length<=1024,'结论请控制在 1024 字内。')
 const links=[...designLinks(B,'B',traceLink),...designLinks(A,'A',Math.min(first,A.clocks)),
   carry('5I','分析实际加法 7 + 5 的进位',{width:'32',a:'7',b:'5',op:'add',network:'cla3',referencePS:String(b.ex)},'H1 的第三条指令。以 B 路 EX 作参照，门级假设可另调。'),
   carry('5J','用八片 181 重做第三条指令',{width:'32',a:'7',b:'5',s:'9',m:'0',cn:'1',referencePS:String(b.ex)},'按正逻辑选择 A+B，比较 EX 的延迟预算。')]
 return {A,B,count,equivalent,first,firstAction,firstWrite,difference,outcome,margin,limit,budget,cost,over,accepted,stamp,valid,links}
}
export type Costs=ReturnType<typeof compareCosts>
export function costTrace(p:Params){
 const d=compareCosts(p),{A,B,count}=d
 const rule='运行时间 = 实际拍数 × 周期。流水周期为最慢组合段加级间开销，单周期使用 load 关键路。'
 const clock=B.m.single?'30 + 200 + 100 + 120 + 200 + 30 + 20':`max(${B.sections.join(', ')}) + ${B.m.overhead}`
 const steps=seq(count+1,i=>{
    const a=A.rows[i-1],b=B.rows[i-1],last=i===count
    const title=!i?'周期预算 · '+B.critical:last?'两机排空':i===d.first?'首处不同 · 第 '+i+' 拍':'并列观察 · 第 '+i+' 拍'
    const explain=!i?d.difference+'。B 由 '+B.critical+' 决定，'+clock+' = '+B.period+' ps。':`A　${a?.cause??'已结束'}　B　${b?.cause??'已结束'}`
    const summary=`A　${A.clocks} × ${A.period} = ${A.duration} ps，B　${B.clocks} × ${B.period} = ${B.duration} ps。${d.outcome}。`
    const q=last&&p.mode==='threshold'?ratioQuestion('B 的周期须严格小于多少 ps？可填分数。',d.limit,'B 的总时间须小于 A。用 A 的时间除以 B 的拍数。')
      :!i?question('先预测这组实验，哪一个更快？',d.outcome,rule,summary,['A 更快','一样快','B 更快'])
      :last?numQ('B 的总时间是多少 ps？',B.duration,summary,'ps')
      :b?yes('B 在这一拍有数据等待、缺失等待或端口争用吗？',b.busy,'看 FI/ID 保持、MA 等待和端口冲突。',explain)
      :numQ('B 已排空，用了几拍？',B.clocks,summary,'拍')
    return one(title,last?summary:explain,last?'架构写入逐条与顺序解释器比对。同一拍号独立对齐，实际时刻由各自周期决定。':rule,[],[
      metric('A 总耗时',A.duration,'ps'),metric('B 总耗时',B.duration,'ps'),metric('B 周期',B.period,'ps',clock),metric('B 净节省',d.margin,'ps')],
      q,{parents:[i-1],tick:i,label:!i?'预算':b?.label??'排空',state:{A:a?.slot,B:b?.slot,MA:a?.mem,MB:b?.mem,差异:explain},
      effects:stable([a?.effects,b?.effects,last?B.duration:null]),signature:stable(i?[a?.signature,b?.signature]:[A.sections,B.sections,A.period,B.period])})
 })
 const lanes=[A,B].map((d,j)=>({name:j?'B':'A',segments:[{start:0,end:1,label:'预算',tone:'gold' as const},...d.rows.map((r,i)=>({start:i+1,end:i+2,label:r.label,detail:r.cause,tone:r.busy?'gold' as const:j?'blue' as const:'purple' as const}))]}))
 return trace('C3',steps,{data:d,lanes,transfers:d.links,preferredCursor:d.first})
}
