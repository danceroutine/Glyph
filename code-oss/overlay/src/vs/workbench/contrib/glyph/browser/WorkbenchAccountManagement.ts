import type { ServicesAccessor } from '#vs/platform/instantiation/common/instantiation.js';
import type { IQuickPickItem } from '#vs/platform/quickinput/common/quickInput.js';

/** A native account action supplied independently of extension authentication sessions. */
export interface WorkbenchAccountManagementItem extends IQuickPickItem {
  manage(): Promise<void>;
}

let accountSource: ((accessor: ServicesAccessor) => Promise<readonly WorkbenchAccountManagementItem[]>) | undefined;

/** Register the desktop product's account source without exposing sessions to extensions. */
export function registerWorkbenchAccountManagement(source: NonNullable<typeof accountSource>): void {
  accountSource = source;
}

export function readWorkbenchAccountManagement(
  accessor: ServicesAccessor,
): Promise<readonly WorkbenchAccountManagementItem[]> {
  return accountSource?.(accessor) ?? Promise.resolve([]);
}
