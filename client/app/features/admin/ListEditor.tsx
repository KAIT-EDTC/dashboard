import {
  useEffect,
  useEffectEvent,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useFetcher, type SubmitTarget } from 'react-router'
import { css, cx } from 'styled-system/css'
import { Alert } from '~/components/ui/Alert'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { inputStyleRaw } from '~/components/ui/Field'
import { GripIcon, PlusIcon, SaveIcon, TrashIcon } from '~/components/ui/Icons'
import { getErrorMessage, type FormErrors } from '~/lib/form'

/** 編集中の1行。id がなければ新規。key は並べ替え・編集のあいだ行を識別する。Extra は行ごとの追加項目 */
export type EditorRow<Extra extends object = object> = {
  key: string
  id?: string
  label: string
} & Extra

type SavedItem<Extra extends object> = { id: string; label: string } & Extra

/** 名前の前に置く列（色の選択など）。patch で行を更新する */
type Column<Extra extends object> = {
  header: string
  render: (row: EditorRow<Extra>, update: (changes: Partial<Extra>) => void) => ReactNode
}

type Props<Extra extends object> = {
  title: string
  /** 保存済みの一覧（上から順） */
  saved: SavedItem<Extra>[]
  /** 「○○を追加」「同じ名前の○○があります」などの○○ */
  noun: string
  labelMax: number
  /** 追加した行の、追加項目の初期値 */
  newRowExtra: Extra
  /** 保存するときに action へ送る JSON。action 側で種類を見分けられる形にする */
  toPayload: (rows: EditorRow<Extra>[]) => Extract<SubmitTarget, Record<string, unknown>>
  columnBeforeName?: Column<Extra>
  /** 削除できない理由（使用中など）。あれば削除ボタンを押しても消さずに理由を出す */
  undeletableReason?: (row: EditorRow<Extra>) => string | undefined
  /** 残す必要がある最低件数（これ以下になる削除はできない） */
  minRows?: number
  /** 編集中の変更があるかが変わるたびに呼ばれる（未保存のまま離れる警告に使う） */
  onDirtyChange?: (dirty: boolean) => void
}

/** 保存済みの一覧を、編集用の行にする（key には保存済みの id をそのまま使う） */
function toRows<Extra extends object>(saved: SavedItem<Extra>[]): EditorRow<Extra>[] {
  return saved.map((item) => ({ ...item, key: item.id }))
}

/** 並べ替え用の key を除いた内容を 1 つの文字列にする。編集前後で同じかどうかの比較に使う */
function serializeRows(rows: { key?: string }[]): string {
  const contents = rows.map((row) => ({ ...row, key: undefined })) // undefined の項目は JSON に出ない
  return JSON.stringify(contents)
}

/**
 * 名前の一覧を、追加・名前変更・ドラッグでの並べ替え・削除して、まとめて保存する編集画面。
 * 保存すると action に toPayload() の JSON が送られる。保存後は loader で saved が変わるので、
 * 呼び出し側で key={JSON.stringify(saved)} を付けて作り直す
 */
export function ListEditor<Extra extends object = object>({
  title,
  saved,
  noun,
  labelMax,
  newRowExtra,
  toPayload,
  columnBeforeName,
  undeletableReason,
  minRows = 0,
  onDirtyChange,
}: Props<Extra>) {
  const fetcher = useFetcher<FormErrors | { ok: true }>()
  const [rows, setRows] = useState<EditorRow<Extra>[]>(() => toRows(saved))
  const [addedKey, setAddedKey] = useState<string | null>(null)
  const [blocked, setBlocked] = useState<{ key: string; reason: string } | null>(null)
  const [dragKey, setDragKey] = useState<string | null>(null)

  const saving = fetcher.state !== 'idle'
  const dirty = serializeRows(rows) !== serializeRows(toRows(saved))
  const labels = rows.map((row) => row.label.trim())
  const duplicatedLabel = labels.find((label, index) => label && labels.indexOf(label) !== index)
  const hasInvalidLabel = labels.some((label) => !label) || !!duplicatedLabel
  const error = fetcher.state === 'idle' ? getErrorMessage(fetcher.data) : undefined

  // 呼び出し側が毎回新しい関数を渡しても、dirty が変わったときだけ知らせる（依存に入れると無限ループになる）
  const notifyDirty = useEffectEvent((value: boolean) => onDirtyChange?.(value))
  useEffect(() => notifyDirty(dirty), [dirty])

  /** 行を to 番目（0 から数える）に移す */
  const moveRow = (key: string, to: number) =>
    setRows((prev) => {
      const from = prev.findIndex((row) => row.key === key)
      const isOutside = from < 0 || to < 0 || to >= prev.length
      if (isOutside || from === to) return prev
      const next = [...prev]
      const [moved] = next.splice(from, 1) // 元の位置から抜いて
      next.splice(to, 0, moved) // 移す先に入れる
      return next
    })

  const updateRow = (key: string, changes: Partial<EditorRow<Extra>>) =>
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...changes } : row)))

  /** 空の行を足して名前の入力に移る。名前を入れるまで保存できない */
  const addRow = () => {
    const key = crypto.randomUUID()
    setRows((prev) => [...prev, { key, label: '', ...newRowExtra } as EditorRow<Extra>])
    setAddedKey(key)
  }

  /** 行を消す。消せない行なら、消さずに理由を出す */
  const removeRow = (row: EditorRow<Extra>) => {
    const reason = undeletableReason?.(row)
    if (reason) return setBlocked({ key: row.key, reason })
    setRows((prev) => prev.filter((current) => current.key !== row.key))
  }

  const save = () => {
    const trimmed = rows.map((row) => ({ ...row, label: row.label.trim() }))
    fetcher.submit(toPayload(trimmed), { method: 'post', encType: 'application/json' })
  }

  const onDragStart = (e: DragEvent<HTMLButtonElement>, key: string) => {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', key)
    const row = e.currentTarget.closest('li')
    if (row) e.dataTransfer.setDragImage(row, 16, 16)
    setDragKey(key)
  }
  /** 行の左端のつまみは、上下キーでも並べ替えられる */
  const onHandleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, key: string, index: number) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    moveRow(key, index + (e.key === 'ArrowUp' ? -1 : 1))
  }

  // 列の幅を全行でそろえるため、一覧を1つのグリッドにして各行は subgrid で並べる
  const gridTemplateColumns = ['auto', columnBeforeName && 'auto', 'minmax(0, 1fr)', 'auto']
    .filter(Boolean)
    .join(' ')
  const rowStyle = css({
    gridColumn: '1 / -1',
    display: 'grid',
    gridTemplateColumns: 'subgrid',
    alignItems: 'center',
    columnGap: 'sm',
    px: 'md',
  })

  return (
    <>
      {error && <Alert>{error}</Alert>}
      {duplicatedLabel && (
        <Alert tone="warning">
          同じ名前の{noun}があります: {duplicatedLabel}
        </Alert>
      )}

      <Card
        title={title}
        padded={false}
        action={
          dirty ? (
            <span className={css({ display: 'inline-flex', alignItems: 'center', gap: 'sm' })}>
              <span className={css({ fontSize: 'xs', color: 'warning.fg' })}>未保存の変更あり</span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setRows(toRows(saved))
                  setBlocked(null)
                }}
                disabled={saving}
              >
                元に戻す
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={save}
                loading={saving}
                disabled={hasInvalidLabel}
              >
                <SaveIcon size={14} />
                保存
              </Button>
            </span>
          ) : (
            <span className={css({ fontSize: 'xs', color: 'fg.subtle' })}>保存済み</span>
          )
        }
      >
        <ul className={css({ display: 'grid', columnGap: 'sm' })} style={{ gridTemplateColumns }}>
          <li
            aria-hidden
            className={cx(
              rowStyle,
              css({ py: 'xs', fontSize: 'xs', color: 'fg.subtle', borderBottomWidth: '1px' }),
            )}
          >
            <span />
            {columnBeforeName && (
              <span className={css({ textAlign: 'center' })}>{columnBeforeName.header}</span>
            )}
            <span className={css({ px: '12px' })}>名前</span>
            <span />
          </li>
          {rows.map((row, index) => (
            <li
              key={row.key}
              onDragOver={(e) => dragKey && e.preventDefault()}
              onDragEnter={() => dragKey && dragKey !== row.key && moveRow(dragKey, index)}
              className={cx(rowStyle, css({ py: 'xs', borderBottomWidth: '1px', bg: 'surface' }))}
              style={{ opacity: dragKey === row.key ? 0.5 : 1 }}
            >
              <button
                type="button"
                draggable
                onDragStart={(e) => onDragStart(e, row.key)}
                onDragEnd={() => setDragKey(null)}
                onKeyDown={(e) => onHandleKeyDown(e, row.key, index)}
                aria-label={`${row.label || `新しい${noun}`}を並べ替え（ドラッグ、または上下キー）`}
                className={css({
                  display: 'inline-flex',
                  p: 'xs',
                  color: 'fg.subtle',
                  cursor: 'grab',
                  borderRadius: 'sm',
                  _hover: { color: 'fg' },
                  _active: { cursor: 'grabbing' },
                  _focusVisible: { outline: 'none', shadow: 'focus' },
                })}
              >
                <GripIcon size={18} />
              </button>
              {columnBeforeName?.render(row, (changes) =>
                updateRow(row.key, changes as Partial<EditorRow<Extra>>),
              )}
              <input
                aria-label={`${noun}の名前`}
                placeholder={`${noun}の名前`}
                value={row.label}
                onChange={(e) =>
                  updateRow(row.key, { label: e.currentTarget.value } as Partial<EditorRow<Extra>>)
                }
                maxLength={labelMax}
                autoFocus={row.key === addedKey}
                aria-invalid={!row.label.trim() || undefined}
                // 枠はホバーとフォーカスのときだけ出す
                className={css(inputStyleRaw, {
                  bg: 'transparent',
                  borderColor: 'transparent',
                  _hover: { borderColor: 'border' },
                  '&[aria-invalid=true]:not(:focus)': { borderColor: 'transparent' },
                })}
              />
              <Button
                variant="ghost"
                size="sm"
                disabled={rows.length <= minRows}
                onClick={() => removeRow(row)}
                aria-label={`${row.label || `新しい${noun}`}を削除`}
              >
                <TrashIcon size={16} />
              </Button>
              {blocked?.key === row.key && (
                <p
                  role="status"
                  className={css({
                    gridColumn: '1 / -1',
                    pb: 'xs',
                    pl: '36px',
                    fontSize: 'xs',
                    color: 'danger.fg',
                  })}
                >
                  {blocked.reason}
                </p>
              )}
            </li>
          ))}
        </ul>
        <div className={css({ px: 'md', py: 'sm' })}>
          <button
            type="button"
            onClick={addRow}
            className={css({
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'xs',
              px: 'xs',
              h: '30px',
              fontSize: 'sm',
              color: 'accent.fg',
              borderRadius: 'sm',
              cursor: 'pointer',
              _hover: { color: 'accent.hover' },
              _focusVisible: { outline: 'none', shadow: 'focus' },
            })}
          >
            <PlusIcon size={16} />
            {noun}を追加
          </button>
        </div>
      </Card>
    </>
  )
}
