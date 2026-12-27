import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { css, cx } from 'styled-system/css'
import { inputStyle } from '~/components/ui/Field'
import { ImageIcon, LinkIcon } from '~/components/ui/Icons'
import { Spinner } from '~/components/ui/Spinner'
import { uploadImageFile } from './image'

type Props = {
  postId: string
  value: string
  onChange: (value: string) => void
}

/** 書き換えた後の本文と、そのとき選択しておく範囲 */
type Edit = { text: string; selectionStart: number; selectionEnd: number }

/** 本文と、いま選択している範囲（start 文字目から end 文字目の手前まで） */
type Selection = { value: string; start: number; end: number }

/** 選択範囲を before/after で囲む。未選択なら placeholder を挿入して選択状態にする */
function wrapSelection(
  { value, start, end }: Selection,
  before: string,
  after: string,
  placeholder: string,
): Edit {
  const selected = value.slice(start, end) || placeholder
  return {
    text: value.slice(0, start) + before + selected + after + value.slice(end),
    selectionStart: start + before.length,
    selectionEnd: start + before.length + selected.length,
  }
}

/** 選択範囲を含む行を、1 行ずつ convertLine で書き換える（行の途中から選んでいても、行の先頭から扱う） */
function replaceLines(
  { value, start, end }: Selection,
  convertLine: (line: string, lineIndex: number) => string,
): Edit {
  const lineStart = value.lastIndexOf('\n', start - 1) + 1
  const lines = value.slice(lineStart, end).split('\n')
  const replaced = lines.map(convertLine).join('\n')
  return {
    text: value.slice(0, lineStart) + replaced + value.slice(end),
    selectionStart: lineStart,
    selectionEnd: lineStart + replaced.length,
  }
}

/** 前の文章との間に空行ができるように、足す改行 */
function buildBreakAfter(before: string): string {
  if (before === '' || before.endsWith('\n\n')) return ''
  if (before.endsWith('\n')) return '\n'
  return '\n\n'
}

/** 後ろの文章との間に空行ができるように、足す改行 */
function buildBreakBefore(after: string): string {
  if (after.startsWith('\n\n')) return ''
  if (after.startsWith('\n')) return '\n'
  return '\n\n'
}

/** 画像をカーソル位置に独立した段落として挿入し、alt（説明）の入力位置にカーソルを置く */
function insertImage(value: string, insertPosition: number, fileName: string): Edit {
  const before = value.slice(0, insertPosition)
  const after = value.slice(insertPosition)
  const lead = buildBreakAfter(before)
  const trail = buildBreakBefore(after)
  // alt は「![」の 2 文字のすぐ後ろ
  const cursor = before.length + lead.length + 2
  return {
    text: `${before}${lead}![](./${fileName})${trail}${after}`,
    selectionStart: cursor,
    selectionEnd: cursor,
  }
}

/** 書式のボタン。押すと buildEdit で本文を書き換える */
type Tool = { title: string; content: ReactNode; buildEdit: (selection: Selection) => Edit }

const TOOLS: Tool[] = [
  {
    title: '見出し',
    content: 'H',
    buildEdit: (selection) => replaceLines(selection, (line) => `## ${line}`),
  },
  {
    title: '太字',
    content: 'B',
    buildEdit: (selection) => wrapSelection(selection, '**', '**', '太字'),
  },
  {
    title: '箇条書き',
    content: '・',
    buildEdit: (selection) => replaceLines(selection, (line) => `- ${line}`),
  },
  {
    title: '番号付きリスト',
    content: '1.',
    buildEdit: (selection) =>
      replaceLines(selection, (line, lineIndex) => `${lineIndex + 1}. ${line}`),
  },
  {
    title: '引用',
    content: '“',
    buildEdit: (selection) => replaceLines(selection, (line) => `> ${line}`),
  },
  {
    title: 'リンク',
    content: <LinkIcon size={15} />,
    buildEdit: (selection) => wrapSelection(selection, '[', '](https://)', 'リンクの文字'),
  },
]

const toolButtonStyle = css.raw({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minW: '32px',
  h: '30px',
  px: '6px',
  fontSize: 'sm',
  fontWeight: '700',
  color: 'fg.muted',
  borderRadius: 'sm',
  cursor: 'pointer',
  _hover: { bg: 'surface.hover', color: 'fg' },
  _disabled: { opacity: 0.5, cursor: 'not-allowed' },
})

export function MarkdownEditor({ postId, value, onChange }: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // アップロード完了時点の最新の本文に挿入するため、最新値を参照できるようにしておく
  const valueRef = useRef(value)
  useLayoutEffect(() => {
    valueRef.current = value
  })
  /** アップロード中の画像の枚数 */
  const [uploading, setUploading] = useState(0)
  const [error, setError] = useState<string | null>(null)

  const applyEdit = (edit: Edit) => {
    onChange(edit.text)
    // 新しい本文が textarea に反映されてから、選択範囲を直す
    requestAnimationFrame(() => {
      const textarea = textareaRef.current
      if (!textarea) return
      textarea.focus()
      textarea.setSelectionRange(edit.selectionStart, edit.selectionEnd)
    })
  }

  const applyTool = (tool: Tool) => {
    const textarea = textareaRef.current
    if (!textarea) return
    const { selectionStart: start, selectionEnd: end } = textarea
    applyEdit(tool.buildEdit({ value, start, end }))
  }

  const uploadFiles = async (files: File[]) => {
    const images = files.filter((file) => file.type.startsWith('image/'))
    if (images.length === 0) return
    setError(null)
    for (const file of images) {
      const insertPosition = textareaRef.current?.selectionStart ?? valueRef.current.length
      setUploading((count) => count + 1)
      try {
        const fileName = await uploadImageFile(postId, file)
        // 待っている間に本文が短くなっていたら、末尾に入れる
        const latestValue = valueRef.current
        const safePosition = Math.min(insertPosition, latestValue.length)
        applyEdit(insertImage(latestValue, safePosition, fileName))
      } catch (uploadError) {
        setError(
          uploadError instanceof Error ? uploadError.message : '画像のアップロードに失敗しました',
        )
      } finally {
        setUploading((count) => count - 1)
      }
    }
  }

  return (
    <div className={css({ display: 'flex', flexDirection: 'column', gap: 'xs', h: 'full' })}>
      <div
        role="toolbar"
        aria-label="書式"
        className={css({
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: '2px',
          p: '4px',
          bg: 'surface.muted',
          borderRadius: 'md',
        })}
      >
        {TOOLS.map((tool) => (
          <button
            key={tool.title}
            type="button"
            title={tool.title}
            aria-label={tool.title}
            className={css(toolButtonStyle)}
            onClick={() => applyTool(tool)}
          >
            {tool.content}
          </button>
        ))}
        <span className={css({ w: '1px', h: '18px', bg: 'border.strong', mx: '4px' })} />
        <button
          type="button"
          className={css(toolButtonStyle, { gap: '4px', fontWeight: '600' })}
          onClick={() => fileInputRef.current?.click()}
        >
          {uploading > 0 ? <Spinner size="sm" /> : <ImageIcon size={15} />}
          画像
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            void uploadFiles([...(e.currentTarget.files ?? [])])
            e.currentTarget.value = ''
          }}
        />
      </div>
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        onPaste={(e) => {
          const files = [...e.clipboardData.files]
          if (files.some((file) => file.type.startsWith('image/'))) {
            e.preventDefault()
            void uploadFiles(files)
          }
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          if (e.dataTransfer.files.length === 0) return
          e.preventDefault()
          void uploadFiles([...e.dataTransfer.files])
        }}
        aria-label="本文（Markdown）"
        placeholder={
          'Markdownで書けます。\n\n## 見出し\n\n本文は空行で段落を分けます。\n画像は貼り付け・ドラッグ＆ドロップでも追加できます。'
        }
        className={cx(
          inputStyle,
          css({
            flex: 1,
            minH: '480px',
            resize: 'vertical',
            fontFamily: 'mono',
            fontSize: 'sm',
            lineHeight: '1.8',
          }),
        )}
      />
      <p className={css({ fontSize: 'xs', color: error ? 'danger.fg' : 'fg.subtle' })}>
        {error ??
          '改行だけでは段落は分かれません。段落を変えるときは空行を入れてください。画像の ![ ] の中には写真の説明を書いてください。'}
      </p>
    </div>
  )
}
