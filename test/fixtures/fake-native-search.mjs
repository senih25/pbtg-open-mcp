import fs from 'node:fs';
import path from 'node:path';

const sessions = new Map();
let next = 1;

const log = value => {
  const file = process.env.FAKE_NATIVE_SEARCH_LOG;
  if (file) fs.appendFileSync(file, value + '\n');
};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const resultFor = (searchType, root, pattern) => searchType === 'content'
  ? { file: path.join(root, 'native.txt'), line: 1, match: pattern || 'native-result', type: 'content' }
  : { file: path.join(root, 'native.txt'), type: 'file' };

export async function createLegacySearchModule() {
  return Object.freeze({
    product: 'fake-native-search',
    tools: Object.freeze([
      'terminal_start_search',
      'terminal_get_more_search_results',
      'terminal_stop_search'
    ]),
    async call(name, args = {}) {
      log('call:' + name);
      if (name === 'terminal_start_search') {
        if (args.pattern === 'slow') await wait(2600);
        if (process.env.FAKE_NATIVE_SEARCH_INVALID_ID === '1') return { sessionId: 'invalid-search-id', status: 'RUNNING', isComplete: false, isError: false, searchType: args.searchType ?? 'files', pattern: args.pattern, path: args.path ?? '.', runtime: 1, totalResults: 0, results: [] };
        const sessionId = 'search_pbtn_fake' + next++;
        const searchType = args.searchType ?? 'files';
        const result = resultFor(searchType, args.path ?? '.', args.pattern);
        sessions.set(sessionId, { status: 'RUNNING', searchType, pattern: args.pattern, path: args.path ?? '.', results: [result] });
        return {
          sessionId,
          status: 'RUNNING',
          isComplete: false,
          isError: false,
          searchType,
          pattern: args.pattern,
          path: args.path ?? '.',
          runtime: 1,
          totalResults: 1,
          results: [result]
        };
      }
      const id = args.sessionId;
      if (!sessions.has(id)) throw new Error('unknown native search');
      const session = sessions.get(id);
      if (name === 'terminal_get_more_search_results') {
        return {
          sessionId: id,
          status: session.status,
          isComplete: session.status !== 'RUNNING',
          isError: false,
          runtime: 10,
          offset: args.offset ?? 0,
          returnedCount: session.results.length,
          totalResults: session.results.length,
          totalMatches: session.results.length,
          hasMoreResults: false,
          wasIncomplete: false,
          error: null,
          results: session.results
        };
      }
      if (name === 'terminal_stop_search') {
        session.status = 'STOPPED';
        return { sessionId: id, status: 'STOPPED', resultCount: session.results.length };
      }
      throw new Error('unsupported native search tool');
    },
    owns(id) { return sessions.has(id); },
    running() { return new Set([...sessions].filter(([, s]) => s.status === 'RUNNING').map(([id]) => id)); },
    sessions() { return new Set(sessions.keys()); },
    cleanup(id) {
      log('cleanup:' + id);
      const owned = sessions.delete(id);
      return { owned, stopped: owned };
    },
    async shutdown() {
      log('shutdown');
      sessions.clear();
      return { remaining: [] };
    }
  });
}
