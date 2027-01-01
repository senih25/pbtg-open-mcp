import { readFileSync, existsSync } from 'node:fs';
for (const f of ['LICENSE','NOTICE','notices/CHROME-DEVTOOLS-MCP-LICENSE.txt','notices/DESKTOP-COMMANDER-LICENSE.txt','docs/LICENSING.md']) if (!existsSync(f)) throw new Error(`Missing license artifact: ${f}`);
const notice=readFileSync('NOTICE','utf8'); if (!notice.includes('Apache') || !notice.includes('MIT') || !notice.includes('Chrome DevTools') || !notice.includes('Desktop Commander')) throw new Error('NOTICE is incomplete');
console.log('license artifacts: OK');
