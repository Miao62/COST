import {advanced,cell,choice,eq,field,flow,grid,jump,laboratory,metric,numeric,queue,table,toggle,transfer,tree,type Frame,type Panel,type Params} from './kit'
import {decimal,integer,seq,split} from './numeric'
import {formatVolume,packedDirectory,searchDirectory,walkVolume,type Backend,type SearchMode} from './volume'

const mountControl=(p:Params)=>queue('内存结构 · 切换后重新解析',[
  cell('挂载表',p.mount==='yes'?'/ → '+p.volume:'展开','blue',undefined,{mount:p.mount==='yes'?'no':'yes'}),
  cell('目录项缓存',p.dentry==='yes'?'已预热':'冷',p.dentry==='yes'?'purple':'dim',undefined,{dentry:p.dentry==='yes'?'no':'yes'}),
  cell('inode 缓存',p.inodeCache==='yes'?'已预热':'冷',p.backend==='UNIX'&&p.inodeCache==='yes'?'purple':'dim',undefined,{inodeCache:p.inodeCache==='yes'?'no':'yes'}),
])
const backends=(p:Params)=>queue('卷后端',[
  cell('UNIX','inode 与位图',p.backend==='UNIX'?'gold':'dim',undefined,{backend:'UNIX'}),
  cell('FAT','目录项与分配表',p.backend==='FAT'?'gold':'dim',undefined,{backend:'FAT'}),
])
function solveWalk(p:Params) {
  const {steps,node}=walkVolume(p.path,p.backend as Backend,p.dentry==='yes',p.inodeCache==='yes')
  const unix=p.backend==='UNIX'
  const offset=integer(p.offset,0,2**40,'字节偏移')
  const count=integer(p.count,0,1<<17,'字节数')
  const frames:Frame[]=steps.map((s,i)=>{
    const seen=steps.slice(0,i+1)
    const next=steps[i+1]
    const rule=unix?'目录项给名字对应的 inode 号。再从 inode 找目录数据块。':'FAT 目录项同时给出起始簇号，从 FAT 跟踪后续簇。'
    const panels:Panel[]=[
      flow(p.path,seen.slice(-8).map((v,j)=>jump(v.value??v.component,Math.max(0,i-7)+j,v.kind,v.kind==='错误'?'red':v===s?'gold':v.kind==='目录块号'?'purple':'blue')),
        i?rule:'从根目录出发，先判断要读取的是哪一种信息。'),
      table('VFS · 已查到的名字与元数据',['路径','数字类型','值','来源'],seen.map((v,j)=>[jump(v.component,j,v.path===v.component?'':v.path),v.kind,cell(v.value??'–',undefined,v===s?'gold':'blue'),cell(v.request,v.hit?'内存命中':'',v.hit?'purple':'dim')])),
      mountControl(p),backends(p),
    ]
    if(p.mount==='yes')panels.splice(1,0,table('挂载表与本次 open',['挂载点','卷','文件系统','模式','偏移 / 长度'],[['/',p.volume,p.backend,p.mode,offset+' / '+count]],'目录走查示范卷独立于格式化页。切换后端保持路径、模式与请求范围。'))
    const transferAllowed=!next&&node?.inode===60&&String(node.inode)===p.inode&&p.volume==='v1'&&unix&&p.mode==='r'
    const question=next?choice('下一个「'+next.component+'」查到哪一类值？',next.kind,['inode 号','目录块号','起始簇号','错误'],rule,next.note):
      s.value===undefined?choice('这次路径解析完成了吗？',node?'是':'否',['是','否'],rule,s.note):numeric('最后得到的 '+s.kind+' 是多少？',s.value,rule,s.note)
    return {
      tick:i,title:s.component+' · '+(s.value!==undefined?s.kind+' '+s.value:s.request),label:s.kind,reason:s.note,rule,panels,question,
      metrics:[metric('后端',p.backend),metric('缓存命中',seen.slice(1).filter(v=>v.hit).length,'次'),metric('非缓存查询',seen.slice(1).filter(v=>!v.hit&&v.kind!=='错误').length,'次'),metric('当前位置',s.value??'–')],
      transfers:transferAllowed?[transfer('OS-11.3','按 inode 60 读取 mbox',{offset:p.offset,count:p.count,size:'160000',map:'mbox'},'保留 v1 的文件身份、字节区间与只读假设。只有 q 292、293 有给定映射。','已解析文件')]:undefined,
      data:s,tone:s.kind==='错误'?'red':'blue',
    }
  })
  return {frames,notes:['课程给定 /usr/ast/mbox 的 UNIX 数字。邻近目录、FAT 簇号和练习分区为独立教学示例。','查询次数用于比较目录项与 inode 缓存路径，不含页缓存、预取和合并，不能直接换算为读盘次数。']}
}
function solveLayout(p:Params) {
  const n=integer(p.volumeBlocks,4,2**32,'分区块数')
  const bytes=integer(p.bytes,16,65536,'块大小')
  const unix=p.backend==='UNIX'
  const layout=formatVolume(p.backend as Backend,n,bytes,integer(p.inodeSlots,1,2**24),integer(p.inodeBytes,1,bytes))
  const frames:Frame[]=seq(layout.parts.length+1).map(i=>{
    const row=layout.parts[i-1]
    const next=layout.parts[i]
    const free=n-(row?row.start+row.count:0)
    const rule='剩余字节 = (总块数 − 已保留块数) × 每块字节。'
    return {
      tick:i,label:row?.name||'未格式化',title:row?'写入 '+row.name:'空白模拟分区',
      reason:row?.why??'点击格式化，逐块检查哪些容量被元数据占用。',rule,
      panels:[
        flow('磁盘区域 · 按起点排列',[
          ...layout.parts.slice(0,i).map((r,j)=>jump(r.name,j+1,r.count+' 块',j===i-1?'gold':'purple')),
          cell('未分配',free+' 块','blue'),
        ]),
        queue('操作',[jump('格式化',layout.parts.length,'完成 '+p.backend+' 布局','gold'),jump('回到初始',0,'仅本分区','dim')]),
        table('元数据对应的内存对象',['区域','起点','长度 / 块','作用'],layout.parts.slice(0,i).map(r=>[r.name,r.start,r.count,r.why]),unix?'装入时将超级块读入内存，vnode 关联内存 inode。':'FAT 后端用目录项和 FAT 链实现 vnode，不含磁盘 inode 区。'),
        backends(p),
      ],
      metrics:[metric('分区',n,'块'),metric('保留',n-free,'块'),metric('剩余',free*bytes,'B',rule)],
      question:numeric(next?'配置 '+next.name+' 后还剩几块？':'可用于新文件的数据区还有几字节？',next?free-next.count:free*bytes,rule,next?next.why:rule),
      data:{step:i,free},
    }
  })
  return {frames,notes:['单独的小卷容量练习，按未压缩 4 B FAT 表项或整 inode 不跨块估算。未计坏块、备份超级块和对齐开销。']}
}
function solveLayer(p:Params) {
  const bios=p.view==='boot'
  const unix=p.backend==='UNIX'
  const stages=bios?[
    ['BIOS','按传统启动顺序选择设备。'],['MBR','首扇区装入引导代码与分区表。'],['活动分区','选择引导目标。'],['卷引导块','读取分区引导程序。'],['装入程序','继续查找内核并转交控制。'],
  ]:[
    ['系统调用','open('+p.path+', '+p.mode+') 进入内核。'],['VFS','按挂载表将通用 vnode 操作分派到 '+p.backend+'。'],
    [p.backend+' 方法',unix?'vnode 关联内存 inode。':'vnode 关联 FAT 目录项。'],['文件组织层',unix?'根据 inode 中的索引映射文件逻辑块。':'读取起始簇，沿 FAT 链寻址。'],
    ['块请求','对未命中的已解析块形成请求。'],['驱动','按设备接口提交命令。'],
  ]
  const frames:Frame[]=stages.map(([title,reason],i)=>{
    const rule=bios?'本页仅为传统 BIOS 与 MBR 的历史剖面。':'VFS 维持统一调用接口，后端负责解释自己的存储元数据。'
    const next=stages[i+1]??stages[0]
    return {
      tick:i,title,reason,rule,label:title,
      panels:[flow(bios?'传统 BIOS / MBR':'open · '+p.path,stages.slice(0,i+1).map(([s],j)=>jump(s,j,undefined,j===i?'gold':'blue')),rule),
        bios?grid('MBR 首扇区示意',[cell('引导代码','446 B','blue'),cell('分区表','4 × 16 B','purple'),cell('签名','2 B','gold')],3):backends(p),
        queue('切换到',[cell('格式化','模拟分区','blue',undefined,{view:'layout'}),cell('路径走查',p.path,'purple',undefined,{view:'walk'})])],
      metrics:[metric('阶段',i+1),metric('对象',bios?'MBR':p.backend)],question:choice(i+1<stages.length?'下一层是什么？':'重新开始时从哪里进入？',next[0],stages.map(v=>v[0]),rule,next[1]),
    }
  })
  return {frames}
}
function solveNames(p:Params) {
  const capacity=integer(p.capacity,2,16,'每块项数')
  const buckets=integer(p.buckets,1,16,'桶数')
  const methods=[['linear','线性扫描'],['hash','哈希'],['plus','B+ 树']]
  const names=split(p.names)
  const result=searchDirectory(names,p.key,p.search as SearchMode,capacity,buckets,p.upper.trim())
  const frames:Frame[]=seq(result.visits.length+1).map(i=>{
    const v=result.visits[i-1],next=result.visits[i]
    const seen=result.visits.slice(0,i)
    const rule=p.search==='plus'?'内部键只分流，实际名字在叶。下探后可沿相邻叶查闭区间。':p.search==='hash'?'桶号 = 名字符码和 mod '+buckets+'。命中相同桶仍须比全名。范围查询需遍历各桶。':'按目录块顺序逐一比较完整名字。'
    const panels:Panel[]=[
      queue('同一组名字',methods.map(([search,label])=>cell(label,search==='hash'?'起始桶 '+result.bucket:undefined,p.search===search?'gold':'dim',undefined,{search}))),
      tree('已访问块',seen.length?seen.map((r,j)=>jump('块 '+r.id,j+1,r.checks.length+' 比较',r===v?'gold':'blue')):['尚未读取'],rule),
      table('块结构 · 点记录查找同名项',['块号','角色',...seq(capacity).map(j=>'键 '+j),'子块 / 后继'],result.blocks.map(b=>[
        cell(b.id,undefined,v?.id===b.id?'gold':seen.some(x=>x.id===b.id)?'blue':'dim'),b.children.length?'内部':b.bucket!==undefined?'桶 '+b.bucket:p.search==='plus'?'叶':'目录',
        ...seq(capacity).map(j=>{
          const key=b.keys[j]
          if(!key)return '–'
          const mark=v?.id===b.id?'gold':v?.results.includes(key)?'blue':'dim'
          return b.children.length?cell(key,undefined,mark,'内部键仅用于分流'):cell(key,undefined,mark,'点击改查 '+key,{key,upper:''},0)
        }),b.children.length?b.children.join(' · '):b.next??'–',
      ]),'通用结构练习，假设每页首次读取均为冷读。哈希桶指针驻留，空桶也保留一页。'),
    ]
    if(v)panels.splice(1,0,queue('本块逐项比较',v.checks.length?v.checks:['空桶']))
    panels.push(queue('已找到',v?.results.length?v.results.map(key=>cell(key,undefined,'blue','改为等值查询',{key,upper:''},0)):['暂无']))
    return {
      tick:i,label:v?'块 '+v.id:'初态',title:v?'访问块 '+v.id:'查 '+p.key+(p.upper?' 到 '+p.upper:''),
      reason:v?.note??rule,rule,panels,
      metrics:[metric('读块',i,'次'),metric('键比较',v?.comparisons??0,'次'),metric('找到',v?.results.length??0,'项')],
      question:next?numeric('下一次访问的块号是多少？',next.id,rule,next.note):numeric('累计做了几次键比较？',result.comparisons,rule,'两端范围检查分别计比较。'),
      data:v??{results:[],comparisons:0},
    }
  })
  return {frames,notes:['名字按 UTF-16 码元顺序比较。B+ 树按排序后的记录批量装载，分块尽量均衡。']}
}
function solvePacked(p:Params) {
  const n=integer(p.entries,1,1e8,'目录项数')
  const bytes=integer(p.bytes,16,1<<16,'块字节数')
  const {full,short,inodeBlocks}=packedDirectory(n,bytes,integer(p.full),integer(p.short),integer(p.inodeBytes))
  const equal=p.chance==='block'
  const frames:Frame[]= [full,short].map((x,i)=>{
    const mean=equal?x.equalBlock:x.equalFile
    const f=equal?'('+x.blocks+' + 1) / 2 + '+x.extra:
    '('+x.perBlock+' × '+(x.blocks-1)+' × '+x.blocks+' / 2 + '+x.tail+' × '+x.blocks+') / '+n+' + '+x.extra
    const rule='每块容纳 ⌊B / 项宽⌋ 条，目录块数向上取整，分离后另读一个 inode 块。'
    return {
      tick:i,title:i?'分离 inode':'完整 FCB',label:i?'分离':'完整',reason:'末块有 '+x.tail+' 条，'+(equal?'各目标块概率相同。':'各文件概率相同，按每块条目数加权。'),rule,
      panels:[
        table('目录压缩 · 命中查询',['方案','每块项数','目录块','末块条目','附加读','平均读块'],[full,short].slice(0,i+1).map((v,j)=>[
          jump(j?'符号项':'FCB',j,v.width+' B',i===j?'gold':'dim'),v.perBlock,v.blocks,v.tail,v.extra,decimal(equal?v.equalBlock:v.equalFile),
        ]),'inode 数组另占 '+inodeBlocks+' 块，每次命中仅再读所选 inode 的一块。'),
        eq('实际代入',['⌊'+bytes+' / '+x.width+'⌋ = '+x.perBlock,'⌈'+n+' / '+x.perBlock+'⌉ = '+x.blocks,f+' = '+decimal(mean,6)]),
        queue('等概率对象',[cell('目标块','平均位置',equal?'gold':'dim',undefined,{chance:'block'}),cell('每个文件','按实际条数加权',!equal?'gold':'dim',undefined,{chance:'file'})]),
      ],metrics:[metric('目录',x.blocks,'块'),metric('末块',x.tail,'项'),metric('平均读块',decimal(mean),'次',f)],
      question:i?numeric('保留三位小数，当前假设下平均读块多少次？',mean,rule,f,3):numeric('把完整 FCB 换为 '+short.width+' B 符号项，目录需要几块？',short.blocks,rule,'每块 '+short.perBlock+' 项。'),
      data:x,
    }
  })
  return {frames}
}
export const volumeLab=laboratory({
  id:'OS-11.1',unit:'步',model:'VFS、目录走查与检索结构',cursor:3,manualCursor:0,
  source:'11-PPT 4–19、20–27，第 26 页路径与第 27 页目录题',test:'src/osmem/storage.test.ts',
  topics:['格式化与 BIOS/MBR','VFS 与 FAT','路径走查和双缓存','线性、哈希、通用 B+ 树','FCB 拆分与加权平均'],
  keywords:'inode vnode mbox 目录项 目录缓存 FAT B+ 树 哈希 引导',
  goal:'分清下一个数字来自目录项还是 inode 中的块指针。',
  defaults:{view:'walk',path:'/usr/ast/mbox',volume:'v1',inode:'60',offset:'150000',count:'32',mode:'r',backend:'UNIX',dentry:'no',inodeCache:'no',mount:'no',volumeBlocks:'4096',bytes:'512',inodeSlots:'512',inodeBytes:'56',entries:'254',full:'64',short:'10',chance:'block',search:'plus',capacity:'3',buckets:'3',names:'ast bin cat config dev home lib mail mbox opt proc tmp usr',key:'mbox',upper:''},
  fields:[
    field('view','对象',[['walk','路径'],['layout','模拟格式化'],['vfs','系统调用层次'],['boot','MBR 历史'],['search','目录检索'],['packed','目录压缩']]),
    field('backend','卷类型',['UNIX','FAT'],{when:p=>['walk','layout','vfs'].includes(p.view)}),
    field('path','绝对路径',undefined,{when:p=>p.view==='walk'||p.view==='vfs',hint:'可尝试 /usr/ast/mail、/etc/config 或不存在的条目'}),
    toggle('mount','展开挂载表',p=>p.view==='walk'),toggle('dentry','目录项已热',p=>p.view==='walk'),toggle('inodeCache','inode 已热',p=>p.view==='walk'&&p.backend==='UNIX'),
    ...[['offset','读偏移'],['count','请求 / B']].map(([k,s])=>advanced(k,s,undefined,p=>p.view==='walk')),
    field('volumeBlocks','分区块数',undefined,{when:p=>p.view==='layout'}),advanced('inodeSlots','inode 槽位',undefined,p=>p.view==='layout'&&p.backend==='UNIX'),
    ...[['bytes','块大小 / B'],['inodeBytes','inode / B']].map(([k,s])=>field(k,s,undefined,{when:p=>p.view==='layout'||p.view==='packed'})),
    field('search','目录算法',[['linear','线性'],['hash','哈希'],['plus','B+ 树']],{when:p=>p.view==='search'}),
    ...[['key','目标或下界'],['upper','范围上界（可空）'],['names','名字'],['capacity','块内项数'],['buckets','哈希桶数']].map(([k,s])=>field(k,s,undefined,{when:p=>p.view==='search'})),
    field('chance','等概率对象',[['block','目标块'],['file','文件']],{when:p=>p.view==='packed'}),
    ...[['entries','文件数'],['full','FCB / B'],['short','符号项 / B']].map(([k,s])=>field(k,s,undefined,{when:p=>p.view==='packed'})),
  ],
  presets:[
    {name:'查找 mbox',params:{}},{name:'预热目录与 inode',params:{dentry:'yes',inodeCache:'yes',mount:'yes'},cursor:5},
    {name:'普通文件下继续查',params:{path:'/usr/ast/mail/x'},cursor:6},{name:'切换 FAT',params:{backend:'FAT'}},
    {name:'格式化小卷',params:{view:'layout'},cursor:0},{name:'传统 BIOS',params:{view:'boot'}},{name:'VFS 方法',params:{view:'vfs'}},
    {name:'B+ 树叶链',params:{view:'search',key:'config',upper:'proc'}},{name:'哈希碰撞',params:{view:'search',search:'hash'}},
    {name:'254 文件等块权',params:{view:'packed'},cursor:1},{name:'末块加权',params:{view:'packed',chance:'file'},cursor:1},
  ],
  solve:p=>p.view==='walk'?solveWalk(p):p.view==='layout'?solveLayout(p):p.view==='search'?solveNames(p):p.view==='packed'?solvePacked(p):solveLayer(p),
  limitations:['卷格式化是独立容量模型。路径走查使用有限示例目录，不增加实际主机分区。'],
})
