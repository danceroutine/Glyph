import type { Meta, StoryObj } from '@storybook/preact-vite';
import { useState } from 'preact/hooks';
import type { GlyphSettingsState } from '#src/desktop/workbench/GlyphSettingsView.js';
import { GlyphFollowUpBehavior } from '#src/desktop/workbench/GlyphFollowUpBehavior.js';
import { GlyphSettings } from './GlyphSettings.presentational.tsx';

const meta = {
  title: 'Glyph/Settings',
  globals: { paneWidth: '1000' },
  component: GlyphSettings,
  args: {
    state: {
      canLoadModels: true,
      providers: [
        {
          id: 'openai',
          name: 'ChatGPT',
          accounts: [
            { provider: 'openai', id: 'personal', label: 'Personal', connected: true, inferenceAccess: true },
            { provider: 'openai', id: 'work', label: 'Work', connected: true, inferenceAccess: true },
          ],
        },
      ],
      maxLiveSubagents: 30,
      followUpBehavior: GlyphFollowUpBehavior.QUEUE,
      preferIntegratedBrowser: false,
      modeSwitchPolicy: { autoApprove: false, timeoutSeconds: 15 },
    },
    actions: {
      loadAccountModels: async (_provider: string, account: string) => [
        { slug: 'gpt-sol', name: 'GPT Sol' },
        ...(account === 'personal' ? [{ slug: 'gpt-astra', name: 'GPT Astra' }] : []),
      ],
      setSubagentModel: () => {},
      setMaxLiveSubagents: () => {},
      setFollowUpBehavior: () => {},
      setPreferIntegratedBrowser: () => {},
      setModeSwitchAutoApprove: () => {},
      setModeSwitchTimeoutSeconds: () => {},
      openEditorSettings: () => {},
      openConfiguration: () => {},
    },
  },
} satisfies Meta<typeof GlyphSettings>;
export default meta;

export const Settings: StoryObj<typeof meta> = {
  render: args => {
    const [state, put] = useState<GlyphSettingsState>(args.state);
    return (
      <div style={{ height: 'calc(100vh - 32px)', minHeight: 420 }}>
        <GlyphSettings
          state={state}
          actions={{
            ...args.actions,
            setSubagentModel: (id, model) => {
              put(current => ({
                ...current,
                providers: current.providers.map(provider => {
                  if (provider.id !== id) return provider;
                  const { subagentModel: _, ...rest } = provider;
                  return model ? { ...rest, subagentModel: model } : rest;
                }),
              }));
            },
            setMaxLiveSubagents: maxLiveSubagents => {
              put(current => ({ ...current, maxLiveSubagents }));
            },
            setFollowUpBehavior: followUpBehavior => {
              put(current => ({ ...current, followUpBehavior }));
            },
            setPreferIntegratedBrowser: preferIntegratedBrowser => {
              put(current => ({ ...current, preferIntegratedBrowser }));
            },
            setModeSwitchAutoApprove: autoApprove => {
              put(current => ({ ...current, modeSwitchPolicy: { ...current.modeSwitchPolicy, autoApprove } }));
            },
            setModeSwitchTimeoutSeconds: timeoutSeconds => {
              put(current => ({ ...current, modeSwitchPolicy: { ...current.modeSwitchPolicy, timeoutSeconds } }));
            },
          }}
        />
      </div>
    );
  },
};
