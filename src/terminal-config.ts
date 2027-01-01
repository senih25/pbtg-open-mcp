// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.

import type { ElicitationSupport } from './elicitation.js';

export const FILE_READ_LINE_LIMIT = 1000;
export const FILE_WRITE_LINE_LIMIT = 50;

export type TerminalRuntimeConfigInput = Readonly<{
  version: string;
  client?: { name: string; version: string } | null;
  elicitation: ElicitationSupport;
  shared: boolean;
  guardProduct?: string | null;
  nativeFilesystem: boolean;
  nativeProcess: boolean;
  nativeSearch: boolean;
  legacyTerminalState: 'deferred' | 'starting' | 'active';
  legacyTerminalSource: 'explicit' | 'pinned-package' | 'not-configured';
  upstreamTelemetryEnabled: boolean;
}>;

export function terminalRuntimeConfig(input: TerminalRuntimeConfigInput) {
  const off = input.legacyTerminalSource === 'not-configured', legacy = off ? 'not-configured' : 'legacy-deferred';
  const config = Object.freeze({
    product: 'personal-browser-terminal-mcp',
    version: input.version,
    currentClient: input.client ? Object.freeze({ name: input.client.name, version: input.client.version }) : null,
    approvalClient: Object.freeze({ elicitation: input.elicitation }),
    fileReadLineLimit: FILE_READ_LINE_LIMIT,
    fileWriteLineLimit: FILE_WRITE_LINE_LIMIT,
    limitsSemantics: 'PBT compatibility defaults; provider-specific safety bounds may be stricter.',
    mode: input.shared ? 'core' : 'stdio',
    providers: Object.freeze({
      filesystem: input.nativeFilesystem ? 'native-host' : legacy,
      process: input.nativeProcess ? 'hybrid-native-first' : legacy,
      search: input.nativeSearch ? 'hybrid-native-first' : legacy,
      legacyTerminal: Object.freeze({
        state: off ? 'not-configured' : input.legacyTerminalState,
        source: input.legacyTerminalSource,
      }),
    }),
    security: Object.freeze({
      enforcement: input.guardProduct ? 'guarded' : 'not-loaded',
      product: input.guardProduct ?? null,
      policyDetailsExposed: false,
      commandAndPathRestrictions: input.guardProduct
        ? 'enforced by PBT-G and provider boundaries'
        : 'provider boundaries only',
    }),
    telemetry: Object.freeze({
      upstreamUsageStatisticsEnabled: input.upstreamTelemetryEnabled,
    }),
    systemInfo: Object.freeze({
      platform: process.platform,
      arch: process.arch,
      nodeVersion: process.version,
    }),
  });
  return config;
}

export function terminalRuntimeConfigResult(config: ReturnType<typeof terminalRuntimeConfig>) {
  return {
    structuredContent: Object.freeze({ config }),
    content: [{
      type: 'text' as const,
      text: 'Current PBT terminal runtime configuration:\n' + JSON.stringify(config, null, 2),
    }],
  };
}
