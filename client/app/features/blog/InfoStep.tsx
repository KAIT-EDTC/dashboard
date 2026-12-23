import type { BlogCategory, BlogPostContent } from '@edtc/shared'
import { css } from 'styled-system/css'
import { Card } from '~/components/ui/Card'
import { ChipCheckbox, SelectField, TextareaField, TextField } from '~/components/ui/Field'
import { ListCardPreview } from './ArticlePreview'
import { ImagePicker } from './ImagePicker'

type Props = {
  postId: string
  content: BlogPostContent
  /** HP から読んだカテゴリの一覧。読めなかったときは空 */
  categories: BlogCategory[]
  /** 公開した記事は、URL に使っている実施日を変えられない */
  isDateLocked: boolean
  fieldErrors: Record<string, string>
  /** 変えた項目だけを渡す */
  onChange: (changes: Partial<BlogPostContent>) => void
}

/** 編集画面の「記事の情報」。タイトルや実施日などの入力欄と、一覧に並んだときの見た目を出す */
export function InfoStep({
  postId,
  content,
  categories,
  isDateLocked,
  fieldErrors,
  onChange,
}: Props) {
  // 選んでいるカテゴリが一覧に無い（HP から読めなかった・HP で消された）ときも、何を選んでいるかを出す
  const isSelectedInList = categories.some((category) => category.id === content.category)
  const unlistedLabel =
    categories.length > 0 ? `${content.category}（HPの一覧にありません）` : content.category
  const categoryHint =
    categories.length > 0
      ? '遊行塾・レク以外は、学内か学外かで選ぶ'
      : 'HPからカテゴリを読み込めませんでした。時間をおいて画面を読み込み直してください'

  return (
    <div
      className={css({
        display: 'grid',
        gridTemplateColumns: { base: '1fr', xl: 'minmax(0, 3fr) minmax(0, 2fr)' },
        gap: 'lg',
        alignItems: 'start',
      })}
    >
      <Card title="記事の情報">
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'md' })}>
          <TextField
            label="タイトル"
            value={content.title}
            onChange={(e) => onChange({ title: e.currentTarget.value })}
            required
            error={fieldErrors.title}
            placeholder="例: 第一回遊行塾に行ってきました！"
          />
          <div
            className={css({
              display: 'grid',
              gridTemplateColumns: { base: '1fr', md: '1fr 1fr' },
              gap: 'md',
            })}
          >
            <TextField
              label="イベント実施日"
              type="date"
              value={content.eventDate}
              onChange={(e) => onChange({ eventDate: e.currentTarget.value })}
              required
              disabled={isDateLocked}
              error={fieldErrors.eventDate}
            />
            <SelectField
              label="カテゴリ"
              value={content.category}
              onChange={(e) =>
                onChange({ category: e.currentTarget.value as BlogPostContent['category'] })
              }
              required
              error={fieldErrors.category}
              hint={categoryHint}
            >
              <option value="">選択してください</option>
              {content.category && !isSelectedInList && (
                <option value={content.category}>{unlistedLabel}</option>
              )}
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.label}
                </option>
              ))}
            </SelectField>
          </div>
          <TextField
            label="執筆者名"
            value={content.authorName}
            onChange={(e) => onChange({ authorName: e.currentTarget.value })}
            required
            hint="ホームページに表示される名前"
          />
          <TextareaField
            label="一覧用の説明文"
            value={content.description}
            onChange={(e) => onChange({ description: e.currentTarget.value })}
            rows={2}
            required
            error={fieldErrors.description}
          />
          <div>
            <ChipCheckbox
              label="ピックアップに載せる"
              checked={content.pickup}
              onChange={(e) => onChange({ pickup: e.currentTarget.checked })}
            />
          </div>
          <div className={css({ maxW: '320px' })}>
            <p
              className={css({
                fontSize: 'sm',
                fontWeight: '600',
                color: 'fg.muted',
                mb: '6px',
              })}
            >
              サムネイル
              <span className={css({ color: 'danger', ml: '2px' })}>*</span>
            </p>
            <ImagePicker
              postId={postId}
              label="サムネイル"
              fileName={content.thumbnail}
              onChange={(fileName) => onChange({ thumbnail: fileName })}
            />
          </div>
        </div>
      </Card>
      <Card title="一覧での表示">
        <ListCardPreview postId={postId} content={content} />
      </Card>
    </div>
  )
}
