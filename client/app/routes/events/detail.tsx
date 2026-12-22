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
import { catchApiError, readOptionalText, readText, readTexts, type FormErrors } from '~/lib/form'
import type { Route } from './+types/detail'

export const meta: Route.MetaFunction = ({ loaderData: data }) => [
  { title: `${data?.event.title ?? 'イベント'} | EDTC ダッシュボード` },
]

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  return unwrap(api.events[':id'].$get({ param: { id: params.eventId } }))
}

/**
 * 出欠・持ち物・シフト・参加者の記録など、このページの操作はすべてここへ送られてくる。
 * どの操作かは、各パネルのフォームに入っている intent という名前の値で見分ける
 */
export async function clientAction({
  request,
  params,
}: Route.ClientActionArgs): Promise<FormErrors | { ok: true }> {
  const form = await request.formData()
  const result = await catchApiError(() => sendOperation(params.eventId, form))
  return result.errors ?? { ok: true }
}

/** フォームの内容を、操作（intent）に合った API へ送る */
async function sendOperation(id: string, form: FormData): Promise<unknown> {
  switch (readText(form, 'intent')) {
    // 出欠と参加者の記録
    case 'rsvp': {
      const answer = readText(form, 'status')
      return unwrap(
        api.events[':id'].rsvp.$put({
          param: { id },
          json: {
            status: RSVP_STATUSES.find((status) => status === answer) ?? 'going',
            comment: readText(form, 'comment'),
          },
        }),
      )
    }
    case 'update-participant':
      return unwrap(
        api.events[':id'].participants[':userId'].$patch({
          param: { id, userId: readText(form, 'userId') },
          json: {
            attended: readOptionalBoolean(form, 'attended'),
            paid: readOptionalBoolean(form, 'paid'),
          },
        }),
      )

    // 持ち物
    case 'add-item':
      return unwrap(
        api.events[':id'].items.$post({
          param: { id },
          json: { ...readItemText(form), ...parseBringer(readText(form, 'bringer')) },
        }),
      )
    case 'update-item':
      return unwrap(
        api.events[':id'].items[':itemId'].$patch({
          param: { id, itemId: readText(form, 'itemId') },
          json: readItemChanges(form),
        }),
      )
    case 'delete-item':
      return unwrap(
        api.events[':id'].items[':itemId'].$delete({
          param: { id, itemId: readText(form, 'itemId') },
        }),
      )

    // シフト
    case 'join-shift':
      return unwrap(
        api.events[':id'].shifts[':shiftId'].me.$put({
          param: { id, shiftId: readText(form, 'shiftId') },
          json: { joined: readText(form, 'joined') === 'true' },
        }),
      )
    case 'availability':
      return unwrap(
        api.events[':id'].shifts.availability.$put({
          param: { id },
          json: { unavailable: readTexts(form, 'unavailable') },
        }),
      )

    // 報告書
    case 'summary-writer':
      return unwrap(
        api.events[':id']['summary-writer'].$put({
          param: { id },
          json: { userId: readOptionalText(form, 'userId') },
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

    // 添付ファイル
    case 'upload-attachment': {
      const files = readFiles(form, 'file')
      if (files.length === 0) throw new ApiError(400, 'ファイルを選択してください')
      const failed = await uploadAttachments(id, files)
      if (failed.length > 0) throw new ApiError(400, failed.join('\n'))
      return
    }
    case 'delete-attachment':
      return unwrap(
        api.events[':id'].attachments[':attachmentId'].$delete({
          param: { id, attachmentId: readText(form, 'attachmentId') },
        }),
      )
    default:
      throw new Response('Unknown intent', { status: 400 })
  }
}

/** フォームで送られる値は文字列なので、'true' / 'false' を真偽値に直す。送られていなければ undefined（変更しない） */
function readOptionalBoolean(form: FormData, name: string): boolean | undefined {
  const value = readText(form, name)
  if (value === '') return undefined
  return value === 'true'
}

/** 持ち物のフォームの、名前・数量・メモ */
function readItemText(form: FormData) {
  return {
    name: readText(form, 'name'),
    quantity: Number(readText(form, 'quantity') || 1),
    note: readText(form, 'note'),
  }
}

/** 持ち物の変更。編集のフォームは全項目を、「準備済み」などのボタンは変える項目だけを送るので、送られた項目だけを集める */
function readItemChanges(form: FormData) {
  return {
    ...(form.has('name') && readItemText(form)),
    ...(form.has('bringer') && parseBringer(readText(form, 'bringer'))),
    ...(form.has('assigneeId') && { assigneeId: readOptionalText(form, 'assigneeId') }),
    ...(form.has('prepared') && { prepared: readOptionalBoolean(form, 'prepared') }),
  }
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
