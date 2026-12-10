// The Messages API client: a forced tool call that the model rejects (400 about tool_choice) is retried once with
// tool_choice auto, so the proof check and the improvement review keep working. No network: fetch is stubbed.
import assert from 'node:assert/strict';
import { claude } from '../src/claude.js';

const kv = new Map();
const env = {
  ANTHROPIC_API_KEY: 'test',
  DB: { prepare: (sql) => ({ bind: (...a) => ({
    first: async () => (kv.has(a[0]) ? { v: kv.get(a[0]) } : null),
    run: async () => { kv.set(a[0], a[1]); },
  }) }) },
};

const sent = [];
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  sent.push(body);
  if (body.tool_choice?.type === 'tool') {
    return new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'tool_choice: type "tool" is not supported here' } }), { status: 400 });
  }
  return new Response(JSON.stringify({
    content: [{ type: 'tool_use', name: 'submit_check', input: { ok: true, blocking_issues: [], minor_issues: [] } }],
    stop_reason: 'tool_use', usage: { input_tokens: 10, output_tokens: 5 },
  }), { status: 200 });
};

const tool = { name: 'submit_check', description: 'x', input_schema: { type: 'object', properties: {} } };
const { data } = await claude(env, { messages: [{ role: 'user', content: 'hi' }], tools: [tool], toolChoice: { type: 'tool', name: 'submit_check' } });
assert.equal(sent.length, 2, 'one retry');
assert.equal(sent[1].tool_choice.type, 'auto');
assert.equal(data.content[0].input.ok, true);

// Any other 400 is still an error (no retry loop).
sent.length = 0;
globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{"error":{"message":"bad"}}', { status: 400 }); };
await assert.rejects(() => claude(env, { messages: [{ role: 'user', content: 'hi' }], tools: [tool], toolChoice: { type: 'tool', name: 'submit_check' } }), /Claude API error: 400/);
assert.equal(sent.length, 1);
console.log('claude client tests passed');
