import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { cleanTsModule, frontendRoot, loadTsModule } from './helpers/load-ts-module.mjs';

const suiteName = 'first-note-reminder';
const languages = ['fr', 'en', 'es', 'it', 'de'];

const loadModule = () => loadTsModule({ entryPoint: 'lib/first-note-reminder.ts', suiteName });
const loadLocale = async (language) =>
  JSON.parse(await readFile(resolve(frontendRoot, `locales/${language}.json`), 'utf8'));
const translate = (locale, path) => path.split('.').reduce((node, key) => node?.[key], locale);

test.after(() => cleanTsModule(suiteName));

test('offers a reminder only after the very first note, when it sets no reminder itself', async () => {
  const { shouldOfferFirstNoteReminder } = await loadModule();

  assert.equal(shouldOfferFirstNoteReminder({ previousNotesCount: 0, hasUpcomingReminder: false }), true);
  assert.equal(shouldOfferFirstNoteReminder({ previousNotesCount: 0, hasUpcomingReminder: true }), false);
  assert.equal(shouldOfferFirstNoteReminder({ previousNotesCount: 1, hasUpcomingReminder: false }), false);
});

test('sets the event at local midnight, like the dates extracted from a note', async () => {
  const { getFirstNoteReminderEventDate } = await loadModule();
  const eventDate = new Date(getFirstNoteReminderEventDate(7, new Date(2026, 11, 28, 22, 15)));

  assert.deepEqual(
    [eventDate.getFullYear(), eventDate.getMonth(), eventDate.getDate(), eventDate.getHours()],
    [2027, 0, 4, 0]
  );
});

test('every choice and every text exists in the five languages', async () => {
  const { FIRST_NOTE_REMINDER_DAYS, getFirstNoteReminderLabel } = await loadModule();

  for (const language of languages) {
    const locale = await loadLocale(language);
    for (const days of FIRST_NOTE_REMINDER_DAYS) {
      const { key, count } = getFirstNoteReminderLabel(days);
      const plural = `${key}_${count === 1 ? 'one' : 'other'}`;
      assert.ok(translate(locale, plural), `${language}: ${plural}`);
    }
    for (const key of ['title', 'description', 'notNow', 'topicTitle', 'scheduled', 'notificationsOff']) {
      assert.ok(translate(locale, `firstNoteReminder.${key}`), `${language}: firstNoteReminder.${key}`);
    }
  }
});

test('the offer opened from the profile never claims a limit was reached', async () => {
  const profile = await readFile(resolve(frontendRoot, 'app/(tabs)/profile.tsx'), 'utf8');
  assert.ok(profile.includes('reason="profile"'));

  for (const language of languages) {
    const { reason } = (await loadLocale(language)).paywall;
    assert.ok(reason.profile, language);
    assert.notEqual(reason.profile, reason.contactLimit);
  }
});

test('every paywall says why it opens', async () => {
  const folders = ['app', 'components'];
  const files = (
    await Promise.all(folders.map((folder) => readdir(resolve(frontendRoot, folder), { recursive: true })))
  ).flatMap((names, index) => names.filter((name) => name.endsWith('.tsx')).map((name) => join(folders[index], name)));

  for (const file of files) {
    const source = await readFile(resolve(frontendRoot, file), 'utf8');
    for (const [usage] of source.matchAll(/<Paywall\b[\s\S]*?\/>/g)) {
      assert.match(usage, /reason=/, file);
    }
  }
});
