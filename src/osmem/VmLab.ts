import {advanced,cell,choice,evt,field,flow,grid,jump,laboratory,listQuestion,metric,numeric,queue,table,toggle,transfer,type Frame,type Panel,type Params,type Question} from './kit'
import {check,decimal,hex,integer,ints,power,real,seq,split,sum} from './numeric'
import {makePage,replacePages,type Replacement} from './replacement'
import {thrash} from './scenarios'
import {WorkingSet} from './WorkingSet'
import {KernelBoard} from './KernelBoard'
import {DemandBoard} from './DemandBoard'
import {LocalFrames,type LocalState} from './LocalFrames'
import {buddy,demandAccess,sharedPage,slab} from './virtual'
import {indexPath} from './indexing'

function solveSharing(p:Params) {
  const fork=p.mode==='fork'
  const fileBase=integer(p.fileBase,0,2**48-1,'映射文件起点')
  const vaBase=integer(p.mapBase,0,2**48-1,'映射虚拟起点')
  const va=integer(p.mapVA,0,2**48-1,'访问地址')
  const bytes=power(p.pageBytes,2**40)
  if(!fork)check(va>=vaBase&&va<vaBase+bytes,'本例映射单页，请将访问地址保持在 [映射基址, 基址+页长) 内')
  const fileOffset=fileBase+va-vaBase
  const indexParams:Params={offset:String(fileOffset),count:'1'}
  const largeOffset=BigInt(fileOffset)>=indexPath(0).maxBytes
  if(largeOffset)Object.assign(indexParams,{blockBytes:'65536',pointerBytes:'5',volume:String(2**49)})
  const initial=integer(p.initial,0,255,'初始字节')
  const steps=sharedPage(p.mode as 'fork'|'private'|'shared'|'read',integer(p.writes,0,64,'写入次数'),p.readonly==='yes',p.cached==='yes',p.sync==='yes',initial)
  const frames:Frame[]=steps.map((s,i)=>{
    const old=steps[i-1],next=steps[i+1]
    const rule=fork?'共享的私有可写页首次写入才分配；真正只读永不授写。':'文件偏移 = '+fileBase+' + ('+va+' − '+vaBase+') = '+fileOffset+'。'
    const question=next?numeric('下一事件后，数据共占几帧？',next.frames,rule,next.note+' 因此为 '+next.frames+' 帧。'):numeric('其他读取者最后看到什么值？',s.parent,rule,'另一映射的读数为 '+s.parent+'。')
    const panels=[fork?
      table('父子地址空间 · 物理帧',['虚页','父进程 P','子进程 C','可见值'],[
        ['A','F0','F0','共享'],['B','F1','F1','共享'],['C',cell('F2',String(s.parent),'blue'),cell('F'+s.ppn,String(s.child),'purple'),s.parent===s.child?'相同':'不同'],
      ]):
      flow('同一个文件字节',[
        cell('文件 '+fileOffset,'盘上 '+s.disk,'blue'),cell('页缓存',s.dirty?'待写回':'未修改',s.dirty?'gold':'dim'),
        cell('另一映射',String(s.parent),'blue'),cell(p.mode==='read'?'用户副本':'VA '+hex(va),String(s.child),'purple'),
      ],rule),
      queue('选择比较路径',[
        cell('fork','父子 COW',fork?'gold':'dim',undefined,{mode:'fork'}),cell('共享映射','MAP_SHARED',p.mode==='shared'?'gold':'dim',undefined,{mode:'shared'}),
        cell('私有映射','MAP_PRIVATE',p.mode==='private'?'gold':'dim',undefined,{mode:'private'}),cell('普通 read','用户副本',p.mode==='read'?'gold':'dim',undefined,{mode:'read'}),
      ])]
    return {
      tick:i,title:s.kind,label:s.kind,reason:s.note,rule,question,panels,
      metrics:[metric('数据帧',s.frames,'帧'),metric('设备读',s.reads,'次'),metric('同步异常',s.faults,'次'),metric('复制量',s.copied*(p.mode==='read'?1:bytes),'B')],
      events:[evt(s.kind,{'另一方值':[old?.parent??initial,s.parent],'本地值':[old?.child??initial,s.child],'磁盘':[old?.disk??initial,s.disk],'帧数':[old?.frames??s.frames,s.frames]})],
      effects:[s.disk,s.child,s.parent].join('/'),data:s,
      transfers:fork?undefined:[transfer('OS-11.3','查映射对应的文件偏移',indexParams,'保留文件字节偏移。'+(largeOffset?'该偏移超过默认索引布局，为演示路径使用 64 KiB 块、5 B 指针和 512 TiB 卷。':'块大小和地址宽度按索引实验默认配置。'),'文件偏移')],
    }
  })
  return {frames,notes:['每次写入给该字节加 1，溢出回绕。映射视图只跟踪当前的一页，按字节展示教学区间。']}
}

function solveDemand(p:Params) {
  if(p.mode!=='demand')return solveSharing(p)
  const capacity=integer(p.frames,1,32,'帧数')
  const pageBytes=power(p.pageBytes,2**40)
  const regionBytes=integer(p.regionBytes,1,2**48,'区域长度')
  const pc=integer(p.pc),source=integer(p.source),destination=integer(p.destination)
  const initial=split(p.resident).map((v,i)=>v==='-'?null:{page:integer(v.replace(/\*$/,''),0,2**48-1,'初始页'),dirty:v.endsWith('*'),a:true,locked:false,last:i-capacity})
  const noTlb=ints(p.noTlb,128)
  const locked=ints(p.locked,capacity,capacity-1,'锁定帧')
  const protectedPages=ints(p.protectedPages,128)
  const ioCost=integer(p.ioCost,0,10000,'I/O 时间')
  const only=p.operation==='R'?'读源':p.operation==='W'?'写目标':p.operation==='X'?'取指':undefined
  const vm=demandAccess({
    capacity,pageBytes,regionBytes,pc,source,destination,initial,locked,protectedPages,ioCost,only,
    anonymous:ints(p.anonymous,64),cache:ints(p.cache,64),noExecute:ints(p.noExecute,128),noRead:ints(p.noRead,128),
    tlb:p.cold==='yes'?[]:initial.flatMap(e=>e&&!noTlb.includes(e.page)?[e.page]:[]),
  })
  const questions=['同步缺页异常','TLB 命中','TLB 未命中','越界','保护错误','等待解锁','调入请求','零填充','页缓存命中','设备 IRQ · 调入完成','获调度','重试原操作','指令提交']
  const frames:Frame[]=vm.steps.map((s,i)=>{
    const old=vm.steps[i-1],next=vm.steps[i+1]
    const rule='异常保留当前 PC，旧映射先失效再复用；只有数据有效后才重试。Ready 仍要等待调度。'
    const hidden=next?.kind
    const question=hidden?choice('下一步将发生什么？',hidden,[...new Set([hidden,...questions.slice((i*2)%9,(i*2)%9+3)])].sort(),rule,next.note):numeric('这条指令最终提交了几次存储？',s.stores,'错路与失败重试都不能重复写。','实际提交 '+s.stores+' 次。')
    const current=s.slots.findIndex(e=>e?.page===s.page)
    const panels=[
      flow('可重启指令 · '+s.action,[
        cell('PC '+hex(s.pc),'逻辑地址 '+hex(s.va),'blue'),
        cell('区域 [0,'+regionBytes+')',s.va>=regionBytes?'越界':protectedPages.includes(s.page)?'只读':'可读写',s.kind==='越界'?'red':'purple'),
        cell('VPN '+s.page,'P='+Number(current!==-1),current!==-1?'blue':'gold'),
        cell(s.actor,s.actor==='Waiting'?'CPU 可运行 B':'A',s.actor==='Stopped'?'red':s.actor==='Waiting'?'striped':'blue'),
      ]),
      grid('物理帧 · 点击锁定或释放',s.slots.map((e,j)=>cell('F'+j+' · '+(e?'P'+e.page:'空'),(locked.includes(j)?'锁定 ':'')+(e?'A'+Number(e.a)+' M'+Number(e.dirty):'–'),locked.includes(j)?'striped':s.slot===j?'gold':e?'blue':'dim','改变锁定状态后重放',{locked:(locked.includes(j)?locked.filter(k=>k!==j):[...locked,j]).join(' ')})),Math.min(6,capacity)),
      queue('TLB · 已缓存页',s.tlb.length?s.tlb.map(page=>cell('P'+page,undefined,page===s.page?'gold':'blue')):['空'],
        '后备读 '+s.reads+' 次，脏页写回 '+s.writes+' 次，设备 IRQ '+s.irq+' 次。此次设备耗时累计 '+s.t+' ms。'),
    ]
    const transfers=[]
    if(s.t>0)transfers.push(transfer('OS-05.1','将累计 I/O 等待送入调度器',{jobs:'A 0 1/'+s.t+'/1\nB 0 6',policy:'FCFS'},'自拟 CPU 段各 1 ms，将累计 I/O 时长合成一个阻塞段。','CPU/IO 负载'))
    if(s.kind.includes('写回')&&s.removedPage!==undefined)transfers.push(transfer('OS-12.5','把被换出的页送入交换区',{view:'swap',page:String(s.removedPage),pageBytes:String(pageBytes),swap:''},'保留被换出的虚页号与页长，在空闲交换区另行选择后备。页号不作为盘块号。','换出页',0))
    return {
      tick:i,title:s.kind,label:s.kind,reason:s.note,rule,panels,question,
      metrics:[metric('缺页',s.faults,'次','同步异常次数'),metric('快表未命中',s.misses,'次'),metric('外部 IRQ',s.irq,'次'),metric('目标写入',s.stores,'次')],
      events:[evt(s.kind,{'PC':[old?.pc??pc,s.pc],'任务':[old?.actor??'Running',s.actor],'写入':[old?.stores??0,s.stores],
        '物理帧':[old?.slots.map(e=>e?.page??'–').join(' ')??'初态',s.slots.map(e=>e?.page??'–').join(' ')],
      },{actor:'A',causes:s.cause!==undefined?['OS-09.1/'+s.cause+'/0']:[],requestId:s.kind.includes('调入')?'read-'+s.reads:s.kind.includes('写回')?'write-'+s.writes:undefined})],
      tags:[s.kind],tone:s.actor==='Waiting'?'gold':s.actor==='Stopped'?'red':'purple',data:s,transfers,
      signature:JSON.stringify(s),effects:[s.pc,s.stores,s.reads,s.writes].join('/'),
    }
  })
  return {frames,notes:['教学可重启指令保存已取得的操作数，只重试未完成的子访问。','TRACE 横轴按事件步，给出的模拟时间只累计设备服务。']}
}

export const demandLab=laboratory({
  id:'OS-09.1',unit:'步',model:'可重启访存、按需调页、共享与 COW',cursor:6,manualCursor:0,
  source:'08-PPTX 13–15，09-PPT 4–27、78–88',test:'src/osmem/virtual.test.ts',
  topics:['访问区域与权限','TLB 与同步异常','脏页、锁定和重试','缺页和 IRQ','fork / COW','mmap、read、可见与落盘'],
  goal:'保留故障 PC，确认多次缺页仍只提交一次写入。',keywords:'请求调页 mmap 缺页 写时复制 COW fork 脏页',
  defaults:{mode:'demand',operation:'all',pc:'0',source:'1024',destination:'2048',pageBytes:'1024',regionBytes:'8192',frames:'2',resident:'0 3*',locked:'',cache:'',anonymous:'2',protectedPages:'',noExecute:'',noRead:'',ioCost:'5',cold:'no',
    noTlb:'',writes:'2',cached:'no',readonly:'no',sync:'no',fileBase:'150000',mapBase:'0x4000',mapVA:'0x4010',initial:'10'},
  fields:[
    field('mode','实验路径',[['demand','请求调页'],['fork','fork'],['shared','共享映射'],['private','私有映射'],['read','read']]),
    field('pageBytes','页长 / B'),
    field('operation','指令阶段',[['all','完整指令'],['X','仅取指'],['R','仅读源'],['W','仅写目标']],{when:p=>p.mode==='demand'}),
    advanced('noRead','不可读页',undefined,p=>p.mode==='demand'),
    advanced('noTlb','已撤销快表项的页',undefined,p=>p.mode==='demand'&&p.cold!=='yes'),
    ...[['pc','取指 PC'],['source','读源 VA'],['destination','写目标 VA'],['frames','帧数'],['resident','初始页（* 脏，- 空）'],['locked','锁定帧号'],['regionBytes','区域长度 / B'],['anonymous','匿名零页'],['cache','已缓存页'],['protectedPages','只读页'],['noExecute','不可执行页'],['ioCost','单次 I/O / ms']].map(([key,label],i)=>field(key,label,undefined,{when:q=>q.mode==='demand',advanced:i>5})),
    toggle('cold','清空 TLB',p=>p.mode==='demand'),
    field('writes','写入次数',undefined,{when:p=>p.mode!=='demand'}),
    toggle('readonly','真正只读',p=>!['read','demand'].includes(p.mode)),toggle('cached','页缓存已有文件',p=>!['fork','demand'].includes(p.mode)),toggle('sync','同步刷盘',p=>p.mode==='shared'),
    advanced('initial','初始字节',undefined,p=>p.mode!=='demand'),
    ...[['fileBase','文件映射起点'],['mapBase','映射 VA 起点'],['mapVA','访问 VA']].map(([key,label])=>advanced(key,label,undefined,p=>!['fork','demand'].includes(p.mode))),
  ],
  presets:[
    {name:'两次缺页 · 只写一次',params:{}},
    {name:'沿用第 8 章 · 撤销页 1',params:{operation:'R',source:'0x0AFE',pageBytes:'2048',frames:'16',resident:'- - - - - 3 - 0 - - 2',anonymous:''},cursor:2},
    {name:'全锁等待',params:{locked:'0 1'},cursor:6},
    {name:'干净牺牲页',params:{resident:'0 3'},cursor:7},
    {name:'非法区域',params:{source:'8192'},cursor:4},
    {name:'只读保护',params:{protectedPages:'2'},cursor:17},
    {name:'fork · 子写两次',params:{mode:'fork'},cursor:2},
    {name:'只读代码反例',params:{mode:'fork',readonly:'yes'},cursor:1},
    {name:'共享映射 · 可见未落盘',params:{mode:'shared'},cursor:5},
    {name:'私有写与缓存',params:{mode:'private',cached:'yes'},cursor:4},
    {name:'普通 read 副本',params:{mode:'read'},cursor:3},
  ],Board:DemandBoard,solve:solveDemand,
})

function solveLocal(p:Params) {
  const paFrames=ints(p.physical,32,2**36-1,'帧号')
  const previous=ints(p.pages,32,2**36-1,'驻留页')
  const loaded=ints(p.loaded,32,1e12,'装入时刻')
  const n=paFrames.length
  check(n>0&&n===previous.length&&n===loaded.length,'帧号、驻留页、装入时刻必须逐一对应')
  check(new Set(paFrames).size===n,'物理帧号不能重复')
  check(new Set(previous).size===n,'同一页不能重复驻留')
  const limit=integer(p.legal,1,2**36,'合法页数')
  check(previous.every(v=>v<limit),'初始页号超出合法范围')
  const pointer=integer(p.hand,0,2**36-1,'起始指针帧号')
  const first=paFrames.indexOf(pointer)
  check(first>=0,'初始指针必须填已经列出的物理帧号')
  const bytes=power(p.pageBytes,2**24)
  const va=integer(p.address,0,2**48-1,'VA')
  check(paFrames.every(f=>(f+1)*bytes<=2**48),'物理地址超过 48 位')
  const vpn=Math.floor(va/bytes),offset=va%bytes
  const legal=vpn<limit
  const policy=p.policy as Replacement
  const at=integer(p.time,Math.max(...loaded)+1,2**40,'访问时刻')
  const initial=previous.map((v,i)=>makePage(v,loaded[i]))
  const step=legal?replacePages([vpn],n,policy,{initial,hand:first,start:at}).steps[0]:undefined
  const scans=step?.scans??[]
  const states=initial.map(r=>({...r}))
  const total=legal?3+scans.length:2
  const frames:Frame[]=seq(total).map(i=>{
    const final=i===total-1
    const scan=scans[i-2]
    if(scan?.clear)states[scan.index].a=false
    const row=final&&step?step.slots:states
    const pa=step?paFrames[step.slot]*bytes+offset:null
    const seen=final&&pa!==null
    const selected=scan?.index??(final&&step?step.slot:-1)
    const head=final&&step?step.hand:scan?(scan.index+Number(scan.clear))%n:first
    const upcoming=scans[i-1]
    const rule='先保持偏移 d，再从相同快照重新挑帧。FIFO 取装入最早者，CLOCK 由指针开始清 A。'
    const reason=!i?'先把 '+hex(va)+' 拆成页号和偏移。':
      !legal?'p='+vpn+' 超出 '+limit+' 个合法页，不能发起缺页调入。':
      scan?'检查物理帧 '+paFrames[scan.index]+'，'+(scan.clear?'A=1，清零并转向下一帧。':'A=0，可以选择。'):
      final&&step?(step.hit?'命中。':'淘汰页 '+step.victim+'。')+paFrames[step.slot]+' × '+bytes+' + '+offset+' = '+hex(pa!,4)+'。':
      'p='+vpn+'，d='+hex(offset)+'，接下来核对 PTE。'
    const question=!i?listQuestion('填页号 p 与偏移 d，用空格分隔。',[vpn,offset],'用页长整除和取余。',vpn+' 和 '+offset+'。'):
      pa===null?choice('可继续访问吗？','越界',['可以','越界'],rule,reason):
      upcoming?choice('下一次检查 F'+paFrames[upcoming.index]+' 时怎么做？',upcoming.clear?'清 A 并前移':'选择并停止',['清 A 并前移','选择并停止'],rule,'本次检查 A='+Number(upcoming.a)+'。'):
      scan?.match?numeric('完成替换后指针移到哪个物理帧？',paFrames[step!.hand],'沿给定环移动一格，不能直接把帧号加一。','下一指针为 F'+paFrames[step!.hand]+'。'):
      !final?numeric('最终使用哪个物理帧？',paFrames[step!.slot],rule,'最终帧号 '+paFrames[step!.slot]+'。'):numeric('最终 PA 是多少？可填 0x 十六进制。',pa,'物理帧号乘页长，再加未变的偏移。',hex(pa,4)+'。')
    const panels=[
      flow('t = '+at+' · '+policy,[cell(hex(va),'虚拟地址','blue'),cell(i?vpn:'?','页号','purple'),cell(i?hex(offset):'?','偏移','gold'),cell(seen?hex(pa!,4):'–','物理地址',seen?'blue':'dim')]),
      table('固定局部帧 · 指针使用真实帧号',['帧','当前页','装入时间','A','页表变化'],row.map((r,j)=>[
        cell(paFrames[j],undefined,selected===j?'gold':'blue','点选为指针起点',{hand:String(paFrames[j])}),r?.page??'–',r?.loaded??'–',Number(!!r?.a),
        final&&step&&j===step.slot&&!step.hit?cell('P'+step.victim+' 无效 → P'+vpn,'原帧复用','gold'):'–',
      ])),
      queue('回到同一个初态',['FIFO','CLOCK'].map(policy=>cell(policy,undefined,policy===p.policy?'purple':'dim',undefined,{policy}))),
    ]
    return {tick:i,label:scan?'F'+paFrames[scan.index]:final?'结果':i?'拆分':'请求',title:scan?'指针检查':final?legal?'完成地址翻译':'越界':'拆分页号与偏移',
      reason,rule,question,panels,metrics:[metric('页号',i?vpn:'–'),metric('偏移',i?hex(offset):'–'),metric('检查帧',Math.max(0,Math.min(i-1,scans.length)),'次'),metric('PA',seen?hex(pa!,4):'–','B')],
      events:[evt(scan?'CLOCK 扫描':final?legal?'页表更新':'越界终止':'地址拆分',{
        '物理帧':[initial.map(v=>v.page).join(' '),row.map(v=>v?.page).join(' ')],
        ...(scan?{['F'+paFrames[scan.index]+'.A']:[Number(scan.a),Number(scan.a&&!scan.clear)] as [number,number]}:{}),
        ...(final&&step&&step.victim!==null?{
          ['P'+step.victim+'.P']:[1,0] as [number,number],['P'+vpn+'.P']:[0,1] as [number,number],
        }:{}),
      })],
      data:{pa:seen?pa:null,slots:row.map(e=>e?{...e}:null),victim:final&&step?step.victim:null,
        scan,slot:selected,head,final} satisfies LocalState,
    }
  })
  return {frames}
}
export const localLab=laboratory({
  id:'OS-09.3',unit:'步',model:'相同驻留快照上的 FIFO 与 CLOCK 扫描',cursor:1,manualCursor:0,Board:LocalFrames,
  source:'09-PPT 129–130',test:'src/osmem/virtual.test.ts',
  topics:['初始装入时间','真实帧号与环顺序','清 A 与映射失效','地址偏移保持'],
  goal:'同一个 0x17CA，用装入时间与指针两种规则分别确定 PA。',
  keywords:'CLOCK FIFO 0x17CA 页替换',defaults:{policy:'FIFO',address:'0x17CA',pageBytes:'1024',legal:'6',pages:'0 1 2 3',physical:'7 4 2 9',loaded:'130 230 200 160',hand:'2',time:'260'},
  fields:[field('policy','算法',['FIFO','CLOCK']),field('address','虚拟地址'),field('hand','指针起始帧'),
    field('physical','按环列出的帧'),field('pages','驻留页号'),field('loaded','装入时刻'),advanced('pageBytes','页大小 / B'),advanced('legal','合法页数'),advanced('time','访问时刻')],
  presets:[
    {name:'FIFO · t=260',params:{policy:'FIFO'}},{name:'CLOCK · 从帧 2 开始',params:{policy:'CLOCK'},cursor:4},
    {name:'命中反例',params:{address:'0x0FFF'},cursor:2},{name:'页号越界',params:{address:'6144'}},
  ],solve:solveLocal,
})

function solveThrash(p:Params) {
  const refs:[number[],number[]]=[ints(p.a,128),ints(p.b,128)]
  const total=integer(p.frames,1,64,'总帧数')
  const count=integer(p.count,1,128,'每进程访问次数')
  const weightInput=p.rule==='weighted'?p.sizes:p.rule==='priority'?p.priorities:'1 1'
  const weights=ints(weightInput,2,10000)
  check(weights.length===2,'A 与 B 必须各有一个权重')
  const window=integer(p.window,1,128,'窗口 Δ')
  const sampling=integer(p.sample,1,128,'采样间隔')
  const ioCost=integer(p.io,0,100000,'单次换页时间')
  const workCost=integer(p.work,1,100000,'单次有效访问时间')
  const serial=p.active==='serial'
  const result=thrash(total,serial,count,{
    refs,weights:weights as [number,number],global:p.rule==='global',window,sampling,min:integer(p.minimum,1,64),
    joinAfter:p.active==='late'?integer(p.join,0,count-1,'B 加入前 A 访问次数'):0,
    pff:p.rule==='pff'?[real(p.low,0,1),real(p.high,0,1)]:undefined,ioCost,workCost,
  })
  const {steps}=result
  let first=-1,latest=-1
  const frames:Frame[]=steps.map((s,i)=>{
    const faults=sum(s.faults)
    if(!s.hit){first=first<0?s.at:first;latest=s.at}
    const L=faults>1?(latest-first)/(faults-1):null
    const D=serial?s.wss[Number(s.pid==='B')].length:s.wss[0].length+s.wss[1].length
    const risk=D>total
    const panels=[
      grid('物理帧 · '+s.pid+' 访问页 '+s.page,s.frames.map((id,j)=>cell('F'+j,id||'空',s.slot===j?'gold':id.startsWith('A')?'blue':id?'purple':'dim')),Math.min(8,total)),
      table('最近 Δ = '+window+' 次 · 私有页无共享',['任务','帧数','缺页','工作集','WSS','采样近似','PFF'],
        ['A','B'].map((pid,j)=>[pid,s.allocation[j],s.faults[j],s.wss[j].join(' ')||'–',s.wss[j].length,s.sampled[j].join(' ')||'–',decimal(100*s.pff[j],1)+'%'])),
      queue('干预后从头重算',[
        cell('4 帧','均分','blue',undefined,{frames:'4',rule:'equal',active:'both',minimum:'1'}),
        cell('6 帧','均分','blue',undefined,{frames:'6',rule:'equal',active:'both',minimum:'1'}),
        cell('挂起 B','A 后 B','purple',undefined,{active:'serial'}),
        cell('PFF','阈值调帧','gold',undefined,{rule:'pff',active:'both'}),
      ],'平均相邻缺页起点间隔 L = '+(L===null?'–':decimal(L)+' ms')+'，服务 S = '+ioCost+' ms。磁盘忙 '+faults*ioCost+' ms，串行等待量相同。'),
    ]
    if(p.history!=='none'){
      const free=s.frames.filter(x=>!x).length
      const low=integer(p.water,0,64,'低水位')
      const xp=p.history==='XP'
      panels.push(flow('历史策略 · 参数为自拟',[
        cell('空闲 '+free,'低水位 '+low,'blue'),
        cell(xp?'工作集修剪':'扫描速率',free<low?xp?'收缩每进程可用帧':'高':'保持常态','gold'),
        cell(xp?'聚簇调入':'页回收',xp?'相邻页批量读':free<low?'加快':'维持','purple'),
      ],'此剖面只展示策略触发条件，不把历史平台的参数混入局部 LRU。'))
    }
    const rule='先留最低帧数，剩余按权重和最大余数分配。最近 Δ 次去重，D 超过可用帧提示抖动风险。'
    const next=steps[i+1]
    const previous=steps[i-1]
    const changed:Record<string,[string|number,string|number]>={}
    s.frames.forEach((id,j)=>{
      const info=(x:typeof s)=>x.owners[j]+' · '+(x.frames[j]||'空')+' · A='+Number(x.accessed[j])
      const old=previous?info(previous):s.owners[j]+' · 空 · A=0'
      if(j===s.slot||old!==info(s))changed['F'+j]=[old,info(s)]
    })
    return {
      tick:i+1,label:s.pid+s.page,title:s.pid+' · '+(s.hit?'命中':'缺页')+(risk?' · 抖动风险':''),
      reason:(s.action||('使用 F'+s.slot+(s.evicted?'，换出 '+s.evicted:'')))+'。工作集需求 D='+D+'，有效执行 '+(i+1)*workCost+' ms。',rule,panels,
      metrics:[metric('A 缺页',s.faults[0],'次'),metric('B 缺页',s.faults[1],'次'),metric('磁盘忙',faults*ioCost,'ms'),metric('累计',s.end,'ms')],
      question:next?choice('下次 '+next.pid+' 访问 '+next.page+' 会怎样？',next.hit?'命中':'缺页',['命中','缺页'],'私有页按进程和页号共同标识。',next.hit?'对应页已驻留。':'对应页尚未驻留。'):numeric('累计有效工作为几 ms？',(i+1)*workCost,'访问次数 × 单次有效时长。',(i+1)+' × '+workCost+' ms。'),
      events:[evt(s.hit?'命中':'缺页',{...changed,'耗时':[s.at,s.end]},{actor:s.pid})],
      signature:JSON.stringify(s),tags:s.hit?['命中']:['缺页'],data:s,
    }
  })
  return {frames,notes:['A、B 交替发出引用，每次先完成换页和有效访问再发下一次，以串行服务计时。','第 127 页的 CPU 15%、磁盘 95% 只能提示进一步核对换页证据。','PFF 只有在两者都收齐 Δ 次且一高一低时调一帧。']}
}
export const thrashLab=laboratory({
  id:'OS-09.5',unit:'次',model:'双进程局部与全局 LRU、工作集和 PFF',cursor:7,
  source:'09-PPT 62–77、112–130，双进程轨迹为任务书自拟',test:'src/osmem/virtual.test.ts',
  goal:'把 4 帧改成 6 帧，分清有效工作与磁盘忙。',topics:['最大余数调帧','局部与全局 LRU','WSS 与采样估计','挂起与 PFF','历史策略触发'],
  assumptions:['历史剖面只演示触发条件。'],keywords:'抖动 工作集 LRU PFF 帧分配 Windows XP Solaris',
  defaults:{frames:'4',active:'both',join:'4',rule:'equal',count:'12',a:'0 1 2',b:'0 1 2',minimum:'1',window:'10',sample:'2',sizes:'3 2',priorities:'1 3',low:'0.25',high:'0.75',io:'5',work:'1',history:'none',water:'2'},
  fields:[
    field('frames','总帧数'),field('rule','帧分配',[['equal','平均'],['weighted','按大小'],['priority','优先权'],['global','全局 LRU'],['pff','PFF']]),
    field('active','并发',[['both','交替'],['serial','挂起 B'],['late','延迟加入']]),field('join','加入前 A 访问次数',undefined,{when:p=>p.active==='late'}),
    field('window','工作集 Δ'),field('count','每进程访问次数'),
    field('a','A 引用循环'),field('b','B 引用循环'),
    field('sizes','相对大小',undefined,{when:p=>p.rule==='weighted'}),field('priorities','优先权重',undefined,{when:p=>p.rule==='priority'}),
    field('low','PFF 下阈值',undefined,{when:p=>p.rule==='pff'}),field('high','PFF 上阈值',undefined,{when:p=>p.rule==='pff'}),
    advanced('minimum','每进程最低帧数'),advanced('sample','采样间隔'),advanced('io','换页 / ms'),advanced('work','有效访问 / ms'),
    advanced('history','历史剖面',[['none','关闭'],['XP','Windows XP'],['Solaris','Solaris']]),advanced('water','空闲低水位'),
  ],
  presets:[
    {name:'4 帧局部 LRU',params:{},cursor:23},{name:'6 帧局部 LRU',params:{frames:'6'},cursor:23},
    {name:'先运行 A',params:{active:'serial'},cursor:23},
    {name:'第 5 次 · B 加入',params:{active:'late'},cursor:4},
    {name:'工作集图 · Δ=10',params:{count:'10',a:'2 6 1 5 7 7 7 7 5 1',b:'3 4 4 4 3 4 3 4 4 4'},cursor:19},
    {name:'PFF · 不对称负载',params:{rule:'pff',b:'1',window:'4',low:'0.3'},cursor:8},
    {name:'全局夺帧',params:{rule:'global',b:'0'},cursor:5},
    {name:'历史 · Solaris',params:{history:'Solaris'}},
  ],Board:WorkingSet,solve:solveThrash,
})

function solveKernel(p:Params) {
  if(p.model==='buddy'){
    const total=power(p.pool,1<<20,'伙伴池大小')
    const actions=split(p.actions)
    const steps=buddy(actions,total,power(p.min,1<<20,'最小块'))
    const frames:Frame[]=steps.map((s,i)=>{
      const largest=Math.max(0,...s.blocks.map(b=>b.owner?0:b.size))
      const next=steps[i+1]
      const answer=next?next.blocks.length:s.waste
      const rule='二分到刚好能装入的最小块。伙伴需同阶、相邻、互为二进制伙伴且都空闲。'
      return {
        tick:i,label:s.kind,title:s.kind,reason:s.text,rule,
        metrics:[metric('内部浪费',s.waste,'KiB'),metric('最大空闲',largest,'KiB'),metric('叶块',s.blocks.length,'块')],
        panels:[
          grid('伙伴树前沿 · 点占用块可追加释放',s.blocks.map(b=>cell(b.size+' KiB',(b.owner||'空闲')+' @'+b.base,b.base===s.focus?'gold':b.owner?'purple':'dim','伙伴地址 '+(Math.floor(b.base/b.size)%2?b.base-b.size:b.base+b.size),b.owner&&!actions.slice().reverse().some(v=>v==='-'+b.owner)?{actions:p.actions+' -'+b.owner}:undefined)),Math.min(6,s.blocks.length)),
          table('当前各阶',['阶','块大小','空闲起点','占用起点'],[...new Set(s.blocks.map(b=>b.size))].sort((x,y)=>y-x).map(size=>[Math.log2(size),size,s.blocks.filter(b=>b.size===size&&!b.owner).map(b=>b.base).join(' ')||'–',s.blocks.filter(b=>b.size===size&&b.owner).map(b=>b.base).join(' ')||'–'])),
        ],
        question:numeric(next?'下次动作后，叶节点共占几块？':'总内部浪费为几 KiB？',answer,rule,next?.text??s.text),data:s,tone:s.success?'purple':'red',signature:JSON.stringify(s),
      }
    })
    return {frames}
  }
  const objects=integer(p.objects,0,256,'对象数')
  const page=power(p.pageBytes,65536)
  const bytes=integer(p.bytes,1,65536)
  const release=ints(p.free,256,256,'要释放的对象号')
  const example=slab(objects,bytes,page,power(p.align,65536,'对齐'),integer(p.meta,0,page),release,integer(p.again,0,128,'再申请对象数'),power(p.pool,1<<20,'伙伴池大小')*1024)
  const frames:Frame[]=example.steps.map((s,i)=>{
    const next=example.steps[i+1]
    const used=sum(s.pages.map(a=>a.filter(Boolean).length))
    const selected=s.page>=0?s.pages[s.page]:[]
    const rule='先扣除对齐后的元数据，再按对象对齐步长整除，优先复用空槽。'
    return {
      tick:i,label:s.kind,title:s.kind,reason:s.kind.startsWith('取页失败')?'伙伴池已无完整空闲页。保留已有对象。':s.page<0?'尚未向伙伴系统取页。':'页 '+s.page+(s.index<0?' 已取得，尚未装入对象。':'，槽 '+s.index+'，页内偏移 '+(example.start+s.index*example.stride)+' B。'),rule,
      question:next?numeric('下一步缓存占多少页？',next.pages.length,rule,next.kind+' 后占 '+next.pages.length+' 页。'):numeric('每页最多放几个对象？',example.count,rule,'每页 '+example.count+' 个槽。'),
      metrics:[metric('页数',s.pages.length,'页'),metric('占用',used,'对象'),metric('每页槽数',example.count,'个'),metric('尾部余量',example.tail,'B')],
      panels:[
        grid('同类对象缓存 · 每槽步长 '+example.stride+' B',s.pages.length?s.pages.slice(0,64).map((v,j)=>{
          const n=v.filter(Boolean).length
          return cell('页 '+j,n===0?'空':n===example.count?'满':n+'/'+example.count,s.page===j?'gold':n===example.count?'purple':'blue')
        }):['空缓存'],Math.max(1,Math.min(8,s.pages.length))),
        grid('当前页 · 点击对象可追加释放',seq(Math.min(64,example.count)).map(j=>{
          const id=selected[j]
          return cell(id?'#'+id:'·',String(example.start+j*example.stride),j===s.index?'gold':id?'blue':'dim','槽 '+j,id&&id<=objects&&!release.includes(id)?{free:p.free+' '+id}:undefined)
        }),8,'只展开前 64 个槽，全部容量精确计入。'),
      ],signature:JSON.stringify(s),data:s,
    }
  })
  const {steps:_,...data}=example
  return {frames,data}
}

export const kernelLab=laboratory({
  id:'OS-09.6',unit:'步',model:'伙伴系统分裂、回收与 Slab 缓存',
  source:'09-PPT 78–111，容量与对象为任务书自拟',test:'src/osmem/virtual.test.ts',
  topics:['按阶二分','同阶伙伴合并','Slab 空、部分、满、复用','对齐与元数据'],
  goal:'为什么申请 33 KiB 要保留 64 KiB？',keywords:'伙伴 Buddy Slab 内核对象 内碎片',cursor:3,
  defaults:{model:'buddy',actions:'A:33 -A',pool:'256',min:'4',objects:'33',bytes:'128',pageBytes:'4096',align:'1',meta:'0',free:'',again:'0'},
  fields:[field('model','分配层次',[['buddy','伙伴'],['slab','Slab']]),
    field('actions','申请与释放',undefined,{when:p=>p.model==='buddy',hint:'A:33 B:24 -A -B，单位 KiB'}),
    field('pool','伙伴池 / KiB'),field('min','最小块 / KiB',undefined,{when:p=>p.model==='buddy'}),
    ...[['objects','对象数'],['bytes','对象 / B'],['pageBytes','页长 / B'],['align','对齐 / B'],['meta','元数据 / B'],['free','释放编号'],['again','再申请数']].map(([key,label])=>field(key,label,undefined,{when:p=>p.model==='slab'})),
  ],
  presets:[
    {name:'伙伴 · 33 KiB',params:{}},{name:'不同阶不可合并',params:{actions:'A:33 B:16 -A -B'},cursor:7},
    {name:'不足反例',params:{actions:'A:257'},cursor:1},
    {name:'Slab · 第 33 个',params:{model:'slab'},cursor:35},
    {name:'Slab · 只有一页',params:{model:'slab',pool:'4'},cursor:34},
    {name:'Slab · 对齐与复用',params:{model:'slab',bytes:'129',align:'16',meta:'32',free:'2 3',again:'2'},cursor:39},
  ],Board:KernelBoard,solve:solveKernel,
})
