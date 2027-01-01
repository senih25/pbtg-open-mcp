// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Personal Browser & Terminal MCP orchestration layer; see LICENSE and NOTICE.
//
// Upstream MCP tools may advertise UI resources owned by the upstream server. PBT cannot safely advertise those
// resources unless it proxies them under a resolvable namespace, and it does not proxy UI resources yet: a client that
// follows such a reference finds nothing (ChatGPT shows a broken app card, "HTML asset not found"). Rule: PBT must not
// advertise a UI resource it cannot serve. Only those references are removed; the rest of the descriptor is forwarded.

type Meta = Record<string, unknown>;
const UI_REFERENCES = ['ui/resourceUri', 'openai/outputTemplate'] as const; // MCP Apps and OpenAI Apps SDK keys

/** A forwarded tool descriptor without UI resource references PBT cannot serve. Pure: the input is not modified. */
export function stripUnservedUi<T extends { _meta?: Meta }>(tool: T): T {
  const meta = tool._meta;
  if (!meta || typeof meta !== 'object') return tool;
  const rest: Meta = { ...meta };
  let stripped = false;
  for (const k of UI_REFERENCES) if (k in rest) { delete rest[k]; stripped = true; }
  const ui = rest.ui;
  if (ui && typeof ui === 'object' && !Array.isArray(ui) && 'resourceUri' in ui) {
    const { resourceUri: _, ...uiRest } = ui as Meta;
    if (Object.keys(uiRest).length) rest.ui = uiRest; else delete rest.ui;
    stripped = true;
  }
  if (!stripped) return tool;
  delete rest['openai/widgetAccessible']; // only meaningful for the widget that was just removed
  const { _meta: _, ...descriptor } = tool;
  return (Object.keys(rest).length ? { ...descriptor, _meta: rest } : descriptor) as T;
}
