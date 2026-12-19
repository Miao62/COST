import {advanced,cell,choice,evt,field,flow,grid,jump,laboratory,metric,numeric,queue,table,toggle,transfer,type Frame,type Params,type Transfer} from './kit'
import {check,decimal,hex,integer,seq} from './numeric'
import {blockingRead,decodeDevice,uart,devicePorts,type DeviceClass,type Operation,type Controller} from './device'
import {ControllerBoard,ReadBoard} from './DeviceBoard'

function peripheral(p:Params) {
  if(p.view==='uart'){
    const speed=integer(p.baud,1,1e9,'baud')
    const depth=integer(p.fifo,1,128,'FIFO 深度')
    const stream=uart(speed,integer(p.count,1,256),depth,integer(p.spacing,0,1e6))
    const frames:Frame[]=stream.events.map((s,i)=>{
      const rule='8N1 使用 1 个起始位、8 个数据位、无校验、1 个停止位。每字节占 10 个码元。'
      const panels=[
        flow('UART · 一帧',[cell('0','起始','gold'),cell('d₀ … d₇','8 位数据','purple'),cell('1','停止','blue')],rule),
        grid('发送 FIFO · 含正在发送',seq(depth).map(j=>cell(j,j<s.queued?'占用':'空',j<s.queued?'blue':'dim')),Math.min(8,depth)),
      ]
      return {tick:i,title:s.kind,label:s.kind,reason:decimal(s.at)+' μs，已发 '+s.sent+' B，丢弃 '+s.lost+' B。',rule,panels,
        metrics:[metric('理论上限',decimal(stream.maxBytes),'B/s',speed+' / 10'),metric('队列',s.queued,'B'),metric('已发',s.sent,'B'),metric('丢弃',s.lost,'B')],
        question:numeric('理论连续发送上限为几 B/s？',stream.maxBytes,rule,speed+' / 10 = '+stream.maxBytes+' B/s。'),data:s}
    })
    return {frames}
  }
  const frames:Frame[]=[]
  function add(kind:string,why:string,labels:string[],idx:number,values:{label:string,value:string|number}[],q:ReturnType<typeof choice>,transfers?:Transfer[]) {
    frames.push({tick:frames.length,title:kind,label:kind,reason:why,rule:why,question:q,metrics:values,
      panels:[flow('硬件与软件边界',labels.slice(0,idx+1).map((v,j)=>cell(v,undefined,j===idx?'gold':'blue'))),
        queue('切换设备剖面',[['key','键盘'],['net','网络'],['uart','UART'],['timer','时钟']].map(([view,name])=>cell(name,undefined,p.view===view?'purple':'dim',undefined,{view})))],
      transfers,
    })
  }
  if(p.view==='key'){
    const scan=integer(p.scan,0,255,'扫描码')
    const path=['按键','控制器 FIFO','硬件 IRQ','ISR 读出','键盘缓冲']
    path.forEach((v,i)=>add(v,'扫描码 '+hex(scan,2)+' 逐段递交，字符解释由上层负责。',path,i,
      [{label:'硬件 FIFO',value:i>=1&&i<3?1:0},{label:'内核缓冲',value:i===4?1:0},{label:'IRQ',value:i>=2?1:0}],
      choice('IRQ 到达后由谁读出扫描码？','ISR',['应用','ISR','磁盘'],'按键异步到达。','中断处理程序读取控制器 FIFO。')))
  } else if(p.view==='net'){
    const size=integer(p.packet,1,65536,'帧长度')
    const depth=integer(p.fifo,1,64,'环大小')
    const index=integer(p.index,0,depth-1,'描述符下标')
    const receive=p.ring==='Rx'
    const path=receive?['PHY · 信号','MAC · 帧','Rx 描述符','DMA 入内存','CPU 取包']:['CPU 提交','Tx 描述符','DMA 取内存','MAC · 帧','PHY · 信号']
    const address=integer(p.packetBase,0,2**48-1,'包缓冲基址')+index*size
    check(address+size<=2**48,'缓冲区超过物理范围')
    const error=p.netError==='yes'
    const limit=receive&&error?2:path.length
    path.slice(0,limit).forEach((v,i)=>{
      const actor=receive?i<4?'设备':'CPU':i>0&&i<4?'设备':'CPU'
      const failed=error&&i===limit-1
      add(failed?'帧错误':v,'物理层处理信号，MAC 层识别帧。'+(failed?'错误帧不交付。':'描述符指向独立内存缓冲。'),path,i,
        [{label:'指针',value:hex(address)},{label:'长度',value:size+' B'},{label:'所有者',value:actor},{label:'状态',value:failed?'错误':i===limit-1?'完成':'处理中'}],
        numeric('下一个环下标是多少？',(index+1)%depth,'环下标递增后对容量取余。','('+index+' + 1) mod '+depth+'。'))
      frames.at(-1)!.panels!.push(grid(p.ring+' 环 · 点槽位调换描述符',seq(depth).map(j=>cell(j,j===index?actor:'可用',j===index?'gold':'dim',undefined,{index:String(j)})),Math.min(depth,8)))
    })
  } else {
    const period=integer(p.period,1,10000,'周期 ms')
    const isRTC=p.clock==='RTC'
    const events=integer(p.events,1,32,'触发次数')
    for(let i=0;i<=events;i++){
      const t=i*period
      const transfers:Transfer[]=isRTC?[]:[p.hook==='quantum'?transfer('OS-05.1','改 RR 时间片',{policy:'RR',quantum:String(period),jobs:'A 0 4\nB 2 1'},'定时器周期作为量子，采用毫秒。','时间片'):
        p.hook==='flush'?transfer('OS-11.4','在缓存台检查写回',{view:'cache',references:'W1 W2 S'},'定时器触发一次写回，本地用同步动作 S 对照。','定时写回'):
          transfer('OS-13.3','按一个周期设置 select 超时',{mode:'nonblock',deadline:String(period),arrival:String(period+1)},'等待上限为计时器的一个周期。示例数据晚 1 ms 到达，可调至期限前比较。','网络时钟',4)]
      add(isRTC?'RTC 日历':'定时器 '+i,isRTC?'以 2000-01-01 UTC 为教学起点读出日历。':'每 '+period+' ms 触发一次硬件定时事件。',[isRTC?'RTC':'可编程计数器',isRTC?'读日期':'IRQ',isRTC?'日历':p.hook],Math.min(i,2),
        [{label:'时间',value:t+' ms'},{label:isRTC?'日历':'次数',value:isRTC?new Date(946684800000+t).toISOString():i}],
        numeric('再过一个周期时，累计多少 ms？',t+period,'周期相加。',t+' + '+period+' ms。'),transfers)
    }
  }
  return {frames}
}

function solveDevice(p:Params) {
  if(p.view!=='controller')return peripheral(p)
  const registerBase=integer(p.base,0,2**48-16)
  const controller=p.controller as Controller
  const target=p.target.trim()?integer(p.target):devicePorts(controller,p.mode==='port'?0:registerBase)[1]
  const steps=decodeDevice({
    device:p.device as DeviceClass,action:p.action as Operation,mode:p.mode as 'MMIO'|'port',actor:p.actor as 'user'|'kernel',
    target,registerBase,controller,cached:p.cached==='yes',ready:integer(p.ready,1,128),
  })
  const names={keyboard:'字符流',network:'网络接口',disk:'块设备'}
  const frames:Frame[]=steps.map((s,i)=>{
    const old=steps[i-1]
    const rule='独立端口使用 IN / OUT。MMIO 通过受保护的 load/store 访问设备寄存器，需采用设备内存属性。'
    const profiles={
      disk:['可寻址','共享或独占','双向'],keyboard:['不可 seek','字符流','输入'],network:['socket','共享','双向'],
    }
    const panels=[
      flow('软件路径 · '+names[p.device as DeviceClass],['应用','设备无关层','驱动','中断处理'].map(v=>cell(v,v===s.actor?'当前':'',v===s.actor?'gold':'dim'))),
      flow('地址译码 · '+hex(target),[
        cell('CPU',p.actor==='kernel'?'内核态':'普通用户','blue'),cell('总线',p.mode==='port'?'独立端口':'物理地址','purple'),
        cell(s.actor==='RAM'?'RAM':'控制器',p.controller,'gold'),cell(names[p.device as DeviceClass],profiles[p.device as DeviceClass].join(' · '),'blue'),
      ]),
      grid('寄存器组 · 点击切换目标',['命令','状态','数据','地址'].map((v,j)=>{
        const t=s.ports[j]
        return cell(v+' '+hex(t),j===1?'busy='+s.busy:j===2?'FIFO':'–',t===target?'gold':'dim',undefined,{target:String(t)})
      }),4,'MMIO 寄存器窗口与文件 mmap 不同。文件映射可因页面未驻留产生缺页。'),
      queue('换设备保持调用不变',Object.entries(names).map(([device,name])=>cell(name,profiles[device as DeviceClass][0],p.device===device?'blue':'dim',undefined,{device}))),
    ]
    const next=steps[i+1]
    const question=next?.visible!==null&&next?.visible!==undefined?numeric('下一次读到的 busy 是几？',next.visible,rule,next.note):
      choice('CPU 所读的状态与设备实际状态一定相同吗？','不一定',['一定','不一定'],'错误内存属性会缓存旧值。','打开错误缓存模型，设备已清 busy 而 CPU 仍可能读 1。')
    return {tick:i,title:s.kind,label:s.kind,reason:s.note,rule,panels,question,data:s,
      metrics:[metric('设备拍号',s.tick),metric('设备 busy',s.busy),metric('CPU 所读',s.visible??'–'),metric('访问',s.done?'成功':s.kind)],
      events:[evt(s.kind,{'busy':[old?.busy??1,s.busy],'CPU 采样':[old?.visible??'–',s.visible??'–'],'状态寄存器':[hex(old?.raw??s.raw),hex(s.raw)],'FIFO':[old?.fifo.join(' ')||'空',s.fifo.join(' ')||'空']},{actor:s.actor})],
      transfers:[transfer('OS-09.1','对照文件 mmap',{mode:'shared',cached:'no'},'换到文件映射，保留冷读条件。','地址空间对照')],
      signature:JSON.stringify([s,p.controller,target]),tags:[s.kind],
    }
  })
  return {frames}
}

export const deviceLab=laboratory({
  id:'OS-13.1',unit:'步',model:'I/O 地址译码、驱动操作与设备剖面',cursor:4,
  source:'13-PPT 3–20、51–95，UART 等为任务书自拟',test:'src/osmem/io.test.ts',
  topics:['设备接口及操作域','独立端口、MMIO 与特权','busy 轮询与陈旧缓存','按键、网卡环、UART','RTC 与定时事件'],
  goal:'比较第三拍设备状态和 CPU 读数，改成设备内存后再试。',keywords:'MMIO PORT_4 寄存器 键盘 网卡 UART RTC',
  defaults:{view:'controller',device:'disk',action:'read',mode:'MMIO',actor:'kernel',ready:'3',cached:'no',target:'',base:'0xF000',controller:'CTRL-A',scan:'0x1E',baud:'9600',fifo:'4',count:'12',spacing:'500',
    packet:'1500',packetBase:'0x8000',index:'0',ring:'Rx',netError:'no',period:'2',events:'4',clock:'timer',hook:'quantum'},
  fields:[
    field('view','设备剖面',[['controller','控制器'],['key','键盘'],['net','网卡'],['uart','UART'],['timer','定时器']]),
    field('device','设备类型',[['disk','块设备'],['keyboard','字符'],['network','网络']],{when:p=>p.view==='controller'}),
    field('action','操作',['read','write','seek','socket'],{when:p=>p.view==='controller'}),
    field('mode','编址',[['MMIO','MMIO'],['port','独立端口']],{when:p=>p.view==='controller'}),
    field('actor','执行者',[['kernel','内核'],['user','用户']],{when:p=>p.view==='controller'}),
    toggle('cached','错误缓存模型',p=>p.view==='controller'),
    advanced('controller','驱动操作表',['CTRL-A','CTRL-B'],p=>p.view==='controller'),
    ...[['ready','清忙拍号','controller'],['base','寄存器起点','controller'],['target','目标地址（空为状态）','controller'],['scan','扫描码','key'],['packet','长度 / B','net'],['packetBase','缓冲基址','net'],['index','描述符号','net'],['baud','波特率','uart'],['count','发送长度 / B','uart'],['spacing','到达间隔 / μs','uart'],['period','周期 / ms','timer'],['events','事件数','timer']].map(([key,label,view])=>field(key,label,undefined,{when:p=>p.view===view,advanced:view==='controller'})),
    field('fifo','FIFO 或环深度',undefined,{when:p=>['net','uart'].includes(p.view)}),
    field('ring','描述符环',['Rx','Tx'],{when:p=>p.view==='net'}),toggle('netError','注入帧错误',p=>p.view==='net'),
    field('clock','时钟',[['RTC','日历 RTC'],['timer','可编程']],{when:p=>p.view==='timer'}),
    field('hook','事件去向',[['quantum','时间片'],['flush','写回'],['timeout','网络超时']],{when:p=>p.view==='timer'}),
  ],
  presets:[
    {name:'PORT_4 · 第三拍',params:{mode:'port'},cursor:6},{name:'MMIO 旧状态',params:{cached:'yes'},cursor:8},
    {name:'换 CTRL-B · 读 ready 位',params:{controller:'CTRL-B'},cursor:6},
    {name:'普通用户访问端口',params:{mode:'port',actor:'user'},cursor:2},
    {name:'键盘不能 seek',params:{device:'keyboard',action:'seek'},cursor:1},
    {name:'键盘扫描码',params:{view:'key'}},{name:'Rx 环与帧错误',params:{view:'net',netError:'yes'},cursor:1},
    {name:'UART · 8N1',params:{view:'uart'},cursor:8},{name:'时间片',params:{view:'timer'}},
  ],Board:ControllerBoard,solve:solveDevice,
})

function equipment() {
  const levels=['LUT','SDT','DCT','COCT','CHCT']
  const labels=['逻辑设备','系统设备','独占设备','控制器','通道']
  const steps:Frame[]=[]
  const owners=levels.map(()=>'–')
  const wait=levels.map(()=>'–')
  const add=(i:number,kind:string,reason:string,actor:string)=>{
    const panels=[
      flow('设备分配表',levels.map((v,j)=>cell(v,labels[j],i===j?'gold':'blue'))),
      table('独占设备争用',['表','持有者','等待队列'],levels.map((v,j)=>[v,owners[j],wait[j]])),
    ]
    steps.push({tick:steps.length,title:kind,label:levels[i],reason,rule:'按分配路径获取设备、控制器和通道，再逆序释放。',panels,
      question:choice('设备仍被 A 占用时 B 能执行 I/O 吗？','等待',['可立即使用','等待'],'此处为独占设备。','B 进入 DCT 等待队列。'),
      metrics:[metric('设备',owners[2]),metric('控制器',owners[3]),metric('通道',owners[4]),metric('排队',wait[2])],
      events:[evt(kind,{'表状态':['待检查',owners[i]+' / '+wait[i]]},{actor})]})
  }
  for(let i=0;i<5;i++){owners[i]='A';add(i,'A · '+labels[i],'A 取得 '+levels[i]+' 的映射或资源。','A')}
  wait[2]='B'
  add(2,'B 请求设备','A 已持有独占设备，B 排入等待队列。','B')
  for(let i=4;i>=2;i--){owners[i]='–';add(i,'释放 '+levels[i],'A 按通道、控制器、设备的顺序归还。','A')}
  owners[0]='B';owners[1]='B';wait[2]='–'
  for(let i=2;i<5;i++){owners[i]='B';add(i,'B · '+labels[i],'B 获得 '+levels[i]+'。','B')}
  return {frames:steps}
}

function solveRead(p:Params) {
  if(p.view==='allocation')return equipment()
  const fd=integer(p.fd,0,1024)
  const bytes=integer(p.bytes,0,4096)
  const offset=integer(p.offset,0,2**40)
  const block=integer(p.block,0,2**32-1)
  const length=integer(p.length,0,2**40)
  const q=Math.floor(offset/4096)
  const steps=blockingRead({
    fd,bytes,offset,block,length,cached:p.cached==='yes',busy:integer(p.busy,0,100000),
    fault:p.fault as 'none'|'media'|'range'|'lost'|'wrongId',retries:integer(p.retries,0,8),latency:integer(p.latency,1,100000),dispatch:integer(p.dispatch,0,100000),
  })
  const frames:Frame[]=steps.map((s,i)=>{
    const old=steps[i-1],next=steps[i+1]
    const rule='同一个请求从参数检查到缓存有效，再经 Ready 与获 CPU 两步，最后复制并增加偏移。'
    const question=next?choice('下一事件后线程是什么状态？',next.task,['Running','Ready','Waiting'],rule,next.kind+'，进入 '+next.task+'。'):
      numeric('本次实际复制多少个用户字节？',s.bytes,'DMA 读满块，用户只拿请求范围。',s.bytes+' B。')
    const transfers=[
      transfer('OS-A','切到综合 A',{fd:String(fd),cache:p.cached==='yes'?'all':'cold',fail:p.fault==='media'?'index':'no'},'仅沿用 FD、缓存冷热与介质故障意图，故障改在首个索引块。块大小、偏移、地址和工作负载由 mbox 的 32 B 场景接管。','读取条件'),
    ]
    if(fd===3&&p.fault!=='range') {
      const capacity=Math.max(2**34,Math.ceil(length/4096)*4096,(block+1)*4096)
      const index={offset:String(offset),count:String(bytes),blockBytes:'4096',pointerBytes:'4',size:String(length),volume:String(capacity),warm:p.cached==='yes'?'all':'cold'}
      transfers.unshift(transfer('OS-11.3','核对文件块索引',q<10?{...index,map:'direct',mappedQ:String(q),mappedBlock:String(block)}:index,
        '保留偏移、长度、缓存冷热和 4 KiB 块。'+(q<10?'直接项 '+q+' 指向已知块 '+block+'。':'间接项地址未知，只计算路径。')+(capacity>2**34?'卷容量按文件和已知盘块下界扩展至 '+capacity+' B。':''),'文件区间'))
      if(offset<=Math.max(4096,length)&&length<=16384) {
        // EOF and read(0) finish without a disk access and without changing the offset.
        const noData=offset>=length||bytes===0
        const finished=s.offset!==offset||s.kind==='EOF'||s.kind==='零长度返回'
        const script='open\n'+(offset?'seek 3 '+offset+'\n':'')+(noData||p.fault!=='media'||p.cached==='yes'?'read 3 '+bytes:'')
        transfers.unshift(transfer('OS-10.1','核对 FD 3 的打开偏移',{file:'',padTo:String(length),script},
          '沿用打开偏移、文件长与请求长度。未知字节以 ? 占位。完成时定位到 read 的结果，EOF 或零长度读取不移动偏移。','打开描述',Number(!!offset)+1+Number(finished)))
      }
      if(s.attempts)transfers.push(transfer('OS-12.1','查看设备服务时长',{lba:String(block),bytes:'4096',sectorBytes:'4096',medium:'HDD',queue:''},'物理块 '+block+' 映射为同号扇区，每扇区 4096 B。','已解析块'))
    }
    if(s.attempts&&s.dma)transfers.push(transfer('OS-13.2','展开 DMA 搬运',
      {blocks:'1',bytes:'4096',beat:'16',requests:String(block),mode:'DMA',notice:p.fault==='lost'?'poll':'IRQ'},
      '展开一笔物理块读，拍宽按 16 B 自拟。'+(p.fault==='lost'?'IRQ 丢失时使用超时轮询兜底，只投影查询完成位的动作。':
        p.fault==='wrongId'?'只投影本请求的有效完成通知，忽略其他请求的 IRQ。':''),'块请求'))
    const panels=[
      flow('请求 '+s.id+' · '+s.at+' ms',['应用','内核','页缓存','块层','驱动','控制器','ISR','调度器','CPU'].map(name=>cell(name,name===s.holder?s.kind:'',name===s.holder?'gold':'dim'))),
      table('同一系统调用',['FD','偏移','物理块','页有效','线程','已复制'],[[fd,s.offset,block,Number(s.valid),cell(s.task,undefined,s.task==='Ready'?'gold':s.task==='Waiting'?'striped':'blue'),s.bytes]]),
      queue('干预',[cell('保留暖缓存','游标复位','blue',undefined,{cached:'yes'}),cell('冷读','清除缓存','purple',undefined,{cached:'no'}),
        cell('设备争用','查看队列','gold',undefined,{view:'allocation'})],s.reason),
    ]
    return {
      tick:i,title:s.kind,label:s.kind,reason:s.reason,rule,panels,question,data:s,transfers,
      metrics:[metric('发盘',s.attempts,'次'),metric('DMA',s.dma,'B'),metric('IRQ',s.irq,'次'),metric('用户',s.bytes,'B')],
      events:[evt(s.kind,{'任务':[old?.task??'Running',s.task],'有效':[Number(old?.valid??false),Number(s.valid)],'偏移':[old?.offset??offset,s.offset],'DMA':[old?.dma??0,s.dma]},
        {actor:s.holder,requestId:s.id,causes:i?['OS-13.5/'+(i-1)+'/0']:[]})],
      tone:s.task==='Waiting'?'striped':s.task==='Ready'?'gold':'blue',tags:[s.kind,s.task],signature:JSON.stringify(s),
    }
  })
  return {frames,notes:['已经打开，元数据和用户页均在内存。独立场景采用 4 KiB 页和块，禁用预读。','设备请求号、DMA 交付、页有效、唤醒和返回分步提交。']}
}
export const readLab=laboratory({
  id:'OS-13.5',unit:'事件',model:'带请求 ID 的阻塞读取和设备表分配',cursor:10,manualCursor:9,
  topics:['请求生命周期','缓存、DMA 和设备 IRQ','Ready 与 Running','LUT 至 CHCT','排队、超时、错误与重试'],
  source:'13-PPT 96–123、124–129，4 KiB 对齐请求为任务书自拟',test:'src/osmem/io.test.ts',
  keywords:'阻塞读 文件缓存 DMA IRQ 设备分配 LUT DCT COCT CHCT',goal:'指出哪一步使页可读，哪一步让等待线程恢复 CPU。',
  defaults:{view:'read',fd:'3',bytes:'4096',length:'8192',offset:'0',cached:'no',busy:'0',fault:'none',retries:'2',latency:'5',dispatch:'1',block:'83'},
  fields:[
    field('view','视图',[['read','读取路径'],['allocation','设备争用']]),toggle('cached','数据缓存命中',p=>p.view==='read'),
    field('fault','故障',[['none','无'],['range','参数越界'],['media','介质错误'],['lost','IRQ 丢失'],['wrongId','无关 IRQ']],{when:p=>p.view==='read'}),
    ...[['busy','初始忙碌 / ms'],['fd','文件描述符'],['bytes','请求 / B'],['offset','打开偏移 / B'],['length','文件长 / B'],['block','物理块号'],['latency','设备服务 / ms'],['dispatch','派遣 / ms'],['retries','最大重试']].map(([key,label],i)=>field(key,label,undefined,{advanced:i>=3,when:p=>p.view==='read'})),
  ],
  presets:[
    {name:'冷读 · 刚唤醒',params:{},cursor:10},{name:'热读 4096 B',params:{cached:'yes'},cursor:4},
    {name:'介质持续失败',params:{fault:'media'},cursor:14},{name:'设备忙',params:{busy:'4'},cursor:6},
    {name:'拒绝越界',params:{fault:'range'},cursor:2},{name:'丢失通知与超时',params:{fault:'lost'},cursor:9},
    {name:'独占设备排队',params:{view:'allocation'},cursor:5},
  ],Board:ReadBoard,solve:solveRead,
})
