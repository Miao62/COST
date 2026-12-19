import type {Lab,Params,Run,Panel} from '../core/types'
import {DiagnosisBoard} from './DiagnosisBoard'
import {slowDevice,thrash} from '../osmem/scenarios'
import {fullBuffer,bufferProgram,runPV} from './semaphore'
import {agingSet,parseJobs,schedule} from './scheduler'
import {philosophers,resourceJobs,resourceSim} from './resources'
import {fmt,integer,sum} from './numbers'
import {action,cell,field,flow,grid,intro,jump,metric,panel,pick,table,trace,values,type Step} from './trace'
export const scenes={buffer:'现场 A · 两条线程',priority:'现场 B · 一条长队',pages:'现场 C · 磁盘很忙',device:'现场 D · CPU 空闲',dinner:'挑战 · 五个进程'}
export const responses:Record<string,string>={
  none:'没有改动',order:'交换 P 的次序',quantum:'只缩短 CPU 时间片',aging:'启用老化与公平队列',frames:'增加到 6 帧',
  serial:'限制并发',irq:'推进至 IRQ',lost:'丢失通知',recover:'超时后补偿',rank:'按资源编号',batch:'整组申请'
}
export const actions:Record<string,string[]>={buffer:['order','quantum'],priority:['aging'],pages:['frames','serial'],device:['irq','lost','recover'],dinner:['rank','batch','quantum']}
const choices=values({lock:'循环依赖',starve:'长期等待风险',thrash:'反复换页',normal:'还有未来事件',lost:'通知未抵达',ok:'可继续推进'})
function diagnose(p:Params):Run{
  const intervention=actions[p.scene]?.includes(p.intervention)?p.intervention:'none'
  const question=(answer:string,why:string)=>pick('根据证据，哪种解释最合适？',answer,choices,why,'先检查 PC、阻塞条件、资源归属、换页率和待处理请求。','等待时长、CPU 空闲或磁盘忙都不能单独证明死锁。')
  if(p.scene==='buffer'){
    const n=integer(p.size,'缓冲容量',1,12)
    const repaired=intervention==='order'
    const bad=fullBuffer(n,true)
    const run=intervention==='quantum'
      ?runPV(bufferProgram(n,true).program,[...Array<string>(5*n).fill('P'),'P','C','P','C'])
      :fullBuffer(n,!repaired)
    const rows=[run.initial,...run.steps.map(e=>e.after)]
    const steps:Step[]=rows.map((s,i)=>{
      const e=run.steps[i-1],last=i===rows.length-1,stuck=last&&run.stop==='无可执行线程'
      const count=s.buffer.filter(v=>v!==null).length
      return {
        state:{PC:s.threads.map(t=>t.pc),等待:s.threads.map(t=>t.blocked??'—'),mutex:s.sem.mutex.owner??'',槽:s.buffer.map(v=>String(v??'·')),取走:s.taken},actor:e?.actor,reads:['mutex','槽','等待'],
        title:e?e.actor+' · '+e.instruction:'设备与进程现场',label:e?.instruction??'起点',reason:e?.reason??'先看每条线程是否能继续执行，再尝试干预。',
        panels:[
          table('两条线程的下一条指令',['线程','PC','下一条','等待对象','持有互斥锁'],s.threads.map(t=>[t.id,t.pc+1,t.blocked?'唤醒后 '+(t.code[t.pc]??'结束'):t.code[t.pc]??'结束',t.blocked??'—',s.sem.mutex.owner===t.id?'是':'否'])),
          panel('memory','环形槽位',s.buffer.map((x,j)=>cell(x===null?'空':'#'+x,'槽 '+j,x===null?'dim':'blue'))),
          grid('许可和等待者',Object.values(s.sem).map(v=>cell(v.name+' = '+v.value,v.waiting.join(' → ')||'无人等待')),3),
          panel('queue','谁能提供下一份许可',s.threads.flatMap(t=>t.blocked?[cell(t.id+' 等 '+t.blocked,t.blocked==='mutex'?'需 '+(s.sem.mutex.owner??'原持有者')+' 释放 mutex':t.blocked==='empty'?'需 C 取出后 V(empty)':'需 P 写入后 V(full)')]:[cell(t.id,t.pc===t.code.length?'已结束':'下一条可执行')]))
        ],
        question:question(stuck?'lock':'ok',stuck?'P 持有 mutex 等 empty，C 取得 full 后等 mutex。缩短时间片不会释放互斥锁。':'按当前指令与许可，仍有可运行者或本轮已完成。'),
        metrics:[metric('已写',s.written.length,'件'),metric('已消费',s.taken.length,'件'),metric('槽位',count+'/'+n),metric('策略',intervention==='quantum'?'短片':repaired?'先取空位':'原次序')],
        tags:[stuck?'无可执行线程':e?.kind??'开始']
      }
    })
    return trace('diag-buffer',steps,{summary:[metric('原消费',bad.state.taken.length),metric('新消费',run.state.taken.length),metric('本轮写入',run.state.written.length)],transfers:[
      jump('OS-06.3','回到 PV 程序',{scenario:'buffer',size:p.size,wrong:repaired?'0':'1',order:run.steps.map(t=>t.actor).join(' ')},'保留容量、锁序与已执行的选线程次序。生产者先装满，再次申请。','缓冲区程序',n*5)
    ]})
  }
  if(p.scene==='priority'){
    const n=integer(p.high,'高优先级到达数',2,30)
    const input=agingSet(n), jobs=parseJobs(input)
    const aging=intervention==='aging'?integer(p.period,'老化周期',1,100):0
    const baseline=schedule(jobs,{policy:'PRIO'})
    const run=schedule(jobs,{policy:'PRIO',aging})
    const steps:Step[]=run.slices.map((s,i)=>{
      const l=s.jobs[0],done=s.jobs.slice(1).filter(j=>j.end!==null).length
      const risk=l.first===null&&done>0
      return {
        tick:s.t,state:{CPU:s.cpu??'',L:l.status,等待:l.waited,优先级:l.priority,完成:done},reads:['L','优先级','等待'],actor:s.cpu??'空闲',
        title:'就绪者与完成者',label:s.cpu??'结束',reason:`L 在就绪队列累计 ${l.waited} ms。高优先级任务已完成 ${done} 个。观察窗有限。`,
        panels:[
          flow('单核与低优先级请求',[cell('CPU',s.cpu??'空闲','blue'),cell('L',l.status,'gold'),cell('已完成 H',String(done))]),
          table('就绪候选',['任务','剩余','有效优先级','累计等待'],s.jobs.filter(j=>j.status==='ready'||j.status==='run').map(j=>[j.id,j.left,j.priority,j.waited])),
          grid('派遣次序',[cell('优先级',String(l.priority)),cell('同级','先入队先选'),cell('L 等待',l.waited+' ms'),cell('H 完成',String(done))],4)
        ],metrics:[metric('L 首次执行',l.first??'尚未','ms'),metric('L 等待',l.waited,'ms'),metric('高优先完成',done),metric('老化',aging||'关')],
        question:question(risk?'starve':'ok',risk?'高优先级任务在持续完成，L 有资格执行却迟迟得不到 CPU。这是有限样本中的长期等待风险。':'检查 L 是否已获得执行机会。')
      }
    })
    return trace('diag-priority',steps,{data:{end:run.tasks[0].end},unit:'ms',continuous:true,summary:[metric('原 L 首次',baseline.tasks[0].first??'—','ms'),metric('新 L 首次',run.tasks[0].first??'—','ms')],
      lanes:[{name:'CPU',segments:run.spans.map(s=>({start:s.start,end:s.end,label:s.id,tone:s.id==='L'?'gold':'blue'}))}],
      transfers:[jump('OS-05.2','在调度台复核',{jobs:input,scenario:'timeline',policy:'PRIO',aging:String(aging),ink:'demo'},'保留低优先级任务、同一批短作业与老化周期。','作业队列')]})
  }
  if(p.scene==='pages'){
    const count=integer(p.count,'每个进程的访问数',3,64)
    const baseline=thrash(4,false,count)
    const result=thrash(intervention==='frames'?6:4,intervention==='serial',count)
    const steps:Step[]=result.steps.map((s,i)=>{
      const faults=sum(s.faults),ratio=faults/(i+1)
      const refaults=result.steps.slice(0,i+1).filter((v,j)=>!v.hit&&result.steps.slice(0,j).some(w=>v.pid===w.pid&&v.page===w.page)).length
      const risk=refaults>0&&ratio>0.75
      return {
        tick:s.end,state:{归属:s.pid,页:s.page,帧:s.frames,缺页:s.faults,换页时长:faults*5,有效访问:i+1},reads:['帧','缺页'],actor:s.pid,requestId:!s.hit?'pg-'+i:undefined,
        title:`${s.pid} 访问页 ${s.page}`,label:s.hit?'命中':'缺页',reason:`${s.hit?'本次直接访问。':s.evicted?'替换 '+s.evicted+'，然后重试。':'首次装入，随后重试。'}有效访问耗时 1 ms，缺页额外 5 ms。`,
        panels:[
          panel('memory','物理帧',s.frames.map((v,j)=>cell(v||'空','F'+j,j===s.slot?'gold':v?'blue':'dim')),undefined,Math.min(6,s.frames.length)),
          table('按进程隔离页号',['进程','驻留帧','累计缺页','窗口工作集'],['A','B'].map((id,j)=>[id,s.allocation[j],s.faults[j],s.wss[j].join(' · ')||'—'])),
          flow('设备负载',[cell('换页 I/O',faults+' 次','purple'),cell('普通文件 I/O','0 次'),cell('已完成',i+1+' 次访问','blue')]),
          grid('累计证据',[cell('缺页率',fmt(ratio*100,1)+'%'),cell('已访问页再缺页',String(refaults)),cell('已耗时',s.end+' ms')],3)
        ],
        metrics:[metric('有效工作',i+1,'ms'),metric('换页',faults*5,'ms'),metric('文件 I/O',0,'次'),metric('缺页率',fmt(ratio*100,1),'%')],
        question:question(risk?'thrash':'ok',risk?'每进程循环访问三页，分配两帧时本地 LRU 反复淘汰仍需使用的页。':'启动时的冷缺页本身不足以判定抖动。'),
        tags:[s.hit?'命中':'缺页']
      }
    })
    return trace('diag-page',steps,{unit:'ms',continuous:true,summary:[metric('相同访问数',count*2),metric('原历时',baseline.elapsed,'ms'),metric('新历时',result.elapsed,'ms'),metric('新缺页',sum(result.faults),'次')],
      transfers:[jump('OS-09.5','在工作集台复核',{frames:intervention==='frames'?'6':'4',active:intervention==='serial'?'serial':'both',rule:'equal',count:p.count,a:'0 1 2',b:'0 1 2',io:'5',work:'1'},'保留各自三页引用循环、帧数、并发度及每次缺页额外 5 ms。','引用负载')],
      lanes:[{name:'CPU',segments:result.steps.map(s=>({start:s.end-1,end:s.end,label:s.pid,tone:'blue'}))},
        {name:'换页 I/O',segments:result.steps.flatMap(s=>s.hit?[]:[{start:s.at,end:s.end-1,label:s.pid+s.page,tone:'purple' as const}])}]})
  }
  if(p.scene==='device'){
    const latency=integer(p.latency,'设备时延',1,10000),timeout=integer(p.timeout,'超时',latency,100000)
    const lost=['lost','recover'].includes(intervention)
    const result=slowDevice(lost,intervention==='recover',latency,timeout)
    const steps:Step[]=result.steps.map((s,i)=>{
      const missing=s.kind==='IRQ 丢失'||s.kind==='超时'
      const pending=s.t<latency?cell('设备完成',latency+' ms'):
        s.kind==='DMA 完成'?cell('检查通知路径',s.t+' ms · 同刻'):
        s.kind==='IRQ 丢失'?cell('超时检测',timeout+' ms'):
        s.state==='Ready'?cell('调度点',s.t+' ms · 同刻'):cell(s.kind,'刚处理')
      return {
        tick:s.t,state:{状态:s.state,请求:s.id,动作:s.kind,时刻:s.t},reads:['状态','动作'],actor:'T1',requestId:s.id,
        title:`${s.id} · ${s.kind}`,label:s.kind,reason:s.kind==='阻塞'?`驱动已提交请求。队列中下一次设备事件计划在 ${latency} ms。`:s.reason,
        panels:[
          flow('一次请求的通知链',[cell('T1',s.state),cell('请求',s.id,'purple'),cell('控制器',s.t>=latency?'完成位 = 1':'处理中','gold'),cell('CPU',s.state==='Running'?'T1':'空闲')]),
          panel('queue','事件队列',[pending]),
          grid('设备寄存器',[cell('请求标识',s.id),cell('当前时刻',s.t+' ms'),cell('通知计数',String(result.steps.slice(0,i+1).filter(e=>e.kind==='IRQ').length))],3)
        ],
        metrics:[metric('DMA 完成',s.t>=latency?'是':'否'),metric('已收 IRQ',result.steps.slice(0,i+1).filter(e=>e.kind==='IRQ').length),metric('有效返回',s.kind==='获调度'?1:0)],
        question:question(missing?'lost':s.t<latency&&s.state==='Waiting'?'normal':'ok',missing?'设备已置完成位，但通知路径未完成。可在超时后核对请求 ID，再补办通知。':s.t<latency?'还有未来的设备完成事件，不能由 CPU 空闲推出死锁。':s.kind==='DMA 完成'?'先处理同刻的通知事件。设备完成位刚刚置位，此时尚不能判定通知丢失。':'按请求 ID 确认完成后，线程还要经过就绪、派遣。')
      }
    })
    return trace('diag-device',steps,{unit:'ms',summary:[metric('IRQ',result.irq,'次'),metric('完成',Number(result.completed),'次')],transfers:[
      jump('OS-13.3','比较等待方式',{mode:'block',arrival:p.latency,bytes:'3',request:'8',dispatch:'0'},'保留设备完成时延，目标实验按正常通知重新比较入口语义。','请求时延')
    ]})
  }
  const policy=intervention==='rank'?'reorder':intervention==='batch'?'batch':'raw'
  const config=philosophers(5,policy)
  if(intervention==='quantum')config.order=[0,1,2,3,4,4,3,2,1,0]
  const run=resourceSim(config)
  const steps:Step[]=run.steps.map((s,i)=>{
    return {
      state:{持有:s.state.held.flat(),等待:s.state.pending.flat(),完成:s.state.meals},reads:['持有','等待'],actor:s.actor==null?'初始':'P'+s.actor,
      title:'五人的申请程序',label:s.action,reason:s.reason,
      panels:[
        table('等待与持有',['进程','持有筷子','请求筷子','进餐次数'],s.state.held.map((row,p)=>['P'+p,row.flatMap((v,k)=>v?['C'+k]:[]).join('、')||'—',s.state.pending[p].flatMap((v,k)=>v?['C'+k]:[]).join('、')||'—',s.state.meals[p]])),
        panel('queue','等待边',s.waits.length?s.waits.map(([a,b])=>cell('P'+a,'等 P'+b)):[cell('空')]),
        grid('已完成进餐',[cell('次数',String(sum(s.state.meals))),cell('待执行',s.legal.map(p=>'P'+p).join(' · ')||'无')],2,'单次成功进餐不能证明不公平调度下永远不会有饿着的人。')
      ],
      question:question(s.unresolved.length?'lock':'ok','每根筷子只有一份。当前请求与持有形成环才能证明此处互等，提前改变资源编号顺序可打断环。'),
      metrics:[metric('已进餐',sum(s.state.meals),'人'),metric('等待边',s.waits.length,'条')],
      transfers:[
        jump('OS-07.1','在资源图中看等待边',{scenario:'dining',policy,n:'5',sequence:run.steps.slice(1,i+1).map(t=>t.requestedActor??t.actor).join(' '),cpu:'RR'},'保留原调度前缀，每根筷子一个实例。','资源快照',i),
        ...(i?[jump('OS-05.1','比较 CPU 时间片',{policy:'RR',quantum:intervention==='quantum'?'1':'2',jobs:resourceJobs(run.steps,i)},'以已执行的资源操作步数估计 CPU 负载，每步自拟 1 ms。只传入执行过的进程，锁的归属仍由源实验判定。','负载')]:[])
      ]
    }
  })
  return trace('diag-dinner',steps,{summary:[metric('有效进餐',sum(run.state.meals),'人')]})
}

export interface DiagnosticInfo {
  kind:'diagnosis'
  scene:string
  intervention:string
  comparison?:Panel
  original:number
}
export function occurrence(scene:string,intervention:string,p:Params){
  if(scene==='buffer'){
    const n=integer(p.size,'缓冲容量',1,12)
    return intervention==='order'?fullBuffer(n,false).steps.length:fullBuffer(n,true).steps.length
  }
  if(scene==='priority'){
    const n=integer(p.high,'高优先级到达数',2,30)
    if(intervention==='none')return Math.min(14,n-1)
    const aging=integer(p.period,'老化周期',1,100)
    const result=schedule(parseJobs(agingSet(n)),{policy:'PRIO',aging})
    return result.slices.findIndex(t=>t.cpu==='L')
  }
  if(scene==='pages'){
    const end=2*integer(p.count,'每进程访问数',3,64)-1
    return intervention==='none'?Math.min(14,end):end
  }
  if(scene==='dinner'){
    if(intervention==='rank')return resourceSim(philosophers(5,'reorder')).steps.length-1
    if(intervention==='batch')return resourceSim(philosophers(5,'batch')).steps.length-1
    return 10
  }
  const lost=['lost','recover'].includes(intervention)
  const steps=slowDevice(lost,intervention==='recover',integer(p.latency,'设备时延',1,10000),integer(p.timeout,'超时',+p.latency,100000)).steps
  return steps.findIndex(s=>s.kind===({none:'阻塞',irq:'IRQ',lost:'超时',recover:'获调度'} as Record<string,string>)[intervention])
}
function outcomes(scene:string,input:Run,changed:Run,lost?:Run) {
  if(lost){
    const runs=[input,lost,changed]
    return table('完整重演 · 同一批输入',['有效工作与成本','正常通知','丢失通知','超时后补偿'],[
      ['收到 IRQ',...runs.map(r=>r.summary![0].value)],
      ['有效返回',...runs.map(r=>r.summary![1].value)],
      ['最后事件 · ms',...runs.map(r=>r.frames.at(-1)!.tick)]
    ],'比较丢失通知与补偿后的有效返回次数。补偿按请求标识核对设备完成位，不会补造硬件 IRQ。')
  }
  const t=(title:string,oldValue:string|number,newValue:string|number)=>[title,oldValue,newValue]
  const old=input.summary!,next=changed.summary!
  const view=(index:number,title:string)=>t(title,old[index].value,next[index].value)
  const rows=scene==='priority'?[view(1,'L 首次执行 · ms'),t('L 完成 · ms',(input.data as {end:number}).end,(changed.data as {end:number}).end)]:
    scene==='pages'?[view(0,'有效访问'),view(3,'换页 I/O'),view(2,'总历时 · ms'),t('普通文件 I/O',0,0)]:
    scene==='device'?[view(0,'收到 IRQ'),view(1,'有效返回'),t('最后事件 · ms',input.frames.at(-1)!.tick,changed.frames.at(-1)!.tick)]:
    scene==='buffer'?[view(1,'已消费'),view(2,'已生产'),t('最后一条动作',input.frames.at(-1)!.label??'—',changed.frames.at(-1)!.label??'—')]:
      [view(0,'完成进餐的人数'),t('资源动作数',input.frames.length-1,changed.frames.length-1)]
  return table('完整重演 · 同一批输入',['有效工作与成本','原现场','干预后'],rows,'比较两次自然结束或再无可执行动作时的累计结果。可返回原现场，再试其他动作。')
}
export function diagnosisRun(p:Params):Run{
  const intervention=actions[p.scene]?.includes(p.intervention)?p.intervention:'none'
  const current=diagnose({...p,intervention})
  const original=occurrence(p.scene,'none',p)
  const info:DiagnosticInfo={kind:'diagnosis',scene:p.scene,intervention,original}
  if(intervention!=='none')info.comparison=outcomes(p.scene,diagnose({...p,intervention:'none'}),current,
    p.scene==='device'&&intervention==='recover'?diagnose({...p,intervention:'lost'}):undefined)
  const controls=grid('从同一份输入重新执行',['none',...actions[p.scene]].map(target=>({
    ...action(target==='none'?intervention==='none'?'原现场':'如果改错了，回到原现场':responses[target],{intervention:target},target===intervention?'当前':'重演',intervention===target?'gold':'blue'),
    seek:occurrence(p.scene,target,p)
  })),Math.min(4,actions[p.scene].length+1))
  for(const f of current.frames)f.panels=[controls,...(f.panels??[]),...(info.comparison?[info.comparison]:[])]
  current.data=info
  return current
}
export const diagnosticLab:Lab={
  ...intro('B','同一规则重演故障与干预',['满缓冲互等','有限观察饥饿风险','抖动与换页 I/O','正常设备与丢失通知','哲学家跨台诊断'],'综合 B，自拟观察窗，复用 Ch05–09、13 模型','classic'),
  title:'为什么系统看起来卡住了？',subtitle:'DIAGNOSIS',unit:'步',cursor:14,Board:DiagnosisBoard,
  quickPatch:(p,edits)=>({...edits,...(edits.scene&&edits.scene!==p.scene?{intervention:'none'}:{})}),
  defaults:{scene:'buffer',intervention:'none',size:'2',high:'22',period:'5',count:'12',latency:'5',timeout:'10'},
  fields:[
    field('scene','切换现场',values(scenes),{hint:'在主图中逐一试验当前现场适用的干预。'}),
    field('size','槽位数',undefined,{when:p=>p.scene==='buffer'}),field('high','高优先任务总数',undefined,{when:p=>p.scene==='priority'}),
    field('period','老化周期 · ms',undefined,{when:p=>p.scene==='priority'}),
    field('count','每进程访问数',undefined,{when:p=>p.scene==='pages'}),field('latency','设备时延 · ms',undefined,{when:p=>p.scene==='device'}),
    field('timeout','通知超时 · ms',undefined,{when:p=>p.scene==='device'})
  ],
  presets:Object.entries(scenes).map(([scene,name])=>({name,params:{scene,intervention:'none'},cursor:scene==='device'?1:scene==='dinner'?10:14})),
  solve:diagnosisRun
}
