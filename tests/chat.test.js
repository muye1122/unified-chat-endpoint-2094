import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createApp } from '../mock-server/index.js';

const execFileAsync = promisify(execFile);

const app = createApp();
const server = app.listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;

after(() => new Promise((resolve) => server.close(resolve)));

const goodBody = {
  model: 'mock-gpt-4o-mini',
  messages: [{ role: 'user', content: 'Summarize the synthetic onboarding note.' }],
  temperature: 0.2,
  top_p: 1,
  max_tokens: 64,
  response_format: { type: 'text' },
};

async function call(body = goodBody, headers = { 'X-Feature-Code': 'kb-qa' }) {
  const response = await fetch(`${base}/api/gw/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { response, json: await response.json() };
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

test('AC1: non-streaming call through the openai Python package base_url', async () => {
  const script = [
    'import openai',
    `client = openai.OpenAI(base_url=${JSON.stringify(`${base}/v1`)}, api_key='synthetic-key', default_headers={'X-Feature-Code': 'kb-qa'}, max_retries=0)`,
    'response = client.chat.completions.create(',
    "    model='mock-gpt-4o-mini',",
    "    messages=[{'role': 'user', 'content': 'Summarize the synthetic onboarding note.'}],",
    '    max_tokens=64,',
    ')',
    'print(response.choices[0].message.content)',
  ].join('\n');
  const { stdout } = await execFileAsync('python', ['-c', script], { encoding: 'utf8' });
  assert.match(stdout, /Synthetic answer for: Summarize the synthetic onboarding note\./);
});

test('AC2: parameter error maps to 400 invalid_request', async () => {
  const { response, json } = await call({ ...goodBody, temperature: 9 });
  assert.equal(response.status, 400);
  assert.equal(json.error.code, 'invalid_request');
  assert.match(json.error.request_id, uuidPattern);
});

test('AC2: unauthenticated maps to 401 unauthenticated', async () => {
  const { response, json } = await call(goodBody, {
    'X-Feature-Code': 'kb-qa',
    Authorization: 'Bearer invalid-token',
  });
  assert.equal(response.status, 401);
  assert.equal(json.error.code, 'unauthenticated');
});

test('AC2: unregistered feature maps to 403 feature_forbidden', async () => {
  const { response, json } = await call(goodBody, { 'X-Feature-Code': 'not-registered' });
  assert.equal(response.status, 403);
  assert.equal(json.error.code, 'feature_forbidden');
});

test('AC2: exhausted quota maps to 429 quota_exhausted', async () => {
  const { response, json } = await call(goodBody, { 'X-Feature-Code': 'quota-empty' });
  assert.equal(response.status, 429);
  assert.equal(json.error.code, 'quota_exhausted');
});

test('AC2: upstream failure maps to 502 upstream_error', async () => {
  const { response, json } = await call(goodBody, { 'X-Feature-Code': 'upstream-error' });
  assert.equal(response.status, 502);
  assert.equal(json.error.code, 'upstream_error');
});

test('AC2: upstream timeout maps to 504 upstream_timeout', async () => {
  const { response, json } = await call(goodBody, { 'X-Feature-Code': 'timeout-sim' });
  assert.equal(response.status, 504);
  assert.equal(json.error.code, 'upstream_timeout');
});

test('AC3: missing X-Feature-Code returns 400 with request_id', async () => {
  const { response, json } = await call(goodBody, {});
  assert.equal(response.status, 400);
  assert.equal(json.error.code, 'invalid_request');
  assert.match(json.error.request_id, uuidPattern);
  assert.match(response.headers.get('x-request-id'), uuidPattern);
});

test('AC3: supplied X-Request-Id is echoed in the error body', async () => {
  const requestId = '11111111-2222-4333-8444-555555555555';
  const { json } = await call(goodBody, { 'X-Request-Id': requestId });
  assert.equal(json.error.request_id, requestId);
});

test('AC4: x_gw.provider, x_gw.model and x_gw.attempts are present', async () => {
  const { response, json } = await call();
  assert.equal(response.status, 200);
  assert.equal(typeof json.x_gw.provider, 'string');
  assert.equal(typeof json.x_gw.model, 'string');
  assert.equal(json.x_gw.attempts, 1);
  assert.equal(json.id.startsWith('chatcmpl-'), true);
  assert.equal(json.choices[0].finish_reason, 'stop');
  assert.equal(typeof json.usage.total_tokens, 'number');
});

test('AC4: fallback route reports two attempts and masked entities', async () => {
  const body = {
    ...goodBody,
    messages: [{ role: 'user', content: 'Contact ops@example.test or 13800138000 about onboarding.' }],
  };
  const { response, json } = await call(body, { 'X-Feature-Code': 'fallback-demo' });
  assert.equal(response.status, 200);
  assert.equal(json.x_gw.attempts, 2);
  assert.equal(json.x_gw.fallback_used, true);
  assert.equal(json.x_gw.provider, 'mock-azure');
  assert.equal(json.x_gw.model, 'mock-gpt-4o');
  assert.equal(json.x_gw.masked_entity_count, 2);
});

test('response_format json_object and json_schema yield valid JSON content', async () => {
  const objectResult = await call({ ...goodBody, response_format: { type: 'json_object' } });
  assert.equal(objectResult.response.status, 200);
  assert.equal(typeof JSON.parse(objectResult.json.choices[0].message.content).answer, 'string');

  const schemaResult = await call({
    ...goodBody,
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'synthetic_schema',
        schema: { type: 'object', properties: { title: { type: 'string' }, confidence: { type: 'number' } } },
      },
    },
  });
  assert.equal(schemaResult.response.status, 200);
  assert.equal(JSON.parse(schemaResult.json.choices[0].message.content).title, 'Synthetic onboarding note');
});

test('stream returns SSE frames with x_gw in the final chunk', async () => {
  const response = await fetch(`${base}/api/gw/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Feature-Code': 'kb-qa' },
    body: JSON.stringify({ ...goodBody, stream: true }),
  });
  assert.equal(response.status, 200);
  const text = await response.text();
  assert.match(text, /^data: /);
  assert.match(text, /"x_gw"/);
  assert.match(text, /data: \[DONE\]/);
});
