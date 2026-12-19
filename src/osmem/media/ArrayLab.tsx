import {useState} from 'react'
import type {BoardProps} from '../../core/types'
import {Panels} from '../../ui/Panels'
import {advanced,cell,choice,evt,field,flow,grid,jump,laboratory,metric,numeric,queue,table,toggle,transfer,type Frame,type Params,type Question} from '../kit'
import {check,integer,ints,seq} from '../numeric'
import {raidStatus} from '../raid'
import {octet,parseOctets} from './platter'
import {arrayKinds,compareMedia,drives,encodeFile,mediaTypes,readArray,toEight,twice,type ArrayKind,type Medium,type Stripe} from './stripes'

const descriptions:Record<ArrayKind,string>={
  '0':'四盘条带，每个字节只有一份。任一盘故障都会破坏完整阵列。',
  '1':'两盘镜像，每个字节都写两次，任一副本仍可读。',
  '2':'4 数据位和 3 个海明校验位，另设总校验。每格两位分别取自字节的高、低半字。只按一盘擦除保证恢复。',
  '3':'细粒度示例每盘每次 1 B，最后一盘专存同位异或校验。',
  '4':'块级示例每盘每次 4 B。末盘为专用校验，按块内偏移分别异或。',
  '5':'每条带 3 个数据字节，P 逐带向左轮转。丢失一个字节时，把同一带其余三格异或即可恢复。',
  '6':'两数据列 A、B，P = A ⊕ B，Q = A ⊕ 2·B。两列独立校验轮转，可恢复任意两处擦除。',
  '10':'先按 (0,2)、(1,3) 镜像，再在两对间条带。每一对都必须保留至少一盘。',
}
type ArrayStep={
  kind:string;note:string;count:number;failed:number[];result?:number[]|null;stripe?:number
}
type ArrayView={level:ArrayKind;n:number;file:number[];rows:Stripe[];states:ArrayStep[]}
const show=(values:number[])=>values.map(octet).join(' ')
function solveArray(p:Params) {
  const level=p.level as ArrayKind
  const file=parseOctets(p.file,96)
  const rows=encodeFile(level,file)
  const n=drives(level)
  const faults=ints(p.failed,n,n-1,'拔出盘号')
  check(new Set(faults).size===faults.length,'同一盘不能拔出两次')
  const states:ArrayStep[]=[]
  states.push({kind:'等待写入',note:'将文件拖到任意盘列，按当前组织完成写入。',count:0,failed:[]})
  if(p.stored==='yes'){
    for(const row of rows)states.push({kind:'写条带 '+row.index,note:'本条带放入 '+row.actual+' B 有效内容。'+descriptions[level],count:row.index+1,stripe:row.index,failed:[]})
    for(const [j,d] of faults.entries())states.push({kind:'拔盘 '+d,note:'盘 '+d+' 失效，读回时只能使用其余盘。',count:rows.length,failed:faults.slice(0,j+1)})
    if(p.read==='yes'){
      const result=readArray(level,rows,faults)
      states.push({kind:result?'读回成功':'读回拒绝',note:result?'逐条带求解，去掉末条带补零，完整读出 '+result.length+' B。':'当前故障集合超出该组织的完整读取条件，不返回拼凑数据。',count:rows.length,failed:faults,result})
    }
  }
  const frames:Frame[]=states.map((s,i)=>{
    const previous=states[i-1],next=states[i+1]
    const status=raidStatus(level,s.failed,n,1)
    const fail=s.result===null
    const rule=descriptions[level]
    const available=s.count===rows.length&&status.available
    const testFault=next?.failed.length>s.failed.length?next.failed.at(-1):undefined
    const hypothetical=testFault===undefined?available:raidStatus(level,[...s.failed,testFault],n).available
    let question:Question=choice(testFault===undefined?'当前能完整读回文件吗？':'再拔出盘 '+testFault+' 后还能完整读回吗？',hypothetical?'能':'不能',['能','不能'],rule,hypothetical?'存有文件全部条带，剩余盘可以解出所有数据。':'缺少完整条带或故障超出保证。')
    // 读回前试一个不同的故障集合，最后一步再判断本次真实请求。
    if(next?.result!==undefined){
      const restored=s.failed.at(-1)
      const alternate=restored===undefined?[0]:s.failed.slice(0,-1)
      const possible=raidStatus(level,alternate,n).available
      const prompt=restored===undefined?'假如先拔出盘 0':'假如盘 '+restored+' 未被拔出，其他盘状态不变'
      question=choice(prompt+'，能完整读回文件吗？',possible?'能':'不能',['能','不能'],rule,
        '此时离线盘为 '+(alternate.length?alternate.join('、'):'无')+'。'+rule)
    }
    if(next?.stripe!==undefined&&['5','6'].includes(level)){
      const row=rows[next.stripe]
      const pIndex=row.labels.indexOf('P')
      const bytes=row.units.flatMap((v,j)=>['P','Q'].includes(row.labels[j])?[]:v)
      question=numeric('下一条带 '+bytes.map(v=>octet(v)+'H').join(' ⊕ ')+'，P 是多少？',row.units[pIndex][0],'异或每个二进制位。可填十进制、0x 前缀或 H 后缀。','P = '+octet(row.units[pIndex][0])+'H。')
    }
    const sample=Array.from({length:7},(_,j)=>'0x'+octet(file[j]??0))
    const mapped=toEight(level,s.failed)
    return {
      tick:i,title:'RAID '+level+' · '+s.kind,label:s.kind,reason:s.note,rule,question,data:s,tone:fail?'red':'blue',
      metrics:[metric('已写条带',s.count,'条'),metric('离线盘',s.failed.length,'块'),metric('用户盘当量',status.usable,'块'),metric('读回',fail?'拒绝':s.result?s.result.length+' B':'待请求')],
      signature:JSON.stringify([level,s,rows[s.stripe??0]]),effects:JSON.stringify([s.result,s.failed,status.available]),
      events:[evt(s.kind,{'已写条带':[previous?.count??0,s.count],'故障盘':[previous?.failed.join(' ')||'–',s.failed.join(' ')||'–'],'返回字节':[0,s.result?.length??0]},{phase:fail?'eval':'commit',actor:'阵列控制器'})],
      transfers:s.count===rows.length?[transfer('OS-12.4','对照 OS 阵列容量与故障',{level,failed:mapped.join(' '),data:sample.join(' ')},
        '转入 OS 阵列故障模型，故障盘映射为 '+(mapped.join('、')||'无')+'。保留镜像伙伴或首条带校验角色。RAID 5 在新盘数下以文件前七字节重新分带，不足补零。','盘阵组织与故障',mapped.length)]:undefined,
    }
  })
  return {frames,data:{file,rows,n,level,states} satisfies ArrayView,notes:[
    '末条带零填充，按实际长度交付。阵列故障按完整读取保证判断，即使样本未占满所有盘也不放宽条件。',
    'RAID 6 四盘教学例中 2·B 为字节左移，有进位则再异或 1DH。2·B 及 B ⊕ 2·B 都是一一映射，独立校验按幸存列求解。',
  ]}
}
function ArrayBoard(b:BoardProps) {
  if(b.params.view!=='array')return <Panels {...b}/>
  return <RAID {...b}/>
}
function RAID({run,cursor,patch,manual,revealed,answer,seek,frame}:BoardProps) {
  const {rows,n,file,level,states}=run.data as ArrayView
  const s=states[cursor]
  const [selected,choose]=useState(0)
  const [drag,dragging]=useState(false)
  const picked=Math.min(selected,Math.max(0,s.count-1))
  const current=rows[picked]
  const showBytes=(v:number[])=>level==='2'?v.join(''):show(v)
  const disks=seq(n)
  const remaining=disks.filter(i=>!s.failed.includes(i))
  const valid=raidStatus(level,s.failed,n).available
  const pending=manual&&!revealed
  const changeLevel=(k:ArrayKind)=>patch({level:k,failed:'',stored:'yes',read:'no'},encodeFile(k,file).length)
  const write=()=>patch({stored:'yes',failed:'',read:'no'},rows.length)
  const fail=(id:number)=>{
    if(!s.count||s.failed.includes(id))return
    patch({stored:'yes',failed:[...s.failed,id].join(' '),read:'no'},rows.length+s.failed.length+1)
  }
  const read=()=>patch({stored:'yes',failed:s.failed.join(' '),read:'yes'},rows.length+s.failed.length+1)
  const pcol=current.labels.indexOf('P')
  const xorTerms=remaining.flatMap(j=>s.failed.length?current.units[j]:j===pcol?[]:current.units[j])
  const terms=current.units.filter((_,j)=>!['P','Q'].includes(current.labels[j]))
  const answerByte=valid?xorTerms.reduce((x,y)=>x^y,0):undefined
  return <div className="om-board om-media-raid">
    <div className="om-head"><span>{n} 盘 · 文件 {file.length} B</span>
      <div className="om-action-line">{arrayKinds.map(k=><button key={k} aria-pressed={k===level} onClick={()=>changeLevel(k)}>RAID {k}</button>)}
        <button onClick={()=>patch({view:'history'},1)}>7 · 历史</button>
      </div>
    </div>
    <div className="om-action-line">
      <button draggable data-testid="array-file" onClick={write} onDragStart={e=>{e.dataTransfer.setData('text/plain','file');dragging(true)}} onDragEnd={()=>dragging(false)}>拖入文件</button>
      <code>{show(file.slice(0,12))}{file.length>12?' …':''}</code>
      {s.count>0&&<button onClick={()=>patch({stored:'no',failed:'',read:'no'},0)}>清空阵列</button>}
      <button disabled={s.count===0} onClick={read} className="om-submit">{s.count>0&&s.count<rows.length?'铺满后读回':'尝试读回'}</button>
      {s.failed.length>0&&<button onClick={write}>恢复写后快照</button>}
    </div>
    <div className="om-array-scroll">
      <div className="om-array-grid" data-drag={drag} style={{gridTemplateColumns:'repeat('+n+',minmax('+ (level==='4'?134:78) +'px,1fr))'}}>
        {disks.map(j=>{
          const broken=s.failed.includes(j)
          return <div key={j} className="om-array-disk" data-disabled={broken} data-testid={'array-col-'+j}
            onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(e.dataTransfer.getData('text/plain')==='file')write();dragging(false)}}>
            <button className="om-array-head" data-testid={'array-drive-'+j} onClick={()=>fail(j)} disabled={broken||!s.count}>盘 {j} · {broken?'离线':'拔出'}</button>
            {!s.count&&<div className="om-drop">等待条带</div>}
            {rows.slice(0,s.count).map(row=><button key={row.index} data-check={/^[PQ]/.test(row.labels[j])}
              aria-pressed={row.index===picked} onClick={()=>choose(row.index)} data-testid={'stripe-'+row.index+'-'+j}>
              <small>{row.index} · {row.labels[j]}</small><code>{broken?'×':showBytes(row.units[j])}</code>
            </button>)}
          </div>
        })}
      </div>
    </div>
    <div className="om-action-line"><span>点击盘头拔出，点条带看校验</span>
      {level==='10'&&<><button onClick={()=>patch({failed:'0 2',read:'yes'},rows.length+3)}>同对 0、2</button>
        <button onClick={()=>patch({failed:'0 3',read:'yes'},rows.length+3)}>异对 0、3</button></>}
      <button onClick={()=>patch({view:'media'},0)}>与其他介质比较</button>
    </div>
    {!manual&&s.count>0&&level==='5'&&<p data-testid="stripe-parity">条带 {picked} · {answerByte!==undefined?
      (s.failed.length?'盘 '+s.failed[0]+' 的 '+current.labels[s.failed[0]]:'P')+' = '+xorTerms.map(v=>octet(v)+'H').join(' ⊕ ')+' = '+octet(answerByte)+'H':'丢失两列以上，单校验不足。'}</p>}
    {!manual&&s.count>0&&level==='6'&&<p>条带 {picked} · {s.failed.length?'按幸存列解 P = A ⊕ B，Q = A ⊕ 2·B。':'P = '+octet(terms[0][0])+' ⊕ '+octet(terms[1][0])+'，Q = '+octet(terms[0][0])+' ⊕ '+octet(twice(terms[1][0]))+'。'}2·B 为字节左移，进位时再异或 1DH。</p>}
    {s.result!==undefined&&!pending&&<p className={s.result?'om-ok':'om-warning'} data-testid="array-result">{s.result?'读回 '+show(s.result):'拒绝读回，完整数据不可用。'}</p>}
    <p>{descriptions[level]}</p>
    {pending&&<div className="om-action-line">
      {frame.question?.options?['能','不能'].map(v=><button key={v} onClick={()=>answer(v)}>{v}</button>):
        <form key={cursor} onSubmit={e=>{e.preventDefault();const raw=String(new FormData(e.currentTarget).get('p'));answer(raw);if(frame.question?.check?.(raw)===true)seek(cursor+1)}}>
          <label>下一条带 P <input name="p" size={9} autoComplete="off" placeholder="十进制"/></label><button>核对</button>
          <span>十六进制请加 0x 前缀或 H 后缀。</span>
        </form>}
    </div>}
  </div>
}
const mediumNames:Record<Medium,string>={tape:'磁带',optical:'光盘',usb:'U 盘',ssd:'SSD'}
function solveMedia(p:Params){
  const offset=integer(p.offset),length=integer(p.length),from=integer(p.position)
  const write=p.op==='write'
  const results=mediaTypes.map(k=>compareMedia(k,write,offset,length,from,p.rewritable==='yes'))
  const rule='接触单元数 = ⌊(偏移 + 长度 − 1) / 粒度⌋ − ⌊偏移 / 粒度⌋ + 1，零长度不访问。'
  const frames:Frame[]=results.map((s,i)=>{
    const title=mediumNames[s.kind]
    const note=!s.allowed?'此光盘是只读介质，拒绝写入。':!s.units?'零长度，不发设备请求。':s.kind==='tape'?'先顺带移动 '+s.tapeDistance+' 条，再按记录读写。':s.kind==='optical'?'按光盘扇区访问，考虑机械定位与旋转。':s.erase?'闪存按页编程，擦除粒度更大，是否回收取决于空闲状态。':'控制器解释逻辑地址，无机械转动。'
    const next=results[i+1]??results[0]
    return {
      tick:i,label:title,title:title+' · '+(write?'写入':'读取'),reason:note,rule,data:s,
      panels:[
        table('同一字节区间 ['+offset+', '+(offset+length)+')',['介质','示例粒度 / B','接触单元','机械移动','旋转等待','写路径'],results.map((v,j)=>[
          jump(mediumNames[v.kind],j,undefined,i===j?'gold':'blue'),v.size,cell(v.units,undefined,v.allowed?'blue':'red'),v.mechanical?(v.kind==='tape'?v.tapeDistance+' 条':v.seek?'寻道':'同位置'):'无',
          v.rotation?'有':'无',!v.allowed?'只读拒绝':v.erase?'FTL':'–',
        ]),'按一个扇区、记录或页的模拟粒度估算。未计缓存、预读、纠错与总线等待。'),
        flow('当前路径',[cell(title,'逻辑区间','blue'),cell('首单元',String(s.first),'purple'),cell('实际接触',s.units+' 个',s.allowed?'gold':'red')],note),
        queue('对照',[cell('读同一区间',undefined,'blue',undefined,{op:'read'}),cell('写同一区间',undefined,'gold',undefined,{op:'write'}),cell('回到盘阵',undefined,'purple',undefined,{view:'array'})]),
      ],
      metrics:[metric('单元大小',s.size,'B'),metric('接触单元',s.units,'个'),metric('覆盖物理粒度',s.transport,'B')],
      question:numeric(mediumNames[next.kind]+' 每单元 '+next.size+' B，同一请求实际接触几个单元？',next.units,rule,!next.allowed?'只读介质拒绝写入。':next.units+' 个。'),
    }
  })
  return {frames,notes:['介质粒度为教学示例。U 盘以主机逻辑扇区计算，SSD 以 FTL 页粒度示意，不据此推算真实写放大。']}
}
function solveHistorical(p:Params) {
  const direct=p.cache==='through'
  const ready=direct?3:2
  const events=['主机请求','独立控制器缓存',...(direct?['磁盘完成','应答主机']:['应答主机','磁盘完成'])]
  const rule='RAID 7 仅作历史名称示例。此处自拟带独立处理器和缓存的异步控制器，不赋予统一条带或容错标准。'
  const frames:Frame[]=events.map((title,i)=>{
    const done=i>=ready,stable=i>=(direct?2:3)
    return {
      tick:i,label:title,title,rule,reason:done&&!stable?'主机已收到应答，但易失缓存中的内容尚未落盘。':rule,
      panels:[
        flow('课内历史剖面',events.slice(0,i+1).map((name,j)=>jump(name,j,undefined,i===j?'gold':'blue')),rule),
        grid('写请求状态',[cell('缓存',i?'已接收':'空','blue'),cell('主机',done?'完成':'等待',done?'blue':'gold'),cell('磁盘',stable?'已落盘':'未完成',stable?'blue':'striped')],3),
        queue('写策略',[cell('写穿',undefined,direct?'gold':'dim',undefined,{cache:'through'}),cell('写回',undefined,direct?'dim':'gold',undefined,{cache:'back'}),cell('返回盘阵',undefined,'blue',undefined,{view:'array'})]),
      ],metrics:[metric('主机应答',done?'是':'否'),metric('磁盘持久化',stable?'是':'否')],
      question:choice('刚完成“'+title+'”就切断易失缓存，磁盘上已有此次内容吗？',stable?'有':'没有',['有','没有'],'看设备提交阶段。',stable?'盘写已完成。':'磁盘尚未完成。'),
    }
  })
  return {frames}
}
export const arrayLab=laboratory({
  id:'CO-3M',unit:'步',model:'文件分条、失盘读取与介质粒度',cursor:3,manualCursor:0,
  source:'第 3 章第二册 70–79，2026 秋。RAID 5 异或按任务书，其他数据、介质粒度和双校验为教学自拟。',test:'src/osmem/media/media.test.ts',
  topics:['RAID 0/1/5/6/10','海明位级和专用校验 2/3/4','7 历史控制器','拔盘、条带恢复与拒绝','磁带、光盘、U 盘、SSD'],
  keywords:'RAID 盘阵 旋转校验 双校验 汉明码 海明校验 镜像 70H 存储介质',
  prerequisites:['异或与位段'],probes:['P 列','Q 列','拔盘集合','读回字节'],
  goal:'把文件拖入阵列，拔出一盘后再读。能否从幸存数据恢复 34H？',
  defaults:{view:'array',level:'5',file:'12 34 56 07 00 00 05 01 08',stored:'yes',failed:'',read:'no',offset:'510',length:'1024',position:'0',op:'read',rewritable:'no',cache:'back'},
  fields:[
    field('view','介质模型',[['array','阵列'],['media','介质比较'],['history','7 · 历史']]),
    field('level','组织级别',arrayKinds.map(k=>[k,'RAID '+k]),{when:p=>p.view==='array'}),
    field('file','文件内容（十六进制字节）',undefined,{when:p=>p.view==='array',multiline:true}),field('failed','拔出盘号',undefined,{when:p=>p.view==='array'}),
    toggle('stored','已铺条带',p=>p.view==='array'),toggle('read','发起读回',p=>p.view==='array'),
    field('op','访问',[['read','读取'],['write','写入']],{when:p=>p.view==='media'}),
    ...[['offset','起点 / B'],['length','长度 / B'],['position','起始记录']].map(([k,s])=>field(k,s,undefined,{when:p=>p.view==='media'})),
    toggle('rewritable','可改写光盘',p=>p.view==='media'),advanced('cache','控制器策略',[['through','写穿'],['back','写回']],p=>p.view==='history'),
  ],
  quickPatch:(p,f)=>f.level&&f.level!==p.level&&(!f.failed||f.failed===p.failed)?{...f,failed:'',read:'no'}:f,
  presets:[
    {name:'4 盘 RAID 5 · 写入',params:{}},{name:'从空盘拖入文件',params:{stored:'no'},cursor:0},
    {name:'丢失 34H',params:{failed:'1',read:'yes'},cursor:5},{name:'双盘拔出反例',params:{failed:'1 3',read:'yes'},cursor:6},
    {name:'RAID 6 · 双擦除恢复',params:{level:'6',failed:'0 1',read:'yes'},cursor:8},
    {name:'RAID 10 · 同对失效',params:{level:'10',failed:'0 2',read:'yes'},cursor:8},
    {name:'RAID 10 · 跨对可读',params:{level:'10',failed:'0 3',read:'yes'},cursor:8},
    {name:'位级海明码',params:{level:'2'},cursor:4},{name:'历史控制器',params:{view:'history'},cursor:2},
    {name:'同区间写入四种介质',params:{view:'media',op:'write'},cursor:1},
  ],solve:p=>p.view==='array'?solveArray(p):p.view==='media'?solveMedia(p):solveHistorical(p),Board:ArrayBoard,
  assumptions:['演示磁盘是抽象等容量列，盘号从 0 计，末条带补零。'],
  limitations:['四盘双校验模型只处理已知失盘位置。历史 RAID 7 不设置统一布局。介质粒度为自拟示例。'],
})
