# Unified Chat Completions Gateway

An OpenAI-compatible chat completions entry point built with Node.js 22, Express, an in-memory routing layer, synthetic provider adapters, a React 18 + Vite 6 demo, and Playwright browser tests on Microsoft Edge.

All data in this repository is **fictional data and synthetic examples**. No real personal or enterprise information is used, and no client name appears in deliverables.

## Run

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install
npm start
```

Gateway: `http://127.0.0.1:8787`
Chat route: `POST /api/gw/v1/chat/completions` (also served at `POST /v1/chat/completions` for SDK base URLs)

Demo UI:

```bash
npm run dev
```

Open `http://127.0.0.1:5173`. Vite proxies `/api` to the gateway.

## Verify

```bash
npm run build
npm test
npm run test:e2e
```

- `npm run build` compiles the React demo with Vite 6.
- `npm test` runs the Node test runner against an in-process gateway on an ephemeral port. It includes a real `openai` Python package call with `base_url` pointing at the gateway. The Python library is a test dependency installed with `python -m pip install -i https://pypi.org/simple openai` (no project runtime depends on Python).
- `npm run test:e2e` runs Playwright with `channel: 'msedge'` and headless mode. It starts both servers automatically and does not download a browser binary.

## API

Required headers:

| Header | Rule |
| --- | --- |
| `X-Feature-Code` | Required. Selects the routing rule. Missing value returns 400. |
| `X-Request-Id` | Optional UUID; one is generated when absent and echoed in the `X-Request-Id` response header. |
| `Authorization` | Optional `Bearer <token>`; `Bearer invalid-token` is rejected and protected features require a token. |

Request body fields: `messages`, `temperature`, `top_p`, `max_tokens`, `stream`, `response_format` (`text`, `json_object`, `json_schema`). A `model` value must be present in the selected feature's `allowedModels`, otherwise the gateway returns 400.

Non-streaming response:

```json
{
  "id": "chatcmpl-...",
  "object": "chat.completion",
  "created": 1730000000,
  "model": "mock-gpt-4o-mini",
  "choices": [{ "index": 0, "message": { "role": "assistant", "content": "Synthetic answer for: ..." }, "finish_reason": "stop" }],
  "usage": { "prompt_tokens": 12, "completion_tokens": 9, "total_tokens": 21 },
  "x_gw": {
    "provider": "mock-openai",
    "model": "mock-gpt-4o-mini",
    "attempts": 1,
    "fallback_used": false,
    "masked_entity_count": 0
  }
}
```

`stream: true` returns Server-Sent Events with `chat.completion.chunk` frames; the final frame carries `usage` and `x_gw`, followed by `data: [DONE]`.

Error envelope (all failures):

```json
{ "error": { "code": "invalid_request", "message": "...", "request_id": "..." } }
```

Error code mapping:

| HTTP | code | Trigger |
| --- | --- | --- |
| 400 | `invalid_request` | Parameter error, missing `X-Feature-Code`, or model outside feature routing |
| 401 | `unauthenticated` | Invalid credential or protected feature without credential |
| 403 | `feature_forbidden` | Feature not registered or disabled |
| 429 | `quota_exhausted` | Synthetic feature quota exhausted |
| 502 | `upstream_error` | Mock upstream adapter failure |
| 504 | `upstream_timeout` | Mock upstream adapter timeout |

The table is also exposed at `GET /api/gw/v1/error-codes`. Other read-only helpers: `GET /api/gw/v1/health`, `GET /api/gw/v1/models`, `GET /api/gw/v1/features`.

## Synthetic feature codes

| Feature | Purpose |
| --- | --- |
| `kb-qa` | Primary adapter with a usable fallback route |
| `crm-draft` | Single-adapter route for text generation |
| `fallback-demo` | Primary adapter unavailable; exercises `attempts: 2` and `fallback_used: true` |
| `quota-empty` | Zero quota; exercises 429 |
| `upstream-error` | Exercises 502 |
| `timeout-sim` | Exercises 504 |
| `secure-feature` | Requires a Bearer token; exercises 401 |
| `disabled-feature` | Disabled; exercises 403 |

Entity masking is demonstrated by sending an email address or an 11-digit phone number in a message: both are replaced in the adapter input and counted in `x_gw.masked_entity_count`.

## Integration points for production

The following modules are interface stubs by design and are the documented places where real services connect:

- `mock-server/chat.js` — `FEATURES` is the in-memory routing table; replace with the routing configuration service. `consumeQuota` is the in-memory quota counter; replace with the quota service. `maskEntities` is the masking stub; replace with the masking service. `callAdapter` contains synthetic providers; replace with real provider clients.
- `mock-server/index.js` — credential validation is a stub; replace with gateway authentication. The chat handler is the single entry point for request validation, routing, and error mapping.
- `src/App.jsx` — demo client only; no production dependency.

Configuration and secrets are read from environment variables when present (`PORT` for the gateway port). No third-party SDK that sends data to an overseas endpoint is used by the runtime.

## Acceptance coverage

| Acceptance item | Evidence |
| --- | --- |
| Non-streaming call with the `openai` Python package and `base_url`; read `choices[0].message.content` | `tests/chat.test.js` (Python client test) |
| Six error types with status and `error.code` assertions | `tests/chat.test.js` (six dedicated tests) and `tests/flow.spec.js` (UI error scenarios) |
| Missing `X-Feature-Code` returns 400 with `request_id` | `tests/chat.test.js` and `tests/flow.spec.js` |
| `x_gw.provider`, `x_gw.model`, `x_gw.attempts` present | `tests/chat.test.js` and `tests/flow.spec.js` |
