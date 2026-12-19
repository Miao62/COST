import type {Params,Tone} from '../core/types'
import {integer,nth} from './numbers'
import {parseJobs,schedule} from './scheduler'
import {action,cell,flow,grid,jump,metric,numberQuestion,table,trace,type Step} from './trace'

export type Contend='spin'|'block'|'adaptive'
export const lockStyles={spin:'持续自旋',block:'立即阻塞',adaptive:'自适应锁'}

export function lockBudget(style:Contend,hold:number,gap:number,park:number,background:number){
  integer(hold,'剩余持锁计算',1,40)
  integer(gap,'持锁者离核',0,40)
  integer(park,'登记等待和恢复各耗时',1,8)
  integer(background,'后台工作量',1,90)
  const release=gap+hold
  // CPU0 is independent. On CPU1 C outranks B, parks before its real work
  // or remains scheduled until CPU0 releases. A wake is modelled by a
  // blocked interval, which may end before background work completes.
  const spin=style==='spin'||style==='adaptive'&&gap===0
  const sleep=Math.max(0,release-park)
  const bursts=spin?[release+1]:sleep?[park,sleep,park+1]:[park*2+1]
  const jobs=`C 0 ${bursts.join('/')} 0\nB 0 ${background} 1`
  const run=schedule(parseJobs(jobs),{policy:'PPRIO'})
  const first=run.tasks[0].end!-1
  const active=sumBefore(run.timeline.filter(x=>x.id==='B'),release)
  const empty=run.timeline.filter(x=>x.type==='Idle').reduce((v,s)=>v+s.end-s.start,0)
  return {style,jobs,run,release,first,spin,spun:spin?release:0,system:spin?0:park*2,active,empty}
}
function sumBefore(xs:{start:number;end:number}[],t:number){
  return xs.reduce((s,x)=>s+Math.max(0,Math.min(t,x.end)-x.start),0)
}
export function lockTiming(p:Params){
  const hold=integer(p.hold,'持锁者工作',1,40),gap=integer(p.gap,'持锁者离核',0,40)
  const park=integer(p.park,'休眠成本',1,8),background=integer(p.background,'后台工作',1,90)
  const compare=(Object.keys(lockStyles) as Contend[]).map(k=>lockBudget(k,hold,gap,park,background))
  const active=compare.find(x=>x.style===p.style)!
  const max=Math.max(...compare.map(x=>x.run.elapsed))
  const phase=(r:typeof active,t:number)=>{
    const row=r.run.timeline.find(x=>x.start<=t&&x.end>t)
    return !row?'结束':row.type==='Idle'?'空闲':row.id==='B'?'B 计算':t>=r.first?'C 执行':r.spin?'自旋':t<park?'登记等待':'恢复'
  }
  const steps:Step[]=nth(max+1).map(t=>{
    const own=t<gap?'离核':t<active.release?'持锁执行':'已释放'
    const states=compare.map(r=>phase(r,t))
    return {
      tick:t,state:{持锁者:own,争用核心:states,释放:t>=active.release,后台进度:compare.map(r=>sumBefore(r.run.timeline.filter(x=>x.id==='B'),t))},reads:['争用核心','释放','持锁者'],
      actor:phase(active,t),title:'双核锁争用 · '+lockStyles[active.style],label:phase(active,t),
      reason:active.spin?'争用者 C 在另一个核心占用 CPU，等待锁可用。自适应模式在持锁者正运行时采用该路径。':
        'C 登记等待后让出 CPU，可以运行后台 B。唤醒后通过恢复步骤才进入临界区。',
      panels:[
        flow('两核同时推进',[cell('CPU 0 · L',own,'purple'),cell('锁',t>=active.release?'L 已归还':'由 L 持有','gold'),cell('CPU 1 · C / B',phase(active,t),'blue')]),
        grid('改变持锁者的调度状态',[action('正在运行',{gap:'0'}),action('离核 5 ms',{gap:'5'}),action('临界区缩短',{hold:'1'})],3),
        table('每行都是独立的 CPU 1 轨迹',['策略','当前','已自旋','后台已执行','C 首次有效工作'],compare.map(r=>[
          action(lockStyles[r.style],{style:r.style},undefined,r.style===p.style?'gold':'dim'),phase(r,t),Math.min(t,r.spun),sumBefore(r.run.timeline.filter(x=>x.id==='B'),t),t>=r.first?r.first:'—'
        ]),'C 优先级高于 B。自适应锁在首次争用时检查 L 是否正在运行。锁一旦释放，C 需要 1 ms 完成临界区。')
      ],
      metrics:[metric('持锁者',own),metric('已自旋',Math.min(t,active.spun),'ms'),metric('C 有效开始',t>=active.first?active.first:'—','ms')],
      question:numberQuestion('L 释放锁之前，后台 B 能获得几毫秒 CPU？',active.active,'ms','只数 CPU 1 在 L 释放锁以前真正执行 B 的区间，C 登记与恢复的开销不能算给 B。')
    }
  })
  const tones:Record<string,Tone>={'自旋':'gold','B 计算':'blue','C 执行':'green','登记等待':'purple','恢复':'purple','空闲':'striped'}
  return trace('lock-time',steps,{unit:'ms',continuous:true,lanes:[
    {name:'CPU 0',segments:[...(gap?[{start:0,end:gap,label:'离核',tone:'striped' as const}]:[]),{start:gap,end:active.release,label:'L 持锁',tone:'purple'}]},
    ...compare.map(r=>({name:lockStyles[r.style],segments:nth(r.run.elapsed).map(t=>({start:t,end:t+1,label:phase(r,t),tone:tones[phase(r,t)]}))}))
  ],summary:[metric('自旋 CPU',active.spun,'ms'),metric('登记与恢复',active.system,'ms'),metric('释放前 B 工作',active.active,'ms'),metric('C 首次执行',active.first,'ms')],
    transfers:[jump('OS-05.1','查看争用核心的调度',{jobs:active.jobs,policy:'PPRIO'},'仅复制 CPU 1 的 C 与 B。C 的等待时长由另一个核心持锁时间导出，在目标台以独立阻塞段表现。','CPU 与等待')],
    notes:['教学双核情形，CPU 0 上 L 可能先离核再继续。CPU 1 上 C 比 B 优先。登记等待和恢复各花一个可调成本。若锁提前释放，登记结束后直接恢复。']})
}
