import { profileSchema } from '@edtc/shared'
import { readText, readTexts } from '~/lib/form'

/** 「電子工作、Rust, 旅行」のような入力を配列にする */
export function splitInterests(value: string): string[] {
  return [
    ...new Set(
      value
        .split(/[,、，\n]+/)
        .map((interest) => interest.trim())
        .filter(Boolean),
    ),
  ]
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
