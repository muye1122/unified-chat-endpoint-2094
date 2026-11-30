import { createApp } from './mock-server/index.js';

const port = Number(process.env.PORT || 8787);
const app = createApp();

app.listen(port, '127.0.0.1', () => {
  console.log(`Gateway listening on http://127.0.0.1:${port}`);
  console.log('Chat route: POST /api/gw/v1/chat/completions');
});
