import {check,integer,seq,sum} from './numeric'

export type Backend='UNIX'|'FAT'
export function formatVolume(backend:Backend,n:number,bytes:number,inodes:number,inodeBytes:number) {
  integer(n,4,2**32,'卷块数');integer(bytes,16,65536,'块大小')
  integer(inodes,1,2**24,'inode 个数');integer(inodeBytes,1,bytes,'inode 大小')
  const fat=Math.ceil(n*4/bytes)
  const parts:{name:string,start:number,count:number,why:string}[]=[]
  let used=0
  function add(name:string,count:number,why:string) {
    parts.push({name,start:used,count,why})
    used+=count
  }
  add('引导块',1,'本模拟分区保留一个卷引导块。')
  if(backend==='UNIX') {
    add('超级块',1,'记录块大小、容量和布局参数。')
    add('空闲位图',Math.ceil(n/8/bytes),'每块 1 位，向上取整至块边界。')
    add('inode 区',Math.ceil(inodes/Math.floor(bytes/inodeBytes)),'每块容纳 '+Math.floor(bytes/inodeBytes)+' 个完整 inode。')
  } else {
    add('FAT 1',fat,'本例每项 4 B，按卷块数预留。空闲项也在此表。')
    add('FAT 2',fat,'第二份 FAT 镜像，复制相同的分配链。')
  }
  add('根目录',1,'先为根目录保留一个数据块。')
  check(used<=n,'元数据和根目录占用 '+used+' 块，超出分区容量')
  return {parts,free:n-used,used,freeBytes:(n-used)*bytes}
}
type PathNode={inode:number;block?:number;cluster:number;path:string}
export const pathEntries:PathNode[]=[
  {inode:2,block:1,cluster:2,path:'/'},
  {inode:6,block:132,cluster:17,path:'/usr'},
  {inode:26,block:406,cluster:31,path:'/usr/ast'},
  {inode:60,cluster:730,path:'/usr/ast/mbox'},
  {inode:61,cluster:840,path:'/usr/ast/mail'},
  {inode:45,cluster:220,path:'/usr/lib'},
  {inode:8,block:16,cluster:11,path:'/etc'},
  {inode:32,cluster:49,path:'/etc/config'},
]
type Stage='根'|'inode 号'|'目录块号'|'起始簇号'|'目录项'|'错误'
export interface PathStep {
  kind:Stage; component:string; path:string; value?:number; hit:boolean; request:string; note:string
}
export function walkVolume(path:string,backend:Backend,dentryHot=false,inodeHot=false) {
  check(path.startsWith('/')&&path.length<=256,'使用长度最多 256 的绝对路径')
  const parts=path.split('/').filter(Boolean)
  let node=pathEntries[0]
  const unix=backend==='UNIX'
  const steps:PathStep[]=[{kind:'根',component:'/',path:'/',hit:true,request:'挂载表',note:'从已挂载卷的根 vnode 出发，根目录驻留。'}]
  const seenDentry=new Set<string>(),seenIndex=new Set<string>()
  for(const part of parts) {
    if(node.block===undefined) {
      steps.push({kind:'错误',component:part,path:node.path,request:'ENOTDIR',hit:false,note:'普通文件下不能继续查子目录。'})
      break
    }
    const parent=node.path==='/'?'/':node.path.slice(0,node.path.lastIndexOf('/'))||'/'
    const target=part==='.'?node.path:part==='..'?parent:(node.path==='/'?'':node.path)+'/'+part
    const next=pathEntries.find(v=>v.path===target)
    const key=node.path+'/'+part
    if(!next) {
      steps.push({kind:'错误',component:part,path:target,request:'ENOENT',hit:false,note:'在 '+node.path+' 查不到名字 '+part+'，停止解析。'})
      break
    }
    const cached=dentryHot||seenDentry.has(key)
    const value=unix?next.inode:next.cluster
    steps.push({kind:unix?'inode 号':'起始簇号',component:part,path:target,value,hit:cached,request:cached?'目录项缓存':'查目录 '+node.path,note:'在 '+node.path+' 查 '+part+'，'+(unix?'目录项给出 inode 号 ':'FAT 目录项给出起始簇号 ')+value+'。'})
    seenDentry.add(key)
    if(next.block!==undefined&&unix){
      const hot=inodeHot||seenIndex.has(target)||target==='/'
      steps.push({kind:'目录块号',component:part,path:target,value:next.block,hit:hot,request:hot?'内存 inode':'读取 inode '+value,note:'解开 inode '+value+' 的目录块指针，得到盘块 '+next.block+'。'})
      seenIndex.add(target)
    }
    node=next
  }
  return {steps,node:steps.at(-1)?.kind==='错误'?undefined:node}
}

/** Balanced packed B+ tree. Leaf records and branch separators occupy distinct blocks. */
interface SearchBlock {
  id:number;keys:string[];first:string;children:number[];next?:number;bucket?:number
}
export type SearchMode='linear'|'hash'|'plus'
const group=<T>(xs:T[],capacity:number)=>{
  let offset=0
  const n=Math.ceil(xs.length/capacity)
  return seq(n).map(i=>{
    const count=Math.floor(xs.length/n)+Number(i<xs.length%n)
    const batch=xs.slice(offset,offset+count)
    offset+=count
    return batch
  })
}
function buildSearch(names:string[],mode:SearchMode,capacity:number,buckets:number){
  const blocks:SearchBlock[]=[]
  function block(keys:string[],children:number[]=[],bucket?:number) {
    const node:SearchBlock={id:blocks.length,keys,children,first:children.length?blocks[children[0]].first:keys[0]??'',bucket}
    blocks.push(node);return node
  }
  const h=(name:string)=>sum(Array.from(name,v=>v.codePointAt(0)!))%buckets
  if(mode==='hash') {
    const heads=seq(buckets).map(i=>{
      const subset=names.filter(name=>h(name)===i)
      const chunks=group(subset,capacity)
      const chain=(chunks.length?chunks:[[]]).map(keys=>block(keys,[],i))
      chain.slice(1).forEach((v,k)=>chain[k].next=v.id)
      return chain[0].id
    })
    return {blocks,head:(key:string)=>heads[h(key)],hash:h}
  }
  const leaves=group(mode==='plus'?[...names].sort():names,capacity).map(keys=>block(keys))
  leaves.slice(1).forEach((v,k)=>leaves[k].next=v.id)
  let level=leaves
  if(mode==='plus')while(level.length>1) {
    level=group(level,capacity+1).map(items=>block(items.slice(1).map(v=>v.first),items.map(v=>v.id)))
  }
  return {blocks,head:()=>level[0].id,hash:h}
}
export function searchDirectory(names:string[],key:string,mode:SearchMode,capacity=3,buckets=3,upper='') {
  check(names.length>0&&names.length<=80&&new Set(names).size===names.length,'目录需 1–80 个不同名字')
  check(names.every(n=>n.length>0&&n.length<=40)&&key.length>0,'姓名键不能为空，目录项不超过 40 字符')
  check(!upper||upper>=key,'范围上界必须不小于下界')
  integer(capacity,2,16,'每块项数');integer(buckets,1,16,'桶数')
  const {blocks,head,hash}=buildSearch(names,mode,capacity,buckets)
  const results:string[]=[]
  let comparisons=0
  const visits:{id:number;checks:string[];comparisons:number;results:string[];note:string}[]=[]
  const index=head(key)
  const range=upper.length>0
  let pos=range&&mode==='hash'?0:index
  const tree=mode==='plus'
  while(pos!==undefined&&pos<blocks.length){
    const b=blocks[pos]
    const checks:string[]=[]
    const cmp=(v:string,target:string)=>{
      comparisons++
      const d=v<target?-1:v>target?1:0
      checks.push(v+(d<0?' < ':d>0?' > ':' = ')+target)
      return d
    }
    let note=''
    if(b.children.length) {
      let i=0
      while(i<b.keys.length&&cmp(key,b.keys[i])>=0)i++
      pos=b.children[i]
      note='内部节点按右子树最小键分隔。进入块 '+pos+'。'
    } else {
      let end=false
      for (const name of b.keys) {
        const lower=cmp(name,key)
        if(!range) {
          if(!lower){results.push(name);end=true;break}
          if(tree&&lower>0){end=true;break}
        } else if(lower>=0) {
          if(cmp(name,upper)<=0)results.push(name)
          else if(tree){end=true;break}
        }
      }
      const next=range&&mode==='hash'?pos+1:b.next
      const done=end||next===undefined||next>=blocks.length
      note=done?'已结束，找到 '+results.length+' 项。':tree?'顺叶链进入块 '+next+'。':mode==='hash'&&!range?'碰撞后还需比较全名，继续检查桶链。':'检查下一块。'
      pos=done?blocks.length:next!
    }
    visits.push({id:b.id,checks,comparisons,results:[...results],note})
  }
  return {blocks,visits,comparisons,results,bucket:hash(key),index}
}

export function packedDirectory(count=254,bytes=512,full=64,short=10,inode=56){
  integer(count,1,1e8,'项目数');integer(bytes,1,1<<20,'块大小');integer(inode,1,bytes,'inode 字节')
  function layout(width:number,extra:number) {
    integer(width,1,bytes,'目录项字节')
    const perBlock=Math.floor(bytes/width)
    const blocks=Math.ceil(count/perBlock)
    const tail=count-(blocks-1)*perBlock
    const equalBlock=(blocks+1)/2+extra
    const equalFile=(perBlock*(blocks-1)*blocks/2+tail*blocks)/count+extra
    return {width,perBlock,blocks,tail,extra,equalBlock,equalFile}
  }
  return {full:layout(full,0),short:layout(short,1),inodeBlocks:Math.ceil(count/Math.floor(bytes/inode))}
}
