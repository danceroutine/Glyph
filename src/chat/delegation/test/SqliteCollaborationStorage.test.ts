import * as fs from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { SqliteCollaborationStorage } from '#src/chat/delegation/SqliteCollaborationStorage.js';

vi.mock('node:fs', { spy: true });

describe(SqliteCollaborationStorage, () => {
  it('starts with no delegation history when a read-only workspace has never written its store', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'glyph-collaboration-'));
    onTestFinished(() => rm(directory, { force: true, recursive: true }));

    const collaboration = await SqliteCollaborationStorage.open(
      join(directory, 'new-workspace', 'collaboration.sqlite'),
      false,
    );
    try {
      expect(collaboration.delegations).toEqual([]);
      expect(await readdir(directory)).toEqual([]);
    } finally {
      collaboration.dispose();
    }
  });

  it('starts without history when another process removes the database before a read-only open', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'glyph-collaboration-'));
    onTestFinished(() => rm(directory, { force: true, recursive: true }));
    const path = join(directory, 'removed.sqlite');
    const observed = fs.statSync(directory);
    vi.mocked(fs.statSync).mockReturnValueOnce(observed);

    const collaboration = await SqliteCollaborationStorage.open(path, false);
    try {
      expect(collaboration.delegations).toEqual([]);
    } finally {
      collaboration.dispose();
    }
  });

  it('fails startup if the writable storage location is a directory', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'glyph-collaboration-'));
    onTestFinished(() => rm(directory, { force: true, recursive: true }));

    await expect(SqliteCollaborationStorage.open(directory, true)).rejects.toThrow();
  });

  it('surfaces corrupt collaboration data to the desktop host', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'glyph-collaboration-'));
    onTestFinished(() => rm(directory, { force: true, recursive: true }));
    const path = join(directory, 'collaboration.sqlite');
    await writeFile(path, 'Invalid collaboration database');

    await expect(SqliteCollaborationStorage.open(path, false)).rejects.toMatchObject({ code: 'SQLITE_NOTADB' });
  });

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
    const readOnly = await SqliteCollaborationStorage.open(path, false);
    try {
      expect(readOnly.child('child')).toMatchObject({ parentChatId: 'parent', status: 'interrupted' });
      expect(readOnly.message('message')).toBeUndefined();
    } finally {
      readOnly.dispose();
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
