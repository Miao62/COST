import {advanced,cell,choice,eq,evt,field,flow,grid,jump,laboratory,metric,numeric,queue,table,toggle,transfer,type Frame,type Panel,type Params} from './kit'
import {hex,integer,ints,power,seq,split} from './numeric'
import {bitmapCapacity,createFile,fileCache,freeSpace,fsck,type CachedBlock,type CacheType} from './durability'

const freeModes=[['bitmap','位图'],['chain','空闲链'],['groups','成组链接'],['runs','连续区']] as [string,string][]
const cacheModes=[['double','双缓存'],['unified','统一缓存'],['direct','直接 I/O']] as [string,string][]
function solveFree(p:Params) {
  const n=integer(p.blocks,1,256,'块数')
  const steps=freeSpace(n,ints(p.used,n,n-1),p.commands,integer(p.groupSize,2,16))
  const size=bitmapCapacity(integer(p.diskBytes,1,2**50,'卷字节'),power(p.volumeBlock,1<<24,'块字节'))
  const bytes=power(p.sectorBytes,65536,'扇区大小')
  const frames:Frame[]=steps.map((s,i)=>{
    const next=steps[i+1],prior=steps[i-1]
    const append=(op:string)=>({commands:[...split(p.commands).slice(0,i),op].join(' ')})
    const rule='从小块号开始。位号 0 是字内最低位，跳过全零字后选首个 1。'
    const selected=s.id??s.free[0]
    const panels:Panel[]=[
      grid('盘块 · 点击切换空闲状态',seq(n).map(id=>cell(id,s.bits[id]==='1'?'1 · 空':'0 · 占',id===s.id?'gold':s.bits[id]==='1'?'blue':'dim','从本帧分支，切换块 '+id,append((s.bits[id]==='1'?'+':'-')+id),i+1)),Math.min(n,8),s.note),
      queue('操作',[cell('取首块','+','gold',undefined,append('+'),i+1),...freeModes.map(([style,name])=>cell(name,undefined,p.style===style?'purple':'dim',undefined,{style}))]),
    ]
    if(p.style==='bitmap') panels.push(queue('8 位字 · 可跳过前 '+s.skip+' 个全零字',s.words.map((w,j)=>cell(hex(w,2),'字 '+j,j===s.skip?'gold':w?'blue':'dim')),rule))
    if(p.style==='chain')panels.push(flow('空闲链 · 块内指针',s.free.length?s.free.map((id,j)=>cell(id,'→ '+(s.free[j+1]??'EOF'),j?'blue':'gold')):['空']))
    if(p.style==='groups')panels.push(table('组首块保存余下地址和下一组入口',['组首块','后续空闲块','下一组'],s.groups.map((g,j)=>[g[0],g.slice(1).join(' ')||'–',s.groups[j+1]?.[0]??'EOF'])))
    if(p.style==='runs')panels.push(queue('连续空闲区 · 起点与长度',s.runs.length?s.runs.map(([a,b])=>cell('['+a+', '+(a+b)+')',b+' 块','blue')):['无']))
    panels.push(eq('独立的大卷容量换算',[
      '⌊'+p.diskBytes+' / '+p.volumeBlock+'⌋ = '+size.bits+' 位',
      '⌈'+size.bits+' / 8⌉ = '+size.bytes+' B = '+size.bytes/1024+' KiB',
    ],'卷尾不足一块的 '+size.tail+' B 不计入完整块数。'))
    return {
      tick:i,label:s.operation,title:s.operation,reason:s.note,rule,panels,data:s,tone:s.success?'blue':'red',
      metrics:[metric('空闲',s.free.length,'块'),metric('空闲连续区',s.runs.length,'段'),metric('首空块',s.free[0]??'–'),metric('大卷位图',size.bytes,'B')],
      question:next?numeric('执行「'+next.operation.split(' ')[0]+'」后还剩几块空闲？',next.free.length,rule,next.note):numeric('上面独立大卷的空闲位图要几字节？',size.bytes,'每块 1 位，向上取整到完整字节。',String(size.bytes)+' B。'),
      events:[evt(s.operation,{'位图':[prior?.bits??'–',s.bits],'连续区':[prior?.runs.length??0,s.runs.length]},{phase:s.success?'commit':'eval'})],
      transfers:selected!==undefined&&p.single==='yes'?[transfer('OS-12.1','把块 '+selected+' 作为 LBA',{lba:String(selected),bytes:String(bytes),sectorBytes:String(bytes),medium:'HDD'},'此小盘选择了单块对应单扇区，LBA 等于选定块号。','块号与扇区')]:undefined,
    }
  })
  return {frames,notes:['四种空闲结构都以块号递增，组首块包含自身及余下空闲地址。表中展示同一时刻的重编码。']}
}

function solveCache(p:Params) {
  const limit=integer(p.pages,1,32,'缓存页数')
  const sector=power(p.sectorBytes,65536,'扇区大小')
  const aligned=[integer(p.address),integer(p.offset),integer(p.length,1)].every(v=>v%sector===0)
  const states=fileCache(p.references,p.policy as CacheType,limit,p.ahead==='yes',p.release==='yes',aligned)
  const rule='W 整块覆盖，S 等数据和必要元数据写回，C 断电丢弃易失状态。'
  const pageRow=(name:string,values:CachedBlock[])=>queue(name,values.length?values.map(v=>cell('块 '+v.id,'v'+v.version+(v.dirty?' · 脏':v.preview?' · 预取':''),v.dirty?'gold':v.preview?'purple':'blue')):['空'])
  const versions=(l:[number,number][])=>l.length?l.map(([id,v])=>id+'→v'+v).join('  '):'空'
  const frames:Frame[]=states.map((s,i)=>{
    const next=states[i+1],prior=states[i-1]
    const append=(op:string)=>({references:[...split(p.references).slice(0,i),op].join(' ')})
    const panels:Panel[]=[
      queue('已执行请求',states.slice(Math.max(0,i-11),i+1).map((v,j)=>jump(v.action,Math.max(0,i-11)+j,v.kind,v===s?'gold':v.error?'red':'dim'))),
      queue('从此状态追加操作',[cell('fsync','S','gold',undefined,append('S'),i+1),cell('断电','C','striped',undefined,append('C'),i+1),cell('再读本块','R'+(s.block??1),'blue',undefined,append('R'+(s.block??1)),i+1),cell('写本块','W'+(s.block??1),'purple',undefined,append('W'+(s.block??1)),i+1)]),
      pageRow(p.policy==='direct'?'数据页缓存 · 已绕过':'页缓存 · LRU → MRU',s.page),
      ...(p.policy==='double'?[pageRow('块缓存 · 同一文件数据可有第二份副本',s.buffer)]:[]),
      table('易失状态与稳定介质',['位置','各块最新版本','必要元数据'],[
        ['设备易失队列',versions(s.pending),s.metaDirty?'待同步':'已同步'],
        ['稳定介质',versions(s.stable),s.metaSync+' 次落盘'],
      ],'未列出的块在介质上的初始版本为 0。当前统计只计数据 I/O，元数据另列。'),
      table('请求计数',['页命中','块命中','需求读盘','额外预取','预取有用','脏页写回','丢失修改'],[[s.pageHits,s.bufferHits,s.reads,s.prefetched,s.useful,s.writeback,s.lost]]),
      queue('访问后端',cacheModes.map(([policy,name])=>cell(name,undefined,p.policy===policy?'gold':'dim',undefined,{policy}))),
    ]
    return {
      tick:i,label:s.kind,title:s.action+' · '+s.kind,reason:s.note,rule,panels,data:s,tone:s.error?'red':'blue',
      metrics:[metric('需求命中',s.hit,'次'),metric('需求读盘',s.reads,'次'),metric('额外预取',s.prefetched,'块'),metric('脏页写回',s.writeback,'块')],
      question:next?numeric('执行 '+next.action+' 后累计需求读盘几次？',next.reads,'需求未命中才发需求读，预取另计。',next.note):numeric('当前有几页需要写回？',s.page.filter(v=>v.dirty).length,rule,'设备易失队列与脏页分开计。'),
      events:[evt(s.kind,{'脏页数':[prior?.page.filter(v=>v.dirty).length??0,s.page.filter(v=>v.dirty).length],'设备暂存':[versions(prior?.pending??[]),versions(s.pending)],'持久版本':[versions(prior?.stable??[]),versions(s.stable)]})],
    }
  })
  return {frames,notes:['容量按每层页数计算，双缓存各层单独 LRU。首读及顺序续读预取下一块。脏页换出先提交到易失队列。','直接 I/O 要求模拟后端支持，地址、偏移和长度按扇区对齐。直接写也可能停留在易失设备队列。']}
}
function solveAudit(p:Params){
  const n=integer(p.auditBlocks,1,256,'检查块数')
  const rows=fsck(n,integer(p.reserved,0,n-1),ints(p.refs,1024,n-1),ints(p.free,1024,n-1))
  const rule='排除保留区且不允许共享时，一个数据块恰好在文件或空闲表中出现一次。'
  const frames:Frame[]=seq(rows.length+1).map(i=>{
    const row=rows[i-1],next=rows[i],seen=rows.slice(0,i)
    return {
      tick:i,label:row?'块 '+row.id:'未开始',title:row?'块 '+row.id+' · '+(row.issues.join('、')||'正常'):'fsck 双计数',reason:row?'引用 '+row.refs+' 次，空闲表出现 '+row.vacant+' 次。':rule,rule,
      panels:[
        queue('文件引用',split(p.refs)),queue('空闲表',split(p.free)),
        table('排除保留块后的检查',['块号','文件引用','空闲计数','诊断'],seen.slice(-18).map(v=>[jump(v.id,v.id-rows[0].id+1),v.refs,v.vacant,cell(v.issues.join('、')||'正常',undefined,v.issues.length?'red':'blue')]),rule),
      ],metrics:[metric('已检查',i,'块'),metric('异常块',seen.filter(v=>v.issues.length).length,'块')],
      question:next?choice('下一块 '+next.id+' 分配是否一致？',next.issues.length?'异常':'正常',['正常','异常'],rule,next.issues.join('、')||'恰好出现一次。'):
        numeric('总共有几块异常？',seen.filter(v=>v.issues.length).length,rule,'多种问题可能落在同一块。'),
      data:row,tone:row?.issues.length?'red':'blue',
    }
  })
  return {frames}
}
function solveJournal(p:Params) {
  const log=p.log==='yes'
  const crash=integer(p.crash,0,4,'断电步数')
  const states=createFile(log,crash,p.order as 'inode'|'directory',p.deleted==='yes',p.backup==='yes')
  const rule=log?'先持久化日志，再提交、回写原位、回收日志。崩溃后只重做已提交事务。':'没有日志时，先落盘的那个对象可能成为孤儿或无效引用。'
  const on=(v:boolean)=>v?'已落盘':'无'
  const frames:Frame[]=states.map((s,i)=>{
    const prev=states[i-1],next=states[i+1]
    const bad=s.inode!==s.directory
    return {
      tick:i,label:s.kind,title:s.kind,reason:s.note,rule,data:s,tone:bad?'red':'blue',
      panels:[
        flow('稳定介质',[
          ...(log?[cell('日志内容',on(s.record),s.record?'purple':'dim'),cell('提交记录',on(s.committed),s.committed?'purple':'dim')]:[]),
          cell('inode',on(s.inode),s.inode?'blue':'dim'),cell('目录项',on(s.directory),s.directory?'blue':'dim'),
          cell('独立备份',s.archived?'可用':'无',s.archived?'gold':'dim'),
        ],rule),
        queue('选择断电前已持久化的步骤数',seq(log?5:3).map(t=>cell(t,(log?['无','日志','提交','原位','回收']:['无',p.order==='inode'?'inode':'目录项','两者'])[t],t===Math.min(log?4:2,crash)?'gold':'dim',undefined,{crash:String(t)}))),
        queue('观察恢复过程',states.slice(0,i+1).map((v,j)=>jump(v.kind,j,v.status,v===s?'gold':'blue'))),
        queue('反例',[cell(log?'关闭日志':'开启日志','保留断电时点','purple',undefined,{log:log?'no':'yes'}),cell('误删','已提交后删除','striped',undefined,{deleted:'yes',crash:'2'}),cell('备份恢复','先独立保存再误删','blue',undefined,{deleted:'yes',backup:'yes',crash:'2'})]),
      ],
      metrics:[metric('一致性',s.status),metric('提交记录',on(s.committed)),metric('备份',s.archived?'独立保存':'无')],
      question:next?choice('下一步「'+next.kind+'」后原位是什么状态？',next.status,['一致 · 无文件','一致 · 已创建','孤儿 inode','无效引用'],rule,next.note):
        choice('当前内容是否可从独立备份恢复？',s.archived?'能':'不能',['能','不能'],'日志与独立备份用途不同。',s.note),
      events:[evt(s.kind,{'inode':[on(prev?.inode??false),on(s.inode)],'目录项':[on(prev?.directory??false),on(s.directory)],'提交':[on(prev?.committed??false),on(s.committed)]})],
    }
  })
  return {frames,notes:['每个阶段结束后才断电。无日志时只需两步，输入 3 或 4 等同于两步均落盘。日志记录元数据最终值，不模拟用户数据日志。']}
}
export const durabilityLab=laboratory({
  id:'OS-11.4',unit:'步',model:'空闲块、缓存与持久性边界',cursor:2,
  source:'11-PPT 51–72，1 GiB 位图和小卷脚本为任务书及自拟示例',test:'src/osmem/storage.test.ts',
  goal:'写入返回时哪些数据能抵抗断电？在日志提交前后各断一次电。',
  topics:['四种空闲管理与位图容量','统一和双缓存、预读与释放','直接 I/O 与 fsync','双计数 fsck','元数据重做日志与独立备份'],
  keywords:'fsync 预取 回写 重放 孤儿 journal 断电 fsck',
  defaults:{view:'free',style:'bitmap',blocks:'24',used:'0 1 2 3 4 5 6 7 10 11 13 16 21',commands:'+ + -3 +',groupSize:'4',diskBytes:'1073741824',volumeBlock:'4096',single:'yes',sectorBytes:'512',policy:'unified',pages:'3',references:'1 2 3 1 6 1 W2 W3 S C',ahead:'no',release:'no',address:'0x1000',offset:'0',length:'4096',log:'no',order:'inode',crash:'1',deleted:'no',backup:'no',auditBlocks:'12',reserved:'2',refs:'2 3 4 4 5',free:'5 6 7 7 9 10 11'},
  fields:[
    field('view','实验',[['free','空闲空间'],['cache','缓存'],['journal','创建与断电'],['audit','fsck']]),
    field('style','组织方式',freeModes,{when:p=>p.view==='free'}),
    ...[['blocks','小盘块数'],['used','初始已用块'],['commands','操作序列（+、+n、-n）']].map(([k,s])=>field(k,s,undefined,{when:p=>p.view==='free'})),
    ...[['groupSize','组长'],['diskBytes','另算卷容量 / B'],['volumeBlock','另算块长 / B']].map(([k,s])=>advanced(k,s,undefined,p=>p.view==='free')),
    toggle('single','一块一扇区',p=>p.view==='free'),advanced('sectorBytes','扇区 / B',undefined,p=>p.view==='free'||p.view==='cache'),
    field('policy','缓存模型',cacheModes,{when:p=>p.view==='cache'}),field('references','块访问序列',undefined,{when:p=>p.view==='cache',hint:'R1 或 1 读取，W1 覆盖写，S 同步，C 断电'}),
    field('pages','每层页数',undefined,{when:p=>p.view==='cache'&&p.policy!=='direct'}),toggle('ahead','预取下一块',p=>p.view==='cache'&&p.policy!=='direct'),toggle('release','用后释放',p=>p.view==='cache'&&p.policy!=='direct'),
    ...[['address','用户地址'],['offset','文件起点'],['length','长度 / B']].map(([k,s])=>field(k,s,undefined,{when:p=>p.view==='cache'&&p.policy==='direct'})),
    toggle('log','元数据重做日志',p=>p.view==='journal'),field('order','先写对象',[['inode','inode'],['directory','目录项']],{when:p=>p.view==='journal'&&p.log==='no'}),
    field('crash','断电前持久化步数',undefined,{when:p=>p.view==='journal'}),toggle('deleted','恢复后误删',p=>p.view==='journal'),toggle('backup','独立备份',p=>p.view==='journal'&&p.deleted==='yes'),
    ...[['auditBlocks','卷块数'],['reserved','前缀保留块数'],['refs','文件引用'],['free','空闲表']].map(([k,s])=>field(k,s,undefined,{when:p=>p.view==='audit'})),
  ],
  presets:[
    {name:'跳过全零字',params:{},cursor:1},{name:'无可用空间',params:{blocks:'4',used:'0 1 2 3',commands:'+'},cursor:1},
    {name:'顺序预取',params:{view:'cache',ahead:'yes'},cursor:4},{name:'双缓存随机读',params:{view:'cache',policy:'double',pages:'2',references:'1 2 1 3 2'},cursor:5},
    {name:'直接写后断电',params:{view:'cache',policy:'direct',references:'W1 C'}},{name:'fsync 后断电',params:{view:'cache',references:'W1 S C'},cursor:3},
    {name:'孤儿 inode',params:{view:'journal'}},{name:'目录悬空',params:{view:'journal',order:'directory'}},
    {name:'日志提交前断电',params:{view:'journal',log:'yes'},cursor:3},{name:'日志提交后重放',params:{view:'journal',log:'yes',crash:'2'},cursor:4},
    {name:'误删后从备份恢复',params:{view:'journal',log:'yes',crash:'3',deleted:'yes',backup:'yes'},cursor:10},
    {name:'fsck 双计数',params:{view:'audit'},cursor:10},
  ],solve:p=>p.view==='free'?solveFree(p):p.view==='cache'?solveCache(p):p.view==='journal'?solveJournal(p):solveAudit(p),
  limitations:['重做日志按阶段断电。全块覆盖写，双缓存以避免脏副本失联为教学简化。'],
})
