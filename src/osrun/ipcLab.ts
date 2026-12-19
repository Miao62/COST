import type {Lab,Params,Run} from '../core/types'
import {channel,dictionary,network,networkNames,ringBuffer,type Channel} from './ipc'
import {integer,list} from './numbers'
import {IPCBoard} from './IPCBoard'
import {action,cell,field,flow,grid,intro,jump,metric,numberQuestion,on,panel,pick,table,trace,values,yesNo,type Step} from './trace'
const channelNames={direct:'直连',mailbox:'邮箱',pipe:'匿名管道',named:'命名管道'}
export function ipcRun(p:Params):Run{
  const value=dictionary(p.word)
  if(p.scenario==='ring'){
    const n=integer(p.capacity,'槽数',2,64),counting=on(p.counting)
    const states=ringBuffer(n,p.ops,counting)
    const steps:Step[]=states.map((s,i)=>{
      const max=counting?n:n-1
      const prefix=list(p.ops.toUpperCase()).flatMap(op=>Array<string>(Number(op.slice(1)||1)).fill(op[0])).slice(0,i)
      const add=(cmd:string)=>({...action(cmd==='W'?'再写一项':'取出一项',{ops:[...prefix,cmd].join(' ')}),seek:i+1})
      return {
        data:s,state:{in:s.head,out:s.tail,占用:s.used,槽:s.slots,读取:s.reads,重试:s.spins},reads:['in','out','占用','槽'],
        requestId:'M1',title:s.cmd,label:s.cmd,reason:s.reason,
        panels:[
          flow('两个地址映射到同一物理缓冲',[cell('A · 0x1000',p.word,'blue'),cell('SHM1',s.used+' 项','gold'),cell('B · 0x9000',s.reads.includes('M1')?value:'尚未取到','purple')]),
          panel('memory','环形队列',s.slots.map((v,j)=>cell(v||'·',`${j} ${j===s.head?'in':''} ${j===s.tail?'out':''}`,j===s.head?'gold':j===s.tail?'purple':v?'blue':'off',v?v+' · '+p.word:'空位')),
            counting?'计数许可区分空与满，in 与 out 相等时也能装满。':'留一空位。in = out 为空，(in + 1) % N = out 为满。',Math.min(10,n)),
          grid('从当前状态继续',[add('W'),add('R'),{...action('切换容量规则',{counting:counting?'0':'1'}),seek:i}],3)
        ],
        metrics:[metric('in',s.head),metric('out',s.tail),metric('已占',s.used+'/'+max),metric('未成功尝试',s.spins,'次')],
        question:pick('如果现在写一项，能否直接放入？',s.used<max?'能':'不能',['能','不能'],counting?`当前剩 ${n-s.used} 份空位许可。`:`(${s.head} + 1) % ${n} = ${(s.head+1)%n}，与 out=${s.tail} 比较。`)
      }
    })
    return trace('shm',steps,{transfers:n<=12?[jump('OS-06.3','用计数信号量装满',{scenario:'buffer',size:String(n),wrong:'0',order:''},'保留槽位数，按计数信号量规则从空队列重填。','缓冲容量',n*5)]:[]})
  }
  if(p.scenario==='channel'){
    const cap=integer(p.limit,'通道容量',-1,32)
    const states=channel(p.transport as Channel,cap,on(p.block),p.script,on(p.related))
    return trace('channel',states.map((s,i)=>{
      const prefix=list(p.script).slice(0,i)
      return {
        state:{消息:s.queue,发送等待:s.blocked,接收等待:s.waiting,写端:s.writers,已交付:s.delivered,失败:s.failed,EOF:s.eof},
        reads:['消息','写端','发送等待','接收等待'],requestId:s.id||undefined,title:s.label,label:s.label,reason:s.reason,
        panels:[
          flow('通道与两端',[cell('S',s.blocked.length+' 条等待','blue'),cell('写端',String(s.writers)),cell('容量',cap===-1?'无界':String(cap)),cell('读端',s.eof?'EOF':s.waiting.join(' · ')||'可请求','purple')]),
          ...(['pipe','named'].includes(p.transport)?[table('描述符与端点',['进程','连接方式','读端','写端'],p.transport==='pipe'?
            [['父','创建后继承',on(p.related)?'R1':'未连接',s.writerIds.includes('W1')?'W1':'已关闭'],['子','继承 FD',on(p.related)?'R2':'未连接',s.writerIds.includes('W2')?'W2':'已关闭']]:
            [['用户 A','按名字打开','—',s.writerIds.join(' · ')||'已关闭'],['用户 B','同一路径','R1','—']],
            '当前有效写端 '+(s.writerIds.join(' · ')||'无')+'，按先后顺序关闭。')]:[]),
          panel('queue','通道内的消息',s.queue.length?s.queue.map(id=>cell(id,p.word,'blue')):['空']),
          panel('queue','已经交付',s.delivered.length?s.delivered.map(v=>cell(v,value,'green')):['空']),
          grid('选择下一条通道操作',[['S','发送'],['R','R1 接收'],['R2','R2 接收'],['C','关闭写端']].map(([cmd,title])=>({...action(title,{script:[...prefix,cmd].join(' ')}),seek:i+1})),4)
        ],metrics:[metric('排队',s.queue.length),metric('已交付',s.delivered.length),metric('失败',s.failed),metric('写端',s.writers)],
        question:numberQuestion('当前在通道内排队的完整消息有几条？',s.queue.length,'条','阻塞的发送者还没有把消息放入通道；同步会合不占通道容量。')
      }
    }),{notes:['本台用一条完整词典请求作为管道教学单元，省略字节流的拆包。发送等待表按独立请求编号记录。']})
  }
  const states=network(p.network as keyof typeof networkNames,p.client,p.server,p.word,on(p.drop),on(p.dedup))
  return trace('network',states.map((s,i)=>({
    data:s,state:{请求:s.id,位置:s.location,报文:s.payload,已执行:s.calls,返回:s.result,尝试:s.attempt},reads:['请求','报文','已执行','位置'],
    actor:s.location,requestId:s.id,label:s.op,title:s.op,reason:s.reason,
    panels:[
      flow('地址与端口',[cell('客户端',p.client,s.location===p.client?'gold':'blue'),cell('M1',s.payload),cell('服务端',p.server,s.location===p.server?'gold':'purple')]),
      table('最近收发与调用证据',['步骤','位置','事件','报文'],states.slice(Math.max(0,i-4),i+1).map((v,j)=>[Math.max(0,i-4)+j+1,v.location,v.op,v.payload])),
      grid('自同一请求重试',[action('丢弃应答',{drop:'1',dedup:'0'}),action('按 M1 去重',{drop:'1',dedup:'1'}),action('正常应答',{drop:'0'})],3)
    ],
    metrics:[metric('请求 ID','M1'),metric('调用尝试',s.attempt),metric('实际执行',s.calls),metric('返回',s.result||'等待')],
    question:numberQuestion('到当前事件，服务端实际执行查词几次？',s.calls,'次','核对查词事件。没有收到应答不说明请求没有执行。')
  })))
}
const by=(scenario:string)=>(p:Params)=>p.scenario===scenario
export const ipcLab:Lab={
  ...intro('03.3','环形缓冲、消息通道与请求应答状态机',['共享物理缓冲','有界与零容量通信','管道 EOF','Socket 和 RPC','请求去重','RMI / Mach / LPC'],'03-PPTX 64–95；03-PDF 51–70','process'),
  title:'同一个词典查询，三种传递方式',subtitle:'IPC · M1',unit:'步',cursor:9,Board:IPCBoard,
  defaults:{scenario:'ring',word:'page',capacity:'10',ops:'W9 R2 W2',counting:'0',transport:'mailbox',limit:'2',script:'S S S R R2',block:'0',related:'1',network:'tcp',client:'client:4101',server:'server:8080',drop:'0',dedup:'0'},
  fields:[
    field('scenario','传递方式',values({ring:'共享内存',channel:'消息与管道',network:'远程请求'})),
    field('ops','写入和读取',undefined,{when:by('ring'),hint:'W9 R2 W2 表示写 9、读 2、再写 2。'}),
    field('capacity','槽位数',undefined,{when:by('ring')}),field('counting','容量管理',[['0','留一空位'],['1','计数许可']],{when:by('ring')}),
    field('transport','通道',values(channelNames),{when:by('channel')}),field('limit','容量',[['0','会合'],['2','2 条'],['-1','无界']],{when:by('channel')}),
    field('script','操作序列',undefined,{when:by('channel'),hint:'S 发送，R 和 R2 接收，C 关闭写端，O 增加写端。'}),
    field('block','操作方式',[['0','非阻塞'],['1','阻塞']],{when:by('channel')}),field('related','进程有亲缘关系',yesNo,{when:by('channel')}),
    field('network','协议剖面',values(networkNames),{when:by('network')}),
    field('client','客户端地址',undefined,{when:by('network')}),field('server','服务端地址',undefined,{when:by('network')}),
    field('drop','首个应答丢失',yesNo,{when:by('network')}),field('dedup','按 ID 去重',yesNo,{when:by('network')}),
    field('word','查询词',undefined,{hint:'本地小词典收录 page、file、thread、process、memory、block、device。'})
  ],
  presets:[
    {name:'写 9、读 2、再写 2',params:{scenario:'ring',capacity:'10',ops:'W9 R2 W2',counting:'0'},cursor:9},
    {name:'尝试放入第 10 项',params:{scenario:'ring',capacity:'10',ops:'W10',counting:'0'},cursor:10,kind:'边界'},
    {name:'零容量会合',params:{scenario:'channel',transport:'mailbox',limit:'0',script:'S R',block:'1'},cursor:1},
    {name:'第三次发送失败',params:{scenario:'channel',transport:'mailbox',limit:'2',script:'S S S R R2',block:'0'},cursor:3},
    {name:'两名接收者同等候',params:{scenario:'channel',transport:'mailbox',limit:'2',script:'R R2 S',block:'1'},cursor:3},
    {name:'最后写端关闭再读',params:{scenario:'channel',transport:'pipe',limit:'2',script:'S C C R R',related:'1',block:'1'},cursor:4},
    {name:'独立进程与命名管道',params:{scenario:'channel',transport:'named',limit:'2',script:'S R C R',related:'0',block:'1'},cursor:2},
    {name:'TCP 连接',params:{scenario:'network',network:'tcp',drop:'0',dedup:'0'},cursor:3},
    {name:'RPC 回复丢失',params:{scenario:'network',network:'rpc',drop:'1',dedup:'0'},cursor:10,kind:'反例'},
    {name:'相同请求去重',params:{scenario:'network',network:'rpc',drop:'1',dedup:'1'},cursor:16}
  ],solve:ipcRun
}
