import { profileSchema } from '@edtc/shared'
import { readText, readTexts } from '~/lib/form'

/** 「電子工作、Rust, 旅行」のような入力を配列にする */
export function splitInterests(value: string): string[] {
  const interests = value.split(/[,、，\n]+/).map((interest) => interest.trim())
  const filled = interests.filter((interest) => interest !== '')
  return [...new Set(filled)] // 重複を取り除く
}

export function parseProfileForm(form: FormData) {
  return profileSchema.safeParse({
    lastName: readText(form, 'lastName'),
    firstName: readText(form, 'firstName'),
    lastNameKana: readText(form, 'lastNameKana'),
    firstNameKana: readText(form, 'firstNameKana'),
    divisions: readTexts(form, 'divisions'),
    nickname: readText(form, 'nickname'),
    headline: readText(form, 'headline'),
    bio: readText(form, 'bio'),
    interests: splitInterests(readText(form, 'interests')),
    links: {
      github: readText(form, 'links.github'),
      x: readText(form, 'links.x'),
      instagram: readText(form, 'links.instagram'),
      website: readText(form, 'links.website'),
    },
  })
}
