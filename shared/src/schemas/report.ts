import { z } from 'zod'
import { DIVISIONS } from '../divisions'
import {
  COMMENTABLE_FIELDS,
  countChars,
  HOSTINGS,
  LIGHT_REPORT_MAX,
  RATING_MAX,
  RATING_MIN,
  REPORT_FIELD_LABELS,
  REPORT_LIMITS,
  REPORT_ROLE_MAX,
  SUMMARY_FIELD_LABELS,
  SUMMARY_LIMITS,
} from '../reports'

const buildTextSchema = (label: string, max: number) =>
  z
    .string()
    .trim()
    .refine((text) => countChars(text) <= max, `${label}は${max}文字以内にしてください`)

/** 活動報告書の文章の項目 */
const buildReportTextSchema = (field: 'content' | 'reflection' | 'notes') =>
  buildTextSchema(REPORT_FIELD_LABELS[field], REPORT_LIMITS[field].max)

const rating = z.number().int().min(RATING_MIN).max(RATING_MAX)

/** 下書き保存。上限だけ確認し、未入力でもよい */
export const reportDraftSchema = z.object({
  division: z.enum(DIVISIONS).nullable(),
  role: z
    .string()
    .trim()
    .max(REPORT_ROLE_MAX, `役割は${REPORT_ROLE_MAX}文字以内にしてください`)
    .default(''),
  content: buildReportTextSchema('content'),
  reflection: buildReportTextSchema('reflection'),
  rating: rating.nullable(),
  notes: buildReportTextSchema('notes'),
  /** 部署長が選ぶ承認者（部署長以外は不要） */
  approverId: z.string().min(1).nullable(),
})
export type ReportDraftInput = z.input<typeof reportDraftSchema>

/** 提出。必須項目と事後報告の最低文字数も確認する */
export const reportSubmitSchema = reportDraftSchema.extend({
  division: z.enum(DIVISIONS, `${REPORT_FIELD_LABELS.division}を選んでください`),
  role: reportDraftSchema.shape.role.refine(
    (role) => role.length > 0,
    `${REPORT_FIELD_LABELS.role}を入力してください`,
  ),
  content: reportDraftSchema.shape.content.refine(
    (content) => content.length > 0,
    `${REPORT_FIELD_LABELS.content}を入力してください`,
  ),
  reflection: reportDraftSchema.shape.reflection
    .refine(
      (reflection) => reflection.length > 0,
      `${REPORT_FIELD_LABELS.reflection}を入力してください`,
    )
    .refine(
      (reflection) =>
        reflection.length === 0 || countChars(reflection) >= REPORT_LIMITS.reflection.min,
      `${REPORT_FIELD_LABELS.reflection}は${REPORT_LIMITS.reflection.min}文字以上にしてください`,
    ),
  rating: rating
    .nullable()
    .refine((value) => value !== null, `${REPORT_FIELD_LABELS.rating}を選んでください`),
})

/** 新しく作るとき（イベント選択後の作成ページから） */
export const reportCreateSchema = reportDraftSchema.extend({ eventId: z.string().min(1) })

// --- まとめ報告書 -------------------------------------------------------------

/** 参加者1人分の自己分析 */
const analysis = z.object({
  userId: z.string().min(1),
  text: buildTextSchema(SUMMARY_FIELD_LABELS.analyses, SUMMARY_LIMITS.analysis.max),
})
const analysisMinMessage = `自己分析は${SUMMARY_LIMITS.analysis.min}文字以上にしてください`

/** 下書き保存。上限だけ確認し、未入力でもよい */
export const summaryDraftSchema = z.object({
  division: z.enum(DIVISIONS).nullable(),
  content: buildTextSchema(SUMMARY_FIELD_LABELS.content, SUMMARY_LIMITS.content.max).refine(
    (content) => content.split('\n').length <= SUMMARY_LIMITS.content.lines,
    `活動内容は${SUMMARY_LIMITS.content.lines}行以内にしてください`,
  ),
  hosting: z.enum(HOSTINGS).nullable(),
  analyses: z.array(analysis).max(200),
  overview: buildTextSchema(SUMMARY_FIELD_LABELS.overview, SUMMARY_LIMITS.overview.max),
  impressions: buildTextSchema(SUMMARY_FIELD_LABELS.impressions, SUMMARY_LIMITS.impressions.max),
  rating: rating.nullable(),
  notes: buildTextSchema(SUMMARY_FIELD_LABELS.notes, SUMMARY_LIMITS.notes.max),
  approverId: z.string().min(1).nullable(),
})
export type SummaryDraftInput = z.input<typeof summaryDraftSchema>

/** 提出。必須項目を確認する（参加者全員の自己分析と活動報告書の提出はサーバーで確認する） */
export const summarySubmitSchema = summaryDraftSchema.extend({
  division: z.enum(DIVISIONS, '所属部署を選んでください'),
  content: summaryDraftSchema.shape.content.refine(
    (content) => content.length > 0,
    '活動内容を入力してください',
  ),
  hosting: z.enum(HOSTINGS, '主催か参加かを選んでください'),
  overview: summaryDraftSchema.shape.overview.refine(
    (overview) => overview.length > 0,
    '総評を入力してください',
  ),
  impressions: summaryDraftSchema.shape.impressions.refine(
    (impressions) => impressions.length > 0,
    '所感を入力してください',
  ),
  analyses: z
    .array(
      analysis.extend({
        text: analysis.shape.text.refine(
          (text) => text.length === 0 || countChars(text) >= SUMMARY_LIMITS.analysis.min,
          analysisMinMessage,
        ),
      }),
    )
    .max(200),
  rating: rating.nullable().refine((value) => value !== null, '総合評価を選んでください'),
})

export const summaryCreateSchema = summaryDraftSchema.extend({ eventId: z.string().min(1) })

/** まとめ報告書の担当者の指名。null で未定に戻す */
export const summaryWriterSchema = z.object({ userId: z.string().min(1).nullable() })

// --- 簡易報告書 -----------------------------------------------------------------

/** 簡易報告書（事後報告だけ。承認なし）。文字数の上限は設けない（LIGHT_REPORT_MAX は保存できる大きさの歯止め） */
export const lightReportSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, '事後報告を入力してください')
    .max(LIGHT_REPORT_MAX, '事後報告が長すぎます'),
})
export type LightReportInput = z.input<typeof lightReportSchema>

// --- 確認 -----------------------------------------------------------------------

const reviewComment = z
  .string()
  .trim()
  .refine(
    (comment) => countChars(comment) <= REPORT_LIMITS.reviewComment.max,
    `コメントは${REPORT_LIMITS.reviewComment.max}文字以内にしてください`,
  )

/**
 * 本文の範囲に付ける修正依頼。start / end は項目の文字列上の位置（UTF-16）。
 * suggestion は書き直し案（PRの suggested change のように、本人が1クリックで反映できる）。コメントか書き直し案のどちらかは必須
 */
export const inlineCommentSchema = z
  .object({
    field: z.enum(COMMENTABLE_FIELDS),
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    quote: z.string().min(1).max(2000),
    body: reviewComment,
    suggestion: z.string().max(2000).nullable().default(null),
  })
  .refine((range) => range.end > range.start, { path: ['end'], message: '範囲が正しくありません' })
  .refine((comment) => comment.body.length > 0 || comment.suggestion !== null, {
    path: ['body'],
    message: 'コメントか書き直し案を入力してください',
  })
export type InlineCommentInput = z.input<typeof inlineCommentSchema>

export const reportReviewSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), comment: reviewComment.default('') }),
  z
    .object({
      decision: z.literal('reject'),
      comment: reviewComment,
      comments: z
        .array(inlineCommentSchema)
        .max(REPORT_LIMITS.inlineComments.max, '範囲コメントが多すぎます'),
    })
    .refine((review) => review.comment.length > 0 || review.comments.length > 0, {
      path: ['comment'],
      message: '差し戻すときは、全体へのコメントか範囲コメントを1つ以上付けてください',
    }),
])
export type ReportReviewInput = z.input<typeof reportReviewSchema>
