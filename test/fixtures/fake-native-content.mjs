// Native filesystem stand-in that returns the native-core text read shape; the content comes from FAKE_NATIVE_CONTENT.
export async function createLegacyFilesystemModule() {
  return Object.freeze({
    product: 'fake-native-content',
    tools: Object.freeze(['terminal_read_file']),
    async call(name, args = {}) {
      const content = process.env.FAKE_NATIVE_CONTENT ?? '';
      const lines = content.split('\n');
      return { path: args.path, relativePath: 'fixture.txt', offset: 0, length: lines.length, totalLines: lines.length, content };
    }
  });
}
