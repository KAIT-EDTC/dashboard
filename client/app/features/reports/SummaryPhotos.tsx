import { SUMMARY_LIMITS } from '@edtc/shared'
import { useRef, useState } from 'react'
import { useRevalidator } from 'react-router'
import { css } from 'styled-system/css'
import { Alert } from '~/components/ui/Alert'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { ImageIcon, TrashIcon } from '~/components/ui/Icons'
import { deleteSummaryPhoto, buildSummaryPhotoUrl, uploadSummaryPhoto } from './photo'

const gridStyle = css({
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: 'sm',
})
const photoStyle = css({
  w: 'full',
  aspectRatio: '4 / 3',
  objectFit: 'cover',
  borderRadius: 'md',
  bg: 'surface.muted',
})
const hintStyle = css({ fontSize: 'sm', color: 'fg.subtle' })

type Props = {
  /** まだ作られていない（作成ページ）なら null */
  reportId: string | null
  photos: string[]
  /** 追加・削除できるか（下書き・修正依頼の間の担当者） */
  editable: boolean
}

/** まとめ報告書の活動写真（Excelの「図1. 活動写真」の枠に横一列で貼られる） */
export function SummaryPhotos({ reportId, photos, editable }: Props) {
  const revalidator = useRevalidator()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const title = `活動写真（${photos.length} / ${SUMMARY_LIMITS.photos.max}）`
  const full = photos.length >= SUMMARY_LIMITS.photos.max

  /** 写真の追加・削除をして、終わったら一覧を読み直す。失敗したら理由を出す */
  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    setError(undefined)
    try {
      await task()
      await revalidator.revalidate()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '写真を保存できませんでした')
    } finally {
      setBusy(false)
    }
  }

  /** 選んだ写真を 1 枚ずつ送る。上限を超える分は送らない */
  const addPhotos = (reportId: string, input: HTMLInputElement) => {
    const remaining = SUMMARY_LIMITS.photos.max - photos.length
    const files = [...(input.files ?? [])].slice(0, remaining)
    // 同じファイルをもう一度選んでも onChange が呼ばれるように、選んだ状態を消しておく
    input.value = ''
    if (files.length === 0) return
    void run(async () => {
      for (const file of files) await uploadSummaryPhoto(reportId, file)
    })
  }

  const removePhoto = (reportId: string, fileName: string) => {
    if (!confirm('この写真を削除しますか？')) return
    void run(() => deleteSummaryPhoto(reportId, fileName))
  }

  if (!editable && photos.length === 0) return null

  // 作成ページではまだ報告書がないので、写真の送り先もない
  if (!reportId) {
    return (
      <Card title={title}>
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'sm' })}>
          <p className={hintStyle}>下書きを保存すると追加できます</p>
        </div>
      </Card>
    )
  }

  return (
    <Card
      title={title}
      action={
        editable && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              className={css({ srOnly: true })}
              onChange={(e) => addPhotos(reportId, e.currentTarget)}
            />
            <Button
              size="sm"
              loading={busy}
              disabled={full}
              onClick={() => fileInputRef.current?.click()}
            >
              <ImageIcon size={14} />
              写真を追加
            </Button>
          </>
        )
      }
    >
      <div className={css({ display: 'flex', flexDirection: 'column', gap: 'sm' })}>
        {error && <Alert>{error}</Alert>}
        {photos.length === 0 ? (
          <p className={hintStyle}>SNS使用許可の出ている写真だけを追加してください</p>
        ) : (
          <ul className={gridStyle}>
            {photos.map((fileName) => (
              <li key={fileName} className={css({ position: 'relative' })}>
                <img src={buildSummaryPhotoUrl(reportId, fileName)} alt="" className={photoStyle} />
                {editable && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => removePhoto(reportId, fileName)}
                    className={css({ position: 'absolute', top: 'xs', right: 'xs', px: '6px' })}
                    aria-label="写真を削除"
                  >
                    <TrashIcon size={14} />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}
