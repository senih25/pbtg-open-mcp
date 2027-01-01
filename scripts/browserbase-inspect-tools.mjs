import { BrowserbaseSessions, browserbaseConfig } from '../dist/browserbase-provider.js';

const config = browserbaseConfig();
if (!config) {
  console.error('Browserbase is not configured. Set PBT_BROWSERBASE_API_KEY_FILE to the protected key file.');
  process.exitCode = 2;
} else {
  const sessions = new BrowserbaseSessions(config);
  try {
    const tools = await sessions.listTools('browserbase-schema-inspection');
    for (const tool of tools) {
      console.log(JSON.stringify({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema
      }));
    }
    console.log(`Browserbase MCP authenticated; ${tools.length} allowlisted tools discovered.`);
  } finally {
    await sessions.close('browserbase-schema-inspection');
  }
}
