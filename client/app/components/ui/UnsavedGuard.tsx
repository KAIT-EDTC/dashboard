import { useEffect } from 'react'
import { useBlocker, type Blocker } from 'react-router'
import { css } from 'styled-system/css'
import { Alert } from './Alert'
import { Button } from './Button'

/** 未保存のまま別のページへ移ろうとしたら止める（ブラウザのタブを閉じる場合も警告する） */
export function useUnsavedGuard(dirty: boolean): Blocker {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname,
  )
  useEffect(() => {
    if (!dirty) return
    const warnBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warnBeforeUnload)
    return () => window.removeEventListener('beforeunload', warnBeforeUnload)
  }, [dirty])
  return blocker
}

export function UnsavedAlert({ blocker }: { blocker: Blocker }) {
  if (blocker.state !== 'blocked') return null
  return (
    <Alert tone="warning">
      保存していない変更があります。
      <span className={css({ display: 'inline-flex', gap: 'sm', ml: 'md' })}>
        <Button size="sm" onClick={() => blocker.reset()}>
          編集に戻る
        </Button>
        <Button size="sm" variant="danger" onClick={() => blocker.proceed()}>
          破棄して移動
        </Button>
      </span>
    </Alert>
  )
}
