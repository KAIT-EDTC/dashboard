import { annualReportDraftSchema, annualReportSubmitSchema, isLeader } from '@edtc/shared'
import { redirect } from 'react-router'
import { PageHeader } from '~/components/ui/PageHeader'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { AnnualReportForm } from '~/features/annual-reports/AnnualReportForm'
import { annualReportTitle, createAnnualDraft } from '~/features/annual-reports/content'
import type { ReportActionData, ReportIntent } from '~/features/reports/ReportForm'
import { api, unwrap } from '~/lib/api'
import { catchApiError, zodErrors } from '~/lib/form'
import type { Route } from './+types/new'

export const meta: Route.MetaFunction = ({ loaderData: data }) => [
  { title: `${data ? annualReportTitle(data.fiscalYear) : '年間報告書'}を書く | EDTC ダッシュボード` },
]

/** /reports/annual/new 。今年度の分をすでに書いていればその報告書へ */
export async function clientLoader() {
  const [{ existingId, draft }, { approvers }] = await Promise.all([
    unwrap(api['annual-reports'].new.$get()),
    unwrap(api.reports.approvers.$get()),
  ])
  if (existingId || !draft) throw redirect(`/reports/annual/${existingId}`)
  return { ...draft, approvers }
}

/** 初めて保存・提出したときに報告書を作り、その報告書のページへ移る */
export async function clientAction({ request }: Route.ClientActionArgs): Promise<ReportActionData | Response> {
  const { intent, content } = (await request.json()) as { intent: ReportIntent; content?: unknown }
  const schema = intent === 'submit' ? annualReportSubmitSchema : annualReportDraftSchema
  const parsed = schema.safeParse(content)
  if (!parsed.success) return { ...zodErrors(parsed.error), intent }

  const created = await catchApiError(() => unwrap(api['annual-reports'].$post({ json: parsed.data })))
  if (created.errors) return { ...created.errors, intent }
  const param = { id: created.data.id }
  if (intent === 'submit') {
    // 提出に失敗しても下書きは残っているので、報告書のページでやり直せる
    await catchApiError(() => unwrap(api['annual-reports'][':id'].submit.$post({ param, json: annualReportSubmitSchema.parse(parsed.data) })))
  }
  return redirect(`/reports/annual/${param.id}`)
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

export default function NewAnnualReportPage({ loaderData }: Route.ComponentProps) {
  const { fiscalYear, deadline, author, division, approvers } = loaderData
  const me = useCurrentUser()
  return (
    <>
      <PageHeader title={annualReportTitle(fiscalYear)} description="年間報告書を書く" back={{ to: '/reports?tab=annual', label: '年間報告書' }} />
      <AnnualReportForm
        context={{ fiscalYear, deadline, author, submittedAt: null }}
        initial={{ division, activities: '', learnings: '', outlook: '', approverId: null }}
        status="draft"
        divisions={me.divisions}
        canDelete={false}
        autosave={createAnnualDraft}
        isLeader={isLeader(me)}
        approvers={approvers}
      />
    </>
  )
}
