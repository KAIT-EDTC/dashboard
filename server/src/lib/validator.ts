import { zValidator as baseValidator } from '@hono/zod-validator'
import type { ValidationTargets } from 'hono'
import type { ZodType } from 'zod'

/** バリデーションエラーを { error, fieldErrors } 形式の400で返す */
export const validate = <Target extends keyof ValidationTargets, Schema extends ZodType>(
  target: Target,
  schema: Schema,
) =>
  baseValidator(target, schema, (result, c) => {
    if (result.success) return

    // 入力欄ごとに、最初の 1 件だけを返す
    const { issues } = result.error
    const fieldErrors: Record<string, string> = {}
    for (const issue of issues) {
      const fieldName = issue.path.join('.')
      fieldErrors[fieldName] ??= issue.message
    }

    const error = issues[0]?.message ?? '入力内容が正しくありません'
    return c.json({ error, fieldErrors }, 400)
  })
