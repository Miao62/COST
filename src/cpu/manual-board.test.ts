import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Params } from '../core/types'
import { labs } from './index'

function lesson(id: string, preset?: string, edit: Params = {}) {
  const lab = labs.find(x => x.id === 'CO-' + id)!
  const scene = preset ? lab.presets!.find(x => x.name === preset) : undefined
  if (preset && !scene) throw new Error('缺少预设 ' + preset)
  const params = { ...lab.defaults, ...scene?.params, ...edit }
  const run = lab.solve(params), last = run.frames.length - 1
  const noop = () => undefined
  const board = (cursor: number, revealed = false) => renderToStaticMarkup(createElement(lab.Board!, {
    lab, params, run, frame: run.frames[cursor], cursor, focus: '', manual: true, revealed,
    patch: noop, seek: noop, select: noop, answer: noop, transfer: noop
  }))
  const visible = (cursor: number, revealed = false) => board(cursor, revealed).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  return { board, visible, last, run }
}

describe('CPU 手算中给出输入，当前步骤经核对后再显示结果', () => {
  it('2A 栈机执行 SUB 前可见源数据，另例不先给出相同的减法结果', () => {
    const { visible, run } = lesson('2A')
    expect(run.frames[2].question?.answer).toBe('0x5')
    expect(visible(2)).toContain('栈底 9 第二格 4')
    expect(visible(2)).toContain('A − B → ？')
    expect(visible(2)).not.toContain('0x5')
    expect(visible(2, true)).toContain('A − B → 0x5')
  })

  it('5C 掩码挑战首末步都留操作名和两个输入，不用操作别名或历史位提示答案', () => {
    const { visible, board, last, run } = lesson('5C', '掩码 · 只翻 bit 2')
    for (const cursor of [0, last]) {
      expect(run.frames[cursor].question?.answer).toBe('XOR')
      expect(visible(cursor)).toContain('AND OR CLEAR XOR')
      expect(visible(cursor)).toContain('掩码 Y 0x04')
      expect(board(cursor)).toContain('X 位 2，值 1')
      expect(board(cursor)).toContain('Y 位 2，值 1')
      expect(board(cursor)).toContain('XOR 位 2，值 ·')
      expect(visible(cursor)).not.toMatch(/翻位 XOR|置位 OR|当前操作未满足/)
      expect(visible(cursor, true)).toContain('对照 XOR 行')
      expect(visible(cursor, true)).not.toContain('当前操作未满足')
    }
  })

  it('5C 改为其他掩码后恢复位型填空，不再提交挑战操作名', () => {
    const { visible, run } = lesson('5C', '掩码 · 只翻 bit 2', { b: '3' })
    expect(run.frames[0].question?.prompt).toContain('按位 AND')
    expect(visible(0)).toContain('提交位型')
    expect(visible(0)).not.toContain('选中的掩码为 000…0100')
  })

  it('7B 自环和无效后继都保留原始控制字，先隐藏停机诊断', () => {
    for (const l of [lesson('7B', 'FSM · 自环'), lesson('7B', undefined, { rom: '1=0018A' })]) {
      const { visible, last, run } = l
      expect(run.frames[last].question?.answer).toBe('停')
      expect(visible(last)).toContain('SR 1 → ？')
      expect(visible(last)).toContain('Ready = 1')
      expect(visible(last)).not.toMatch(/重复|超出|未定义|停机|无法回到取指/)
      expect(visible(last, true)).toContain('SR 1 → 停')
    }
  })

  it('7B Ready 是判断输入，等待拍显式显示 0，应答拍显示 1', () => {
    const { visible } = lesson('7B', 'Ready · 读阶段等两拍')
    expect(visible(3)).toContain('SR 3 → ？ Ready = 0')
    expect(visible(5)).toContain('SR 3 → ？ Ready = 1')
  })

  it('7D 保留码不提前宣判无效，保留微地址、原字和字段含义', () => {
    const { visible, last, run } = lesson('7D', '保留码 · D=111')
    const v = visible(last)
    expect(run.frames[last].question?.answer).toBe('停')
    expect(v).toContain('CM[4] 0704')
    expect(v).toContain('互斥选择')
    expect(v).not.toMatch(/控制冲突|未执行|保留码|阻止写入|已停机/)
    expect(visible(last, true)).toContain(run.frames[last].reason)
  })

  it('7D 真异常保留指令与控制字，隐藏异常入口直到核对', () => {
    const { visible, last } = lesson('7D', 'H2 · 不取，观察真异常')
    expect(visible(last)).toContain('沿后结果 ？')
    expect(visible(last)).not.toContain('异常入口')
    expect(visible(last, true)).toContain('异常入口')
  })
})
