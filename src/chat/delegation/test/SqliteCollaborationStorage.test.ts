import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { SqliteCollaborationStorage } from '#src/chat/delegation/SqliteCollaborationStorage.js';

describe(SqliteCollaborationStorage, () => {
  it('restores the parent link and marks unfinished work after the runtime restarts', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'glyph-collaboration-'));
    onTestFinished(async () => {
      await rm(directory, { force: true, recursive: true });
    });
    const path = join(directory, 'collaboration.sqlite');
    const original = await SqliteCollaborationStorage.open(path, true);
    const createdAt = '2026-12-10T20:40:00Z';
    try {
      original.reserve({
        id: 'task',
        parentChatId: 'parent',
        parentRunId: 'turn',
        childChatId: 'child',
        title: 'Collect usage',
        instruction: 'Inspect usage.',
        model: 'Model',
        mode: 'background',
        status: 'running',
        createdAt,
      });
      original.record({
        id: 'message',
        fromChatId: 'parent',
        fromRunId: 'turn',
        toChatId: 'child',
        text: 'Include reasoning tokens.',
        status: 'queued',
        createdAt,
      });
      original.setGrant('parent', ['peer']);
    } finally {
      original.dispose();
    }
    const reopened = await SqliteCollaborationStorage.open(path, true);
    try {
      expect(reopened.child('child')).toMatchObject({ parentChatId: 'parent', status: 'interrupted' });
      expect(reopened.message('message')).toMatchObject({ status: 'undelivered' });
      expect(reopened.peers('parent')).toEqual([]);
    } finally {
      reopened.dispose();
    }
  });
});
