import { useRef, useState, type ReactNode } from 'react'
import { css, cva } from 'styled-system/css'
import { EditIcon, MessageIcon } from '~/components/ui/Icons'

export type TextRange = { start: number; end: number; quote: string }
export type RequestMode = 'comment' | 'suggest'
/** request: 修正依頼の箇所（赤） / selecting: いまコメントを書いている箇所（青） */
export type Mark = { start: number; end: number; tone: 'request' | 'selecting'; number?: number }

const markStyle = cva({
  base: { color: 'inherit', borderRadius: '2px', borderBottomWidth: '2px' },
  variants: {
    tone: {
      request: { bg: 'danger.subtle', borderColor: 'danger' },
      selecting: { bg: 'accent.subtle', borderColor: 'accent' },
    },
  },
})

export const numberBadgeStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minW: '18px',
  h: '18px',
  px: '4px',
  mx: '2px',
  borderRadius: 'full',
  bg: 'danger',
  color: 'fg.inverted',
  fontSize: '11px',
  fontWeight: '700',
  lineHeight: '1',
  verticalAlign: 'text-top',
  userSelect: 'none',
})

const toolbarButton = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: '4px',
  px: '10px',
  h: '30px',
  fontSize: 'xs',
  fontWeight: '600',
  color: 'fg',
  bg: 'surface',
  borderRadius: 'md',
  cursor: 'pointer',
  whiteSpace: 'nowrap',
  _hover: { bg: 'surface.hover' },
})

/** container の先頭から (node, offset) までの文字数（UTF-16）。番号バッジは数えない */
function countCharsBefore(container: Node, node: Node, offset: number): number {
  const range = document.createRange()
  range.setStart(container, 0)
  range.setEnd(node, offset)
  const fragment = range.cloneContents()
  fragment.querySelectorAll('[data-badge]').forEach((badge) => badge.remove())
  return fragment.textContent?.length ?? 0
}

/** 区間に重なっている印から、塗る色を 1 つ選ぶ（いま書いている箇所の青を優先）。印がなければ null */
function pickTone(covering: Mark[]): Mark['tone'] | null {
  if (covering.length === 0) return null
  return covering.some((mark) => mark.tone === 'selecting') ? 'selecting' : 'request'
}

/**
 * 範囲の境界で文字列を区切り、それぞれの区間にかかっている印を付ける。
 * 例: 10 文字の文に 3〜6 文字目の印があれば、0〜3・3〜6・6〜10 の 3 つに分かれる
 */
export function splitByMarks(text: string, marks: Mark[]) {
  const points = new Set([0, text.length])
  for (const mark of marks) {
    points.add(Math.max(0, Math.min(text.length, mark.start)))
    points.add(Math.max(0, Math.min(text.length, mark.end)))
  }
  const sorted = [...points].sort((a, b) => a - b)
  // 隣り合う 2 つの境界が、1 つの区間の始まりと終わりになる
  return sorted.slice(0, -1).map((start, index) => {
    const end = sorted[index + 1]
    const covering = marks.filter((mark) => mark.start < end && mark.end > start)
    // この区間で終わる印の番号は、区間の直後に出す
    const numbers = marks
      .filter((mark) => mark.number !== undefined && mark.end === end)
      .map((mark) => mark.number as number)
    return { start, end, tone: pickTone(covering), numbers }
  })
}

/** 前後の空白・改行を除いた範囲にする */
function trimRange(text: string, rangeStart: number, rangeEnd: number) {
  let start = rangeStart
  let end = rangeEnd
  while (start < end && /\s/.test(text[start])) start++
  while (end > start && /\s/.test(text[end - 1])) end--
  return { start, end }
}

/** 選んだ範囲のすぐ下にボタンを出す位置。右にはみ出さないように、ボタンの幅（240px）の分を空ける */
function placeToolbar(range: Range, container: HTMLElement) {
  const selectionBox = range.getBoundingClientRect()
  const containerBox = container.getBoundingClientRect()
  const left = Math.min(selectionBox.left - containerBox.left, containerBox.width - 240)
  return {
    top: selectionBox.bottom - containerBox.top + 6,
    left: Math.max(0, left),
  }
}

/** 本文を、印の付いた部分・付かない部分・番号に分けて並べる */
function renderMarkedText(text: string, marks: Mark[]): ReactNode[] {
  const content: ReactNode[] = []
  for (const segment of splitByMarks(text, marks)) {
    const value = text.slice(segment.start, segment.end)
    content.push(
      segment.tone ? (
        <mark key={`m${segment.start}`} className={markStyle({ tone: segment.tone })}>
          {value}
        </mark>
      ) : (
        value
      ),
    )
    for (const number of segment.numbers) {
      content.push(
        <span key={`n${number}`} data-badge className={numberBadgeStyle}>
          {number}
        </span>,
      )
    }
  }
  return content
}

type Props = {
  text: string
  marks?: Mark[]
  /** 渡すと、選んだ範囲の近くに「コメント」「書き直しを提案」が出る */
  onRequest?: (range: TextRange, mode: RequestMode) => void
}

/** 本文の表示。修正依頼の箇所に赤い印と番号を付け、選んだ範囲にその場で依頼を付けられる */
export function CommentableText({ text, marks = [], onRequest }: Props) {
  // 本文の DOM の中で、どこが選ばれたかを調べるために覚えておく
  const containerRef = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<(TextRange & { top: number; left: number }) | null>(null)

  /** マウスやキーボードで本文を選び終わったとき。選んだ範囲を覚えて、ボタンを出す */
  const handleSelect = () => {
    const container = containerRef.current
    const selection = window.getSelection()
    if (!onRequest || !container) return
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setPicked(null)
      return
    }
    const range = selection.getRangeAt(0)
    if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return
    const { start, end } = trimRange(
      text,
      countCharsBefore(container, range.startContainer, range.startOffset),
      countCharsBefore(container, range.endContainer, range.endOffset),
    )
    if (end <= start) {
      setPicked(null)
      return
    }
    const position = placeToolbar(range, container)
    setPicked({ start, end, quote: text.slice(start, end), ...position })
  }

  /** 「コメント」か「書き直しを提案」が押されたとき */
  const choose = (mode: RequestMode) => {
    if (!picked || !onRequest) return
    onRequest({ start: picked.start, end: picked.end, quote: picked.quote }, mode)
    setPicked(null)
    window.getSelection()?.removeAllRanges()
  }

  return (
    <div className={css({ position: 'relative' })}>
      <div
        ref={containerRef}
        onMouseUp={handleSelect}
        onKeyUp={handleSelect}
        className={css({
          fontSize: 'sm',
          lineHeight: '1.9',
          whiteSpace: 'pre-wrap',
          overflowWrap: 'anywhere',
          cursor: onRequest ? 'text' : undefined,
        })}
      >
        {renderMarkedText(text, marks)}
      </div>
      {picked && (
        <div
          role="toolbar"
          aria-label="選んだ範囲への修正依頼"
          // ボタンを押してもテキストの選択が外れないようにする
          onMouseDown={(e) => e.preventDefault()}
          style={{ top: picked.top, left: picked.left }}
          className={css({
            position: 'absolute',
            zIndex: 10,
            display: 'flex',
            gap: '2px',
            p: '3px',
            bg: 'surface',
            borderWidth: '1px',
            borderRadius: 'lg',
            shadow: 'raised',
          })}
        >
          <button type="button" className={toolbarButton} onClick={() => choose('comment')}>
            <MessageIcon size={14} />
            コメント
          </button>
          <button type="button" className={toolbarButton} onClick={() => choose('suggest')}>
            <EditIcon size={14} />
            書き直しを提案
          </button>
        </div>
      )}
    </div>
  )
}
