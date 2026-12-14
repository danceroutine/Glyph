import { isEnumValue } from '#src/shared/validators/isEnumValue.js';
import { useEffect, useId, useState } from 'preact/hooks';
import { ArrowUpRight, Bot, Boxes, Settings2 } from 'lucide-preact';
import { Button, ButtonAppearance, ButtonSize } from '#code-oss/ui/Button/Button.tsx';
import { css, tokens } from '#code-oss/ui/design-system/index.ts';
import { DEFAULT_SUBAGENT_LIMIT, isSubagentLimit } from '#src/chat/SubagentLimit.js';
import { GlyphFollowUpBehavior } from '#src/desktop/workbench/GlyphFollowUpBehavior.js';
import type {
  GlyphProviderSettings,
  GlyphSettingsActions,
  GlyphSettingsState,
} from '#src/desktop/workbench/GlyphSettingsView.js';
import type { GlyphAccountSummary } from '#src/desktop/protocol/events/GlyphAccountSummary.js';
import type { GlyphModelSummary } from '#src/desktop/protocol/events/GlyphModelSummary.js';
import { GlyphSubagentModelPicker } from './GlyphSubagentModelPicker.presentational.tsx';

const styles = {
  page: css({
    boxSizing: 'border-box',
    background: tokens.surface.canvas,
    color: tokens.text.primary,
    height: '100%',
    overflowY: 'auto',
    containerType: 'inline-size',
    fontFamily: tokens.font.family.body,
  }),
  grid: css({
    boxSizing: 'border-box',
    maxWidth: 1120,
    margin: '0 auto',
    padding: '32px 32px 48px',
    display: 'grid',
    gridTemplateColumns: '172px minmax(0,1fr)',
    alignItems: 'start',
    columnGap: 32,
    '@container (max-width: 600px)': {
      gridTemplateColumns: 'minmax(0,1fr)',
      rowGap: 20,
      padding: '20px 14px 36px',
    },
  }),
  nav: css({ display: 'grid', gap: 4 }),
  title: css({ fontSize: 23, lineHeight: 1.2, fontWeight: tokens.font.weight.semibold, margin: '0 0 12px' }),
  navButton: css({
    '&&': { justifyContent: 'flex-start', padding: '7px 9px', color: tokens.text.muted },
    '&[aria-current="page"]': { background: tokens.list.hoverBackground, color: tokens.text.primary },
  }),
  navGroup: css({
    display: 'grid',
    gap: 4,
    marginTop: 12,
    paddingTop: 12,
    borderTop: tokens.border.default,
  }),
  groupLabel: css({ color: tokens.text.muted, fontSize: tokens.font.size.detail, margin: '0 9px 4px' }),
  groupHeading: css({ color: tokens.text.muted, fontSize: tokens.font.size.detail, margin: '0 0 8px' }),
  heading: css({ margin: '0 0 14px', fontSize: 18, fontWeight: tokens.font.weight.semibold }),
  group: css({ border: tokens.border.default, borderRadius: 8, background: tokens.surface.pane }),
  row: css({
    display: 'flex',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    alignItems: 'center',
    padding: '14px 16px',
    gap: 12,
    '& + &': { borderTop: tokens.border.default },
  }),
  label: css({ fontSize: tokens.font.size.body, fontWeight: tokens.font.weight.semibold }),
  description: css({
    color: tokens.text.muted,
    fontSize: tokens.font.size.detail,
    lineHeight: 1.5,
    margin: '4px 0 0',
  }),
  form: css({ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }),
  control: css({
    boxSizing: 'border-box',
    minHeight: 28,
    color: tokens.input.foreground,
    background: tokens.input.background,
    border: tokens.input.border,
    borderRadius: tokens.input.radius,
    padding: '4px 8px',
    font: 'inherit',
    '&:focus-visible': { outline: tokens.focus.ring },
  }),
  number: css({ width: 108 }),
  error: css({ color: tokens.text.error, margin: '4px 0 0', fontSize: tokens.font.size.detail }),
};

export interface GlyphSettingsProps {
  readonly state: GlyphSettingsState;
  readonly actions: GlyphSettingsActions;
}

export function GlyphSettings({ state, actions }: GlyphSettingsProps) {
  const [section, setSection] = useState<'agents' | 'general'>('agents');
  const [providerId, setProviderId] = useState<string>();
  const provider = state.providers.find(candidate => candidate.id === providerId);
  const behaviorId = useId();
  const browserId = useId();
  const modeSwitchId = useId();
  const sectionId = useId();

  return (
    <div class={styles.page}>
      <div class={styles.grid}>
        <div>
          <h1 class={styles.title}>Glyph Settings</h1>
          <nav class={styles.nav} aria-label="Glyph settings sections">
            <Button
              class={styles.navButton}
              appearance={ButtonAppearance.BORDERLESS_GHOST}
              aria-current={!provider && section === 'agents' ? 'page' : undefined}
              onClick={() => {
                setProviderId(undefined);
                setSection('agents');
              }}
            >
              <Bot size={16} aria-hidden="true" /> Agents
            </Button>
            <Button
              class={styles.navButton}
              appearance={ButtonAppearance.BORDERLESS_GHOST}
              aria-current={!provider && section === 'general' ? 'page' : undefined}
              onClick={() => {
                setProviderId(undefined);
                setSection('general');
              }}
            >
              <Settings2 size={16} aria-hidden="true" /> General
            </Button>
            {state.providers.length > 0 && (
              <div class={styles.navGroup} role="group" aria-label="Providers">
                <div class={styles.groupLabel} aria-hidden="true">
                  Providers
                </div>
                {state.providers.map(candidate => (
                  <Button
                    key={candidate.id}
                    class={styles.navButton}
                    appearance={ButtonAppearance.BORDERLESS_GHOST}
                    aria-current={provider?.id === candidate.id ? 'page' : undefined}
                    onClick={() => {
                      setProviderId(candidate.id);
                    }}
                  >
                    <Boxes size={16} aria-hidden="true" /> {candidate.name}
                  </Button>
                ))}
              </div>
            )}
          </nav>
        </div>
        {provider ? (
          <ProviderSettings
            key={provider.id}
            headingId={sectionId}
            provider={provider}
            canLoadModels={state.canLoadModels}
            actions={actions}
          />
        ) : section === 'agents' ? (
          <section aria-labelledby={sectionId}>
            <h2 id={sectionId} class={styles.heading}>
              Agents
            </h2>
            <div class={styles.group}>
              <NumberPreference
                label="Maximum live sub-agents"
                description="Shared by all chats in a workspace. Use 0 to disable new delegations."
                value={state.maxLiveSubagents}
                defaultValue={DEFAULT_SUBAGENT_LIMIT}
                min={0}
                save={actions.setMaxLiveSubagents}
              />
              <div class={styles.row}>
                <div>
                  <label for={behaviorId} class={styles.label}>
                    Follow-up messages
                  </label>
                  <p class={styles.description}>What Send does while Glyph is responding.</p>
                </div>
                <select
                  class={styles.control}
                  id={behaviorId}
                  value={state.followUpBehavior}
                  onChange={event => {
                    const value = event.currentTarget.value;
                    if (isEnumValue(GlyphFollowUpBehavior, value)) actions.setFollowUpBehavior(value);
                  }}
                >
                  <option value={GlyphFollowUpBehavior.QUEUE}>Queue</option>
                  <option value={GlyphFollowUpBehavior.SEND_IMMEDIATELY}>Send immediately</option>
                </select>
              </div>
              <div class={styles.row}>
                <div>
                  <label for={modeSwitchId} class={styles.label}>
                    Automatically approve mode switches
                  </label>
                  <p class={styles.description}>Approve an agent’s request when the countdown ends.</p>
                </div>
                <input
                  id={modeSwitchId}
                  type="checkbox"
                  checked={state.modeSwitchPolicy.autoApprove}
                  onChange={event => {
                    actions.setModeSwitchAutoApprove(event.currentTarget.checked);
                  }}
                />
              </div>
              <NumberPreference
                label="Mode switch countdown"
                description="Number of seconds to wait for a decision."
                value={state.modeSwitchPolicy.timeoutSeconds}
                min={5}
                max={300}
                save={actions.setModeSwitchTimeoutSeconds}
              />
            </div>
          </section>
        ) : (
          <section aria-labelledby={sectionId}>
            <h2 id={sectionId} class={styles.heading}>
              General
            </h2>
            <div class={styles.group}>
              <div class={styles.row}>
                <div>
                  <label for={browserId} class={styles.label}>
                    Open web links in Glyph
                  </label>
                  <p class={styles.description}>Use the integrated browser for links in chat.</p>
                </div>
                <input
                  id={browserId}
                  type="checkbox"
                  checked={state.preferIntegratedBrowser}
                  onChange={event => {
                    actions.setPreferIntegratedBrowser(event.currentTarget.checked);
                  }}
                />
              </div>
              <div class={styles.row}>
                <div>
                  <div class={styles.label}>VS Code Settings</div>
                  <p class={styles.description}>Configure the editor and workbench.</p>
                </div>
                <Button appearance={ButtonAppearance.OUTLINE} onClick={actions.openEditorSettings}>
                  Open VS Code Settings <ArrowUpRight size={14} aria-hidden="true" />
                </Button>
              </div>
              {actions.openImport && (
                <div class={styles.row}>
                  <div>
                    <div class={styles.label}>Import settings and tools</div>
                    <p class={styles.description}>
                      Bring your editor profiles, extensions, and agent configuration into Glyph.
                    </p>
                  </div>
                  <Button appearance={ButtonAppearance.OUTLINE} onClick={actions.openImport}>
                    Open Import Wizard <ArrowUpRight size={14} aria-hidden="true" />
                  </Button>
                </div>
              )}
              {actions.openConfiguration && (
                <div class={styles.row}>
                  <div>
                    <div class={styles.label}>Glyph Configuration</div>
                    <p class={styles.description}>Manage MCP servers, skills, and rules.</p>
                  </div>
                  <Button appearance={ButtonAppearance.OUTLINE} onClick={actions.openConfiguration}>
                    Open Configuration <ArrowUpRight size={14} aria-hidden="true" />
                  </Button>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function ProviderSettings({
  headingId,
  provider,
  canLoadModels,
  actions,
}: {
  readonly headingId: string;
  readonly provider: GlyphProviderSettings;
  readonly canLoadModels: boolean;
  readonly actions: GlyphSettingsActions;
}) {
  const [selectedAccountId, selectAccount] = useState<string>();
  const [attempt, retry] = useState(0);
  const [catalog, setCatalog] = useState<{
    readonly account: GlyphAccountSummary;
    readonly attempt: number;
    readonly models?: readonly GlyphModelSummary[];
  }>();
  const account = provider.accounts.find(candidate => candidate.id === selectedAccountId) ?? provider.accounts[0];
  const catalogAccount = canLoadModels ? account : undefined;
  const { loadAccountModels } = actions;
  useEffect(() => {
    if (!catalogAccount) {
      setCatalog(undefined);
      return;
    }
    let current = true;
    void loadAccountModels(provider.id, catalogAccount.id).then(
      models => {
        if (current) setCatalog({ account: catalogAccount, attempt, models });
      },
      () => {
        if (current) setCatalog({ account: catalogAccount, attempt });
      },
    );
    return () => {
      current = false;
    };
  }, [provider.id, catalogAccount, attempt, loadAccountModels]);

  const loaded =
    catalogAccount && catalog?.account === catalogAccount && catalog.attempt === attempt ? catalog : undefined;
  const failed = Boolean(loaded && !loaded.models);
  const status = !canLoadModels
    ? 'Open a local workspace in its owner window to browse models.'
    : !account
      ? 'Connect an account to choose a specific model.'
      : !loaded
        ? 'Loading models…'
        : !loaded.models
          ? 'Models could not be loaded.'
          : loaded.models.length === 0
            ? 'This account has no available models.'
            : '';

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} class={styles.heading}>
        {provider.name}
      </h2>
      <h3 class={styles.groupHeading}>Task Models</h3>
      <div class={styles.group}>
        <div class={styles.row}>
          <div>
            <div class={styles.label}>Sub-agent model</div>
            <p class={styles.description}>
              Sub-agents use the parent chat’s account. Naming a model in your request overrides this setting for that
              task.
            </p>
            {failed && (
              <Button
                appearance={ButtonAppearance.BORDERLESS_GHOST}
                onClick={() => {
                  retry(attempt + 1);
                }}
              >
                Retry loading models
              </Button>
            )}
          </div>
          <GlyphSubagentModelPicker
            preference={provider.subagentModel}
            models={loaded?.models ?? []}
            status={status}
            onSelect={model => {
              actions.setSubagentModel(provider.id, model);
            }}
          />
        </div>
        {provider.accounts.length > 1 && (
          <div class={styles.row}>
            <label class={styles.form}>
              <span class={styles.label}>Browse models from</span>
              <select
                class={styles.control}
                value={account?.id}
                onChange={event => {
                  selectAccount(event.currentTarget.value);
                }}
              >
                {provider.accounts.map(candidate => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
      </div>
    </section>
  );
}

function NumberPreference({
  label,
  description,
  value,
  defaultValue,
  min,
  max,
  save,
}: {
  readonly label: string;
  readonly description: string;
  readonly value: number;
  readonly defaultValue?: number;
  readonly min: number;
  readonly max?: number;
  readonly save: (value: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState('');
  const displayed = draft ?? String(value);
  const commit = (text: string) => {
    const number = text.trim() === '' ? undefined : Number(text);
    if (!isSubagentLimit(number) || number < min || (max !== undefined && number > max)) {
      setError(
        max === undefined
          ? `Enter a whole number of ${min} or more.`
          : `Enter a whole number between ${min} and ${max}.`,
      );
      return;
    }
    save(number);
    setDraft(undefined);
    setError('');
  };
  return (
    <div class={styles.row}>
      <div>
        <label for={id} class={styles.label}>
          {label}
        </label>
        <p id={`${id}-description`} class={styles.description}>
          {description}
        </p>
        {error && (
          <p id={`${id}-error`} class={styles.error} role="alert">
            {error}
          </p>
        )}
      </div>
      <form
        class={styles.form}
        noValidate
        onSubmit={event => {
          event.preventDefault();
          commit(displayed);
        }}
      >
        <input
          class={`${styles.control} ${styles.number}`}
          id={id}
          type="number"
          min={min}
          max={max}
          step={1}
          value={displayed}
          aria-invalid={Boolean(error)}
          aria-describedby={`${id}-description${error ? ` ${id}-error` : ''}`}
          onInput={event => {
            setDraft(event.currentTarget.value);
            setError('');
          }}
        />
        <Button type="submit" size={ButtonSize.SMALL} disabled={displayed === String(value)}>
          Save
        </Button>
        {defaultValue !== undefined && (
          <Button
            type="button"
            size={ButtonSize.SMALL}
            appearance={ButtonAppearance.BORDERLESS_GHOST}
            disabled={value === defaultValue && draft === undefined}
            onClick={() => {
              commit(String(defaultValue));
            }}
          >
            Reset
          </Button>
        )}
      </form>
    </div>
  );
}
