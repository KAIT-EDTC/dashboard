import { Outlet, type ShouldRevalidateFunction } from 'react-router'
import { AppShell } from '~/components/layout/AppShell'
import { useLogout } from '~/features/auth/use-logout'
import { api, unwrap } from '~/lib/api'
import type { Route } from './+types/app-layout'

/** 未ログインなら unwrap が /login へリダイレクトする */
export async function clientLoader() {
  return { me: await unwrap(api.members.me.$get()) }
}

/** ログイン中のユーザーは URL に依存しないので、タブ（クエリ）を切り替えただけでは読み直さない */
export const shouldRevalidate: ShouldRevalidateFunction = ({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}) => {
  const samePage = currentUrl.pathname === nextUrl.pathname
  const queryChanged = currentUrl.search !== nextUrl.search
  if (!formMethod && samePage && queryChanged) return false
  return defaultShouldRevalidate
}

export default function AppLayout({ loaderData }: Route.ComponentProps) {
  const logout = useLogout()
  return (
    <AppShell user={loaderData.me} onLogout={logout}>
      <Outlet />
    </AppShell>
  )
}
