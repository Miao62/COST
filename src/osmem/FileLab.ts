import {copyDefaults,copyFile,type Call} from '../joint/copy'
import {advanced,cell,choice,evt,field,flow,grid,jump,laboratory,metric,numeric,queue,table,toggle,transfer,type Frame,type Params,type Question,type Panel} from './kit'
import {check,hex,integer,ints,seq,split} from './numeric'
import {accessCheck,fileActions,lockTrace,namesDefault,recordLookup,type Identity,type Lookup} from './files'
import {directories,type TreeKind} from './directory'
import {RecordBoard,type RecordState,type RecordTrace} from './RecordBoard'
import {FileBoard} from './FileBoard'
import {Namespace} from './Namespace'

const standard='open\nopen\ndup 3\nread 3 3\nread 5 2\nread 4 2\nclose 3\nread 5 5\nread 5 1\nread 3 1'
function solveFiles(p:Params) {
  if(p.task==='copy'){
    const params={...copyDefaults,file:p.file,size:'other',bufCap:p.buffer,limit:p.short,fd:p.fd}
    const run=copyFile(params)
    run.frames.forEach(f=>{
      const c=f.data as Call
      f.panels=[
        flow('文件复制 · 有效字节未写完不能再次 read',[
          cell('源偏移',String(c.off),'blue'),cell(c.name,c.args,c.error?'red':'purple'),cell('返回',String(c.ret),'gold'),cell('目标',c.dest.length+' B','blue'),
        ]),
        grid('用户缓冲 · 灰色为旧值或已写前缀',c.buf.map((v,j)=>cell(v===null?'–':hex(v,2),'槽 '+j,j>=c.used&&j<c.valid?'gold':'dim')),Math.min(8,c.buf.length)),
        queue('已写入的目标字节',c.dest.length?c.dest.slice(-24).map(v=>cell(hex(v,2),v>=32&&v<127?String.fromCharCode(v):'·','blue')):['空']),
      ]
    })
    run.transfers=[transfer('OS-02.1','回到系统调用复制程序',params,'带入文件内容、读缓冲大小、短写上限与 FD。','复制程序')]
    return run
  }
  const padTo=integer(p.padTo||'0',0,16384,'最低文件长度')
  const steps=fileActions(p.file,p.script,padTo)
  const frames:Frame[]=steps.map((s,i)=>{
    const prev=steps[i-1],next=steps[i+1]
    const entry=s.open.find(o=>o.id===s.description)
    const owner=entry?.inode??s.nodes[0]?.id
    const file=s.nodes.find(n=>n.id===owner)
    const rule='偏移属于打开描述。独立 open 各有自己的偏移，dup 与 fork 继承同一打开描述。'
    let question:Question=numeric('当前有几个独立打开描述？',s.open.length,rule,'按唯一 O 编号计，共 '+s.open.length+' 份。')
    if(next) {
      if(next.error)question=choice('下一步 '+next.command+' 有什么结果？',next.error,['成功','EBADF','ENOENT','EEXIST','EFBIG','EAGAIN'],'先检查路径、进程 FD 与权限。',next.note)
      else if(next.kind==='read'&&next.description!==undefined)question=choice('下一步 '+next.command+' 移动哪个游标？',Number(next.result)?'O'+next.description:'不移动',[...s.open.map(o=>'O'+o.id),'不移动'],'先找 FD 所引用的 O，再求 min(请求长度，可读剩余量)。',next.note)
      else if(next.kind==='open'||next.kind==='dup')question=numeric('下一步 '+next.command+' 返回哪个 FD？',Number(next.result),'分配最小空闲描述符。',next.note)
      else question=numeric('执行 '+next.command+' 后有几个打开描述？',next.open.length,rule,next.note)
    }
    const transfers=file&&file.content.length<=512?[transfer('OS-02.1','复制当前文件内容',{file:file.content,size:'3',limit:'0'},'取当前字节副本，不继承进程打开表。以 3 B 缓冲区顺序复制，不限单次写入量。','文件内容')]:[]
    if(entry&&file)transfers.push(transfer('OS-11.3','把游标送到混合索引',{offset:String(entry.offset),size:String(file.content.length),count:'1'},'沿用文件长度与游标。该文件未给出地址表，只计算逻辑路径。','文件字节'))
    return {
      tick:i,label:s.kind,title:s.command+' → '+(s.error||s.result),reason:s.note,rule,question,data:s,transfers,
      metrics:[metric('当前偏移',entry?.offset??'–','B'),metric('打开描述',s.open.length,'份'),metric('FD 引用',s.descriptors.length,'个'),metric('硬链接',file?.links??0,'个')],
      events:[evt(s.kind,{'描述偏移':[prev?.open.map(o=>'O'+o.id+'='+o.offset).join(' ')||'空',s.open.map(o=>'O'+o.id+'='+o.offset).join(' ')||'空'],
        '引用数':[prev?.descriptors.length??0,s.descriptors.length],'结果':['–',s.error||s.result]},{actor:s.process,phase:s.error?'eval':'commit'})],
      tone:s.error?'red':'blue',tags:[s.kind,s.error].filter(Boolean),signature:JSON.stringify(s),effects:JSON.stringify([s.open,s.nodes]),
    }
  })
  return {frames,notes:['按可打印 ASCII 编址，空洞补零。最多 128 行，文件上限 '+Math.max(4096,padTo)+' B。'+(padTo?'首个文件用 ? 补齐到 '+padTo+' B。':''),'脚本每行一条，P/C 指父子。可用 open [名字] [r|rw|a]、dup、fork、read、write、append、seek、truncate、close、create、rename、link、unlink。']}
}

export const fileLab=laboratory({
  id:'OS-10.1',unit:'次',model:'进程 FD、共享打开描述和 UNIX 文件身份',cursor:4,manualCursor:4,
  topics:['open / dup / fork 偏移','读写、seek、追加和 EOF','创建、改名、截断与删除','引用计数与回收','复制及短写'],
  source:'10-PPT 5–17、19–29，ASCII 文件及调用为任务书自拟',test:'src/osmem/files.test.ts',
  goal:'预判下一次读移动的是哪个游标。删除名字和关闭最后一个引用会怎样？',keywords:'打开文件表 FD FCB dup fork seek truncate EOF read',
  defaults:{task:'script',file:'ABCDEFGH',script:standard,fold:'no',buffer:'3',short:'0',fd:'3',padTo:'0'},
  fields:[
    field('task','程序',[['script','文件操作'],['copy','循环复制']]),
    field('file','初始文件 A'),field('script','系统调用脚本',undefined,{when:p=>p.task==='script',multiline:true,hint:'每行一条，可在预设中选 fork、追加、删除等变式'}),
    toggle('fold','折叠为两级表',p=>p.task==='script'),
    advanced('padTo','用 ? 补齐到 / B',undefined,p=>p.task==='script'),
    field('buffer','读缓冲容量 / B',undefined,{when:p=>p.task==='copy'}),field('short','写上限（0 为不限）',undefined,{when:p=>p.task==='copy'}),
    field('fd','源 FD',undefined,{when:p=>p.task==='copy'}),
  ],
  presets:[
    {name:'独立打开与 dup',params:{}},
    {name:'fork · 父子共享',params:{script:'open\nopen\nfork\nread 3 3\nC read 3 2\nC read 4 2'},cursor:5},
    {name:'覆盖、追加与截断',params:{script:'open rw\nseek 3 2\nwrite 3 XY\nappend 3 Z\ntruncate 3 0\nread 3 1\nwrite 3 Q'},cursor:5},
    {name:'删除后仍可读',params:{script:'open\nrename A box\nunlink box\nread 3 2\ncreate A\nclose 3'},cursor:4},
    {name:'只读写入反例',params:{script:'open\nwrite 3 Q'},cursor:2},
    {name:'3 B 缓冲复制',params:{task:'copy'},cursor:6},
    {name:'短写补齐',params:{task:'copy',short:'2'},cursor:3},
    {name:'坏 FD 与 EOF 对照',params:{task:'copy',fd:'9'},cursor:2},
  ],Board:FileBoard,solve:solveFiles,
})

function solveRecords(p:Params) {
  const names=p.names.split(/[,，;\n]/).map(v=>v.trim()).filter(Boolean)
  const fixed=integer(p.width,1,1e5,'定长')
  const lengths=p.form==='variable'?ints(p.lengths,128,1e6,'记录长度'):names.map(()=>fixed)
  const position=integer(p.position,0,names.length,'记录序号')
  const atEnd=position===names.length
  const x=recordLookup(names,p.key,p.method as Lookup,lengths,Math.min(position,names.length-1))
  if(p.operation==='lookup'&&p.method==='direct')check(!atEnd,'直接查键需填有效的记录号')
  const actions=[...x.indexChecks.map(v=>({index:v,row:-1})),...x.checks.map(row=>({index:'',row}))]
  const blockBytes=integer(p.blockBytes,1,65536,'块长')
  const blocks=ints(p.map,256,2**32-1,'物理块序列')
  const operations=p.operation==='lookup'?actions:[{index:'',row:p.operation==='reset'?0:position}]
  const total=x.records.reduce((n,row)=>n+row.length,0)
  const requestedByte=integer(p.byte,0,1e6,'记录内位置')
  const encoded=x.records.map(row=>new TextEncoder().encode(row.name))
  const data:RecordTrace={records:x.records,addresses:x.addresses,total,operations,blockBytes,blocks}
  const frames:Frame[]=seq(operations.length+1).map(i=>{
    const before=operations.slice(0,i)
    const r=before.at(-1)
    const current=r?.row??-1
    const eof=current===x.records.length
    const address=eof?total:current>=0?x.addresses[current]:0
    const rule=p.form==='variable'?'变长记录起点等于该条之前所有长度之和。':'定长记录地址 = 记录号 × '+fixed+'。'
    const checks=p.operation==='position'||p.operation==='reset'||eof?0:before.filter(v=>v.row>=0).length
    const indexChecks=before.filter(v=>v.index).length
    const label=p.operation!=='lookup'?p.operation:r?.index?'索引比较':'主记录'
    const query=p.operation==='lookup',last=i===operations.length
    const next=current<0?position:p.operation==='read'?Math.min(position+1,names.length):current
    const byte=current>=0&&!eof?Math.min(x.records[current].length-1,requestedByte):0
    const value=encoded[current]?.[byte]??0
    const status=!i?'尚未定位':eof?p.operation==='read'?'EOF · 读到 0 B':'定位到 EOF':
      query?last?x.found<0?'未找到':'找到 #'+current:r?.index?'核对 '+r.index:'已检查 '+checks+' 条':
      p.operation==='read'?'读到 '+x.records[current].name:p.operation==='reset'?'游标已复位':'定位 #'+current
    const ask=operations[i]
    const askOffset=ask&&ask.row>=0?ask.row:position
    const question=ask?.index?choice('下一次比较会访问哪里？','索引',['索引','主文件'],'先核对索引，命中目标或对应分组后再读记录。','下一次核对索引 '+ask.index+'。'):
      !ask&&query?numeric('这次查键共检查了几条主记录？',checks,'索引比较另计，读取记录时才增加主记录数。','共 '+checks+' 条，索引另比较 '+indexChecks+' 次。'):
      numeric((askOffset===names.length?'EOF':'记录 '+askOffset)+' 的逻辑偏移是多少字节？',askOffset===names.length?total:x.addresses[askOffset],rule,rule)
    return {
      tick:i,label:i?label:'初态',title:!i?'定位 '+p.key:eof?'文件末尾 · EOF':r?.index?'核对索引 '+r.index:'#'+current+' · '+x.records[current]?.name,
      reason:eof?'游标在文件尾，read_next 返回 0。':r?.index?i===operations.length&&x.found===-1?'索引未匹配，无须读取主文件。':'只增加索引比较，尚未读取主文件。':current<0?'选择一个键或记录位置。':rule+' 当前逻辑起点 '+address+' B。'+(i===operations.length&&p.operation==='lookup'&&x.found===-1?'本路径未匹配。':''),
      rule,question,
      metrics:[metric('索引比较',indexChecks,'次'),metric('主记录',checks,'条'),metric('逻辑起点',current<0?'–':address,'B'),metric('游标',next,'条')],
      signature:JSON.stringify([before,current,address,next,byte,value,p.layout,blocks,p.mapMode,p.cached]),
      data:{current,address,checks,next,indexChecks,byte,value,status} satisfies RecordState,
      transfers:current<0||eof?undefined:[
        transfer('OS-11.3','按记录范围查索引',{offset:String(address),size:String(total),count:String(x.records[current].length)},'按记录起点和长度传递文件字节范围，不复用演示盘号。','记录范围'),
        transfer('OS-09.1',p.mapMode==='read'?'跟踪 FD 复制':'观察首次映射触碰',{mode:p.mapMode,fileBase:String(address+byte-byte%1024),mapBase:'0x4000',mapVA:hex(0x4000+byte%1024),pageBytes:'1024',cached:p.cached,initial:String(value),writes:'1'},'跟踪文件第 '+(address+byte)+' 字节。教学映射以记录起点为基准，展开含该字节的 1 KiB 窗口。','记录字节'),
      ],
    }
  })
  return {frames,data,preferredCursor:frames.length-1,notes:['全索引按有序键二分。首字母索引先顺序查组名，再在该组中逐条核对。物理布局采用自拟小块示意。','教学记录的姓名键单独保存。姓名按 UTF-8 放入指定字节，超长截断，短于记录则补 0。记录内位置超出本条范围时选择末字节。']}
}
export const recordLab=laboratory({
  id:'OS-10.2',unit:'步',model:'记录寻址、全索引与稀疏索引',cursor:5,manualCursor:0,Board:RecordBoard,
  source:'10-PPT 18、30–44，姓名记录第 38 页',test:'src/osmem/files.test.ts',
  topics:['定长与变长记录','顺序、直接、全索引和稀疏索引','读游标与逻辑顺序','映射路径交接'],
  goal:'分别统计为找到 Bi Jing 做了多少次索引比较、读了几条记录。',keywords:'read_next 直接访问 姓名 索引 文件映射',
  defaults:{names:namesDefault.join(', '),key:'Bi Jing',method:'sequential',form:'fixed',operation:'lookup',position:'4',width:'16',lengths:'7 7 7 8 7 8',layout:'continuous',map:'9 3 14 1 7 8 0 5',blockBytes:'32',mapMode:'shared',cached:'no',byte:'0'},
  fields:[
    field('method','查找方式',[['sequential','顺序'],['direct','直接'],['full','全索引'],['sparse','稀疏']]),
    field('key','姓名键'),field('position','记录序号'),field('operation','操作',[['lookup','查键'],['reset','复位'],['position','定位'],['read','读取']]),
    field('form','记录格式',[['fixed','定长'],['variable','变长']]),field('width','记录 / B',undefined,{when:p=>p.form==='fixed'}),
    field('lengths','各记录长度',undefined,{when:p=>p.form==='variable'}),advanced('names','姓名（逗号分隔）'),
    advanced('layout','物理布局',[['continuous','连续'],['mapped','分散']]),advanced('map','物理块序列'),advanced('blockBytes','块大小 / B'),
    advanced('byte','记录内位置 / B'),
    advanced('mapMode','交接到 09.1',[['shared','共享'],['private','私有'],['read','复制']]),toggle('cached','文件缓存已热'),
  ],
  presets:[
    {name:'顺序 · Bi Jing',params:{}},{name:'直接访问 #4',params:{method:'direct'},cursor:1},
    {name:'变长记录',params:{method:'direct',form:'variable'},cursor:1},
    {name:'首字母稀疏索引',params:{method:'sparse'},cursor:4},{name:'全索引',params:{method:'full'}},
    {name:'键不存在',params:{key:'Zhao',method:'sparse'},cursor:2},
    {name:'私有映射 · 已缓存的 i',params:{mapMode:'private',cached:'yes',byte:'1'}},
    {name:'尾记录后再读',params:{operation:'read',position:'6'},cursor:1},
  ],solve:solveRecords,
})

const linkScript='open /A\nlink /A /H\nsymlink /A /S\nunlink /A\nread /H\nread /S\nunlink /H\nfdread 3\nclose 3\ncreate /A\nread /S'
function solveDirs(p:Params) {
  const states=directories(p.script,p.kind as TreeKind,p.cwd,integer(p.depth,1,64))
  const frames:Frame[]=states.map((s,i)=>{
    const now=s.nodes.find(v=>v.id===s.selected)
    const next=states[i+1]
    const rule='目录项保存名字到卷内对象的映射。硬链接计数降到零后，打开描述仍可保持文件存活。软链接保留目标路径。'
    const highlighted=s.entries.filter(v=>!v.hidden)
    const panels:Panel[]=[
      flow('路径解析 · 当前 '+s.cwd,s.path.length?s.path.slice(-8).map((v,j)=>cell(v,'',j===s.path.length-1?'gold':'blue')):[cell(s.command,'',s.error?'red':'purple')],s.note),
      table('卷与目录 · '+(s.mounted?'v2 已挂载':'v1 原目录'),['目录','名字','目标卷:inode','类型','nlink','打开'],
        highlighted.map(v=>{
          const obj=s.nodes.find(n=>n.id===v.id)!
          return [v.directory,cell(v.name,undefined,v.id===s.selected?'gold':'blue'),v.id,obj.type,obj.nlink,obj.opens]
        })),
      queue('无可见名字但仍存活的对象',s.nodes.filter(x=>x.id!=='v1:0'&&x.id!=='v2:0'&&!x.reachable).map(x=>cell(x.id,'nlink '+x.nlink+'，FD '+x.opens,'gold')),s.cycles.length?'检测到目录环 '+s.cycles.join('、')+'。单靠引用计数未必能释放。':'用卷与 inode 联合去重。'),
      queue('打开文件',s.descriptors.length?s.descriptors.map(d=>cell('FD '+d.fd,d.id,'blue')):['无']),
    ]
    return {
      tick:i,label:s.kind,title:s.command,reason:s.note,rule,panels,data:s,
      metrics:[metric('对象',s.selected??'–'),metric('nlink',now?.nlink??'–'),metric('打开',s.descriptors.length,'项'),metric('环',s.cycles.length,'处')],
      question:next?choice('下一步「'+next.command+'」能成功吗？',next.error?'失败':'成功',['成功','失败'],rule,next.note):
        numeric('当前目录图中还有几处回边？',s.cycles.length,'按卷与 inode 标识同一个对象。',s.note),
      tone:s.error?'red':'blue',events:[evt(s.kind,{'选中对象':[states[i-1]?.selected??'–',s.selected??'–'],'打开引用':[states[i-1]?.descriptors.length??0,s.descriptors.length],'目录项':[states[i-1]?.entries.length??0,s.entries.length]},
        {phase:s.error?'eval':'commit'})],signature:JSON.stringify(s),
    }
  })
  return {frames,notes:['脚本可用 mkdir、create、link、symlink、dirlink、unlink、rename、read、lookup、cd、ls、open、fdread、close、mount、umount、scan。pcreate/qcreate 演示双用户命名冲突。','循环分享为一般图教学模型，不模拟 UNIX 对目录硬链接的实际限制。']}
}
export const directoryLab=laboratory({
  id:'OS-10.3',unit:'步',model:'双卷内存目录图、路径与引用生存期',cursor:4,
  source:'10-PPT 45–66，链接与挂载顺序为任务书自拟',test:'src/osmem/files.test.ts',
  topics:['单级与两级命名空间','相对和绝对路径','硬链接与软链接','环检测和不可达对象','跨卷与挂载'],
  goal:'删除最后一个名字后再读打开的 FD，解释何时回收。',keywords:'硬链接 软链接 nlink inode 挂载 DAG 环',
  defaults:{kind:'tree',script:linkScript,cwd:'/',depth:'12'},
  fields:[field('kind','目录模型',[['flat','单级'],['two','两级'],['tree','树'],['dag','共享 DAG'],['graph','一般图']]),field('script','目录操作',undefined,{multiline:true}),field('cwd','起始目录'),advanced('depth','符号展开上限')],
  presets:[
    {name:'删除 A 与 H',params:{}},{name:'同名冲突',params:{kind:'flat',script:'pcreate notes\nqcreate notes'},cursor:2},
    {name:'两级同名',params:{kind:'two',script:'pcreate notes\nqcreate notes'},cursor:2},
    {name:'相对路径',params:{script:'cd /p\nmkdir docs\ncreate docs/file\nrename docs/file docs/report\nls ./docs\nread ../p/docs/report'},cursor:6},
    {name:'跨卷与挂载',params:{script:'ls /mnt\nmount\nls /mnt\nlink /A /mnt/H\nsymlink /A /mnt/S\nread /mnt/S\numount\nls /mnt'},cursor:4},
    {name:'不可达环',params:{kind:'graph',script:'mkdir /X\ndirlink /X /X/loop\nunlink /X\nscan'},cursor:4},
    {name:'DAG 拒绝回边',params:{kind:'dag',script:'mkdir /X\ndirlink /X /X/loop'},cursor:2},
    {name:'软链接循环',params:{script:'symlink /Y /X\nsymlink /X /Y\nread /X'},cursor:3},
  ],Board:Namespace,solve:solveDirs,
})

function solveLocks(p:Params){
  const cooperate=p.cooperate==='yes'
  const mandatory=p.locks==='mandatory'
  const locks=lockTrace(mandatory,cooperate)
  const rule='P、Q 可共享。R 的独占申请要等两者都释放。建议锁依赖合作，强制锁也约束直接写入。'
  const frames:Frame[]=locks.map((lock,i)=>{
    const next=locks[i+1]
    const reason=lock.step+'。'+(lock.allowed?i===2?'建议锁不拦截不合作进程的写入。':'允许执行。':
      cooperate?'仍有共享持有者，R 进入等待队列。':'强制锁阻止冲突写入。本次未申请锁，不加入锁等待队列。')
    const question=i===1?
      choice(cooperate?'R 现在申请独占锁，能立即获得吗？':'R 跳过锁申请直接写入，能立即写入吗？',next.allowed?'能':'不能',['能','不能'],rule,
        cooperate?'P、Q 尚未释放共享锁。':mandatory?'强制锁会阻止写入。':'建议锁依赖进程合作。'):
      next?numeric('下一事件是「'+next.step+'」。之后有几名共享持有者？',next.shared.length,rule,next.step+' 后有 '+next.shared.length+' 名共享持有者。'):
      choice('若 P、Q 还持有共享锁，R 不申请锁就直接写入，当前锁模型会阻止吗？',mandatory?'会':'不会',['会','不会'],rule,mandatory?'强制锁直接约束冲突 I/O。':'建议锁只约束合作申请。')
    const state=flow('资源状态 · '+(mandatory?'强制锁':'建议锁'),[cell('共享持有者',lock.shared.join(' ')||'无','blue'),cell('独占持有者',lock.exclusive||'无','purple'),cell('等待队列',lock.waiting.join(' ')||'无','gold')])
    return {
      tick:i,title:lock.step,label:lock.step,reason,rule,question,givens:[state],
      panels:[
        state,
        queue('已执行操作',locks.slice(0,i+1).map((v,j)=>jump(v.step,j,v.allowed?'通过':cooperate?'等待':'阻止',v.allowed?'blue':'striped'))),
      ],
      metrics:[metric('共享锁',lock.shared.length),metric('独占',lock.exclusive||'–'),metric('等待',lock.waiting.length)],
      signature:JSON.stringify([lock,mandatory,cooperate]),
    }
  })
  return {frames,notes:['按整文件冲突建模。合作进程显式申请锁，不合作进程直接尝试一次写入。']}
}

function solveRoutes(p:Params){
  const offset=integer(p.offset,0,2**40,'字节偏移')
  const count=integer(p.count,0,1<<17,'字节数')
  const routes:Record<string,{steps:string[],where:string,request:string,reason:string}>={
    local:{steps:['应用','本地 VFS','本地文件系统','块驱动'],where:'本地主机',request:'本机块请求',reason:'本地主机解析路径，驱动向本地卷发起块请求。'},
    NFS:{steps:['应用','NFS 客户端','RPC 文件请求','服务端路径解析'],where:'远端服务端',request:'RPC 文件请求',reason:'NFS 客户端经 RPC 请求远端文件操作，服务端在导出卷中查找目录项。'},
    SAN:{steps:['应用','主机路径解析','主机文件系统','SAN 块请求'],where:'本地主机',request:'远端块请求',reason:'主机文件系统解析路径，SAN 接收的是块请求。'},
    FTP:{steps:['FTP 客户端','显式文件传输','FTP 服务端','服务端路径解析'],where:'远端服务端',request:'显式文件传输',reason:'FTP 客户端显式传输文件，服务端在其命名空间解析路径。'},
  }
  const route=routes[p.route]
  check(!!route,'请选择本地卷、NFS、SAN 或 FTP')
  const rule='区分文件级访问、块级请求和显式传输。路径解析在管理目录项的一侧完成。'
  const frames:Frame[]=route.steps.map((title,i)=>{
    const question=i%2===0?
      choice(p.route+' 由哪一侧解析目标卷上的目录项？',route.where,['本地主机','远端服务端'],rule,route.reason):
      choice('这次访问使用哪类存储或传输请求？',route.request,Object.values(routes).map(v=>v.request),rule,route.reason)
    return {
      tick:i,title,label:title,reason:i===route.steps.length-1?route.reason:p.route+' 访问到达「'+title+'」。',rule,question,
      panels:[
        flow('路径解析位置',route.steps.slice(0,i+1).map((v,j)=>jump(v,j,'',j===i?'gold':'blue'))),
        queue('请求模型',Object.keys(routes).map(key=>cell(key,undefined,p.route===key?'purple':'dim',undefined,{route:key})),
          '目标文件 /usr/ast/mbox。应用需要从 '+offset+' B 开始的 '+count+' B。'+(p.route==='FTP'?'FTP 示例先取文件，再从本地副本取所需范围。':'')),
      ],
      metrics:[metric('访问模型',p.route),metric('应用偏移',offset,'B'),metric('请求长度',count,'B')],
      signature:JSON.stringify([p.route,offset,count,i]),
    }
  })
  return {frames,notes:['此页只比较访问路径。普通文件读请在权限页检查通过后交给 11.1。']}
}

function solvePermissions(p:Params){
  if(p.view==='locks')return solveLocks(p)
  if(p.view==='network')return solveRoutes(p)
  const kind=p.action as 'read'|'write'|'exec'|'list'|'walk'|'create'|'unlink'
  const parents=split(p.parents)
  const result=accessCheck(p.mode,p.identity as Identity,kind,parents,p.identity==='named'?p.acl:'')
  const parentCount=result.stopped>=0?result.stopped+1:result.search.length
  const count=parentCount+Number(result.stopped<0)
  const frames:Frame[]=seq(count).map(i=>{
    const stopped=result.stopped>=0&&i===result.stopped
    const checked=i>=parentCount||stopped
    const rule='普通用户仅选择一组三位。目录 r 列名，x 搜索，管理目录项要同时有 w 和 x。'
    const note=stopped?'第 '+(result.stopped+1)+' 层缺少目录搜索权限。路径查找到此停止。':!checked?'依次检查父目录 x。':
      result.allowed?'使用 '+result.rights+'，具备 '+result.need+'。':'选中 '+result.rights+'，缺 '+result.missing.join('')+'。'
    const title=checked?result.allowed?'访问通过':'权限失败':'检查父目录 '+(i+1)
    const panels:Panel[]=[
      flow('路径搜索',result.search.slice(0,Math.min(i+1,parentCount)).map((allowed,j)=>cell('目录 '+(j+1)+' · '+parents[j],allowed?'x':'缺 x',allowed?'blue':'red'))),
      grid('chmod '+p.mode+' game · '+result.display,Array.from(result.display,(v,j)=>{
        const group=Math.floor(j/3)
        const bit=4>>(j%3)
        const updated=Array.from(p.mode).map((n,k)=>k===group?String(Number(n)^bit):n).join('')
        return cell(v,['owner','group','other'][group],group===result.part?'gold':'dim','点击切换权限位',{mode:updated})
      }),9,rule),
      queue('身份',['owner','group','other','named'].map(identity=>cell(identity,identity==='named'?'具名 ACL':undefined,p.identity===identity?'purple':'dim',undefined,{identity}))),
    ]
    const question=choice('按当前身份和路径，'+kind+' 操作会通过吗？',result.allowed?'通过':'拒绝',['通过','拒绝'],rule,
      result.allowed?'路径和对象检查均满足。':result.stopped>=0?'第 '+(result.stopped+1)+' 层缺 x，停止解析。':'选中 '+result.rights+'，缺 '+result.missing.join('')+'。')
    const canRead=checked&&result.allowed&&kind==='read'
    if(canRead){
      integer(p.offset,0,2**40,'字节偏移')
      integer(p.count,0,1<<17,'字节数')
    }
    return {
      tick:i,title,label:title,reason:note,rule,panels,question,
      metrics:[metric('模式',p.mode),metric('有效位',result.rights),metric('要求',result.need)],
      transfers:canRead?[transfer('OS-11.1','以可读权限解析文件',{path:'/usr/ast/mbox',volume:'v1',inode:'60',mode:'r',offset:p.offset,count:p.count},'将普通卷 v1 上 inode 60 作为已授权文件。保留读模式和字节范围。','已授权文件')]:undefined,
      signature:JSON.stringify([title,note,result.rights,panels]),
    }
  })
  return {frames,notes:['默认采用无特权用户，无粘滞位。具名 ACL 是独立示例，未模拟完整 ACL 掩码合并规则。']}
}
export const permissionLab=laboratory({
  id:'OS-10.4',unit:'步',model:'唯一路径权限组、共享锁与远端访问',
  source:'10-PPT 67–77，第 73 页 chmod 751 game',test:'src/osmem/files.test.ts',
  topics:['目录搜索位','owner/group/other 与 ACL','共享独占及建议锁','本地/NFS/SAN/FTP'],
  goal:'解释谁能执行 game 却不能读取，以及父目录如何提前阻止访问。',keywords:'chmod 751 目录权限 ACL 建议锁 NFS SAN FTP',cursor:2,
  defaults:{view:'permissions',mode:'751',identity:'other',action:'read',parents:'755 755',acl:'r',locks:'advisory',cooperate:'yes',route:'local',offset:'150000',count:'32'},
  fields:[
    field('view','检查对象',[['permissions','权限'],['locks','文件锁'],['network','远端访问']]),
    field('mode','chmod 模式',undefined,{when:p=>p.view==='permissions'}),field('identity','身份',['owner','group','other','named'],{when:p=>p.view==='permissions'}),
    field('action','操作',['read','write','exec','list','walk','create','unlink'],{when:p=>p.view==='permissions'}),
    field('parents','父目录模式',undefined,{when:p=>p.view==='permissions'}),field('acl','具名 ACL',undefined,{when:p=>p.view==='permissions'&&p.identity==='named'}),
    field('locks','锁模型',[['advisory','建议'],['mandatory','强制']],{when:p=>p.view==='locks'}),toggle('cooperate','合作申请锁',p=>p.view==='locks'),
    field('route','访问模型',['local','NFS','SAN','FTP'],{when:p=>p.view==='network'}),
    ...[['offset','传递的起始偏移'],['count','传递的字节数']].map(([key,label])=>field(key,label,undefined,{advanced:true,when:p=>p.view==='network'||p.view==='permissions'&&p.action==='read'})),
  ],
  presets:[
    {name:'其他用户读 game',params:{}},{name:'其他用户执行',params:{action:'exec'}},{name:'父目录先拒绝',params:{parents:'755 744'}},
    {name:'具名 ACL',params:{identity:'named'}},{name:'两个共享锁',params:{view:'locks'}},{name:'非合作写入',params:{view:'locks',cooperate:'no'}},
    {name:'SAN 块请求',params:{view:'network',route:'SAN'}},
  ],solve:solvePermissions,
})
