import { registrationSchema } from '@edtc/shared'
import { redirect, useNavigation } from 'react-router'
import { PublicShell } from '~/components/layout/PublicShell'
import { RegisterForm } from '~/features/auth/RegisterForm'
import { api, unwrap } from '~/lib/api'
import { catchApiError, readText, readTexts, toFormErrors } from '~/lib/form'
import type { Route } from './+types/register'

export const meta: Route.MetaFunction = () => [{ title: 'プロフィール登録 | EDTC ダッシュボード' }]

export async function clientLoader() {
  const response = await api.auth.registration.$get()
  // 登録画面はログイン前に開くので、unwrap の 401 の処理（ログイン画面へ）より先に、期限切れの理由を付けて戻す
  if (response.status === 401) throw redirect('/login?error=registration_expired')
  return { info: await unwrap(Promise.resolve(response)) }
}

export async function clientAction({ request }: Route.ClientActionArgs) {
  const form = await request.formData()
  const parsed = registrationSchema.safeParse({
    lastName: readText(form, 'lastName'),
    firstName: readText(form, 'firstName'),
    lastNameKana: readText(form, 'lastNameKana'),
    firstNameKana: readText(form, 'firstNameKana'),
    divisions: readTexts(form, 'divisions'),
  })
  if (!parsed.success) return toFormErrors(parsed.error)

  const result = await catchApiError(() =>
    unwrap(api.auth.registration.$post({ json: parsed.data })),
  )
  if (result.errors) return result.errors
  return redirect('/')
}

export default function RegisterPage({ loaderData, actionData }: Route.ComponentProps) {
  const navigation = useNavigation()
  return (
    <PublicShell>
      <RegisterForm
        info={loaderData.info}
        errors={actionData}
        submitting={navigation.state === 'submitting'}
      />
    </PublicShell>
  )
}
