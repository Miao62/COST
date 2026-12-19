import type { Lab, Params, Run } from '../core/types'
import { defaultBank, defaultDetector, enumerateBank, evaluate, matrix, namesOf, needOf, recovery, requests, tapeBank, holdings, projectTapes, triggerTimes, toBankParams, toDetectorParams, type Bank, type Detection, type Evaluation, type RequestResult } from './bank'
import {BankBoard} from './BankBoard'
import {check, integer, integers, lines, nth, processNumber,processOrder, sum, vec} from './numbers'
import {cell,field,grid,intro,jump,metric,numberQuestion,on,pick,table,trace,values,yesNo,type Step} from './trace'

export interface BankData {
  kind:'work'
  mode:'tape'|'bank'|'detect'
  offset:number
  source:Bank|Detection
  initial:Bank|Detection
  actual:Bank|Detection
  trial?:Bank
  tapes?:ReturnType<typeof projectTapes>
  times?:ReturnType<typeof triggerTimes>
  prices?:{history:number;priority:number;done:number;held:number;price:number}[]
  req:RequestResult[]
  work:Evaluation
  names:string[]
  need:number[][]
  targets:number[]
  orders:number[][]
  truncated:boolean
  recoveries:{pid:number;released:number[];remaining:number[];reason:string}[]
  arrival:number
  delay:number
  attempts:number
  risk:string
}
export const decisionNames={declared:'超声明',wait:'库存不足',unsafe:'不安全',grant:'批准'}
const common={order:'',draft:'',entered:'0'}
const bankPatch=(p:Params,edits:Params)=>{
  const changed=(k:string)=>k in edits&&edits[k]!==p[k]
  const reset=['total','allocation','max','requests','request','continuous','early','reclaim','method','scenario'].some(changed)
  return {...edits,...(reset?{...common,order:changed('order')?edits.order:''}:{}),
    ...(reset&&'tapeIds' in p&&!changed('tapeIds')?{tapeIds:''}:{}),
    ...(['processes','capacity','maximum'].some(changed)&&!changed('moves')?{moves:'fill sweep'}:{})}
}
const reqDefaults={...common,requests:'',continuous:'1'}
const bankOf=(p:Params):Bank=>({total:integers(p.total,'总量'),allocated:matrix(p.allocation,'Allocation'),max:matrix(p.max,'Max')})
const detectionOf=(p:Params):Detection=>({total:integers(p.total,'总量'),allocated:matrix(p.allocation,'Allocation'),request:matrix(p.request,'Request')})
function readOrder(raw:string,offset:number){
  return processOrder(raw,offset,24).map(x=>x-offset)
}
const desc=(m:string)=>m==='bank'?'安全性':m==='tape'?'磁带机':'检测'
function workRun(d:BankData):Run{
  const {offset,mode,work,req,need,source,names,recoveries}=d
  const bank=mode!=='detect'
  const pid=(i:number)=>'P'+(i+offset)
  const steps:Step[]=work.steps.map((s,i)=>{
    const chosen=s.selected==null?'初始':pid(s.selected)
    const finished=s.eligible.length===0
    const introReq=req.at(-1)
    const last=recoveries.at(-1)
    const eligible=s.eligible.map(pid)
    const why=i===0&&introReq?introReq.reason+' '+s.reason:i===0&&last?last.reason+' '+s.reason:s.reason
    const done=s.finish.map(Number)
    return {
      tick:i,actor:chosen,eligible,reads:['Work','Finish'],label:chosen,title:i===0?`${desc(mode)} · 复制可用量`:`${chosen} 归还已占资源`,
      state:{Work:s.work,Finish:done,可选:eligible,实际占用:d.actual.allocated.flat(),草稿:s.work,请求:shorthand(req,offset),恢复:recoveries.map(v=>pid(v.pid))},
      reason:why,rule:bank?'Need = Max − Allocation。逐分量 Need ≤ Work 即可模拟完成，净效果 Work += Allocation。':'按当前 Request 检查，零占有者不计入待回收集合。未消去持有者构成死锁集。',
      panels:[table('逐行消去',['进程','已分配',bank?'Need':'Request','缺口','Finish'],source.allocated.map((a,j)=>[pid(j),vec(a),vec(need[j]),vec(s.gap[j]),done[j]]))],
      metrics:[
        metric('Work',s.work.join(' '),undefined,s.before?`${vec(s.before)} + ${vec(source.allocated[s.selected!])} = ${vec(s.work)}`:'Work = Available。','gold'),
        metric('待处理行',s.finish.filter(v=>!v).length,'行'),
        metric('可选',s.eligible.length,'行',eligible.join('、')||'已经没有满足条件的候选'),
        metric(bank?'安全判据':'检测判据',finished?(work.success?bank?'安全':'可消去':bank?'不安全':'死锁'):'待推演',undefined,bank?'不安全仅表示不能保证按上限完成。':'零分配者仍可能等待。')
      ],
      tags:s.eligible.length?['可选']:work.success?['完成']:['无安全候选','无候选'],
      question:finished?pick(bank?'声明上限下能保证所有进程完成吗？':'还有未消去的资源持有者吗？',work.success?'通过':'受阻',
        bank?[['通过','能保证'],['受阻','不能保证']]:[['通过','没有'],['受阻','有']],s.reason):
        {
          ...pick('哪一行现在可以先完成？',eligible[0],source.allocated.length<=8?source.allocated.map((_,k)=>pid(k)).filter((_,k)=>!s.finish[k]):undefined,
            `可选 ${eligible.join('、')}。每种资源都要满足不等式。`,'比较任一未完成行。','等号也合法，不能只比较向量的分量和。'),
          afterCorrect:(answer:string)=>({order:[...work.order.slice(0,i),processNumber(answer)-offset].map(pid).join(' ')}),
          check:(answer:string)=>{
            const k=processNumber(answer)-offset
            if(!answer.trim()||!Number.isInteger(k)||!s.gap[k]) return '请填写表内进程编号。'
            if(s.finish[k])return '这行已经结算，不可重复归还。'
            return s.eligible.includes(k)||`${pid(k)} 尚缺 ${vec(s.gap[k])}，查看第一个正分量。`
          }
        }
    }
  })
  const summary=bank?[
    metric('安全序列',d.truncated?`≥ ${d.orders.length}`:d.orders.length,'条',d.truncated?'搜索达到预算，尚未枚举完毕。':'逐轮选择任意合法行，遍历全部路径。'),
    metric('完成行数',work.order.length,'行'),
    metric('判定',work.success?'安全':'不安全')
  ]:[metric('死锁持有者',work.remaining.length,'人'),metric('检测次数',d.attempts,'次'),metric('发现延迟',d.delay,'ms'),metric('回收',recoveries.length,'人')]
  return trace(mode,steps,{data:d,summary,lanes:[{
    name:'草稿',segments:work.steps.map((s,i)=>({start:i,end:i+1,label:s.selected==null?'Work':pid(s.selected),tone:s.selected==null?'gold':'blue'}))
  },{name:'可选行',segments:work.steps.map((s,i)=>({start:i,end:i+1,label:s.eligible.map(pid).join(' · ')||'—',tone:'purple'}))}],
    notes:bank?['安全试算只写 Work 草稿。新申请按超声明、库存、试分配安全性逐层判断。失败时真实资源表不变。','07-PDF 第 44 页的 P2 已分配保持为 (3,0,2)，只修改实际申请者的行。']:['零分配者可先标记为无需回收。它仍可能受阻。检测使用当前请求，不使用最大声明。','检测时延为自拟观察窗。低利用率只作触发条件，结论由资源消去得出。'],
    transfers:mode==='tape'?[jump('OS-07.4','带着磁带机表去手算',{...toBankParams(source as Bank),...reqDefaults},'三行单类资源带入银行家草稿，目标台进程编号从 P0 开始。','资源矩阵')]:[]
  })
}
const shorthand=(req:RequestResult[],offset:number)=>req.map(r=>`P${r.pid+offset} ${vec(r.qty)} ${decisionNames[r.decision]}`)
export function bankRun(p:Params,tape=false):Run {
  const b=bankOf(p)
  const offset=tape?1:0
  const {log,current}=requests(b,p.requests,on(p.continuous),offset)
  const recent=log.at(-1)
  const trial=recent?.trial
  let source=trial??current, risk=''
  if(tape&&on(p.early)){
    check(source.max[2],'请先配置含 P3 的三行磁带机矩阵，或关闭提前完成。')
    const max=source.max.map((v,i)=>i===2?[...source.allocated[i]]:[...v])
    source={...source,max}
    risk='反事实草稿中，P3 的实际总需求等于当前试给后的占用。这里只改变草稿需求再检验，现场与原声明下的请求判定保持不变。'
  }
  const work=evaluate(source,readOrder(p.order,offset),tape?(on(p.early)?[2,1,0]:[1,0,2]):[1,3,4,2,0],offset)
  const all=enumerateBank(source,256,10000)
  const need=needOf(source)
  return workRun({kind:'work',mode:tape?'tape':'bank',offset,initial:b,actual:current,source,trial,tapes:tape?projectTapes(b,log,p.tapeIds,on(p.continuous)):undefined,req:log,work,names:namesOf(source),need,
    targets:[...work.available,...need.flat()],orders:all.orders,truncated:all.truncated,recoveries:[],arrival:0,delay:0,attempts:0,risk})
}
export function detectionRun(p:Params):Run{
  if(p.scenario==='limit')return thresholdRun(p)
  const d=detectionOf(p)
  let source=d
  const recoveries:BankData['recoveries']=[]
  const pre=[0,2,3,1,4]
  let work=evaluate(source,[],pre)
  const targets=readOrder(p.reclaim,0)
  const priorities=integers(p.priority,'优先级')
  const completed=integers(p.completed,'已完成工作')
  const rollbacks=integers(p.rollbackCount,'历史回滚次数')
  const cost=(i:number)=>100*(rollbacks[i]??0)+10*(priorities[i]??0)+(completed[i]??0)-sum(source.allocated[i])
  const prices=d.allocated.map((v,i)=>({history:rollbacks[i]??0,priority:priorities[i]??0,done:completed[i]??0,held:sum(v),price:cost(i)}))
  const automatic=p.method==='all'||p.method==='cheapest'
  let k=0
  const initialDead=[...work.remaining]
  while(k<24&&(automatic?work.remaining.length&&p.method==='cheapest'||k<initialDead.length&&p.method==='all':k<targets.length)){
    const pid=p.method==='all'?initialDead[k]:p.method==='cheapest'?[...work.remaining].sort((a,b)=>cost(a)-cost(b)||a-b)[0]:targets[k]
    check(source.allocated[pid],`回收目标 P${pid} 不在矩阵中`)
    check(sum(source.allocated[pid])>0,`P${pid} 已没有可归还资源`)
    const released=source.allocated[pid]
    const price=cost(pid)
    source=recovery(source,pid,p.method==='rollback')
    work=evaluate(source,[],pre)
    const reason=`${p.method==='rollback'?'回滚至首次申请前':'终止'} P${pid}，归还实际占用 ${vec(released)}。代价 ${price}，重检剩余 ${work.remaining.length} 个持有者。`
    recoveries.push({pid,released,remaining:work.remaining,reason})
    k++
  }
  work=evaluate(source,readOrder(p.order,0),pre)
  const arrival=integer(p.when,'进入等待时刻',0,10000), interval=integer(p.interval,'检测周期',1,1000), low=integer(p.low,'低利用率触发',0,100000)
  const times=triggerTimes(arrival,interval,low,recoveries.length)
  const {delay,attempts}=times.find(x=>x.mode===p.trigger)!
  const risk='代价 = 历史回滚 × 100 + 优先级权重 × 10 + 已完成工作 − 归还数。历史回滚增重可降低同一进程反复成为受害者的风险。'
  return workRun({kind:'work',mode:'detect',offset:0,initial:d,actual:source,source,req:[],work,names:namesOf(source),need:source.request,
    targets:work.available,orders:[],truncated:false,recoveries,arrival,delay,attempts,risk,times,prices})
}
export interface LimitData extends ReturnType<typeof holdings> {kind:'limit'}
export function thresholdRun(p:Params):Run {
  const n=integer(p.processes,'进程数',1,10000),m=integer(p.maximum,'每个进程上限',1,10000),capacity=integer(p.capacity,'同质资源总数',0,100000000)
  const data:LimitData={kind:'limit',...holdings(n,m,capacity,p.moves)}
  const {bound:q}=data
  const steps:Step[]=data.steps.map((s,i)=>({
    state:{剩余:s.free,已分配:capacity-s.free,已完成:s.completed,满足上限:s.ready,占有:s.held},reads:['剩余','已分配','占有'],
    title:s.title,label:s.cmd||'初态',reason:s.reason,rule:'最坏时每个进程只差 1 份。再多 1 份就足以让某一人借足并释放。',
    metrics:[metric('总量',capacity),metric('每人至多',m),metric('空闲',s.free),metric('保证下界',q.minimum)],
    panels:[grid('已占与还需',s.held.map((x,j)=>cell('P'+j,x<0?'完成':`${x} / ${m-x}`,x<0?'green':m-x<=s.free?'blue':'gold')),Math.min(6,n))],
    question:i===0?numberQuestion('至少多少份同质资源才能保证推进？',q.minimum,'份',`p(m−1)+1 = ${q.minimum}。`):
      s.cmd==='sweep'&&m>1?numberQuestion(`${capacity} 台且每人最多取 ${m} 台，最多保证多少人？`,q.maxProcesses,'人','向下取整 (总数 − 1) / (m − 1)，人数不能取负。'):
      numberQuestion('此刻有多少个未完成进程可以立即拿到其声明上限？',s.ready,'个','逐行比较每人还需与当前空闲，不把同一份库存提前划掉。')
  }))
  return trace('limit',steps,{data,summary:[metric('保证下界',q.minimum),metric('任意交错',q.guaranteed?'可保证':'无保证')],
    notes:['同一种可重用资源，没有其他依赖，借足即在有限时间归还。低于下界不代表任一分配都会死锁。前 12 人提供逐个操作，统计与批量动作使用全体。']})
}

export const tapeLab:Lab={
  ...intro('07.3','同质实例上限与反事实草稿',['磁带机移动','安全顺序','不安全与实际完成','需求上限'],'07-PPTX 38–59；07-PDF 24–36','bank'),
  title:'十二台磁带机与安全性',subtitle:'SAFE SEQUENCE',unit:'轮',Board:BankBoard,quickPatch:bankPatch,manualCursor:0,
  defaults:{...toBankParams(tapeBank),...reqDefaults,early:'0',tapeIds:''},
  fields:[
    field('requests','追加请求',undefined,{multiline:true,hint:'例如 P3 1。也可把空闲设备拖到对应行。'}),
    field('early','P3 实际已够用',yesNo),
    field('total','磁带机总数',undefined,{advanced:true}),
    field('allocation','各进程已占',undefined,{advanced:true,multiline:true}),
    field('max','最大需求',undefined,{advanced:true,multiline:true})
  ],
  presets:[
    {name:'初态 · 余 3 台',params:{...toBankParams(tapeBank),...reqDefaults,early:'0'}},
    {name:'P3 再要 1 台',params:{...toBankParams(tapeBank),...reqDefaults,requests:'P3 1',early:'0'},kind:'反例'},
    {name:'假定 P3 已经够用',params:{...toBankParams(tapeBank),...reqDefaults,requests:'P3 1',early:'1'}}
  ],
  solve:p=>{check(integers(p.total,'总量').length===1,'磁带机台只接受一类资源。多种资源请切换到 07.4。');return bankRun(p,true)}
}
export const bankLab:Lab={
  ...intro('07.4','可变维银行家矩阵、穷举与事务试分配',['Need 与 Available','手算安全序列','多解接受','单次和连续请求','不安全回滚','勘误'],'07-PPTX 38–59；07-PDF 37–54','bank'),
  title:'银行家算法手算台',subtitle:'BANKER',unit:'轮',Board:BankBoard,quickPatch:bankPatch,manualCursor:0,
  defaults:{...toBankParams(defaultBank),...reqDefaults},
  fields:[
    field('requests','新增请求',undefined,{multiline:true,hint:'每行 P编号 A B C，例如 P1 1 0 2。保留空白只验证初态。'}),
    field('continuous','多行请求方式',[['0','各从初态'],['1','连续提交']]),
    field('total','总量'),field('allocation','Allocation · 已分配',undefined,{multiline:true}),field('max','Max · 最大声明',undefined,{multiline:true}),
    field('order','手动顺序',undefined,{advanced:true,hint:'P1 P3 或 1 3，任意合法前缀均可。'})
  ],
  presets:[
    ['初态 · 穷举安全序列',''],['P1 申请 (1,0,2)','P1 1 0 2'],['库存足够仍不能给','P4 3 3 0'],
    ['P3 申请 (0,1,0)','P3 0 1 0'],['先 P1 后 P4','P1 1 0 2\nP4 3 3 0'],['初始给 P0','P0 0 2 0'],
    ['先 P1 后 P0','P1 1 0 2\nP0 0 2 0'],['超过声明','P1 2 0 0']
  ].map(([name,requests])=>({name,params:{...toBankParams(defaultBank),...reqDefaults,requests},cursor:0})),
  solve:p=>bankRun(p)
}
export const detectorLab:Lab={
  ...intro('07.5','当前请求消去、检测触发与回滚',['死锁检测','零持有者','终止与检查点','资源下界','检测代价'],'07-PPTX 61–74、76–83；07-PDF 37–54','bank'),
  title:'用当前请求做检测并恢复',subtitle:'DETECTION',unit:'轮',Board:BankBoard,quickPatch:bankPatch,manualCursor:0,
  defaults:{...toDetectorParams(defaultDetector),...common,scenario:'matrix',method:'one',reclaim:'',priority:'2 3 1 2 2',completed:'2 3 1 5 6',rollbackCount:'0 0 0 0 0',trigger:'block',when:'7',interval:'5',low:'12',processes:'3',maximum:'4',capacity:'9',moves:'fill sweep'},
  fields:[
    field('scenario','问题',[['matrix','当前请求'],['limit','资源下界']]),
    ...[
      field('method','恢复策略',values({one:'指定终止',rollback:'回滚指定行',cheapest:'逐个选低代价',all:'终止全部死锁行'})),
      field('reclaim','终止或回滚对象',undefined,{hint:'输入 P2 或多个编号，也可点击矩阵。留空仅检测。',when:p=>['one','rollback'].includes(p.method)}),
      field('request','Request · 当前请求',undefined,{multiline:true}),
      field('allocation','Allocation · 已分配',undefined,{multiline:true}),field('total','总量'),
      field('trigger','触发方式',[['block','受阻即查'],['periodic','定期'],['low','低利用率']]),
      field('when','受阻 · ms',undefined,{advanced:true}),field('interval','周期 · ms',undefined,{advanced:true}),field('low','受阻后首次低利用率时刻 · ms',undefined,{advanced:true}),
      field('priority','优先级权重',undefined,{advanced:true}),field('completed','已完成工作',undefined,{advanced:true}),field('rollbackCount','历史回滚次数',undefined,{advanced:true})
    ].map(f=>({...f,when:(p:Params)=>p.scenario==='matrix'&&(!f.when||f.when(p))})),
    ...[field('processes','进程数 p'),field('maximum','每人至多 m'),field('capacity','资源总数')].map(f=>({...f,when:(p:Params)=>p.scenario==='limit'}))
  ],
  presets:[
    {name:'第 69 页 · 初始表',params:{...toDetectorParams(defaultDetector),...common,scenario:'matrix',method:'one',reclaim:''}},
    ...[0,1,2].map(k=>({name:['仅改 P2 请求','第 70 页 · 两行变化','终止 P2 再检'][k],params:{...toDetectorParams({...defaultDetector,request:[[0,0,0],[2,0,k===1?1:2],[0,0,1],[1,0,0],[0,0,2]]}),...common,scenario:'matrix',method:'one',reclaim:k===2?'P2':''},cursor:1})),
    {name:'9 个可卡住',params:{scenario:'limit',moves:'fill sweep',processes:'3',maximum:'4',capacity:'9'},cursor:1},
    {name:'10 个可保证推进',params:{scenario:'limit',moves:'fill sweep',processes:'3',maximum:'4',capacity:'10'},cursor:1},
    {name:'6 台每人至多 2',params:{scenario:'limit',moves:'fill sweep',processes:'6',maximum:'2',capacity:'6'},cursor:2}
  ],solve:detectionRun
}
