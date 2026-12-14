import type { Meta, StoryObj } from '@storybook/preact-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { GlyphConfiguration } from './GlyphConfiguration.presentational.tsx';

const meta = {
  title: 'Glyph/Editor/Configuration',
  component: GlyphConfiguration,
  globals: { paneWidth: '1000' },
  decorators: [
    Story => (
      <div style={{ height: 'min(760px, 100vh)' }}>
        <Story />
      </div>
    ),
  ],
  args: {
    view: {
      skills: [
        {
          id: 'project:release-notes',
          origin: { id: 'project', label: 'Project skill', scope: 'project', compatibility: 'glyph' },
          path: '.glyph/skills/release-notes/SKILL.md',
          directory: '.glyph/skills/release-notes',
          scope: '.',
          name: 'release-notes',
          description: 'Draft release notes from changes since the last tag.',
          enabled: true,
          status: 'active',
          allowedTools: [],
          uri: 'file:///workspace/.glyph/skills/release-notes/SKILL.md',
        },
      ],
      sources: [
        {
          id: 'agents_md:root',
          kind: 'agents_md',
          label: 'AGENTS.md',
          path: 'AGENTS.md',
          scope: '.',
          status: 'active',
        },
        {
          id: 'glyph_user_rule:citations',
          kind: 'glyph_user_rule',
          label: 'Glyph user rule',
          name: 'Cite sources',
          path: '~/.glyph/rules/citations.mdc',
          scope: '.',
          status: 'active',
          activation: 'manual',
          managementPath: 'rules/citations.mdc',
          managementRevision: 'abc',
        },
      ],
      openSkill: fn(),
      openSource: fn(async () => {}),
      ruleManagement: {
        createUserRule: fn(async () => {}),
        setUserRuleEnabled: fn(async () => {}),
        deleteUserRule: fn(async () => {}),
      },
    },
  },
} satisfies Meta<typeof GlyphConfiguration>;
export default meta;
type Story = StoryObj<typeof meta>;

export const EmptyMcpServers: Story = {};
export const NewMcpServer: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'New MCP server' }));
    await expect(canvas.getByLabelText('Server URL')).toBeVisible();
  },
};

const mcpServers = [
  {
    id: 'workspace-docs',
    name: 'Workspace Docs',
    scope: 'project',
    source: '.glyph/mcp.json',
    transport: 'Streamable HTTP',
    status: 'connected',
    authentication: 'signed-in',
    enabled: true,
    tools: [
      { name: 'find_document', enabled: true },
      { name: 'update_document', enabled: false },
    ],
  },
  {
    id: 'task-catalog',
    name: 'Task Catalog',
    scope: 'user',
    source: '~/.glyph/mcp.json',
    transport: 'stdio',
    status: 'attention',
    enabled: true,
    message: 'The server did not respond during initialization.',
    tools: [],
  },
] as const;

export const ServerList: Story = { args: { mcpServers } };
export const ServerDetails: Story = {
  args: { mcpServers },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: /Workspace Docs/u }));
    await expect(canvas.getByText('find_document')).toBeVisible();
  },
};
export const Skills: Story = { args: { initialSection: 'skills' } };
export const Rules: Story = { args: { initialSection: 'rules' } };
export const Hooks: Story = { args: { initialSection: 'hooks' } };
