/** One concrete example from the default model. Use {答} for the displayed answer,
 * {原答} for the raw answer or {m0}, {m1}, … for a metric's value (without unit).
 * Tokens apply to text, including diagram labels. Solutions never read this file. */
export type Concept = {
  topic:string        // 主题名，约 3–10 字，如“页面置换”
  question:string     // 直白的问题，尽量 18 字以内
  setup:string        // 先说清眼前的小例子。约 23–44 字。
  action:string       // 唯一动词按钮，2–10 字，如“访问第 4 页”
  result:string       // 操作后的醒目结论，尽量 18 字以内
  why:string          // 用这个例子讲清原因或规则。约 25–55 字。
  diagram:Diagram
}
export type Block = [label:string,before:string,after?:string] // “?” 会在变化后替换；label 最多 7 字，值最多约 9 字
export type Diagram =
 // 两至四个节点，从左到右，节点间可标注动作（最多 5 个字）。变化项在第二步点亮。
 | {kind:'flow'; nodes:Block[]; links?:string[]}
 // 一行 2–10 个小格，格中最多 5 个字符。hot 为第二步要标出的下标（从 0 算），可指定第一步 from。
 | {kind:'cells'; label:string; before:string[]; after:string[]; hot:number[]; from?:number[]; labels?:string[]; caption?:string; then?:string}
 // 2–4 个横条，以共同的 0 为起点，单位独立标注。变更的行提供 after（before=0 时代表尚未出现）。
 | {kind:'bars'; unit:string; rows:[label:string,before:number,after?:number][]; hot?:number}
 // 两项或三项加上运算符，再显示结果，等号自动提供。各输入和输出均为 [说明,值]。运算符比项数少一。
 | {kind:'math'; terms:[label:string,value:string][]; ops:string[]; answer:[label:string,value:string]}
 // 两个竖排的横向轨道。每个轨道 2–4 个节点，适合展示并发、两种选择、处理路径等。
 | {kind:'lanes'; rows:[label:string,nodes:Block[]][]}
 // 3–5 个节点围成一环，适合指针、竞争与循环。饰以顺时针的箭头。
 | {kind:'ring'; nodes:Block[]}
