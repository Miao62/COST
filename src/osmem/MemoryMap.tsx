import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {advanced,cell,choice,evt,field,flow,laboratory,metric,numeric,queue,table,toggle,transfer,type Frame,type Params,type Question} from './kit'
import {check,decimal,hex,integer,ints,power,seq,sum} from './numeric'
import {
  compactRegions,fitRegion,fits,freeSummary,mapAddress,memoryMap,overlayTrace,parseHoles,pickedAddress,regionEnd,releaseRegion,reverseAddress,
  type AddressMode,type Fit,type MapExtent,type OverlayState,type Region,
} from './memory'

const addressNames:Record<AddressMode,string>={relocation:'连续分配',segmentation:'分段',paging:'分页',segpage:'段页式'}
const bindings={compile:'重新生成绝对地址',load:'重新定位装入',run:'只改映射'}
type MapData={extents:MapExtent[],va:number,pa:number|null,ceiling:number,paged:boolean,pageBytes:number,physical:number}
type MapState={resident:boolean,overlay?:OverlayState,blocked?:string}
function solveMap(p:Params) {
  const base=integer(p.base,0,2**47,'Base')
  const limit=integer(p.limit,1,2**40,'Limit')
  const va=integer(p.address,0,2**48-1,'逻辑地址')
  const pageBytes=power(p.pageBytes,2**40)
  const seg=integer(p.segmentBytes,1,2**40,'每段长度')
  const paged=p.mode==='paging'||p.mode==='segpage'
  const parts=ints(p.bases,512,2**48-1,'映射起点')
  const extents=memoryMap(p.mode as AddressMode,base,limit,seg,pageBytes,parts)
  const ceiling=Math.min(2**48,Math.max(32768,...extents.map(r=>r.pa+r.length+Math.max(pageBytes,limit))))
  const result=mapAddress(extents,va)
  const physical=p.inspect.trim()?integer(p.inspect,0,2**48-1,'反查物理字节'):result?.pa??base
  const aliases=reverseAddress(extents,physical)
  const data:MapData={extents,va,pa:result?.pa??null,ceiling,paged,pageBytes,physical}
  const bound=bindings[p.binding as keyof typeof bindings]
  const rule='先检查 0 ≤ VA < Limit，按所属区间查物理起点，最后加区间内偏移。'
  const valid=!!result
  const yes=choice('CPU 可以发起这次访存吗？',valid?'可以':'越界',['可以','越界'],'Limit 为长度，不能使用末端地址。',va+(valid?' < ':' ≥ ')+limit+'。')
  const solve=result?numeric('物理地址为多少？',result.pa,rule,result.extent.pa+' + '+result.offset+' = '+result.pa+'。'):yes
  const rebind=choice('程序移到另一处时，绑定方式要求做什么？',bound,Object.values(bindings),'区分编译、装入和执行时绑定。','此配置要'+bound+'。')
  const frames:Frame[]=[]
  const speed=integer(p.rate,1,1e9,'搬移速率')
  const moduleBytes=integer(p.moduleBytes,1,2**40,'模块大小')
  const {states:overlays,blocked}=p.patch==='overlay'?overlayTrace(extents,limit,moduleBytes,p.calls):{states:[],blocked:undefined}
  let overlay=overlays[0]
  function add(title:string,reason:string,question:Question,stage:number,transport=0,ms=0) {
    const swapped=p.patch==='swap'&&stage===3
    const pa=stage>=2&&!swapped&&result?result.pa:'–'
    const path=swapped?[
      cell('CPU','进程 P 暂停','dim'),cell('MMU','映射已撤销','gold'),cell('RAM','物理区已释放','dim'),
    ]:[
      cell('CPU','VA '+va,'blue','逻辑字节地址 '+hex(va)),
      cell('Limit',stage<1?String(limit):valid?'通过':'越界',stage===1?'gold':valid?'purple':'red'),
    ]
    if(!swapped){
      if(p.mode==='segmentation'||p.mode==='segpage') path.push(cell('段表','段 '+Math.floor(va/seg),stage===2?'gold':'dim'))
      if(paged) path.push(cell('页表','p '+Math.floor((p.mode==='segpage'?va%seg:va)/pageBytes),stage===2?'gold':'dim'))
      path.push(cell('MMU',stage>=1&&result?result.extent.pa+' + '+result.offset:'–',stage===1?'gold':'dim'))
      path.push(cell('RAM',!valid&&stage>=1?'切断':String(pa),stage>=2&&valid?'blue':'dim'))
    }
    const previous=frames.at(-1)
    const changes:Record<string,[string|number,string|number]>={'访问阶段':[previous?.title??'待执行',title],'物理地址':[previous?.metrics?.[1].value??'–',pa],'累计搬运':[previous?.metrics?.[2].value??0,transport]}
    if(overlay)changes['覆盖区驻留']=[(previous?.data as MapState|undefined)?.overlay?.active??'A',overlay.active]
    frames.push({
      tick:frames.length,title,reason,rule,question,label:title,tone:valid?'purple':'gold',
      metrics:[metric('逻辑地址',va,'B'),metric('物理地址',pa,'B',swapped?'进程换出后不再拥有物理地址。':rule),metric('搬运',transport,'B'),metric('传输时间',decimal(ms),'ms','教学吞吐率按 B/ms，不计命令开销。')],
      panels:[flow('逻辑地址 → MMU → 物理内存',path),
        swapped?queue('物理地址反查',[cell('未映射','进程 P 已换出','dim')],'换入后再恢复映射。'):
        queue('反查 PA '+physical,aliases.length?aliases.map(a=>cell('进程 P · VA '+a,
          overlay&&a>=overlay.start?'驻留模块 '+overlay.active:'点击发起访问','blue',undefined,{address:String(a)})):[cell('未映射','无拥有者','dim')],aliases.length>1?'同一物理字节存在多份虚拟映射。':'点击物理字节可反查，拖动条带可重新映射。')],
      events:[evt(title,changes,{actor:'P',phase:stage<2?'eval':'commit',causes:previous?['OS-08.1/'+(frames.length-1)+'/0']:[]})],
      data:{resident:!swapped,overlay,blocked},
      transfers:[transfer('OS-09.1','改为按页调入',{operation:'R',source:String(va),pageBytes:String(pageBytes),regionBytes:String(limit),resident:'- -',anonymous:''},'保留虚拟字节地址、区域长度和页大小。用两个空帧开始，只重放本次读访问。','虚拟地址')],
    })
  }
  add('CPU 给出逻辑地址','程序看到的地址为 '+va+'，当前采用'+addressNames[p.mode as AddressMode]+'。',yes,0)
  add(valid?'边界检查通过':'越界，停止访问',valid?va+' < '+limit+'，允许继续查映射。':va+' ≥ '+limit+'，没有物理访存。',valid?solve:rebind,1)
  if(result){
    add('物理字节定位',result.extent.pa+' + '+result.offset+' = '+result.pa+'。移动当前区域后要'+bound+'。',rebind,2)
  }
  if(p.patch==='library') {
    add('首次调用 · 按需装入','把当前未驻留的库例程从文件读入内存，搬入 '+moduleBytes+' B。',
      choice('装入后还要将外部符号换成地址吗？','解析符号',['唯一动作是装入','解析符号'],'装入改变驻留，链接改变引用。','动态链接器还要解析外部符号。'),3,moduleBytes,moduleBytes/speed)
    add('动态链接 · 解析符号','将符号引用绑定到已装入的目标地址，再次调用可直接跳转。',rebind,4,moduleBytes,moduleBytes/speed)
  }
  if(p.patch==='overlay') {
    if(blocked){
      frames.at(-1)!.question=choice('当前程序能安全保留独立的覆盖区吗？','不能',['能','不能'],'检查容量与物理映射是否独立。',blocked)
      add('覆盖被拒绝',blocked,numeric('拒绝覆盖后，累计搬运多少 B？',0,'检查未通过，不发起写入。','原映射未变，搬运 0 B。'),3)
    }
    for(const [i,next] of overlays.slice(1).entries()){
      const action=next.moved?'用 '+next.active+' 覆盖 '+overlay.active:'复用驻留模块 '+next.active
      const why=(next.moved?'模块互斥，复用同一区间。':'目标已驻留，免搬运。')+overlay.total+' + '+next.moved+' = '+next.total+' B。'
      frames.at(-1)!.question=numeric('调用 '+next.active+' 后，累计搬运多少 B？',next.total,'A、B 等长，只有更换模块才传输。',why)
      overlay=next
      add(action,why,numeric('若下一次再调用 '+next.active+'，还需搬多少 B？',0,'检查目标是否已经驻留。','模块 '+next.active+' 已经驻留，不需要搬运。'),
        i+3,next.total,next.total/speed)
    }
  }
  if(p.patch==='swap') {
    add('整进程换出','CPU 暂停 P，释放其全部物理区。换出 '+limit+' B。',numeric('换回后累计搬运多少 B？',2*limit,'换出和换入分别计费。','2 × '+limit+' B。'),3,limit,limit/speed)
    add('整进程换入','将 P 换回原物理区并恢复映射。共搬移了逻辑长度的两倍。',rebind,4,2*limit,2*limit/speed)
  }
  return {frames,data,notes:['本例按字节编址，区间左闭右开。分段以等长段划分，复杂保护位见 08.3。','覆盖、交换与按需装入按固定吞吐率比较，不计寻道时间。']}
}

function AddressBoard(b:BoardProps) {
  const {run,patch,cursor}=b
  const data=run.data as MapData
  const {extents,ceiling,paged,pageBytes,physical}=data
  const [selected,setSelected]=useState(0)
  const [drag,setDrag]=useState<number|null>(null)
  const index=Math.min(selected,extents.length-1)
  const extent=extents[index]
  const onDrop=(pa:number,which=index)=>{
    const value=Math.max(0,Math.min(2**48-extents[which].length,Math.round(pa)))
    const address=paged?Math.floor(value/pageBytes)*pageBytes:value
    const list=extents.map((r,i)=>i===which?address:r.pa)
    patch({bases:list.length===1?'':list.join(' '),base:String(list[0]),inspect:''},Math.min(cursor,2))
  }
  const {resident,overlay,blocked}=b.frame.data as MapState
  const swapped=!resident
  const hasInspect=!b.manual||b.revealed||!!b.params.inspect.trim()
  const inspect=(address:number)=>patch({inspect:String(address)},cursor)
  const overlayReady=cursor>=(data.pa===null?1:2)
  const call=(module:string)=>{
    if(!overlay||!overlayReady)return
    const calls=overlay.prefix+module
    if(calls===b.params.calls){if(!b.manual)b.seek(cursor+1)}
    else patch({calls},b.manual?cursor:cursor+1)
  }
  return <div className="om-hybrid">
    <div className="om-board om-strip">
      <div className="om-head"><span>物理字节 · [0, {ceiling})</span>{!swapped&&<button onClick={()=>onDrop(20000)}>移至 {paged?Math.floor(20000/pageBytes)*pageBytes:20000}</button>}</div>
      <div className="om-sheet" role="group" aria-label="拖放物理区" onDragOver={e=>e.preventDefault()} onDrop={e=>{
        e.preventDefault();if(swapped||drag===null)return
        const r=e.currentTarget.getBoundingClientRect()
        onDrop((e.clientX-r.left)/r.width*ceiling,drag);setDrag(null)
      }} onClick={e=>{
        if(swapped||e.target!==e.currentTarget)return
        const r=e.currentTarget.getBoundingClientRect();inspect(pickedAddress(0,ceiling,(e.clientX-r.left)/r.width))
      }}>
        {!swapped&&extents.map((r,i)=><button key={i} title={'VA ['+r.va+','+(r.va+r.length)+') → PA ['+r.pa+','+(r.pa+r.length)+')'} draggable onDragStart={()=>{setDrag(i);setSelected(i)}} onDragEnd={()=>setDrag(null)} aria-label={'映射 '+i} aria-pressed={i===index} onClick={e=>{
          setSelected(i)
          const box=e.currentTarget.getBoundingClientRect()
          inspect(pickedAddress(r.pa,r.length,e.detail?(e.clientX-box.left)/box.width:0))
        }} style={{left:r.pa/ceiling*100+'%',width:r.length/ceiling*100+'%'}}>{i}</button>)}
        {!swapped&&hasInspect&&physical<ceiling&&<i style={{left:physical/ceiling*100+'%'}}/>}
      </div>
      {swapped?<p>进程 P 已换出，暂时无法移动或反查物理区。换入后恢复映射。</p>:<div className="om-action-line">
        <label>映射<select aria-label="选择移动区间" value={index} onChange={e=>setSelected(Number(e.target.value))}>{extents.map((r,i)=><option key={i} value={i}>#{i} · VA {r.va}</option>)}</select></label>
        <label>物理起点<input key={extent.pa} defaultValue={extent.pa} size={8} onBlur={e=>{
          const n=Number(e.target.value)
          if(Number.isSafeInteger(n)&&n>=0&&n<=2**48-extent.length&&n!==extent.pa)onDrop(n)
          else e.target.value=String(extent.pa)
        }} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/></label>
        <input type="range" aria-label="移动程序" step={paged?pageBytes:1} value={extent.pa} min={0} max={Math.min(2**48-extent.length,Math.max(32768,extent.pa))} onChange={e=>onDrop(Number(e.target.value))}/>
        <button onClick={()=>patch({bases:'',inspect:''})}>按基址重排</button>
      </div>}
      {!swapped&&hasInspect&&<div className="om-action-line">
        <label>反查 PA<input key={physical} aria-label="反查 PA" defaultValue={physical} size={9}
          onBlur={e=>{
            try{const n=integer(e.currentTarget.value,0,2**48-1);if(n!==physical)inspect(n)}
            catch{e.currentTarget.value=String(physical)}
          }} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/></label>
        <button disabled={physical===0} onClick={()=>inspect(physical-1)}>前一字节</button>
        <button disabled={physical===2**48-1} onClick={()=>inspect(physical+1)}>后一字节</button>
        <span>点选字节反查，拖放区间重定位</span>
      </div>}
      {blocked&&(!b.manual||b.revealed||cursor>(data.pa===null?1:2))&&<p className="om-warning">{blocked}</p>}
      {overlay&&<div className="om-overlay">
        <div className="om-head"><span>常驻 {overlay.start} B · 覆盖区 VA [{overlay.start}, {overlay.start+overlay.bytes})</span>
          <strong>驻留 {overlay.active}</strong></div>
        <div className="om-overlay-strip" aria-label="程序驻留区">
          <span style={{flexGrow:overlay.start}}/>
          <span style={{flexGrow:overlay.bytes}} data-module={overlay.active}/>
        </div>
        <div className="om-action-line">
          {['A','B'].map(key=><button key={key} disabled={!overlayReady||overlay.prefix.length>=64} aria-pressed={key===overlay.active}
            onClick={()=>call(key)}>调用 {key}</button>)}
          <button disabled={!b.params.calls} onClick={()=>patch({calls:''},Math.min(cursor,data.pa===null?1:2))}>清除调用</button>
          <span>已执行 {overlay.prefix||'无'} · 累计 {overlay.total} B</span>
        </div>
        <small>模块各 {overlay.bytes} B，A 初始驻留。{!overlayReady?'完成寻址后可调用模块。':overlay.prefix.length>=64?'已达 64 次调用上限。':
          b.manual?'选择下次调用，先预测累计搬运量。':'从当前步骤调用，替换后续顺序。'}</small>
      </div>}
    </div>
    <Panels {...b}/>
  </div>
}

export const mapLab=laboratory({
  id:'OS-08.1',unit:'步',model:'基址界限与分区映射',cursor:2,manualCursor:0,
  topics:['绑定时机与库调用','重定位、段、页与段页','双向映射','覆盖与整进程交换'],
  source:'08-PDF 4–25，Base=14000 等参数为任务书自拟',test:'src/osmem/memory.test.ts',
  goal:'让 999 的物理位置改变，再验证 1000 仍然不可访问。',keywords:'MMU 动态重定位 编译装入 运行时链接 覆盖 交换',
  defaults:{mode:'relocation',address:'999',base:'14000',limit:'1000',binding:'run',bases:'',segmentBytes:'512',pageBytes:'256',inspect:'',patch:'none',rate:'1024',moduleBytes:'256',calls:'BA'},
  fields:[
    field('mode','地址组织',Object.entries(addressNames)),field('address','逻辑地址 / B'),field('base','Base / B'),field('limit','Limit / B'),
    field('binding','地址绑定',[['compile','编译时'],['load','装入时'],['run','执行时']]),
    field('patch','首次调用或容量不足',[['none','无'],['library','装入与链接'],['overlay','覆盖'],['swap','换出再换入']]),
    field('calls','互斥模块调用顺序',undefined,{when:p=>p.patch==='overlay'}),
    advanced('segmentBytes','段长 / B'),advanced('pageBytes','页长 / B'),advanced('bases','逐区物理起点（空为按基址排列）'),
    advanced('inspect','反查物理字节'),advanced('moduleBytes','装入模块 / B'),advanced('rate','吞吐率 / B 每 ms'),
  ],
  presets:[
    {name:'最后合法字节',params:{address:'999'}},{name:'越界反例',params:{address:'1000'},cursor:1},
    {name:'移动到 20000',params:{base:'20000'}},
    {name:'共享映射',params:{mode:'paging',address:'0',bases:'0 256 0 768'}},
    {name:'首次调用库',params:{patch:'library'},cursor:3},{name:'覆盖',params:{patch:'overlay'},cursor:3},{name:'整进程交换',params:{patch:'swap'},cursor:3},
  ],solve:solveMap,Board:AddressBoard,
})

type FitFrame={regions:Region[],scan?:Region,selected?:Region,ptr:number}
const initialFixed=():Region[]=>[{base:0,size:20,owner:'OS',pinned:true},{base:20,size:16,owner:''},{base:36,size:32,owner:''},{base:68,size:64,owner:''},{base:132,size:124,owner:''}]
function solveFit(p:Params) {
  const fixed=p.scheme==='fixed'
  const request=integer(p.request,1,2**32,'请求 KiB')
  const fit=p.policy as Fit
  const initial=fixed?initialFixed():parseHoles(p.holes,integer(p.separator,1,1<<20,'占用间隔'))
  const pinned=p.pin.trim()
  if(pinned&&!fixed){
    const region=initial.find(r=>r.owner===pinned)
    check(region,'锁定区名称不存在')
    region.pinned=true
  }
  const original=freeSummary(initial)
  let regions=initial
  let ptr=p.pointer.trim()?integer(p.pointer,0,2**40,'起始游标'):original.holes[4]?.base??0
  const frames:Frame[]=[]
  let moved=0,scans=0,waste=0
  const rule=fixed?'固定分区一次只给一个作业。未使用部分为内部碎片。':'从选中空洞的低地址切割，分裂余量仍留在空闲表。'
  const add=(title:string,reason:string,question:Question,scan?:Region,selected?:Region)=>{
    const space=freeSummary(regions)
    const data:FitFrame={regions,scan,selected,ptr}
    const tracks=fits.map(policy=> {
      const c=fitRegion(initial,request,policy,p.pointer.trim()?integer(p.pointer):original.holes[4]?.base??0,fixed)
      return [cell(policy,'切换轨道',policy===fit?'purple':'dim',undefined,{policy}),c.selected?.base??'拒绝',c.selected?.size??'–',c.remaining??'–',c.scanned.length]
    })
    const metrics=[metric('总空闲',space.total,'KiB','可分配分区求和'),metric('最大洞',space.largest,'KiB','只考虑连续地址','gold'),metric('已扫描',scans,'区'),fixed?metric('内部浪费',waste,'KiB'):metric('搬移',moved,'B')]
    const previous=frames.at(-1)
    const panels=[queue('空闲链 · 地址顺序',space.holes.map(h=>({...cell('['+h.base+','+regionEnd(h)+')',h.size+' KiB',h.base===scan?.base?'gold':'blue','点击选择为 Next Fit 起点',{pointer:String(h.base),policy:'Next Fit'},0),id:'region'+h.base})))]
    if(title==='提交分配'||title==='本轮失败')panels.push(table('同一原始盘面上的独立对照',['策略','起点','取用空洞','余量','扫描'],tracks))
    else panels.push(queue('选择搜索策略',fits.map(policy=>cell(policy,policy===fit?'当前':'切换',policy===fit?'purple':'dim',undefined,{policy}))))
    frames.push({
      tick:frames.length,label:title,title,reason,rule,question,panels,metrics,data,
      signature:JSON.stringify([regions,title,reason,scan,selected]),effects:JSON.stringify(regions),
      events:[evt(title,{'空闲 KiB':[previous?.metrics?.[0].value??original.total,space.total],'扫描':[previous?.metrics?.[2].value??0,scans]},{phase:scan?'eval':'commit',actor:'J',eligible:space.holes.map(h=>'@'+h.base)})],
    })
  }
  const forecast=()=>{
    const preview=fitRegion(regions,request,fit,ptr,fixed)
    return choice('按 '+fit+'，现在能分配 '+request+' KiB 吗？',preview.selected?'可分配':'拒绝',['可分配','拒绝'],rule,preview.selected?'能选起点 '+preview.selected.base+' KiB，空洞长度 '+preview.selected.size+'。':'最长空洞也不足，卷面不变。')
  }
  add('申请 J',request+' KiB，'+fit+(fit==='Next Fit'?' 从 '+ptr+' KiB 开始。':'。'),forecast())
  if(!fixed&&p.release.trim()){
    const n=freeSummary(regions).holes.length
    regions=releaseRegion(regions,p.release.trim())
    const newCount=freeSummary(regions).holes.length
    add('释放并合并','只合并物理相邻区，洞数由 '+n+' 变为 '+newCount+'。',forecast())
  }
  function attempt(){
    const outcome=fitRegion(regions,request,fit,ptr,fixed)
    for (const h of outcome.scanned) {
      scans++
      const legal=h.size>=request
      const question=choice('仅考虑容量，这一段能容下 J 吗？',legal?'能':'不能',['能','不能'],'比较当前空洞长度与请求长度。',h.size+(legal?' ≥ ':' < ')+request+'。')
      add('检查空洞','扫描 ['+h.base+','+regionEnd(h)+')，长度 '+h.size+' KiB。',question,h)
    }
    if(!outcome.selected){
      add('本轮失败','总空闲 '+freeSummary(regions).total+' KiB，当前策略未找到足够长的整段。',numeric('保持所有 I/O 锁定，紧缩后最大洞有多少 KiB？',fixed?freeSummary(regions).largest:freeSummary(compactRegions(regions).regions).largest,'被钉住的区不能移动。',fixed?'固定分区大小不随紧缩改变。':'将可移动作业靠低地址排列，在锁定区处重新开始。'))
      return false
    }
    regions=outcome.regions
    ptr=outcome.cursor
    waste=outcome.waste
    const h=outcome.selected
    add('提交分配','选择 '+h.size+' KiB，起点 '+h.base+'。余 '+outcome.remaining+' KiB。'+(fit==='Next Fit'?'下一次从 '+ptr+' 搜索。':''),numeric(fixed?'内部浪费是多少 KiB？':'切割后的剩余空洞是多少 KiB？',outcome.remaining!,rule,h.size+' − '+request+' = '+outcome.remaining+' KiB。'),undefined,h)
    return true
  }
  const success=attempt()
  if(!fixed&&!success&&p.compact==='yes'){
    const c=compactRegions(regions)
    regions=c.regions
    moved=c.bytes
    ptr=0
    add('紧缩后重试',c.moved.map(m=>m.owner+' '+m.from+'→'+m.to).join('，')||'没有可移动的区。',forecast())
    attempt()
  }
  if(!fixed&&regions.some(r=>r.owner==='J')&&p.undoJob==='yes'){
    regions=releaseRegion(regions,'J')
    add('归还 J','归还后与物理相邻空洞合并。',forecast())
  }
  return {frames,notes:['仅给长度时，默认以 1 KiB 运行中作业分隔各洞。按 KiB 展示地址，搬移量按 B 计。','Next Fit 的游标为空时，从第五个空洞（第二个 8）开始。']}
}

function FitBoard(b:BoardProps) {
  const {regions,scan,selected,ptr}=b.frame.data as FitFrame
  const [drag,setDrag]=useState(false)
  const [hover,setHover]=useState('')
  const extent=regionEnd(regions.at(-1)!)
  const fixed=b.params.scheme==='fixed'
  const requested=Number(b.params.request)
  const [feedback,setFeedback]=useState('')
  const occupied=regions.some(r=>r.owner==='J')
  const choose=(r:Region,dropped=drag)=>{
    setDrag(false)
    setFeedback('')
    const grade=(ok:boolean,message:string,target?:number)=>{
      setFeedback(message)
      if(!b.manual)b.record?.('放到 ['+r.base+','+regionEnd(r)+') KiB',ok,message,{},target)
      else if(ok&&['申请 J','释放并合并','紧缩后重试'].includes(b.frame.title))b.answer('可分配')
    }
    if(r.owner) {
      if(dropped)grade(false,r.owner+' 正在使用这段地址。请把 J 放在空闲区。')
      else if(r.pinned)setFeedback(r.owner+' 被锁定，不能移动或释放。')
      else if(!fixed&&r.owner!=='J')b.patch({release:r.owner},1)
      else b.select('region'+r.base)
    } else if(fixed||dropped) {
      if(occupied){setFeedback('作业 J 已就位。回到起点后可以重新放置。');return}
      if(b.cursor===0&&b.params.release.trim()&&!fixed){setFeedback('先前进一步释放指定作业，再放置 J。');return}
      const policy=b.params.policy as Fit
      const chosen=fitRegion(regions,requested,policy,ptr,fixed).selected
      if(r.size<requested)grade(false,'这段只有 '+r.size+' KiB，装不下作业。')
      else if(!chosen||chosen.base<r.base||chosen.base>=regionEnd(r)){
        const tip={'First Fit':'从低址起找首个合适的区。','Next Fit':'从 '+ptr+' KiB 起循环查找。','Best Fit':'选余量最小的区。','Worst Fit':'选余量最大的区。'}
        grade(false,'容量足够，但不符合 '+policy+'。'+tip[policy])
      }else{
        const commit=b.run.frames.findIndex(f=>f.title==='提交分配')
        grade(true,'放置正确。'+(fixed?'内部浪费 ':'余下空闲 ')+(chosen.size-requested)+' KiB。',commit<0?undefined:commit)
      }
    } else b.patch({pointer:String(r.base),policy:'Next Fit'},0)
  }
  const current=hover||b.focus
  return <div className="om-hybrid" onMouseOver={e=>{
    const id=(e.target as Element).closest('[data-item]')?.getAttribute('data-item')??''
    setHover(id.startsWith('region')?id:'')
  }} onMouseLeave={()=>setHover('')}>
    <div className="om-board om-strip">
      <div className="om-head"><span>物理分区 · 0 至 {extent} KiB</span><button draggable onDragStart={()=>setDrag(true)} onDragEnd={()=>setDrag(false)} aria-pressed={drag} onClick={()=>setDrag(!drag)}>作业 J · {requested} KiB ↓</button></div>
      <div className="om-sheet om-fit">
        {regions.map(r=><button key={r.base} data-item={'region'+r.base}
          data-used={r.owner?'yes':'no'} aria-label={(r.owner||'空洞')+' '+r.base+' 至 '+regionEnd(r)+' KiB'}
          aria-pressed={current==='region'+r.base||scan?.base===r.base||selected?.base===r.base||r.owner==='J'}
          title={(r.owner||'空闲')+' ['+r.base+','+regionEnd(r)+') KiB'+(r.pinned?' · 锁定':'')}
          style={{width:r.size/extent*100+'%',left:r.base/extent*100+'%'}}
          onDragOver={e=>{e.preventDefault();setHover('region'+r.base)}} onDrop={e=>{e.preventDefault();choose(r,true);setHover('')}} onClick={()=>choose(r)}>
          {r.size/extent>.05&&(r.owner||r.size)}{r.size/extent>.1&&r.pinned?' ⊗':''}
        </button>)}
      </div>
      <p>{fixed?'拖动 J，或点选一个固定分区。':'点选空洞修改 Next Fit 起点。点占用区释放，锁定区不可移动。'}</p>
      {feedback&&<p role="status" className={feedback.startsWith('放置正确')?'':'om-warning'}>{feedback}</p>}
    </div>
    <Panels {...b} focus={current}/>
  </div>
}

export const fitLab=laboratory({
  id:'OS-08.2',unit:'步',model:'有序空闲链与固定/动态分区',cursor:0,
  topics:['固定分区内部浪费','低址切割与邻接合并','四种适应算法及扫描次数','紧缩、基址与锁定'],
  source:'08-PDF 18、23，09-PPT 121',test:'src/osmem/memory.test.ts',
  goal:'同一组洞上比较四种选择，解释空间总量与连续容量的差异。',
  keywords:'分区 连续分配 First Fit Next Fit Best Fit Worst Fit 碎片 内部 外部',
  defaults:{scheme:'variable',policy:'First Fit',request:'16',holes:'8 12 22 18 8 6 20 36',separator:'1',compact:'no',pointer:'',release:'',undoJob:'no',pin:''},
  fields:[
    field('scheme','分区',[['variable','可变'],['fixed','固定']]),field('policy','放置策略',[...fits]),
    field('request','申请 / KiB'),field('holes','空洞（KiB）',undefined,{when:p=>p.scheme==='variable',hint:'长度序列或 起点:终点'}),
    toggle('compact','失败后紧缩',p=>p.scheme==='variable'),advanced('pointer','Next Fit 起点 / KiB'),advanced('separator','间隔占用 / KiB'),
    advanced('release','先释放的占用区，如 P1'),advanced('pin','I/O 锁定区，如 P2'),
    advanced('undoJob','最后释放 J',[['yes','是'],['no','否']]),
  ],
  presets:[
    {name:'第 23 页 · 同卷四策略',params:{}},
    {name:'固定分区 · 17 KiB',params:{scheme:'fixed',request:'17'},cursor:3},
    {name:'Next Fit · 第二个 8',params:{policy:'Next Fit'},cursor:4},
    {name:'40 KiB · 紧缩',params:{request:'40',compact:'yes'},cursor:9},
    {name:'释放后两侧合并',params:{release:'P1'},cursor:1},
    {name:'I/O 锁定反例',params:{request:'100',compact:'yes',pin:'P3'},cursor:10},
    {name:'第 121 页 · Best Fit',params:{request:'40',policy:'Best Fit',holes:'100:180 190:280 330:390 410:512'},cursor:5},
  ],Board:FitBoard,solve:solveFit,
})
