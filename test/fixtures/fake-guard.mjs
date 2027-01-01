// Minimal guard used to test the PBT_GUARD_MODULE hook: blocks value "deny", tags allowed results.
export async function createGuard() {
  return {
    async call(name, args, run) {
      if (args.value === 'deny') return { isError: true, content: [{ type: 'text', text: `guard blocked ${name}` }] };
      const r = await run();
      return { ...r, content: [...r.content, { type: 'text', text: 'guarded' }] };
    },
  };
}
