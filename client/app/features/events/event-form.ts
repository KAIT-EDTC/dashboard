import { eventInputSchema } from '@edtc/shared'
import { readOptionalInt, readOptionalText, readText, readTexts } from '~/lib/form'

export function parseEventForm(form: FormData) {
  return eventInputSchema.safeParse({
    title: readText(form, 'title'),
    category: readText(form, 'category'),
    reportMode: readText(form, 'reportMode'),
    description: readText(form, 'description'),
    location: readText(form, 'location'),
    startsAt: readText(form, 'startsAt'),
    endsAt: readOptionalText(form, 'endsAt'),
    rsvpDeadline: readOptionalText(form, 'rsvpDeadline'),
    capacity: readOptionalInt(form, 'capacity'),
    fee: readOptionalInt(form, 'fee'),
    targetDivisions: readTexts(form, 'targetDivisions'),
    targetUserIds: readTexts(form, 'targetUserIds'),
    // シフトなしのときは時間帯を保存しない
    ...(readText(form, 'hasShifts') === 'true'
      ? {
          hasShifts: true,
          shiftStartHour: readOptionalInt(form, 'shiftStartHour'),
          shiftEndHour: readOptionalInt(form, 'shiftEndHour'),
          shiftSplitHour: readOptionalInt(form, 'shiftSplitHour'),
        }
      : { hasShifts: false, shiftStartHour: null, shiftEndHour: null, shiftSplitHour: null }),
  })
}
