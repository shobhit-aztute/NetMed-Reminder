import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import Anthropic from '@anthropic-ai/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { createExtractor } from '../src/extract.js';
import { extraction } from './sample.js';

/** A stand-in for the Claude API, so these tests need no key and cost nothing. */
let server: Server;
const requests: any[] = [];
async function claudeThatReplies(...replies: { stop: string; text: string }[]) {
  requests.length = 0;
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      requests.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
      const reply = replies[Math.min(requests.length, replies.length) - 1]!;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          id: 'msg_1', type: 'message', role: 'assistant', model: 'm', stop_reason: reply.stop, stop_sequence: null,
          content: reply.text ? [{ type: 'text', text: reply.text }] : [], usage: { input_tokens: 1, output_tokens: 1 },
        }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return createExtractor(new Anthropic({ apiKey: 'test', baseURL, maxRetries: 0 }), 'claude-opus-5-6');
}
afterEach(() => void server.close());

const page = { data: Buffer.from('image bytes'), contentType: 'image/jpeg' as const };
const good = { stop: 'end_turn', text: JSON.stringify(extraction()) };

describe('createExtractor', () => {
  it('sends every page and returns the typed result', async () => {
    const extract = await claudeThatReplies(good);
    const result = await extract([page, { ...page, contentType: 'application/pdf' }], '2026-03-02', 'India');
    expect(result.medicines[0]!.name).toBe('Amoxicillin');
    const { body } = requests[0];
    expect(body.messages[0].content.map((c: any) => c.type)).toEqual(['image', 'document', 'text']);
    expect(body.messages[0].content[0].source).toEqual({ type: 'base64', media_type: 'image/jpeg', data: page.data.toString('base64') });
    expect(body.messages[0].content[2].text).toBe('Scanned on 2026-03-02. The patient is likely in India. Transcribe this prescription.');
    expect(body.output_config.format.type).toBe('json_schema');
  });

  it('sends a schema the API accepts', async () => {
    const extract = await claudeThatReplies(good);
    await extract([page], '2026-03-02', 'India');
    const schema = JSON.stringify(requests[0].body.output_config.format.schema);
    expect(schema).not.toMatch(/"(minimum|maximum|minLength|maxLength|pattern|nullable)"/);
    // The API limits how many fields can be a value or null.
    expect(schema.match(/"null"/g)!.length).toBeLessThanOrEqual(16);
  });

  it('tries again when the output misses the schema', async () => {
    const extract = await claudeThatReplies({ stop: 'schema_enforcement_failed', text: '{"is_pres' }, good);
    await expect(extract([page], '2026-03-02', 'India')).resolves.toMatchObject({ patient_name: 'Test Patient' });
    expect(requests).toHaveLength(2);
  });

  it('gives a clear error for a refusal, a cut-off reply and a photo of something else', async () => {
    await expect((await claudeThatReplies({ stop: 'refusal', text: '' }))([page], '2026-03-02', 'India')).rejects.toMatchObject({ code: 'unreadable' });
    server.close();
    await expect((await claudeThatReplies({ stop: 'max_tokens', text: '{"is_pres' }))([page], '2026-03-02', 'India')).rejects.toMatchObject({ code: 'unreadable' });
    server.close();
    const other = { stop: 'end_turn', text: JSON.stringify(extraction({ is_prescription: false })) };
    await expect((await claudeThatReplies(other))([page], '2026-03-02', 'India')).rejects.toMatchObject({ code: 'not_a_prescription' });
  });
});
