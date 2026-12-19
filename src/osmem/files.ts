import {check,integer,seq,sum} from './numeric'

type Process='P'|'C'
export interface OpenEntry {id:number;inode:number;offset:number;mode:'r'|'rw'|'a'}
export interface FileNode {id:number;content:string;changed:number}
export interface FileStep {
  line:number
  process:Process
  command:string
  kind:string
  note:string
  result:string
  error:string
  data:string
  fd?:number
  description?:number
  start?:number
  names:[string,number][]
  descriptors:{pid:Process,fd:number,description:number}[]
  open:(OpenEntry&{refs:number})[]
  nodes:(FileNode&{links:number,openCount:number})[]
}
export function fileActions(text:string,script:string,padTo=0) {
  check(/^[\x20-\x7e]*$/.test(text)&&text.length<=512,'本实验文件为最多 512 个可打印 ASCII 字节，UTF-8 复制可切换复制模式')
  integer(padTo,0,16384,'填充后长度')
  const byteLimit=Math.max(4096,padTo)
  text=text.padEnd(padTo,'?')
  const lines=script.split(/\r?\n/)
  check(lines.length<=128,'操作最多 128 行')
  const names=new Map([['A',60]])
  const nodes=new Map<number,FileNode>([[60,{id:60,content:text,changed:0}]])
  const table=new Map<number,OpenEntry>()
  const processes=new Map<Process,Map<number,number>>([['P',new Map()]])
  let nextInode=61,nextDescription=1
  const steps:FileStep[]=[]
  const links=(node:number)=>[...names.values()].filter(n=>n===node).length
  function snap(record:Omit<FileStep,'names'|'descriptors'|'open'|'nodes'>) {
    const descriptors=Array.from(processes.entries()).flatMap(([pid,t])=>[...t.entries()].map(([fd,description])=>({pid,fd,description})))
    for (const id of table.keys()) if(!descriptors.some(d=>d.description===id))table.delete(id)
    const open=Array.from(table.values(),e=>({...e,refs:descriptors.filter(d=>d.description===e.id).length}))
    for(const id of nodes.keys())if(!links(id)&&!open.some(e=>e.inode===id))nodes.delete(id)
    const current=Array.from(nodes.values(),n=>({...n,links:links(n.id),openCount:open.filter(e=>e.inode===n.id).length}))
    steps.push({...record,names:[...names.entries()],descriptors,open,nodes:current})
  }
  snap({line:0,command:'初态',process:'P',kind:'初态',note:'目录项 A 指向 inode 60。FD 0–2 已占用。',result:'–',error:'',data:''})
  for(const [index,line] of lines.entries()) {
    const command=line.trim()
    if(!command||command.startsWith('#'))continue
    const tokens=command.split(/\s+/)
    let process:Process='P'
    if(['P','C','A','B'].includes(tokens[0])&&tokens.length>1){
      const who=tokens.shift()!
      process=who==='A'||who==='P'?'P':'C'
    }
    const kind=tokens.shift()!.toLowerCase()
    const label='第 '+(index+1)+' 行'
    const processTable=processes.get(process)
    check(processTable,label+' 尚无子进程，请先 fork')
    let result='0',error='',note='',data=''
    let fd:number|undefined,description:number|undefined,start:number|undefined
    const reject=(code:string,why:string)=>{error=code;result='−1';note=why}
    const number=(raw:string|undefined,max=byteLimit)=>integer(raw??'',0,max,label)
    const path=(raw:string|undefined)=>{check(raw&&raw.length<=80&&!raw.includes('/'),label+' 需填单层文件名');return raw}
    const allocateFd=(entry:number)=>{
      let n=3
      while(processTable.has(n))n++
      processTable.set(n,entry);return n
    }
    if(kind==='open'){
      const mode=tokens.at(-1)
      const access=mode==='rw'||mode==='a'||mode==='r'?tokens.pop() as OpenEntry['mode']:'r'
      check(tokens.length<=1,label+' 用 open [文件名] [r|rw|a]')
      const name=path(tokens[0]??'A')
      const inode=names.get(name)
      if(inode===undefined)reject('ENOENT','名字已不存在。')
      else {
        description=nextDescription++
        table.set(description,{id:description,inode,offset:0,mode:access})
        fd=allocateFd(description)
        result=String(fd)
        note='独立打开，FD '+fd+' → O'+description+' → inode '+inode+'，初始偏移 0。'
      }
    } else if(kind==='fork'){
      check(process==='P'&&!tokens.length,label+' 此例只允许父进程 fork 一次')
      if(processes.has('C'))reject('EAGAIN','示例只提供一个子进程。')
      else {
        processes.set('C',new Map(processTable))
        result='子进程 C'
        note='子进程拷贝 FD 表，继承对同一批打开描述的引用。'
      }
    } else if(kind==='create'){
      const name=path(tokens[0])
      check(tokens.length===1,label+' 用 create 文件名')
      if(names.has(name))reject('EEXIST','同名文件已存在。')
      else {
        const id=nextInode++
        names.set(name,id);nodes.set(id,{id,content:'',changed:index+1})
        note='新建空文件 '+name+'，inode '+id+'。用 open 取得 FD。'
      }
    } else if(kind==='rename'||kind==='link'||kind==='unlink'||kind==='delete'){
      const name=path(tokens[0]),inode=names.get(name)
      const hasTarget=kind==='rename'||kind==='link'
      check(tokens.length===(hasTarget?2:1),label+' 名字参数数量不对')
      if(inode===undefined)reject('ENOENT','路径不存在。')
      else if(!hasTarget){names.delete(name);note='删除目录项，已打开的描述仍指向 inode '+inode+'。'}
      else {
        const target=path(tokens[1])
        if(names.has(target))reject('EEXIST','目标名已存在。')
        else {
          names.set(target,inode)
          if(kind==='rename')names.delete(name)
          note='目录项 '+target+' 指向原 inode '+inode+'，偏移不变。'
        }
      }
    } else if(['dup','close','read','write','append','seek','truncate'].includes(kind)){
      fd=number(tokens[0],65535)
      description=processTable.get(fd)
      const entry=description===undefined?undefined:table.get(description)
      if(!entry)reject('EBADF','当前进程没有有效 FD '+fd+'。其他描述偏移不变。')
      else {
        const node=nodes.get(entry.inode)!
        start=entry.offset
        if(kind==='dup'){
          check(tokens.length===1,label+' 用 dup FD')
          result=String(allocateFd(entry.id));note='新 FD '+result+' 与 '+fd+' 共享 O'+entry.id+' 的偏移。'
        } else if(kind==='close') {
          check(tokens.length===1,label+' 用 close FD')
          processTable.delete(fd)
          note='关闭 FD '+fd+'。只有最后一个引用消失后才释放打开描述。'
        } else if(kind==='seek'){
          check(tokens.length===2,label+' 用 seek FD 偏移')
          entry.offset=number(tokens[1])
          result=String(entry.offset)
          note='O'+entry.id+' 的偏移变为 '+result+'，内容未变。'
        } else if(kind==='read'){
          check(tokens.length===2,label+' 用 read FD 请求长度')
          const count=number(tokens[1])
          data=node.content.slice(entry.offset,entry.offset+count)
          result=String(data.length)
          entry.offset+=data.length
          note=!count?'零长度请求，偏移不变。':data.length?'返回 '+data.length+' B，O'+entry.id+' 只按实际字节前进。':'已达 EOF，返回 0，偏移不再前进。'
        } else if(entry.mode==='r') reject('EBADF','此打开描述没有写权限。')
        else if(kind==='truncate'){
          check(tokens.length===2,label+' 用 truncate FD 长度')
          const length=number(tokens[1])
          node.content=node.content.slice(0,length).padEnd(length,'\0')
          node.changed=index+1
          note='文件长度改为 '+length+'，文件身份与现有偏移保持。'
        } else {
          data=tokens.slice(1).join(' ')
          check(data.length>0&&/^[\x20-\x7e]+$/.test(data),label+' 写入需使用可打印 ASCII')
          const position=kind==='append'||entry.mode==='a'?node.content.length:entry.offset
          start=position
          if(position+data.length>byteLimit)reject('EFBIG','超过 '+byteLimit+' B 的教学文件上限。')
          else {
            node.content=node.content.slice(0,position).padEnd(position,'\0')+data+node.content.slice(position+data.length)
            node.changed=index+1
            entry.offset=position+data.length
            result=String(data.length)
            note='写入 ['+position+', '+entry.offset+')，未覆盖范围保留。'
          }
        }
      }
    } else throw new Error(label+' 未知指令 '+kind)
    snap({line:index+1,process,command,kind,note,result,error,data,fd,description,start})
  }
  return steps
}

export const namesDefault=['An Bing','An Kang','An Qing','Bao Rong','Bi Jing','Bon Long']
export type Lookup='sequential'|'direct'|'full'|'sparse'
export function recordLookup(names:string[],key:string,mode:Lookup,lengths:number[],position?:number) {
  check(names.length>0&&names.length<=128&&names.length===lengths.length,'记录与长度需一一对应，最多 128 项')
  check(names.every(v=>!!v)&&new Set(names).size===names.length,'记录名应非空且唯一')
  const records=names.map((name,i)=>({name,length:integer(lengths[i],1,1e6,'记录字节')})).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
  const indexChecks:string[]=[],checks:number[]=[]
  const addresses=records.map((_,i)=>sum(records.slice(0,i).map(r=>r.length)))
  let found=-1
  if(mode==='direct'){
    const j=integer(position??0,0,records.length-1,'记录序号')
    checks.push(j)
    if(records[j].name===key)found=j
  } else if(mode==='full'){
    let lo=0,hi=records.length-1
    while(lo<=hi){
      const mid=Math.floor((lo+hi)/2)
      const name=records[mid].name
      indexChecks.push(name)
      if(name===key){found=mid;checks.push(mid);break}
      if(name<key)lo=mid+1
      else hi=mid-1
    }
  } else {
    let start=0
    if(mode==='sparse') {
      const labels=[...new Set(records.map(r=>r.name[0]))]
      for(const prefix of labels){
        indexChecks.push(prefix)
        if(prefix===key[0])break
      }
      start=records.findIndex(r=>r.name[0]===key[0])
    }
    for(let j=start;j>=0&&j<records.length;j++){
      if(mode==='sparse'&&records[j].name[0]!==key[0])break
      checks.push(j)
      if(records[j].name===key){found=j;break}
    }
  }
  return {records,checks,indexChecks,found,addresses,offset:found>=0?addresses[found]:null}
}

export type Identity='owner'|'group'|'other'|'named'
export function permissions(mode:string) {
  check(/^[0-7]{3}$/.test(mode),'权限须为三位八进制数，例如 751')
  const groups=Array.from(mode,d=>['r','w','x'].map((r,j)=>Number(d)&(4>>j)?r:'-').join(''))
  return {groups,display:groups.join('')}
}
export function accessCheck(mode:string,id:Identity,kind:'read'|'write'|'exec'|'list'|'walk'|'create'|'unlink',parents:string[],acl='') {
  const {groups,display}=permissions(mode)
  check(/^[rwx-]*$/.test(acl),'ACL 由 r、w、x 组成')
  const part=id==='owner'?0:id==='group'?1:2
  const rights=id==='named'&&acl?acl:groups[part]
  const need={read:'r',write:'w',exec:'x',list:'r',walk:'x',create:'wx',unlink:'wx'}[kind]
  check(!!need,'不支持的权限操作')
  const search=parents.map(m=>permissions(m).groups[part].includes('x'))
  const stopped=search.indexOf(false)
  const missing=Array.from(need).filter(bit=>!rights.includes(bit))
  return {display,rights,part,need,search,stopped,missing,allowed:stopped<0&&!missing.length}
}

export function lockTrace(mandatory=true,cooperative=true) {
  const held=new Set<string>()
  const entries:{step:string,shared:string[],exclusive:string,waiting:string[],allowed:boolean}[]=[]
  let exclusive='',waiting:string[]=[]
  const record=(step:string,allowed:boolean)=>entries.push({step,shared:[...held],exclusive,waiting:[...waiting],allowed})
  for(const name of ['P','Q']){held.add(name);record(name+' 获取共享锁',true)}
  if(cooperative) {
    waiting.push('R')
    record('R 请求独占锁',false)
  } else record('R 直接写入',!mandatory)
  for(const name of ['P','Q']){
    held.delete(name)
    record(name+' 释放共享锁',true)
  }
  if(waiting.length){exclusive=waiting.shift()!;record('R 获得独占锁',true)}
  return entries
}
