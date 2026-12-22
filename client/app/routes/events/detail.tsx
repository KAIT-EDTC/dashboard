import { isEditableStatus, getNowInJst, RSVP_STATUSES } from '@edtc/shared'
import { Form, useSearchParams } from 'react-router'
import { css } from 'styled-system/css'
import { Button, ButtonLink } from '~/components/ui/Button'
import { EditIcon, FileTextIcon, PenIcon } from '~/components/ui/Icons'
import { PageHeader } from '~/components/ui/PageHeader'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { CategoryBadge } from '~/features/events/EventBadges'
import { Alert } from '~/components/ui/Alert'
import { readFiles, uploadAttachments } from '~/features/events/attachments'
import { EventInfo } from '~/features/events/EventInfo'
import { parseBringer, ItemList } from '~/features/events/ItemList'
import { ParticipantList } from '~/features/events/ParticipantList'
import { RsvpPanel } from '~/features/events/RsvpPanel'
import { ShiftList } from '~/features/events/ShiftList'
import { EventNotices, EventReports } from '~/features/reports/EventReports'
import { EventSummary, SummaryButton } from '~/features/reports/EventSummary'
import { LightReports } from '~/features/reports/LightReports'
import { ApiError, api, unwrap } from '~/lib/api'
import { catchApiError, readText, readTexts, type FormErrors } from '~/lib/form'
import type { Route } from './+types/detail'

export const meta: Route.MetaFunction = ({ loaderData: data }) => [
  { title: `${data?.event.title ?? 'イベント'} | EDTC ダッシュボード` },
]

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  return unwrap(api.events[':id'].$get({ param: { id: params.eventId } }))
}

const parseBoolean = (value: string) => (value === '' ? undefined : value === 'true')
const pickOption = <T extends string>(values: readonly T[], value: string, fallback: T): T =>
  (values as readonly string[]).includes(value) ? (value as T) : fallback

/** 出欠・持ち物・シフト・参加者の記録は、このページの各パネルから intent 付きで送られてくる */
export async function clientAction({
  request,
  params,
}: Route.ClientActionArgs): Promise<FormErrors | { ok: true }> {
  const form = await request.formData()
  const id = params.eventId
  const result = await catchApiError(async () => {
    switch (readText(form, 'intent')) {
      case 'rsvp':
        return unwrap(
          api.events[':id'].rsvp.$put({
            param: { id },
            json: {
              status: pickOption(RSVP_STATUSES, readText(form, 'status'), 'going'),
              comment: readText(form, 'comment'),
            },
          }),
        )
      case 'add-item':
        return unwrap(
          api.events[':id'].items.$post({
            param: { id },
            json: {
              name: readText(form, 'name'),
              ...parseBringer(readText(form, 'bringer')),
              quantity: Number(readText(form, 'quantity') || 1),
              note: readText(form, 'note'),
            },
          }),
        )
      case 'update-item':
        return unwrap(
          api.events[':id'].items[':itemId'].$patch({
            param: { id, itemId: readText(form, 'itemId') },
            json: {
              // 編集モーダルは持ち物・数量・メモをまとめて送る
              ...(form.has('name') && {
                name: readText(form, 'name'),
                quantity: Number(readText(form, 'quantity') || 1),
                note: readText(form, 'note'),
              }),
              ...(form.has('bringer') && parseBringer(readText(form, 'bringer'))),
              ...(form.has('assigneeId') && { assigneeId: readText(form, 'assigneeId') || null }),
              ...(form.has('prepared') && { prepared: parseBoolean(readText(form, 'prepared')) }),
            },
          }),
        )
      case 'availability':
        return unwrap(
          api.events[':id'].shifts.availability.$put({
            param: { id },
            json: { unavailable: readTexts(form, 'unavailable') },
          }),
        )
      case 'join-shift':
        return unwrap(
          api.events[':id'].shifts[':shiftId'].me.$put({
            param: { id, shiftId: readText(form, 'shiftId') },
            json: { joined: readText(form, 'joined') === 'true' },
          }),
        )
      case 'light-report':
        return unwrap(
          api.events[':id']['light-report'].$put({
            param: { id },
            json: { body: readText(form, 'body') },
          }),
        )
      case 'delete-light-report':
        return unwrap(api.events[':id']['light-report'].$delete({ param: { id } }))
      case 'summary-writer':
        return unwrap(
          api.events[':id']['summary-writer'].$put({
            param: { id },
            json: { userId: readText(form, 'userId') || null },
          }),
        )
      case 'delete-item':
        return unwrap(
          api.events[':id'].items[':itemId'].$delete({
            param: { id, itemId: readText(form, 'itemId') },
          }),
        )
      case 'upload-attachment': {
        const files = readFiles(form, 'file')
        if (files.length === 0) throw new ApiError(400, 'ファイルを選択してください')
        const failed = await uploadAttachments(id, files)
        if (failed.length > 0) throw new ApiError(400, failed.join('\n'))
        return { ok: true }
      }
      case 'delete-attachment':
        return unwrap(
          api.events[':id'].attachments[':attachmentId'].$delete({
            param: { id, attachmentId: readText(form, 'attachmentId') },
          }),
        )
      case 'update-participant':
        return unwrap(
          api.events[':id'].participants[':userId'].$patch({
            param: { id, userId: readText(form, 'userId') },
            json: {
              attended: parseBoolean(readText(form, 'attended')),
              paid: parseBoolean(readText(form, 'paid')),
            },
          }),
        )
      default:
        throw new Response('Unknown intent', { status: 400 })
    }
  })
  return result.errors ?? { ok: true }
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

export default function EventDetailPage({ loaderData }: Route.ComponentProps) {
  const {
    event,
    canManage,
    isTarget,
    pending,
    reports,
    myReport,
    canWriteReport,
    summary,
    lightReports,
    canWriteLightReport,
  } = loaderData
  const me = useCurrentUser()
  const [params] = useSearchParams()
  const attachFailed = Number(params.get('attachFailed')) || 0
  const started = event.startsAt <= getNowInJst()

  return (
    <>
      <PageHeader
        title={event.title}
        description={<CategoryBadge label={event.categoryLabel} tone={event.categoryTone} />}
        back={{ to: '/events', label: 'イベント一覧' }}
        actions={
          <>
            {myReport ? (
              <ButtonLink to={`/reports/${myReport.id}`}>
                <FileTextIcon size={16} />
                {isEditableStatus(myReport.status) ? '報告書の続きを書く' : '報告書を見る'}
              </ButtonLink>
            ) : (
              canWriteReport && (
                <ButtonLink to={`/reports/new?eventId=${encodeURIComponent(event.id)}`}>
                  <FileTextIcon size={16} />
                  報告書を書く
                </ButtonLink>
              )
            )}
            {event.reportMode === 'full' && (
              <SummaryButton
                eventId={event.id}
                summary={summary}
                userId={me.id}
                started={started}
              />
            )}
            {/* イベントのタイトルと日付を引き継いだブログの下書きを作る */}
            <Form method="post" action="/blog?index">
              <input type="hidden" name="eventId" value={event.id} />
              <Button type="submit">
                <PenIcon size={16} />
                ブログを書く
              </Button>
            </Form>
            {canManage && (
              <ButtonLink to={`/events/${event.id}/edit`}>
                <EditIcon size={16} />
                編集
              </ButtonLink>
            )}
          </>
        }
      />
      {attachFailed > 0 && (
        <div className={css({ mb: 'lg' })}>
          <Alert tone="warning">{`イベントは保存しましたが、添付ファイルの追加・削除に失敗したものが${attachFailed}件あります。「概要」の添付ファイルを確認して、もう一度操作してください。`}</Alert>
        </div>
      )}
      <div
        className={css({
          display: 'grid',
          gridTemplateColumns: { base: '1fr', lg: '3fr 2fr' },
          gap: 'lg',
          alignItems: 'start',
        })}
      >
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          <EventInfo event={event} userId={me.id} canManage={canManage} />
          <EventNotices reports={reports} />
          {/* 報告書を書かないイベントには出さない（書かない設定にする前の承認済みの報告書は残す） */}
          {event.reportMode === 'full' && (
            <EventSummary event={event} summary={summary} canManage={canManage} started={started} />
          )}
          {started && (event.reportMode === 'full' || reports.length > 0) && (
            <EventReports event={event} reports={reports} />
          )}
          {/* 簡易報告書は事後報告だけで承認がなく、書いた人の名前付きで載る（書かない設定にする前のものは残す） */}
          {started && (event.reportMode === 'light' || lightReports.length > 0) && (
            <LightReports reports={lightReports} userId={me.id} canWrite={canWriteLightReport} />
          )}
          <ShiftList event={event} userId={me.id} />
          <ItemList event={event} userId={me.id} canManage={canManage} />
        </div>
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          <RsvpPanel event={event} userId={me.id} canManage={canManage} isTarget={isTarget} />
          <ParticipantList
            event={event}
            pending={pending}
            canManage={canManage}
            summary={summary}
          />
        </div>
      </div>
    </>
  )
}
