import { DelegationTools } from '#src/chat/delegation/DelegationTools.js';
import { SqliteCollaborationStorage } from '#src/chat/delegation/SqliteCollaborationStorage.js';
import { readSourcePathAliases, type SourcePathAliases } from '#src/workspace/SourcePathAliases.js';
import { UserSkillDirectory } from '#src/skills/UserSkillDirectory.js';
import { ProjectSkillIdentity } from '#src/skills/ProjectSkillIdentity.js';
import { WorkspaceDisclosure } from '#src/workspace/WorkspaceDisclosure.js';
import { WorkspaceRootSelections } from '#src/workspace/WorkspaceRootSelections.js';
import { DesktopAttachmentAccess } from './DesktopAttachmentAccess.ts';
import { readDirectoryNamePolicies } from '#src/workspace/readDirectoryNamePolicies.js';
import { projectIntersection, WorkspaceSourceRoutes } from '#src/workspace/WorkspaceSourceRoutes.js';
import { NativeWorkspaceMutations } from '#src/workspace/NativeWorkspaceMutations.js';
import { filesystemPolicyDirectory, workspaceCaseSensitivity } from '#src/workspace/workspaceCaseSensitivity.js';
import { assertUserWorkingCopiesClean } from '#src/desktop/workspace/assertUserWorkingCopiesClean.js';
import { createCatalogWorkspace } from '#src/desktop/workspace/createCatalogWorkspace.js';
import { SkillProjectMutationPolicy } from '#src/skills/SkillProjectMutationPolicy.js';
import { assertSkillPackageClean } from '#src/desktop/workspace/assertSkillPackageClean.js';
import { listSkillPackageFiles, type OpenSkillIndex } from '#src/skills/listSkillPackageFiles.js';
import { SkillScriptRunner } from '#src/skills/SkillScriptRunner.js';
import { SkillLifecycleToolRuntime } from '#src/skills/SkillLifecycleToolRuntime.js';
import { SkillStateStore } from '#src/skills/SkillStateStore.js';
import { SkillPackageManager } from '#src/skills/SkillPackageManager.js';
import { HostProcessLeases } from '#src/shell/HostProcessLeases.js';
import { SkillPackageSourceReader } from '#src/skills/SkillPackageSource.js';
import { SkillCatalog } from '#src/skills/SkillCatalog.js';
import { FileSkillDiscoveryProvider } from '#src/skills/FileSkillDiscoveryProvider.js';
import { SkillContextContributor } from '#src/skills/SkillContextContributor.js';
import { SkillToolRuntime } from '#src/skills/SkillToolRuntime.js';
import { InstructionContextContributor } from '#src/context/turns/InstructionContextContributor.js';
import { AgentReviewService } from '#src/reviewing/AgentReviewService.js';
import { SqliteAgentReviewStore } from '#src/reviewing/SqliteAgentReviewStore.js';
import { ConversationAgentReviewExecutor } from '#src/reviewing/ConversationAgentReviewExecutor.js';
import { ChatConversation } from '#src/chat/ChatConversation.js';
import { WebToolRuntime } from '#src/web/WebToolRuntime.js';
import { AuthorizedWebTransport } from '#src/web/AuthorizedWebTransport.js';
import { WebApprovalService } from '#src/web/WebApprovalService.js';
import { FileApprovalStore } from '#src/interaction/approvals/FileApprovalStore.js';
import { QuestionApprovalPresenter } from '#src/interaction/approvals/QuestionApprovalPresenter.js';
import { WebHttpClient } from '#src/web/WebHttpClient.js';
import { WebFetchService } from '#src/web/WebFetchService.js';
import { DuckDuckGoSearch } from '#src/web/DuckDuckGoSearch.js';
import { AgentMode } from '#src/chat/AgentMode.js';
import { ModeSwitchToolRuntime } from '#src/interaction/modes/ModeSwitchToolRuntime.js';
import { PlanToolRuntime } from '#src/planning/PlanToolRuntime.js';
import { GoalToolRuntime } from '#src/goals/GoalToolRuntime.js';
import { createHash, randomUUID } from 'node:crypto';
import OpenAI from 'openai';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { GlyphService } from '#src/application/GlyphService.js';
import { ChatSessionManager } from '#src/chat/sessions/ChatSessionManager.js';
import { SqliteChatSessionStore } from '#src/chat/sessions/SqliteChatSessionStore.js';
import { EnvironmentConfigurationProvider } from '#src/configuration/EnvironmentConfigurationProvider.js';
import { RustWorkspacePathIndex } from '#src/context/search/RustWorkspacePathIndex.js';
import { MultiRootWorkspacePathIndex } from '#src/context/search/MultiRootWorkspacePathIndex.js';
import { ContextAttachmentService } from '#src/context/attachments/ContextAttachmentService.js';
import { EditProposalService } from '#src/editing/proposals/EditProposalService.js';
import { getEditingReadBudget } from '#src/editing/configuration/getEditingReadBudget.js';
import { JsDiffTextDiffer } from '#src/editing/documents/JsDiffTextDiffer.js';
import { ProposalReviewManager } from '#src/editing/reviews/ProposalReviewManager.js';
import { FileProposalReviewStore } from '#src/editing/reviews/persistence/FileProposalReviewStore.js';
import { FetchHttpClient } from '#src/http/FetchHttpClient.js';
import { FileLogger } from '#src/observability/FileLogger.js';
import { ProposeQuestionToolRuntime } from '#src/interaction/questions/ProposeQuestionToolRuntime.js';
import { ProjectAccess } from '#src/project/ProjectAccess.js';
import { ProjectToolRuntime } from '#src/project/ProjectToolRuntime.js';
import { ProjectContextKind } from '#src/project/context/ProjectContextKind.js';
import { ProjectContextIdentity } from '#src/project/context/ProjectContextIdentity.js';
import { OpenAIBackend } from '#src/providers/openai/OpenAIBackend.js';
import { OpenAIModelCatalog } from '#src/providers/openai/OpenAIModelCatalog.js';
import { OpenAIProviderFactory } from '#src/providers/openai/OpenAIProviderFactory.js';
import { OpenAIAccountService } from '#src/providers/openai/auth/OpenAIAccountService.js';
import { OpenAIAuthenticationClient } from '#src/providers/openai/auth/OpenAIAuthenticationClient.js';
import { OpenAISession } from '#src/providers/openai/auth/OpenAISession.js';
import { FileOpenAIAccountStore } from '#src/providers/openai/auth/FileOpenAIAccountStore.js';
import { ShellCommandAuthorizer } from '#src/shell/ShellCommandAuthorizer.js';
import { ShellSessionManager } from '#src/shell/ShellSessionManager.js';
import { ShellWorkingDirectoryResolver } from '#src/shell/ShellWorkingDirectoryResolver.js';
import { NativeShellSandboxLauncher } from '#src/shell/NativeShellSandboxLauncher.js';
import { assertShellRuntimePathIsolation, resolveAvailableIdentity } from '#src/shell/ShellRuntimePathPolicy.js';
import { ShellToolRuntime } from '#src/shell/ShellToolRuntime.js';
import { ToolRegistry } from '#src/tools/ToolRegistry.js';
import { TodoToolRuntime } from '#src/todos/TodoToolRuntime.js';
import { GlyphHostEventType } from '#src/desktop/protocol/events/GlyphHostEvent.js';
import { MultiRootWorkspaceTextStore } from '#src/workspace/MultiRootWorkspaceTextStore.js';
import { FileSystemWorkspaceTextStore } from '#src/workspace/FileSystemWorkspaceTextStore.js';
import { NativePinnedSourceAuthority } from '#src/workspace/PinnedSourceAuthority.js';
import { WorkspaceRootAccess } from '#src/workspace/policy/WorkspaceRootAccess.js';
import { StartupUserProfile } from '#src/workspace/policy/StartupUserProfile.js';
import { WorkspaceContentAccess } from '#src/workspace/policy/WorkspaceContentAccess.js';
import { EditorWorkspaceTextStore } from '#src/desktop/workspace/EditorWorkspaceTextStore.js';
import { readEditorContentOverrides } from '#src/desktop/workspace/readEditorContentOverrides.js';
import { getGlyphWorkspaceRootId } from '#src/desktop/protocol/connection/getGlyphWorkspaceRootId.js';
import type { EditorRpcRouter } from '#src/desktop/workspace/EditorRpcRouter.js';
import { GlyphEditorRequestType, type GlyphEditorRequest } from '#src/desktop/protocol/editor/GlyphEditorRequest.js';
import type { GlyphDesktopWorkspaceRuntimeFactory } from './GlyphDesktopWorkspaceRuntimeFactory.ts';
import { DesktopInteractionBroker } from './DesktopInteractionBroker.ts';
import { ProviderDesktopRuntime } from './ProviderDesktopRuntime.ts';
import { AgentInstructionCatalog } from '#src/instructions/AgentInstructionCatalog.js';
import { AgentsMdInstructionProvider } from '#src/instructions/AgentsMdInstructionProvider.js';
import { listInstructionFilesAcrossRoots } from '#src/instructions/listInstructionFilesAcrossRoots.js';
import { InstructionPaths } from '#src/instructions/InstructionPaths.js';
import { AgentRuleInstructionProvider } from '#src/instructions/rules/AgentRuleInstructionProvider.js';
import { AgentInstructionSourceKind } from '#src/instructions/AgentInstructionSource.js';
import { TurnContextCoordinator } from '#src/context/turns/TurnContextCoordinator.js';
import { RuleToolRuntime } from '#src/instructions/rules/RuleToolRuntime.js';
import { NativeFilesystemMetadata } from '#src/workspace/NativeFilesystemMetadata.js';
import { UserAgentRuleManager } from '#src/instructions/rules/UserAgentRuleManager.js';
import { UserRuleDirectory } from '#src/instructions/rules/UserRuleDirectory.js';
import { listUserRuleFiles } from '#src/instructions/rules/listUserRuleFiles.js';

const artifactRoot = resolve(import.meta.dirname, '../../..');
function nativeExecutable(name: string): string {
  return join(
    artifactRoot,
    'native',
    `${process.platform}-${process.arch}`,
    name + (process.platform === 'win32' ? '.exe' : ''),
  );
}

/** Composition root for shared credentials and workspace-scoped production services. */
export class OpenAIDesktopRuntimeFactory implements GlyphDesktopWorkspaceRuntimeFactory {
  private readonly configuration = new EnvironmentConfigurationProvider();
  private readonly accounts = new OpenAIAccountService(new FileOpenAIAccountStore(this.configuration.stateDirectory));
  private initialized: Promise<void> | undefined;
  /** All windows and sandbox launches use the same startup selection, including prospective profile paths. */
  private readonly profile: StartupUserProfile;
  /** Resolve visible physical routes afresh for each host editor decision; retained routes belong to its transaction. */
  readonly sourcePathAliases: SourcePathAliases = Object.assign(
    (path: string, descendants?: boolean) =>
      readSourcePathAliases(nativeExecutable('glyph-context-index'), path, descendants),
    { batch: (paths: readonly string[]) => readSourcePathAliases(nativeExecutable('glyph-context-index'), paths) },
  );
  private readonly privatePaths: readonly string[];
  private readonly managedSkillDirectories: readonly string[];
  private skillState?: SkillStateStore;
  private userRuleIndex?: RustWorkspacePathIndex;
  private userSkillIndex?: RustWorkspacePathIndex;

  constructor(
    private readonly editors: EditorRpcRouter,
    private readonly transport?: typeof fetch,
    userDirectory = join(homedir(), '.glyph'),
  ) {
    this.profile = new StartupUserProfile(userDirectory);
    this.privatePaths = [
      ...new Set([
        ...[this.configuration.stateDirectory, this.configuration.traceFile].flatMap(path => [
          path,
          resolveAvailableIdentity(path),
        ]),
        join(this.profile.path, 'skill-state.json'),
      ]),
    ];
    this.managedSkillDirectories = [join(this.profile.path, 'skills')];
  }

  async create(input: Parameters<GlyphDesktopWorkspaceRuntimeFactory['create']>[0]): Promise<ProviderDesktopRuntime> {
    const selections = new WorkspaceRootSelections();
    try {
      return await this.createRuntime(input, selections);
    } catch (error) {
      selections[Symbol.dispose]();
      throw error;
    }
  }

  async dispose(): Promise<void> {
    await this.initialized;
    try {
      const results = await Promise.allSettled(
        [this.userRuleIndex, this.userSkillIndex].filter(index => index !== undefined).map(index => index.dispose()),
      );
      const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (failed) throw failed.reason;
    } finally {
      this.profile.dispose();
      await this.accounts.dispose();
    }
  }

  private async createRuntime(
    input: Parameters<GlyphDesktopWorkspaceRuntimeFactory['create']>[0],
    selections: WorkspaceRootSelections,
  ): Promise<ProviderDesktopRuntime> {
    const selectedRoots = input.roots.map(root => selections.select(root.canonicalPath));
    await (this.initialized ??= this.accounts.initialize().catch(error => {
      this.initialized = undefined;
      throw error;
    }));
    const configuration = this.configuration;
    const roots = selectedRoots.map((selection, i) => ({
      name: getGlyphWorkspaceRootId(input.roots[i]!, input.roots),
      path: selection.path,
    }));
    if (roots.length === 0) throw new Error('A local workspace root is required.');
    // Reconstruct the previous scope from today's verified physical roots and the same declared folder URIs.
    const previousRoots = roots.map((root, i) => ({
      name: getGlyphWorkspaceRootId(input.roots[i]!, input.roots, 'legacy-uri'),
      path: root.path,
    }));
    const renamedRoots = new Map(
      previousRoots.flatMap((root, i) => (root.name === roots[i]!.name ? [] : [[root.name, roots[i]!.name] as const])),
    );
    // Single-folder workspace paths have always been local to that folder.
    const routeAliases = roots.length === 1 ? new Map<string, string>() : renamedRoots;
    const restorePath = (path: string) => path.replace(/^[^/]+/u, name => routeAliases.get(name) ?? name);
    const kind = roots.length === 1 ? ProjectContextKind.FOLDER : ProjectContextKind.WORKSPACE;
    const authority = 'file';
    const containerIdentity = `${input.identity.profileId}:${input.identity.workspaceId}`;
    // Electron's workspace id identifies the container even when its folder
    // count changes. Root shape belongs in mutation authority, not chat identity.
    const id = ProjectContextIdentity.create(ProjectContextKind.WORKSPACE, authority, containerIdentity);
    const legacyFolderId = ProjectContextIdentity.create(ProjectContextKind.FOLDER, authority, containerIdentity);
    // Keep existing scoped reviews and shell permissions at their original paths.
    const mutationStorageId = ProjectContextIdentity.create(kind, authority, containerIdentity);
    const context = {
      id,
      mutationIdentity: ProjectContextIdentity.createMutationScope(kind, authority, roots),
      kind,
      name: input.roots[0]!.name,
      authority,
      roots,
    };
    const hostProcesses =
      input.repositoryProcesses ?? new HostProcessLeases(input.hostWorkspaceRoots ?? roots.map(root => root.path));
    const indexExecutable = nativeExecutable('glyph-context-index');
    const filesystemMetadata = new NativeFilesystemMetadata(indexExecutable);
    const sandboxExecutable = nativeExecutable('glyph-shell-sandbox');
    const workspaceMutationsExecutable = nativeExecutable('glyph-workspace-mutations');
    const openMutations = (physicalRoot: string) =>
      NativeWorkspaceMutations.open(workspaceMutationsExecutable, physicalRoot);
    assertShellRuntimePathIsolation(
      roots.map(workspaceRoot => workspaceRoot.path),
      configuration.stateDirectory,
      configuration.traceFile,
    );
    const canonicalUserDirectory = this.profile.path;
    const access = new WorkspaceContentAccess(
      this.profile,
      () => this.privatePaths,
      [artifactRoot, resolveAvailableIdentity(artifactRoot)],
      roots.map(root => root.path),
    );
    const policy = access.project;
    const packageIndex =
      (accessPolicy: typeof policy): OpenSkillIndex =>
      (root, caseSensitive, respectGitIgnore) =>
        new RustWorkspacePathIndex({
          access: new WorkspaceRootAccess(accessPolicy, root, caseSensitive),
          binaryPath: indexExecutable,
          maxFiles: 257,
          respectGitIgnore,
        });
    const projectPackageIndex = packageIndex(policy);
    const logger = new FileLogger(configuration.traceFile);
    const namePolicies = await Promise.all(
      roots.map(workspaceRoot => RustWorkspacePathIndex.filesystemNamePolicy(indexExecutable, workspaceRoot.path)),
    );
    const parts = roots.map((workspaceRoot, i) => {
      const verifySelectedRoot = selectedRoots[i]!.assertCurrent;
      const bind = (content: typeof policy) =>
        new WorkspaceRootAccess(content, workspaceRoot.path, namePolicies[i]!.caseSensitive, [], verifySelectedRoot);
      const bound = bind(policy);
      const disk = new FileSystemWorkspaceTextStore(workspaceRoot.path, {
        access: bound,
        managedDirectories: this.managedSkillDirectories,
        physicalAccess: filesystemMetadata,
      });
      const selectedDisk = new FileSystemWorkspaceTextStore(workspaceRoot.path, {
        access: bind(access.selectedFile),
        physicalAccess: filesystemMetadata,
        managedDirectories: this.managedSkillDirectories,
      });
      const index: RustWorkspacePathIndex = new RustWorkspacePathIndex({
        binaryPath: indexExecutable,
        access: bound,
        cachePath: join(
          configuration.stateDirectory,
          `desktop-index-${createHash('sha256')
            .update(context.id + workspaceRoot.path)
            .digest('hex')}.bin`,
        ),
        readContentOverrides: (signal, source) =>
          readEditorContentOverrides(
            disk,
            index,
            (request, cancellation) => this.editors.request(input.identity, request, cancellation),
            roots.length > 1 ? `${workspaceRoot.name}/` : '',
            signal,
            source &&
              (async (path, maxBytes) => {
                const disclosure = new WorkspaceDisclosure();
                const snapshot = await workspace.read(
                  path,
                  {
                    maxBytes,
                    retainAccess: disclosure.retain,
                    source: { authority: source.authority, disclosure },
                  },
                  signal,
                );
                source.retain(path, disclosure);
                return snapshot.text;
              }),
          ),
      });
      const editorStore = (admitted: FileSystemWorkspaceTextStore) =>
        new EditorWorkspaceTextStore(workspaceRoot.path, admitted.caseSensitive, {
          canonicalPath: (path, mutation, onManagedPathAdmitted) =>
            admitted.canonicalPath(path, mutation, onManagedPathAdmitted),
          listPaths: (limit, glob = '**/*', targetDirectory, signal) =>
            index.glob(glob, {
              limit,
              ...(signal && { signal }),
              ...(targetDirectory !== undefined && targetDirectory !== '' ? { targetDirectory } : {}),
            }),
          request: async (request, signal, retainAccess, source) => {
            const operation = admitted.beginOperation();
            // Reuse filesystem policy and symlink checks before granting editor access.
            const path = this.requestPath(request);
            const mutation =
              request.type === GlyphEditorRequestType.APPLY_FILE_MUTATION ||
              request.type === GlyphEditorRequestType.APPLY_TEXT_MUTATION;
            let backed = false;
            const retainFile = source
              ? async (file: string, identity: string) => {
                  await source.disclosure.retainFile(source.authority, file, identity);
                  backed = true;
                }
              : undefined;
            const target =
              request.type === GlyphEditorRequestType.APPLY_FILE_MUTATION && 'target' in request.mutation
                ? request.mutation.target
                : undefined;
            const validateEndpoints = async () => {
              if (path !== undefined && path !== '') {
                if (!mutation && retainFile && !backed) await admitted.validateAccess(path, false, retainFile);
                else await admitted.validateAccess(path, mutation);
              }
              if (target) await admitted.validateAccess(target, true);
            };
            if (request.type === GlyphEditorRequestType.EXISTS) await admitted.exists(request.path);
            else await validateEndpoints();
            const qualified =
              path !== undefined && path !== '' && roots.length > 1 ? `${workspaceRoot.name}/${path}` : path;
            let wire = this.withRequestPath(request, qualified);
            if (
              wire.type === GlyphEditorRequestType.APPLY_FILE_MUTATION &&
              'target' in wire.mutation &&
              wire.mutation.target &&
              roots.length > 1
            )
              wire = {
                ...wire,
                mutation: { ...wire.mutation, target: `${workspaceRoot.name}/${wire.mutation.target}` },
              };
            operation.assertCurrent();
            const response = mutation
              ? await this.editors.request(input.identity, wire, signal, async () => {
                  await validateEndpoints();
                  input.assertTrusted();
                  operation.assertCurrent();
                })
              : await this.editors.request(input.identity, wire, signal);
            await validateEndpoints();
            if (source && !backed && response.snapshot && path !== undefined && path !== '') {
              // A new unsaved model owns its logical route before a disk file exists.
              const check = () => {
                input.assertTrusted();
                operation.assertCurrent();
              };
              source.disclosure.revalidate(async cancellation => {
                check();
                await admitted.validateAccess(path);
                const current = await this.editors.request(
                  input.identity,
                  {
                    type: GlyphEditorRequestType.EXISTS,
                    operationId: randomUUID(),
                    path: qualified!,
                  },
                  cancellation,
                );
                if (!current.ok || !current.exists) throw new Error('The editor source is no longer available.');
                check();
                return check;
              });
            }
            operation.assertCurrent();
            retainAccess?.(operation.assertCurrent);
            return response.snapshot && path !== undefined && path !== ''
              ? {
                  ...response,
                  snapshot: {
                    ...response.snapshot,
                    path:
                      request.type === GlyphEditorRequestType.APPLY_FILE_MUTATION && 'target' in request.mutation
                        ? (request.mutation.target ?? path)
                        : path,
                  },
                }
              : response;
          },
        });
      const workspace = editorStore(disk);
      const selectedFiles = editorStore(selectedDisk);
      const catalog = createCatalogWorkspace(disk, workspace, async request => {
        const path = roots.length > 1 ? `${workspaceRoot.name}/${request.path}` : request.path;
        const responses = await Promise.all(
          routes.equivalents(path).map(async route => {
            const response = await this.editors.request(input.identity, {
              ...request,
              operationId: randomUUID(),
              path: route,
              physicalUri: pathToFileURL(join(disk.root, request.path)).toString(),
              caseSensitive: disk.caseSensitive,
              namePolicy: namePolicies[i]!,
            });
            if (!response.ok) throw new Error(response.error?.message ?? 'The editor catalog snapshot is unavailable.');
            if (response.snapshot && response.snapshot.path !== route)
              throw new Error('The editor returned a catalog snapshot for a different path.');
            return response;
          }),
        );
        const dirty = responses.filter(response => response.snapshot);
        if (new Set(dirty.map(response => response.snapshot!.contentRevision)).size > 1)
          throw new Error('Workspace aliases have conflicting unsaved edits. Save or discard one working copy.');
        return dirty.length > 0
          ? { ...dirty[0]!, snapshot: { ...dirty[0]!.snapshot!, path: request.path } }
          : responses[0]!;
      });
      return {
        name: workspaceRoot.name,
        workspace,
        selectedFiles,
        selectedDisk,
        catalog,
        disk,
        index,
        namePolicy: namePolicies[i]!,
      };
    });
    const routes = new WorkspaceSourceRoutes(
      parts.map((part, index) => ({
        name: part.name,
        path: part.disk.root,
        selectedPath: input.roots[index]!.canonicalPath,
        assertCurrent: selectedRoots[index]!.assertCurrent,
        caseSensitive: part.disk.caseSensitive,
        normalizesUnicode: namePolicies[index]!.normalizesUnicode,
        foldsUnicode: namePolicies[index]!.foldsUnicode,
        uri: pathToFileURL(input.roots[index]!.canonicalPath).href,
      })),
      readDirectoryNamePolicies.bind(undefined, indexExecutable),
    );
    const projectSourceAuthority = new NativePinnedSourceAuthority(
      filesystemMetadata,
      policy,
      input.assertTrusted,
      path => routes.selectedSourceRoute(path),
    );
    const workspace =
      roots.length === 1
        ? parts[0]!.workspace
        : new MultiRootWorkspaceTextStore(
            context,
            parts.map(part => ({ name: part.name, store: part.workspace })),
          );
    const index =
      roots.length === 1
        ? parts[0]!.index
        : new MultiRootWorkspacePathIndex(
            context.id,
            parts.map(part => ({ name: part.name, index: part.index })),
          );
    let skills: SkillCatalog | undefined;
    let skillManager: SkillPackageManager | undefined;
    const selectedFiles =
      parts.length === 1
        ? parts[0]!.selectedFiles
        : new MultiRootWorkspaceTextStore(
            context,
            parts.map(part => ({ name: part.name, store: part.selectedFiles })),
          );
    let instructionCatalog: AgentInstructionCatalog | undefined;
    let turnContexts: TurnContextCoordinator | undefined;
    let userRules: UserAgentRuleManager | undefined;
    if (input.trusted) {
      const catalogWorkspace =
        parts.length === 1
          ? parts[0]!.catalog
          : new MultiRootWorkspaceTextStore(
              context,
              parts.map(part => ({ name: part.name, store: part.catalog })),
            );
      const physicalParts = parts.filter(
        (part, partIndex) => parts.findIndex(other => other.disk.root === part.disk.root) === partIndex,
      );
      // Reuse each root's watched native index; instruction refreshes must not rescan the workspace.
      const listProjectInstructions = async (maxFiles: number, globPattern: string, signal?: AbortSignal) => {
        const listed = await listInstructionFilesAcrossRoots(
          physicalParts,
          maxFiles,
          globPattern,
          parts.length > 1,
          signal,
        );
        return { ...listed, files: routes.uniqueFiles(listed.files) };
      };
      const projectUri = (path: string) => pathToFileURL(routes.physicalPath(path)!).toString();
      this.profile.verify();
      const userRuleRoot = canonicalUserDirectory;
      const profileMetadata = {
        inspect: (...args: Parameters<NativeFilesystemMetadata['inspect']>) =>
          this.profile.access(() => filesystemMetadata.inspect(...args)),
        assertWorkspacePath: (...args: Parameters<NativeFilesystemMetadata['assertWorkspacePath']>) =>
          this.profile.access(() => filesystemMetadata.assertWorkspacePath(...args)),
      };
      const userNamePolicy = await RustWorkspacePathIndex.filesystemNamePolicy(
        indexExecutable,
        filesystemPolicyDirectory(userRuleRoot),
      ).catch(() => undefined);
      const userCaseSensitive = userNamePolicy?.caseSensitive ?? workspaceCaseSensitivity(userRuleRoot);
      const userRuleStore = new FileSystemWorkspaceTextStore(userRuleRoot, {
        access: new WorkspaceRootAccess(access.userCatalog, userRuleRoot, userCaseSensitive),
        physicalAccess: profileMetadata,
      });
      const mutationRoots = new Map(
        await Promise.all(
          [...new Set(parts.map(part => part.disk.root))].map(
            async physicalRoot => [physicalRoot, await openMutations(physicalRoot)] as const,
          ),
        ),
      );

      // A failed probe must still protect edits made through insensitive filename aliases.
      const userWorkingCopyPolicy = userNamePolicy ?? {
        caseSensitive: false,
        normalizesUnicode: true,
        foldsUnicode: true,
      };
      const userSourceAuthority = new NativePinnedSourceAuthority(
        filesystemMetadata,
        access.userCatalog,
        input.assertTrusted,
      );
      const userPackageIndex = packageIndex(access.userCatalog);
      const userRuleIndex = (this.userRuleIndex ??= new RustWorkspacePathIndex({
        binaryPath: indexExecutable,
        access: new WorkspaceRootAccess(access.userCatalog, join(userRuleRoot, 'rules'), userCaseSensitive),
        respectGitIgnore: false,
      }));
      const paths = new InstructionPaths(
        parts.length === 1 ? workspace.caseSensitive : new Map(parts.map(part => [part.name, part.disk.caseSensitive])),
        routes,
      );
      const userRuleDirectory = new UserRuleDirectory(
        userRuleRoot,
        userRuleStore.caseSensitive,
        roots,
        paths,
        this.sourcePathAliases,
      );
      const listProjectRules = async (maxFiles: number, pattern: string, signal?: AbortSignal) => {
        const listed = await listProjectInstructions(maxFiles, pattern, signal);
        this.profile.verify();
        userRuleDirectory.refresh();
        return { ...listed, files: listed.files.filter(path => !userRuleDirectory.ownsProjectRule(path)) };
      };
      instructionCatalog = new AgentInstructionCatalog(
        [
          new AgentRuleInstructionProvider(
            userRuleStore,
            {
              authority: userSourceAuthority,
              kind: AgentInstructionSourceKind.GLYPH_USER_RULE,
              directory: '.',
              displayPrefix: '~/.glyph/',
              projectAlias: path => userRuleDirectory.projectAlias(path),
              uriForPath: userRuleUri.bind(undefined, userRuleRoot),
            },
            async (maxFiles, _pattern, signal) => {
              // The index root must obey the store's no-symlink rule too, not just its children.
              this.profile.ensureDirectory();
              return this.profile.access(async () => {
                await userRuleStore.canonicalPath('rules');
                await mkdir(join(userRuleRoot, 'rules'), { recursive: true, mode: 0o700 });
                await userRuleStore.canonicalPath('rules');
                userRuleDirectory.refresh();
                return listUserRuleFiles(userRuleIndex, maxFiles, signal);
              });
            },
          ),
          new AgentsMdInstructionProvider(
            catalogWorkspace,
            { paths, authority: projectSourceAuthority, uriForPath: projectUri },
            listProjectInstructions,
          ),
          new AgentRuleInstructionProvider(
            catalogWorkspace,
            {
              authority: projectSourceAuthority,
              kind: AgentInstructionSourceKind.GLYPH_PROJECT_RULE,
              directory: '.glyph',
              paths,
              uriForPath: projectUri,
            },
            listProjectRules,
          ),
          new AgentRuleInstructionProvider(
            catalogWorkspace,
            {
              authority: projectSourceAuthority,
              kind: AgentInstructionSourceKind.CURSOR_PROJECT_RULE,
              directory: '.cursor',
              paths,
              uriForPath: projectUri,
            },
            listProjectRules,
          ),
        ],
        paths,
        () => {
          userRuleDirectory.refresh();
        },
      );
      const userSkillDirectory = new UserSkillDirectory(userRuleRoot, userCaseSensitive, this.sourcePathAliases);
      const skillRoot = userSkillDirectory.path;
      const userSkillIndex = (this.userSkillIndex ??= new RustWorkspacePathIndex({
        binaryPath: indexExecutable,
        access: new WorkspaceRootAccess(access.userCatalog, skillRoot, userCaseSensitive),
        respectGitIgnore: false,
      }));
      const userSkills = new FileSkillDiscoveryProvider({
        authority: userSourceAuthority,
        origin: { id: 'user:glyph', label: 'User skill', scope: 'user', compatibility: 'glyph' },
        directory: 'skills',
        matchesLegacyId: (directory, previousId, budget) =>
          userSkillDirectory.matchesProjectReference(directory, previousId, budget),
        captureFiles: (directory, signal) =>
          listSkillPackageFiles(userRuleStore, directory, userPackageIndex, false, signal),
        workspace: userRuleStore,
        binaryStore: userRuleStore,
        uriForPath: path => userRuleUri(userRuleRoot, path),
        listPackages: async signal => {
          this.profile.ensureDirectory();
          return this.profile.access(async () => {
            await userRuleStore.canonicalPath('skills');
            await mkdir(skillRoot, { recursive: true, mode: 0o700 });
            await userRuleStore.canonicalPath('skills');
            const result = await userSkillIndex.listSkillPackages(null, signal);
            userSkillDirectory.verifyAliases();
            return {
              truncated: result.truncated,
              packages: result.packages.map(({ directory, manifest }) => ({
                directory: 'skills/' + directory,
                manifest: manifest && 'skills/' + manifest,
              })),
            };
          });
        },
        refreshIndex: async () => {
          await userSkillIndex.refresh();
        },
      });
      const skillState = (this.skillState ??= new SkillStateStore(userRuleRoot, profileMetadata, openMutations));
      let userMutations = mutationRoots.get(userRuleRoot);
      let openingUserMutations: Promise<NativeWorkspaceMutations> | undefined;
      const ensureSkillsReady = async () => {
        this.profile.ensureDirectory();
        userMutations ??= await (openingUserMutations ??= openMutations(userRuleRoot).catch(error => {
          openingUserMutations = undefined;
          throw error;
        }));
        await skillState.initialize();
        userSkillDirectory.refresh();
      };
      const skillIdentities = new Map<string, ProjectSkillIdentity>();
      skills = new SkillCatalog(
        [
          userSkills,
          ...physicalParts.flatMap(part =>
            ['.glyph', '.cursor'].map(location => {
              const identity = new ProjectSkillIdentity(part.disk.root, location);
              skillIdentities.set(identity.originId, identity);
              return new FileSkillDiscoveryProvider({
                authority: projectSourceAuthority,
                includeDirectory: directory => !userSkillDirectory.ownsPackage(join(part.disk.root, directory)),
                scopePathKey: paths.key.bind(paths),
                packageId: directory => identity.forDirectory(directory),
                matchesLegacyId: (directory, previousId, budget) =>
                  identity.matchesLegacyId(directory, previousId, budget),
                origin: {
                  id: identity.originId,
                  label: `${part.name} ${location} skill`,
                  scope: 'project',
                  compatibility: location.slice(1),
                },
                directory: `${location}/skills`,
                captureFiles: (directory, signal) =>
                  listSkillPackageFiles(part.disk, directory, projectPackageIndex, true, signal),
                workspace: part.catalog,
                binaryStore: part.disk,
                ...(parts.length > 1 ? { scopePrefix: part.name } : {}),
                uriForPath: path => userRuleUri(part.disk.root, path),
                listPackages: signal => part.index.listSkillPackages(location, signal),
                refreshIndex: async () => {
                  await part.index.refresh();
                },
              });
            }),
          ),
        ],
        {
          profile: skillState,
          ensureReady: ensureSkillsReady,
          ensureLocation: (originId, directory) => skillManager!.recover(originId, directory),
          workspaceRoutes: routes,
          migratePreferences: descriptors =>
            skillState.migratePackageIds(
              new Map(
                descriptors.flatMap(skill => {
                  if (skill.origin.id === userSkills.id && skill.directory)
                    return [[skill.id, userSkillDirectory.previousPackageIds(skill.directory)] as const];
                  const identity = skillIdentities.get(skill.origin.id);
                  return identity && skill.directory ? [[skill.id, identity.legacyIds(skill.directory)] as const] : [];
                }),
              ),
            ),
          beforeDiscovery: () => {
            userSkillDirectory.refresh();
          },
        },
      );
      skillManager = new SkillPackageManager(
        [
          {
            id: 'user:glyph',
            label: 'User skills',
            scope: 'user',
            get mutations() {
              return userMutations!;
            },
            sourcePathAliases: this.sourcePathAliases,
            assertClean: (path, retainedAliases) =>
              assertUserWorkingCopiesClean(
                this.editors,
                input.identity,
                'skill',
                basename(path),
                userWorkingCopyPolicy,
                path,
                userRuleRoot,
                this.sourcePathAliases,
                retainedAliases,
              ),
            store: userRuleStore,
            workspace: userRuleStore,
            directory: 'skills',
            listFiles: async directory => {
              const result = await userSkillIndex.glob('**/*', {
                targetDirectory: directory.slice('skills/'.length),
                limit: 257,
              });
              return { ...result, files: result.files.map(path => `skills/${path}`) };
            },
            listPackageDirectories: async directory =>
              (await listSkillPackageFiles(userRuleStore, directory, userPackageIndex, false)).directories,
            refreshIndex: async () => {
              await userSkillIndex.refresh();
            },
          },
          ...physicalParts.map(part => {
            const identity = new ProjectSkillIdentity(part.disk.root, '.glyph');
            return {
              id: identity.originId,
              packageId: (directory: string) => identity.forDirectory(directory),
              label: `${part.name} project skills`,
              scope: 'project' as const,
              updateOnly: userSkillDirectory.ownsStore(join(part.disk.root, '.glyph/skills')),
              ...(parts.length > 1 ? { scopePrefix: part.name } : {}),
              mutations: mutationRoots.get(part.disk.root)!,
              admitsPackage: (path: string) => {
                userSkillDirectory.refresh();
                return !userSkillDirectory.ownsPackage(path);
              },
              sourcePathAliases: this.sourcePathAliases,
              assertClean: (path: string, retainedAliases?: readonly string[]) => {
                const logicalRoot = input.roots.find(
                  candidate => getGlyphWorkspaceRootId(candidate, input.roots) === part.name,
                )!;
                const logicalDirectory = pathToFileURL(
                  join(fileURLToPath(logicalRoot.uri), relative(part.disk.root, path)),
                ).toString();
                const intersections = () => {
                  const visible = new Set([...this.sourcePathAliases(path, true), ...(retainedAliases ?? [])]);
                  return input.roots.flatMap((attached, rootIndex) =>
                    [...visible].flatMap(alias => {
                      const uri = projectIntersection(attached, roots[rootIndex]!.path, alias);
                      return uri && uri !== logicalDirectory
                        ? [{ directoryUri: uri, physicalPackageUri: pathToFileURL(alias).href }]
                        : [];
                    }),
                  );
                };
                return assertSkillPackageClean(
                  this.editors,
                  input.identity,
                  'project',
                  path,
                  logicalDirectory,
                  intersections,
                  part.namePolicy,
                  retainedAliases,
                );
              },
              store: part.disk,
              workspace: part.workspace,
              directory: '.glyph/skills',
              listFiles: (directory: string) => part.index.glob('**/*', { targetDirectory: directory, limit: 257 }),
              listPackageDirectories: async (directory: string) =>
                (await listSkillPackageFiles(part.disk, directory, projectPackageIndex, true)).directories,
              refreshIndex: async () => {
                await part.index.refresh();
              },
            };
          }),
        ],
        skills,
        skillState,
        ensureSkillsReady,
        routes,
      );
      turnContexts = new TurnContextCoordinator([
        new InstructionContextContributor(instructionCatalog),
        new SkillContextContributor(skills),
      ]);
      userRules = new UserAgentRuleManager(
        userRuleStore,
        instructionCatalog,
        userRuleIndex,
        profileMetadata,
        filename =>
          assertUserWorkingCopiesClean(
            this.editors,
            input.identity,
            'rule',
            filename,
            userWorkingCopyPolicy,
            join(userRuleRoot, 'rules', filename),
            userRuleRoot,
            this.sourcePathAliases,
          ),
        () => {
          this.profile.ensureDirectory();
        },
      );
    }
    const reviews = new ProposalReviewManager(
      workspace,
      new FileProposalReviewStore(join(configuration.stateDirectory, 'projects', mutationStorageId), {
        mutationScope: context.mutationIdentity,
        ...(renamedRoots.size > 0 && {
          previousScope: {
            identity: ProjectContextIdentity.createMutationScope(kind, authority, previousRoots),
            restorePath,
          },
        }),
      }),
      logger,
      configuration.editing.maxActiveReviews,
      context.mutationIdentity,
      { maxReadBytes: getEditingReadBudget(configuration.editing), autoApply: true },
    );
    let runtime: ProviderDesktopRuntime | undefined;
    const interactions = new DesktopInteractionBroker(event => runtime?.publish(event), {
      workspaceId: context.id,
      mutationScope: context.mutationIdentity,
    });
    const shells = new ShellSessionManager(
      new ShellCommandAuthorizer(
        { workspaceId: context.id, mutationScope: context.mutationIdentity },
        new FileApprovalStore(join(configuration.stateDirectory, 'projects', mutationStorageId)),
        interactions,
      ),
      new ShellWorkingDirectoryResolver(context),
      new NativeShellSandboxLauncher({
        binaryPath: sandboxExecutable,
        verifyWorkspaceRoot: selections.assertCurrent.bind(selections),
        workspaceRoots: roots.map(workspaceRoot => workspaceRoot.path),
        stateDirectory: configuration.stateDirectory,
        protectedPaths: [artifactRoot],
        accessPolicy: access.shell,
      }),
    );
    const sessions = new ChatSessionManager(
      new SqliteChatSessionStore(configuration.stateDirectory, {
        contextMigration: { targetId: id, sourceIds: [legacyFolderId] },
      }),
      context,
    );
    const webApproval = new WebApprovalService(
      { workspaceId: context.id, mutationScope: context.mutationIdentity },
      new FileApprovalStore(join(configuration.stateDirectory, 'projects', mutationStorageId)),
      new QuestionApprovalPresenter(interactions),
    );
    // The explicitly injected scripted transport owns fixture routing. Normal
    // production traffic always resolves, authorizes and pins its destination.
    const webHttp = new WebHttpClient(
      this.transport ?? new AuthorizedWebTransport((destination, signal) => webApproval.request(destination, signal)),
    );
    const collaborationActions = () => {
      if (!runtime) throw new Error('Chat collaboration requires an active desktop runtime.');
      return runtime.collaborationActions;
    };
    const tools = new ToolRegistry(
      [
        new ModeSwitchToolRuntime((target, description, toolContext, signal) =>
          interactions.presentModeSwitch(
            { source: toolContext.mode ?? AgentMode.default.id, target, description },
            signal,
            async () => {
              const summary = await sessions.setMode(toolContext.chat!.id, target);
              runtime?.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: summary });
            },
            (swapId, status) => runtime?.finishModeSwap(toolContext.chat!.id, swapId, status),
          ),
        ),
        new PlanToolRuntime(async (chat, update, signal) => {
          const summary = await sessions.updatePlan(chat, update, signal);
          runtime?.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: summary });
          return summary.plans?.at(-1);
        }),
        new ProjectToolRuntime(
          new ProjectAccess(workspace, index, {}, turnContexts, projectSourceAuthority),
          new EditProposalService(workspace, new JsDiffTextDiffer(), configuration.editing, logger),
          reviews,
          logger,
          turnContexts,
          skillManager?.projectMutationPolicy ??
            new SkillProjectMutationPolicy([
              { store: { root: canonicalUserDirectory, caseSensitive: workspace.caseSensitive }, directory: 'skills' },
            ]),
        ),
        ...(turnContexts ? [new RuleToolRuntime(turnContexts), new SkillToolRuntime(turnContexts)] : []),
        ...(turnContexts && skillManager
          ? [
              new SkillLifecycleToolRuntime(
                skillManager,
                (preview, signal) => interactions.presentSkillChange(preview, signal),
                turnContexts,
                new SkillScriptRunner(
                  shells,
                  parts.map(part => ({
                    id: part.name,
                    label: part.name,
                    directory: part.disk.root,
                    workingDirectory: parts.length > 1 ? part.name : '.',
                    originIds: ['.glyph', '.cursor'].map(
                      location => new ProjectSkillIdentity(part.disk.root, location).originId,
                    ),
                  })),
                  filesystemMetadata,
                  openMutations,
                  undefined,
                  hostProcesses,
                ),
              ),
            ]
          : []),
        new WebToolRuntime(new WebFetchService(webHttp), new DuckDuckGoSearch(webHttp)),
        new ProposeQuestionToolRuntime(interactions),
        new ShellToolRuntime(shells),
        ...(input.trusted
          ? [
              new DelegationTools({
                delegate: (toolContext, task, signal) => collaborationActions().delegate(toolContext, task, signal),
                send: (toolContext, chatId, text, signal) =>
                  collaborationActions().send(toolContext, chatId, text, signal),
                search: (toolContext, query, signal) => collaborationActions().search(toolContext, query, signal),
                discover: (toolContext, signal) => collaborationActions().discover(toolContext, signal),
              }),
            ]
          : []),
        new TodoToolRuntime(async (chat, update, signal) => {
          const summary = await sessions.updateTodos(chat, update, signal);
          runtime?.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: summary });
          for (const plan of await sessions.syncPlanBuild(chat.id))
            runtime?.publish({ type: GlyphHostEventType.CHAT_UPDATED, chat: plan });
          return summary.todos ?? [];
        }),
        new GoalToolRuntime(
          (chat, objective, signal) => {
            if (!runtime || !signal) throw new Error('Goals require an active desktop run.');
            return runtime.proposeGoal(chat, objective, signal);
          },
          (chat, status, signal) => {
            if (!runtime) throw new Error('Goals require an active desktop run.');
            return runtime.updateGoalFromTool(chat, status, signal);
          },
        ),
      ].flatMap(source => source.tools),
    );
    const store = this.accounts.borrowStore();
    const http = new FetchHttpClient(logger, this.transport);
    const client = this.transport
      ? new OpenAI({
          // The provider replaces this placeholder with the account's token on every request.
          apiKey: 'injected-transport',
          baseURL: configuration.openAI.resource,
          organization: null,
          project: null,
          maxRetries: 0,
          logLevel: 'off',
          fetch: this.transport,
        })
      : undefined;
    const authentication = new OpenAISession(
      store,
      new OpenAIAuthenticationClient(configuration.openAI, http),
      configuration.openAI,
    );
    const catalog = new OpenAIModelCatalog(configuration.openAI, http);
    const backend = new OpenAIBackend(
      store,
      authentication,
      catalog,
      new OpenAIProviderFactory(configuration, tools, client, turnContexts),
      configuration.openAI,
    );
    const glyph = new GlyphService(
      backend,
      logger,
      { traceEnabled: configuration.traceEnabled },
      reviews,
      new ContextAttachmentService(selectedFiles, configuration.contextAttachments),
      index,
      sessions,
    );
    try {
      await glyph.initialize({ workspaceTrusted: input.trusted });
    } catch (error) {
      await shells.dispose();
      throw error;
    }
    // Reviews can read project files and the rules and skill resources advertised in their turn.
    const reviewProjectAccess = new ProjectAccess(workspace, index, {}, turnContexts, projectSourceAuthority);
    const reviewTools = turnContexts
      ? new ToolRegistry([
          ...reviewProjectAccess.tools,
          ...new RuleToolRuntime(turnContexts).tools,
          ...new SkillToolRuntime(turnContexts).tools,
        ])
      : reviewProjectAccess;
    const reviewBackend = new OpenAIBackend(
      store,
      authentication,
      catalog,
      new OpenAIProviderFactory(configuration, reviewTools, client, turnContexts),
      configuration.openAI,
    );
    const agentReviews = new AgentReviewService(
      new SqliteAgentReviewStore(
        join(configuration.stateDirectory, 'projects', mutationStorageId, 'agent-reviews.sqlite'),
      ),
      new ConversationAgentReviewExecutor(selection => {
        const account = glyph.accounts.find(
          account => account.provider === selection.accountProvider && account.id === selection.accountId,
        );
        if (!account || !glyph.hasInferenceAccess(account)) throw new Error('The review account is unavailable.');
        return new ChatConversation(
          reviewBackend.createProvider(account, { slug: selection.model, name: selection.model }),
          logger,
          value => glyph.redact(value),
          () => {},
          configuration.traceEnabled,
        );
      }),
    );
    let collaboration: Awaited<ReturnType<typeof SqliteCollaborationStorage.open>>;
    try {
      await agentReviews.initialize();
      collaboration = await SqliteCollaborationStorage.open(
        join(configuration.stateDirectory, 'projects', id, 'agent-collaboration.sqlite'),
        input.trusted,
        input.readSubagentLimit,
      );
    } catch (error) {
      await agentReviews.dispose();
      await shells.dispose();
      await glyph.dispose();
      throw error;
    }
    runtime = new ProviderDesktopRuntime({
      ...(input.readSubagentModel ? { readSubagentModel: input.readSubagentModel } : {}),
      onAccountsChanged: listener => this.accounts.onDidChange(input.identity.profileId, listener),
      notifyAccountChanged: account => {
        this.accounts.notifyChanged(input.identity.profileId, account);
      },
      authorizeAccount: async ({ url }, signal) => {
        const reply = await this.editors.request(
          input.identity,
          { type: GlyphEditorRequestType.OPEN_ACCOUNT_AUTHORIZATION, operationId: randomUUID(), url },
          signal,
          async () => {
            signal.throwIfAborted();
          },
        );
        if (!reply.ok) throw new Error('Could not open account sign-in in your browser.');
      },
      releaseWorkspace: () => {
        selections[Symbol.dispose]();
      },
      glyph,
      attachmentAccess: new DesktopAttachmentAccess(routes, parts, () => {
        const project = access.project.beginOperation();
        const selected = access.selectedFile.beginOperation();
        return () => {
          project.assertCurrent();
          selected.assertCurrent();
        };
      }),
      agentReviews,
      collaboration,
      interactions,
      shellSessions: shells,
      ...(instructionCatalog
        ? { instructionCatalog, referenceResources: (path: string) => routes.referenceResources(path) }
        : {}),
      ...(skills ? { skills } : {}),
      restoreAttachmentPath: (path, uri) => routes.routeForFileUri(uri) ?? restorePath(path),
      refreshCatalogs: async signal => {
        await Promise.all([instructionCatalog?.refresh(signal), skills?.refresh(signal)]);
      },
      instructionWatchRoots: userRules
        ? [
            userRules.directoryUri,
            userRuleUri(canonicalUserDirectory, 'skills'),
            userRuleUri(canonicalUserDirectory, 'skill-state.json'),
          ]
        : [],
      ...(skillManager
        ? {
            skillManager,
            skillSources: new SkillPackageSourceReader(
              root => {
                const sourceAccess = new WorkspaceRootAccess(access.selectedFile, root, workspaceCaseSensitivity(root));
                return {
                  store: new FileSystemWorkspaceTextStore(root, {
                    access: sourceAccess,
                    physicalAccess: filesystemMetadata,
                  }),
                  index: new RustWorkspacePathIndex({
                    access: sourceAccess,
                    binaryPath: indexExecutable,
                    maxFiles: 257,
                    respectGitIgnore: false,
                  }),
                };
              },
              filesystemMetadata,
              access.selectedFile,
              hostProcesses,
            ),
          }
        : {}),
      ...(userRules ? { userRules } : {}),
      emit: input.emit,
      ownerWindowId: input.identity.windowId,
      trusted: input.trusted,
    });
    return runtime;
  }

  /** Pathless editor operations must not acquire an invented filesystem target. */
  private requestPath(request: GlyphEditorRequest): string | undefined {
    switch (request.type) {
      case GlyphEditorRequestType.EXISTS:
      case GlyphEditorRequestType.READ_SNAPSHOT:
        return request.path;
      case GlyphEditorRequestType.APPLY_FILE_MUTATION:
      case GlyphEditorRequestType.APPLY_TEXT_MUTATION:
        return request.mutation.path;
      default:
        return undefined;
    }
  }

  /** Qualify only resource-bearing requests; receipts and working-copy queries are workspace-wide. */
  private withRequestPath(request: GlyphEditorRequest, path: string | undefined): GlyphEditorRequest {
    if (path === undefined) return request;
    switch (request.type) {
      case GlyphEditorRequestType.EXISTS:
      case GlyphEditorRequestType.READ_SNAPSHOT:
        return { ...request, path };
      case GlyphEditorRequestType.APPLY_FILE_MUTATION:
        return { ...request, mutation: { ...request.mutation, path } };
      case GlyphEditorRequestType.APPLY_TEXT_MUTATION:
        return { ...request, mutation: { ...request.mutation, path } };
      default:
        return request;
    }
  }
}

/** Resolve one user-rule path without granting the rule provider broader filesystem authority. */
export function userRuleUri(root: string, path: string): string {
  return pathToFileURL(join(root, path)).toString();
}
