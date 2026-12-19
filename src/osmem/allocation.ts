import {check, integer, seq} from './numeric'

export const backends = ['contiguous','extent','FAT','link','indexed'] as const
export type Backend = typeof backends[number]
export const backendTitles: Record<Backend,string> = {
  contiguous:'连续', extent:'区段', FAT:'FAT', link:'块内链', indexed:'单级索引',
}
export type Volume = {
  owners:string[]
  blockBytes:number
  pointerBytes:number
  files:Record<string,FileEntry>
}
export interface FileEntry {
  type:Backend
  blocks:number[]
  index?:number
  length:number
}
export interface Allocation {
  volume:Volume
  success:boolean
  reason:string
  touched:number[]
  moved:number
}
export function createVolume(total=16, blockBytes=4096, pointerBytes=4, occupied:number[]=[]): Volume {
  integer(total,1,256,'盘块总数')
  integer(blockBytes,1,1<<24,'块大小')
  integer(pointerBytes,1,16,'指针字节')
  const owners=seq(total).map(()=>'')
  for(const i of occupied) {
    integer(i,0,total-1,'占用块')
    check(!owners[i], '占用列表重复了块 '+i)
    owners[i]='旧'
  }
  return {owners,blockBytes,pointerBytes,files:{}}
}
const clone = (v:Volume):Volume => ({...v,owners:[...v.owners],files:{...v.files}})
const fail = (volume:Volume,reason:string):Allocation => ({volume,success:false,reason,touched:[],moved:0})
export function runs(blocks:number[]) {
  const extents:{base:number,length:number}[] = []
  for (const block of blocks) {
    const last=extents.at(-1)
    if (last && block===last.base+last.length) last.length++
    else extents.push({base:block,length:1})
  }
  return extents
}
export function freeSpace(volume:Volume) {
  const blocks=volume.owners.flatMap((owner,i)=> owner ? []:[i])
  const extents=runs(blocks)
  return {blocks,count:blocks.length,extents,largest:Math.max(0,...extents.map(e=>e.length)),bits:volume.owners.map(o=>o?'0':'1').join('')}
}
export function requirement(volume:Volume,length:number,type:Backend) {
  const {blockBytes,pointerBytes}=volume
  integer(length,0,Number.MAX_SAFE_INTEGER,'文件长度')
  check(backends.includes(type),'未知文件分配方式')
  const bytesPerBlock=blockBytes-(type==='link'?pointerBytes:0)
  const data=bytesPerBlock>0? Number((BigInt(length)+BigInt(bytesPerBlock)-1n)/BigInt(bytesPerBlock)):0
  const meta=type==='indexed' && length>0?1:0
  const waste=bytesPerBlock>0?(bytesPerBlock-length%bytesPerBlock)%bytesPerBlock:0
  const limit=(1n<<BigInt(pointerBytes*8))-1n
  const error= bytesPerBlock<=0 ? '块内指针没有给数据留下空间' :
    (type==='link'||type==='FAT'||type==='indexed') && BigInt(volume.owners.length)>limit ?
    '指针过短，须保留一个 EOF 码并能表示全部盘块' :
    type==='indexed' && data>Math.floor(blockBytes/pointerBytes) ? '一个索引块装不下所有数据块号' : ''
  return {bytesPerBlock,data,meta,waste,total:data+meta,error}
}

function chosenBlocks(v: Volume,type:Backend,count:number) {
  const {blocks,extents}=freeSpace(v)
  if(type!=='contiguous' || count===0) return blocks.slice(0,count)
  const extent=extents.find(e=>e.length>=count)
  return extent ? seq(count).map(i=>extent.base+i) : []
}

export function allocate(volume:Volume,name:string,length:number,type:Backend,selected?:number[]):Allocation {
  check(/^[A-Z][0-9]{0,3}$/.test(name),'模拟文件名应为大写字母加可选数字')
  if(volume.files[name]) return fail(volume,'该文件已存在')
  const {total,error}=requirement(volume,length,type)
  if(error) return fail(volume,error)
  const space=freeSpace(volume)
  if(total>space.count) return fail(volume,'需 '+total+' 块，仅有 '+space.count+' 块空闲，原卷保持不变')
  if(type==='contiguous' && total>space.largest) return fail(volume,'外部碎片，最长空洞 '+space.largest+' 块，放不下 '+total+' 块，未占用新块')
  const chosen=selected?[...selected]:chosenBlocks(volume,type,total)
  if(chosen.length!==total) return fail(volume,'需要恰好选择 '+total+' 块')
  const seen=new Set<number>()
  for (const block of chosen) {
    if(!space.blocks.includes(block)) return fail(volume,'块 '+block+' 不在空闲表中')
    if(seen.has(block)) return fail(volume,'重复选择块 '+block)
    seen.add(block)
  }
  if(type==='contiguous'&&runs(chosen).length>1) return fail(volume,'连续分配要求物理块号逐一递增')
  const next=clone(volume)
  const index=type==='indexed'&&chosen.length ? chosen[0]:undefined
  next.files[name]={length,type,blocks:index===undefined?chosen:chosen.slice(1),index}
  for(const i of chosen) next.owners[i]=name+(i===index?'*':'')
  return {volume:next,success:true,touched:chosen,moved:0,reason: name+' 占用 '+chosen.length+' 块'+(index===undefined?'':'，块 '+index+' 只存索引')}
}

export function removeFile(volume:Volume,name:string):Allocation {
  const file=volume.files[name]
  if(!file) return fail(volume,'找不到文件 '+name)
  const next=clone(volume)
  const touched=[...file.blocks]
  if(file.index!==undefined) touched.unshift(file.index)
  for(const i of touched) next.owners[i]=''
  delete next.files[name]
  return {volume:next,success:true,touched,moved:0,reason:'释放 '+name+' 的 '+touched.length+' 块'+(file.index!==undefined?'，含索引块':'')}
}

/** Stable compaction updates every block number held in the directory. */
export function compact(volume:Volume):Allocation {
  const next=clone(volume)
  const dest=new Map<number,number>()
  const touched:number[]=[]
  next.owners.fill('')
  for (const [i,owner] of volume.owners.entries()) {
    if(!owner) continue
    const d=dest.size
    dest.set(i,d)
    next.owners[d]=owner
    if(i!==d) touched.push(d)
  }
  for(const [name,file] of Object.entries(volume.files)){
    const blocks=file.blocks.map(i=>dest.get(i)!)
    next.files[name]={...file,blocks,index:file.index===undefined?undefined:dest.get(file.index)}
  }
  return {volume:next,success:true,touched,moved:touched.length,reason:'按盘号紧缩并更新位置，共搬移 '+touched.length+' 块'}
}

export function appendFile(volume:Volume,name:string,bytes:number,strategy:'move'|'extent'|'reject'):Allocation {
  const old=volume.files[name]
  if(!old) return fail(volume,'不能追加到不存在的文件')
  integer(bytes,0,1<<30,'追加长度')
  const length=old.length+bytes
  const {total,error}=requirement(volume,length,old.type)
  if(error) return fail(volume,error)
  const oldBlocks=old.index===undefined?[...old.blocks]:[old.index,...old.blocks]
  const extra=total-oldBlocks.length
  const free=freeSpace(volume)
  if(extra>free.count) return fail(volume,'追加失败，空闲不足，旧文件未变')
  const released=removeFile(volume,name).volume
  if(old.type==='contiguous'&&oldBlocks.length>0) {
    const contiguous=seq(extra).map(i=>oldBlocks.at(-1)!+1+i)
    if(contiguous.every(i=>free.blocks.includes(i))) return allocate(released,name,length,old.type,[...oldBlocks,...contiguous])
    if(strategy==='reject') return fail(volume,'尾部已被占用，不能原地扩展')
    if(strategy==='move') {
      const attempt=allocate(released,name,length,old.type)
      if(!attempt.success) return fail(volume,'没有可容纳整个文件的连续空洞，保留旧文件')
      const moved=oldBlocks.filter((i,j)=>attempt.touched[j]!==i).length
      return {...attempt,moved,reason:'迁至新连续区间，另搬移 '+moved+' 个旧块'}
    }
  }
  if(!oldBlocks.length) {
    const attempt=allocate(released,name,length,old.type)
    return attempt.success?attempt:fail(volume,attempt.reason)
  }
  const type=old.type==='contiguous'?'extent':old.type
  return allocate(released,name,length,type,[...oldBlocks,...free.blocks.slice(0,extra)])
}

export type BlockRead = {
  error:string
  q:number
  offset:number
  path:number[]
  dataReads:number
  indexReads:number
  tableLookups:number
  target:number|null
}
export function readBlock(volume:Volume,name:string,x:number,cache=false,fault:'none'|'break'|'cycle'='none'):BlockRead {
  const file=volume.files[name]
  integer(x,0,Number.MAX_SAFE_INTEGER,'读取偏移')
  const out:BlockRead={q:0,offset:0,path:[],dataReads:0,indexReads:0,tableLookups:0,target:null,error:''}
  if(!file || x>=file.length) return {...out,error:file?'EOF':'文件不存在'}
  const {bytesPerBlock}=requirement(volume,file.length,file.type)
  out.q=Math.floor(x/bytesPerBlock)
  out.offset=x%bytesPerBlock+(file.type==='link'?volume.pointerBytes:0)
  if(file.type==='indexed') {
    out.indexReads=cache?0:1
    out.tableLookups=1
    out.path.push(file.index!)
  }
  let target:number
  if(file.type==='FAT'||file.type==='link') {
    const links=new Map(file.blocks.map((b,j)=>[b,file.blocks[j+1]]))
    if(fault!=='none') links.set(file.blocks[0],fault==='cycle'?file.blocks[0]:-1)
    target=file.blocks[0]
    const seen=new Set<number>()
    while(out.path.length<out.q) {
      seen.add(target)
      out.path.push(target)
      if(file.type==='link') out.dataReads++
      else {
        out.tableLookups++
        if(!cache) out.indexReads++
      }
      target=links.get(target) ?? -1
      if(target<0) return {...out,error:'断链，偏移前提前结束'}
      if(seen.has(target)) return {...out,error:'检测到环，块 '+target+' 已访问'}
    }
  } else if (file.type==='contiguous') target=file.blocks[0]+out.q
  else target=file.blocks[out.q]
  out.path.push(target)
  out.dataReads++
  return {...out,target}
}

export function fragmentVolume(blockBytes=4096,pointerBytes=4) {
  let volume=createVolume(16,blockBytes,pointerBytes)
  const steps:{label:string,action:Allocation}[]=[]
  for (const [i,count] of [4,3,3,3,3].entries()) {
    const name=String.fromCharCode(65+i)
    const action=allocate(volume,name,count*blockBytes,'contiguous')
    steps.push({label:'创建 '+name,action})
    volume=action.volume
  }
  for (const name of ['A','C','E']) {
    const action=removeFile(volume,name)
    steps.push({label:'删除 '+name,action})
    volume=action.volume
  }
  return {steps,volume}
}
