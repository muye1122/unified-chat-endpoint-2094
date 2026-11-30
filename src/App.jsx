import { useCallback, useEffect, useState } from 'react';

const DEFAULT_FEATURES = [
  { code: 'kb-qa', allowed_models: ['mock-gpt-4o-mini', 'mock-gpt-4o'] },
  { code: 'crm-draft', allowed_models: ['mock-gpt-4o'] },
  { code: 'fallback-demo', allowed_models: ['mock-gpt-4o-mini', 'mock-gpt-4o'] },
  { code: 'quota-empty', allowed_models: ['mock-gpt-4o-mini'] },
  { code: 'upstream-error', allowed_models: ['mock-gpt-4o-mini'] },
  { code: 'timeout-sim', allowed_models: ['mock-gpt-4o-mini'] },
  { code: 'secure-feature', allowed_models: ['mock-gpt-4o-mini'] },
  { code: 'disabled-feature', allowed_models: ['mock-gpt-4o-mini'] },
];

function makeResponseFormat(type) {
  if (type === 'json_schema') {
    return {
      type,
      json_schema: {
        name: 'synthetic_schema',
        schema: {
          type: 'object',
          properties: { title: { type: 'string' }, confidence: { type: 'number' } },
        },
      },
    };
  }
  return { type };
}

const SCENARIOS = [
  { id: 'missing-header', label: 'Missing feature header' },
  { id: 'bad-token', label: 'Invalid credential' },
  { id: 'unknown-feature', label: 'Unknown feature' },
  { id: 'bad-parameter', label: 'Bad parameter' },
  { id: 'quota', label: 'Quota exhausted' },
  { id: 'upstream', label: 'Upstream error' },
  { id: 'timeout', label: 'Upstream timeout' },
  { id: 'fallback', label: 'Fallback route' },
  { id: 'masking', label: 'Entity masking' },
];

export default function App() {
  const [features, setFeatures] = useState(DEFAULT_FEATURES);
  const [featureCode, setFeatureCode] = useState('kb-qa');
  const [model, setModel] = useState('mock-gpt-4o-mini');
  const [prompt, setPrompt] = useState('Summarize the synthetic onboarding note.');
  const [format, setFormat] = useState('text');
  const [stream, setStream] = useState(false);
  const [result, setResult] = useState(null);
  const [apiError, setApiError] = useState(null);
  const [streamText, setStreamText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/gw/v1/features')
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (data?.features?.length) setFeatures(data.features);
      })
      .catch(() => {});
  }, []);

  const selected = features.find((item) => item.code === featureCode) || features[0];
  const models = selected?.allowed_models || [];

  const send = useCallback(
    async (overrides = {}) => {
      setBusy(true);
      setResult(null);
      setApiError(null);
      setStreamText('');
      const code = overrides.featureCode ?? featureCode;
      const chosenModel = overrides.model ?? model;
      const useStream = overrides.stream ?? stream;
      const headers = { 'Content-Type': 'application/json' };
      if (!overrides.omitFeatureHeader) headers['X-Feature-Code'] = code;
      if (overrides.badToken) headers.Authorization = 'Bearer invalid-token';
      const payload = {
        model: chosenModel,
        messages: [{ role: 'user', content: overrides.prompt ?? prompt }],
        temperature: overrides.temperature ?? 0.2,
        top_p: 1,
        max_tokens: 128,
        response_format: overrides.response_format ?? makeResponseFormat(overrides.format ?? format),
        stream: useStream,
      };
      try {
        const response = await fetch('/api/gw/v1/chat/completions', {
          method: 'POST',
          headers,
          body: JSON.stringify(payload),
        });
        if (useStream && response.ok) {
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let text = '';
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const frames = buffer.split('\n\n');
            buffer = frames.pop();
            for (const frame of frames) {
              const line = frame.split('\n').find((item) => item.startsWith('data: '));
              if (!line) continue;
              const data = line.slice(6);
              if (data === '[DONE]') continue;
              const chunk = JSON.parse(data);
              if (chunk.x_gw) setResult(chunk);
              const delta = chunk.choices?.[0]?.delta?.content;
              if (delta) text += delta;
            }
          }
          setStreamText(text);
        } else {
          const data = await response.json();
          if (response.ok) setResult(data);
          else setApiError({ status: response.status, ...data.error });
        }
      } catch (error) {
        setApiError({ status: 0, code: 'network_error', message: String(error), request_id: 'unavailable' });
      } finally {
        setBusy(false);
      }
    },
    [featureCode, model, prompt, format, stream],
  );

  const runScenario = (id) => {
    const base = { stream: false };
    const scenarioMap = {
      'missing-header': { omitFeatureHeader: true },
      'bad-token': { badToken: true },
      'unknown-feature': { featureCode: 'not-registered' },
      'bad-parameter': { temperature: 9 },
      quota: { featureCode: 'quota-empty', model: 'mock-gpt-4o-mini' },
      upstream: { featureCode: 'upstream-error', model: 'mock-gpt-4o-mini' },
      timeout: { featureCode: 'timeout-sim', model: 'mock-gpt-4o-mini' },
      fallback: { featureCode: 'fallback-demo', model: 'mock-gpt-4o-mini' },
      masking: { prompt: 'Contact ops@example.test or 13800138000 about onboarding.' },
    };
    send({ ...base, ...scenarioMap[id] });
  };

  return (
    <main className="shell">
      <header className="hero">
        <h1 data-testid="page-title">Unified Chat Endpoint</h1>
        <p>OpenAI-compatible chat completions gateway with synthetic providers and in-memory routing.</p>
        <p className="source">Data source: fictional data and synthetic examples only.</p>
      </header>

      <section className="panel">
        <label htmlFor="feature">Feature code</label>
        <select id="feature" data-testid="feature-select" value={featureCode} onChange={(event) => {
          const next = event.target.value;
          setFeatureCode(next);
          const nextFeature = features.find((item) => item.code === next);
          setModel(nextFeature?.allowed_models?.[0] || 'mock-gpt-4o-mini');
        }}>
          {features.map((item) => <option key={item.code} value={item.code}>{item.code}</option>)}
        </select>

        <label htmlFor="model">Model</label>
        <select id="model" data-testid="model-select" value={model} onChange={(event) => setModel(event.target.value)}>
          {models.map((item) => <option key={item} value={item}>{item}</option>)}
        </select>

        <label htmlFor="prompt">Prompt</label>
        <textarea id="prompt" data-testid="prompt-input" rows="4" value={prompt} onChange={(event) => setPrompt(event.target.value)} />

        <label htmlFor="format">Response format</label>
        <select id="format" data-testid="format-select" value={format} onChange={(event) => setFormat(event.target.value)}>
          <option value="text">text</option>
          <option value="json_object">json_object</option>
          <option value="json_schema">json_schema</option>
        </select>

        <label className="check"><input type="checkbox" data-testid="stream-toggle" checked={stream} onChange={(event) => setStream(event.target.checked)} /> Stream response</label>
        <button type="button" data-testid="send-button" onClick={() => send()} disabled={busy}>Send request</button>
      </section>

      <section className="panel">
        <h2>Error and routing scenarios</h2>
        <div className="scenarios">
          {SCENARIOS.map((item) => (
            <button key={item.id} type="button" data-testid={`scenario-${item.id}`} onClick={() => runScenario(item.id)} disabled={busy}>
              {item.label}
            </button>
          ))}
        </div>
      </section>

      <section className="panel" data-testid="output-panel">
        <h2>Response</h2>
        {apiError && (
          <div className="error" data-testid="error-box">
            <div>HTTP <span data-testid="error-status">{apiError.status}</span></div>
            <div>code: <span data-testid="error-code">{apiError.code}</span></div>
            <div>request_id: <span data-testid="error-request-id">{apiError.request_id}</span></div>
          </div>
        )}
        {result && (
          <div>
            <p>content: <span data-testid="answer">{result.choices?.[0]?.message?.content || streamText}</span></p>
            <p>provider: <span data-testid="x-gw-provider">{result.x_gw?.provider}</span></p>
            <p>model: <span data-testid="x-gw-model">{result.x_gw?.model}</span></p>
            <p>attempts: <span data-testid="x-gw-attempts">{result.x_gw?.attempts}</span></p>
            <p>fallback_used: <span data-testid="x-gw-fallback">{String(result.x_gw?.fallback_used)}</span></p>
            <p>masked_entity_count: <span data-testid="x-gw-masked">{result.x_gw?.masked_entity_count}</span></p>
          </div>
        )}
        {!result && !apiError && <p className="muted">Send a request to see the structured result.</p>}
      </section>
    </main>
  );
}
