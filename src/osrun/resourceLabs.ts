import type {Lab, Params, Run} from '../core/types'
import {integer} from './numbers'
import {cell,field,flow,grid,intro,jump,metric,on,pick,table,trace,values,yesNo,type Step} from './trace'
import {devices, extraHolder, philosophers, readClaims, resourceJobs, resourceOrder, resourcePolicies, resourceSim, type ClaimConfig, type ResourcePolicy} from './resources'
import {ResourceBoard} from './ResourceBoard'
import {diagnosticLab,diagnosisRun} from './diagnosis'

export interface GraphData {
  kind:'resources'
  sim:ReturnType<typeof resourceSim>
  visible:boolean
  philosopher:boolean
}
export const graphDefaults={scenario:'pair',policy:'raw',names:'A=1 B=1',paths:'A B\nB A',sequence:'0 1 0 1',checking:'0',n:'5',cpu:'FCFS',saveable:'0',intervention:'none'}
export const graphFields=[
  field('scenario','现场',values({pair:'两个进程',multi:'多实例',dining:'哲学家',devices:'设备编号',starve:'插队对照'})),
  field('policy','资源协议',values(resourcePolicies),{when:p=>p.scenario!=='starve'}),
  field('sequence','进程选择',undefined,{hint:'P0 P1 或 0 1，每次推进一条动作。手动前缀优先，后续按 CPU 策略补齐。',when:p=>p.scenario!=='starve'}),
  field('names','实例数',undefined,{when:p=>['pair','multi'].includes(p.scenario)}),
  field('paths','申请顺序',undefined,{multiline:true,when:p=>['pair','multi'].includes(p.scenario),hint:'每行一个进程，按 P0、P1 排列。空格分隔资源名。'}),
  field('n','人数',undefined,{when:p=>p.scenario==='dining'}),
  field('cpu','自动补齐的 CPU 策略',[['FCFS','连续至阻塞或完成'],['RR','每动作轮换']],{when:p=>p.scenario!=='starve'}),
  field('saveable','A 与 B 能保存现场',yesNo,{when:p=>['save','victim'].includes(p.policy)&&p.scenario==='pair'}),
  field('checking','手动检测',yesNo,{when:p=>p.policy==='ignore'})
]
export function graphPatch(p:Params,patch:Params):Params{
  if(patch.scenario==='pair'&&p.scenario!==patch.scenario){
    return {paths:graphDefaults.paths,names:graphDefaults.names,sequence:graphDefaults.sequence,...patch}
  }
  if(patch.scenario==='multi'&&p.scenario!==patch.scenario){
    const policy=['avoid','renew'].includes(p.policy)?'raw':p.policy
    return {paths:'A B\nB A\nA',names:'A=2 B=1',sequence:extraHolder.order.join(' '),policy,...patch}
  }
  if(patch.scenario==='devices'&&p.scenario!=='devices')return {sequence:devices.order.join(' '),...patch}
  const dining=(patch.scenario??p.scenario)==='dining'
  if(dining&&(p.scenario!=='dining'||patch.n!=null&&patch.n!==p.n)){
    const count=Number(patch.n??p.n)
    if(Number.isInteger(count)&&count>=2&&count<=10)return {sequence:philosophers(count).order.join(' '),...patch}
  }
  return patch
}
export function graphSimulation(p:Params):Run{
  if(p.scenario==='starve')return diagnosisRun({...diagnosticLab.defaults,scene:'priority',high:'18',intervention:p.intervention})
  const policy=p.policy as ResourcePolicy, dining=p.scenario==='dining'
  const config:ClaimConfig=dining?philosophers(integer(p.n,'人数',2,10),policy):
    p.scenario==='devices'?{...devices,policy}:readClaims(p.paths,p.names,p.sequence,policy)
  if(p.sequence.trim())config.order=resourceOrder(p.sequence)
  else config.order=[]
  if(p.scenario==='pair'||p.scenario==='multi'){
    config.shareable=[0]
    if(on(p.saveable))config.reversible=config.names.map((_,i)=>i)
  }
  config.cpu=p.cpu==='RR'?'RR':'FCFS'
  config.reserve=!dining
  const sim=resourceSim(config),visible=policy!=='ignore'||on(p.checking)
  const data:GraphData={kind:'resources',sim,visible,philosopher:dining}
  const steps:Step[]=sim.steps.map((s,i)=>{
    const formatted=s.paths.map(path=>path.map(k=>config.names[k]).join(' → '))
    const status=s.error?'协议违例':s.unresolved.length?'死锁':s.cycleEdges.length?'有环可消去':s.risky?'潜在风险':'可推进'
    const actor=s.actor==null?'初始':'P'+s.actor
    const cycle=s.cycles.map(v=>v.map(i=>'P'+i).join(' → ')).join('、')
    const q=s.unresolved.length?'dead':s.cycleEdges.length?'reducible':s.risky?'claim':'clear'
    const result=q==='dead'?'以当前请求逐行消去后仍有持有者。':q==='reducible'?`虽然存在环，仍能依次消去 ${s.reduction.map(p=>'P'+p).join(' → ')}。`:q==='claim'?'声明边包含未来申请，此时暂缓并不构成实边死锁。':'没有不可消去的持有者。'
    const reason=s.reason+(s.requestedActor!=null?s.requestedActor===s.actor?' 按指定的调度前缀执行。':'':p.cpu==='RR'?' 每动作轮转 CPU。已有实例继续由原线程持有。':' 不抢占，只有受阻或执行结束时才让出 CPU。')
    const from=sim.steps.slice(1,i+1).map(e=>e.requestedActor??e.actor).join(' ')
    return {
      title:`${actor} · ${s.action}`,label:s.action,actor,
      reason,eligible:s.legal.map(v=>'P'+v),reads:['已占','申请','可用'],
      state:{指定执行者:s.requestedActor==null?'自动':'P'+s.requestedActor,实际执行者:actor,已占:s.state.held.flat(),申请:s.state.pending.flat(),可用:s.free,预留:s.state.reserved,顺序:formatted.join(' / '),PC:s.state.pc,完成:s.state.done.map(Number),队列:s.state.deferred.map(Number),回滚:s.state.rollbacks,完成轮数:s.state.meals,恢复声明:s.state.claimedAt},
      rule:'资源边表示已经获得，实线请求表示仍在等待，虚线声明只表示潜在需求。一个实例只分给一位持有者。多实例需再按向量消去。',
      metrics:[metric('已完成',s.state.done.filter(Boolean).length,'个'),metric('就绪选择',s.legal.length,'个'),metric('占而不用',s.state.idleInstances,'实例步','逐步累加未集齐时持有的实例数，批量预占时统计尚未用到的部分。'),metric('检测',visible?status:'未检查',undefined,visible?result:'按下手动检测后再判断。')],
      panels:[
        table('程序与持有状态',['进程','申请顺序','已占','当前请求'],formatted.map((v,j)=>['P'+j,v,s.state.held[j].join(' '),s.state.pending[j].join(' ')])),
        flow('等待边',s.waits.map(([a,b])=>cell('P'+a,'等待 P'+b)),visible?cycle:'未检查')
      ],
      question:pick('仅就当前实边和未满足请求，可以判定什么？',q,values({dead:'死锁',reducible:'有环但可消去',claim:'仅声明风险',clear:'尚无死锁'}),result,'先区分资源的实际持有者和潜在声明。','多实例情况下先寻找可以归还资源的持有者。'),
      transfers:[
        jump('OS-07.5','用当前请求做矩阵消去',{scenario:'matrix',total:sim.config.capacity.join(' '),allocation:s.state.held.map(v=>v.join(' ')).join('\n'),request:s.state.pending.map(v=>v.join(' ')).join('\n'),method:'one',reclaim:'',order:''},'传入当前时刻的 Allocation、Request 和实例总量。零持有者直接标记，共享对象按逻辑读引用计数。','资源矩阵'),
        ...(dining?[
        jump('OS-07.1','送往等待图',{...graphDefaults,scenario:'dining',n:p.n,sequence:from,policy},'把人数、资源协议与选择前缀复制到等待图，逐步重演。','资源状态',i),
        ...(p.n==='5'?[jump('OS-B','诊断五人用餐',{scene:'dinner',intervention:policy==='reorder'?'rank':policy==='batch'?'batch':'none'},'用标准五人次序重建干预对照。源台的自选动作仅保留在源台。','五人用餐',i)]:[])]:[]),
        ...(i?[jump('OS-05.1','比较 CPU 排序',{jobs:resourceJobs(sim.steps,i),policy:p.cpu==='RR'?'RR':'FCFS',quantum:'1',ink:'demo'},'截至当前每次执行按 1 ms 计，含申请、阻塞尝试、归还和回滚。只传入执行过的进程。CPU 抢占不能撤销锁。','CPU 负载')]:[])
      ],
      tags:[s.action,visible?status:'未检查']
    }
  })
  const transfers=[
    jump('OS-07.2','改变资源协议',{...graphDefaults,...Object.fromEntries(Object.keys(graphDefaults).filter(k=>p[k]!=null).map(k=>[k,p[k]])),policy:'batch'},'保留原申请顺序，尝试一次成组获得全部需求。','资源协议'),
    ...(p.scenario==='devices'?[jump('OS-13.4','查看打印暂存',{model:'spool',printMs:'8'},'打印机保持物理独占。以两个打印任务、每份 8 ms 的示范负载观察用户提交与实际输出的不同步。','设备类型')]:[])
  ]
  return trace('allocation',steps,{data,transfers,notes:['指定进程前缀优先于自动策略，FCFS 延续上一个可执行进程，RR 每一次申请、使用或归还后轮换。两种策略均不转移锁。单实例上，持有并等待形成的实边环足以判定死锁。多实例仍需消去。声明边的风险仅用于提前暂缓。','图上的“占而不用”单位为实例步，用来比较协议开销，不映射真实耗时。']})
}

export const graphLab:Lab={
  ...intro('07.1','资源分配图、等待图与矩阵消去',['双进程轨迹','申请与持有','必要条件','多实例有环反例','五人等待环','饥饿与死锁'],'07-PPTX 5–37；07-PDF 5–19','resources'),
  title:'一次调度改变怎样形成死锁',subtitle:'WAIT-FOR GRAPH',unit:'步',defaults:{...graphDefaults},fields:graphFields,cursor:2,Board:ResourceBoard,
  presets:[
    {name:'各持一个再交叉请求',params:{...graphDefaults},cursor:2},
    {name:'P0 先完成',params:{...graphDefaults,sequence:'0 0 0 1 1 1'},cursor:3},
    {name:'环保留，多一个 A',params:{...graphDefaults,scenario:'multi',names:'A=2 B=1',paths:'A B\nB A\nA',sequence:'0 1 2 0 1'},cursor:5,kind:'反例'},
    {name:'CPU 自动连续执行',params:{...graphDefaults,sequence:'',cpu:'FCFS'},cursor:3},
    {name:'CPU 每步轮换',params:{...graphDefaults,sequence:'',cpu:'RR'},cursor:2},
    {name:'五人各持左筷',params:{...graphDefaults,scenario:'dining',sequence:'0 1 2 3 4 0 1 2 3 4'},cursor:5},
    {name:'持续插队的有限观察',params:{...graphDefaults,scenario:'starve'},cursor:10}
  ],solve:graphSimulation,quickPatch:graphPatch
}
export const protocolLab:Lab={
  ...intro('07.2','相同请求下的协议与动态试批',['全取或重试','可保存资源抢占','资源排序','声明边安全试批','只读共享','检测与忽略'],'07-PPTX 5–37；07-PDF 24–36','resources'),
  title:'预防、避免、检测分别改变哪一步',subtitle:'RESOURCE PROTOCOL',unit:'步',
  defaults:{...graphDefaults,policy:'avoid'},cursor:2,fields:graphFields,Board:ResourceBoard,
  presets:[
    {name:'声明边试批',params:{...graphDefaults,policy:'avoid'},cursor:2},
    {name:'只读 A 可共享',params:{...graphDefaults,policy:'share'},cursor:4},
    {name:'启动前全取',params:{...graphDefaults,policy:'batch'},cursor:2},
    {name:'放下再申请',params:{...graphDefaults,policy:'retry'},cursor:3},
    {name:'可保存现场',params:{...graphDefaults,policy:'save',saveable:'1'},cursor:3},
    {name:'回滚可保存的受阻者',params:{...graphDefaults,policy:'victim',saveable:'1'},cursor:4},
    {name:'打印到一半不能回滚',params:{...graphDefaults,scenario:'devices',policy:'save',sequence:'0 1 0'},cursor:3,kind:'反例'},
    {name:'从 12 申请 5',params:{...graphDefaults,scenario:'devices',policy:'ordered',sequence:'0 1 0'},cursor:3,kind:'反例'},
    {name:'违序后让出打印机',params:{...graphDefaults,scenario:'devices',policy:'repair',sequence:'0 1 0'},cursor:4},
    {name:'按编号重排',params:{...graphDefaults,scenario:'devices',policy:'reorder',sequence:'0 1 0'},cursor:3},
    {name:'只在手动时检测',params:{...graphDefaults,policy:'ignore'},cursor:4}
  ],solve:graphSimulation,quickPatch:graphPatch
}
