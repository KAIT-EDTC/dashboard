import { countChars } from '@edtc/shared'
import { css, cva } from 'styled-system/css'

const countStyle = cva({
  base: { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' },
  variants: {
    state: {
      ok: { color: 'fg.subtle' },
      short: { color: 'warning.fg' },
      over: { color: 'danger.fg', fontWeight: '600' },
    },
  },
})

const warningStyle = css({ fontSize: 'xs', fontWeight: '600', color: 'danger.fg' })

function judgeCount(count: number, min: number | undefined, max: number) {
  if (count > max) return 'over'
  if (min !== undefined && count < min) return 'short'
  return 'ok'
}

/** 入力欄の下に出す文字数。上限を超えたら赤、最低文字数に届かなければ黄色。範囲外なら隣に注意も出す（未入力は注意なし） */
export function CharCount({ value, min, max }: { value: string; min?: number; max: number }) {
  const count = countChars(value)
  const state = judgeCount(count, min, max)
  return (
    <span
      className={css({
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 'sm',
        ml: 'auto',
      })}
    >
      {state === 'over' && <span className={warningStyle}>文字が多すぎます！</span>}
      {state === 'short' && count > 0 && <span className={warningStyle}>文字が足りません！</span>}
      <span className={countStyle({ state })}>
        {count} / {max}字{min !== undefined && `（${min}字以上）`}
      </span>
    </span>
  )
}
