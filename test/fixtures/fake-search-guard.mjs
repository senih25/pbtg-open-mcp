export async function createGuard() {
  return {
    async call(name, args, run) {
      if (args.pattern === 'deny' || args.sessionId === 'search_pbtn_deny') {
        return { isError: true, content: [{ type: 'text', text: 'guard blocked ' + name }] };
      }
      const result = await run();
      return { ...result, content: [...result.content, { type: 'text', text: 'guarded' }] };
    }
  };
}
