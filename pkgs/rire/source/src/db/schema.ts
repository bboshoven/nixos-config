import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

export const statuses = [
  'queued',
  'running',
  'waiting',
  'completed',
  'failed',
  'cancelled',
  'limited',
  'interrupted',
] as const;
export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    workflow_id: text('workflow_id').notNull(),
    workflow_json: text('workflow_json').notNull(),
    source: text('source').notNull(),
    input_json: text('input_json').notNull(),
    dedup_key: text('dedup_key').unique(),
    status: text('status', { enum: statuses }).notNull(),
    thread_id: text('thread_id'),
    pending_prompt: text('pending_prompt').notNull(),
    step_count: integer('step_count').notNull().default(0),
    active_ms: integer('active_ms').notNull().default(0),
    started_at: integer('started_at'),
    created_at: integer('created_at').notNull(),
    updated_at: integer('updated_at').notNull(),
    summary: text('summary'),
    question: text('question'),
    error: text('error'),
  },
  (table) => [index('jobs_status').on(table.status, table.created_at)],
);

export const steps = sqliteTable(
  'steps',
  {
    job_id: text('job_id')
      .notNull()
      .references(() => jobs.id),
    number: integer('number').notNull(),
    prompt: text('prompt').notNull(),
    decision_json: text('decision_json'),
    error: text('error'),
    started_at: integer('started_at').notNull(),
    finished_at: integer('finished_at'),
  },
  (table) => [primaryKey({ columns: [table.job_id, table.number] })],
);

export const images = sqliteTable(
  'images',
  {
    job_id: text('job_id')
      .notNull()
      .references(() => jobs.id),
    step_number: integer('step_number').notNull(),
    position: integer('position').notNull(),
    name: text('name').notNull(),
    data_url: text('data_url').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.job_id, table.step_number, table.position] }),
  ],
);

export const configAdditions = sqliteTable(
  'config_additions',
  {
    kind: text('kind', {
      enum: ['workflows', 'schedules', 'webhooks'],
    }).notNull(),
    id: text('id').notNull(),
    definition: text('definition').notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.id] })],
);

export const configDeletions = sqliteTable(
  'config_deletions',
  {
    kind: text('kind', {
      enum: ['workflows', 'schedules', 'webhooks'],
    }).notNull(),
    id: text('id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.id] })],
);

export const schedules = sqliteTable('schedules', {
  id: text('id').primaryKey(),
  definition: text('definition').notNull(),
  next_due: integer('next_due').notNull(),
});
