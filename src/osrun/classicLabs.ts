import type {Lab,Params,Run} from '../core/types'
import {readWrite, factory, fruit, pipeline, pools, route, serviceQueue} from './classic'
import {MonitorBoard} from './MonitorBoard'
import {monitorExample,type MonitorCase} from './monitor'
import {graphDefaults,graphSimulation} from './resourceLabs'
import {ResourceBoard} from './ResourceBoard'
import {integer,integers,list,nth,sum,vec} from './numbers'
import {action,cell,field,flow,grid,intro,jump,metric,numberQuestion,on,panel,pick,table,trace,values,yesNo,type Step} from './trace'

const classNames={
  dining:'五位哲学家',rw:'读者写者',factory:'两架装配',fruit:'水果盘',pools:'四池搬运',pipeline:'双缓冲',route:'正数分流',tickets:'双窗口取号',barber:'理发师'
}
export function classicRun(p:Params):Run {
  switch(p.scenario){
    case 'dining': return graphSimulation(p)
    case 'rw':{
      const fair=on(p.fair)
      const states=readWrite(p.rw,fair)
      return trace('rw',states.map((s,i)=>{
        const next=states[i+1]
        const prior=list(p.rw.toUpperCase()).slice(0,s.commands)
        const append=(v:string,title:string)=>({...action(title,{rw:[...prior,v].join(' ')}),seek:i+1})
        const nextId=(prefix:string)=>prefix+nth(300,1).find(k=>!prior.includes(prefix+k))
        return {
          state:{读者:s.readers,写者:s.writer??'',等待:s.queue,完成:s.finished,mutex:s.guard,data:s.data,插队:s.bypass},reads:['读者','写者','等待','mutex','data'],
          title:s.op,label:s.op,reason:s.reason,
          panels:[
            flow('入口与共享数据',[cell('入口',s.queue.join(' → ')||'空','gold'),cell('mutex',String(s.guard)),cell('readcount',String(s.readers.length),'blue'),cell('data',String(s.data)),cell('访问者',s.owner,'purple')]),
            grid('当前访问',s.readers.length?s.readers.map(r=>cell(r,'共享读','blue')):[cell(s.writer??'空闲',s.writer?'独占写':'无访问')],Math.min(6,Math.max(1,s.readers.length))),
            panel('queue','从此刻插入请求',[append(nextId('R'),'新读者'),append(nextId('W'),'新写者'),
              ...[...s.readers,...(s.writer?[s.writer]:[])].map(id=>append(id+'-',id+' 离开'))],
              s.bypass?'存在写者被后到读者越过的证据。有限轨迹只能提示饥饿风险。':'读计数的修改受 mutex 保护，首读者取得数据许可，末读者归还。')
          ],
          metrics:[metric('读者',s.readers.length),metric('最大并读',s.concurrent),metric('越过写者',s.bypass,'次'),metric('数据许可',s.data)],
          question:numberQuestion(next?'下一步同时在读的有几人？':'本次最多几人并读？',next?.readers.length??s.concurrent,'人',next?.reason??'取读计数的峰值。')
        }
      }))
    }
    case 'factory':{
      const cap=integer(p.capacity,'货架容量',1,20)
      const states=factory(p.factory,p.wrong as 'none'|'full'|'shelf',cap)
      return trace('factory',states.map((s,i)=>({
        state:{存货:s.count,empty:s.empty,full:s.full,mutex:s.lock,预订:s.reserved,成品:s.products,故障:s.fault},reads:['存货','empty','full','mutex'],
        title:s.item,label:s.item,reason:s.reason,
        panels:[
          ...s.occupied.map((v,j)=>panel('memory','F'+(j+1)+' · '+(j===0?'A':'B')+' 件',nth(cap).map(k=>cell(v[k]??'·',String(k),v[k]?j?'purple':'blue':'off')),undefined,Math.min(10,cap))),
          table('许可和库存',['货架','实物','empty','full','mutex','预订'],['F1','F2'].map((n,j)=>[n,s.count[j],s.empty[j],s.full[j],s.lock[j],s.reserved[j]])),
          grid('追加操作',[['A','生产 A'],['B','生产 B'],['M','装配']].map(([id,label])=>({...action(label,{factory:[...list(p.factory).slice(0,s.commands),id].join(' ')}),seek:999})),3,s.pending?'装配者还需要 '+s.pending:'尚无阻塞的装配操作。'),
          grid('归还什么？',[action('V(empty)',{wrong:'none'},'空位'),action('V(full)',{wrong:'full'},'检验原题'),action('B 放 F1',{wrong:'shelf'},'匹配互斥锁')],3)
        ],
        metrics:[metric('装配',s.products,'件'),metric('空位许可',sum(s.empty),'个'),metric('成品许可',sum(s.full),'个'),metric('违例',s.fault||'无')],
        question:numberQuestion(i===states.length-1?'此时两个货架共有多少实际空位？':'此时 F1 有几个实物？',i===states.length-1?cap*2-sum(s.count):s.count[0],'个','直接数物理槽，预订与通知之间许可暂时不会等于实物数。')
      })),{notes:['06-PPTX 第 103 页末尾应归还 empty，B 件应放入 F2。故障分支保留错误的后果。','装配者依次等 full1 和 full2，已有的许可保留。两者到齐才按 F1、F2 顺序获取互斥锁。']})
    }
    case 'fruit':{
      const states=fruit(p.fruit)
      return trace('fruit',states.map(s=>({
        state:{盘:s.plate,等待:s.waiting,empty:s.empty,apple:s.apple,orange:s.orange,取走:s.served},reads:['盘','等待','empty','apple','orange'],
        title:s.event,label:s.event,reason:s.reason,
        panels:[
          flow('单槽与匹配许可',[cell('empty',String(s.empty)),cell('盘',s.plate==='A'?'苹果':s.plate==='O'?'橘子':'空','gold'),cell('apple',String(s.apple)),cell('orange',String(s.orange))]),
          panel('queue','等待者',s.waiting.length?s.waiting.map(k=>cell(k==='A'?'等苹果':'等橘子')):['空']),
          grid('追加一步',[['A','放苹果'],['O','放橘子'],['A-','取苹果'],['O-','取橘子']].map(([k,name])=>({...action(name,{fruit:[...list(p.fruit).slice(0,s.commands),k].join(' ')}),seek:999})),4)
        ],
        metrics:[metric('已取走',s.served),metric('等待者',s.waiting.length),metric('空盘许可',s.empty)],
        question:pick('这一步，能直接拿走哪一种水果？',s.plate||'empty',values({A:'苹果',O:'橘子',empty:'都不能'}),'每种水果有自己的许可，不能相互代用。')
      })))
    }
    case 'pools':{
      const states=pools(p.items,p.moves)
      return trace('pools',states.map((s,i)=>({
        state:{货物:s.items,空位:s.free,总量:s.total},reads:['空位','货物'],
        title:s.command,label:s.command,reason:s.reason,
        panels:[
          ...s.items.map((v,j)=>panel('memory','B'+(j+1),nth(v+s.free[j]).map(k=>cell(k<v?'物品':'空',String(k),k<v?'blue':'dim')),undefined,v+s.free[j])),
          grid('从当前状态再搬一件',nth(4,1).map(n=>({...action(`B${n} → B${n%4+1}`,{moves:[...integers(p.moves,'序列').slice(0,i),n].join(' ')}),seek:i+1})),4)
        ],metrics:[metric('总件数',s.total),metric('空位',vec(s.free))],question:i===0?{
          prompt:'依次填 B1 到 B4 的空位数，用空格分隔。',answer:s.free.join(' '),hints:['按各池上限逐一计算。','容量减去已有件数。',vec(s.free)],
          check:(value:string)=>{
            const parts=list(value.replace(/[()（）]/g,''))
            if(parts.length!==4)return '需要按顺序填写四个数。'
            const bad=parts.findIndex((v,j)=>!/^\d+$/.test(v)||Number(v)!==s.free[j])
            return bad===-1||'先检查 B'+(bad+1)+' 的容量与已用位置。'
          },explanation:'每个池的空位数等于容量减去已放的物品数。'
        }:numberQuestion('B'+(i%4+1)+' 还有几个空位？',s.free[i%4],'个','容量减去已有件数。')
      })))
    }
    case 'pipeline':{
      const count=integer(p.count,'批次数',1,20),durations=integers(p.durations,'时长',10000,1)
      const out=pipeline(count,durations,integer(p.depth,'深度',1,8))
      const times=[...new Set(out.tasks.flatMap(t=>[t.start,t.end]))].sort((a,b)=>a-b)
      const labels=['get','copy','put']
      return trace('buffers',times.map(t=>{
        const active=labels.map((_,j)=>out.tasks.find(v=>v.stage===j&&v.start<=t&&t<v.end))
        const done=out.ends.filter(v=>v[2]<=t).length
        return {tick:t,state:{执行:active.map(v=>v?.id??-1),已完成:done},reads:['执行'],
          title:'双缓冲流水',label:active.filter(Boolean).length+' 段',reason:'同一批必须先 get 再 copy 再 put。上一批仍在使用槽时，下一批不能覆盖该槽。',
          panels:[flow('三个阶段',labels.map((v,k)=>cell(v,active[k]?`批 ${active[k]!.id+1} · 槽 ${active[k]!.slot}`:'空闲',active[k]?'blue':'dim'))),
            table('完成时刻',['批次',...labels],out.ends.map((row,i)=>[i+1,...row.map(v=>v<=t?v:'—')]))],
          metrics:[metric('已完成',done,'批'),metric('活跃阶段',active.filter(Boolean).length)],
          question:t<out.elapsed?numberQuestion('所有批次何时完成？用毫秒表示。',out.elapsed,'ms','每步开始时刻取前驱、同设备和同槽可用时间三者最大值。'):
            numberQuestion('与逐批串行完成 get、copy、put 相比，流水共节省几毫秒？',count*sum(durations)-out.elapsed,'ms',`${count} × (${durations.join(' + ')}) − ${out.elapsed} ms。`)}
      }),{continuous:true,unit:'ms',lanes:labels.map((name,j)=>({name,segments:out.tasks.filter(x=>x.stage===j).map(x=>({start:x.start,end:x.end,label:'批 '+(x.id+1),tone:'blue' as const}))}))})
    }
    case 'route':{
      const states=route(p.stream)
      if(!states.length)throw new Error('请输入至少一个整数')
      return trace('route',states.map(s=>({
        state:{B1:s.q1,B2:s.q2,数据:s.v},reads:['B1','B2'],title:'整数分流',label:s.path,reason:`${s.v} ${s.v>0?'>':'≤'} 0，写入 ${s.path}。`,
        panels:[flow('当前数据路径',[cell('输入',String(s.v)),cell('正数？',s.v>0?'是':'否'),cell(s.path,'接收','gold')]),
          panel('queue','B1 · 非正数',s.q1),panel('queue','B2 · 正数',s.q2)],
        metrics:[metric('B1',s.q1.length,'项'),metric('B2',s.q2.length,'项')],question:numberQuestion('到此为止有几个正数？',s.q2.length,'个','只有严格大于零的数据直达 B2。')
      })))
    }
    default:{
      const windows=p.scenario==='tickets'?2:1
      const out=serviceQueue(p.arrivals,windows,integer(p.seats,'座位',0,50),integer(p.cost,'单次服务',1,1000))
      return trace('queue',out.states.map((s,i)=>({
        state:{时刻:s.t,等待:s.waiting,服务:s.serving,号码:s.tickets,离开:s.departed,完成:s.done},reads:['等待','服务','号码'],
        title:`${s.t} ms · ${s.event}`,label:s.event,reason:s.reason,
        panels:[grid('服务者',s.serving.map((id,j)=>cell(windows===1?'理发师':`窗口 ${j+1}`,id?'顾客 '+id:'空闲',id?'blue':'dim')),windows),
          panel('memory','等候座位',nth(Number(p.seats)).map(j=>cell(s.waiting[j]??'·','座 '+j,s.waiting[j]?'purple':'dim')),undefined,Math.max(1,Math.min(10,Number(p.seats)))),
          flow('同刻规则',['离开','唤醒队首','接纳到达者','互斥取号'])],
        metrics:[metric('当前号',s.tickets),metric('等候',s.waiting.length),metric('服务完成',s.done),metric('满座离开',s.departed)],
        question:numberQuestion('到这一步有几人因满座离开？',s.departed,'人','座位数只限制等候者，服务中的顾客另计。')
      })))
    }
  }
}
const by=(...keys:string[])=>(p:Params)=>keys.includes(p.scenario)
export const classicLab:Lab={
  ...intro('06.4','共享许可、有限资源、队列与流水',['读写公平','五人哲学家与 AND','工厂许可勘误','水果盘','四池搬运','双缓冲流水','正数分流','取号与理发师'],'06-PPTX 71–106、125；06-PDF 28–63、65–87','classic'),
  title:'同一套原语解不同题',subtitle:'SYNCHRONIZATION',unit:'步',Board:ResourceBoard,cursor:5,
  defaults:{...graphDefaults,scenario:'dining',sequence:'0 1 2 3 4 0 1 2 3 4',fair:'0',rw:'R1 W1 R2 R3 R4 R1-',factory:'A B M',wrong:'none',capacity:'10',fruit:'A- O O- A',items:'0 1 0 2',moves:'4 1 2 3',count:'4',depth:'1',durations:'2 3 2',stream:'2 0 -4 3 1',arrivals:'0 0 0 0 0 0 0 0 0 0 0 0 0 2 5',seats:'10',cost:'3'},
  fields:[
    field('scenario','问题',values(classNames)),field('policy','取筷方式',values({raw:'左再右',reorder:'按编号',batch:'AND',monitor:'管程'}),{when:by('dining')}),
    field('sequence','哲学家顺序',undefined,{when:by('dining')}),field('n','人数',undefined,{advanced:true,when:by('dining')}),
    field('fair','FIFO 入口',yesNo,{when:by('rw')}),field('rw','访问顺序',undefined,{when:by('rw'),hint:'R1 W1 R2 R1- 表示进入 R1、请求 W1、进入 R2、R1 离开。'}),
    field('wrong','装配策略',values({none:'归还 empty',full:'误归还 full',shelf:'B 放 F1'}),{when:by('factory')}),
    field('factory','A、B 生产，M 装配',undefined,{when:by('factory')}),field('capacity','每架容量',undefined,{when:by('factory')}),
    field('fruit','A 苹果、O 橘子，后缀 − 取走',undefined,{when:by('fruit')}),
    field('items','四池已有件数',undefined,{when:by('pools')}),field('moves','源池顺序',undefined,{when:by('pools')}),
    field('count','批次数',undefined,{when:by('pipeline')}),field('durations','get / copy / put · ms',undefined,{when:by('pipeline')}),
    field('depth','每级之间的槽数',undefined,{when:by('pipeline')}),field('stream','整数流',undefined,{when:by('route')}),
    field('arrivals','到达时刻 · ms',undefined,{when:by('tickets','barber')}),field('seats','等候座位数',undefined,{when:by('tickets','barber')}),field('cost','服务时长 · ms',undefined,{when:by('tickets','barber')})
  ],
  presets:[
    ...Object.entries(classNames).map(([scenario,name])=>({name,params:{scenario,policy:'raw',wrong:'none',fair:'0',sequence:'0 1 2 3 4 0 1 2 3 4',n:'5'},cursor:scenario==='dining'?5:1})),
    {name:'五人 · 按编号',params:{scenario:'dining',n:'5',sequence:'0 1 2 3 4 0 1 2 3 4',policy:'reorder'},cursor:5},
    {name:'写者先排队',params:{scenario:'rw',fair:'1'},cursor:4},
    {name:'等到 B 后再装配',params:{scenario:'factory',wrong:'none',factory:'A M B'},cursor:5},
    {name:'装配后误归还 full',params:{scenario:'factory',wrong:'full',factory:'A B M'},cursor:13,kind:'勘误'}
  ],
  solve:p=>{
    const out=classicRun(p)
    if(p.scenario==='tickets'||p.scenario==='barber'){
      const jobs=integers(p.arrivals,'到达时刻').slice(0,32).map((v,i)=>`C${i+1} ${v} ${p.cost}`).join('\n')
      if(jobs)out.transfers=[jump('OS-05.1','改用单核排队',{jobs,policy:'FCFS',ink:'demo'},'保留前 32 位顾客的到达和服务时长，改用单服务者、不限制排队长度。','服务负载')]
    }
    return out
  }
}
const monitorNames={yield:'持锁让出',wait:'while + wait',compete:'通知后空位被占',hoare:'Hoare 管程',turn:'只唤醒一个',broadcast:'全部唤醒',empty:'通知与许可'}
const apis:Record<string,[string,string,string]>={
  java:['synchronized','wait','notify / notifyAll'],pthread:['pthread_mutex','pthread_cond_wait','pthread_cond_signal / broadcast'],
  solaris:['mutex_t','cond_wait','cond_signal / broadcast'],xp:['临界区 / 内核互斥','等待事件对象','SetEvent'],linux:['互斥与等待队列','等待条件','wake_up']
}
export function monitorRun(p:Params){
  const states=monitorExample(p.scenario as MonitorCase,integer(p.size,'容量',1,12),integer(p.wake,'通知线程',1,6))
  const api=apis[p.platform]
  const steps:Step[]=states.map((s,i)=>{
    const next=states[i+1]
    return {
      data:s,state:{锁:s.owner,入口:s.entry,条件:s.waiting,next:s.next,turn:s.turn,物品:s.count,许可:s.permits,推进:s.progress,槽:s.slots.map(v=>String(v??'—')),指针:[s.head,s.tail]},
      actor:s.actor,reads:['锁','条件','入口','turn','物品'],title:s.actor+' · '+s.op,label:s.op,reason:s.reason,
      panels:[
        flow('入口与锁',[cell('入口',s.entry.join(' → ')||'空'),cell('对象锁',s.owner||'空闲','gold'),cell('next',s.next.join(' · ')||'空')]),
        panel('queue','条件等待集',s.waiting.length?s.waiting.map(t=>cell(t,'已释放锁','purple')):['空']),
        grid('共享条件',[cell('turn',String(s.turn)),cell('物品',`${s.count} / ${p.size}`),cell('S 许可',String(s.permits))],3),
        flow('原语对照',[...api],p.platform==='xp'?'历史 Windows XP 以事件对象对照。事件可保留有信号状态，与管程条件变量的通知语义不同。':'平台名称只作接口定位，当前轨迹以选中的管程规则计算。')
      ],
      metrics:[metric('持锁者',s.owner||'无'),metric('条件等待',s.waiting.length,'人'),metric('入口竞争',s.entry.length,'人'),metric('有效工作',s.progress,'步')],
      question:next?pick('再走一步，谁持有对象锁？',next.owner||'无人',[...new Set([...states.flatMap(v=>[v.actor,v.owner,...v.waiting,...v.entry,...v.next]).filter(Boolean),'无人'])],next.reason,'让出处理器与释放对象锁是不同事件。','Mesa 式通知后还要竞争锁，Hoare 式发信者立即交棒。'):
        numberQuestion('当前留在条件等待集的有几人？',s.waiting.length,'人','入口队列和条件等待集分开统计。')
    }
  })
  return trace('monitor',steps,{transfers:[jump('OS-11.4','进入原子事务与日志实验',{view:'journal',log:'yes',crash:'2',order:'inode'},'课程延伸。使用日志实验自身的断电输入，持久化事务和内存锁分别模拟。','课程延伸')]})
}
export const monitorLab:Lab={
  ...intro('06.5','对象锁、条件等待集与交棒队列',['yield 与 wait','notify / notifyAll','Hoare next','条件通知不积累','历史接口对照'],'06-PPTX 108–133、135–171；06-PDF 28–63','classic'),
  title:'管程与条件变量',subtitle:'MONITOR',unit:'步',cursor:2,Board:MonitorBoard,
  defaults:{scenario:'yield',size:'2',wake:'2',platform:'java'},
  fields:[field('scenario','机制',values(monitorNames)),field('wake','通知 T 几',undefined,{when:by('turn')}),field('size','缓冲容量',undefined,{when:by('yield','wait','compete','hoare')}),
    field('platform','历史接口',values({java:'Java',pthread:'Pthreads',solaris:'Solaris',xp:'Windows XP',linux:'Linux'}))],
  presets:Object.entries(monitorNames).map(([scenario,name])=>({name,params:{scenario,wake:'2'},cursor:2})),solve:monitorRun
}
