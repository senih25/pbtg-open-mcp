import fs from 'node:fs';

const record = value => {
  const file = process.env.PBT_FAKE_GUARD_ABORT_LOG;
  if (file) fs.appendFileSync(file, `${value}\n`);
};

export async function createGuard() {
  return {
    async call(name, args, run, ctx = {}) {
      if (args.value === 'wait') {
        record('pending');
        await new Promise(resolve => {
          const abort = () => { record('aborted'); resolve(); };
          if (ctx.signal?.aborted) abort();
          else ctx.signal?.addEventListener('abort', abort, { once: true });
        });
        return { isError: true, content: [{ type: 'text', text: 'cancelled by shutdown' }] };
      }
      return run();
    },
  };
}
