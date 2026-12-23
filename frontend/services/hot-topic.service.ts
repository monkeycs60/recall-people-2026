import * as Crypto from 'expo-crypto';
import { startOfDay, addDays } from 'date-fns';
import { getDatabase } from '@/lib/db';
import { HotTopic, HotTopicStatus } from '@/types';
import i18n from '@/lib/i18n';
import { notificationService } from '@/services/notification.service';
import { syncQueueService } from './sync-queue.service';
import { analytics, AnalyticsEvent } from '@/lib/analytics';
import { getResolutionValues } from '@/utils/hotTopicResolution';
import { toNullableSyncIsoDate, toSyncIsoDate } from '@/lib/sync-date';

type HotTopicSyncRow = {
  id: string;
  contact_id: string;
  title: string;
  context: string | null;
  resolution: string | null;
  status: string;
  source_note_id: string | null;
  event_date: string | null;
  notified_at: string | null;
  birthday_contact_id: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  deleted_at: string | null;
};

const hotTopicRowToSyncPayload = (row: HotTopicSyncRow) => ({
  id: row.id,
  contactId: row.contact_id,
  title: row.title,
  context: row.context,
  resolution: row.resolution,
  status: row.status,
  sourceNoteId: row.source_note_id,
  eventDate: row.event_date,
  birthdayContactId: row.birthday_contact_id,
  notifiedAt: toNullableSyncIsoDate(row.notified_at),
  resolvedAt: toNullableSyncIsoDate(row.resolved_at),
  createdAt: toSyncIsoDate(row.created_at),
  updatedAt: toSyncIsoDate(row.updated_at),
  deletedAt: toNullableSyncIsoDate(row.deleted_at),
});

const enqueueHotTopic = async (id: string, operation: 'upsert' | 'delete'): Promise<void> => {
  const db = await getDatabase();
  const row = await db.getFirstAsync<HotTopicSyncRow>('SELECT * FROM hot_topics WHERE id = ?', [id]);
  if (!row) return;

  await syncQueueService.enqueueMutation({
    entityType: 'hot_topic',
    entityId: id,
    operation,
    payload: hotTopicRowToSyncPayload(row),
  });
};

function getNextBirthdayOccurrence(birthdayDay: number, birthdayMonth: number, from = new Date()): Date {
  const today = startOfDay(from);
  const birthday = new Date(today.getFullYear(), birthdayMonth - 1, birthdayDay);

  if (birthday < today) {
    birthday.setFullYear(today.getFullYear() + 1);
  }

  return birthday;
}

export const hotTopicService = {
  getById: async (id: string): Promise<HotTopic | null> => {
    const db = await getDatabase();
    const result = await db.getFirstAsync<{
      id: string;
      contact_id: string;
      title: string;
      context: string | null;
      resolution: string | null;
      status: string;
      source_note_id: string | null;
      event_date: string | null;
      notified_at: string | null;
      birthday_contact_id: string | null;
      created_at: string;
      updated_at: string;
      resolved_at: string | null;
    }>('SELECT * FROM hot_topics WHERE id = ? AND deleted_at IS NULL', [id]);

    if (!result) return null;

    return {
      id: result.id,
      contactId: result.contact_id,
      title: result.title,
      context: result.context || undefined,
      resolution: result.resolution || undefined,
      status: result.status as HotTopicStatus,
      sourceNoteId: result.source_note_id || undefined,
      eventDate: result.event_date || undefined,
      notifiedAt: result.notified_at || undefined,
      birthdayContactId: result.birthday_contact_id || undefined,
      createdAt: result.created_at,
      updatedAt: result.updated_at,
      resolvedAt: result.resolved_at || undefined,
    };
  },

  getByContact: async (contactId: string, includeResolved = false): Promise<HotTopic[]> => {
    const db = await getDatabase();
    const query = includeResolved
      ? 'SELECT * FROM hot_topics WHERE contact_id = ? AND deleted_at IS NULL ORDER BY event_date IS NULL ASC, event_date DESC, updated_at DESC'
      : 'SELECT * FROM hot_topics WHERE contact_id = ? AND status = ? AND deleted_at IS NULL ORDER BY event_date IS NULL ASC, event_date DESC, updated_at DESC';
    const params = includeResolved ? [contactId] : [contactId, 'active'];

    const result = await db.getAllAsync<{
      id: string;
      contact_id: string;
      title: string;
      context: string | null;
      resolution: string | null;
      status: string;
      source_note_id: string | null;
      event_date: string | null;
      notified_at: string | null;
      birthday_contact_id: string | null;
      created_at: string;
      updated_at: string;
      resolved_at: string | null;
    }>(query, params);

    return result.map((row) => ({
      id: row.id,
      contactId: row.contact_id,
      title: row.title,
      context: row.context || undefined,
      resolution: row.resolution || undefined,
      status: row.status as HotTopicStatus,
      sourceNoteId: row.source_note_id || undefined,
      eventDate: row.event_date || undefined,
      notifiedAt: row.notified_at || undefined,
      birthdayContactId: row.birthday_contact_id || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      resolvedAt: row.resolved_at || undefined,
    }));
  },

  create: async (data: {
    contactId: string;
    title: string;
    context?: string;
    eventDate?: string;
    birthdayContactId?: string;
    sourceNoteId?: string;
    skipPostEventFollowUp?: boolean;
  }): Promise<HotTopic> => {
    const db = await getDatabase();
    const id = Crypto.randomUUID();
    const now = new Date().toISOString();

    await db.runAsync(
      `INSERT INTO hot_topics (id, contact_id, title, context, status, event_date, birthday_contact_id, source_note_id, notified_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        data.contactId,
        data.title,
        data.context || null,
        'active',
        data.eventDate || null,
        data.birthdayContactId || null,
        data.sourceNoteId || null,
        data.skipPostEventFollowUp ? now : null,
        now,
        now,
      ]
    );

    await enqueueHotTopic(id, 'upsert');

    return {
      id,
      contactId: data.contactId,
      title: data.title,
      context: data.context,
      status: 'active',
      eventDate: data.eventDate,
      birthdayContactId: data.birthdayContactId,
      sourceNoteId: data.sourceNoteId,
      createdAt: now,
      updatedAt: now,
    };
  },

  update: async (id: string, data: Partial<{
    title: string;
    context: string;
    eventDate: string | null;
  }>): Promise<void> => {
    const db = await getDatabase();
    const updates: string[] = [];
    const values: (string | null)[] = [];

    if (data.title) {
      updates.push('title = ?');
      values.push(data.title);
    }
    if (data.context !== undefined) {
      updates.push('context = ?');
      values.push(data.context || null);
    }
    if (data.eventDate !== undefined) {
      updates.push('event_date = ?');
      values.push(data.eventDate);
    }

    if (updates.length === 0) return;

    updates.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(id);

    await db.runAsync(`UPDATE hot_topics SET ${updates.join(', ')} WHERE id = ?`, values);
    await enqueueHotTopic(id, 'upsert');
  },

  resolve: async (id: string, resolution?: string, resolutionDate?: string): Promise<void> => {
    const db = await getDatabase();
    const now = new Date().toISOString();
    const resolutionValues = getResolutionValues(resolutionDate);
    await db.runAsync(
      'UPDATE hot_topics SET status = ?, resolution = ?, event_date = COALESCE(event_date, ?), resolved_at = ?, updated_at = ? WHERE id = ?',
      ['resolved', resolution || null, resolutionValues.eventDate, resolutionValues.resolvedAt, now, id]
    );
    await enqueueHotTopic(id, 'upsert');
    // Optimistic client event. Boolean only — never the resolution text.
    analytics.capture(AnalyticsEvent.HOT_TOPIC_RESOLVED, {
      has_resolution: Boolean(resolution),
    });
  },

  reopen: async (id: string): Promise<void> => {
    const db = await getDatabase();
    const now = new Date().toISOString();
    await db.runAsync(
      'UPDATE hot_topics SET status = ?, resolution = NULL, resolved_at = NULL, updated_at = ? WHERE id = ?',
      ['active', now, id]
    );
    await enqueueHotTopic(id, 'upsert');
  },

  updateResolution: async (id: string, resolution: string): Promise<void> => {
    const db = await getDatabase();
    const now = new Date().toISOString();
    await db.runAsync(
      'UPDATE hot_topics SET resolution = ?, updated_at = ? WHERE id = ?',
      [resolution, now, id]
    );
    await enqueueHotTopic(id, 'upsert');
  },

  delete: async (id: string): Promise<void> => {
    const db = await getDatabase();
    const now = new Date().toISOString();
    await notificationService.cancelEventRemindersByEventId(id);
    await db.runAsync(
      'UPDATE hot_topics SET deleted_at = ?, updated_at = ? WHERE id = ?',
      [now, now, id]
    );
    await enqueueHotTopic(id, 'delete');
  },

  getPast: async (daysBack: number = 90): Promise<HotTopic[]> => {
    const db = await getDatabase();
    const today = startOfDay(new Date()).toISOString();
    const startDate = addDays(startOfDay(new Date()), -daysBack).toISOString();

    const result = await db.getAllAsync<{
      id: string;
      contact_id: string;
      title: string;
      context: string | null;
      resolution: string | null;
      status: string;
      source_note_id: string | null;
      event_date: string | null;
      notified_at: string | null;
      birthday_contact_id: string | null;
      created_at: string;
      updated_at: string;
      resolved_at: string | null;
    }>(
      `SELECT * FROM hot_topics
       WHERE event_date IS NOT NULL
       AND event_date < ?
       AND event_date >= ?
       AND birthday_contact_id IS NULL
       AND deleted_at IS NULL
       ORDER BY event_date DESC`,
      [today, startDate]
    );

    return result.map((row) => ({
      id: row.id,
      contactId: row.contact_id,
      title: row.title,
      context: row.context || undefined,
      resolution: row.resolution || undefined,
      status: row.status as HotTopicStatus,
      sourceNoteId: row.source_note_id || undefined,
      eventDate: row.event_date || undefined,
      notifiedAt: row.notified_at || undefined,
      birthdayContactId: row.birthday_contact_id || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      resolvedAt: row.resolved_at || undefined,
    }));
  },

  getUpcoming: async (daysAhead: number = 30): Promise<HotTopic[]> => {
    const db = await getDatabase();
    const today = startOfDay(new Date()).toISOString();
    const endDate = addDays(startOfDay(new Date()), daysAhead).toISOString();

    const result = await db.getAllAsync<{
      id: string;
      contact_id: string;
      title: string;
      context: string | null;
      resolution: string | null;
      status: string;
      source_note_id: string | null;
      event_date: string | null;
      notified_at: string | null;
      birthday_contact_id: string | null;
      created_at: string;
      updated_at: string;
      resolved_at: string | null;
    }>(
      `SELECT * FROM hot_topics
       WHERE event_date IS NOT NULL
       AND event_date >= ? AND event_date <= ?
       AND status = 'active'
       AND deleted_at IS NULL
       ORDER BY event_date ASC`,
      [today, endDate]
    );

    return result.map((row) => ({
      id: row.id,
      contactId: row.contact_id,
      title: row.title,
      context: row.context || undefined,
      resolution: row.resolution || undefined,
      status: row.status as HotTopicStatus,
      sourceNoteId: row.source_note_id || undefined,
      eventDate: row.event_date || undefined,
      notifiedAt: row.notified_at || undefined,
      birthdayContactId: row.birthday_contact_id || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      resolvedAt: row.resolved_at || undefined,
    }));
  },

  getPendingNotifications: async (): Promise<HotTopic[]> => {
    const db = await getDatabase();
    const tomorrow = addDays(startOfDay(new Date()), 1).toISOString();
    const dayAfterTomorrow = addDays(startOfDay(new Date()), 2).toISOString();

    const result = await db.getAllAsync<{
      id: string;
      contact_id: string;
      title: string;
      context: string | null;
      resolution: string | null;
      status: string;
      source_note_id: string | null;
      event_date: string | null;
      notified_at: string | null;
      birthday_contact_id: string | null;
      created_at: string;
      updated_at: string;
      resolved_at: string | null;
    }>(
      `SELECT * FROM hot_topics
       WHERE event_date >= ? AND event_date < ?
       AND notified_at IS NULL
       AND status = 'active'
       AND deleted_at IS NULL
       ORDER BY event_date ASC`,
      [tomorrow, dayAfterTomorrow]
    );

    return result.map((row) => ({
      id: row.id,
      contactId: row.contact_id,
      title: row.title,
      context: row.context || undefined,
      resolution: row.resolution || undefined,
      status: row.status as HotTopicStatus,
      sourceNoteId: row.source_note_id || undefined,
      eventDate: row.event_date || undefined,
      notifiedAt: row.notified_at || undefined,
      birthdayContactId: row.birthday_contact_id || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      resolvedAt: row.resolved_at || undefined,
    }));
  },

  markNotified: async (id: string): Promise<void> => {
    const db = await getDatabase();
    const now = new Date().toISOString();
    await db.runAsync('UPDATE hot_topics SET notified_at = ?, updated_at = ? WHERE id = ?', [now, now, id]);
    await enqueueHotTopic(id, 'upsert');
  },

  deleteByBirthdayContact: async (contactId: string): Promise<void> => {
    const db = await getDatabase();
    const now = new Date().toISOString();
    const rows = await db.getAllAsync<{ id: string }>(
      'SELECT id FROM hot_topics WHERE birthday_contact_id = ? AND deleted_at IS NULL',
      [contactId]
    );
    await db.runAsync(
      'UPDATE hot_topics SET deleted_at = ?, updated_at = ? WHERE birthday_contact_id = ?',
      [now, now, contactId]
    );
    for (const row of rows) {
      await enqueueHotTopic(row.id, 'delete');
    }
  },

  syncBirthdayHotTopics: async (
    contactId: string,
    contactFirstName: string,
    birthdayDay: number,
    birthdayMonth: number
  ): Promise<void> => {
    const db = await getDatabase();

    await hotTopicService.deleteByBirthdayContact(contactId);

    const nextBirthday = getNextBirthdayOccurrence(birthdayDay, birthdayMonth);
    const now = new Date().toISOString();
    const id = Crypto.randomUUID();
    await db.runAsync(
      `INSERT INTO hot_topics (id, contact_id, title, context, status, event_date, birthday_contact_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        contactId,
        i18n.t('upcoming.birthdayTitle', { firstName: contactFirstName }),
        null,
        'active',
        nextBirthday.toISOString(),
        contactId,
        now,
        now,
      ]
    );
    await enqueueHotTopic(id, 'upsert');
  },

  cleanupPastBirthdays: async (): Promise<void> => {
    const db = await getDatabase();
    const today = startOfDay(new Date()).toISOString();
    const rows = await db.getAllAsync<{ id: string; birthday_contact_id: string | null }>(
      'SELECT id, birthday_contact_id FROM hot_topics WHERE birthday_contact_id IS NOT NULL AND event_date < ? AND deleted_at IS NULL',
      [today]
    );
    const contactIds = Array.from(new Set(rows
      .map((row) => row.birthday_contact_id)
      .filter((id): id is string => Boolean(id))));
    const now = new Date().toISOString();
    await db.runAsync(
      'UPDATE hot_topics SET deleted_at = ?, updated_at = ? WHERE birthday_contact_id IS NOT NULL AND event_date < ?',
      [now, now, today]
    );
    for (const row of rows) {
      await enqueueHotTopic(row.id, 'delete');
    }

    for (const contactId of contactIds) {
      const contactRow = await db.getFirstAsync<{
        first_name: string;
        birthday_day: number | null;
        birthday_month: number | null;
      }>(
        'SELECT first_name, birthday_day, birthday_month FROM contacts WHERE id = ? AND deleted_at IS NULL',
        [contactId]
      );

      if (contactRow?.birthday_day && contactRow.birthday_month) {
        await hotTopicService.syncBirthdayHotTopics(
          contactId,
          contactRow.first_name,
          contactRow.birthday_day,
          contactRow.birthday_month
        );
      }
    }
  },

  parseExtractedDate: (dateStr: string): string | null => {
    const match = dateStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!match) return null;

    const dayNum = parseInt(match[1]);
    const monthNum = parseInt(match[2]);
    const yearNum = parseInt(match[3]);

    if (dayNum < 1 || dayNum > 31) return null;
    if (monthNum < 1 || monthNum > 12) return null;

    const date = new Date(yearNum, monthNum - 1, dayNum);

    if (isNaN(date.getTime())) return null;
    if (date.getDate() !== dayNum) return null;

    return date.toISOString();
  },
};
