import { z } from 'zod';
import { expect, test as it } from './GlyphWorkbench.fixture.mjs';
import { ScriptedProvider } from './ScriptedProvider.mjs';

it.describe('Glyph in the native Code OSS workbench', () => {
  it.fixme('becomes usable within two seconds of loading the workbench window', async ({ glyph }) => {
    const started = Date.now();
    await glyph.reload();
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('keeps Glyph as the only chat tab across window reloads', async ({ glyph }) => {
    const expectOnlyGlyph = async () => {
      await expect(
        glyph.page.getByRole('tablist', { name: 'Open chats' }).getByRole('tab', { name: 'Native integration' }),
      ).toBeVisible();
      await expect(glyph.page.getByRole('tab', { name: /^Chat(?:\s|$)/u })).toHaveCount(0);
      await expect(glyph.page.locator('[id="workbench.panel.chat"]')).toHaveCount(0);
    };
    await expectOnlyGlyph();
    await glyph.reload();
    await expectOnlyGlyph();
    await glyph.send('Glyph remains available without the built-in chat.');
    await glyph.waitForResponse();
    await expect(glyph.assistantEntries).toHaveCount(1);
  });

  it('opens the Glyph sidebar from the command palette with an accessible message composer', async ({ glyph }) => {
    await expect(glyph.composer).toBeEditable();
    await expect(glyph.composer).toHaveAttribute('aria-multiline', 'true');
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
    await expect(glyph.page.getByRole('button', { name: /^Attach active file/u })).toHaveCount(0);
  });

  it('sends a message to the packaged utility host and renders its complete response exactly once', async ({
    glyph,
  }) => {
    await glyph.send('Explain this project.');
    await glyph.waitForResponse();
    await expect(glyph.userEntries).toHaveCount(1);
    await expect(glyph.userEntries.first()).toContainText('Explain this project.');
    await expect(glyph.assistantEntries).toHaveCount(1);
    await expect(glyph.diagnostics).toHaveCount(0);
    await expect(glyph.composer).toHaveText('');
  });

  it('shows a partial answer while the host is still streaming and restores Send when it finishes', async ({
    glyph,
  }) => {
    await glyph.send('Stream the answer.');
    await expect(glyph.sendButton).toHaveText('Cancel');
    await expect(glyph.assistantEntries.first()).toContainText('The packaged');
    await expect(glyph.assistantEntries.first()).not.toContainText('transport.');
    await glyph.waitForResponse();
  });

  it('preserves an unsubmitted draft and composer focus through streaming updates', async ({ glyph }) => {
    await glyph.send('Stream while I write the next question.');
    await expect(glyph.sendButton).toHaveText('Cancel');
    await expect(glyph.assistantEntries.first()).toContainText('The packaged');
    await glyph.composer.fill('Keep this next question as a draft.');
    await expect(glyph.composer).toHaveText('Keep this next question as a draft.');
    await glyph.waitForResponse();
    await expect(glyph.composer).toHaveText('Keep this next question as a draft.');
    await expect(glyph.composer).toBeFocused();
    await expect(glyph.userEntries).toHaveCount(1);
    await glyph.sendButton.click();
    await glyph.waitForResponse(1);
    await expect(glyph.userEntries.last()).toContainText('Keep this next question as a draft.');
  });

  it('updates an existing assistant row during streaming instead of replacing its DOM node', async ({ glyph }) => {
    await glyph.send('Keep the same response element.');
    await expect(glyph.assistantEntries.first()).toContainText('The packaged');
    const row = await glyph.assistantEntries.first().elementHandle();
    if (!row) throw new Error('The assistant row is missing.');
    try {
      await glyph.waitForResponse();
      expect(await row.evaluate(element => element.isConnected)).toBe(true);
      expect(await row.textContent()).toContain('transport.');
    } finally {
      await row.dispose();
    }
  });

  it('submits a message with Enter', async ({ glyph }) => {
    await glyph.composer.fill('Send from the keyboard.');
    await glyph.composer.press('Enter');
    await glyph.waitForResponse();
    await expect(glyph.userEntries.first()).toContainText('Send from the keyboard.');
  });

  it('uses Shift+Enter for a newline and preserves multiline message text', async ({ glyph }) => {
    await glyph.composer.fill('First line');
    await glyph.composer.press('Shift+Enter');
    await glyph.composer.pressSequentially('Second line');
    await expect(glyph.composer.locator('p')).toHaveText(['First line', 'Second line']);
    await expect(glyph.userEntries).toHaveCount(0);
    await glyph.sendButton.click();
    await glyph.waitForResponse();
    await expect(glyph.userEntries.first().locator('[data-glyph-source] p')).toHaveText(['First line', 'Second line']);
  });

  it('ignores an empty or whitespace-only message without creating a conversation turn', async ({ glyph }) => {
    await glyph.sendButton.click();
    await glyph.send(' \n\t ');
    await expect(glyph.userEntries).toHaveCount(0);
    await expect(glyph.assistantEntries).toHaveCount(0);
    await expect(glyph.diagnostics).toHaveCount(0);
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
  });

  it('renders markup in a user message as literal text rather than creating HTML elements', async ({ glyph }) => {
    const message = '<strong>literal markup</strong> & <img src="fixture">';
    await glyph.send(message);
    await glyph.waitForResponse();
    await expect(glyph.userEntries.first().locator('[data-glyph-source]')).toHaveText(message);
    await expect(glyph.userEntries.locator('img')).toHaveCount(0);
  });

  it('cancels an answer in progress and lets the user send another message afterward', async ({ glyph }) => {
    await glyph.send('Cancel this answer.');
    await expect(glyph.sendButton).toHaveText('Cancel');
    await expect(glyph.assistantEntries.first()).toContainText('The packaged');
    await glyph.sendButton.click();
    await expect(glyph.diagnostics).toContainText(['Response cancelled.']);
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
    await expect(glyph.assistantEntries.first()).not.toContainText('transport.');
    await glyph.send('Now answer another question.');
    await glyph.waitForResponse(1);
    await expect(glyph.userEntries).toHaveCount(2);
    await expect(glyph.assistantEntries).toHaveCount(2);
  });

  it('keeps successive conversation turns in order without overwriting earlier answers', async ({ glyph }) => {
    await glyph.send('First question.');
    await glyph.waitForResponse();
    await glyph.send('Second question.');
    await glyph.waitForResponse(1);
    await expect(glyph.userEntries.locator('[data-glyph-source]')).toHaveText(['First question.', 'Second question.']);
    await expect(glyph.assistantEntries).toHaveCount(2);
    await expect(glyph.assistantEntries.first()).toContainText('transport.');
  });

  it('can send another message after reloading the workbench window', async ({ glyph }) => {
    await glyph.send('Before reload.');
    await glyph.waitForResponse();
    const reloaded = glyph.page.waitForEvent('domcontentloaded');
    await glyph.command('Developer: Reload Window');
    await reloaded;
    await glyph.open();
    await glyph.send('After reload.');
    await expect(glyph.userEntries.last()).toContainText('After reload.');
    await expect(glyph.assistantEntries.last()).toContainText('transport.');
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
  });

  it('restores completed conversation text after the workbench reconnects', async ({ glyph }) => {
    await glyph.send('Remember this conversation across a window reload.');
    await glyph.waitForResponse();
    const reloaded = glyph.page.waitForEvent('domcontentloaded');
    await glyph.command('Developer: Reload Window');
    await reloaded;
    await glyph.open();
    await expect(glyph.userEntries.locator('[data-glyph-source]')).toHaveText([
      'Remember this conversation across a window reload.',
    ]);
    await expect(glyph.assistantEntries).toHaveCount(1);
    await glyph.waitForResponse();
  });

  it('rejects a conversation request from a second window with overlapping workspace roots', async ({ glyph }) => {
    await glyph.send('Keep this workspace owned by the original window.');
    await glyph.waitForResponse();
    const duplicate = await glyph.duplicateWorkspace();
    await duplicate.composer.fill('Try to use the same files from the duplicated workspace.');
    await expect(duplicate.diagnostics).toContainText([/overlap.*owned by window/iu]);
    await expect(duplicate.sendButton).toBeDisabled();
    await expect(duplicate.assistantEntries).toHaveCount(0);
    await glyph.send('The original workspace remains usable.');
    await glyph.waitForResponse(1);
  });
});

it.describe('An untrusted workspace', () => {
  it.use({ trustedWorkspace: false });
  it('prevents sending project context until the workspace is trusted', async ({ glyph }) => {
    await glyph.send('Do not expose this untrusted project.');
    await expect(glyph.diagnostics).toContainText([/Workspace trust is required/u]);
    await expect(glyph.assistantEntries).not.toContainText(['The packaged Glyph host is connected']);
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
  });
});

it.describe('The production runtime with no configured account', () => {
  it.use({ productionRuntime: true });

  it('offers browser sign-in from the editor', async ({ glyph }) => {
    const provider = glyph.page.locator('.quick-input-list').getByText('Connect a new account', { exact: true });
    await glyph.command('Glyph: Add Account');
    await expect(provider).toBeVisible();
    await glyph.page.keyboard.press('Escape');
    await expect(provider).toBeHidden();

    await glyph.page.getByRole('button', { name: 'Chat history', exact: true }).click();
    const history = glyph.page.getByRole('complementary', { name: 'Chat history' });
    await history.getByRole('button', { name: 'Add account', exact: true }).click();
    await expect(provider).toBeVisible();
    await glyph.page.keyboard.press('Escape');
    await expect(provider).toBeHidden();
  });

  it('asks the user to sign in with inference access before sending a message', async ({ glyph }) => {
    await glyph.send('Explain this project.');
    await expect(glyph.diagnostics).toContainText([
      'Sign in to a Glyph account with inference access before sending a message.',
    ]);
    await expect(glyph.assistantEntries).toHaveCount(0);
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
  });
});

it.describe('Native management of Glyph accounts', () => {
  it.use({ scriptedProvider: true, userSettings: { 'window.dialogStyle': 'custom' } });

  it('lists the connected Glyph account and updates it after signing out', async ({ glyph, provider }) => {
    if (!provider) throw new Error('Expected a signed-in fixture.');
    const email = provider.accounts[0].email;
    const picker = glyph.page.locator('.quick-input-list');
    await glyph.command('Manage Accounts');
    await expect(picker.getByText('Glyph · Connected', { exact: true })).toBeVisible();
    await picker.getByText(email, { exact: true }).click();
    await picker.getByText('Sign Out', { exact: true }).click();
    await glyph.page.getByRole('dialog').getByRole('button', { name: 'Sign Out', exact: true }).click();
    await expect(glyph.page.getByText('No model available', { exact: true })).toBeVisible();

    await glyph.command('Manage Accounts');
    await expect(picker.getByText(email, { exact: true })).toBeVisible();
    await expect(picker.getByText('Glyph · Signed out', { exact: true })).toBeVisible();
    await picker.getByText(email, { exact: true }).click();
    await expect(picker.getByText('Reconnect', { exact: true })).toBeVisible();
  });
});

// These product contracts intentionally remain visible as pending in --list and
// the HTML report. Enabling one requires a user-visible control and assertions;
// calling hidden services would bypass the behavior this suite promises to it.
// Proposal review contracts now run in GlyphProposals.test.mjs.
it.describe('Pending desktop product contracts', () => {
  it.fixme('attaches the selected unsaved editor text to the next message', async () => {});
  it.fixme(
    'moves an oversized pasted text block into a separately inspectable attachment instead of filling the composer text area',
    async () => {},
  );
});

// Chat annotation contracts are exercised in GlyphPlansAnnotations.test.mjs.

it.describe('Pending editor Tab completion', () => {
  it.fixme('offers an inline completion for the current editor context and accepts it with Tab', async () => {});
  it.fixme(
    'dismisses an inline completion without changing the document and never accepts a stale suggestion',
    async () => {},
  );
});

// Proposal annotation and rebuttal contracts are exercised in GlyphProposals.test.mjs.

// Queue, immediate-send, and steering contracts run in GlyphMessageQueue and GlyphComposerCommands.

it.describe('Context compaction', () => {
  it.use({
    scriptedProvider: true,
    scriptedAccounts: [
      {
        subject: 'electron-fixture',
        email: 'fixture@example.invalid',
        token: 'glyph-electron-fixture-token',
        models: [{ slug: 'catalog-compaction-model', name: 'Scripted model', contextWindow: 272_000 }],
      },
    ],
    workspaceFiles: {
      'AGENTS.md': 'Use the project naming convention.',
      'src/AGENTS.md': 'Follow the nested convention for source files.',
      'src/proof.txt': 'Verified tool read before compaction.',
    },
  });
  const item = { type: 'compaction', id: 'compact-test', encrypted_content: 'opaque-fixture' };
  const count = (/** @type {unknown} */ input) => ({
    body: { input_tokens: JSON.stringify(input).includes(item.id) ? 200 : 240_000 },
  });

  it('shows compaction, then continues with the pending message while keeping the earlier turn visible', async ({
    glyph,
    provider,
  }) => {
    if (!provider) throw new Error('Expected the scripted provider.');
    const earlierQuestion = 'Keep the interface stable. The migration decision remains open.';
    provider.enqueue(
      {
        output: [
          ScriptedProvider.tool('read_project_file', { path: 'src/proof.txt', start_line: null, end_line: null }),
        ],
      },
      { chunks: ['The earlier answer.'], usage: { input: 240_000 } },
      { chunks: ['Continuing after compaction.'] },
    );
    provider.contextRoutes.set('/v1/responses/input_tokens', count);
    const compact = Promise.withResolvers();
    let compactionInput;
    provider.contextRoutes.set('/v1/responses/compact', async input => {
      compactionInput = input;
      await compact.promise;
      const saved = /** @type {{ input: { type?: string }[] }} */ (input);
      const priorToolRound = saved.input.filter(entry =>
        ['function_call', 'function_call_output'].includes(entry.type ?? ''),
      );
      return { body: { output: [{ role: 'user', content: earlierQuestion }, ...priorToolRound, item] } };
    });
    await glyph.send(earlierQuestion);
    await expect(glyph.assistantEntries.first()).toContainText('The earlier answer.');
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
    await glyph.send('Continue once.');
    try {
      await expect(glyph.page.getByRole('status').filter({ hasText: 'Compacting context' })).toBeVisible();
    } finally {
      compact.resolve(undefined);
    }
    await expect(glyph.userEntries.first()).toContainText(earlierQuestion);
    await expect(glyph.assistantEntries.first()).toContainText('The earlier answer.');
    await expect(glyph.assistantEntries.last()).toContainText('Continuing after compaction.');
    await expect(glyph.page.getByText('Compacting context…', { exact: true })).toHaveCount(0);
    const resumed = provider.requests.at(-1)?.body.input;
    expect(resumed?.[0]).toEqual({ role: 'user', content: earlierQuestion });
    expect(resumed).toContainEqual(item);
    expect(resumed?.at(-1)).toEqual({ role: 'user', content: 'Continue once.' });
    expect(JSON.stringify(resumed)).toContain('Verified tool read before compaction.');
    expect(JSON.stringify(resumed)).toContain('Use the project naming convention.');
    expect(JSON.stringify(resumed)).not.toContain('Follow the nested convention for source files.');
    expect(JSON.stringify(compactionInput)).not.toContain('Use the project naming convention.');
    expect(JSON.stringify(compactionInput)).not.toContain('Follow the nested convention for source files.');
  });

  it('restores the composer draft when compaction fails before admission', async ({ glyph, provider }) => {
    if (!provider) throw new Error('Expected the scripted provider.');
    provider.enqueue({ chunks: ['The earlier answer.'], usage: { input: 240_000 } });
    provider.contextRoutes.set('/v1/responses/input_tokens', count);
    provider.contextRoutes.set('/v1/responses/compact', () => ({
      status: 503,
      body: { error: { message: 'Unavailable' } },
    }));
    await glyph.send('The earlier question.');
    await expect(glyph.assistantEntries.first()).toContainText('The earlier answer.');
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
    await glyph.send('Keep this draft.');
    await expect(glyph.composer).toHaveText('Keep this draft.');
    await expect(glyph.diagnostics.first()).toContainText('Could not compact conversation context');
    expect(provider.requests).toHaveLength(1);
    await expect(glyph.userEntries).toHaveCount(1);
    await expect(glyph.assistantEntries.first()).toContainText('The earlier answer.');
    provider.contextRoutes.set('/v1/responses/compact', () => ({ body: { output: [item] } }));
    provider.enqueue({ chunks: ['Retried once.'] });
    await glyph.sendButton.click();
    await expect(glyph.assistantEntries.last()).toContainText('Retried once.');
    await expect(glyph.userEntries).toHaveCount(2);
    await expect(glyph.userEntries.last()).toContainText('Keep this draft.');
  });
});

it.describe('Pending usage metering and settings', () => {
  it.fixme(
    'lets the user rebind send, queue, interrupt, and steer shortcuts through the workbench keyboard shortcut settings',
    async () => {},
  );
  it.fixme(
    'exposes supported Glyph options in Settings and preserves their values across a window reload',
    async () => {},
  );
});

// Hook return values below are product contracts, not instructions to the test runner.
// Each hook needs an isolated executable fixture and observable UI/side-effect assertions before enabling it.
it.describe('Pending conversation and tool hooks', () => {
  it.fixme(
    'runs sessionStart for a new conversation and applies returned environment variables and context without allowing it to block creation',
    async () => {},
  );
  it.fixme('runs sessionEnd when a conversation ends and logs but otherwise ignores its response', async () => {});
  it.fixme(
    'lets beforeSubmitPrompt return continue: false to block sending and show the hook’s message',
    async () => {},
  );
  it.fixme('lets preToolUse allow a tool call or deny it before any tool side effects occur', async () => {});
  it.fixme('uses preToolUse updated_input as the tool’s input instead of the original input', async () => {});
  it.fixme('adds postToolUse context after a successful tool result', async () => {});
  it.fixme('lets postToolUse replace the model-visible result of an MCP tool but not a non-MCP tool', async () => {});
  it.fixme(
    'runs postToolUseFailure after a tool error, timeout, or denial and adds its retry advice to context',
    async () => {},
  );
  it.fixme('honors beforeShellExecution allow and deny decisions before running a shell command', async () => {});
  it.fixme(
    'waits for the user’s approval when beforeShellExecution returns ask and does not execute a declined command',
    async () => {},
  );
  it.fixme(
    'passes the command, output, and duration to afterShellExecution without letting its response alter the outcome',
    async () => {},
  );
  it.fixme('honors beforeMCPExecution allow and deny decisions before invoking an MCP tool', async () => {});
  it.fixme(
    'waits for the user’s approval when beforeMCPExecution returns ask and does not invoke a declined tool',
    async () => {},
  );
  it.fixme(
    'passes the tool input and JSON result to afterMCPExecution as an observation-only notification',
    async () => {},
  );
  it.fixme(
    'honors beforeReadFile allow and deny decisions and keeps denied file contents out of model context',
    async () => {},
  );
  it.fixme(
    'notifies afterFileEdit of completed edits so a configured formatter can process the changed files',
    async () => {},
  );
  it.fixme(
    'honors subagentStart allow and deny decisions and treats ask as deny without launching a subagent',
    async () => {},
  );
  it.fixme(
    'delivers subagentStop followup_message to the finishing subagent so it can continue working',
    async () => {},
  );
  it.fixme(
    'submits stop followup_message automatically as the next user message after the agent’s turn ends',
    async () => {},
  );
  it.fixme(
    'shows the preCompact message but does not let its response block compaction or replace the summary',
    async () => {},
  );
  it.fixme(
    'passes the completed response text to afterAgentResponse as an observation-only notification',
    async () => {},
  );
  it.fixme(
    'passes provider-exposed thinking blocks and their duration to afterAgentThought without exposing private model reasoning',
    async () => {},
  );
});

it.describe('Pending Tab and workspace lifecycle hooks', () => {
  it.fixme(
    'honors beforeTabFileRead allow and deny decisions before reading context for an editor completion',
    async () => {},
  );
  it.fixme(
    'notifies afterTabFileEdit of accepted completion edits with their exact line and column ranges',
    async () => {},
  );
  it.fixme(
    'runs workspaceOpen when opening a workspace and loads the extra plugin directories returned in pluginPaths',
    async () => {},
  );
  it.fixme(
    'runs workspaceOpen again on each workspace folder change and loads newly returned pluginPaths',
    async () => {},
  );
});

it.describe('Pending language-server integration', () => {
  // Refactoring contracts must exercise an IDE language provider and inspect
  // recorded agent tool calls plus resulting editor/filesystem changes. A
  // model-generated text patch alone does not establish LSP integration.
  it.fixme(
    'lets the agent move a symbol to another file through an available IDE/LSP refactor action that updates affected imports and references without generating replacement file contents',
    async () => {},
  );
  it.fixme(
    'lets the agent rename a symbol through the IDE/LSP rename capability across its definitions and references without changing unrelated same-named symbols',
    async () => {},
  );
  it.fixme(
    'presents IDE/LSP refactoring edits for review, preserves files on rejection, and lets editor Undo reverse an accepted refactor across all affected files',
    async () => {},
  );
  it.fixme(
    'reports when the requested IDE/LSP refactor is unavailable for the selected symbol or language without claiming completion or silently substituting generated text edits',
    async () => {},
  );
  it.fixme(
    'uses language-server diagnostics and symbol information from the active project to answer code questions',
    async () => {},
  );
  it.fixme(
    'refreshes language-server context after unsaved edits instead of reporting stale diagnostics or symbol locations',
    async () => {},
  );
  it.fixme(
    'explains that language-server context is unavailable when the project has no language server',
    async () => {},
  );
});

it.describe('Authorized cross-chat communication', () => {
  it.use({ scriptedProvider: true });

  it('discovers only linked chats and exchanges attributed messages without mixing transcripts', async ({
    glyph,
    provider,
  }) => {
    if (!provider) throw new Error('Expected the scripted provider.');
    const parent = glyph.page.getByRole('tab', { name: 'Native integration', exact: true });
    const peerPrompt = 'Recipient chat only';
    await glyph.page.getByRole('button', { name: 'New chat', exact: true }).click();
    provider.enqueue({ chunks: ['The recipient is ready.'] });
    await glyph.send(peerPrompt);
    await expect(glyph.assistantEntries.last()).toContainText('The recipient is ready.');
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
    const peer = glyph.page.getByRole('tab', { name: peerPrompt, exact: true });
    await peer.waitFor();
    await parent.click();

    const unlinked = ScriptedProvider.tool('discover_chats', {}, { namespace: 'collaboration', callId: 'unlinked' });
    provider.enqueue({ output: [unlinked] }, { chunks: ['No chats are currently linked.'] });
    await glyph.send('Find any linked chats.');
    await expect(glyph.assistantEntries.last()).toContainText('No chats are currently linked.');
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
    expect(
      provider.requests
        .at(-1)
        ?.body.input.find(item => item.call_id === unlinked.call_id && item.type === 'function_call_output')?.output,
    ).toBe('[]');

    await glyph.page.getByRole('button', { name: 'Chat actions', exact: true }).click();
    await glyph.page.getByRole('menuitem', { name: 'Manage Linked Chats…', exact: true }).click();
    const picker = glyph.page.locator('.quick-input-widget');
    await picker
      .locator('.quick-input-list .monaco-list-row')
      .filter({ hasText: peerPrompt })
      .locator('.monaco-checkbox')
      .click();
    await picker.locator('input').first().press('Enter');
    await expect(picker).not.toBeVisible();

    const linked = ScriptedProvider.tool('discover_chats', {}, { namespace: 'collaboration', callId: 'linked' });
    provider.enqueue({ output: [linked] }, { chunks: ['The selected chat is now linked.'] });
    await glyph.send('Find the linked chat again.');
    await expect(glyph.assistantEntries.last()).toContainText('The selected chat is now linked.');
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
    const discovered = provider.requests
      .at(-1)
      ?.body.input.find(item => item.call_id === linked.call_id && item.type === 'function_call_output')?.output;
    if (!discovered) throw new Error('Expected a discovery result.');
    const peers = z
      .array(z.object({ chat_id: z.string(), title: z.string(), kind: z.literal('linked chat') }))
      .parse(JSON.parse(discovered));
    expect(peers).toEqual([{ chat_id: expect.any(String), title: peerPrompt, kind: 'linked chat' }]);

    const message = 'Check whether the fixture is ready.';
    const send = ScriptedProvider.tool(
      'send_message',
      { chat_id: peers[0]?.chat_id, text: message },
      { namespace: 'collaboration', callId: 'authorized-send' },
    );
    const denied = ScriptedProvider.tool(
      'send_message',
      { chat_id: 'unlinked-fixture', text: 'This stays in the source chat.' },
      { namespace: 'collaboration', callId: 'denied-send' },
    );
    provider.enqueue(
      { output: [send, denied] },
      {
        match: body => body.input.some(item => item.type === 'function_call_output' && item.call_id === send.call_id),
        chunks: ['The message was sent to the linked chat.'],
      },
      {
        match: body =>
          body.input.some(
            item =>
              item.role === 'assistant' &&
              typeof item.content === 'string' &&
              item.content.includes('"type":"agent_message"') &&
              item.content.includes(message),
          ),
        chunks: ['I received the linked message.'],
      },
    );
    await glyph.send('Ask the linked agent to check.');
    await expect(glyph.assistantEntries.last()).toContainText('The message was sent to the linked chat.');
    await expect(glyph.page.getByText(/Sent to/u).filter({ hasText: peerPrompt })).toBeVisible();
    const unauthorized = provider.requests
      .flatMap(request => request.body.input)
      .find(item => item.type === 'function_call_output' && item.call_id === denied.call_id);
    expect(unauthorized?.output).toContain('has not been linked');
    await peer.click();
    await expect(glyph.assistantEntries.last()).toContainText('I received the linked message.');
    await expect(glyph.page.getByText(/From/u).filter({ hasText: 'Native integration' })).toBeVisible();
    await expect(glyph.userEntries).toHaveCount(1);
    await expect(glyph.userEntries.first()).toContainText(peerPrompt);
    provider.assertConsumed();
  });
});

// Measure the packaged renderer before choosing a virtualization strategy.
it.fixme(
  'keeps very long conversations responsive with bounded rendered history while preserving scroll position, streaming, code-block state, selection, and annotation navigation',
  async () => {
    // Seed thousands of mixed-size turns, including fenced code, diagrams, and tool groups.
    // Measure initial load, memory/DOM growth, scroll latency, and streaming updates;
    // evaluate viewport virtualization/windowing with variable-height rows.
    // Scrolling into older history must not jump back to the latest turn; returning
    // to a row must preserve actions, wrap state, selected text, and annotation anchors.
  },
);
