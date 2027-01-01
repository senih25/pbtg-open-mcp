import path from 'node:path';

export async function createLegacyFilesystemModule({ root }) {
  return Object.freeze({
    product: 'fake-native-filesystem',
    tools: Object.freeze(['terminal_read_file', 'terminal_read_multiple_files', 'terminal_write_file']),
    async call(name, args = {}, context = {}) {
      if (name === 'terminal_read_file' && typeof args.path === 'string' && path.basename(args.path) === 'native-error.txt') {
        throw new Error('native filesystem fixture failure');
      }
      if (name === 'terminal_read_multiple_files' && Array.isArray(args.paths)) {
        return args.paths.map(input => {
          const filePath = path.isAbsolute(input) ? input : path.resolve(root, input);
          const lower = String(input).toLowerCase();
          if (lower.includes('missing')) return { path: input, error: 'ENOENT: missing fixture file' };
          if (lower.endsWith('.png')) return { path: input, relativePath: path.basename(input), content: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'), mimeType: 'image/png', isImage: true, isPdf: false, bytes: 4 };
          if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return { path: input, relativePath: path.basename(input), content: Buffer.from([0xff, 0xd8, 0xff, 0x00]).toString('base64'), mimeType: 'image/jpeg', isImage: true, isPdf: false, bytes: 4 };
          if (lower.endsWith('.gif')) return { path: input, relativePath: path.basename(input), content: Buffer.from('GIF89a', 'ascii').toString('base64'), mimeType: 'image/gif', isImage: true, isPdf: false, bytes: 6 };
          if (lower.endsWith('.webp')) return { path: input, relativePath: path.basename(input), content: Buffer.from('RIFFWEBP', 'ascii').toString('base64'), mimeType: 'image/webp', isImage: true, isPdf: false, bytes: 8 };
          if (lower.endsWith('.pdf')) return { path: input, error: 'advanced file format unsupported by native filesystem adapter' };
          return { path: input, relativePath: path.basename(filePath), content: 'native-text:' + path.basename(filePath), mimeType: 'text/plain', isImage: false, isPdf: false };
        });
      }
      if (name === 'terminal_read_file' && typeof args.path === 'string' && args.path.toLowerCase().endsWith('.png')) {
        return {
          path: path.isAbsolute(args.path) ? args.path : path.resolve(root, args.path),
          relativePath: 'image.png',
          isImage: true,
          mimeType: 'image/png',
          data: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'),
          bytes: 4
        };
      }
      return { source: 'native', name, root, args, context };
    }
  });
}
