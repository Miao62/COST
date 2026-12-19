import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {advanced,cell,choice,field,flow,grid,jump,laboratory,metric,numeric,queue,table,toggle,transfer,tree,type Frame,type Params} from './kit'
import {hex,integer,ints,power,seq,split} from './numeric'
import {archiveTrace,poolTrace,remap,stableWrite,swapTrace,verified,type SwapKind} from './stable'
import {fileCache} from './durability'

function solveStable(p:Params) {
  const crash=integer(p.crash,0,4,'断电阶段')
  const steps=stableWrite(integer(p.value,0,255,'写入字节'),crash,p.flipA==='yes',p.flipB==='yes')
  const rule='先验有效标记和校验，再选最高版本完整副本。教学校验值 = (字节 + 17 × 版本号) mod 256。'
  const frames:Frame[]=steps.map((s,i)=>{
    const next=steps[i+1]
    const count=Number(verified(s.a))+Number(verified(s.b))
    return {
      tick:i,title:s.kind,label:s.kind,reason:s.note,rule,data:s,tone:s.failed?'red':'blue',
      panels:[
        table('双副本 · 依次更新',['副本','有效','版本','字节','存储校验','重算','判定'],[s.a,s.b].map((r,j)=>[j?'B':'A',Number(r.valid),'v'+r.version,hex(r.value,2),r.checksum,(r.value+17*r.version)&255,cell(verified(r)?'完整':'不可用',undefined,verified(r)?'blue':r.valid?'red':'striped')]),rule),
        queue('在哪一步后断电？',['写入前','A 未确认','A 已确认','B 未确认','B 已确认'].map((label,j)=>cell(label,undefined,j===crash?'gold':'dim',undefined,{crash:String(j)},j+1))),
        queue('故障注入 · 在恢复前翻转数据最低位',['A','B'].map(name=>cell(name,p['flip'+name]==='yes'?'已翻转':'完好',p['flip'+name]==='yes'?'red':'blue',undefined,{['flip'+name]:p['flip'+name]==='yes'?'no':'yes'},crash+1))),
        queue('已完成的阶段',steps.slice(0,i+1).map((v,j)=>jump(v.kind,j,v.selected===undefined?'':'v'+v.selected,i===j?'gold':'dim'))),
      ],
      metrics:[metric('可验证',count,'份'),metric('选用版本',s.selected??'–'),metric('恢复',s.failed?'失败':s.selected?'可恢复':'待检查')],
      question:next?numeric('下一步「'+next.kind+'」后，可验证副本有几份？',Number(verified(next.a))+Number(verified(next.b)),rule,next.note):choice('此次能恢复吗？',s.failed?'否':'是',['是','否'],rule,s.note),
    }
  })
  return {frames}
}
function solvePool(p:Params) {
  const total=integer(p.pool,2,256),first=integer(p.share,1,total-1,'A 配额')
  const a=integer(p.useA,1,first,'A 用量'),b=integer(p.useB,1,total-first,'B 用量')
  const block=integer(p.block,0,a+b-1,'块号')
  const steps=poolTrace(total,first,a,b,block,p.mirror==='yes',p.damageMirror==='yes',p.delete==='yes',p.backup==='yes')
  const rule='父节点持有子块校验，校验不匹配时仅能用已验证的冗余副本修复。'
  const frames:Frame[]=steps.map((s,i)=>{
    const recheck=(v:number|null)=>v===null?'无':String((v+block*17)&255)
    const next=steps[i+1]
    return {
      tick:i,label:s.kind,title:s.kind,reason:s.note,rule,data:s,tone:s.failed?'red':'blue',
      panels:[
        tree('ZFS · 父指针校验示意',[
          cell('存储池',total+' 逻辑块','blue'),cell('文件系统 '+s.fs,'根校验 '+s.root,s.verifiedParent?'blue':'dim'),
          cell('块指针 '+block,'期望 '+s.expected,'purple'),cell('主数据',s.primary===null?'已删除':hex(s.primary,2),s.failed?'red':'gold'),
        ],rule),
        table('按父节点校验核对副本',['位置','内容','重算值','与父指针匹配'],[s.primary,...(p.mirror==='yes'?[s.secondary]:[])].map((v,j)=>[
          j?'镜像':'主块',v===null?'无':hex(v,2),recheck(v),v===null?'–':Number(recheck(v))===s.expected?'是':'否',
        ])),
        grid('选块 · A 使用 '+a+'/'+first+'，B 使用 '+b+'/'+(total-first),seq(a+b).map(j=>cell(j,j<a?'A':'B',j===block?'gold':j<a?'blue':'purple','改为对该块操作',{block:String(j)})),Math.min(8,a+b)),
        queue('操作',[cell('翻转一位',undefined,'blue',undefined,{delete:'no'}),cell('同步删除',undefined,'striped',undefined,{delete:'yes'}),cell('镜像',p.mirror==='yes'?'开启':'关闭','purple',undefined,{mirror:p.mirror==='yes'?'no':'yes'})]),
      ],
      metrics:[metric('池剩余',total-a-b,'块'),metric('独立备份',s.archived?'保留':'无'),metric('主块',s.primary===null?'无':hex(s.primary)),metric('镜像',s.secondary===null?'无':hex(s.secondary))],
      question:next?choice('下一步后主块是否存在且符合原校验？',next.primary!==null&&(next.primary+block*17)%256===s.expected?'是':'否',['是','否'],rule,next.note):choice('是否成功保留了正确内容？',s.failed?'否':'是',['是','否'],rule,s.note),
    }
  })
  return {frames,notes:['仅演示存储池逻辑配额、父指针校验及修复关系。父校验为子校验和 mod 256，块校验为 (字节 + 17 × 块号) mod 256。教学算式不代表 ZFS 的实际实现。']}
}
const routes={
  local:['进程','本地 VFS 解析','主机文件系统','本地总线','块设备'],
  NAS:['进程','网络文件请求','NAS 端解析','NAS 文件系统','服务器块设备'],
  SAN:['进程','主机 VFS 解析','主机文件系统','SAN 块请求','远端 LUN'],
}
function solveRoute(p:Params) {
  const path=routes[p.route as keyof typeof routes]
  const server=p.route==='NAS'
  const rule=server?'NAS 服务器解析远端文件路径，网络上传文件请求。':p.route==='SAN'?'SAN 对主机暴露块设备，主机负责文件系统。':'本地总线传块，路径由本机解释。'
  const frames:Frame[]=path.map((title,i)=>({
    tick:i,title,label:title,rule,reason:rule,panels:[
      flow(p.path,path.slice(0,i+1).map((v,j)=>jump(v,j,undefined,i===j?'gold':'blue')),rule),
      queue('切换访问方式',Object.keys(routes).map(route=>cell(route,undefined,p.route===route?'gold':'dim',undefined,{route}))),
    ],
    metrics:[metric('后端',p.route),metric('解析位置',server?'服务器':'主机')],
    question:choice('路径名在哪里解析？',server?'服务器':'主机',['服务器','主机'],rule,rule),
    transfers:[transfer('OS-10.4','核对文件访问层',{route:server?'NFS':p.route,view:'network'},'NAS 选择 NFS 教学后端，比较相同请求的路径解析。','远端访问')],
  }))
  return {frames}
}
function solveMedia(p:Params) {
  const sectors=integer(p.sectors,1,1<<20,'数据扇区')
  const spares=integer(p.spares,0,65536,'备用扇区')
  const changes=remap(sectors,spares,ints(p.bad,64,sectors-1,'坏扇区'))
  const steps=[
    ['物理格式化','划分扇区和校验区，保留备用区。教学盘可见 '+sectors+' 个逻辑扇区。'],
    ['分区','按地址范围划出卷，保留传统分区表位置。'],
    ['建立文件系统','写卷元数据和根目录，方可按名字存放文件。'],
    ['传统 MBR 引导','历史示例由 BIOS 读入首扇区，按活动分区转入卷引导程序。'],
    ...changes.map(v=>['重映射 '+v.id,v.replacement===undefined?'备用扇区已耗尽，返回介质错误。':v.existing?'重复报告，保持已有映射。':'对主机保持 LBA '+v.id+'，介质改用备用扇区 '+v.replacement+'。']),
  ]
  const frames:Frame[]=steps.map(([title,reason],i)=>{
    const v=changes[i-4],remaining=v?.remaining??spares
    const rule='坏扇区重映射只改变设备内部位置，上层逻辑地址保持。'
    return {
      tick:i,title,label:title,reason,rule,data:v,
      panels:[
        flow('模拟设备阶段',steps.slice(0,4).map(([name],j)=>jump(name,j,undefined,i===j?'gold':i>j?'blue':'dim'))),
        table('设备内部重映射',['LBA','备用物理扇区'],v?.map.map(pair=>pair)??[],rule),
        queue('备用区',seq(Math.min(16,spares)).map(j=>cell(sectors+j,j<spares-remaining?'接替':'空闲',j<spares-remaining?'gold':'dim')),spares>16?'只列前 16 个备用扇区。':''),
      ],metrics:[metric('可见扇区',sectors),metric('剩余备用',remaining),metric('已重映射',spares-remaining)],
      question:numeric('处理完当前阶段后还剩几个备用扇区？',remaining,rule,reason),
      transfers:[transfer('OS-11.1','查看文件系统布局',{view:i===3?'boot':'layout'},'使用独立的分区容量示例，观察元数据或传统引导流程。','卷剖面')],
    }
  })
  return {frames}
}
function solveArchive(p:Params) {
  const steps=archiveTrace(p.archive as 'tape'|'worm',p.archiveOps)
  const rule=p.archive==='tape'?'磁带按顺序移动，读写后带头停在下一条。':'WORM 可写一次、多次读，已写记录不可原位覆盖。'
  const frames:Frame[]=steps.map((s,i)=>{
    const next=steps[i+1]
    return {
      tick:i,title:s.action,label:s.action,reason:s.note,rule,data:s,tone:s.error?'red':'blue',
      panels:[
        grid('已写记录',s.written.map(id=>cell(id,undefined,id===s.position?'gold':'blue','从当前步骤追加读取',{archiveOps:[...split(p.archiveOps).slice(0,i),'R'+id].join(' ')},i+1)),Math.min(8,s.written.length)),
        queue('操作记录',steps.slice(0,i+1).map((v,j)=>jump(v.action,j,v.error?'失败':'位置 '+v.position,j===i?'gold':v.error?'red':'dim')),rule),
        queue('介质',['tape','worm'].map(archive=>cell(archive.toUpperCase(),undefined,p.archive===archive?'gold':'dim',undefined,{archive}))),
      ],metrics:[metric('位置',s.position,'条'),metric('已写记录',s.written.length,'条'),metric('带移动',s.distance,'条')],
      question:next?choice('下一步 '+next.action+' 能成功吗？',next.error?'否':'是',['是','否'],rule,next.note):numeric('当前介质包含几条记录？',s.written.length,rule,s.note),
    }
  })
  return {frames}
}
function solveEject(p:Params) {
  const safe=p.safe==='yes'
  const input=split(p.dirty).map(n=>'W'+integer(n,0,65535)).join(' ')
  const steps=fileCache(input+(safe?' S C':' C'),'unified',4)
  const rule='安全弹出先停止新请求、等待脏数据和必要元数据写回，再切断设备。'
  const frames:Frame[]=steps.map((s,i)=>{
    const end=i===steps.length-1
    const title=end?safe?'安全弹出完成':'直接拔出':s.kind
    const unsaved=new Set([...s.page.filter(v=>v.dirty).map(v=>v.id),...s.pending.map(v=>v[0])])
    return {
      tick:i,title,label:title,reason:end?'最新修改丢失 '+s.lost+' 块。':s.note,rule,data:s,
      panels:[
        flow('拔盘前后的数据路径',[cell('待持久化',[...unsaved].join(' ')||'空','gold'),cell('稳定介质',s.stable.map(v=>v[0]).join(' ')||'空','blue'),cell('丢失',s.lost+' 块',s.lost?'red':'dim')],rule),
        queue('动作',[cell('安全弹出','等待写回',safe?'gold':'dim',undefined,{safe:'yes'},999),cell('直接拔盘','丢弃易失状态',safe?'dim':'gold',undefined,{safe:'no'},999)]),
      ],
      metrics:[metric('待持久化',unsaved.size,'块'),metric('已持久化',s.stable.length,'块'),metric('丢失',s.lost,'块')],
      question:numeric('若此时突然断电，会额外丢失几块最新修改？',unsaved.size,rule,'只计算尚未稳定的不同块。'),
    }
  })
  return {frames}
}
function solveSwap(p:Params) {
  const bytes=power(p.pageBytes,2**40)
  const page=integer(p.page,0,2**48-1,'换出虚页')
  const states=swapTrace(p.swap,integer(p.slots,1,32,'交换槽数'))
  const rule='一个槽保存一页。交换文件还要映射文件偏移，裸分区从分区起点按槽号定位。'
  const frames:Frame[]=states.map((s,i)=>{
    const total=s.file.length*2
    const free=[...s.file,...s.raw].filter(v=>v===null).length
    const next=states[i+1]
    return {
      tick:i,title:s.action,label:s.action,reason:s.note,rule,data:s,tone:s.error?'red':'blue',
      metrics:[metric('换出页',page),metric('已用',total-free,'槽'),metric('空闲',free,'槽'),metric('后备偏移',s.slot===undefined?'–':s.slot*bytes,'B')],
      question:next?numeric('执行 '+next.action+' 后两个交换区共占用几槽？',[...next.file,...next.raw].filter(v=>v!==null).length,rule,next.note):numeric('交换区当前占几字节？',(total-free)*bytes,rule,'按页大小乘以已占槽数。'),
      transfers:s.area==='file'&&s.slot!==undefined&&bytes<=65536?[transfer('OS-11.3','按交换文件偏移求路径',{offset:String(s.slot*bytes),count:String(bytes)},'传递交换文件内的逻辑字节范围，无映射时不分配物理块。','交换槽')]:undefined,
    }
  })
  return {frames}
}
function StableBoard(b:BoardProps) {
  if(b.params.view!=='swap')return <Panels {...b}/>
  const {params:p,frame,cursor,patch}=b
  const s=frame.data as ReturnType<typeof swapTrace>[number]
  const page=String(integer(p.page))
  function add(action:string){patch({swap:[...split(p.swap).slice(0,cursor),action].join(' ')},cursor+1)}
  const names:Record<SwapKind,string>={file:'交换文件',raw:'裸分区'}
  const area=(kind:SwapKind)=>{
    const store=()=>add((kind==='file'?'F':'R')+page)
    return <section key={kind} className="om-swap-target" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(e.dataTransfer.getData('text/plain')===page)store()}} data-testid={'swap-'+kind}>
      <div className="om-swap-head"><strong>{names[kind]}</strong><button onClick={store}>换出至此</button></div>
      <div className="om-swap-slots">{s[kind].map((v,j)=><button key={j} disabled={v===null} data-current={s.slot===j&&s.area===kind} onClick={()=>v!==null&&add('-'+v)} title={v===null?'空闲槽':'点按换回并释放'}>
        <small>槽 {j}</small><strong>{v===null?'空':'P'+v}</strong><small>+{j*Number(p.pageBytes)} B</small>
      </button>)}</div>
    </section>
  }
  return <div className="om-board om-swap">
    <div className="om-swap-head"><button draggable="true" data-testid="swap-page" onDragStart={e=>e.dataTransfer.setData('text/plain',page)}>虚页 {page} · {p.pageBytes} B</button><span>拖到一个交换区，点占用槽换回</span></div>
    {area('file')}{area('raw')}
    <p className={s.error?'om-warning':''}>{s.note}</p>
  </div>
}
export const stableLab=laboratory({
  id:'OS-12.5',unit:'步',model:'设备、交换空间与稳定副本',cursor:3,Board:StableBoard,
  source:'12-PPT 45–52、53–63，稳定副本故障阶段与校验算式自拟',test:'src/osmem/storage.test.ts',
  topics:['本地/NAS/SAN','盘管理与坏扇区','交换槽','磁带和 WORM','安全弹出','稳定副本','ZFS 父指针与备份'],
  goal:'断电时哪个副本真正完整？在主副本各翻转一个数据位观察失败条件。',
  keywords:'ZFS 稳定存储 swap map NAS SAN WORM 磁带 备份',
  defaults:{view:'stable',crash:'2',value:'42',flipA:'no',flipB:'no',pool:'32',share:'16',useA:'6',useB:'8',block:'4',mirror:'yes',damageMirror:'no',delete:'no',backup:'no',path:'/usr/ast/mbox',route:'local',sectors:'128',spares:'2',bad:'5 83 5 104',archive:'tape',archiveOps:'R2 R0 W1 R2 W2',safe:'no',dirty:'1 4 5',slots:'8',page:'3',pageBytes:'4096',swap:'F3 R4 -3'},
  fields:[
    field('view','剖面',[['stable','双副本断电'],['pool','ZFS 示意'],['route','访问路径'],['media','盘面管理'],['swap','交换槽'],['archive','归档'],['eject','弹出']]),
    field('crash','断电前步数 0–4',undefined,{when:p=>p.view==='stable'}),field('value','目标字节',undefined,{when:p=>p.view==='stable'}),
    toggle('flipA','损坏 A',p=>p.view==='stable'),toggle('flipB','损坏 B',p=>p.view==='stable'),
    ...[['pool','池块数'],['share','A 配额'],['useA','A 用量'],['useB','B 用量'],['block','目标块']].map(([k,s])=>field(k,s,undefined,{when:p=>p.view==='pool'})),
    toggle('mirror','镜像',p=>p.view==='pool'),toggle('damageMirror','镜像也损坏',p=>p.view==='pool'&&p.mirror==='yes'&&p.delete==='no'),toggle('delete','误删除',p=>p.view==='pool'),toggle('backup','独立备份',p=>p.view==='pool'),
    field('route','访问途径',['local','NAS','SAN'],{when:p=>p.view==='route'}),advanced('path','文件名',undefined,p=>p.view==='route'),
    ...[['sectors','数据扇区'],['spares','备用扇区'],['bad','损坏 LBA']].map(([k,s])=>field(k,s,undefined,{when:p=>p.view==='media'})),
    field('archive','介质',[['tape','磁带'],['worm','WORM']],{when:p=>p.view==='archive'}),field('archiveOps','归档读写 Rn / Wn',undefined,{when:p=>p.view==='archive'}),
    toggle('safe','安全弹出',p=>p.view==='eject'),field('dirty','脏块号',undefined,{when:p=>p.view==='eject'}),
    ...[['slots','每区槽数'],['page','拖动的虚页号'],['pageBytes','页长 / B'],['swap','Fn 文件 / Rn 裸分区 / -n 释放']].map(([k,s])=>field(k,s,undefined,{when:p=>p.view==='swap'})),
  ],
  presets:[
    {name:'A 完整，B 旧版',params:{}},{name:'A 写到一半',params:{crash:'1'}},{name:'两个副本均损坏',params:{flipA:'yes',flipB:'yes'},cursor:4},
    {name:'父指针与镜像',params:{view:'pool'},cursor:4},{name:'缺少冗余',params:{view:'pool',mirror:'no'},cursor:4},
    {name:'镜像同步误删',params:{view:'pool',delete:'yes'},cursor:2},{name:'独立备份恢复',params:{view:'pool',delete:'yes',backup:'yes'}},
    {name:'SAN 访问文件',params:{view:'route',route:'SAN'}},{name:'坏扇区重映射',params:{view:'media'},cursor:6},
    {name:'换出页拖放',params:{view:'swap',swap:''},cursor:0},{name:'磁带回卷',params:{view:'archive'}},{name:'WORM 拒绝覆盖',params:{view:'archive',archive:'worm'}},
    {name:'直接拔盘',params:{view:'eject'},cursor:4},{name:'安全弹出',params:{view:'eject',safe:'yes'},cursor:5},
  ],
  solve:p=>p.view==='stable'?solveStable(p):p.view==='pool'?solvePool(p):p.view==='route'?solveRoute(p):p.view==='media'?solveMedia(p):p.view==='archive'?solveArchive(p):p.view==='eject'?solveEject(p):solveSwap(p),
  limitations:['稳定副本使用简化的校验和与有效标记。父指针示意只注入叶数据位错误，可信根与父元数据完好。'],
})
