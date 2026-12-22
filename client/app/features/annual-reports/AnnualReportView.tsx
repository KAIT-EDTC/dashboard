import {
  ANNUAL_REPORT_FIELD_LABELS,
  ANNUAL_REPORT_FIELD_PROMPTS,
  ANNUAL_REPORT_FIELDS,
  countChars,
  type CommentableField,
} from '@edtc/shared'
import type { ReactNode } from 'react'
import { css } from 'styled-system/css'
import { Card } from '~/components/ui/Card'
import { CommentableText } from '~/features/reports/CommentableText'
import { pickAnnualContext } from './content'
import { AnnualReportInfo } from './AnnualReportInfo'
import type { AnnualReportDetail } from './types'

const headingStyle = css({ fontSize: 'xs', fontWeight: '700', color: 'fg.subtle' })

type Props = {
  report: AnnualReportDetail
  /** 右側の列（確認パネル・承認の流れ・履歴など） */
  aside?: ReactNode
  /** 確認する人向け: 本文の表示を差し替える（範囲選択とハイライト） */
  renderText?: (field: CommentableField, text: string) => ReactNode
  /** 確認する人向け: 各項目の下に出すもの（コメント欄など） */
  renderAfter?: (field: CommentableField) => ReactNode
}

/** 年間報告書の読み取り表示（Word様式と同じ並び） */
export function AnnualReportView({ report, aside, renderText, renderAfter }: Props) {
  return (
    <div
      className={css({
        display: 'grid',
        gridTemplateColumns: { base: '1fr', xl: 'minmax(0, 3fr) minmax(0, 2fr)' },
        gap: 'lg',
        alignItems: 'start',
      })}
    >
      <Card title="報告内容">
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          <section className={css({ display: 'flex', flexDirection: 'column', gap: 'xs' })}>
            <h3 className={headingStyle}>所属部署</h3>
            <div className={css({ fontSize: 'sm' })}>{report.division ?? '未選択'}</div>
          </section>
          {ANNUAL_REPORT_FIELDS.map((field) => {
            const value = report[field]
            return (
              <section
                key={field}
                className={css({ display: 'flex', flexDirection: 'column', gap: 'xs' })}
              >
                <h3 className={css({ display: 'flex', alignItems: 'baseline', gap: 'sm' })}>
                  <span className={headingStyle}>{ANNUAL_REPORT_FIELD_LABELS[field]}</span>
                  <span className={css({ fontSize: 'xs', color: 'fg.subtle', ml: 'auto' })}>
                    {countChars(value)}字
                  </span>
                </h3>
                <p className={css({ fontSize: 'xs', color: 'fg.muted' })}>
                  {ANNUAL_REPORT_FIELD_PROMPTS[field]}
                </p>
                <div className={css({ fontSize: 'sm', lineHeight: '1.8' })}>
                  {!value ? (
                    '—'
                  ) : renderText ? (
                    renderText(field, value)
                  ) : (
                    <CommentableText text={value} />
                  )}
                </div>
                {renderAfter?.(field)}
              </section>
            )
          })}
        </div>
      </Card>
      <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
        {aside}
        <AnnualReportInfo context={pickAnnualContext(report)} />
      </div>
    </div>
  )
}
