import type { ComponentType } from 'react'

/** 所有可编辑输入均为原文。解析、单位、范围由实验负责，非法输入 throw Error(中文定位)。 */
export type Params = Record<string, string>
export type Tone = 'blue'|'purple'|'gold'|'green'|'red'|'dim'|'striped'|'off'
export interface Field {
  key:string; label:string; options?: (string|[string,string])[] // 值 或 [值,显示]
  multiline?: boolean; advanced?: boolean; hint?:string; placeholder?:string
  when?:(p:Params)=>boolean
}
export interface Preset { name:string; params:Params; cursor?:number; kind?:string; note?:string }
export interface Transfer { probe?:string; target:string; label:string; params:Params; note:string; type?:string; cursor?:number }
export interface Change { path:string; before:string; after:string; causes?:string[] }
export interface TraceEvent {
  id:string; kind:string; phase?:'eval'|'sample'|'commit'; actor?:string; requestId?:string; causes?:string[]
  changes?:Change[]; rule?:string; reason?:string; eligible?:string[]; tick?:number
}
export interface Metric {label:string; value:string|number; unit?:string; formula?:string; focus?:string; tone?:Tone}
export interface Cell {
  id?:string; text:string|number; sub?:string; detail?:string; tone?:Tone
  patch?:Params; seek?:number; answer?:string; span?:number
}
export type Item = string|number|Cell
export interface Panel {
  title?:string; kind:'grid'|'bits'|'table'|'flow'|'math'|'memory'|'queue'|'tree'|'wave'
  headers?:string[]; rows?:Item[][]; cells?:Item[]; columns?:number; note?:string
}
export interface Question {
  prompt:string; answer:string; unit?:string; options?:(string|[string,string])[]; hints?:string[]; explanation?:string
  check?:(answer:string)=>boolean|string // true 或 false 或首错说明
  afterCorrect?:(answer:string)=>Params|undefined
}
export interface Frame {
  tick:number; title:string; reason:string; label?:string; tone?:Tone
  rule?:string; metrics?:Metric[]; panels?:Panel[]; events?:TraceEvent[]; question?:Question
  /** 由题目显式给出的输入与采样前状态。空数组表示已有专用手算图，不从结果推断已知量。 */
  givens?:Panel[]
  data?:unknown; signature?:string; effects?:string; tags?:string[]; transfers?:Transfer[]
}
export interface Segment { start:number; end:number; label:string; tone?:Tone; detail?:string; focus?:string
  /** 以结算帧编号限制手算可见性。用于先经过一个区间、再判断终点事件的题目。 */
  discloseAt?:number
}
export interface Lane { name:string; segments:Segment[] }
export interface Run {
  frames:Frame[]; lanes?:Lane[]; continuous?:boolean // 默认离散，段区间按帧下标 [0,1) 对应第 1 帧；连续则以 tick 为横轴
  unit?:string; preferredCursor?:number; summary?:Metric[]; transfers?:Transfer[]; notes?:string[]; data?:unknown
}
export interface BoardProps {
  lab:Lab; params:Params; run:Run; frame:Frame; cursor:number; focus:string; manual:boolean; trial?:boolean; hintLevel?:number
  patch:(params:Params,cursor?:number)=>void; seek:(cursor:number)=>void; select:(id:string)=>void
  answer:(value:string)=>void; transfer:(t:Transfer)=>void; revealed:boolean; attempt?:string
  record?:(value:string,ok:boolean,message:string,patch?:Params,cursor?:number)=>void
  written?:Record<number,{value:string;ok:boolean}>
  compare?:Run
}
export interface Lab {
  id:string; title?:string; subtitle?:string; unit:string; defaults:Params; fields:Field[]
  quickPatch?:(p:Params,edited:Params)=>Params
  solve:(p:Params)=>Run; cursor?:number; focus?:string; presets?:Preset[]
  Board?:ComponentType<BoardProps>; keywords?:string; model:string; topics:string[]; limitations?:string[]
  goal?:string; prerequisites?:string[]; probes?:string[]; source?:string; assumptions?:string[]
  test?:string; manualCursor?:number
}
