import { useSyncExternalStore } from 'react'

/** Panda CSS の md（768px）より狭い幅。CSS の `{ base: …, md: … }` と同じところで切り替わる */
const MOBILE_QUERY = '(max-width: 767.98px)'

function subscribe(onChange: () => void) {
  const mediaQuery = window.matchMedia(MOBILE_QUERY)
  mediaQuery.addEventListener('change', onChange)
  return () => mediaQuery.removeEventListener('change', onChange)
}

/**
 * スマホ幅か。画面の幅が変わると、使っている部品を描き直す。
 * 見た目だけなら CSS で切り替え、文言のように CSS で切り替えにくいもの（<option> の文字など）に使う
 */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(MOBILE_QUERY).matches)
}
