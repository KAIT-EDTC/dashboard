import {
  CATEGORY_LABEL_MAX,
  CATEGORY_TONES,
  CATEGORY_TONE_LABELS,
  isPresetTone,
  type CategoryTone,
} from '@edtc/shared'
import { useId, useRef, useState } from 'react'
import { Navigate } from 'react-router'
import { css, cx } from 'styled-system/css'
import { PageHeader } from '~/components/ui/PageHeader'
import { UnsavedAlert, useUnsavedGuard } from '~/components/ui/UnsavedGuard'
import { ListEditor } from '~/features/admin/ListEditor'
import { getCategoryColor } from '~/features/events/EventBadges'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { api, unwrap } from '~/lib/api'
import { catchApiError, type FormErrors } from '~/lib/form'
import type { Route } from './+types/event-settings'

export const meta: Route.MetaFunction = () => [{ title: 'イベント設定 | EDTC ダッシュボード' }]

export async function clientLoader() {
  return unwrap(api.events.categories.$get())
}

/** 編集画面から { categories: [{ id?, label, tone }] } が JSON で送られてくる。上から順に並べて一括で保存する */
export async function clientAction({
  request,
}: Route.ClientActionArgs): Promise<FormErrors | { ok: true }> {
  const { categories } = (await request.json()) as {
    categories: ({ id?: string; label: string } & CategoryRules)[]
  }
  const result = await catchApiError(() =>
    unwrap(api.events.categories.$put({ json: { categories } })),
  )
  return result.errors ?? { ok: true }
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

export default function EventSettingsPage({ loaderData }: Route.ComponentProps) {
  const user = useCurrentUser()
  if (user.role !== 'admin') return <Navigate to="/" replace />
  return <EventSettingsView categories={loaderData.categories} />
}

/** 名前以外の、種類ごとの設定（報告書はイベントごとに決める） */
type CategoryRules = { tone: CategoryTone }
type Category = { id: string; label: string; eventCount: number } & CategoryRules

// 白に近い色でも丸が見えるよう、内側に薄い線を引く
const dotStyle = css({
  display: 'block',
  w: '16px',
  h: '16px',
  borderRadius: 'full',
  shadow: 'inset 0 0 0 1px rgba(0, 0, 0, 0.12)',
})
const swatchButtonStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  w: '32px',
  h: '32px',
  borderRadius: 'md',
  cursor: 'pointer',
  _hover: { bg: 'surface.muted' },
  _focusVisible: { outline: 'none', shadow: 'focus' },
})

function EventSettingsView({ categories }: { categories: Category[] }) {
  const [dirty, setDirty] = useState(false)
  const blocker = useUnsavedGuard(dirty)

  return (
    <>
      <PageHeader
        title="イベント設定"
        description="イベントを作るときに選ぶ種類を管理します。色はバッジとカレンダーに使われます。"
      />
      <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg', maxW: '560px' })}>
        <UnsavedAlert blocker={blocker} />
        {/* 保存して一覧が変わったら編集中の状態を作り直す */}
        <ListEditor<CategoryRules & { eventCount: number }>
          key={JSON.stringify(categories)}
          title="イベントの種類"
          saved={categories}
          noun="種類"
          labelMax={CATEGORY_LABEL_MAX}
          newRowExtra={{ tone: 'accent', eventCount: 0 }}
          minRows={1}
          toPayload={(rows) => ({
            categories: rows.map((row) => ({
              ...(row.id ? { id: row.id } : {}),
              label: row.label,
              tone: row.tone,
            })),
          })}
          undeletableReason={(row) =>
            row.eventCount > 0
              ? `この種類のイベントが${row.eventCount}件あるため削除できません`
              : undefined
          }
          columnBeforeName={{
            header: '色',
            render: (row, patch) => (
              <TonePicker
                label={row.label || '新しい種類'}
                tone={row.tone}
                onChange={(tone) => patch({ tone })}
              />
            ),
          }}
          onDirtyChange={setDirty}
        />
      </div>
    </>
  )
}

/** 色の丸を押すと色見本が開く。見本のほか、最後のマスで自由に色を選べる。popover なのでカードの外にはみ出しても切れない */
function TonePicker({
  label,
  tone,
  onChange,
}: {
  label: string
  tone: CategoryTone
  onChange: (tone: CategoryTone) => void
}) {
  const id = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const isCustom = !isPresetTone(tone)
  const toneLabel = isPresetTone(tone) ? CATEGORY_TONE_LABELS[tone] : tone
  const selectedStyle = css({
    '&[aria-pressed=true], &:has(input[data-selected=true])': { bg: 'surface.selected' },
  })
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-label={`${label}の色（${toneLabel}）`}
        // 開く直前にボタンの真下へ置く
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          if (!panelRef.current) return
          panelRef.current.style.top = `${rect.bottom + 4}px`
          panelRef.current.style.left = `${rect.left}px`
        }}
        className={swatchButtonStyle}
      >
        <span className={dotStyle} style={{ background: getCategoryColor(tone) }} />
      </button>
      <div
        ref={panelRef}
        id={id}
        popover="auto"
        aria-label={`${label}の色`}
        className={css({
          position: 'fixed',
          inset: 'auto',
          m: 0,
          p: 'xs',
          bg: 'surface',
          borderWidth: '1px',
          borderRadius: 'md',
          shadow: 'raised',
          '&:popover-open': { display: 'grid', gridTemplateColumns: 'repeat(5, 32px)', gap: '2px' },
        })}
      >
        {CATEGORY_TONES.map((option) => (
          <button
            key={option}
            type="button"
            aria-label={CATEGORY_TONE_LABELS[option]}
            aria-pressed={option === tone}
            title={CATEGORY_TONE_LABELS[option]}
            onClick={() => {
              onChange(option)
              panelRef.current?.hidePopover()
            }}
            className={cx(swatchButtonStyle, selectedStyle)}
          >
            <span className={dotStyle} style={{ background: getCategoryColor(option) }} />
          </button>
        ))}
        {/* ブラウザの色選択を開く。選んでいるあいだも色が変わるよう、閉じずに input のたびに反映する */}
        <label
          title="自由に選ぶ"
          className={cx(
            swatchButtonStyle,
            selectedStyle,
            css({ position: 'relative', '&:has(input:focus-visible)': { shadow: 'focus' } }),
          )}
        >
          <input
            type="color"
            aria-label="自由に選ぶ"
            value={isCustom ? tone : '#3b82f6'}
            data-selected={isCustom}
            onChange={(e) => onChange(e.currentTarget.value as CategoryTone)}
            className={css({ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' })}
          />
          <span
            className={dotStyle}
            style={{
              background: isCustom
                ? tone
                : 'conic-gradient(#ef4444, #f59e0b, #22c55e, #06b6d4, #3b82f6, #8b5cf6, #ec4899, #ef4444)',
            }}
          />
        </label>
      </div>
    </>
  )
}
