import type { Meta, StoryObj } from '@storybook/preact-vite';
import type { GlyphDelegation } from '#src/desktop/protocol/events/GlyphDelegation.js';
import {
  GlyphAgentDelivery,
  GlyphDelegationCard,
  GlyphDelegationDrawer,
  GlyphDelegationHeader,
  GlyphDelegationResult,
} from './GlyphCollaboration.presentational.tsx';

const task = {
  id: 'usage-review',
  parentChatId: 'parent',
  parentRunId: 'run',
  childChatId: 'child',
  title: 'Trace usage accounting',
  instruction: 'Find where cached tokens are counted and report back.',
  model: 'GPT-6.2-Sol',
  mode: 'background',
  status: 'running',
  createdAt: '2026-12-10T20:40:00Z',
} satisfies GlyphDelegation;

const meta = {
  title: 'Glyph/Chat/Sub-agents',
  component: GlyphDelegationCard,
  args: { task, open: () => {}, stop: () => {} },
} satisfies Meta<typeof GlyphDelegationCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Running: Story = {};
export const WaitingForApproval: Story = { args: { status: 'Waiting for your approval' } };
export const Completed: Story = {
  args: { task: { ...task, status: 'completed', result: 'Cached tokens are reported separately from billed input.' } },
  render: args => (
    <>
      <GlyphDelegationCard {...args} />
      <GlyphDelegationResult {...args} />
    </>
  ),
};
export const Failed: Story = {
  args: { task: { ...task, status: 'failed', result: 'The test fixture could not be opened.' } },
  render: args => (
    <>
      <GlyphDelegationCard {...args} />
      <GlyphDelegationResult {...args} />
    </>
  ),
};
export const BackgroundDrawer: Story = {
  render: args => (
    <div style={{ maxWidth: 520, margin: 14 }}>
      <GlyphDelegationDrawer
        tasks={[
          args,
          {
            ...args,
            task: { ...task, id: 'docs-check', title: 'Check documentation', instruction: 'Review the usage guide.' },
          },
        ]}
      />
      <div
        style={{
          position: 'relative',
          padding: 16,
          background: 'var(--vscode-editor-background)',
          border: '1px solid var(--vscode-panel-border)',
          borderRadius: 12,
        }}
      >
        Plan, build, / for skills, @ for context
      </div>
    </div>
  ),
};
export const ChildTranscriptHeader: Story = {
  render: ({ task: selectedTask }) => (
    <GlyphDelegationHeader task={selectedTask} parentTitle="Investigate account usage" openParent={() => {}} />
  ),
};
export const FollowupFromParent: Story = {
  render: () => (
    <GlyphAgentDelivery
      message={{
        id: 'followup',
        fromChatId: 'parent',
        fromRunId: 'run',
        toChatId: 'child',
        text: 'While you are there, check whether reasoning tokens are included in the output total.',
        createdAt: task.createdAt,
        status: 'sent',
      }}
      sending={false}
      parent
      title="Investigate account usage"
    />
  ),
};
