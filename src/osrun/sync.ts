import type {Lab, Lane, Params, Run} from '../core/types'
import { ThreadBoard, type Execution } from './ThreadBoard'
import {enumerate, legal, pairKey, pairMachine, pairOrder, raceMachine, raceOrder, walk, type RaceKind, type RaceLock, type Side} from './interleave'
import {check, fmt, integer, integers, list, nth, sum} from './numbers'
import {lockStyles,lockTiming} from './lockTimeline'
import {lockNames, lockRun, phaseNames, type LockKind} from './locks'
import {advancePV, bufferProgram, canRun, dagRun, expressionGraph, forkGraph, parseOp, parseProgram, reservations, runPV, type SemaphoreMode} from './semaphore'
import { action, cell, field, flow, grid, intro, jump, metric, numberQuestion, on, panel, pick, table, trace, values, yesNo, type Step } from './trace'

const actorTracks=(ids:string[],actions:{id:string;op:string}[]):Lane[]=>ids.slice(0,4).map((name,i)=>({name,segments:actions.flatMap((a,j)=>a.id===name?[{start:j+1,end:j+2,label:a.op,tone:i%2?'purple' as const:'blue' as const}]:[])}))
const names=['P','C']
const sides=[0,1] as const
const no=(n:number|null)=>n==null?'—':String(n)
export function raceRun(p:Params):Run{
  const machine=raceMachine(integer(p.value,'共享初值',-10000,10000),p.kind as RaceKind,p.lock as RaceLock,p.mode==='line')
  const r=walk(machine,raceOrder(p.order),true,false)
  const all=enumerate(machine,s=>String(s.shared))
  const steps:Step[]=[machine.initial,...r.actions.map(e=>e.after)].map((s,i)=>{
    const action=r.actions[i-1], actor=action?names[action.actor]:'初态'
    const following=r.actions[i], options=legal(machine,s)
    const q=following?.after.shared??s.shared, seq=r.order.slice(0,i)
    const context:Execution={
      kind:'thread',mode:'race',initial:{order:''},
      reads:r.actions.slice(0,i).flatMap((entry,k)=>{
        if(entry.before.pc[entry.actor]!==0)return []
        const origin=entry.before.source
        return [{origin,reader:names[entry.actor]+'1',sourceTick:r.actions.slice(0,k).findIndex(t=>t.after.source===origin&&t.before.source!==origin)+1,readTick:k+1}]
      }),
      threads:sides.map(side=>({
        id:names[side],pc:s.pc[side],code:machine.instructions[side],
        register:`R${side} = ${no(s.registers[side])}　来自 ${s.origin[side]}`,
        status:s.pc[side]===machine.instructions[side].length?'完成':options.includes(side)?'可运行':'锁外等待',
        next:options.includes(side)?{order:seq+side}:undefined
      })),
      centre:[
        {name:'P · R0',value:no(s.registers[0]),sub:`来自 ${s.origin[0]}`},
        {name:'共享 '+p.kind,value:String(s.shared),sub:'最近写 '+s.source},
        {name:'C · R1',value:no(s.registers[1]),sub:`来自 ${s.origin[1]}`}
      ],
      steps:r.actions.slice(0,i).map(e=>names[e.actor]+e.after.pc[e.actor]),
      results:all.outcomes.map(o=>({...o,patch:{order:o.witness}})),
      reason:p.mode==='line'?'整句原子':'每条微指令原子'
    }
    const target=following ? `接着执行 ${names[following.actor]}${following.after.pc[following.actor]}，共享值是多少？`:'此次交错最后的共享值是多少？'
    return {
      tick:i,actor,data:context,label:actor+(action?s.pc[action.actor]:''),
      title:action?`${actor} · ${action.name}`:'两条线程都能先走',
      reason:action?.evidence??'点左、右指令带的当前行，选择接下来执行的线程。每条指令只推进对应 PC。',
      state:{共享值:s.shared,R0:s.registers[0],R1:s.registers[1],P_PC:s.pc[0],C_PC:s.pc[1],锁:s.owner,来源:s.source},
      reads:action?.reads,eligible:options.map(j=>names[j]),rule:'顺序一致。每次仅推进一个已选择的原子操作，时间片只影响执行顺序。',
      metrics:[metric('共享值',s.shared,undefined,`最近写入 ${s.source}`,'gold'),metric('P 寄存器',no(s.registers[0])),metric('C 寄存器',no(s.registers[1])),metric('持锁者',s.owner===null?'无':names[s.owner])],
      question:numberQuestion(target,q,'',following?.evidence??`最后写入来自 ${s.source}，结果 ${s.shared}。`,'先找本次使用的是共享值还是上次保留的寄存器。','只有写回和整句执行会修改共享值。')
    }
  })
  return trace('race',steps,{lanes:actorTracks(names,r.actions.map(a=>({id:names[a.actor],op:names[a.actor]+a.after.pc[a.actor]}))),
    notes:['抽象教学指令，顺序一致。真实 C/C++ 中普通共享变量的数据竞争属于未定义行为。'],
    transfers:[jump('OS-06.2','比较两种锁',{kind:'peterson',order:r.order},'保留交错中的选择顺序，用它驱动锁的入口代码。','线程调度次序')]})
}
export const raceLab:Lab={
  ...intro('06.1','两线程读改写解释器与全部保序交错',['竞争与丢失更新','20 种交错','微指令原子','锁的作用范围','来源与寄存器'],'06-PPTX 9；06-PDF 5','sync'),
  title:'亲手制造一次丢失更新',subtitle:'RACE · RMW',unit:'步',defaults:{value:'3',kind:'count',lock:'none',mode:'micro',order:'PPCCPC'},cursor:4,Board:ThreadBoard,
  fields:[
    field('kind','程序',[['count','一增一减'],['hits','双增'],['w','双减']]),
    field('value','共享初值'),
    field('lock','互斥范围',[['none','无锁'],['all','读至写'],['write','只锁写回']]),
    field('mode','原子边界',[['micro','微指令'],['line','整句']]),
    field('order','选择顺序',undefined,{hint:'P 与 C 表示两条线程，0 与 1 同义。遇到被锁阻止的选择时先执行合法的一方。'})
  ],
  presets:[
    {name:'最后 C 写回',params:{value:'3',kind:'count',order:'PPCCPC',lock:'none',mode:'micro'},cursor:4},
    {name:'交换最后两步',params:{value:'3',kind:'count',order:'PPCCCP',lock:'none',mode:'micro'},cursor:4},
    {name:'完整串行',params:{value:'3',kind:'count',order:'PPPCCC',lock:'none',mode:'micro'},cursor:3},
    {name:'PDF · 初值 5',params:{value:'5',kind:'count',order:'PPCCPC',lock:'none',mode:'micro'}},
    {name:'hits++ 只锁写回',params:{value:'0',kind:'hits',order:'PPCCPC',lock:'write',mode:'micro'},kind:'反例'},
    {name:'完整临界区',params:{value:'0',kind:'hits',order:'PPCCPC',lock:'all',mode:'micro'}},
    {name:'同一 w 两次减一',params:{value:'2',kind:'w',order:'PPCCPC',lock:'none',mode:'micro'}}
  ],solve:raceRun
}

export function pairRun(p:Params):Run{
  const z=p.z.trim()===''?null:integer(p.z,'z 初值',-10000,10000)
  const m=pairMachine(z,on(p.late1),on(p.late2))
  const r=walk(m,pairOrder(p.order),true,false), all=enumerate(m,pairKey)
  const actorOf=(i:Side)=>'P'+(i+1)
  const states=[m.initial,...r.actions.map(e=>e.after)]
  const steps:Step[]=states.map((s,i)=>{
    const e=r.actions[i-1], next=r.actions[i], ids=legal(m,s)
    const exec:Execution={
      kind:'thread',mode:'pair',initial:{order:''},reason:'每条完整语句原子',
      threads:sides.map(j=>({
        id:actorOf(j),pc:s.pc[j],code:m.instructions[j],register:s.blocked[j]===null?'':'已在 P 后等待许可',
        status:s.halt?'未定义':s.blocked[j]!==null?`等待 S${s.blocked[j]!+1}`:s.pc[j]===6?'完成':'可运行',
        next:ids.includes(j)?{order:r.order.slice(0,i)+j}:undefined
      })),
      centre:[{name:'x',value:no(s.x)},{name:'y',value:no(s.y)},{name:'z',value:no(s.z)},...s.sem.map((v,k)=>({name:'S'+(k+1),value:String(v)}))],
      results:all.outcomes.map(o=>({...o,patch:{order:o.witness}})),
      steps:r.actions.slice(0,i).map(a=>actorOf(a.actor))
    }
    const undefinedRead=!!next?.after.halt
    const nextText=next?`${actorOf(next.actor)} · ${next.name}`:'结束'
    return {
      state:{x:s.x,y:s.y,z:s.z,S1:s.sem[0],S2:s.sem[1],PC1:s.pc[0],PC2:s.pc[1],阻塞:s.blocked.map(v=>v==null?'—':'S'+(v+1)),故障:s.halt??''},
      reads:e?.reads,actor:e?actorOf(e.actor):'初态',data:exec,eligible:ids.map(actorOf),
      title:e?`${actorOf(e.actor)} · ${e.name}`:'两份程序可以独立前进',label:e?actorOf(e.actor):'开始',
      reason:e?.evidence??'拖动 V 与相邻赋值交换，观察同步边限制了哪些交错。两条程序同一行不代表同时发生。',
      rule:'顺序一致，整句原子。P 一次原子操作完成扣减，阻塞后不重复执行；V 最多交给一名等待者。',
      metrics:[metric('x',no(s.x)),metric('y',no(s.y)),metric('z',no(s.z),undefined,z===null?'原题未给初值，任何首次未写先读均停下。':'本轮显式补充 z 初值。'),metric('可运行',ids.length,'条')],
      question:next ? pick(`${nextText} 能读到定义好的操作数吗？`,undefinedRead?'不能':'可以',['可以','不能'],next.evidence,'找变量最近一次写入。','同步点只约束相应前驱和后继。') :
        numberQuestion('在当前同步约束下，穷举有多少种不同的终态或违例？',all.outcomes.length,'种',all.outcomes.map(x=>x.value).join('、'))
    }
  })
  return trace('sync125',steps,{lanes:actorTracks(['P1','P2'],r.actions.map(e=>({id:actorOf(e.actor),op:e.name}))),
    notes:['原题未指定 z，P1 在 V(S1) 之后暂停，P2 可以读到尚未初始化的 z。显式补充 z=0 才能比较所有数字三元组。','穷举的路径含真正的阻塞 P 事件。显示的是可达结果与路径数，不代表概率。']})
}
export const pairLab:Lab={
  ...intro('06.6','两信号量十二条原子语句穷举',['未初始化读','同步边','可达终态与见证','课件第 125 页勘误'],'06-PPTX 125','sync'),
  title:'课件答案列全了吗？',subtitle:'S₁ · S₂',unit:'步',Board:ThreadBoard,cursor:3,
  defaults:{z:'',late1:'0',late2:'0',order:'000111111000'},
  fields:[
    field('z','z 初值',undefined,{hint:'留空保留原题的未指定状态。显式输入 0 后再穷举。'}),
    field('late1','V(S1) 的位置',[['0','写 z 前'],['1','写 z 后']]),
    field('late2','V(S2) 的位置',[['0','更新 z 前'],['1','更新 z 后']]),
    field('order','手动选择次序',undefined,{advanced:true,hint:'P1、P2 或 0、1。被阻塞的选择由下一条可运行指令代替。'})
  ],presets:[
    {name:'原题 · 首次未写先读',params:{z:'',late1:'0',late2:'0',order:'000111111000'},cursor:3,kind:'反例'},
    {name:'显式补充 z = 0',params:{z:'0',late1:'0',late2:'0',order:'000111111000'},cursor:3},
    {name:'先写 z 再 V(S1)',params:{z:'0',late1:'1',late2:'0',order:''},cursor:3},
    {name:'两个 V 都后移',params:{z:'0',late1:'1',late2:'1',order:''},cursor:3}
  ],solve:pairRun
}

export function locksRun(p:Params){
  const kind=p.kind as LockKind
  const out=lockRun(kind,p.order,{only0:on(p.only0),cores:integer(p.cores,'核心数',1,2),ownerScheduled:on(p.active),rounds:integer(p.rounds,'轮数',1,8)})
  const steps:Step[]=[out.initial,...out.steps.map(t=>t.state)].map((s,i)=>{
    const e=out.steps[i-1], next=out.steps[i], order=out.steps.slice(0,i).map(x=>x.actor).join('')
    const states=s.phase.map(v=>phaseNames[v]), available=sides.filter(j=>s.phase[j]!=='sleep'&&s.phase[j]!=='outside'&&!(kind==='irq'&&p.cores==='1'&&s.masked[j===0?1:0]))
    const ended=i===out.steps.length
    return {
      title:e?`T${e.actor} · ${e.op}`:'两条线程争用临界区',label:e?`T${e.actor}`:'开始',
      actor:e?`T${e.actor}`:'初态',eligible:available.map(j=>'T'+j),
      state:{T0:states[0],T1:states[1],flag:s.flag.map(Number),turn:s.turn,lock:s.lock,队列:s.ticket,超越:s.passed,自旋:s.spins,屏蔽:s.masked.map(Number),进入:s.entered},
      reads:['T0','T1','lock','turn','flag'],
      reason:(e?.explanation??'选择任一线程执行入口操作，保留当前前缀。')+(ended?` 本次观察结果为${out.stop}。`:''),
      rule:'顺序一致，每步一次原子读写或一条原子读改写。临界区占用一个教学步骤。有限搜索只能给出本轨迹的证据。',
      metrics:[metric('进入次数',s.entered.join(' / ')),metric('互斥',s.violated?'已破坏':'未见违例',undefined,'不能由有限轨迹证明所有执行。',s.violated?'red':'green'),
        metric('自旋开销',sum(s.spins),'步'),metric('请求后被超越',s.passed.join(' / '),'次','独立累计 T0、T1 本次请求后被其他线程超过的次数。')],
      panels:[
        grid('共享状态与本次原子操作',[cell('flag',s.flag.map(Number).join(' · ')),cell('turn',String(s.turn),'gold'),cell('lock',String(Number(s.lock))),cell('返回',e?.returnValue??'—'),cell('等待队列',s.ticket.map(j=>'T'+j).join(' → ')||'空')],5),
        table('选择线程后从当前现场重新执行',['线程','进入区','临界区','退出区','剩余区','本核中断','局部 key'],sides.map(j=>[
          available.includes(j)&&!s.violated?{...action(`T${j} 走一步`,{order:order+j},'执行','blue'),seek:i+1}:cell('T'+j,'不可执行','dim'),
          ...(['entry','inside','exit','outside'] as const).map(v=>cell((v==='entry'?!['inside','exit','outside'].includes(s.phase[j]):s.phase[j]===v)?states[j]:'—',undefined,s.phase[j]===v?'gold':'dim')),
          s.masked[j]?'已屏蔽':'开启',Number(s.key[j])
        ])),
        flow('三个性质分别检查',[cell('互斥',s.violated?'冲突':'本段未冲突',s.violated?'red':'blue'),cell('空闲让进',ended&&out.stop.includes('空闲')?'失败':'本段未见失败'),cell('有限等待',`被超越 ${s.passed.join('/')} 次`)],'重复状态只说明当前执行选择无法推进。裸自旋没有 FIFO 保证。')
      ],
      question:next?pick(`按下一个选择，T${next.actor} 会自旋吗？`,next.spin?'自旋':'不自旋',['自旋','不自旋'],next.explanation):pick('这条有限轨迹已经出现互斥违例吗？',s.violated?'已出现':'未出现',['已出现','未出现'],'互斥要求不出现两人同时占用受保护区域。')
    }
  })
  const jobs=sides.flatMap(j=>{
    const count=out.steps.filter(e=>e.actor===j).length
    return count?[`T${j} 0 ${count}`]:[]
  })
  return trace('locks',steps,{lanes:actorTracks(['T0','T1'],out.steps.map(e=>({id:'T'+e.actor,op:e.spin?'自旋':e.op}))),
    transfers:jobs.length?[jump('OS-05.1','比较锁开销',{jobs:jobs.join('\n'),policy:'RR',quantum:'1'},'每条锁指令按 1 ms 计，只传入实际执行过的线程和累计 CPU 步数。调度重放不会改动锁协议。','CPU 负载')]:[]})
}
export const locksLab:Lab={
  ...intro('06.2','双线程显式锁状态机',['互斥、进展、有限等待','Peterson、Dekker','TestAndSet / Swap / CAS','本核中断','自旋与阻塞','FIFO 交棒'],'06-PPTX 3–46；06-PDF 5–27','sync'),
  title:'一把锁为什么能工作',subtitle:'MUTEX',unit:'步',cursor:4,Board:ThreadBoard,
  defaults:{scenario:'machine',kind:'peterson',order:'0101',only0:'0',cores:'2',active:'1',rounds:'1',style:'adaptive',gap:'5',hold:'2',park:'1',background:'10'},
  fields:[field('scenario','观察对象',values({machine:'锁指令',budget:'双核时间账'})),field('kind','实现',values(lockNames),{when:p=>p.scenario==='machine'}),field('order','线程顺序',undefined,{when:p=>p.scenario==='machine',hint:'用 0、1 选择，剩余由交替策略补齐。不可运行的线程会让出。'}),
    field('only0','只有 T0 想进入',yesNo,{when:p=>p.scenario==='machine'}),field('cores','核心数',['1','2'],{when:p=>p.scenario==='machine'}),field('active','持锁者正在运行',yesNo,{when:p=>p.kind==='adaptive'&&p.scenario==='machine'}),field('rounds','申请轮数',undefined,{advanced:true,when:p=>p.scenario==='machine'}),
    field('style','等待方式',values(lockStyles),{when:p=>p.scenario==='budget'}),
    ...Object.entries({hold:'L 剩余持锁工作',gap:'L 离核时间',park:'每次登记或恢复',background:'B 的 CPU 量'}).map(([k,v])=>field(k,v+' · ms',undefined,{when:p=>p.scenario==='budget'}))
  ],
  presets:[...Object.entries(lockNames).map(([kind,name])=>({name,params:{scenario:'machine',kind,order:'',only0:kind==='turn'?'1':'0',cores:'2',rounds:'1',active:'1'},cursor:kind==='peterson'?4:2})),
    {name:'短临界区自旋',params:{scenario:'budget',style:'spin',hold:'1',gap:'0'},cursor:1},
    {name:'持锁者离核',params:{scenario:'budget',style:'adaptive',hold:'2',gap:'5'},cursor:3},
    {name:'自适应锁检测到持锁者运行',params:{scenario:'budget',style:'adaptive',hold:'2',gap:'0'},cursor:1}],
  solve:p=>p.scenario==='budget'?lockTiming(p):locksRun(p)
}

export function pvRun(p:Params):Run {
  const buffer=p.scenario==='buffer'
  const base=buffer?bufferProgram(integer(p.size,'容量',1,12),on(p.wrong)):undefined
  const program=base?.program??parseProgram(p.code,p.sem,p.mode as SemaphoreMode)
  const order=list(p.order)
  const out=runPV(program,order.length?order:base?.prefix??[],true)
  const all=[out.initial,...out.steps.map(e=>e.after)]
  const steps:Step[]=all.map((s,i)=>{
    const event=out.steps[i-1],next=out.steps[i]
    const ready=canRun(s)
    const order=out.steps.slice(0,i).map(e=>e.actor)
    const centre=Object.values(s.sem).map(v=>({
      name:v.name,value:String(v.value),sub:`持有 ${v.owner??'—'}　等待 ${v.waiting.join(' → ')||'空'}`
    }))
    if(buffer) centre.push({name:'in / out',value:`${s.input} / ${s.output}`,sub:`写 ${s.written.length}　取 ${s.taken.length}`})
    const context:Execution={
      kind:'thread',mode:buffer?'buffer':'pv',material:program,initial:{order:''},centre,
      ring:buffer?{slots:s.buffer.map(v=>v==null?'':'#'+v),head:s.input,tail:s.output,held:reservations(s),waiting:s.threads.map(t=>t.blocked??''),owner:s.sem.mutex.owner}:undefined,
      threads:s.threads.map(t=>({
        id:t.id,pc:t.pc,code:t.code,register:`R = ${t.reg??'—'}`,
        status:t.blocked?'等 '+t.blocked:t.pc===t.code.length?'完成':'就绪',
        next:ready.includes(t)&&i<160?{order:[...order,t.id].join(' ')}:undefined
      })),
      reason:s.error?'违例':i===all.length-1?out.stop:`可运行 ${ready.map(t=>t.id).join('、')||'无'}`,
      steps:order.slice(-10)
    }
    const op=event&&parseOp(event.instruction)
    const reads=op?.kind==='P'||op?.kind==='V'?['sem.'+op.name]:
      op?.kind==='READ'?['mem.'+op.name]:op?.kind==='IFZERO'||op?.kind==='WRITE'&&op.value==null?['R.'+event.actor]:[]
    const status=event?.status??'commit'
    const queued=Object.values(s.sem).flatMap(v=>v.waiting)
    const occupancy=s.buffer.filter(x=>x!==null).length
    const q=next ? pick(`若 ${next.actor} 执行 ${next.instruction}，会出现什么？`,next.status,values({commit:'完成',blocked:'阻塞',spin:'自旋',error:'违例'}),next.reason,'找到本条操作涉及的许可。','有符号 P 先减后判，负数表示排队人数。') :
      pick('当前还有可执行的线程吗？',ready.length?'有':'没有',['有','没有'],`${out.stop}。检查每条 PC 和阻塞原因。`)
    const eventReason=event?.reason??'点击任一线程选择下一条指令。可拖动操作，或点移位键后选目标行。'
    return {
      data:context,title:event?`${event.actor} · ${event.instruction}`:'原子操作前的许可',
      label:event?.instruction??'初始',actor:event?.actor??'初态',eligible:ready.map(t=>t.id),reads,
      state:{
        ...Object.fromEntries(Object.values(s.sem).map(v=>['sem.'+v.name,v.value])),
        ...Object.fromEntries(Object.entries(s.memory).map(([k,v])=>['mem.'+k,v])),
        ...Object.fromEntries(s.threads.map(t=>['R.'+t.id,t.reg])),
        PC:s.threads.map(t=>t.pc),等待:queued,槽:s.buffer.map(x=>String(x??'空')),in:s.input,out:s.output,
        持锁者:Object.values(s.sem).map(v=>v.owner??'—'),已消费:s.taken,自旋:s.spins,错误:s.error??''
      },
      reason:eventReason+(i===all.length-1?' '+out.stop+'。':''),tone:status==='error'?'red':status==='blocked'?'gold':'blue',
      tags:[status==='blocked'?'阻塞':event?.wake?'唤醒':event?.kind??'初态'],
      metrics:buffer?[metric('已占槽',occupancy,'个','以实际槽位计数。负许可不能视作负容量。'),metric('实际空槽',s.buffer.length-occupancy,'个'),metric('待唤醒',queued.length,'条'),metric('已消费',s.taken.length,'件')]:
        [metric('就绪',ready.length,'条'),metric('阻塞',queued.length,'条'),metric('自旋',s.spins,'步'),metric('本次唤醒',event?.wake??'无')],
      panels:buffer?[
        panel('memory','环形槽位',s.buffer.map((v,j)=>cell(`槽 ${j}`,`${v===null?'空':'#'+v} ${s.input===j?'in':''} ${s.output===j?'out':''}`,v===null?'off':'blue')),
          'P(empty) 后先预订空槽，写完再 V(full) 发布。负许可记录等待人数。'),
        grid('未完成的预订',s.threads.map(t=>{
          const mark=reservations(s).held.find(m=>m.thread===t.id)
          return cell(t.id,mark?'槽 '+mark.slot+(mark.modified?' 已动槽未发布':' 已预订')+(t.blocked?' · 等 '+t.blocked:''):t.blocked?'阻塞于 '+t.blocked:'无')
        }),2)
      ]:[panel('memory','共享单元',Object.entries(s.memory).map(([k,v])=>cell(k,String(v))),Object.keys(s.memory).length?'READ 进入线程自己的 R。':'未写单元按 0 读取。')],
      rule:program.mode==='spin'?'P 失败不减，保留在本指令自旋。':'P、V 各是一个原子事件。阻塞时保存恢复 PC。V 至多唤醒一人，互斥锁额外核对所有者。',question:q
    }
  })
  const transfer=jump('OS-B','诊断满缓冲区',{scene:'buffer',size:p.size,intervention:on(p.wrong)?'none':'order'},'传递容量和锁序，从同一空缓冲区重复装填。','同步输入')
  return trace('pv',steps,{lanes:actorTracks(program.threads.map(t=>t.id),out.steps.map(t=>({id:t.actor,op:t.instruction}))),transfers:buffer?[transfer]:[],notes:['有符号模型中，P 对一个许可只扣减一次。阻塞时恢复地址已经在下一条指令。自旋分支保留原 PC。']})
}
export function graphRun(p:Params):Run{
  const expr=p.scenario==='expr'
  const graph=dagRun(expr?p.expr:p.graph,expr,integer(p.a,'A',-1000,1000),integer(p.b,'B',-1000,1000),integers(p.path,'执行顺序',8,1))
  const labels=expr?['A²','3B','5A','S1 + S2','B + S3','S4 / S5']:graph.ids.map(n=>'S'+n)
  const target=expr?expressionGraph:forkGraph
  const addEdge=(e:string)=>({[expr?'expr':'graph']:(graph.edges.includes(e)?graph.edges.filter(v=>v!==e):[...graph.edges,e]).join(' '),path:''})
  const initial={actor:0,action:'启动',edge:'',complete:[] as number[],ready:graph.ids.filter(i=>!graph.edges.some(v=>v.endsWith('>'+i))),sem:Object.fromEntries(graph.edges.map(e=>[e,0])),reason:'每条边定义一个初值为 0 的独立信号量。删除一条边后搜索能否违反原约束。',value:null as number|null,unmet:[] as number[]}
  const steps:Step[]=[initial,...graph.steps].map((s,i)=>{
    const finished=i===graph.steps.length
    return {
      data:s,state:{已完成:s.complete,本步:s.action,执行者:s.actor,...s.sem,结果:s.value,违例:finished?graph.error:''},
      label:s.action,title:s.actor?`S${s.actor} · ${s.action} ${s.edge}`:'按图生成 P / V',
      reason:finished&&graph.error?graph.error:s.reason,actor:'S'+s.actor,reads:graph.edges.filter(e=>e.endsWith('>'+s.actor)||e===s.edge),
      eligible:s.ready.map(x=>'S'+x),
      metrics:[metric('信号量',graph.edges.length,'个'),metric('完成',s.complete.length,'个'),metric('刚算得',s.value==null?'—':fmt(s.value,5)),metric('状态',finished?(graph.error?'违例':'完成'):'推演中')],
      panels:[
        grid('节点 · 选择可执行者',graph.ids.map(n=>s.ready.includes(n)&&!s.complete.includes(n)?{...action(labels[n-1],{path:[...s.complete,n].join(' ')},'可选','gold'),seek:Math.max(0,i)}:cell(labels[n-1],s.complete.includes(n)?(expr?fmt(graph.vals[n]??0):'完成'):'等许可',s.complete.includes(n)?'green':'dim')),expr?3:4),
        grid('同步边 · 点击移除或恢复',Array.from(new Set([...target,...graph.edges])).map(e=>({...action(e.replace('>',' → '),addEdge(e),graph.edges.includes(e)?`S = ${s.sem[e]}`:'已删除',graph.edges.includes(e)?s.sem[e]?'green':'blue':'red'),seek:0})),5),
        table('逐边生成的程序',['节点','取得许可','执行','发布许可'],graph.code.map((v,k)=>[k+1,v.filter(w=>w.startsWith('P')).join(' · ')||'—',labels[k],v.filter(w=>w.startsWith('V')).join(' · ')||'—']))
      ],
      question:finished?pick('当前依赖图能保证顺利按序调度所有节点吗？只考虑先后关系。',graph.guaranteed?'保证':'未保证',['保证','未保证'],graph.guaranteed?'每条原约束都有对应的依赖路径。算术域错误须另外检查。':graph.cyclic?'依赖图存在环。':'反例按 '+graph.witness.join(' → ')+' 先后选择。'):
        numberQuestion('此步已经执行了几个计算节点？',s.complete.length,'个','P 与 V 只改变许可，只有“执行”才会把节点加入完成集。')
    }
  })
  return trace('dag',steps,{data:{kind:'dag',graph,expr,labels,target},notes:['单节点执行前按边次序逐一 P，执行后按边次序逐一 V。构造反例时穷举所有可运行节点的选择顺序，重复的完成集合合并。']})
}
export const pvLab:Lab={
  ...intro('06.3','有限指令 PV 虚拟机、FIFO 原子原语与依赖图',['有符号阻塞信号量','缓冲区满时锁序','跨线程交付许可','自旋与互斥','依赖图生成程序','算式求值'],'06-PPTX 53–69、71–106；06-PDF 5–27','sync'),
  title:'PV 操作工作台',subtitle:'WAIT / SIGNAL',unit:'步',Board:ThreadBoard,cursor:2,
  defaults:{scenario:'pv',sem:'S=1',code:'A: P(S) V(S)\nB: P(S) NOP',mode:'signed',order:'',size:'2',wrong:'1',graph:forkGraph.join(' '),expr:expressionGraph.join(' '),a:'2',b:'3',path:''},
  fields:[
    field('scenario','模型',[['pv','PV 程序'],['buffer','满缓冲'],['graph','前趋图'],['expr','算式']]),
    field('mode','许可语义',[['signed','有符号'],['spin','非负自旋'],['mutex','互斥锁']],{when:p=>p.scenario==='pv'}),
    field('sem','初值',undefined,{when:p=>p.scenario==='pv'}),
    field('code','线程程序',undefined,{multiline:true,when:p=>p.scenario==='pv',hint:'每行 线程名: P(S) READ(x) WRITE(x,1) IFZERO(6) V(S) NOP。每个线程的行号从 1 开始。'}),
    field('size','槽位数',undefined,{when:p=>p.scenario==='buffer'}),
    field('wrong','满后生产者先取',[['1','mutex'],['0','empty']],{when:p=>p.scenario==='buffer'}),
    field('order','手动次序',undefined,{advanced:true,when:p=>['buffer','pv'].includes(p.scenario),hint:'用空格隔开的线程名，留空按自带演示。'}),
    field('graph','同步边',undefined,{when:p=>p.scenario==='graph',multiline:true,hint:'按前驱>后继列出，例如 1>2 1>3。'}),
    field('expr','算式依赖',undefined,{when:p=>p.scenario==='expr'}),
    field('a','A',undefined,{when:p=>p.scenario==='expr'}),field('b','B',undefined,{when:p=>p.scenario==='expr'}),
    field('path','先执行的节点',undefined,{advanced:true,when:p=>['graph','expr'].includes(p.scenario),hint:'以空格分隔节点编号，留空自动搜索缺边反例。'})
  ],
  presets:[
    {name:'两个 P 和一个 V',params:{scenario:'pv',sem:'S=1',code:'A: P(S) V(S)\nB: P(S) NOP',mode:'signed',order:''},cursor:2},
    {name:'互斥锁不能越权释放',params:{scenario:'pv',sem:'S=1',code:'A: P(S)\nB: V(S)',mode:'mutex',order:''},cursor:2,kind:'反例'},
    {name:'自旋一直失败',params:{scenario:'pv',sem:'S=0',code:'A: P(S)',mode:'spin',order:''},cursor:1},
    {name:'满缓冲互等',params:{scenario:'buffer',size:'2',wrong:'1',order:''},cursor:14},
    {name:'先预订空槽',params:{scenario:'buffer',size:'2',wrong:'0',order:''},cursor:11},
    {name:'S1 到 S8',params:{scenario:'graph',graph:forkGraph.join(' '),path:''},cursor:1},
    {name:'删掉 S3 → S5',params:{scenario:'graph',graph:forkGraph.filter(e=>e!=='3>5').join(' '),path:''},cursor:9,kind:'反例'},
    {name:'六步算式',params:{scenario:'expr',a:'2',b:'3',expr:expressionGraph.join(' '),path:''},cursor:3},
    {name:'分母为零',params:{scenario:'expr',a:'1',b:'-5',expr:expressionGraph.join(' '),path:''},cursor:16,kind:'边界'}
  ],
  solve:p=>['graph','expr'].includes(p.scenario)?graphRun(p):pvRun(p)
}
