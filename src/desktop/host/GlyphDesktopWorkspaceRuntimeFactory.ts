import type { SubagentModelPreference } from '#src/chat/SubagentModelPreference.js';
import type { HostProcessLeases } from '#src/shell/HostProcessLeases.js';
import type { SourcePathAliases } from '#src/workspace/SourcePathAliases.js';
import type { GlyphConnectionIdentity } from '#src/desktop/protocol/connection/GlyphConnectionIdentity.js';
import type { GlyphWorkspaceRoot } from '#src/desktop/protocol/connection/GlyphWorkspaceRoot.js';
import type { GlyphHostEvent } from '#src/desktop/protocol/events/GlyphHostEvent.js';
import type { GlyphDesktopWorkspaceRuntime } from './GlyphDesktopWorkspaceRuntime.ts';

/** Creates one runtime per mutation-owning workspace rather than per renderer. */
export interface GlyphDesktopWorkspaceRuntimeFactory {
  readonly sourcePathAliases?: SourcePathAliases;
  create(input: {
    readonly identity: GlyphConnectionIdentity;
    readonly roots: readonly GlyphWorkspaceRoot[];
    readonly trusted: boolean;
    readonly readSubagentLimit?: () => number;
    readonly readSubagentModel?: (provider: string) => SubagentModelPreference | undefined;
    /** Fresh host-wide workspace authority, including peers retained during reconnection. */
    readonly hostWorkspaceRoots?: () => readonly string[];
    /** Host-wide lease coordinator for repository transports and staged skill execution. */
    readonly repositoryProcesses?: HostProcessLeases;
    /** Recheck the owning connection, attached roots and live trust before releasing model context. */
    readonly assertTrusted: () => void;
    readonly emit: (event: GlyphHostEvent) => void;
  }): Promise<GlyphDesktopWorkspaceRuntime>;
}
