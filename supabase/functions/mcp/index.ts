// Supabase Edge Function `mcp`: exposes Painel's 50+ tools to external AI agents
// (Meta Muse / Pipa, Claude, Cursor, etc.) via:
// 1. Model Context Protocol (MCP Streamable HTTP — JSON-RPC 2.0 at POST /functions/v1/mcp)
// 2. Clean REST + OpenAPI 3.1 endpoints (/openapi.json, /tools, /call) for Custom API Connectors.
//
// Authenticated exclusively via revocable SHA-256 hashed keys (`pnl_mcp_...`) stored in
// `public.mcp_api_keys` — never exposing the Supabase service_role key.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { normalizePersona } from '../assistant/lib.ts';
import { runTool, scoped, snapshot } from '../assistant/tools.ts';
import {
  MCP_PROTOCOL_VERSION, buildMcpTools, buildOpenApiSpec, extractMcpToken,
  handleJsonRpc, localNow, sha256Hex, type JsonRpcRequest, type McpRuntimeContext,
} from './lib.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-mcp-key, x-api-key, x-client-info, apikey, content-type, mcp-session-id, mcp-protocol-version',
  'Access-Control-Expose-Headers': 'mcp-session-id, mcp-protocol-version',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  const json = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...CORS, 'Content-Type': 'application/json', 'MCP-Protocol-Version': MCP_PROTOCOL_VERSION, ...extraHeaders },
    });

  const reqUrl = new URL(req.url);
  const subPath = reqUrl.pathname.replace(/^\/?(functions\/v1\/)?mcp\/?/, '/');
  const publicBaseUrl = `${Deno.env.get('SUPABASE_URL')}/functions/v1/mcp`;

  // Public OpenAPI spec discovery (no user data exposed, lets Custom Connectors inspect schema)
  if (req.method === 'GET' && (subPath === '/openapi.json' || reqUrl.searchParams.get('openapi') === '1')) {
    return json(buildOpenApiSpec(publicBaseUrl));
  }

  // Session termination in MCP Streamable HTTP
  if (req.method === 'DELETE') {
    return new Response(null, { status: 204, headers: CORS });
  }

  const rawToken = extractMcpToken(req.headers, req.url);
  if (!rawToken) {
    return json(
      {
        error: 'unauthorized',
        message: 'Envie sua chave do Painel no header Authorization: Bearer pnl_mcp_... (ou x-api-key).',
        openapi_url: `${publicBaseUrl}/openapi.json`,
      },
      401,
    );
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  });

  const hash = await sha256Hex(rawToken);
  const { data: keyRow } = await admin
    .from('mcp_api_keys')
    .select('id,user_id,revoked_at')
    .eq('key_hash', hash)
    .maybeSingle();

  if (!keyRow || keyRow.revoked_at) {
    return json({ error: 'unauthorized', message: 'Chave MCP inválida ou revogada.' }, 401);
  }

  const uid = keyRow.user_id as string;
  // Touch last_used_at asynchronously (non-blocking)
  void admin.from('mcp_api_keys').update({ last_used_at: new Date().toISOString() }).eq('id', keyRow.id);

  const { data: settings } = await scoped(admin, uid)
    .select('user_settings', 'timezone,display_name,display_currency,assistant_persona')
    .maybeSingle();
  const tz = (settings?.timezone as string | null) ?? 'Europe/Dublin';
  const now = localNow(tz);

  const ctx: McpRuntimeContext = {
    tz,
    now,
    getSnapshot: async () => {
      const snap = await snapshot(admin, uid, now, tz);
      return {
        name: settings?.display_name,
        displayCurrency: settings?.display_currency,
        persona: normalizePersona(settings?.assistant_persona),
        ...snap,
      };
    },
    execTool: (name, args) => runTool(admin, uid, name, args, now, tz),
  };

  // GET /tools or GET / (health + tool catalog for REST connectors; SSE keepalive if text/event-stream)
  if (req.method === 'GET') {
    const accept = req.headers.get('accept') ?? '';
    if (subPath === '/tools') {
      return json({ tools: buildMcpTools() });
    }
    if (accept.includes('text/event-stream')) {
      return new Response(': painel-mcp ready\n\n', {
        status: 200,
        headers: { ...CORS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
      });
    }
    return json({
      ok: true,
      server: 'painel-mcp',
      protocolVersion: MCP_PROTOCOL_VERSION,
      tools_count: buildMcpTools().length,
      openapi_url: `${publicBaseUrl}/openapi.json`,
    });
  }

  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const body = await req.json().catch(() => null);
  if (!body) {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400);
  }

  // REST convenience endpoint: POST /call { "tool": "...", "arguments": {...} }
  if (subPath === '/call' || (!Array.isArray(body) && typeof body === 'object' && !('jsonrpc' in body) && typeof body.tool === 'string')) {
    const rpc = await handleJsonRpc(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: body.tool, arguments: body.arguments ?? {} } },
      ctx,
    );
    return json(rpc?.result ?? rpc);
  }

  // JSON-RPC 2.0 batch or single request (MCP Streamable HTTP)
  if (Array.isArray(body)) {
    const responses = (await Promise.all(body.map((item) => handleJsonRpc(item as JsonRpcRequest, ctx))))
      .filter((r): r is NonNullable<typeof r> => r !== null);
    if (responses.length === 0) return new Response(null, { status: 202, headers: CORS });
    return json(responses);
  }

  const response = await handleJsonRpc(body as JsonRpcRequest, ctx);
  if (response === null) {
    return new Response(null, { status: 202, headers: CORS });
  }
  return json(response);
});
