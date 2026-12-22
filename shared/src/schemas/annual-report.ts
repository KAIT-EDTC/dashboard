import { z } from 'zod'
import {
  ANNUAL_REPORT_FIELD_LABELS,
  ANNUAL_REPORT_LIMITS,
  type AnnualReportField,
} from '../annual-reports'
import { DIVISIONS } from '../divisions'
import { countChars } from '../reports'

const { min, max } = ANNUAL_REPORT_LIMITS

/** 下書き。上限だけ確認し、未入力でもよい */
const buildDraftTextSchema = (field: AnnualReportField) =>
  z
    .string()
    .trim()
    .refine(
      (text) => countChars(text) <= max,
      `${ANNUAL_REPORT_FIELD_LABELS[field]}は${max}文字以内にしてください`,
    )

/** 提出。最低文字数も確認する */
const buildSubmitTextSchema = (field: AnnualReportField) =>
  buildDraftTextSchema(field).refine(
    (text) => countChars(text) >= min,
    `${ANNUAL_REPORT_FIELD_LABELS[field]}は${min}文字以上書いてください`,
  )

/** 下書き保存 */
export const annualReportDraftSchema = z.object({
  division: z.enum(DIVISIONS).nullable(),
  activities: buildDraftTextSchema('activities'),
  learnings: buildDraftTextSchema('learnings'),
  outlook: buildDraftTextSchema('outlook'),
  /** 部署長が選ぶ承認者（部署長以外は不要） */
  approverId: z.string().min(1).nullable(),
})
export type AnnualReportDraftInput = z.input<typeof annualReportDraftSchema>

/** 提出。所属部署と、それぞれの項目の文字数（200〜500字）を確認する */
export const annualReportSubmitSchema = annualReportDraftSchema.extend({
  division: z.enum(DIVISIONS, '所属部署を選んでください'),
  activities: buildSubmitTextSchema('activities'),
  learnings: buildSubmitTextSchema('learnings'),
  outlook: buildSubmitTextSchema('outlook'),
})

/** 新しく作るとき（作成ページから）。期限を過ぎた年度の分も作れる */
export const annualReportCreateSchema = annualReportDraftSchema.extend({
  fiscalYear: z.number().int().min(2000).max(2100),
})
