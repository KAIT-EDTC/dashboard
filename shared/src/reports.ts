import type { Division } from './divisions'

/**
 * 活動報告書（旧: シン・活動報告書.xlsx）。
 * 活動日時・活動名・実施場所はイベントから自動で入り、本人は役割・内容・振り返りを書く
 */
export const REPORT_STATUSES = ['draft', 'submitted', 'approved', 'rejected'] as const
export type ReportStatus = (typeof REPORT_STATUSES)[number]
export const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  draft: '下書き',
  submitted: '承認待ち',
  approved: '承認済み',
  rejected: '修正依頼',
}

/**
 * 報告書の種類。
 * activity: 参加者それぞれが書く活動報告書
 * summary: イベントごとに担当者1人が書くまとめ報告書（旧: シン・まとめ報告書.xlsx）。全員の活動報告書が提出されたら提出できる
 */
export const REPORT_KINDS = ['activity', 'summary'] as const
export type ReportKind = (typeof REPORT_KINDS)[number]
export const REPORT_KIND_LABELS: Record<ReportKind, string> = {
  activity: '活動報告書',
  summary: 'まとめ報告書',
}
/** 本人が書き直せる状態（下書き・修正依頼） */
export const EDITABLE_REPORT_STATUSES: readonly ReportStatus[] = ['draft', 'rejected']
export const isEditableStatus = (status: ReportStatus) => EDITABLE_REPORT_STATUSES.includes(status)

/** 役割（講師・講師補助・展示説明員など。自由記述・任意）の上限 */
export const REPORT_ROLE_MAX = 30

/** 本人が書く項目 */
export const REPORT_FIELDS = [
  'division',
  'role',
  'content',
  'reflection',
  'rating',
  'notes',
] as const
export type ReportField = (typeof REPORT_FIELDS)[number]
export const REPORT_FIELD_LABELS: Record<ReportField, string> = {
  division: '所属部署',
  role: '役割',
  content: '活動内容',
  reflection: '事後報告',
  rating: '活動評価',
  notes: '伝言事項・特記事項',
}

/** まとめ報告書で担当者が書く項目 */
export const SUMMARY_FIELDS = [
  'division',
  'content',
  'hosting',
  'analyses',
  'overview',
  'impressions',
  'rating',
  'notes',
] as const
export type SummaryField = (typeof SUMMARY_FIELDS)[number]
export const SUMMARY_FIELD_LABELS: Record<SummaryField, string> = {
  division: '所属部署',
  content: '活動内容',
  hosting: '主催・参加',
  analyses: '自己分析',
  overview: '総評',
  impressions: '所感',
  rating: '総合評価',
  notes: '特記事項',
}

/** EDTCが主催した活動か、ほかの団体の活動に参加したか */
export const HOSTINGS = ['host', 'guest'] as const
export type Hosting = (typeof HOSTINGS)[number]
export const HOSTING_LABELS: Record<Hosting, string> = { host: '主催', guest: '参加' }

/** 範囲を選んでコメントできる文章の項目（番号はこの順に振る）。activities 以降は年間報告書の項目 */
export const COMMENTABLE_FIELDS = [
  'content',
  'reflection',
  'overview',
  'impressions',
  'notes',
  'activities',
  'learnings',
  'outlook',
] as const
export type CommentableField = (typeof COMMENTABLE_FIELDS)[number]
/** 種類ごとの、範囲コメントできる項目 */
export const COMMENTABLE_FIELDS_BY_KIND: Record<ReportKind, readonly CommentableField[]> = {
  activity: ['content', 'reflection', 'notes'],
  summary: ['content', 'overview', 'impressions', 'notes'],
}

/** 文字数の上限 */
export const REPORT_LIMITS = {
  content: { max: 1000 },
  /** 事後報告は提出時に min 字以上（まとめ報告書の自己分析の元になるため） */
  reflection: { min: 100, max: 500 },
  notes: { max: 500 },
  reviewComment: { max: 500 },
  /** 1回の差し戻しで付けられる範囲コメントの数 */
  inlineComments: { max: 30 },
} as const

/** まとめ報告書の文字数の上限（Excel様式の欄の大きさに合わせる） */
export const SUMMARY_LIMITS = {
  /** 活動内容は様式の「・」の行の数まで */
  content: { max: 300, lines: 3 },
  /** 1人分の自己分析 */
  analysis: { min: 100, max: 300 },
  overview: { max: 314 },
  impressions: { max: 611 },
  notes: { max: 300 },
  /** 活動写真（様式の「図1. 活動写真」の枠に横一列で並べる） */
  photos: { max: 3, maxBytes: 1_500_000 },
} as const

/** 提出状況タブに出す、始まったイベントの数（新しい順） */
export const SUBMISSION_STATUS_EVENT_LIMIT = 20

/** 活動評価（1: 悪 〜 5: 良） */
export const RATING_MIN = 1
export const RATING_MAX = 5
export const RATING_LABELS = { min: '悪', max: '良' } as const

/**
 * 簡易報告書: 事後報告だけを書く軽い報告書。文字数の上限はなく、承認もない（書くとすぐイベントページに名前付きで載り、本人はいつでも直せる・消せる）。
 * 書くかはイベントの種類ごとに「イベント設定」で決める（活動報告書・まとめ報告書とはどちらか一方）。
 * これは文字数の上限ではなく、1行に保存できる大きさを超えないための歯止め（画面には出さない）
 */
export const LIGHT_REPORT_MAX = 50_000

/** 文字数。サロゲートペア（絵文字など）も1文字と数え、前後の空白は数えない */
export function countChars(value: string): number {
  return [...value.trim()].length
}

// ---------------------------------------------------------------------------
// 承認の流れ
// ---------------------------------------------------------------------------

/** 部署をまたぐ役職（管理者が「ユーザー管理」で決める） */
export const OFFICERS = ['representative', 'general_manager'] as const
export type Officer = (typeof OFFICERS)[number]
export const OFFICER_LABELS: Record<Officer, string> = {
  representative: '代表',
  general_manager: '本部長',
}

/** 役職者（部署長・本部長・代表のどれか） */
export type Position = { officer: Officer | null; headOf: Division[] }
export const isLeader = (user: Position) => !!user.officer || user.headOf.length > 0

/** 部署長の表示（営業部長 など） */
export const formatDivisionHead = (division: Division) => `${division}長`

/** 役職の表示（代表・本部長・営業部長 など） */
export function listPositionLabels(user: Position): string[] {
  const divisionHeadLabels = user.headOf.map(formatDivisionHead)
  if (!user.officer) return divisionHeadLabels
  return [OFFICER_LABELS[user.officer], ...divisionHeadLabels]
}

/**
 * 承認の段階。
 * division_head: 報告書で選んだ所属部署の部署長（部員の報告書）
 * designated: 提出者が選んだ承認者1人（部署長の報告書。自分以外の本部長・代表から選ぶ）
 */
export const APPROVAL_STEPS = ['division_head', 'designated'] as const
export type ApprovalStep = (typeof APPROVAL_STEPS)[number]
export const APPROVAL_STEP_LABELS: Record<ApprovalStep, string> = {
  division_head: '部署長',
  designated: '承認者',
}

/** 部署長か（承認者を自分で選ぶ立場） */
export const isDivisionHead = (user: Position) => user.headOf.length > 0

/** 本部長・代表か（部署長の報告書を承認できる） */
export const isOfficer = (user: Position) => !!user.officer

/**
 * 提出者の立場から承認の流れを決める。
 * 副部長・本部長・代表を含むすべてのメンバーは所属部署の部署長、部署長は自分以外の本部長か代表から選んだ承認者
 */
export function decideApprovalSteps(author: Position): ApprovalStep[] {
  return isDivisionHead(author) ? ['designated'] : ['division_head']
}

/** その段階を承認できるか（自分の報告書かどうかは呼び出し側で確認する） */
export function canApproveStep(
  reviewer: Position & { id: string },
  step: ApprovalStep,
  report: { division: Division | null; approverId: string | null },
): boolean {
  if (step === 'designated') return !!report.approverId && report.approverId === reviewer.id
  return !!report.division && reviewer.headOf.includes(report.division)
}
