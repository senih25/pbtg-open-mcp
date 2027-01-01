// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Model-facing Native Host error compatibility boundary.

export type NativeToolErrorResult = {
  isError: true;
  content: Array<{ type: 'text'; text: string }>;
};

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

class NativeProviderCallError extends Error {
  constructor(error: unknown) {
    super(errorText(error));
    this.name = 'NativeProviderCallError';
  }
}

/**
 * Mark only failures raised by the native module's tool implementation.
 * PBT's loader/contract checks run outside this boundary and remain failures.
 */
export async function nativeProviderCall<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new NativeProviderCallError(error);
  }
}

/**
 * The pinned legacy terminal provider turns tool-handler exceptions into a normal
 * CallTool error result. Convert only marked native provider failures; rethrow
 * PBT contract/invariant failures so fail-closed module validation is preserved.
 */
export async function nativeToolCall<T>(run: () => Promise<T>): Promise<T | NativeToolErrorResult> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof NativeProviderCallError)) throw error;
    return {
      isError: true,
      content: [{ type: 'text', text: `Error: ${error.message}` }],
    };
  }
}
