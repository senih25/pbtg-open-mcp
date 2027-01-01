// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Public orchestration boundary; proprietary enforcement stays behind PBT-G.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

type ClientIdentity = { name: string; version: string };
type Hooks = {
  ask?: (message: string) => Promise<boolean | null>;
  client?: () => ClientIdentity | undefined;
};
type CallContext = Partial<Hooks> & { session?: string };
type Guard = {
  product?: string;
  call(name: string, args: Record<string, unknown>, run: () => Promise<unknown>, ctx?: CallContext): Promise<unknown>;
  flush?: () => void | Promise<void>;
};
type GuardFactory = (hooks?: Hooks) => Guard | Promise<Guard>;

export type RuntimeControlPort = Readonly<{
  product?: string;
  call(name: string, args: Record<string, unknown>, run: () => Promise<unknown>, ctx?: CallContext): Promise<unknown>;
  flush(): Promise<void>;
}>;

type RuntimeControlPortOptions = { allowExternalGuardModule?: boolean };

export async function createRuntimeControlPort(hooks: Hooks = {}, options: RuntimeControlPortOptions = {}): Promise<RuntimeControlPort> {
  const bundled = fileURLToPath(new URL('../guard/index.mjs', import.meta.url));
  const configured = process.env.PBT_GUARD_MODULE;
  if (configured === 'none') throw new Error('PBT-G runtime control port requires an enabled guard module');

  let spec = existsSync(bundled) ? bundled : null;
  if (configured) {
    if (!existsSync(configured)) throw new Error('configured PBT-G guard module is unavailable');
    const isBundled = spec !== null && realpathSync(configured) === realpathSync(bundled);
    if (!isBundled && !options.allowExternalGuardModule) {
      throw new Error('external PBT-G guard module requires explicit opt-in');
    }
    spec = configured;
  }
  if (!spec) throw new Error('PBT-G runtime control port requires an enabled guard module');

  const mod = await import(pathToFileURL(spec).href) as { createGuard?: GuardFactory };
  if (typeof mod.createGuard !== 'function') throw new TypeError('PBT-G createGuard factory unavailable');
  const guard = await mod.createGuard(hooks);
  if (!guard || typeof guard.call !== 'function') throw new TypeError('PBT-G guard.call unavailable');

  return Object.freeze({
    product: guard.product,
    async call(name, args, run, ctx = {}) {
      if (typeof name !== 'string' || !name) throw new TypeError('PBT-G tool name required');
      if (typeof run !== 'function') throw new TypeError('PBT-G provider callback required');
      let active = true;
      let invoked = false;
      let providerPromise: Promise<unknown> | null = null;
      try {
        let result: unknown;
        let guardFailed = false;
        let guardError: unknown;
        try {
          result = await guard.call(name, args ?? {}, () => {
            if (!active) throw new Error('PBT-G provider callback is no longer active');
            if (invoked) throw new Error('PBT-G provider callback already invoked');
            invoked = true;
            providerPromise = Promise.resolve().then(run);
            return providerPromise;
          }, ctx);
        } catch (error) {
          guardFailed = true;
          guardError = error;
        }
        let providerFailed = false;
        let providerError: unknown;
        if (providerPromise) {
          try { await providerPromise; }
          catch (error) { providerFailed = true; providerError = error; }
        }
        if (guardFailed) throw guardError;
        if (providerFailed) throw providerError;
        return result;
      } finally {
        active = false;
      }
    },
    async flush() { await guard.flush?.(); },
  });
}
