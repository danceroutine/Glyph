import { statSync } from 'node:fs';
import { chmod, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { z } from 'zod';
import type { AgentMessageDelivery, AgentDelegation } from './AgentDelegation.ts';
import { AgentCollaboration, type CollaborationStorage } from './AgentCollaboration.ts';

type RecordKind = 'task' | 'message';

const taskSchema = z.strictObject({
  id: z.string(),
  parentChatId: z.string(),
  parentRunId: z.string(),
  parentToolCallId: z.string().exactOptional(),
  childChatId: z.string(),
  title: z.string(),
  instruction: z.string(),
  model: z.string(),
  mode: z.enum(['blocking', 'background']),
  status: z.enum(['starting', 'running', 'stopping', 'completed', 'failed', 'stopped', 'interrupted']),
  createdAt: z.string(),
  settledAt: z.string().exactOptional(),
  resultDeliveredAt: z.string().exactOptional(),
  result: z.string().exactOptional(),
});
const messageSchema = z.strictObject({
  id: z.string(),
  fromChatId: z.string(),
  fromRunId: z.string(),
  toChatId: z.string(),
  text: z.string(),
  createdAt: z.string(),
  status: z.enum(['queued', 'sent', 'undelivered']),
  settledAt: z.string().exactOptional(),
  replyToMessageId: z.string().exactOptional(),
  toRunId: z.string().exactOptional(),
});

/** Persists workspace-scoped collaboration identity independently of model history. */
export class SqliteCollaborationStorage implements CollaborationStorage {
  private constructor(private readonly db: Database.Database) {}

  static async open(path: string, writable: boolean, readSubagentLimit?: () => number): Promise<AgentCollaboration> {
    if (writable) await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    else if (!statSync(path, { throwIfNoEntry: false }))
      return new AgentCollaboration(undefined, [], [], readSubagentLimit);
    let database: Database.Database;
    try {
      database = new Database(path, { readonly: !writable, fileMustExist: !writable });
    } catch (error) {
      if (!writable && error instanceof Database.SqliteError && error.code === 'SQLITE_CANTOPEN')
        return new AgentCollaboration(undefined, [], [], readSubagentLimit);
      throw error;
    }
    const store = new SqliteCollaborationStorage(database);
    try {
      if (writable) {
        await chmod(path, 0o600);
        database.pragma('journal_mode = WAL');
        database.exec(
          'CREATE TABLE IF NOT EXISTS collaboration (kind TEXT NOT NULL, id TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY (kind, id))',
        );
      }
      const tasks = store.load('task', taskSchema);
      const messages = writable ? store.load('message', messageSchema) : [];
      const collaboration = new AgentCollaboration(writable ? store : undefined, tasks, messages, readSubagentLimit);
      if (!writable) store.dispose();
      return collaboration;
    } catch (error) {
      store.dispose();
      throw error;
    }
  }

  saveDelegation(record: AgentDelegation): void {
    this.save('task', record);
  }

  saveMessage(record: AgentMessageDelivery): void {
    this.save('message', record);
  }

  dispose(): void {
    this.db.close();
  }

  private load<T>(kind: RecordKind, schema: z.ZodType<T>): T[] {
    return this.db
      .prepare<[RecordKind], { record: string }>('SELECT record FROM collaboration WHERE kind = ? ORDER BY rowid')
      .all(kind)
      .map(row => schema.parse(JSON.parse(row.record)));
  }

  private save(kind: RecordKind, record: { readonly id: string }): void {
    this.db
      .prepare(
        'INSERT INTO collaboration (kind, id, record) VALUES (?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET record = excluded.record',
      )
      .run(kind, record.id, JSON.stringify(record));
  }
}
