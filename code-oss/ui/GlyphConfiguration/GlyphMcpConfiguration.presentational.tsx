import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ArrowLeft, Cable, ChevronRight, Plus } from 'lucide-preact';
import { css, tokens } from '#code-oss/ui/design-system/index.ts';
import { Button, ButtonAppearance, ButtonVariant } from '#code-oss/ui/Button/Button.tsx';
import type { GlyphConfigurationScope } from './GlyphConfiguration.presentational.tsx';
import { configurationStyles as styles } from './configurationStyles.ts';

export interface GlyphMcpServerPreview {
  readonly id: string;
  readonly name: string;
  readonly scope: 'user' | 'project';
  readonly source: string;
  readonly transport: 'Streamable HTTP' | 'stdio';
  readonly status: 'connected' | 'disconnected' | 'attention';
  readonly enabled: boolean;
  readonly authentication?: 'signed-in' | 'sign-in-required';
  readonly message?: string;
  readonly tools: readonly { readonly name: string; readonly enabled: boolean }[];
}

const statuses = {
  attention: 'Needs attention',
  connected: 'Connected',
  disconnected: 'Disconnected',
} as const;

const layout = {
  rows: css({
    listStyle: 'none',
    padding: 0,
    margin: '0 0 20px',
    border: tokens.border.default,
    borderRadius: tokens.card.radius,
  }),
  row: css({
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr) auto auto',
    width: '100%',
    alignItems: 'center',
    gap: 8,
    padding: '12px',
    border: 0,
    background: 'transparent',
    color: tokens.text.primary,
    textAlign: 'start',
    font: 'inherit',
    cursor: 'pointer',
    '&:hover': { background: tokens.list.hoverBackground },
    '&:focus-visible': { outline: tokens.focus.ring, outlineOffset: tokens.focus.inset },
    '& span': { overflowWrap: 'anywhere' },
  }),
  rowContainer: css({ '& + &': { borderTop: tokens.border.default } }),
  muted: css({ color: tokens.text.muted }),
  warning: css({ color: tokens.text.warning }),
  back: css({ margin: '0 0 12px' }),
  details: css({
    '& dt': { marginTop: 12, color: tokens.text.muted },
    '& dd': { margin: '4px 0', overflowWrap: 'anywhere' },
  }),
  tools: css({
    listStyle: 'none',
    padding: 0,
    margin: '14px 0 0',
    '& li': { padding: '8px 0', borderTop: tokens.border.default, overflowWrap: 'anywhere' },
  }),
};

export function GlyphMcpConfiguration({
  servers,
  query,
  scope,
}: {
  readonly servers: readonly GlyphMcpServerPreview[];
  readonly query: string;
  readonly scope: GlyphConfigurationScope;
}) {
  const [selected, setSelected] = useState<string>();
  const [draft, setDraft] = useState(false);
  const returnFocus = useRef<string | undefined>(undefined);
  const list = useRef<HTMLElement>(null);
  const header = useRef<HTMLHeadingElement>(null);
  const selectedServer = servers.find(item => item.id === selected);
  const detail = Boolean(draft || selectedServer);

  useLayoutEffect(() => {
    if (detail) header.current?.focus();
    else if (returnFocus.current !== undefined) {
      // The list buttons are mounted again after leaving the detail view.
      const id = returnFocus.current;
      const buttons = list.current!.querySelectorAll<HTMLButtonElement>('button[data-server]');
      const trigger = Array.from(buttons).find(button => button.dataset.server === id);
      (trigger ?? header.current!).focus();
      returnFocus.current = undefined;
    }
  }, [detail]);

  if (selectedServer || draft) {
    const close = () => {
      setSelected(undefined);
      setDraft(false);
    };
    return (
      <section aria-label={selectedServer ? 'MCP server details' : 'New MCP server'}>
        <div class={layout.back}>
          <Button appearance={ButtonAppearance.BORDERLESS_GHOST} onClick={close}>
            <ArrowLeft size={14} aria-hidden="true" /> MCP Servers
          </Button>
        </div>
        <header class={styles.header}>
          <div>
            <h2 tabIndex={-1} ref={header}>
              {selectedServer?.name ?? 'New MCP server'}
            </h2>
            <p>Configuration preview. Changes cannot be saved or connected yet.</p>
          </div>
        </header>
        {selectedServer ? (
          <ServerDetails server={selectedServer} close={close} />
        ) : (
          <ServerDraft scope={scope} close={close} />
        )}
      </section>
    );
  }

  const search = query.trim().toLowerCase();
  const visible = servers.filter(
    server =>
      (scope === 'all' || server.scope === scope) &&
      [server.name, server.source, server.transport, statuses[server.status]].some(text =>
        text.toLowerCase().includes(search),
      ),
  );
  return (
    <section ref={list} aria-label="MCP Servers">
      <header class={styles.header}>
        <div>
          <h2 tabIndex={-1} ref={header}>
            MCP Servers
          </h2>
          <p>Configure the tools and resources an MCP server makes available to Glyph.</p>
        </div>
        <Button
          variant={ButtonVariant.SECONDARY}
          appearance={ButtonAppearance.OUTLINE}
          data-server=""
          onClick={() => {
            returnFocus.current = '';
            setDraft(true);
          }}
        >
          <Plus size={14} aria-hidden="true" /> New MCP server
        </Button>
      </header>
      {visible.length === 0 && (
        <div class={styles.card}>
          <h3>{servers.length > 0 ? 'No matching servers' : 'No MCP servers configured'}</h3>
          <p>
            {servers.length > 0
              ? 'Change your search or scope filter.'
              : 'Draft a configuration now. Connecting servers and saving changes will be available when MCP support lands.'}
          </p>
        </div>
      )}
      {(['attention', 'connected', 'disconnected'] as const).map(status => {
        const group = visible.filter(server => server.status === status);
        return (
          group.length > 0 && (
            <section key={status} aria-label={statuses[status]}>
              <h3 class={styles.groupHeading}>
                {statuses[status]} ({group.length})
              </h3>
              <ul class={layout.rows}>
                {group.map(server => (
                  <li key={server.id} class={layout.rowContainer}>
                    <button
                      class={layout.row}
                      data-server={server.id}
                      type="button"
                      onClick={() => {
                        returnFocus.current = server.id;
                        setSelected(server.id);
                      }}
                    >
                      <Cable size={16} aria-hidden="true" />
                      <span>{server.name}</span>
                      <span class={status === 'attention' ? layout.warning : layout.muted}>
                        {status === 'connected'
                          ? `${server.tools.filter(tool => tool.enabled).length} enabled`
                          : statuses[status]}
                      </span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )
        );
      })}
    </section>
  );
}

function ServerDraft({ scope, close }: { readonly scope: GlyphConfigurationScope; readonly close: () => void }) {
  const [transport, setTransport] = useState('http');
  const [source, setSource] = useState(scope === 'project' ? 'project' : 'user');
  return (
    <div class={styles.card}>
      <h3>Connection</h3>
      <form
        class={styles.form}
        onSubmit={event => {
          event.preventDefault();
        }}
        autoComplete="off"
      >
        <label>
          Server name
          <input class={styles.control} />
        </label>
        <label>
          Source
          <select
            class={styles.control}
            value={source}
            onChange={event => {
              setSource(event.currentTarget.value);
            }}
          >
            <option value="user">User</option>
            <option value="project">Workspace</option>
          </select>
        </label>
        <label>
          Transport
          <select
            class={styles.control}
            value={transport}
            onChange={event => {
              setTransport(event.currentTarget.value);
            }}
          >
            <option value="http">Streamable HTTP</option>
            <option value="stdio">stdio</option>
          </select>
        </label>
        {transport === 'stdio' ? (
          <>
            <label>
              Command
              <input class={styles.control} />
            </label>
            <label>
              Arguments (one per line)
              <textarea class={styles.control} rows={3} />
            </label>
            <label>
              Working directory
              <input class={styles.control} />
            </label>
          </>
        ) : (
          <label>
            Server URL
            <input class={styles.control} type="url" placeholder="https://example.com/mcp" />
          </label>
        )}
        <div class={styles.actions}>
          <Button disabled>Save server</Button>
          <Button variant={ButtonVariant.SECONDARY} onClick={close}>
            Discard draft
          </Button>
        </div>
      </form>
    </div>
  );
}

function ServerDetails({ server, close }: { readonly server: GlyphMcpServerPreview; readonly close: () => void }) {
  return (
    <>
      <section class={styles.card}>
        <h3>Source</h3>
        <dl class={layout.details}>
          <dt>{server.scope === 'user' ? 'User' : 'Workspace'}</dt>
          <dd>{server.source}</dd>
          <dt>Transport</dt>
          <dd>{server.transport}</dd>
          <dt>Status</dt>
          <dd>{statuses[server.status]}</dd>
        </dl>
        {server.message && <p>{server.message}</p>}
        <label>
          <input type="checkbox" checked={server.enabled} disabled /> Enabled
        </label>
        <div class={styles.actions}>
          <Button disabled variant={ButtonVariant.SECONDARY}>
            {server.status === 'connected' ? 'Disconnect' : 'Connect'}
          </Button>
          {server.authentication && (
            <Button disabled variant={ButtonVariant.SECONDARY}>
              {server.authentication === 'signed-in' ? 'Sign out' : 'Sign in'}
            </Button>
          )}
          {server.status === 'attention' && (
            <Button disabled variant={ButtonVariant.SECONDARY}>
              Show output
            </Button>
          )}
        </div>
      </section>
      <section class={styles.card}>
        <h3>Tools</h3>
        {server.tools.length === 0 ? (
          <p>Tool details appear after discovery.</p>
        ) : (
          <>
            <label>
              Tool permissions{' '}
              <select class={styles.control} disabled>
                <option>Ask before use</option>
                <option>Disabled</option>
              </select>
            </label>
            <ul class={layout.tools}>
              {server.tools.map(tool => (
                <li key={tool.name}>
                  <label>
                    <input type="checkbox" checked={tool.enabled} disabled /> {tool.name}
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <div class={styles.actions}>
        <Button disabled variant={ButtonVariant.SECONDARY}>
          Reload
        </Button>
        <Button onClick={close}>Done</Button>
      </div>
    </>
  );
}
