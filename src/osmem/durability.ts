import {check,integer,seq,split} from './numeric'

export interface FreeStep {
  operation:string;id?:number;success:boolean;note:string
  free:number[];runs:[number,number][];groups:number[][]
  words:number[];skip:number;bits:string
}
export function freeSpace(n:number,occupied:number[],script:string,groupSize=4) {
  integer(n,1,256,'块数');integer(groupSize,2,16,'组长')
  occupied.forEach(v=>integer(v,0,n-1,'已用块'))
  check(new Set(occupied).size===occupied.length,'重复标记已用块')
  const used=new Set(occupied)
  const steps:FreeStep[]=[]
  function push(operation:string,success:boolean,note:string,id?:number){
    const free=seq(n).filter(i=>!used.has(i))
    const runs:[number,number][]=[]
    for(const i of free) {
      const last=runs.at(-1)
      if(last&&last[0]+last[1]===i)last[1]++
      else runs.push([i,1])
    }
    const groups=seq(Math.ceil(free.length/groupSize)).map(j=>free.slice(j*groupSize,(j+1)*groupSize))
    const words=seq(Math.ceil(n/8)).map(()=>0)
    for(const i of free)words[i>>3]|=1<<(i&7)
    let skip=0
    while(skip<words.length&&!words[skip])skip++
    const bits=seq(n).map(i=>used.has(i)?'0':'1').join('')
    steps.push({operation,free,runs,groups,words,skip,id,success,note,bits})
  }
  push('初态',true,'1 表示空闲。位号按块号从小到大，每 8 位组成一个教学字。')
  const commands=split(script)
  check(commands.length<=96,'最多 96 条空间操作')
  for(const command of commands){
    const prior=steps.at(-1)!
    if(command==='+'||command==='A') {
      if(prior.skip===prior.words.length)push('分配',false,'所有字均为 0，没有空闲块。')
      else {
        const word=prior.words[prior.skip]
        const bit=31-Math.clz32(word&-word)
        const id=prior.skip*8+bit
        used.add(id)
        push('分配 '+id,true,'跳过 '+prior.skip+' 个全零字，在字内找到第 '+bit+' 位，分配块 '+id+'。',id)
      }
    } else {
      check(/^[-+]\d+$/.test(command),'用 + 取首空块、+n 指定占用、-n 释放')
      const id=integer(command.slice(1),0,n-1,'块号')
      const claim=command.startsWith('+')
      const action=(claim?'占用 ':'释放 ')+id
      if(used.has(id)===claim)push(action,false,claim?'块已被占用。':'重复释放，空闲结构保持。',id)
      else {
        if(claim)used.add(id)
        else used.delete(id)
        push(action,true,claim?'位 1 → 0，更新空闲链与连续区。':'位 0 → 1，尝试与前后空闲区合并。',id)
      }
    }
  }
  return steps
}
export function bitmapCapacity(volume:number,block:number){
  integer(volume,1,2**50,'卷字节数');integer(block,1,1<<24,'块大小')
  const blocks=Math.floor(volume/block)
  return {blocks,bits:blocks,bytes:Math.ceil(blocks/8),tail:volume-blocks*block}
}

export type CacheType='double'|'unified'|'direct'
export interface CachedBlock {id:number;version:number;dirty:boolean;preview:boolean}
export interface CacheState {
  action:string;kind:string;note:string;block?:number
  page:CachedBlock[];buffer:CachedBlock[];pending:[number,number][];stable:[number,number][]
  hit:number;pageHits:number;bufferHits:number;misses:number;reads:number;prefetched:number;useful:number
  writes:number;writeback:number;metaDirty:boolean;metaSync:number;lost:number;error:boolean
}
/** Whole-block overwrite. Device writes enter a volatile queue; S waits for durable completion. */
export function fileCache(input:string,policy:CacheType,limit=3,ahead=false,release=false,aligned=true) {
  integer(limit,1,32,'缓存页数')
  const controls=split(input.toUpperCase())
  check(controls.length<=160,'最多 160 个缓存操作')
  const page=new Map<number,CachedBlock>(),buffer=new Map<number,CachedBlock>()
  const stable=new Map<number,number>(),pending=new Map<number,number>()
  const double=policy==='double',direct=policy==='direct'
  let pageHits=0,bufferHits=0,misses=0,reads=0,prefetched=0,useful=0,writes=0,writeback=0,metaDirty=false,metaSync=0,lost=0
  let lastRead:number|undefined
  const steps:CacheState[]=[]
  function push(action:string,kind:string,note:string,block?:number,error=false) {
    steps.push({action,kind,note,block,error,
      page:Array.from(page.values(),v=>({...v})),buffer:Array.from(buffer.values(),v=>({...v})),
      pending:[...pending],stable:[...stable],hit:pageHits+bufferHits,pageHits,bufferHits,misses,reads,prefetched,useful,writes,writeback,metaDirty,metaSync,lost})
  }
  function flush(v:CachedBlock) {
    if(!v.dirty)return
    writeback++
    pending.set(v.id,v.version);v.dirty=false
  }
  const version=(id:number)=>pending.get(id)??stable.get(id)??0
  function put(cache:Map<number,CachedBlock>,value:CachedBlock) {
    if(cache.has(value.id))cache.delete(value.id)
    if(cache.size===limit){
      const oldest=cache.values().next().value!
      if(cache===page)flush(oldest)
      cache.delete(oldest.id)
    }
    cache.set(value.id,{...value})
  }
  push('初态','就绪','每个块初始版本为 0。读缓存采用 LRU，全块写可直接覆盖，无须先读。')
  for(const action of controls){
    if(action==='S'||action==='FSYNC'){
      for(const v of page.values())flush(v)
      for(const [id,v] of pending)stable.set(id,v)
      pending.clear()
      if(metaDirty){metaSync++;metaDirty=false}
      push(action,'fsync','等待相关数据与必要元数据稳定，控制器易失队列已清空。')
      continue
    }
    if(action==='C'){
      const dirty=new Set(pending.keys())
      for(const v of page.values())if(v.dirty)dirty.add(v.id)
      lost+=dirty.size;metaDirty=false
      pending.clear();page.clear();buffer.clear();lastRead=undefined
      push(action,'断电','清空缓存与控制器队列，丢失 '+dirty.size+' 个块的最新修改。',undefined,dirty.size>0)
      continue
    }
    check(/^[RW]?\d+$/.test(action),'用 Rn、Wn、S 或 C 表示读、写、同步或断电')
    const write=action[0]==='W'
    const id=integer(action.replace(/^[RW]/,''),0,2**32-2,'块号')
    if(direct&&!aligned){push(action,'对齐错误','直接 I/O 的地址、文件起点和长度都需按扇区对齐，未下发设备请求。',id,true);continue}
    if(write){
      writes++;metaDirty=true
      const v:CachedBlock={id,version:writes,dirty:true,preview:false}
      if(direct)pending.set(id,writes)
      else {
        put(page,v)
        if(double)buffer.delete(id)
      }
      push(action,'写返回','版本 '+writes+' 已进入'+(direct?'设备易失队列。':'脏页。')+' 写成功不等于持久化。',id)
      lastRead=undefined
      continue
    }
    if(direct){
      reads++;misses++
      push(action,'直接读','绕过数据页缓存，设备返回版本 '+version(id)+'。',id)
      continue
    }
    const top=page.get(id),lower=buffer.get(id)
    let kind=''
    const value=top??lower??{id,dirty:false,preview:false,version:version(id)}
    if(top){pageHits++;kind='页缓存命中'}
    else if(lower){bufferHits++;kind='块缓存命中'}
    else {misses++;reads++;kind='需求读盘'}
    if(value.preview)useful++
    // A prefetched block is counted once even when the two cache layers keep separate LRU entries.
    if(lower)lower.preview=false
    value.preview=false
    if(double&&!top)put(buffer,value)
    put(page,value)
    let note='返回块 '+id+' 的版本 '+value.version+'。'
    if(release&&!value.dirty) {
      page.delete(id);buffer.delete(id)
      note+=' 读后释放干净副本。'
    }
    if(ahead&&(lastRead===undefined||lastRead+1===id)&&!page.has(id+1)&&!buffer.has(id+1)){
      const next={id:id+1,version:version(id+1),dirty:false,preview:true}
      if(double)put(buffer,next)
      put(page,next);prefetched++
      note+=' 额外预取块 '+(id+1)+'。'
    }
    lastRead=id
    push(action,kind,note,id)
  }
  return steps
}

export function fsck(blocks:number,reserved:number,used:number[],free:number[]) {
  integer(blocks,1,256,'块数');integer(reserved,0,blocks,'保留块数')
  const count=(values:number[])=>{
    const result=seq(blocks).map(()=>0)
    for(const id of values)result[integer(id,reserved,blocks-1,'数据块')]++
    return result
  }
  const references=count(used),available=count(free)
  return seq(blocks).slice(reserved).map(id=>{
    const refs=references[id],vacant=available[id]
    const issues:string[]=[]
    if(refs>1)issues.push('重复占用')
    if(vacant>1)issues.push('空闲表重复')
    if(refs&&vacant)issues.push('既用又闲')
    if(!refs&&!vacant)issues.push('泄漏')
    return {id,refs,vacant,issues}
  })
}
export interface Journal {
  inode:boolean;directory:boolean;record:boolean;committed:boolean
}
export const replay=(s:Journal):Journal=>s.record&&s.committed?{...s,inode:true,directory:true}:{...s}
export function createFile(log:boolean,crash:number,first:'inode'|'directory'='inode',deleted=false,backup=false){
  integer(crash,0,4,'断电前已持久化步数')
  let state:Journal={inode:false,directory:false,record:false,committed:false}
  let archived=false
  const steps:(Journal&{kind:string,note:string,status:string,archived:boolean})[]=[]
  const push=(kind:string,note:string)=>{
    const status=state.inode&&state.directory?'一致 · 已创建':state.inode?'孤儿 inode':state.directory?'无效引用':'一致 · 无文件'
    steps.push({...state,kind,note,status,archived})
  }
  push('初态','创建文件，目标是让目录项和 inode 同时可见。')
  for(let i=1;i<=Math.min(crash,log?4:2);i++){
    if(log) {
      if(i===1){state.record=true;push('持久化日志','写入 inode 与目录项的新值，不改原位。')}
      if(i===2){state.committed=true;push('持久化提交','事务已提交。即使尚未回写原位也能从日志恢复。')}
      if(i===3){state=replay(state);push('回写原位','按日志中指定的新值覆盖 inode 和目录项。')}
      if(i===4){state.record=false;state.committed=false;push('回收日志','已确认原位持久化，可释放记录。')}
    } else {
      const key=i===1?first:first==='inode'?'directory':'inode'
      state[key]=true
      push(key==='inode'?'写 inode':'写目录项','直接持久化原位元数据。')
    }
  }
  push('断电','此处只留下已持久化的对象。')
  if(log) {
    const applied=state.committed&&state.record
    state=replay(state)
    push('第一次重放',applied?'提交记录完整，按新值覆盖原位。':'无已提交事务，忽略不完整的日志。')
    state=replay(state)
    push('再次重放','重复设置同一目标值，结果保持幂等。')
    state.record=false;state.committed=false
    push('清理日志','回收已处理的记录。')
  } else if(state.inode!==state.directory)push('fsck 报告',state.inode?'原位只有 inode，没有可达目录项。':'目录项指向不存在的 inode。')
  if(deleted&&state.inode&&state.directory){
    if(backup){archived=true;push('独立备份','保存另一份已确认的文件内容。')}
    state.inode=false;state.directory=false
    push('误删','完整删除事务已经落盘。此时结构一致，重做日志不保留旧内容。')
    if(backup){state.inode=true;state.directory=true;push('从备份恢复','重新写入文件并创建对应的目录项。')}
    else push('无可恢复内容','没有独立副本，fsck 不能找回正常删除的内容。')
  }
  return steps
}
