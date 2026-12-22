import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import {
  availabilitySchema,
  eventInputSchema,
  itemInputSchema,
  itemUpdateSchema,
  rsvpSchema,
  shiftJoinSchema,
  summaryWriterSchema,
} from '@edtc/shared'
import { hc } from 'hono/client'
import { z } from 'zod'
import app, { type AppType } from '../../app'
import type { Bindings } from '../../env'
import { createInternalSessionCookie } from '../auth/session'
import type { McpProps } from './authorize'

/**
 * /mcp。OAuthProvider がトークンを確かめてから呼ぶ（ctx.props にトークンのユーザー ID が入っている）。
 * ツールは今の API を Worker の中から、そのユーザーとして呼ぶだけにする。
 * 入力の検証・権限・通知は API がそのまま行うので、ここに業務ロジックを書かない
 */
export const mcpHandler = {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext) {
    // props は許可したときに入れたもの（authorize.ts の completeAuthorization）
    const { userId } = ctx.props as McpProps
    const api = await createApiClient(env, ctx, userId)
    return createMcpHandler(() => createServer(api)).fetch(request)
  },
}

/** client の lib/api.ts と同じ型付きクライアント。ネットワークには出ず、同じ Worker の app.fetch を直接呼ぶ */
async function createApiClient(env: Bindings, ctx: ExecutionContext, userId: string) {
  const cookie = await createInternalSessionCookie(env.JWT_SECRET, userId)
  return hc<AppType>(env.FRONTEND_URL, {
    // csrf ミドルウェアは本文のない DELETE も Origin を確かめるので、画面からの呼び出しと同じ Origin を付ける
    headers: { Cookie: cookie, Origin: new URL(env.FRONTEND_URL).origin },
    fetch: (input: RequestInfo | URL, init?: RequestInit) =>
      app.fetch(new Request(input, init), env, ctx),
  }).api
}

type Api = Awaited<ReturnType<typeof createApiClient>>

const input = eventInputSchema.shape

/**
 * update_event の入力。全項目を省略可にする。
 * .default のある項目（報告書・対象者・シフト）は外しておかないと、渡されなかったときに既定値が入って今の値を上書きしてしまう
 */
const eventEditSchema = z
  .object({
    ...input,
    reportMode: input.reportMode.removeDefault(),
    targetDivisions: input.targetDivisions.removeDefault(),
    targetUserIds: input.targetUserIds.removeDefault(),
    hasShifts: input.hasShifts.removeDefault(),
    shiftStartHour: input.shiftStartHour.removeDefault(),
    shiftEndHour: input.shiftEndHour.removeDefault(),
    shiftSplitHour: input.shiftSplitHour.removeDefault(),
  })
  .partial()

function createServer(api: Api) {
  const server = new McpServer({ name: 'edtc-dashboard', version: '1.0.0' })

  server.registerTool(
    'list_events',
    {
      title: 'イベントの一覧',
      description:
        'EDTC のイベントの一覧。' +
        '日時は日本時間の YYYY-MM-DDTHH:mm。' +
        'myStatus は自分の出欠（going: 参加 / maybe: 未定 / declined: 不参加 / null: 未回答）。' +
        'isTarget は自分が対象か。' +
        '最大 200 件（past は 50 件）。scope も from・to も渡さないと古い順に 200 件までなので、最近のものは scope か from で絞る。',
      inputSchema: z.object({
        scope: z
          .enum(['upcoming', 'past'])
          .optional()
          .describe('upcoming: これから（終了していない）/ past: 終了した直近 50 件'),
        from: z.iso.date().optional().describe('開始日がこの日以降（YYYY-MM-DD）'),
        to: z.iso.date().optional().describe('開始日がこの日以前（YYYY-MM-DD）'),
      }),
      annotations: { readOnlyHint: true },
    },
    async (query) => buildToolResult(await api.events.$get({ query })),
  )

  server.registerTool(
    'get_event',
    {
      title: 'イベントの詳細',
      description:
        'イベント 1 件の詳細。' +
        '参加者と出欠、未回答の対象者(pending)、持ち物、シフト、報告書(簡易/個人/まとめ)の状況を含む。' +
        'pending が入るのは対象者を絞ったイベントだけで、全員向けのイベントでは常に空（未回答の人は分からない）。' +
        'canManage は自分が編集できるか。',
      inputSchema: z.object({ eventId: z.string().min(1).describe('list_events の id') }),
      annotations: { readOnlyHint: true },
    },
    async ({ eventId }) =>
      buildToolResult(await api.events[':id'].$get({ param: { id: eventId } })),
  )

  server.registerTool(
    'list_event_categories',
    {
      title: 'イベントの種類の一覧',
      description:
        'イベントの種類(学内・外イベント/レク/ミーティングなど)。' +
        'イベントを登録するときは、この id を category に使う。',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => buildToolResult(await api.events.categories.$get()),
  )

  server.registerTool(
    'list_members',
    {
      title: 'メンバーの一覧',
      description:
        'EDTC のメンバーの一覧（id・姓名・所属部署 divisions だけ）。イベントの対象者（targetUserIds）や担当者を指定するときは、この id を使う。',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => buildToolResult(await api.members.$get()),
  )

  server.registerTool(
    'create_event',
    {
      title: 'イベントを登録',
      description: [
        'イベントを新規登録する。' +
          '登録すると Discord に通知が送られ、作成した人は参加扱いになる。登録の前に内容をユーザーに見せて確認を取ること。',
        '入力は画面のイベント作成フォームと同じ:',
        '- category: list_event_categories の id',
        '- startsAt / endsAt / rsvpDeadline: 日本時間の YYYY-MM-DDTHH:mm。endsAt・rsvpDeadline（出欠の回答期限）は無ければ null',
        '- description・location: 無ければ空文字',
        '- capacity（定員）・fee（参加費、円）: 無ければ null',
        '- reportMode: full（活動報告書とまとめ報告書）/ light（簡易報告書）/ none（書かない）',
        '- targetDivisions・targetUserIds: 対象の部署・メンバー ID。どちらも空なら全員向け',
        '- hasShifts と shift*Hour: 文化祭の店番などのシフト。普段は false のまま。true なら shiftStartHour・shiftEndHour（0〜24 の時）が必須で、shiftSplitHour を入れると午前・午後の枠に分かれる（null なら 1 日 1 枠）。組めるのは 7 日まで',
        '登録できたら id が返る。get_event で中身を確かめられる。',
      ].join('\n'),
      inputSchema: eventInputSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    },
    async (json) => buildToolResult(await api.events.$post({ json })),
  )

  server.registerTool(
    'update_event',
    {
      title: 'イベントを修正',
      description: [
        'イベントの内容を直す。変えたい項目だけを渡せば、ほかの項目は今の値のまま残る。各項目の意味は create_event と同じ。編集できるのはイベントを作った人と管理者だけ。修正しても Discord には通知されない。',
        '日時は日本時間の YYYY-MM-DDTHH:mm。endsAt・rsvpDeadline・capacity・fee を消すときは null。',
        'targetDivisions・targetUserIds は渡した内容に置き換わる（1 人足すときは今の対象者に足したものを渡す）。どちらも空なら全員向け。メンバーの ID は list_members で調べる。',
        'シフトの時間帯や日付を変えると、画面で変えたときと同じく枠が作り直される。入っていた人は同じ日の同じ枠（午前・午後）に移り、移る先のない人は外れる。hasShifts を false にすると枠と入っていた人が消える。',
      ].join('\n'),
      inputSchema: eventEditSchema.extend({
        eventId: z.string().min(1).describe('list_events の id'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ eventId, ...changes }) => {
      const param = { id: eventId }
      const current = await api.events[':id'].$get({ param })
      if (current.status !== 200) return buildToolResult(current)
      const { event } = await current.json()
      // PUT は全項目を置き換えるので、今の値に変えたい項目だけを重ねて送る
      const json = {
        title: event.title,
        category: event.category,
        reportMode: event.reportMode,
        description: event.description,
        location: event.location,
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        rsvpDeadline: event.rsvpDeadline,
        capacity: event.capacity,
        fee: event.fee,
        targetDivisions: event.targetDivisions,
        targetUserIds: event.targetUsers.map((user) => user.id),
        hasShifts: event.hasShifts,
        shiftStartHour: event.shiftStartHour,
        shiftEndHour: event.shiftEndHour,
        shiftSplitHour: event.shiftSplitHour,
        ...changes,
      }
      return buildToolResult(await api.events[':id'].$put({ param, json }))
    },
  )

  server.registerTool(
    'set_rsvp',
    {
      title: '出欠を回答',
      description: [
        '自分の出欠を回答する（回答し直しも同じ）。status は going: 参加 / maybe: 未定 / declined: 不参加。',
        '回答期限（rsvpDeadline）を過ぎると、主催者・管理者以外は回答できない。ただし、まだ一度も回答していない人は、イベントが始まった後なら回答できる（後から報告書を書けるようにするため）。定員に達していると参加にはできない。',
        'declined にすると、そのイベントで担当していた持ち物・シフトと、まとめ報告書の指名から外れる（まとめ報告書を書き始めていれば担当のまま）。',
      ].join('\n'),
      inputSchema: rsvpSchema.extend({
        eventId: z.string().min(1).describe('list_events の id'),
        comment: rsvpSchema.shape.comment
          .default('')
          .describe(
            '主催者へのひとこと（200 文字まで）。省略すると空になり、前に書いたコメントも消える',
          ),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ eventId, ...json }) =>
      buildToolResult(await api.events[':id'].rsvp.$put({ param: { id: eventId }, json })),
  )

  server.registerTool(
    'delete_event',
    {
      title: 'イベントを削除',
      description: [
        'イベントを削除する。消せるのはイベントを作った人と管理者だけ。',
        '出欠・持ち物・シフト・添付ファイル・活動報告書・まとめ報告書・簡易報告書もまとめて消え、元に戻せない。',
        '呼ぶ前に、消すイベントのタイトルと日時をユーザーに見せて確認を取ること。',
      ].join('\n'),
      inputSchema: z.object({ eventId: z.string().min(1).describe('list_events の id') }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ eventId }) =>
      buildToolResult(await api.events[':id'].$delete({ param: { id: eventId } })),
  )

  const itemIds = {
    eventId: z.string().min(1).describe('list_events の id'),
    itemId: z.string().min(1).describe('get_event の items[].id'),
  }

  server.registerTool(
    'add_item',
    {
      title: '持ち物を追加',
      description: [
        'イベントに持ち物を追加する。追加できるのはイベントを作った人と管理者だけ。今の持ち物は get_event の items で見られる。',
        'kind は personal: 全員が各自持ってくるもの（担当者なし）/ shared: 誰か 1 人が用意するもの。',
        'assigneeId は shared の担当者のメンバー ID（list_members の id）。未定なら null か省略。',
      ].join('\n'),
      inputSchema: itemInputSchema.extend({
        eventId: itemIds.eventId,
        note: itemInputSchema.shape.note.default('').describe('メモ（200 文字まで）'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ eventId, ...json }) =>
      buildToolResult(await api.events[':id'].items.$post({ param: { id: eventId }, json })),
  )

  server.registerTool(
    'update_item',
    {
      title: '持ち物を更新',
      description: [
        '持ち物を直す。変えたい項目だけを渡す。',
        'イベントを作った人と管理者は全項目を変えられる。それ以外のメンバーは、shared の持ち物を自分が担当する（assigneeId に自分の ID）・やめる（null）と、自分の担当分の prepared（準備済み）だけ変えられる。',
        '自分の ID は list_members から本人の姓名で探す（どれが自分かは返らないので、姓名が分からなければユーザーに聞く）。',
      ].join('\n'),
      inputSchema: itemUpdateSchema.extend(itemIds),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ eventId, itemId, ...json }) =>
      buildToolResult(
        await api.events[':id'].items[':itemId'].$patch({ param: { id: eventId, itemId }, json }),
      ),
  )

  server.registerTool(
    'delete_item',
    {
      title: '持ち物を削除',
      description: '持ち物を消す。消せるのはイベントを作った人と管理者だけ。',
      inputSchema: z.object(itemIds),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ eventId, itemId }) =>
      buildToolResult(
        await api.events[':id'].items[':itemId'].$delete({ param: { id: eventId, itemId } }),
      ),
  )

  server.registerTool(
    'list_my_items',
    {
      title: '自分の担当の持ち物',
      description: '自分が担当している、これからのイベントの持ち物（prepared は準備済みか）。',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => buildToolResult(await api.events['my-items'].$get()),
  )

  server.registerTool(
    'join_shift',
    {
      title: 'シフトに入る・外れる',
      description: [
        '自分がシフトの枠に入る（joined: true）か外れる（false）。枠は get_event の shifts で見られる（members は入っている人）。',
        '入れるのは出欠を going か maybe で回答した人だけ。同じ時間帯の別の枠には同時に入れない。',
      ].join('\n'),
      inputSchema: shiftJoinSchema.extend({
        eventId: z.string().min(1).describe('list_events の id'),
        shiftId: z.string().min(1).describe('get_event の shifts[].id'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ eventId, shiftId, ...json }) =>
      buildToolResult(
        await api.events[':id'].shifts[':shiftId'].me.$put({
          param: { id: eventId, shiftId },
          json,
        }),
      ),
  )

  server.registerTool(
    'set_shift_unavailable',
    {
      title: 'シフト中の出られない時間を設定',
      description: [
        '自分が入っているシフトの中で、出られない時間を 1 時間ごとに指定する。今の指定は丸ごと置き換わる（全部出られるなら空配列）。',
        'unavailable の各要素はその 1 時間の開始で、日本時間の YYYY-MM-DDTHH:00。入っていないシフトの時間は無視される。',
        '今の指定は get_event の participants のうち、userId が自分の行の unavailable で見られる（自分の ID は list_members から本人の姓名で探す）。',
      ].join('\n'),
      inputSchema: availabilitySchema.extend({
        eventId: z.string().min(1).describe('list_events の id'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ eventId, ...json }) =>
      buildToolResult(
        await api.events[':id'].shifts.availability.$put({ param: { id: eventId }, json }),
      ),
  )

  server.registerTool(
    'list_my_shifts',
    {
      title: '自分のシフト',
      description: '自分が入っている、これからのシフト。日時は日本時間の YYYY-MM-DDTHH:mm。',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => buildToolResult(await api.events['my-shifts'].$get()),
  )

  server.registerTool(
    'set_summary_writer',
    {
      title: 'まとめ報告書の担当者を指名',
      description: [
        'イベントのまとめ報告書を書く人を指名する（userId に null で未定に戻す。すでに書き始めた人がいれば、その人が担当のまま）。指名できるのはイベントを作った人と管理者だけ。',
        '選べるのは出欠が参加（going）か、出席の記録がある参加者だけ（get_event の participants の userId）。',
        '書きかけのまとめ報告書は新しい担当者に引き継がれる（所属部署と承認者は選び直しになる）。提出済みなら変更できない。',
        '今の担当者は get_event の summary.writer（指名は summary.assignedId）で見られる。',
      ].join('\n'),
      inputSchema: summaryWriterSchema.extend({
        eventId: z.string().min(1).describe('list_events の id'),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ eventId, ...json }) =>
      buildToolResult(
        await api.events[':id']['summary-writer'].$put({ param: { id: eventId }, json }),
      ),
  )

  server.registerTool(
    'get_report',
    {
      title: '報告書を読む',
      description: [
        '活動報告書・まとめ報告書の中身（kind が activity か summary）と、承認の流れ・確認者のコメント。',
        'id は get_event の reports[].id（承認済みの活動報告書）・summary.report.id（まとめ報告書）・myReport.id、list_my_reports の id、list_report_status の reportId。',
        '承認済みはメンバー全員、それ以外は書いた本人と承認する役職者だけが読める（下書きは本人だけ）。読めない報告書は「見つかりません」のエラーになる。写真と年間報告書は読めない。簡易報告書は get_event の lightReports にある。',
      ].join('\n'),
      inputSchema: z.object({ reportId: z.string().min(1).describe('報告書の id') }),
      annotations: { readOnlyHint: true },
    },
    async ({ reportId }) =>
      buildToolResult(await api.reports[':id'].$get({ param: { id: reportId } })),
  )

  server.registerTool(
    'list_my_reports',
    {
      title: '自分の報告書の一覧',
      description:
        '自分が書いた活動報告書・まとめ報告書の一覧（下書き・提出済み・差し戻し・承認済み）。年間報告書と簡易報告書は含まない。中身は get_report で読む。',
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => buildToolResult(await api.reports.mine.$get()),
  )

  server.registerTool(
    'list_report_status',
    {
      title: '報告書の提出状況',
      description: [
        '始まったイベント（reportMode が full のもの、新しい順に 20 件）ごとの、報告書の提出状況。画面の「提出状況」と同じ内容。',
        'members は対象の参加者 1 人ずつの活動報告書の status（submitted: 確認待ち / rejected: 差し戻し / approved: 承認済み / null: 未提出。下書きも null）。isSummaryWriter の人はまとめ報告書の担当者なので、活動報告書は書かなくてよい。',
        'summary はまとめ報告書の担当者と status。中身は reportId があれば get_report で読める（承認済みと自分のものだけ）。',
      ].join('\n'),
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true },
    },
    async () => buildToolResult(await api.reports.status.$get()),
  )

  return server
}

/** API のレスポンスをツールの結果にする。失敗したら API のエラーメッセージ（日本語）をそのまま AI に見せる */
async function buildToolResult(response: {
  ok: boolean
  status: number
  json(): Promise<unknown>
}) {
  const body: unknown = await response.json()
  if (!response.ok) {
    const text = formatApiError(body, response.status)
    return { isError: true, content: [{ type: 'text' as const, text }] }
  }

  // JSON.stringify の 2 つ目に関数を渡すと、値を 1 つずつその関数に通してから文字列にする
  const text = JSON.stringify(body, pickMemberBasics)
  return { content: [{ type: 'text' as const, text }] }
}

/** API のエラーを文章にする。入力の誤りは、AI がどこを直せばよいかわかるように、項目ごと(fieldErrors)に並べる */
function formatApiError(body: unknown, status: number): string {
  const { error, fieldErrors = {} } = body as {
    error?: string
    fieldErrors?: Record<string, string>
  }
  const lines = [error ?? `API がエラーを返しました (${status})`]
  for (const [field, message] of Object.entries(fieldErrors)) {
    lines.push(`- ${field}: ${message}`)
  }
  return lines.join('\n')
}

/** MCP で AI に渡してよいメンバーの項目。Discord のユーザー ID・姓名・部署だけにする */
const MEMBER_KEYS = ['id', 'lastName', 'firstName', 'divisions']

/**
 * メンバーの情報（姓名を持つオブジェクト）は MEMBER_KEYS の項目だけ残し、ほかの値はそのまま返す。
 * レスポンスは AI のプロバイダーに送られるので、他のメンバーのニックネーム・Discord の名前・学籍番号・プロフィールなどは出さない
 */
function pickMemberBasics(_key: string, value: unknown) {
  if (typeof value !== 'object' || value === null) return value

  const isMember = 'lastName' in value && 'firstName' in value
  if (!isMember) return value

  const basics = Object.entries(value).filter(([key]) => MEMBER_KEYS.includes(key))
  return Object.fromEntries(basics)
}
