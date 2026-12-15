import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function probe(baseURL: string, apiKey: string, model: string, body: Record<string, unknown>) {
  try {
    const res = await fetch(`${baseURL.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, ...body }),
    });
    const text = await res.text();
    return { status: res.status, body: text.slice(0, 600) };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export async function GET() {
  const baseURL = (process.env.FALLBACK_BASE_URL || '').trim();
  const apiKey = (process.env.FALLBACK_API_KEY || '').trim();
  const model = (process.env.FALLBACK_MODEL || '').trim();
  const simple = await probe(baseURL, apiKey, model, {
    messages: [{ role: 'user', content: 'Say hi in one word.' }],
    max_tokens: 10,
  });
  const withTools = await probe(baseURL, apiKey, model, {
    messages: [{ role: 'user', content: 'Say hi in one word.' }],
    tools: [
      {
        type: 'function',
        function: { name: 'list_doctors', description: 'List doctors.', parameters: { type: 'object', properties: {} } },
      },
    ],
    tool_choice: 'auto',
  });
  return NextResponse.json({
    baseURLTail: baseURL.slice(-30),
    model,
    keyLen: apiKey.length,
    keyHasSpaces: /\s/.test(apiKey),
    keyPrefix: apiKey.slice(0, 4),
    simple,
    withTools,
  });
}
