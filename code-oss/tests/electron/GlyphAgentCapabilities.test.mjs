import { expect, test as it } from './GlyphWorkbench.fixture.mjs';
import { ScriptedProvider } from './ScriptedProvider.mjs';

// Plan Mode, web tools, and shell wakes have dedicated workbench suites.

/** @typedef {import('./ScriptedProvider.mjs').ResponseRequestBody} ResponseRequestBody */

/** @param {ResponseRequestBody} body @param {string} text */
function hasInput(body, text) {
  return body.input.some(item =>
    typeof item.content === 'string'
      ? item.content.includes(text)
      : item.content?.some(part => part.text?.includes(text)) === true,
  );
}

/** @param {ResponseRequestBody} body @param {string} callId */
function hasResult(body, callId) {
  return body.input.some(item => item.type === 'function_call_output' && item.call_id === callId);
}

it.describe('Blocking sub-agents', () => {
  it.use({ scriptedProvider: true });

  it('opens the live child read-only and returns its result to the parent exactly once', async ({
    glyph,
    provider,
  }) => {
    if (!provider) throw new Error('Expected the scripted provider.');
    const task = {
      title: 'Inspect fixture output',
      instruction: 'Read the fixture output and report back.',
      mode: 'blocking',
    };
    const delegate = ScriptedProvider.tool('delegate', task, { namespace: 'collaboration', callId: 'blocking-task' });
    provider.enqueue(
      { output: [delegate] },
      { match: body => hasInput(body, task.instruction), hold: true, chunks: ['The child found the expected output.'] },
      { match: body => hasResult(body, delegate.call_id), chunks: ['The blocking task reported its result.'] },
    );
    await glyph.send('Delegate a blocking task.');
    const taskCard = glyph.page.getByLabel(`Sub-agent: ${task.title}`, { exact: true });
    await expect(taskCard.getByRole('status')).toHaveText('Working…');
    await expect.poll(() => provider.requests.length).toBe(2);
    await taskCard
      .getByRole('button', { name: new RegExp(task.title, 'u') })
      .first()
      .click();
    await expect(glyph.page.getByRole('tab', { name: task.title })).toHaveAttribute('aria-selected', 'true');
    await expect(glyph.composer).toHaveCount(0);
    await expect(glyph.userEntries.first()).toContainText(task.instruction);
    await expect(glyph.assistantEntries.last()).toContainText('The child found');
    provider.release(1);
    await glyph.page.getByRole('button', { name: `Close ${task.title}`, exact: true }).click();
    await expect(glyph.assistantEntries.last()).toContainText('The blocking task reported its result.');
    await expect(taskCard.getByRole('status')).toHaveText('Completed');
    const continuation = provider.requests.find(request => hasResult(request.body, delegate.call_id));
    const results = continuation?.body.input.filter(
      item => item.call_id === delegate.call_id && item.type === 'function_call_output',
    );
    expect(results).toHaveLength(1);
    expect(results?.[0]?.output).toContain('The child found the expected output.');
    provider.assertConsumed();
  });
  it('reports a child failure without leaving the parent waiting', async ({ glyph, provider }) => {
    if (!provider) throw new Error('Expected the scripted provider.');
    const task = { title: 'Try a failing task', instruction: 'Attempt this fixture task.', mode: 'blocking' };
    const delegate = ScriptedProvider.tool('delegate', task, { namespace: 'collaboration', callId: 'failing-task' });
    provider.enqueue(
      { output: [delegate] },
      { match: body => hasInput(body, task.instruction), failure: 'Fixture child failed.' },
      { match: body => hasResult(body, delegate.call_id), chunks: ['The child task failed and the parent continued.'] },
    );
    await glyph.send('Try a blocking task that fails.');
    await expect(glyph.assistantEntries.last()).toContainText('The child task failed and the parent continued.');
    await expect(glyph.page.getByLabel(`Sub-agent: ${task.title}`).getByRole('status')).toHaveText('Failed');
    const output = provider.requests
      .find(request => hasResult(request.body, delegate.call_id))
      ?.body.input.find(item => item.type === 'function_call_output' && item.call_id === delegate.call_id);
    expect(output?.output).toContain('"status":"failed"');
    provider.assertConsumed();
  });

  it('cancels a blocking child when the parent is cancelled', async ({ glyph, provider }) => {
    if (!provider) throw new Error('Expected the scripted provider.');
    const task = { title: 'Hold the child', instruction: 'Keep this fixture child active.', mode: 'blocking' };
    provider.enqueue(
      { output: [ScriptedProvider.tool('delegate', task, { namespace: 'collaboration', callId: 'cancel-task' })] },
      { match: body => hasInput(body, task.instruction), hold: true },
    );
    await glyph.send('Delegate and wait.');
    await expect.poll(() => provider.requests.length).toBe(2);
    await glyph.sendButton.click();
    await expect(glyph.page.getByLabel(`Sub-agent: ${task.title}`).getByRole('status')).toHaveText('Stopped');
    await expect.poll(() => provider.requests[1]?.closed).toBe(true);
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
    expect(provider.requests).toHaveLength(2);
    provider.assertConsumed();
  });
});

it.describe('Background sub-agents', () => {
  it.use({ scriptedProvider: true });

  it('keeps the parent composer usable and reports a finished background child in the parent', async ({
    glyph,
    provider,
  }) => {
    if (!provider) throw new Error('Expected the scripted provider.');
    const task = {
      title: 'Check fixture data',
      instruction: 'Inspect the fixture data in the background.',
      mode: 'background',
    };
    const delegate = ScriptedProvider.tool('delegate', task, { namespace: 'collaboration', callId: 'background-task' });
    provider.enqueue(
      { output: [delegate] },
      {
        match: body => hasInput(body, task.instruction) && !hasResult(body, delegate.call_id),
        hold: true,
        chunks: ['Background task result.'],
      },
      {
        match: body => hasResult(body, delegate.call_id) && !hasInput(body, '"type":"delegation_result"'),
        chunks: ['You can continue while the check runs.'],
      },
      {
        match: body => hasInput(body, '"type":"delegation_result"'),
        chunks: ['The background check finished.'],
      },
    );
    await glyph.send('Start the background check.');
    await expect(glyph.assistantEntries.last()).toContainText('You can continue while the check runs.');
    await expect(glyph.sendButton).toHaveText('Send (Enter)');
    const gutter = glyph.page.getByRole('region', { name: 'Background sub-agents', exact: true });
    await gutter.getByRole('button', { name: '1 background sub-agent' }).click();
    await expect(gutter.getByRole('button', { name: task.instruction })).toBeVisible();
    const childRequest = provider.requests.findIndex(
      request => hasInput(request.body, task.instruction) && !hasResult(request.body, delegate.call_id),
    );
    expect(childRequest).toBeGreaterThan(0);
    provider.release(childRequest);
    await expect(gutter).toHaveCount(0);
    await expect(glyph.assistantEntries.last()).toContainText('The background check finished.');
    await expect(glyph.userEntries).toHaveCount(1);
    await expect(glyph.page.getByLabel(`Sub-agent: ${task.title}`).getByRole('status')).toHaveText('Completed');
    expect(provider.requests.filter(request => hasInput(request.body, '"type":"delegation_result"'))).toHaveLength(1);
    provider.assertConsumed();
  });
  it('keeps concurrent children distinct when one stops and the other completes', async ({ glyph, provider }) => {
    if (!provider) throw new Error('Expected the scripted provider.');
    const tasks = [
      { title: 'Hold the first child', instruction: 'First child task, hold this request.', mode: 'background' },
      { title: 'Finish the second child', instruction: 'Second child task, return this result.', mode: 'background' },
    ];
    const calls = tasks.map((task, index) =>
      ScriptedProvider.tool('delegate', task, { namespace: 'collaboration', callId: `parallel-${index}` }),
    );
    provider.enqueue(
      { output: calls },
      ...tasks.map(task => ({
        match: (/** @type {ResponseRequestBody} */ body) =>
          hasInput(body, task.instruction) && !calls.some(call => hasResult(body, call.call_id)),
        hold: true,
        chunks: [`${task.title} is reporting.`],
      })),
      { match: body => calls.every(call => hasResult(body, call.call_id)), chunks: ['Both children started.'] },
    );
    await glyph.send('Run two background tasks.');
    await expect(glyph.assistantEntries.last()).toContainText('Both children started.');
    await expect.poll(() => provider.requests.length).toBe(4);
    const first = glyph.page.getByLabel('Sub-agent: Hold the first child', { exact: true });
    const second = glyph.page.getByLabel('Sub-agent: Finish the second child', { exact: true });
    await first.hover();
    provider.enqueue({
      match: body => hasInput(body, '"type":"delegation_result"'),
      chunks: ['The first child stopped.'],
    });
    await first.getByRole('button', { name: 'Stop Hold the first child' }).click();
    await expect(first.getByRole('status')).toHaveText('Stopped');
    await expect(second.getByRole('status')).toHaveText('Working…');
    await expect(glyph.assistantEntries.last()).toContainText('The first child stopped.');
    provider.enqueue({
      match: body => hasInput(body, '"type":"delegation_result"'),
      chunks: ['The second child completed.'],
    });
    provider.release(
      provider.requests.findIndex(
        request =>
          hasInput(request.body, tasks[1].instruction) && !calls.some(call => hasResult(request.body, call.call_id)),
      ),
    );
    await expect(second.getByRole('status')).toHaveText('Completed');
    await expect(glyph.assistantEntries.last()).toContainText('The second child completed.');
    provider.assertConsumed();
  });

  it('preserves the parent mode and denies a child attempt to escalate it', async ({ glyph, provider }) => {
    if (!provider) throw new Error('Expected the scripted provider.');
    const task = {
      title: 'Plan from the fixture',
      instruction: 'Inspect the fixture under Plan mode.',
      mode: 'blocking',
    };
    const delegate = ScriptedProvider.tool('delegate', task, { namespace: 'collaboration', callId: 'plan-child' });
    const escalate = ScriptedProvider.tool(
      'request_mode_switch',
      { target: 'agent', description: 'Attempt escalation' },
      { namespace: 'interaction', callId: 'child-escalation' },
    );
    provider.enqueue(
      { output: [delegate] },
      { match: body => hasInput(body, task.instruction), output: [escalate] },
      { match: body => hasResult(body, escalate.call_id), chunks: ['The child stayed in Plan mode.'] },
      { match: body => hasResult(body, delegate.call_id), chunks: ['The parent stayed in Plan mode.'] },
    );
    await glyph.page.getByRole('combobox', { name: 'Conversation mode' }).click();
    await glyph.page.getByRole('option', { name: 'Plan', exact: true }).click();
    await glyph.send('Delegate planning work.');
    await expect(glyph.assistantEntries.last()).toContainText('The parent stayed in Plan mode.');
    const child = provider.requests.find(request => hasInput(request.body, task.instruction));
    expect(JSON.stringify(child?.body.tools)).not.toContain('request_mode_switch');
    const output = provider.requests
      .find(request => hasResult(request.body, escalate.call_id))
      ?.body.input.find(item => item.type === 'function_call_output' && item.call_id === escalate.call_id);
    expect(output?.output).toContain('TOOL_SCOPE_DENIED');
    provider.assertConsumed();
  });
});

// Web Fetch and Web Search contracts run in GlyphWeb.test.mjs.

// Background shell wake and termination contracts run in GlyphBackgroundShells.test.mjs.
