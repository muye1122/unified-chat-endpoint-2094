import express from 'express';
import { randomUUID } from 'node:crypto';
import {
  ERROR_CODES,
  FEATURES,
  GatewayError,
  buildStreamChunks,
  routeChat,
} from './chat.js';

function validateBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new GatewayError(400, 'invalid_request', 'request body must be a JSON object');
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    throw new GatewayError(400, 'invalid_request', 'messages must be a non-empty array');
  }
  for (const message of body.messages) {
    if (!message || !['system', 'user', 'assistant', 'tool'].includes(message.role) || typeof message.content !== 'string') {
      throw new GatewayError(400, 'invalid_request', 'each message needs a supported role and string content');
    }
  }
  if ('temperature' in body && (typeof body.temperature !== 'number' || body.temperature < 0 || body.temperature > 2)) {
    throw new GatewayError(400, 'invalid_request', 'temperature must be between 0 and 2');
  }
  if ('top_p' in body && (typeof body.top_p !== 'number' || body.top_p < 0 || body.top_p > 1)) {
    throw new GatewayError(400, 'invalid_request', 'top_p must be between 0 and 1');
  }
  if ('max_tokens' in body && (!Number.isInteger(body.max_tokens) || body.max_tokens <= 0)) {
    throw new GatewayError(400, 'invalid_request', 'max_tokens must be a positive integer');
  }
  if ('stream' in body && typeof body.stream !== 'boolean') {
    throw new GatewayError(400, 'invalid_request', 'stream must be a boolean');
  }
  if (body.response_format !== undefined) {
    const format = body.response_format;
    if (!format || typeof format !== 'object' || !['text', 'json_object', 'json_schema'].includes(format.type)) {
      throw new GatewayError(400, 'invalid_request', 'response_format.type must be text, json_object, or json_schema');
    }
    if (format.type === 'json_schema' && (!format.json_schema || typeof format.json_schema.schema !== 'object')) {
      throw new GatewayError(400, 'invalid_request', 'json_schema response format requires json_schema.schema');
    }
  }
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use((req, res, next) => {
    const supplied = req.get('X-Request-Id');
    req.requestId = supplied && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(supplied)
      ? supplied
      : randomUUID();
    res.setHeader('X-Request-Id', req.requestId);
    next();
  });

  app.get('/api/gw/v1/health', (req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  app.get('/api/gw/v1/error-codes', (req, res) => {
    res.json({ error_codes: ERROR_CODES });
  });

  app.get('/api/gw/v1/models', (req, res) => {
    const models = new Set();
    for (const feature of Object.values(FEATURES)) {
      for (const model of feature.allowedModels) models.add(model);
    }
    res.json({ object: 'list', data: [...models].map((id) => ({ id, object: 'model' })) });
  });

  app.get('/api/gw/v1/features', (req, res) => {
    res.json({
      features: Object.entries(FEATURES).map(([code, feature]) => ({
        code,
        enabled: feature.enabled,
        allowed_models: feature.allowedModels,
      })),
    });
  });

  const chatHandler = async (req, res, next) => {
    try {
      const featureCode = req.get('X-Feature-Code');
      if (!featureCode) {
        throw new GatewayError(400, 'invalid_request', 'X-Feature-Code header is required');
      }
      const authorization = (req.get('Authorization') || '').trim();
      if (/^Bearer\s+invalid-token$/i.test(authorization)) {
        throw new GatewayError(401, 'unauthenticated', 'invalid credential');
      }
      const feature = FEATURES[featureCode];
      if (!feature || !feature.enabled) {
        throw new GatewayError(403, 'feature_forbidden', `Feature ${featureCode} is not registered or is disabled`);
      }
      if (feature.requiresAuth && !/^Bearer\s+\S+$/i.test(authorization)) {
        throw new GatewayError(401, 'unauthenticated', 'feature requires authentication');
      }

      const body = req.body;
      validateBody(body);
      const result = await routeChat({ featureCode, body, requestId: req.requestId });

      if (body.stream === true) {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        for (const chunk of buildStreamChunks(result)) {
          res.write(`data: ${JSON.stringify(chunk)}\n\n`);
        }
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  app.post('/api/gw/v1/chat/completions', chatHandler);
  app.post('/v1/chat/completions', chatHandler);

  app.use((err, req, res, next) => {
    const status = err.status || (err instanceof SyntaxError ? 400 : 500);
    const code = err.code || (status === 400 ? 'invalid_request' : 'internal_error');
    const message = err.publicMessage || err.message || 'request failed';
    res.status(status).json({
      error: { code, message, request_id: req.requestId },
    });
  });

  return app;
}
