import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';

let server;
let translateEventContent;
let baseUrl;

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      const payload = JSON.parse(body);
      res.setHeader('Content-Type', 'application/json');
      if (payload.q === 'fail') {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: 'provider failure' }));
        return;
      }
      res.end(JSON.stringify({ translatedText: payload.target === 'ko' ? '안녕하세요' : 'Hello' }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}/translate`;
  process.env.TRANSLATION_URL = baseUrl;
  ({ translateEventContent } = await import('../src/services/translationService.js'));
});

after(async () => {
  delete process.env.TRANSLATION_URL;
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('translation provider converts supported target content', async () => {
  assert.equal(await translateEventContent('안녕', 'en'), 'Hello');
  assert.equal(await translateEventContent('Hello', 'ko'), '안녕하세요');
});

test('translation provider failure is surfaced without a fallback mutation', async () => {
  await assert.rejects(
    () => translateEventContent('fail', 'en'),
    (error) => error.status === 502 && error.code === 'TRANSLATION_FAILED',
  );
});
