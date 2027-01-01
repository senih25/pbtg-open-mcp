// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.

import type { Server } from '@modelcontextprotocol/sdk/server/index.js';

export type ElicitationSupport = Readonly<{
  declared: boolean;
  form: boolean;
  url: boolean;
}>;

type ElicitationServer = Pick<Server, 'getClientCapabilities' | 'elicitInput'>;

/**
 * Reports only explicitly declared MCP client modes.
 * Per MCP backwards compatibility, an empty elicitation object means form mode only.
 */
export function getElicitationSupport(
  capabilities: ReturnType<Server['getClientCapabilities']> | undefined,
): ElicitationSupport {
  const elicitation = capabilities?.elicitation as Record<string, unknown> | undefined;
  if (!elicitation) return Object.freeze({ declared: false, form: false, url: false });

  const keys = Object.keys(elicitation);
  const form = Object.hasOwn(elicitation, 'form') || keys.length === 0;
  const url = Object.hasOwn(elicitation, 'url');
  return Object.freeze({ declared: true, form, url });
}

/**
 * Form-mode approval is used only when the client explicitly supports form elicitation.
 * An accepted form is a client-mediated confirmation, not independent device attestation.
 */
export function createFormApprovalAsk(server: ElicitationServer | undefined) {
  return async (message: string): Promise<boolean | null> => {
    if (!server) return null;
    const support = getElicitationSupport(server.getClientCapabilities());
    if (!support.form) return null;

    try {
      const result = await server.elicitInput({
        mode: 'form',
        message,
        requestedSchema: {
          type: 'object',
          properties: {
            approve: { type: 'boolean', title: 'Approve this action?' },
          },
          required: ['approve'],
        },
      });
      return result.action === 'accept' && result.content?.approve === true;
    } catch {
      return null;
    }
  };
}

export type UrlConsentResult =
  | Readonly<{ status: 'UNSUPPORTED' }>
  | Readonly<{ status: 'CONSENTED_TO_OPEN_URL' }>
  | Readonly<{ status: 'DECLINED' }>
  | Readonly<{ status: 'CANCELLED' }>
  | Readonly<{ status: 'FAILED_CLOSED' }>;

/**
 * Requests consent to open an independently hosted approval page.
 * IMPORTANT: URL-mode accept is only consent to navigate; it is never an action approval.
 * The caller must still await an independently verified, action-bound receipt.
 */
export async function requestApprovalUrlConsent(
  server: ElicitationServer | undefined,
  input: { url: string; message: string; elicitationId: string; allowedHosts: readonly string[] },
): Promise<UrlConsentResult> {
  if (!server || !getElicitationSupport(server.getClientCapabilities()).url) {
    return Object.freeze({ status: 'UNSUPPORTED' });
  }

  let target: URL;
  try {
    target = new URL(input.url);
  } catch {
    return Object.freeze({ status: 'FAILED_CLOSED' });
  }
  if (
    target.protocol !== 'https:' ||
    target.username ||
    target.password ||
    target.hash ||
    !input.allowedHosts.includes(target.hostname.toLowerCase()) ||
    typeof input.message !== 'string' ||
    input.message.length < 1 ||
    input.message.length > 1000 ||
    typeof input.elicitationId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.elicitationId)
  ) {
    return Object.freeze({ status: 'FAILED_CLOSED' });
  }

  try {
    const result = await server.elicitInput({
      mode: 'url',
      url: target.toString(),
      message: input.message,
      elicitationId: input.elicitationId,
    });
    if (result.action === 'accept') return Object.freeze({ status: 'CONSENTED_TO_OPEN_URL' });
    if (result.action === 'decline') return Object.freeze({ status: 'DECLINED' });
    return Object.freeze({ status: 'CANCELLED' });
  } catch {
    return Object.freeze({ status: 'FAILED_CLOSED' });
  }
}
