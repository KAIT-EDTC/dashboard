import { redirect, useNavigation, useSubmit } from 'react-router'
import { Button, ButtonLink } from '~/components/ui/Button'
import { TrashIcon } from '~/components/ui/Icons'
import { PageHeader } from '~/components/ui/PageHeader'
import { buildSavedEventUrl, readFiles, uploadAttachments } from '~/features/events/attachments'
import { parseEventForm } from '~/features/events/event-form'
import { EventForm } from '~/features/events/EventForm'
import { api, unwrap } from '~/lib/api'
import { catchApiError, readTexts, toFormErrors } from '~/lib/form'
import type { Route } from './+types/edit'

export const meta: Route.MetaFunction = () => [{ title: 'イベントを編集 | EDTC ダッシュボード' }]

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [{ event, canManage }, { members }, { categories }] = await Promise.all([
    unwrap(api.events[':id'].$get({ param: { id: params.eventId } })),
    unwrap(api.members.$get()),
    unwrap(api.events.categories.$get()),
  ])
  if (!canManage) throw redirect(`/events/${event.id}`)
  return { event, members, categories }
}

export async function clientAction({ request, params }: Route.ClientActionArgs) {
  const form = await request.formData()
  const param = { id: params.eventId }

  if (form.get('intent') === 'delete') {
    const result = await catchApiError(() => unwrap(api.events[':id'].$delete({ param })))
    if (result.errors) return result.errors
    return redirect('/events')
  }

  const parsed = parseEventForm(form)
  if (!parsed.success) return toFormErrors(parsed.error)
  const result = await catchApiError(() =>
    unwrap(api.events[':id'].$put({ param, json: parsed.data })),
  )
  if (result.errors) return result.errors

  // 削除を先に済ませてから追加する（個数の上限に収まるように）。失敗しても保存は取り消さず、詳細ページで知らせる
  const failedRemovals = await removeAttachments(
    params.eventId,
    readTexts(form, 'removeAttachmentIds'),
  )
  const failedUploads = await uploadAttachments(params.eventId, readFiles(form, 'files'))
  const failedCount = failedRemovals + failedUploads.length
  return redirect(buildSavedEventUrl(params.eventId, failedCount))
}

/** 添付ファイルを順に削除し、失敗した件数を返す（1つ失敗しても残りは続ける） */
async function removeAttachments(eventId: string, attachmentIds: string[]): Promise<number> {
  let failedCount = 0
  for (const attachmentId of attachmentIds) {
    const result = await catchApiError(() =>
      unwrap(
        api.events[':id'].attachments[':attachmentId'].$delete({
          param: { id: eventId, attachmentId },
        }),
      ),
    )
    if (result.errors) failedCount++
  }
  return failedCount
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

export default function EditEventPage({ loaderData, actionData }: Route.ComponentProps) {
  const { event, members, categories } = loaderData
  const navigation = useNavigation()
  const submit = useSubmit()
  const deleting = navigation.formData?.get('intent') === 'delete'

  const onDelete = () => {
    if (confirm(`「${event.title}」を削除しますか？出欠や持ち物の記録も削除されます。`)) {
      submit({ intent: 'delete' }, { method: 'post' })
    }
  }

  return (
    <>
      <PageHeader title="イベントを編集" back={{ to: `/events/${event.id}`, label: event.title }} />
      <EventForm
        defaultValue={{ ...event, targetUserIds: event.targetUsers.map((user) => user.id) }}
        attachments={event.attachments}
        eventId={event.id}
        categories={categories}
        members={members}
        errors={actionData}
        submitting={navigation.state === 'submitting' && !deleting}
        submitLabel="保存する"
        secondaryActions={
          <>
            <Button variant="danger" onClick={onDelete} loading={deleting}>
              <TrashIcon size={16} />
              削除
            </Button>
            <ButtonLink to={`/events/${event.id}`} variant="ghost">
              キャンセル
            </ButtonLink>
          </>
        }
      />
    </>
  )
}
