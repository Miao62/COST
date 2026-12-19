import {useState} from 'react'
import type {BoardProps} from '../core/types'
import {Panels} from '../ui/Panels'
import {advanced,cell,choice,evt,field,flow,grid,jump,laboratory,metric,numeric,queue,table,toggle,transfer,type Frame,type Params,type Question,type Panel} from './kit'
import {PageTree,type TreeData} from './PageTree'
import {bits,check,decimal,exact,hex,integer,ints,power,real,seq,split} from './numeric'
import {pageAddress,parseTable,runTlb,segmentAddress,sparsePages,tlbTime,type Mapping,type Right,type TableEntry} from './memory'

const entryText=(r:TableEntry,paged:boolean)=>(r.present?'':'!')+r.base+(paged?'':':'+r.length)+':'+r.rights
const nextAddressQuestion=(pa:number|null,error:string,rule:string):Question=>{
  if(pa!==null)return numeric('计算本次物理地址，也可填 0x 十六进制。',pa,rule,'得到 '+hex(pa,4)+'，即 '+pa+'。')
  return choice('当前访问会在哪项检查停止？',error,Array.from(new Set(['段号 ≥ STLR','段内偏移越界','页号 ≥ 页表项数','页保护错误',error])),rule,'检查结果为'+error+'。')
}
type TranslationData={table:TableEntry[],frameCount:number,pageBytes:number,segmented:boolean,paged:boolean}
function solveTable(p:Params) {
  const paged=p.mode==='page'||p.mode==='both'
  const segmented=p.mode!=='page'
  const pages=parseTable(p.pages,true)
  const segments=parseTable(p.segments)
  const pageBytes=power(p.pageBytes,2**30)
  const frameCount=integer(p.frames,1,2**40,'物理帧数')
  check(frameCount*pageBytes<=2**48,'物理地址空间不得超过 48 位')
  const stbr=integer(p.stbr,0,2**48-1024,'STBR')
  const ptbr=integer(p.ptbr,0,2**48-1024,'PTBR')
  const accesses=split(p.accesses)
  check(accesses.length<=128,'最多逐条回放 128 次访存')
  const pageBits=Math.log2(pageBytes)
  const virtualBits=Math.ceil(Math.log2(pages.length))+pageBits
  const physicalBits=Math.ceil(Math.log2(frameCount))+pageBits
  const frames:Frame[]=[]
  const data:TranslationData={table:pages,frameCount,pageBytes,segmented,paged}
  const format=p.mode==='mips'?'16 位高 2 位选段，低 14 位保留偏移。':p.mode==='page'?'页号 p = ⌊VA/B⌋。偏移 d = VA mod B。':p.mode==='both'?'检查段长，段表基址指向该段页表起点，再按页号查帧。':'先检查段号、有效位、偏移与权限，再加段基址。'
  const staged=accesses.map((token,i)=>{
    const match=token.match(/^(?:([rwxRWX])[:@]?)?([^:]+)(?::([^:]+))?$/)
    check(match,'第 '+(i+1)+' 个地址格式错误')
    const op=(match[1]?.toUpperCase()??p.op) as Right
    const first=integer(match[2],0,2**48-1,'第 '+(i+1)+' 个地址')
    let offset=first
    let segment=0
    if(p.mode==='mips'){
      check(first<65536&&!match[3],'MIPS 演示地址应为 16 位单一整数')
      segment=Math.floor(first/16384)
      offset=first%16384
    } else if(segmented) {
      check(!!match[3],'分段输入形如 0:430 1:10，冒号前是段号')
      segment=first
      offset=integer(match[3],0,2**48-1,'第 '+(i+1)+' 个段内偏移')
    } else check(!match[3],'分页请输入单一虚拟地址')
    const seg=segmented?segmentAddress(segments,segment,offset,op):undefined
    const tableStart=p.mode==='both'?(seg?.row?.base??0):0
    const virtualPage=Math.floor(offset/pageBytes)
    const index=tableStart+virtualPage
    const page=paged&&!seg?.error?pageAddress(pages.slice(tableStart),offset,pageBytes,op,frameCount):undefined
    const error=seg?.error||page?.error||''
    const pa=error?null:paged?page!.pa:seg!.pa
    return {op,token,segment,offset,seg,page,error,pa,index,virtualPage,tableStart}
  })
  const tablePanels=(current=-1)=>{
    const r=staged[current]
    const panels:Panel[]=[]
    if(segmented)panels.push(table('段表 · STBR '+hex(stbr)+' · STLR '+segments.length,['段','表项地址',paged?'首个页表项':'Base','长度','权限','有效'],
      segments.map((entry,i)=>{
        const patch=(changes:Partial<TableEntry>)=>({segments:segments.map((e,j)=>entryText(i===j?{...e,...changes}:e,false)).join(' ')})
        return [cell(i,'',r?.segment===i?'gold':'dim'),hex(stbr+i*8),entry.base,entry.length,cell(entry.rights,undefined,'blue','切换可写权限',patch({rights:entry.rights.includes('W')?entry.rights.replace('W',''):entry.rights+'W'})),cell(Number(entry.present),undefined,entry.present?'blue':'red','切换有效位',patch({present:!entry.present}))]
      }),'段表项按 8 B 教学布局排列。点权限或有效位即可修改。'))
    if(paged)panels.push(table('页表 · PTBR '+hex(ptbr),['表项','物理地址','帧号','权限','P'],
      pages.map((entry,i)=>{
        const patch=(changes:Partial<TableEntry>)=>({pages:pages.map((e,j)=>entryText(i===j?{...e,...changes}:e,true)).join(' '),invalidated:String(i)})
        return [cell(i,undefined,r?.index===i?'gold':'dim'),hex(ptbr+i*4),cell(hex(entry.base),String(entry.base),r?.index===i?'gold':'purple'),cell(entry.rights,undefined,'blue','切换可写位',patch({rights:entry.rights.includes('W')?entry.rights.replace('W',''):entry.rights+'W'})),cell(Number(entry.present),undefined,entry.present?'blue':'red','切换驻留位',patch({present:!entry.present}))]
      }),'每项按 4 B 计算。'+(p.invalidated?'已使原表项 '+p.invalidated+' 的旧 TLB 映射失效。':'拖动下方帧号可改映射。')))
    return panels
  }
  const globalAudience=p.shared==='yes'?'P、Q 共用同一段表中的代码映射。保护检查对两者分别执行。':'单进程。'
  const hint=paged?numeric('若页长不变，当前 PA 至少需要几位？',physicalBits,'物理帧编号位数加页内偏移位数。','⌈log₂('+frameCount+')⌉ + '+pageBits+' = '+physicalBits+'。'):
    numeric('按每项 8 B 的布局，这张段表共占多少 B？',segments.length*8,'段表字节数等于 STLR × 单项字节数。',segments.length+' × 8 = '+segments.length*8+' B。')
  const qAt=(i:number)=>staged[i]?nextAddressQuestion(staged[i].pa,staged[i].error,format):hint
  const qForNext=(i:number)=>{
    const question=qAt(i)
    return staged[i]?{...question,prompt:staged[i].op+' '+staged[i].token.replace(/^[rwx][:@]?/i,'')+' · '+question.prompt}:question
  }
  frames.push({tick:0,title:'等待地址请求',reason:format,rule:format,question:qForNext(0),
    metrics:[metric('VA',paged?virtualBits:p.mode==='mips'?16:'段:偏移',paged||p.mode==='mips'?'位':''),metric('PA',paged?physicalBits:'–','位'),metric('页内偏移',paged?pageBits:'–','位')],
    panels:[queue('输入流',accesses.map((a,i)=>jump(a,i+1,staged[i].op,'blue')),globalAudience),...tablePanels()]})
  for(const [i,s] of staged.entries()){
    const {op,token,segment,offset,seg,page,error,pa,index,virtualPage}=s
    const road=[cell(token,op+' · '+(p.shared==='yes'?i%2?'Q':'P':'P'),'blue')]
    if(seg) {
      road.push(cell('STLR',segment+' < '+segments.length,seg.row?'purple':'red'))
      if(seg.row) road.push(cell(hex(stbr+segment*8),'长度 '+seg.row.length,seg.error?'red':'purple'))
    }
    if(page){
      road.push(cell('p = '+virtualPage,'d = '+hex(page.offset),'gold'))
      if(page.row) road.push(cell(hex(ptbr+index*4),'f = '+page.row.base,page.error?'red':'purple'))
    }
    road.push(cell(pa===null?'切断':hex(pa,4),error||String(pa)+' B',pa===null?'red':'blue'))
    const reason=error?error+'，没有物理访存。':page?
      page.row.base+' × '+pageBytes+' + '+page.offset+' = '+pa+'，低 '+pageBits+' 位不变。':
      seg!.row.base+' + '+offset+' = '+pa+'。'
    const panels:Panel[]=[flow('地址检查路径',road,format)]
    if(page)panels.push(queue('地址位条 · 竖线位于低 '+pageBits+' 位之前',[
      cell(bits(virtualPage,Math.max(1,virtualBits-pageBits)),'VPN','purple'),cell(bits(page.offset,pageBits),'页内偏移','gold'),
      cell(pa===null?'–':bits(page.row.base,Math.max(1,physicalBits-pageBits)),'PFN','blue'),cell(pa===null?'–':bits(page.offset,pageBits),'原样保留','gold'),
    ],'⌊'+offset+' ÷ '+pageBytes+'⌋ = '+page.page+'，余 '+page.offset+'。'))
    panels.push(...tablePanels(i))
    const transfers=[]
    if(page){
      const count=seg?.row?Math.ceil(seg.row.length/pageBytes):pages.length
      const mapped=pages.slice(s.tableStart,s.tableStart+count)
      if(mapped.length&&error!=='帧号越界'){
        const occupied=mapped.filter(e=>e.present).map(e=>e.base)
        const compact=frameCount>32||occupied.some(n=>n>=frameCount)||new Set(occupied).size!==occupied.length
        const resident=seq(compact?1:frameCount).map(()=>'-')
        mapped.forEach((e,j)=>{
          if(e.present&&(!compact||j===virtualPage))resident[compact?0:e.base]=String(j)
        })
        const denied=(bit:Right)=>mapped.flatMap((e,j)=>e.rights.includes(bit)&&(!seg?.row||seg.row.rights.includes(bit))?[]:[j]).join(' ')
        const regionBytes=Math.min(seg?.row?.length??Infinity,mapped.length*pageBytes)
        const remapped=Number(p.invalidated)-s.tableStart
        const params={
          pageBytes:String(pageBytes),regionBytes:String(regionBytes),operation:op,
          pc:op==='X'?String(offset):'0',source:op==='R'?String(offset):'0',destination:op==='W'?String(offset):'0',
          frames:String(resident.length),resident:resident.join(' '),anonymous:'',cache:'',
          noRead:denied('R'),protectedPages:denied('W'),noExecute:denied('X'),
          noTlb:p.invalidated&&remapped>=0&&remapped<mapped.length?String(remapped):'',
        }
        const note=(seg?'以该段起点为虚拟地址零点。':'')+'仅执行本次'+op+' 访问，沿用页长、范围和权限。'+
          (compact?'帧数过多、越界或有共享映射，只在单独一帧中重建目标页的驻留状态。':'保留每个物理帧上的映射，初始快表缓存未被撤销的驻留项。')
        transfers.push(transfer('OS-09.1',compact?'单帧重放当前访问':'按当前页表访问',params,note,'访问与页表',0))
        if(!error)transfers.push(transfer('OS-09.1','撤销本页再访问',{
          ...params,resident:resident.map(v=>v===String(virtualPage)?'-':v).join(' '),
        },note+' 单独撤销 P'+virtualPage+'，模拟从后备存储调入。','缺页对照',0))
      }
      const references=staged.filter(r=>!r.error||r.error==='合法页未驻留').map(r=>(r.op==='W'?'W':'R')+r.offset).join(' ')
      if(references)transfers.push(transfer('OS-09.2','将地址流送至置换器',{input:'address',pageBytes:String(pageBytes),references},'只传入通过保护检查的虚拟地址。X 视为读取。'+(seg?'段页式仅使用段内偏移，按同一空间演示。':''),'访问流'))
    }
    frames.push({tick:i+1,title:error?'访问终止':token+' → '+hex(pa!,4),label:token,reason,rule:format,question:qForNext(i+1),
      metrics:[metric('物理字节',pa??'–','B',reason),metric('偏移',page?.offset??offset,'B'),
        paged?metric('VA',virtualBits,'位'):metric('STLR',segments.length,'段'),paged?metric('PA',physicalBits,'位'):metric('段号',segment)],
      panels,events:[evt(error||'访存',{'输入':['–',token],'结果':['待检查',error||String(pa)]},{actor:p.shared==='yes'&&i%2?'Q':'P',phase:error?'eval':'commit'})],
      tone:error?'red':'blue',data:s,tags:error?[error]:[op],effects:error||String(pa),
      transfers,
    })
  }
  return {frames,data,notes:[globalAudience,'段页式的段表基址按本例总页表中的首项下标解释。段表 8 B、页表项 4 B 是示意布局。']}
}

function TableBoard(b:BoardProps) {
  const {table,frameCount,paged}=b.run.data as TranslationData
  const [moving,setMoving]=useState(0)
  const [error,setError]=useState('')
  const shift=(to:number,idx=moving)=>{
    if(!Number.isSafeInteger(to)||to<0||to>=frameCount){setError('目标物理帧不在范围内。');return}
    if(table.some((r,j)=>j!==idx&&r.present&&r.base===to)){setError('该帧已在使用，拖至空闲帧。共享映射可直接改页表。');return}
    b.patch({pages:table.map((r,j)=>entryText(j===idx?{...r,base:to,present:true}:r,true)).join(' '),invalidated:String(idx)})
    setError('')
  }
  return <div className="om-hybrid">
    {paged&&<div className="om-board om-strip">
      <div className="om-action-line">
        <span>选择页表项</span>
        {table.slice(0,16).map((r,i)=><button key={i} aria-pressed={i===moving} draggable onDragStart={e=>{e.dataTransfer.setData('text/plain',String(i));setMoving(i)}} onClick={()=>setMoving(i)}>P{i} → {r.present?hex(r.base):'–'}</button>)}
      </div>
      <div className="om-action-line"><span>点选或拖到空帧</span>
        {seq(Math.min(24,frameCount)).map(i=><button key={i} aria-label={'移至帧 '+i} aria-pressed={table.some(r=>r.present&&r.base===i)} onClick={()=>shift(i)}
          onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const j=Number(e.dataTransfer.getData('text/plain'));if(Number.isInteger(j)&&j>=0&&j<table.length)shift(i,j)}}>{i}</button>)}
      </div>
      {frameCount>24&&<p>演示前 24 帧，其余位置可在参数中直接写入帧号。</p>}
      {error&&<p className="om-warning">{error}</p>}
    </div>}
    <Panels {...b}/>
  </div>
}

export const tableLab=laboratory({
  id:'OS-08.3',unit:'次',model:'分段、分页和段页式的权限检查',cursor:1,manualCursor:0,
  source:'08-PPTX 7–12，08-PDF 32–33',test:'src/osmem/memory.test.ts',
  topics:['段表 STBR/STLR 与权限','MIPS 高位选段','页号与偏移位','移动物理帧与失效','段页式共享'],
  goal:'从表中验证偏移位未变，找到第一次越界。',keywords:'地址翻译 PTBR STBR STLR 分段 保护位 MIPS',
  defaults:{mode:'page',pages:'7 9 0xA 5',segments:'219:600 2300:14 90:100 1327:580 1952:96',accesses:'0x0AFE 0x1ADD',pageBytes:'2048',frames:'16',op:'R',stbr:'0x800',ptbr:'0x2000',shared:'no',invalidated:''},
  assumptions:['单独切换地址解释时同步载入该模式的示例访问流与段表。编辑完整输入可直接给出自定义映射。'],
  quickPatch:(p,fields)=>{
    if(!fields.mode||fields.mode===p.mode||fields.accesses!==undefined&&fields.accesses!==p.accesses)return fields
    const samples:Record<string,Params>={
      page:{accesses:'0x0AFE 0x1ADD'},
      segment:{segments:'219:600 2300:14 90:100 1327:580 1952:96',accesses:'0:430 1:10 2:500 3:400 4:112'},
      mips:{segments:'0x4000:2048:RX 0x4800:2048:RW',accesses:'X0x0240 R0x4050 W0x0240'},
      both:{segments:'0:2048:RX 1:4096:RW 0:2048:RX',accesses:'X0:20 R2:20 W2:20'},
    }
    return {...fields,...samples[fields.mode],...(fields.segments!==undefined&&fields.segments!==p.segments?{segments:fields.segments}:{}),invalidated:''}
  },
  fields:[
    field('mode','地址解释',[['page','分页'],['segment','分段'],['mips','16 位 MIPS'],['both','段页式']]),
    field('accesses','访问流',undefined,{multiline:true,hint:'分页填 VA，分段填 段号:偏移，可前缀 W 或 X'}),
    field('op','默认操作',['R','W','X']),
    field('pages','页表 · 帧号[:权限]',undefined,{when:p=>['page','both'].includes(p.mode),hint:'例如 7:RX !9:RW，! 表示未驻留'}),
    field('segments','段表 · 基址:长度[:权限]',undefined,{when:p=>p.mode!=='page',multiline:true}),
    field('pageBytes','页长 / B',undefined,{when:p=>['page','both'].includes(p.mode)}),
    advanced('frames','物理帧数'),advanced('stbr','STBR'),advanced('ptbr','PTBR'),toggle('shared','双进程共享'),
  ],
  presets:[
    {name:'8 KiB · 按低 11 位切分',params:{}},
    {name:'第 9–11 页 · 页号边界',params:{pages:'2 3 1 6',pageBytes:'1024',accesses:'1011 2148 4000 5012'},cursor:4},
    {name:'8 页、32 帧',params:{pages:'2 3 1 6 0 5 8 7',pageBytes:'1024',frames:'32',accesses:'1011 8191'}},
    {name:'五组段表',params:{mode:'segment',accesses:'0:430 1:10 2:500 3:400 4:112'},cursor:3},
    {name:'MIPS · 共用代码',params:{mode:'mips',segments:'0x4000:2048:RX 0x4800:2048:RW',accesses:'X0x0240 R0x4050 W0x0240',shared:'yes'},cursor:2},
    {name:'段页式 · 同一代码段',params:{mode:'both',segments:'0:2048:RX 1:4096:RW 0:2048:RX',accesses:'X0:20 R2:20 W2:20',shared:'yes'},cursor:3},
    {name:'权限反例 · 只读页',params:{pages:'7:RX 9:R',accesses:'W0x0AFE'}},
  ],Board:TableBoard,solve:solveTable,
})

function tlbScenario(p:Params) {
  const requests=split(p.stream).map(raw=>{
    const [asid,vpn,op='R',...rest]=raw.split(':')
    check(asid&&vpn&&/^[RWX]$/.test(op)&&!rest.length,'TLB 访问用 ASID:页号:操作，例如 A:3:W')
    return {asid,vpn:integer(vpn,0,2**48-1,'VPN'),op:op as Right}
  })
  check(requests.length<=128,'TLB 最多回放 128 条地址')
  const mappings:Mapping[]=split(p.mappings).map(raw=>{
    const [asid,vpn,frame,rights='RWX',...rest]=raw.split(':')
    check(asid&&vpn&&frame&&/^[RWX-]+$/.test(rights)&&!rest.length,'映射用 ASID:VPN:帧号:权限，! 表未驻留')
    return {asid,vpn:integer(vpn,0,2**48-1,'VPN'),frame:integer(frame.replace(/^!/,''),0,2**48-1,'帧号'),rights,present:!frame.startsWith('!'),global:asid==='*'}
  })
  check(mappings.length<=256,'最多 256 条映射')
  const cache=runTlb(requests,mappings,integer(p.capacity,0,64,'TLB 容量'),p.asid==='yes')
  const L=integer(p.L,1,32,'查表层数')
  const epsilon=real(p.epsilon,0,1e9,'TLB 查询时延')
  const m=real(p.memory,0.000001,1e9,'访存时间')
  const h=real(p.rate,0,100,'假设命中率')/100
  const target=real(p.target,0,1e12,'目标时延')
  const frames:Frame[]=seq(requests.length+1).map(i=>{
    const r=cache.steps[i-1],upcoming=cache.steps[i]
    const measured=i?(r.hits/i):0
    const selected=p.measured==='yes'?measured:h
    const t=tlbTime(epsilon,m,L,selected,target)
    const threshold=t.required!>1?'不可达':t.required!<=0?'任意':decimal(t.required!*100,6)+'%'
    const formula='EAT = '+epsilon+' + '+m+' + (1 − '+decimal(selected,6)+') × '+L+' × '+m+' = '+decimal(t.eat,6)+' ns。'
    const result=r?r.result:'等待请求'
    const panels=[
      flow('串行查询 · 无缺页计时假设',[
        cell('ε',epsilon+' ns','blue'),cell('命中',t.hit+' ns','purple'),cell('未命中',t.miss+' ns','gold'),cell('EAT',decimal(t.eat)+' ns','blue')
      ],formula+' 目标 ≤ '+target+' ns 要求命中率 '+(t.required!>0&&t.required!<=1?'≥ ':'')+threshold+'。'),
      queue('TLB · 最久未用 → 最近使用',r?.tlb.length?r.tlb.map(e=>cell(e.asid+':'+e.vpn,'帧 '+e.frame+' '+e.rights,e.vpn===r.vpn?'gold':'blue')):['空'],
        r?.flushed.length?'换进程时清除 '+r.flushed.length+' 个非全局项。':'ASID '+(p.asid==='yes'?'开启':'关闭')+'，TLB 命中仍要检查访问权限。'),
      table('地址映射',['ASID','VPN','PFN','权限','P'],mappings.map(e=>[e.asid,e.vpn,e.frame,e.rights,Number(e.present)])),
    ]
    const q=upcoming?choice('访问 '+upcoming.asid+':'+upcoming.vpn+' '+upcoming.op+'，TLB 是否命中？',upcoming.hit?'命中':'未命中',['命中','未命中'],'查 (ASID, VPN)。关 ASID 后切换地址空间要刷除非全局项。',upcoming.result+'，TLB '+(upcoming.hit?'命中':'未命中')+'。'):
      numeric('关闭快表，无缺页时共需多少 ns？',t.without,'查 L 次页表再访问 1 次数据。','('+L+'+1) × '+m+' = '+t.without+' ns。')
    return {
      tick:i,title:result,label:r?r.asid+':'+r.vpn:'初态',reason:r?(r.hit?'TLB 命中。':'TLB 未命中，查页表。')+result+'。':formula,rule:formula,question:q,panels,
      metrics:[metric('预计 EAT',decimal(t.eat,6),'ns',formula),metric('命中',r?.hits??0,'次'),metric('未命中',r?.misses??0,'次'),metric('缺页',r?.faults??0,'次')],
      data:r,signature:JSON.stringify([r,t]),events:r?[evt(r.hit?'TLB 命中':'TLB 未命中',{'访问结果':['待查',r.result],'TLB 排列':[cache.steps[i-2]?.tlb.map(t=>t.vpn).join(' ')??'空',r.tlb.map(t=>t.vpn).join(' ')]},{actor:r.asid})]:undefined,
    }
  })
  return {frames,notes:['EAT 采用串行无缺页假设，实测模式只把当前轨迹命中率代入公式，设备缺页时间另在 09.4 处理。','08-PPTX 23 页不等号按代入复核为 h ≥ 95%。']}
}

function solveStructure(p:Params) {
  if(p.view==='tlb')return tlbScenario(p)
  const va=integer(p.vaBits,2,64,'VA 位数')
  const pa=integer(p.paBits,2,64,'PA 位数')
  const pageBytes=power(p.pageBytes)
  const entry=power(p.entry,256,'表项字节')
  const addresses=split(p.addresses).map(v=>exact(v))
  const coverage=integer(p.coverage,0,100,'覆盖率')
  const sparse=sparsePages(va,pa,pageBytes,entry,addresses,coverage)
  const {layout,offsetBits,frameBits,walks,flat,tablePages,tableBytes,byLevel}=sparse
  const rule='每表可容 '+pageBytes/entry+' 项，页内偏移 '+offsetBits+' 位，物理帧号 '+frameBits+' 位。'
  const total='按 '+(coverage?'连续低地址 '+coverage+'% 覆盖':'实际地址的不同前缀')+'计表页，'+byLevel.join(' + ')+' = '+tablePages+' 页。'
  const metrics=[metric('表页',String(tablePages),'页',total),metric('表页空间',String(tableBytes),'B'),metric('平铺表',String(flat),'B'),metric('PFN',frameBits,'位')]
  if(p.view==='profile'){
    const profiles:Record<string,string[]>={
      'IA-32':[p.selector==='GDT'?'GDT 全局描述符':'LDT 局部描述符','段基址 + 偏移','32 位线性地址','页目录','页表','物理帧'],
      PAE:['32 位线性地址','PDPT','页目录','页表','扩展物理地址 36 位'],
      'x86-64':['48 位虚拟地址','PML4','PDPT','PD','PT','4 KiB 帧'],
      ARM:[p.selector==='GDT'?'指令 TLB':'数据 TLB','共享 TLB','页表遍历','物理帧'],
      Linux:['PGD',...(p.collapse==='yes'?[]:['P4D']),'PUD','PMD','PTE','物理帧'],
    }
    const path=profiles[p.arch]
    return {frames:path.map((v,i)=>({tick:i,title:v,label:v,reason:'示例路径第 '+(i+1)+' 步。'+(p.arch==='x86-64'?'此处是 x86-64，不能与 IA-64 混用。':'仅表示教学配置。'),rule:'沿当前配置查找地址。',panels:[
      flow('体系结构 · '+p.arch,path.slice(0,i+1).map((label,k)=>jump(label,k,undefined,i===k?'gold':'blue'))),
      queue('切换剖面',Object.keys(profiles).map(arch=>cell(arch,'',arch===p.arch?'purple':'dim',undefined,{arch}))),
    ],metrics:[metric('当前层',i+1),metric('已走路径',v)],question:choice('接下来到哪里？',path[i+1]??'完成',[...path,'完成'],'按所选示例的层级访问。',path.join(' → '))}))}
  }
  if(p.view==='hash'||p.view==='inverted'){
    const buckets=integer(p.buckets,1,64,'哈希桶数')
    const page=BigInt(pageBytes)
    const vpns=[...new Set(addresses.map(x=>x/page))]
    const rows=vpns.map((vpn,i)=>({vpn,i,bucket:Number(vpn%BigInt(buckets)),resident:BigInt(i)<sparse.physicalFrames}))
    const keys=rows.filter(k=>k.resident)
    const shortage=rows.length-keys.length
    const available='PA '+pa+' 位、页长 '+pageBytes+' B，共 '+sparse.physicalFrames+' 帧。按输入顺序分配不同 VPN。'+(shortage?'另有 '+shortage+' 页缺少物理帧，未建立映射。':'')
    const key=exact(p.lookup)
    check(key>=0n&&key<1n<<BigInt(va),'待查地址超限')
    const wanted=key/page
    const chain=p.view==='hash'?keys.filter(r=>r.bucket===Number(wanted%BigInt(buckets))):keys
    const index=chain.findIndex(r=>r.vpn===wanted)
    const exhausted=index<0&&vpns.includes(wanted)
    const result=exhausted?'帧不足 · 未映射':index<0?'未映射':'找到帧 '+chain[index].i
    const n=index<0?chain.length:index+1
    const frames:Frame[]=seq(n+1).map(i=>{
      const r=chain[i-1]
      return {tick:i,title:i===n?result:'核对 VPN '+wanted,reason:(p.view==='hash'?'先以 VPN mod '+buckets+' 取桶，再比较完整 VPN。':'每个物理帧对应一个表项，此例使用单一 ASID。')+available,rule:'先确认已分配合法帧，再比较完整的 VPN。',question:choice('这次能找到映射吗？',index<0?'未映射':'可以',['未映射','可以'],'只有驻留的 VPN 才有映射。',exhausted?available:index<0?'整条链均不匹配。':'命中帧 '+chain[index].i+'。'),
        metrics:[metric('目标 VPN',String(wanted)),metric('已比较',i,'项'),metric('哈希桶',String(wanted%BigInt(buckets))),metric('物理帧总数',String(sparse.physicalFrames))],
        panels:[table('帧归属',['帧号','ASID','VPN','桶'],rows.map(k=>[k.resident?k.i:'不足','A',cell(String(k.vpn),undefined,!k.resident?'red':k===r?'gold':'blue'),k.resident?k.bucket:'—']),available),queue('已比较',chain.slice(0,i).map(v=>cell(String(v.vpn),'F'+v.i,v===r?'gold':'purple')))],
      }
    })
    return {frames}
  }
  const frames:Frame[]=[]
  const tables=new Set(walks.flatMap(walk=>walk.map(row=>row.prefix)))
  const pfnByVpn=new Map<bigint,bigint>()
  const pfns=addresses.map(x=>{
    const vpn=x/BigInt(pageBytes)
    if(!pfnByVpn.has(vpn))pfnByVpn.set(vpn,BigInt(tables.size+1+pfnByVpn.size))
    return pfnByVpn.get(vpn)!
  })
  check(BigInt(tables.size)<sparse.physicalFrames,'已展开的表页超出物理地址范围。请增大 PA 位数或减少离散映射。')
  frames.push({tick:0,title:'稀疏树 · '+layout,label:'总览',reason:total,rule,metrics,
    question:numeric('一张表页能放下几项？',pageBytes/entry,'完整表项数取页长除以表项大小。',rule)})
  for(const [i,walk] of walks.entries())for(const [l,row] of walk.entries()){
    const x=addresses[i]
    const offset=x%BigInt(pageBytes)
    const last=l===walk.length-1
    const mappedPage=pfns[i]
    const enough=mappedPage<sparse.physicalFrames
    const target=last?enough?'PFN '+mappedPage:'帧不足':hex(walk[l+1].table)
    const title='L'+(l+1)+' · 表项 '+hex(row.pte)
    const question=last?numeric('PA 的页内偏移是多少 B？',offset,'物理帧改变，低位保持。',String(offset)+' B。'):
      numeric('下一级应选哪个索引？',walk[l+1].index,'按地址分段，提取下一段 '+walk[l+1].width+' 位。',hex(x)+' 的第 '+(l+2)+' 段索引是 '+walk[l+1].index+'。')
    frames.push({tick:frames.length,title,label:'L'+(l+1),reason:hex(row.table)+' + '+row.index+' × '+entry+' = '+hex(row.pte)+'，指向 '+target+'。',rule,metrics,question,
      events:[evt('查页表项',{'物理地址':[hex(row.table),hex(row.pte)],'目标':['待查',target]},{actor:'MMU',causes:l?['OS-08.4/'+(frames.length-1)+'/0']:[]})]})
  }
  return {frames,data:{model:sparse,addresses,pfns,entry,pageBytes,pa} satisfies TreeData,
    notes:['目录页只按已映射前缀展开，覆盖率使用整页向上取整的连续低区公式。','表页从物理帧 1 依次分配，数据帧紧随其后，不计入页表开销。快表计时题独立选择查表层数。']}
}

export const structureLab=laboratory({
  id:'OS-08.4',model:'稀疏多级页表、TLB 与串行 EAT',unit:'步',cursor:0,
  topics:['48 位多级页表','稀疏与全覆盖开销','ASID、全局项及权限','EAT 目标命中率','哈希、反置表和体系结构'],
  source:'08-PDF 26–75，08-PPTX 16–23，09-PPT 124',test:'src/osmem/memory.test.ts',
  goal:'区分快表未命中和缺页，复算 h 应满足的不等号。',keywords:'TLB 快表 ASID EAT 页表 IA-32 PAE x86-64 ARM 哈希',
  defaults:{view:'tree',vaBits:'48',paBits:'32',pageBytes:'4096',entry:'8',addresses:'0 0xFFFFFFFFFFFF',coverage:'0',
    L:'1',epsilon:'20',memory:'100',rate:'85',target:'120',stream:'A:1:R A:1:W B:1:R A:1:R A:2:R A:3:R',mappings:'A:1:7:R B:1:2:RW A:2:!9:RW *:3:4:RX',
    capacity:'4',asid:'yes',measured:'no',buckets:'4',lookup:'0',arch:'x86-64',selector:'GDT',collapse:'yes'},
  fields:[
    field('view','视图',[['tree','多级页表'],['tlb','快表与 EAT'],['hash','哈希'],['inverted','反置表'],['profile','平台剖面']]),
    field('addresses','映射地址',undefined,{multiline:true,when:p=>['tree','hash','inverted'].includes(p.view)}),
    ...[['vaBits','VA 位数'],['paBits','PA 位数'],['pageBytes','页长 / B'],['entry','表项 / B'],['coverage','覆盖率 %（0 取稀疏输入）']].map(([key,label])=>field(key,label,undefined,{when:p=>p.view==='tree'||key!=='coverage'&&['hash','inverted'].includes(p.view)})),
    field('lookup','查询 VA',undefined,{when:p=>['hash','inverted'].includes(p.view)}),field('buckets','桶数',undefined,{when:p=>p.view==='hash'}),
    ...[['L','查表层数 L'],['epsilon','快表 ε / ns'],['memory','访存 m / ns'],['rate','命中率 h / %'],['target','目标 EAT / ns'],['capacity','TLB 项数'],['stream','输入 ASID:VPN:操作'],['mappings','ASID:VPN:帧:权限']].map(([key,label])=>field(key,label,undefined,{when:p=>p.view==='tlb',multiline:['stream','mappings'].includes(key)})),
    toggle('asid','启用 ASID',p=>p.view==='tlb'),toggle('measured','使用轨迹命中率',p=>p.view==='tlb'),
    field('arch','体系结构',['IA-32','PAE','x86-64','ARM','Linux'],{when:p=>p.view==='profile'}),
    field('selector','选择器或指令类型',[['GDT','GDT / 指令'],['LDT','LDT / 数据']],{when:p=>p.view==='profile'}),
    toggle('collapse','折叠 P4D',p=>p.view==='profile'),
  ],
  presets:[
    {name:'48 位 · 最低和最高页',params:{}},{name:'同一末级页表',params:{addresses:'0 4096'}},
    {name:'32 位 · 10 + 10 + 12',params:{vaBits:'32',entry:'4',addresses:'0 0xFFFFFFFF'}},
    {name:'全覆盖上层开销',params:{coverage:'100'}},
    {name:'一级快表 · 85%',params:{view:'tlb'}},{name:'一级快表 · 98%',params:{view:'tlb',epsilon:'10',rate:'98'}},
    {name:'第 23 页 · 两级 94% 反例',params:{view:'tlb',L:'2',epsilon:'10',rate:'94'}},
    {name:'第 124 页 · 0.6 μs',params:{view:'tlb',epsilon:'0',memory:'600',rate:'75',target:'750'}},
    {name:'关闭 ASID 后切换',params:{view:'tlb',asid:'no'},cursor:3},
    {name:'哈希碰撞',params:{view:'hash',addresses:'0 16384 32768',lookup:'32768'},cursor:3},
    {name:'反置页表',params:{view:'inverted'}},{name:'反置表 · 物理帧不足',params:{view:'inverted',vaBits:'16',paBits:'13',addresses:'0 4096 8192 12288',lookup:'12288'},cursor:2},{name:'平台对照',params:{view:'profile'}},
  ],Board:PageTree,solve:solveStructure,
})
