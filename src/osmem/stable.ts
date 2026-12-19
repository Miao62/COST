import {check,integer,seq,split} from './numeric'

export interface Replica {valid:boolean;version:number;value:number;checksum:number}
const checkByte=(value:number,version:number)=>(value+version*17)&255
export const verified=(r:Replica)=>r.valid&&checkByte(r.value,r.version)===r.checksum
const copy=(value:number,version:number,valid=true):Replica=>({value,version,valid,checksum:checkByte(value,version)})
export function bestReplica(a:Replica,b:Replica) {
  const choices=[a,b].filter(verified)
  if(!choices.length)return null
  if(choices.length===2&&a.version===b.version&&a.value!==b.value)return null
  return choices.sort((x,y)=>y.version-x.version)[0]
}
export function stableWrite(target:number,crash:number,flipA=false,flipB=false) {
  integer(target,0,255,'写入值');integer(crash,0,4,'断电阶段')
  let a=copy(17,1),b=copy(17,1)
  const steps:{kind:string,note:string,a:Replica,b:Replica,selected?:number,failed:boolean}[]=[]
  const emit=(kind:string,note:string,selected?:number,failed=false)=>steps.push({kind,note,a:{...a},b:{...b},selected,failed})
  emit('初态','A 和 B 均有可验证的 v1。')
  for(let n=1;n<=crash;n++){
    const name=n<=2?'A':'B'
    const valid=n%2===0
    const changed=copy(target,2,valid)
    if(n<=2)a=changed
    else b=changed
    emit(name+(valid?' 确认有效':' 写入中'),valid?'内容和校验值已持久化，再置有效标记。':'先清有效标记，尚未确认本次写完整。')
  }
  if(flipA)a.value^=1
  if(flipB)b.value^=1
  emit('断电后校验','逐副本同时检查有效标记与重算校验值。故障注入在此时翻转选定副本最低位。')
  const best=bestReplica(a,b)
  if(!best)emit('恢复失败','两个副本均无法确认完整，不能猜测正确内容。',undefined,true)
  else {
    const name=best===a?'A':'B'
    emit('选用 '+name,'选择可验证副本中的最高版本 v'+best.version+'。',best.version)
    a={...best};b={...best}
    emit('副本同步','以验证通过的副本恢复另一边，完成后再确认一致。',best.version)
  }
  return steps
}

/** An educational parent checksum chain. Redundancy is independent of the check values. */
export function poolTrace(total:number,first:number,usedA:number,usedB:number,block:number,mirror:boolean,damageMirror=false,deleted=false,backup=false){
  integer(total,2,256,'存储池块数');integer(first,1,total-1,'文件系统 A 配额')
  integer(usedA,1,first,'A 用量');integer(usedB,1,total-first,'B 用量')
  integer(block,0,usedA+usedB-1,'文件块索引')
  const fs=block<usedA?'A':'B'
  const values=seq(usedA+usedB).map(j=>(j*13+42)&255)
  const checks=values.map((v,j)=>checkByte(v,j))
  const parent=fs==='A'?checks.slice(0,usedA):checks.slice(usedA)
  const expected=checks[block]
  const root=parent.reduce((v,n)=>(v+n)&255,0)
  let primary:number|null=values[block],secondary:number|null=mirror?primary:null
  let verifiedParent=false,failed=false,archived=false
  const trace:{kind:string,note:string,primary:number|null,secondary:number|null,verifiedParent:boolean,expected:number,root:number,failed:boolean,archived:boolean,fs:string}[]=[]
  const emit=(kind:string,note:string)=>trace.push({kind,note,primary,secondary,verifiedParent,expected,root,failed,archived,fs})
  emit('分配存储池','A 与 B 共享存储池，总额 '+total+' 块，剩余 '+(total-usedA-usedB)+' 块。')
  if(backup){archived=true;emit('独立归档','把当前数据保存到存储池之外。')}
  if(deleted){
    primary=secondary=null
    emit('误删','删除命令经正常写路径同步到所有在线副本，镜像中也不再有该块。')
    if(backup){
      primary=values[block];secondary=mirror?primary:null
      emit('从备份恢复','重新写入独立副本中的内容。')
    } else {
      failed=true
      emit('无法撤销删除','校验值只能用于检查，镜像不能找回已经同步的删除。')
    }
  } else {
    primary^=1
    if(damageMirror&&secondary!==null)secondary^=1
    emit('翻转数据位','更改块 '+block+' 的最低位，保留父指针中的旧校验值。')
    verifiedParent=parent.reduce((v,n)=>(v+n)&255,0)===root
    emit('检查父节点','沿已信任根指针向下，先确认文件系统 '+fs+' 的父节点校验。')
    if(verifiedParent&&checkByte(primary,block)!==expected){
      emit('发现不一致','重算值 '+checkByte(primary,block)+'，期望 '+expected+'。继续检查冗余。')
      if(secondary!==null&&checkByte(secondary,block)===expected){
        primary=secondary
        emit('镜像修复','第二份数据匹配父指针中的校验，以该内容修复主块。')
      } else {
        failed=true
        emit('无法在线修复',secondary===null?'没有冗余副本。':'另一副本校验也失败。')
      }
    }
  }
  return trace
}

export type SwapKind='file'|'raw'
export function swapTrace(script:string,capacity:number) {
  integer(capacity,1,32,'交换槽数')
  const slots:Record<SwapKind,(number|null)[]>={file:seq(capacity).map(()=>null),raw:seq(capacity).map(()=>null)}
  const steps:{action:string;note:string;error:boolean;file:(number|null)[];raw:(number|null)[];slot?:number;page?:number;area?:SwapKind}[]=[]
  const emit=(action:string,note:string,error=false,page?:number,area?:SwapKind,slot?:number)=>steps.push({action,note,error,file:[...slots.file],raw:[...slots.raw],slot,page,area})
  emit('初态','交换文件和裸分区各有 '+capacity+' 个页槽，按首个空槽分配。')
  const commands=split(script)
  check(commands.length<=128,'交换操作最多 128 次')
  for(const command of commands){
    const m=/^([FR-])(\d+)$/i.exec(command)
    check(m,'F3 换出到文件，R3 换出到分区，-3 换入释放')
    const page=integer(m[2],0,2**48-1,'虚页号')
    const existing=slots.file.includes(page)?'file':slots.raw.includes(page)?'raw':null
    if(m[1]==='-'){
      if(!existing)emit(command,'该页不在交换区，保持原样。',true,page)
      else {
        const pos=slots[existing].indexOf(page)
        slots[existing][pos]=null
        emit(command,'页 '+page+' 换入，释放槽 '+pos+'。',false,page,existing,pos)
      }
    } else {
      const area=m[1].toUpperCase()==='F'?'file':'raw'
      const pos=slots[area].indexOf(null)
      if(existing)emit(command,'该页已在交换区中，不能重复分配。',true,page)
      else if(pos<0)emit(command,'目标交换区已满，未修改映射。',true,page)
      else {
        slots[area][pos]=page
        emit(command,(area==='file'?'文件偏移由文件系统继续映射。':'裸分区按分区内偏移定位。')+' 槽 '+pos+' 保留给虚页 '+page+'。',false,page,area,pos)
      }
    }
  }
  return steps
}

export function archiveTrace(type:'tape'|'worm',script:string) {
  const commands=split(script)
  check(commands.length<=128,'归档操作最多 128 次')
  const written=new Set([0,1,2])
  let position=0,distance=0
  const states:{action:string,position:number,distance:number,written:number[],error:boolean,note:string}[]=[]
  const emit=(action:string,note:string,error=false)=>states.push({action,note,error,position,distance,written:[...written].sort((a,b)=>a-b)})
  emit('初态','预置记录 0、1、2。R 读取，W 写入。')
  for(const action of commands) {
    const m=/^([RW])(\d+)$/i.exec(action)
    check(m,'用 Rn、Wn 表示读写指定记录')
    const id=integer(m[2],0,255,'归档记录')
    const write=m[1].toUpperCase()==='W'
    if(!write&&!written.has(id)){emit(action,'目标记录尚未写入。',true);continue}
    if(type==='worm') {
      if(write&&written.has(id)){emit(action,'WORM 已有记录不可覆盖。',true);continue}
      if(write)written.add(id)
      position=id
      emit(action,write?'写一次后只允许读取。':'允许多次读取。')
    } else {
      if(write&&id>written.size){emit(action,'磁带不能跳过未写记录。',true);continue}
      const move=Math.abs(position-id)
      distance+=move+1
      if(write) {
        for(const j of written)if(j>=id)written.delete(j)
        written.add(id)
      }
      position=id+1
      emit(action,'顺带移动 '+move+' 条后传输 1 条。'+(write?'本例写入后形成新带尾，后续旧记录失效。':'读后停在下一条。'))
    }
  }
  return states
}
export function remap(sectors:number,spares:number,bad:number[]) {
  integer(sectors,1,1<<20,'数据扇区');integer(spares,0,1<<16,'备用扇区')
  check(bad.length<=64,'最多 64 个坏扇区')
  const map=new Map<number,number>()
  return bad.map(id=>{
    integer(id,0,sectors-1,'坏扇区')
    const existing=map.has(id)
    if(!existing&&map.size<spares)map.set(id,sectors+map.size)
    return {id,existing,replacement:map.get(id),map:[...map],remaining:spares-map.size}
  })
}
