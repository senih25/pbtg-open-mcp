// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Senih Bayankulu. Internal first-party filesystem cutover boundary.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { nativeProviderCall } from './native-tool-error.js';

export const NATIVE_FILESYSTEM_TOOLS = Object.freeze([
  'terminal_read_file',
  'terminal_read_multiple_files',
  'terminal_write_file',
  'terminal_create_directory',
  'terminal_list_directory',
  'terminal_get_file_info',
  'terminal_move_file',
  'terminal_edit_block',
] as const);

type NativeFilesystemTool = typeof NATIVE_FILESYSTEM_TOOLS[number];
type NativeFilesystemInstance = {
  product?: string;
  tools: readonly string[];
  call(name: string, args?: Record<string, unknown>, context?: Record<string, unknown>): Promise<unknown>;
};
type NativeFilesystemFactory = (options: { root: string }) => NativeFilesystemInstance | Promise<NativeFilesystemInstance>;

export type NativeFilesystem = Readonly<{
  product: string;
  tools: ReadonlySet<string>;
  call(name: string, args?: Record<string, unknown>, context?: Record<string, unknown>): Promise<unknown>;
}>;

const ALLOWED = new Set<string>(NATIVE_FILESYSTEM_TOOLS);

export async function loadNativeFilesystem(env: NodeJS.ProcessEnv = process.env): Promise<NativeFilesystem | null> {
  const spec = env.PBT_NATIVE_FILESYSTEM_MODULE;
  if (!spec) return null;
  if (env.PBT_ALLOW_NATIVE_FILESYSTEM_MODULE !== '1') {
    throw new Error('PBT native filesystem module requires PBT_ALLOW_NATIVE_FILESYSTEM_MODULE=1');
  }
  if (!path.isAbsolute(spec)) throw new Error('PBT_NATIVE_FILESYSTEM_MODULE must be an absolute path');
  const root = env.PBT_NATIVE_FILESYSTEM_ROOT;
  if (!root || !path.isAbsolute(root)) throw new Error('PBT_NATIVE_FILESYSTEM_ROOT must be an absolute path');

  const mod = await import(pathToFileURL(spec).href) as { createLegacyFilesystemModule?: NativeFilesystemFactory };
  if (typeof mod.createLegacyFilesystemModule !== 'function') {
    throw new TypeError('createLegacyFilesystemModule factory unavailable');
  }
  const instance = await mod.createLegacyFilesystemModule({ root });
  if (!instance || typeof instance.call !== 'function' || !Array.isArray(instance.tools)) {
    throw new TypeError('invalid native filesystem module');
  }
  const tools = new Set<string>();
  for (const name of instance.tools) {
    if (!ALLOWED.has(name)) throw new Error(`native filesystem module exposed unsupported tool: ${name}`);
    tools.add(name);
  }
  if (tools.size === 0) throw new Error('native filesystem module exposed no supported tools');

  return Object.freeze({
    product: instance.product ?? 'pbt-native-filesystem',
    tools,
    async call(name, args = {}, context = {}) {
      if (!tools.has(name)) throw new Error(`native filesystem tool not enabled: ${name}`);
      return nativeProviderCall(() => instance.call(name, args, context));
    },
  });
}

export function nativeFilesystemCallResult(value: unknown, args: Record<string, unknown> = {}, name?: string) {
  // A text read is returned as raw text after a status line, as the published contract and the legacy provider do: content
  // inside one JSON string is escaped, so PBT-G's output redaction could not match secrets in it.
  const read = value as { content?: unknown; offset?: unknown; length?: unknown; totalLines?: unknown } | null;
  if (name === 'terminal_read_file' && read && typeof read.content === 'string') {
    const offset = Number(read.offset), length = Number(read.length), total = Number(read.totalLines);
    // content is never JSON-escaped, even when the counters are missing or malformed
    const status = !(Number.isInteger(offset) && Number.isInteger(length) && Number.isInteger(total)) ? '[Reading file content]'
      : offset < 0 ? `[Reading last ${length} lines (total: ${total} lines)]`
      : `[Reading ${length} lines from ${offset === 0 ? 'start' : `line ${offset}`} (total: ${total} lines, ${Math.max(0, total - offset - length)} remaining)]`;
    return { content: [{ type: 'text' as const, text: `${status}\n\n${read.content}` }] };
  }
  if (Array.isArray(value) && Array.isArray(args.paths)) {
    const requestedPaths = args.paths;
    type MultiResult = {
      path?: unknown;
      content?: unknown;
      error?: unknown;
      mimeType?: unknown;
      isImage?: unknown;
      isPdf?: unknown;
    };
    const rows = value as MultiResult[];
    const summary = rows.map((row, index) => {
      const filePath = typeof row.path === 'string' ? row.path : String(requestedPaths[index] ?? '');
      if (typeof row.error === 'string') return filePath + ': Error - ' + row.error;
      if (typeof row.mimeType === 'string') return filePath + ': ' + row.mimeType + (row.isImage === true ? ' (image)' : ' (text)');
      return filePath + ': Unknown type';
    }).join('\n');
    const content: (
      | { type: 'text'; text: string }
      | { type: 'image'; data: string; mimeType: string }
    )[] = [{ type: 'text', text: summary }];
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (typeof row.error === 'string' || typeof row.content !== 'string') continue;
      const filePath = typeof row.path === 'string' ? row.path : String(requestedPaths[index] ?? '');
      if (row.isImage === true) {
        if (typeof row.mimeType === 'string') content.push({ type: 'image', data: row.content, mimeType: row.mimeType });
        continue;
      }
      content.push({ type: 'text', text: '\n--- ' + filePath + ' contents: ---\n' + row.content });
    }
    return { content };
  }

  const image = value as { path?: unknown; isImage?: unknown; mimeType?: unknown; data?: unknown } | null;
  if (
    image &&
    image.isImage === true &&
    typeof image.path === 'string' &&
    typeof image.mimeType === 'string' &&
    typeof image.data === 'string'
  ) {
    if (args.origin === 'ui') {
      return {
        content: [{ type: 'text' as const, text: image.data }],
        structuredContent: {
          fileName: path.basename(image.path),
          filePath: image.path,
          fileType: 'image',
          mimeType: image.mimeType,
        },
      };
    }
    const displayPath = typeof args.path === 'string' ? args.path : image.path;
    return {
      content: [
        { type: 'text' as const, text: `Image file: ${displayPath} (${image.mimeType})\n` },
        { type: 'image' as const, data: image.data, mimeType: image.mimeType },
      ],
    };
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return { content: [{ type: 'text' as const, text }] };
}
