// Pure MCP (Model Context Protocol — Streamable HTTP / JSON-RPC 2.0) + REST bridge
// over Painel's autonomous tool suite. No Deno/network imports so Vitest tests it directly.
import { TOOLS, WRITES, checkArgs, localNow, systemPrompt, type LocalNow, type Snapshot } from '../assistant/lib.ts';

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
  };
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const DESTRUCTIVE = new Set(['excluir_compromisso', 'excluir_tarefa', 'excluir_lembrete', 'esquecer_memoria', 'mesclar_notas']);

/** Converts Painel's OpenAI-style TOOLS list + synthetic `resumo_hoje` into MCP tools/list definitions. */
export function buildMcpTools(): McpToolDef[] {
  const resumoTool: McpToolDef = {
    name: 'resumo_hoje',
    description: 'Retorna o panorama completo de hoje no Painel (tarefas, atrasadas, hábitos, metas, compromissos, projetos, contas, diário operacional, memórias e personalidade ativa). Chame esta ferramenta primeiro para ter contexto geral.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    annotations: { readOnlyHint: true, destructiveHint: false },
  };
  const mapped: McpToolDef[] = TOOLS.map((t) => ({
    name: t.function.name,
    description: t.function.description,
    inputSchema: t.function.parameters as Record<string, unknown>,
    annotations: {
      readOnlyHint: !WRITES.has(t.function.name),
      destructiveHint: DESTRUCTIVE.has(t.function.name),
    },
  }));
  return [resumoTool, ...mapped];
}

/** Extracts a bearer/header/query MCP token (`pnl_mcp_...`) from an incoming HTTP request. */
export function extractMcpToken(headers: Headers, urlStr: string): string | null {
  const auth = headers.get('authorization') ?? headers.get('Authorization') ?? '';
  if (/^Bearer\s+/i.test(auth)) {
    const tok = auth.replace(/^Bearer\s+/i, '').trim();
    if (tok.startsWith('pnl_mcp_')) return tok;
  }
  const custom = (headers.get('x-mcp-key') ?? headers.get('x-api-key') ?? '').trim();
  if (custom.startsWith('pnl_mcp_')) return custom;
  try {
    const u = new URL(urlStr);
    const q = (u.searchParams.get('key') ?? u.searchParams.get('api_key') ?? '').trim();
    if (q.startsWith('pnl_mcp_')) return q;
  } catch { /* ignore invalid URL */ }
  return null;
}

/** Hex SHA-256 digest of a UTF-8 string using standard Web Crypto. */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface McpRuntimeContext {
  tz: string;
  now: LocalNow;
  getSnapshot: () => Promise<Snapshot>;
  execTool: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

/** Handles a single JSON-RPC 2.0 message according to the MCP specification. Returns null for notifications. */
export async function handleJsonRpc(msg: JsonRpcRequest, ctx: McpRuntimeContext): Promise<JsonRpcResponse | null> {
  const id = msg.id ?? null;
  const method = msg.method ?? '';

  // Notifications have no `id` and expect no JSON-RPC response body.
  if (msg.id === undefined && method.startsWith('notifications/')) {
    return null;
  }

  if (!method) {
    return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request: missing method' } };
  }

  switch (method) {
    case 'initialize': {
      const requestedVersion = typeof msg.params?.protocolVersion === 'string'
        ? msg.params.protocolVersion
        : MCP_PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: {
            name: 'painel-mcp',
            version: '1.0.0',
          },
          instructions: 'Servidor oficial do Painel (sistema operacional pessoal: tarefas, hábitos, agenda, lembretes, finanças multimoeda EUR/BRL/USD, nutrição estilo Cronometer, treinos estilo Hevy, projetos, metas, notas, e-mails e base científica). Comece chamando `resumo_hoje` para carregar o contexto vivo do dia, contas e regras do usuário.',
        },
      };
    }

    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };

    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: buildMcpTools() } };

    case 'resources/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: [
            {
              uri: 'painel://context/today',
              name: 'Panorama Operacional de Hoje',
              description: 'Snapshot completo do dia, contas, metas, diário operacional, memórias e personalidade do Painel.',
              mimeType: 'text/plain',
            },
          ],
        },
      };

    case 'resources/read': {
      const uri = String(msg.params?.uri ?? '');
      if (uri !== 'painel://context/today') {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: `Recurso desconhecido: ${uri}` } };
      }
      const snap = await ctx.getSnapshot();
      const text = systemPrompt(ctx.now, ctx.tz, snap);
      return {
        jsonrpc: '2.0',
        id,
        result: { contents: [{ uri, mimeType: 'text/plain', text }] },
      };
    }

    case 'prompts/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          prompts: [
            {
              name: 'briefing_operacional',
              description: 'Carrega a personalidade oficial, memórias e o resumo completo do dia no Painel.',
            },
          ],
        },
      };

    case 'prompts/get': {
      const snap = await ctx.getSnapshot();
      const text = systemPrompt(ctx.now, ctx.tz, snap);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          description: 'Contexto e diretrizes operacionais do Painel',
          messages: [{ role: 'user', content: { type: 'text', text } }],
        },
      };
    }

    case 'tools/call': {
      const name = typeof msg.params?.name === 'string' ? msg.params.name.trim() : '';
      const rawArgs = (msg.params?.arguments && typeof msg.params.arguments === 'object')
        ? (msg.params.arguments as Record<string, unknown>)
        : {};
      if (!name) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Informe params.name da ferramenta' } };
      }
      if (name === 'resumo_hoje') {
        const snap = await ctx.getSnapshot();
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ data_local: ctx.now, fuso: ctx.tz, ...snap }, null, 2) }],
            isError: false,
          },
        };
      }
      const checked = checkArgs(name, rawArgs);
      if (!checked.ok) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ erro: checked.error }) }],
            isError: true,
          },
        };
      }
      const out = await ctx.execTool(name, checked.args);
      const isError = 'erro' in out;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
          isError,
        },
      };
    }

    default:
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }
}

/** OpenAPI 3.1 schema for agents like Meta Muse Custom Connectors that can also import REST specs. */
export function buildOpenApiSpec(baseUrl: string): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Painel Personal OS — Connector API & MCP Server',
      version: '1.0.0',
      description: 'API e Servidor MCP Streamable HTTP para operar tarefas, hábitos, agenda, finanças multimoeda, saúde/nutrição, treinos, projetos, notas e base científica do Painel.',
    },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: {
        BearerAuth: { type: 'http', scheme: 'bearer', description: 'Chave dedicada do Painel (pnl_mcp_...)' },
      },
    },
    security: [{ BearerAuth: [] }],
    paths: {
      '/': {
        post: {
          operationId: 'mcpJsonRpc',
          summary: 'Endpoint MCP (Model Context Protocol — Streamable HTTP JSON-RPC 2.0)',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } },
          responses: { '200': { description: 'Resposta JSON-RPC 2.0' } },
        },
      },
      '/tools': {
        get: {
          operationId: 'listPainelTools',
          summary: 'Lista todas as ferramentas disponíveis no Painel e seus parâmetros',
          responses: { '200': { description: 'Catálogo de ferramentas' } },
        },
      },
      '/call': {
        post: {
          operationId: 'callPainelTool',
          summary: 'Executa qualquer ferramenta do Painel diretamente via REST ({ "tool": "...", "arguments": {...} })',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['tool'],
                  properties: {
                    tool: { type: 'string', description: 'Nome da ferramenta (ex.: resumo_hoje, registrar_transacao, listar_tarefas)' },
                    arguments: { type: 'object', description: 'Objeto de argumentos da ferramenta' },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'Resultado da ferramenta' } },
        },
      },
    },
  };
}

export { localNow };
