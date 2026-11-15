import { Hono } from 'hono';
import { z } from 'zod';
import { getPrisma } from '../lib/db';
import { authMiddleware } from '../middleware/auth';
import {
  decryptJson,
  decryptNullableString,
  decryptString,
  encryptJson,
  encryptNullableString,
  encryptString,
} from '../lib/sync-encryption';
import { captureServerEvent } from '../lib/posthog';

type Bindings = {
  DATABASE_URL: string;
  JWT_SECRET: string;
  SYNC_ENCRYPTION_KEY: string;
};

type SyncUser = {
  id: string;
};

type AuthContext = {
  user: SyncUser;
};

const syncEntityTypeSchema = z.enum(['contact', 'note', 'group', 'contact_group', 'hot_topic']);
const syncOperationSchema = z.enum(['upsert', 'delete']);

const calendarDaySchema = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .transform((day) => `${day}T12:00:00.000Z`);

const sqliteUtcDateTimeSchema = z.string()
  .regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,3})?$/)
  .transform((value) => `${value.replace(' ', 'T')}Z`);

const syncDateTimeSchema = z.union([z.string().datetime(), sqliteUtcDateTimeSchema]);

const eventDateSchema = z.union([z.string().datetime(), calendarDaySchema]);

const contactPayloadSchema = z.object({
  id: z.string().min(1),
  firstName: z.string().min(1),
  lastName: z.string().nullable().optional(),
  nickname: z.string().nullable().optional(),
  avatarUrl: z.string().nullable().optional(),
  gender: z.string().default('unknown'),
  phone: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  birthdayDay: z.number().int().nullable().optional(),
  birthdayMonth: z.number().int().nullable().optional(),
  birthdayYear: z.number().int().nullable().optional(),
  aiSummary: z.string().nullable().optional(),
  suggestedQuestions: z.union([
    z.array(z.string()),
    z.array(z.object({
      category: z.enum(['ask', 'followUp', 'remember']).nullable(),
      text: z.string(),
    })),
  ]).nullable().optional(),
  meetingContext: z.string().nullable().optional(),
  loves: z.array(z.string()).nullable().optional(),
  reminderFrequencyDays: z.number().int().nullable().optional(),
  lastContactAt: z.string().datetime().nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable().optional(),
}).strict();

const notePayloadSchema = z.object({
  id: z.string().min(1),
  contactId: z.string().min(1),
  title: z.string().nullable().optional(),
  transcription: z.string().nullable().optional(),
  audioDurationMs: z.number().int().nullable().optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable().optional(),
}).strict();

const groupPayloadSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable().optional(),
}).strict();

const contactGroupPayloadSchema = z.object({
  contactId: z.string().min(1),
  groupId: z.string().min(1),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  deletedAt: z.string().datetime().nullable().optional(),
}).strict();

const hotTopicPayloadSchema = z.object({
  id: z.string().min(1),
  contactId: z.string().min(1),
  title: z.string().min(1),
  context: z.string().nullable().optional(),
  resolution: z.string().nullable().optional(),
  status: z.enum(['active', 'resolved']).default('active'),
  sourceNoteId: z.string().nullable().optional(),
  eventDate: eventDateSchema.nullable().optional(),
  birthdayContactId: z.string().nullable().optional(),
  notifiedAt: syncDateTimeSchema.nullable().optional(),
  resolvedAt: syncDateTimeSchema.nullable().optional(),
  createdAt: syncDateTimeSchema,
  updatedAt: syncDateTimeSchema,
  deletedAt: syncDateTimeSchema.nullable().optional(),
}).strict();

const syncMutationSchema = z.discriminatedUnion('entityType', [
  z.object({
    id: z.string().min(1),
    entityType: z.literal('contact'),
    entityId: z.string().min(1),
    operation: syncOperationSchema,
    payload: contactPayloadSchema,
    createdAt: z.string().datetime(),
  }).strict(),
  z.object({
    id: z.string().min(1),
    entityType: z.literal('note'),
    entityId: z.string().min(1),
    operation: syncOperationSchema,
    payload: notePayloadSchema,
    createdAt: z.string().datetime(),
  }).strict(),
  z.object({
    id: z.string().min(1),
    entityType: z.literal('group'),
    entityId: z.string().min(1),
    operation: syncOperationSchema,
    payload: groupPayloadSchema,
    createdAt: z.string().datetime(),
  }).strict(),
  z.object({
    id: z.string().min(1),
    entityType: z.literal('contact_group'),
    entityId: z.string().min(1),
    operation: syncOperationSchema,
    payload: contactGroupPayloadSchema,
    createdAt: z.string().datetime(),
  }).strict(),
  z.object({
    id: z.string().min(1),
    entityType: z.literal('hot_topic'),
    entityId: z.string().min(1),
    operation: syncOperationSchema,
    payload: hotTopicPayloadSchema,
    createdAt: z.string().datetime(),
  }).strict(),
]);

const syncBatchSchema = z.object({
  mutations: z.array(syncMutationSchema).min(1).max(500),
}).strict();

type SyncMutation = z.infer<typeof syncMutationSchema>;
type ContactPayload = z.infer<typeof contactPayloadSchema>;
type NotePayload = z.infer<typeof notePayloadSchema>;
type GroupPayload = z.infer<typeof groupPayloadSchema>;
type ContactGroupPayload = z.infer<typeof contactGroupPayloadSchema>;
type HotTopicPayload = z.infer<typeof hotTopicPayloadSchema>;

class SyncRouteError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 403 | 404 | 409 | 500 = 400
  ) {
    super(message);
  }
}

export const syncRoutes = new Hono<{ Bindings: Bindings; Variables: AuthContext }>();

syncRoutes.use('/*', authMiddleware);

function toDate(value: string | null | undefined): Date | null {
  return value ? new Date(value) : null;
}

function serializeDate(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

function withoutImmutable<T extends Record<string, unknown>>(data: T): Omit<T, 'id' | 'userId'> {
  const { id, userId, ...mutableData } = data;
  void id;
  void userId;
  return mutableData;
}

function serializeCursor(sequence: bigint | number | string | null | undefined): string {
  return sequence == null ? '0' : sequence.toString();
}

function parseCursor(value: string | undefined): bigint | null {
  if (!value || !/^\d+$/.test(value)) {
    return null;
  }

  return BigInt(value);
}

async function encryptContactPayload(encryptionKey: string | undefined, userId: string, payload: ContactPayload) {
  return {
    id: payload.id,
    userId,
    encryptedFirstName: await encryptString(encryptionKey, payload.firstName),
    encryptedLastName: await encryptNullableString(encryptionKey, payload.lastName),
    encryptedNickname: await encryptNullableString(encryptionKey, payload.nickname),
    encryptedPhone: await encryptNullableString(encryptionKey, payload.phone),
    encryptedEmail: await encryptNullableString(encryptionKey, payload.email),
    encryptedAiSummary: await encryptNullableString(encryptionKey, payload.aiSummary),
    encryptedSuggestedQuestions: payload.suggestedQuestions == null ? null : await encryptJson(encryptionKey, payload.suggestedQuestions),
    encryptedMeetingContext: await encryptNullableString(encryptionKey, payload.meetingContext),
    encryptedLoves: payload.loves == null ? null : await encryptJson(encryptionKey, payload.loves),
    avatarUrl: payload.avatarUrl ?? null,
    gender: payload.gender ?? 'unknown',
    birthdayDay: payload.birthdayDay ?? null,
    birthdayMonth: payload.birthdayMonth ?? null,
    birthdayYear: payload.birthdayYear ?? null,
    reminderFrequencyDays: payload.reminderFrequencyDays ?? null,
    lastContactAt: toDate(payload.lastContactAt),
    createdAt: new Date(payload.createdAt),
    updatedAt: new Date(payload.updatedAt),
    deletedAt: toDate(payload.deletedAt),
  };
}

async function encryptNotePayload(encryptionKey: string | undefined, userId: string, payload: NotePayload) {
  return {
    id: payload.id,
    userId,
    contactId: payload.contactId,
    encryptedTitle: await encryptNullableString(encryptionKey, payload.title),
    encryptedTranscription: await encryptNullableString(encryptionKey, payload.transcription),
    audioDurationMs: payload.audioDurationMs ?? null,
    createdAt: new Date(payload.createdAt),
    updatedAt: new Date(payload.updatedAt),
    deletedAt: toDate(payload.deletedAt),
  };
}

async function encryptGroupPayload(encryptionKey: string | undefined, userId: string, payload: GroupPayload) {
  return {
    id: payload.id,
    userId,
    encryptedName: await encryptString(encryptionKey, payload.name),
    createdAt: new Date(payload.createdAt),
    updatedAt: new Date(payload.updatedAt),
    deletedAt: toDate(payload.deletedAt),
  };
}

function mapContactGroupPayload(userId: string, entityId: string, payload: ContactGroupPayload) {
  return {
    id: entityId,
    userId,
    contactId: payload.contactId,
    groupId: payload.groupId,
    createdAt: new Date(payload.createdAt),
    updatedAt: new Date(payload.updatedAt),
    deletedAt: toDate(payload.deletedAt),
  };
}

async function encryptHotTopicPayload(encryptionKey: string | undefined, userId: string, payload: HotTopicPayload) {
  return {
    id: payload.id,
    userId,
    contactId: payload.contactId,
    encryptedTitle: await encryptString(encryptionKey, payload.title),
    encryptedContext: await encryptNullableString(encryptionKey, payload.context),
    encryptedResolution: await encryptNullableString(encryptionKey, payload.resolution),
    status: payload.status ?? 'active',
    sourceNoteId: payload.sourceNoteId ?? null,
    eventDate: toDate(payload.eventDate),
    birthdayContactId: payload.birthdayContactId ?? null,
    notifiedAt: toDate(payload.notifiedAt),
    resolvedAt: toDate(payload.resolvedAt),
    createdAt: new Date(payload.createdAt),
    updatedAt: new Date(payload.updatedAt),
    deletedAt: toDate(payload.deletedAt),
  };
}

async function decryptContact(encryptionKey: string | undefined, row: any) {
  return {
    id: row.id,
    firstName: await decryptString(encryptionKey, row.encryptedFirstName),
    lastName: await decryptNullableString(encryptionKey, row.encryptedLastName),
    nickname: await decryptNullableString(encryptionKey, row.encryptedNickname),
    avatarUrl: row.avatarUrl,
    gender: row.gender,
    phone: await decryptNullableString(encryptionKey, row.encryptedPhone),
    email: await decryptNullableString(encryptionKey, row.encryptedEmail),
    birthdayDay: row.birthdayDay,
    birthdayMonth: row.birthdayMonth,
    birthdayYear: row.birthdayYear,
    aiSummary: await decryptNullableString(encryptionKey, row.encryptedAiSummary),
    suggestedQuestions: row.encryptedSuggestedQuestions ? await decryptJson<unknown>(encryptionKey, row.encryptedSuggestedQuestions) : null,
    meetingContext: await decryptNullableString(encryptionKey, row.encryptedMeetingContext),
    loves: row.encryptedLoves ? await decryptJson<string[]>(encryptionKey, row.encryptedLoves) : [],
    reminderFrequencyDays: row.reminderFrequencyDays,
    lastContactAt: serializeDate(row.lastContactAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: serializeDate(row.deletedAt),
  };
}

async function decryptNote(encryptionKey: string | undefined, row: any) {
  return {
    id: row.id,
    contactId: row.contactId,
    title: await decryptNullableString(encryptionKey, row.encryptedTitle),
    transcription: await decryptNullableString(encryptionKey, row.encryptedTranscription),
    audioDurationMs: row.audioDurationMs,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: serializeDate(row.deletedAt),
  };
}

async function decryptGroup(encryptionKey: string | undefined, row: any) {
  return {
    id: row.id,
    name: await decryptString(encryptionKey, row.encryptedName),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: serializeDate(row.deletedAt),
  };
}

function serializeContactGroup(row: any) {
  return {
    contactId: row.contactId,
    groupId: row.groupId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: serializeDate(row.deletedAt),
  };
}

async function decryptHotTopic(encryptionKey: string | undefined, row: any) {
  return {
    id: row.id,
    contactId: row.contactId,
    title: await decryptString(encryptionKey, row.encryptedTitle),
    context: await decryptNullableString(encryptionKey, row.encryptedContext),
    resolution: await decryptNullableString(encryptionKey, row.encryptedResolution),
    status: row.status,
    sourceNoteId: row.sourceNoteId,
    eventDate: serializeDate(row.eventDate),
    birthdayContactId: row.birthdayContactId,
    notifiedAt: serializeDate(row.notifiedAt),
    resolvedAt: serializeDate(row.resolvedAt),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: serializeDate(row.deletedAt),
  };
}

/**
 * Verify the target row is either absent or owned by `userId`, and report
 * whether it already exists. The boolean lets callers distinguish a real INSERT
 * from an update of an existing row (the upsert itself doesn't tell us which
 * branch it took) so we can emit `*_created` events only on genuine creations.
 */
async function assertAbsentOrOwned(model: any, id: string, userId: string): Promise<{ exists: boolean }> {
  const existing = await model.findFirst({
    where: { id },
    select: { userId: true },
  });

  if (existing && existing.userId !== userId) {
    throw new SyncRouteError('Cannot mutate another user row', 403);
  }

  return { exists: existing !== null };
}

async function assertContactOwned(tx: any, contactId: string, userId: string) {
  const contact = await tx.syncedContact.findFirst({
    where: { id: contactId, userId },
  });

  if (!contact) {
    throw new SyncRouteError('Referenced contact does not belong to user', 403);
  }
}

async function assertGroupOwned(tx: any, groupId: string, userId: string) {
  const group = await tx.syncedGroup.findFirst({
    where: { id: groupId, userId },
  });

  if (!group) {
    throw new SyncRouteError('Referenced group does not belong to user', 403);
  }
}

/** Result of applying one mutation: the resolved id + whether it was a true INSERT. */
type ApplyResult = { entityId: string; wasInsert: boolean };

async function upsertContact(tx: any, encryptionKey: string | undefined, userId: string, payload: ContactPayload): Promise<ApplyResult> {
  const { exists } = await assertAbsentOrOwned(tx.syncedContact, payload.id, userId);
  const data = await encryptContactPayload(encryptionKey, userId, payload);
  await tx.syncedContact.upsert({
    where: { id: payload.id },
    create: data,
    update: withoutImmutable(data),
  });
  return { entityId: payload.id, wasInsert: !exists };
}

async function upsertNote(tx: any, encryptionKey: string | undefined, userId: string, payload: NotePayload): Promise<ApplyResult> {
  await assertContactOwned(tx, payload.contactId, userId);
  const { exists } = await assertAbsentOrOwned(tx.syncedNote, payload.id, userId);
  const data = await encryptNotePayload(encryptionKey, userId, payload);
  await tx.syncedNote.upsert({
    where: { id: payload.id },
    create: data,
    update: withoutImmutable(data),
  });
  return { entityId: payload.id, wasInsert: !exists };
}

async function upsertGroup(tx: any, encryptionKey: string | undefined, userId: string, payload: GroupPayload): Promise<ApplyResult> {
  const { exists } = await assertAbsentOrOwned(tx.syncedGroup, payload.id, userId);
  const data = await encryptGroupPayload(encryptionKey, userId, payload);
  await tx.syncedGroup.upsert({
    where: { id: payload.id },
    create: data,
    update: withoutImmutable(data),
  });
  return { entityId: payload.id, wasInsert: !exists };
}

async function upsertContactGroup(tx: any, userId: string, entityId: string, payload: ContactGroupPayload): Promise<ApplyResult> {
  await assertContactOwned(tx, payload.contactId, userId);
  await assertGroupOwned(tx, payload.groupId, userId);
  // contact_group has a composite unique key (not the row id) so it can't reuse
  // assertAbsentOrOwned — probe the unique tuple directly to detect a new link.
  const existingLink = await tx.syncedContactGroup.findFirst({
    where: { userId, contactId: payload.contactId, groupId: payload.groupId },
    select: { id: true },
  });
  const data = mapContactGroupPayload(userId, entityId, payload);
  const row = await tx.syncedContactGroup.upsert({
    where: {
      userId_contactId_groupId: {
        userId,
        contactId: payload.contactId,
        groupId: payload.groupId,
      },
    },
    create: data,
    update: withoutImmutable(data),
  });
  return { entityId: row.id, wasInsert: existingLink === null };
}

async function upsertHotTopic(tx: any, encryptionKey: string | undefined, userId: string, payload: HotTopicPayload): Promise<ApplyResult> {
  await assertContactOwned(tx, payload.contactId, userId);
  const { exists } = await assertAbsentOrOwned(tx.syncedHotTopic, payload.id, userId);
  const data = await encryptHotTopicPayload(encryptionKey, userId, payload);
  await tx.syncedHotTopic.upsert({
    where: { id: payload.id },
    create: data,
    update: withoutImmutable(data),
  });
  return { entityId: payload.id, wasInsert: !exists };
}

async function applyMutation(tx: any, encryptionKey: string | undefined, userId: string, mutation: SyncMutation): Promise<ApplyResult> {
  switch (mutation.entityType) {
    case 'contact':
      return upsertContact(tx, encryptionKey, userId, mutation.payload);
    case 'note':
      return upsertNote(tx, encryptionKey, userId, mutation.payload);
    case 'group':
      return upsertGroup(tx, encryptionKey, userId, mutation.payload);
    case 'contact_group':
      return upsertContactGroup(tx, userId, mutation.entityId, mutation.payload);
    case 'hot_topic':
      return upsertHotTopic(tx, encryptionKey, userId, mutation.payload);
  }
}

/**
 * An authoritative product event to emit to PostHog AFTER the sync transaction
 * commits. Collected during apply so we never fire on a rolled-back insert and
 * never touch decrypted content (counts/ids only).
 */
type AuthoritativeEvent = { event: string; properties: Record<string, unknown> };

/**
 * Map a committed sync mutation to its authoritative product event, or null
 * when this entity/operation isn't worth a server-side count.
 *
 * Only `upsert` operations that were a real INSERT become `*_created`; updates
 * of existing rows become `*_updated`; `delete` operations become `*_deleted`.
 * `contact_group` / `hot_topic` get a generic created/updated/deleted so the
 * server can still corroborate group membership and hot-topic activity.
 */
function toAuthoritativeEvent(
  entityType: SyncMutation['entityType'],
  operation: z.infer<typeof syncOperationSchema>,
  wasInsert: boolean
): AuthoritativeEvent | null {
  // Soft-deletes arrive as `upsert` with a non-null deletedAt; an explicit
  // `delete` operation is the unambiguous signal, so we key off that.
  if (operation === 'delete') {
    const deletedName: Partial<Record<SyncMutation['entityType'], string>> = {
      contact: 'contact_deleted',
      note: 'note_deleted',
      group: 'group_deleted',
    };
    const name = deletedName[entityType];
    return name ? { event: name, properties: { authoritative: true } } : null;
  }

  // upsert → created on a genuine insert, updated otherwise.
  const names: Record<SyncMutation['entityType'], { created: string; updated: string } | null> = {
    contact: { created: 'contact_created', updated: 'contact_updated' },
    note: { created: 'note_created', updated: 'note_updated' },
    group: { created: 'group_created', updated: 'group_updated' },
    contact_group: { created: 'contact_added_to_group', updated: 'contact_group_updated' },
    hot_topic: { created: 'hot_topic_created', updated: 'hot_topic_updated' },
  };
  const pair = names[entityType];
  if (!pair) return null;
  return {
    event: wasInsert ? pair.created : pair.updated,
    properties: { authoritative: true },
  };
}

async function applyMutations(tx: any, encryptionKey: string | undefined, userId: string, mutations: SyncMutation[]) {
  const appliedMutationIds: string[] = [];
  const events: AuthoritativeEvent[] = [];
  let cursor = 0n;

  for (const mutation of mutations) {
    const { entityId, wasInsert } = await applyMutation(tx, encryptionKey, userId, mutation);
    const change = await tx.syncChange.create({
      data: {
        userId,
        entityType: mutation.entityType,
        entityId,
        operation: mutation.operation,
      },
    });

    cursor = change.sequence;
    appliedMutationIds.push(mutation.id);

    const authoritative = toAuthoritativeEvent(mutation.entityType, mutation.operation, wasInsert);
    if (authoritative) {
      events.push(authoritative);
    }
  }

  return {
    cursor: cursor.toString(),
    appliedMutationIds,
    events,
  };
}

/**
 * Emit authoritative product events to PostHog after a sync transaction has
 * committed. Best-effort (each capture is itself a no-op-safe try/catch); never
 * blocks the response. No decrypted content ever reaches PostHog here.
 */
function emitAuthoritativeEvents(userId: string, events: AuthoritativeEvent[]): void {
  for (const { event, properties } of events) {
    captureServerEvent(event, userId, properties);
  }
}

async function getEntityPayload(prisma: any, encryptionKey: string | undefined, userId: string, entityType: z.infer<typeof syncEntityTypeSchema>, entityId: string) {
  switch (entityType) {
    case 'contact': {
      const row = await prisma.syncedContact.findFirst({ where: { id: entityId, userId } });
      return row ? decryptContact(encryptionKey, row) : null;
    }
    case 'note': {
      const row = await prisma.syncedNote.findFirst({ where: { id: entityId, userId } });
      return row ? decryptNote(encryptionKey, row) : null;
    }
    case 'group': {
      const row = await prisma.syncedGroup.findFirst({ where: { id: entityId, userId } });
      return row ? decryptGroup(encryptionKey, row) : null;
    }
    case 'contact_group': {
      const row = await prisma.syncedContactGroup.findFirst({ where: { id: entityId, userId } });
      return row ? serializeContactGroup(row) : null;
    }
    case 'hot_topic': {
      const row = await prisma.syncedHotTopic.findFirst({ where: { id: entityId, userId } });
      return row ? decryptHotTopic(encryptionKey, row) : null;
    }
  }
}

type SyncWriteRoute = 'push' | 'initialize';

type RejectedSyncIssue = {
  entity_type: string | null;
  field: string;
  code: string;
};

function describeValidationIssues(body: unknown, issues: z.ZodIssue[]): RejectedSyncIssue[] {
  const mutations = (body as { mutations?: unknown } | null)?.mutations;
  const described = issues.slice(0, 20).map((issue) => {
    const [root, index, ...rest] = issue.path;
    const mutation = root === 'mutations' && typeof index === 'number' && Array.isArray(mutations)
      ? mutations[index] as { entityType?: unknown } | undefined
      : undefined;
    const entityType = typeof mutation?.entityType === 'string' ? mutation.entityType : null;
    const field = root === 'mutations' && typeof index === 'number'
      ? rest.join('.')
      : issue.path.join('.');
    return { entity_type: entityType, field: field || '(root)', code: issue.code };
  });

  const unique = new Map(described.map((issue) => [`${issue.entity_type}|${issue.field}|${issue.code}`, issue]));
  return [...unique.values()];
}

function reportRejectedSync(
  userId: string,
  route: SyncWriteRoute,
  status: number,
  reason: string,
  details: { mutationCount?: number; issues?: RejectedSyncIssue[] } = {}
): void {
  console.warn(`[sync] ${route} rejected (${status})`, JSON.stringify({
    userId,
    reason,
    mutationCount: details.mutationCount ?? null,
    issues: details.issues ?? [],
  }));
  captureServerEvent('sync_push_rejected', userId, {
    route,
    status,
    reason,
    mutation_count: details.mutationCount ?? null,
    issues: details.issues ?? [],
    issue_fields: (details.issues ?? []).map((issue) => `${issue.entity_type ?? '?'}.${issue.field}`),
  });
}

function reportAcceptedSync(userId: string, route: SyncWriteRoute, mutationCount: number): void {
  captureServerEvent('sync_push_succeeded', userId, {
    route,
    mutation_count: mutationCount,
  });
}

function rejectInvalidBody(c: any, userId: string, route: SyncWriteRoute, body: unknown, issues: z.ZodIssue[]) {
  const mutations = (body as { mutations?: unknown } | null)?.mutations;
  reportRejectedSync(userId, route, 400, 'invalid_body', {
    mutationCount: Array.isArray(mutations) ? mutations.length : undefined,
    issues: describeValidationIssues(body, issues),
  });
  return c.json({ error: 'Invalid request body' }, 400);
}

function errorResponse(c: any, error: unknown, fallbackMessage: string, rejection?: { userId: string; route: SyncWriteRoute }) {
  if (error instanceof SyncRouteError) {
    if (rejection) {
      reportRejectedSync(rejection.userId, rejection.route, error.status, error.message);
    }
    return c.json({ error: error.message }, error.status);
  }

  console.error(fallbackMessage, error);
  return c.json({ error: fallbackMessage }, 500);
}

syncRoutes.get('/bootstrap', async (c) => {
  try {
    const user = c.get('user');
    const prisma = getPrisma(c.env.DATABASE_URL);
    const latestChange = await prisma.syncChange.findFirst({
      where: { userId: user.id },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });

    return c.json({
      hasServerData: latestChange !== null,
      cursor: serializeCursor(latestChange?.sequence),
    });
  } catch (error) {
    return errorResponse(c, error, 'Failed to bootstrap sync');
  }
});

syncRoutes.post('/initialize', async (c) => {
  try {
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const validation = syncBatchSchema.safeParse(body);
    if (!validation.success) {
      return rejectInvalidBody(c, user.id, 'initialize', body, validation.error.issues);
    }

    const prisma = getPrisma(c.env.DATABASE_URL);
    const latestChange = await prisma.syncChange.findFirst({
      where: { userId: user.id },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });

    if (latestChange) {
      return c.json({ error: 'Server sync state already exists' }, 409);
    }

    const { events, ...result } = await prisma.$transaction((tx: any) =>
      applyMutations(tx, c.env.SYNC_ENCRYPTION_KEY, user.id, validation.data.mutations)
    );

    // Transaction committed → fire authoritative product events (best-effort).
    emitAuthoritativeEvents(user.id, events);
    reportAcceptedSync(user.id, 'initialize', validation.data.mutations.length);

    return c.json(result);
  } catch (error) {
    return errorResponse(c, error, 'Failed to initialize sync', { userId: c.get('user').id, route: 'initialize' });
  }
});

syncRoutes.post('/push', async (c) => {
  try {
    const user = c.get('user');
    const body = await c.req.json().catch(() => null);
    const validation = syncBatchSchema.safeParse(body);
    if (!validation.success) {
      return rejectInvalidBody(c, user.id, 'push', body, validation.error.issues);
    }

    const prisma = getPrisma(c.env.DATABASE_URL);
    const { events, ...result } = await prisma.$transaction((tx: any) =>
      applyMutations(tx, c.env.SYNC_ENCRYPTION_KEY, user.id, validation.data.mutations)
    );

    // Transaction committed → fire authoritative product events (best-effort).
    emitAuthoritativeEvents(user.id, events);
    reportAcceptedSync(user.id, 'push', validation.data.mutations.length);

    return c.json(result);
  } catch (error) {
    return errorResponse(c, error, 'Failed to push sync mutations', { userId: c.get('user').id, route: 'push' });
  }
});

syncRoutes.get('/changes', async (c) => {
  try {
    const user = c.get('user');
    const cursor = parseCursor(c.req.query('cursor') ?? '0');
    if (cursor == null) {
      return c.json({ error: 'Invalid cursor' }, 400);
    }

    const prisma = getPrisma(c.env.DATABASE_URL);
    const changeRows = await prisma.syncChange.findMany({
      where: {
        userId: user.id,
        sequence: { gt: cursor },
      },
      orderBy: { sequence: 'asc' },
      take: 500,
    });

    const changes = [];
    let latestCursor = cursor;
    for (const change of changeRows) {
      latestCursor = change.sequence;
      const payload = await getEntityPayload(prisma, c.env.SYNC_ENCRYPTION_KEY, user.id, change.entityType, change.entityId);
      if (!payload) {
        continue;
      }

      changes.push({
        sequence: change.sequence.toString(),
        entityType: change.entityType,
        entityId: change.entityId,
        operation: change.operation,
        payload,
      });
    }

    return c.json({
      cursor: latestCursor.toString(),
      changes,
      hasMore: changeRows.length === 500,
    });
  } catch (error) {
    return errorResponse(c, error, 'Failed to fetch sync changes');
  }
});
