import { addDays, startOfDay } from 'date-fns';

export const FIRST_NOTE_REMINDER_DAYS = [3, 7, 14, 30] as const;

export type FirstNoteReminderDays = (typeof FIRST_NOTE_REMINDER_DAYS)[number];

type FirstNoteReminderContext = {
  previousNotesCount: number;
  hasUpcomingReminder: boolean;
};

export const shouldOfferFirstNoteReminder = ({
  previousNotesCount,
  hasUpcomingReminder,
}: FirstNoteReminderContext): boolean => previousNotesCount === 0 && !hasUpcomingReminder;

export const getFirstNoteReminderEventDate = (days: number, now: Date = new Date()): string =>
  startOfDay(addDays(now, days)).toISOString();

export const getFirstNoteReminderLabel = (
  days: FirstNoteReminderDays
): { key: string; count: number } => {
  if (days === 30) return { key: 'review.inMonths', count: 1 };
  if (days % 7 === 0) return { key: 'review.inWeeks', count: days / 7 };
  return { key: 'review.inDays', count: days };
};
