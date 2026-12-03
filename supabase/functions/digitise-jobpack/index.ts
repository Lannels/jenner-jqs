import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';

const ANTHROPIC_API_KEY = Deno.env.get('ANTHROPIC_API_KEY') ?? '';

// Models to try, in order. If Anthropic retires one, the next is used automatically.
// Can be overridden without redeploying by setting the ANTHROPIC_MODELS secret (comma-separated).
const MODELS = (Deno.env.get('ANTHROPIC_MODELS') ?? 'claude-sonnet-5-5,claude-opus-5-5,claude-haiku-5-5')
  .split(',').map((m) => m.trim()).filter(Boolean);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  try {
    if (!ANTHROPIC_API_KEY) return json({ error: 'ANTHROPIC_API_KEY secret not set' }, 500);

    const { prompt, mime, b64 } = await req.json();

    const isPdf = mime === 'application/pdf';
    const contentBlock = isPdf
      ? { type: 'document', source: { type: 'base64', media_type: mime, data: b64 } }
      : { type: 'image', source: { type: 'base64', media_type: mime, data: b64 } };

    let lastError = 'Anthropic error';
    let lastStatus = 500;
    for (const model of MODELS) {
      const anthropicResp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'anthropic-version': '2023-06-01',
          'x-api-key': ANTHROPIC_API_KEY,
        },
        body: JSON.stringify({
          model,
          max_tokens: 4096,
          messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, contentBlock] }],
        }),
      });

      const data = await anthropicResp.json();

      if (anthropicResp.ok) {
        const text = data.content?.find((c: { type: string }) => c.type === 'text')?.text ?? '{}';
        return json({ text, model });
      }

      lastError = data.error?.message || 'Anthropic error';
      lastStatus = anthropicResp.status;
      // Only move on to the next model if this one is unavailable (retired or not found)
      if (anthropicResp.status !== 404 && data.error?.type !== 'not_found_error') break;
    }

    return json({ error: lastError }, lastStatus);
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
