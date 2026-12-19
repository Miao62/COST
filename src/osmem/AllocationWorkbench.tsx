import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {advanced,evt,field,laboratory,metric,numeric,toggle,transfer,type Frame,type Params,type Question} from './kit'
import {check,integer,ints,seq,split} from './numeric'
import {
  allocate,appendFile,backendTitles,backends,compact,createVolume,fragmentVolume,freeSpace,readBlock,removeFile,requirement,runs,
  type Allocation,type Backend,type BlockRead,type Volume
} from './allocation'

type VolumeStep={
  kind:'准备'|'创建'|'删除'|'紧缩'|'分配'|'追加'|'跳读'
  label:string
  action:Allocation
  read?:BlockRead
  length?:number
}
type Layout={steps:VolumeStep[],type:Backend,bytes:number}
function allocationQuestion(step:VolumeStep,next:VolumeStep|undefined,type:Backend):Question {
  const space=freeSpace(step.action.volume)
  if(!next) return numeric('现在最大的连续空洞有几块？',space.largest,'只合并物理相邻且同为空闲的块。','各段长度为 '+(space.extents.map(e=>e.length).join('、')||'0')+'。')
  if(next.read) {
    const {target,error}=next.read
    const verdict=error==='EOF'?'EOF':error.includes('断链')?'断链':error.includes('环')?'环':'不存在'
    return {
      prompt:'读取指定字节，点选目标盘块或判断错误。',answer:target===null?verdict:String(target),
      options:target===null?['EOF','断链','环','不存在']:undefined,
      check:raw=>target!==null?raw.trim()===String(target):raw.trim()===verdict,
      hints:['先算逻辑块号和块内偏移。','块内链接须扣掉每个块保存指针的字节。',next.action.reason],
      explanation:next.action.reason,
    }
  }
  const deletion=next.kind==='删除'
  const expected=next.action.touched
  const order=!deletion
  const fat=next.kind==='分配'&&type==='FAT'&&expected.length>0
  const answer=next.action.success?(expected.length?expected.join(' ')+(fat?' EOF':''):'无需新块'):'拒绝'
  const why=next.action.reason+'。'+(next.action.success?'操作后的位图 '+freeSpace(next.action.volume).bits+'。':'失败不会改变位图。')
  const rule=deletion?'删除时释放关联的全部数据块与索引块。':next.kind==='紧缩'?'按盘号稳定紧缩，选择实际搬入的目标块。':
    next.kind==='分配'&&type==='indexed'?'最小空闲号作索引块，再分配数据块。':next.kind==='分配'&&type==='link'?'先减去块内指针的字节，再向上取整。':'按低地址优先选取。连续分配需要足够长的一整段。'
  return {
    prompt:next.label+'。'+(deletion?'擦除对应盘块。':next.kind==='紧缩'?'点选搬入的块。':'选择盘块'+(fat?'并标 EOF':'')+'，空间不足则拒绝。'),
    answer,explanation:why,hints:['先看空闲位图，1 表示空闲。',rule,why],
    check:raw=>{
      const text=raw.trim()
      if(!next.action.success) return text==='拒绝'||'应先检查容量与最大空洞。'+rule
      if(!expected.length) return text==='无需新块'||'此步无需占用额外盘块。'
      if(text==='拒绝') return '存在合法布局。'+rule
      const tokens=split(text)
      const eof=tokens.at(-1)?.toUpperCase()==='EOF'
      if(eof) tokens.pop()
      const values=tokens.map(Number)
      for(const [i,v] of values.entries()) {
        if(values.indexOf(v)!==i) return '第 '+(i+1)+' 步重复选择块 '+v+'。'
        if(order?v!==expected[i]:!expected.includes(v)) return '先检查第 '+(i+1)+' 个选择（块 '+v+'）。'+rule
      }
      if(values.length!==expected.length) return '已选 '+values.length+' 块。请检查剩余数据与元数据空间。'
      if(fat!==eof) return fat?'链尾缺少 EOF。':'此处不需要 EOF。'
      return true
    },
  }
}

function solveVolume(p:Params){
  const type=p.backend as Backend
  const blockBytes=integer(p.blockBytes,1,1<<24,'块大小')
  const pointer=integer(p.pointerBytes,1,16,'指针字节')
  const total=p.layout==='example'?16:integer(p.blocks,1,128,'块数')
  const bytes=integer(p.bytes,0,2**31,'F 长度')
  const initial=createVolume(total,blockBytes,pointer,p.layout==='custom'?ints(p.occupied,128,total-1,'占用块'):[])
  const steps:VolumeStep[]=[{kind:'准备',label:'初始卷',action:{volume:initial,success:true,touched:[],moved:0,reason:'已有文件的元数据在图外，位图 1 表空闲。'}}]
  if(p.layout==='example') {
    for(const {label,action} of fragmentVolume(blockBytes,pointer).steps) {
      const creating=label.startsWith('创建')
      steps.push({kind:creating?'创建':'删除',label:label+(creating?' · '+action.touched.length+' 块':''),action})
    }
  }
  const last=()=>steps.at(-1)!.action.volume
  const attempt=()=>steps.push({kind:'分配',label:backendTitles[type]+' · F '+bytes+' B',length:bytes,action:allocate(last(),'F',bytes,type)})
  attempt()
  if(!steps.at(-1)!.action.success&&p.compact==='yes') {
    steps.push({kind:'紧缩',label:'紧缩原卷',action:compact(last())})
    attempt()
  }
  if(last().files.F) {
    if(p.append!=='0') {
      const more=integer(p.append,0,1<<30,'追加量')
      const action=appendFile(last(),'F',more,p.expand as 'reject'|'move'|'extent')
      const old=last().owners
      const touched=action.touched.filter(i=>action.volume.owners[i]!==old[i])
      steps.push({kind:'追加',label:'追加 '+more+' B',action:{...action,touched}})
    }
    const x=integer(p.seek,0,Number.MAX_SAFE_INTEGER,'跳读偏移')
    const read=readBlock(last(),'F',x,p.cache==='yes',p.fault as 'break'|'cycle'|'none')
    const reason=read.error||'逻辑块 '+read.q+' → 物理块 '+read.target+'，块内位置 '+read.offset+' B。共读 '+(read.dataReads+read.indexReads)+' 个块。'
    steps.push({kind:'跳读',label:'跳读 '+x+' B',read,action:{volume:last(),moved:0,touched:read.path,success:!read.error,reason}})
    if(p.remove==='yes') steps.push({kind:'删除',label:'删除 F',action:removeFile(last(),'F')})
  }
  let moved=0
  const frames:Frame[]=steps.map((s,i)=>{
    const {volume,reason,success,touched}=s.action
    moved+=s.action.moved
    const space=freeSpace(volume)
    const prev=steps[i-1]?.action.volume
    const req=volume.files.F?requirement(volume,volume.files.F.length,volume.files.F.type):undefined
    const currentMove=moved
    const changes:Record<string,[string|number,string|number]>={
      '空闲位图':[prev?freeSpace(prev).bits:'–',space.bits],
      '空闲块数':[prev?freeSpace(prev).count:'–',space.count],
    }
    if(s.read) changes['物理块']=['未定位',s.read.target??s.read.error]
    for(const n of touched) if(!s.read) changes['块 '+n]=[prev?.owners[n]||'空闲',volume.owners[n]||'空闲']
    return {
      tick:i,label:s.label,title:s.label+' · '+(success?s.kind==='准备'?'就绪':'完成':'未完成'),reason,
      rule:'位图 1 表空闲，从低地址分配；连续要求单个空洞，链式和索引允许分散。'+(s.read?'块内链首有指针，FAT 在图外。':''),
      question:allocationQuestion(s,steps[i+1],type),
      metrics:[
        metric('空闲',space.count,'块','位图 1 的数量','blue'),metric('最大空洞',space.largest,'块','最长连续 1','gold'),
        s.read?metric('实际读块',s.read.indexReads+s.read.dataReads,'块',s.read.indexReads+' 次元数据读 + '+s.read.dataReads+' 次数据读'):metric('已搬移',currentMove,'块',currentMove+' × '+blockBytes+' B'),
        req?metric('末块浪费',req.waste,'B','数据块数 × 每块净容量 − 逻辑长度'):metric('空闲区',space.extents.length,'段'),
      ],events:[evt(s.label,changes,{phase:success?'commit':'eval',causes:i?['OS-11.2/'+(i-1)+'/0']:[]})],
      signature:JSON.stringify([s.kind,volume.owners,volume.files,s.read,success]),
      tone:success?'blue':'gold',tags:success?[s.kind]:['分配失败','回滚'],
      transfers:s.read?.target!==null&&s.read&&blockBytes<=65536?[transfer('OS-12.1','查看目标块几何位置',{lba:String(s.read.target),sectorBytes:String(blockBytes),bytes:String(blockBytes),queue:''},'教学映射为每块对应一个扇区，LBA 从 0 起。','逻辑卷块 → 扇区')]:undefined,
    }
  })
  return {frames,data:{steps,type,bytes} satisfies Layout,notes:[
    '位图、目录、FAT 与已有文件的元数据在图外，F 的独立索引块计入盘内。',
    '冷 FAT 查一次链接读一次表块，缓存开启时只读目标数据。紧缩不计算元数据写入量。',
  ]}
}

function AllocationBoard(props:BoardProps){
  const data=props.run.data as Layout
  return <AllocationEditor {...props} key={JSON.stringify([props.params,props.cursor,props.manual])} data={data}/>
}
function AllocationEditor({data,cursor,frame,patch,seek,params,manual,answer,select,focus,revealed}:BoardProps&{data:Layout}) {
  const {steps,type,bytes}=data
  const step=steps[cursor], next=steps[cursor+1]
  const countHoles=manual&&!revealed&&!next
  const {volume,touched,success}=step.action
  const space=freeSpace(volume)
  const file=volume.files.F
  const req=requirement(volume,file?.length??bytes,file?.type??type)
  const [selected,setSelected]=useState<number[]>([])
  const [eof,setEof]=useState(false)
  const [editing,setEditing]=useState(false)
  const [feedback,setFeedback]=useState('')
  const [drag,setDrag]=useState<number|null>(null)
  const [logical,setLogical]=useState<number>(file?.blocks[step.read?.q??-1]===undefined?-1:step.read!.q)
  const busy=volume.owners.flatMap((v,i)=>v?[i]:[])
  const update=(blocks:number[])=>patch({layout:'custom',blocks:String(volume.owners.length),occupied:blocks.sort((a,b)=>a-b).join(' ')},0)
  const choose=(i:number)=>{
    if(countHoles){
      if(volume.owners[i]){setFeedback('该块已占用。请点选一段连续的空闲块。');return}
      const cells=selected.includes(i)?selected.filter(n=>n!==i):[...selected,i]
      setSelected(cells.sort((a,b)=>a-b))
      setFeedback('')
    }else if(manual){
      setSelected(selected.includes(i)?selected.filter(n=>n!==i):[...selected,i])
      setFeedback('')
    } else if(editing&&!file) {
      update(busy.includes(i)?busy.filter(v=>v!==i):[...busy,i])
    } else {
      select('slot:disk:'+i)
      const q=file?.blocks.indexOf(i)
      if(q!==undefined) setLogical(q)
    }
  }
  function submit(raw:string) {
    const result=frame.question?.check?.(raw)
    answer(raw)
    if(result===true) seek(cursor+1)
    else setFeedback(typeof result==='string'?result:'再检查这一格。')
  }
  const markedFile=step.read?.target??(logical>=0?file?.blocks[logical]:undefined)
  return <div className="om-board om-volume">
    <div className="om-head">
      <span>分配区 · {volume.owners.length} 块 × {volume.blockBytes} B</span>
      <div className="om-action-line">{backends.map(b=><button key={b} aria-pressed={type===b} onClick={()=>patch({backend:b},params.layout==='example'?(manual?Math.min(8,cursor):8):0)}>{backendTitles[b]}</button>)}</div>
    </div>
    <div className="om-disk-grid" style={{gridTemplateColumns:'repeat('+Math.min(8,volume.owners.length)+',minmax(0,1fr))'}}>
      {volume.owners.map((owner,i)=>{
        const picked=selected.indexOf(i)
        const chosen=manual?picked>=0:focus==='slot:disk:'+i||markedFile===i
        const changed=success&&touched.includes(i)
        const fileIndex=file?.blocks.indexOf(i)??-1
        return <button key={i} data-owner={owner.startsWith('F')?'F':owner?'old':'free'} aria-pressed={chosen}
          className={changed?'om-touched':''} aria-label={'块 '+i+' '+(owner||'空闲')}
          onClick={()=>choose(i)} draggable={!manual&&!file&&!!owner}
          onDragStart={()=>setDrag(i)} onDragEnd={()=>setDrag(null)}
          onDragOver={e=>{if(!manual&&!file&&!owner&&drag!==null)e.preventDefault()}}
          onDrop={e=>{e.preventDefault();if(!manual&&!file&&!owner&&drag!==null)update([...busy.filter(j=>j!==drag),i])}}>
          <small>{i}</small><b>{owner||'·'}</b>
          <span>{picked>=0?'#'+(picked+1):owner==='F*'?'索引':fileIndex>=0?'q'+fileIndex:owner?'占用':'空闲'}</span>
        </button>
      })}
    </div>
    <div className="om-vmap">
      <span>位图</span>
      <div>{volume.owners.map((owner,i)=>{
        const simulated=manual&&selected.includes(i)&&next?.kind!=='跳读'?(next?.kind==='删除'?'1':'0'):owner?'0':'1'
        return <button key={i} aria-pressed={simulated==='1'} onClick={()=>choose(i)} title={'块 '+i}>{simulated}</button>
      })}</div>
      <small>1 空闲</small>
    </div>
    {countHoles?<section className="om-manual">
      <div className="om-action-line">
        <span>点选一段连续的空闲块，或在答题栏直接填写块数。</span>
        <span>已选 {selected.length} 块</span>
        <button onClick={()=>{setSelected([]);setFeedback('')}}>清除</button>
        <button className="om-submit" onClick={()=>{
          if(selected.some((v,j)=>j&&v!==selected[j-1]+1)){setFeedback('所选块之间不连续。');return}
          answer(String(selected.length))
        }}>核对空洞</button>
      </div>
      {feedback&&<p className="om-warning" role="status">{feedback}</p>}
    </section>:<>
    <div className="om-action-line">
      <span>连续空洞</span>{space.extents.map(e=><button key={e.base} onClick={()=>select('slot:disk:'+e.base)}>[{e.base},{e.base+e.length}) · {e.length} 块</button>)}
      {!space.extents.length&&<span>无</span>}
      {!manual&&!file&&<button aria-pressed={editing} onClick={()=>setEditing(!editing)}>{editing?'点块修改底图':'编辑占用'}</button>}
    </div>
    {manual&&next?<section className="om-manual">
      <div className="om-action-line"><strong>{next.label}</strong><span>按顺序点选盘块，再点一次撤除。</span></div>
      <div className="om-action-line">
        <span className="om-chain">{selected.length?selected.join(' → '):'尚未选择'}{eof?' → EOF':''}</span>
        {type==='FAT'&&next.kind==='分配'&&<button aria-pressed={eof} onClick={()=>{setEof(!eof);setFeedback('')}}>标 EOF</button>}
        <button onClick={()=>{setSelected([]);setEof(false);setFeedback('')}}>清除</button>
        {next.kind==='跳读'?['EOF','断链','环'].map(k=><button key={k} onClick={()=>submit(k)}>{k}</button>):<>
          <button onClick={()=>submit('拒绝')}>拒绝</button>
          <button onClick={()=>submit('无需新块')}>无需新块</button>
        </>}
        <form id="allocation-entry" onSubmit={event=>{event.preventDefault();submit(selected.join(' ')+(eof?' EOF':''))}}>
          <button className="om-submit" type="submit">核对位图</button>
        </form>
      </div>
      <div className="om-action-line">
        <button onClick={()=>params.layout==='example'?seek(0):patch({layout:'example'},0)}>从空卷重算</button>
        {params.layout==='example'&&<button onClick={()=>cursor>=8?seek(8):patch({layout:'custom',blocks:'16',occupied:'4 5 6 10 11 12'},0)}>使用冻结底图</button>}
        {revealed&&<button onClick={()=>seek(cursor+1)}>按正确分支继续</button>}
      </div>
      {feedback&&<p className="om-warning" role="status">{feedback}</p>}
    </section>:<>
      <div className="om-readline">
        <p>F · {file?.length??bytes} B ÷ {req.bytesPerBlock} B/块 → {req.data} 数据块 + {req.meta} 索引块</p>
        {file&&<p>数据区实占 {req.data*volume.blockBytes} B · 链接 {file.type==='link'?req.data*volume.pointerBytes:0} B · 块内浪费 {req.waste} B · 独立索引 {req.meta*volume.blockBytes} B</p>}
        {req.error&&<p className="om-warning">{req.error}</p>}
        {file&&<div className="om-action-line"><span>{file.index!==undefined?'索引块 '+file.index:backendTitles[file.type]}</span>
          {file.blocks.map((b,i)=><button key={b} aria-pressed={logical===i} onClick={()=>{setLogical(i);select('slot:disk:'+b)}}>q{i} → {b}</button>)}
          {(file.type==='FAT'||file.type==='link')&&<span>EOF</span>}
        </div>}
        {file?.type==='extent'&&<p>区段（起点，长度） {runs(file.blocks).map(e=>'('+e.base+','+e.length+')').join(' → ')}</p>}
        {file&&logical>=0&&<div className="om-action-line">逻辑块 {logical} 对应物理块 {file.blocks[logical]}
          <button onClick={()=>patch({seek:String(logical*req.bytesPerBlock)},steps.findIndex(s=>s.kind==='跳读'))}>跳读这一块</button>
        </div>}
        {step.read&&<p>经过 {step.read.path.join(' → ')||'–'} · 查表 {step.read.tableLookups} 次 · 元数据读 {step.read.indexReads} · 数据读 {step.read.dataReads}</p>}
        {!success&&<p className="om-warning">{step.action.reason}</p>}
      </div>
      <div className="om-action-line">
        {!manual&&!file&&<button className="om-submit" onClick={()=>seek(steps.findIndex(s=>s.kind==='分配'))}>尝试分配 F</button>}
        {!manual&&!file&&type==='contiguous'&&!success&&<button onClick={()=>patch({compact:'yes'},cursor+2)}>紧缩并重试</button>}
        {!manual&&file&&<button onClick={()=>patch({remove:'yes'},steps.findIndex(s=>s.kind==='跳读')+1)}>删除 F</button>}
        <button onClick={()=>seek(params.layout==='example'?8:0)}>回到原卷</button>
        {manual&&<button onClick={()=>patch({layout:'example'},0)}>从空卷重算</button>}
        {!manual&&params.layout!=='empty'&&<button onClick={()=>patch({layout:'empty',blocks:'16',bytes:'1',append:'0',seek:'0',remove:'no',backend:'contiguous'},1)}>试写 1 B</button>}
      </div>
      {!manual&&params.layout==='empty'&&<div className="om-action-line">
        <label>文件长度 {bytes} B <input type="range" min="1" aria-label="拖动文件长度" max={volume.blockBytes*2+1} value={Math.max(1,Math.min(bytes,volume.blockBytes*2+1))} onChange={e=>patch({bytes:e.target.value},1)}/></label>
        {[1,volume.blockBytes,volume.blockBytes+1].map((n,j)=><button key={j} onClick={()=>patch({bytes:String(n)},1)}>{n} B</button>)}
        <span>原碎片卷剩 10 块，最长仅 4 块</span>
        <button onClick={()=>patch({layout:'example',bytes:String(volume.blockBytes*7),backend:'contiguous',compact:'no'},9)}>对照外部碎片</button>
      </div>}
    </>}
    </>}
  </div>
}

export const allocationLab=laboratory({
  id:'OS-11.2',model:'位图与文件块事务',unit:'步',cursor:8,manualCursor:2,
  goal:'用同一个碎片化卷验证连续、FAT 和索引分配，说明内部浪费与外部碎片。',
  topics:['创建与删除的位图','连续与 extent 迁移','FAT 链与 EOF','块内指针与链故障','单级索引与释放','内部与外部碎片'],
  source:'11-PPT 28–50，第三节手算三采用自拟 16 块卷',test:'src/osmem/hands.test.ts',
  keywords:'自己动手 手算三 文件分配 位图 外部碎片 连续分配 FAT 链式 索引块',
  assumptions:['卷外保留目录、FAT 及旧文件元数据。','连续请求采用低地址首次适应，FAT/索引选择从低到高。'],
  defaults:{layout:'example',blocks:'16',occupied:'4 5 6 10 11 12',blockBytes:'4096',pointerBytes:'4',bytes:'28672',backend:'contiguous',compact:'no',seek:'16384',append:'0',expand:'reject',remove:'no',cache:'no',fault:'none'},
  fields:[
    field('backend','分配方式',backends.map(b=>[b,backendTitles[b]])),
    field('bytes','文件 F 长度 / B'),
    field('layout','初始盘面',[['example','创建再删除'],['empty','空卷'],['custom','自定义']]),
    field('blocks','总块数',undefined,{when:p=>p.layout!=='example'}),
    field('occupied','已有占用块',undefined,{when:p=>p.layout==='custom'}),
    field('seek','跳读偏移 / B'),toggle('compact','分配失败后紧缩重试'),
    advanced('blockBytes','块大小 / B'),advanced('pointerBytes','指针字节'),
    advanced('append','追加 / B'),advanced('expand','扩展受阻',[['reject','保留原卷'],['move','迁移'],['extent','追加区段']]),
    advanced('remove','跳读后删除 F',[['no','否'],['yes','是']]),
    advanced('cache','表项缓存',[['no','冷'],['yes','热']]),
    advanced('fault','首个链接故障',[['none','无'],['break','断链'],['cycle','成环']],p=>p.backend==='FAT'||p.backend==='link'),
  ],
  presets:[
    {name:'16 块 · 最长空洞',params:{backend:'contiguous'},cursor:8},
    {name:'FAT · 画链',params:{backend:'FAT'},cursor:8},
    {name:'独立索引 · 跳到逻辑块 4',params:{backend:'indexed',remove:'yes'},cursor:10},
    {name:'块内链 · 每块扣 4 B',params:{backend:'link'},cursor:9},
    {name:'第 37 页 · 扣 1 B',params:{layout:'empty',blockBytes:'512',pointerBytes:'1',bytes:'1024',seek:'511',backend:'link'},cursor:2},
    {name:'空盘 · 1 字节浪费',params:{layout:'empty',bytes:'1',seek:'0'},cursor:1},
    {name:'断链反例',params:{backend:'FAT',fault:'break'},cursor:10},
    {name:'追加区段',params:{backend:'contiguous',bytes:'16384',append:'4096',expand:'extent'},cursor:10},
  ],solve:solveVolume,Board:AllocationBoard,
})
