import { useEffect, useRef, useState } from 'react'
import type { BoardProps } from '../../core/types'
import { bit } from './bits'

export interface Row {
  name: string; title?: string; text?: (i: number) => number | string; value?: bigint
  press?: (i: number) => void; hue?: 'gold' | 'blue' | 'purple' | 'muted'
  selected?: (i: number) => boolean; detail?: (i: number) => string
}
interface RailProps {
  width: number; rows: Row[]; active?: number; seek?: (i: number) => void; boundary?: number
  name?: string; headers?: (i: number) => string; min?: number; header?: string
}
/** 数位按大端阅读习惯水平展示，索引和回写始终从 LSB=0 计算。 */
export function Rail({ width, rows, active, seek, boundary, name, headers, min = 26, header = 'bit' }: RailProps) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = ref.current
    if (!box) return
    const item = box.querySelector('[data-current=true]') as HTMLElement | null
    if (!item) return
    const x = item.offsetLeft - box.scrollLeft, pad = 88
    if (x < pad || x + item.offsetWidth > box.clientWidth)
      box.scrollLeft = item.offsetLeft - Math.max(pad, box.clientWidth / 2)
  }, [active, width])
  const indices = Array.from({ length: width }, (_, i) => width - 1 - i)
  return <div className="cpu-scroll ca-rail-wrap" ref={ref} tabIndex={width > 16 ? 0 : undefined}>
    <div className="ca-rail" role="table" aria-label={name ?? '按位数据'}
      style={{ minWidth: 78 + min * width, gridTemplateColumns: `78px repeat(${width},minmax(0,1fr))` }}>
      {[{ name: header, text: headers ?? (i => i), press: seek } as Row, ...rows].map((row, r) =>
        <div key={r} role="row" className={row.hue ?? ''}>
          <div role="rowheader" title={row.title}>{row.name}</div>
          {indices.map(i => {
            const value = row.value !== undefined ? bit(row.value, i) : row.text?.(i) ?? '·'
            const action = row.press ?? seek
            return <div role={r ? 'cell' : 'columnheader'} key={i} data-current={i === active || row.selected?.(i)}
              data-cut={boundary === i && i > 0} data-word={i > 0 && i % 4 === 0} title={row.detail?.(i)}>
              {action ? <button onClick={() => action(i)} aria-label={row.press && r
                ? `${row.name} 位 ${i}，值 ${value}` : `选择 ${header} ${i}${r ? ' ' + row.name : ''}`}>{value}</button> : <span>{value}</span>}
            </div>
          })}
        </div>)}
    </div>
  </div>
}

/** 手算可在原图逐位写，不需要在右侧重新誊录。 */
export function FillBits({ width, caption, answer, reset, boundary }: {
  width: number; caption?: string; answer: BoardProps['answer']; reset: string; boundary?: number
}) {
  const [entry, set] = useState({ key: reset, value: '0'.repeat(width) })
  const draft = reset === entry.key && entry.value.length === width ? entry.value : '0'.repeat(width)
  function flip(i: number) {
    const j = width - 1 - i
    set({ key: reset, value: draft.slice(0, j) + (draft[j] === '1' ? '0' : '1') + draft.slice(j + 1) })
  }
  return <div className="ca-fill">
    <Rail width={width} rows={[{ name: caption || '填位', text: i => draft[width - 1 - i], press: flip, hue: 'gold' }]} boundary={boundary}/>
    <div className="cpu-inline cpu-space">
      <small>点格翻转，可保留前导零。</small>
      <button className="cpu-ins" onClick={() => answer('0b' + draft)}>提交位型</button>
    </div>
  </div>
}

export function Selector<T extends string>({ options, active, choose, title }: {
  options: Record<T, string>; active: string; choose: (key: T) => void; title?: string
}) {
  return <div className="switch ca-switch" role="group" aria-label={title}>
    {(Object.keys(options) as T[]).map(k => <button key={k} aria-pressed={active === k} onClick={() => choose(k)}>{options[k]}</button>)}
  </div>
}
