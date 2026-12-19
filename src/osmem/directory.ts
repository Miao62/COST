import {check,integer} from './numeric'

export type TreeKind='flat'|'two'|'tree'|'dag'|'graph'
type EntryKind='文件'|'目录'|'符号链接'|'字符设备'|'块设备'
type Node={
  id:string; volume:string; type:EntryKind; entries:Map<string,string>
  content:string
}
export interface DirectoryStep {
  command:string
  kind:string
  note:string
  error:string
  path:string[]
  selected?:string
  cwd:string
  mounted:boolean
  nodes:{id:string,type:EntryKind,nlink:number,opens:number,content:string,reachable:boolean}[]
  entries:{directory:string,name:string,id:string,hidden:boolean}[]
  descriptors:{fd:number,id:string}[]
  cycles:string[]
}
class PathProblem extends Error {}
const problem=(msg:string):never=>{throw new PathProblem(msg)}
const dirName=(name:string)=>{
  if(!name||name==='.'||name==='..'||name.length>80||name.includes('/'))return problem('文件名无效')
  return name
}

/** The only namespace this interpreter can reach is this in-memory graph. */
export function directories(script:string,kind:TreeKind='tree',cwd='/',linkLimit=12) {
  integer(linkLimit,1,64,'软链接展开上限')
  const nodes=new Map<string,Node>()
  const descriptors=new Map<number,string>()
  let counter=1
  const node=(id:string)=>nodes.get(id)??problem('节点不存在 '+id)
  function make(type:EntryKind,volume:string,parent:string,content='',name?:string,id?:string) {
    const key=id??volume+':'+counter++
    const next:Node={type,volume,id:key,entries:new Map(),content}
    nodes.set(key,next)
    if(parent&&name)node(parent).entries.set(name,key)
    return next
  }
  const root=make('目录','v1','','',undefined,'v1:0')
  const hierarchical=kind!=='flat'&&kind!=='two'
  const alt=hierarchical?make('目录','v2','','',undefined,'v2:0'):root
  const homeA=kind!=='flat'?make('目录','v1',root.id,'','p'):root
  const homeB=kind!=='flat'?make('目录','v1',root.id,'','q'):root
  const mount=hierarchical?make('目录','v1',root.id,'','mnt'):root
  if(hierarchical){
    make('文件','v1',mount.id,'旧卷文件','old')
    make('文件','v2',alt.id,'新卷文件','new')
  }
  const initial=kind==='two'?homeA:root
  const original=make('文件','v1',initial.id,'ABCDE','A')
  make('字符设备','v1',initial.id,'键盘','tty')
  make('块设备','v1',initial.id,'磁盘','disk')
  let mounted=false
  let path:string[]=[]
  let current=root
  let ancestry=[root]
  const rootId=root.id
  const skip=(n:Node)=>n.id===mount.id&&mounted?alt:n
  // An inode can be reached through several directory edges. Resolve '..'
  // on the actual route, including after relative symbolic links.
  function walk(name:string) {
    let trail=name.startsWith('/')?[root]:ancestry.slice()
    const tokens=name.split('/').filter(Boolean)
    let followed=0
    while(tokens.length){
      const here=trail.at(-1)!
      if(here.type!=='目录')return problem('ENOTDIR · 当前位置不是目录')
      const token=tokens.shift()!
      if(token==='.')continue
      if(token==='..'){
        if(trail.length>1)trail.pop()
        path.push('.. → '+trail.at(-1)!.id)
        continue
      }
      const entry=here.entries.get(token)
      if(!entry)return problem('ENOENT · 找不到 '+token)
      const next=skip(node(entry))
      path.push(token+' → '+next.id)
      if(next.type==='符号链接'){
        if(++followed>linkLimit)return problem('ELOOP · 符号链接超过展开上限')
        if(next.content.startsWith('/'))trail=[root]
        tokens.unshift(...next.content.split('/').filter(Boolean))
      } else trail.push(next)
    }
    return trail
  }
  const resolve=(name:string)=>walk(name).at(-1)!
  function recoverRoute(){
    const children=(n:Node)=>[...n.entries.values()].map(id=>skip(node(id))).filter(v=>v.type==='目录')
    if(ancestry.every((v,i)=>!i||children(ancestry[i-1]).includes(v)))return
    // A renamed or unlinked route can have a surviving alias. Locate it
    // without following cycles. Retain a detached cwd until cd moves away.
    const queue=[[root]],seen=new Set([root.id])
    for(const route of queue){
      for(const child of children(route.at(-1)!)){
        if(seen.has(child.id))continue
        seen.add(child.id)
        const next=[...route,child]
        if(child===current){ancestry=next;return}
        queue.push(next)
      }
    }
  }
  const parseParent=(raw:string)=>{
    const cut=raw.lastIndexOf('/')
    const name=dirName(raw.slice(cut+1))
    const parent=cut<0?current:resolve(raw.slice(0,cut)||'/')
    if(parent.type!=='目录')return problem('ENOTDIR · 父级不是目录')
    return {parent,name}
  }
  function target(raw:string) {
    const t=parseParent(raw)
    if(t.parent.entries.has(t.name))return problem('EEXIST · 同名冲突')
    if(kind==='two'&&t.parent===root)return problem('两级目录的根只保留用户目录，请在 /p 或 /q 下操作')
    return t
  }
  const userName=(raw:string,who:string)=>{
    if(kind==='flat')return '/'+dirName(raw)
    if(kind==='two')return '/'+who+'/'+dirName(raw)
    return raw
  }
  function linked(id:string) {
    let n=0
    for(const v of nodes.values()) for (const child of v.entries.values()) if(child===id)n++
    return n
  }
  const refs=(id:string)=>[...descriptors.values()].filter(x=>x===id).length
  const steps:DirectoryStep[]=[]
  function graph() {
    const seen=new Set<string>(),stack=new Set<string>(),cycles:string[]=[]
    function visit(id:string){
      if(stack.has(id)){cycles.push(id);return}
      if(seen.has(id))return
      seen.add(id);stack.add(id)
      for(const child of node(id).entries.values())visit(child)
      stack.delete(id)
    }
    visit(rootId);visit(alt.id)
    const reachable=new Set(seen)
    for(const id of nodes.keys())visit(id)
    return {seen:reachable,cycles}
  }
  function snapshot(command:string,op:string,note:string,error:string,selected?:string){
    recoverRoute()
    const activeRoute=new Set(ancestry.map(n=>n.id))
    let removed=true
    while(removed){
      removed=false
      for(const id of nodes.keys()) {
        if(id===rootId||id===alt.id||activeRoute.has(id)||linked(id)||refs(id)) continue
        nodes.delete(id);removed=true
      }
    }
    const {seen,cycles}=graph()
    const entries=Array.from(nodes.values()).flatMap(n=>[...n.entries.entries()].map(([name,id])=>({
      directory:n.id,name,id,hidden:n===mount?mounted:n===alt?!mounted:false
    })))
    const rows=Array.from(nodes.values(),n=>({id:n.id,type:n.type,nlink:linked(n.id),opens:refs(n.id),content:n.content,reachable:seen.has(n.id)}))
    steps.push({command,kind:op,note,error,path:[...path],cwd:current.id,mounted,selected,nodes:rows,entries,descriptors:Array.from(descriptors,([fd,id])=>({fd,id})),cycles})
  }
  try{ancestry=walk(cwd);current=ancestry.at(-1)!}catch{throw new Error('初始工作目录不存在')}
  check(current.type==='目录','工作目录必须指向目录')
  snapshot('初态','初态',(kind==='two'?'/p/A':'/A')+' 位于 '+original.id+'。当前演示卷完全在内存。','',original.id)
  const lines=script.split(/\r?\n/)
  check(lines.length<=96,'目录脚本最多 96 行')
  for(const [i,raw] of lines.entries()){
    const command=raw.trim()
    if(!command||command.startsWith('#'))continue
    const [op,...args]=command.split(/\s+/)
    const [a,b]=args
    let note='',error='',selected:string|undefined
    path=[]
    try {
      const count=(n:number)=>check(args.length===n,'第 '+(i+1)+' 行 '+op+' 需要 '+n+' 个参数')
      if(op==='open'||op==='read'||op==='cd'||op==='ls'||op==='lookup'){
        check(args.length===1||(!args.length&&op==='ls'),'第 '+(i+1)+' 行路径参数有误')
        const nextRoute=walk(a??'.')
        const entry=nextRoute.at(-1)!
        selected=entry.id
        if(op==='open') {
          if(entry.type!=='文件')problem('EISDIR · 本例只对普通文件建立描述')
          let fd=3
          while(descriptors.has(fd))fd++
          descriptors.set(fd,entry.id);note='FD '+fd+' → '+entry.id
        } else if(op==='cd'){
          if(entry.type!=='目录')problem('ENOTDIR')
          ancestry=nextRoute;current=entry;note='当前目录 '+current.id
        } else if(op==='ls'){
          if(entry.type!=='目录')problem('ENOTDIR')
          note=[...entry.entries.keys()].join(' · ')||'空目录'
        } else if(op==='lookup')note=entry.type+' '+entry.id
        else if(entry.type==='目录')problem('EISDIR · 列举目录请用 ls')
        else note='读取 '+entry.id+' 的 '+entry.content
      } else if(op==='fdread'||op==='close'){
        count(1)
        const fd=integer(a,3,999,'FD')
        const id=descriptors.get(fd)??problem('EBADF')
        selected=id
        if(op==='fdread')note='按 FD '+fd+' 仍可读取 '+node(id).content
        else {descriptors.delete(fd);note='关闭 FD '+fd+'。若 nlink 与打开引用都为 0，则可回收。'}
      } else if(op==='create'||op==='mkdir'||op==='pcreate'||op==='qcreate'){
        count(1)
        const who=op==='qcreate'?'q':'p'
        const requested=op==='pcreate'||op==='qcreate'?(kind==='flat'||kind==='two'?userName(a,who):'/'+who+'/'+a):a
        const {parent,name}=target(requested)
        if(op==='mkdir'&&(kind==='flat'||kind==='two'))problem('当前目录模型不允许增加层级')
        const entry=make(op==='mkdir'?'目录':'文件',parent.volume,parent.id,'新内容',name)
        selected=entry.id;note=name+' → '+entry.id
      } else if(op==='link'||op==='symlink'||op==='dirlink'){
        count(2)
        const {parent,name}=target(b)
        if(op==='symlink') {
          const link=make('符号链接',parent.volume,parent.id,a,name)
          selected=link.id
          note=name+' 保存路径 '+a+'，仅在访问时解析。'
        } else {
          const source=resolve(a)
          if(source.volume!==parent.volume)problem('EXDEV · 不能跨卷建立硬链接')
          if(source.type==='目录'){
            if(op!=='dirlink'||!['dag','graph'].includes(kind))problem('目录共享仅允许在 DAG 或一般图中显式使用 dirlink')
            parent.entries.set(name,source.id)
            if(kind==='dag'&&graph().cycles.length){
              parent.entries.delete(name)
              problem('拒绝会产生环的目录边')
            }
          } else parent.entries.set(name,source.id)
          selected=source.id
          note=name+' 与 '+a+' 共享 '+source.id+'。nlink='+linked(source.id)+'。'
        }
      } else if(op==='unlink'||op==='rename') {
        count(op==='unlink'?1:2)
        const {parent,name}=parseParent(a)
        const id=parent.entries.get(name)??problem('ENOENT · 名字不存在')
        const dest=op==='rename'?target(b):undefined
        if(dest&&parent.volume!==dest.parent.volume)problem('EXDEV · 改名不能跨卷')
        if(id===mount.id||id===homeA.id||id===homeB.id)problem('保留目录不可移除')
        const entry=node(id)
        if(!dest&&entry.type==='目录'&&entry.entries.size&&kind!=='graph'&&linked(id)<=1)problem('ENOTEMPTY')
        selected=id
        parent.entries.delete(name)
        if(dest) {
          dest.parent.entries.set(dest.name,id)
          if(entry.type==='目录') {
            if(kind!=='graph'&&graph().cycles.length) {
              dest.parent.entries.delete(dest.name)
              parent.entries.set(name,id)
              problem('拒绝目录环')
            }
          }
        }
        note=(dest?'改名为 '+b:'删除 '+a)+'。nlink='+linked(id)+'，打开引用='+refs(id)+'。'
      } else if(op==='mount'||op==='umount'){
        count(0)
        if(!hierarchical)problem('单级和两级命名空间不提供挂载点')
        if(mounted===(op==='mount'))problem(mounted?'EBUSY · 已挂载':'EINVAL · 尚未挂载')
        if(mounted&&(current.volume===alt.volume||[...descriptors.values()].some(id=>node(id).volume===alt.volume)))problem('EBUSY · 当前目录或打开描述仍在使用 v2')
        mounted=op==='mount';selected=mounted?alt.id:mount.id
        note=mounted?'v2 挂载至 /mnt，旧目录内容被遮蔽。':'卸载 v2，原挂载点内容重新可见。'
      } else if(op==='scan'){
        count(0)
        const g=graph()
        note='按 (卷, inode) 去重。可达 '+g.seen.size+'，不可达 '+(nodes.size-g.seen.size)+'。'+(g.cycles.length?'发现环 '+g.cycles.join(' '):'从根遍历未发现回边。')
      } else throw new Error('第 '+(i+1)+' 行未知目录命令 '+op)
    } catch(e) {
      if(!(e instanceof PathProblem))throw e
      error=e.message;note=error+'，其余映射保持。'
    }
    snapshot(command,op,note,error,selected)
  }
  return steps
}
