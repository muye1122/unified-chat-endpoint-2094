import { expect, test } from '@playwright/test';

test('demo UI sends a chat request and renders gateway metadata', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('page-title')).toHaveText('Unified Chat Endpoint');
  await page.getByTestId('feature-select').selectOption('kb-qa');
  await page.getByTestId('model-select').selectOption('mock-gpt-4o-mini');
  await page.getByTestId('prompt-input').fill('Summarize the synthetic onboarding note.');
  await page.getByTestId('send-button').click();

  await expect(page.getByTestId('answer')).toContainText('Synthetic answer for:');
  await expect(page.getByTestId('x-gw-provider')).toHaveText('mock-openai');
  await expect(page.getByTestId('x-gw-model')).toHaveText('mock-gpt-4o-mini');
  await expect(page.getByTestId('x-gw-attempts')).toHaveText('1');
  await expect(page.getByTestId('error-box')).toHaveCount(0);
});

test('demo UI renders the six mapped error envelopes', async ({ page }) => {
  await page.goto('/');
  const cases = [
    ['bad-token', '401', 'unauthenticated'],
    ['unknown-feature', '403', 'feature_forbidden'],
    ['bad-parameter', '400', 'invalid_request'],
    ['quota', '429', 'quota_exhausted'],
    ['upstream', '502', 'upstream_error'],
    ['timeout', '504', 'upstream_timeout'],
  ];
  for (const [scenario, status, code] of cases) {
    await page.getByTestId(`scenario-${scenario}`).click();
    await expect(page.getByTestId('error-status')).toHaveText(status);
    await expect(page.getByTestId('error-code')).toHaveText(code);
    await expect(page.getByTestId('error-request-id')).toContainText('-');
  }
});

test('demo UI shows fallback attempts and entity masking count', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('scenario-fallback').click();
  await expect(page.getByTestId('x-gw-attempts')).toHaveText('2');
  await expect(page.getByTestId('x-gw-fallback')).toHaveText('true');
  await expect(page.getByTestId('x-gw-provider')).toHaveText('mock-azure');

  await page.getByTestId('scenario-masking').click();
  await expect(page.getByTestId('x-gw-masked')).toHaveText('2');
});

test('demo UI handles streamed responses', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('stream-toggle').check();
  await page.getByTestId('send-button').click();
  await expect(page.getByTestId('answer')).toContainText('Synthetic answer for:');
  await expect(page.getByTestId('x-gw-provider')).toHaveText('mock-openai');
});

test('missing feature header is rejected with request_id via raw API request', async ({ request }) => {
  const response = await request.post('http://127.0.0.1:8787/api/gw/v1/chat/completions', {
    data: {
      model: 'mock-gpt-4o-mini',
      messages: [{ role: 'user', content: 'Synthetic prompt.' }],
    },
  });
  expect(response.status()).toBe(400);
  const body = await response.json();
  expect(body.error.code).toBe('invalid_request');
  expect(body.error.request_id).toMatch(/^[0-9a-f-]{36}$/i);
});
