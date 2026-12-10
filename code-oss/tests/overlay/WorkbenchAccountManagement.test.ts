import { describe, expect, it, vi } from 'vitest';
import type { ServicesAccessor } from '#vs/platform/instantiation/common/instantiation.js';
import {
  readWorkbenchAccountManagement,
  registerWorkbenchAccountManagement,
} from '#vs/workbench/contrib/glyph/browser/WorkbenchAccountManagement.js';

describe(readWorkbenchAccountManagement, () => {
  it('asks the product account source for native management actions when registered', async () => {
    const accessor: ServicesAccessor = { get: vi.fn() };
    await expect(readWorkbenchAccountManagement(accessor)).resolves.toEqual([]);

    const manage = vi.fn(async () => {});
    const source = vi.fn(async () => [{ label: 'Account', manage }]);
    registerWorkbenchAccountManagement(source);
    const accounts = await readWorkbenchAccountManagement(accessor);

    expect(source).toHaveBeenCalledWith(accessor);
    expect(accounts).toEqual([{ label: 'Account', manage }]);
    await accounts[0]?.manage();
    expect(manage).toHaveBeenCalledOnce();
  });
});
