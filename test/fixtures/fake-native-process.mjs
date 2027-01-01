import fs from 'node:fs';
import path from 'node:path';

const handles = new Set();
let nextPid = -1_500_000_001;
const log = value => {
  const file = process.env.FAKE_NATIVE_PROCESS_LOG;
  if (file) fs.appendFileSync(file, value + '\n');
};

export async function createLegacyProcessModule() {
  return Object.freeze({
    product: 'fake-native-process',
    tools: Object.freeze([
      'terminal_start_process',
      'terminal_read_process_output',
      'terminal_interact_with_process',
      'terminal_force_terminate'
    ]),
    async call(name, args = {}) {
      log('call:' + name);
      if (name === 'terminal_start_process') {
        if (typeof args.command !== 'string' || !path.isAbsolute(args.command) || !fs.existsSync(args.command) || !fs.statSync(args.command).isFile()) throw new Error('ambiguous native command');
        if (process.env.FAKE_NATIVE_PROCESS_INVALID_HANDLE === '1') return { source: 'native', pid: 123, state: 'active' };
        const pid = nextPid--;
        handles.add(pid);
        // like the real adapter: a process that ended is swept from the handles (owns() turns false)
        if (Number.isInteger(args.timeout_ms)) setTimeout(() => handles.delete(pid), args.timeout_ms).unref();
        return { source: 'native', pid, state: 'active' };
      }
      if (!Number.isSafeInteger(args.pid) || !handles.has(args.pid)) throw new Error('unknown native process');
      if (name === 'terminal_read_process_output') return { source: 'native', pid: args.pid, state: 'active', stdout: 'native-output', stderr: '' };
      if (name === 'terminal_interact_with_process') {
        if (args.wait_for_prompt !== false) throw new Error('native prompt wait unsupported');
        return { source: 'native', pid: args.pid, bytes: String(args.input ?? '').length };
      }
      if (name === 'terminal_force_terminate') {
        handles.delete(args.pid);
        return { source: 'native', pid: args.pid, signaled: true };
      }
      throw new Error('unsupported native process tool');
    },
    owns(pid) { return handles.has(pid); },
    running() { return new Set(handles); },
    cleanup(pid) {
      log('cleanup:' + pid);
      const owned = handles.delete(pid);
      return { owned, signaled: owned };
    },
    async shutdown() {
      log('shutdown');
      handles.clear();
      return { remaining: [] };
    }
  });
}
