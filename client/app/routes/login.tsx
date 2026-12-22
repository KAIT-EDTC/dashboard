import { redirect } from 'react-router'
import { PublicShell } from '~/components/layout/PublicShell'
import { DevLogin, loadDevLoginUsers } from '~/features/auth/DevLogin'
import { LoginCard } from '~/features/auth/LoginCard'
import { LOGIN_ERROR_MESSAGES } from '~/features/auth/login-errors'
import { api } from '~/lib/api'
import type { Route } from './+types/login'

export const meta: Route.MetaFunction = () => [{ title: 'ログイン | EDTC ダッシュボード' }]

/** ログインに失敗すると ?error= に理由の名前が付くので、表示する文に直す */
function findLoginErrorMessage(error: string | null): string | null {
  if (!error) return null
  return LOGIN_ERROR_MESSAGES[error as keyof typeof LOGIN_ERROR_MESSAGES] ?? null
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  // ログイン済みならホームへ
  const response = await api.members.me.$get().catch(() => null)
  if (response?.ok) throw redirect('/')

  const error = new URL(request.url).searchParams.get('error')
  return {
    errorMessage: findLoginErrorMessage(error),
    devLoginUsers: await loadDevLoginUsers(),
  }
}

export default function LoginPage({ loaderData }: Route.ComponentProps) {
  return (
    <PublicShell>
      <LoginCard errorMessage={loaderData.errorMessage} />
      {loaderData.devLoginUsers && <DevLogin users={loaderData.devLoginUsers} />}
    </PublicShell>
  )
}
