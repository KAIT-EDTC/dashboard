import { relations, sql } from 'drizzle-orm'
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import {
  ANNUAL_REPORT_FIELDS,
  APPROVAL_STEPS,
  BLOG_STATUSES,
  COMMENTABLE_FIELDS,
  EVENT_REPORT_MODES,
  ITEM_KINDS,
  OFFICERS,
  HOSTINGS,
  REPORT_KINDS,
  REPORT_STATUSES,
  RSVP_STATUSES,
  type ApprovalStep,
  type BlogPostContent,
  type BlogCategoryId,
  type CategoryTone,
  type Division,
  type ProfileLinks,
} from '@edtc/shared'

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`

const timestamps = {
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at')
    .notNull()
    .default(nowIso)
    .$onUpdate(() => new Date().toISOString()),
}

// ---------------------------------------------------------------------------
// メンバー
// ---------------------------------------------------------------------------

export const users = sqliteTable('users', {
  /** Discord user ID */
  id: text('id').primaryKey(),
  discordUsername: text('discord_username').notNull(),
  discordAvatar: text('discord_avatar'),
  /** 管理者がダッシュボードの「ユーザー管理」で変更する。最初に登録した人は管理者になる */
  role: text('role', { enum: ['member', 'admin'] })
    .notNull()
    .default('member'),
  /** 部長を務める部署。管理者が「ユーザー管理」で決める */
  headOf: text('head_of', { mode: 'json' })
    .$type<Division[]>()
    .notNull()
    .default(sql`'[]'`),
  /** 代表・本部長。管理者が「ユーザー管理」で決める */
  officer: text('officer', { enum: OFFICERS }),

  lastName: text('last_name').notNull(),
  firstName: text('first_name').notNull(),
  lastNameKana: text('last_name_kana').notNull(),
  firstNameKana: text('first_name_kana').notNull(),
  studentId: text('student_id').notNull(),
  enrollmentYear: integer('enrollment_year').notNull(),
  faculty: text('faculty').notNull(),
  department: text('department').notNull(),

  // 自己紹介（交流ページで公開される）
  nickname: text('nickname').notNull().default(''),
  headline: text('headline').notNull().default(''),
  bio: text('bio').notNull().default(''),
  interests: text('interests', { mode: 'json' })
    .$type<string[]>()
    .notNull()
    .default(sql`'[]'`),
  links: text('links', { mode: 'json' })
    .$type<ProfileLinks>()
    .notNull()
    .default(sql`'{}'`),

  ...timestamps,
})

/** 兼部に対応するため部署は別テーブル */
export const userDivisions = sqliteTable(
  'user_divisions',
  {
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    division: text('division').$type<Division>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.division] })],
)

// ---------------------------------------------------------------------------
// ブログ
// ---------------------------------------------------------------------------

export const blogPosts = sqliteTable(
  'blog_posts',
  {
    id: text('id').primaryKey(),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id),

    // 記事の中身（Markdownとして EDTCHP に PR される）
    title: text('title').notNull().default(''),
    eventDate: text('event_date').notNull().default(''),
    /** 旧ルールの記事ID末尾（廃止。新しい記事では使わない） */
    slug: text('slug').notNull().default(''),
    /** カテゴリID（BLOG_CATEGORIES）。記事IDの末尾になる。未選択は '' */
    category: text('category').$type<BlogCategoryId | ''>().notNull().default(''),
    description: text('description').notNull().default(''),
    authorName: text('author_name').notNull().default(''),
    /** サイトの「ピックアップ」に載せるか */
    pickup: integer('pickup', { mode: 'boolean' }).notNull().default(false),
    thumbnail: text('thumbnail'),
    body: text('body').notNull().default(''),

    // 公開フロー
    status: text('status', { enum: BLOG_STATUSES }).notNull().default('draft'),
    /** 提出時点の内容。PRのブランチは常にこのスナップショットから作り直す */
    submittedContent: text('submitted_content', { mode: 'json' }).$type<BlogPostContent>(),
    /** 提出時点の記事ID（YY-MM-DD-カテゴリ[-連番]）。一度公開したら変更できない */
    articleId: text('article_id'),
    branch: text('branch'),
    prNumber: integer('pr_number'),
    prUrl: text('pr_url'),
    submittedAt: text('submitted_at'),
    publishedAt: text('published_at'),

    ...timestamps,
  },
  (table) => [
    index('blog_posts_author_idx').on(table.authorId),
    index('blog_posts_pr_idx').on(table.prNumber),
  ],
)

/** イベントの種類（活動・ミーティングなど）。名前を変えても id は変わらない */
export const eventCategories = sqliteTable('event_categories', {
  id: text('id').primaryKey(),
  label: text('label').notNull().unique(),
  /** バッジ・カレンダーの色（CATEGORY_TONES の名前か `#rrggbb`） */
  tone: text('tone').$type<CategoryTone>().notNull().default('neutral'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamps.createdAt,
})

/** ブログ提出時にDiscordでメンションするレビュー担当。管理者が「ユーザー管理」で選ぶ */
export const blogReviewers = sqliteTable('blog_reviewers', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamps.createdAt,
})

/**
 * Discord通知の種類ごとのオン/オフと送り先チャンネル（1行だけ。id は常に 1）。行が無ければ「すべてオン・送り先なし」として扱う。
 * チャンネルはBotが送る（管理者が「通知設定」でサーバーのチャンネルから選ぶ）。null の通知は送らない
 */
export const notificationSettings = sqliteTable('notification_settings', {
  id: integer('id').primaryKey(),
  /** イベントの通知を送るチャンネルのID */
  eventChannelId: text('event_channel_id'),
  /** ブログの通知を送るチャンネルのID */
  blogChannelId: text('blog_channel_id'),
  onEventCreated: integer('on_event_created', { mode: 'boolean' }).notNull().default(true),
  onBlogSubmitted: integer('on_blog_submitted', { mode: 'boolean' }).notNull().default(true),
  onBlogPublished: integer('on_blog_published', { mode: 'boolean' }).notNull().default(true),
  onBlogClosed: integer('on_blog_closed', { mode: 'boolean' }).notNull().default(true),
  onBlogFeedback: integer('on_blog_feedback', { mode: 'boolean' }).notNull().default(true),
  /** 活動報告書の通知（チャンネルではなく、関係者へのDM） */
  onReportReviewRequested: integer('on_report_review_requested', { mode: 'boolean' })
    .notNull()
    .default(true),
  onReportReviewed: integer('on_report_reviewed', { mode: 'boolean' }).notNull().default(true),
  updatedAt: timestamps.updatedAt,
})

/**
 * 記事の画像（WebP）。本文からは ./<fileName> で参照し、PRでは記事フォルダに同じ名前で置かれる。
 * D1の行サイズ上限(2MB)に収まるようクライアント側で縮小してから base64 で保存する。
 */
export const blogImages = sqliteTable(
  'blog_images',
  {
    postId: text('post_id')
      .notNull()
      .references(() => blogPosts.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    data: text('data').notNull(),
    size: integer('size').notNull(),
    /** GitHubにアップロード済みのblob SHA（再提出時の再アップロードを省く） */
    gitBlobSha: text('git_blob_sha'),
    createdAt: timestamps.createdAt,
  },
  (table) => [primaryKey({ columns: [table.postId, table.fileName] })],
)

// ---------------------------------------------------------------------------
// イベント
// ---------------------------------------------------------------------------

export const events = sqliteTable(
  'events',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    /** event_categories の id（管理者が増減する。使用中の種類は削除できない） */
    category: text('category').notNull(),
    /** 書く報告書（EVENT_REPORT_MODES）。主催者がイベントごとに決める */
    reportMode: text('report_mode', { enum: EVENT_REPORT_MODES }).notNull().default('full'),
    description: text('description').notNull().default(''),
    location: text('location').notNull().default(''),
    /** 日本時間 YYYY-MM-DDTHH:mm */
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at'),
    rsvpDeadline: text('rsvp_deadline'),
    capacity: integer('capacity'),
    /** 参加費（円） */
    fee: integer('fee'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id),
    /** シフトを組むか。組むときは開始〜終了（時）を区切りで午前と午後に分け、イベントの日ごとにシフトを作る */
    hasShifts: integer('has_shifts', { mode: 'boolean' }).notNull().default(false),
    shiftStartHour: integer('shift_start_hour'),
    shiftEndHour: integer('shift_end_hour'),
    /** 午前と午後の区切り（時）。無ければ分けずに、1日に1つのシフトを作る */
    shiftSplitHour: integer('shift_split_hour'),
    /** まとめ報告書の担当者（主催者が指名する） */
    summaryWriterId: text('summary_writer_id').references(() => users.id, { onDelete: 'set null' }),
    ...timestamps,
  },
  (table) => [index('events_starts_at_idx').on(table.startsAt)],
)

export const eventParticipants = sqliteTable(
  'event_participants',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: text('status', { enum: RSVP_STATUSES }).notNull(),
    comment: text('comment').notNull().default(''),
    /** 当日の出席（主催者が記録） */
    attended: integer('attended', { mode: 'boolean' }).notNull().default(false),
    /** 参加費の支払い（主催者が記録） */
    paid: integer('paid', { mode: 'boolean' }).notNull().default(false),
    /** 入っているシフトの中で出られない時間。1時間ごとに、始まる時刻（YYYY-MM-DDTHH:00）を並べる。本人が指定する */
    unavailable: text('unavailable', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.userId] }),
    index('event_participants_user_idx').on(table.userId),
  ],
)

export const eventItems = sqliteTable(
  'event_items',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: text('kind', { enum: ITEM_KINDS }).notNull(),
    quantity: integer('quantity').notNull().default(1),
    note: text('note').notNull().default(''),
    /** 持ってくる人（未定なら null。全員が持ってくるものは常に null） */
    assigneeId: text('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    prepared: integer('prepared', { mode: 'boolean' }).notNull().default(false),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    index('event_items_event_idx').on(table.eventId),
    index('event_items_assignee_idx').on(table.assigneeId),
  ],
)

/** イベントの添付ファイル。実体は R2（r2Key）にあり、ここにはメタデータだけを持つ */
export const eventAttachments = sqliteTable(
  'event_attachments',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    size: integer('size').notNull(),
    contentType: text('content_type').notNull(),
    r2Key: text('r2_key').notNull(),
    uploadedBy: text('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamps.createdAt,
  },
  (table) => [index('event_attachments_event_idx').on(table.eventId)],
)

/** シフト（文化祭の店番など）。時間帯と持ち場ごとに、入る人を決める */
export const eventShifts = sqliteTable(
  'event_shifts',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    /** 持ち場・担当（例: 受付） */
    label: text('label').notNull(),
    /** 日本時間 YYYY-MM-DDTHH:mm */
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    note: text('note').notNull().default(''),
    createdAt: timestamps.createdAt,
  },
  (table) => [index('event_shifts_event_idx').on(table.eventId, table.startsAt)],
)

/** シフトに入る人。主催者が割り当てるか、参加者が自分で入る */
export const eventShiftMembers = sqliteTable(
  'event_shift_members',
  {
    shiftId: text('shift_id')
      .notNull()
      .references(() => eventShifts.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamps.createdAt,
  },
  (table) => [
    primaryKey({ columns: [table.shiftId, table.userId] }),
    index('event_shift_members_user_idx').on(table.userId),
  ],
)

/**
 * イベントの対象者。対象の部署と個人のどちらも無ければ全員向け。
 * 部署は指定だけを保存し、その時点の部署のメンバーを対象とする（後から部署に入った人も含む）
 */
export const eventTargetDivisions = sqliteTable(
  'event_target_divisions',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    division: text('division').$type<Division>().notNull(),
  },
  (table) => [primaryKey({ columns: [table.eventId, table.division] })],
)

export const eventTargetUsers = sqliteTable(
  'event_target_users',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.userId] }),
    index('event_target_users_user_idx').on(table.userId),
  ],
)

// ---------------------------------------------------------------------------
// 活動報告書
// ---------------------------------------------------------------------------

/**
 * 活動日時・活動名・実施場所はイベントが正なので持たない。
 * 1イベントにつき1人1枚
 */
export const activityReports = sqliteTable(
  'activity_reports',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 活動報告書（参加者それぞれ）か、まとめ報告書（イベントに1つ） */
    kind: text('kind', { enum: REPORT_KINDS }).notNull().default('activity'),
    /** 報告する所属部署。この部署の部長が承認する */
    division: text('division').$type<Division>(),
    /** 活動での役割（講師・講師補助・展示説明員など。書いた人が自由に書く。活動報告書のみ） */
    role: text('role').notNull().default(''),
    /** 活動内容（まとめ報告書では「・」の箇条書き3行まで） */
    content: text('content').notNull().default(''),
    /** 事後報告（活動報告書のみ） */
    reflection: text('reflection').notNull().default(''),
    /** 活動評価・総合評価 1(悪)〜5(良) */
    rating: integer('rating'),
    /** 伝言事項・特記事項。承認後にイベントの連絡事項へ表示される（活動報告書のみ） */
    notes: text('notes').notNull().default(''),

    // --- まとめ報告書のみ ---
    /** 主催か参加か */
    hosting: text('hosting', { enum: HOSTINGS }),
    /** 参加者ごとの自己分析（評価は各自の活動報告書のものを使う） */
    analyses: text('analyses', { mode: 'json' })
      .$type<{ userId: string; text: string }[]>()
      .notNull()
      .default(sql`'[]'`),
    /** 総評 */
    overview: text('overview').notNull().default(''),
    /** 所感 */
    impressions: text('impressions').notNull().default(''),

    status: text('status', { enum: REPORT_STATUSES }).notNull().default('draft'),
    submittedAt: text('submitted_at'),
    /** 提出時に提出者の立場から決めた承認の流れ（部署長以外: 所属部署の部署長 / 部署長: 選んだ承認者） */
    approvalSteps: text('approval_steps', { mode: 'json' })
      .$type<ApprovalStep[]>()
      .notNull()
      .default(sql`'[]'`),
    /** 部署長が選んだ承認者（自分以外の本部長・代表） */
    approverId: text('approver_id').references(() => users.id, { onDelete: 'set null' }),
    /** いま確認している段階（approvalSteps の位置）。承認は1段階だけなので、いつも0 */
    currentStep: integer('current_step').notNull().default(0),
    approvedAt: text('approved_at'),

    ...timestamps,
  },
  (table) => [
    uniqueIndex('activity_reports_event_author_idx').on(table.eventId, table.authorId, table.kind),
    // まとめ報告書はイベントに1つ
    uniqueIndex('activity_reports_event_summary_idx')
      .on(table.eventId)
      .where(sql`kind = 'summary'`),
    index('activity_reports_author_idx').on(table.authorId),
    index('activity_reports_status_division_idx').on(table.status, table.division),
  ],
)

/**
 * まとめ報告書の活動写真（JPEG。Excelの様式の「図1. 活動写真」の枠に貼る）。
 * 中身はR2（FILES）の reports/<報告書ID>/<ファイル名> に置き、ここには並び順のための記録だけ持つ
 */
export const reportPhotos = sqliteTable(
  'report_photos',
  {
    reportId: text('report_id')
      .notNull()
      .references(() => activityReports.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    size: integer('size').notNull(),
    createdAt: timestamps.createdAt,
  },
  (table) => [primaryKey({ columns: [table.reportId, table.fileName] })],
)

/** 承認・差し戻しの履歴（段階ごとに1行） */
export const activityReportReviews = sqliteTable(
  'activity_report_reviews',
  {
    id: text('id').primaryKey(),
    reportId: text('report_id')
      .notNull()
      .references(() => activityReports.id, { onDelete: 'cascade' }),
    reviewerId: text('reviewer_id').references(() => users.id, { onDelete: 'set null' }),
    step: text('step', { enum: APPROVAL_STEPS }).notNull(),
    decision: text('decision', { enum: ['approve', 'reject'] }).notNull(),
    /** 報告書全体へのコメント */
    comment: text('comment').notNull().default(''),
    createdAt: timestamps.createdAt,
  },
  (table) => [index('activity_report_reviews_report_idx').on(table.reportId)],
)

/** 差し戻し時に本文の範囲へ付けるコメント（PRレビューの行コメントのようなもの） */
export const activityReportComments = sqliteTable(
  'activity_report_comments',
  {
    id: text('id').primaryKey(),
    reviewId: text('review_id')
      .notNull()
      .references(() => activityReportReviews.id, { onDelete: 'cascade' }),
    field: text('field', { enum: COMMENTABLE_FIELDS }).notNull(),
    /** コメントした時点の本文での位置（UTF-16）。本文が直されたら quote で探し直す */
    start: integer('start').notNull(),
    end: integer('end').notNull(),
    quote: text('quote').notNull(),
    body: text('body').notNull(),
    /** 書き直し案（あれば本人が1クリックで反映できる） */
    suggestion: text('suggestion'),
    createdAt: timestamps.createdAt,
  },
  (table) => [index('activity_report_comments_review_idx').on(table.reviewId)],
)

// ---------------------------------------------------------------------------
// 年間報告書
// ---------------------------------------------------------------------------

/**
 * 年間報告書（年間振り返りの Word 様式）。年度ごとに1人1枚。
 * 学部学科・学籍番号・氏名はユーザーが正なので持たない。承認の流れは活動報告書と同じ
 */
export const annualReports = sqliteTable(
  'annual_reports',
  {
    id: text('id').primaryKey(),
    /** 年度（4月始まり） */
    fiscalYear: integer('fiscal_year').notNull(),
    authorId: text('author_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 報告する所属部署。この部署の部長が承認する */
    division: text('division').$type<Division>(),
    /** EDTCで活動した内容や部署での仕事 */
    activities: text('activities').notNull().default(''),
    /** 活動する中で得た学びや技術 */
    learnings: text('learnings').notNull().default(''),
    /** 今後の展望や身に着けたい技術 */
    outlook: text('outlook').notNull().default(''),

    status: text('status', { enum: REPORT_STATUSES }).notNull().default('draft'),
    submittedAt: text('submitted_at'),
    /** 提出時に提出者の立場から決めた承認の流れ（部署長以外: 所属部署の部署長 / 部署長: 選んだ承認者） */
    approvalSteps: text('approval_steps', { mode: 'json' })
      .$type<ApprovalStep[]>()
      .notNull()
      .default(sql`'[]'`),
    /** 部署長が選んだ承認者（自分以外の本部長・代表） */
    approverId: text('approver_id').references(() => users.id, { onDelete: 'set null' }),
    /** いま確認している段階（approvalSteps の位置）。承認は1段階だけなので、いつも0 */
    currentStep: integer('current_step').notNull().default(0),
    approvedAt: text('approved_at'),

    ...timestamps,
  },
  (table) => [
    uniqueIndex('annual_reports_author_year_idx').on(table.authorId, table.fiscalYear),
    index('annual_reports_year_status_idx').on(table.fiscalYear, table.status),
  ],
)

/** 年間報告書の承認・差し戻しの履歴（段階ごとに1行） */
export const annualReportReviews = sqliteTable(
  'annual_report_reviews',
  {
    id: text('id').primaryKey(),
    reportId: text('report_id')
      .notNull()
      .references(() => annualReports.id, { onDelete: 'cascade' }),
    reviewerId: text('reviewer_id').references(() => users.id, { onDelete: 'set null' }),
    step: text('step', { enum: APPROVAL_STEPS }).notNull(),
    decision: text('decision', { enum: ['approve', 'reject'] }).notNull(),
    /** 報告書全体へのコメント */
    comment: text('comment').notNull().default(''),
    createdAt: timestamps.createdAt,
  },
  (table) => [index('annual_report_reviews_report_idx').on(table.reportId)],
)

/** 年間報告書の差し戻し時に本文の範囲へ付けるコメント */
export const annualReportComments = sqliteTable(
  'annual_report_comments',
  {
    id: text('id').primaryKey(),
    reviewId: text('review_id')
      .notNull()
      .references(() => annualReportReviews.id, { onDelete: 'cascade' }),
    field: text('field', { enum: ANNUAL_REPORT_FIELDS }).notNull(),
    /** コメントした時点の本文での位置（UTF-16）。本文が直されたら quote で探し直す */
    start: integer('start').notNull(),
    end: integer('end').notNull(),
    quote: text('quote').notNull(),
    body: text('body').notNull(),
    /** 書き直し案（あれば本人が1クリックで反映できる） */
    suggestion: text('suggestion'),
    createdAt: timestamps.createdAt,
  },
  (table) => [index('annual_report_comments_review_idx').on(table.reviewId)],
)

/**
 * 簡易報告書（事後報告だけ。文字数の上限も承認もない）。1イベントにつき1人1件で、書くとすぐイベントページに載る。
 * 書けるかはイベントの report_mode で決まる
 */
export const eventLightReports = sqliteTable(
  'event_light_reports',
  {
    eventId: text('event_id')
      .notNull()
      .references(() => events.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** 事後報告 */
    body: text('body').notNull(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.eventId, table.userId] }),
    index('event_light_reports_user_idx').on(table.userId),
  ],
)

// ---------------------------------------------------------------------------
// Relations（db.query で使う）
// ---------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many }) => ({
  divisions: many(userDivisions),
  posts: many(blogPosts),
}))

export const userDivisionsRelations = relations(userDivisions, ({ one }) => ({
  user: one(users, { fields: [userDivisions.userId], references: [users.id] }),
}))

export const blogPostsRelations = relations(blogPosts, ({ one }) => ({
  author: one(users, { fields: [blogPosts.authorId], references: [users.id] }),
}))

export const eventsRelations = relations(events, ({ one, many }) => ({
  creator: one(users, { fields: [events.createdBy], references: [users.id] }),
  participants: many(eventParticipants),
  items: many(eventItems),
  attachments: many(eventAttachments),
  shifts: many(eventShifts),
  targetDivisions: many(eventTargetDivisions),
  targetUsers: many(eventTargetUsers),
  reports: many(activityReports),
  lightReports: many(eventLightReports),
}))

export const eventLightReportsRelations = relations(eventLightReports, ({ one }) => ({
  event: one(events, { fields: [eventLightReports.eventId], references: [events.id] }),
  user: one(users, { fields: [eventLightReports.userId], references: [users.id] }),
}))

export const eventTargetDivisionsRelations = relations(eventTargetDivisions, ({ one }) => ({
  event: one(events, { fields: [eventTargetDivisions.eventId], references: [events.id] }),
}))

export const eventTargetUsersRelations = relations(eventTargetUsers, ({ one }) => ({
  event: one(events, { fields: [eventTargetUsers.eventId], references: [events.id] }),
  user: one(users, { fields: [eventTargetUsers.userId], references: [users.id] }),
}))

export const eventParticipantsRelations = relations(eventParticipants, ({ one }) => ({
  event: one(events, { fields: [eventParticipants.eventId], references: [events.id] }),
  user: one(users, { fields: [eventParticipants.userId], references: [users.id] }),
}))

export const eventAttachmentsRelations = relations(eventAttachments, ({ one }) => ({
  event: one(events, { fields: [eventAttachments.eventId], references: [events.id] }),
}))

export const eventItemsRelations = relations(eventItems, ({ one }) => ({
  event: one(events, { fields: [eventItems.eventId], references: [events.id] }),
  assignee: one(users, { fields: [eventItems.assigneeId], references: [users.id] }),
}))

export const eventShiftsRelations = relations(eventShifts, ({ one, many }) => ({
  event: one(events, { fields: [eventShifts.eventId], references: [events.id] }),
  members: many(eventShiftMembers),
}))

export const eventShiftMembersRelations = relations(eventShiftMembers, ({ one }) => ({
  shift: one(eventShifts, { fields: [eventShiftMembers.shiftId], references: [eventShifts.id] }),
  user: one(users, { fields: [eventShiftMembers.userId], references: [users.id] }),
}))

export const activityReportsRelations = relations(activityReports, ({ one, many }) => ({
  event: one(events, { fields: [activityReports.eventId], references: [events.id] }),
  author: one(users, {
    fields: [activityReports.authorId],
    references: [users.id],
    relationName: 'reportAuthor',
  }),
  approver: one(users, {
    fields: [activityReports.approverId],
    references: [users.id],
    relationName: 'reportApprover',
  }),
  reviews: many(activityReportReviews),
}))

export const activityReportReviewsRelations = relations(activityReportReviews, ({ one, many }) => ({
  report: one(activityReports, {
    fields: [activityReportReviews.reportId],
    references: [activityReports.id],
  }),
  reviewer: one(users, { fields: [activityReportReviews.reviewerId], references: [users.id] }),
  comments: many(activityReportComments),
}))

export const activityReportCommentsRelations = relations(activityReportComments, ({ one }) => ({
  review: one(activityReportReviews, {
    fields: [activityReportComments.reviewId],
    references: [activityReportReviews.id],
  }),
}))

export const annualReportsRelations = relations(annualReports, ({ one, many }) => ({
  author: one(users, {
    fields: [annualReports.authorId],
    references: [users.id],
    relationName: 'annualReportAuthor',
  }),
  approver: one(users, {
    fields: [annualReports.approverId],
    references: [users.id],
    relationName: 'annualReportApprover',
  }),
  reviews: many(annualReportReviews),
}))

export const annualReportReviewsRelations = relations(annualReportReviews, ({ one, many }) => ({
  report: one(annualReports, {
    fields: [annualReportReviews.reportId],
    references: [annualReports.id],
  }),
  reviewer: one(users, { fields: [annualReportReviews.reviewerId], references: [users.id] }),
  comments: many(annualReportComments),
}))

export const annualReportCommentsRelations = relations(annualReportComments, ({ one }) => ({
  review: one(annualReportReviews, {
    fields: [annualReportComments.reviewId],
    references: [annualReportReviews.id],
  }),
}))
