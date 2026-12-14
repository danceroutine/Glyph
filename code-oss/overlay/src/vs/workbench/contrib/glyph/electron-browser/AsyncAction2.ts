import { Action2 } from '#vs/platform/actions/common/actions.js';
import type { ServicesAccessor } from '#vs/platform/instantiation/common/instantiation.js';

export abstract class AsyncAction2 extends Action2 {
  abstract override run(accessor: ServicesAccessor, ...args: unknown[]): Promise<void>;
}
