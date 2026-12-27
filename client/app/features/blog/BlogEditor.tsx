import { validateBodyForSubmit, validateInfoForSubmit, type BlogPostContent } from '@edtc/shared'
import { useEffect, useState } from 'react'
import { useFetcher, useSearchParams } from 'react-router'
import { css } from 'styled-system/css'
import { Alert } from '~/components/ui/Alert'
import { Button, ButtonLink } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { ChevronLeftIcon, ChevronRightIcon, SaveIcon, TrashIcon } from '~/components/ui/Icons'
import { TabLinks } from '~/components/ui/Tabs'
import { UnsavedAlert, useUnsavedGuard } from '~/components/ui/UnsavedGuard'
import { getErrorMessage, type FormErrors } from '~/lib/form'
import { MarkdownBody } from './ArticlePreview'
import { pickContent } from './content'
import { InfoStep } from './InfoStep'
import { MarkdownEditor } from './MarkdownEditor'
import { ProblemList, SubmitPanel } from './SubmitPanel'
import type { PostDetailResponse } from './types'

export type EditorIntent = 'save' | 'submit' | 'delete'
export type EditorActionData =
  (FormErrors & { intent: EditorIntent }) | { ok: true; intent: EditorIntent; prUrl?: string }

/** 初めての人でも迷わないよう、記事の情報 → 本文 → 提出 の順にタブで進める（?step= で切り替え）。足りないものはタブごとに出す */
const STEPS = [
  { id: 'info', label: '記事の情報', validate: validateInfoForSubmit },
  { id: 'body', label: '本文を書く', validate: validateBodyForSubmit },
  { id: 'submit', label: '提出', validate: () => [] },
] as const

/** 「1. 記事の情報（不足 2）」のようなタブの名前 */
function buildStepLabel(stepIndex: number, label: string, problemCount: number): string {
  const shortage = problemCount > 0 ? `（不足 ${problemCount}）` : ''
  return `${stepIndex + 1}. ${label}${shortage}`
}

export function BlogEditor({
  post,
  hasUnsubmittedChanges,
  githubConfigured,
  categories,
}: PostDetailResponse) {
  const [content, setContent] = useState<BlogPostContent>(() => pickContent(post))
  const fetcher = useFetcher<EditorActionData>()
  // 送信中のボタン（削除・保存・提出）。何も送っていなければ undefined
  const sending = fetcher.json as { intent?: EditorIntent } | undefined
  const pendingIntent = fetcher.state === 'idle' ? undefined : sending?.intent
  // 送信が終わったときの結果。次の送信中は、前の結果を出さない
  const result = fetcher.state === 'idle' ? fetcher.data : undefined
  const error = getErrorMessage(result)
  const isSubmitted = result && 'ok' in result && result.intent === 'submit'
  const dirty = JSON.stringify(content) !== JSON.stringify(pickContent(post))
  const fieldErrors =
    fetcher.data && 'fieldErrors' in fetcher.data ? (fetcher.data.fieldErrors ?? {}) : {}
  const [searchParams] = useSearchParams()
  const foundIndex = STEPS.findIndex((step) => step.id === searchParams.get('step'))
  const stepIndex = Math.max(0, foundIndex) // 見つからない（-1）ときは最初のステップ
  const currentStepId = STEPS[stepIndex].id
  const prevStep = STEPS[stepIndex - 1]
  const nextStep = STEPS[stepIndex + 1]
  const stepProblems = STEPS.map((step) => step.validate(content))
  const problems = stepProblems.flat()

  /** 変えた項目だけを渡すと、ほかの項目はそのまま残る（Partial は、項目がそろっていなくてもよい型） */
  const updateContent = (changes: Partial<BlogPostContent>) =>
    setContent((prev) => ({ ...prev, ...changes }))
  const sendContent = (intent: EditorIntent) =>
    fetcher.submit({ intent, content }, { method: 'post', encType: 'application/json' })

  const blocker = useUnsavedGuard(dirty)

  // Ctrl/Cmd + S で保存。いつも最新の内容を送るため、描き直すたびに登録し直す（依存の配列を付けない）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isSaveKey = (e.ctrlKey || e.metaKey) && e.key === 's'
      if (!isSaveKey) return
      e.preventDefault() // ブラウザの「ページを保存」を出さない
      if (dirty && fetcher.state === 'idle') sendContent('save')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  return (
    <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
      <UnsavedAlert blocker={blocker} />
      {error && <Alert>{error}</Alert>}
      {isSubmitted && (
        <Alert tone="success">
          提出してレビュー依頼を出しました（まだホームページには載っていません）。
          <a href={result.prUrl} target="_blank" rel="noopener noreferrer">
            レビューの状況を見る
          </a>
        </Alert>
      )}

      <div className={css({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'md' })}>
        <TabLinks
          items={STEPS.map((step, index) => ({
            to: `?step=${step.id}`,
            label: buildStepLabel(index, step.label, stepProblems[index].length),
            active: step.id === currentStepId,
          }))}
        />
        <div className={css({ display: 'flex', alignItems: 'center', gap: 'sm', ml: 'auto' })}>
          <span className={css({ fontSize: 'sm', color: dirty ? 'warning.fg' : 'fg.subtle' })}>
            {dirty ? '未保存の変更があります' : '保存済み'}
          </span>
          {post.status === 'draft' && !post.publishedAt && (
            <Button
              variant="ghost"
              size="sm"
              loading={pendingIntent === 'delete'}
              onClick={() => confirm('この下書きを削除しますか？') && sendContent('delete')}
            >
              <TrashIcon size={14} />
              削除
            </Button>
          )}
          <Button
            variant="secondary"
            onClick={() => sendContent('save')}
            loading={pendingIntent === 'save'}
            disabled={!dirty}
          >
            <SaveIcon size={16} />
            保存
          </Button>
        </div>
      </div>

      {currentStepId === 'body' && (
        <Card title="本文">
          <div
            className={css({
              display: 'grid',
              gridTemplateColumns: { base: '1fr', lg: '1fr 1fr' },
              gap: 'lg',
              alignItems: 'stretch',
            })}
          >
            <MarkdownEditor
              postId={post.id}
              value={content.body}
              onChange={(body) => updateContent({ body })}
            />
            <section
              aria-label="プレビュー"
              className={css({
                minW: 0,
                maxH: { lg: '640px' },
                overflowY: 'auto',
                p: 'md',
                borderWidth: '1px',
                borderRadius: 'md',
              })}
            >
              <MarkdownBody postId={post.id} body={content.body} />
            </section>
          </div>
        </Card>
      )}

      {currentStepId === 'info' && (
        <InfoStep
          postId={post.id}
          content={content}
          categories={categories}
          isDateLocked={!!post.publishedAt}
          fieldErrors={fieldErrors}
          onChange={updateContent}
        />
      )}

      {currentStepId === 'submit' && (
        <div className={css({ maxW: '640px' })}>
          <SubmitPanel
            post={post}
            problems={problems}
            hasUnsubmittedChanges={hasUnsubmittedChanges || (dirty && !!post.submittedAt)}
            githubConfigured={githubConfigured}
            submitting={pendingIntent === 'submit'}
            onSubmit={() => sendContent('submit')}
          />
        </div>
      )}

      <ProblemList
        title={`「${STEPS[stepIndex].label}」で足りないもの`}
        problems={stepProblems[stepIndex]}
      />

      <div className={css({ display: 'flex', gap: 'sm' })}>
        {prevStep && (
          <ButtonLink to={`?step=${prevStep.id}`} replace>
            <ChevronLeftIcon size={16} />
            戻る
          </ButtonLink>
        )}
        {nextStep && (
          <ButtonLink
            to={`?step=${nextStep.id}`}
            replace
            variant="primary"
            className={css({ ml: 'auto' })}
          >
            次へ: {nextStep.label}
            <ChevronRightIcon size={16} />
          </ButtonLink>
        )}
      </div>
    </div>
  )
}
