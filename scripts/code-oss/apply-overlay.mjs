/**
 * @fileoverview Recreates Glyph's intentionally small Code OSS patch on top of
 * the pinned generated source tree. Keeping this operation idempotent lets us
 * review Glyph-owned files separately from upstream and regenerate at will.
 */
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGlyphUi } from './build-ui.mjs';
import { resolveOverlayImports } from './resolve-overlay-imports.mjs';
import { sourceAliasTransformer } from '#scripts/imports/source-alias-transformer.mjs';
import ts from 'typescript';
import { z } from 'zod';

const repositoryRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const sourceRoot = join(repositoryRoot, '.code-oss', 'src');
const overlayRoot = join(repositoryRoot, 'code-oss', 'overlay');

// These two directories are generated exclusively from Glyph-owned sources.
// Recreate them so removed modules and case-only renames cannot linger locally.
await rm(join(sourceRoot, 'src', 'vs', 'platform', 'glyph'), { recursive: true, force: true });
await rm(join(sourceRoot, 'src', 'vs', 'workbench', 'contrib', 'glyph'), { recursive: true, force: true });
await cp(overlayRoot, sourceRoot, { recursive: true, force: true });
await resolveOverlayTree(overlayRoot, sourceRoot);
await buildGlyphUi(sourceRoot);
const protocolSourceRoot = join(repositoryRoot, 'src', 'desktop', 'protocol');
const protocolTargetRoot = join(sourceRoot, 'src', 'vs', 'platform', 'glyph', 'common', 'protocol');
await copyProtocol(protocolSourceRoot, protocolTargetRoot);
// Protocol modes share the runtime enum. Preserve its relative source location
// in the generated tree instead of maintaining a second set of wire values.
const chatContractTarget = join(sourceRoot, 'src', 'vs', 'platform', 'glyph', 'chat');
await mkdir(chatContractTarget, { recursive: true });
for (const name of ['AgentMode.ts', 'ChatTurnOptions.ts', 'SubagentLimit.ts', 'SubagentModelPreference.ts']) {
  const source = join(repositoryRoot, 'src', 'chat', name);
  await writeFile(join(chatContractTarget, name), (await readFile(source, 'utf8')).replaceAll(".ts'", ".js'"));
}
for (const [directory, file] of [
  ['reviewing', 'AgentReview.ts'],
  ['providers/openai', 'OpenAIProviderIdentity.ts'],
  ['instructions', 'resolveInstructionId.ts'],
  ['workspace', 'FilesystemNamePolicy.ts'],
]) {
  const target = join(sourceRoot, 'src', 'vs', 'platform', 'glyph', directory);
  await mkdir(target, { recursive: true });
  await writeFile(join(target, file), await readFile(join(repositoryRoot, 'src', directory, file), 'utf8'));
}
// Request-envelope validation is shared with the host. Its generated relative
// import must resolve inside Code OSS, just like the mode and review contracts.
const validatorTarget = join(sourceRoot, 'src', 'vs', 'platform', 'glyph', 'shared', 'validators');
await mkdir(validatorTarget, { recursive: true });
await writeFile(
  join(validatorTarget, 'isRecord.ts'),
  await readFile(join(repositoryRoot, 'src/shared/validators/isRecord.ts'), 'utf8'),
);
await copyProtocol(
  join(repositoryRoot, 'src', 'desktop', 'workbench'),
  join(sourceRoot, 'src', 'vs', 'platform', 'glyph', 'common', 'workbench'),
);

/**
 * @param {string} source
 * @param {string} target
 */
async function copyProtocol(source, target) {
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name !== 'tests') await copyProtocol(join(source, entry.name), join(target, entry.name));
      continue;
    }
    if (!entry.name.endsWith('.ts')) continue;
    const contents = await readFile(join(source, entry.name), 'utf8');
    const input = ts.createSourceFile(join(source, entry.name), contents, ts.ScriptTarget.Latest, true);
    const transformed = ts.transform(input, [sourceAliasTransformer]);
    try {
      const emitted = ts.createPrinter().printFile(transformed.transformed[0]);
      await writeFile(join(target, entry.name), emitted.replaceAll(".ts'", ".js'"));
    } finally {
      transformed.dispose();
    }
  }
}

/**
 * @param {string} source
 * @param {string} target
 */
async function resolveOverlayTree(source, target) {
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const input = join(source, entry.name);
    const output = join(target, entry.name);
    if (entry.isDirectory()) {
      await resolveOverlayTree(input, output);
    } else if (entry.name.endsWith('.ts')) {
      await writeFile(output, resolveOverlayImports(await readFile(input, 'utf8'), input));
    }
  }
}

const workbenchEntry = join(sourceRoot, 'src', 'vs', 'workbench', 'workbench.desktop.main.ts');
await insertOnce(
  workbenchEntry,
  "import './contrib/glyph/electron-browser/glyph.contribution.js';",
  "import './contrib/terminal/electron-browser/terminal.contribution.js';",
);

// Native Manage Accounts also lists the product's own accounts, without registering extension sessions for them.
const manageAccountsPath = join(
  sourceRoot,
  'src/vs/workbench/contrib/authentication/browser/actions/manageAccountsAction.ts',
);
const originalManageAccounts = await readFile(manageAccountsPath, 'utf8');
const accountManagementModule = '../../../glyph/browser/WorkbenchAccountManagement.js';
let manageAccounts = originalManageAccounts.replace(
  '../../../glyph/browser/workbenchAccountManagement.js',
  accountManagementModule,
);
for (const [before, after] of [
  [
    "import { Lazy } from '../../../../../base/common/lazy.js';",
    `import { Lazy } from '../../../../../base/common/lazy.js';\nimport { readWorkbenchAccountManagement } from '${accountManagementModule}';`,
  ],
  [
    '@IQuickInputService private readonly quickInputService: IQuickInputService,',
    '@IQuickInputService private readonly quickInputService: IQuickInputService,\n\t\t@IInstantiationService private readonly instantiationService: IInstantiationService,',
  ],
  [
    'const accounts = await this.listAccounts();',
    'const accounts = [...await this.instantiationService.invokeFunction(readWorkbenchAccountManagement), ...await this.listAccounts()];',
  ],
  [
    'await this.showAccountActions(account);',
    "if ('manage' in account) {\n\t\t\tawait account.manage();\n\t\t} else {\n\t\t\tawait this.showAccountActions(account);\n\t\t}",
  ],
]) {
  if (manageAccounts.includes(after)) continue;
  if (!manageAccounts.includes(before)) throw new Error('Pinned Manage Accounts action anchor was not found.');
  manageAccounts = manageAccounts.replace(before, after);
}
if (manageAccounts !== originalManageAccounts) await writeFile(manageAccountsPath, manageAccounts);

// Native test-message menus otherwise serialize only the test and message, losing run identity.
const testSubjectPath = join(
  sourceRoot,
  'src/vs/workbench/contrib/testing/browser/testResultsView/testResultsSubject.ts',
);
const testSubject = await readFile(testSubjectPath, 'utf8');
const testAnchor = 'this.context = getMessageArgs(test, message);';
const testReplacement =
  'this.context = Object.assign(getMessageArgs(test, message), { glyphResultId: result.id, glyphTaskIndex: taskIndex, glyphMessageIndex: messageIndex });';
if (!testSubject.includes(testReplacement)) {
  if (!testSubject.includes(testAnchor)) throw new Error('Pinned test-message context anchor was not found.');
  await writeFile(testSubjectPath, testSubject.replace(testAnchor, testReplacement));
}

// The native test message menu keeps its command plumbing; only Glyph's action
// uses the shared button. Reserve enough height for an action beside a one-line failure.
const testContentPath = join(
  sourceRoot,
  'src/vs/workbench/contrib/testing/browser/testResultsView/testResultsViewContent.ts',
);
let testContent = await readFile(testContentPath, 'utf8');
for (const [before, after] of [
  [
    "import { FloatingClickMenu } from '../../../../../platform/actions/browser/floatingMenu.js';",
    "import { GlyphTestFailureMenu as FloatingClickMenu } from '../../../glyph/browser/GlyphTestFailureMenu.js';",
  ],
  [
    'topFrame.height.set(provider.layout({ width, height: this.dimension?.height }, hasMultipleFrames)!, undefined);',
    'topFrame.height.set(Math.max(64, provider.layout({ width, height: this.dimension?.height }, hasMultipleFrames)!), undefined);',
  ],
  [
    'topFrame.height.set(provider.layout({ width, height: this.dimension.height }, hasMultipleFrames)!, undefined);',
    'topFrame.height.set(Math.max(64, provider.layout({ width, height: this.dimension.height }, hasMultipleFrames)!), undefined);',
  ],
  [
    'this.currentTopFrame?.height.set(frameHeight, undefined);',
    'this.currentTopFrame?.height.set(Math.max(64, frameHeight), undefined);',
  ],
]) {
  if (testContent.includes(after)) continue;
  if (!testContent.includes(before)) throw new Error('Pinned test-message view anchor was not found.');
  testContent = testContent.replace(before, after);
}
await writeFile(testContentPath, testContent);

// Glyph supplies its own chat tab strip. Reclaim the native title row only
// when Glyph is the sole visible auxiliary-bar container; other views retain
// the standard workbench selector and controls. Layout and DOM visibility agree.
for (const [relativePath, before, after] of [
  [
    'src/vs/workbench/browser/part.ts',
    'protected layoutContents(width: number, height: number): ILayoutContentResult {',
    'protected isTitleVisible(): boolean { return !!this.options.hasTitle; }\n\n\tprotected layoutContents(width: number, height: number): ILayoutContentResult {',
  ],
  [
    'src/vs/workbench/browser/part.ts',
    'return partLayout.layout(width, height);',
    "const titleVisible = this.isTitleVisible();\n\t\tif (this.titleArea) this.titleArea.style.display = titleVisible ? '' : 'none';\n\t\treturn partLayout.layout(width, height, titleVisible);",
  ],
  [
    'src/vs/workbench/browser/part.ts',
    'layout(width: number, height: number): ILayoutContentResult {',
    'layout(width: number, height: number, titleVisible = !!this.options.hasTitle): ILayoutContentResult {',
  ],
  ['src/vs/workbench/browser/part.ts', 'if (this.options.hasTitle) {', 'if (titleVisible) {'],
  [
    'src/vs/workbench/browser/parts/paneCompositePart.ts',
    'protected focusCompositeBar(): void {',
    "protected override isTitleVisible(): boolean {\n\t\treturn super.isTitleVisible() && !(this.partId === Parts.AUXILIARYBAR_PART && this.getActivePaneComposite()?.getId() === 'workbench.view.glyphContainer' && this.getVisiblePaneCompositeIds().length <= 1);\n\t}\n\n\tprotected focusCompositeBar(): void {",
  ],
  [
    'src/vs/workbench/browser/parts/paneCompositePart.ts',
    'this.element.dataset.activeComposite = compositeId;',
    'this.element.dataset.activeComposite = compositeId;\n\t\tconst dimension = this.getRelayoutDimension();\n\t\tif (dimension && this.contentPosition) this.layout(dimension.width, dimension.height, this.contentPosition.top, this.contentPosition.left);',
  ],
]) {
  const path = join(sourceRoot, relativePath);
  const contents = await readFile(path, 'utf8');
  if (contents.includes(after)) continue;
  if (!contents.includes(before)) throw new Error(`Pinned chat-header layout anchor was not found: ${relativePath}`);
  await writeFile(path, contents.replace(before, after));
}

// Guard editor mutations when the native workbench commits a file operation or snapshots a queued save.
// The callback stays in the renderer; it is never part of the wire protocol.
for (const [relativePath, before, after] of [
  [
    'src/vs/workbench/services/textfile/common/textfiles.ts',
    'export interface ITextFileSaveOptions extends ISaveOptions {',
    'export interface ITextFileSaveOptions extends ISaveOptions {\n\t/** Prepare host authorization, then check the model synchronously before its write snapshot. */\n\treadonly validateBeforeWrite?: () => Promise<() => void>;',
  ],
  [
    'src/vs/workbench/services/textfile/common/textFileEditorModel.ts',
    '\t\t\t\ttry {\n\t\t\t\t\tconst stat = await this.textFileService.write(lastResolvedFileStat.resource, resolvedTextFileEditorModel.createSnapshot(), {',
    '\t\t\t\tif (options.validateBeforeWrite) (await options.validateBeforeWrite())();\n\t\t\t\ttry {\n\t\t\t\t\tconst stat = await this.textFileService.write(lastResolvedFileStat.resource, resolvedTextFileEditorModel.createSnapshot(), {',
  ],
  [
    'src/vs/editor/browser/services/bulkEditService.ts',
    'export class ResourceFileEdit extends ResourceEdit implements IWorkspaceFileEdit {',
    'export class ResourceFileEdit extends ResourceEdit implements IWorkspaceFileEdit {\n\tvalidate?: () => Promise<void>;',
  ],
  [
    'src/vs/workbench/services/workingCopy/common/workingCopyFileService.ts',
    'export interface IFileOperationUndoRedoInfo {',
    'export interface IFileOperationUndoRedoInfo {\n\tvalidate?: () => Promise<void>;',
  ],
  [
    'src/vs/workbench/contrib/bulkEdit/browser/bulkFileEdits.ts',
    'const undoRedoInfo = { undoRedoGroupId: this._undoRedoGroup.id };',
    'const undoRedoInfo = { undoRedoGroupId: this._undoRedoGroup.id, validate: async () => { for (const edit of this._edits) await edit.validate?.(); } };',
  ],
]) {
  const path = join(sourceRoot, relativePath);
  const source = await readFile(path, 'utf8');
  if (source.includes(after)) continue;
  if (!source.includes(before)) throw new Error(`Pinned structural mutation anchor missing: ${relativePath}`);
  await writeFile(path, source.replace(before, after));
}
const workingCopyPath = join(sourceRoot, 'src/vs/workbench/services/workingCopy/common/workingCopyFileService.ts');
let workingCopySource = await readFile(workingCopyPath, 'utf8');
const willRun =
  'await this._onWillRunWorkingCopyFileOperation.fireAsync(event, CancellationToken.None /* intentional: we currently only forward cancellation to participants */);';
const guardedWillRun = `${willRun}\n\t\ttry { await undoInfo?.validate?.(); } catch (error) {\n\t\t\tawait this._onDidFailWorkingCopyFileOperation.fireAsync(event, CancellationToken.None);\n\t\t\tthrow error;\n\t\t}`;
if (!workingCopySource.includes(guardedWillRun)) {
  if (workingCopySource.split(willRun).length !== 4)
    throw new Error('Expected three pinned working-copy mutation boundaries.');
  workingCopySource = workingCopySource.replaceAll(willRun, guardedWillRun);
  await writeFile(workingCopyPath, workingCopySource);
}

// Recheck the profile after native trust prompts and before handing off the install.
const extensionManagementRoot = join(sourceRoot, 'src/vs/workbench/services/extensionManagement/common');
const extensionManagementService = join(extensionManagementRoot, 'extensionManagementService.ts');
const extensionInstallParameters = 'installOptions?: InstallOptions, servers?: IExtensionManagementServer[]';
const extensionInstallGuard = `${extensionInstallParameters}, validateBeforeInstall?: () => void`;
for (const [path, before, after] of [
  [
    join(extensionManagementRoot, 'extensionManagement.ts'),
    `installFromGallery(gallery: IGalleryExtension, ${extensionInstallParameters})`,
    `installFromGallery(gallery: IGalleryExtension, ${extensionInstallGuard})`,
  ],
  [
    extensionManagementService,
    `async installFromGallery(gallery: IGalleryExtension, ${extensionInstallParameters})`,
    `async installFromGallery(gallery: IGalleryExtension, ${extensionInstallGuard})`,
  ],
  [
    extensionManagementService,
    '\n\t\treturn Promises.settled(servers.map(server => server.extensionManagementService.installFromGallery(gallery, installOptions))).then(([local]) => local);\n\t}\n\n\tasync getExtensions(',
    '\n\t\tvalidateBeforeInstall?.();\n\t\treturn Promises.settled(servers.map(server => server.extensionManagementService.installFromGallery(gallery, installOptions))).then(([local]) => local);\n\t}\n\n\tasync getExtensions(',
  ],
  [
    extensionManagementService,
    "customMessage.appendMarkdown(localize('multiInstallMessage', \"This is the first time you're installing extensions from publishers {0} and {1}.\", getPublisherLink(allPublishers[0]), getPublisherLink(allPublishers[allPublishers.length - 1])));",
    "customMessage.appendMarkdown(localize('glyphMultiInstallMessage', \"This is the first time you're installing extensions from these publishers: {0}.\", allPublishers.map(getPublisherLink).join(', ')));",
  ],
]) {
  const contents = await readFile(path, 'utf8');
  if (contents.includes(after)) continue;
  if (!contents.includes(before)) throw new Error(`Pinned extension install anchor was not found: ${path}`);
  await writeFile(path, contents.replace(before, after));
}

const applicationEntry = join(sourceRoot, 'src', 'vs', 'code', 'electron-main', 'app.ts');
await insertOnce(
  applicationEntry,
  "import { GlyphHostStarter } from '../../platform/glyph/electron-main/glyphHostStarter.js';",
  "import { ElectronAgentHostStarter } from '../../platform/agentHost/electron-main/electronAgentHostStarter.js';",
);
await insertOnce(
  applicationEntry,
  '\t\tthis._register(appInstantiationService.createInstance(GlyphHostStarter));',
  '\t\tconst agentHostProcessManager = appInstantiationService.createInstance(AgentHostProcessManager, agentHostStarter, process.platform);',
);
await insertOnce(
  applicationEntry,
  "import { GlyphDevelopmentRebuildService } from '../../platform/glyph/electron-main/GlyphDevelopmentRebuildService.js';",
  "import { GlyphHostStarter } from '../../platform/glyph/electron-main/glyphHostStarter.js';",
);
await insertOnce(
  applicationEntry,
  '\t\tthis._register(appInstantiationService.createInstance(GlyphDevelopmentRebuildService));',
  '\t\tthis._register(appInstantiationService.createInstance(GlyphHostStarter));',
);

const productPath = join(sourceRoot, 'product.json');
const product = z.record(z.string(), z.unknown()).parse(JSON.parse(await readFile(productPath, 'utf8')));
Object.assign(product, {
  nameShort: 'Glyph',
  nameLong: 'Glyph',
  applicationName: 'glyph',
  dataFolderName: '.glyph-editor',
  urlProtocol: 'glyph',
  darwinBundleIdentifier: 'com.danceroutine.glyph',
  win32AppUserModelId: 'Danceroutine.Glyph',
  win32MutexName: 'glyph',
  win32RegValueName: 'Glyph',
  linuxIconName: 'glyph',
  serverApplicationName: 'glyph-server',
  extensionsGallery: {
    serviceUrl: 'https://open-vsx.org/vscode/gallery',
    itemUrl: 'https://open-vsx.org/vscode/item',
    resourceUrlTemplate: 'https://open-vsx.org/vscode/unpkg/{publisher}/{name}/{version}/{path}',
    extensionUrlTemplate: 'https://open-vsx.org/vscode/gallery/{publisher}/{name}/latest',
  },
  linkProtectionTrustedDomains: ['https://open-vsx.org'],
});
await writeFile(productPath, `${JSON.stringify(product, null, '\t')}\n`);

/**
 * @param {string} path
 * @param {string} insertion
 * @param {string} anchor
 */
async function insertOnce(path, insertion, anchor) {
  // Anchors deliberately fail closed when the pinned upstream layout changes;
  // silently inserting near the wrong code would be harder to review and debug.
  const source = await readFile(path, 'utf8');
  if (source.includes(insertion)) return;
  if (!source.includes(anchor)) throw new Error(`Pinned Code OSS anchor was not found in ${path}`);
  await writeFile(path, source.replace(anchor, `${anchor}\n${insertion}`));
}
