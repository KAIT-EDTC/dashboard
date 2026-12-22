import { annualReportDraftSchema, annualReportSubmitSchema, isLeader } from '@edtc/shared'
import { useCallback } from 'react'
import { redirect } from 'react-router'
import { PageHeader } from '~/components/ui/PageHeader'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { AnnualReportForm } from '~/features/annual-reports/AnnualReportForm'
import { formatAnnualReportTitle, createAnnualDraft } from '~/features/annual-reports/content'
import type { AnnualReportContent } from '~/features/annual-reports/types'
import { toActionErrors } from '~/features/reports/action'
import type { ReportActionData, ReportIntent } from '~/features/reports/ReportForm'
import { api, unwrap } from '~/lib/api'
import { catchApiError } from '~/lib/form'
import type { Route } from './+types/new'

export const meta: Route.MetaFunction = ({ loaderData: data }) => [
  {
    title: `${data ? formatAnnualReportTitle(data.fiscalYear) : '年間報告書'}を書く | EDTC ダッシュボード`,
  },
]

/** /reports/annual/new?fiscalYear=… （省くといちばん新しい年度）。その年度の分をすでに書いていればその報告書へ */
export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const fiscalYear = new URL(request.url).searchParams.get('fiscalYear')
  const [{ existingId, draft }, { approvers }] = await Promise.all([
    unwrap(api['annual-reports'].new.$get({ query: fiscalYear ? { fiscalYear } : {} })),
    unwrap(api.reports.approvers.$get()),
  ])
  if (existingId || !draft) throw redirect(`/reports/annual/${existingId}`)
  return { ...draft, approvers }
}

/** 初めて保存・提出したときに報告書を作り、その報告書のページへ移る */
export async function clientAction({
  request,
}: Route.ClientActionArgs): Promise<ReportActionData | Response> {
  const { intent, content } = (await request.json()) as { intent: ReportIntent; content?: unknown }
  // 下書きなら空の欄があってもよい。提出なら、必要な欄がそろっているかも調べる
  const schema = intent === 'submit' ? annualReportSubmitSchema : annualReportDraftSchema
  const parsed = schema.safeParse(content)
  if (!parsed.success) return toActionErrors(intent, parsed.error)

  // 年度は URL から。URL に無ければ、いま書ける年度をサーバーに聞く
  const fiscalYear =
    Number(new URL(request.url).searchParams.get('fiscalYear')) ||
    (await unwrap(api['annual-reports'].new.$get({ query: {} }))).draft?.fiscalYear
  if (!fiscalYear)
    return {
      error: 'この年度の年間報告書はすでにあります。ページを再読み込みしてください。',
      intent,
    }
  const created = await catchApiError(() =>
    unwrap(api['annual-reports'].$post({ json: { ...parsed.data, fiscalYear } })),
  )
  if (created.errors) return { ...created.errors, intent }

  const param = { id: created.data.id }
  if (intent === 'submit') {
    // 提出に失敗しても下書きは残っているので、報告書のページでやり直せる
    await catchApiError(() =>
      unwrap(
        api['annual-reports'][':id'].submit.$post({
          param,
          json: annualReportSubmitSchema.parse(parsed.data),
        }),
      ),
    )
  }
  return redirect(`/reports/annual/${param.id}`)
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

export default function NewAnnualReportPage({ loaderData }: Route.ComponentProps) {
  const { fiscalYear, deadline, author, division, approvers } = loaderData
  const me = useCurrentUser()
  // 描き直すたびに自動保存の処理が動かないよう、useCallback で同じ関数を使い回す
  const autosave = useCallback(
    (content: AnnualReportContent) => createAnnualDraft(fiscalYear, content),
    [fiscalYear],
  )
  return (
    <>
      <PageHeader
        title={formatAnnualReportTitle(fiscalYear)}
        description="年間報告書を書く"
        back={{ to: '/reports', label: '対象イベント' }}
      />
      <AnnualReportForm
        context={{ fiscalYear, deadline, author, submittedAt: null }}
        initial={{ division, activities: '', learnings: '', outlook: '', approverId: null }}
        status="draft"
        divisions={me.divisions}
        canDelete={false}
        autosave={autosave}
        isLeader={isLeader(me)}
        approvers={approvers}
      />
    </>
  )
}
